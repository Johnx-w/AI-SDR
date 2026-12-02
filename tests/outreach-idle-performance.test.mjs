import test from 'node:test';
import assert from 'node:assert/strict';
import { OutreachService } from '../server/outreach-service.mjs';
import { OutreachFollowUps } from '../server/outreach-follow-ups.mjs';
import { saveSequencePolicy } from '../server/outreach-sequence-policy.mjs';
import { defaultTemplate } from '../src/domain/sequence-email.mjs';
import { outreachProductScope } from '../server/outreach-content.mjs';

test('首发准备只读取当前获客轮次确认的客户，包括空轮次', async (t) => {
  const loadLeads = t.mock.fn(async () => []);
  const service = new OutreachService({ loadLeads, mailboxes: { list: () => [] } });
  t.after(() => service.close());
  for (const [id, customerIds] of [
    ['north', ['north-a', 'north-b']],
    ['south', ['south-a']],
    ['empty', []],
  ]) {
    const campaign = service.putCampaign({
      id,
      scope: 'local',
      mode: 'production',
      status: 'active',
      revision: 1,
      acquisitionSource: { roundId: id },
      customerIds,
      mailboxIds: [],
      filters: { products: [] },
      baselineCustomerIds: [],
      includeExisting: true,
    });
    assert.deepEqual(await service.candidates(campaign), { eligible: [], blocked: [] });
  }
  assert.deepEqual(
    loadLeads.mock.calls.map(({ arguments: args }) => args),
    [[['north-a', 'north-b']], [['south-a']], [[]]],
  );
});

test('同步两个首发来源只读取一次当前发件邮箱和产品', async (t) => {
  const mailboxes = { list: () => [] };
  const service = new OutreachService({
    mailboxes,
    acquisitionSources: () => [
      { jobId: 'first', scope: 'local', status: 'active', customerIds: ['north'] },
      { jobId: 'second', scope: 'local', status: 'paused', customerIds: ['south'] },
      { jobId: 'control', scope: 'other', status: 'active', customerIds: ['other'] },
    ],
  });
  t.after(() => service.close());
  const readMailboxes = t.mock.method(mailboxes, 'list');
  const readProducts = t.mock.method(service, 'salesProducts');
  service.syncAcquisition();
  assert.deepEqual(service.campaign('acquisition-first').customerIds, ['north']);
  assert.deepEqual(service.campaign('acquisition-second').customerIds, ['south']);
  assert.equal(
    service.campaigns().some(({ id }) => id === 'acquisition-control'),
    false,
  );
  assert.equal(readMailboxes.mock.callCount(), 1);
  assert.equal(readProducts.mock.callCount(), 1);
});

test('idle outreach ticks count history without loading historical message bodies', async () => {
  const service = new OutreachService({ mailboxes: { list: () => [] } });
  const now = new Date().toISOString();
  service.putCampaign({
    id: 'history',
    mode: 'production',
    status: 'active',
    scope: 'local',
    continuous: true,
    lastRefreshAt: now,
    targetCount: 100,
  });
  for (const status of ['accepted', 'cancelled', 'unknown', 'blocked', 'skipped'])
    service.putDelivery({
      id: status,
      campaignId: 'history',
      mode: 'production',
      status,
      ...(status === 'unknown' ? { reconciliation: { at: now, result: 'unconfirmed' } } : {}),
      bodyText: status === 'blocked' ? 'Pending review' : 'HISTORICAL_MESSAGE_BODY',
    });
  const db = service.db;
  let historicalBodiesRead = 0;
  service.db = {
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        get: (...args) => statement.get(...args),
        run: (...args) => statement.run(...args),
        all(...args) {
          const rows = statement.all(...args);
          historicalBodiesRead += rows.filter((row) =>
            row.data?.includes('HISTORICAL_MESSAGE_BODY'),
          ).length;
          return rows;
        },
      };
    },
  };
  try {
    await service.runTick();
    assert.deepEqual(service.campaigns()[0].stats, {
      draft: 0,
      queued: 0,
      accepted: 1,
      failed: 0,
      unknown: 1,
      blocked: 1,
      skipped: 1,
      sending: 0,
    });
    assert.equal(
      historicalBodiesRead,
      0,
      'idle ticks must not load completed/cancelled mail bodies',
    );
  } finally {
    service.db = db;
    await service.close();
  }
});

