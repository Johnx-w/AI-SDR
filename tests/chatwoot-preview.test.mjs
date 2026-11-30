import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createChatwootPreview } from '../scripts/chatwoot-preview-api.mjs';

test('预览 API 按已连接且有权的渠道返回会话和审核记录', async (t) => {
  const server = createServer(createChatwootPreview());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/chatwoot-preview/api/v1/accounts/1`;
  async function request(path, method = 'GET', body, status = 200) {
    const response = await fetch(base + path, {
      method,
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    assert.equal(response.status, status, path);
    return response.json();
  }
  const list = async (suffix = '') => (await request('/conversations' + suffix)).data;
  assert.deepEqual(
    (await request('/inboxes')).payload.map(({ id }) => id),
    [11, 12, 15],
  );
  assert.deepEqual(
    (await list()).payload.map(({ id }) => id),
    [102, 101],
  );
  assert.equal((await list()).meta.all_count, 2);
  assert.deepEqual((await request('/conversations/unread_counts')).payload, {
    all_count: 2,
    inboxes: { 11: 1, 12: 1, 15: 0 },
  });
  for (const [channel, id, source, draft] of [
    [11, 101, 'A-101', 'A-201'],
    [12, 102, 'B-102', 'B-202'],
  ]) {
    assert.deepEqual(
      (await list('?inbox_id=' + channel)).payload.map((record) => record.id),
      [id],
    );
    assert.equal((await request(`/conversations/${id}`)).inbox_id, channel);
    assert.equal((await request(`/conversations/${id}/messages`)).payload[0].source_id, source);
    assert.equal((await request(`/conversations/${id}/review`)).id, draft);
  }
  for (const [channel, id] of [
    [13, 103],
    [14, 104],
  ]) {
    for (const suffix of ['', '/messages', '/review', '/attachments'])
      await request(`/conversations/${id}${suffix}`, 'GET', undefined, 404);
    await request(`/conversations?inbox_id=${channel}`, 'GET', undefined, 404);
    await request(`/conversations/${id}/messages`, 'POST', { content: 'unavailable' }, 404);
  }
  assert.deepEqual((await list('?inbox_id=15')).payload, []);
  assert.equal((await list('?inbox_id=15')).meta.all_count, 0);
  await request('/conversations/102?inbox_id=11', 'GET', undefined, 404);
  await request('/conversations/102/messages', 'POST', {
    content: '仅内部可见',
    private: true,
    echo_id: 'note-b',
  });
  const approval = { revision: 1, content: 'B 的审核回复' };
  const first = await request('/conversations/102/review', 'POST', approval);
  assert.equal((await request('/conversations/102/review', 'POST', approval)).id, first.id);
  await request('/conversations/102/review', 'POST', { ...approval, content: '不同正文' }, 409);
  const messages = (await request('/conversations/102/messages')).payload;
  assert.equal(
    messages.filter((message) => message.message_type === 1 && !message.private).length,
    1,
  );
  assert.equal(messages.filter((message) => message.private).length, 1);
  assert.equal((await request('/conversations/101/messages')).payload.length, 1);
  assert.equal((await request('/conversations/101/review')).id, 'A-201');
  const pending = await request('/conversations/102/toggle_status', 'POST', { status: 'pending' });
  assert.equal(pending.payload.current_status, 'pending');
  assert.deepEqual(
    (await list('?status=pending')).payload.map(({ id }) => id),
    [102],
  );
});
