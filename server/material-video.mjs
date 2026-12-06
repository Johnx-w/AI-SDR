import { MAX_REPLY_ATTACHMENT_BYTES } from './mail-content.mjs';
import { types } from './material-formats.mjs';
import { siteAllowsProduct } from '../src/domain/mail-site.mjs';

const available = `SELECT p.id productId,d.id documentId,p.data,d.metadata
  FROM material_external_videos a
  JOIN product_knowledge p ON p.id=a.product_id
  JOIN product_documents d ON d.id=a.document_id AND d.product_id=p.id
  WHERE json_extract(p.data,'$.materialOnly')=1
    AND json_extract(p.data,'$.status')!='archived'
    AND json_extract(p.data,'$.documentIds[0]')=d.id
    AND json_extract(d.metadata,'$.contentType')=?
    AND json_extract(d.metadata,'$.size')<=?`;

function choice(row, mailbox) {
  if (!row || !mailbox) return null;
  const product = JSON.parse(row.data);
  if ((product.sourceUrl || product.brands?.length) && !siteAllowsProduct(product, mailbox, true))
    return null;
  const { name, contentType, size } = JSON.parse(row.metadata);
  return {
    productId: row.productId,
    documentId: row.documentId,
    version: product.version,
    name,
    contentType,
    size,
  };
}

export function materialVideoChoice(knowledge, mailbox, productId, documentId) {
  if (!mailbox || typeof productId !== 'string' || typeof documentId !== 'string') return null;
  return choice(
    knowledge.db
      .prepare(available + ' AND p.id=? AND d.id=?')
      .get(types.mp4, MAX_REPLY_ATTACHMENT_BYTES, productId, documentId),
    mailbox,
  );
}

export function materialVideoChoices(knowledge, mailbox) {
  if (!mailbox) return [];
  return knowledge.db
    .prepare(available + " ORDER BY json_extract(p.data,'$.updatedAt') DESC,p.id")
    .all(types.mp4, MAX_REPLY_ATTACHMENT_BYTES)
    .map((row) => choice(row, mailbox))
    .filter(Boolean);
}
