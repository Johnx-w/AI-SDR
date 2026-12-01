import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Facebook,
  Globe2,
  Inbox as InboxIcon,
  Instagram,
  Linkedin,
  LockKeyhole,
  MessageCircle,
  MessagesSquare,
  PanelRight,
  Phone,
  Plus,
  Search,
  Send,
  Settings2,
  Tag,
  UsersRound,
  X,
} from 'lucide-react';
import {
  channelIds,
  channels,
  initialConversations,
  initialInboxes,
  members,
  statuses,
  type Channel,
  type Conversation,
  type Inbox,
  type Status,
} from './socialCommunicationDemo';
import './SocialCommunicationPrototype.css';

const channelIcons = {
  whatsapp: Phone,
  facebook: Facebook,
  linkedin: Linkedin,
  x: null,
  instagram: Instagram,
};
const queues = { all: '全部', mine: '分配给我', unassigned: '未分配' } as const;
type Queue = keyof typeof queues;
type DialogState = { channel?: Channel; inbox?: Inbox };

function ChannelIcon({ channel }: { channel: Channel }) {
  const Icon = channelIcons[channel];
  return (
    <span className="social-channel-icon" data-channel={channel} aria-hidden="true">
      {Icon ? <Icon size={14} strokeWidth={2.2} /> : '𝕏'}
    </span>
  );
}

function Avatar({ conversation, brand }: { conversation: Conversation; brand?: Channel }) {
  return (
    <span className="social-avatar" data-tone={conversation.tone} aria-hidden="true">
      {conversation.name
        .split(' ')
        .slice(0, 2)
        .map((part) => part[0])
        .join('')}
      {brand && <ChannelIcon channel={brand} />}
    </span>
  );
}

