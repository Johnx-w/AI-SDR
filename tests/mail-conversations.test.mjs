import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OutreachService } from '../server/outreach-service.mjs';

const at = '2026-10-27T04:00:00.000Z';
const received = (id, extra = {}) => ({
  uid: 1,
  messageId: `<${id}@buyer.example>`,
  from: 'buyer@buyer.example',
  to: 'sales@brand.example',
  direction: 'inbound',
  subject: 'Product question',
  bodyText: 'Please share the product information.',
  occurredAt: at,
  unread: true,
  ...extra,
});
const batch = (messages, nextUid = 2, uidValidity = '1') => ({
  folders: [{ path: 'INBOX', uidValidity, nextUid, messages }],
  hasMore: false,
});

test('邮箱回读相同邮件时保留同步位置且不重写原文和会话', async (t) => {
  const h = harness(t);
  const mail = received('no-change', { bodyFormatVersion: 2, bodyHtml: '<p>Original body</p>' });
  h.respond(batch([mail]));
  await h.inbox.sync({ mailboxId: 'one' });
  h.service.db.exec(`CREATE TEMP TABLE writes(kind TEXT);
    CREATE TEMP TRIGGER record_message AFTER UPDATE ON main.mailbox_thread_messages
      BEGIN INSERT INTO writes VALUES('message'); END;
    CREATE TEMP TRIGGER record_thread AFTER UPDATE ON main.mailbox_threads
      BEGIN INSERT INTO writes VALUES('thread'); END;`);
  h.respond(batch([mail], 3));
  assert.equal((await h.inbox.sync({ mailboxId: 'one' })).imported, 0);
  assert.deepEqual(h.service.db.prepare('SELECT kind FROM writes').all(), []);
  h.respond((_id, options) => {
    assert.equal(options.cursors.INBOX.nextUid, 3);
    return batch([{ ...mail, bodyHtml: '<p>Enriched body</p>' }], 4);
  });
  await h.inbox.sync({ mailboxId: 'one' });
  const { id } = h.inbox.list().items[0];
  assert.equal(h.inbox.detail(id).messages[0].bodyHtml, '<p>Enriched body</p>');
});

test('format upgrade rescans old cached mail once and enriches HTML without clearing original text or read state', async (t) => {
  const h = harness(t);
  h.respond(batch([received('old-format', { bodyFormatVersion: 2, inlineImages: [] })]));
  await h.inbox.sync({ mailboxId: 'one' });
  const id = h.inbox.list().items[0].id;
  h.inbox.markRead(id, false);
  const stateRow = h.service.db.prepare('SELECT account_key,data FROM mailbox_sync_state').get();
  const oldState = JSON.parse(stateRow.data);
  oldState.contentVersion = 2;
  h.service.db
    .prepare('UPDATE mailbox_sync_state SET data=? WHERE account_key=?')
    .run(JSON.stringify(oldState), stateRow.account_key);
  h.respond((_id, options) => {
    assert.deepEqual(options.cursors, {});
    return batch([
      received('old-format', {
        bodyText: 'Parser produced different text',
        inlineImages: [{ cid: 'logo', contentType: 'image/png', contentBase64: 'aW1hZ2U=' }],
        bodyHtml: '<table><tr><td>Original styled content</td></tr></table>',
        bodyFormatVersion: 2,
        replyTo: ['reply@buyer.example'],
        toAddresses: ['sales@brand.example'],
        references: ['<parent@buyer.example>'],
      }),
    ]);
  });
  assert.equal((await h.inbox.sync({ mailboxId: 'one' })).imported, 0);
  const detail = h.inbox.detail(id);
  assert.equal(detail.conversation.unread, false);
  assert.equal(detail.messages[0].bodyText, 'Please share the product information.');
  assert.match(detail.messages[0].bodyHtml, /<table>/);
  assert.equal(detail.messages[0].inlineImages[0].cid, 'logo');
  assert.deepEqual(detail.messages[0].replyTo, ['reply@buyer.example']);
  h.respond((_id, options) => {
    assert.equal(options.cursors.INBOX.nextUid, 2);
    return batch([]);
  });
  await h.inbox.sync({ mailboxId: 'one' });
});

