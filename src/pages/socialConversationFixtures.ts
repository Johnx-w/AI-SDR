export type SocialStatus = 'ai' | 'review' | 'waiting' | 'human' | 'verify';
export type SocialMessage = {
  kind: 'inbound' | 'ai' | 'human' | 'note';
  text: string;
  at: number;
};

export const socialAccounts = [
  { id: 'sales', name: 'ShadeFlow · 国际销售', number: '+1 202 555 0148' },
  { id: 'projects', name: 'ShadeFlow · 工程项目', number: '+1 202 555 0162' },
] as const;

export type SocialConversation = {
  id: string;
  name: string;
  initials: string;
  tone: 'purple' | 'teal' | 'sand' | 'blue' | 'rose';
  company?: string;
  market: string;
  number: string;
  account: (typeof socialAccounts)[number]['id'];
  status: SocialStatus;
  closed?: boolean;
  unread?: number;
  draft?: string;
  lastInboundAt: number;
  messages: SocialMessage[];
};

export const socialStatuses: Record<SocialStatus, string> = {
  ai: 'AI 接待中',
  review: '待审核',
  waiting: '待人工',
  human: '人工接管中',
  verify: '待核实',
};

export const windowHours = 24 * 60 * 60 * 1000;
const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;

export const socialConversationFixtures: SocialConversation[] = [
  {
    id: 'northline',
    name: 'Sofia Martin',
    initials: 'SM',
    tone: 'purple',
    company: 'Northline Interiors',
    market: '加拿大',
    number: '+1 613 555 0108',
    account: 'sales',
    status: 'ai',
    lastInboundAt: minutesAgo(12),
    messages: [
      {
        kind: 'inbound',
        at: minutesAgo(25),
        text: 'Hi! Do your roller shades come in widths over 2 metres?',
      },
      {
        kind: 'ai',
        at: minutesAgo(24),
        text: 'Hi Sofia! Our RB-220 roller shade is available up to 2.4 m wide. Could you share your window measurements and whether you need blackout fabric?',
      },
      {
        kind: 'inbound',
        at: minutesAgo(12),
        text: 'The windows are 2.2 m wide. We need blackout fabric for 24 rooms.',
      },
      {
        kind: 'ai',
        at: minutesAgo(11),
        text: 'Thanks, Sofia. The RB-220 is available with blackout fabric at that width. What is the destination city for the 24 units?',
      },
    ],
  },
  {
    id: 'harbor',
    name: 'Daniel Brooks',
    initials: 'DB',
    tone: 'teal',
    company: 'Harbor Contracting',
    market: '美国',
    number: '+1 202 555 0113',
    account: 'sales',
    status: 'review',
    unread: 1,
    draft:
      'Hi Daniel, thanks for sharing the quantity. Could you confirm the dimensions and delivery city so our team can prepare a quote?',
    lastInboundAt: minutesAgo(32),
    messages: [
      {
        kind: 'inbound',
        at: minutesAgo(32),
        text: 'Can you quote 80 blackout blinds and confirm a lead time?',
      },
    ],
  },
  {
    id: 'atelier',
    name: 'Amira Haddad',
    initials: 'AH',
    tone: 'sand',
    company: 'Atelier Meridian',
    market: '法国',
    number: '+1 202 555 0126',
    account: 'sales',
    status: 'waiting',
    unread: 2,
    lastInboundAt: minutesAgo(48),
    messages: [
      { kind: 'inbound', at: minutesAgo(49), text: 'We need custom mounting for our project.' },
      { kind: 'inbound', at: minutesAgo(48), text: 'Could I speak to someone on your team?' },
    ],
  },
  {
    id: 'unknown',
    name: '+1 202 555 0194',
    initials: '?',
    tone: 'blue',
    market: '待确认',
    number: '+1 202 555 0194',
    account: 'sales',
    status: 'verify',
    unread: 1,
    lastInboundAt: minutesAgo(63),
    messages: [
      { kind: 'inbound', at: minutesAgo(63), text: 'Hello, I’m looking for a blinds supplier.' },
    ],
  },
  {
    id: 'coast',
    name: 'Emma Wilson',
    initials: 'EW',
    tone: 'rose',
    company: 'Coastline Studio',
    market: '澳大利亚',
    number: '+1 202 555 0132',
    account: 'projects',
    status: 'human',
    lastInboundAt: minutesAgo(195),
    messages: [
      {
        kind: 'inbound',
        at: minutesAgo(195),
        text: 'Thanks! I’ll send the drawings this afternoon.',
      },
    ],
  },
  {
    id: 'verde',
    name: 'Luis Romero',
    initials: 'LR',
    tone: 'teal',
    company: 'Verde Living',
    market: '西班牙',
    number: '+1 202 555 0171',
    account: 'sales',
    status: 'human',
    lastInboundAt: minutesAgo(26 * 60),
    messages: [
      {
        kind: 'inbound',
        at: minutesAgo(26 * 60),
        text: 'Could you share the available colour swatches?',
      },
    ],
  },
  {
    id: 'boreal',
    name: 'Mia Jensen',
    initials: 'MJ',
    tone: 'blue',
    company: 'Boreal Home',
    market: '丹麦',
    number: '+1 202 555 0184',
    account: 'sales',
    status: 'human',
    closed: true,
    lastInboundAt: minutesAgo(3 * 24 * 60),
    messages: [
      { kind: 'inbound', at: minutesAgo(3 * 24 * 60), text: 'The samples arrived. Thank you!' },
    ],
  },
];
