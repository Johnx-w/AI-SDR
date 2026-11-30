import sanitizeHtml from 'sanitize-html';
import { readJson } from '../server/app.mjs';
import { MAX_REPLY_ATTACHMENT_BYTES, MAX_REPLY_ATTACHMENTS } from '../server/mail-content.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });

const workspace = {
  id: 1,
  name: '本地会话预览',
  role: 'agent',
  status: 'active',
  locale: 'zh_CN',
  permissions: ['agent'],
  features: { inbox_view: true, chatwoot_v4: true, conversation_unread_counts: true },
  settings: {},
  custom_attributes: {},
};
const agent = { id: 7, name: '预览业务员', available_name: '预览业务员', type: 'user' };
const channels = [
  { id: 11, name: 'WhatsApp A', channel_type: 'Channel::Whatsapp', connected: true },
  { id: 12, name: 'Facebook B', channel_type: 'Channel::FacebookPage', connected: true },
  { id: 13, name: '无权渠道 C', channel_type: 'Channel::Telegram', connected: true },
  { id: 14, name: '未连接渠道 D', channel_type: 'Channel::Api', connected: false },
  { id: 15, name: '空渠道 E', channel_type: 'Channel::Line', connected: true },
];
const membership = [11, 12, 14, 15];
const records = [
  {
    id: 101,
    channel: 11,
    inbound: 'A-101',
    draft: 'A-201',
    body: '请确认浅灰色卷帘样品。',
    image: '04112596e3586574.webp',
    suggestion: '已收到 A 的卷帘样品需求。',
  },
  {
    id: 102,
    channel: 12,
    inbound: 'B-102',
    draft: 'B-202',
    body: '请确认深蓝色百叶样品。',
    image: '4bb118c283a032c0.webp',
    suggestion: '已收到 B 的百叶样品需求。',
  },
  { id: 103, channel: 13, inbound: 'C-103', draft: 'C-203', body: '无权渠道的原始消息。' },
  { id: 104, channel: 14, inbound: 'D-104', draft: 'D-204', body: '未连接渠道的历史消息。' },
];

function message(conversation, fields) {
  return {
    conversation_id: conversation.id,
    inbox_id: conversation.inbox_id,
    account_id: workspace.id,
    content_type: 'text',
    content_attributes: {},
    private: false,
    attachments: [],
    status: 'sent',
    ...fields,
  };
}

function emailBodyHtml({ bodyHtml, inlineImages }, text, registerImage) {
  if (bodyHtml && inlineImages?.length) {
    const rendered = sanitizeHtml(bodyHtml, {
      allowedTags: [
        'p',
        'br',
        'div',
        'span',
        'strong',
        'b',
        'em',
        'i',
        'ul',
        'ol',
        'li',
        'blockquote',
        'table',
        'tbody',
        'tr',
        'th',
        'td',
        'img',
      ],
      allowedAttributes: { img: ['src', 'alt'] },
      allowedSchemes: ['http', 'https'],
      transformTags: {
        img: (tagName, { src = '', alt = '' }) => {
          let id = '';
          if (/^cid:/iu.test(src)) {
            try {
              id = decodeURIComponent(src.slice(4)).trim().replace(/^<|>$/gu, '').toLowerCase();
            } catch {}
          }
          const image = id && inlineImages.find(({ cid }) => cid === id);
          const safe =
            image &&
            /^image\/(?:png|jpeg|gif|webp)$/u.test(image.contentType) &&
            /^[A-Za-z0-9+/]+={0,2}$/u.test(image.contentBase64);
          return { tagName, attribs: safe ? { src: registerImage(image), alt } : {} };
        },
      },
      exclusiveFilter: (node) => node.tag === 'img' && !node.attribs.src,
    });
    if (rendered.includes('<img ')) return rendered;
  }
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/\r?\n/gu, '<br>');
}

