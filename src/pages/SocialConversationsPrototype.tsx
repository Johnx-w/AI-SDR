import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  Check,
  ChevronDown,
  Clock3,
  FlaskConical,
  Inbox,
  Info,
  LockKeyhole,
  MessageCircle,
  PanelRight,
  Search,
  Send,
  Sparkles,
  UserRound,
} from 'lucide-react';
import {
  socialAccounts,
  socialConversationFixtures,
  socialStatuses,
  windowHours,
  type SocialConversation,
  type SocialMessage,
} from './socialConversationFixtures';
import './SocialConversationsPrototype.css';

const queues = [
  { id: 'all', label: '全部' },
  { id: 'action', label: '待处理' },
  { id: 'mine', label: '我的' },
  { id: 'closed', label: '已结束' },
] as const;
const incomingSamples = {
  faq: 'Do you offer blackout fabric for a 2-metre window?',
  quote: 'Can you confirm the exact price and delivery date for 60 units?',
  human: 'Could I speak with a sales representative?',
};
const reviewDraft =
  'Thanks for the details. Could you confirm the delivery city so our sales team can review the quote and timing?';
const messageAuthors = { ai: 'AI 自动回复', human: '我 · 人工回复', note: '内部备注' };
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const latest = (conversation: SocialConversation) => conversation.messages.at(-1)!;

function Avatar({ conversation }: { conversation: SocialConversation }) {
  return (
    <span className={`social-avatar ${conversation.tone}`} aria-hidden="true">
      {conversation.initials}
    </span>
  );
}

function Status({ conversation }: { conversation: SocialConversation }) {
  return (
    <span className={`social-status ${conversation.closed ? 'closed' : conversation.status}`}>
      {conversation.closed ? '已结束' : socialStatuses[conversation.status]}
    </span>
  );
}

