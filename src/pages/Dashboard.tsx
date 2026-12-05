import { mailFollowupsPath } from '../domain/outreach-page-paths.mjs';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Building2,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileCheck2,
  RefreshCw,
  Target,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge } from '../components/ui';
import type { OverviewPeriod } from '../domain/overview-rules.mjs';
import { overviewApi } from '../services/overview';
import type {
  OperationsMetric,
  OperationsOverview,
  OverviewData,
  OverviewSource,
} from '../services/overview';
import { POSITIVE_REQUEST_LABELS as requestTypeText } from '../domain/reply-classification.mjs';
import './Dashboard.css';

const countText = (value: number | null) => (value === null ? '—' : value.toLocaleString('zh-CN'));
const waitingText = (hours: number) =>
  hours >= 24 ? `${Math.floor(hours / 24)} 天 ${hours % 24} 小时` : `${hours} 小时`;
const isVisible = () => document.visibilityState !== 'hidden';
const dateText = (value?: string | null) =>
  value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '暂无记录';
const jobStates: Record<string, string> = {
  running: '运行中',
  stopping: '正在停止',
  paused: '执行结果待确认',
  completed: '已完成',
  partial: '部分完成',
};
const planStates: Record<string, string> = {
  enabled: '已启用',
  paused: '已暂停',
  closed: '已关闭',
  completed: '已结束',
};
const jobReasons: Record<string, string> = {
  target_reached: '已达到新增目标',
  research_limit: '已达到研究次数上限',
  search_limit: '已达到搜索次数上限',
  search_quota_exhausted: '搜索连接额度已用尽',
  time_limit: '已达到运行时间上限',
  exhausted: '当前条件下的候选已处理完',
  stopped: '本轮已停止，已入库客户保留',
  interrupted: '服务曾中断，继续前需核对',
  uncertain: '执行结果待确认，已暂停',
};

function SourceNotice({ source }: { source: OverviewSource }) {
  if (source.state === 'ready') return null;
  return (
    <p className="ov-source-notice" role="status">
      <CircleAlert size={14} aria-hidden="true" />
      <span>
        {source.state === 'stale'
          ? `保留最近数据 · 更新于 ${dateText(source.updatedAt)}`
          : '暂时无法读取此项数据'}
        {source.error && <small>{source.error}</small>}
      </span>
    </p>
  );
}

