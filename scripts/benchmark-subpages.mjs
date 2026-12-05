import { createHash } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { BatchJobs } from '../server/batch-jobs.mjs';
import { AcquisitionSchedules } from '../server/acquisition-schedules.mjs';
import { ProductKnowledge } from '../server/product-knowledge.mjs';
import { LeadLibrary } from '../server/lead-library.mjs';

const materialId = 'pk_' + '1'.repeat(32);
const documentId = 'pd_' + '2'.repeat(64);
const month = new Date().toISOString();
const parentBudgetCases = new Set([
  '沟通 / 输入关键词搜索',
  '沟通 / 输入关键词搜索第二封',
  '沟通 / 输入关键词搜索无匹配',
  '沟通 / 从会话列表换邮件',
  '沟通 / 从会话列表换邮件回到第一邮箱',
  '沟通 / 计划首封邮件',
  '沟通 / 计划首封邮件第二个计划',
]);

function waitPaint(page, ready) {
  const match = /:has-text\("([^"]+)"\)$/.exec(ready);
  return page.evaluate(
    async ({ selector, text }) => {
      const until = performance.now() + 3500;
      while (
        ![...document.querySelectorAll(selector)].some(
          (node) =>
            node.getClientRects().length &&
            getComputedStyle(node).visibility === 'visible' &&
            (!text || node.textContent.includes(text)),
        )
      ) {
        if (performance.now() > until)
          throw new Error('未显示 ' + selector + (text ? ' · ' + text : ''));
        await new Promise(requestAnimationFrame);
      }
      await new Promise(requestAnimationFrame);
      return {
        page: Math.ceil(performance.now()),
        action:
          window.benchActionStart == null
            ? null
            : Math.ceil(performance.now() - window.benchActionStart),
      };
    },
    { selector: match ? ready.slice(0, match.index) : ready, text: match?.[1] },
  );
}

function browserTrace(page) {
  return page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map(({ name, startTime, duration, transferSize }) => [
        new URL(name).pathname,
        Math.round(startTime),
        Math.round(duration),
        transferSize,
      ]),
  );
}

export async function benchmarkBackgroundMirror(base) {
  const health = base + '/api/health';
  assert.equal((await fetch(health)).status, 200);
  const began = performance.now();
  const durations = [];
  let finished = false;
  const sync = fetch(base + '/api/v1/business/sync', { method: 'POST' }).finally(
    () => (finished = true),
  );
  do {
    const start = performance.now();
    const response = await fetch(health);
    assert.deepEqual(await response.json(), { ok: true });
    durations.push(Math.ceil(performance.now() - start));
    if (!finished) await setTimeout(20);
  } while (!finished);
  assert.equal((await sync).status, 200);
  const maxMs = Math.max(...durations);
  console.log(
    'MIRROR',
    JSON.stringify({
      maxMs,
      samples: durations.length,
      syncMs: Math.ceil(performance.now() - began),
    }),
  );
  if (!process.argv.includes('--report-only')) assert.ok(maxMs <= 800);
}

