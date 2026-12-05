import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { outreachApi } from '../outreachApi';
import { formatBeijingTime } from '../domain/date-time.mjs';
import { MailMessageBody } from './MailMessageBody';
import './MailReturnFlow.css';

const kinds = {
  first: '首封开发信',
  followup: '追信',
  manual: '人工回复',
  automatic: '自动回复',
  verification: '受控验证',
};
const signals = {
  tracked: '适用追踪',
  opened: '有打开信号',
  clicked: '有点击信号',
  replied: '已回复',
  bounced: '有退信',
  awaiting: '暂无追踪信号',
  untracked: '未启用追踪',
};
const metrics = {
  sent: '发出',
  tracked: '适用追踪',
  opened: '有打开信号',
  clicked: '有点击信号',
  replied: '收到回复',
  bounced: '收到退信',
};
type Row = {
  id: string;
  kind: keyof typeof kinds;
  mailboxId: string;
  sender: string;
  recipient: string;
  customerId?: string;
  subject: string;
  campaign?: string;
  sentAt: string;
  tracked: boolean;
  openCount: number;
  clickCount: number;
  replyCount: number;
  bounced: boolean;
};
type Counts = Record<keyof typeof metrics, number> & { openRate: number | null };
type Bucket = Counts & { key: string };
type Status = { enabled: boolean; requested: boolean; origin: string; hasSecret: boolean };
type Results = {
  items: Row[];
  canViewVerification?: boolean;
  totals: Counts;
  daily: Bucket[];
  monthly: Bucket[];
  mailboxes: { id: string; email: string }[];
  page: number;
  pageSize: number;
  status: Status;
  total: number;
  from: string;
  to: string;
};
type Detail = Row & {
  threadId?: string;
  bodyText: string;
  bodyHtml: string;
  events: {
    kind: 'sent' | 'open' | 'click' | 'reply' | 'bounce';
    at: string;
    target?: string;
    messageId?: string;
    threadId?: string;
  }[];
};
const eventNames = {
  sent: '邮件已发出',
  open: '打开信号',
  click: '点击信号',
  reply: '客户回复',
  bounce: '退信',
};
const percent = (value: number | null) =>
  value === null
    ? '—'
    : new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 }).format(value);

function trackingState(row: Row) {
  return !row.tracked
    ? '未启用追踪'
    : row.openCount || row.clickCount
      ? '已有追踪信号'
      : '暂无追踪信号';
}
function statusText(status: Status) {
  if (status.enabled) return '追踪已启用';
  if (status.requested) {
    if (!status.origin && !status.hasSecret) return '缺少有效的公网 HTTPS 地址及签名密钥';
    if (!status.origin) return '缺少有效的公网 HTTPS 地址';
    if (!status.hasSecret) return '缺少有效的签名密钥';
  }
  return '追踪未启用';
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : '读取失败');