function Empty({ title, description }: { title: string; description: string }) {
  return (
    <div className="social-empty">
      <span>
        <MessagesSquare size={23} />
      </span>
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}

function InboxDialog({
  state,
  onClose,
  onSave,
}: {
  state: DialogState;
  onClose: () => void;
  onSave: (inbox: Inbox) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [channel, setChannel] = useState(state.inbox?.channel ?? state.channel);
  const [step, setStep] = useState(state.inbox ? 2 : state.channel ? 1 : 0);
  const [name, setName] = useState(state.inbox?.name ?? '');
  const [account, setAccount] = useState(state.inbox?.account ?? '');
  const [agents, setAgents] = useState(state.inbox?.members ?? ['Jamie']);
  const [autoAssign, setAutoAssign] = useState(state.inbox?.autoAssign ?? false);
  const platform = channel && channels[channel];

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!channel || !name.trim() || !account.trim()) return;
    if (step === 1) {
      setStep(2);
      return;
    }
    onSave({
      id: state.inbox?.id ?? crypto.randomUUID(),
      channel,
      name: name.trim(),
      account: account.trim(),
      members: agents,
      autoAssign,
    });
  }

  return (
    <dialog
      className="social-dialog"
      ref={dialog}
      aria-labelledby="social-inbox-dialog-title"
      onClose={onClose}
    >
      <header>
        <div>
          <h2 id="social-inbox-dialog-title">{state.inbox ? '编辑收件箱' : '添加收件箱'}</h2>
          <p>
            {state.inbox ? state.inbox.name : ['选择渠道', '填写演示账号', '添加团队成员'][step]}
          </p>
        </div>
        <button
          className="social-icon-button"
          type="button"
          aria-label="关闭"
          onClick={() => dialog.current?.close()}
        >
          <X size={19} />
        </button>
      </header>
      {!state.inbox && (
        <div className="social-steps">
          {['渠道', '账号', '成员'].map((label, index) => (
            <span
              key={label}
              className={index === step ? 'active' : ''}
              aria-current={index === step ? 'step' : undefined}
            >
              {index < step ? <Check size={13} /> : index + 1} {label}
            </span>
          ))}
        </div>
      )}
      {step === 0 ? (
        <div className="social-dialog-options">
          {channelIds.map((id) => (
            <button
              type="button"
              key={id}
              onClick={() => {
                setChannel(id);
                setName('');
                setAccount('');
                setStep(1);
              }}
            >
              <ChannelIcon channel={id} />
              <span>
                <strong>{channels[id].name}</strong>
                <small>{channels[id].mode}</small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      ) : (
        channel &&
        platform && (
          <form onSubmit={submit}>
            <div className="social-dialog-fields" key={step}>
              <div className="social-setup-channel">
                <ChannelIcon channel={channel} />
                <strong>{platform.name}</strong>
                <span>{platform.mode}</span>
              </div>
              {(step === 1 || state.inbox) && (
                <>
                  <label>
                    收件箱名称
                    <input
                      required
                      maxLength={60}
                      value={name}
                      placeholder="例如：国际销售"
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label>
                    {platform.account}
                    <input
                      required
                      maxLength={80}
                      value={account}
                      placeholder={platform.example}
                      onChange={(e) => setAccount(e.target.value)}
                    />
                  </label>
                </>
              )}
              {step === 1 ? (
                <p className="social-setup-notice">
                  <CircleHelp size={16} /> 请填写演示账号。此步骤模拟配置，无需平台授权或密钥。
                </p>
              ) : (
                <>
                  <fieldset>
                    <legend>收件箱成员</legend>
                    {members.map((member) => (
                      <label key={member}>
                        <input
                          type="checkbox"
                          checked={agents.includes(member)}
                          onChange={(e) => {
                            setAgents(
                              e.target.checked
                                ? [...agents, member]
                                : agents.filter((person) => person !== member),
                            );
                            if (!e.target.checked && agents.length === 1) setAutoAssign(false);
                          }}
                        />
                        {member}
                      </label>
                    ))}
                  </fieldset>
                  <label className="social-check">
                    <input
                      type="checkbox"
                      disabled={!agents.length}
                      checked={autoAssign}
                      onChange={(e) => setAutoAssign(e.target.checked)}
                    />
                    自动分配给收件箱成员
                  </label>
                </>
              )}
            </div>
            <footer>
              <button
                className="social-button"
                type="button"
                onClick={() => (state.inbox ? dialog.current?.close() : setStep(step - 1))}
              >
                {state.inbox ? '取消' : '上一步'}
              </button>
              <button
                className="social-button social-primary"
                type="submit"
                disabled={!name.trim() || !account.trim()}
              >
                {step === 1 ? (
                  <>
                    下一步 <ArrowRight size={15} />
                  </>
                ) : (
                  '保存演示收件箱'
                )}
              </button>
            </footer>
          </form>
        )
      )}
    </dialog>
  );
}

export default function SocialCommunicationPrototype() {
  const [params, setParams] = useSearchParams();
  const settings = params.get('view') === 'settings';
  const [inboxes, setInboxes] = useState(initialInboxes);
  const [conversations, setConversations] = useState(initialConversations);
  const [scope, setScope] = useState('all');
  const [queue, setQueue] = useState<Queue>('all');
  const [status, setStatus] = useState<Status | 'all'>('open');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobilePane, setMobilePane] = useState<'list' | 'thread' | 'details'>('list');
  const [showDetails, setShowDetails] = useState(true);
  const [dialog, setDialog] = useState<DialogState | null>(() =>
    params.get('add') === '1' ? {} : null,
  );
  const [feedback, setFeedback] = useState('');
  const [editingMessage, setEditingMessage] = useState<
    Record<number, { text: string; note: boolean }>
  >({});
  const threadScroll = useRef<HTMLDivElement>(null);

  const selectedInbox = inboxes.find((inbox) => inbox.id === scope);
  const selectedChannel = selectedInbox?.channel ?? channelIds.find((channel) => channel === scope);
  const scopeTitle =
    selectedInbox?.name ?? (selectedChannel ? channels[selectedChannel].name : '全部会话');
  const searchText = query.trim().toLowerCase();
  const inScope = (conversation: Conversation, value: string) =>
    value === 'all' ||
    conversation.inbox === value ||
    inboxes.some((inbox) => inbox.channel === value && conversation.inbox === inbox.id);
  const filtered = conversations.filter(
    (item) =>
      inScope(item, scope) &&
      (status === 'all' || item.status === status) &&
      (!searchText ||
        [
          item.name,
          item.company,
          item.handle,
          ...item.messages.map((message) => message.text),
        ].some((value) => value.toLowerCase().includes(searchText))),
  );
  const queueMatches = (item: Conversation, value: Queue) =>
    value === 'all' || (value === 'mine' ? item.assignee === 'Jamie' : !item.assignee);
  const visible = filtered
    .filter((item) => queueMatches(item, queue))
    .sort((a, b) => b.activity - a.activity);
  const selected = visible.find((item) => item.id === selectedId) ?? visible[0];
  const activeId = selected?.id;
  const messageCount = selected?.messages.length;
  const activeInbox = inboxes.find((inbox) => inbox.id === selected?.inbox);
  const draft = selected ? editingMessage[selected.id] : undefined;

  useEffect(() => {
    const thread = threadScroll.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [activeId, messageCount, mobilePane, settings]);

  function selectScope(value: string) {
    setScope(value);
    setQueue('all');
    setStatus('open');
    setQuery('');
    setSelectedId(null);
    setMobilePane('list');
    setParams({});
  }

  function updateConversation(id: number, changes: Partial<Conversation>) {
    setConversations((items) =>
      items.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    );
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (!selected || !draft?.text.trim()) return;
    const time = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Shanghai',
    });
    updateConversation(selected.id, {
      unread: 0,
      activity: Date.now(),
      messages: [
        ...selected.messages,
        { kind: draft.note ? 'note' : 'reply', author: 'Jamie', text: draft.text.trim(), time },
      ],
    });
    setEditingMessage((value) => ({ ...value, [selected.id]: { ...draft, text: '' } }));
    setSelectedId(selected.id);
    setFeedback(draft.note ? '已添加演示备注' : '已添加演示回复');
  }

  function changeStatus(item: Conversation, next: Status) {
    updateConversation(item.id, { status: next, unread: 0 });
    setStatus(next);
    setSelectedId(item.id);
    setFeedback(`会话 #${item.id} 已移至「${statuses[next]}」`);
  }

  function saveInbox(inbox: Inbox) {
    setInboxes((items) =>
      dialog?.inbox
        ? items.map((item) => (item.id === inbox.id ? inbox : item))
        : [...items, inbox],
    );
    setDialog(null);
    if (params.has('add')) setParams({ view: 'settings' }, { replace: true });
    setFeedback(dialog?.inbox ? '已保存演示设置' : '已添加演示收件箱');
  }

  return (
    <div className="social-page">
      <header className="social-heading">
        <div>
          <div className="social-title-line">
            <h1>社媒沟通</h1>
            <span className="social-demo">
              <span />
              前端预览
            </span>
          </div>
          <p>集中处理各平台私信，按账号管理收件箱。</p>
        </div>
        {settings ? (
          <button className="social-button" onClick={() => setParams({})}>
            <ArrowLeft size={16} /> 返回会话
          </button>
        ) : (
          <div className="social-heading-actions">
            <button className="social-button" onClick={() => setParams({ view: 'settings' })}>
              <Settings2 size={16} /> 渠道设置
            </button>
            <button
              className="social-button social-primary"
              onClick={() => {
                setParams({ view: 'settings' });
                setDialog({});
              }}
            >
              <Plus size={17} /> 添加收件箱
            </button>
          </div>
        )}
      </header>
      <div
        className="social-workspace"
        data-settings={settings}
        data-mobile-pane={mobilePane}
        data-show-details={showDetails}
      >
        <nav className="social-section-nav" aria-label="社媒沟通二级导航">
          <div className="social-nav-top">
            <div className="social-nav-caption">工作队列</div>
            <button
              className={'social-nav-item ' + (!settings && scope === 'all' ? 'active' : '')}
              aria-current={!settings && scope === 'all' ? 'page' : undefined}
              onClick={() => selectScope('all')}
            >
              <span className="social-nav-inbox">
                <InboxIcon size={16} />
              </span>
              <span>全部会话</span>
              <small>{conversations.filter((item) => item.status === 'open').length}</small>
            </button>
          </div>
          <div className="social-nav-channels">
            <div className="social-nav-caption">
              <span>渠道收件箱</span>
              <button
                type="button"
                className="social-icon-button"
                aria-label="添加渠道收件箱"
                onClick={() => {
                  setParams({ view: 'settings' });
                  setDialog({});
                }}
              >
                <Plus size={16} />
              </button>
            </div>
            {channelIds.map((channel) => (
              <div className="social-nav-group" key={channel}>
                <button
                  className={
                    'social-nav-item ' + (!settings && selectedChannel === channel ? 'active' : '')
                  }
                  aria-current={!settings && scope === channel ? 'page' : undefined}
                  aria-expanded={!settings && selectedChannel === channel}
                  onClick={() => selectScope(channel)}
                >
                  <ChannelIcon channel={channel} />
                  <span>{channels[channel].name}</span>
                  <small>
                    {
                      conversations.filter(
                        (item) => item.status === 'open' && inScope(item, channel),
                      ).length
                    }
                  </small>
                </button>
                {!settings && selectedChannel === channel && (
                  <div className="social-nav-accounts">
                    {inboxes
                      .filter((inbox) => inbox.channel === channel)
                      .map((inbox) => (
                        <button
                          key={inbox.id}
                          className={scope === inbox.id ? 'active' : ''}
                          aria-current={scope === inbox.id ? 'page' : undefined}
                          onClick={() => selectScope(inbox.id)}
                        >
                          {inbox.name}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="social-nav-footer">
            <button
              className={'social-nav-item ' + (settings ? 'active' : '')}
              aria-current={settings ? 'page' : undefined}
              onClick={() => setParams({ view: 'settings' })}
            >
              <Settings2 size={16} />
              <span>渠道设置</span>
            </button>
          </div>
        </nav>
        {settings ? (
          <section className="social-settings" aria-label="渠道设置">
            <header>
              <div>
                <h2>收件箱管理</h2>
                <p>一个收件箱对应一个社媒账号。团队成员与分配规则可以按收件箱设置。</p>
              </div>
              <button className="social-button social-primary" onClick={() => setDialog({})}>
                <Plus size={16} /> 添加收件箱
              </button>
            </header>
            <div className="social-platforms" aria-label="可添加的渠道">
              {channelIds.map((channel) => (
                <button key={channel} onClick={() => setDialog({ channel })}>
                  <ChannelIcon channel={channel} />
                  <span>
                    <strong>{channels[channel].name}</strong>
                    <small>{channels[channel].mode}</small>
                  </span>
                  <Plus size={15} />
                </button>
              ))}
            </div>
            <div className="social-settings-list">
              <div className="social-table-title">
                <h3>现有收件箱</h3>
                <span>{inboxes.length} 个</span>
              </div>
              {inboxes.map((inbox) => (
                <div className="social-settings-row" key={inbox.id}>
                  <ChannelIcon channel={inbox.channel} />
                  <div>
                    <strong>{inbox.name}</strong>
                    <small>
                      {channels[inbox.channel].name} · {inbox.account}
                    </small>
                  </div>
                  <span className="social-settings-members">
                    <UsersRound size={15} />
                    {inbox.members.join('、') || '未分配成员'}
                  </span>
                  <button
                    className="social-button"
                    aria-label={`编辑 ${inbox.name}`}
                    onClick={() => setDialog({ inbox })}
                  >
                    编辑
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <>
            <section className="social-list" aria-label="会话列表">
              <header className="social-list-heading">
                <h2>{scopeTitle}</h2>
                <span>{visible.length} 个会话</span>
              </header>
              <div className="social-queues" aria-label="会话归属">
                {(Object.keys(queues) as Queue[]).map((value) => (
                  <button
                    key={value}
                    aria-pressed={value === queue}
                    className={value === queue ? 'active' : ''}
                    onClick={() => setQueue(value)}
                  >
                    {queues[value]}{' '}
                    <span>{filtered.filter((item) => queueMatches(item, value)).length}</span>
                  </button>
                ))}
              </div>
              <div className="social-filters">
                <label className="social-search">
                  <Search size={15} />
                  <input
                    type="search"
                    aria-label="搜索会话"
                    placeholder="搜索会话…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <label className="social-select">
                  <select
                    aria-label="会话状态筛选"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as Status | 'all')}
                  >
                    <option value="all">全部状态</option>
                    {Object.entries(statuses).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={13} />
                </label>
              </div>
              <div className="social-list-scroll">
                {visible.map((item) => {
                  const inbox = inboxes.find((box) => box.id === item.inbox)!;
                  const preview = [...item.messages]
                    .reverse()
                    .find((message) => message.kind !== 'note');
                  return (
                    <button
                      key={item.id}
                      className={`social-conversation ${item.id === activeId ? 'active' : ''}`}
                      aria-current={item.id === activeId ? 'true' : undefined}
                      onClick={() => {
                        setSelectedId(item.id);
                        setMobilePane('thread');
                        updateConversation(item.id, { unread: 0 });
                      }}
                    >
                      <Avatar conversation={item} brand={inbox.channel} />
                      <span className="social-conversation-copy">
                        <span className="social-conversation-top">
                          <strong>{item.name}</strong>
                          <time>{preview?.time}</time>
                        </span>
                        <small>
                          {channels[inbox.channel].name} · {item.company}
                        </small>
                        <span className="social-conversation-last">
                          <span>{preview?.text}</span>
                          {item.unread > 0 && (
                            <b aria-label={`${item.unread} 条未读`}>{item.unread}</b>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
                {!visible.length && (
                  <Empty title="没有找到会话" description="试试切换收件箱、状态或搜索词。" />
                )}
              </div>
            </section>
            <section className="social-thread" aria-label="会话内容">
              {selected && activeInbox ? (
                <>
                  <header className="social-thread-heading">
                    <button
                      className="social-icon-button social-mobile-back"
                      aria-label="返回会话列表"
                      onClick={() => setMobilePane('list')}
                    >
                      <ArrowLeft size={18} />
                    </button>
                    <Avatar conversation={selected} />
                    <div className="social-thread-identity">
                      <h2>{selected.name}</h2>
                      <div>
                        <ChannelIcon channel={activeInbox.channel} />
                        <span>
                          {channels[activeInbox.channel].name} · {activeInbox.name}
                        </span>
                      </div>
                    </div>
                    <div className="social-thread-actions">
                      <button
                        className="social-button social-resolve"
                        onClick={() =>
                          changeStatus(
                            selected,
                            selected.status === 'resolved' ? 'open' : 'resolved',
                          )
                        }
                      >
                        {selected.status === 'resolved' ? (
                          <ArrowLeft size={15} />
                        ) : (
                          <Check size={16} />
                        )}
                        <span>{selected.status === 'resolved' ? '重新打开' : '解决'}</span>
                      </button>
                      <button
                        className="social-icon-button social-detail-wide"
                        aria-label={showDetails ? '收起联系人详情' : '展开联系人详情'}
                        aria-expanded={showDetails}
                        onClick={() => setShowDetails(!showDetails)}
                      >
                        <PanelRight size={18} />
                      </button>
                      <button
                        className="social-icon-button social-detail-small"
                        aria-label="打开联系人详情"
                        onClick={() => setMobilePane('details')}
                      >
                        <PanelRight size={18} />
                      </button>
                    </div>
                  </header>
                  <div className="social-thread-scroll" ref={threadScroll}>
                    <div className="social-thread-date">
                      <span>
                        {selected.messages[0].time === '昨天' ? '11 月 30 日' : '12 月 1 日'}
                      </span>
                    </div>
                    {selected.messages.map((message, index) => (
                      <div className="social-message" data-kind={message.kind} key={index}>
                        {message.kind === 'incoming' && <Avatar conversation={selected} />}
                        <div>
                          <div className="social-bubble">
                            {message.kind === 'note' && (
                              <strong>
                                <LockKeyhole size={13} /> 私密备注
                              </strong>
                            )}
                            {message.text}
                          </div>
                          <small>
                            {message.author && message.author + ' · '}
                            {message.time}
                            {message.kind === 'reply' && <CheckCheck size={14} />}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                  <form
                    className="social-composer"
                    data-note={draft?.note || false}
                    onSubmit={send}
                  >
                    <div className="social-composer-mode">
                      <button
                        type="button"
                        aria-pressed={!draft?.note}
                        onClick={() =>
                          setEditingMessage((value) => ({
                            ...value,
                            [selected.id]: { text: draft?.text ?? '', note: false },
                          }))
                        }
                      >
                        <MessageCircle size={15} /> 回复
                      </button>
                      <button
                        type="button"
                        aria-pressed={!!draft?.note}
                        onClick={() =>
                          setEditingMessage((value) => ({
                            ...value,
                            [selected.id]: { text: draft?.text ?? '', note: true },
                          }))
                        }
                      >
                        <LockKeyhole size={14} /> 私密备注
                      </button>
                    </div>
                    <textarea
                      aria-label={draft?.note ? '私密备注内容' : '回复内容'}
                      placeholder={draft?.note ? '记录仅团队可见的备注…' : '输入回复内容…'}
                      value={draft?.text ?? ''}
                      onChange={(e) =>
                        setEditingMessage((value) => ({
                          ...value,
                          [selected.id]: { text: e.target.value, note: draft?.note ?? false },
                        }))
                      }
                    />
                    <div className="social-composer-footer">
                      <span>
                        {draft?.note
                          ? '仅团队可见'
                          : `演示回复 · ${channels[activeInbox.channel].name}`}
                      </span>
                      <button
                        className="social-button social-primary"
                        type="submit"
                        disabled={!draft?.text.trim()}
                      >
                        {draft?.note ? '添加备注' : '发送回复'} <Send size={14} />
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <Empty title="暂无会话" description="有匹配的对话时，会显示在这里。" />
              )}
            </section>
            {selected && activeInbox && (
              <aside className="social-contact" aria-label="联系人详情">
                <header>
                  <h2>联系人详情</h2>
                  <button
                    className="social-icon-button social-detail-small"
                    aria-label="返回对话"
                    onClick={() => setMobilePane('thread')}
                  >
                    <X size={18} />
                  </button>
                </header>
                <div className="social-contact-person">
                  <Avatar conversation={selected} />
                  <strong>{selected.name}</strong>
                  <span>{selected.company}</span>
                </div>
                <dl className="social-contact-fields">
                  <div>
                    <dt>
                      <Building2 size={15} /> 公司
                    </dt>
                    <dd>{selected.company}</dd>
                  </div>
                  <div>
                    <dt>
                      <Globe2 size={15} /> 地区
                    </dt>
                    <dd>{selected.region}</dd>
                  </div>
                  <div>
                    <dt>
                      <ChannelIcon channel={activeInbox.channel} /> 平台账号
                    </dt>
                    <dd>{selected.handle}</dd>
                  </div>
                </dl>
                <section className="social-contact-actions">
                  <h3>会话处理</h3>
                  <label>
                    当前状态
                    <span className="social-select">
                      <select
                        aria-label="设置会话状态"
                        value={selected.status}
                        onChange={(e) => changeStatus(selected, e.target.value as Status)}
                      >
                        {Object.entries(statuses).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={13} />
                    </span>
                  </label>
                  <label>
                    负责人
                    <span className="social-select">
                      <select
                        aria-label="分配负责人"
                        value={selected.assignee}
                        onChange={(e) => {
                          updateConversation(selected.id, { assignee: e.target.value });
                          setFeedback(
                            e.target.value ? `会话已分配给 ${e.target.value}` : '已取消分配',
                          );
                        }}
                      >
                        <option value="">未分配</option>
                        {[
                          ...new Set([
                            ...activeInbox.members,
                            ...(selected.assignee ? [selected.assignee] : []),
                          ]),
                        ].map((person) => (
                          <option key={person}>{person}</option>
                        ))}
                      </select>
                      <ChevronDown size={13} />
                    </span>
                  </label>
                  <div className="social-tags">
                    <span>标签</span>
                    <span>
                      <Tag size={12} /> {selected.label}
                    </span>
                  </div>
                </section>
                <footer>会话 #{selected.id}</footer>
              </aside>
            )}
          </>
        )}
      </div>
      {dialog && (
        <InboxDialog
          state={dialog}
          onClose={() => {
            setDialog(null);
            if (params.has('add')) setParams({ view: 'settings' }, { replace: true });
          }}
          onSave={saveInbox}
        />
      )}
      {feedback && (
        <div className="social-feedback" role="status">
          <Check size={16} />
          {feedback}
          <button
            className="social-icon-button"
            aria-label="关闭提示"
            onClick={() => setFeedback('')}
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
