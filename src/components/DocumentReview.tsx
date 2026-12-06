import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  type DocumentItemChange,
  type ModelParameter,
  type ReviewBlock,
  type ReviewEvidence,
  type ReviewImage,
  type StoredDocument,
} from '../services/materials';
import './DocumentReview.css';

type Entry =
  | { kind: 'parameter'; value: ModelParameter; confirmed: boolean }
  | { kind: 'image'; value: ReviewImage; confirmed: boolean };
const filters = ['待核对', '已确认', '未归属', '全部'] as const;
type Filter = (typeof filters)[number];

function entries<T extends { key: string }, K extends Entry['kind']>(
  kind: K,
  candidates: T[],
  confirmed: T[],
) {
  const saved = new Map(confirmed.map((entry) => [entry.key, entry]));
  return [
    ...candidates.map((entry) => ({
      kind,
      value: saved.get(entry.key) ?? entry,
      confirmed: saved.has(entry.key),
    })),
    ...confirmed
      .filter((entry) => !candidates.some((candidate) => candidate.key === entry.key))
      .map((value) => ({ kind, value, confirmed: true })),
  ];
}

export function DocumentReview({
  document,
  original,
  version,
  initialKey,
  editable,
  historical,
  confirmedParameters,
  confirmedImages,
  approvedBy,
  onSave,
  onAttach,
}: {
  document: StoredDocument;
  original: string;
  version: number;
  initialKey?: string;
  editable: boolean;
  historical?: boolean;
  approvedBy: string;
  confirmedParameters: ModelParameter[];
  confirmedImages: ReviewImage[];
  onSave: (change: DocumentItemChange, reviewer: string) => Promise<boolean>;
  onAttach?: (image: File) => void;
}) {
  const review = document.extraction?.review;
  const [filter, setFilter] = useState<Filter>(initialKey || historical ? '全部' : '待核对');
  const [selected, setSelected] = useState(initialKey ?? '');
  const [evidenceIndex, setEvidenceIndex] = useState<number>();
  const source = useRef<HTMLElement>(null);
  const list = useRef<HTMLElement>(null);
  const [reviewer, setReviewer] = useState(approvedBy);
  const [mark, setMark] = useState<number[]>();
  const all: Entry[] = [
    ...entries(
      'parameter',
      historical ? [] : (document.extraction?.parameters ?? []),
      confirmedParameters,
    ),
    ...entries('image', historical ? [] : (review?.images ?? []), confirmedImages),
  ];
  const visible = all.filter(({ confirmed, value }) => {
    if (filter === '已确认') return confirmed;
    if (filter === '未归属') return !value.item;
    if (filter === '待核对') return !confirmed;
    return true;
  });
  const groups = new Map<string, Entry[]>();
  for (const entry of visible) {
    const item = entry.value.item || '未归属';
    if (!groups.has(item)) groups.set(item, []);
    groups.get(item)?.push(entry);
  }
  const ordered = [...groups.values()].flat();
  const current = ordered.find((entry) => entry.value.key === selected) ?? ordered[0];
  const index = current ? ordered.indexOf(current) : -1;
  const evidence: ReviewEvidence[] = current
    ? (current.value.evidence ??
      (current.kind === 'parameter'
        ? [{ ref: current.value.ref, page: current.value.page, box: current.value.box }]
        : []))
    : [];
  const preferredIndex =
    current?.kind === 'parameter'
      ? evidence.findIndex(
          (position) => position.ref === current.value.ref && position.page === current.value.page,
        )
      : 0;
  const selectedEvidence = evidenceIndex ?? Math.max(0, preferredIndex);
  const position = evidence[selectedEvidence] ?? evidence[0];
  function focus(entry: Entry, seeSource = false) {
    setSelected(entry.value.key);
    setEvidenceIndex(undefined);
    if (seeSource && window.matchMedia('(max-width: 800px)').matches)
      source.current?.scrollIntoView({ block: 'start' });
  }
  async function save(form: FormData, remove = false) {
    if (!current) return;
    const approval = String(form.get('reviewer') || reviewer).trim();
    const change: DocumentItemChange = remove
      ? { documentId: document.id, key: current.value.key, remove: true }
      : {
          documentId: document.id,
          key: current.value.key,
          item: String(form.get('item') || ''),
          conditions: String(form.get('conditions') || ''),
          ...(current.kind === 'parameter'
            ? { field: String(form.get('field') || ''), value: String(form.get('value') || '') }
            : { allowAttachment: form.get('allowAttachment') === 'on' }),
        };
    if (await onSave(change, approval)) {
      setReviewer(approval);
      setSelected(
        filter === '全部'
          ? current.value.key
          : ((ordered[index + 1] ?? ordered[index - 1])?.value.key ?? ''),
      );
      setEvidenceIndex(undefined);
    }
  }
  if (!review) return null;

  return (
    <div className="material-document-review">
      <section className="material-document-items" ref={list} aria-label="分项审核">
        <h2>解析详情</h2>
        <div className="material-review-filters">
          <label>
            审核状态{' '}
            <select
              value={filter}
              aria-label="审核状态"
              onChange={(event) => {
                setFilter(event.target.value as Filter);
                setSelected('');
                setEvidenceIndex(undefined);
              }}
            >
              {filters.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <div className="material-review-step">
            <button
              type="button"
              disabled={index < 1}
              title="上一条"
              aria-label="上一条"
              onClick={() => focus(ordered[index - 1])}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              disabled={index < 0 || index >= ordered.length - 1}
              title="下一条"
              aria-label="下一条"
              onClick={() => focus(ordered[index + 1])}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        {ordered.length ? (
          <div className="material-review-results">
            {[...groups].map(([item, group]) => (
              <section key={item}>
                <h3>{item}</h3>
                {group.map((entry) => (
                  <button
                    key={entry.value.key}
                    type="button"
                    aria-pressed={current?.value.key === entry.value.key}
                    onClick={() => focus(entry, true)}
                  >
                    {entry.kind === 'parameter'
                      ? entry.value.field + ' · ' + entry.value.value
                      : review.format === 'image' && !entry.value.internalOnly
                        ? '完整原图'
                        : '配图'}
                    {entry.value.conditions && ' · ' + entry.value.conditions}
                    {entry.kind === 'image' && entry.confirmed && (
                      <small>{entry.value.allowAttachment ? '可外发主图' : '已确认归属'}</small>
                    )}
                    {filter === '全部' && entry.kind === 'parameter' && (
                      <small>
                        {entry.confirmed ? '已确认' : entry.value.item ? '待核对' : '未归属'}
                      </small>
                    )}
                  </button>
                ))}
              </section>
            ))}
          </div>
        ) : (
          <p className="kb-empty">没有符合条件的条目</p>
        )}
        {!!current && (
          <form
            key={current.value.key + version}
            className="material-review-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save(new FormData(event.currentTarget));
            }}
          >
            {current.value.issue && !current.confirmed && (
              <p className="kb-error">{current.value.issue}</p>
            )}
            {current.kind === 'parameter' &&
              current.value.originalValue !== undefined &&
              current.value.originalValue !== current.value.value && (
                <p>原始识别值 {current.value.originalValue}</p>
              )}
            <label>
              完整型号
              <input
                name="item"
                required
                maxLength={160}
                defaultValue={current.value.item}
                disabled={!editable}
              />
            </label>
            {current.kind === 'parameter' && (
              <>
                <label>
                  参数名
                  <input
                    name="field"
                    required
                    maxLength={160}
                    defaultValue={current.value.field}
                    disabled={!editable}
                  />
                </label>
                <label>
                  参数值与单位
                  <input
                    name="value"
                    required
                    maxLength={2000}
                    defaultValue={current.value.value}
                    disabled={!editable}
                  />
                </label>
              </>
            )}
            <label>
              适用条件
              <input
                name="conditions"
                maxLength={500}
                defaultValue={current.value.conditions}
                disabled={!editable}
              />
            </label>
            {current.kind === 'image' && !current.value.internalOnly && (
              <label className="material-review-permission">
                <input
                  name="allowAttachment"
                  type="checkbox"
                  defaultChecked={current.value.allowAttachment}
                  disabled={!editable}
                />
                可作为该型号的专用主图外发
              </label>
            )}
            {editable && (
              <>
                <label>
                  审核人
                  <input
                    name="reviewer"
                    required
                    maxLength={100}
                    defaultValue={reviewer}
                    onChange={(event) => setReviewer(event.target.value)}
                  />
                </label>
                <div className="material-review-actions">
                  <button className="kb-primary">
                    {current.confirmed ? '更新确认' : '保存并确认'}
                  </button>
                  {current.confirmed && (
                    <button
                      type="button"
                      onClick={(event) => {
                        if (event.currentTarget.form?.reportValidity())
                          void save(new FormData(event.currentTarget.form), true);
                      }}
                    >
                      撤销确认
                    </button>
                  )}
                </div>
              </>
            )}
            <button
              type="button"
              className="material-review-mobile"
              onClick={() => source.current?.scrollIntoView({ block: 'start' })}
            >
              <ArrowDown size={14} /> 查看原文
            </button>
          </form>
        )}
        {!!document.extraction?.warnings.length && (
          <details className="material-review-warnings">
            <summary>解析提示</summary>
            <ul>
              {document.extraction.warnings.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <section className="material-review-source" ref={source} aria-label="同版本原文">
        <header>
          <h2>原文对照</h2>
          <a
            href={
              original + (review.format === 'pdf' && position?.page ? '#page=' + position.page : '')
            }
            target="_blank"
            rel="noreferrer"
          >
            {document.name} · v{version}
          </a>
        </header>
        {review.format === 'image' && editable && (
          <div className="material-review-evidence">
            <button type="button" onClick={() => setMark(mark ? undefined : [])}>
              {mark ? '取消区域标注' : '标注原图区域'}
            </button>
            {mark && mark.length < 4 && <span>依次点选区域的两个对角</span>}
          </div>
        )}
        {evidence.length > 1 && (
          <div className="material-review-evidence" aria-label="此项的原文位置">
            {evidence.map((e, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={selectedEvidence === i}
                onClick={() => setEvidenceIndex(i)}
              >
                {e.ref}
              </button>
            ))}
          </div>
        )}
        {review.format === 'pdf' ? (
          <PdfReview
            original={original}
            position={position}
            pageCount={document.extraction?.pageCount ?? 1}
          />
        ) : review.format === 'image' ? (
          <div className="material-review-preview">
            <OriginalFrame
              src={original}
              alt={document.name}
              box={mark ? (mark.length === 4 ? mark : undefined) : position?.box}
              onPoint={
                mark &&
                ((x, y) => {
                  setMark(
                    mark.length !== 2
                      ? [x, y]
                      : [
                          Math.min(mark[0], x),
                          Math.min(mark[1], y),
                          Math.max(mark[0], x),
                          Math.max(mark[1], y),
                        ],
                  );
                })
              }
            />
          </div>
        ) : (
          <TextAndTableReview original={original} blocks={review.blocks} position={position} />
        )}
        {editable && mark && (
          <ImageRegionReview
            mark={mark}
            documentId={document.id}
            reviewer={reviewer}
            onSave={async (change, author) => {
              if (await onSave(change, author)) {
                setReviewer(author);
                setMark(undefined);
                setFilter('已确认');
              }
            }}
          />
        )}
        {review.format === 'markdown' && onAttach && editable && (
          <label>
            添加随附图片
            <input
              aria-label="添加随附图片"
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.gif"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) onAttach(file);
              }}
            />
          </label>
        )}
        <button
          type="button"
          className="material-review-mobile"
          onClick={() => list.current?.scrollIntoView({ block: 'start' })}
        >
          <ArrowUp size={14} /> 返回审核
        </button>
      </section>
    </div>
  );
}