function MailReturnDetail({ lookup, showOriginal }: { lookup: string; showOriginal?: boolean }) {
  const [state, setState] = useState<{ detail?: Detail; error?: string }>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    outreachApi<Detail>('/mail-return/detail?' + lookup, { signal: controller.signal }).then(
      (detail) => {
        if (!controller.signal.aborted) setState({ detail });
      },
      (error) => {
        if (!controller.signal.aborted) setState({ error: errorText(error) });
      },
    );
    return () => controller.abort();
  }, [lookup, revision]);

  if (state.error)
    return (
      <div className="mail-return-actions">
        <p role="alert">{state.error}</p>
        <button
          className="btn secondary"
          onClick={() => {
            setState({});
            setRevision(revision + 1);
          }}
        >
          重试回流读取
        </button>
      </div>
    );
  const detail = state.detail;
  if (!detail) return <p role="status">正在读取回流时间线…</p>;

  const original = (thread: string, message?: string) =>
    '/inbox?' +
    new URLSearchParams({ tab: 'inbox', mailboxId: detail.mailboxId, thread }) +
    (message ? '#mail-' + encodeURIComponent(message) : '');
  return (
    <section className="mail-return-detail" aria-label="回流时间线">
      <h3>{showOriginal ? detail.subject || '（无主题）' : '回流时间线'}</h3>
      <p>
        {trackingState(detail)} · 打开请求 {detail.openCount} 次 · 点击请求 {detail.clickCount} 次 ·
        客户回复 {detail.replyCount} 封{detail.bounced && ' · 有退信'}
      </p>
      <p className="muted">打开和点击仅表示收到对应请求，邮件代理或安全扫描也可能产生信号。</p>
      <ol>
        {detail.events.map((event, index) => (
          <li key={event.kind + event.at + index}>
            <strong>{eventNames[event.kind]}</strong>
            <time dateTime={event.at}>{formatBeijingTime(event.at)}</time>
            {event.target && (
              <a href={event.target} target="_blank" rel="noreferrer">
                {event.target}
              </a>
            )}
            {event.threadId && (
              <Link to={original(event.threadId, event.messageId)}>
                打开原{event.kind === 'bounce' ? '退信' : '来信'}
              </Link>
            )}
          </li>
        ))}
      </ol>
      {detail.events.length >= 200 && <p className="muted">显示最近 200 条回流事件。</p>}
      {showOriginal && (
        <>
          <p>
            发件 {detail.sender} · 收件 {detail.recipient}
          </p>
          <details>
            <summary>邮件原文</summary>
            {detail.bodyText || detail.bodyHtml ? (
              <MailMessageBody message={{ ...detail, source: 'outreach' }} />
            ) : (
              <p>当前记录没有保存原文。</p>
            )}
          </details>
          <div className="mail-return-actions">
            {detail.threadId && <Link to={original(detail.threadId)}>查看原会话</Link>}
            {detail.customerId && (
              <Link to={'/leads?lead=' + encodeURIComponent(detail.customerId)}>客户档案</Link>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export function MailReturnForMessage({
  mailboxId,
  message,
}: {
  mailboxId: string;
  message: string;
}) {
  const [selected, setSelected] = useState(false);
  const lookup = new URLSearchParams({ mailboxId, message }).toString();
  return (
    <>
      <button type="button" aria-expanded={selected} onClick={() => setSelected(!selected)}>
        查看回流
      </button>
      {selected && <MailReturnDetail key={lookup} lookup={lookup} />}
    </>
  );
}

const dayLabel = (value: string) =>
  new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0, 10);
export function MailReturnFlow() {
  const [params, setParams] = useSearchParams();
  const [period, setPeriod] = useState<'daily' | 'monthly'>('daily');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; data?: Results; error?: string }>();
  const [mailboxes, setMailboxes] = useState<Results['mailboxes']>([]);
  const filters = new URLSearchParams(params);
  filters.delete('tab');
  filters.delete('message');
  const key = filters.toString();
  const current = state?.key === key ? state : undefined;
  const data = current?.data;
  const opened = params.get('message') || '';
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    outreachApi<Results>('/mail-return?' + key, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) {
          setState({ key, data });
          setMailboxes(data.mailboxes);
          setLoading(false);
        }
      },
      (error) => {
        if (!controller.signal.aborted) {
          setState({ key, error: errorText(error) });
          setLoading(false);
        }
      },
    );
    return () => controller.abort();
  }, [key, revision]);

  function update(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    next.delete('message');
    next.delete('page');
    for (const [name, value] of Object.entries(values)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    setParams(next);
  }

  return (
    <section className="mail-return" role="tabpanel" aria-labelledby="outreach-tab-return-flow">
      <header className="page-heading">
        <div>
          <h1>回流分析</h1>
          <p>按发送时间核对外部客户邮件的回流和统计。</p>
        </div>
        <button className="btn secondary" onClick={() => setRevision(revision + 1)}>
          刷新
        </button>
      </header>
      {data && (
        <div className="mail-return-actions">
          <p role="status">{statusText(data.status)}</p>
          <Link to="/settings?tab=mail-return">追踪配置</Link>
        </div>
      )}
      <form
        className="mail-return-filters"
        key={key}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const start = form.get('start');
          const end = form.get('end');
          const from = start ? new Date(start + 'T00:00:00+08:00').toISOString() : '';
          const to = end
            ? new Date(Date.parse(end + 'T00:00:00+08:00') + 86400000).toISOString()
            : '';
          update({ q: String(form.get('q') || ''), from, to });
        }}
      >
        <label>
          发件邮箱
          <select
            aria-label="发件邮箱"
            value={params.get('mailboxId') || ''}
            onChange={(event) => update({ mailboxId: event.target.value })}
          >
            <option value="">全部邮箱</option>
            {mailboxes.map(({ id, email }) => (
              <option key={id} value={id}>
                {email}
              </option>
            ))}
          </select>
        </label>
        <label>
          邮件类型
          <select
            aria-label="邮件类型"
            value={params.get('kind') || ''}
            onChange={(event) => update({ kind: event.target.value })}
          >
            <option value="">全部邮件</option>
            {Object.entries(kinds)
              .filter(
                ([id]) =>
                  id !== 'verification' ||
                  data?.canViewVerification ||
                  params.get('kind') === 'verification',
              )
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label>
          业务对象
          <select
            aria-label="业务对象"
            value={params.get('business') || ''}
            onChange={(event) => update({ business: event.target.value })}
          >
            <option value="">全部客户范围</option>
            <option value="customer">已关联客户</option>
            <option value="unlinked">未关联客户</option>
          </select>
        </label>
        <label>
          回流状态
          <select
            aria-label="回流状态"
            value={params.get('signal') || ''}
            onChange={(event) => update({ signal: event.target.value })}
          >
            <option value="">全部回流状态</option>
            {Object.entries(signals).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          从（北京）
          <input
            aria-label="起始日期"
            type="date"
            name="start"
            defaultValue={
              params.has('from') && Number.isFinite(Date.parse(params.get('from') || ''))
                ? dayLabel(params.get('from')!)
                : ''
            }
          />
        </label>
        <label>
          至（北京）
          <input
            aria-label="截止日期"
            type="date"
            name="end"
            defaultValue={
              params.has('to') && Number.isFinite(Date.parse(params.get('to') || ''))
                ? dayLabel(new Date(Date.parse(params.get('to')!) - 1).toISOString())
                : ''
            }
          />
        </label>
        <label>
          搜索
          <input
            aria-label="搜索发信"
            type="search"
            name="q"
            maxLength={160}
            defaultValue={params.get('q') || ''}
            placeholder="主题、邮箱或触达计划"
          />
        </label>
        <button className="btn secondary">应用筛选</button>
        <Link to="/inbox?tab=return-flow">清除筛选</Link>
      </form>
      {loading && <p role="status">正在读取回流记录…</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {data && (
        <>
          <p className="muted">
            {formatBeijingTime(data.from)} 至 {formatBeijingTime(data.to)}（截止时间不计入）
          </p>
          <dl className="mail-return-totals" aria-label="区间发送与回流统计">
            {Object.entries(metrics).map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{data.totals[key as keyof typeof metrics]}</dd>
              </div>
            ))}
            <div>
              <dt>打开率</dt>
              <dd>{percent(data.totals.openRate)}</dd>
            </div>
          </dl>
          <p className="muted">
            每项按邮件计数。打开率分母为适用追踪的已发邮件，打开信号来自请求，也可能由邮件代理或扫描器产生。
          </p>
          {data.items.length ? (
            <div className="mail-return-results" aria-label="逐封发信">
              {data.items.map((row) => (
                <article key={row.id} className="mail-return-item">
                  <button
                    type="button"
                    aria-expanded={opened === row.id}
                    onClick={() => {
                      const next = new URLSearchParams(params);
                      if (opened === row.id) next.delete('message');
                      else next.set('message', row.id);
                      setParams(next);
                    }}
                  >
                    <strong>{row.subject || '（无主题）'}</strong>
                    <span>
                      {row.sender} → {row.recipient}
                    </span>
                    <span>
                      {kinds[row.kind]} · {trackingState(row)}
                      {row.replyCount ? ' · 有回复' : ''}
                      {row.bounced ? ' · 有退信' : ''}
                    </span>
                    <time dateTime={row.sentAt}>{formatBeijingTime(row.sentAt)}</time>
                  </button>
                  {opened === row.id && (
                    <MailReturnDetail
                      key={row.id}
                      lookup={new URLSearchParams({
                        id: row.id,
                        mailboxId: row.mailboxId,
                      }).toString()}
                      showOriginal
                    />
                  )}
                </article>
              ))}
            </div>
          ) : (
            <p role="status">该查询范围暂无已发邮件。</p>
          )}
          {data.total > data.pageSize && (
            <nav className="mail-return-actions" aria-label="回流记录分页">
              <button
                className="btn secondary"
                disabled={data.page <= 1}
                onClick={() => update({ page: String(data.page - 1) })}
              >
                上一页
              </button>
              <span>
                第 {data.page} 页，共 {data.total} 封
              </span>
              <button
                className="btn secondary"
                disabled={data.page * data.pageSize >= data.total}
                onClick={() => update({ page: String(data.page + 1) })}
              >
                下一页
              </button>
            </nav>
          )}
          <details className="mail-return-trend">
            <summary>发送与回流趋势</summary>
            <div className="mail-return-actions">
              <button
                className="btn secondary"
                aria-pressed={period === 'daily'}
                onClick={() => setPeriod('daily')}
              >
                按日
              </button>
              <button
                className="btn secondary"
                aria-pressed={period === 'monthly'}
                onClick={() => setPeriod('monthly')}
              >
                按月
              </button>
            </div>
            <div className="table-wrap">
              <table>
                <caption>{period === 'daily' ? '按日' : '按月'}统计（北京时间）</caption>
                <thead>
                  <tr>
                    <th>发送期间</th>
                    {Object.values(metrics).map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                    <th>打开率</th>
                  </tr>
                </thead>
                <tbody>
                  {data[period].map((row) => (
                    <tr key={row.key}>
                      <th scope="row">{row.key}</th>
                      {Object.keys(metrics).map((key) => (
                        <td key={key}>{row[key as keyof typeof metrics]}</td>
                      ))}
                      <td>{percent(row.openRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