test('rich-body rescan corrects an old empty reply business classification and retains the recovered body', (t) => {
  const h = harness(t);
  const first = received('business-rescan', {
    bodyText: '',
    bodyFormatVersion: 1,
    source: 'imap',
  });
  h.service.conversations.putMessage(h.boxes[0], first);
  let message = h.inbox.list().items[0];
  assert.equal(h.inbox.detail(message.id).messages[0].businessKind, 'unverified');

  h.service.conversations.putMessage(
    h.boxes[0],
    received('business-rescan', {
      bodyText: 'Please send your quotation.',
      bodyHtml: '<p>Please send your quotation.</p>',
      bodyFormatVersion: 2,
      source: 'imap',
    }),
  );
  message = h.inbox.detail(message.id).messages[0];
  assert.equal(message.bodyText, 'Please send your quotation.');
  assert.equal(message.businessKind, 'positive');
  assert.equal(message.requestType, 'quote');
});

function harness(t, extra = {}) {
  const boxes = [
    { id: 'one', email: 'sales@brand.example', configured: true, paused: true },
    { id: 'two', email: 'other@brand.example', configured: true, paused: false },
  ];
  const calls = [];
  let response = batch([]);
  const mailboxes = {
    list: () => structuredClone(boxes),
    readMailbox: async (id, options) => {
      calls.push({ id, options });
      return typeof response === 'function' ? response(id, options) : structuredClone(response);
    },
    send() {
      throw new Error('Inbox must never send');
    },
  };
  const service = new OutreachService({ mailboxes, now: () => Date.parse(at), ...extra });
  t.after(() => service.close());
  return {
    service,
    inbox: service.conversations,
    calls,
    boxes,
    respond(value) {
      response = value;
    },
  };
}

test('同一邮箱的后台重试只加载一次客户和已导入首封，不为每个会话重复扫库', async (t) => {
  let reads = 0,
    imports = 0;
  const found = [];
  const h = harness(t, {
    customers: () => {
      reads++;
      return [{ id: 'buyer', name: 'Buyer', email: 'buyer@buyer.example' }];
    },
    recordCommunication: async (detail) => found.push(detail.conversation.customerId),
  });
  const original = h.inbox.importDeliveries.bind(h.inbox);
  h.inbox.importDeliveries = () => {
    imports++;
    return original();
  };
  h.respond(
    batch(
      Array.from({ length: 12 }, (_, i) =>
        received('msg-' + i, { uid: i + 1, subject: 'Inquiry ' + i }),
      ),
    ),
  );
  await h.inbox.sync({ mailboxId: 'one' });
  assert.ok(found.length > 1);
  assert.ok(found.every((id) => id === 'buyer'));
  assert.equal(reads, 1);
  assert.ok(imports <= 2);
});

test('mailbox classification reaches business recording and resync preserves previously recorded classifications', async (t) => {
  const recorded = [];
  const h = harness(t, { recordCommunication: async (detail) => recorded.push(detail) });
  h.respond(batch([received('automatic', { classification: 'auto_reply' })]));
  await h.inbox.sync({ mailboxId: 'one' });
  const id = h.inbox.list().items[0].id;
  assert.equal(h.inbox.detail(id).messages[0].classification, 'auto_reply');
  assert.equal(recorded[0].messages[0].classification, 'auto_reply');
  h.respond(batch([received('automatic', { classification: 'normal', bodyFormatVersion: 2 })]));
  await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.inbox.detail(id).messages[0].classification, 'auto_reply');
  assert.equal(recorded.at(-1).messages[0].classification, 'auto_reply');
});