function PanelHeading({
  title,
  detail,
  to,
  link = '查看全部',
}: {
  title: string;
  detail?: string;
  to?: string;
  link?: string;
}) {
  return (
    <div className="ov-panel-heading">
      <div>
        <h2>{title}</h2>
        {detail && <p>{detail}</p>}
      </div>
      {to && (
        <Link className="ov-text-link" to={to}>
          {link} <ChevronRight size={14} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="ov-empty">
      <span className="ov-empty-mark" aria-hidden="true">
        ○
      </span>
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

function Metric({
  title,
  value,
  unit,
  detail,
  icon: Icon,
  to,
  source,
}: {
  title: string;
  value: number | null;
  unit: string;
  detail: string;
  icon: LucideIcon;
  to: string;
  source: OverviewSource;
}) {
  const content = (
    <>
      <div className="ov-metric-top">
        <span>{title}</span>
        <Icon size={19} aria-hidden="true" />
      </div>
      <div className="ov-metric-value">
        <strong>{countText(value)}</strong>
        <span>{unit}</span>
      </div>
      <div className="ov-metric-caption">
        <span>{value === null ? '未能读取' : detail}</span>
        {value !== null && <ArrowUpRight size={15} aria-hidden="true" />}
      </div>
      <SourceNotice source={source} />
    </>
  );
  return value === null ? (
    <div className="panel ov-metric">{content}</div>
  ) : (
    <Link
      className="panel ov-metric ov-clickable"
      to={to}
      aria-label={`${title} ${value} ${unit}，查看明细`}
    >
      {content}
    </Link>
  );
}

function CaptureTrend({ data }: { data: OverviewData }) {
  const known = data.trend.filter((item) => item.count !== null);
  if (!known.length)
    return (
      <EmptyState title="新增趋势暂不可用" detail="恢复读取后，将按已保存的实际收录记录显示。" />
    );
  const max = Math.max(1, ...known.map((item) => item.count || 0));
  const ceiling = Math.max(1, Math.ceil(max / 4) * 4);
  const left = 38,
    right = 620,
    bottom = 179,
    top = 30;
  const points = data.trend.map((item, i) => ({
    ...item,
    x:
      data.trend.length === 1
        ? (left + right) / 2
        : left + (i * (right - left)) / (data.trend.length - 1),
    y: item.count === null ? null : bottom - (item.count / ceiling) * (bottom - top),
  }));
  const path = points
    .map((item, i) =>
      item.y === null ? '' : `${i && points[i - 1].y !== null ? 'L' : 'M'}${item.x},${item.y}`,
    )
    .join(' ');
  const total = known.reduce((sum, item) => sum + (item.count || 0), 0);
  const every = Math.max(1, Math.ceil(data.trend.length / 7));
  return (
    <Link
      className="ov-chart-link"
      to={data.links.newCompanies}
      aria-label={`${data.range.label}已记录新增 ${total} 家，查看收录明细`}
    >
      <svg
        className="ov-chart"
        viewBox="0 0 640 218"
        role="img"
        aria-label={`${data.range.label}已记录新增企业趋势，共 ${total} 家`}
      >
        <title>{data.coverage.note}</title>
        {[0, 1, 2, 3, 4].map((tick) => {
          const value = (ceiling * tick) / 4;
          const y = bottom - ((bottom - top) * tick) / 4;
          return (
            <g key={tick}>
              <line x1={left} x2={right} y1={y} y2={y} className="ov-chart-grid" />
              <text x={left - 12} y={y + 4} textAnchor="end">
                {value % 1 === 0 ? value : ''}
              </text>
            </g>
          );
        })}
        {known.length === points.length && (
          <path
            d={`${path} L${points.at(-1)?.x},${bottom} L${points[0].x},${bottom} Z`}
            fill="var(--color-primary-soft)"
          />
        )}
        <path
          d={path}
          fill="none"
          stroke="var(--chart-1)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        {points.map((item, i) => (
          <g key={item.date}>
            {item.y !== null && (
              <circle
                cx={item.x}
                cy={item.y}
                r={data.trend.length > 10 ? 2.7 : 4}
                fill="var(--chart-1)"
              >
                <title>{`${item.date}：已记录新增 ${item.count} 家`}</title>
              </circle>
            )}
            {(i % every === 0 || i === points.length - 1) && (
              <text x={item.x} y="205" textAnchor="middle">
                {item.date.slice(5).replace('-', '/')}
              </text>
            )}
            {points.length <= 7 && item.y !== null && (
              <text x={item.x} y={item.y - 11} textAnchor="middle" className="ov-chart-value">
                {item.count}
              </text>
            )}
          </g>
        ))}
      </svg>
    </Link>
  );
}

const actionLabels: Record<keyof OperationsOverview['actions'], string> = {
  incoming: '待处理来信',
  sendExceptions: '发送异常待核实',
  documentApproval: '待审批单据',
  documentImport: '导入待校对',
  documentOcr: 'OCR 待校对',
};
const resultsLabels: Record<keyof OperationsOverview['results'], [string, string]> = {
  newCustomers: ['新增客户', '家'],
  acquisition: ['获客执行', '轮'],
  mail: ['外部客户发信', '封'],
  quotes: ['新增报价', '份'],
  exportedDocuments: ['正式导出单据', '份'],
};
const mailLabels = {
  tracked: '适用追踪',
  opened: '打开信号',
  clicked: '点击信号',
  replied: '收到回复',
  bounced: '收到退信',
} as const;
const periodTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'medium',
  hour12: false,
});
function OperationItem({
  metric,
  label,
  unit,
}: {
  metric: OperationsMetric;
  label: string;
  unit: string;
}) {
  const value = metric.count === null ? '—' : countText(metric.count) + ' ' + unit;
  const body = (
    <>
      <span>
        <strong>{label}</strong>
        {metric.note && <small>{metric.note}</small>}
      </span>
      <b>{value}</b>
      {metric.to && <ChevronRight size={16} aria-hidden="true" />}
    </>
  );
  return metric.to ? (
    <Link className="ov-operation-item ov-clickable" to={metric.to}>
      {body}
    </Link>
  ) : (
    <div className="ov-operation-item">{body}</div>
  );
}
function CurrentActions({ actions }: { actions: OperationsOverview['actions'] }) {
  return (
    <section className="panel ov-operations" aria-label="今日待处理">
      <PanelHeading title="今日待处理" detail="含仍待处理的历史事项" />
      <div className="ov-operation-list">
        {Object.entries(actionLabels).map(([key, label]) => (
          <OperationItem
            key={key}
            label={label}
            metric={actions[key as keyof typeof actionLabels]}
            unit="项"
          />
        ))}
      </div>
    </section>
  );
}
function TeamResults({ data, children }: { data: OverviewData; children: ReactNode }) {
  const operations = data.operations;
  return (
    <section className="panel ov-operations" aria-label="团队成果">
      <div className="ov-results-header">
        <PanelHeading
          title="团队成果"
          detail={
            data.range.label +
            ' · ' +
            periodTime.format(new Date(data.range.start)) +
            ' 至 ' +
            periodTime.format(new Date(data.range.end)) +
            ' · 北京时间（截止时间不计入）'
          }
        />
        {children}
      </div>
      {operations && (
        <>
          <div className="ov-operation-list">
            {Object.entries(resultsLabels).map(([key, [label, unit]]) => (
              <OperationItem
                key={key}
                label={label}
                metric={operations.results[key as keyof typeof resultsLabels]}
                unit={unit}
              />
            ))}
          </div>
          {operations.mailTotals && operations.results.mail.to && (
            <nav className="ov-mail-outcomes" aria-label="邮件回流结果">
              {Object.entries(mailLabels).map(([key, label]) => (
                <Link
                  key={key}
                  className="ov-clickable"
                  to={operations.results.mail.to + '&signal=' + key}
                >
                  <span>{label}</span>
                  <b>{operations.mailTotals?.[key as keyof typeof mailLabels]}</b>
                </Link>
              ))}
            </nav>
          )}
        </>
      )}
    </section>
  );
}

