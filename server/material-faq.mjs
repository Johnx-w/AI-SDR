import { MAX_REPLY_ATTACHMENTS, MAX_REPLY_ATTACHMENT_BYTES } from './mail-content.mjs';
const fail = (status, message) => Object.assign(new Error(message), { status });
const unpack = ({ keywords, attachments, ...row }) => ({
  ...row,
  keywords: JSON.parse(keywords),
  attachments: JSON.parse(attachments),
});
export function listFaq(db, { q = '', page = '1' }) {
  const n = Number(page);
  if (typeof q !== 'string' || q.length > 200 || !Number.isSafeInteger(n) || n < 1)
    throw fail(400, 'FAQ 搜索条件无效');
  const filter = q.trim()
    ? ' WHERE instr(lower(question || char(10) || answer || char(10) || category || char(10) || keywords || char(10) || attachments),lower(?))>0'
    : '';
  const args = q.trim() ? [q.trim()] : [],
    total = db.prepare('SELECT count(*) AS n FROM material_faq' + filter).get(...args).n;
  const current = Math.min(n, Math.max(1, Math.ceil(total / 20)));
  return {
    items: db
      .prepare(
        'SELECT * FROM material_faq' + filter + ' ORDER BY updatedAt DESC,id LIMIT 20 OFFSET ?',
      )
      .all(...args, (current - 1) * 20)
      .map(unpack),
    total,
    page: current,
    pageSize: 20,
  };
}
function textField(v, max) {
  if (typeof v !== 'string' || v.length > max || v.includes('\0'))
    throw fail(400, 'FAQ 字段无效或过长');
  return v.trim();
}
export function changeFaq(db, method, input) {
  if (!input || typeof input !== 'object') throw fail(400, '问答格式无效');
  const { id, version } = input;
  if (
    typeof id !== 'string' ||
    !/^faq_[a-f0-9]{32}$/.test(id) ||
    !Number.isSafeInteger(version) ||
    version < 0
  )
    throw fail(400, '问答编号或版本无效');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT version FROM material_faq WHERE id=?').get(id);
    if ((row?.version ?? 0) !== version || (!row && method === 'DELETE'))
      throw fail(409, '问答已变更，请重新读取');
    if (method === 'DELETE') {
      db.prepare('DELETE FROM material_faq WHERE id=?').run(id);
    } else {
      const question = textField(input.question, 500),
        answer = textField(input.answer, 8000),
        category = textField(input.category ?? '', 100);
      if (!Array.isArray(input.keywords) || !Array.isArray(input.attachments))
        throw fail(400, '关键词或附件格式无效');
      const keywords = [...new Set(input.keywords.map((k) => textField(k, 100)).filter(Boolean))];
      if (keywords.join('，').length > 1000) throw fail(400, '关键词过长');
      if (!question || !(answer || input.attachments.length))
        throw fail(400, '请填写问题，并添加回答或附件');
      const seen = new Set(),
        attachments = [];
      const doc = db.prepare('SELECT metadata FROM product_documents WHERE id=? AND product_id=?');
      for (const ref of input.attachments) {
        if (typeof ref?.documentId !== 'string' || typeof ref.productId !== 'string')
          throw fail(400, '附件格式无效');
        const saved = doc.get(ref.documentId, ref.productId);
        if (!saved) throw fail(400, '所选原件不存在或归属不符');
        if (seen.has(ref.documentId)) continue;
        seen.add(ref.documentId);
        const { name, size, contentType } = JSON.parse(saved.metadata);
        if (contentType === 'video/mp4') throw fail(400, 'MP4 原片请在客户原邮件中手动选择。');
        attachments.push({
          productId: ref.productId,
          documentId: ref.documentId,
          name,
          size,
          contentType,
        });
      }
      db.prepare(
        `INSERT INTO material_faq(id,version,question,answer,category,keywords,attachments,updatedAt) VALUES(?,?,?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET version=excluded.version, question=excluded.question,answer=excluded.answer,category=excluded.category,keywords=excluded.keywords,attachments=excluded.attachments,updatedAt=excluded.updatedAt`,
      ).run(
        id,
        version + 1,
        question,
        answer,
        category,
        JSON.stringify(keywords),
        JSON.stringify(attachments),
        new Date().toISOString(),
      );
    }
    db.exec('COMMIT');
    return { id, version: version + 1 };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function mailboxFaqs(db, ids) {
  if (!ids?.some((id) => id.startsWith('faq_'))) return [];
  return db
    .prepare('SELECT f.* FROM json_each(?) s JOIN material_faq f ON f.id=s.value ORDER BY s.key')
    .all(JSON.stringify(ids))
    .map(unpack);
}
export function replyOriginals(knowledge, originals, existing = []) {
  const total =
    existing.reduce((sum, a) => sum + (a.size ?? Buffer.byteLength(a.contentBase64, 'base64')), 0) +
    originals.reduce((sum, a) => sum + a.size, 0);
  if (
    existing.length + originals.length > MAX_REPLY_ATTACHMENTS ||
    total > MAX_REPLY_ATTACHMENT_BYTES
  )
    throw fail(413, '所选原件超过邮件附件上限（共 10 MB、最多 10 份），请改用较小原件或人工处理。');
  return [
    ...existing,
    ...originals.map((a) => {
      const doc = knowledge.documents.get(a.productId, a.documentId);
      if (doc.contentType === 'video/mp4') throw fail(409, 'MP4 原片请在客户原邮件中手动选择。');
      return {
        id: a.documentId,
        name: doc.name,
        contentType: doc.contentType,
        size: doc.size,
        contentBase64: doc.bytes.toString('base64'),
      };
    }),
  ];
}
