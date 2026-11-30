import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createChatwootPreview } from '../scripts/chatwoot-preview-api.mjs';
import { createPreviewEmailReplies } from '../scripts/chatwoot-preview-email-replies.mjs';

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
  for (const [channel, id, source, draft, image] of [
    [11, 101, 'A-101', 'A-201', '04112596e3586574.webp'],
    [12, 102, 'B-102', 'B-202', '4bb118c283a032c0.webp'],
  ]) {
    assert.deepEqual(
      (await list('?inbox_id=' + channel)).payload.map((record) => record.id),
      [id],
    );
    assert.equal((await request(`/conversations/${id}`)).inbox_id, channel);
    const {
      payload: [picture, inbound],
    } = await request(`/conversations/${id}/messages`);
    assert.equal(inbound.source_id, source);
    const [attachment] = picture.attachments;
    assert.equal(attachment.file_type, 'image');
    assert.equal(attachment.message_id, picture.id);
    assert.equal(attachment.data_url.split('/').at(-1), image);
    const {
      payload: [gallery],
    } = await request(`/conversations/${id}/attachments`);
    assert.equal(gallery.data_url, attachment.data_url);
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
  assert.equal((await request('/conversations/101/messages')).payload.length, 2);
  assert.equal((await request('/conversations/101/review')).id, 'A-201');
  const pending = await request('/conversations/102/toggle_status', 'POST', { status: 'pending' });
  assert.equal(pending.payload.current_status, 'pending');
  assert.deepEqual(
    (await list('?status=pending')).payload.map(({ id }) => id),
    [102],
  );
});

