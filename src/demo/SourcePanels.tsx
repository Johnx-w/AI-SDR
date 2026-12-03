import { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Globe2, Ship, Store, BookOpen, Layers, ChevronRight, History } from 'lucide-react';
import { PageHeading } from '../components/PageHeading';
import { DirectoryImport } from './DirectoryImport';
import {
  labels,
  queryCustoms,
  readStore,
  type Source,
  type Config,
  type Query,
  type Entry,
} from './sourceModel';
import { statusLabels, useCustomsConnection } from './customsConnection';
import './sources.css';
const icons = { web: Globe2, customs: Ship, fair: Store, directory: BookOpen };
function Customs({
  settingsState,
  config,
  update,
  country,
  products,
}: {
  settingsState: object;
  config: Config;
  update: (v: Config) => void;
  country: string;
  products: string[];
}) {
  const connection = useCustomsConnection();
  const ready = connection?.status === 'connected';
  const q = config.query;
  const patch = (p: Partial<Config['query']>) => update({ ...config, query: { ...q, ...p } });
  const [res, setRes] = useState<Entry[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [attempt, retry] = useState(0);
  const productKey = JSON.stringify(products);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    setLoading(true);
    setError('');
    const timer = setTimeout(() => {
      const request: Query = {
        ...q,
        country,
        products: JSON.parse(productKey),
        page: 1,
        pageSize: 50,
      };
      void queryCustoms(request)
        .then((r) => {
          if (alive) setRes(r.rows);
        })
        .catch((e) => {
          if (alive) setError(e.message);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, country, productKey, attempt, ready]);
  return (
    <section className="src-sub">
      <h3>
        <Ship size={16} />
        海关查询
      </h3>
      <div className="customs-status">
        <span>{connection ? statusLabels[connection.status] : '未配置海关连接'}</span>
        <Link className="btn secondary" to="/settings?tab=customs" state={settingsState}>
          {ready ? '管理海关连接' : '配置海关连接'}
        </Link>
      </div>
      <div className="src-segments">
        {(['product', 'exporter'] as const).map((m) => (
          <button
            type="button"
            key={m}
            aria-pressed={q.mode === m}
            onClick={() => {
              if (q.mode !== m) patch({ mode: m, term: '' });
            }}
          >
            {m === 'product' ? '按产品查' : '按出口商查'}
          </button>
        ))}
      </div>
      <div className="src-fields">
        <label>
          {q.mode === 'product' ? '货品关键词' : '出口商名称'}
          <input value={q.term} onChange={(e) => patch({ term: e.target.value })} />
        </label>
        <label>
          起始日期
          <input type="date" value={q.start} onChange={(e) => patch({ start: e.target.value })} />
        </label>
        <label>
          结束日期
          <input type="date" value={q.end} onChange={(e) => patch({ end: e.target.value })} />
        </label>
      </div>
      {!ready ? (
        <p>连接测试通过后即可查询提单。</p>
      ) : loading ? (
        <p role="status">正在查询提单…</p>
      ) : error ? (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={() => retry((a) => a + 1)}>
            重试
          </button>
        </p>
      ) : res.length ? (
        <details>
          <summary>匹配 {res.length} 条提单 · 查看收货公司</summary>
          {res.map((e) => (
            <p key={e.record}>
              {e.name} · {e.product} · {e.date}
            </p>
          ))}
        </details>
      ) : (
        <p>没有匹配的提单，可调整货品、出口商、国家或日期。</p>
      )}
    </section>
  );
}
export function SourceOptions({
  settingsState,
  config,
  update,
  country,
  products,
  pending,
  onCustomsConnectionChange,
}: {
  config: Config;
  update: (v: Config) => void;
  country: string;
  products: string[];
  settingsState: object;
  onCustomsConnectionChange: (connected: boolean) => void;
  pending: (s: Source, b: boolean) => void;
}) {
  const connected = useCustomsConnection()?.status === 'connected';
  useEffect(() => onCustomsConnectionChange(connected), [connected, onCustomsConnectionChange]);
  return (
    <section className="panel acq-config-section src-box">
      <header>
        <span className="acq-step-number">
          <Layers size={18} />
        </span>
        <div>
          <h2>获客来源</h2>
          <p>可多选，结果合并至同一份客户名单</p>
        </div>
      </header>
      <div className="src-options">
        {(Object.keys(labels) as Source[]).map((s) => {
          const Icon = icons[s],
            checked = config.sources.includes(s);
          return (
            <label key={s} className={checked ? 'selected' : ''}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() => {
                  pending(s, false);
                  update({
                    ...config,
                    sources: checked
                      ? config.sources.filter((v) => v !== s)
                      : [...config.sources, s],
                  });
                }}
              />
              <Icon size={16} />
              {labels[s]}
            </label>
          );
        })}
      </div>
      {config.sources.includes('customs') && (
        <Customs {...{ config, update, country, products, settingsState }} />
      )}
      {(['fair', 'directory'] as const)
        .filter((s) => config.sources.includes(s))
        .map((s) => (
          <DirectoryImport
            key={s}
            source={s}
            entries={config[s]}
            onChange={(rows) => update({ ...config, [s]: rows })}
            onPending={(b) => pending(s, b)}
          />
        ))}
    </section>
  );
}
export function SourceResults() {
  const [params, setParams] = useSearchParams();
  const { runs } = readStore();
  const run = runs.find((r) => r.id === params.get('job')) || runs[0];
  const [filter, setFilter] = useState<Source | null>(null);
  useEffect(() => setFilter(null), [run?.id]);
  const fresh = run?.hits.filter((h) => h.state === '新增') || [];
  return (
    <>
      <PageHeading eyebrow="ACQUISITION" title="执行记录">
        <Link className="btn secondary" to="/automation">
          新建任务
        </Link>
      </PageHeading>
      {!run ? (
        <section className="panel src-sub">
          <h3>暂无执行记录</h3>
          <p>从新建任务选择来源并开始获客。</p>
        </section>
      ) : (
        <section className="panel src-results">
          <div className="src-runhead">
            <div>
              <h2>{run.title}</h2>
              <p>{new Date(run.time).toLocaleString('zh-CN')}</p>
            </div>
            {runs.length > 1 && (
              <label>
                执行批次
                <select
                  value={run.id}
                  onChange={(e) => setParams({ tab: 'runs', job: e.target.value })}
                >
                  {runs.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      第 {runs.length - i} 次 · {r.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="src-metrics">
            {[
              ['去重后新增客户', fresh.length],
              ['更新已有客户', run.hits.filter((h) => h.state === '更新').length],
              ['待核验', run.issues.filter((i) => i.pending).length],
              ['排除', run.issues.filter((i) => !i.pending).length],
            ].map(([name, n]) => (
              <div key={name}>
                <span>{name}</span>
                <strong>{n}</strong>
              </div>
            ))}
          </div>
          <h3>各渠道发现的新客户</h3>
          <p>同一新客户可归入多个渠道。点击渠道查看对应公司。</p>
          <div className="src-actions">
            {run.sources.map((s) => (
              <button
                type="button"
                key={s}
                className={'btn ' + (s === filter ? 'primary' : 'secondary')}
                aria-pressed={s === filter}
                onClick={() => setFilter(s === filter ? null : s)}
              >
                {labels[s]} · {fresh.filter((h) => h.sources.includes(s)).length}
              </button>
            ))}
          </div>
          <div className="src-listhead">
            <h3>{filter ? labels[filter] + '发现的新客户' : '去重客户名单'}</h3>
            {filter && <button onClick={() => setFilter(null)}>显示全部</button>}
          </div>
          {run.hits
            .filter((h) => !filter || (h.state === '新增' && h.sources.includes(filter)))
            .map((h) => (
              <Link className="src-company" key={h.id} to={'/leads?lead=' + h.id}>
                <div>
                  <strong>{h.name}</strong>
                  <div className="src-tags">
                    {h.sources.includes('customs') && (
                      <small className="src-priority">优先跟进</small>
                    )}
                    {h.sources.map((s) => (
                      <small key={s}>{labels[s]}</small>
                    ))}
                  </div>
                </div>
                <span>
                  {h.state}
                  <ChevronRight size={15} />
                </span>
              </Link>
            ))}
          {!run.hits.some((h) => !filter || (h.state === '新增' && h.sources.includes(filter))) && (
            <p>本次没有符合该条件的客户。</p>
          )}
          {!!run.issues.length && (
            <details className="src-issues">
              <summary>查看待核验与排除记录（{run.issues.length}）</summary>
              {run.issues.map((i, k) => (
                <p key={k}>
                  <strong>{i.name}</strong> · {labels[i.source]} · {i.reason}
                </p>
              ))}
            </details>
          )}
        </section>
      )}
    </>
  );
}
export function SourceEvidence({ id }: { id: string }) {
  const rows =
    readStore()
      .companies.find((c) => c.id === id)
      ?.entries.filter((e) => e.source !== 'web') || [];
  if (!rows.length) return null;
  return (
    <section className="src-evidence" aria-label="来源摘要">
      <h3>
        <History size={15} />
        来源摘要
      </h3>
      {(['customs', 'fair', 'directory'] as const).map((s) => {
        const list = rows
          .filter((e) => e.source === s)
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        if (!list.length) return null;
        const first = list[0];
        const count = new Set(list.map((e) => e.origin + ' ' + e.period)).size;
        return (
          <details key={s}>
            <summary>
              {s === 'customs'
                ? '最近进口 · ' + first.product.split(' · ')[0] + ' · ' + first.date
                : s === 'fair'
                  ? '参加过 ' + count + ' 场展会'
                  : '收录于 ' + count + ' 份行业名录'}{' '}
              <small>{list.length} 条记录</small>
            </summary>
            {list.map((r, i) => (
              <div className="src-record" key={i}>
                <strong>
                  {s === 'customs' ? '提单 · ' + r.record : r.origin + ' · ' + r.period}
                </strong>
                <p>
                  {s === 'customs'
                    ? '发货人 ' + r.exporter + ' → 收货人 ' + r.name + ' · ' + r.date
                    : r.name + ' · ' + r.role}
                </p>
                <p>
                  {r.product}
                  {r.file ? ' · ' + r.file : ''}
                </p>
              </div>
            ))}
          </details>
        );
      })}
    </section>
  );
}
