import { readJson } from '../server/app.mjs';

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
    suggestion: '已收到 A 的卷帘样品需求。',
  },
  {
    id: 102,
    channel: 12,
    inbound: 'B-102',
    draft: 'B-202',
    body: '请确认深蓝色百叶样品。',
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

const emptyCollections = new Set([
  'agents',
  'assignable_agents',
  'custom_attribute_definitions',
  'labels',
  'portals',
  'integrations/apps',
  'dashboard_apps',
]);

export function createChatwootPreview() {
  const profile = {
    ...agent,
    email: 'agent@preview.example',
    account_id: workspace.id,
    accounts: [workspace],
    confirmed: true,
    availability: 'online',
    ui_settings: { locale: 'zh_CN', conversation_display_type: 'condensed' },
  };
  const usable = channels.filter(({ id, connected }) => connected && membership.includes(id));
  const canUse = (id) => usable.some((channel) => channel.id === id);
  const start = Math.floor(Date.now() / 1000) - 1800;
  let nextMessage = 500;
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
    return {
      conversation,
      messages: [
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
  const visible = () => conversations.filter(({ conversation }) => canUse(conversation.inbox_id));
  function summary({ conversation, messages }) {
    const latest = messages.at(-1);
    return { ...conversation, messages: [latest], last_non_activity_message: latest };
  }
  function append(thread, content, { private: internal, echo_id: echo } = {}) {
    const existing = echo && thread.messages.find((item) => item.echo_id === echo);
    if (existing) return existing;
    const outgoing = message(thread.conversation, {
      id: nextMessage++,
      content,
      private: internal === true,
      echo_id: echo,
      message_type: 1,
      sender: agent,
      created_at: Math.floor(Date.now() / 1000),
    });
    thread.messages.push(outgoing);
    Object.assign(thread.conversation, {
      last_activity_at: outgoing.created_at,
      timestamp: outgoing.created_at,
    });
    return outgoing;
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
        const { profile: { ui_settings } = {} } = await readJson(request);
        Object.assign(profile.ui_settings, ui_settings);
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
            : list.slice(startIndex, startIndex + 25).map(summary);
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
        if (action === 'conversations') return reply({ payload: related.map(summary) });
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
        if (!action) return reply(summary(thread));
        if (action === 'review') return reply(thread.draft);
        if (action === 'messages') {
          const before = Number(url.searchParams.get('before'));
          const after = Number(url.searchParams.get('after'));
          const payload = thread.messages.filter(
            ({ id: messageId }) => (!before || messageId < before) && (!after || messageId > after),
          );
          return reply({ meta: { contact: conversation.meta.sender, labels: [] }, payload });
        }
        if (['labels', 'attachments', 'participants'].includes(action))
          return reply({ payload: [] });
        if (action === 'inbox_assistant') return reply(null);
      }
      if (method === 'POST') {
        if (action === 'update_last_seen' || action === 'unread') {
          conversation.unread_count = action === 'unread' ? 1 : 0;
          return reply(summary(thread));
        }
        if (action === 'toggle_typing_status') return reply({});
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
          const body = await readJson(request);
          const content = typeof body.content === 'string' ? body.content.trim() : '';
          if (!content) return reply({ error: '请填写正文' }, 400);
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
