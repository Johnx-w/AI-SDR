import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const port = 14573;
const base = `http://127.0.0.1:${port}`;
const output = process.env.CHATWOOT_PREVIEW_OUTPUT || 'outputs/chatwoot-preview';
const app = spawn(process.execPath, ['scripts/preview-chatwoot.mjs'], {
  env: {
    ...process.env,
    CHATWOOT_PREVIEW_PORT: String(port),
    CHATWOOT_PREVIEW_PAGINATION: '1',
    CHATWOOT_PREVIEW_MAIL_ACCOUNT: '',
    CHATWOOT_PREVIEW_ACTOR: 'preview-agent',
  },
  stdio: 'inherit',
});

const samples = [
  { channel: 11, id: 101, inbound: 'A-101', draft: 'A-201', content: '请确认浅灰色卷帘样品。' },
  { channel: 12, id: 102, inbound: 'B-102', draft: 'B-202', content: '请确认深蓝色百叶样品。' },
];
const more = '.header-actions-wrap button:has(.i-lucide-more-vertical)';
const resolveMenu = '.header-actions-wrap button:has(.i-lucide-chevron-down)';
const contact = 'button:has(.i-ph-user-bold)';
const api = '/chatwoot-preview/api/v1/accounts/1';
let browser;
let readerApp;

async function ready(host = base, process = app) {
  for (let attempt = 0; attempt < 60 && process.exitCode === null; attempt++) {
    const response = await fetch(host + api + '/inboxes').catch(() => null);
    if (response?.ok) return;
    await setTimeout(250);
  }
  throw new Error('本地预览启动失败');
}

async function browserPage(viewport, origins) {
  const page = await browser.newPage({ viewport, colorScheme: 'light' });
  page.setDefaultTimeout(12000);
  await page.route('**/*', (route) =>
    origins.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  );
  return page;
}

async function openWorkspace(page, host = base) {
  await page.goto(host);
  if (page.viewportSize().width < 761) {
    await page.getByRole('button', { name: '展开导航' }).click();
  }
  await page.getByRole('link', { name: '客户会话' }).click();
  assert.equal(new URL(page.url()).pathname, '/inbox');
  return page.frameLocator('iframe[title="客户会话工作区"]');
}

async function detail(scope, sample) {
  await scope.getByText(sample.content, { exact: true }).first().click();
  await scope.getByRole('button', { name: `待审回复 ${sample.draft}` }).waitFor();
}

async function checkSticky(page, selector) {
  await page.locator('.section-content').evaluate((node) => {
    if (node.offsetHeight < 1600) node.style.minHeight = '1600px';
  });
  const sticky = page.locator(selector);
  const pinned = async (y) => {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForFunction((top) => window.scrollY >= top, y);
    return sticky.evaluate((node) => ({
      top: node.getBoundingClientRect().top,
      position: getComputedStyle(node).position,
    }));
  };
  const top = await pinned(150);
  const lower = await pinned(300);
  assert.equal(top.position, 'sticky');
  assert.ok(Math.abs(top.top - lower.top) <= 1);
}

