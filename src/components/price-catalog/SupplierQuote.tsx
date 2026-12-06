import { useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  materialsRequest,
  messageOf,
  sendJson,
  type QuoteMapping,
  type QuoteReviewChange,
  type QuoteRegion,
  type QuoteSource,
} from '../../services/materials';
import { UploadedQuote } from './UploadedQuote';
import { SupplierPictures } from './SupplierPictures';
import './supplier-quote.css';

const fields = {
  model: '完整型号',
  name: '品名',
  configuration: '配置',
  price: '单价',
  currency: '币种',
  unit: '计价单位',
  minimum: '起订量',
  conditions: '适用条件',
  photo: '配图',
};
const ranges = {
  headerStart: '表头起始行',
  headerEnd: '表头结束行',
  dataStart: '数据起始行',
  dataEnd: '数据结束行',
};
const columnLabel = (column: number): string =>
  (column > 26 ? columnLabel(Math.floor((column - 1) / 26)) : '') +
  String.fromCharCode(65 + ((column - 1) % 26));
type Sample = { cells: Record<string, string>; issues: string[] };
type MappingPreview = {
  token: string;
  samples: { before?: Sample; after?: Sample }[];
  affected: NonNullable<QuoteRegion['reviewEdits']>;
};
type Originals = {
  start: number;
  end: number;
  total: number;
  rows: { number: number; cells: (QuoteSource & { highlighted: boolean })[] }[];
};
const sourceRow = (ref: string) => Number(ref.match(/\d+$/u)?.[0] || 1);
export function OriginalRows({
  path,
  region,
  focus,
  name,
  onClose,
}: {
  path: string;
  region: { sheet: string; mapping: { headerStart: number } };
  focus: string[];
  name: string;
  onClose: () => void;
}) {
  const [start, setStart] = useState(
    focus[0] ? Math.min(...focus.map(sourceRow)) : region.mapping.headerStart,
  );
  const [data, setData] = useState<Originals>();
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.innerWidth < 1160) panel.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setError('');
    materialsRequest<Originals>(
      path +
        '/source-rows?' +
        new URLSearchParams({
          sheet: region.sheet,
          start: String(start),
          focus: focus.join(','),
        }),
      { signal: controller.signal },
    )
      .then((rows) => {
        if (!controller.signal.aborted) setData(rows);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(messageOf(reason));
      });
    return () => controller.abort();
  }, [path, region.sheet, start, focus]);
  return (
    <section className="supplier-panel" aria-label="工作表原文" ref={panel}>
      <header className="supplier-actions">
        <h3>{region.sheet} · 原表</h3>
        <button className="kb-text" onClick={onClose}>
          关闭原表
        </button>
      </header>
      <a className="kb-text" href={'/api/v1/materials' + path + '?download=1'}>
        下载原件 {name}
      </a>
      {focus.length > 0 && (
        <div className="supplier-actions" aria-label="原表定位">
          {focus.map((ref) => (
            <button key={ref} className="kb-text" onClick={() => setStart(sourceRow(ref))}>
              {ref}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <div className="supplier-original" tabIndex={0} aria-label="原表单元格">
            <table>
              <thead>
                <tr>
                  <th scope="col">行</th>
                  <th scope="col">原单元格</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.number}>
                    <th scope="row">{row.number}</th>
                    <td>
                      <div className="supplier-original-cells">
                        {row.cells.map((cell) => (
                          <span
                            className={cell.highlighted ? 'supplier-highlight' : undefined}
                            key={cell.ref}
                          >
                            <small>{cell.ref}</small>
                            {cell.text || '空白'}
                            {cell.formula && <small>={cell.formula}</small>}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="supplier-actions">
            <button
              className="kb-text"
              disabled={data.start <= 1}
              onClick={() => setStart(Math.max(start - 12, 1))}
            >
              上一组
            </button>
            <span>
              {data.start}–{data.end} / {data.total} 行
            </span>
            <button
              className="kb-text"
              disabled={data.end >= data.total}
              onClick={() => setStart(data.end + 1)}
            >
              下一组
            </button>
          </div>
        </>
      )}
    </section>
  );
}
function QuotePreviewSample({ sample }: { sample?: Sample }) {
  if (!sample) return <p>无对应报价</p>;
  return (
    <>
      <dl className="supplier-sample">
        {Object.entries(sample.cells).map(([field, value]) => (
          <div key={field}>
            <dt>{field}</dt>
            <dd>{value || '空白'}</dd>
          </div>
        ))}
      </dl>
      {sample.issues.length > 0 && <p>{sample.issues.join('；')}</p>}
    </>
  );
}
function SavedEdits({ edits }: { edits?: QuoteRegion['reviewEdits'] }) {
  if (!edits?.length) return null;
  return (
    <details>
      <summary>原校对待复核（{edits.length}）</summary>
      <ul>
        {edits.map((edit, index) => (
          <li key={index}>
            <strong>
              {edit.model} · {edit.field}
            </strong>
            ，{edit.sheet}!{edit.ref}，原值 {edit.original || '空白'}，校对值 {edit.value}
          </li>
        ))}
      </ul>
    </details>
  );
}
function MappingEditor({
  region,
  path,
  version,
  onConfirm,
  onClose,
}: {
  region: QuoteRegion;
  path: string;
  version: number;
  onConfirm: (action: () => Promise<unknown>) => Promise<boolean>;
  onClose: () => void;
}) {
  const [mapping, setMapping] = useState<QuoteMapping>(region.mapping);
  const [preview, setPreview] = useState<MappingPreview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = { version, region: region.id, mapping };
  function change(next: QuoteMapping) {
    setMapping(next);
    setPreview(undefined);
    setError('');
  }
  async function loadPreview() {
    setError('');
    setBusy(true);
    setPreview(undefined);
    try {
      setPreview(await sendJson<MappingPreview>(path + '/quote-mapping', 'POST', request));
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="supplier-panel" aria-label="区域列映射">
      <header className="supplier-actions">
        <h3>区域列映射</h3>
        <button className="kb-text" onClick={onClose}>
          收起映射
        </button>
      </header>
      <div className="supplier-form">
        {Object.entries(ranges).map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              min="1"
              max="20000"
              value={mapping[key as keyof typeof ranges] || ''}
              onChange={(e) => change({ ...mapping, [key]: Number(e.target.value) })}
              disabled={busy}
            />
          </label>
        ))}
      </div>
      <div className="supplier-form">
        {Object.entries(fields).map(([key, label]) => (
          <label key={key}>
            {label}
            <select
              value={mapping.fields[key] || 0}
              disabled={busy}
              onChange={(e) => {
                const fields = { ...mapping.fields };
                if (Number(e.target.value)) fields[key] = Number(e.target.value);
                else delete fields[key];
                change({ ...mapping, fields });
              }}
            >
              <option value={0}>未映射</option>
              {region.columns.map(({ column, label }) => (
                <option key={column} value={column}>
                  {columnLabel(column)} · {label || '原表列'}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="supplier-actions">
        <button className="kb-primary" disabled={busy} onClick={() => void loadPreview()}>
          {busy ? '正在处理…' : '预览改前改后'}
        </button>
        {preview && (
          <button
            className="kb-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                if (
                  await onConfirm(() =>
                    sendJson(path + '/quote-mapping', 'POST', { ...request, token: preview.token }),
                  )
                )
                  onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            确认此区域映射
          </button>
        )}
      </div>
      {preview && (
        <div aria-label="改前改后样例">
          {preview.affected.length > 0 && (
            <p role="status">{preview.affected.length} 处原校对需要复核。</p>
          )}
          {preview.samples.map((sample, i) => (
            <article className="supplier-diff" key={i}>
              <section>
                <h4>调整前</h4>
                <QuotePreviewSample sample={sample.before} />
              </section>
              <section>
                <h4>调整后</h4>
                <QuotePreviewSample sample={sample.after} />
              </section>
            </article>
          ))}
          {!preview.samples.length && <p>此映射范围内没有报价记录。</p>}
        </div>
      )}
    </section>
  );
}

export function SupplierQuote({
  regions,
  file,
  supplier,
  version,
  onConfirm,
  onReview,
  photosOnly,
  canReview,
  hasRevision,
  ...props
}: Omit<ComponentProps<typeof UploadedQuote>, 'region' | 'onSource' | 'version'> & {
  regions: QuoteRegion[];
  file: string;
  supplier?: string;
  version: number;
  onConfirm: (action: () => Promise<unknown>) => Promise<boolean>;
  onReview: (change: QuoteReviewChange) => Promise<boolean>;
  photosOnly: boolean;
  canReview: boolean;
  hasRevision?: boolean;
}) {
  const [selected, setSelected] = useState(regions[0].id);
  const [editing, setEditing] = useState(false);
  const [source, setSource] = useState<{ region: QuoteRegion; refs: string[] }>();
  const [reviewer, setReviewer] = useState('');
  const [reason, setReason] = useState('');
  function review(change: QuoteReviewChange) {
    return onReview(
      change.action === 'edit' || change.action === 'carry' ? change : { ...change, reason },
    );
  }
  const region = regions.find((candidate) => candidate.id === selected) || regions[0];
  const path = '/' + props.product + '/document/' + props.doc;
  const sheet = region.rowSheet || region.sheet;
  return (
    <section aria-label="供应商报价区域">
      {supplier && <p>供应商：{supplier}</p>}
      {canReview && (
        <div className="supplier-actions">
          <label>
            审核人
            <input
              value={reviewer}
              maxLength={100}
              disabled={!props.writable}
              onChange={(event) => setReviewer(event.target.value)}
            />
          </label>
          {hasRevision && (
            <label>
              确认原因（处理换版差异时必填）
              <input
                value={reason}
                maxLength={500}
                disabled={!props.writable}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          )}
        </div>
      )}
      <div className={'supplier-review-layout' + (source ? ' supplier-with-source' : '')}>
        <div className="supplier-workspace">
          {photosOnly ? (
            <SupplierPictures
              product={props.product}
              doc={props.doc}
              figures={props.figures}
              version={version}
              writable={props.writable}
              reviewer={reviewer}
              onChange={review}
              onSource={(picture) => {
                const origin =
                  regions.find((region) => region.sheet === picture.sheet) ||
                  regions.find((region) => picture.source.startsWith(region.sheet + '!'));
                if (origin)
                  setSource({
                    region: origin,
                    refs: [
                      ...(picture.range?.split(':') || []),
                      ...(picture.captionRef ? [picture.captionRef] : []),
                    ],
                  });
              }}
            />
          ) : (
            <>
              <div className="supplier-actions">
                <label>
                  报价区域
                  <select
                    value={region.id}
                    onChange={(e) => {
                      setSelected(e.target.value);
                      setEditing(false);
                      setSource(undefined);
                    }}
                  >
                    {regions.map((region) => (
                      <option key={region.id} value={region.id}>
                        {region.sheet} · {region.title || '区域 ' + region.index}
                        {region.status === 'confirmed' ? ' · 已确认' : ' · 待确认'}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="kb-text" onClick={() => setSource({ region, refs: [] })}>
                  查看原表
                </button>
                {props.writable && (
                  <button className="kb-text" onClick={() => setEditing(!editing)}>
                    {region.status === 'confirmed' ? '调整区域映射' : '确认区域映射'}
                  </button>
                )}
              </div>
              {region.historical && region.status !== 'confirmed' && (
                <p>已按同一供应商的已确认表头建议列映射。请预览后确认。</p>
              )}
              <SavedEdits edits={region.reviewEdits} />
              {editing && props.writable && (
                <MappingEditor
                  key={region.id + version}
                  region={region}
                  path={path}
                  version={version}
                  onConfirm={onConfirm}
                  onClose={() => setEditing(false)}
                />
              )}
              {region.status === 'unmapped' ? (
                <p>请从原表核对表头和单价列，再确认区域映射。</p>
              ) : (
                <UploadedQuote
                  key={region.id}
                  {...props}
                  region={region.id}
                  version={version}
                  figures={[]}
                  sheets={props.sheets.filter((candidate) => candidate.name === sheet)}
                  onSource={(refs) => setSource({ region, refs })}
                  reviewer={reviewer}
                  onReview={review}
                />
              )}
            </>
          )}
        </div>
        {source && (
          <OriginalRows
            key={source.region.id + source.refs.join(',')}
            path={path}
            name={file}
            region={source.region}
            focus={source.refs}
            onClose={() => setSource(undefined)}
          />
        )}
      </div>
    </section>
  );
}
