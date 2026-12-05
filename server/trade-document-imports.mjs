import { createHash, randomUUID } from 'node:crypto';
import { sendStoredFile } from './file-response.mjs';
import { analyzeTradeImport, importLimit, tradeImportSource } from './trade-document-intake.mjs';
import { tradeDocumentError as fault } from './trade-documents.mjs';

const stores = new WeakMap();
const matchId = /^\/imports\/([a-f0-9-]{36})(?:\/(source|retry|confirm))?$/;
const modeValues = ['document', 'ocr'];
const states = ['pending', 'needs_review', 'failed', 'confirmed'];
const time = () => new Date().toISOString();
const byteLimit = Math.ceil(importLimit / 3) * 4;

function originalBytes(input) {
  if (
    typeof input !== 'string' ||
    input.length > byteLimit ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(input) ||
    input.length % 4
  )
    throw fault(400, '上传内容无效，文件不能超过 8 MB。');
  const bytes = Buffer.from(input, 'base64');
  if (bytes.toString('base64') !== input) throw fault(400, '上传文件编码无效。');
  return bytes;
}

class TradeImports {
  constructor(documents) {
    this.documents = documents;
    this.db = documents.db;
    this.scope = documents.scope;
    this.running = new Map();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS trade_document_imports (
        scope TEXT NOT NULL, id TEXT NOT NULL, owner TEXT NOT NULL, mode TEXT NOT NULL,
        hash TEXT NOT NULL, name TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL,
        status TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
        data TEXT NOT NULL, document_id TEXT NOT NULL DEFAULT '', original BLOB NOT NULL,
        PRIMARY KEY(scope,id), UNIQUE(scope,owner,mode,hash)
      );
      CREATE INDEX IF NOT EXISTS trade_document_imports_read ON trade_document_imports(scope,mode,updated_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS trade_document_imports_owner ON trade_document_imports(scope,owner,mode,updated_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS trade_document_imports_pending ON trade_document_imports(scope,mode,status,updated_at DESC,id DESC);
    `);
  }

  filter(user, mode, status) {
    if (!modeValues.includes(mode) || (status && !states.includes(status)))
      throw fault(400, '无效的导入筛选条件。');
    return {
      where:
        ' WHERE scope=? AND mode=?' +
        (user.admin ? '' : ' AND owner=?') +
        (status ? ' AND status=?' : ''),
      values: [this.scope, mode, ...(user.admin ? [] : [user.name]), ...(status ? [status] : [])],
    };
  }

  count(user, mode, status) {
    const { where, values } = this.filter(user, mode, status);
    return this.db
      .prepare('SELECT count(*) AS n FROM trade_document_imports' + where)
      .get(...values).n;
  }

  list(user, mode, status, page) {
    const { where, values } = this.filter(user, mode, status);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1e6) throw fault(400, '页码无效。');
    const items = this.db
      .prepare(
        `SELECT id,name,mode,status,updated_at as updatedAt,document_id AS documentId
      FROM trade_document_imports` +
          where +
          ' ORDER BY updated_at DESC,id DESC LIMIT 20 OFFSET ?',
      )
      .all(...values, (page - 1) * 20);
    return { items, total: this.count(user, mode, status), page, pageSize: 20 };
  }

  row(user, id) {
    const result = this.db
      .prepare(
        `SELECT id,owner,mode,name,content_type AS contentType,size,status,revision,
      updated_at AS updatedAt,data,document_id AS documentId FROM trade_document_imports WHERE scope=? AND id=? AND (? OR owner=?)`,
      )
      .get(this.scope, id, Number(user.admin), user.name);
    if (!result) throw fault(404, '导入记录不存在或当前账号无权查看。');
    return result;
  }

  read(user, id) {
    const { data, ...metadata } = this.row(user, id);
    return { ...metadata, ...JSON.parse(data), busy: this.running.has(id) };
  }

  blob(user, id) {
    const row = this.row(user, id);
    const bytes = Buffer.from(
      this.db
        .prepare('SELECT original FROM trade_document_imports WHERE scope=? AND id=?')
        .get(this.scope, id).original,
    );
    return { ...row, bytes };
  }

  async upload(user, mode, input, services) {
    const file = await tradeImportSource(input?.fileName, mode, originalBytes(input?.base64));
    const hash = createHash('sha256').update(file.bytes).digest('hex');
    const id = randomUUID();
    const lookup = this.db.prepare(
      'SELECT id FROM trade_document_imports WHERE scope=? AND owner=? AND mode=? AND hash=?',
    );
    const duplicate = lookup.get(this.scope, user.name, mode, hash);
    if (duplicate) return this.read(user, duplicate.id);
    const inserted = this.db
      .prepare(
        `INSERT OR IGNORE INTO trade_document_imports (scope,id,owner,mode,hash,name,content_type,size,status,revision,updated_at,data,original)
      VALUES(?,?,?,?,?,?,?,?,'pending',0,?,'{}',?)`,
      )
      .run(
        this.scope,
        id,
        user.name,
        mode,
        hash,
        file.name,
        file.contentType,
        file.size,
        time(),
        file.bytes,
      );
    if (!inserted.changes) {
      const existing = lookup.get(this.scope, user.name, mode, hash);
      if (!existing) throw fault(409, '原件已变化，请重新上传。');
      return this.read(user, existing.id);
    }
    return this.analyze(user, id, services, file);
  }

  async analyze(user, id, services, source) {
    if (this.running.has(id)) {
      await this.running.get(id);
      return this.read(user, id);
    }
    const row = this.row(user, id);
    if (!['pending', 'failed'].includes(row.status)) return this.read(user, id);
    const work = (async () => {
      let data, status;
      try {
        const storage = source || this.blob(user, id);
        const file = source || (await tradeImportSource(storage.name, row.mode, storage.bytes));
        data = await analyzeTradeImport(file, row.mode, services);
        status = 'needs_review';
      } catch (error) {
        data = {
          error: error.status ? error.message : '原件识别未完成，请重试或人工补录。',
          failureStatus: error.status || 502,
        };
        status = 'failed';
      }
      this.db
        .prepare(
          `UPDATE trade_document_imports SET data=?,status=?,revision=revision+1,updated_at=?
        WHERE scope=? AND id=? AND revision=? AND status IN ('pending','failed')`,
        )
        .run(JSON.stringify(data), status, time(), this.scope, id, row.revision);
    })();
    this.running.set(id, work);
    try {
      await work;
    } finally {
      this.running.delete(id);
    }
    return this.read(user, id);
  }

  confirm(user, id, input) {
    if (this.running.has(id)) throw fault(409, '识别正在执行，请等待本次结果。');
    return this.documents.transaction(() => {
      const row = this.row(user, id);
      if (row.documentId) return this.documents.read(user, row.documentId);
      if (row.revision !== input?.revision || !['needs_review', 'failed'].includes(row.status))
        throw fault(409, '识别记录已发生变化，请重新打开。');
      if (input.confirmed !== true || (row.status === 'failed' && input.manual !== true))
        throw fault(400, '请先确认已核对识别或补录内容。');
      const draft = input.draft;
      const normalized = this.documents.normalize(draft);
      const number = String(draft.number || '').trim();
      if (number.length > 80 || /[\u0000-\u001f]|-R\d+$/iu.test(number))
        throw fault(400, '单据编号无效，请使用不含修订后缀的编号。');
      const owner = { name: row.owner, admin: user.admin };
      const document = this.documents.insert(
        owner,
        { ...normalized, importId: id, importMode: row.mode },
        { rootNumber: number },
      );
      this.db
        .prepare(
          `UPDATE trade_document_imports SET status='confirmed',document_id=?,revision=revision+1,updated_at=?
        WHERE scope=? AND id=?`,
        )
        .run(document.id, time(), this.scope, id);
      return document;
    });
  }
}

function importStore(documents) {
  let imports = stores.get(documents);
  if (!imports) {
    imports = new TradeImports(documents);
    stores.set(documents, imports);
  }
  return imports;
}

export const tradeImportPendingCount = (documents, viewer, mode) =>
  importStore(documents).count(viewer, mode, 'needs_review');

export async function handleTradeImports({
  path,
  method,
  viewer,
  documents,
  url,
  request,
  response,
  readJson,
  reply,
  services,
}) {
  const imports = importStore(documents);
  if (path === '/imports') {
    const mode = url.searchParams.get('mode') || 'document';
    if (!modeValues.includes(mode)) throw fault(400, '请选择导入分析或 OCR 识别。');
    if (method === 'GET')
      return reply({
        ...imports.list(
          viewer,
          mode,
          url.searchParams.get('status'),
          Number(url.searchParams.get('page') || 1),
        ),
        ocrEnabled: services.env.TRADE_DOCUMENT_OCR_ENABLED === 'true',
        ocrConfigured:
          services.env.TRADE_DOCUMENT_OCR_ENABLED === 'true' && services.officialKeyAvailable,
      });
    if (method === 'POST')
      return reply({
        analysis: await imports.upload(
          viewer,
          mode,
          await readJson(request, byteLimit + 4096),
          services,
        ),
      });
  }
  const match = path.match(matchId);
  if (!match) throw fault(404, '导入记录不存在。');
  const [, id, action] = match;
  if (method === 'GET' && !action) return reply({ analysis: imports.read(viewer, id) });
  if (method === 'POST' && action === 'retry')
    return reply({ analysis: await imports.analyze(viewer, id, services) });
  if (method === 'POST' && action === 'confirm')
    return reply({ document: imports.confirm(viewer, id, await readJson(request, 1024 * 1024)) });
  if (method === 'GET' && action === 'source') {
    const file = imports.row(viewer, id);
    return sendStoredFile(
      request,
      response,
      file,
      !file.contentType.startsWith('image/') || url.searchParams.has('download'),
      (start, len) =>
        imports.db
          .prepare(
            'SELECT substr(original,?,?) AS bytes FROM trade_document_imports WHERE scope=? AND id=?',
          )
          .get(start, len, imports.scope, id).bytes,
    );
  }
  throw fault(405, '当前操作不支持。');
}