test('follow-up detail uses the Message-ID index and keeps mailboxes separate', (t) => {
  const h = harness(t);
  const messageId = '<shared-first@brand.example>';
  for (const box of h.boxes) {
    h.service.putDelivery({
      id: box.id,
      campaignId: 'campaign',
      mailboxId: box.id,
      from: box.email,
      to: `${box.id}@buyer.example`,
      subject: 'Introduction',
      bodyText: 'First contact',
      status: 'accepted',
      messageId,
      sentAt: at,
      customerId: box.id,
      companyName: box.id,
    });
  }
  const prepare = t.mock.method(h.service.db, 'prepare');
  for (const box of h.boxes) {
    const detail = h.service.followUps.detail({ firstId: box.id, mailboxId: box.id });
    assert.equal(detail.conversation.mailboxId, box.id);
    assert.deepEqual(
      detail.messages.map((message) => [message.messageId, message.to]),
      [[messageId, `${box.id}@buyer.example`]],
    );
  }
  assert.throws(
    () => h.service.followUps.detail({ firstId: 'one', mailboxId: 'missing' }),
    /首封邮件会话尚未核对/,
  );
  const [
    {
      arguments: [lookup],
    },
  ] = prepare.mock.calls.filter(({ arguments: [sql] }) =>
    sql.startsWith('SELECT m.thread_id FROM mailbox_thread_messages'),
  );
  assert.match(
    h.service.db.prepare(`EXPLAIN QUERY PLAN ${lookup}`).all(messageId, 'one')[0].detail,
    /SEARCH m USING COVERING INDEX mailbox_thread_messages_message_id/,
  );
});

test('cached reads never connect; an accepted first touch joins an actual reply with its original mailbox', async (t) => {
  const h = harness(t);
  h.service.putDelivery({
    id: 'delivery',
    campaignId: 'campaign',
    mailboxId: 'one',
    from: h.boxes[0].email,
    to: 'buyer@buyer.example',
    subject: 'Introduction',
    bodyText: 'Our approved company introduction.',
    status: 'accepted',
    messageId: '<first@brand.example>',
    sentAt: '2026-10-26T04:00:00Z',
    customerId: 'company',
    companyName: 'Buyer Company',
  });
  let list = h.inbox.list();
  assert.equal(list.items.length, 1);
  assert.deepEqual(h.calls, []);
  const threadId = list.items[0].id;
  assert.equal(h.inbox.detail(threadId).messages[0].deliveryStatus, 'accepted');
  h.respond(batch([received('reply', { inReplyTo: '<first@brand.example>' })]));
  assert.equal((await h.inbox.sync({ mailboxId: 'one' })).imported, 1);
  list = h.inbox.list({ unread: true, q: 'Buyer Company' });
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].id, threadId);
  assert.equal(list.items[0].messageCount, 2);
  assert.equal(list.items[0].customerId, 'company');
  assert.equal(h.inbox.detail(threadId).messages.at(-1).deliveryStatus, 'received');
});

test('accepted delivery backfill is incremental across reads, new sends, and restart', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'mail-deliveries-'));
  const path = join(directory, 'outreach.sqlite');
  const h = harness(t, { path });
  let reopened;
  t.after(async () => {
    await reopened?.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const delivery = (id) => ({
    id,
    campaignId: 'campaign',
    mailboxId: 'one',
    from: h.boxes[0].email,
    to: `${id}@buyer.example`,
    subject: 'Introduction',
    bodyText: 'Original message body',
    status: 'accepted',
    messageId: `<${id}@brand.example>`,
    sentAt: at,
  });
  h.service.putDelivery(delivery('historical'));
  h.service.db.exec(`
    CREATE TABLE import_writes (kind TEXT);
    CREATE TRIGGER log_message_update AFTER UPDATE ON mailbox_thread_messages
      BEGIN INSERT INTO import_writes VALUES ('message'); END;
    CREATE TRIGGER log_thread_update AFTER UPDATE ON mailbox_threads
      BEGIN INSERT INTO import_writes VALUES ('thread'); END;
  `);
  const writes = () =>
    h.service.db.prepare('SELECT count(*) AS count FROM import_writes').get().count;
  assert.equal(h.inbox.list().total, 1);
  const id = h.inbox.list().items[0].id;
  const afterBackfill = writes();
  h.inbox.detail(id);
  h.inbox.list();
  assert.equal(writes(), afterBackfill);
  h.service.putDelivery(delivery('new'));
  assert.equal(h.inbox.list().total, 2);
  assert.equal(writes(), afterBackfill);
  reopened = new OutreachService({
    path,
    mailboxes: { list: () => structuredClone(h.boxes) },
  });
  assert.equal(reopened.conversations.list().total, 2);
  assert.equal(reopened.conversations.detail(id).messages[0].bodyText, 'Original message body');
  assert.equal(writes(), afterBackfill);
});