function ImageRegionReview({
  mark,
  documentId,
  reviewer,
  onSave,
}: {
  mark: number[];
  documentId: string;
  reviewer: string;
  onSave: (change: DocumentItemChange, reviewer: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<'parameter' | 'image'>('parameter');
  return (
    <form
      className="material-review-form"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const value = (key: string) => String(form.get(key) ?? '');
        void onSave(
          {
            documentId,
            key: '',
            region: ['left', 'top', 'right', 'bottom'].map((key) => Number(value(key))),
            regionKind: kind,
            item: value('item'),
            field: value('field'),
            value: value('value'),
            conditions: value('conditions'),
          },
          value('reviewer'),
        );
      }}
    >
      <label>
        标注内容
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value === 'image' ? 'image' : 'parameter')}
        >
          <option value="parameter">型号参数</option>
          <option value="image">产品图区域</option>
        </select>
      </label>
      <details>
        <summary>区域坐标（千分比）</summary>
        {Object.entries({ left: '左', top: '上', right: '右', bottom: '下' }).map(
          ([key, label], i) => (
            <label key={key + mark.join(',')}>
              {label}
              <input name={key} type="number" min={0} max={1000} defaultValue={mark[i] ?? ''} />
            </label>
          ),
        )}
      </details>
      <label>
        完整型号
        <input name="item" maxLength={160} required />
      </label>
      {kind === 'parameter' && (
        <>
          <label>
            参数名
            <input name="field" maxLength={160} required />
          </label>
          <label>
            参数值与单位
            <input name="value" maxLength={2000} required />
          </label>
        </>
      )}
      <label>
        适用条件
        <input name="conditions" maxLength={500} />
      </label>
      <label>
        审核人
        <input name="reviewer" maxLength={100} required defaultValue={reviewer} />
      </label>
      <button className="kb-primary">确认标注</button>
    </form>
  );
}

