export type Channel = 'email' | 'whatsapp' | 'messenger' | 'instagram';
export type InboxAccount = {
  id: string;
  channel: Channel;
  name: string;
  address?: string;
  status: 'sample' | 'pending';
};
export const accounts: InboxAccount[] = [
  {
    id: 'honey',
    channel: 'email',
    name: 'Honey Badger',
    address: 'sales@honeybadger.example',
    status: 'sample',
  },
  {
    id: 'shuang',
    channel: 'email',
    name: 'Shuangsheng',
    address: 'sales@shuangsheng.example',
    status: 'sample',
  },
  { id: 'wa', channel: 'whatsapp', name: 'WhatsApp', status: 'pending' },
  { id: 'fb', channel: 'messenger', name: 'Facebook Messenger', status: 'pending' },
  { id: 'ig', channel: 'instagram', name: 'Instagram', status: 'pending' },
];
export type Message = { kind: 'incoming' | 'outgoing' | 'note'; body: string; time: string };
export type Thread = {
  id: string;
  accountId: string;
  contactId: string;
  updatedAt: number;
  contact: string;
  company: string;
  peerAddress: string;
  subject: string;
  time: string;
  resolved: boolean;
  firstTouch?: string;
  messages: Message[];
};
export interface ChannelAdapter {
  list(accountId: string): Promise<Thread[]>;
  append(accountId: string, threadId: string, message: Message): Promise<void>;
  resolve(accountId: string, threadId: string, resolved: boolean): Promise<void>;
}
const sample = (
  id: string,
  accountId: string,
  contact: string,
  company: string,
  email: string,
  subject: string,
  time: string,
  timestamp: string,
  first: string,
  reply: string,
  firstTouch?: string,
): Thread => ({
  id,
  accountId,
  contactId: 'contact-' + id,
  updatedAt: Date.parse(timestamp),
  contact,
  company,
  peerAddress: email,
  subject,
  time,
  resolved: false,
  firstTouch,
  messages: [
    { kind: 'outgoing', time: '周一 09:15', body: first },
    { kind: 'incoming', time, body: reply },
  ],
});
export function previewAdapters(): Partial<Record<Channel, ChannelAdapter>> {
  const threads = [
    sample(
      'anna',
      'honey',
      'Anna Reed',
      'Northstar Interiors',
      'anna@northstar.example',
      '户外遮阳篷 · 500 套询价',
      '10:42',
      '2026-11-26T10:42:00+08:00',
      'Anna 您好，\n\n附件中的户外遮阳篷系列适合商业露台项目。您可以回复预计数量和安装尺寸，我来准备报价。',
      '收到资料，谢谢！我们在为一个露台项目采购 500 套遮阳篷。请问 3 米宽的型号，单价和交期分别是多少？',
      '已结束 · 客户已回复原开发邮件',
    ),
    sample(
      'maya',
      'shuang',
      'Maya Chen',
      'Cedar Studio',
      'maya@cedar.example',
      '卷帘面料 · 样品交期',
      '09:26',
      '2026-11-26T09:26:00+08:00',
      'Maya 您好，已为您整理两款卷帘面料的信息。',
      '我们想先确认两款面料的颜色。样品最快什么时候可以寄出？',
      '已结束 · 客户已回复原开发邮件',
    ),
    sample(
      'ben',
      'honey',
      'Ben Lewis',
      'Northstar Interiors',
      'ben@northstar.example',
      '安装图纸确认',
      '昨天',
      '2026-11-25T15:00:00+08:00',
      'Ben 您好，露台安装尺寸可以按图纸核对。',
      '施工团队更新了尺寸，请帮忙核对安装预留空间。',
    ),
  ];
  function find(account: string, id: string) {
    const t = threads.find((x) => x.accountId === account && x.id === id);
    if (!t) throw new Error('该收件箱中没有这条会话');
    return t;
  }
  return {
    email: {
      async list(account) {
        return structuredClone(threads.filter((x) => x.accountId === account));
      },
      async append(account, id, msg) {
        const thread = find(account, id);
        thread.messages.push({ ...msg });
        thread.updatedAt = Date.now();
        thread.time = msg.time;
      },
      async resolve(account, id, resolved) {
        find(account, id).resolved = resolved;
      },
    },
  };
}