export function Dashboard() {
  const [period, setPeriod] = useState<OverviewPeriod>('7d');
  const [dataByPeriod, setDataByPeriod] = useState<Partial<Record<OverviewPeriod, OverviewData>>>(
    {},
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const positivePage = useRef(1);
  const turnPage = useRef<(page: number) => void>(() => {});
  const [revision, setRevision] = useState(0);
  const cache = useRef<Partial<Record<OverviewPeriod, OverviewData>>>({});
  const data = dataByPeriod[period];
  const latestOperations = Object.values(dataByPeriod).reduce<OverviewData | undefined>(
    (latest, entry) => (!latest || entry.asOf > latest.asOf ? entry : latest),
    undefined,
  )?.operations;
  useEffect(() => {
    let alive = true,
      pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    setError('');
    setPageError('');
    let refreshDue = false;
    const load = async (page?: number) => {
      if (!alive || !isVisible()) return;
      if (pending) {
        if (page === undefined) refreshDue = true;
        return;
      }
      if (page === undefined && timer) clearTimeout(timer);
      pending = true;
      controller = new AbortController();
      setRefreshing(true);
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
        const previous = cache.current[period];
        if (page !== undefined && previous) {
          const replies = await overviewApi.positiveReplies(page, previous.scope, signal);
          if (!alive || controller.signal.aborted) return;
          positivePage.current = replies.positiveReplyPage;
          const result = { ...previous, ...replies };
          cache.current[period] = result;
          setDataByPeriod((current) => ({ ...current, [period]: result }));
          setPageError('');
          return;
        }
        const result = await overviewApi.get(period, signal, undefined, positivePage.current);
        if (!alive || controller.signal.aborted) return;
        if (result.range.period !== period) throw new Error('返回的统计期间不一致，请重新读取');
        if (result.sources.business.state === 'ready')
          positivePage.current = result.positiveReplyPage;
        const keepPage =
          result.sources.business.state !== 'ready' &&
          previous?.scope === result.scope &&
          previous.positiveReplyPage === positivePage.current &&
          previous.positiveReplyPageSize !== null;
        const updated = keepPage
          ? {
              ...result,
              positiveReplies: previous.positiveReplies,
              positiveReplyTotal: previous.positiveReplyTotal,
              positiveReplyPage: previous.positiveReplyPage,
              positiveReplyPageSize: previous.positiveReplyPageSize,
            }
          : result;
        cache.current[period] = updated;
        setDataByPeriod((current) => ({ ...current, [period]: updated }));
        setError('');
        setPageError(keepPage ? '积极回复暂时无法更新' : '');
      } catch (cause) {
        if (alive && !controller.signal.aborted)
          (page === undefined ? setError : setPageError)(
            cause instanceof DOMException && cause.name === 'TimeoutError'
              ? '读取超时，请稍后重试'
              : cause instanceof TypeError
                ? '无法连接业务服务，请检查服务是否运行'
                : cause instanceof Error
                  ? cause.message
                  : '运营总览读取失败，请稍后重试',
          );
      } finally {
        pending = false;
        if (alive) {
          setRefreshing(false);
          if (refreshDue) {
            refreshDue = false;
            void load();
          } else if (page === undefined && isVisible()) {
            const running = cache.current[period]?.jobs.some((job) =>
              ['running', 'stopping'].includes(job.status),
            );
            timer = setTimeout(() => void load(), running ? 5000 : 30000);
          }
        }
      }
    };
    const visible = () => {
      if (timer) clearTimeout(timer);
      if (isVisible()) void load();
    };
    turnPage.current = load;
    void load();
    document.addEventListener('visibilitychange', visible);
    return () => {
      alive = false;
      controller?.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [period, revision]);

  const periodPicker = (
    <label className="ov-period-picker">
      <CalendarDays size={16} aria-hidden="true" />
      <span className="ov-sr-only">成果统计期间</span>
      <select
        aria-label="成果统计期间"
        value={period}
        onChange={(event) => setPeriod(event.target.value as OverviewPeriod)}
      >
        <option value="today">今日</option>
        <option value="7d">近 7 天</option>
        <option value="30d">近 30 天</option>
      </select>
    </label>
  );
  const header = (
    <header className="page-heading">
      <h1>运营总览</h1>
      <div className="heading-actions">
        <button
          className="btn secondary"
          disabled={refreshing}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw size={15} className={refreshing ? 'ov-spin' : ''} aria-hidden="true" />
          {refreshing ? '读取中' : '刷新总览'}
        </button>
      </div>
    </header>
  );
  if (!data)
    return (
      <div className="ov-page">
        {header}
        {error ? (
          <div className="ov-error" role="alert">
            <CircleAlert size={19} aria-hidden="true" />
            <span>{error}。可点击“刷新总览”重试。</span>
          </div>
        ) : (
          <p className="ov-loading" role="status">
            正在读取业务数据…
          </p>
        )}
        {latestOperations && <CurrentActions actions={latestOperations.actions} />}
        {latestOperations && (
          <section className="panel ov-operations" aria-label="团队成果">
            <div className="ov-results-header">
              <PanelHeading title="团队成果" />
              {periodPicker}
            </div>
          </section>
        )}
        <div className="ov-metrics ov-skeleton" aria-hidden="true">
          {[0, 1].map((key) => (
            <div className="panel" key={key}>
              <i />
              <b />
              <i />
            </div>
          ))}
        </div>
      </div>
    );

  const work = [
    {
      key: 'overdue' as const,
      title: '逾期待跟进',
      detail: '已超过计划时间，先核对下一步',
      icon: Clock3,
      className: 'overdue',
    },
    {
      key: 'today' as const,
      title: '今日待跟进',
      detail: '今天尚未到时的待执行行动',
      icon: CalendarDays,
      className: 'today',
    },
  ];
  const anySourceFailure =
    Object.values(data.sources).some((source) => source.state !== 'ready') ||
    Object.values(data.operations?.actions || {}).some(
      (metric) => metric.state === 'unavailable',
    ) ||
    Object.values(data.operations?.results || {}).some((metric) => metric.state === 'unavailable');
  return (
    <div className="ov-page">
      {header}
      <div className="ov-meta">
        <span>
          <span className={`ov-dot ${anySourceFailure || error ? 'warning' : ''}`} />
          {error ? '更新失败，保留上次读取结果' : anySourceFailure ? '部分数据需要核对' : '已更新'}
        </span>
        <span>截至 {dateText(data.asOf)} · 北京时间</span>
      </div>
      {error && (
        <div className="ov-error" role="alert">
          <CircleAlert size={18} aria-hidden="true" />
          <span>
            {error}。以下保留 {dateText(data.asOf)} 的结果。
          </span>
        </div>
      )}
      {data.operations && <CurrentActions actions={data.operations.actions} />}
      <TeamResults data={data}>{periodPicker}</TeamResults>
      <div className="ov-main-grid">
        <div className="ov-customer-stack">
          <section className="panel ov-replies-panel">
            <PanelHeading
              title="待处理客户回复"
              detail={
                data.positiveReplyPageSize === null
                  ? '索要报价、目录或约见'
                  : `索要报价、目录或约见 · ${data.positiveReplyTotal} 条待处理`
              }
              to={mailFollowupsPath({ view: 'replies', businessKind: 'positive' })}
              link="打开回复队列"
            />
            <SourceNotice source={data.sources.business} />
            {data.positiveReplies.length ? (
              <div
                className="ov-priority-list ov-replies-list"
                role="region"
                aria-label="待处理客户回复列表"
                tabIndex={0}
              >
                {data.positiveReplies.map((reply) => (
                  <Link className="ov-priority-row ov-clickable" to={reply.to} key={reply.id}>
                    <div className="ov-priority-content">
                      <div className="ov-company-title">
                        <strong>{reply.customer}</strong>
                        <Badge>{requestTypeText[reply.requestType]}</Badge>
                      </div>
                      <p className="ov-priority-reason">{reply.subject || '（无主题）'}</p>
                      <span className="ov-customer-meta">
                        收到于 {dateText(reply.receivedAt)} · 已等待{' '}
                        {waitingText(reply.waitingHours)}
                      </span>
                    </div>
                    <ChevronRight size={16} aria-hidden="true" />
                  </Link>
                ))}
              </div>
            ) : data.sources.business.state === 'ready' ? (
              <EmptyState
                title="暂无未处理积极回复"
                detail="新的索价、索目录或约见会在这里形成待办。"
              />
            ) : null}
            {pageError && (
              <p className="ov-error" role="alert">
                {pageError}。保留当前页，可重试翻页。
              </p>
            )}
            {data.positiveReplyPageSize && data.positiveReplyTotal > data.positiveReplyPageSize && (
              <nav className="ov-reply-pages" aria-label="积极回复待办分页">
                <button
                  type="button"
                  className="btn secondary small"
                  disabled={refreshing || data.positiveReplyPage <= 1}
                  onClick={() => turnPage.current(data.positiveReplyPage - 1)}
                >
                  上一页
                </button>
                <span>
                  共 {data.positiveReplyTotal} 项，第 {data.positiveReplyPage}/
                  {Math.ceil(data.positiveReplyTotal / data.positiveReplyPageSize)} 页
                </span>
                <button
                  type="button"
                  className="btn secondary small"
                  disabled={
                    refreshing ||
                    data.positiveReplyPage * data.positiveReplyPageSize >= data.positiveReplyTotal
                  }
                  onClick={() => turnPage.current(data.positiveReplyPage + 1)}
                >
                  下一页
                </button>
              </nav>
            )}
          </section>
          <section className="panel ov-priority-panel">
            <PanelHeading
              title="客户开发进度"
              detail="按到期安排、进行中需求和待开发客户排序"
              to="/leads"
              link="客户库"
            />
            <SourceNotice source={data.sources.customers} />
            <SourceNotice source={data.sources.business} />
            {data.priority.length ? (
              <div className="ov-priority-list">
                {data.priority.map((customer) => (
                  <Link
                    className="ov-priority-row ov-clickable"
                    to={customer.to}
                    key={customer.customerId}
                  >
                    <div className="ov-priority-content">
                      <div className="ov-company-title">
                        <strong>{customer.name}</strong>
                        {customer.grade && <Badge>{customer.grade} 级</Badge>}
                      </div>
                      <p className="ov-priority-reason">{customer.reason}</p>
                      <span className="ov-customer-meta">
                        {[
                          customer.market,
                          customer.owner && `负责人 ${customer.owner}`,
                          customer.dueAt && `计划 ${dateText(customer.dueAt)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                    <span className="ov-next-action">
                      {customer.action || '查看客户'}
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                title={
                  data.sources.business.state === 'unavailable' ||
                  data.sources.customers.state === 'unavailable'
                    ? '优先客户暂未完整读取'
                    : '暂无需要优先处理的客户'
                }
                detail="有到期任务、待安排的明确需求或高评级待开发客户时，将在这里列出。"
              />
            )}
          </section>
        </div>
        <div className="ov-side-stack">
          <div className="ov-metrics">
            <Metric
              title="客户库企业"
              value={data.metrics.companies}
              unit="家"
              detail="查看客户库"
              icon={Building2}
              to={data.links.companies}
              source={data.sources.customers}
            />
          </div>

          <section className="panel ov-jobs-panel">
            <PanelHeading
              title="近期获客执行"
              detail="实际新增收录与本轮目标"
              to="/automation?tab=runs"
            />
            <SourceNotice source={data.sources.acquisition} />
            {data.jobs.length ? (
              <div className="ov-job-list">
                {data.jobs.map((job) => (
                  <Link className="ov-job ov-clickable" to={job.to} key={job.id}>
                    <div className="ov-job-heading">
                      <span className="ov-job-symbol">
                        <Target size={18} aria-hidden="true" />
                      </span>
                      <strong>{job.title}</strong>
                      <Badge
                        tone={
                          job.status === 'completed'
                            ? 'green'
                            : job.status === 'paused' || job.status === 'partial'
                              ? 'amber'
                              : 'neutral'
                        }
                      >
                        {jobStates[job.status] || '查看状态'}
                      </Badge>
                    </div>
                    <div className="ov-job-count">
                      <span>
                        新增收录 <b>{job.inserted}</b> / {job.target} 家
                      </span>
                      <small>
                        更新 {job.updated} · 待核对 {job.pending}
                      </small>
                    </div>
                    <progress
                      aria-label={`${job.title}新增收录进度`}
                      max={Math.max(1, job.target)}
                      value={Math.max(0, Math.min(job.inserted, job.target))}
                    />
                    <p className="ov-job-reason">
                      {jobReasons[job.reason] ||
                        (job.reason && !/^[a-z_]+$/.test(job.reason)
                          ? job.reason
                          : job.status === 'running'
                            ? '正在执行，点击查看当前步骤'
                            : '查看本轮执行明细')}
                      <ChevronRight size={13} aria-hidden="true" />
                    </p>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                title={
                  data.sources.acquisition.state === 'unavailable'
                    ? '获客执行暂不可用'
                    : '暂无获客执行'
                }
                detail="新建获客任务后，可在这里查看实际进度。"
              />
            )}
          </section>
          <section className="panel ov-plans-panel">
            <PanelHeading title="定时获客计划" to="/automation?tab=schedules" link="管理计划" />
            <SourceNotice source={data.sources.acquisition} />
            {data.schedules.length ? (
              <div className="ov-plan-list">
                {data.schedules.map((plan) => (
                  <Link className="ov-plan ov-clickable" to={plan.to} key={plan.id}>
                    <CalendarDays size={17} aria-hidden="true" />
                    <div>
                      <strong>{plan.name}</strong>
                      <small>
                        {plan.nextRunAt ? `下次 ${dateText(plan.nextRunAt)}` : '暂无下一次执行时间'}
                      </small>
                    </div>
                    <Badge>{planStates[plan.status] || '查看状态'}</Badge>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="ov-quiet-empty">
                {data.sources.acquisition.state === 'unavailable'
                  ? '计划暂时无法读取'
                  : '暂无定时计划，可在获客任务中配置。'}
              </p>
            )}
          </section>
        </div>
      </div>
      <section className="panel ov-trend-panel">
        <PanelHeading
          title="获客入库趋势"
          detail={`${data.range.label} · 按实际收录时间统计`}
          to={data.links.newCompanies}
          link="收录明细"
        />
        <SourceNotice source={data.sources.acquisition} />
        <CaptureTrend data={data} />
        <p className="ov-coverage">
          <CircleAlert size={13} aria-hidden="true" />
          {data.coverage.note}
        </p>
      </section>
      <section className="panel ov-health-panel">
        <PanelHeading title="运营支持" detail="资料审核和数据读取状态" />
        <div className="ov-support-grid">
          <Link to={data.products.to} className="ov-product-reminder ov-clickable">
            <FileCheck2 size={21} aria-hidden="true" />
            <div>
              <strong>
                待审核产品资料 <b>{countText(data.products.draft)}</b>
              </strong>
              <small>未审核草稿及修改后需重新审核的资料</small>
              {data.products.syncIssues !== null && data.products.syncIssues > 0 && (
                <small>另有 {data.products.syncIssues} 份资料同步待核对</small>
              )}
            </div>
            <ChevronRight size={17} aria-hidden="true" />
          </Link>
          <div className="ov-source-list">
            {(
              Object.entries(data.sources) as [keyof OverviewData['sources'], OverviewSource][]
            ).map(([key, source]) => (
              <div key={key}>
                <span className={`ov-dot ${source.state !== 'ready' ? 'warning' : ''}`} />
                <strong>
                  {
                    {
                      customers: '企业档案',
                      business: '需求与跟进',
                      acquisition: '获客执行',
                      products: '产品资料',
                    }[key]
                  }
                </strong>
                <span>
                  {source.state === 'ready'
                    ? '已读取'
                    : source.state === 'stale'
                      ? '数据待更新'
                      : '读取失败'}
                </span>
                <small>{dateText(source.updatedAt)}</small>
              </div>
            ))}
          </div>
        </div>
        <SourceNotice source={data.sources.products} />
      </section>
      <details className="panel ov-todo-panel">
        <summary>
          自动追信队列 <span>{countText(data.metrics.dueTasks)} 项到期</span>
        </summary>
        <SourceNotice source={data.sources.business} />
        <div className="ov-todo-grid">
          {work.map((item) => {
            const value = data.work[item.key];
            const content = (
              <>
                <span className={`ov-todo-icon ${item.className}`}>
                  <item.icon size={21} aria-hidden="true" />
                </span>
                <div className="ov-todo-copy">
                  <strong>{item.title}</strong>
                  <small>{value === null ? '未能读取，稍后重试' : item.detail}</small>
                </div>
                <b>{countText(value)}</b>
                {value !== null && <ChevronRight size={16} aria-hidden="true" />}
              </>
            );
            return value === null ? (
              <div className={`ov-todo ${item.className}`} key={item.key}>
                {content}
              </div>
            ) : (
              <Link
                className={`ov-todo ov-clickable ${item.className}`}
                key={item.key}
                to={data.links[item.key]}
                aria-label={`${item.title} ${value} 项，查看明细`}
              >
                {content}
              </Link>
            );
          })}
        </div>
      </details>
    </div>
  );
}
