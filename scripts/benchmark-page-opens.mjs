import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from '../server/app.mjs';
import { LeadLibrary } from '../server/lead-library.mjs';
import { CustomerBusiness } from '../server/customer-business.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import {
  benchmarkBackgroundMirror,
  benchmarkSubpages,
  seedSubpages,
} from './benchmark-subpages.mjs';

const mirror = process.argv.includes('--mirror-probe');
const matrix = process.argv.includes('--matrix') || mirror;

const folder = await mkdtemp(join(tmpdir(), 'shadeflow-page-opens-'));
const env = {
  LEAD_LIBRARY_DB_PATH: join(folder, 'leads.sqlite'),
  CUSTOMER_BUSINESS_DB_PATH: join(folder, 'business.sqlite'),
  BRANDING_CACHE_PATH: join(folder, 'branding'),
  CONNECTIONS_PATH: join(folder, 'connections.json'),
};
const scope = createHash('sha256')
  .update(JSON.stringify(['native', '', '', '', '']))
  .digest('hex');
const offline = () => {
  throw new Error('Unexpected external service call');
};
const leads = new LeadLibrary({ path: env.LEAD_LIBRARY_DB_PATH, scope });
const mailbox = {
  id: 'bench-sales',
  email: 'sales@bench.example',
  brandName: 'Benchmark',
  website: 'https://bench.example',
  displayName: 'Sales',
  owner: 'Sales',
  priority: 100,
  paused: true,
  configured: false,
  smtpStatus: 'not_checked',
  productIds: [],
  knowledgeProductIds: [],
  replyMode: 'manual',
  signature: '',
  dailyLimit: 50,
  intervalSeconds: 60,
};
const accounts = matrix
  ? [mailbox, { ...mailbox, id: 'bench-second', email: 'second@bench.example' }]
  : [mailbox];
