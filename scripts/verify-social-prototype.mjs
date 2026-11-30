import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
const base = process.env.SOCIAL_PROTOTYPE_URL || 'http://127.0.0.1:14352';
const browser = await chromium.launch({ executablePath, headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base + '/');
  const navigation = page.getByRole('navigation');
  assert.equal(
    await navigation.getByRole('link', { name: '沟通中心' }).getAttribute('href'),
    '/inbox',
  );
  await navigation.getByRole('link', { name: '社媒沟通' }).click();
  await page.getByRole('heading', { name: '社媒沟通', exact: true }).waitFor();

  const apiRequests = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await page.reload();
  const list = page.getByRole('region', { name: '社媒收件箱' });
  const current = () => page.getByRole('region', { name: /的会话$/ });
  const open = (name) => list.getByRole('button', { name }).click();
  const aiReplies = () => current().locator('.social-message.ai').count();
  const authorization = page.getByRole('switch', { name: '账号自动接待' });
  const replyBox = page.getByRole('textbox', { name: '回复内容' });
  async function incoming(action) {
    const simulator = page.locator('.social-simulation');
    if ((await simulator.getAttribute('open')) === null) await simulator.locator('summary').click();
    await simulator.getByRole('button', { name: action, exact: true }).click();
  }

  await open(/Sofia Martin/);
  assert.equal(await authorization.isChecked(), true);
  const originalAICount = await aiReplies();
  await incoming('产品咨询');
  assert.equal(await aiReplies(), originalAICount + 1);
  await current().getByText('Do you offer blackout fabric for a 2-metre window?').waitFor();
  await current()
    .getByText(/our RB-220 roller shade supports blackout fabric/)
    .waitFor();
  assert.equal(await replyBox.isDisabled(), true);

  await open(/Daniel Brooks/);
  await current().getByText('Can you quote 80 blackout blinds and confirm a lead time?').waitFor();
  await page.getByRole('button', { name: '审核并模拟发送' }).click();
  assert.equal(await current().locator('.social-message.human').count(), 1);
  await incoming('索要报价与交期');
  await current().getByText('AI 草稿 · 待审核').waitFor();
  assert.equal(await aiReplies(), 0);
  await incoming('请求人工');
  await current().getByText('AI 已暂停，等待业务员接管').waitFor();
  assert.equal(await page.getByRole('button', { name: '审核并模拟发送' }).count(), 0);
  await page.getByRole('button', { name: '接管会话' }).click();
  await page.getByRole('button', { name: '使用 AI 建议' }).click();
  assert.ok(await replyBox.inputValue());
  await current().getByRole('button', { name: '模拟发送', exact: true }).click();
  assert.equal(await current().locator('.social-message.human').count(), 2);
  await incoming('产品咨询');
  assert.equal(await aiReplies(), 0);
  await page.getByRole('button', { name: '交回自动接待' }).click();
  assert.equal(await aiReplies(), 0);
  await incoming('产品咨询');
  assert.equal(await aiReplies(), 1);

  await open(/555 0194/);
  await current().getByText('新联系人待核实，AI 对外回复已暂停').waitFor();
  await incoming('产品咨询');
  assert.equal(await aiReplies(), 0);

  await open(/Emma Wilson/);
  assert.equal(await authorization.isChecked(), false);
  assert.equal(await page.getByRole('button', { name: '交回自动接待' }).isDisabled(), true);
  await open(/Daniel Brooks/);
  await authorization.uncheck();
  await current().getByText('AI 已暂停，等待业务员接管').waitFor();
  await authorization.check();
  await current().getByText('AI 已暂停，等待业务员接管').waitFor();
  await open(/Emma Wilson/);
  assert.equal(await authorization.isChecked(), false);

  await open(/Luis Romero/);
  await current().getByText('24 小时回复窗口已结束').waitFor();
  assert.equal(await replyBox.isDisabled(), true);
  await current().getByRole('button', { name: '内部备注', exact: true }).click();
  await current().getByRole('textbox', { name: '内部备注' }).fill('等待客户确认色卡。');
  await current().getByRole('button', { name: '添加备注' }).click();
  await current().locator('.social-message.note').getByText('等待客户确认色卡。').waitFor();
  await incoming('产品咨询');
  await current().getByRole('button', { name: '回复客户', exact: true }).click();
  assert.equal(await replyBox.isEnabled(), true);
  assert.equal(await aiReplies(), 0);

  const search = page.getByRole('textbox', { name: '搜索社媒会话' });
  await search.fill('Northline Interiors');
  assert.equal(await list.locator('li').count(), 1);
  await list.getByRole('button', { name: /Sofia Martin/ }).waitFor();
  await search.fill('无匹配客户');
  await list.getByText('没有匹配的会话').waitFor();
  assert.equal(await list.locator('li').count(), 0);
  assert.deepEqual(apiRequests, []);

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await phone.goto(base + '/prototype/social');
  await phone.getByRole('button', { name: '展开导航' }).click();
  await phone.getByRole('link', { name: '社媒沟通' }).click();
  await phone
    .getByRole('region', { name: '社媒收件箱' })
    .getByRole('button', { name: /Amira Haddad/ })
    .click();
  await phone.getByRole('button', { name: '接管会话' }).click();
  await phone.getByRole('button', { name: '联系资料', exact: true }).click();
  await phone
    .getByRole('complementary', { name: '联系资料抽屉' })
    .getByText('Atelier Meridian')
    .waitFor();
  await phone.getByRole('button', { name: '关闭联系资料' }).click();
  await phone.getByRole('button', { name: '返回会话列表' }).click();
  await phone
    .getByRole('region', { name: '社媒收件箱' })
    .getByRole('button', { name: /Amira Haddad/ })
    .waitFor();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  console.log(
    'PASS 1440px / 390px · 独立侧栏、账号授权、AI 审核、人工交接、24 小时窗口、空队列与零 API 请求',
  );
} finally {
  await browser.close();
}
