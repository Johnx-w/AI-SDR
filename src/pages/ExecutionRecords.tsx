import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { acquisitionApi } from '../services/acquisition';
import type {
  ExecutionRecord,
  ExecutionRecordGroup,
  ExecutionRecordPages,
  ExecutionRecordsPage,
} from '../services/acquisition';
import { formatBeijingTime } from '../domain/date-time.mjs';
import { overviewApi } from '../services/overview';
import type { OverviewData } from '../services/overview';
import type { OverviewPeriod } from '../domain/overview-rules.mjs';
import { BatchProgress } from '../components/BatchProgress';
import { Badge, Empty } from '../components/ui';
import { countryFor, WORLDWIDE_COUNTRY, WORLDWIDE_LABEL } from '../domain/country-catalog';
import {
  ALL_PRODUCTS_LABEL,
  environmentPreferenceLabels,
  isAllProductScope,
} from '../domain/acquisition-products.mjs';
import './ExecutionRecords.css';

const states: Record<string, string> = {
  running: '运行中',
  stopping: '正在停止',
  paused: '执行结果待确认',
  completed: '已完成',
  partial: '部分完成',
};
const recordGroups = [
  { id: 'running', title: '正在进行', empty: '暂无正在进行的任务' },
  { id: 'paused', title: '已暂停', empty: '暂无已暂停的任务' },
  { id: 'history', title: '历史记录', empty: '暂无历史记录' },
] as const;
const executionTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});

export function ExecutionRecords({ selectedId }: { selectedId?: string }) {
  const [params] = useSearchParams();
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  return params.get('view') === 'captures' ? (
    <CapturedCompanies />
  ) : (
    <AcquisitionExecutionList
      key={[selectedId, from, to].join('/')}
      selectedId={selectedId}
      from={from}
      to={to}
    />
  );
}

