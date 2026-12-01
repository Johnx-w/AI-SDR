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
      server: { host: '127.0.0.1', port: 0 },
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
        await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
        await page.getByRole('link', { name: '社媒沟通', exact: true }).click();
        const navigation = page.getByRole('navigation', { name: '社媒沟通二级导航' });
        const list = page.getByRole('region', { name: '会话列表' });
        const people = () => list.locator('.social-conversation strong').allTextContents();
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
        for (const width of [1100, 390]) {
          await page.setViewportSize({ width, height: 713 });
          const bounds = await page.locator('.social-workspace').boundingBox();
          const bar = await page.locator('.topbar').boundingBox();
          assert.ok(Math.abs(bounds.y - bar.y - bar.height) < 2);
          assert.ok(Math.abs(bounds.y + bounds.height - 713) < 2);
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
          if (path.endsWith('/availability')) return route.fulfill({ json: { available: true } });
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
        await modal.getByLabel('WhatsApp Business Account ID').fill('98765');
        await modal.getByLabel('电话号码 ID').fill('12345');
        await modal.getByLabel('系统用户访问令牌').fill('test-only');
        await modal.getByRole('button', { name: '验证商务号码' }).click();
        await modal.getByLabel('已授权账号').selectOption('n2');
        await modal.getByRole('button', { name: '接入账号' }).click();
        await settings.getByText('WhatsApp · +12002').waitFor();
        assert.equal(await settings.getByText('WhatsApp · +44001').count(), 0);
        assert.doesNotMatch(await settings.innerText(), /演示|分配|负责人|成员/);
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
    }
  },
);
