import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { BatchJobs } from '../server/batch-jobs.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import { TradeDocuments } from '../server/trade-documents.mjs';
import { updateThreadWorkflow } from '../server/mail-thread-workflow.mjs';
import {
  startTradeDocumentFixture,
  createSeller,
  tradeUsers,
  tradeRoot,
} from './helpers/trade-document-fixture.mjs';

const day = 86400000;
const at = Date.now();
const midnight = Math.floor((at + 8 * 3600000) / day) * day - 8 * 3600000;
const stamp = (ms) => new Date(ms).toISOString();
const today = stamp(Math.floor((midnight + at) / 2));
const prior = stamp(midnight - 2 * day);
const backlog = stamp(midnight - 45 * day);

test('运营总览待办保留积压，期间成果等于各自明细并按身份隔离', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'overview-151-'));
  const appEnv = { BATCH_DB_PATH: join(dir, 'jobs.sqlite') };
  const scope = createHash('sha256')
    .update(JSON.stringify(['', '']))
    .digest('hex');
  const jobs = new BatchJobs({ path: appEnv.BATCH_DB_PATH, scope });
  for (const [id, when, workScope] of [
    ['north-run', today, scope],
    ['south-run', prior, scope],
    ['old-run', backlog, scope],
    ['outside-run', today, 'other'],
  ]) {
    jobs.db.prepare('INSERT INTO jobs VALUES(?,?,?,?)').run(
      id,
      id,
      'fixture',
      JSON.stringify({
        id,
        scope: workScope,
        createdAt: when,
        updatedAt: today,
        status: 'completed',
        countPolicy: 'broad-business-v1',
        input: { country: id.endsWith('north-run') ? 'AU' : 'GB' },
      }),
    );
    jobs.db
      .prepare('INSERT INTO handoff_entities VALUES(?,?,?,?)')
      .run(
        workScope,
        id.replace('-run', '-capture'),
        id + '.example',
        JSON.stringify({ count_policy: 'broad-business-v1', captured_at: when, created_job: id }),
      );
  }
  jobs.close();

  const north = { id: 'north', email: 'north@sender.example', configured: true };
  const south = { id: 'south', email: 'south@sender.example', configured: true };
  const empty = { id: 'empty', email: 'empty@sender.example', configured: true };
  const mailboxes = {
    list: () => [north, south, empty],
    send: assert.fail,
    readMailbox: assert.fail,
  };
  const service = new OutreachService({ mailboxes, getScope: () => scope });
  // Independent original headers for first inquiry, follow-up reply, an answered control and a completed control.
  function inbound(box, suffix, when, input = {}) {
    const sender = suffix + '@buyer.example';
    const messageId = '<' + suffix + '@buyer.example>';
    service.conversations.putMessage(box, {
      messageId,
      direction: 'inbound',
      source: 'imap',
      deliveryStatus: 'received',
      from: sender,
      to: box.email,
      subject: '客户来信 ' + suffix,
      bodyText: 'Could you tell me more about your production capacity?',
      occurredAt: when,
      ...input,
    });
    const thread = service.conversations
      .list({ mailboxId: box.id })
      .items.find((item) => item.participant === sender);
    return { sender, messageId, threadId: thread.id };
  }
  const openNorth = inbound(north, 'north-backlog', backlog);
  const openSouth = inbound(south, 'south-new', today, { inReplyTo: '<former@sender.example>' });
  const complete = inbound(north, 'completed', prior);
  updateThreadWorkflow(service.db, complete.threadId, { state: 'done' }, at);
  const snoozed = inbound(north, 'snoozed', today);
  updateThreadWorkflow(
    service.db,
    snoozed.threadId,
    { state: 'later', snoozeUntil: stamp(at + day) },
    at,
  );
  const handled = inbound(south, 'answered', prior);
  service.conversations.putMessage(south, {
    direction: 'outbound',
    source: 'imap',
    deliveryStatus: 'sent',
    from: south.email,
    to: handled.sender,
    subject: 'Answered',
    messageId: '<responded@sender.example>',
    inReplyTo: handled.messageId,
    occurredAt: today,
  });

  service.putCampaign({ id: 'period-campaign', mode: 'production', scope, name: '实测计划' });
  for (const [id, box, when] of [
    ['north', north, today],
    ['south', south, prior],
  ]) {
    service.putDelivery({
      id: 'first-' + id,
      campaignId: 'period-campaign',
      mode: 'production',
      customerId: id,
      companyName: 'Company ' + id,
      mailboxId: box.id,
      from: box.email,
      to: id + '@buyer.example',
      subject: '真实首封 ' + id,
      status: 'accepted',
      sentAt: when,
      messageId: '<first-' + id + '@sender.example>',
    });
    service.followUps.put({
      id: 'exception-' + id,
      firstId: 'first-' + id,
      campaignId: 'period-campaign',
      customerId: id,
      mailboxId: box.id,
      from: box.email,
      to: id + '@buyer.example',
      status: id === 'north' ? 'unknown' : 'failed',
      dueAt: backlog,
      step: 1,
    });
  }
  service.followUps.put({
    id: 'quiet',
    firstId: 'first-north',
    campaignId: 'period-campaign',
    customerId: 'north',
    mailboxId: north.id,
    from: north.email,
    to: 'north@buyer.example',
    status: 'pending',
    dueAt: stamp(at + day),
    step: 2,
  });
  const fixture = await startTradeDocumentFixture({
    env: appEnv,
    outreachServiceFactory: () => service,
  });
  t.after(async () => {
    await fixture.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const req = fixture.request;
  const seller = await createSeller(randomUUID(), 'Fixture Seller', 'Account ending 1000', [
    '#cc0000',
    '#00cc00',
    '#0000cc',
  ]);
  assert.equal(
    (
      await req('admin', '/settings', 'PUT', {
        revision: 0,
        defaultSellerId: seller.id,
        sellers: [seller],
        terms: { currency: 'USD' },
      })
    ).status,
    200,
  );
  const draft = (number, type = 'QUOTATION') => ({
    number,
    type,
    buyer: number + ' buyer',
    title: number,
    issueDate: today.slice(0, 10),
    currency: 'USD',
    items: [{ product: 'Quality confirmation', quantity: 1, unitPrice: 2, unit: 'PCS' }],
  });
  const approval = async (actor, number, type) => {
    const response = await req(actor, '', 'POST', draft(number, type));
    assert.equal(response.status, 201, response.value.error);
    return (
      await req(actor, '/' + response.value.document.id + '/submit-approval', 'POST', {
        version: response.value.document.version,
      })
    ).value.document;
  };
  const quoteNorth = await approval('writer', 'Q-151-NORTH');
  const quoteSouth = await approval('admin', 'Q-151-SOUTH');
  const exported = await approval('admin', 'PI-151-EXPORTED', 'PI');
  assert.equal(
    (
      await req('admin', '/' + exported.id + '/approve', 'POST', {
        version: exported.version,
      })
    ).status,
    200,
  );
  assert.equal((await req('admin', '/' + exported.id + '/pdf', 'POST')).status, 200);
  // Keep creation independent of export in the clock/cohort assertions.
  const db = new DatabaseSync(fixture.path);
  try {
    db.prepare('UPDATE trade_documents SET created_at=? WHERE id=?').run(today, quoteNorth.id);
    db.prepare('UPDATE trade_documents SET created_at=? WHERE id=?').run(prior, quoteSouth.id);
    db.prepare('UPDATE trade_documents SET created_at=?,exported_at=? WHERE id=?').run(
      backlog,
      today,
      exported.id,
    );
  } finally {
    db.close();
  }
  await req('admin', '/imports?mode=document');
  const readModels = new DatabaseSync(fixture.path);
  try {
    const insert = readModels.prepare(`INSERT INTO trade_document_imports
      (scope,id,owner,mode,hash,name,content_type,size,status,revision,updated_at,data,original)
      VALUES(?,?,?,?,?,?,?,1,?,1,?,'{}',?)`);
    for (const [owner, mode, status, name] of [
      ['writer', 'document', 'needs_review', 'north-review.pdf'],
      ['admin', 'ocr', 'needs_review', 'south-review.png'],
      ['writer', 'document', 'failed', 'not-a-review.pdf'],
    ]) {
      insert.run(
        fixture.scope,
        randomUUID(),
        owner,
        mode,
        name,
        name,
        'application/octet-stream',
        status,
        backlog,
        Buffer.from([0]),
      );
    }
  } finally {
    readModels.close();
  }

  const overview = async (actor, p = '7d', time = stamp(at + 1000)) => {
    const response = await req(
      actor,
      '/api/v1/overview?' + new URLSearchParams({ period: p, asOf: time }),
    );
    assert.equal(response.status, 200);
    return response.value;
  };
  const counts = (items) =>
    Object.fromEntries(Object.entries(items).map(([id, row]) => [id, row.count]));
  const result = await overview('admin');
  const { actions, results, mailTotals } = result.operations;
  assert.deepEqual(counts(actions), {
    incoming: 2,
    sendExceptions: 2,
    documentApproval: 2,
    documentImport: 1,
    documentOcr: 1,
  });
  assert.deepEqual(counts(results), {
    newCustomers: 2,
    acquisition: 2,
    mail: 2,
    quotes: 2,
    exportedDocuments: 1,
  });
  assert.equal(mailTotals.sent, 2);
  assert.equal(mailTotals.tracked, 0);

  const daily = (await overview('admin', 'today')).operations;
  assert.deepEqual(counts(daily.actions), counts(actions));
  assert.deepEqual(counts(daily.results), {
    newCustomers: 1,
    acquisition: 1,
    mail: 1,
    quotes: 1,
    exportedDocuments: 1,
  });
  const exactEnd = (await overview('admin', 'today', today)).operations;
  assert.equal(exactEnd.results.acquisition.count, 0);
  assert.equal(exactEnd.results.exportedDocuments.count, 0);

  const readLink = (path) => new URL(path, fixture.origin).searchParams;
  const pending = await req(
    'admin',
    '/api/v1/outreach/reply-history?' + readLink(actions.incoming.to),
  );
  assert.equal(pending.value.total, actions.incoming.count);
  assert.deepEqual(
    pending.value.items.map((item) => item.threadId).sort(),
    [openNorth.threadId, openSouth.threadId].sort(),
  );
  const exceptions = await req(
    'admin',
    '/api/v1/business/followups?' + readLink(actions.sendExceptions.to),
  );
  assert.deepEqual(exceptions.value.items.map((item) => item.id).sort(), [
    'exception-north',
    'exception-south',
  ]);
  assert.equal(exceptions.value.total, actions.sendExceptions.count);
  const runs = await req(
    'admin',
    '/api/v1/acquisition/jobs?' + readLink(results.acquisition.to) + '&view=records',
  );
  assert.deepEqual(runs.value.groups.history.items.map((job) => job.id).sort(), [
    'north-run',
    'south-run',
  ]);
  assert.equal(runs.value.groups.history.total, results.acquisition.count);
  const quoteDetails = await req('admin', tradeRoot + '?' + readLink(results.quotes.to));
  assert.deepEqual(quoteDetails.value.items.map((doc) => doc.number).sort(), [
    'Q-151-NORTH',
    'Q-151-SOUTH',
  ]);
  assert.equal(quoteDetails.value.total, results.quotes.count);
  const exportedList = await req('admin', tradeRoot + '?' + readLink(results.exportedDocuments.to));
  assert.deepEqual(
    exportedList.value.items.map((doc) => doc.number),
    ['PI-151-EXPORTED'],
  );
  assert.equal(exportedList.value.total, results.exportedDocuments.count);
  const mailList = await req('admin', '/api/v1/outreach/mail-return?' + readLink(results.mail.to));
  assert.equal(mailList.value.total, results.mail.count);
  assert.deepEqual(mailList.value.items.map((mail) => mail.subject).sort(), [
    '真实首封 north',
    '真实首封 south',
  ]);
  assert.deepEqual(result.captures.map((r) => r.customerId).sort(), [
    'north-capture',
    'south-capture',
  ]);

  const writer = (await overview('writer')).operations;
  assert.deepEqual(counts(writer.actions), {
    incoming: 2,
    sendExceptions: 2,
    documentApproval: 1,
    documentImport: 1,
    documentOcr: 0,
  });
  assert.deepEqual(counts(writer.results), {
    newCustomers: 2,
    acquisition: 2,
    mail: 2,
    quotes: 1,
    exportedDocuments: 0,
  });
  const reader = (await overview('reader')).operations;
  assert.equal(reader.actions.documentApproval.count, 0);
  assert.equal(reader.actions.documentImport.count, 0);
  const outside = (await overview('outside')).operations;
  for (const map of [outside.actions, outside.results])
    for (const group of Object.values(map).filter((item) => item.state === 'forbidden')) {
      assert.equal(group.count, null);
      assert.equal(group.to, null);
      assert.match(group.note, /没有单据平台权限/);
    }
  assert.equal(outside.actions.documentApproval.state, 'forbidden');
  assert.equal(outside.results.quotes.state, 'forbidden');
  const countDocuments = TradeDocuments.prototype.count;
  const fail = t.mock.method(TradeDocuments.prototype, 'count', function (viewer, filters) {
    if (filters.get('status') === 'pending_approval') throw new Error('fixture read failed');
    return countDocuments.call(this, viewer, filters);
  });
  const partial = (await overview('admin')).operations;
  assert.deepEqual(
    [partial.actions.documentApproval.state, partial.actions.documentApproval.count],
    ['unavailable', null],
  );
  assert.equal(partial.results.quotes.count, 2);
  fail.mock.restore();

  const browserPath = [
    process.env.MAIL_BROWSER_PATH,
    chromium.executablePath(),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
  ].find((file) => file && existsSync(file));
  await t.test(
    '桌面和手机正常导航可打开待办、期间成果和无权限状态',
    {
      skip: !browserPath || !existsSync('dist/index.html'),
      timeout: 45000,
    },
    async (child) => {
      const browser = await chromium.launch({ executablePath: browserPath });
      child.after(() => browser.close());
      for (const width of [1440, 390]) {
        const page = await browser.newPage({
          viewport: { width, height: 844 },
          isMobile: width === 390,
          hasTouch: width === 390,
          httpCredentials: { username: 'admin', password: tradeUsers.admin },
        });
        page.setDefaultTimeout(10000);
        await page.goto(fixture.origin);
        const tasks = page.getByRole('region', { name: '今日待处理' });
        const outcomes = page.getByRole('region', { name: '团队成果' });
        await tasks.getByRole('link', { name: /待处理来信.*2 项/ }).click();
        await page.getByText('客户来信 north-backlog', { exact: true }).waitFor();
        await page.getByText('客户来信 south-new', { exact: true }).waitFor();
        assert.equal(await page.getByText('客户来信 completed', { exact: true }).count(), 0);
        await page.goBack();
        await tasks.getByRole('link', { name: /发送异常待核实.*2 项/ }).click();
        await page.locator('.followup-row').filter({ hasText: 'Company north' }).waitFor();
        await page.locator('.followup-row').filter({ hasText: 'Company south' }).waitFor();
        await page.goBack();
        await tasks.getByRole('link', { name: /待审批单据.*2 项/ }).click();
        await page.getByText('Q-151-NORTH', { exact: false }).first().waitFor();
        await page.goBack();
        await tasks.getByRole('link', { name: /导入待校对.*1 项/ }).click();
        await page.getByText('north-review.pdf', { exact: false }).first().waitFor();
        await page.goBack();
        await tasks.getByRole('link', { name: /OCR 待校对.*1 项/ }).click();
        await page.getByText('south-review.png', { exact: false }).first().waitFor();
        await page.goBack();
        await page.getByLabel('成果统计期间').selectOption('today');
        await outcomes.getByRole('link', { name: /新增报价.*1 份/ }).waitFor();
        await tasks.getByRole('link', { name: /待处理来信.*2 项/ }).waitFor();
        await outcomes.getByRole('link', { name: /获客执行.*1 轮/ }).click();
        await page.getByText('截止时间不计入', { exact: false }).waitFor();
        await page.goBack();
        await outcomes.getByRole('link', { name: /外部客户发信/ }).click();
        await page.getByRole('heading', { name: '回流分析' }).waitFor();
        await page.goBack();
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        );
        await page.close();
      }
      const outside = await browser.newPage({
        httpCredentials: { username: 'outside', password: tradeUsers.outside },
      });
      await outside.goto(fixture.origin);
      const tasks = outside.getByRole('region', { name: '今日待处理' });
      await tasks.getByText('当前账号没有单据平台权限').first().waitFor();
      assert.equal(await tasks.getByRole('link', { name: /待审批单据/ }).count(), 0);
      await outside.close();
    },
  );

  const unconfigured = await startTradeDocumentFixture({ configured: false });
  t.after(unconfigured.close);
  const blank = (await unconfigured.request('admin', '/api/v1/overview')).value.operations;
  assert.equal(blank.actions.documentApproval.state, 'unconfigured');
  assert.equal(blank.actions.incoming.state, 'unconfigured');
  assert.equal(blank.results.newCustomers.count, 0);
  assert.equal(blank.results.acquisition.count, 0);
  assert.deepEqual(fixture.unexpected, []);

  const times = [];
  const sizes = [];
  // Representative identified backlog, including original bodies that must stay out of summary payloads.
  for (let i = 0; i < 1203; i++)
    service.conversations.putMessage(i % 2 ? north : south, {
      direction: 'inbound',
      source: 'imap',
      receivedAt: today,
      occurredAt: today,
      deliveryStatus: 'received',
      messageId: '<bulk-' + i + '@buyer.example>',
      from: 'bulk-' + i + '@buyer.example',
      to: i % 2 ? north.email : south.email,
      subject: 'Equipment technical question',
      bodyText: 'x'.repeat(8192),
    });
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    const measured = await overview('admin');
    times.push(performance.now() - start);
    sizes.push(Buffer.byteLength(JSON.stringify(measured)));
    assert.equal(measured.operations.actions.incoming.count, 1205);
    assert.equal(measured.operations.actions.sendExceptions.count, 2);
  }
  times.sort((a, b) => a - b);
  t.diagnostic(
    '1,208 封来信含 1,203 封 8 KiB 正文，总览 HTTP 中位 ' +
      times[5].toFixed(1) +
      ' ms，最慢 ' +
      times.at(-1).toFixed(1) +
      ' ms，响应最大 ' +
      Math.max(...sizes) +
      ' 字节',
  );
});
