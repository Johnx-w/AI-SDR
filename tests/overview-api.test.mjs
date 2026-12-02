import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { BatchJobs } from '../server/batch-jobs.mjs';
import { AcquisitionSchedules } from '../server/acquisition-schedules.mjs';
import { seedCustomers } from './helpers/customer-library.mjs';
import { withFeishuAuth } from './helpers/feishu.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withApp } from './helpers/http.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import { CustomerBusiness } from '../server/customer-business.mjs';

test('总览HTTP只读聚合真实客户与本地业务，不调用搜索、邮件或飞书', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'overview-customers-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const calls = [];
  const env = {
    LEAD_LIBRARY_DB_PATH: join(folder, 'library.sqlite'),
    CUSTOMER_BUSINESS_DB_PATH: join(folder, 'business.sqlite'),
    FEISHU_APP_ID: 'fixture-app',
    FEISHU_TABLE_ID: 'fixture-table',
    FEISHU_APP_SECRET: 'fixture-secret',
    FEISHU_APP_TOKEN: 'fixture-base',
  };
  seedCustomers(env, [
    { record_id: 'real-one', fields: { 公司名称: '已开发企业', 用户评级: 'A' } },
    { record_id: 'real-two', fields: { 公司名称: '已联系企业', 用户评级: 'B' } },
    { record_id: 'real-three', fields: { 公司名称: '无沟通企业', 用户评级: 'C' } },
  ]);
  const store = new CustomerBusiness({
    path: env.CUSTOMER_BUSINESS_DB_PATH,
    scope: 'fixture-base/fixture-table',
  });
  const updatedAt = '2026-10-24T21:00:00.000Z';
  for (const customerId of ['real-one', 'real-two']) {
    store.put('messages', {
      id: 'first-' + customerId,
      customerId,
      updatedAt,
      direction: 'outbound',
      deliveryStatus: 'accepted',
      actualConfirmed: true,
      classification: 'normal',
      body: 'first email ' + customerId,
    });
  }
  store.close();
  const reads = t.mock.method(CustomerBusiness.prototype, 'all');
  await withApp(
    {
      env,
      fetchImpl: withFeishuAuth(async (url, options) => {
        calls.push({ url: String(url), method: options?.method || 'GET' });
        assert.equal(new URL(url).origin, 'https://open.feishu.cn');
        return Response.json({
          code: 0,
          data: {
            items: [
              { record_id: 'real-one', fields: { 公司名称: '真实企业', 开发状态: '待开发' } },
            ],
            has_more: false,
          },
        });
      }),
    },
    async (root) => {
      const response = await fetch(
        root + '/api/v1/overview?period=7d&asOf=2026-10-25T02%3A00%3A00.000Z',
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result = await response.json();
      assert.equal(result.metrics.companies, 3);
      assert.equal(Object.hasOwn(result.metrics, 'activeDemands'), false);
      assert.equal(Object.hasOwn(result, 'stages'), false);
      assert.equal(result.metrics.dueTasks, 0);
      assert.equal(result.metrics.newCompanies, 0);
      assert.equal(result.asOf, '2026-10-25T02:00:00.000Z');
      assert.equal(result.sources.business.state, 'ready');
      assert.equal(result.sources.business.updatedAt, updatedAt);
      assert.deepEqual(
        result.priority.map((customer) => customer.customerId),
        ['real-three'],
      );
      assert.equal(result.coverage.recordedOnly, true);
      const readCount = reads.mock.calls.filter(
        ({ arguments: [kind] }) => kind === 'messages',
      ).length;
      assert.deepEqual(
        await (
          await fetch(root + '/api/v1/overview?period=7d&asOf=2026-10-25T02%3A00%3A00.000Z')
        ).json(),
        result,
      );
      assert.equal(
        reads.mock.calls.filter(({ arguments: [kind] }) => kind === 'messages').length,
        readCount,
        'repeated overview reads should not load complete message records',
      );
      assert.equal(calls.length, 0);
      assert.equal((await fetch(root + '/api/v1/overview', { method: 'POST' })).status, 405);
      assert.equal((await fetch(root + '/api/v1/overview?period=all')).status, 400);
      assert.equal((await fetch(root + '/api/v1/overview?asOf=bad-time')).status, 400);
      assert.equal(
        (await fetch(root + '/api/v1/overview', { headers: { origin: 'https://foreign.example' } }))
          .status,
        403,
      );
    },
  );
});

test('飞书未配置时总览可读，空客户库返回零', async () => {
  await withApp(
    {
      env: {},
      fetchImpl: withFeishuAuth(async () => {
        throw new Error('不应请求外部服务');
      }),
    },
    async (root) => {
      const response = await fetch(root + '/api/v1/overview');
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.metrics.companies, 0);
      assert.equal(result.sources.customers.state, 'ready');
      assert.equal(result.metrics.dueTasks, 0);
      assert.equal(result.products.draft, 0);
    },
  );
});