export function seedSubpages(env, service, accounts) {
  const scope = createHash('sha256')
    .update(JSON.stringify(['', '']))
    .digest('hex');
  const jobs = new BatchJobs({ path: env.BATCH_DB_PATH, schedule: false });
  const schedules = new AcquisitionSchedules({ path: env.SCHEDULE_DB_PATH, jobs: () => jobs });
  const job = {
    id: 'bench-large',
    scope,
    input: { country: 'Australia', product: 'roller blinds', target_count: 100 },
    status: 'completed',
    countPolicy: 'broad-business-v1',
    createdAt: month,
    completedAt: month,
    updatedAt: month,
    target: 100,
    inserted: 100,
    searched: 30,
    searches: 30,
    researched: 300,
    updated: 0,
    skipped: 0,
    rejected: 199,
    pending: 1,
    failed: 0,
    queue: [],
    seen: [],
    searchStats: Array.from({ length: 30 }, (_, i) => ({
      id: 'fixture-keyword-' + i,
      query: 'Fixture keyword ' + i,
      inserted: 1,
      ratings: { B: 1 },
      status: 'completed',
      discovered: 10,
      queued: 10,
      researched: 10,
      duplicates: 0,
    })),
    rows: Array.from({ length: 300 }, (_, i) => ({
      name: 'Acquired company ' + i,
      domain: 'acquired-' + i + '.example',
      source_url: 'https://acquired-' + i + '.example',
      record_id: 'buyer-' + i,
      result: i < 100 ? 'inserted' : i === 100 ? 'review' : 'rejected',
      stored: i < 100,
      reason: i === 100 ? 'Fixture missing business evidence' : '',
      handoff: {
        ready: i < 100,
        reasons: [],
      },
      assessment: {
        grade: 'B',
        status: 'assessed',
        opportunities: Array.from({ length: 3 }, (_, k) => ({
          grade: 'B',
          facts: Array.from({ length: 50 }, (_, j) => ({
            quote: createHash('sha256').update(`${i}/${k}/${j}`).digest('hex'),
          })),
        })),
      },
    })),
  };
  for (const record of [
    {
      ...job,
      id: 'bench-small',
      input: { ...job.input, country: 'United Kingdom' },
      rows: [{ ...job.rows[0], name: 'Small batch company' }],
    },
    job,
  ])
    jobs.db
      .prepare('INSERT INTO jobs VALUES(?,?,?,?)')
      .run(record.id, record.id, 'fixture', JSON.stringify(record));
  jobs.db.prepare('INSERT INTO handoff_entities VALUES(?,?,?,?)').run(
    scope,
    'buyer-0',
    'acquired-0.example',
    JSON.stringify({
      count_policy: 'broad-business-v1',
      captured_at: month,
      created_job: job.id,
    }),
  );
  for (const [id, status, name] of [
    ['bench-plan', 'paused', 'Fixture Australia schedule'],
    ['bench-closed', 'closed', 'Fixture closed schedule'],
  ]) {
    const plan = {
      id,
      scope,
      status,
      name,
      input: job.input,
      lastJobId: job.id,
      createdAt: month,
      nextRunAt: null,
      runs: 1,
      timing: {
        repeat: 'weekly',
        weekdays: [1, 2],
        times: ['09:00'],
        startDate: month.slice(0, 10),
        timezone: 'Asia/Shanghai',
      },
    };
    schedules.db
      .prepare('INSERT INTO schedules VALUES(?,?,?,?)')
      .run(id, id, 'fixture', JSON.stringify(plan));
  }
  schedules.close();
  jobs.close();

  const knowledge = new ProductKnowledge(env.PRODUCT_KNOWLEDGE_DB_PATH);
  knowledge.db.prepare('INSERT INTO product_knowledge VALUES(?,?)').run(
    materialId,
    JSON.stringify({
      id: materialId,
      name: 'Fixture blinds guide',
      status: 'approved',
      materialOnly: true,
      direction: 'finished',
      version: 1,
      updatedAt: month,
      documentIds: [documentId],
      brands: [],
      markets: [],
      attachments: [],
    }),
  );
  const content = Buffer.from('Fixture original text: roller blinds sample dimensions.');
  knowledge.db.prepare('INSERT INTO product_documents VALUES(?,?,?,?,?)').run(
    documentId,
    materialId,
    JSON.stringify({
      id: documentId,
      name: 'Fixture blinds guide.txt',
      contentType: 'text/plain',
      size: content.length,
    }),
    content,
    JSON.stringify({ facts: [], warnings: [], sections: [], parameters: [] }),
  );
  knowledge.close();

  const leads = new LeadLibrary({
    path: env.LEAD_LIBRARY_DB_PATH,
    scope: createHash('sha256')
      .update(JSON.stringify(['native', '', '', '', '']))
      .digest('hex'),
  });
  leads.db
    .prepare('INSERT INTO followup_priority VALUES(?,?,?)')
    .run(leads.scope, 'buyer-0', month);
  leads.close();
  for (const i of [5, 10, 15]) {
    const first = service.deliveryRecord('mail-' + i);
    service.putDelivery({ ...first, bodyText: 'Fixture first-email body ' + i, bodyHtml: '' });
  }
  for (const i of [1149, 1191]) {
    const first = service.deliveryRecord('mail-' + i);
    service.putDelivery({ ...first, bodyText: 'Fixture campaign first body ' + i, bodyHtml: '' });
  }
  service.followUps.put({
    ...service.followUps.get('followup-15'),
    status: 'unknown',
    reason: 'Fixture provider confirmation pending',
  });
  service.db
    .prepare('INSERT INTO outreach_delivery_bounces(delivery_id,received_at) VALUES(?,?)')
    .run('mail-2', month);
  service.putDelivery({
    ...service.deliveryRecord('mail-3'),
    id: 'fixture-skipped',
    status: 'skipped',
    reason: 'Fixture skipped rule',
  });
  service.tags.save('Fixture sales tag');
  const tag = service.tags.list().tags[0];
  service.tags.assign({ mailboxIds: [accounts[0].id], tagIds: [tag.id], action: 'add' });

  const threadIds = accounts.map((account, i) => {
    const letter = {
      messageId: `<fixture-thread-${i}@buyer.example>`,
      from: `buyer-${i}@customer.example`,
      to: account.email,
      occurredAt: month,
      receivedAt: month,
      direction: 'inbound',
      deliveryStatus: 'received',
      source: 'imap',
      ...(i === 0 ? { inReplyTo: '<bench-outbound@bench.example>' } : {}),
      subject: `Fixture enquiry ${i}`,
      bodyText: `Fixture original mail body ${i}: Please send your price list.`,
      unread: true,
    };
    service.conversations.putMessage(account, letter, {
      customerId: `buyer-${i}`,
      companyName: `Buyer ${i}`,
    });
    const thread = service.conversations
      .list({ mailboxId: account.id })
      .items.find(({ subject }) => subject === letter.subject);
    const message = service.conversations
      .detail(thread.id)
      .messages.find(({ messageId }) => messageId === letter.messageId);
    service.replies.saveDraft(thread.id, {
      replyToMessageId: message.id,
      ...(i === 0
        ? { bodyText: 'Fixture reply draft 0 <check>' }
        : { bodyHtml: '<p>Fixture formatted draft 1</p>' }),
    });
    if (i === 0)
      service.db.prepare('INSERT OR REPLACE INTO mail_reception VALUES(?,?,?,?,?,?,?)').run(
        message.id,
        thread.id,
        account.id,
        'review',
        Date.parse(month),
        0,
        JSON.stringify({
          ...letter,
          customerId: 'buyer-0',
          scope: service.getScope(),
          reason: 'Fixture draft requires review',
        }),
      );
    return thread.id;
  });
  return threadIds;
}