test('后台分批导入已接受首封和跟进，仅导入匹配的发件邮箱', async (t) => {
  let maintaining = false;
  const recorded = [];
  const { service, inbox, boxes } = harness(t, {
    isMaintaining: () => maintaining,
    recordCommunication: async ({ messages }) =>
      recorded.push(...messages.filter((message) => message.source === 'outreach')),
  });
  const delivery = (id, box, extra = {}) => ({
    id,
    campaignId: 'campaign',
    mailboxId: box.id,
    from: ' ' + box.email.toUpperCase() + ' ',
    to: id + '@buyer.example',
    subject: id,
    bodyText: 'Original body for ' + id,
    status: 'accepted',
    messageId: '<' + id + '@brand.example>',
    sentAt: at,
    ...extra,
  });
  const expected = Array.from({ length: 33 }, (_, index) => delivery('first-' + index, boxes[0]));
  expected.push(delivery('second-mailbox', boxes[1]));
  const followUp = delivery('follow-up', boxes[1]);
  const rejected = [
    delivery('retired-mailbox', { id: 'retired', email: 'retired@brand.example' }),
    delivery('wrong-sender', boxes[0], { from: boxes[1].email }),
  ];
  for (const item of [...expected, ...rejected]) service.putDelivery(item);
  service.db
    .prepare('INSERT INTO outreach_followups VALUES (?, ?, ?)')
    .run(followUp.id, followUp.status, JSON.stringify(followUp));

  const importedIds = () =>
    service.db
      .prepare('SELECT delivery_id FROM mailbox_imported_deliveries ORDER BY delivery_id')
      .all()
      .map((row) => row.delivery_id);
  let duringImport;
  const batches = t.mock.method(inbox, 'importDeliveryBatch');
  const putMessage = inbox.putMessage.bind(inbox);
  t.mock.method(inbox, 'putMessage', (...args) => {
    duringImport ??= new Promise((resolve) =>
      setImmediate(() => {
        maintaining = true;
        resolve(importedIds().length);
      }),
    );
    return putMessage(...args);
  });
  await inbox.sync();
  const countAtFirstYield = await duringImport;
  assert(
    countAtFirstYield > 0 && countAtFirstYield < expected.length + 1,
    '后台导入批次之间需要让出事件循环',
  );
  assert.equal(importedIds().length, countAtFirstYield);
  assert.deepEqual(recorded, []);
  maintaining = false;
  await inbox.sync();
  const all = [...expected, followUp];
  assert.deepEqual(importedIds(), all.map((item) => item.id).sort());
  assert(batches.mock.calls.every(({ arguments: [items] }) => items.length <= 16));
  assert.deepEqual(
    batches.mock.calls.flatMap(({ arguments: [items] }) => items.map((item) => item.id)).sort(),
    importedIds(),
  );
  assert.deepEqual(
    recorded.map((message) => message.messageId).sort(),
    all.map((item) => item.messageId).sort(),
  );
  for (const box of boxes) {
    const inboxItems = inbox.list({ mailboxId: box.id, pageSize: 100 }).items;
    const expectedForBox = all.filter((item) => item.mailboxId === box.id);
    assert.deepEqual(
      inboxItems.map((item) => item.subject).sort(),
      expectedForBox.map((item) => item.subject).sort(),
    );
    const body = inbox.detail(inboxItems[0].id).messages[0].bodyText;
    assert.equal(
      body,
      expectedForBox.find((item) => item.subject === inboxItems[0].subject).bodyText,
    );
  }
  await inbox.sync();
  assert.deepEqual(importedIds(), all.map((item) => item.id).sort());
});

test('one list reads the customer snapshot once for unmatched conversations', (t) => {
  let reads = 0;
  const h = harness(t, {
    customers: () => {
      reads++;
      return [{ id: 'customer', name: 'Buyer', email: 'buyer@buyer.example' }];
    },
  });
  for (let index = 0; index < 3; index++)
    h.inbox.putMessage(
      h.boxes[0],
      received(`unmatched-${index}`, { from: `other-${index}@buyer.example` }),
    );
  assert.equal(h.inbox.list().total, 3);
  assert.equal(reads, 1);
});