function emailConversations(threads, channel, origin, replies, canSend = !!replies) {
  const firstId = replies ? channel.id * 1000 : 1000;
  let messageId = firstId * 10;
  const contacts = new Map();
  return threads.map(({ conversation: thread, messages }, index) => {
    const contact = contacts.get(thread.participant) ?? {
      id: firstId + contacts.size,
      name: thread.participantName || thread.participant,
      email: thread.participant,
      type: 'contact',
      custom_attributes: {},
      additional_attributes: {},
    };
    contacts.set(thread.participant, contact);
    const timestamp = Date.parse(thread.updatedAt) / 1000;
    const context = replies?.detailExtras(thread.id).replyContext;
    const conversation = {
      id: firstId + index,
      account_id: workspace.id,
      inbox_id: channel.id,
      meta: {
        sender: contact,
        channel: channel.channel_type,
        assignee: agent,
        assignee_type: 'User',
      },
      status: 'open',
      priority: null,
      muted: false,
      can_reply: canSend && !!context?.canSend,
      unread_count: Number(thread.unread),
      labels: [],
      custom_attributes: {},
      additional_attributes: {
        mail_subject: thread.subject,
        email_reply:
          canSend && context?.canSend ? { to: context.to, subject: context.subject } : undefined,
        email_reply_disabled_reason: canSend
          ? context?.reason
          : replies
            ? '当前账号只有邮件查看权限'
            : '本地预览仅供查看',
      },
      created_at: Date.parse(messages[0].occurredAt) / 1000,
      updated_at: timestamp,
      timestamp,
      last_activity_at: timestamp,
    };
    const media = [];
    const registerImage = ({ contentType, contentBase64 }) => {
      const id = media.push({ contentType, bytes: Buffer.from(contentBase64, 'base64') });
      return `${origin}/chatwoot-preview/api/v1/accounts/1/conversations/${conversation.id}/inline_image?id=${id}`;
    };
    return {
      conversation,
      draft: null,
      readOnly: !canSend,
      mailThreadId: replies && thread.id,
      media,
      messages: messages.map((item) => {
        const body = item.bodyText.trim() ? item.bodyText : '这封邮件暂无可预览的正文。';
        return message(conversation, {
          id: messageId++,
          message_type: item.direction === 'outbound' ? 1 : 0,
          content_type: 'incoming_email',
          content: body,
          sender: item.direction === 'outbound' ? agent : contact,
          created_at: Date.parse(item.occurredAt) / 1000,
          content_attributes: {
            email: {
              from: [item.from],
              to: item.toAddresses,
              cc: item.cc,
              subject: item.subject,
              text_content: { full: body },
              html_content: { full: emailBodyHtml(item, body, registerImage) },
            },
          },
        });
      }),
    };
  });
}

async function readEmailReply(request) {
  if (!request.headers['content-type']?.startsWith('multipart/form-data'))
    return readJson(request, 512 * 1024);
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REPLY_ATTACHMENT_BYTES + 512 * 1024) throw fail(413, '请求内容或附件过大');
    chunks.push(chunk);
  }
  const form = await new Response(Buffer.concat(chunks), {
    headers: { 'Content-Type': request.headers['content-type'] },
  })
    .formData()
    .catch(() => {
      throw fail(400, '邮件附件格式不正确');
    });
  const files = form.getAll('attachments[]');
  if (files.length > MAX_REPLY_ATTACHMENTS || files.some((file) => !(file instanceof File)))
    throw fail(400, '邮件附件格式或数量不正确');
  return {
    content: form.get('content'),
    email_html_content: form.get('email_html_content'),
    private: form.get('private') === 'true',
    echo_id: form.get('echo_id'),
    attachments: await Promise.all(
      files.map(async (file) => ({
        name: file.name,
        contentType: file.type,
        contentBase64: Buffer.from(await file.arrayBuffer()).toString('base64'),
      })),
    ),
  };
}

const emptyCollections = new Set([
  'agents',
  'assignable_agents',
  'custom_attribute_definitions',
  'labels',
  'portals',
  'integrations/apps',
  'dashboard_apps',
]);

