import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { openExportFixture } from './helpers/customer-exports.mjs';

const prefix = '/api/v1/leads/exports';
const query = (market) => new URLSearchParams({ market, grade: 'B', page: '2' }).toString();
const data = (input) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(input),
});

async function request(base, suffix = '', options, status = 200) {
  const response = await fetch(base + prefix + suffix, options);
  const json = await response.json();
  assert.equal(response.status, status, JSON.stringify(json));
  return json;
}

async function settled(base, id, expected = 'ready') {
  for (let i = 0; i < 100; i++) {
    const job = await request(base, '/' + id);
    if (job.status !== 'queued') {
      assert.equal(job.status, expected, JSON.stringify(job));
      return job;
    }
    await delay(15);
  }
  assert.fail('导出任务未完成');
}

async function csv(base, job) {
  const response = await fetch(base + prefix + '/' + job.id + '/download');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/csv/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const content = await response.text();
  const [header, ...rows] = content.split('\r\n');
  assert.match(header, /^"公司名称","官网名称","公司别名","国家",/);
  assert.ok(header.endsWith('"邮箱","电话","企业官网","来源链接"'));
  return rows.map((row) => /https:\/\/(shades-[-\d]+)\.example\.net\//.exec(row)?.[1]);
}

test('两种格式按勾选、跨页筛选和可见全库精确导出，空范围和过期作用域不会创建任务', async (t) => {
  const { records, start } = await openExportFixture(t);
  const { base } = await start();
  const [au, nz] = ['Australia', 'New Zealand'].map((country) =>
    records.filter((record) => record.fields.国家 === country),
  );
  for (const format of ['csv', 'ai']) {
    for (const [range, expected] of [
      [
        { selection: 'selected', ids: ['export-0', 'export-0', 'export-1', 'export-121'] },
        [au[0], au[1], nz.at(-1)],
      ],
      [{ selection: 'filtered', filters: query('澳大利亚') }, au],
      [{ selection: 'filtered', filters: query('新西兰') }, nz],
      [{ selection: 'all' }, records],
    ]) {
      const submitted = await request(base, '', data({ format, ...range }), 202);
      assert.equal(submitted.total, expected.length);
      assert.equal(submitted.status, 'queued');
      const job = await settled(base, submitted.id);
      assert.equal(job.processed, expected.length);
      if (format === 'csv') {
        assert.deepEqual(
          await csv(base, job),
          expected.map((item) => item.record_id.replace('export-', 'shades-')),
        );
      } else {
        const customers = [];
        for (const batch of job.batches) {
          const payload = await request(base, `/${job.id}/download/${batch.number}`);
          assert.equal(payload.format, 'customer-contact-request.v1');
          assert.equal(payload.customers.length, batch.count);
          assert.ok(batch.count <= 100);
          customers.push(...payload.customers.map(({ customer_id }) => customer_id));
        }
        assert.deepEqual(
          customers,
          expected.map((item) => item.record_id),
        );
        assert.equal(new Set(customers).size, expected.length);
      }
    }
    const empty = await request(
      base,
      '',
      data({
        format,
        selection: 'filtered',
        filters: query('加拿大'),
      }),
      400,
    );
    assert.equal(empty.error, '没有可导出的客户');
  }
  await request(base, '', data({ format: 'ai', selection: 'all', scope: 'previous-library' }), 409);
  assert.equal((await request(base)).jobs.length, 8);
});

test('CSV 与给 AI 导出按客户所属国家筛选并标明未确定的国家', async (t) => {
  const { add, start } = await openExportFixture(t, 0);
  add(0);
  add(1, '', 'Wellington, New Zealand');
  add(2, 'Australia', 'Wellington, New Zealand');
  const { base } = await start();
  for (const [id, country] of [
    [0, '澳大利亚'],
    [1, '新西兰'],
    [2, '待确定'],
  ]) {
    const filters = query(country);
    const response = await fetch(base + '/api/v1/leads/real/list?' + filters);
    assert.equal(response.status, 200);
    const list = await response.json();
    assert.deepEqual(
      list.leads.map((lead) => lead.id),
      ['export-' + id],
    );
    for (const format of ['csv', 'ai']) {
      const submitted = await request(
        base,
        '',
        data({ format, selection: 'filtered', filters }),
        202,
      );
      const job = await settled(base, submitted.id);
      assert.equal(job.processed, 1);
      if (format === 'csv') {
        const file = await fetch(base + prefix + '/' + job.id + '/download');
        assert.equal(file.status, 200);
        const [, row] = (await file.text()).split('\r\n');
        assert.equal(row.split(',')[3], '"' + country + '"');
        assert.match(row, new RegExp('https://shades-' + id + '\\.example\\.net/'));
      } else {
        const file = await request(base, '/' + job.id + '/download/1');
        assert.deepEqual(
          file.customers.map(({ customer_id, country }) => [customer_id, country]),
          [['export-' + id, country]],
        );
      }
    }
  }
});

test('AI 批次可独立下载，失败重试保留原编号与客户范围，重启后仍可读取', async (t) => {
  const fixture = await openExportFixture(t);
  const first = await fixture.start();
  fixture.changeDirectory('export-101', true);
  const input = { format: 'ai', selection: 'filtered', filters: query('澳大利亚') };
  const { id } = await request(first.base, '', data(input), 202);
  const failed = await settled(first.base, id, 'failed');
  assert.deepEqual(
    failed.batches.map(({ number, status }) => [number, status]),
    [
      [1, 'ready'],
      [2, 'failed'],
    ],
  );
  assert.equal(failed.processed, 100);
  const firstBatch = await request(first.base, `/${id}/download/1`);
  await request(first.base, `/${id}/download/2`, undefined, 409);
  await first.close();

  fixture.add(122);
  fixture.changeDirectory('export-101', false);
  const other = await fixture.start({ FEISHU_TABLE_ID: 'other-scope' });
  assert.deepEqual((await request(other.base)).jobs, []);
  await request(other.base, '/' + id, undefined, 404);
  await request(other.base, `/${id}/download/1`, undefined, 404);

  const { base } = await fixture.start();
  assert.equal((await request(base, '/' + id)).status, 'failed');
  await request(base, `/${id}/retry/2`, { method: 'POST' }, 202);
  const finished = await settled(base, id);
  assert.equal(finished.total, 104);
  assert.deepEqual(await request(base, `/${id}/download/1`), firstBatch);
  const retried = await request(base, `/${id}/download/2`);
  const ids = [...firstBatch.customers, ...retried.customers].map(({ customer_id }) => customer_id);
  assert.deepEqual(
    ids,
    fixture.records.slice(0, 104).map(({ record_id }) => record_id),
  );
  await request(base, `/${id}/retry/2`, { method: 'POST' }, 409);
  const next = await request(base, '', data(input), 202);
  assert.equal(next.total, 105);
});
