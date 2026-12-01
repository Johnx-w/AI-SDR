import { prepareSignup, startSignup, type SignupConfig } from '../services/whatsappSignup';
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
  isInbox,
  isConversation,
  isMessageList,
  type Message,
  statuses,
  type Channel,
  type Conversation,
  type Inbox,
  type Status,
} from './socialCommunication';
import './SocialCommunicationPrototype.css';

const channelIcons = {
  whatsapp: Phone,
  facebook: Facebook,
  linkedin: Linkedin,
  x: null,
  instagram: Instagram,
};
type DialogState = { channel?: Channel; ticket?: string; inbox?: Inbox; reauthorize?: Inbox };
const reauthorizationKey = 'shadeflow.social.reauthorization';
function reauthorizationTarget(channel: Channel) {
  try {
    const target: unknown = JSON.parse(sessionStorage.getItem(reauthorizationKey) ?? 'null');
    return isInbox(target) && target.channel === channel ? target : undefined;
  } catch {
    return undefined;
  }
}
function clearReauthorization() {
  try {
    sessionStorage.removeItem(reauthorizationKey);
  } catch {
    /* Restricted browsers may disable tab storage. */
  }
}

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

type Asset = { id: string; name: string; account: string; register?: boolean };
const providers = {
  whatsapp: {
    label: 'WhatsApp Business',
    detail: '选择 WhatsApp Business 账号和用于收发消息的商务号码。',
  },
  facebook: {
    label: 'Facebook',
    detail: '登录管理公共主页的 Facebook 账号，授权 Messenger 消息权限。',
  },
  instagram: { label: 'Instagram', detail: '登录 Instagram 专业账号并授权私信访问。' },
  linkedin: { label: 'LinkedIn', detail: '通过 Oktopost Inbox 连接已授权的 LinkedIn 公司主页。' },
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
  const json = response.headers.get('content-type')?.includes('application/json');
  const data = json ? await response.json().catch(() => null) : null;
  if (path.startsWith('workspace?') && response.status === 404 && data?.error === '接口不存在')
    return { inboxes: [], conversations: [], more: false };
  if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) {
    if (path.endsWith('/availability') && response.status === 404)
      throw new Error('该渠道连接服务尚未启用。');
    if (typeof data?.error === 'string') throw new Error(data.error);
    if (response.status === 401) throw new Error('登录已过期，请重新登录。');
    if (response.status === 403) throw new Error('当前账号没有该渠道的接入权限。');
    if (response.status === 409) throw new Error('该账号已接入，请在收件箱列表中查看。');
    throw new Error('渠道连接服务暂不可用。');
  }
  return data;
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
  const [name, setName] = useState(state.inbox?.name ?? state.reauthorize?.name ?? '');
  const [manual, setManual] = useState(channel === 'whatsapp');
  const [signup, setSignup] = useState<SignupConfig | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  useEffect(() => {
    let active = true;
    setSdkReady(false);
    if (signup && !manual)
      prepareSignup(signup)
        .then(() => {
          if (active) setSdkReady(true);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [signup, manual]);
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
          const target = state.reauthorize;
          const choices = target
            ? data.assets.filter((asset: Asset) => asset.account === target.account)
            : data.assets;
          setAssets(choices);
          setSelected(choices[0]?.id ?? '');
          setName(target?.name ?? choices[0]?.name ?? '');
          if (!choices.length)
            throw new Error(target ? '授权结果不包含原收件箱账号。' : '此授权下没有可接入的账号。');
        } else if (data.available !== true) {
          throw new Error('该渠道尚未配置。');
        }
        if (!ticket && channel === 'whatsapp' && data.configId) setSignup(data);
        setReady(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message || '连接失败。');
      });
    return () => controller.abort();
  }, [channel, ticket, attempt, state.inbox, state.reauthorize]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!channel || busy) return;
    if (!state.inbox && !ready) return;
    const form = event.currentTarget;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      if (state.inbox) {
        const { inbox } = await connectionRequest(
          'inboxes/' + encodeURIComponent(state.inbox.id),
          { name: name.trim() },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (!isInbox(inbox) || inbox.id !== state.inbox.id || inbox.channel !== channel)
          throw new Error('无法确认收件箱保存结果。');
        onSave(inbox);
        return;
      }
      if (ticket) {
        const result = await connectionRequest(
          'sessions/' + encodeURIComponent(ticket) + '/bind',
          { assetId: selected, name: name.trim(), pin: new FormData(form).get('pin') },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const inbox = result.inbox;
        if (
          !isInbox(inbox) ||
          inbox.channel !== channel ||
          (state.reauthorize && inbox.id !== state.reauthorize.id)
        )
          throw new Error('无法确认账号接入结果。');
        onSave(inbox);
      } else if (
        channel === 'whatsapp' ||
        channel === 'linkedin' ||
        (channel === 'facebook' && manual)
      ) {
        const embedded = channel === 'whatsapp' && !manual;
        if (embedded && !signup) throw new Error('管理员尚未配置 Meta 登录。');
        const fields = embedded
          ? await startSignup(signup!, controller.signal)
          : Object.fromEntries(new FormData(form));
        const result = await connectionRequest(
          channel + (embedded ? '/embedded' : '/verify'),
          fields,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (typeof result.session !== 'string' || !result.session)
          throw new Error('账号验证失败，请核对凭据。');
        form.reset();
        setTicket(result.session);
      } else {
        const result = await connectionRequest(
          channel + '/start',
          { returnPath: '/social?view=settings' },
          controller.signal,
        );
        if (controller.signal.aborted) return;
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
        if (state.reauthorize)
          sessionStorage.setItem(reauthorizationKey, JSON.stringify(state.reauthorize));
        else clearReauthorization();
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
          {channel && <ChannelIcon channel={channel} />}
          {state.inbox
            ? '编辑收件箱'
            : ticket
              ? '选择授权账号'
              : channel
                ? '连接 ' + channels[channel].name
                : '添加收件箱'}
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
            <button
              key={id}
              onClick={() => {
                setChannel(id);
                setManual(id === 'whatsapp');
              }}
            >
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
                <p>
                  {channel === 'facebook' && manual
                    ? '使用具有 Messenger 消息权限的公共主页令牌。'
                    : providers[channel].detail}
                </p>
                {(channel === 'whatsapp' || channel === 'facebook') && (
                  <label>
                    接入方式
                    <select
                      disabled={busy}
                      value={manual ? 'manual' : 'login'}
                      onChange={(e) => {
                        setManual(e.target.value === 'manual');
                        if (ready) setError('');
                      }}
                    >
                      <option value="login">
                        {channel === 'whatsapp' ? 'Meta 登录' : 'Facebook 管理员登录'}
                      </option>
                      <option value="manual">
                        {channel === 'whatsapp' ? 'Cloud API 手动接入' : '主页令牌接入'}
                      </option>
                    </select>
                  </label>
                )}
                {channel === 'whatsapp' && !manual && !signup && ready && (
                  <p>管理员尚未配置 WhatsApp Embedded Signup。</p>
                )}
                {channel === 'facebook' && manual && (
                  <>
                    <label>
                      公共主页 ID
                      <input required pattern="[0-9]+" name="pageId" autoComplete="off" />
                    </label>
                    <label>
                      Page Access Token
                      <input type="password" required name="accessToken" autoComplete="off" />
                    </label>
                  </>
                )}
                {channel === 'linkedin' && (
                  <>
                    <label>
                      Oktopost 数据中心
                      <select name="region">
                        <option value="us">美国</option>
                        <option value="eu">欧洲</option>
                      </select>
                    </label>
                    <label>
                      Oktopost Account ID
                      <input required name="accountId" autoComplete="off" />
                    </label>
                    <label>
                      Oktopost API Key
                      <input required type="password" name="apiKey" autoComplete="off" />
                    </label>
                  </>
                )}
                {channel === 'whatsapp' && manual && (
                  <>
                    <label>
                      WhatsApp Business Account ID
                      <input
                        name="businessAccountId"
                        required
                        inputMode="numeric"
                        pattern="[0-9]+"
                        autoComplete="off"
                        disabled={busy}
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
            {ticket && assets.find((a) => a.id === selected)?.register && (
              <label>
                号码两步验证 PIN
                <input
                  required
                  name="pin"
                  type="password"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  inputMode="numeric"
                />
              </label>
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
                    onClick={() => {
                      setAttempt((n) => n + 1);
                      if (ticket) {
                        setTicket('');
                        setSelected('');
                        setName('');
                      }
                    }}
                  >
                    {ticket ? '重新连接' : '重试'}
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
                (!state.inbox && !ticket && channel === 'whatsapp' && !manual && !sdkReady) ||
                (state.inbox ? !name.trim() : !ready || (!!ticket && (!selected || !name.trim())))
              }
            >
              {busy
                ? '处理中…'
                : state.inbox
                  ? '保存'
                  : ticket
                    ? '接入账号'
                    : channel === 'linkedin'
                      ? '读取公司主页'
                      : channel === 'facebook' && manual
                        ? '验证公共主页'
                        : channel === 'whatsapp' && !manual
                          ? '使用 Meta 登录'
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
  const settings = params.get('view') === 'settings' || params.get('add') === '1';
  const [inboxes, setInboxes] = useState<Inbox[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [scope, setScope] = useState('all');
  const [status, setStatus] = useState<Status | 'all'>('open');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobilePane, setMobilePane] = useState<'list' | 'thread' | 'details'>('list');
  const [showDetails, setShowDetails] = useState(true);
  const [dialog, setDialog] = useState<DialogState | null>(() => {
    const ticket = params.get('session');
    const channel = params.get('channel') as Channel;
    if (ticket && channelIds.includes(channel))
      return { channel, ticket, reauthorize: reauthorizationTarget(channel) };
    return params.get('add') === '1' ? {} : null;
  });
  useEffect(() => {
    if (!settings) setDialog(null);
  }, [settings]);
  const [feedback, setFeedback] = useState(params.get('connectionError') || '');
  const [workspaceError, setWorkspaceError] = useState('');
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [revision, setRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const [detail, setDetail] = useState<{ id: number; messages: Message[] } | null>(null);
  const requests = useRef(new Map<string, string>());
  const [offsets, setOffsets] = useState([0]);
  const [moreConversations, setMoreConversations] = useState(false);
  const offset = settings ? 0 : offsets.at(-1)!;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const page = await connectionRequest(
          'workspace?offset=' + offset,
          undefined,
          controller.signal,
        );
        if (
          !Array.isArray(page.inboxes) ||
          !page.inboxes.every(isInbox) ||
          !Array.isArray(page.conversations) ||
          typeof page.more !== 'boolean' ||
          (page.more && !page.conversations.length)
        )
          throw new Error('收件箱响应格式有误。');
        const inboxIds = new Set(page.inboxes.map((item: Inbox) => item.id));
        if (
          !page.conversations.every(
            (item: unknown) => isConversation(item) && inboxIds.has(item.inbox),
          )
        )
          throw new Error('会话列表响应格式有误。');
        if (!controller.signal.aborted) {
          setInboxes(page.inboxes);
          setConversations(page.conversations);
          setMoreConversations(page.more);
          setWorkspaceError('');
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setConversations([]);
          setInboxes([]);
          setDetail(null);
          setMoreConversations(false);
          setWorkspaceError(e instanceof Error ? e.message : '无法读取收件箱。');
        }
      }
      if (!controller.signal.aborted) {
        setLoadingWorkspace(false);
        if (!settings && offset === 0) timer = setTimeout(refresh, 15000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [offset, revision, settings]);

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
  const summary = visible.find((item) => item.id === selectedId) ?? visible[0];
  const activeId = summary?.id;
  const selected =
    summary && detail?.id === summary.id ? { ...summary, messages: detail.messages } : summary;
  const [history, setHistory] = useState<{ id: number; pages: number }>();
  const historyPages = history?.id === activeId ? (history?.pages ?? 1) : 1;
  const [historyResult, setHistoryResult] = useState<{
    id: number;
    pages: number;
    more: boolean;
  }>();
  const moreMessages = historyResult?.id === activeId && historyResult?.more;
  useEffect(() => {
    if (!activeId || settings) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        let messages: Message[] = [],
          more = false;
        for (let i = 1; i <= historyPages; i++) {
          const page = await connectionRequest(
            'threads/' + activeId + '?page=' + i,
            undefined,
            controller.signal,
          );
          if (!isMessageList(page.messages) || typeof page.more !== 'boolean')
            throw new Error('会话内容响应格式有误。');
          messages = [...page.messages, ...messages];
          more = !!page.more;
          if (!more) break;
        }
        if (!controller.signal.aborted) {
          setDetail({ id: activeId!, messages });
          setHistoryResult({ id: activeId, pages: historyPages, more });
        }
      } catch (e) {
        if (!controller.signal.aborted)
          setFeedback(e instanceof Error ? e.message : '无法读取会话。');
      }
    }
    void refresh();
    return () => controller.abort();
  }, [activeId, settings, summary?.activity, revision, historyPages]);

  const messageCount = selected?.messages.length;
  const activeInbox = inboxes.find((inbox) => inbox.id === selected?.inbox);
  const draft = selected ? editingMessage[selected.id] : undefined;

  useEffect(() => {
    const thread = threadScroll.current;
    if (thread && historyPages === 1) thread.scrollTop = thread.scrollHeight;
  }, [activeId, messageCount, mobilePane, settings]);

  function selectScope(value: string) {
    setScope(value);
    setStatus('open');
    setQuery('');
    setSelectedId(null);
    setMobilePane('list');
    if (offsets.length > 1) changePage([0]);
    setParams({});
  }

  function changePage(nextOffsets: number[]) {
    setLoadingWorkspace(true);
    setConversations([]);
    setMoreConversations(false);
    setDetail(null);
    setHistory(undefined);
    setHistoryResult(undefined);
    setSelectedId(null);
    setOffsets(nextOffsets);
  }

  function updateConversation(id: number, changes: Partial<Conversation>) {
    setConversations((items) =>
      items.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    );
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft?.text.trim();
    if (!selected || !draft || !text || sending) return;
    const id = selected.id,
      note = draft.note,
      operation = JSON.stringify([id, note, text]);
    const key = requests.current.get(operation) ?? crypto.randomUUID();
    requests.current.set(operation, key);
    setSending(true);
    try {
      const result = await connectionRequest('threads/' + id + (note ? '/note' : '/reply'), {
        message: text,
        clientId: key,
      });
      if (result.status === 'failed') {
        requests.current.delete(operation);
        throw new Error(result.reason || '平台拒绝了这条消息。');
      }
      if (result.status === 'unknown' || result.status === 'sending') {
        setFeedback('提交结果待确认，请核对会话记录。');
        return;
      }
      if (!(note ? ['saved'] : ['accepted', 'delivered', 'read']).includes(result.status))
        throw new Error('无法确认提交结果，请核对会话记录。');
      setFeedback(note ? '备注已保存' : '平台已接受回复');
      setEditingMessage((v) =>
        v[id]?.text === draft.text && v[id]?.note === draft.note
          ? { ...v, [id]: { ...draft, text: '' } }
          : v,
      );
      requests.current.delete(operation);
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : '发送失败。');
    } finally {
      setSending(false);
      setRevision((n) => n + 1);
    }
  }
  async function changeStatus(item: Conversation, next: Status) {
    try {
      const result = await connectionRequest('threads/' + item.id + '/status', { status: next });
      if (result.status !== next) throw new Error('无法确认会话状态。');
      updateConversation(item.id, { status: next });
      setFeedback('会话状态已更新');
      setRevision((n) => n + 1);
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : '状态更新失败。');
    }
  }
  function saveInbox(inbox: Inbox) {
    setInboxes((items) =>
      items.some((item) => item.id === inbox.id)
        ? items.map((item) => (item.id === inbox.id ? inbox : item))
        : [...items, inbox],
    );
    if (dialog?.reauthorize) clearReauthorization();
    setDialog(null);
    if (params.has('add') || params.has('session'))
      setParams({ view: 'settings' }, { replace: true });
    setFeedback(dialog?.reauthorize ? '已更新授权' : dialog?.inbox ? '已保存设置' : '已添加收件箱');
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
                <span>{loadingWorkspace ? '读取中…' : inboxes.length + ' 个'}</span>
              </div>
              {!inboxes.length && (
                <div className="social-settings-empty">
                  <InboxIcon size={18} />
                  {loadingWorkspace
                    ? '正在读取收件箱…'
                    : workspaceError || '还没有接入账号，请在上方选择渠道。'}
                  {workspaceError && (
                    <button className="social-button" onClick={() => setRevision((n) => n + 1)}>
                      重新加载
                    </button>
                  )}
                </div>
              )}
              {inboxes.map((inbox) => (
                <div className="social-settings-row" key={inbox.id}>
                  <ChannelIcon channel={inbox.channel} />
                  <div>
                    <strong>{inbox.name}</strong>
                    <small>
                      {channels[inbox.channel].name} · {inbox.account}
                      {inbox.issue && ' · ' + inbox.issue}
                    </small>
                  </div>
                  <button
                    className="social-button"
                    aria-label={
                      (inbox.status === 'authorization_required' ? '重新授权 ' : '编辑 ') +
                      inbox.name
                    }
                    onClick={() =>
                      setDialog(
                        inbox.status === 'authorization_required'
                          ? { channel: inbox.channel, reauthorize: inbox }
                          : { inbox },
                      )
                    }
                  >
                    {inbox.status === 'authorization_required' ? '重新授权' : '编辑'}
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
                <span>
                  {offset || moreConversations ? '本页 ' : ''}
                  {visible.length} 个会话
                </span>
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
                {loadingWorkspace && <p role="status">正在读取会话…</p>}
                {!loadingWorkspace && !workspaceError && !visible.length && (
                  <Empty
                    title={offset || moreConversations ? '本页没有找到会话' : '没有找到会话'}
                    description={
                      offset || moreConversations
                        ? '可翻页继续查找。'
                        : '试试切换收件箱、状态或搜索词。'
                    }
                  />
                )}
                {(offsets.length > 1 || moreConversations) && (
                  <nav className="social-list-pages" aria-label="会话分页">
                    <button
                      className="social-button"
                      disabled={offsets.length === 1 || loadingWorkspace}
                      onClick={() => changePage(offsets.slice(0, -1))}
                    >
                      上一页会话
                    </button>
                    <button
                      className="social-button"
                      disabled={!moreConversations || loadingWorkspace}
                      onClick={() => changePage([...offsets, offset + conversations.length])}
                    >
                      下一页会话
                    </button>
                  </nav>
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
                    {moreMessages && (
                      <button
                        className="social-button"
                        disabled={historyResult?.pages !== historyPages}
                        onClick={() => setHistory({ id: selected.id, pages: historyPages + 1 })}
                      >
                        加载更早消息
                      </button>
                    )}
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
                              (['delivered', 'read'].includes(message.status || '') ? (
                                <CheckCheck size={14} aria-label="已送达" />
                              ) : (
                                {
                                  accepted: '已提交',
                                  sent: '已发送',
                                  failed: '发送失败',
                                  sending: '提交中',
                                  unknown: '结果待确认',
                                }[message.status || ''] || ''
                              ))}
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
                      maxLength={2000}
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
                        disabled={sending || !draft?.text.trim()}
                      >
                        {draft?.note ? '添加备注' : '发送回复'} <Send size={14} />
                      </button>
                    </div>
                  </form>
                </>
              ) : inboxes.length ? (
                <Empty title="暂无会话" description="有匹配的对话时，会显示在这里。" />
              ) : (
                <div className="social-empty">
                  <span>
                    <InboxIcon size={24} />
                  </span>
                  <strong>连接第一个社媒账号</strong>
                  <p>接入后，在这里查看和回复客户私信。</p>
                  <button
                    className="social-button social-primary"
                    onClick={() => setDialog({ channel: selectedChannel })}
                  >
                    <Plus size={15} />
                    添加收件箱
                  </button>
                </div>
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
                    <dd>{selected.company || '—'}</dd>
                  </div>
                  <div>
                    <dt>
                      <Globe2 size={15} /> 地区
                    </dt>
                    <dd>{selected.region || '—'}</dd>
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
                  {selected.label && (
                    <div className="social-tags">
                      <span>标签</span>
                      <span>
                        <Tag size={12} /> {selected.label}
                      </span>
                    </div>
                  )}
                </section>
                <footer>会话 #{selected.id}</footer>
              </aside>
            )}
          </>
        )}
      </div>
      {settings && dialog && (
        <InboxDialog
          state={dialog}
          onClose={() => {
            if (dialog.reauthorize) clearReauthorization();
            setDialog(null);
            if (params.has('add') || params.has('session'))
              setParams({ view: 'settings' }, { replace: true });
          }}
          onSave={saveInbox}
        />
      )}
      {(feedback || (workspaceError && !settings)) && (
        <div className="social-feedback" role="status">
          <Check size={16} />
          {feedback || workspaceError}
          <button
            className="social-icon-button"
            aria-label="关闭提示"
            onClick={() => {
              setFeedback('');
              if (workspaceError) setWorkspaceError('');
            }}
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