export async function benchmarkSubpages({ browser, base, threadIds }) {
  const start = performance.now();
  const initialOverview = await fetch(base + '/api/v1/overview');
  assert.equal(initialOverview.status, 200);
  assert.equal((await initialOverview.json()).sources.business.state, 'ready');
  console.log(
    'READY',
    JSON.stringify({ serverFirstOverviewMs: Math.ceil(performance.now() - start) }),
  );
  const errors = [];
  const inbox = '/inbox?tab=inbox';
  const mailbox = '/inbox?tab=mailboxes';
  const campaigns = '/inbox?tab=campaigns';
  const sequences = '/inbox?tab=sequences';
  const thread = (index) =>
    inbox + '&thread=' + threadIds[index] + '&mailboxId=bench-' + (index ? 'second' : 'sales');
  const runs = '/automation?tab=runs';
  const plan = '/automation?tab=schedules';
  const task = '/inbox?tab=followups&task=followup-5';
  const byText = (selector, value) => selector + ':has-text("' + value + '")';
  const rows = '.followup-row';
  const result = (name) => byText('.batch-result-list tbody tr', name);
  const detail = runs + '&job=bench-large';
  const tbody = '.mail-conversation-detail .inbox-thread-scroll';
  const studio = mailbox + '&replySettings=bench-sales';
  const material = '/materials?id=' + materialId;
  const customer = '/leads?lead=buyer-111';
  const click =
    (name, nth = 0) =>
    (p) =>
      p.getByRole('button', { name, exact: true }).nth(nth).click();
  const clickOn = (selector) => (p) => p.locator(selector).first().click();
  const select = (name, value) => (p) => p.getByLabel(name, { exact: true }).selectOption(value);
  const fill = (label, value) => (p) => p.getByLabel(label, { exact: true }).fill(value);
  // For interactions without a URL, open the containing page before timing the control.
  const cases = [
    ['运营总览', '/', '[aria-label="今日待处理"] .ov-operation-item'],
    [
      '运营总览 / 今日',
      '/',
      byText('[aria-label="团队成果"] .ov-results-header', '今日 ·'),
      select('成果统计期间', 'today'),
      '.ov-metrics:not(.ov-skeleton)',
    ],
    [
      '运营总览 / 通知',
      '/',
      byText('#notification-panel .notification-panel', '统计于'),
      click('通知'),
      '.ov-metrics:not(.ov-skeleton)',
    ],
    ['客户库 / 列表', '/leads', '.reference-lead-table tbody tr'],
    ['客户库 / 搜索', '/leads?q=Buyer+111', byText('.reference-lead-table tbody tr', 'Buyer 111')],
    ['客户库 / 空搜索', '/leads?q=qa-missing-customer', byText('main', '暂无匹配客户')],
    ['客户库 / 档案', customer, byText('.prospect-title h2', 'Buyer 111')],
    [
      '客户库 / 官网证据',
      customer,
      byText('dialog[open] h3', '尚无官网证据'),
      click('官网证据'),
      '.detail-tabs',
    ],
    [
      '客户库 / 联系方式',
      customer,
      byText('dialog[open] h3', '联系方式'),
      click('联系方式'),
      '.detail-tabs',
    ],
    [
      '客户库 / 沟通跟进时间线',
      customer,
      '.customer-business-summary .timeline-day li',
      click('沟通与跟进'),
      '.detail-tabs',
    ],
    [
      '客户库 / 原始字段',
      customer,
      byText('.raw-field summary', 'evidence'),
      click('原始字段'),
      '.detail-tabs',
    ],
    ['跟进 / 全部状态', '/inbox?tab=followups', rows],
    ['跟进 / 待执行', '/inbox?tab=followups&queue=scheduled', rows],
    ['跟进 / 已发出', '/inbox?tab=followups&queue=completed', rows],
    ['跟进 / 已拒收', '/inbox?tab=followups&queue=bounced', byText(rows, '首封退信')],
    [
      '跟进 / 已拒收详情',
      '/inbox?tab=followups&queue=bounced&task=bounce-mail-2',
      byText('.followup-detail h2', '首封退信'),
    ],
    ['跟进 / 已跳过', '/inbox?tab=followups&queue=skipped', byText(rows, 'Fixture skipped rule')],
    [
      '跟进 / 已跳过详情',
      '/inbox?tab=followups&queue=skipped&task=skip-fixture-skipped',
      byText('.followup-detail article', 'Fixture skipped rule'),
    ],
    ['跟进 / 待核实', '/inbox?tab=followups&queue=review', rows],
    [
      '跟进 / 待核实详情',
      '/inbox?tab=followups&queue=review&task=followup-15',
      byText('.followup-events', 'Fixture provider confirmation pending'),
    ],
    ['跟进 / 待审核', '/inbox?tab=followups&queue=approval', byText(rows, 'Fixture enquiry 0')],
    ['跟进 / 重点客户', '/inbox?tab=followups&queue=priority', byText(rows, 'Buyer 0')],
    ['跟进 / 来信跟进', '/inbox?tab=followups&view=replies', '.reply-table tbody tr'],
    [
      '跟进 / 追信详情',
      task,
      byText('.followup-detail .mail-conversation-body', 'Fixture first-email body 5'),
    ],
    [
      '跟进 / 详情本步规则',
      task,
      byText('.followup-events details[open]', '首封后第 3 天'),
      clickOn('.followup-events details summary'),
      byText('.followup-detail .mail-conversation-body', 'Fixture first-email body 5'),
    ],
    [
      '跟进 / 第二条详情',
      '/inbox?tab=followups&task=followup-10',
      byText('#detail-followup-10 .mail-conversation-body', 'Fixture first-email body 10'),
    ],
    [
      '跟进 / 从列表展开第一条',
      '/inbox?tab=followups&customerId=buyer-5',
      byText('#detail-followup-5 .mail-conversation-body', 'Fixture first-email body 5'),
      (p) => p.locator(rows).filter({ hasText: 'buyer5@example.test' }).click(),
      byText(rows, 'buyer5@example.test'),
    ],
    [
      '跟进 / 从列表展开第二条',
      '/inbox?tab=followups&customerId=buyer-10',
      byText('#detail-followup-10 .mail-conversation-body', 'Fixture first-email body 10'),
      (p) => p.locator(rows).filter({ hasText: 'buyer10@example.test' }).click(),
      byText(rows, 'buyer10@example.test'),
    ],
    [
      '跟进 / 无任务客户',
      '/inbox?tab=followups&customerId=fixture-no-tasks',
      byText('.followup-empty', '该筛选范围暂无追信任务'),
    ],
    [
      '跟进 / 无匹配详情',
      '/inbox?tab=followups&task=missing',
      byText('.followup-empty', '暂无符合条件的追信任务'),
    ],
    [
      '跟进 / 审核详情',
      '/inbox?tab=followups&queue=approval',
      byText('.followup-detail article h3', 'Fixture enquiry 0'),
      clickOn(rows),
      byText(rows, 'Fixture enquiry 0'),
    ],
    ['沟通 / 收件箱', inbox, byText('.mail-conversation-row', 'Fixture enquiry 0')],
    ['沟通 / 未读', inbox + '&unread=1', byText('.mail-conversation-row', 'Fixture enquiry 0')],
    [
      '沟通 / 已有回信筛选',
      inbox + '&hasReply=1',
      byText('.mail-conversation-row', 'Fixture enquiry 0'),
    ],
    [
      '沟通 / 稍后处理',
      inbox + '&folder=later',
      byText('.mail-conversation-list', '没有符合筛选的会话'),
    ],
    [
      '沟通 / 已处理',
      inbox + '&folder=done',
      byText('.mail-conversation-list', '没有符合筛选的会话'),
    ],
    [
      '沟通 / 关键词搜索',
      inbox + '&q=Fixture+enquiry+0',
      byText('.mail-conversation-row', 'Fixture enquiry 0'),
    ],
    [
      '沟通 / 输入关键词搜索',
      inbox,
      '.mail-conversation-row-subject[title="Benchmark reply 15"]',
      fill('搜索邮件会话', 'Benchmark reply 15'),
      '.mail-conversation-row',
    ],
    [
      '沟通 / 输入关键词搜索第二封',
      inbox,
      '.mail-conversation-row-subject[title="Benchmark reply 295"]',
      fill('搜索邮件会话', 'Benchmark reply 295'),
      '.mail-conversation-row',
    ],
    [
      '沟通 / 输入关键词搜索无匹配',
      inbox,
      byText('.mail-conversation-list', '没有符合筛选的会话'),
      fill('搜索邮件会话', 'fixture-no-matching-mail'),
      '.mail-conversation-row',
    ],
    [
      '沟通 / 待审草稿',
      inbox + '&folder=review',
      byText('.mail-conversation-row', 'Fixture enquiry 0'),
    ],
    [
      '沟通 / 待审草稿正文',
      thread(0) + '&folder=review',
      byText(tbody, 'Fixture original mail body 0'),
    ],
    ['沟通 / 会话正文', thread(0), byText(tbody, 'Fixture original mail body 0')],
    ['沟通 / 第二邮箱正文', thread(1), byText(tbody, 'Fixture original mail body 1')],
    [
      '沟通 / 从会话列表换邮件',
      inbox + '&thread=' + threadIds[0],
      byText(tbody, 'Fixture original mail body 1'),
      (p) => p.locator('.mail-conversation-row').filter({ hasText: 'Fixture enquiry 1' }).click(),
      byText(tbody, 'Fixture original mail body 0'),
    ],
    [
      '沟通 / 从会话列表换邮件回到第一邮箱',
      inbox + '&thread=' + threadIds[1],
      byText(tbody, 'Fixture original mail body 0'),
      (p) => p.locator('.mail-conversation-row').filter({ hasText: 'Fixture enquiry 0' }).click(),
      byText(tbody, 'Fixture original mail body 1'),
    ],
    [
      '沟通 / 联系人资料',
      thread(0),
      '[aria-label="联系人及接待设置"] h3',
      click('联系人资料'),
      byText(tbody, 'Fixture original mail body 0'),
    ],
    [
      '沟通 / 草稿回读与回复编辑',
      thread(0),
      byText('[aria-label="回复正文"]', 'Fixture reply draft 0 <check>'),
    ],
    [
      '沟通 / 第二邮箱格式化草稿',
      thread(1),
      byText('[aria-label="回复正文"]', 'Fixture formatted draft 1'),
    ],
    [
      '沟通 / 内部备注编辑',
      thread(0),
      '[aria-label="内部备注正文"]',
      click('内部备注'),
      byText(tbody, 'Fixture original mail body 0'),
    ],
    [
      '沟通 / 稍后处理选项',
      thread(0),
      byText('.inbox-popover button', '24 小时后'),
      click('稍后处理'),
      byText(tbody, 'Fixture original mail body 0'),
    ],
    ['沟通 / 会话翻页', inbox, byText('.inbox-pager span', '2 /'), click('下一页'), '.inbox-pager'],
    ['沟通 / 邮箱管理', mailbox, byText('.outreach-mailbox-card h3', 'sales@bench.example')],
    [
      '沟通 / 添加邮箱',
      mailbox,
      'dialog[open] input[type="email"]',
      click('添加邮箱'),
      '.outreach-mailbox-card',
    ],
    [
      '沟通 / 批量导入邮箱',
      mailbox,
      'dialog[open] .outreach-import-row input[type="email"]',
      click('批量导入'),
      '.outreach-mailbox-card',
    ],
    [
      '沟通 / 邮箱标签',
      mailbox,
      byText('dialog[open]', 'Fixture sales tag'),
      click('邮箱标签'),
      '.outreach-mailbox-card',
    ],
    ['沟通 / 邮箱设置', mailbox + '&mailboxId=bench-sales', byText('dialog[open]', '邮箱设置')],
    ['沟通 / 自动回复', studio, byText('.reply-studio', 'sales@bench.example')],
    [
      '沟通 / 自动回复知识范围',
      studio + '&section=knowledge',
      '.reply-studio details[open] .fin-rule-body',
    ],
    [
      '沟通 / 自动回复试运行表单',
      studio,
      '.studio-preview textarea',
      click('试运行'),
      '.studio-config',
    ],
    ['沟通 / 触达计划', campaigns, '.outreach-campaign-table tbody tr'],
    [
      '沟通 / 历史计划',
      campaigns,
      byText('.outreach-campaign-table tbody tr', 'Plan 0'),
      click('历史计划'),
      '.outreach-campaign-table tbody tr',
    ],
    [
      '沟通 / 已删除计划',
      campaigns,
      byText('.outreach-records', '暂无已删除计划'),
      click('已删除'),
      '.outreach-campaign-table tbody tr',
    ],
    [
      '沟通 / 公司试发历史',
      campaigns,
      byText('.outreach-records', '暂无公司试发计划'),
      click('公司试发'),
      '.outreach-campaign-table tbody tr',
    ],
    [
      '沟通 / 搜索计划',
      campaigns,
      byText('.outreach-campaign-table tbody tr', 'Plan 17'),
      fill('搜索计划名称', 'Plan 17'),
      '.outreach-campaign-table tbody tr',
    ],
    [
      '沟通 / 新建计划',
      campaigns,
      'dialog[open] .location-select input',
      click('新建计划'),
      '.outreach-campaign-table tbody tr',
    ],
    ['沟通 / 计划概况', campaigns + '&campaignId=plan-1', 'dialog[open] .sequence-picker'],
    [
      '沟通 / 删除计划确认',
      campaigns + '&campaignId=plan-1',
      byText('dialog[open] h2', '删除触达计划'),
      (p) => p.getByRole('dialog').getByRole('button', { name: '删除计划', exact: true }).click(),
      'dialog[open] .sequence-picker',
    ],
    [
      '沟通 / 取消计划确认',
      campaigns + '&campaignId=plan-1',
      byText('dialog[open] h2', '取消触达计划'),
      (p) => p.getByRole('dialog').getByRole('button', { name: '取消计划', exact: true }).click(),
      'dialog[open] .sequence-picker',
    ],
    [
      '沟通 / 计划客户跟进',
      campaigns + '&campaignId=plan-1&campaignTab=followups',
      '.sequence-recipients tbody tr',
    ],
    [
      '沟通 / 计划首封邮件',
      campaigns + '&campaignId=plan-1&campaignTab=followups',
      byText('dialog[open] .mail-conversation-body', 'Fixture campaign first body 1149'),
      (p) =>
        p
          .getByRole('row', { name: /buyer1149@example.test/ })
          .getByRole('button', { name: '查看首封' })
          .click(),
      byText('.sequence-recipients tbody tr', 'buyer1149@example.test'),
    ],
    [
      '沟通 / 计划首封邮件第二个计划',
      campaigns + '&campaignId=plan-2&campaignTab=followups',
      byText('dialog[open] .mail-conversation-body', 'Fixture campaign first body 1191'),
      (p) =>
        p
          .getByRole('row', { name: /buyer1191@example.test/ })
          .getByRole('button', { name: '查看首封' })
          .click(),
      byText('.sequence-recipients tbody tr', 'buyer1191@example.test'),
    ],
    ['沟通 / 跟进序列', sequences, '.sequence-mailbox select:has(option[value="bench-sales"])'],
    [
      '沟通 / 邮箱序列规则',
      sequences,
      '.sequence-policy ol li',
      select('发件邮箱', 'bench-sales'),
      '.sequence-mailbox select:has(option[value="bench-sales"])',
    ],
    [
      '沟通 / 编辑序列',
      sequences,
      'dialog[open] .sequence-picker',
      async (p) => {
        await select('发件邮箱', 'bench-sales')(p);
        await waitPaint(p, '.sequence-policy ol li');
        await click('编辑序列')(p);
      },
      '.sequence-mailbox select:has(option[value="bench-sales"])',
    ],
    ['获客 / 新建任务', '/automation', '.acq-summary-count'],
    [
      '获客 / 定时获客表单',
      '/automation',
      '.acq-schedule-config select',
      (p) => p.getByRole('radio', { name: '定时获客' }).check(),
      '.acq-summary-count',
    ],
    [
      '获客 / 不存在的定时计划',
      '/automation?edit=fixture-no-plan',
      byText('.acq-notice[role="status"] a', '返回定时计划'),
    ],
    ['获客 / 定时计划', plan, byText('.schedule-card h2', 'Fixture Australia schedule')],
    [
      '获客 / 定时计划本轮详情',
      plan,
      result('Acquired company 0'),
      click('查看本轮任务 · 新增 100 家'),
      byText('.schedule-card h2', 'Fixture Australia schedule'),
    ],
    [
      '获客 / 已关闭计划',
      plan,
      byText('.schedule-card h2', 'Fixture closed schedule'),
      click('已关闭计划'),
      '.schedule-card',
    ],
    ['获客 / 编辑定时计划', '/automation?edit=bench-plan', byText('button', '保存计划修改')],
    ['获客 / 执行列表', runs, byText('.acq-execution-heading', 'Australia')],
    ['获客 / 大任务详情', detail, result('Acquired company 0')],
    ['获客 / 小任务详情', runs + '&job=bench-small', result('Small batch company')],
    [
      '获客 / 列表展开详情',
      runs,
      result('Acquired company 0'),
      clickOn('#acquisition-record-bench-large .acq-execution-heading'),
      '#acquisition-record-bench-large .acq-execution-heading',
    ],
    [
      '获客 / 详情新增翻页',
      detail,
      result('Acquired company 50'),
      clickOn('[aria-label^="本轮新增（"] button:last-child'),
      result('Acquired company 0'),
    ],
    [
      '获客 / 详情其他结果',
      detail,
      result('Acquired company 100'),
      clickOn('summary:has-text("其他处理结果")'),
      result('Acquired company 0'),
    ],
    [
      '获客 / 待核实企业详情',
      detail,
      '.website-correction-form input[type="url"]',
      async (p) => {
        await clickOn('summary:has-text("其他处理结果")')(p);
        await clickOn('summary:has-text("更正企业官网并重新核实")')(p);
      },
      result('Acquired company 0'),
    ],
    [
      '获客 / 详情搜索词产出',
      detail,
      byText('.keyword-effect-table tbody tr', 'Fixture keyword 0'),
    ],
    [
      '获客 / 实际新增',
      runs + '&view=captures',
      byText('.acq-capture-table tbody tr', 'acquired-0.example'),
    ],
    ['素材 / 数据集', '/materials', byText('.kb-table tbody tr', 'Fixture blinds guide')],
    ['素材 / 文件详情', material, byText('.kb-document-head h1', 'Fixture blinds guide')],
    ['素材 / 查看原文', material + '&sourcePage=1', byText('.kb-aside', 'Fixture original text')],
    [
      '素材 / 从详情查看原文',
      material,
      byText('.kb-aside', 'Fixture original text'),
      click('查看原文'),
      '.kb-document-head h1',
    ],
    ['素材 / 搜索测试', '/materials?tab=test', '.kb-test select:has(option[value="bench-sales"])'],
    [
      '素材 / 导入表单',
      '/materials',
      byText('dialog[open] h2', '导入本地文件'),
      click('新建 / 导入'),
      '.kb-table tbody tr',
    ],
    ['API / 搜索', '/settings', byText('.connection-group h2', '官网搜索')],
    ['API / 飞书', '/settings?tab=feishu', byText('.connection-group h2', '客户入库')],
    ['API / 大语言模型', '/settings?tab=models', byText('.connection-group h2', '企业研究')],
    ['旧入口 / 运营报告', '/reports', '[aria-label="今日待处理"] .ov-operation-item'],
    ['旧入口 / 跟进任务', '/tasks', rows],
    ['旧入口 / 触达计划', '/campaigns', '.outreach-campaign-table tbody tr'],
    ['空状态 / 未知页面', '/fixture-unknown-page', '.not-found h1'],
  ];
  const chosen = cases.filter(
    ([label]) =>
      !process.env.BENCH_PAGE_MATCH || new RegExp(process.env.BENCH_PAGE_MATCH, 'u').test(label),
  );
  const coldRuns = Number(process.env.BENCH_COLD_RUNS || 2);
  const warmRuns = Number(process.env.BENCH_WARM_RUNS || 3);
  const failures = [];
  const eventLoop = monitorEventLoopDelay({ resolution: 20 });
  eventLoop.enable();
  for (const [label, path, ready, action, parent] of chosen) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    page.on('pageerror', (error) => errors.push(error.message));
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: 1250000,
      uploadThroughput: 1250000,
    });
    const cold = [],
      warm = [],
      includingParent = [];
    try {
      for (let i = 0; i < coldRuns + warmRuns; i++) {
        eventLoop.reset();
        if (i < coldRuns) {
          await session.send('Network.clearBrowserCache');
          await context.clearCookies();
        }
        const response = await page.goto(base + path, { waitUntil: 'commit', timeout: 8000 });
        if (!response?.ok()) throw new Error('HTTP ' + response?.status());
        if (action) {
          await waitPaint(page, '#root[data-interactive]' + (parent ? ' ' + parent : ''));
          await page.evaluate(() => {
            window.benchActionStart = performance.now();
          });
          await action(page);
        }
        const timing = await waitPaint(page, ready);
        const elapsed = timing.action ?? timing.page;
        const measured = parentBudgetCases.has(label) ? timing.page : elapsed;
        (i < coldRuns ? cold : warm).push(elapsed);
        if (timing.action != null) includingParent.push(timing.page);
        if (measured > 800 || process.env.BENCH_TRACE === '1')
          console.log(
            'TRACE',
            label,
            JSON.stringify({
              sample: i + 1,
              timing,
              loopMs: Math.ceil(eventLoop.max / 1e6),
              resources: await browserTrace(page),
            }),
          );
      }
      console.log('CASE', JSON.stringify({ label, cold, warm, includingParent }));
      const max = Math.max(
        ...(parentBudgetCases.has(label) ? includingParent : [...cold, ...warm]),
      );
      if (max > 800) failures.push(label + ' ' + max + ' ms');
    } catch (error) {
      const state = await page
        .locator('main')
        .innerText({ timeout: 350 })
        .catch(() => '');
      console.log(
        'ERROR',
        JSON.stringify({
          label,
          reason: error.message.split('\n').filter(Boolean).slice(0, 5),
          state: state.slice(0, 650),
          pageErrors: errors.slice(-2),
          loopMs: Math.ceil(eventLoop.max / 1e6),
          resources: await browserTrace(page).catch(() => []),
        }),
      );
      failures.push(label + ' 未显示所需内容');
    } finally {
      await context.close();
    }
  }
  eventLoop.disable();
  console.log(
    'MATRIX',
    JSON.stringify({ selected: chosen.length, failures, errors: [...new Set(errors)] }),
  );
  if ((failures.length || errors.length) && !process.argv.includes('--report-only'))
    process.exitCode = 1;
}
