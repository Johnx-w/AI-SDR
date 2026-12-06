import { useEffect, useState } from 'react';
import { PhotoPreview } from '../WorkbookPhotos';
import {
  materialsRequest,
  messageOf,
  sourceUrl,
  type QuoteFigure,
  type QuotePictureUse,
  type QuoteReviewChange,
  type QuoteTarget,
} from '../../services/materials';

const uses: Record<QuotePictureUse, string> = {
  pending: '待核对',
  main: '主图',
  detail: '附图',
  shared: '共用图',
  reference: '仅供查看',
};
const title = (row: QuoteTarget) =>
  [row.model, row.configuration, row.sheet, row.number && '第 ' + row.number + ' 行']
    .filter(Boolean)
    .join(' · ');

export function SupplierPictures({
  product,
  doc,
  figures,
  version,
  writable,
  reviewer,
  onChange,
  onSource,
}: {
  product: string;
  doc: string;
  figures: QuoteFigure[];
  version: number;
  writable: boolean;
  reviewer: string;
  onChange: (change: QuoteReviewChange) => Promise<boolean>;
  onSource: (picture: QuoteFigure) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [purpose, setPurpose] = useState<QuotePictureUse>('pending');
  const [targets, setTargets] = useState<QuoteTarget[]>([]);
  const [allowAttachment, setAllowAttachment] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ rows: QuoteTarget[]; total: number; pageSize: number }>();
  const [error, setError] = useState('');
  const picture = figures.find((figure) => figure.reviewKey === selected);
  const hasTargets = purpose !== 'reference' && purpose !== 'pending';
  const shared = purpose === 'shared';
  useEffect(() => {
    if (!selected || !hasTargets) return;
    const controller = new AbortController();
    setResult(undefined);
    setError('');
    materialsRequest<NonNullable<typeof result>>(
      '/' +
        product +
        '/document/' +
        doc +
        '/quote-targets?' +
        new URLSearchParams({ q: query, page: String(page) }),
      { signal: controller.signal },
    )
      .then((value) => {
        if (!controller.signal.aborted) setResult(value);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(messageOf(reason));
      });
    return () => controller.abort();
  }, [product, doc, version, selected, hasTargets, query, page]);
  function open(figure: QuoteFigure) {
    setSelected(figure.reviewKey);
    setPurpose(figure.purpose || 'pending');
    setTargets(figure.bindings || []);
    setAllowAttachment(!!figure.allowAttachment);
    setQuery('');
    setPage(1);
  }
  function choose(row: QuoteTarget) {
    if (!shared) setTargets([row]);
    else
      setTargets((current) =>
        current.some(({ key }) => key === row.key)
          ? current.filter(({ key }) => key !== row.key)
          : [...current, row],
      );
  }
  if (!figures.length) return <p>原表没有配图。</p>;
  return (
    <div className="model-photos">
      {picture && (
        <form
          className="supplier-panel"
          aria-label="核对原表配图"
          onSubmit={async (event) => {
            event.preventDefault();
            const saved = await onChange({
              action: 'picture',
              key: selected!,
              purpose,
              reviewer,
              keys: hasTargets ? targets.map(({ key }) => key) : [],
              allowAttachment: hasTargets && allowAttachment,
            });
            if (saved) setSelected(undefined);
          }}
        >
          <div className="supplier-actions">
            <h3>核对原表配图</h3>
            <button type="button" className="kb-text" onClick={() => onSource(picture)}>
              查看原表位置
            </button>
          </div>
          <PhotoPreview
            url={sourceUrl(product, doc) + '/photos/' + picture.assetId}
            label={picture.label}
          />
          {picture.caption && <p>{picture.caption}</p>}
          <div className="supplier-actions">
            <label>
              配图用途
              <select
                value={purpose}
                onChange={(event) => {
                  const use = event.target.value as QuotePictureUse;
                  setPurpose(use);
                  if (use !== 'shared') setTargets((current) => current.slice(0, 1));
                }}
              >
                {Object.entries(uses)
                  .filter(
                    ([use]) =>
                      picture.suggestion !== 'reference' || ['pending', 'reference'].includes(use),
                  )
                  .map(([use, label]) => (
                    <option value={use} key={use}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
            {hasTargets && (
              <label>
                <input
                  type="checkbox"
                  checked={allowAttachment}
                  onChange={(event) => setAllowAttachment(event.target.checked)}
                />
                准许用作邮件附件
              </label>
            )}
          </div>
          {hasTargets && (
            <>
              <div className="supplier-actions">
                <label>
                  查找完整型号
                  <input
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setPage(1);
                    }}
                  />
                </label>
              </div>
              {targets.length > 0 && (
                <ul aria-label="已选适用款式">
                  {targets.map((row) => (
                    <li key={row.key}>
                      {title(row)}{' '}
                      <button
                        type="button"
                        className="kb-text"
                        onClick={() =>
                          setTargets((current) => current.filter(({ key }) => key !== row.key))
                        }
                      >
                        取消选择
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="supplier-picture-targets">
                {result?.rows.map((row) => (
                  <label key={row.key}>
                    <input
                      type={shared ? 'checkbox' : 'radio'}
                      name={shared ? undefined : 'photo-target'}
                      disabled={!row.ready}
                      checked={targets.some(({ key }) => key === row.key)}
                      onChange={() => choose(row)}
                    />
                    <span>
                      {title(row)}
                      {row.ready ? '' : ' · 型号或映射待确认'}
                    </span>
                  </label>
                ))}
              </div>
              {result && (
                <div className="workbook-controls">
                  <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    上一页
                  </button>
                  <span>
                    第 {page} 页 · {result.total} 条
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
            </>
          )}
          <div className="supplier-actions">
            <button
              className="kb-primary"
              disabled={!writable || !reviewer.trim() || (hasTargets && !targets.length)}
            >
              保存配图审核
            </button>
            <button type="button" className="kb-text" onClick={() => setSelected(undefined)}>
              取消
            </button>
          </div>
        </form>
      )}
      <div className="photo-models supplier-picture-list">
        {figures.map((figure) => (
          <article key={figure.reviewKey ?? figure.index}>
            <div className="photo-candidate">
              <PhotoPreview
                url={
                  sourceUrl(product, doc) +
                  (figure.assetId ? '/photos/' + figure.assetId : '/figure?index=' + figure.index)
                }
                label={figure.label}
              />
              <div className="supplier-picture-description">
                <strong>{uses[figure.purpose || 'pending']}</strong>
                {figure.caption && <span>{figure.caption}</span>}
                {!!figure.candidates?.length && figure.purpose === 'pending' && (
                  <span>建议核对 {figure.candidates.map(title).join('、')}</span>
                )}
                {figure.bindings?.map((row) => (
                  <span key={row.key}>{title(row)}</span>
                ))}
                {figure.allowAttachment && <span>准许用作邮件附件</span>}
                {figure.reviewer && <span>审核人 {figure.reviewer}</span>}
              </div>
              <button className="kb-text" onClick={() => onSource(figure)}>
                查看来源
              </button>
              {writable && figure.assetId && (
                <button className="kb-text" onClick={() => open(figure)}>
                  核对配图
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
