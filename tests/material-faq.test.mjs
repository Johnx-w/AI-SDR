import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';

test('正式素材接口在服务重启后保留问答、分类与原件，分页、并发编辑和删除不影响共享文件', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'faq-restart-'));
  let app, base;
  async function start() {
    app = createApp({
      env: {
        BATCH_DB_PATH: join(dir, 'knowledge.sqlite'),
        CONNECTIONS_PATH: join(dir, 'connections.json'),
      },
      outreachServiceFactory: () => ({ mailboxes: { list: () => [] }, close() {} }),
      fetchImpl: () => {
        throw Error('offline');
      },
    });
    await new Promise((ok) => app.listen(0, '127.0.0.1', ok));
    base = 'http://127.0.0.1:' + app.address().port + '/api/v1/materials';
  }
  await start();
  t.after(async () => {
    await app.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });
  const json = (path, method, body) =>
    fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const fixtures = [
    ['产品目录.pdf', 'material-mixed-catalog.pdf'],
    ['安装说明.txt', null],
  ];
  const files = [];
  for (const [name, path] of fixtures) {
    const bytes = path
      ? readFileSync(new URL('./fixtures/' + path, import.meta.url))
      : Buffer.from('安装说明原件');
    const result = await fetch(base + '?' + new URLSearchParams({ name, mode: 'asset_only' }), {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      body: bytes,
    });
    assert.equal(result.status, 201);
    const { id, documentId, warning } = await result.json();
    assert.equal(warning, '');
    files.push({ name, productId: id, documentId, bytes });
  }
  const seed = (question, refs) => ({
    id: 'faq_' + randomUUID().replaceAll('-', ''),
    version: 0,
    question,
    answer: refs.length ? '' : '联系业务员',
    category: '售后',
    keywords: ['安装', '目录'],
    attachments: refs.map(({ productId, documentId }) => ({ productId, documentId })),
  });
  const a = seed('如何获取资料？', files),
    b = seed('请发送安装说明', [files[1]]),
    c = seed('如何联系？', []);
  for (const r of [a, b, c]) assert.equal((await json('/faq', 'POST', r)).status, 200);
  await app.shutdown();
  await start();
  const all = await (await fetch(base + '/faq')).json();
  assert.equal(all.total, 3);
  for (const r of [a, b, c]) {
    const saved = all.items.find((x) => x.id === r.id);
    assert.equal(saved.question, r.question);
    assert.deepEqual(saved.keywords, r.keywords);
    assert.equal(saved.category, r.category);
    assert.deepEqual(
      saved.attachments.map((x) => x.documentId),
      r.attachments.map((x) => x.documentId),
    );
  }
  for (const f of files) {
    const raw = await fetch(base + '/' + f.productId + '/document/' + f.documentId + '?download=1');
    assert.deepEqual(Buffer.from(await raw.arrayBuffer()), f.bytes);
  }
  assert.deepEqual(
    (await (await fetch(base + '/faq?q=' + encodeURIComponent('如何联系'))).json()).items.map(
      (r) => r.id,
    ),
    [c.id],
  );
  const selection = await (
    await json('/reply-files', 'POST', { ids: [b.id, files[0].productId] })
  ).json();
  assert.deepEqual(new Set(selection.items.map((r) => r.id)), new Set([b.id, files[0].productId]));
  const edit = { ...a, version: 1, answer: '新回答', attachments: [] };
  assert.deepEqual(
    (await Promise.all([json('/faq', 'POST', edit), json('/faq', 'POST', edit)]))
      .map((r) => r.status)
      .sort(),
    [200, 409],
  );
  assert.equal(
    (
      await json('/faq', 'POST', {
        ...b,
        version: 1,
        attachments: [{ productId: files[0].productId, documentId: files[1].documentId }],
      })
    ).status,
    400,
  );
  assert.equal((await json('/faq', 'DELETE', { id: a.id, version: 2 })).status, 200);
  for (let n = 0; n < 22; n++)
    assert.equal((await json('/faq', 'POST', seed('分页问题 ' + n, []))).status, 200);
  const second = await (
    await fetch(base + '/faq?page=2&q=' + encodeURIComponent('分页问题'))
  ).json();
  assert.equal(second.items.length, 2);
  assert.equal(second.total, 22);
  assert.equal(
    (await (await fetch(base + '/faq?q=' + encodeURIComponent('安装说明.txt'))).json()).items[0].id,
    b.id,
  );
  assert.equal(
    (await fetch(base + '/' + files[0].productId + '/document/' + files[0].documentId)).status,
    200,
  );
});