test('read state survives repeat sync and only a newly received message restores unread', async (t) => {
  const h = harness(t);
  const message = received('reply');
  h.respond(batch([message]));
  await h.inbox.sync({ mailboxId: 'one' });
  const id = h.inbox.list().items[0].id;
  h.inbox.markRead(id, false);
  assert.equal(h.inbox.list({ unread: true }).items.length, 0);
  assert.equal((await h.inbox.sync({ mailboxId: 'one' })).imported, 0);
  assert.equal(h.inbox.list().items[0].unread, false);
  h.respond(batch([received('second', { uid: 2, references: [message.messageId] })], 3));
  await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.inbox.list({ unread: true }).items.length, 1);
  assert.equal(h.inbox.detail(id).messages.length, 2);
});

test('late references merge replies, while equal subjects and message IDs in another account stay separate', async (t) => {
  const h = harness(t);
  h.respond(
    batch(
      [
        received('a', { inReplyTo: '<root-a@buyer.example>' }),
        received('b', { uid: 2, inReplyTo: '<root-b@buyer.example>' }),
      ],
      3,
    ),
  );
  await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.inbox.list().items.length, 2);
  h.respond(
    batch(
      [
        received('join', {
          uid: 3,
          references: ['<root-a@buyer.example>', '<root-b@buyer.example>'],
        }),
      ],
      4,
    ),
  );
  await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.inbox.list().items.length, 1);
  assert.equal(h.inbox.list().items[0].messageCount, 3);
  await h.inbox.sync({ mailboxId: 'two' });
  assert.equal(h.inbox.list().items.length, 2);
  assert.equal(h.inbox.list({ mailboxId: 'two' }).items[0].messageCount, 1);
});

test('UIDVALIDITY resets deduplicate existing messages and retain persisted sync and local read state', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'mail-conversations-'));
  t.after(async () => {
    await h.service.close();
    await second.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const path = join(directory, 'outreach.sqlite');
  const h = harness(t, { path });
  h.respond(batch([received('persisted')]));
  await h.inbox.sync({ mailboxId: 'one' });
  const id = h.inbox.list().items[0].id;
  h.inbox.markRead(id, false);
  const second = new OutreachService({
    path,
    mailboxes: {
      list: () => structuredClone(h.boxes),
      readMailbox: async (_id, options) => {
        assert.equal(options.cursors.INBOX.nextUid, 2);
        return batch([received('persisted', { uid: 8 })], 9, '2');
      },
    },
    now: () => Date.parse(at),
  });
  t.after(() => second.close());
  assert.equal(second.conversations.list().items[0].unread, false);
  assert.equal((await second.conversations.sync({ mailboxId: 'one' })).imported, 0);
  assert.equal(second.conversations.detail(id).messages.length, 1);
});

test('a partial failure retains the previous cursor and content without leaking provider diagnostics', async (t) => {
  const h = harness(t);
  h.respond(batch([received('initial')]));
  await h.inbox.sync({ mailboxId: 'one' });
  const successfulAt = h.inbox.list().mailboxes[0].lastSyncAt;
  h.respond(() => {
    throw new Error('AUTH failed with private-password');
  });
  const result = await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(result.imported, 0);
  assert.equal(result.mailboxes[0].lastSyncAt, successfulAt);
  assert.ok(result.mailboxes[0].error);
  assert.doesNotMatch(JSON.stringify(result), /private-password/);
  h.respond((_id, options) => {
    assert.deepEqual(options.cursors, { INBOX: { uidValidity: '1', nextUid: 2 } });
    return batch([received('new', { uid: 2 })], 3);
  });
  await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.inbox.list().mailboxes[0].error, null);
  assert.equal(h.inbox.list().items.length, 2);
});

test('invalid batches roll back all messages and cursor; one failing account does not block another', async (t) => {
  const h = harness(t);
  h.respond((id) =>
    id === 'one'
      ? batch([received('valid'), received('invalid', { uid: 2, from: 'bad address' })], 3)
      : batch([received('other')]),
  );
  const result = await h.inbox.sync();
  assert.equal(result.imported, 1);
  assert.equal(h.inbox.list({ mailboxId: 'one' }).items.length, 0);
  assert.equal(result.mailboxes[0].lastSyncAt, null);
  assert.ok(result.mailboxes[0].error);
  assert.equal(result.mailboxes[0].lastError.code, 'MAILBOX_SYNC_INVALID');
  assert.equal(result.mailboxes[0].lastError.stage, 'validate');
  assert.equal(h.inbox.list({ mailboxId: 'two' }).items.length, 1);
});

