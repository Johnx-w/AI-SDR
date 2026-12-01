export const channels = {
  whatsapp: {
    name: 'WhatsApp',
    mode: 'WhatsApp Business',
    account: '商务电话号码',
    example: '+1 202 555 0148',
  },
  facebook: {
    name: 'Facebook',
    mode: 'Messenger 公共主页',
    account: '主页名称',
    example: 'ShadeFlow Global',
  },
  linkedin: {
    name: 'LinkedIn',
    mode: '自定义渠道',
    account: '公司主页或账号名称',
    example: 'ShadeFlow Trade',
  },
  x: { name: 'X', mode: '自定义渠道', account: '账号名称', example: '@shadeflow_trade' },
  instagram: {
    name: 'Instagram',
    mode: 'Instagram 专业账号',
    account: '账号名称',
    example: '@shadeflow.studio',
  },
} as const;

export type Channel = keyof typeof channels;
export const channelIds = Object.keys(channels) as Channel[];
export const members = ['Jamie', 'Mia', 'Alex'];
export const statuses = {
  open: '待处理',
  pending: '待接管',
  snoozed: '稍后处理',
  resolved: '已解决',
} as const;
export type Status = keyof typeof statuses;
export type Inbox = {
  id: string;
  channel: Channel;
  name: string;
  account: string;
  members: string[];
  autoAssign: boolean;
};

export const initialInboxes: Inbox[] = [
  {
    id: 'wa-sales',
    channel: 'whatsapp',
    name: '国际销售',
    account: '+1 202 555 0148',
    members: ['Jamie', 'Mia'],
    autoAssign: true,
  },
  {
    id: 'wa-service',
    channel: 'whatsapp',
    name: '售后支持',
    account: '+44 7700 900128',
    members: ['Alex'],
    autoAssign: false,
  },
  {
    id: 'fb-global',
    channel: 'facebook',
    name: 'ShadeFlow Global',
    account: 'ShadeFlow Global',
    members: ['Jamie', 'Alex'],
    autoAssign: true,
  },
  {
    id: 'li-trade',
    channel: 'linkedin',
    name: 'ShadeFlow Trade',
    account: 'ShadeFlow Trade',
    members: ['Jamie'],
    autoAssign: false,
  },
  {
    id: 'x-global',
    channel: 'x',
    name: 'ShadeFlow Updates',
    account: '@shadeflow_trade',
    members: ['Alex'],
    autoAssign: false,
  },
  {
    id: 'ig-studio',
    channel: 'instagram',
    name: 'ShadeFlow Studio',
    account: '@shadeflow.studio',
    members: ['Mia'],
    autoAssign: true,
  },
  {
    id: 'ig-contract',
    channel: 'instagram',
    name: '工程项目',
    account: '@shadeflow.contract',
    members: ['Mia'],
    autoAssign: false,
  },
];

export type Message = {
  kind: 'incoming' | 'reply' | 'note';
  text: string;
  time: string;
  author?: string;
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
  assignee: string;
  unread: number;
  activity: number;
  messages: Message[];
};

const fixtures = [
  [
    1048,
    'wa-sales',
    'Amelia Brooks',
    'Harbour Shade Co.',
    '美国 · 纽约',
    '+1 202 555 0116',
    'violet',
    '样品询盘',
    'open',
    'Jamie',
    2,
    'We’re preparing a showroom refresh for January. Do you offer motorized roller shades for trade partners?',
    '10:42',
  ],
  [
    1047,
    'ig-studio',
    'Diego Martín',
    'Casa Nativa',
    '西班牙 · 巴塞罗那',
    '@diego.casanativa',
    'mint',
    '索取目录',
    'open',
    '',
    1,
    'Hi! Could you send your latest fabric catalogue?',
    '10:24',
  ],
  [
    1046,
    'fb-global',
    'Chloe Wilson',
    'Verve Interiors',
    '英国 · 伦敦',
    'Chloe Wilson',
    'blue',
    '报价咨询',
    'open',
    'Alex',
    1,
    'Thanks, I’d like a quote for three window sizes.',
    '10:08',
  ],
  [
    1045,
    'li-trade',
    'Noah Bennett',
    'Radius Contract',
    '加拿大 · 多伦多',
    'Noah Bennett',
    'sand',
    '经销合作',
    'open',
    'Jamie',
    0,
    'Would you be open to a distribution partnership?',
    '09:56',
  ],
  [
    1044,
    'x-global',
    'Yuki Tanaka',
    'Kumo Design',
    '日本 · 东京',
    '@yuki_kumo',
    'rose',
    '项目咨询',
    'open',
    '',
    0,
    'Do you ship samples to Tokyo?',
    '09:31',
  ],
  [
    1043,
    'wa-service',
    'Priya Shah',
    'Northline Living',
    '英国 · 曼彻斯特',
    '+44 7700 900146',
    'mint',
    '售后支持',
    'open',
    'Alex',
    0,
    'We received the replacement remote. How do we pair it?',
    '昨天',
  ],
  [
    1042,
    'fb-global',
    'Lucas Bernard',
    'Maison Lumière',
    '法国 · 里昂',
    'Lucas Bernard',
    'blue',
    '索取目录',
    'open',
    '',
    0,
    'I’m looking for blackout fabrics for a hospitality project.',
    '昨天',
  ],
  [
    1041,
    'wa-sales',
    'Olivia Smith',
    'Morrow Studio',
    '澳大利亚 · 悉尼',
    '+61 491 570 021',
    'sand',
    '报价咨询',
    'pending',
    '',
    0,
    'Can I request pricing for a 20-unit trial order?',
    '昨天',
  ],
  [
    1040,
    'ig-studio',
    'Lina Meyer',
    'Atelier Fenst',
    '德国 · 柏林',
    '@lina.atelier',
    'violet',
    '样品询盘',
    'resolved',
    'Mia',
    0,
    'The swatches arrived today, thank you!',
    '昨天',
  ],
] as const;

export const initialConversations: Conversation[] = fixtures.map(
  ([
    id,
    inbox,
    name,
    company,
    region,
    handle,
    tone,
    label,
    status,
    assignee,
    unread,
    text,
    time,
  ]) => ({
    id,
    inbox,
    name,
    company,
    region,
    handle,
    tone,
    label,
    status,
    assignee,
    unread,
    activity: id,
    messages:
      id === 1048
        ? [
            { kind: 'incoming', time: '10:24', text },
            {
              kind: 'reply',
              time: '10:31',
              author: 'Jamie',
              text: 'Hi Amelia! Yes, we have a trade range of motorized roller shades. I can put together a sample kit with our most popular fabrics.',
            },
            {
              kind: 'incoming',
              time,
              text: 'That would be great. Could you include light-filtering and blackout options, and share the lead time for samples?',
            },
          ]
        : [{ kind: 'incoming', time, text }],
  }),
);
