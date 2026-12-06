import { useState } from 'react';
import type { MailMaterialEvidence, MailMaterialReview } from '../services/mailConversations';
import { OriginalRows } from './price-catalog/SupplierQuote';
import { sourceUrl } from '../services/materials';

export interface ReplySource {
  file: string;
  key?: string;
  set?: string;
  item?: string;
  field?: string;
  conditions?: string;
  origin?: string;
  quote?: string;
  box?: number[];
  upstream?: { documentId: string; file: string; page: number };
  productId?: string;
  documentId?: string;
  sheet?: string;
  ref: string;
  value: string;
  version: number;
}
export function parameterLocation(s: ReplySource) {
  return s.key && s.productId
    ? '/materials?' +
        new URLSearchParams({ id: s.productId, revision: String(s.version), parameter: s.key })
    : '';
}
export function ParameterCitation({ source: s }: { source: ReplySource }) {
  if (!s.key) return null;
  const base = s.productId && s.documentId ? sourceUrl(s.productId, s.documentId) : '';
  return (
    <>
      <br />
      {[s.item, s.field, s.conditions].filter(Boolean).join(' · ')}
      {s.quote && <small> · 原文「{s.quote}」</small>}
      {s.box && base && (
        <a
          href={base + '/region?' + new URLSearchParams({ key: s.key, set: s.set || '' })}
          target="_blank"
          rel="noreferrer"
        >
          查看原图标注
        </a>
      )}
      {s.origin && (
        <>
          <br />
          {s.upstream && s.productId ? (
            <a
              href={sourceUrl(s.productId, s.upstream.documentId) + '#page=' + s.upstream.page}
              target="_blank"
              rel="noreferrer"
            >
              {s.origin}
            </a>
          ) : (
            s.origin
          )}
        </>
      )}
    </>
  );
}
export function ReplySources({ sources, reason }: { sources: ReplySource[]; reason?: string }) {
  if (!sources.length) return reason ? <p className="mail-source-reason">{reason}</p> : null;
  return (
    <details className="mail-conversation-source">
      <summary>查看回复依据 · {sources.length}</summary>
      {reason && <p>{reason}</p>}
      {sources.map((s, i) => {
        const label = s.file + ' · v' + s.version + ' · ' + (s.sheet ? s.sheet + '!' : '') + s.ref;
        const page = /\.pdf$/iu.test(s.file) && /^第 (\d+) 页/u.exec(s.ref)?.[1];
        const target =
          parameterLocation(s) ||
          (s.productId && s.documentId
            ? sourceUrl(encodeURIComponent(s.productId), encodeURIComponent(s.documentId)) +
              (page ? '#page=' + page : '')
            : '');
        return (
          <p key={i}>
            {target ? (
              <a href={target} target="_blank" rel="noreferrer">
                {label}
              </a>
            ) : (
              label
            )}
            <br />
            {s.value}
            <ParameterCitation source={s} />
          </p>
        );
      })}
    </details>
  );
}

const materialKinds = { quote: '报价', picture: '配图', video: '视频原片', fact: '资料事实' };
const materialStates = { used: '已采用', candidate: '候选', blocked: '待核对', stale: '需复核' };