function PdfReview({
  original,
  position,
  pageCount,
}: {
  original: string;
  position?: ReviewEvidence;
  pageCount: number;
}) {
  const locatedPage = position?.page ?? 1;
  const [manual, setManual] = useState<{ position?: ReviewEvidence; page: number }>();
  const page = manual?.position === position && manual ? manual.page : locatedPage;
  return (
    <div className="material-review-preview">
      <div className="material-review-evidence">
        <button
          type="button"
          aria-label="上一页"
          disabled={page <= 1}
          onClick={() => setManual({ position, page: page - 1 })}
        >
          <ChevronLeft size={16} />
        </button>
        <span>
          第 {page} / {pageCount} 页
        </span>
        <button
          type="button"
          aria-label="下一页"
          disabled={page >= pageCount}
          onClick={() => setManual({ position, page: page + 1 })}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <OriginalFrame
        key={page}
        src={original + '/pdf-page?page=' + page}
        alt={'PDF 原文第 ' + page + ' 页'}
        box={page === locatedPage ? position?.box : undefined}
      />
    </div>
  );
}

function OriginalFrame({
  src,
  alt,
  box,
  onPoint,
}: {
  src: string;
  alt: string;
  box?: number[];
  onPoint?: (x: number, y: number) => void;
}) {
  const [state, setState] = useState<'reading' | 'ready' | 'error'>('reading');
  return (
    <div className="material-review-image-frame">
      {state === 'reading' && <p role="status">正在打开原文…</p>}
      {state === 'error' && <p role="alert">预览失败，请打开原件核对。</p>}
      <img
        src={src}
        alt={alt}
        draggable={false}
        className={onPoint ? 'material-review-marking' : undefined}
        onLoad={() => setState('ready')}
        onError={() => setState('error')}
        onClick={
          onPoint &&
          ((event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            const coordinate = (value: number, start: number, length: number) =>
              Math.max(0, Math.min(1000, Math.round((1000 * (value - start)) / length)));
            onPoint(
              coordinate(event.clientX, rect.left, rect.width),
              coordinate(event.clientY, rect.top, rect.height),
            );
          })
        }
      />
      {state === 'ready' && box && (
        <span
          className="material-review-highlight"
          aria-label="原文标注区域"
          style={{
            left: box[0] / 10 + '%',
            top: box[1] / 10 + '%',
            width: (box[2] - box[0]) / 10 + '%',
            height: (box[3] - box[1]) / 10 + '%',
          }}
        />
      )}
    </div>
  );
}