export default function SocialConversationsPrototype() {
  const [conversations, setConversations] = useState(socialConversationFixtures);
  const [authorization, setAuthorization] = useState({ sales: true, projects: false });
  const [queue, setQueue] = useState<(typeof queues)[number]['id']>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(socialConversationFixtures[0].id);
  const [threadOpened, setThreadOpened] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now);
  const historyRef = useRef<HTMLDivElement>(null);
  const searchText = query.trim().toLowerCase();
  const needsAction = (conversation: SocialConversation) =>
    !conversation.closed && ['review', 'waiting', 'verify'].includes(conversation.status);
  const filtered = conversations
    .filter((conversation) => {
      if (queue === 'action' && !needsAction(conversation)) return false;
      if (queue === 'mine' && (conversation.closed || conversation.status !== 'human'))
        return false;
      if (queue === 'closed' && !conversation.closed) return false;
      return [conversation.name, conversation.company, conversation.number]
        .join(' ')
        .toLowerCase()
        .includes(searchText);
    })
    .sort((left, right) => latest(right).at - latest(left).at);
  const conversation = filtered.find(({ id }) => id === selected) ?? filtered[0];
  const account = socialAccounts.find(({ id }) => id === conversation?.account);
  const accountEnabled = account ? authorization[account.id] : false;
  const authorized = !!conversation?.company && accountEnabled;
  const windowEndsAt = conversation ? conversation.lastInboundAt + windowHours : 0;
  const withinWindow = now < windowEndsAt;
  const mayReply =
    withinWindow &&
    !conversation?.closed &&
    (conversation?.status === 'human' || conversation?.status === 'verify');
  const draftKey = `${conversation?.id}:${mode}`;
  const draft = drafts[draftKey] ?? '';

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const history = historyRef.current;
    if (history) history.scrollTop = history.scrollHeight;
  }, [conversation?.id, conversation?.messages.length, threadOpened]);

  function update(id: string, change: (item: SocialConversation) => SocialConversation) {
    setConversations((items) => items.map((item) => (item.id === id ? change(item) : item)));
  }

  function selectConversation(id: string) {
    setSelected(id);
    setThreadOpened(true);
    setShowDetails(false);
    setMode('reply');
    update(id, (item) => ({ ...item, unread: 0 }));
  }

  function toggleAuthorization() {
    if (!account) return;
    setAuthorization({ ...authorization, [account.id]: !accountEnabled });
    if (accountEnabled) {
      setConversations((items) =>
        items.map((item) =>
          item.account === account.id && item.status === 'ai'
            ? { ...item, status: 'waiting' }
            : item,
        ),
      );
    }
  }

  function simulateIncoming(kind: keyof typeof incomingSamples) {
    if (!conversation) return;
    const at = Date.now();
    setNow(at);
    setSelected(conversation.id);
    setQueue('all');
    update(conversation.id, (item) => {
      const messages: SocialMessage[] = [
        ...item.messages,
        { kind: 'inbound', text: incomingSamples[kind], at },
      ];
      const next = { ...item, closed: false, lastInboundAt: at, messages };
      if (kind === 'human' && (item.status === 'ai' || item.status === 'review')) {
        return { ...next, status: 'waiting', draft: undefined };
      }
      if (item.status !== 'ai') return next;
      if (!authorized) return { ...next, status: 'waiting' };
      if (kind === 'quote') return { ...next, status: 'review', draft: reviewDraft };
      return {
        ...next,
        messages: [
          ...messages,
          {
            kind: 'ai',
            text: 'Yes, our RB-220 roller shade supports blackout fabric at that width. What quantity are you looking for?',
            at,
          },
        ],
      };
    });
  }

  function submitReply(event: React.FormEvent) {
    event.preventDefault();
    if (!conversation || !draft.trim()) return;
    if (mode === 'reply' && (!mayReply || Date.now() >= windowEndsAt)) return;
    const kind = mode === 'reply' ? 'human' : 'note';
    update(conversation.id, (item) => ({
      ...item,
      messages: [...item.messages, { kind, at: Date.now(), text: draft.trim() }],
    }));
    setDrafts({ ...drafts, [draftKey]: '' });
  }

  function approveDraft() {
    if (!conversation?.draft || conversation.closed || Date.now() >= windowEndsAt) return;
    const text = conversation.draft;
    update(conversation.id, (item) => ({
      ...item,
      status: authorized ? 'ai' : 'waiting',
      draft: undefined,
      messages: [...item.messages, { kind: 'human', at: Date.now(), text }],
    }));
  }

  const actionCount = conversations.filter(needsAction).length;

  return (
    <div className="social-prototype">
      <header className="social-page-header">
        <div>
          <h1>社媒沟通</h1>
          <p>在 WhatsApp 接待客户，跟进询盘与交接。</p>
        </div>
        <span className="social-preview-label">
          <FlaskConical size={15} /> 原型预览 · 模拟数据
        </span>
      </header>

      <div className={`social-board ${threadOpened ? 'has-thread' : ''}`}>
        <section className="social-inbox" aria-label="社媒收件箱">
          <header className="social-inbox-header">
            <div className="social-pane-title">
              <h2>收件箱</h2>
              <span>{conversations.length} 条会话</span>
            </div>
            <div className="social-channel">
              <span className="social-channel-icon">
                <MessageCircle size={15} />
              </span>
              <strong>WhatsApp Business</strong>
              <span className="social-channel-count">{socialAccounts.length} 个账号</span>
            </div>
            <label className="social-search">
              <Search size={15} />
              <input
                aria-label="搜索社媒会话"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索联系人、企业或号码"
              />
            </label>
            <div className="social-queues" aria-label="会话队列">
              {queues.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={queue === id}
                  onClick={() => setQueue(id)}
                >
                  {label}
                  {id === 'action' && <span>{actionCount}</span>}
                </button>
              ))}
            </div>
          </header>
          <ul className="social-conversations">
            {filtered.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="social-conversation"
                  aria-current={conversation?.id === item.id}
                  onClick={() => selectConversation(item.id)}
                >
                  <Avatar conversation={item} />
                  <span className="social-conversation-copy">
                    <span className="social-conversation-title">
                      <strong>{item.name}</strong>
                      <time dateTime={new Date(latest(item).at).toISOString()}>
                        {dateTime.format(latest(item).at)}
                      </time>
                    </span>
                    <span className="social-conversation-preview">
                      {latest(item).kind === 'note' ? '内部备注 · ' : ''}
                      {latest(item).text}
                    </span>
                    <span className="social-conversation-footer">
                      <Status conversation={item} />
                      {!!item.unread && <span className="social-unread">{item.unread}</span>}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!filtered.length && <p className="social-list-empty">没有匹配的会话</p>}
        </section>
        {conversation && account ? (
          <>
            <section className="social-thread" aria-label={`与 ${conversation.name} 的会话`}>
              <header className="social-thread-header">
                <button
                  type="button"
                  className="social-icon social-back"
                  aria-label="返回会话列表"
                  onClick={() => {
                    setThreadOpened(false);
                    setShowDetails(false);
                  }}
                >
                  <ArrowLeft size={18} />
                </button>
                <Avatar conversation={conversation} />
                <div className="social-thread-identity">
                  <h2>{conversation.name}</h2>
                  <p>
                    <MessageCircle size={13} /> WhatsApp <span>·</span> {account.name}
                  </p>
                </div>
                <Status conversation={conversation} />
                <button
                  type="button"
                  className="social-icon social-details-toggle"
                  aria-label="联系资料"
                  aria-controls="social-contact-details"
                  aria-expanded={showDetails}
                  onClick={() => setShowDetails(!showDetails)}
                >
                  <PanelRight size={19} />
                </button>
              </header>
              <div className={`social-window ${withinWindow ? 'available' : 'expired'}`}>
                <Clock3 size={15} />
                {withinWindow
                  ? `回复窗口开放至 ${dateTime.format(windowEndsAt)}`
                  : '24 小时回复窗口已结束'}
              </div>

              <div className="social-history" ref={historyRef} aria-label="消息历史" tabIndex={0}>
                <div className="social-history-date">
                  {dateTime.format(conversation.messages[0].at)}
                </div>
                {conversation.messages.map(({ kind, text, at }, index) => (
                  <article className={`social-message ${kind}`} key={index}>
                    <div className="social-bubble">{text}</div>
                    <div className="social-message-meta">
                      {kind === 'ai' && <Sparkles size={12} />}
                      {kind === 'inbound' ? conversation.name : messageAuthors[kind]}
                      <span>·</span>{' '}
                      <time dateTime={new Date(at).toISOString()}>{dateTime.format(at)}</time>
                    </div>
                  </article>
                ))}
              </div>

              <div className="social-thread-actions">
                {conversation.draft && !conversation.closed && (
                  <div className="social-review">
                    <strong>
                      <Sparkles size={15} /> AI 草稿 · 待审核
                    </strong>
                    <p>{conversation.draft}</p>
                    <button
                      type="button"
                      className="btn"
                      disabled={!withinWindow}
                      onClick={approveDraft}
                    >
                      <Check size={15} /> 审核并模拟发送
                    </button>
                  </div>
                )}
                {!conversation.closed &&
                  ['ai', 'review', 'waiting'].includes(conversation.status) && (
                    <div className="social-ownership">
                      {conversation.status === 'ai' && (
                        <>
                          <Sparkles size={16} />
                          <span>AI 正在处理此会话</span>
                        </>
                      )}
                      {conversation.status === 'review' && (
                        <>
                          <Clock3 size={16} />
                          <span>等待业务员审核</span>
                        </>
                      )}
                      {conversation.status === 'waiting' && (
                        <>
                          <UserRound size={16} />
                          <span>AI 已暂停，等待业务员接管</span>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          update(conversation.id, (item) => ({
                            ...item,
                            status: 'human',
                            draft: undefined,
                          }))
                        }
                      >
                        接管会话
                      </button>
                    </div>
                  )}
                {!conversation.closed && conversation.status === 'human' && (
                  <div className="social-ownership">
                    <UserRound size={16} />
                    <span>你正在处理 · AI 对外回复已暂停</span>
                    <button
                      type="button"
                      className="btn"
                      disabled={!authorized}
                      title={authorized ? undefined : '请先关联企业并启用当前账号的自动接待'}
                      onClick={() => update(conversation.id, (item) => ({ ...item, status: 'ai' }))}
                    >
                      交回自动接待
                    </button>
                  </div>
                )}
                {!conversation.closed && conversation.status === 'verify' && (
                  <div className="social-ownership">
                    <Info size={16} />
                    <span>新联系人待核实，AI 对外回复已暂停</span>
                  </div>
                )}

                <form className="social-compose" onSubmit={submitReply}>
                  <div className="social-compose-tabs">
                    <button
                      type="button"
                      aria-pressed={mode === 'reply'}
                      onClick={() => setMode('reply')}
                    >
                      回复客户
                    </button>
                    <button
                      type="button"
                      aria-pressed={mode === 'note'}
                      onClick={() => setMode('note')}
                    >
                      内部备注
                    </button>
                    {mayReply && mode === 'reply' && !draft && (
                      <button
                        type="button"
                        className="social-suggest"
                        onClick={() =>
                          setDrafts({
                            ...drafts,
                            [draftKey]: conversation.company
                              ? 'Thanks for your message. I’m reviewing the details and will get back to you shortly.'
                              : 'Thanks for reaching out. Could you share your company name and the products you’re interested in?',
                          })
                        }
                      >
                        <Sparkles size={13} /> 使用 AI 建议
                      </button>
                    )}
                  </div>
                  <textarea
                    aria-label={mode === 'note' ? '内部备注' : '回复内容'}
                    rows={2}
                    value={draft}
                    onChange={(event) => setDrafts({ ...drafts, [draftKey]: event.target.value })}
                    disabled={mode === 'reply' && !mayReply}
                    placeholder={mode === 'note' ? '写下仅团队可见的备注…' : '输入 WhatsApp 回复…'}
                  />
                  <div className="social-compose-footer">
                    <small>
                      {mode === 'note'
                        ? '仅团队可见'
                        : conversation.closed
                          ? '会话已结束'
                          : withinWindow
                            ? '通过原 WhatsApp 账号回复'
                            : '等待客户再次发来消息'}
                    </small>
                    <button
                      className="btn primary"
                      disabled={!draft.trim() || (mode === 'reply' && !mayReply)}
                    >
                      {mode === 'note' ? <LockKeyhole size={14} /> : <Send size={14} />}
                      {mode === 'note' ? '添加备注' : '模拟发送'}
                    </button>
                  </div>
                </form>
              </div>
            </section>
            <aside
              id="social-contact-details"
              className={`social-details ${showDetails ? 'show-details' : ''}`}
              aria-label="联系资料抽屉"
            >
              <div className="social-pane-title">
                <h2>联系资料</h2>
                <button
                  type="button"
                  className="social-icon social-details-toggle"
                  aria-label="关闭联系资料"
                  onClick={() => setShowDetails(false)}
                >
                  <PanelRight size={17} />
                </button>
              </div>
              <div className="social-contact">
                <Avatar conversation={conversation} />
                <strong>{conversation.name}</strong>
                <span>{conversation.number}</span>
              </div>
              <div className="social-detail-section">
                <h3>
                  <Building2 size={15} /> 企业档案
                </h3>
                {conversation.company ? (
                  <div className="social-company">
                    <strong>{conversation.company}</strong>
                    <span>{conversation.market} · 已关联</span>
                  </div>
                ) : (
                  <p>尚未关联企业</p>
                )}
              </div>
              <div className="social-detail-section">
                <h3>
                  <MessageCircle size={15} /> 渠道账号
                </h3>
                <div className="social-company">
                  <strong>{account.name}</strong>
                  <span>{account.number}</span>
                </div>
                <label className="social-switch">
                  <span>账号自动接待</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={accountEnabled}
                    onChange={toggleAuthorization}
                  />
                </label>
                <p>{accountEnabled ? '已授权产品答疑与询价澄清。' : '关闭时由业务员处理会话。'}</p>
              </div>
              <div className="social-detail-section">
                <h3>
                  <UserRound size={15} /> 会话负责人
                </h3>
                <p>
                  {conversation.status === 'human'
                    ? '我 · 外贸团队'
                    : conversation.status === 'ai'
                      ? 'AI 业务员'
                      : '未分配'}
                </p>
                <button
                  type="button"
                  className="btn social-resolve"
                  onClick={() =>
                    update(conversation.id, (item) => ({
                      ...item,
                      closed: !item.closed,
                      status: item.status === 'ai' ? 'waiting' : item.status,
                    }))
                  }
                >
                  {conversation.closed ? <ArrowUpRight size={15} /> : <Check size={15} />}
                  {conversation.closed ? '重新打开' : '结束会话'}
                </button>
              </div>
              <details className="social-simulation">
                <summary>
                  <FlaskConical size={15} /> 模拟客户来信 <ChevronDown size={15} />
                </summary>
                <div>
                  <button type="button" onClick={() => simulateIncoming('faq')}>
                    产品咨询
                  </button>
                  <button type="button" onClick={() => simulateIncoming('quote')}>
                    索要报价与交期
                  </button>
                  <button type="button" onClick={() => simulateIncoming('human')}>
                    请求人工
                  </button>
                </div>
              </details>
            </aside>
          </>
        ) : (
          <div className="social-empty">
            <Inbox size={30} />
            <h2>没有可显示的会话</h2>
            <p>试试切换队列或搜索其他联系人。</p>
          </div>
        )}
      </div>
    </div>
  );
}
