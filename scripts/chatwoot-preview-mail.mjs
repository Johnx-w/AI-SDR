import { DatabaseSync } from 'node:sqlite';
import { MailConversations } from '../server/mail-conversations.mjs';
import { createMailboxReader } from '../server/mailbox-reader.mjs';

async function readPassword() {
  const { stdin } = process;
  if (!stdin.isTTY) throw new Error('请从交互式终端输入邮箱客户端授权码。');
  const wasRaw = stdin.isRaw;
  stdin.setRawMode(true);
  let secret = '';
  try {
    console.info('请输入邮箱客户端授权码（输入隐藏），然后按回车。');
    for await (const chunk of stdin.iterator({ destroyOnReturn: false })) {
      for (const character of chunk.toString()) {
        if (character === '\u0003' || character === '\u0004') throw new Error('已取消邮箱读取。');
        if (character === '\r' || character === '\n') return secret;
        if (character === '\b' || character === '\u007f') secret = secret.slice(0, -1);
        else secret += character;
      }
    }
    throw new Error('未收到邮箱客户端授权码。');
  } finally {
    stdin.setRawMode(wasRaw);
    stdin.pause();
  }
}

export async function readChatwootPreviewMail(account) {
  const reader = createMailboxReader({
    account,
    clientPassword: await readPassword(),
    timeoutMs: 180_000,
  });
  const mailbox = { id: 'chatwoot-preview-mail', email: account, configured: true };
  const db = new DatabaseSync(':memory:');
  try {
    const mail = new MailConversations({
      db,
      mailboxes: {
        list: () => [mailbox],
        readMailbox: (_, options) => reader.read({ ...options, inboxOnly: true }),
      },
    });
    const imported = await mail.syncOne(mailbox, '1970-01-02T00:00:00.000Z');
    const state = mail.syncState(mailbox);
    if (state.error) throw new Error(state.error);
    const { items } = mail.list({ mailboxId: mailbox.id, pageSize: 50 });
    const threads = items.map(({ id }) => mail.detail(id));
    const messages = threads.flatMap((thread) => thread.messages);
    const unavailable = messages.filter(({ bodyText }) => !bodyText.trim()).length;
    const withImages = messages.filter(({ inlineImages }) => inlineImages?.length).length;
    console.info(
      `邮箱只读快照：${imported} 封邮件，${threads.length} 个会话，${withImages} 封带内嵌图片，${unavailable} 封无可预览正文，${state.skipped} 封跳过。` +
        (state.hasMore ? ' 已达到本次读取上限。' : ''),
    );
    return { account, threads };
  } finally {
    db.close();
  }
}
