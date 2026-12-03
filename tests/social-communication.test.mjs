import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));

test(
  '社媒沟通从主导航进入并按平台和账号隔离会话',
  { skip: !executablePath, timeout: 45000 },
  async () => {
    const server = await createServer({
      mode: 'test',
      server: { host: '127.0.0.1', port: 0, strictPort: false },
      logLevel: 'silent',
    });
    try {
      await server.listen();
      const browser = await chromium.launch({ executablePath });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.route('**/api/**', (route) =>
          route.request().url().includes('summary=reminders')
            ? route.fulfill({ json: { count: 0 } })
            : route.fulfill({ status: 503, json: {} }),
        );
        const { initialInboxes, initialConversations } = await server.ssrLoadModule(
          '/tests/social-fixtures.ts',
        );
        await page.route('**/connections/workspace?**', (r) =>
          r.fulfill({
            json: { inboxes: initialInboxes, conversations: initialConversations, more: false },
          }),
        );
        await page.route('**/connections/threads/**', (r) =>
          r.fulfill({
            json: {
              messages:
                initialConversations.find(
                  (c) => c.id === Number(new URL(r.request().url()).pathname.split('/').at(-1)),
                )?.messages || [],
              more: false,
            },
          }),
        );
        await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
        await page.getByRole('link', { name: '社媒沟通', exact: true }).click();
        const navigation = page.getByRole('navigation', { name: '社媒沟通二级导航' });
        const list = page.getByRole('region', { name: '会话列表' });
        const people = () => list.locator('.social-conversation strong').allTextContents();
        const divider = page.getByRole('separator', { name: '调整会话列表宽度' });
        const listWidth = async () => (await list.boundingBox()).width;
        await divider.waitFor();
        const initialWidth = await listWidth();
        const handle = await divider.boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await page.mouse.down();
        await page.mouse.move(handle.x + handle.width / 2 + 70, handle.y + handle.height / 2, {
          steps: 4,
        });
        await page.mouse.up();
        assert.ok((await listWidth()) >= initialWidth + 65);
        await divider.press('ArrowLeft');
        const savedWidth = await listWidth();
        assert.ok(savedWidth < initialWidth + 60);
        await page.reload();
        await page.waitForFunction(
          (width) =>
            Math.abs(
              document.querySelector('.social-list')?.getBoundingClientRect().width - width,
            ) < 1,
          savedWidth,
        );
        for (const [channel, expected] of [
          ['WhatsApp', ['Amelia Brooks', 'Priya Shah']],
          ['Facebook', ['Chloe Wilson', 'Lucas Bernard']],
          ['LinkedIn', ['Noah Bennett']],
          ['X', ['Yuki Tanaka']],
          ['Instagram', ['Diego Martín']],
        ]) {
          await navigation
            .getByRole('button', { name: new RegExp('^' + channel + ' \\d+$') })
            .click();
          assert.deepEqual(await people(), expected);
        }
        await navigation.getByRole('button', { name: '工程项目', exact: true }).click();
        await list.getByText('没有找到会话', { exact: true }).waitFor();
        assert.deepEqual(await people(), []);

        await navigation.getByRole('button', { name: /^WhatsApp/ }).click();
        for (const [account, name] of [
          ['国际销售', 'Amelia Brooks'],
          ['售后支持', 'Priya Shah'],
        ]) {
          await navigation.getByRole('button', { name: account, exact: true }).click();
          assert.deepEqual(await people(), [name]);
          const thread = page.getByRole('region', { name: '会话内容' });
          await thread.getByText('WhatsApp · ' + account, { exact: true }).waitFor();
          await thread.getByRole('heading', { name, exact: true }).waitFor();
        }
        const thread = page.getByRole('region', { name: '会话内容' });
        let wrote = false;
        await page.route('**/connections/threads/*/reply', (r) => {
          assert.equal(r.request().postDataJSON().message, '确认这条回复');
          assert.ok(r.request().postDataJSON().clientId);
          wrote = true;
          return r.fulfill({ json: { status: 'accepted' } });
        });
        await thread.getByLabel('回复内容').fill('确认这条回复');
        await thread.getByRole('button', { name: '发送回复' }).click();
        await page.getByText('平台已接受回复').waitFor();
        assert.ok(wrote);
        await page.getByRole('button', { name: '关闭提示' }).click();

        const keys = [];
        await page.route('**/connections/threads/*/reply', (r) => {
          const body = r.request().postDataJSON();
          assert.equal(body.message, '结果待确认的回复');
          keys.push(body.clientId);
          return r.fulfill({ json: { status: keys.length === 1 ? 'unknown' : 'accepted' } });
        });
        await thread.getByLabel('回复内容').fill('结果待确认的回复');
        await thread.getByRole('button', { name: '发送回复' }).click();
        await page.getByText('提交结果待确认，请核对会话记录。').waitFor();
        assert.equal(await thread.getByLabel('回复内容').inputValue(), '结果待确认的回复');
        await page.getByRole('button', { name: '关闭提示' }).click();
        await thread.getByRole('button', { name: '发送回复' }).click();
        await page.getByText('平台已接受回复').waitFor();
        assert.equal(keys.length, 2);
        assert.equal(keys[1], keys[0]);
        await page.getByRole('button', { name: '关闭提示' }).click();

        let release;
        const response = new Promise((resolve) => {
          release = resolve;
        });
        await page.route('**/connections/threads/*/status', async (r) => {
          const id = Number(new URL(r.request().url()).pathname.split('/').at(-2));
          assert.equal(id, initialConversations.find((c) => c.name === 'Amelia Brooks').id);
          await response;
          await r.fulfill({ json: { status: 'resolved' } });
        });
        await navigation.getByRole('button', { name: '国际销售', exact: true }).click();
        const request = page.waitForRequest('**/connections/threads/*/status');
        await thread.getByRole('button', { name: '解决', exact: true }).click();
        await request;
        await navigation.getByRole('button', { name: '售后支持', exact: true }).click();
        release();
        await page.getByText('会话状态已更新').waitFor();
        assert.equal(await list.getByLabel('会话状态筛选').inputValue(), 'open');
        assert.deepEqual(await people(), ['Priya Shah']);
        for (const width of [1440, 1100, 390]) {
          await page.setViewportSize({ width, height: 713 });
          const bounds = await page.locator('.social-workspace').boundingBox();
          assert.equal(await page.locator('.topbar').count(), 0);
          assert.ok(Math.abs(bounds.y - (width > 760 ? 0 : 46)) < 2);
          assert.ok(Math.abs(bounds.y + bounds.height - 713) < 2);
          if (width > 760) {
            const actions = await thread.locator('.social-thread-actions').boundingBox();
            const pane = await thread.boundingBox();
            assert.ok(Math.abs(pane.x + pane.width - actions.x - actions.width - 16) < 1);
            await divider.focus();
            assert.equal(await divider.evaluate((el) => el === document.activeElement), true);
            await divider.press('Home');
            await page.waitForFunction(
              (minimum) =>
                Math.abs(
                  document.querySelector('.social-list').getBoundingClientRect().width - minimum,
                ) < 1,
              width === 1100 ? 210 : 224,
              { timeout: 3000 },
            );
          } else {
            assert.equal(await divider.isVisible(), false);
          }
          assert.equal(
            await page.locator('.social-heading,.social-queues,[aria-label="分配负责人"]').count(),
            0,
          );
        }
        await page.setViewportSize({ width: 1100, height: 713 });
        await navigation.getByRole('button', { name: '渠道设置', exact: true }).click();
        const settings = page.getByRole('region', { name: '渠道设置' });
        for (const channel of ['WhatsApp', 'Facebook', 'Instagram', 'LinkedIn', 'X']) {
          await settings
            .locator('.social-platforms button')
            .filter({ has: page.getByText(channel, { exact: true }) })
            .click();
          const modal = page.getByRole('dialog');
          await modal.getByText('渠道连接服务暂不可用。', { exact: false }).waitFor();
          if (channel === 'WhatsApp') {
            assert.equal(await modal.getByLabel('接入方式').locator('option').count(), 2);
            assert.equal(await modal.getByLabel('电话号码 ID').count(), 0);
            assert.equal(await modal.locator('footer button').count(), 1);
          }
          if (channel === 'Facebook') {
            await modal.getByLabel('接入方式').selectOption('manual');
            await modal.getByLabel('Page Access Token').waitFor();
          }
          if (channel === 'LinkedIn') {
            await modal.getByLabel('Oktopost API Key').waitFor();
            await modal.getByLabel('Oktopost 数据中心').selectOption('eu');
          }
          if (channel !== 'WhatsApp')
            assert.equal(
              await modal
                .locator('button[type="submit"],footer button:last-child')
                .last()
                .isDisabled(),
              true,
            );
          await modal.getByRole('button', { name: '关闭', exact: true }).click();
        }
        const assets = [
          { id: 'n1', name: '欧洲', account: '+44001' },
          { id: 'n2', name: '美洲', account: '+12002' },
        ];
        await page.route('**/api/v1/social/connections/**', async (route) => {
          const req = route.request(),
            path = new URL(req.url()).pathname;
          if (path.endsWith('/workspace') || path.includes('/threads/')) return route.fallback();
          if (path.endsWith('/availability'))
            return route.fulfill({
              json: {
                available: true,
                ...(path.includes('/whatsapp/') && { meta: true, baileys: false }),
              },
            });
          if (path.endsWith('/verify')) {
            assert.equal(req.postDataJSON().phoneNumberId, '12345');
            return route.fulfill({ json: { session: 's1' } });
          }
          if (path.endsWith('/assets'))
            return route.fulfill({ json: { channel: 'whatsapp', assets } });
          assert.ok(path.endsWith('/bind'));
          assert.equal(req.postDataJSON().assetId, 'n2');
          return route.fulfill({ json: { inbox: { ...assets[1], channel: 'whatsapp' } } });
        });
        await settings
          .locator('.social-platforms button')
          .filter({ hasText: /^WhatsApp/ })
          .click();
        const modal = page.getByRole('dialog');
        const methods = modal.getByLabel('接入方式');
        await methods.selectOption('baileys');
        assert.ok(await modal.getByText('管理员尚未配置 Baileys 扫码。').isVisible());
        assert.ok(await modal.getByRole('button', { name: '生成扫码二维码' }).isDisabled());
        assert.equal(await modal.getByLabel('电话号码 ID').count(), 0);
        await methods.selectOption('meta');
        await modal.getByLabel('WhatsApp Business Account ID').fill('98765');
        await modal.getByLabel('电话号码 ID').fill('12345');
        await modal.getByLabel('系统用户访问令牌').fill('test-only');
        await modal.getByRole('button', { name: '验证商务号码' }).click();
        await modal.getByLabel('已授权账号').selectOption('n2');
        await modal.getByRole('button', { name: '接入账号' }).click();
        await settings.getByText('WhatsApp · +12002').waitFor();
        assert.equal(await settings.getByText('WhatsApp · +44001').count(), 0);
        for (const [channel, label, fields] of [
          ['Facebook', '验证公共主页', { pageId: '5821', accessToken: 'page-test' }],
          [
            'LinkedIn',
            '读取公司主页',
            { accountId: 'partner-user', apiKey: 'key-test', region: 'eu' },
          ],
        ]) {
          let verified = false;
          const slug = channel.toLowerCase();
          await page.route('**/connections/' + slug + '/verify', (r) => {
            assert.deepEqual(r.request().postDataJSON(), fields);
            verified = true;
            return r.fulfill({ json: { session: 's2' } });
          });
          await page.route('**/sessions/s2/assets', (r) =>
            r.fulfill({
              json: { channel: slug, assets: [{ id: '12', name: '公司主页', account: '12' }] },
            }),
          );
          await settings
            .locator('.social-platforms button')
            .filter({ hasText: new RegExp('^' + channel) })
            .click();
          if (channel === 'Facebook') await modal.getByLabel('接入方式').selectOption('manual');
          for (const [field, value] of Object.entries(fields)) {
            const el = modal.locator('[name="' + field + '"]');
            if (field === 'region') await el.selectOption(value);
            else await el.fill(value);
          }
          await modal.getByRole('button', { name: label }).click();
          await modal.getByLabel('已授权账号').waitFor();
          assert.ok(verified);
          await modal.getByRole('button', { name: '关闭', exact: true }).click();
        }
        assert.doesNotMatch(await settings.innerText(), /演示|分配|负责人|成员/);

        let finishAuthorization;
        const authorization = new Promise((resolve) => {
          finishAuthorization = resolve;
        });
        await page.route('**/connections/instagram/start', async (route) => {
          await authorization;
          await route
            .fulfill({ json: { authorizationUrl: 'https://www.instagram.com/oauth/authorize' } })
            .catch(() => {});
        });
        let navigatedToProvider = false;
        await page.route('https://www.instagram.com/**', (route) => {
          navigatedToProvider = true;
          return route.abort();
        });
        await navigation.getByRole('button', { name: /^全部会话/ }).click();
        await navigation.getByRole('button', { name: '渠道设置', exact: true }).click();
        await settings
          .locator('.social-platforms button')
          .filter({ hasText: /^Instagram/ })
          .click();
        const start = page.waitForRequest('**/connections/instagram/start');
        await modal.getByRole('button', { name: '前往 Instagram 授权' }).click();
        await start;
        await page.goBack();
        await modal.waitFor({ state: 'hidden' });
        finishAuthorization();
        assert.equal(navigatedToProvider, false);

        const originalAccount = initialInboxes.find((inbox) => inbox.id === 'wa-sales');
        const otherAccount = initialInboxes.find((inbox) => inbox.id === 'wa-service');
        await page.route('**/connections/workspace?**', (r) =>
          r.fulfill({
            json: {
              inboxes: initialInboxes.map((inbox) =>
                inbox.id === originalAccount.id
                  ? { ...inbox, status: 'authorization_required' }
                  : inbox,
              ),
              conversations: initialConversations,
              more: false,
            },
          }),
        );
        let authorised = [otherAccount];
        let bound = 0;
        await page.route('**/connections/whatsapp/verify', (r) =>
          r.fulfill({ json: { session: 'renew' } }),
        );
        await page.route('**/connections/sessions/renew/assets', (r) =>
          r.fulfill({ json: { channel: 'whatsapp', assets: authorised } }),
        );
        await page.route('**/connections/sessions/renew/bind', (r) => {
          assert.equal(r.request().postDataJSON().assetId, originalAccount.id);
          bound++;
          return r.fulfill({ json: { inbox: originalAccount } });
        });
        await page.goto(new URL('/social?view=settings', page.url()).href);
        const renew = async () => {
          await settings.getByRole('button', { name: '重新授权 国际销售' }).click();
          await modal.getByLabel('WhatsApp Business Account ID').fill('98765');
          await modal.getByLabel('电话号码 ID').fill('12345');
          await modal.getByLabel('系统用户访问令牌').fill('test-only');
          await modal.getByRole('button', { name: '验证商务号码' }).click();
        };
        await renew();
        await modal.getByText('授权结果不包含原收件箱账号。').waitFor();
        assert.equal(bound, 0);
        assert.ok(await modal.getByRole('button', { name: '接入账号' }).isDisabled());
        await modal.getByRole('button', { name: '关闭', exact: true }).click();
        authorised = [otherAccount, originalAccount];
        await renew();
        await modal.getByRole('button', { name: '接入账号' }).click();
        await page.getByText('已更新授权').waitFor();
        assert.equal(bound, 1);

        const pages = [];
        const related = initialConversations.filter(({ name }) =>
          ['Amelia Brooks', 'Priya Shah'].includes(name),
        );
        await page.route('**/connections/workspace?**', (r) => {
          const offset = Number(new URL(r.request().url()).searchParams.get('offset'));
          pages.push(offset);
          return r.fulfill({
            json: {
              inboxes: initialInboxes,
              conversations: [related[offset]],
              more: offset === 0,
            },
          });
        });
        await page.goto(new URL('/social', page.url()).href);
        await list.getByText('Amelia Brooks', { exact: true }).waitFor();
        assert.deepEqual(
          pages.filter((offset) => offset > 0),
          [],
        );
        await list.getByRole('button', { name: '下一页会话' }).click();
        await list.getByText('Priya Shah', { exact: true }).waitFor();
        assert.deepEqual(
          pages.filter((offset) => offset > 0),
          [1],
        );
        assert.deepEqual(await people(), ['Priya Shah']);
        await list.getByRole('button', { name: '上一页会话' }).click();
        await list.getByText('Amelia Brooks', { exact: true }).waitFor();
        assert.equal(pages.at(-1), 0);

        await page.route('**/connections/workspace?**', (r) =>
          r.fulfill({
            json: {
              inboxes: [{ ...initialInboxes[0], channel: 'unrecognised' }],
              conversations: [],
              more: false,
            },
          }),
        );
        await page.reload();
        await page.getByText('收件箱响应格式有误。', { exact: true }).waitFor();
        assert.equal(await list.getByText('没有找到会话', { exact: true }).count(), 0);
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
    }
  },
);
