import { useEffect, useState } from 'react';
import {
  materialsRequest,
  messageOf,
  sourceUrl,
  type QuoteFigure,
  type Correction,
  type QuoteRevisionEntry,
  type QuoteRevisionRow,
  type QuoteReviewChange,
  type QuoteRevisionStatus,
  type StoredDocument,
} from '../../services/materials';
import { OriginalRows } from './SupplierQuote';
import './supplier-quote.css';

const statuses: Record<QuoteRevisionEntry['kind'], string> = {
  carry: '可沿用',
  mapping: '待确认新版区域映射',
  changed: '待核对报价',
  ambiguous: '待核对型号和条件',
  picture: '待核对配图',
  unknown: '待核实新版是否包含此条目',
  missing: '新版未找到',
};
const isRow = (entry: QuoteRevisionRow | QuoteFigure): entry is QuoteRevisionRow =>
  'values' in entry;
const names = (entry: QuoteRevisionRow | QuoteFigure) =>
  isRow(entry)
    ? [entry.model, entry.configuration].filter(Boolean).join(' · ')
    : entry.bindings
        ?.map(({ model, configuration }) => [model, configuration].filter(Boolean).join(' '))
        .join('、') || entry.label;

function Values({ row, raw }: { row: QuoteRevisionRow; raw: boolean }) {
  return (
    <dl>
      {row.values
        .filter((cell) => (raw ? cell.raw || cell.candidate : cell.value))
        .map((cell) => (
          <div key={cell.field}>
            <dt>{cell.field}</dt>
            <dd>{raw ? cell.raw || cell.candidate : cell.value}</dd>
          </div>
        ))}
    </dl>
  );
}

