export const channels = {
  whatsapp: {
    name: 'WhatsApp',
    mode: 'Baileys 扫码 / Meta Cloud API',
  },
  facebook: {
    name: 'Facebook',
    mode: 'Messenger 公共主页',
  },
  linkedin: {
    name: 'LinkedIn',
    mode: '合作伙伴消息接入',
  },
  x: { name: 'X', mode: 'OAuth 2.0 用户授权' },
  instagram: {
    name: 'Instagram',
    mode: 'Instagram 专业账号',
  },
} as const;

export type Channel = keyof typeof channels;
export const channelIds = Object.keys(channels) as Channel[];
export const statuses = {
  open: '待处理',
  review: '待人工确认',
  pending: '待跟进',
  snoozed: '稍后处理',
  resolved: '已解决',
} as const;
export type Status = keyof typeof statuses;
export type Inbox = {
  id: string;
  channel: Channel;
  name: string;
  account: string;
  status?: string;
  issue?: string;
  transport?: 'meta' | 'baileys';
  projectId?: number | null;
  projectName?: string;
  coexistence?: boolean;
  hasPhoneEcho?: boolean;
  mode?: 'draft' | 'auto';
  instruction?: string | null;
  materialIds?: string[] | null;
  handoffText?: string;
  pilotAllowed?: boolean;
  version?: number;
  conversationCount?: number;
};

export type WhatsAppProject = {
  id: number;
  name: string;
  version?: number;
  instruction?: string;
  members?: string[];
  materialIds?: string[];
};

export type WhatsAppThread = {
  pendingId: number | null;
  canSend: boolean;
  issue: string;
  uncertainId: number | null;
  handoffReason: string;
  draft: {
    state: 'queued' | 'scheduled' | 'ready' | 'review';
    revision: number;
    body: string;
    reason: string;
    sources: WhatsAppDraftSource[];
  } | null;
};
export type WhatsAppDraftSource = { file?: string; ref?: string };

export type MessageMedia = {
  id: number;
  mime: string;
  name: string;
  size: number | null;
  state: 'ready' | 'pending' | 'failed' | 'large' | 'missing';
};
export type Message = {
  media?: MessageMedia;
  kind: 'incoming' | 'reply' | 'note';
  text: string;
  time: string;
  author?: string;
  status?: string;
};
export type Conversation = {
  id: number;
  inbox: string;
  name: string;
  contactAlias?: string;
  avatarUrl?: string;
  company: string;
  region: string;
  handle: string;
  tone: 'violet' | 'mint' | 'blue' | 'rose' | 'sand';
  label: string;
  status: Status;
  unread: number;
  activity: number;
  revision?: number;
  messages: Message[];
};

export function isInbox(value: unknown): value is Inbox {
  const item = value as Partial<Inbox> | null;
  return Boolean(
    item &&
      channelIds.includes(item.channel as Channel) &&
      [item.id, item.name, item.account].every(
        (field) => typeof field === 'string' && field.trim(),
      ) &&
      (item.issue == null || typeof item.issue === 'string') &&
      (item.status == null || typeof item.status === 'string') &&
      (item.conversationCount == null ||
        (Number.isSafeInteger(item.conversationCount) && item.conversationCount >= 0)),
  );
}

export function isMessageList(value: unknown): value is Message[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: Partial<Message> | null) =>
        item &&
        ['incoming', 'reply', 'note'].includes(item.kind ?? '') &&
        typeof item.text === 'string' &&
        typeof item.time === 'string' &&
        (!item.media ||
          (Number.isSafeInteger(item.media.id) &&
            item.media.id > 0 &&
            typeof item.media.mime === 'string' &&
            typeof item.media.name === 'string' &&
            ['ready', 'pending', 'failed', 'large', 'missing'].includes(item.media.state))) &&
        (item.author == null || typeof item.author === 'string') &&
        (item.status == null || typeof item.status === 'string'),
    )
  );
}

export function isConversation(value: unknown): value is Conversation {
  const item = value as Partial<Conversation> | null;
  return Boolean(
    item &&
      Number.isSafeInteger(item.id) &&
      Number(item.id) > 0 &&
      Number.isFinite(item.activity) &&
      Number.isSafeInteger(item.unread) &&
      typeof item.status === 'string' &&
      Object.hasOwn(statuses, item.status) &&
      (item.contactAlias == null || typeof item.contactAlias === 'string') &&
      (item.avatarUrl == null || typeof item.avatarUrl === 'string') &&
      [item.inbox, item.name, item.company, item.region, item.handle, item.tone, item.label].every(
        (field) => typeof field === 'string',
      ) &&
      isMessageList(item.messages),
  );
}