function TextAndTableReview({
  original,
  blocks,
  position,
}: {
  original: string;
  blocks: ReviewBlock[];
  position?: ReviewEvidence;
}) {
  const target = useRef<HTMLElement | null>(null);
  function revealAnchor() {
    const anchor = target.current;
    const panel = anchor?.closest<HTMLElement>('.material-review-preview');
    if (anchor && panel)
      panel.scrollTop +=
        anchor.getBoundingClientRect().top - panel.getBoundingClientRect().top - 10;
  }
  useEffect(revealAnchor, [position?.ref]);
  const current = (ref: string) => ref === position?.ref;
  const renderPicture = (block: Extract<ReviewBlock, { kind: 'image' }>) => (
    <figure
      key={block.ref}
      data-located={current(block.ref)}
      ref={(node) => {
        if (current(block.ref)) target.current = node;
      }}
    >
      {block.imageKey ? (
        <OriginalFrame
          key={block.imageKey}
          alt={block.ref}
          src={original + '/review-image?key=' + block.imageKey}
          box={current(block.ref) ? position?.box : undefined}
        />
      ) : (
        <p>{block.issue || '此插图无法预览，请打开原件核对。'}</p>
      )}
      {block.caption && <figcaption>{block.caption}</figcaption>}
    </figure>
  );
  const sections: ReviewBlock[][] = [];
  for (const block of blocks) {
    const tableRef = 'tableRef' in block && block.tableRef;
    const last = sections.at(-1)?.[0];
    if (tableRef && last && 'tableRef' in last && last.tableRef === tableRef)
      sections.at(-1)?.push(block);
    else sections.push([block]);
  }
  return (
    <div className="material-review-preview material-review-word" onLoadCapture={revealAnchor}>
      {sections.map(([block, ...following]) => {
        if (block.kind === 'text')
          return (
            <p
              key={block.ref}
              className={block.heading ? 'material-review-heading' : undefined}
              data-located={current(block.ref)}
              ref={(node) => {
                if (current(block.ref)) target.current = node;
              }}
            >
              {block.text || '\u00a0'}
            </p>
          );
        const table = [block, ...following];
        const row = table.find((item) => item.kind === 'row');
        if (!row) return block.kind === 'image' && renderPicture(block);
        const pics = new Map<string, Extract<ReviewBlock, { kind: 'image' }>[]>();
        for (const part of table)
          if (part.kind === 'image') {
            const k = part.tableRow + ':' + part.tableColumn;
            if (!pics.has(k)) pics.set(k, []);
            pics.get(k)?.push(part);
          }
        function cellPictures(row: number, col: number) {
          return pics.get(row + ':' + (col + 1))?.map(renderPicture);
        }
        return (
          <table key={block.ref}>
            <thead>
              <tr>
                {row.headers.map((header, i) => (
                  <th key={i} scope="col">
                    {header}
                    {cellPictures(1, i)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.map((part) =>
                part.kind === 'row' ? (
                  <tr
                    key={part.ref}
                    data-located={current(part.ref)}
                    ref={(node) => {
                      if (current(part.ref)) target.current = node;
                    }}
                  >
                    {part.row.map((value, i) => {
                      const ref = part.ref + ' · 第 ' + (i + 1) + ' 列';
                      return (
                        <td
                          key={i}
                          data-located={current(ref)}
                          ref={(node) => {
                            if (current(ref)) target.current = node;
                          }}
                        >
                          {value}
                          {cellPictures(part.tableRow, i)}
                        </td>
                      );
                    })}
                  </tr>
                ) : null,
              )}
            </tbody>
          </table>
        );
      })}
      {!sections.length && <p>请打开原件核对。</p>}
    </div>
  );
}