test('未来十二步逐客户检查接管和退订，不加载全部跟进记录或发送邮件', async (t) => {
  const now = Date.UTC(2026, 1, 1);
  const mailbox = {
    id: 'team',
    email: 'team@example.org',
    displayName: 'Team',
    signature: 'Team sales',
    configured: true,
    smtpStatus: 'connected',
    productIds: ['sample'],
  };
  const send = t.mock.fn();
  const product = { id: 'sample', status: 'approved', englishName: 'Roller blinds' };
  const service = new OutreachService({
    now: () => now,
    mailboxes: { list: () => [mailbox], get: () => mailbox, send },
    products: () => [product],
    customerMailState: (id) => ({
      context: { doNotContact: id === 'unsubscribed' },
      conversations: id === 'managed' ? [{ ownership: 'human' }] : [],
      demands: [],
    }),
  });
  t.after(() => service.close());
  const campaign = service.putCampaign({
    id: 'campaign',
    scope: 'local',
    mode: 'production',
    status: 'active',
    mailboxIds: [mailbox.id],
    filters: { products: [product.id] },
    productScopes: [outreachProductScope(product)],
    revision: 1,
    approvedRevision: 1,
    followUpEnabled: true,
  });
  saveSequencePolicy(service, {
    mailboxId: mailbox.id,
    revision: 1,
    name: '十二步',
    steps: Array.from({ length: 12 }, (_, i) => ({
      day: i + 1,
      instruction: '确认需求',
      template: defaultTemplate(false),
    })),
  });
  for (const customerId of ['interested', 'managed', 'unsubscribed']) {
    const to = customerId + '@buyer.example';
    const first = service.putDelivery({
      id: customerId,
      customerId,
      campaignId: campaign.id,
      status: 'accepted',
      mode: 'production',
      mailboxId: mailbox.id,
      from: mailbox.email,
      to,
      messageId: '<' + customerId + '@example.org>',
      sentAt: new Date(now).toISOString(),
      candidate: { customerId, to },
      subject: 'Specifications',
      bodyText: 'Here are the specifications.',
    });
    service.followUps.schedule(first, campaign);
  }
  const fullReads = t.mock.method(service.followUps, 'all');
  const fullPendingReads = t.mock.method(service.followUps, 'pending');
  const checks = t.mock.method(service.followUps, 'guard');
  const foreground = new Promise((resolve) => setImmediate(() => resolve(checks.mock.callCount())));
  const backlog = service.followUps.tick();
  assert.ok((await foreground) < 36, 'the event loop must run before the full backlog is checked');
  await backlog;
  assert.equal(checks.mock.callCount(), 36);
  assert.equal(fullReads.mock.callCount(), 0);
  assert.equal(fullPendingReads.mock.callCount(), 0);
  assert.equal(send.mock.callCount(), 0);
  assert.deepEqual(
    service.followUps.pending().map((step) => step.customerId),
    Array(12).fill('interested'),
  );
  assert.equal(
    service.db.prepare("SELECT count(*) AS n FROM outreach_followups WHERE state='cancelled'").get()
      .n,
    24,
  );
});

test('待追信暂停原因未变化时，后台轮询不重复投影', async (t) => {
  const recordFollowUp = t.mock.fn();
  const now = Date.UTC(2026, 10, 30);
  const service = new OutreachService({
    now: () => now,
    mailboxes: { list: () => [], get: () => null },
    recordFollowUp,
  });
  t.after(() => service.close());
  service.putCampaign({ id: 'paused', status: 'paused', scope: 'local', followUpEnabled: true });
  for (const id of ['first', 'second', 'future']) {
    service.putDelivery({ id, campaignId: 'paused', status: 'accepted' });
    service.followUps.put({
      id,
      firstId: id,
      campaignId: 'paused',
      status: 'pending',
      reason: '等待计划恢复、发送时段或邮箱额度',
      dueAt: new Date(now + (id === 'future' ? 60000 : 0)).toISOString(),
    });
  }
  await service.tick();
  await service.tick();
  assert.deepEqual(recordFollowUp.mock.calls.map(({ arguments: [item] }) => item.id).sort(), [
    'first',
    'future',
    'second',
  ]);
  for (const id of ['first', 'second', 'future']) assert.ok(service.followUps.get(id).mirroredAt);
});