test('concurrent manual requests share one read; changing mailbox identity hides the old cache and resets cursors', async (t) => {
  const h = harness(t);
  let release;
  h.respond(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const first = h.inbox.sync({ mailboxId: 'one' });
  const second = h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.calls.length, 1);
  release(batch([received('original')]));
  await Promise.all([first, second]);
  const original = h.inbox.list().items[0].id;
  h.boxes[0].email = 'replacement@brand.example';
  assert.equal(h.inbox.list().items.length, 0);
  assert.throws(() => h.inbox.detail(original), { status: 404 });
  h.respond((_id, options) => {
    assert.deepEqual(options.cursors, {});
    return batch([]);
  });
  await h.inbox.sync({ mailboxId: 'one' });
});

test('unknown sends do not become sent mail; IMAP sent confirmation deduplicates acceptance without rewriting original content', async (t) => {
  const h = harness(t);
  const delivery = {
    id: 'send',
    campaignId: 'c',
    mailboxId: 'one',
    from: h.boxes[0].email,
    to: 'buyer@buyer.example',
    subject: 'Intro',
    bodyText: 'Original body',
    status: 'unknown',
    messageId: '<send@brand.example>',
    sentAt: at,
  };
  h.service.putDelivery(delivery);
  assert.equal(h.inbox.list().items.length, 0);
  h.service.putDelivery({ ...delivery, status: 'accepted' });
  const id = h.inbox.list().items[0].id;
  h.respond(
    batch([
      received('unused', {
        direction: 'outbound',
        from: delivery.from,
        to: delivery.to,
        messageId: delivery.messageId,
        bodyText: 'Provider transformed body',
      }),
    ]),
  );
  assert.equal((await h.inbox.sync({ mailboxId: 'one' })).imported, 0);
  const detail = h.inbox.detail(id);
  assert.equal(detail.messages.length, 1);
  assert.equal(detail.messages[0].bodyText, 'Original body');
  assert.equal(detail.messages[0].deliveryStatus, 'sent');
});

test('customer links use unambiguous exact addresses from local data only', async (t) => {
  const h = harness(t, {
    customers: () => [{ id: 'company', name: 'Buyer', email: 'buyer@buyer.example' }],
  });
  h.respond(batch([received('known')]));
  await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.inbox.list().items[0].customerId, 'company');
  assert.throws(() => h.inbox.markRead(h.inbox.list().items[0].id, true), { status: 400 });
  await assert.rejects(h.inbox.sync({ mailboxId: 'unknown' }), { status: 404 });
});

test('a reply reusing an outgoing Message-ID stays an incoming fact rather than upgrading SMTP acceptance', async (t) => {
  const h = harness(t);
  h.service.putDelivery({
    id: 'send',
    campaignId: 'c',
    mailboxId: 'one',
    from: h.boxes[0].email,
    to: 'buyer@buyer.example',
    subject: 'Intro',
    bodyText: 'Original body',
    status: 'accepted',
    messageId: '<reused@brand.example>',
    sentAt: at,
  });
  const id = h.inbox.list().items[0].id;
  h.respond(batch([received('unused', { messageId: '<reused@brand.example>' })]));
  await h.inbox.sync({ mailboxId: 'one' });
  const messages = h.inbox.detail(id).messages;
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map((m) => m.deliveryStatus).sort(), ['accepted', 'received']);
});

test('search includes earlier message bodies and full text beyond the list preview', async (t) => {
  const h = harness(t);
  h.respond(batch([received('first', { bodyText: 'A'.repeat(500) + 'requested-specification' })]));
  await h.inbox.sync({ mailboxId: 'one' });
  h.respond(
    batch(
      [received('second', { uid: 2, inReplyTo: '<first@buyer.example>', bodyText: 'Thanks' })],
      3,
    ),
  );
  await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(h.inbox.list({ q: 'requested-specification' }).items.length, 1);
});

