import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import { createPreviewEmailReplies } from '../scripts/chatwoot-preview-email-replies.mjs';

test('authenticated mail routes scope historical replies to their original assigned mailbox', async (t) => {
  const fixture = await createPreviewEmailReplies();
  const app = createApp({
    env: {
      SHADEFLOW_MAIL_ACCESS: JSON.stringify({
        sales: { role: 'agent', mailboxes: ['preview-mail-17', 'preview-mail-18', 'missing'] },
        reader: { role: 'viewer', mailboxes: ['preview-mail-17'] },
        noMail: { role: 'agent', mailboxes: [] },
      }),
    },
    outreachServiceFactory: () => fixture.service,
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await app.shutdown();
    await fixture.close();
  });
  const base = `http://127.0.0.1:${app.address().port}/api/v1`;
  const request = (actor, path, method = 'GET', body) =>
    fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(actor && { 'X-ShadeFlow-Account': actor }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
  const conversations = '/outreach/conversations';
  const saleAccess = await (await request('sales', '/mail-access')).json();
  assert.equal(saleAccess.role, 'agent');
  assert.deepEqual(saleAccess.mailboxes.map(({ id }) => id).sort(), [
    'preview-mail-17',
    'preview-mail-18',
  ]);
  const { items } = await (await request('sales', conversations)).json();
  assert.deepEqual(items.map(({ mailboxId }) => mailboxId).sort(), [
    'preview-mail-17',
    'preview-mail-18',
  ]);

  for (const [index, minimumAge] of [
    [17, 72],
    [18, 1],
  ]) {
    const { id } = items.find(({ mailboxId }) => mailboxId === `preview-mail-${index}`);
    const path = conversations + '/' + id;
    const detail = await (await request('sales', path)).json();
    assert.ok(Date.now() - Date.parse(detail.messages[0].occurredAt) >= minimumAge * 3600000);
    assert.equal(detail.replyContext.canSend, true);
    const root = `<preview-${index}@customer.example>`;
    const originalSender = `sales-${index}@brand.example`;
    const originalReplyTo = `reply-${index}@customer.example`;
    assert.equal(detail.replyContext.to, originalReplyTo);
    assert.equal(detail.replyContext.from, originalSender);
    const content = { bodyText: `Authorized ${index}`, replyToMessageId: detail.messages[0].id };
    const saved = await request('sales', path + '/draft', 'PUT', { ...content, revision: 0 });
    assert.equal(saved.status, 200);
    const { draft } = await saved.json();
    const body = {
      ...content,
      draftRevision: draft.revision,
      idempotencyKey: `authorized-${index}`,
    };
    const writes = await Promise.all([
      request('sales', path + '/reply', 'POST', body),
      request('sales', path + '/reply', 'POST', body),
    ]);
    const results = await Promise.all(
      writes.map(async (response) => {
        assert.equal(response.status, 200);
        return response.json();
      }),
    );
    for (const { reply } of results) {
      assert.equal(reply.status, 'accepted');
      assert.equal(reply.from, originalSender);
    }
    const envelope = fixture.sent.find(({ mailboxId }) => mailboxId === `preview-mail-${index}`);
    assert.equal(envelope.from.address, originalSender);
    assert.equal(envelope.envelope.from, originalSender);
    assert.equal(envelope.to, originalReplyTo);
    assert.equal(envelope.inReplyTo, root);
    assert.deepEqual(envelope.references, [root]);
  }

  const [older, newer, unrelated] = [17, 18, 19].map(
    (index) =>
      fixture.inboxes.find(({ channel }) => channel.id === index).threads[0].conversation.id,
  );
  const readerList = await (await request('reader', conversations)).json();
  assert.deepEqual(
    readerList.items.map(({ id }) => id),
    [older],
  );
  const readerDetail = await (await request('reader', `${conversations}/${older}`)).json();
  assert.equal(readerDetail.replyContext.canReply, false);
  assert.equal(readerDetail.replyContext.canSend, false);
  assert.equal(
    (await request('reader', `${conversations}/${older}/reply`, 'POST', {})).status,
    403,
  );
  assert.equal((await request('reader', `${conversations}/${older}/draft`, 'PUT', {})).status, 403);
  assert.equal((await request('reader', `${conversations}/${newer}`)).status, 404);
  assert.equal(
    (await request('sales', `${conversations}/${unrelated}/reply`, 'POST', {})).status,
    404,
  );
  assert.equal((await request('sales', conversations + '?mailboxId=missing')).status, 404);
  assert.deepEqual((await (await request('noMail', conversations)).json()).items, []);
  assert.deepEqual((await (await request(null, '/mail-access')).json()).mailboxes, []);
  assert.equal((await request(null, `${conversations}/${older}`)).status, 404);
  await fixture.service.mailboxes.save({ id: 'preview-mail-17', paused: true });
  const pausedPath = `${conversations}/${older}`;
  const { replyContext: paused } = await (await request('sales', pausedPath)).json();
  assert.equal(paused.canSend, false);
  assert.equal(paused.reason, '该邮箱已暂停发送');
  const pausedContent = { bodyText: 'Paused mailbox', replyToMessageId: paused.replyToMessageId };
  const { draft: pausedDraft } = await (
    await request('sales', pausedPath + '/draft', 'PUT', { ...pausedContent, revision: 0 })
  ).json();
  const pausedReply = await (
    await request('sales', pausedPath + '/reply', 'POST', {
      ...pausedContent,
      draftRevision: pausedDraft.revision,
      idempotencyKey: 'paused-mailbox',
    })
  ).json();
  assert.equal(pausedReply.reply.status, 'failed');
  assert.equal(fixture.sent.length, 2);
});

test('manual reply API sends an older thread with a large attachment to its original recipient once', async (t) => {
  const sent = [],
    archived = [];
  const mailbox = {
    id: 'one',
    email: 'sales@brand.example',
    configured: true,
    smtpStatus: 'connected',
    signature: 'Sales team',
    dailyLimit: 0,
    paused: false,
  };
  const now = Date.parse('2026-11-30T04:00:00Z');
  const service = new OutreachService({
    now: () => now,
    mailboxes: {
      list: () => [mailbox],
      readMailbox: async () => ({
        folders: [
          {
            path: 'INBOX',
            uidValidity: '1',
            nextUid: 2,
            messages: [
              {
                uid: 1,
                from: 'buyer@buyer.example',
                to: mailbox.email,
                toAddresses: [mailbox.email],
                replyTo: ['contact@buyer.example'],
                messageId: '<question@buyer.example>',
                subject: 'Catalog',
                bodyText: 'Please send the catalog.',
                direction: 'inbound',
                bodyFormatVersion: 2,
                occurredAt: '2026-10-27T04:00:00Z',
              },
            ],
          },
        ],
        hasMore: false,
      }),
      send: async (_id, value) => {
        sent.push(value);
        return { accepted: [value.to], messageId: value.messageId };
      },
      saveSent: async (_id, value) => {
        archived.push(value.messageId);
        return { saved: true };
      },
    },
  });
  const app = createApp({
    env: {},
    outreachServiceFactory: () => service,
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const base = `http://127.0.0.1:${app.address().port}/api/v1/outreach/conversations`;
  const headers = {
    'Content-Type': 'application/json',
  };
  const request = (path, method = 'GET', body, extra = {}) =>
    fetch(base + path, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...extra,
    });
  await request('/sync', 'POST', { mailboxId: 'one' });
  const list = await (await request('')).json();
  const id = list.items[0].id;
  const detail = await (await request('/' + id)).json();
  assert.ok(now - Date.parse(detail.messages[0].occurredAt) > 86400000);
  assert.equal(detail.replyContext.canSend, true);
  assert.equal(detail.replyContext.to, 'contact@buyer.example');
  assert.equal(detail.replyContext.from, mailbox.email);
  const draft = {
    replyToMessageId: detail.messages[0].id,
    bodyHtml: '<p><strong>Catalog attached</strong></p><script>alert(1)</script>',
    bodyText: 'untrusted alternate',
    attachments: [
      {
        id: 'file',
        name: 'catalog.txt',
        contentType: 'text/plain',
        size: 50000,
        contentBase64: Buffer.alloc(50000, 65).toString('base64'),
      },
    ],
    revision: 0,
  };
  const savedResponse = await request('/' + id + '/draft', 'PUT', draft);
  assert.equal(savedResponse.status, 200);
  const saved = (await savedResponse.json()).draft;
  assert.equal(saved.bodyText, 'Catalog attached');
  assert.doesNotMatch(saved.bodyHtml, /script|alert/);
  assert.equal(sent.length, 0);
  assert.equal((await request('/' + id + '/reply', 'POST', {}, { headers: {} })).status, 415);
  assert.equal(
    (
      await request(
        '/' + id + '/reply',
        'POST',
        {},
        { headers: { ...headers, Origin: 'https://foreign.example' } },
      )
    ).status,
    403,
  );
  const send = {
    ...saved,
    draftRevision: saved.revision,
    idempotencyKey: 'manual-reply-test-once',
    to: 'unexpected@outside.example',
  };
  const result = await request('/' + id + '/reply', 'POST', send);
  assert.equal(result.status, 200);
  const completed = await result.json();
  assert.equal(completed.reply.status, 'accepted');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'contact@buyer.example');
  assert.equal(sent[0].expectedAccount, mailbox.email);
  assert.equal(sent[0].inReplyTo, '<question@buyer.example>');
  assert.equal(sent[0].attachments.length, 1);
  const outgoing = completed.messages.find((message) => message.source === 'manual');
  assert.equal(outgoing.attachments[0].name, 'catalog.txt');
  assert.equal(outgoing.attachments[0].contentBase64, undefined);
  assert.equal((await request('/' + id + '/reply', 'POST', send)).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(archived.length, 1);
  assert.equal((await (await request('/' + id + '/draft')).json()).draft, null);
  assert.equal((await request('/missing/draft')).status, 404);
});