test('启动只读发送中的追信，按保存的状态保留其他历史', async (t) => {
  const service = new OutreachService({ mailboxes: { list: () => [] } });
  t.after(() => service.close());
  const insert = service.db.prepare('INSERT INTO outreach_followups VALUES(?,?,?)');
  for (const id of ['interrupted-a', 'interrupted-b'])
    insert.run(id, 'sending', JSON.stringify({ id, status: 'sending' }));
  insert.run('already-accepted', 'sending', '{"id":"already-accepted","status":"accepted"}');
  insert.run(
    'history',
    'accepted',
    '{"id":"history","status":"accepted","bodyText":"HISTORICAL_MESSAGE_BODY"}',
  );
  const prepare = service.db.prepare.bind(service.db);
  let historicalBodiesRead = 0;
  t.mock.method(service.db, 'prepare', (sql) => {
    const statement = prepare(sql);
    if (sql.startsWith('SELECT data FROM outreach_followups')) {
      const all = statement.all.bind(statement);
      t.mock.method(statement, 'all', (...args) => {
        const rows = all(...args);
        historicalBodiesRead += rows.filter((row) =>
          row.data.includes('HISTORICAL_MESSAGE_BODY'),
        ).length;
        return rows;
      });
    }
    return statement;
  });
  const recovered = new OutreachFollowUps(service);
  assert.equal(historicalBodiesRead, 0);
  assert.equal(recovered.get('interrupted-a').status, 'unknown');
  assert.equal(recovered.get('interrupted-b').status, 'unknown');
  assert.equal(recovered.get('already-accepted').status, 'accepted');
  assert.equal(recovered.get('history').bodyText, 'HISTORICAL_MESSAGE_BODY');
});

test('追信镜像按批让出，维护后重试失败项和未处理的后续项', async (t) => {
  const updatedAt = '2026-12-01T12:00:00.000Z';
  let maintaining = false;
  let failOnce = true;
  const calls = [];
  const service = new OutreachService({
    mailboxes: { list: () => [] },
    isMaintaining: () => maintaining,
    recordFollowUp: (item) => {
      calls.push(item.id);
      if (item.id === 'retry' && failOnce) {
        failOnce = false;
        setImmediate(() => (maintaining = true));
        throw new Error('mirror unavailable');
      }
    },
  });
  t.after(() => service.close());
  service.putDelivery({ id: 'first', campaignId: 'campaign', status: 'accepted' });
  const items = ['retry', 'done', ...Array.from({ length: 32 }, (_, i) => 'queued-' + i)];
  const insert = service.db.prepare('INSERT INTO outreach_followups VALUES(?,?,?)');
  for (const id of items)
    insert.run(
      id,
      'accepted',
      JSON.stringify({
        id,
        firstId: 'first',
        status: 'accepted',
        updatedAt,
        ...(id === 'done' ? { mirroredAt: updatedAt } : {}),
      }),
    );

  await service.followUps.tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(maintaining, true);
  assert(calls.includes('queued-0'));
  assert(!calls.includes('queued-31'));
  assert.equal(service.followUps.get('retry').mirroredAt, undefined);
  assert.equal(service.followUps.get('queued-31').mirroredAt, undefined);
  assert.equal(service.followUps.get('queued-0').mirroredAt, updatedAt);
  assert.equal(service.followUps.get('done').mirroredAt, updatedAt);

  maintaining = false;
  await service.followUps.tick();
  assert.equal(calls.filter((id) => id === 'retry').length, 2);
  assert.equal(calls.filter((id) => id === 'queued-0').length, 1);
  assert.equal(calls.filter((id) => id === 'queued-31').length, 1);
  assert(!calls.includes('done'));
  for (const id of items) assert.equal(service.followUps.get(id).mirroredAt, updatedAt);
});
