import { createHash } from 'node:crypto';
import { jpegPreview } from './material-pictures.mjs';
import { prepareParameters } from './model-parameters.mjs';

export const reviewedImageSheet = '文档配图';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });

export async function reviewImage(bytes, evidence, item = '') {
  const jpeg = await jpegPreview(bytes);
  if (jpeg.length > 524288) throw fail(422, '配图预览超过大小限制');
  const sha = hash(jpeg);
  const key = hash(JSON.stringify([evidence, sha]));
  return { key, item, evidence, jpeg, sha };
}

export function confirmDocumentItem(knowledge, product, doc, input, reviewer) {
  const review = doc.extraction?.review;
  const failChanged = () => fail(409, '候选或原件版本已变化，请刷新后重新核对');
  if (!review || product.documentIds?.[0] !== doc.id || input.documentId !== doc.id)
    throw failChanged();
  const records = product.parameterSet
    ? knowledge.documents.sealedRecords(product.parameterSet)
    : [];
  const prior = records.find((r) => r.key === input.key);
  const image = review.images.find((p) => p.key === input.key);
  const parameter = doc.extraction.parameters.find((p) => p.key === input.key);
  if (!prior && !image && !parameter) throw failChanged();
  const source = prior || image || parameter;
  const next = records.filter((r) => r.key !== input.key);
  if (input.remove === true) {
    if (!prior) throw failChanged();
    return next;
  }
  const item = readField(input.item ?? source.item, '完整型号', 160);
  const conditions = readField(input.conditions ?? source.conditions ?? '', '适用条件', 500, true);
  const base = { ...source, documentId: doc.id, file: doc.name, item, conditions, reviewer };
  if (image || prior?.kind === 'image') {
    const allowAttachment = input.allowAttachment === true;
    if (
      allowAttachment &&
      next.some(
        (p) =>
          p.kind === 'image' &&
          p.allowAttachment &&
          same(p.item, item) &&
          same(p.conditions, conditions),
      )
    )
      throw fail(400, '同一型号和适用条件只能确认一张可外发主图');
    const stored = knowledge.db
      .prepare('SELECT jpeg,sha FROM product_review_images WHERE document_id=? AND id=?')
      .get(doc.id, source.key);
    if (!stored) throw failChanged();
    const assetId = allowAttachment
      ? 'kbphoto_' + hash(JSON.stringify([doc.id, source.key, item, conditions]))
      : '';
    if (assetId)
      knowledge.db
        .prepare(
          'INSERT OR IGNORE INTO workbook_image_assets(id,document_id,sheet,item,slot,origin,sha,jpeg) VALUES(?,?,?,?,?,?,?,?)',
        )
        .run(
          assetId,
          doc.id,
          reviewedImageSheet,
          item,
          source.key,
          source.evidence.map((e) => e.ref).join('、'),
          stored.sha,
          stored.jpeg,
        );
    return [...next, { ...base, kind: 'image', allowAttachment, assetId }];
  }

  const field = readField(input.field ?? source.field, '参数名', 160);
  const value = readField(input.value ?? source.value, '参数值与单位', 2000);
  const corrected = {
    ...base,
    field,
    value,
    originalValue: source.originalValue ?? source.value,
    evidence: source.evidence ?? [{ page: source.page, ref: source.ref, box: source.box }],
  };
  if (prepareParameters([{ item, field, value }])[0].issue?.includes('补齐计量单位'))
    throw fail(400, '请填写原文中的计量单位后确认');
  if (
    next.some(
      (p) =>
        p.kind !== 'image' &&
        same(p.item, item) &&
        same(p.field, field) &&
        same(p.conditions || '', conditions),
    )
  )
    throw fail(400, '同一型号、参数和适用条件只能确认一个值');
  delete corrected.issue;
  if (!same(item, source.item)) delete corrected.aliases;
  return [...next, corrected];
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
function readField(raw, label, limit, optional = false) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if ((!value && !optional) || value.length > limit || /[\p{Cc}]/u.test(value))
    throw fail(400, '请填写有效的' + label);
  return value;
}