try {
  await ready();
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  const desktop = await browserPage({ width: 1600, height: 1000 }, [base]);
  const workspace = await openWorkspace(desktop);
  const channel = (id) => workspace.locator(`aside a[href$="/inbox/${id}"]`);
  const initial = workspace.getByText('请从左侧窗格选择一个对话', { exact: true });
  await initial.waitFor();
  const secondSidebar = workspace.locator('aside.shadeflow-conversation-sidebar');
  assert.equal(
    await secondSidebar.evaluate((node) => getComputedStyle(node).backgroundColor),
    await desktop
      .locator('.app-shell > .sidebar')
      .evaluate((node) => getComputedStyle(node).backgroundColor),
  );
  assert.equal(await secondSidebar.getByText('本地会话预览', { exact: true }).count(), 0);
  assert.equal(await secondSidebar.getByText('预览业务员', { exact: true }).count(), 0);
  assert.equal(await secondSidebar.locator('section img, section svg:has(use)').count(), 0);
  await channel(11).waitFor();
  await channel(11).getByText('1', { exact: true }).waitFor();
  await channel(12).getByText('1', { exact: true }).waitFor();
  assert.equal(await channel(15).getByText('1', { exact: true }).count(), 0);
  assert.deepEqual(
    (
      await workspace
        .locator('aside a[href*="/inbox/"]')
        .evaluateAll((items) =>
          items.map((item) => Number(item.getAttribute('href').split('/').at(-1))),
        )
    ).sort((a, b) => a - b),
    [11, 12, 15, 17, 18],
  );
  await desktop.screenshot({ path: output + '/preview-desktop-list.png' });
  for (const sample of samples) {
    await channel(sample.channel).click();
    await initial.waitFor();
    const other = samples.find(({ id }) => id !== sample.id);
    await workspace.getByText(other.content, { exact: true }).waitFor({ state: 'hidden' });
    await detail(workspace, sample);
    assert.match(
      decodeURIComponent(desktop.url()),
      new RegExp(`/inbox/${sample.channel}/conversations/${sample.id}`),
    );
    assert.equal(
      await workspace.getByRole('button', { name: `待审回复 ${other.draft}` }).count(),
      0,
    );
    const result = await desktop.request.get(base + api + `/conversations/${sample.id}/messages`);
    const {
      payload: [picture, inbound],
    } = await result.json();
    assert.equal(inbound.source_id, sample.inbound);
    const [attachment] = picture.attachments;
    const photo = workspace.locator(`[data-bubble-name="image"] img[src="${attachment.data_url}"]`);
    await photo.waitFor();
    assert.ok(await photo.evaluate((item) => item.complete && item.naturalWidth > 0));
    await photo.click();
    await workspace.locator('button:has(.i-lucide-zoom-in)').waitFor();
    await desktop.keyboard.press('Escape');
    await workspace.locator('button:has(.i-lucide-zoom-in)').waitFor({ state: 'hidden' });
  }
  await workspace.locator(more).click();
  await workspace.getByText('屏蔽联系人', { exact: true }).waitFor();
  await desktop.screenshot({ path: output + '/preview-desktop-more.png' });
  await workspace.locator(more).click();
  await workspace.locator(resolveMenu).click();
  await workspace.getByText('标记为待处理', { exact: true }).waitFor();
  await workspace.locator(resolveMenu).click();
  await workspace.locator(contact).click();
  await workspace.getByText('对话操作', { exact: true }).waitFor();
  await workspace.locator(contact).click();
  await workspace.getByText('私人便笺', { exact: true }).click();
  await workspace.locator('.reply-box [contenteditable="true"]').fill('只在 B 留便笺');
  await workspace.getByRole('button', { name: /添加便笺/ }).click();
  await workspace.getByText('只在 B 留便笺', { exact: true }).first().waitFor();
  await workspace.getByText('回复', { exact: true }).click();
  await workspace.getByRole('button', { name: '待审回复 B-202' }).click();
  assert.match(
    await workspace.getByRole('textbox', { name: '待审回复正文' }).inputValue(),
    /百叶样品/,
  );
  await workspace.getByRole('textbox', { name: '待审回复正文' }).fill('只批准 B 的百叶样品回复');
  await desktop.screenshot({ path: output + '/preview-desktop-review.png' });
  await workspace.getByRole('button', { name: '批准并模拟发送' }).click();
  await workspace.getByText('只批准 B 的百叶样品回复', { exact: true }).first().waitFor();
  const read = async (id) =>
    (await (await desktop.request.get(base + api + `/conversations/${id}/messages`)).json())
      .payload;
  assert.equal((await read(101)).length, 2);
  assert.deepEqual(
    (await read(102)).slice(2).map(({ content, private: note }) => [content.trim(), note]),
    [
      ['只在 B 留便笺', true],
      ['只批准 B 的百叶样品回复', false],
    ],
  );
  await desktop.reload();
  await workspace.getByRole('button', { name: '#102' }).waitFor();
  await channel(15).click();
  await workspace.getByText('没有有效的对话在这个群组里面', { exact: true }).waitFor();
  await desktop.goBack();
  await workspace.getByRole('button', { name: '#102' }).waitFor();
  for (const id of [103, 104]) {
    await desktop.goto(
      base + '/inbox?' + new URLSearchParams({ desk: `/app/accounts/1/conversations/${id}` }),
    );
    await initial.waitFor();
    assert.equal(await workspace.getByRole('button', { name: `#${id}` }).count(), 0);
  }

  await openWorkspace(desktop);
  for (const [id, subject] of [
    [17, '历史邮件回复演示'],
    [18, '当天邮件回复演示'],
  ]) {
    await channel(id).click();
    await workspace
      .locator('.conversations-list-wrap span')
      .filter({ hasText: new RegExp(`^${subject}\\s*$`) })
      .click();
    await workspace.getByText(`收件人 reply-${id}@customer.example`, { exact: true }).waitFor();
    await workspace.getByText(`主题 Re: ${subject}`, { exact: true }).waitFor();
    assert.equal(await workspace.getByText('24 小时消息窗口限制', { exact: true }).count(), 0);
    const body = `${subject}的人工回复`;
    await workspace.locator('.reply-box [contenteditable="true"]').fill(body);
    const response = desktop.waitForResponse(
      (item) =>
        item.url().endsWith(`/conversations/${id * 1000}/messages`) &&
        item.request().method() === 'POST',
    );
    await workspace.getByRole('button', { name: /^发送/ }).click();
    assert.equal((await response).status(), 200);
    await desktop.reload();
    await workspace.getByText(body, { exact: true }).waitFor();
    const [, sent] = await read(id * 1000);
    assert.equal(sent.status, 'sent');
    assert.deepEqual(sent.content_attributes.email.from, [`sales-${id}@brand.example`]);
    assert.deepEqual(sent.content_attributes.email.to, [`reply-${id}@customer.example`]);
  }
  const emailRoutes = (url) =>
    [`${api}/conversations`, `${api}/conversations/17000`].includes(url.pathname);
  await desktop.route(emailRoutes, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const email = (json.data?.payload ?? [json]).find(({ id }) => id === 17000);
    if (email) {
      email.can_reply = false;
      email.additional_attributes.email_reply_disabled_reason = '本地预览仅供查看';
    }
    await route.fulfill({ response, json });
  });
  await openWorkspace(desktop);
  await channel(17).click();
  await workspace
    .locator('.conversations-list-wrap span')
    .filter({ hasText: /^Re: 历史邮件回复演示\s*$/ })
    .click();
  await workspace.getByText('本地预览仅供查看', { exact: true }).waitFor();
  assert.equal(await workspace.getByText('24 小时消息窗口限制', { exact: true }).count(), 0);
  assert.equal(await workspace.getByRole('button', { name: /^发送/ }).count(), 0);
  await desktop.unroute(emailRoutes);

  await desktop.getByRole('link', { name: '邮箱会话' }).click();
  const allMail = '/api/v1/outreach/conversations';
  const authorized = await (await desktop.request.get(base + allMail)).json();
  assert.deepEqual(authorized.items.map(({ mailboxId }) => mailboxId).sort(), [
    'preview-mail-17',
    'preview-mail-18',
  ]);
  await desktop.locator('.mail-conversation-row').filter({ hasText: '历史邮件回复演示' }).click();
  const directEditor = desktop.getByRole('textbox', { name: '回复正文' });
  await directEditor.fill('通过正式邮件页面回复历史来信');
  const submit = desktop.waitForResponse(
    (response) =>
      response.url().includes(allMail) &&
      response.url().endsWith('/reply') &&
      response.request().method() === 'POST',
  );
  await desktop.getByRole('button', { name: '发送回复', exact: true }).click();
  const submitted = await submit;
  assert.equal(submitted.status(), 200);
  assert.equal((await submitted.json()).reply.status, 'accepted');
  await desktop.getByText('服务商已接受回复', { exact: true }).first().waitFor();
  await desktop.getByRole('link', { name: '角色权限' }).click();
  await desktop.getByRole('heading', { name: '角色权限', exact: true }).waitFor();
  for (const id of [17, 18])
    await desktop.getByText(`sales-${id}@brand.example · 可回复`).waitFor();
  for (const removed of ['更改外观', '阅读文档', '更新日志', '键盘快捷键']) {
    assert.equal(await desktop.getByText(removed, { exact: true }).count(), 0);
  }
  await desktop.getByLabel('显示名称').fill('隔离验收业务员');
  await desktop.getByLabel('在线状态').selectOption('busy');
  await desktop.getByLabel('自动离线').uncheck();
  await desktop.getByRole('button', { name: '保存个人设置' }).click();
  await desktop.getByText('个人设置已保存').waitFor();
  await desktop.reload();
  await desktop.getByLabel('显示名称').waitFor();
  assert.equal(await desktop.getByLabel('显示名称').inputValue(), '隔离验收业务员');
  assert.equal(await desktop.getByLabel('在线状态').inputValue(), 'busy');
  assert.equal(await desktop.getByLabel('自动离线').isChecked(), false);
  await desktop.getByRole('button', { name: '打开完整个人设置' }).click();
  const profile = desktop.frameLocator('iframe[title="完整个人设置"]');
  await profile.getByText('个人资料设置', { exact: true }).first().waitFor();
  await profile.locator('.shadeflow-conversation-sidebar').waitFor({ state: 'hidden' });
  await desktop.getByRole('button', { name: '收起完整个人设置' }).click();
  await desktop.getByRole('button', { name: '退出登录' }).click();
  await desktop.getByText('已退出本地预览。').waitFor();
  await desktop.getByRole('link', { name: '客户会话' }).click();
  await desktop.getByRole('link', { name: '前往角色权限' }).click();
  await desktop.getByRole('button', { name: '重新进入预览' }).click();
  await desktop.getByText('preview-agent · 业务员').waitFor();

  const readerHost = 'http://127.0.0.1:14574';
  readerApp = spawn(process.execPath, ['scripts/preview-chatwoot.mjs'], {
    env: {
      ...process.env,
      CHATWOOT_PREVIEW_PORT: '14574',
      CHATWOOT_PREVIEW_MAIL_ACCOUNT: '',
      CHATWOOT_PREVIEW_ACTOR: 'preview-reader',
    },
    stdio: 'inherit',
  });
  await ready(readerHost, readerApp);
  const reader = await browserPage({ width: 1600, height: 1000 }, [readerHost]);
  const readerWorkspace = await openWorkspace(reader, readerHost);
  await readerWorkspace.locator('aside a[href$="/inbox/17"]').click();
  await readerWorkspace
    .locator('.conversations-list-wrap span')
    .filter({ hasText: /^历史邮件回复演示\s*$/ })
    .click();
  await readerWorkspace.getByText('当前账号只有邮件查看权限', { exact: true }).waitFor();
  assert.equal(await readerWorkspace.getByRole('button', { name: /^发送/ }).count(), 0);
  assert.equal(await readerWorkspace.locator('aside a[href$="/inbox/18"]').count(), 0);
  await reader.getByRole('link', { name: '邮箱会话' }).click();
  const original = authorized.items.find(({ mailboxId }) => mailboxId === 'preview-mail-17');
  assert.equal(
    (
      await reader.request.post(readerHost + allMail + `/${original.id}/reply`, { data: {} })
    ).status(),
    403,
  );
  const other = authorized.items.find(({ mailboxId }) => mailboxId === 'preview-mail-18');
  assert.equal(
    (
      await reader.request.get(readerHost + allMail + `/${other.id}`, {
        headers: { 'X-ShadeFlow-Account': 'preview-agent' },
      })
    ).status(),
    404,
  );
  await reader.getByRole('link', { name: '角色权限' }).click();
  await reader.getByText('preview-reader · 查看者').waitFor();
  await reader.getByText('sales-17@brand.example · 仅查看').waitFor();
  assert.equal(await reader.getByText('sales-18@brand.example', { exact: false }).count(), 0);
  await reader.close();

  await desktop.getByRole('link', { name: '跟进计划' }).click();
  const navigation = desktop.getByRole('navigation', { name: '跟进任务栏目' });
  await navigation.getByRole('button', { name: /^待执行/ }).click();
  const tasks = desktop.locator('main .followup-row');
  await desktop.waitForFunction(
    () => document.querySelectorAll('main .followup-row').length === 25,
  );
  const customerNames = await desktop.locator('main .followup-name strong').allTextContents();
  assert.deepEqual(customerNames.slice(0, 2), ['预览客户近', '预览客户远']);
  const times = () =>
    desktop
      .locator('main .followup-row time')
      .evaluateAll((nodes) => nodes.map((node) => node.dateTime));
  const firstPage = await times();
  assert.equal(firstPage.length, 25);
  await checkSticky(desktop, '.section-nav-scroll');
  await desktop.getByRole('button', { name: '下一页', exact: true }).click();
  await desktop.getByText('第 2 / 2 页', { exact: false }).waitFor();
  await desktop.waitForFunction(() => document.querySelectorAll('main .followup-row').length === 1);
  assert.deepEqual(
    [...firstPage, ...(await times())].map((time) => Date.parse(time)),
    Array.from({ length: 26 }, (_, index) => Date.UTC(2026, 11, index + 1, 8)),
  );
  await tasks.first().click();
  await desktop.getByRole('link', { name: '预览触达计划', exact: true }).waitFor();
  await desktop.getByRole('searchbox', { name: /搜索客户、邮箱或计划/ }).fill('无匹配对照');
  await desktop.getByRole('button', { name: '搜索', exact: true }).click();
  await desktop.getByText('暂无符合条件的追信任务', { exact: true }).waitFor();
  for (const name of ['邮箱管理', '自动回复', '触达计划', '跟进序列']) {
    await navigation.getByRole('button', { name, exact: true }).click();
    await desktop.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
    assert.equal(new URL(desktop.url()).pathname, '/business');
  }
  const mailboxIds = [];
  for (const email of ['near@brand.example', 'far@brand.example']) {
    await navigation.getByRole('button', { name: '邮箱管理', exact: true }).click();
    await desktop
      .locator('.outreach-mailbox-card')
      .filter({ hasText: email })
      .getByRole('link', { name: '查看邮件', exact: true })
      .click();
    assert.equal(new URL(desktop.url()).pathname, '/inbox');
    mailboxIds.push(new URL(desktop.url()).searchParams.get('mailboxId'));
    await desktop.getByRole('link', { name: '跟进计划' }).click();
  }
  assert.equal(new Set(mailboxIds).size, 2);
  assert.ok(mailboxIds.every(Boolean));

  const mobile = await browserPage({ width: 390, height: 844 }, [base]);
  const phone = await openWorkspace(mobile);
  await phone.locator('#mobile-sidebar-launcher button').click();
  await phone.locator('aside a[href$="/inbox/11"]').click();
  await phone.locator('#mobile-sidebar-launcher button').click();
  await detail(phone, samples[0]);
  await phone.getByRole('button', { name: '后退', exact: true }).waitFor();
  await phone.locator('.conversations-list-wrap').waitFor({ state: 'hidden' });
  await phone.locator(contact).click();
  await phone.getByText('对话操作', { exact: true }).waitFor();
  await mobile.screenshot({ path: output + '/preview-mobile-contact.png' });
  await phone.getByRole('button', { name: '关闭', exact: true }).click();
  await phone.getByRole('button', { name: '后退', exact: true }).click();
  await phone.getByText(samples[0].content, { exact: true }).first().waitFor();
  await mobile.screenshot({ path: output + '/preview-mobile-list.png' });
  await mobile.getByRole('button', { name: '展开导航' }).click();
  await mobile.getByRole('link', { name: '跟进计划' }).click();
  await mobile.getByRole('button', { name: /^待执行/ }).click();
  await mobile.locator('.followup-row').first().waitFor();
  await checkSticky(mobile, '.section-nav');
  console.log(
    '隔离预览通过 · 两个邮箱原线程回复与提交结果、查看者越权对照、角色权限与侧栏颜色、渠道 A–E、两页追信和吸顶',
  );

  if (process.env.CHATWOOT_ORIGINAL_DIR) {
    const seed = execFileSync(
      'git',
      ['-C', process.env.CHATWOOT_ORIGINAL_DIR, 'show', 'f4a557e92b:db/seeds.rb'],
      { encoding: 'utf8' },
    );
    const [, email, password] = /User\.new\(.*email: '([^']+)', password: '([^']+)'/.exec(seed);
    const origin = 'http://localhost:3000';
    const original = await browserPage({ width: 1600, height: 1000 }, [
      origin,
      'http://localhost:3036',
    ]);
    original.setDefaultTimeout(60000);
    await original.goto(origin + '/app/login', { waitUntil: 'domcontentloaded' });
    await original.locator('[name="email_address"]').fill(email);
    await original.locator('[name="password"]').fill(password);
    await original.getByRole('button', { name: 'Login', exact: true }).click();
    await original
      .getByText('Please rate the support', { exact: true })
      .first()
      .waitFor({ timeout: 60000 });
    await original.screenshot({ path: output + '/original-desktop-list.png' });
    await original.getByText('Please rate the support', { exact: true }).first().click();
    await original.locator(more).click();
    await original.getByText('Block Contact', { exact: true }).waitFor();
    await original.screenshot({ path: output + '/original-desktop-more.png' });
    await original.locator(more).click();
    await original.locator(resolveMenu).click();
    await original.getByText(/Mark as Pending/i).waitFor();
    await original.locator(resolveMenu).click();
    await original.getByText('Private Note', { exact: true }).click();
    await original.getByRole('button', { name: /Add Note/i }).waitFor();
    await original.setViewportSize({ width: 390, height: 844 });
    await original.getByRole('button', { name: 'Back', exact: true }).waitFor();
    await original.locator(contact).click();
    await original.getByText('Conversation Actions', { exact: true }).waitFor();
    await original.screenshot({ path: output + '/original-mobile-contact.png' });
    await original.getByRole('button', { name: 'Close', exact: true }).click();
    await original.getByRole('button', { name: 'Back', exact: true }).click();
    await original.getByText('Please rate the support', { exact: true }).first().waitFor();
    await original.screenshot({ path: output + '/original-mobile-list.png' });
    console.log('本机原版通过 · 示例会话的更多、状态菜单、私人便笺入口和 390 px 返回与联系人栏');
  }
} finally {
  await browser?.close();
  readerApp?.kill();
  app.kill();
}