function CapturedCompanies() {
  const [params] = useSearchParams();
  const period: OverviewPeriod = ['today', '7d', '30d'].includes(params.get('period') || '')
    ? (params.get('period') as OverviewPeriod)
    : '7d';
  const requestedAt = params.get('asOf');
  const asOf = requestedAt && Number.isFinite(Date.parse(requestedAt)) ? requestedAt : undefined;
  const key = `${period}/${asOf || ''}`;
  const [result, setResult] = useState<{ key: string; data: OverviewData } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const data = result?.key === key ? result.data : null;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void overviewApi
      .get(period, controller.signal, asOf)
      .then((snapshot) => {
        if (controller.signal.aborted) return;
        if (snapshot.sources.acquisition.state === 'unavailable')
          throw new Error(snapshot.sources.acquisition.error || '新增收录记录暂时无法读取');
        setResult({ key, data: snapshot });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : '新增收录记录读取失败');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [key, period, asOf, revision]);
  const dateText = (value: string) =>
    new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  return (
    <section className="panel acq-captures">
      <div className="acq-list-toolbar">
        <div>
          <h2>实际新增企业明细</h2>
          <p className="muted">
            {data
              ? `${data.range.label} · ${dateText(data.range.start)} 至 ${dateText(data.range.end)}（北京时间）`
              : '正在核对统计范围'}
          </p>
        </div>
        <Link className="btn secondary" to="/automation?tab=runs">
          返回执行记录
        </Link>
        <button
          className="btn secondary"
          disabled={loading}
          onClick={() => setRevision((n) => n + 1)}
        >
          <RefreshCw size={15} />
          重新读取
        </button>
      </div>
      {error && (
        <p className="error-message" role="alert">
          {error}
          {data && '；以下保留上次成功读取的数据。'}
        </p>
      )}
      {loading && (
        <p className="muted" role="status">
          正在读取实际收录记录…
        </p>
      )}
      {data && (
        <>
          <p className="acq-capture-note">
            共 {data.metrics.newCompanies} 家 · 人工补录{' '}
            {data.captures.filter(({ mode }) => mode === 'manual').length} 家 · {data.coverage.note}
            。 每家企业按实际收录记录计数，后续更新和重复发现不计新增。
          </p>
          {data.sources.acquisition.state === 'stale' && (
            <p className="error-message" role="status">
              {data.sources.acquisition.error || '当前显示上次保存的新增记录，请稍后重新核对。'}
            </p>
          )}
          {data.captures.length ? (
            <div className="table-scroll">
              <table className="acq-capture-table">
                <thead>
                  <tr>
                    <th>企业</th>
                    <th>实际收录时间（北京时间）</th>
                    <th>来源执行</th>
                  </tr>
                </thead>
                <tbody>
                  {data.captures.map((capture) => (
                    <tr key={capture.customerId}>
                      <td>
                        {capture.available ? (
                          <Link to={`/leads?lead=${encodeURIComponent(capture.customerId)}`}>
                            {capture.name}
                          </Link>
                        ) : (
                          <strong>{capture.name}</strong>
                        )}
                        <small>{capture.domain}</small>
                        {!capture.available && (
                          <small>
                            {capture.available === null ||
                            data.sources.customers.state === 'unavailable'
                              ? '客户档案暂时无法核对，历史收录记录保留'
                              : '当前读取的客户库中未找到该档案，历史收录记录保留'}
                          </small>
                        )}
                      </td>
                      <td>
                        <time dateTime={capture.capturedAt}>{dateText(capture.capturedAt)}</time>
                      </td>
                      <td>
                        {capture.mode && (
                          <small>{capture.mode === 'manual' ? '人工补录' : '自动获客'}</small>
                        )}
                        {capture.jobId ? (
                          <Link
                            className="text-link"
                            to={`/automation?tab=runs&job=${encodeURIComponent(capture.jobId)}`}
                          >
                            查看来源执行
                          </Link>
                        ) : (
                          '未记录来源执行'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            !loading && (
              <Empty
                title="该期间没有已记录新增"
                detail="此处仅统计实际新增收录记录，未记录的历史不补为零。"
              />
            )
          )}
        </>
      )}
    </section>
  );
}

function AcquisitionExecutionList({
  selectedId = '',
  from,
  to,
}: {
  selectedId?: string;
  from: string;
  to: string;
}) {
  const scrollTarget = useRef(selectedId ? 'acquisition-record-' + selectedId : '');
  const [records, setRecords] = useState<ExecutionRecordsPage | null>(null);
  const [query, setQuery] = useState<{ pages: ExecutionRecordPages; job: string }>({
    pages: {},
    job: selectedId,
  });
  const [expanded, setExpanded] = useState(selectedId);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [controlError, setControlError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    setLoading(true);
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const data = await acquisitionApi.executionRecords(
          query.pages,
          query.job,
          controller.signal,
          { from, to },
        );
        if (controller.signal.aborted) return;
        setRecords(data);
        setError(query.job && !data.selectedFound ? '指定执行记录不存在。' : '');
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : '执行记录读取失败');
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [query, revision, from, to]);

  useEffect(() => {
    if (!records || !scrollTarget.current) return;
    const target = document.getElementById(scrollTarget.current);
    if (target) {
      target.scrollIntoView({
        block: scrollTarget.current.startsWith('acq-records-title-') ? 'start' : 'nearest',
      });
      scrollTarget.current = '';
    }
  }, [records]);

  function visiblePages(): ExecutionRecordPages {
    return {
      running: records?.groups.running.page,
      paused: records?.groups.paused.page,
      history: records?.groups.history.page,
    };
  }

  function changePage(group: ExecutionRecordGroup, page: number) {
    scrollTarget.current = 'acq-records-title-' + group;
    setQuery({ pages: { ...visiblePages(), [group]: page }, job: '' });
  }

  async function control(job: ExecutionRecord, action: 'stop' | 'resume' | 'pause' | 'delete') {
    setBusy(job.id);
    setControlError('');
    try {
      await acquisitionApi.controlJob(job.id, action, job.sourceControlRevision ?? 0);
      scrollTarget.current = 'acquisition-record-' + job.id;
      setQuery({ pages: visiblePages(), job: job.id });
    } catch (cause) {
      setControlError(cause instanceof Error ? cause.message : '执行操作失败');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="acq-executions">
      <header className="acq-records-toolbar">
        <div>
          <h1>执行记录</h1>
          <p className="muted">执行时间统一显示为北京时间</p>
        </div>
        <button className="btn secondary" onClick={() => setRevision((n) => n + 1)}>
          <RefreshCw size={15} /> 刷新
        </button>
      </header>
      {from && to && (
        <p className="muted">
          按执行记录创建时间 · {formatBeijingTime(from)} 至 {formatBeijingTime(to)}
          （截止时间不计入） <Link to="/automation?tab=runs">全部执行记录</Link>
        </p>
      )}
      {(error || controlError) && (
        <p className="error-message" role="alert">
          {controlError || error}
        </p>
      )}
      {!records && loading && (
        <p className="muted" role="status">
          正在读取执行记录…
        </p>
      )}
      {records &&
        recordGroups.map(({ id, title, empty }) => {
          const { items, total, page } = records.groups[id];
          const pages = Math.max(1, Math.ceil(total / records.pageSize));
          return (
            <section
              className="panel acq-records-group"
              id={'acq-records-' + id}
              aria-labelledby={'acq-records-title-' + id}
              aria-busy={loading}
              key={id}
            >
              <header className="acq-records-group-head">
                <h2 id={'acq-records-title-' + id}>
                  <span className="acq-records-dot" data-group={id} />
                  {title}
                </h2>
                <span className="acq-records-count">{total} 条</span>
              </header>
              {items.length > 0 ? (
                <>
                  <div className="acq-records-columns" aria-hidden="true">
                    <span>获客范围</span>
                    <span>执行时间</span>
                    <span>新增收录</span>
                    <span>状态</span>
                  </div>
                  {items.map((job) => (
                    <ExecutionRecordRow
                      key={job.id}
                      job={job}
                      open={expanded === job.id}
                      toggle={() => setExpanded(expanded === job.id ? '' : job.id)}
                      busy={busy === job.id || loading}
                      control={(action) => void control(job, action)}
                    />
                  ))}
                  {pages > 1 && (
                    <nav className="acq-records-pagination" aria-label={title + '分页'}>
                      <span>
                        第 {(page - 1) * records.pageSize + 1}–
                        {(page - 1) * records.pageSize + items.length} 条，共 {total} 条
                      </span>
                      <div>
                        <button
                          className="btn secondary"
                          aria-label="上一页"
                          disabled={loading || Boolean(busy) || page === 1}
                          onClick={() => changePage(id, page - 1)}
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <span role="status">
                          第 {page} / {pages} 页
                        </span>
                        <button
                          className="btn secondary"
                          aria-label="下一页"
                          disabled={loading || Boolean(busy) || page === pages}
                          onClick={() => changePage(id, page + 1)}
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    </nav>
                  )}
                </>
              ) : (
                <p className="acq-records-empty">{empty}</p>
              )}
            </section>
          );
        })}
    </div>
  );
}

function ExecutionRecordRow({
  job,
  open,
  toggle,
  busy,
  control,
}: {
  job: ExecutionRecord;
  open: boolean;
  toggle: () => void;
  busy: boolean;
  control: (action: 'stop' | 'resume' | 'pause' | 'delete') => void;
}) {
  const { country, market_countries, region, products, product, environment_preference } =
    job.input;
  const createdAt = new Date(job.createdAt);
  const market =
    market_countries && market_countries.length > 1
      ? `${market_countries.length} 个国家或地区`
      : country === WORLDWIDE_COUNTRY
        ? WORLDWIDE_LABEL
        : countryFor(country)?.zh || country;
  const label = isAllProductScope(job.input)
    ? ALL_PRODUCTS_LABEL
    : products?.map(({ label }) => label).join('、') || product;
  const statusLabel = job.sourceDeletedAt
    ? '来源已删除'
    : job.status === 'paused' && job.manualPaused
      ? '已人工暂停'
      : states[job.status] || job.status;
  const tone = job.sourceDeletedAt
    ? 'neutral'
    : {
        running: 'blue',
        stopping: 'amber',
        paused: 'amber',
        completed: 'green',
        partial: 'neutral',
      }[job.status];
  const detailId = 'acquisition-detail-' + job.id;
  return (
    <div className="acq-execution-card" id={'acquisition-record-' + job.id}>
      <button
        type="button"
        className="acq-execution-heading"
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        onClick={toggle}
      >
        <span className="acq-record-market">
          <strong>{region ? market + ' · ' + region : market}</strong>
          <small>
            {label}
            {environment_preference &&
              environment_preference !== 'all' &&
              ' · ' + environmentPreferenceLabels[environment_preference]}
          </small>
        </span>
        <time dateTime={job.createdAt}>
          {Number.isNaN(createdAt.getTime()) ? '—' : executionTime.format(createdAt)}
        </time>
        <span className="acq-record-progress">
          <span>
            <span className="acq-record-progress-label">新增 </span>
            <strong>{job.inserted}</strong> / {job.target} 家
          </span>
          <progress value={job.inserted} max={job.target} aria-hidden="true" />
        </span>
        <span className="acq-record-state">
          <Badge tone={tone}>{statusLabel}</Badge>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <div className="acq-record-detail" id={detailId}>
          <BatchProgress job={job} busy={busy} control={control} />
        </div>
      )}
    </div>
  );
}