function EvidenceItem({
  item,
  onSource,
  onChoose,
  disabled,
}: {
  item: MailMaterialEvidence;
  onSource: (item: MailMaterialEvidence) => void;
  onChoose?: (id: string) => void;
  disabled?: boolean;
}) {
  const { file, version, productId, documentId } = item;
  const original = productId && documentId ? sourceUrl(productId, documentId) : '';
  const label = [item.model, item.configuration].filter(Boolean).join(' ');
  return (
    <article className="mail-material-evidence">
      <strong>
        {materialKinds[item.kind]} · {materialStates[item.status]}
        {label && ' · ' + label}
      </strong>
      {item.reason && <p>{item.reason}</p>}
      {file && (
        <p>
          {item.supplier && item.supplier + ' · '}
          {file} · v{version}
          {item.sheet && ' · ' + item.sheet}
          {item.ref && ' · ' + item.ref}
        </p>
      )}
      {!!item.conflictRefs?.length && <p>需核对的原表位置 {item.conflictRefs.join('、')}</p>}
      {!!item.fields?.length && (
        <ul>
          {item.fields
            .filter((field) => field.value || field.raw)
            .map((field) => (
              <li key={field.field}>
                {field.field}　原值 {field.raw || '空白'} · {field.edited ? '人工值' : '校对值'}{' '}
                {field.value || '空白'}
              </li>
            ))}
        </ul>
      )}
      {item.name && item.kind === 'picture' && <p>{item.name}</p>}
      {original && (
        <div className="mail-material-evidence-actions">
          {item.sheet ? (
            <button type="button" className="kb-text" onClick={() => onSource(item)}>
              查看原表位置
            </button>
          ) : (
            <a href={original} target="_blank" rel="noreferrer">
              打开原件
            </a>
          )}
          {item.assetId && (
            <a
              href={original + '/photos/' + encodeURIComponent(item.assetId)}
              target="_blank"
              rel="noreferrer"
            >
              查看原图
            </a>
          )}
          {item.selectable && item.status === 'candidate' && onChoose && (
            <button
              type="button"
              className="btn subtle"
              onClick={() => onChoose(item.id)}
              disabled={disabled}
            >
              采用此报价
            </button>
          )}
        </div>
      )}
      {!!item.alternatives?.length && (
        <details>
          <summary>查看现行资料</summary>
          {item.alternatives.map((candidate) => (
            <EvidenceItem key={candidate.id} item={candidate} onSource={onSource} />
          ))}
        </details>
      )}
    </article>
  );
}

export function ReplyMaterialSources({
  review,
  onChoose,
  onRegenerate,
  disabled,
}: {
  review: MailMaterialReview;
  onChoose: (id: string) => void;
  onRegenerate: () => void;
  disabled: boolean;
}) {
  const [source, setSource] = useState<{
    id: string;
    name: string;
    sheet: string;
    path: string;
    refs: string[];
  }>();
  const openSource = (item: MailMaterialEvidence) => {
    if (!item.file || !item.sheet || !item.productId || !item.documentId) return;
    const positions = item.fields?.length
      ? [
          item.ref,
          ...(item.conflictRefs || []),
          ...item.fields.flatMap((field) => [field.originalRef, field.sourceRef]),
        ]
      : [item.range || item.ref];
    const refs = [
      ...new Set(positions.flatMap((position) => position?.match(/\b[A-Z]+\d+\b/gu) || [])),
    ];
    setSource({
      id: item.id,
      name: item.file,
      sheet: item.sheet,
      refs,
      path:
        '/' +
        encodeURIComponent(item.productId) +
        '/document/' +
        encodeURIComponent(item.documentId),
    });
  };
  const visibleSource =
    source &&
    review.items.some((item) =>
      [item, ...(item.alternatives || [])].some(
        (evidence) => !evidence.restricted && evidence.id === source.id,
      ),
    );
  const stale = review.items.filter((item) => item.status === 'stale' && item.used).length;
  return (
    <details className="mail-conversation-source mail-material-review">
      <summary>
        查看回复依据{review.items.length ? ' · ' + review.items.length : ''}
        {stale ? ' · ' + stale + ' 项需复核' : ''}
      </summary>
      {review.reason && <p>{review.reason}</p>}
      {review.photoNote && <p>{review.photoNote}</p>}
      {review.items.map((item) => (
        <EvidenceItem
          key={item.id}
          item={item}
          onSource={openSource}
          onChoose={onChoose}
          disabled={disabled}
        />
      ))}
      {visibleSource && source && (
        <OriginalRows
          key={source.id}
          path={source.path}
          name={source.name}
          region={{ sheet: source.sheet, mapping: { headerStart: 1 } }}
          focus={source.refs}
          onClose={() => setSource(undefined)}
        />
      )}
      {review.canRegenerate && (
        <button type="button" className="btn subtle" onClick={onRegenerate} disabled={disabled}>
          按当前资料重新起草
        </button>
      )}
    </details>
  );
}
