const invalid = () => Object.assign(new Error('文件筛选条件无效'), { status: 400 });
export function validReplyFileIds(ids) {
  return (
    Array.isArray(ids) &&
    ids.length <= 20000 &&
    ids.every((id) => typeof id === 'string' && id.trim() && id.length <= 180) &&
    new Set(ids).size === ids.length
  );
}

export function listReplyFiles(db, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  const { q = '', ids } = input;
  let { page = 1 } = input;
  if (
    typeof q !== 'string' ||
    q.length > 200 ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    (ids !== undefined && !validReplyFileIds(ids))
  )
    throw invalid();
  const selection = ids === undefined ? '' : ' AND id IN (SELECT value FROM json_each(?))';
  const filter = q.trim()
    ? ' AND (instr(lower(name),lower(?))>0 OR instr(lower(filename),lower(?))>0)'
    : '';
  const args = [
    ...(ids === undefined ? [] : [JSON.stringify(ids)]),
    ...(q.trim() ? [q.trim(), q.trim()] : []),
  ];
  const files = `SELECT p.id,json_extract(p.data,'$.name') name,json_extract(d.metadata,'$.name') filename,
 json_extract(p.data,'$.status') status,json_extract(p.data,'$.effectiveDate') effectiveDate,json_extract(p.data,'$.version') version,json_extract(p.data,'$.updatedAt') updatedAt
 FROM product_knowledge p JOIN product_documents d ON d.id=COALESCE(json_extract(p.data,'$.documentIds[0]'),(SELECT id FROM product_documents WHERE product_id=p.id ORDER BY rowid DESC LIMIT 1)) WHERE json_extract(d.metadata,'$.contentType') IS NOT 'video/mp4'`;
  const faqs =
    "SELECT id,question name,'FAQ' filename,'published' status,NULL effectiveDate,version,updatedAt FROM material_faq";
  const union =
    ' FROM (SELECT * FROM (' +
    files +
    ') WHERE 1' +
    selection +
    filter +
    ' UNION ALL SELECT * FROM (' +
    faqs +
    ') WHERE 1' +
    selection +
    filter +
    ')';
  const params = [...args, ...args];
  const total = db.prepare('SELECT COUNT(*) n' + union).get(...params).n,
    pageSize = 20;
  page = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const items = db
    .prepare(
      'SELECT id,name,filename,status,effectiveDate,version' +
        union +
        ' ORDER BY updatedAt DESC,id LIMIT ? OFFSET ?',
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  return { items, total, page, pageSize };
}
