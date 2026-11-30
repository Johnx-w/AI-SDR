import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OutreachMailboxes } from '../server/outreach-mailboxes.mjs';
import { OutreachService } from '../server/outreach-service.mjs';

export async function createPreviewEmailReplies() {
  const now = Date.now();
  const fixtures = [
    { id: 17, subject: '历史邮件回复演示', ageHours: 72 },
    { id: 18, subject: '当天邮件回复演示', ageHours: 1 },
    { id: 19, subject: '无权邮箱对照', ageHours: 72, authorized: false },
  ].map(({ id, subject, ageHours, authorized = true }) => ({
    id,
    name: subject,
    channel_type: 'Channel::Email',
    authorized,
    mailbox: {
      id: `preview-mail-${id}`,
      email: `sales-${id}@brand.example`,
      credential: 'preview-placeholder',
      credentialProtection: 'aes-256-gcm-local-key',
      verification: { smtpVerified: true, checkedAt: new Date(now).toISOString() },
    },
    occurredAt: new Date(now - ageHours * 3600000).toISOString(),
    sender: `buyer-${id}@customer.example`,
    recipient: `reply-${id}@customer.example`,
    messageId: `<preview-${id}@customer.example>`,
  }));
  const sent = [];
  const directory = mkdtempSync(join(tmpdir(), 'shadeflow-preview-mail-'));
  const path = join(directory, 'mailboxes.json');
  writeFileSync(
    path,
    JSON.stringify({ schemaVersion: 1, mailboxes: fixtures.map(({ mailbox }) => mailbox) }),
  );
  const mailboxes = new OutreachMailboxes({
    path,
    seedPath: null,
    unprotect: async () => 'preview-placeholder',
    mailboxReaderFactory: ({ account }) => {
      const fixture = fixtures.find(({ mailbox }) => mailbox.email === account);
      return {
        read: async () => ({
          folders: [
            {
              path: 'INBOX',
              uidValidity: '1',
              nextUid: 2,
              messages: [
                {
                  uid: 1,
                  from: fixture.sender,
                  to: fixture.mailbox.email,
                  toAddresses: [fixture.mailbox.email],
                  replyTo: [fixture.recipient],
                  subject: fixture.name,
                  bodyText: `${fixture.name}的原始来信。`,
                  direction: 'inbound',
                  bodyFormatVersion: 2,
                  messageId: fixture.messageId,
                  occurredAt: fixture.occurredAt,
                },
              ],
            },
          ],
          hasMore: false,
        }),
      };
    },
    transportFactory: ({ auth }) => ({
      sendMail: async (mail) => {
        const mailbox = fixtures.find(({ mailbox }) => mailbox.email === auth.user).mailbox;
        sent.push({ mailboxId: mailbox.id, ...mail });
        return { accepted: [mail.to] };
      },
    }),
    imapFactory: () => ({
      connect: async () => {},
      list: async () => [{ specialUse: '\\Sent', path: 'Sent' }],
      getMailboxLock: async () => ({ release() {} }),
      search: async () => [],
      append: async () => true,
      logout: async () => {},
    }),
  });
  const service = new OutreachService({ mailboxes });
  await service.conversations.sync();
  return {
    sent,
    service,
    replies: service.replies,
    close: async () => {
      await service.close();
      unlinkSync(path);
      rmdirSync(directory);
    },
    inboxes: fixtures.map(({ mailbox, id, name, channel_type, authorized }) => ({
      channel: { id, name, channel_type, email: mailbox.email, connected: true },
      authorized,
      threads: service.conversations
        .list({ mailboxId: mailbox.id })
        .items.map(({ id: threadId }) => service.conversations.detail(threadId)),
    })),
  };
}
