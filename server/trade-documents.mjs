import { createHash, randomUUID } from 'node:crypto';
import { hasPagedTradePreview } from './trade-document-paper.mjs';
import sharp from 'sharp';
import { inspectBrandImage } from './branding-image.mjs';
import {
  canEditDocument,
  canExportDocument,
  documentConversions,
  documentStatuses,
  documentTitles,
  documentTotal,
} from '../src/domain/trade-document-rules.mjs';

export const tradeDocumentError = (status, message) =>
  Object.assign(new Error(message), { status });
const fault = tradeDocumentError;
const idPattern = /^[a-f0-9-]{36}$/;
const alphabet = /^[A-Z]{3}$/;
const date = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const now = () => new Date().toISOString();
const defaultTerms = {
  currency: 'USD',
  incoterm: '',
  paymentTerm: '',
  shippingMethod: '',
  portLoading: '',
  portDischarge: '',
  notes: '',
};
const sellerFields = {
  name: 200,
  address: 1000,
  contact: 200,
  phone: 120,
  email: 180,
  website: 500,
  taxNo: 160,
  bankInfo: 2000,
};
const termsFields = {
  currency: 3,
  incoterm: 80,
  paymentTerm: 255,
  shippingMethod: 120,
  portLoading: 120,
  portDischarge: 120,
  notes: 2000,
};
const inlineImage = /^data:image\/(?:png|jpeg|webp);base64,([a-z0-9+/]+={0,2})$/i;

function clean(value, limit, label, required = false) {
  if (
    typeof value !== 'string' ||
    value.length > limit ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) ||
    (required && !value.trim())
  )
    throw fault(400, label + '缺失或格式无效');
  return value.trim();
}
const fields = (input, sizes) =>
  Object.fromEntries(
    Object.entries(sizes).map(([name, size]) => [name, clean(input?.[name] ?? '', size, name)]),
  );
function validDate(value, label, required = true) {
  const day = clean(value ?? '', 10, label, required);
  if (!day && !required) return day;
  if (
    !date.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    throw fault(400, label + '无效');
  return day;
}
const nonnegative = (value, label, max = 1e6) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max)
    throw fault(400, label + '须为有效的非负数');
  return value;
};

