import { MAX_REPLY_ATTACHMENT_BYTES } from './mail-content.mjs';
import { types } from './material-formats.mjs';
import { siteAllowsProduct } from '../src/domain/mail-site.mjs';

const queries = new WeakMap();
function videoQueries(db) {
  if (queries.has(db)) return queries.get(db);
  db.function(
    'material_video_site_allowed',
    { deterministic: true },
    (sourceUrl, encoded, website, email, brandName) => {
      const brands = JSON.parse(encoded || '[]');
      return Number(
        (!sourceUrl && !brands.length) ||
          siteAllowsProduct({ sourceUrl, brands }, { website, email, brandName }, true),
      );
    },
  );
  const fields = `p.id productId,d.id documentId,json_extract(p.data,'$.version') AS version,
    json_extract(d.metadata,'$.name') AS name,json_extract(d.metadata,'$.contentType') AS contentType,
    json_extract(d.metadata,'$.size') AS size`;
  const available = `FROM material_external_videos a
    JOIN product_knowledge p ON p.id=a.product_id
    JOIN product_documents d ON d.id=a.document_id AND d.product_id=p.id
    WHERE json_extract(p.data,'$.materialOnly')=1
      AND json_extract(p.data,'$.status')!='archived'
      AND json_extract(p.data,'$.documentIds[0]')=d.id
      AND json_extract(d.metadata,'$.contentType')=?
      AND json_extract(d.metadata,'$.size')<=?
      AND material_video_site_allowed(json_extract(p.data,'$.sourceUrl'),json_extract(p.data,'$.brands'),?,?,?)=1`;
  const filtered =
    available +
    `
    AND (?='' OR instr(lower(json_extract(d.metadata,'$.name')),lower(?))>0)
    AND d.id NOT IN (SELECT value FROM json_each(?))`;
  const dbQueries = {
    one: db.prepare(`SELECT ${fields} ${available} AND a.product_id=? AND d.id=?`),
    count: db.prepare('SELECT count(*) AS total ' + filtered),
    list: db.prepare(`SELECT ${fields} ${filtered}
      ORDER BY json_extract(p.data,'$.updatedAt') DESC,p.id LIMIT ? OFFSET ?`),
  };
  queries.set(db, dbQueries);
  return dbQueries;
}

const scope = (mailbox, bytes) => [
  types.mp4,
  bytes,
  mailbox.website || '',
  mailbox.email || '',
  mailbox.brandName || '',
];

export function materialVideoChoice(
  knowledge,
  mailbox,
  productId,
  documentId,
  bytes = MAX_REPLY_ATTACHMENT_BYTES,
) {
  if (!mailbox || typeof productId !== 'string' || typeof documentId !== 'string') return null;
  const row = videoQueries(knowledge.db).one.get(...scope(mailbox, bytes), productId, documentId);
  return row ? { ...row } : null;
}

export function materialVideoChoices(knowledge, mailbox, { bytes, used, limit, offset, query }) {
  if (!mailbox) return { items: [], total: 0 };
  const sql = videoQueries(knowledge.db);
  const params = [...scope(mailbox, bytes), query, query, JSON.stringify(used)];
  return {
    items: limit ? sql.list.all(...params, limit, offset).map((row) => ({ ...row })) : [],
    total: sql.count.get(...params).total,
  };
}