const service = new OutreachService({
  mailboxes: {
    list: () => accounts,
    get: (id) => accounts.find((account) => account.id === id),
  },
  customers: () => [],
  acquisitionSources: () => [],
});
let app, browser;
const samples = (times) => {
  const sorted = times.slice(1).sort((left, right) => left - right);
  return {
    firstMs: Math.round(times[0]),
    medianMs: Math.round(sorted[Math.floor(sorted.length / 2)]),
    maxMs: Math.ceil(Math.max(...times)),
  };
};
try {
  for (let index = 0; index < 1111; index++)
    leads.upsert({
      id: `buyer-${index}`,
      name: `Buyer ${index}`,
      market: 'Australia',
      grade: 'B',
      product: 'roller blinds',
      status: '待开发',
      createdAt: index,
      facts: [],
      contactEvidence: [],
      fields: { evidence: 'x'.repeat(20000) },
      source: '',
      email: '',
      domain: '',
      website: '',
    });
  leads.close();
  const graph = new CustomerBusiness({ path: env.CUSTOMER_BUSINESS_DB_PATH, scope: '/' });
  for (let index = 0; index < 1203; index++)
    graph.put('messages', {
      id: `msg-${index}`,
      customerId: `buyer-${index % 1111}`,
      classification: 'normal',
      actualConfirmed: true,
      direction: 'outbound',
      deliveryStatus: 'accepted',
      body: 'x'.repeat(8000),
    });
  graph.close();
  for (let index = 0; index < 41; index++)
    service.putCampaign({
      id: `plan-${index}`,
      name: `Plan ${index}`,
      status: index % 3 ? 'paused' : 'completed',
      mode: 'production',
      scope: service.getScope(),
      followUpEnabled: true,
      mailboxIds: [mailbox.id],
      filters: { markets: [], grades: [], products: [], categories: [] },
      customerIds: Array.from({ length: 120 }, (_, number) => `buyer-${number}`),
      productScopes: [{ evidence: 'x'.repeat(2000) }],
      createdAt: '2026-01-01T00:00:00Z',
    });
  for (let index = 0; index < 1203; index++)
    service.putDelivery({
      id: `mail-${index}`,
      campaignId: `plan-${index % 41}`,
      mode: 'production',
      customerId: `buyer-${index % 1111}`,
      mailboxId: mailbox.id,
      from: mailbox.email,
      sentAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
      messageId: `<sent-${index}@bench.example>`,
      companyName: `Buyer ${index}`,
      to: `buyer${index}@example.test`,
      subject: 'Product enquiry',
      status: index % 7 ? 'accepted' : 'failed',
      candidate: { evidence: 'x'.repeat(10000) },
      bodyHtml: 'x'.repeat(index % 20 ? 5000 : 200000),
    });
  for (let index = 0; index < 1203; index += 5) {
    if (index % 7 === 0) continue;
    service.followUps.put({
      id: `followup-${index}`,
      firstId: `mail-${index}`,
      campaignId: `plan-${index % 41}`,
      customerId: `buyer-${index % 1111}`,
      mailboxId: mailbox.id,
      from: mailbox.email,
      to: `buyer${index}@example.test`,
      status: 'pending',
      dueAt: new Date(Date.now() + 2 * 86400000).toISOString(),
      step: 1,
    });
  }
  service.transaction(() => {
    for (let i = 0; i < 1203; i++) {
      service.conversations.putMessage(mailbox, {
        identity: 'benchmark-' + i,
        messageId: '<benchmark-' + i + '@buyer.example>',
        inReplyTo: '<inbound-parent-' + i + '@bench.example>',
        source: 'imap',
        direction: 'inbound',
        from: 'inbound' + i + '@example.test',
        to: mailbox.email,
        subject: 'Benchmark reply ' + i,
        deliveryStatus: 'received',
        classification: i % 9 === 0 ? 'auto_reply' : 'normal',
        bodyText: 'x'.repeat(16384),
        occurredAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      });
    }
  });
  if (matrix)
    Object.assign(env, {
      BATCH_DB_PATH: join(folder, 'jobs.sqlite'),
      SCHEDULE_DB_PATH: join(folder, 'schedules.sqlite'),
      PRODUCT_KNOWLEDGE_DB_PATH: join(folder, 'materials.sqlite'),
    });
  const threadIds = matrix ? seedSubpages(env, service, accounts) : [];
  app = createApp({ env, fetchImpl: offline, outreachServiceFactory: () => service });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  env.PORT = String(app.address().port);
  const base = `http://127.0.0.1:${env.PORT}`;
  const legacy = process.argv.includes('--legacy');
  if (mirror) await benchmarkBackgroundMirror(base);
  if (process.argv.includes('--background')) {
    service.conversations.importDeliveries();
    const probe = base + '/api/health';
    await fetch(probe);
    const start = performance.now();
    const read = fetch(probe).then(async (response) => {
      assert.equal(response.status, 200);
      await response.text();
      return Math.ceil(performance.now() - start);
    });
    await service.runTick();
    const tickMs = Math.ceil(performance.now() - start);
    const readMs = await read;
    console.log('后台追信期间 /api/health', JSON.stringify({ readMs, tickMs }));
    if (!legacy) assert.ok(readMs <= 800, `后台任务期间 HTTP 读取耗时 ${readMs} ms（目标 800 ms）`);
  }
  const apiCases = [
    [
      '运营总览',
      '/overview',
      (data) => data.metrics.companies === 1111 && data.sources.business.state === 'ready',
    ],
    [
      '跟进任务',
      '/business/followups?queue=upcoming',
      (data) => data.total === 206 && data.items.length === 25,
    ],
    [
      '跟进任务筛选',
      '/business/followups?queue=upcoming&customerId=buyer-5',
      (data) => data.total === 1 && data.items[0].id === 'followup-5',
    ],
    [
      '客户库',
      `/leads/real/list${legacy ? '' : '?page=1'}`,
      (data) => data.total === 1111 && data.leads.length === (legacy ? 1111 : 8),
    ],
    [
      '客户筛选翻页',
      '/leads/real/list?page=2&product=Indoor+Window+Coverings（室内成品帘）&q=buyer+1',
      (data) => legacy || (data.filteredTotal > 8 && data.page === 2),
    ],
    ['客户详情', '/leads/real/buyer-111?local=1', (data) => data.lead.id === 'buyer-111'],
    [
      '触达计划',
      `/outreach/state${legacy ? '' : '?view=current&page=1'}`,
      (data) => data.campaigns.length === (legacy ? 41 : 20),
    ],
    [
      '历史计划翻页',
      '/outreach/state?view=history&page=2&pageSize=10',
      (data) => legacy || (data.page === 2 && data.filtered === 14),
    ],
    [
      '邮箱管理',
      '/outreach/state?view=mailboxes',
      (data) =>
        data.mailboxes.length === 1 &&
        data.mailboxes[0].email === mailbox.email &&
        data.campaigns.length === 0,
    ],
    [
      '序列分页',
      '/outreach/sequences?page=2',
      (data) => data.page === 2 && data.items.length === 20 && data.total === 41,
    ],
    [
      '序列收件人分页',
      '/outreach/sequences/plan-1?page=2&pageSize=10',
      (data) =>
        data.page === 2 && data.items.length === 10 && data.items.every((row) => row.firstId),
    ],
    [
      '来信首屏',
      '/outreach/reply-history?kind=all',
      (data) => data.total === 1203 && data.items.length === 25,
    ],
    [
      '来信邮箱及类型筛选',
      '/outreach/reply-history?mailboxId=bench-sales&kind=notification',
      (data) => data.total === 134 && data.items.length === 25,
    ],
    [
      '来信深页',
      '/outreach/reply-history?kind=reply&page=30',
      (data) => data.page === 30 && data.total === 1069 && data.items.length === 25,
    ],
  ];
  for (const [name, path, check] of matrix ? [] : apiCases) {
    const times = [];
    let bytes;
    for (let iteration = 0; iteration < 7; iteration++) {
      const start = performance.now(),
        response = await fetch(base + '/api/v1' + path, {
          headers: { 'Accept-Encoding': iteration === 0 ? 'br' : 'identity' },
        }),
        raw = await response.text();
      assert.equal(response.status, 200, name);
      if (!legacy && raw.length >= 1024)
        assert.equal(response.headers.get('content-encoding'), iteration === 0 ? 'br' : null, name);
      assert.ok(check(JSON.parse(raw)), name);
      times.push(performance.now() - start);
      bytes = Buffer.byteLength(raw);
    }
    console.log(name, JSON.stringify({ ...samples(times), bytes }));
  }
  if ((matrix || process.env.PLAYWRIGHT_MODULE) && !mirror) {
    const { chromium } = process.env.PLAYWRIGHT_MODULE
      ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
      : await import('playwright-core');
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.MAIL_BROWSER_PATH,
    });
  }
  if (matrix && !mirror) await benchmarkSubpages({ browser, base, threadIds });
  else if (browser) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: 1250000,
      uploadThroughput: 1250000,
    });
    const serverRendered = [
      ['客户库', '/leads', '.reference-lead-table tbody tr'],
      ['客户详情', '/leads?lead=buyer-111', '.prospect-title h2'],
      [
        '触达计划',
        legacy ? '/inbox?tab=campaigns' : '/business?tab=campaigns',
        '.outreach-campaign-table tbody tr',
      ],
      ['邮箱管理', legacy ? '/inbox' : '/business?tab=mailboxes', '.outreach-mailbox-card h3'],
    ];
    if (!legacy) {
      const plain = await browser.newContext({ javaScriptEnabled: false });
      const view = await plain.newPage();
      for (const [, path, selector] of serverRendered) {
        const response = await view.goto(base + path);
        assert.match(response.headers()['cache-control'], /no-store/);
        assert.ok(
          await view.locator(selector).first().isVisible(),
          '首屏不依赖交互组件下载：' + path,
        );
      }
      await plain.close();
    }
    const cases = [
      ['运营总览', '/', '.ov-metrics:not(.ov-skeleton) .ov-metric-value'],
      ['跟进任务', '/business', '.followup-row'],
      ['邮件来信跟进', '/business?view=replies', '.reply-table tbody tr'],
      ...serverRendered,
      ['收件箱', '/inbox?tab=inbox', '.mail-conversation-row'],
      [
        '跟进序列',
        legacy ? '/inbox?tab=sequences' : '/business?tab=sequences',
        '.sequence-mailbox select:has(option[value="bench-sales"])',
      ],
      ['获客任务', '/automation', '.acq-summary-count'],
      ['素材库空态', '/materials', '.kb-empty button'],
      ['API 连接', '/settings', '.connection-group fieldset input'],
    ];
    let worst = 0;
    for (const [label, path, selector] of cases) {
      const times = [];
      for (let iteration = 0; iteration < 6; iteration++) {
        if (!iteration) await session.send('Network.clearBrowserCache');
        await page.goto(base + path, { waitUntil: 'commit' });
        const elapsed = await page.evaluate(async (selector) => {
          while (!document.querySelector(selector)?.getClientRects().length) {
            if (performance.now() > 10000) throw new Error('Page did not display ' + selector);
            await new Promise(requestAnimationFrame);
          }
          await new Promise(requestAnimationFrame);
          return performance.now();
        }, selector);
        times.push(elapsed);
        if (elapsed > 700)
          console.log(
            'slow navigation',
            await page.evaluate(() =>
              performance
                .getEntriesByType('resource')
                .map(({ name, startTime, duration, transferSize }) => [
                  new URL(name).pathname,
                  Math.round(startTime),
                  Math.round(duration),
                  transferSize,
                ]),
            ),
          );
      }
      const stats = samples(times);
      worst = Math.max(worst, stats.maxMs);
      console.log('浏览器 ' + label, JSON.stringify(stats));
    }
    const clicks = [
      ['运营总览', 'nav a[href="/"]', '.ov-metrics:not(.ov-skeleton) .ov-metric-value'],
      ['跟进任务', 'a[href="/business"]', '.followup-row'],
      ['客户库', 'a[href="/leads"]', '.reference-lead-table tbody tr'],
      ['客户详情', '.reference-lead-table tbody tr', '.prospect-title h2'],
      ['邮箱管理', legacy ? 'a[href="/inbox"]' : null, '.outreach-mailbox-card h3'],
      ['触达计划', legacy ? '#outreach-tab-campaigns' : null, '.outreach-campaign-table tbody tr'],
      ['收件箱', legacy ? '#outreach-tab-inbox' : 'a[href="/inbox"]', '.mail-conversation-row'],
      [
        '跟进序列',
        legacy ? '#outreach-tab-sequences' : null,
        '.sequence-mailbox select:has(option[value="bench-sales"])',
      ],
    ];
    await page.goto(base + (legacy ? '/inbox?tab=sequences' : '/business?tab=sequences'));
    const timings = clicks.map(() => []);
    if (!legacy) await page.locator('#root[data-interactive]').waitFor({ state: 'attached' });
    for (let iteration = 0; iteration < 6; iteration++) {
      if (!legacy && iteration === 1) {
        await page.route('**/api/v1/outreach/state?view=current*', async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 900));
          await route.continue();
        });
      }
      for (const [index, [label, button, selector]] of clicks.entries()) {
        const elapsed = await page.evaluate(
          async ({ button, selector, label }) => {
            const before = performance.now();
            if (button) {
              document.querySelector(button).click();
            } else {
              if (label === '邮箱管理') document.querySelector('a[href="/business"]').click();
              let item;
              while (
                !(item = Array.from(
                  document.querySelectorAll('nav[aria-label="跟进任务栏目"] button'),
                ).find((element) => element.textContent.trim() === label))
              ) {
                if (performance.now() - before > 10000)
                  throw new Error('Could not locate ' + label);
                await new Promise(requestAnimationFrame);
              }
              item.click();
            }
            while (!document.querySelector(selector)?.getClientRects().length) {
              if (performance.now() - before > 10000) throw new Error('Could not open ' + label);
              await new Promise(requestAnimationFrame);
            }
            await new Promise(requestAnimationFrame);
            return performance.now() - before;
          },
          { button, selector, label },
        );
        timings[index].push(elapsed);
        if (label === '客户详情') {
          await page.keyboard.press('Escape');
          await page.locator('.prospect-title h2').waitFor({ state: 'detached' });
        }
      }
    }
    for (const [index, [label]] of clicks.entries()) {
      const stats = samples(timings[index]);
      console.log('点击 ' + label, JSON.stringify(stats));
      worst = Math.max(worst, stats.maxMs);
    }
    assert.deepEqual(pageErrors, [], '页面交互与首屏接管不得抛出浏览器错误');
    if (!legacy) assert.ok(worst <= 700, `页面有效内容最慢 ${worst} ms（目标 700 ms）`);
    if (!legacy) {
      const inbox = await context.newPage();
      const mailboxState = Promise.withResolvers();
      await inbox.route('**/api/v1/outreach/state?view=inbox', async (route) => {
        await mailboxState.promise;
        await route.continue();
      });
      try {
        await inbox.goto(base + '/inbox?tab=inbox&mailboxId=bench-sales');
        await inbox.locator('.mail-conversation-row').first().waitFor({ timeout: 700 });
        assert.equal(await inbox.locator('.mail-conversation-row').count(), 25);
      } finally {
        mailboxState.resolve();
      }
      await inbox
        .locator('option[value="bench-sales"]')
        .filter({ hasText: mailbox.email })
        .waitFor({ state: 'attached' });
      await inbox.close();
      const first = await context.newPage();
      const reads = ['/leads/real/list?', '/outreach/state?view=current'].map((path) =>
        first.waitForResponse((res) => res.url().includes(path) && res.ok(), { timeout: 5000 }),
      );
      const [, listResponse] = await Promise.all([
        first.goto(base + '/business?tab=mailboxes'),
        ...reads,
      ]);
      const prepared = await listResponse.json();
      assert.deepEqual(
        prepared.dossiers?.map((item) => item.lead.id),
        prepared.leads.map((row) => row.id),
      );
      assert.equal(prepared.dossiers.length, 8);
      const chosen = prepared.dossiers[2];
      const single = await (
        await fetch(base + '/api/v1/leads/real/' + encodeURIComponent(chosen.lead.id) + '?local=1')
      ).json();
      assert.deepEqual(chosen, { lead: single.lead, version: single.version });
      await first.getByRole('link', { name: '客户库', exact: true }).click();
      const row = first.locator('.reference-lead-table tbody tr').nth(2);
      const name = await row.locator('strong').innerText();
      await first.route('**/api/v1/leads/real/**', (route) => route.abort());
      await row.focus();
      await row.press('Enter');
      await first.getByRole('heading', { name, exact: true }).waitFor({ timeout: 700 });
      await first.close();
    }
  }
} finally {
  await browser?.close();
  if (app) await new Promise((resolve) => app.close(resolve));
  else {
    leads.close();
    await service.close();
  }
  await rm(folder, { recursive: true, force: true });
}
