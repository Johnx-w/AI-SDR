export const channels = {
  whatsapp: {
    name: 'WhatsApp',
    mode: 'WhatsApp Business',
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
};

export type Message = {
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
  company: string;
  region: string;
  handle: string;
  tone: 'violet' | 'mint' | 'blue' | 'rose' | 'sand';
  label: string;
  status: Status;
  unread: number;
  activity: number;
  messages: Message[];
};
