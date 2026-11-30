// One Chatwoot workflow in the existing /inbox shell: inbox, contact history and channel setup.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  ChevronRight,
  Clock3,
  Facebook,
  FileText,
  Inbox,
  Instagram,
  Mail,
  MessageCircle,
  MessagesSquare,
  PanelRight,
  Search,
  Send,
  Settings2,
} from 'lucide-react';
import { SectionWorkspace } from '../components/SectionWorkspace';
import { accounts, previewAdapters, type Channel, type Thread } from './inboxChannels.prototype';
import './IntegratedInbox.prototype.css';

const icons = { email: Mail, whatsapp: MessageCircle, messenger: Facebook, instagram: Instagram };
const labels: Record<Channel, string> = {
  email: '邮箱',
  whatsapp: 'WhatsApp',
  messenger: 'Messenger',
  instagram: 'Instagram',
};
const source = (thread: Thread) => accounts.find((a) => a.id === thread.accountId)!;
const views = ['inbox', 'contact', 'channels'] as const;
type View = (typeof views)[number];
const titles = { inbox: '收件箱', contact: '联系人', channels: '渠道管理' };
const initials = (name: string) =>
  name
    .split(' ')
    .map((s) => s[0])
    .join('');
function ChannelIcon({ channel }: { channel: Channel }) {
  const Icon = icons[channel];
  return (
    <span className={'ci-channel ' + channel}>
      <Icon size={16} />
    </span>
  );
}
export default function IntegratedInbox() {
  const [params, setParams] = useSearchParams();
  const view = views.find((v) => v === params.get('variant')) || 'inbox';
  const account = params.get('account') || 'all';
  const [adapters] = useState(previewAdapters);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [query, setQuery] = useState(''),
    [folder, setFolder] = useState('open'),
    [note, setNote] = useState(false),
    [mobileThread, setMobileThread] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  async function read() {
    return (
      await Promise.all(
        accounts.filter((a) => a.status === 'sample').map((a) => adapters[a.channel]!.list(a.id)),
      )
    )
      .flat()
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  useEffect(() => {
    let active = true;
    void read().then((rows) => {
      if (active) setThreads(rows);
    });
    return () => {
      active = false;
    };
  }, [adapters]);
  function show(next: View, fields: Record<string, string> = {}) {
    const url = new URLSearchParams(params);
    url.set('variant', next);
    for (const [k, v] of Object.entries(fields)) url.set(k, v);
    if (
      next === 'inbox' &&
      accounts.some((a) => a.id === url.get('account') && a.status === 'pending')
    )
      url.delete('account');
    setParams(url);
  }
  function cycle(step: number) {
    show(views[(views.indexOf(view) + step + views.length) % views.length]);
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        (e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')
      )
        return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        cycle(e.key === 'ArrowLeft' ? -1 : 1);
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [params]);
  const pool = threads.filter(
    (t) =>
      (account === 'all' || t.accountId === account) &&
      [t.contact, t.company, t.subject].join(' ').toLowerCase().includes(query.toLowerCase()),
  );
  const visible = pool.filter((t) => t.resolved === (folder === 'resolved'));
  const selected =
    (view === 'contact' ? threads : visible).find((t) => t.id === params.get('thread')) ||
    (view === 'contact' ? threads : visible)[0];
  const box = accounts.find((a) => a.id === selected?.accountId);
  const draftKey = (selected?.id || '') + (note ? '-note' : '-reply'),
    body = drafts[draftKey] || '';
  useEffect(() => {
    if (end.current) end.current.parentElement!.scrollTop = end.current.parentElement!.scrollHeight;
  }, [selected?.id, selected?.messages.length]);
  function open(t: Thread) {
    setQuery('');
    setFolder(t.resolved ? 'resolved' : 'open');
    setNote(false);
    setMobileThread(true);
    show('inbox', { thread: t.id, account: t.accountId });
  }
  async function change(action: 'send' | 'resolve') {
    if (!selected || !box || !adapters[box.channel] || busy) return;
    setBusy(true);
    try {
      if (action === 'send') {
        if (!body.trim()) return;
        await adapters[box.channel]!.append(box.id, selected.id, {
          kind: note ? 'note' : 'outgoing',
          body: body.trim(),
          time: '刚刚',
        });
        setDrafts((d) => ({ ...d, [draftKey]: '' }));
      } else await adapters[box.channel]!.resolve(box.id, selected.id, !selected.resolved);
      setThreads(await read());
    } finally {
      setBusy(false);
    }
  }
  const sections = [
    {
      group: '会话',
      items: [
        { id: 'inbox', label: '收件箱', icon: Inbox },
        { id: 'review', label: '待审草稿', icon: FileText },
      ],
    },
    {
      group: '渠道',
      items: [
        { id: 'channels', label: '渠道管理', icon: Settings2 },
        { id: 'mailboxes', label: '邮箱管理', icon: Mail },
        { id: 'agent', label: '自动回复', icon: Bot },
      ],
    },
    {
      group: '外联',
      items: [
        { id: 'campaigns', label: '触达计划', icon: Send },
        { id: 'sequences', label: '跟进序列', icon: Clock3 },
      ],
    },
  ];
  const focus = accounts.find((a) => a.id === account);
  const extras = (
    <div className="ci-accounts">
      <div className="section-caption">渠道收件箱</div>
      {accounts.map((a) => (
        <button
          key={a.id}
          onClick={() => {
            setQuery('');
            setMobileThread(false);
            show(a.status === 'pending' ? 'channels' : 'inbox', { account: a.id });
          }}
          aria-pressed={account === a.id}
        >
          <ChannelIcon channel={a.channel} />
          <span>{a.name}</span>
          {a.status === 'pending' && <small>待接入</small>}
        </button>
      ))}
    </div>
  );
  return (
    <SectionWorkspace
      title="沟通中心"
      icon={MessagesSquare}
      sections={sections}
      selected={view === 'channels' ? 'channels' : 'inbox'}
      panelPrefix="demo-section-"
      sidebarExtra={extras}
      onSelect={(id) => {
        if (id === 'inbox' || id === 'channels') {
          setQuery('');
          setMobileThread(false);
          show(id, { account: 'all' });
        } else
          setParams(
            id === 'review'
              ? { tab: 'inbox', folder: 'review' }
              : id === 'agent'
                ? { tab: 'mailboxes', replySettings: 'select' }
                : { tab: id },
          );
      }}
    >
      <div className="ci">
        <header className="ci-head">
          <span>
            沟通中心 <ChevronRight size={13} /> <b>{titles[view]}</b>
          </span>
          <small>交互原型 · 模拟数据</small>
        </header>
        {view === 'inbox' ? (
          <div className={'ci-work ' + (mobileThread ? 'ci-mobile-thread' : '')}>
            <aside className="ci-queue">
              <h2>{focus?.status === 'sample' ? focus.name : '全部会话'}</h2>
              <label className="ci-search">
                <Search size={15} />
                <input
                  aria-label="搜索收件箱"
                  placeholder="搜索联系人、公司或主题"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="ci-tabs">
                {['open', 'resolved'].map((v) => (
                  <button key={v} aria-pressed={folder === v} onClick={() => setFolder(v)}>
                    {v === 'open' ? '进行中' : '已解决'}{' '}
                    <small>{pool.filter((t) => t.resolved === (v === 'resolved')).length}</small>
                  </button>
                ))}
              </div>
              {visible.map((t) => (
                <button
                  key={t.id}
                  className={'ci-row ' + (selected?.id === t.id ? 'on' : '')}
                  onClick={() => {
                    setNote(false);
                    show('inbox', { thread: t.id });
                    setMobileThread(true);
                  }}
                >
                  <span className={'ci-avatar ' + t.id}>{initials(t.contact)}</span>
                  <div>
                    <strong>{t.contact}</strong>
                    <time>{t.time}</time>
                    <b>{t.subject}</b>
                    <small>
                      <ChannelIcon channel={source(t).channel} />
                      {accounts.find((a) => a.id === t.accountId)?.name}
                    </small>
                  </div>
                </button>
              ))}
              {!visible.length && <p className="ci-empty">没有符合条件的会话</p>}
            </aside>
            {selected && box ? (
              <>
                <section className="ci-thread">
                  <header>
                    <button
                      className="ci-back"
                      onClick={() => setMobileThread(false)}
                      aria-label="返回会话列表"
                    >
                      <ArrowLeft size={17} />
                    </button>
                    <div>
                      <strong>{selected.contact}</strong>
                      <small>
                        <ChannelIcon channel={box.channel} />
                        {box.name} {labels[box.channel]}
                      </small>
                    </div>
                    <button
                      onClick={() => show('contact', { thread: selected.id })}
                      aria-label="查看联系人"
                    >
                      <PanelRight size={16} />
                    </button>
                    <button disabled={busy} onClick={() => change('resolve')}>
                      <Check size={14} />
                      {selected.resolved ? '重新打开' : '解决'}
                    </button>
                  </header>
                  <div className="ci-history">
                    <h3>{selected.subject}</h3>
                    {selected.messages.map((m, i) => (
                      <article key={i} className={'ci-msg ' + m.kind}>
                        <small>
                          {m.kind === 'incoming'
                            ? selected.contact
                            : m.kind === 'note'
                              ? '仅团队可见'
                              : 'Ivy Lin'}{' '}
                          · {m.time}
                        </small>
                        <p>{m.body}</p>
                      </article>
                    ))}
                    <div ref={end} />
                  </div>
                  <div className={'ci-compose ' + (note ? 'private' : '')}>
                    <div className="ci-tabs">
                      {['回复', '内部备注'].map((n, i) => (
                        <button key={n} aria-pressed={note === !!i} onClick={() => setNote(!!i)}>
                          {n}
                        </button>
                      ))}
                    </div>
                    <small>{note ? '仅团队可见' : '收件人　' + selected.peerAddress}</small>
                    <textarea
                      aria-label="消息正文"
                      placeholder={note ? '添加内部备注…' : '输入回复…'}
                      value={body}
                      onChange={(e) => setDrafts((d) => ({ ...d, [draftKey]: e.target.value }))}
                    />
                    <footer>
                      <small>{note ? '内部备注' : box.address}</small>
                      <button
                        className="ci-send"
                        disabled={!body.trim() || busy}
                        onClick={() => change('send')}
                      >
                        <Send size={13} />
                        {note ? '保存备注' : '发送回复'}
                      </button>
                    </footer>
                  </div>
                </section>
                <aside className="ci-person">
                  <h4>联系人详情</h4>
                  <span className={'ci-avatar big ' + selected.id}>
                    {initials(selected.contact)}
                  </span>
                  <h2>{selected.contact}</h2>
                  <p>{selected.company}</p>
                  <a
                    href={'?variant=contact&thread=' + selected.id}
                    onClick={(e) => {
                      e.preventDefault();
                      show('contact', { thread: selected.id });
                    }}
                  >
                    查看联系人 <ArrowRight size={13} />
                  </a>
                  <hr />
                  <h4>联系信息</h4>
                  <small>{box.channel === 'email' ? '电子邮箱' : '渠道账号'}</small>
                  <p>{selected.peerAddress}</p>
                  <small>所属企业</small>
                  <p>{selected.company}</p>
                  <hr />
                  <h4>当前会话</h4>
                  <small>接待账号</small>
                  <p>{box.address}</p>
                  <small>状态</small>
                  <p>{selected.resolved ? '已解决' : '进行中'}</p>
                  <hr />
                  <h4>AI-SDR 首封追信</h4>
                  <p>{selected.firstTouch || '此会话未关联开发序列'}</p>
                </aside>
              </>
            ) : (
              <div className="ci-empty">
                选择一个有会话的收件箱。
                <button className="ci-back" onClick={() => setMobileThread(false)}>
                  返回列表
                </button>
              </div>
            )}
          </div>
        ) : view === 'channels' ? (
          <section className="ci-page">
            <div className="ci-over">渠道</div>
            <h1>渠道管理</h1>
            <p>按收件账号管理客户会话。</p>
            <h3>
              可用收件箱 <small>{accounts.filter((a) => a.status === 'sample').length}</small>
            </h3>
            <div className="ci-table">
              {accounts
                .filter((a) => a.status === 'sample')
                .map((a) => (
                  <button
                    key={a.id}
                    onClick={() => {
                      setQuery('');
                      setFolder('open');
                      setMobileThread(false);
                      show('inbox', { account: a.id });
                    }}
                  >
                    <ChannelIcon channel={a.channel} />
                    <div>
                      <b>{a.name}</b>
                      <small>{a.address}</small>
                    </div>
                    <span className="ci-tag">演示{labels[a.channel]}</span>
                    <ChevronRight size={16} />
                  </button>
                ))}
            </div>
            <h3>
              待接入渠道 <small>{accounts.filter((a) => a.status === 'pending').length}</small>
            </h3>
            <div className="ci-table">
              {accounts
                .filter((a) => a.status === 'pending')
                .map((a) => (
                  <button
                    key={a.id}
                    aria-expanded={account === a.id}
                    onClick={() => show('channels', { account: account === a.id ? 'all' : a.id })}
                  >
                    <ChannelIcon channel={a.channel} />
                    <div>
                      <b>{a.name}</b>
                      {account === a.id && (
                        <small>
                          {
                            (
                              {
                                whatsapp: 'WhatsApp Business 号码',
                                messenger: 'Facebook 主页',
                                instagram: 'Instagram 专业账号',
                              } as Record<string, string>
                            )[a.channel]
                          }
                          接入后，将在收件箱中接收和回复消息。
                        </small>
                      )}
                    </div>
                    <span className="ci-tag pending">待接入</span>
                    <ChevronRight size={16} />
                  </button>
                ))}
            </div>
          </section>
        ) : selected ? (
          <section className="ci-page">
            <button className="ci-link" onClick={() => open(selected)}>
              <ArrowLeft size={14} /> 返回会话
            </button>
            <div className="ci-profile">
              <span className={'ci-avatar big ' + selected.id}>{initials(selected.contact)}</span>
              <div>
                <h1>{selected.contact}</h1>
                <p>
                  {selected.company} · {selected.peerAddress}
                </p>
              </div>
            </div>
            <h3>历史会话</h3>
            <div className="ci-table">
              {threads
                .filter((t) => t.contactId === selected.contactId)
                .map((t) => (
                  <button key={t.id} onClick={() => open(t)}>
                    <ChannelIcon channel={source(t).channel} />
                    <div>
                      <b>{t.subject}</b>
                      <small>
                        {source(t).name} {labels[source(t).channel]}
                      </small>
                    </div>
                    <span>{t.resolved ? '已解决' : '进行中'}</span>
                    <ChevronRight size={16} />
                  </button>
                ))}
            </div>
          </section>
        ) : null}
        <div className="ci-switch" aria-label="原型视图">
          <button onClick={() => cycle(-1)} aria-label="上一个视图">
            <ArrowLeft size={14} />
          </button>
          <span>原型预览　·　{titles[view]}</span>
          <button onClick={() => cycle(1)} aria-label="下一个视图">
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </SectionWorkspace>
  );
}
