import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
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
  X,
} from 'lucide-react';
import {
  channelIds,
  channels,
  initialConversations,
  initialInboxes,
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
type DialogState = { channel?: Channel; ticket?: string; inbox?: Inbox };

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

type Asset = { id: string; name: string; account: string };
const providers = {
  whatsapp: {
    label: 'WhatsApp Business',
    detail: '使用 Meta 商务管理平台中的系统用户访问令牌验证商务号码。',
  },
  facebook: {
    label: 'Facebook',
    detail: '登录管理公共主页的 Facebook 账号，授权 Messenger 消息权限。',
  },
  instagram: { label: 'Instagram', detail: '登录 Instagram 专业账号并授权私信访问。' },
  linkedin: { label: 'LinkedIn', detail: '需要已获 LinkedIn 消息权限的合作伙伴连接器。' },
  x: { label: 'X', detail: '使用 X 账号授权读取和发送私信。' },
};
async function connectionRequest(path: string, body?: object, signal?: AbortSignal) {
  const response = await fetch('/api/v1/social/connections/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal,
    headers: body
      ? { 'Content-Type': 'application/json', Accept: 'application/json' }
      : { Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    if (response.status === 401) throw new Error('登录已过期，请重新登录。');
    if (response.status === 403) throw new Error('当前账号没有该渠道的接入权限。');
    if (response.status === 409) throw new Error('该账号已接入，请在收件箱列表中查看。');
    throw new Error('渠道连接服务暂不可用。');
  }
  return response.json();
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
  const [name, setName] = useState(state.inbox?.name ?? '');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ticket, setTicket] = useState(state.ticket ?? '');
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selected, setSelected] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => pending.current?.abort();
  }, []);
  useEffect(() => {
    if (!channel || state.inbox) return;
    const controller = new AbortController();
    setReady(false);
    setError('');
    void connectionRequest(
      ticket ? 'sessions/' + encodeURIComponent(ticket) + '/assets' : channel + '/availability',
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        if (ticket) {
          if (
            data.channel !== channel ||
            !Array.isArray(data.assets) ||
            !data.assets.every(
              (a: Asset) =>
                a &&
                typeof a.id === 'string' &&
                a.id &&
                typeof a.name === 'string' &&
                typeof a.account === 'string',
            )
          )
            throw new Error('无法读取授权账号。');
          setAssets(data.assets);
          setSelected(data.assets[0]?.id ?? '');
          setName(data.assets[0]?.name ?? '');
          if (!data.assets.length) throw new Error('此授权下没有可接入的账号。');
        } else if (data.available !== true) {
          throw new Error('该渠道尚未配置。');
        }
        setReady(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message || '连接失败。');
      });
    return () => controller.abort();
  }, [channel, ticket, attempt, state.inbox]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!channel || busy) return;
    if (state.inbox) {
      if (name.trim()) onSave({ ...state.inbox, name: name.trim() });
      return;
    }
    if (!ready) return;
    const form = event.currentTarget;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      if (ticket) {
        const result = await connectionRequest(
          'sessions/' + encodeURIComponent(ticket) + '/bind',
          { assetId: selected, name: name.trim() },
          controller.signal,
        );
        const inbox = result.inbox;
        if (
          !inbox ||
          inbox.channel !== channel ||
          ![inbox.id, inbox.name, inbox.account].every((v) => typeof v === 'string' && v.trim())
        )
          throw new Error('无法确认账号接入结果。');
        onSave(inbox);
      } else if (channel === 'whatsapp') {
        const fields = Object.fromEntries(new FormData(form));
        const result = await connectionRequest('whatsapp/verify', fields, controller.signal);
        if (typeof result.session !== 'string' || !result.session)
          throw new Error('号码验证失败，请核对凭据。');
        form.reset();
        setTicket(result.session);
      } else {
        const result = await connectionRequest(
          channel + '/start',
          { returnPath: '/social?view=settings' },
          controller.signal,
        );
        const target = new URL(result.authorizationUrl);
        const allowed = {
          facebook: ['www.facebook.com'],
          instagram: ['www.instagram.com'],
          linkedin: ['www.linkedin.com'],
          x: ['x.com', 'twitter.com'],
        };
        if (
          target.protocol !== 'https:' ||
          !allowed[channel].includes(target.hostname) ||
          target.username ||
          target.password
        )
          throw new Error('平台授权地址无效。');
        window.location.assign(target.href);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '连接失败。');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <dialog
      className="social-dialog"
      ref={dialog}
      onClose={onClose}
      aria-labelledby="social-inbox-dialog-title"
    >
      <header>
        <h2 id="social-inbox-dialog-title">
          {state.inbox ? '编辑收件箱' : channel ? '连接 ' + channels[channel].name : '添加收件箱'}
        </h2>
        <button
          className="social-icon-button"
          aria-label="关闭"
          onClick={() => dialog.current?.close()}
        >
          <X size={18} />
        </button>
      </header>
      {!channel ? (
        <div className="social-dialog-options">
          {channelIds.map((id) => (
            <button key={id} onClick={() => setChannel(id)}>
              <ChannelIcon channel={id} />
              <span>
                <strong>{channels[id].name}</strong>
                <small>{channels[id].mode}</small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      ) : (
        <form onSubmit={submit}>
          <div className="social-dialog-fields">
            {state.inbox ? (
              <div className="social-setup-channel">
                <ChannelIcon channel={channel} />
                <strong>{state.inbox.account}</strong>
              </div>
            ) : ticket ? (
              <label>
                已授权账号
                <select
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setName(assets.find((a) => a.id === e.target.value)?.name ?? '');
                  }}
                >
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.account}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <p>{providers[channel].detail}</p>
                {channel === 'whatsapp' && (
                  <>
                    <label>
                      WhatsApp Business Account ID
                      <input
                        name="businessAccountId"
                        required
                        inputMode="numeric"
                        pattern="[0-9]+"
                        autoComplete="off"
                        disabled={!ready || busy}
                      />
                    </label>
                    <label>
                      电话号码 ID
                      <input
                        name="phoneNumberId"
                        required
                        inputMode="numeric"
                        pattern="[0-9]+"
                        autoComplete="off"
                        disabled={!ready || busy}
                      />
                    </label>
                    <label>
                      系统用户访问令牌
                      <input
                        name="accessToken"
                        type="password"
                        required
                        autoComplete="off"
                        disabled={!ready || busy}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            {(state.inbox || ticket) && (
              <label>
                收件箱名称
                <input
                  value={name}
                  required
                  maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {error && (
              <div role="status" className="social-connection-status">
                {error}{' '}
                {!ready && (
                  <button
                    type="button"
                    className="social-button"
                    onClick={() => setAttempt((n) => n + 1)}
                  >
                    重试
                  </button>
                )}
              </div>
            )}
          </div>
          <footer>
            <button type="button" className="social-button" onClick={() => dialog.current?.close()}>
              取消
            </button>
            <button
              className="social-button social-primary"
              disabled={
                busy ||
                (state.inbox ? !name.trim() : !ready || (!!ticket && (!selected || !name.trim())))
              }
            >
              {busy
                ? '处理中…'
                : state.inbox
                  ? '保存'
                  : ticket
                    ? '接入账号'
                    : channel === 'whatsapp'
                      ? '验证商务号码'
                      : '前往 ' + providers[channel].label + ' 授权'}
            </button>
          </footer>
        </form>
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
  const [status, setStatus] = useState<Status | 'all'>('open');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobilePane, setMobilePane] = useState<'list' | 'thread' | 'details'>('list');
  const [showDetails, setShowDetails] = useState(true);
  const [dialog, setDialog] = useState<DialogState | null>(() =>
    params.get('session') && channelIds.includes(params.get('channel') as Channel)
      ? { channel: params.get('channel') as Channel, ticket: params.get('session')! }
      : params.get('add') === '1'
        ? {}
        : null,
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
  const visible = filtered.sort((a, b) => b.activity - a.activity);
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
        {
          kind: draft.note ? 'note' : 'reply',
          author: '我',
          localOnly: !draft.note,
          text: draft.text.trim(),
          time,
        },
      ],
    });
    setEditingMessage((value) => ({ ...value, [selected.id]: { ...draft, text: '' } }));
    setSelectedId(selected.id);
    setFeedback(draft.note ? '备注已添加' : '回复已保存到当前页面');
  }

  function changeStatus(item: Conversation, next: Status) {
    updateConversation(item.id, { status: next, unread: 0 });
    setStatus(next);
    setSelectedId(item.id);
    setFeedback(`会话 #${item.id} 已移至「${statuses[next]}」`);
  }

  function saveInbox(inbox: Inbox) {
    setInboxes((items) =>
      items.some((item) => item.id === inbox.id)
        ? items.map((item) => (item.id === inbox.id ? inbox : item))
        : [...items, inbox],
    );
    setDialog(null);
    if (params.has('add') || params.has('session'))
      setParams({ view: 'settings' }, { replace: true });
    setFeedback(dialog?.inbox ? '已保存设置' : '已添加收件箱');
  }

  return (
    <div className="social-page">
      <div
        className="social-workspace"
        data-settings={settings}
        data-mobile-pane={mobilePane}
        data-show-details={showDetails}
      >
        <nav className="social-section-nav" aria-label="社媒沟通二级导航">
          <div className="social-nav-top">
            <div className="social-nav-caption">会话</div>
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
                            {message.kind === 'reply' &&
                              (message.localOnly ? '未发送' : <CheckCheck size={14} />)}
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
                      placeholder={draft?.note ? '输入私密备注…' : '输入回复内容…'}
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
                        {draft?.note ? '私密备注' : `回复至 ${channels[activeInbox.channel].name}`}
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
            if (params.has('add') || params.has('session'))
              setParams({ view: 'settings' }, { replace: true });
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