export function createChatwootPreview({
  email,
  emailReplies,
  officialMail,
  canReplyToEmail = true,
  origin = 'http://127.0.0.1:14572',
} = {}) {
  const profile = {
    ...agent,
    email: 'agent@preview.example',
    account_id: workspace.id,
    accounts: [workspace],
    confirmed: true,
    availability: 'online',
    display_name: agent.name,
    auto_offline: true,
    ui_settings: { locale: 'zh_CN', conversation_display_type: 'condensed' },
  };
  const usable = channels.filter(({ id, connected }) => connected && membership.includes(id));
  const emailChannel = email && {
    id: 16,
    name: `${email.account}（只读）`,
    email: email.account,
    channel_type: 'Channel::Email',
    connected: true,
  };
  if (emailChannel) usable.push(emailChannel);
  for (const { channel, authorized } of emailReplies?.inboxes ?? []) {
    if (authorized) usable.push(channel);
  }
  const canUse = (id) => usable.some((channel) => channel.id === id);
  const start = Math.floor(Date.now() / 1000) - 1800;
  let nextMessage = 500;
  let nextEmailMessage = 1000000;
  const conversations = records.map((record, index) => {
    const contact = {
      id: 301 + index,
      name: '林女士',
      type: 'contact',
      custom_attributes: {},
      additional_attributes: {},
    };
    const timestamp = start + index * 60;
    const conversation = {
      id: record.id,
      account_id: workspace.id,
      inbox_id: record.channel,
      meta: {
        sender: contact,
        channel: channels.find(({ id }) => id === record.channel).channel_type,
        assignee: agent,
        assignee_type: 'User',
      },
      status: 'open',
      priority: null,
      muted: false,
      can_reply: true,
      unread_count: 1,
      labels: [],
      custom_attributes: {},
      additional_attributes: {},
      created_at: timestamp,
      updated_at: timestamp,
      timestamp,
      last_activity_at: timestamp,
    };
    const imageUrl = record.image && `/src/components/price-catalog/images/${record.image}`;
    const imageMessageId = 391 + index;
    return {
      conversation,
      messages: [
        ...(imageUrl
          ? [
              message(conversation, {
                id: imageMessageId,
                message_type: 0,
                content: null,
                sender: contact,
                created_at: timestamp - 5,
                attachments: [
                  {
                    id: imageMessageId,
                    message_id: imageMessageId,
                    file_type: 'image',
                    extension: 'webp',
                    data_url: imageUrl,
                    thumb_url: imageUrl,
                  },
                ],
              }),
            ]
          : []),
        message(conversation, {
          id: 401 + index,
          source_id: record.inbound,
          message_type: 0,
          content: record.body,
          sender: contact,
          created_at: timestamp,
        }),
      ],
      draft: { id: record.draft, revision: 1, content: record.suggestion || '隔离控制记录' },
      approval: null,
    };
  });
  if (emailChannel) conversations.push(...emailConversations(email.threads, emailChannel, origin));
  for (const { channel, threads, authorized } of emailReplies?.inboxes ?? []) {
    if (authorized)
      conversations.push(
        ...emailConversations(threads, channel, origin, emailReplies.replies, canReplyToEmail),
      );
  }
  const visible = () => conversations.filter(({ conversation }) => canUse(conversation.inbox_id));
  function summary({ conversation, messages }, includeBody = false) {
    const latest = messages.at(-1);
    if (conversation.meta.channel === 'Channel::Email') {
      return {
        ...conversation,
        // Chatwoot treats IDs in messages as already fetched when the conversation opens.
        messages: includeBody ? [latest] : [],
        last_non_activity_message: {
          ...latest,
          content: latest.content_attributes.email?.subject || latest.content.slice(0, 180),
          content_attributes: {},
        },
      };
    }
    return { ...conversation, messages: [latest], last_non_activity_message: latest };
  }
  function append(thread, content, { private: internal, echo_id: echo } = {}, fields = {}) {
    const existing = echo && thread.messages.find((item) => item.echo_id === echo);
    if (existing) return existing;
    const outgoing = message(thread.conversation, {
      id: thread.mailThreadId ? nextEmailMessage++ : nextMessage++,
      content,
      private: internal === true,
      echo_id: echo,
      message_type: 1,
      sender: agent,
      created_at: Math.floor(Date.now() / 1000),
      ...fields,
    });
    thread.messages.push(outgoing);
    Object.assign(thread.conversation, {
      last_activity_at: outgoing.created_at,
      timestamp: outgoing.created_at,
    });
    return outgoing;
  }

  async function replyToEmail(thread, body, content) {
    const echo = body.echo_id;
    if (typeof echo !== 'string' || !/^[\w-]{8,100}$/u.test(echo))
      throw fail(400, '回信发送需要有效的幂等编号');

    const { replies } = emailReplies;
    const id = thread.mailThreadId;
    const idempotencyKey = `chatwoot-${thread.conversation.id}-${echo}`;
    const path = `/${id}`;
    const {
      replyContext,
      draft,
      replies: operations,
    } = officialMail ? await officialMail(path) : replies.detailExtras(id);
    if (!replyContext.canSend) throw fail(403, replyContext.reason || '该邮箱当前不可发送');
    const email = {
      bodyText: content,
      bodyHtml: body.email_html_content || '',
      attachments: body.attachments ?? [],
    };
    const prior = operations.find((operation) => operation.idempotencyKey === idempotencyKey);
    const replyToMessageId = prior?.replyToMessageId ?? replyContext.replyToMessageId;
    const save = { ...email, replyToMessageId, revision: draft?.revision || 0 };
    const saved = prior
      ? null
      : officialMail
        ? (await officialMail(`${path}/draft`, 'PUT', save)).draft
        : replies.saveDraft(id, save);
    const send = {
      ...email,
      replyToMessageId,
      draftRevision: prior?.draftRevision ?? saved?.revision,
      idempotencyKey,
    };
    const { reply, messages } = officialMail
      ? await officialMail(`${path}/reply`, 'POST', send)
      : await replies.reply(id, send);
    if (reply.status !== 'accepted') throw fail(409, reply.error);
    const existing = thread.messages.find(({ source_id }) => source_id === reply.messageId);
    if (existing) return existing;
    const sentMail = messages?.find(({ messageId }) => messageId === reply.messageId);
    if (!sentMail) throw fail(409, reply.recordError || '邮件已被服务商接受，请刷新原会话后核对');
    return append(thread, sentMail.bodyText, body, {
      source_id: reply.messageId,
      content_type: 'incoming_email',
      content_attributes: {
        email: {
          from: [reply.from],
          to: [reply.to],
          subject: reply.subject,
          text_content: { full: sentMail.bodyText },
          html_content: { full: sentMail.bodyHtml || emailBodyHtml({}, sentMail.bodyText) },
        },
      },
    });
  }

  return async (request, response) => {
    const reply = (data, status = 200) => {
      response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      response.end(JSON.stringify(data));
    };
    const missing = () => reply({ error: '当前会话或渠道不可用' }, 404);
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const method = request.method;
      const path = url.pathname.replace(/^\/chatwoot-preview\/api\/v1\//, '').replace(/\/$/, '');
      if (path === 'profile' && method === 'GET') return reply(profile);
      if (path === 'profile' && method === 'PUT') {
        const { profile: { ui_settings, display_name, availability, auto_offline } = {} } =
          await readJson(request);
        Object.assign(profile.ui_settings, ui_settings);
        if (typeof display_name === 'string' && display_name.trim() && display_name.length <= 80)
          profile.available_name = profile.display_name = display_name.trim();
        if (['online', 'busy', 'offline'].includes(availability))
          profile.availability = availability;
        if (typeof auto_offline === 'boolean') profile.auto_offline = auto_offline;
        return reply(profile);
      }
      if (path === 'profile/set_active_account' && method === 'PUT') return reply(profile);
      if (path === 'accounts/1' && method === 'GET') return reply(workspace);
      if (!path.startsWith('accounts/1/')) return missing();
      const resource = path.slice('accounts/1/'.length);
      if (method === 'GET' && resource === 'inboxes') return reply({ payload: usable });
      if (method === 'GET' && ['teams', 'custom_filters'].includes(resource)) return reply([]);
      if (method === 'GET' && emptyCollections.has(resource)) return reply({ payload: [] });
      if (method === 'GET' && resource === 'notifications')
        return reply({ data: { payload: [], meta: { count: 0, unread_count: 0 } } });
      if (method === 'GET' && resource === 'notifications/unread_count') return reply(0);
      if (method === 'GET' && resource === 'cache_keys') return reply({ cache_keys: {} });
      if (method === 'GET' && resource === 'conversations/unread_counts') {
        const inboxes = Object.fromEntries(usable.map(({ id }) => [id, 0]));
        let all = 0;
        for (const { conversation } of visible()) {
          inboxes[conversation.inbox_id] += conversation.unread_count;
          all += conversation.unread_count;
        }
        return reply({ payload: { all_count: all, inboxes } });
      }
      if (method === 'GET' && ['conversations', 'conversations/meta'].includes(resource)) {
        const { searchParams } = url;
        const inbox = Number(searchParams.get('inbox_id') || 0);
        if (inbox && !canUse(inbox)) return missing();
        const status = searchParams.get('status') || 'open';
        const list = visible().filter(
          ({ conversation }) =>
            (!inbox || conversation.inbox_id === inbox) &&
            (status === 'all' || conversation.status === status) &&
            !searchParams.get('conversation_type') &&
            !searchParams.get('team_id'),
        );
        const sort = searchParams.get('sort_by') || 'last_activity_at_desc';
        const sortField = sort.startsWith('created_at') ? 'created_at' : 'last_activity_at';
        const sign = sort.endsWith('_asc') ? 1 : -1;
        list.sort((a, b) => sign * (a.conversation[sortField] - b.conversation[sortField]));
        const meta = {
          mine_count: list.length,
          assigned_count: list.length,
          unassigned_count: 0,
          all_count: list.length,
        };
        if (resource.endsWith('/meta')) return reply({ meta });
        const startIndex = (Math.max(1, Number(searchParams.get('page')) || 1) - 1) * 25;
        const payload =
          searchParams.get('assignee_type') === 'unassigned'
            ? []
            : list.slice(startIndex, startIndex + 25).map((thread) => summary(thread));
        return reply({ data: { meta, payload } });
      }
      const contactRoute =
        /^contacts\/(\d+)(?:\/(conversations|attachments|notes|labels|contactable_inboxes))?$/.exec(
          resource,
        );
      if (method === 'GET' && contactRoute) {
        const [, id, action] = contactRoute;
        const related = visible().filter(
          ({ conversation }) => conversation.meta.sender.id === Number(id),
        );
        if (!related.length) return missing();
        if (!action) return reply({ payload: related[0].conversation.meta.sender });
        if (action === 'conversations')
          return reply({ payload: related.map((thread) => summary(thread)) });
        return reply({ payload: [] });
      }
      const match = /^conversations\/(\d+)(?:\/(\w+))?$/.exec(resource);
      if (!match) return missing();
      const [, id, action] = match;
      const thread = visible().find(({ conversation }) => conversation.id === Number(id));
      if (!thread) return missing();
      const { conversation } = thread;
      if (
        url.searchParams.has('inbox_id') &&
        Number(url.searchParams.get('inbox_id')) !== conversation.inbox_id
      )
        return missing();
      if (method === 'GET') {
        if (!action) return reply(summary(thread, true));
        if (action === 'review') return reply(thread.draft);
        if (action === 'inline_image') {
          const image = thread.media?.[Number(url.searchParams.get('id')) - 1];
          if (!image) return missing();
          response.writeHead(200, {
            'Content-Type': image.contentType,
            'Content-Length': image.bytes.length,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          return response.end(image.bytes);
        }
        if (action === 'messages') {
          const before = Number(url.searchParams.get('before'));
          const after = Number(url.searchParams.get('after'));
          const payload = thread.messages.filter(
            ({ id: messageId }) => (!before || messageId < before) && (!after || messageId > after),
          );
          return reply({ meta: { contact: conversation.meta.sender, labels: [] }, payload });
        }
        if (action === 'attachments')
          return reply({
            payload: thread.messages.flatMap(({ attachments, sender, created_at }) =>
              attachments.map((item) => ({ ...item, sender, created_at })),
            ),
          });
        if (['labels', 'participants'].includes(action)) return reply({ payload: [] });
        if (action === 'inbox_assistant') return reply(null);
      }
      if (method === 'POST') {
        if (action === 'update_last_seen' || action === 'unread') {
          conversation.unread_count = action === 'unread' ? 1 : 0;
          return reply(summary(thread));
        }
        if (action === 'toggle_typing_status') return reply({});
        if (thread.readOnly) return reply({ error: '此邮箱在本地预览中仅供查看' }, 403);
        if (['mute', 'unmute'].includes(action)) {
          conversation.muted = action === 'mute';
          return reply(summary(thread));
        }
        if (action === 'toggle_status') {
          const { status, snoozed_until } = await readJson(request);
          if (!['open', 'pending', 'resolved', 'snoozed'].includes(status))
            return reply({ error: '无效会话状态' }, 400);
          Object.assign(conversation, { status, snoozed_until });
          return reply({ payload: { current_status: status, snoozed_until } });
        }
        if (['messages', 'review'].includes(action)) {
          const isEmailReply = action === 'messages' && thread.mailThreadId;
          const body = isEmailReply ? await readEmailReply(request) : await readJson(request);
          const content = typeof body.content === 'string' ? body.content.trim() : '';
          if (!content) return reply({ error: '请填写正文' }, 400);
          if (isEmailReply && body.private !== true)
            return reply(await replyToEmail(thread, body, content));
          if (action === 'messages') return reply(append(thread, content, body));
          if (
            thread.approval?.revision === body.revision &&
            thread.approval.outgoing.content === content
          )
            return reply(thread.approval.outgoing);
          if (!thread.draft || body.revision !== thread.draft.revision)
            return reply({ error: '待审回复版本已变化' }, 409);
          const outgoing = append(thread, content);
          thread.approval = { revision: body.revision, outgoing };
          thread.draft = null;
          return reply(outgoing);
        }
      }
      return missing();
    } catch (error) {
      return reply({ error: error.status ? error.message : '预览请求失败' }, error.status || 500);
    }
  };
}