test('真实邮箱预览只在对应渠道返回邮件，正文由详情加载且禁止回复', async (t) => {
  const occurredAt = '2026-11-29T08:00:00.000Z';
  const contentBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZXYAAAAASUVORK5CYII=';
  const threads = ['第一封', '第二封'].map((subject, index) => {
    const from = `sender-${index}@example.test`;
    return {
      conversation: { participant: from, subject, updatedAt: occurredAt, unread: true },
      messages: [
        {
          from,
          toAddresses: ['demo@example.test'],
          cc: [],
          subject,
          occurredAt,
          bodyText: `${subject}的 <保留原样> 正文\n下一行`,
          ...(index === 0 && {
            bodyHtml:
              '<p>第一封的正文</p><img src="CID:Product%40photo" alt="样品" onload="bad()"><img src="https://tracker.example/pixel"><img src="/favicon.ico"><img src="cid:missing"><script>bad()</script><p>下一行</p>',
            inlineImages: [{ cid: 'product@photo', contentType: 'image/png', contentBase64 }],
          }),
          direction: 'inbound',
        },
      ],
    };
  });
  const server = createServer(
    createChatwootPreview({ email: { account: 'demo@example.test', threads } }),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/chatwoot-preview/api/v1/accounts/1`;
  const get = async (path) => {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const { payload: inboxes } = await get('/inboxes');
  assert.equal(inboxes.find(({ id }) => id === 16).email, 'demo@example.test');
  const {
    data: { payload },
  } = await get('/conversations?inbox_id=16');
  assert.equal(payload.length, threads.length);
  for (const [index, row] of payload.entries()) {
    const [source] = threads[index].messages;
    assert.equal(row.inbox_id, 16);
    assert.equal(row.can_reply, false);
    assert.equal(row.additional_attributes.email_reply_disabled_reason, '本地预览仅供查看');
    assert.deepEqual(row.messages, []);
    assert.equal(row.last_non_activity_message.content, source.subject);
    assert.deepEqual(row.last_non_activity_message.content_attributes, {});
    const detail = await get(`/conversations/${row.id}`);
    assert.equal(detail.messages[0].content, source.bodyText);
    const path = `/conversations/${row.id}/messages`;
    const {
      payload: [mail],
    } = await get(path);
    assert.equal(mail.content_type, 'incoming_email');
    assert.equal(mail.content_attributes.email.from[0], source.from);
    assert.equal(mail.content_attributes.email.text_content.full, source.bodyText);
    const html = mail.content_attributes.email.html_content.full;
    if (index === 0) {
      const path = `/conversations/${row.id}/inline_image?id=1`;
      assert.ok(
        html.includes(`src="http://127.0.0.1:14572/chatwoot-preview/api/v1/accounts/1${path}"`),
      );
      assert.match(html, /^<p>第一封的正文<\/p><img [^>]+\/><p>下一行<\/p>$/u);
      assert.doesNotMatch(html, /tracker\.example|favicon|missing|onload|bad\(/u);
      const image = await fetch(base + path);
      assert.equal(image.status, 200);
      assert.equal(image.headers.get('content-type'), 'image/png');
      assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), contentBase64);
    } else {
      assert.match(html, /&lt;保留原样&gt; 正文<br>下一行/u);
      const missing = await fetch(base + `/conversations/${row.id}/inline_image?id=1`);
      assert.equal(missing.status, 404);
    }
    const rejected = await fetch(base + path, { method: 'POST' });
    assert.equal(rejected.status, 403);
  }
  const { data: other } = await get('/conversations?inbox_id=11');
  assert.deepEqual(
    other.payload.map(({ id }) => id),
    [101],
  );
  const { data: empty } = await get('/conversations?inbox_id=15');
  assert.deepEqual(empty.payload, []);
});

test('客户会话沿用邮件发送服务回复历史和当天来信，并隔离无权邮箱', async (t) => {
  const emailReplies = await createPreviewEmailReplies();
  const server = createServer(createChatwootPreview({ emailReplies }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await emailReplies.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/chatwoot-preview/api/v1/accounts/1`;
  async function request(path, body, status = 200) {
    const response = await fetch(
      base + path,
      body === undefined
        ? undefined
        : body instanceof FormData
          ? { method: 'POST', body }
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            },
    );
    assert.equal(response.status, status, path);
    return response.json();
  }
  assert.deepEqual(
    (await request('/inboxes')).payload.map(({ id }) => id),
    [11, 12, 15, 17, 18],
  );
  for (const channel of [17, 18]) {
    const {
      data: {
        payload: [record],
      },
    } = await request(`/conversations?inbox_id=${channel}`);
    const path = `/conversations/${record.id}`;
    const thread = await request(path);
    const recipient = `reply-${channel}@customer.example`;
    const subject = channel === 17 ? 'Re: 历史邮件回复演示' : 'Re: 当天邮件回复演示';
    assert.equal(thread.inbox_id, channel);
    assert.equal(thread.can_reply, true);
    assert.deepEqual(thread.additional_attributes.email_reply, { to: recipient, subject });
    assert.equal(Date.now() / 1000 - thread.messages[0].created_at > 86400, channel === 17);
    const form = new FormData();
    form.set('echo_id', `reply-preview-${channel}`);
    form.set('content', `邮箱 ${channel} 的回复`);
    form.set('email_html_content', `<p><strong>邮箱 ${channel} 的回复</strong></p>`);
    form.set('to_emails', 'other@customer.example');
    form.append('attachments[]', new File(['样品资料'], 'sample.txt', { type: 'text/plain' }));
    const outgoing = await request(path + '/messages', form);
    assert.equal(outgoing.status, 'sent');
    assert.ok(outgoing.id > thread.messages[0].id);
    assert.equal((await request(path + '/messages', form)).id, outgoing.id);
    form.set('email_html_content', '<p>同一发送编号携带不同正文</p>');
    await request(path + '/messages', form, 409);
    const sent = emailReplies.sent.at(-1);
    assert.equal(sent.mailboxId, `preview-mail-${channel}`);
    assert.equal(sent.from.address, `sales-${channel}@brand.example`);
    assert.equal(sent.envelope.from, `sales-${channel}@brand.example`);
    assert.equal(sent.to, recipient);
    assert.equal(sent.inReplyTo, `<preview-${channel}@customer.example>`);
    assert.deepEqual(sent.references, [sent.inReplyTo]);
    assert.equal(sent.subject, subject);
    assert.equal(sent.html, `<p><strong>邮箱 ${channel} 的回复</strong></p>`);
    assert.equal(sent.attachments[0].filename, 'sample.txt');
    const { payload: timeline } = await request(path + '/messages');
    assert.deepEqual(
      timeline.map(({ message_type }) => message_type),
      [0, 1],
    );
    assert.equal(timeline[1].source_id, sent.messageId);
  }
  const blocked = { echo_id: 'forbidden-reply', content: '越权回复' };
  await request('/conversations?inbox_id=19', undefined, 404);
  await request('/conversations/19000/messages', blocked, 404);
  await request('/conversations/17000/messages?inbox_id=18', blocked, 404);
  assert.equal(emailReplies.sent.length, 2);
});