test('旧正文检索升级后只转换索引一次，并对新增与更新邮件保持原文和邮箱范围', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'mail-search-fold-'));
  let service;
  t.after(async () => {
    await service?.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const boxes = [
    { id: 'one', email: 'sales@brand.example' },
    { id: 'two', email: 'other@brand.example' },
  ];
  const open = () =>
    new OutreachService({
      path: join(folder, 'outreach.sqlite'),
      mailboxes: { list: () => boxes },
    });
  const original = 'L'.repeat(500) + ' ÉTAGÈRE pour fenêtre';
  const old = open();
  old.conversations.putMessage(boxes[0], received('legacy-case', { bodyText: original }));
  old.db.exec(`DROP TRIGGER IF EXISTS mail_thread_search_fold_insert;
    CREATE TRIGGER IF NOT EXISTS mail_thread_search_insert AFTER INSERT ON mailbox_thread_messages BEGIN
      INSERT INTO mailbox_search_text VALUES(new.id,new.thread_id,json_extract(new.data,'$.bodyText'));
    END;
    UPDATE mailbox_search_text SET content=upper(content);`);
  await old.close();

  service = open();
  const inbox = service.conversations;
  const [lead] = inbox.list({ q: 'étagère', mailboxId: 'one' }).items;
  assert.equal(inbox.detail(lead.id).messages[0].bodyText, original);
  assert.match(
    service.db.prepare('SELECT content FROM mailbox_search_text').get().content,
    /étagère/u,
  );

  inbox.putMessage(boxes[1], received('new-case', { bodyText: 'R'.repeat(500) + ' ÄNDERUNG' }));
  assert.equal(inbox.list({ q: 'Änderung', mailboxId: 'one' }).total, 0);
  const [second] = inbox.list({ q: 'änderung', mailboxId: 'two' }).items;
  assert.equal(inbox.detail(second.id).messages[0].bodyText, 'R'.repeat(500) + ' ÄNDERUNG');
  service.db
    .prepare(
      "UPDATE mailbox_thread_messages SET data=json_set(data,'$.bodyText',?) WHERE thread_id=?",
    )
    .run('R'.repeat(500) + ' ÖFFNUNG', second.id);
  assert.equal(inbox.list({ q: 'änderung', mailboxId: 'two' }).total, 0);
  assert.deepEqual(
    inbox.list({ q: 'öffnung', mailboxId: 'two' }).items.map(({ id }) => id),
    [second.id],
  );
});

test('sync persists safe failure diagnostics, distinguishes local storage, and retains the last failure after recovery', async (t) => {
  const h = harness(t);
  h.respond(() => {
    throw Object.assign(new Error('secret authorization token'), {
      code: 'MAILBOX_CREDENTIAL_FAILED',
    });
  });
  let result = await h.inbox.sync({ mailboxId: 'one' });
  const failure = result.mailboxes[0].lastError;
  assert.equal(failure.code, 'MAILBOX_CREDENTIAL_FAILED');
  assert.equal(failure.occurredAt, at);
  assert.match(result.mailboxes[0].error, /无法解密/);
  assert.doesNotMatch(JSON.stringify(result), /secret authorization token/);
  const stored = JSON.parse(h.service.db.prepare('SELECT data FROM mailbox_sync_state').get().data);
  assert.deepEqual(stored.lastError, failure);
  h.respond(batch([received('recovered')]));
  result = await h.inbox.sync({ mailboxId: 'one' });
  assert.equal(result.mailboxes[0].error, null);
  assert.deepEqual(result.mailboxes[0].lastError, failure);
  const putMessage = h.inbox.putMessage;
  h.inbox.putMessage = () => {
    throw Object.assign(new Error('private database path'), { code: 'ERR_SQLITE_ERROR' });
  };
  result = await h.inbox.sync({ mailboxId: 'one' });
  assert.match(result.mailboxes[0].error, /本地保存/);
  assert.equal(result.mailboxes[0].lastError.stage, 'save');
  assert.equal(result.mailboxes[0].lastError.providerCode, 'ERR_SQLITE_ERROR');
  assert.doesNotMatch(JSON.stringify(result), /private database path|授权码/);
  h.inbox.putMessage = putMessage;
});