export function SupplierRevision({
  product,
  version,
  document,
  status,
  writable,
  onReview,
  onRetry,
  onPictures,
}: {
  product: string;
  version: number;
  document: StoredDocument;
  status: QuoteRevisionStatus;
  writable: boolean;
  onReview: (change: QuoteReviewChange) => Promise<boolean>;
  onRetry: () => void;
  onPictures: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{
    total: number;
    pageSize: number;
    entries: QuoteRevisionEntry[];
    rechecks: (Correction & {
      model: string;
      field: string;
      file: string;
      version: number;
      newRef?: string;
      newValue?: string;
    })[];
  }>();
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [reason, setReason] = useState('');
  const [source, setSource] = useState<{
    document: string;
    file: string;
    sheet: string;
    refs: string[];
  }>();

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError('');
    materialsRequest<NonNullable<typeof result>>(
      '/' +
        product +
        '/document/' +
        document.id +
        '/quote-revision?' +
        new URLSearchParams({ revision: String(version), q: query, page: String(page) }),
      { signal: controller.signal },
    )
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(messageOf(error));
      });
    return () => controller.abort();
  }, [open, product, document.id, version, page, query]);

  function sourceFor(
    file: { documentId: string; file: string },
    value: QuoteRevisionRow | QuoteFigure,
  ) {
    if (!value.sheet) return;
    const refs = isRow(value)
      ? [
          ...new Set(
            value.values
              .flatMap(({ sourceRef, originalRef }) => [sourceRef, originalRef])
              .filter(Boolean),
          ),
        ]
      : [...(value.range?.split(':') || []), ...(value.captionRef ? [value.captionRef] : [])];
    setSource({ document: file.documentId, file: file.file, sheet: value.sheet, refs });
  }

  function evidence(
    file: { documentId: string; file: string },
    value: QuoteRevisionRow | QuoteFigure,
  ) {
    return (
      <>
        {!isRow(value) && value.assetId && (
          <img
            className="supplier-revision-image"
            src={sourceUrl(product, file.documentId) + '/photos/' + value.assetId}
            alt={value.label}
          />
        )}
        {!isRow(value) && value.caption && <p>{value.caption}</p>}
        <button type="button" className="kb-text" onClick={() => sourceFor(file, value)}>
          查看{file.file}原表
        </button>{' '}
        <a className="kb-text" href={sourceUrl(product, file.documentId) + '?download=1'}>
          下载原件
        </a>
      </>
    );
  }
  const action = (change: QuoteReviewChange) => {
    void onReview(change);
  };
  const visibleCarry =
    result?.entries.filter(({ kind, decision }) => kind === 'carry' && !decision) || [];
  const byRegion = new Map<string, QuoteRevisionEntry[]>();
  for (const entry of visibleCarry) {
    const candidate = entry.candidates[0];
    const region = candidate && isRow(candidate) ? candidate.regionId : '';
    byRegion.set(region, [...(byRegion.get(region) || []), entry]);
  }
  const current = { documentId: document.id, file: document.name };

  return (
    <section className="supplier-panel supplier-revision" aria-label="报价换版">
      {status.phase !== 'ready' && (
        <div className="supplier-actions">
          <p role="status">
            {status.phase === 'failed'
              ? status.message || '原件解析失败。'
              : '新版原件已保存，等待解析。'}{' '}
            旧版已审核且无冲突的条目仍可使用。
          </p>
          {writable && (
            <button type="button" className="kb-secondary" onClick={onRetry}>
              重试新版解析
            </button>
          )}
        </div>
      )}
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          换版对照
          {status.unresolved + status.recheckCount
            ? ' · ' + (status.unresolved + status.recheckCount) + ' 项待核对'
            : ''}
        </summary>
        {open && (
          <>
            <div className="supplier-actions">
              <label>
                按型号筛选对照
                <input
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
              {writable && status.phase === 'ready' && (
                <>
                  <label>
                    换版审核人
                    <input
                      value={reviewer}
                      maxLength={100}
                      onChange={(event) => setReviewer(event.target.value)}
                    />
                  </label>
                  <label>
                    换版确认原因
                    <input
                      value={reason}
                      maxLength={500}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            {!result && !error && <p role="status">正在读取换版对照…</p>}
            {result && !result.entries.length && !result.rechecks.length && (
              <p>没有与此条件对应的上一版审核记录。</p>
            )}
            {result?.rechecks.map((edit) => (
              <details key={edit.version + edit.sheet + edit.ref} className="supplier-panel">
                <summary>
                  {edit.model} · {edit.field}原校对待复核
                </summary>
                <dl>
                  <div>
                    <dt>先前识别</dt>
                    <dd>
                      {edit.candidate} · {edit.ref}
                    </dd>
                  </div>
                  <div>
                    <dt>先前人工值</dt>
                    <dd>{edit.value}</dd>
                  </div>
                  <div>
                    <dt>重新解析后</dt>
                    <dd>
                      {edit.newValue || '待确认'} {edit.newRef}
                    </dd>
                  </div>
                </dl>
                <a className="kb-text" href={sourceUrl(product, edit.documentId) + '?download=1'}>
                  下载原件 {edit.file}
                </a>
              </details>
            ))}
            {writable &&
              status.phase === 'ready' &&
              [...byRegion]
                .filter(([, entries]) => entries.length > 1)
                .map(([region, entries]) => (
                  <button
                    type="button"
                    key={region}
                    className="kb-secondary"
                    disabled={!reviewer.trim()}
                    onClick={() =>
                      action({ action: 'carry', keys: entries.map(({ id }) => id), reviewer })
                    }
                  >
                    沿用本页{region ? '同区域' : '已核归属'}的 {entries.length} 项
                  </button>
                ))}
            {result?.entries.map((entry) => (
              <details className="supplier-panel supplier-difference" key={entry.id}>
                <summary>
                  {names(entry.old.value)} ·{' '}
                  {entry.decision?.choice === 'history'
                    ? '仅历史'
                    : entry.decision
                      ? '已确认'
                      : statuses[entry.kind]}{' '}
                  · {entry.old.effective ? '旧条目可引用' : '旧条目已停止引用'}
                </summary>
                {!entry.decision && entry.reason && <p>{entry.reason}</p>}
                <div className="supplier-revision-sources">
                  <section>
                    <h4>旧表原值 · {entry.old.file}</h4>
                    {isRow(entry.old.value) && <Values row={entry.old.value} raw />}
                    {evidence(entry.old, entry.old.value)}
                    {isRow(entry.old.value) && (
                      <>
                        <h4>旧人工审核值</h4>
                        <Values row={entry.old.value} raw={false} />
                      </>
                    )}
                  </section>
                  {entry.candidates.map((candidate) => (
                    <section key={isRow(candidate) ? candidate.key : candidate.reviewKey}>
                      <h4>
                        {isRow(candidate) ? '新版原值' : '新版候选图'} · {document.name}
                      </h4>
                      <p>{names(candidate)}</p>
                      {isRow(candidate) && <Values row={candidate} raw />}
                      {evidence(current, candidate)}
                      {isRow(candidate) && candidate.issues.length > 0 && (
                        <p>{candidate.issues.join('、')}</p>
                      )}
                      {writable &&
                        !entry.decision &&
                        status.phase === 'ready' &&
                        isRow(candidate) &&
                        entry.kind !== 'carry' &&
                        candidate.mappingStatus === 'confirmed' &&
                        !candidate.issues.length && (
                          <button
                            type="button"
                            className="kb-secondary"
                            disabled={!reviewer.trim() || !reason.trim()}
                            onClick={() =>
                              action({ action: 'approve', keys: [candidate.key], reviewer, reason })
                            }
                          >
                            确认新版报价
                          </button>
                        )}
                    </section>
                  ))}
                </div>
                {entry.candidateCount > entry.candidates.length && (
                  <p>其余候选可在新版图文清单核对。</p>
                )}
                {entry.decisions?.map((decision) => (
                  <section key={decision.at + decision.choice}>
                    <h4>审核记录</h4>
                    <p>
                      {decision.reviewer} · {new Date(decision.at).toLocaleString()} ·{' '}
                      {decision.reason}
                    </p>
                    {decision.selected && isRow(decision.selected) && (
                      <Values row={decision.selected} raw={false} />
                    )}
                    {decision.selected && evidence(current, decision.selected)}
                  </section>
                ))}
                {writable && !entry.decision && status.phase === 'ready' && (
                  <div className="supplier-actions">
                    {entry.kind === 'carry' && (
                      <button
                        type="button"
                        className="kb-primary"
                        disabled={!reviewer.trim()}
                        onClick={() => action({ action: 'carry', keys: [entry.id], reviewer })}
                      >
                        沿用上版审核
                      </button>
                    )}
                    {entry.type === 'picture' &&
                      entry.kind === 'picture' &&
                      entry.candidates.length > 0 && (
                        <button type="button" className="kb-secondary" onClick={onPictures}>
                          核对新版配图
                        </button>
                      )}
                    {entry.kind === 'missing' && status.complete && (
                      <button
                        type="button"
                        className="kb-secondary"
                        disabled={!reviewer.trim() || !reason.trim()}
                        onClick={() =>
                          action({ action: 'history', keys: [entry.id], reviewer, reason })
                        }
                      >
                        确认只保留历史
                      </button>
                    )}
                  </div>
                )}
              </details>
            ))}
            {result && result.total > result.pageSize && (
              <div className="supplier-actions">
                <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  上一页
                </button>
                <span>
                  第 {page} 页 · {result.total} 项
                </span>
                <button
                  type="button"
                  disabled={page * result.pageSize >= result.total}
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </button>
              </div>
            )}
            {source && (
              <OriginalRows
                key={source.document + source.sheet + source.refs.join(',')}
                path={'/' + product + '/document/' + source.document}
                region={{ sheet: source.sheet, mapping: { headerStart: 1 } }}
                focus={source.refs}
                name={source.file}
                onClose={() => setSource(undefined)}
              />
            )}
          </>
        )}
      </details>
    </section>
  );
}