test('总览分页稳定，提醒只统计总数，越界页收敛且非法页返回 400', async () => {
  const mailbox = { id: 'one', email: 'sales@brand.example', configured: true };
  const service = new OutreachService({
    mailboxes: { list: () => [mailbox], send: assert.fail },
    now: () => Date.parse('2026-10-25T02:00:00Z'),
  });
  for (let i = 0; i < 28; i++)
    service.conversations.putMessage(mailbox, {
      messageId: `<quote-${i}@buyer.example>`,
      direction: 'inbound',
      source: 'imap',
      deliveryStatus: 'received',
      from: 'buyer@buyer.example',
      to: mailbox.email,
      toAddresses: [mailbox.email],
      subject: `Re: Product ${i}`,
      bodyText: 'Please send your price list.',
      occurredAt: new Date(Date.parse('2026-10-24T02:00:00Z') + i * 1000).toISOString(),
    });
  await withApp({ env: {}, outreachServiceFactory: () => service }, async (root) => {
    const overview = await (await fetch(root + '/api/v1/overview')).json();
    assert.equal(overview.positiveReplies.length, 25);
    assert.equal(overview.positiveReplyTotal, 28);
    assert.equal(overview.positiveReplyPageSize, 25);
    assert.equal(overview.positiveReplies[0].subject, 'Re: Product 0');
    const tail = await (await fetch(root + '/api/v1/overview?positivePage=99')).json();
    assert.equal(tail.positiveReplyPage, 2);
    assert.deepEqual(
      tail.positiveReplies.map((item) => item.subject),
      ['Re: Product 25', 'Re: Product 26', 'Re: Product 27'],
    );
    assert.equal((await fetch(root + '/api/v1/overview?positivePage=-1')).status, 400);
    assert.equal(
      (await fetch(root + '/api/v1/overview?view=positive-replies&positivePage=-1')).status,
      400,
    );
    assert.equal(
      (await fetch(root + '/api/v1/overview?view=positive-replies&scope=obsolete')).status,
      409,
    );
    service.conversations.positiveReplyTasks = assert.fail;
    service.conversations.customerLookup = assert.fail;
    assert.equal(overview.positiveReplies[0].requestType, 'quote');
    assert.equal(
      (await (await fetch(root + '/api/v1/overview?summary=reminders')).json()).count,
      28,
    );
  });
});

test('获客总览按业务范围核对前六条、旧计划归属、历史更新时间和新增台账', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'overview-scopes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    BATCH_DB_PATH: join(dir, 'jobs.sqlite'),
    SCHEDULE_DB_PATH: join(dir, 'plans.sqlite'),
  };
  const manager = new BatchJobs({ path: env.BATCH_DB_PATH, schedule: false });
  const schedules = new AcquisitionSchedules({ path: env.SCHEDULE_DB_PATH });
  const asOf = '2026-10-25T02:00:00.000Z';
  const stamp = '2026-10-24T01:00:00.000Z';
  const newest = '2026-10-25T00:30:01.123Z';
  try {
    for (const name of ['one', 'two']) {
      const scope = createHash('sha256')
        .update(JSON.stringify(['', name]))
        .digest('hex');
      const insert = manager.db.prepare('INSERT INTO jobs VALUES(?,?,?,?)');
      for (let n = 0; n < 10; n++) {
        const id = name + '-' + n;
        insert.run(
          id,
          id,
          'fixture',
          JSON.stringify({
            id,
            scope,
            countPolicy: n === 0 ? 'legacy' : 'broad-business-v1',
            status: n === 1 ? 'partial' : 'completed',
            createdAt: stamp,
            updatedAt: n === 0 ? newest : stamp,
            input: { country: id },
          }),
        );
      }
      for (const [planId, lastJobId, nextRunAt] of [
        ['plan-' + name, name + '-0', '2026-12-01'],
        ['seventh-' + name, name + '-4', '2026-12-02'],
      ]) {
        schedules.db
          .prepare('INSERT INTO schedules VALUES(?,?,?,?)')
          .run(
            planId,
            planId,
            'fixture',
            JSON.stringify({ id: planId, name: planId, status: 'paused', lastJobId, nextRunAt }),
          );
      }
      for (let n = 0; n < (name === 'one' ? 2 : 1); n++) {
        const id = name + '-customer-' + n;
        manager.db.prepare('INSERT INTO handoff_entities VALUES(?,?,?,?)').run(
          scope,
          id,
          id + '.example',
          JSON.stringify({
            count_policy: 'broad-business-v1',
            captured_at: stamp,
            created_job: name + '-0',
          }),
        );
      }
    }
  } finally {
    manager.close();
    schedules.close();
  }
  for (const [name, count] of [
    ['one', 2],
    ['two', 1],
    ['empty', 0],
  ]) {
    await withApp(
      { env: { ...env, FEISHU_TABLE_ID: name }, fetchImpl: assert.fail },
      async (root) => {
        const r = await fetch(root + '/api/v1/overview?asOf=' + asOf);
        assert.equal(r.status, 200);
        const data = await r.json();
        assert.equal(data.sources.acquisition.state, 'ready');
        assert.equal(data.sources.acquisition.updatedAt, count ? newest : asOf);
        assert.deepEqual(
          data.jobs.map((j) => j.id),
          count ? [1, 9, 8, 7, 6, 5].map((n) => name + '-' + n) : [],
        );
        assert.deepEqual(
          data.schedules.map((p) => p.id),
          count ? ['plan-' + name, 'seventh-' + name] : [],
        );
        assert.equal(data.metrics.newCompanies, count);
        assert.deepEqual(
          data.captures.map((c) => c.customerId).sort(),
          Array.from({ length: count }, (_, i) => name + '-customer-' + i),
        );
      },
    );
  }
});