async function sellerImage(input) {
  if (!input) return '';
  const found = typeof input === 'string' && input.length <= 550000 && input.match(inlineImage);
  if (!found) throw fault(400, '请上传不超过 400 KB 的 PNG、JPEG 或 WebP');
  const bytes = Buffer.from(found[1], 'base64');
  const info = inspectBrandImage(bytes);
  if (!info || info.width * info.height > 9e6 || !/^image\/(png|jpeg|webp)$/.test(info.contentType))
    throw fault(400, '抬头、印章或签名图片无法识别');
  try {
    const normalized = await sharp(bytes, { limitInputPixels: 9e6 })
      .rotate()
      .resize({ width: 650, height: 250, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    return 'data:image/png;base64,' + normalized.toString('base64');
  } catch {
    throw fault(400, '图片读取失败，请换一张再试');
  }
}

export class TradeDocuments {
  constructor(library) {
    this.db = library.db;
    this.library = library;
    this.scope = library.scope;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS trade_document_settings (
        scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, default_seller TEXT NOT NULL, terms TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS trade_document_sellers (
        scope TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(scope,id)
      );
      CREATE TABLE IF NOT EXISTS trade_document_families (
        scope TEXT NOT NULL, id TEXT NOT NULL, owner TEXT NOT NULL, customer TEXT NOT NULL DEFAULT '', PRIMARY KEY(scope,id)
      );
      CREATE TABLE IF NOT EXISTS trade_documents (
        scope TEXT NOT NULL, id TEXT NOT NULL, family TEXT NOT NULL, owner TEXT NOT NULL,
        type TEXT NOT NULL, status TEXT NOT NULL, root_number TEXT NOT NULL, number TEXT NOT NULL,
        revision INTEGER NOT NULL, version INTEGER NOT NULL, buyer TEXT NOT NULL, seller TEXT NOT NULL,
        currency TEXT NOT NULL, total REAL NOT NULL, issue_date TEXT NOT NULL, updated_at TEXT NOT NULL,
        created_at TEXT NOT NULL, approved_at TEXT NOT NULL DEFAULT '', exported_at TEXT NOT NULL DEFAULT '',
        request_hash TEXT, data TEXT NOT NULL,
        PRIMARY KEY(scope,id), UNIQUE(scope,number), UNIQUE(scope,family,revision)
      );
      CREATE INDEX IF NOT EXISTS trade_document_history ON trade_documents(scope,updated_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS trade_document_by_owner ON trade_documents(scope,owner,updated_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS trade_document_by_type ON trade_documents(scope,type,updated_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS trade_document_pending ON trade_documents(scope,status,updated_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS trade_document_created ON trade_documents(scope,created_at);
      CREATE INDEX IF NOT EXISTS trade_document_exported ON trade_documents(scope,exported_at) WHERE exported_at<>'';
      CREATE INDEX IF NOT EXISTS trade_document_customer ON trade_document_families(scope,customer,id);
      CREATE TABLE IF NOT EXISTS trade_document_pdf (
        scope TEXT NOT NULL, id TEXT NOT NULL, pdf BLOB NOT NULL, PRIMARY KEY(scope,id)
      );
    `);
  }

  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  settings(user) {
    const saved = this.db
      .prepare('SELECT * FROM trade_document_settings WHERE scope=?')
      .get(this.scope);
    const sellers = this.db
      .prepare(
        "SELECT data FROM trade_document_sellers WHERE scope=? ORDER BY json_extract(data,'$.name'),id",
      )
      .all(this.scope)
      .map(({ data }) => JSON.parse(data));
    return {
      sellers,
      defaultSellerId: saved?.default_seller || '',
      terms: saved ? JSON.parse(saved.terms) : defaultTerms,
      revision: saved?.revision || 0,
      canManage: user.admin,
    };
  }

  async saveSettings(user, input) {
    if (!user.admin) throw fault(403, '只有管理员可以维护卖方和默认配置');
    const terms = { ...defaultTerms, ...fields(input?.terms, termsFields) };
    if (!alphabet.test(terms.currency)) throw fault(400, '请使用三位币种代码');
    if (!Array.isArray(input?.sellers) || input.sellers.length > 20)
      throw fault(400, '请提供不超过 20 家卖方');
    const ids = new Set();
    const originals = new Map(this.settings(user).sellers.map((seller) => [seller.id, seller]));
    const sellers = [];
    for (const source of input.sellers) {
      const id = source?.id;
      if (!idPattern.test(id || '') || ids.has(id)) throw fault(400, '卖方编号无效或重复');
      ids.add(id);
      const data = fields(source, sellerFields);
      if (!data.name) throw fault(400, '请填写每家卖方的名称');
      for (const key of ['letterhead', 'stamp', 'signature']) {
        const before = originals.get(id)?.[key];
        data[key] = before && before === source[key] ? before : await sellerImage(source[key]);
      }
      sellers.push({ id, ...data });
    }
    const defaultId = input.defaultSellerId || '';
    if ((ids.size && !ids.has(defaultId)) || (!ids.size && defaultId))
      throw fault(400, '请从已配置卖方中选择一家作为默认卖方');
    return this.transaction(() => {
      if (this.settings(user).revision !== input.revision)
        throw fault(409, '配置已被更新，请重新读取');
      this.db.prepare('DELETE FROM trade_document_sellers WHERE scope=?').run(this.scope);
      const insert = this.db.prepare('INSERT INTO trade_document_sellers VALUES(?,?,?)');
      for (const seller of sellers) insert.run(this.scope, seller.id, JSON.stringify(seller));
      this.db
        .prepare(
          `INSERT INTO trade_document_settings VALUES(?,?,?,?)
        ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision,default_seller=excluded.default_seller,terms=excluded.terms`,
        )
        .run(this.scope, input.revision + 1, defaultId, JSON.stringify(terms));
      return this.settings(user);
    });
  }

  seller(id, historical) {
    if (historical?.id === id) return historical;
    const value = this.db
      .prepare('SELECT data FROM trade_document_sellers WHERE scope=? AND id=?')
      .get(this.scope, id);
    if (!value) throw fault(400, '请选择已配置的卖方');
    return JSON.parse(value.data);
  }

  normalize(input, saved, { preview = false } = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw fault(400, '单据请求格式无效');
    const type = saved?.type || input.type;
    if (!Object.hasOwn(documentTitles, type)) throw fault(400, '单据类型无效');
    const settings = this.db
      .prepare('SELECT default_seller,terms FROM trade_document_settings WHERE scope=?')
      .get(this.scope);
    const sellerId = clean(input.sellerId || settings?.default_seller || '', 36, '卖方', !preview);
    const seller = sellerId ? this.seller(sellerId, saved?.seller) : {};
    const title = clean(input.title || documentTitles[type], 255, '单据标题', true);
    const issueDate = validDate(input.issueDate || isoDate(), '签发日期');
    const buyer = clean(input.buyer ?? '', 200, '买方名称');
    const details = fields(input, {
      buyerAddress: 1000,
      buyerContact: 200,
      buyerEmail: 180,
      buyerPhone: 120,
      buyerTaxNo: 160,
      orderNo: 80,
      purchaseRef: 80,
      deliveryTime: 200,
      consigneeAddress: 1000,
    });
    const terms = fields(
      { ...defaultTerms, ...(settings && JSON.parse(settings.terms)), ...input },
      termsFields,
    );
    if (!alphabet.test(terms.currency)) throw fault(400, '请使用三位币种代码');
    const validityDate = validDate(input.validityDate, '有效期', false);
    if (validityDate && validityDate < issueDate) throw fault(400, '有效期不能早于签发日期');
    if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 80)
      throw fault(400, '每份单据需有 1–80 条商品明细');
    const items = input.items.map((item) => ({
      ...fields(item, {
        catalogId: 100,
        product: 300,
        model: 120,
        sku: 80,
        material: 120,
        finish: 120,
        hsCode: 40,
        originCountry: 80,
        unit: 40,
        dimensions: 120,
      }),
      quantity: nonnegative(item?.quantity, '数量'),
      unitPrice: nonnegative(item?.unitPrice, '单价', 1e7),
      netWeight: nonnegative(item?.netWeight ?? 0, '净重'),
      grossWeight: nonnegative(item?.grossWeight ?? 0, '毛重'),
      packageCount: nonnegative(item?.packageCount ?? 0, '箱数'),
    }));
    if (items.some((item) => !Number.isInteger(item.packageCount)))
      throw fault(400, '箱数须为整数');
    const total = documentTotal(items);
    if (total * 100 > Number.MAX_SAFE_INTEGER) throw fault(400, '单据金额超出可保存范围');
    return {
      type,
      title,
      issueDate,
      buyer,
      seller,
      ...details,
      ...terms,
      validityDate,
      items,
      total,
    };
  }

  document(row) {
    return {
      ...JSON.parse(row.data),
      id: row.id,
      familyId: row.family,
      number: row.number,
      revision: row.revision,
      version: row.version,
      owner: row.owner,
      status: row.status,
      customerId: row.customer || '',
      updatedAt: row.updated_at,
      createdAt: row.created_at,
      approvedAt: row.approved_at,
      exportedAt: row.exported_at,
    };
  }

  read(user, id) {
    const row = this.db
      .prepare(
        `
      SELECT d.*, f.customer FROM trade_documents d JOIN trade_document_families f ON f.scope=d.scope AND f.id=d.family
      WHERE d.scope=? AND d.id=? AND (? OR d.owner=?)
    `,
      )
      .get(this.scope, id, Number(user.admin), user.name);
    if (!row) throw fault(404, '单据不存在或当前账号无权查看');
    return this.document(row);
  }

  // Range and approval filters use the same scoped projection as links from the overview.
  filter(user, filters) {
    const tests = ['d.scope=?'],
      values = [this.scope];
    if (!user.admin) {
      tests.push('d.owner=?');
      values.push(user.name);
    }
    for (const [key, column, allowed] of [
      ['type', 'd.type', documentTitles],
      ['status', 'd.status', documentStatuses],
      ['customerId', 'f.customer'],
      ['familyId', 'd.family'],
    ]) {
      const value = filters.get(key);
      if (!value) continue;
      if (allowed && !Object.hasOwn(allowed, value)) throw fault(400, '筛选条件无效');
      tests.push(column + '=?');
      values.push(clean(value, 100, '筛选条件', true));
    }
    const metric = filters.get('metric') || 'created';
    if (metric !== 'created' && metric !== 'exported') throw fault(400, '统计口径无效');
    const timeColumn = metric === 'exported' ? 'd.exported_at' : 'd.created_at';
    if (metric === 'exported') tests.push("d.exported_at<>''");
    for (const [key, sign] of [
      ['from', '>='],
      ['to', '<'],
    ]) {
      const value = filters.get(key);
      if (!value) continue;
      const instant = Date.parse(value);
      if (value.length > 35 || !Number.isFinite(instant)) throw fault(400, '日期筛选无效');
      tests.push(timeColumn + sign + '?');
      values.push(new Date(instant).toISOString());
    }
    const q = clean(filters.get('q') || '', 100, '关键词');
    if (q) {
      const value = '%' + q.replace(/[%_!]/g, '!$&') + '%';
      tests.push(
        "(d.number LIKE ? ESCAPE '!' OR d.buyer LIKE ? ESCAPE '!' OR d.seller LIKE ? ESCAPE '!')",
      );
      values.push(value, value, value);
    }
    const where =
      ' FROM trade_documents d JOIN trade_document_families f ON f.scope=d.scope AND f.id=d.family WHERE ' +
      tests.join(' AND ');
    return { where, values };
  }

  list(user, filters = new URLSearchParams()) {
    const { where, values } = this.filter(user, filters);
    const total = this.db.prepare('SELECT count(*) AS n' + where).get(...values).n;
    const page = Number(filters.get('page') || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1e6) throw fault(400, '页码无效');
    const pageSize = 25;
    const items = this.db
      .prepare(
        `
      SELECT d.id,d.family AS familyId,d.number,d.type,d.status,d.buyer,d.seller,d.currency,d.total,d.revision,d.issue_date AS issueDate,
        d.created_at AS createdAt,d.updated_at AS updatedAt,d.exported_at AS exportedAt,f.customer AS customerId
    ` +
          where +
          ' ORDER BY d.updated_at DESC,d.id DESC LIMIT ? OFFSET ?',
      )
      .all(...values, pageSize, (page - 1) * pageSize);
    return { items, total, page, pageSize, canManage: user.admin };
  }

  insert(
    user,
    normalized,
    {
      id = randomUUID(),
      family = id,
      rootNumber,
      revision = 1,
      customerId = '',
      requestHash = null,
    } = {},
  ) {
    const { type, buyer, seller, currency, total, issueDate } = normalized;
    const saved = now();
    rootNumber ||= type + '-' + issueDate.replace(/-/g, '') + '-' + id.slice(0, 8).toUpperCase();
    const number = revision === 1 ? rootNumber : rootNumber + '-R' + revision;
    if (
      this.db
        .prepare('SELECT 1 FROM trade_documents WHERE scope=? AND number=?')
        .get(this.scope, number)
    )
      throw fault(409, '此单据编号已存在，请使用其他编号');
    if (id === family)
      this.db
        .prepare('INSERT INTO trade_document_families VALUES(?,?,?,?)')
        .run(this.scope, family, user.name, customerId);
    this.db
      .prepare(
        `
      INSERT INTO trade_documents (scope,id,family,owner,type,status,root_number,number,revision,version,buyer,seller,currency,total,issue_date,updated_at,created_at,request_hash,data)
      VALUES (?,?,?,?,?,'draft',?,?,?,1,?,?,?,?,?,?,?,?,?)
    `,
      )
      .run(
        this.scope,
        id,
        family,
        user.name,
        type,
        rootNumber,
        number,
        revision,
        buyer,
        seller.name,
        currency,
        total,
        issueDate,
        saved,
        saved,
        requestHash,
        JSON.stringify(normalized),
      );
    return this.read(user, id);
  }

  create(user, input) {
    const id = input?.requestId || randomUUID();
    if (!idPattern.test(id)) throw fault(400, '请求编号无效');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(input ?? {}))
      .digest('hex');
    return this.transaction(() => {
      const exists = this.db
        .prepare('SELECT request_hash FROM trade_documents WHERE scope=? AND id=? AND owner=?')
        .get(this.scope, id, user.name);
      if (exists) {
        if (exists.request_hash !== fingerprint)
          throw fault(409, '创建请求与已保存的数据不同，请重新打开单据');
        return this.read(user, id);
      }
      const data = this.normalize(input);
      const number = clean(input.number ?? '', 80, '单据编号');
      if (/-R\d+$/i.test(number)) throw fault(400, '请使用不含修订后缀的单据编号');
      return this.insert(user, data, { id, rootNumber: number, requestHash: fingerprint });
    });
  }

  edit(user, id, input) {
    return this.transaction(() => {
      const previous = this.read(user, id);
      if (!canEditDocument(previous.status)) throw fault(409, '当前单据不可编辑，可另存修订版本');
      if (previous.version !== input?.version) throw fault(409, '单据已更新，请重新读取');
      const {
        sourceId,
        importId,
        importMode,
        approvalNote,
        submittedAt,
        submittedBy,
        approvedBy,
        rejectedAt,
        rejectedBy,
      } = previous;
      const data = {
        ...this.normalize(input, previous),
        sourceId,
        importId,
        importMode,
        approvalNote,
        submittedAt,
        submittedBy,
        approvedBy,
        rejectedAt,
        rejectedBy,
      };
      this.db
        .prepare(
          `
        UPDATE trade_documents SET data=?,buyer=?,seller=?,currency=?,total=?,issue_date=?,updated_at=?,version=version+1 WHERE scope=? AND id=?
      `,
        )
        .run(
          JSON.stringify(data),
          data.buyer,
          data.seller.name,
          data.currency,
          data.total,
          data.issueDate,
          now(),
          this.scope,
          id,
        );
      return this.read(user, id);
    });
  }

  derive(user, id, input) {
    const action = input.targetType ? 'convert' : 'revision';
    return this.transaction(() => {
      const previous = this.read(user, id);
      const type = input.targetType || previous.type;
      if (action === 'convert' && !documentConversions[previous.type].includes(type))
        throw fault(400, '当前类型不能转换为所选单据');
      const row = this.db
        .prepare('SELECT data,root_number FROM trade_documents WHERE scope=? AND id=?')
        .get(this.scope, id);
      const data = JSON.parse(row.data);
      for (const key of [
        'approvalNote',
        'submittedAt',
        'submittedBy',
        'approvedBy',
        'rejectedAt',
        'rejectedBy',
      ])
        delete data[key];
      const owner = { ...user, name: previous.owner };
      if (action === 'convert')
        return this.insert(
          owner,
          { ...data, type, title: documentTitles[type], sourceId: id },
          { customerId: previous.customerId },
        );
      const revision = this.db
        .prepare('SELECT max(revision)+1 AS n FROM trade_documents WHERE scope=? AND family=?')
        .get(this.scope, previous.familyId).n;
      return this.insert(
        owner,
        { ...data, sourceId: id },
        { family: previous.familyId, rootNumber: row.root_number, revision },
      );
    });
  }

  approval(user, id, action, input) {
    if (action !== 'submit-approval' && !user.admin) throw fault(403, '当前账号无权审批单据');
    return this.transaction(() => {
      const current = this.read(user, id);
      if (current.version !== input?.version) throw fault(409, '单据已更新，请重新读取');
      const data = JSON.parse(
        this.db
          .prepare('SELECT data FROM trade_documents WHERE scope=? AND id=?')
          .get(this.scope, id).data,
      );
      const time = now();
      let approvedAt = '';
      let status;
      const note = clean(input?.note ?? '', 1000, '审批意见', action === 'reject');
      if (action === 'submit-approval') {
        if (!canEditDocument(current.status)) throw fault(409, '当前状态不能提交审批');
        if (!data.buyer || data.items.some(({ product, quantity }) => !product || quantity <= 0))
          throw fault(400, '提交审批前须填写买方名称及有效商品明细');
        status = 'pending_approval';
        data.submittedAt = time;
        data.submittedBy = user.name;
      } else {
        if (current.status !== 'pending_approval') throw fault(409, '只有待审批单据可以审批');
        if (action === 'approve') {
          status = 'approved';
          approvedAt = time;
          data.approvedBy = user.name;
        } else {
          status = 'rejected';
          data.rejectedAt = time;
          data.rejectedBy = user.name;
        }
      }
      data.approvalNote = note || (action === 'approve' ? data.approvalNote : '') || '';
      this.db
        .prepare(
          `
        UPDATE trade_documents SET data=?,status=?,updated_at=?,approved_at=?,version=version+1 WHERE scope=? AND id=?
      `,
        )
        .run(JSON.stringify(data), status, time, approvedAt, this.scope, id);
      return this.read(user, id);
    });
  }

  link(user, id, input) {
    const previous = this.read(user, id);
    const customerId = clean(input?.customerId || '', 100, '客户档案编号', true);
    this.library.localDetail(customerId, { withMetadata: false, eligibleOnly: true });
    this.db
      .prepare('UPDATE trade_document_families SET customer=? WHERE scope=? AND id=?')
      .run(customerId, this.scope, previous.familyId);
    return this.read(user, id);
  }

  previewDraft(user, input, id) {
    const saved = id && this.read(user, id);
    if (saved && !canEditDocument(saved.status))
      throw fault(409, '此单据版本已锁定，请打开已保存版本的预览');
    return {
      ...this.normalize(input, saved, { preview: true }),
      number: saved ? saved.number : clean(input.number ?? '', 80, '单据编号'),
      revision: saved?.revision || 1,
    };
  }

  storedPdf(id) {
    const row = this.db
      .prepare('SELECT pdf FROM trade_document_pdf WHERE scope=? AND id=?')
      .get(this.scope, id);
    return row ? Buffer.from(row.pdf) : undefined;
  }

  async exportPdf(user, id, render) {
    const doc = this.read(user, id);
    if (!canExportDocument(doc.status)) throw fault(409, '单据审批通过后才能导出正式 PDF');
    // Save bytes and first export status together. A failed render keeps the approved version retryable.
    const existing = this.storedPdf(id);
    if (existing) return { doc, pdf: existing };
    if (doc.status === 'exported' && hasPagedTradePreview(doc.type))
      throw fault(503, '该版本的原始 PDF 暂时不可用');
    const pdf = await render(doc);
    return this.transaction(() => {
      const saved = this.storedPdf(id);
      if (saved) return { doc: this.read(user, id), pdf: saved };
      const time = now();
      this.db.prepare('INSERT INTO trade_document_pdf VALUES(?,?,?)').run(this.scope, id, pdf);
      this.db
        .prepare(
          `UPDATE trade_documents SET status='exported',exported_at=?,updated_at=?,version=version+1 WHERE scope=? AND id=?`,
        )
        .run(time, time, this.scope, id);
      return { doc: this.read(user, id), pdf };
    });
  }

  count(user, filters = new URLSearchParams()) {
    const { where, values } = this.filter(user, filters);
    return this.db.prepare('SELECT count(*) AS n' + where).get(...values).n;
  }
}
