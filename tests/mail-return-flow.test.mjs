import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import { mailReturnFlowSummary } from '../server/mail-return-flow.mjs';
import { signalUrls, trackingEnv } from './helpers/mail-return-fixture.mjs';

test('回流按原始发送、收件人、发件邮箱与工作空间归属，签名请求只写入对应邮件', async (t) => {
  const now = Date.parse('2026-12-04T08:00:00Z');
  let time = now;
  let env = {};
  let scope = 'mail-qa';
  const north = { id: 'north', email: 'north@sale.example', name: 'North' };
  const south = { id: 'south', email: 'south@sale.example', name: 'South' };
  let boxes = [north, south];
  const peer = 'buyer@customer.example';
  const old = '2026-11-30T03:00:00.000Z';
  const newStamp = '2026-12-02T03:00:00.000Z';
  const target = 'https://vendor.example/offer?a=1&b=2';
  const foreign = () => {
    throw new Error('读取不得打开第三方连接');
  };
  const s = new OutreachService({
    getScope: () => scope,
    getEnv: () => env,
    now: () => time,
    mailboxes: { list: () => boxes, readMailbox: foreign, send: foreign },
    customers: () => [{ id: 'buyer', name: 'Mail QA Buyer', email: peer }],
    fetchImpl: foreign,
  });
  const app = createApp({ env: {}, outreachServiceFactory: () => s, fetchImpl: foreign });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const origin = 'http://127.0.0.1:' + app.address().port;
  const api = origin + '/api/v1/outreach/mail-return';
  const read = async (path = '') => {
    const res = await fetch(api + path);
    assert.equal(res.status, 200, await res.clone().text());
    return res.json();
  };
  const callback = (url, init = {}) =>
    fetch(origin + url.pathname + url.search, {
      headers: { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://webmail.example' },
      redirect: 'manual',
      ...init,
    });
  const plan = { id: 'plan', mode: 'production', scope, name: '测试触达计划' };
  s.putCampaign(plan);
  s.putCampaign({ ...plan, id: 'other-plan', scope: 'different-scope' });
  function createFirst(id, box, when = newStamp, campaignId = plan.id, patch = {}) {
    const item = {
      id,
      campaignId,
      mode: 'production',
      mailboxId: box.id,
      from: box.email,
      to: peer,
      customerId: 'buyer',
      companyName: 'Mail QA Buyer',
      subject: '邮件 ' + id,
      sentAt: when,
      status: 'accepted',
      messageId: '<' + id + '@sale.example>',
      bodyText: 'Original ' + id + ' ' + target,
      bodyHtml:
        '<p>Original ' + id + ' <a href="' + target.replace('&', '&amp;') + '">报价</a></p>',
      ...patch,
    };
    const payload = {
      expectedAccount: box.email,
      messageId: item.messageId,
      to: peer,
      text: item.bodyText,
      html: item.bodyHtml,
    };
    const result = s.mailReturnFlow.outbound('first', id, box.id, payload);
    s.putDelivery(item);
    return { item, payload, result };
  }
  assert.deepEqual(await read('/status'), {
    requested: false,
    enabled: false,
    origin: '',
    hasSecret: false,
  });
  const previous = createFirst('old', north, old);
  assert.equal(previous.result, previous.payload);
  env = {
    ...trackingEnv,
    EMAIL_TRACKING_BASE_URL: 'http://return-fixture.example',
    EMAIL_TRACKING_SECRET: '',
  };
  assert.deepEqual(await read('/status'), {
    requested: true,
    enabled: false,
    origin: '',
    hasSecret: false,
  });
  env = trackingEnv;
  const northSend = createFirst('north-one', north);
  const southSend = createFirst('south-one', south);
  const wrongScope = createFirst('foreign', north, newStamp, 'other-plan');
  const unknown = createFirst('unknown', north, newStamp, plan.id, { status: 'unknown' });
  assert.equal(signalUrls(unknown.result.html, 'open').length, 1);
  assert.deepEqual((await read('/status')).hasSecret, true);
  const northOpen = signalUrls(northSend.result.html, 'open')[0];
  const northClick = signalUrls(northSend.result.html, 'click')[0];
  const southOpen = signalUrls(southSend.result.html, 'open')[0];
  assert.ok(northOpen && northClick && southOpen);
  assert.equal(northSend.result.text, northSend.payload.text);
  assert.match(northSend.result.html, /报价<\/a>/u);

  const invalid = new URL(northClick);
  invalid.searchParams.set('u', Buffer.from('https://wrong.example').toString('base64url'));
  assert.equal((await callback(invalid)).status, 404);
  const invalidOpen = new URL(northOpen);
  invalidOpen.searchParams.set('s', '0'.repeat(64));
  assert.equal((await callback(invalidOpen)).status, 404);
  assert.equal((await callback(northOpen, { method: 'POST' })).status, 405);
  assert.equal(s.db.prepare('SELECT count(*) n FROM mail_return_events').get().n, 0);
  assert.equal((await callback(northOpen)).headers.get('content-type'), 'image/gif');
  time += 1000;
  assert.equal((await callback(northOpen)).status, 200);
  time += 1000;
  const redirect = await callback(northClick);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), target);
  assert.equal(redirect.headers.get('referrer-policy'), 'no-referrer');
  s.db.exec(
    "CREATE TRIGGER fail_tracking_write BEFORE INSERT ON mail_return_events BEGIN SELECT raise(FAIL,'fixture'); END",
  );
  assert.equal((await callback(northClick)).headers.get('location'), target);
  assert.equal(s.db.prepare('SELECT count(*) n FROM mail_return_events').get().n, 3);
  s.db.exec('DROP TRIGGER fail_tracking_write');
  s.db.exec(
    "CREATE TRIGGER fail_tracking_prepare BEFORE INSERT ON mail_return_handles BEGIN SELECT raise(FAIL,'fixture'); END",
  );
  assert.equal(
    s.mailReturnFlow.outbound('first', 'failed-tracking-setup', north.id, northSend.payload),
    northSend.payload,
  );
  s.db.exec('DROP TRIGGER fail_tracking_prepare');

  const original = s.mailReturnFlow.originalHtml(northSend.result.html);
  assert.ok(!original.includes('/api/v1/mail-return/'));
  assert.ok(original.includes('https://vendor.example/offer'));
  const conf = readFileSync(
    new URL('../scripts/shadeflow-public.nginx.conf', import.meta.url),
    'utf8',
  );
  assert.ok(conf.includes('location = /api/v1/mail-return/open.gif'));
  assert.ok(conf.includes('location = /api/v1/mail-return/click'));
  assert.ok(!/location [^\n=]*\/api\/v1\/outreach\/mail-return/u.test(conf));
  s.conversations.importDeliveries();

  function inbound(box, sender, originalId, classification, suffix) {
    s.conversations.putMessage(box, {
      direction: 'inbound',
      source: 'imap',
      deliveryStatus: 'received',
      classification,
      from: sender,
      to: box.email,
      occurredAt: '2026-12-03T03:00:00Z',
      subject:
        classification === 'hard_bounce'
          ? 'Delivery Status Notification (Failure)'
          : 'Customer reply',
      bodyText: 'Original inbound ' + suffix,
      messageId: '<received-' + suffix + '@customer.example>',
      inReplyTo: originalId,
    });
  }
  inbound(north, peer, northSend.item.messageId, 'normal', 'north');
  inbound(north, 'outsider@another.example', northSend.item.messageId, 'normal', 'spoofed');
  inbound(south, peer, northSend.item.messageId, 'normal', 'copied-id');
  inbound(south, 'postmaster@sale.example', southSend.item.messageId, 'hard_bounce', 'south-dsn');
  const detail = await read('/detail?id=first:north-one&mailboxId=north');
  assert.equal(detail.openCount, 2);
  assert.equal(detail.clickCount, 1);
  assert.equal(detail.replyCount, 1);
  assert.equal(detail.bounced, false);
  assert.equal(detail.events.find((event) => event.kind === 'click').target, target);
  assert.ok(detail.events.find((event) => event.kind === 'reply').threadId);
  assert.equal(detail.events.filter((event) => event.kind === 'open').length, 2);
  assert.deepEqual(
    await read(
      '/detail?' +
        new URLSearchParams({
          mailboxId: 'north',
          message: northSend.item.messageId,
        }),
    ),
    detail,
  );
  assert.equal((await fetch(api + '/detail?id=first:north-one&mailboxId=south')).status, 404);
  assert.equal((await fetch(api + '/detail?id=first:' + wrongScope.item.id)).status, 404);
  const southDetail = await read('/detail?id=first:south-one&mailboxId=south');
  assert.equal(southDetail.tracked, true);
  assert.equal(southDetail.openCount, 0);
  assert.equal(southDetail.bounced, true);
  assert.equal(southDetail.replyCount, 0);
  assert.ok(southDetail.events.find((event) => event.kind === 'bounce').threadId);
  const historic = await read('/detail?id=first:old&mailboxId=north');
  assert.equal(historic.tracked, false);
  const window = { from: '2026-11-30T00:00:00Z', to: '2026-12-03T00:00:00Z' };
  const summary = mailReturnFlowSummary(s, window);
  assert.deepEqual(summary.totals, {
    sent: 3,
    tracked: 2,
    opened: 1,
    clicked: 1,
    replied: 1,
    bounced: 1,
    openRate: 0.5,
  });
  assert.deepEqual(
    summary.monthly.map((month) => [month.key, month.sent]),
    [
      ['2026-11', 1],
      ['2026-12', 2],
    ],
  );
  assert.equal(
    summary.daily.reduce((n, row) => n + row.sent, 0),
    3,
  );
  assert.deepEqual(
    (await read('?signal=awaiting')).items.map((item) => item.id),
    ['first:south-one'],
  );
  assert.equal((await read('?mailboxId=nonmember')).total, 0);
  assert.equal((await read('?from=2026-12-04&to=2026-12-05')).total, 0);
  boxes = [south];
  assert.equal((await read()).total, 1);
  assert.equal((await fetch(api + '/detail?id=first:north-one')).status, 404);
  boxes = [north, south];
  scope = 'quiet';
  assert.equal((await read()).total, 0);
  scope = 'mail-qa';
  env = { ...trackingEnv, EMAIL_TRACKING_ENABLED: '0' };
  assert.equal((await callback(northClick)).status, 302);
  env = trackingEnv;

  const executablePath = [
    process.env.MAIL_BROWSER_PATH,
    chromium.executablePath(),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
  ].find((path) => path && existsSync(path));
  await t.test(
    '桌面与手机从邮件中心打开回流记录和原会话',
    {
      skip: !executablePath || !existsSync('dist/index.html'),
      timeout: 45000,
    },
    async (b) => {
      const browser = await chromium.launch({ executablePath });
      b.after(() => browser.close());
      for (const width of [1440, 390]) {
        const page = await browser.newPage({
          viewport: { width, height: 844 },
          isMobile: width < 760,
        });
        page.setDefaultTimeout(9000);
        await page.goto(origin);
        if (width < 760) await page.getByRole('button', { name: '展开导航' }).click();
        await page
          .getByRole('navigation', { name: '主导航', exact: true })
          .getByRole('link', { name: '邮件中心' })
          .click();
        await page.locator('#root[data-interactive]').waitFor();
        await page.getByRole('tab', { name: '回流分析' }).click();
        await page.getByRole('heading', { name: '回流分析' }).waitFor();
        const results = page.getByLabel('逐封发信');
        await results.getByRole('button', { name: /north-one/ }).click();
        const detail = page.getByLabel('回流时间线');
        await detail
          .getByText('已有追踪信号 · 打开请求 2 次 · 点击请求 2 次 · 客户回复 1 封')
          .waitFor();
        assert.equal(
          await detail.getByRole('link', { name: target }).first().getAttribute('href'),
          target,
        );
        await page.getByText('发送与回流趋势', { exact: true }).click();
        await page.getByRole('button', { name: '按月' }).click();
        await page.getByText('按月统计（北京时间）').waitFor();
        await page.getByLabel('发件邮箱').selectOption('south');
        await results.getByRole('button', { name: /south-one/ }).waitFor();
        assert.equal(await results.getByRole('button').count(), 1);
        await page.getByLabel('邮件类型').selectOption('manual');
        await page.getByText('该查询范围暂无已发邮件。').waitFor();
        await page.getByRole('link', { name: '追踪配置' }).click();
        await page.getByRole('heading', { name: '邮件回流', exact: true }).waitFor();
        await page.getByText('追踪已启用').waitFor();
        await page.getByRole('link', { name: '返回回流分析' }).click();
        await results.getByRole('button', { name: /north-one/ }).click();
        await detail.getByRole('link', { name: '查看原会话' }).click();
        await page
          .locator('.inbox-message')
          .filter({ hasText: '邮件 north-one' })
          .locator('summary')
          .first()
          .click();
        await page
          .locator('.inbox-message')
          .filter({ hasText: '邮件 north-one' })
          .getByRole('button', { name: '查看回流' })
          .click();
        await page
          .getByLabel('回流时间线')
          .getByText('已有追踪信号 · 打开请求 2 次 · 点击请求 2 次 · 客户回复 1 封')
          .waitFor();
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        );
        await page.close();
      }
    },
  );

  env = {};
  s.transaction(() => {
    for (let i = 0; i < 1203; i++)
      createFirst('series-' + i, i % 2 ? north : south, newStamp, plan.id, {
        bodyText: 'x'.repeat(8192),
      });
  });
  const sizes = [];
  const times = [];
  for (let i = 0; i < 11; i++) {
    const at = performance.now();
    const response = await fetch(api + '?mailboxId=north&page=24');
    assert.equal(response.status, 200);
    const body = await response.text();
    const data = JSON.parse(body);
    times.push(performance.now() - at);
    sizes.push(Buffer.byteLength(body));
    assert.equal(data.total, 603);
    assert.equal(data.items.length, 25);
    assert.ok(
      data.items.every((item) => item.mailboxId === north.id && !Object.hasOwn(item, 'bodyText')),
    );
  }
  times.sort((a, b) => a - b);
  t.diagnostic(
    '1,206 封确认邮件，8 KiB 正文不随列表返回。第 24 页 HTTP 中位 ' +
      times[5].toFixed(1) +
      ' ms，最慢 ' +
      times.at(-1).toFixed(1) +
      ' ms，最大响应 ' +
      Math.max(...sizes) +
      ' 字节',
  );
});
