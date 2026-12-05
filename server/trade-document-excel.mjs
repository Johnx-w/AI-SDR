import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  canExportDocument,
  documentAmount,
  documentTitles,
} from '../src/domain/trade-document-rules.mjs';
import { sendStoredFile } from './file-response.mjs';
import { workbookType } from './product-workbooks.mjs';
import { tradeDocumentError as fault } from './trade-documents.mjs';

const templates = [
  {
    id: 'universal',
    name: '通用动态单据',
    types: Object.keys(documentTitles),
    maxItems: 80,
    shape: 'sales',
    color: '214762',
    productImages: true,
  },
  {
    id: 'packing',
    name: '装箱单',
    types: ['PL', 'SHIPPING'],
    maxItems: 80,
    shape: 'packing',
    color: '4D4774',
    productImages: true,
  },
  {
    id: 'invoice-dual',
    name: '形式发票（美元／欧元）',
    types: ['PI', 'CI'],
    maxItems: 80,
    shape: 'sales',
    color: '2C5168',
    productImages: true,
  },
  {
    id: 'invoice-fields',
    name: '形式发票（字段版）',
    types: ['PI', 'CI'],
    maxItems: 80,
    shape: 'invoice',
    color: '375A56',
    productImages: true,
  },
  {
    id: 'quote',
    name: '蓝色报价单',
    types: ['QUOTATION', 'PI'],
    maxItems: 11,
    shape: 'sales',
    color: '164F88',
    productImages: true,
  },
  {
    id: 'supplier',
    name: '供应商加工任务单',
    types: ['CONTRACT'],
    maxItems: 8,
    shape: 'supplier',
    color: '4A5467',
    productImages: true,
  },
  {
    id: 'contract',
    name: '蓝灰采购合同',
    types: ['CONTRACT'],
    maxItems: 10,
    shape: 'contract',
    color: '41546A',
    productImages: false,
  },
];
const selections = ['letterhead', 'stamp', 'signature', 'productImages'];
const defaults = {
  templateId: 'universal',
  letterhead: true,
  stamp: false,
  signature: false,
  productImages: false,
};
const itemKey = (item) => [item.catalogId, item.model, item.product].join('\n');
const stampTime = () => new Date().toISOString();
const stores = new WeakMap();
const blank = (value) => value ?? '';
const numberFormat = '#,##0.00';
const selling = [
  ['product', 'Product', 29],
  ['model', 'Model', 18],
  ['quantity', 'Qty', 11],
  ['unit', 'Unit', 10],
  ['unitPrice', 'Unit price', 16],
  ['amount', 'Amount', 16],
];
const itemColumns = {
  sales: selling,
  invoice: [
    selling[0],
    selling[1],
    ['sku', 'SKU', 15],
    ['originCountry', 'Origin', 14],
    ...selling.slice(2),
  ],
  packing: [
    ['product', 'Product', 28],
    ['model', 'Model', 18],
    ['quantity', 'Qty', 10],
    ['unit', 'Unit', 9],
    ['packageCount', 'Packages', 12],
    ['dimensions', 'Dimensions', 13],
    ['netWeight', 'Net kg', 11],
    ['grossWeight', 'Gross kg', 11],
  ],
  supplier: [
    ['product', '品名', 26],
    ['model', '型号', 17],
    ['material', '材质', 15],
    ['finish', '表面处理', 15],
    ['quantity', '数量', 10],
    ['unit', '单位', 9],
    ['unitPrice', '单价', 14],
    ['amount', '金额', 14],
  ],
  contract: [
    ['product', 'Material', 29],
    ['model', 'Specification', 19],
    ['sku', 'SKU', 14],
    ...selling.slice(2),
  ],
};
const metadata = (doc) => [
  ['Document no.', doc.number],
  ['Revision', String(doc.revision)],
  ['Issue date', doc.issueDate],
  ['Valid until', doc.validityDate],
  ['Seller', doc.seller.name],
  ['Seller address', doc.seller.address],
  ['Seller contact', doc.seller.contact],
  ['Seller phone', doc.seller.phone],
  ['Seller email', doc.seller.email],
  ['Seller tax ID', doc.seller.taxNo],
  ['Buyer', doc.buyer],
  ['Buyer address', doc.buyerAddress],
  ['Buyer contact', doc.buyerContact],
  ['Buyer phone', doc.buyerPhone],
  ['Buyer email', doc.buyerEmail],
  ['Buyer tax ID', doc.buyerTaxNo],
  ['Order no.', doc.orderNo],
  ['Purchase reference', doc.purchaseRef],
];
const terms = (doc) => [
  ['Currency', doc.currency],
  ['Incoterm', doc.incoterm],
  ['Payment terms', doc.paymentTerm],
  ['Shipping method', doc.shippingMethod],
  ['Delivery', doc.deliveryTime],
  ['Port of loading', doc.portLoading],
  ['Port of discharge', doc.portDischarge],
  ['Consignee', doc.consigneeAddress],
  ['Bank details', doc.seller.bankInfo],
  ['Notes', doc.notes],
];

function templateFor(doc, id) {
  const template = templates.find((item) => item.id === id && item.types.includes(doc.type));
  if (!template) throw fault(400, '当前单据类型不支持此 Excel 模板。');
  if (doc.items.length > template.maxItems)
    throw fault(
      400,
      '此 Excel 模板最多支持 ' + template.maxItems + ' 条明细，请选择通用动态单据。',
    );
  return template;
}

function makeSheet(doc, template, options, images, name, prices) {
  const columns = [...itemColumns[template.shape]];
  if (options.productImages && template.productImages)
    columns.splice(2, 0, ['image', template.shape === 'supplier' ? '产品图片' : 'Image', 15]);
  const rows = [],
    artwork = [];
  const push = (kind, values) => {
    rows.push({ kind, values });
    return rows.length;
  };
  push('title', [doc.title || documentTitles[doc.type]]);
  if (options.letterhead && doc.seller.letterhead) {
    const row = push('asset', ['Letterhead']);
    artwork.push({
      row,
      col: 2,
      src: doc.seller.letterhead,
      label: '抬头',
      width: 162,
      height: 38,
    });
  }
  metadata(doc)
    .filter(([, value]) => !!value)
    .forEach((values) => push('meta', values));
  if (!prices && columns.some(([key]) => key === 'amount'))
    push('notice', [
      'Pricing is held in ' + doc.currency + '. No currency conversion was applied.',
    ]);
  push(
    'header',
    columns.map(([, title]) => title),
  );
  const first = rows.length + 1;
  const quantityColumn = columns.findIndex(([key]) => key === 'quantity');
  const unitPriceColumn = columns.findIndex(([key]) => key === 'unitPrice');
  const amountColumn = columns.findIndex(([key]) => key === 'amount');
  function letter(col) {
    return String.fromCharCode(65 + col);
  }
  for (const item of doc.items) {
    const row = rows.length + 1;
    const data = columns.map(([key], i) => {
      if (key === 'image') {
        const src = images[itemKey(item)];
        if (src) artwork.push({ row, col: i + 1, src, label: '商品图片', width: 70, height: 48 });
        return '';
      }
      if ((key === 'unitPrice' || key === 'amount') && !prices) return '';
      if (key === 'amount')
        return {
          formula:
            'ROUND(' + letter(quantityColumn) + row + '*' + letter(unitPriceColumn) + row + ',2)',
          result: documentAmount(item.quantity, item.unitPrice),
        };
      return blank(item[key]);
    });
    push('item', data);
  }
  if (prices && amountColumn !== -1) {
    const total = Array(columns.length).fill('');
    total[0] = 'Total ' + doc.currency;
    total[amountColumn] = {
      formula:
        'ROUND(SUM(' +
        letter(amountColumn) +
        first +
        ':' +
        letter(amountColumn) +
        rows.length +
        '),2)',
      result: doc.total,
    };
    push('total', total);
  } else if (template.shape === 'packing') {
    const keys = new Set(['packageCount', 'netWeight', 'grossWeight']);
    const total = columns.map(([key], i) =>
      keys.has(key)
        ? {
            formula: 'SUM(' + letter(i) + first + ':' + letter(i) + rows.length + ')',
            result: doc.items.reduce((sum, item) => sum + (item[key] || 0), 0),
          }
        : i === 0
          ? 'Packing totals'
          : '',
    );
    push('total', total);
  }
  terms(doc)
    .filter(([, value]) => !!value)
    .forEach((values) => push('meta', values));
  if (template.shape === 'supplier') {
    push('meta', ['生产确认', '']);
    push('meta', ['质检与包装要求', '']);
  }
  if (template.shape === 'contract') {
    push('meta', ['Quality requirements', '']);
    push('meta', ['Confidentiality and signatures', '']);
  }
  for (const [key, label] of [
    ['stamp', '印章'],
    ['signature', '签名'],
  ]) {
    if (!options[key] || !doc.seller[key]) continue;
    const row = push('asset', [key === 'stamp' ? 'Stamp' : 'Signature']);
    artwork.push({ row, col: 2, src: doc.seller[key], label, width: 120, height: 43 });
  }
  return {
    name,
    color: template.color,
    columns: columns.map(([, title, width]) => ({ title, width })),
    rows,
    artwork,
  };
}

function makePreview(doc, options, images) {
  const template = templateFor(doc, options.templateId);
  let names = [
    template.shape === 'packing'
      ? 'Packing List'
      : template.shape === 'supplier'
        ? '加工任务单'
        : template.shape === 'contract'
          ? 'Purchase Contract'
          : 'Document',
  ];
  if (template.id === 'invoice-dual') {
    names = ['USD', 'EUR'];
    if (names.includes(doc.currency))
      names = [doc.currency, ...names.filter((currency) => currency !== doc.currency)];
    else names.unshift('Document Currency');
  }
  const sheets = names.map((name) =>
    makeSheet(
      doc,
      template,
      options,
      images,
      name,
      template.id !== 'invoice-dual' || name === doc.currency || name === 'Document Currency',
    ),
  );
  return { template: template.id, sheets };
}

async function writePreview(preview) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  book.creator = 'ShadeFlow';
  book.calcProperties.fullCalcOnLoad = true;
  for (const sheet of preview.sheets) {
    const page = book.addWorksheet(sheet.name, {
      pageSetup: {
        paperSize: 9,
        orientation: sheet.columns.length >= 8 ? 'landscape' : 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
      },
    });
    page.columns = sheet.columns.map(({ width }) => ({ width }));
    let heading;
    for (const { kind, values } of sheet.rows) {
      const row = page.addRow(values);
      const merged = ['title', 'notice', 'meta'].includes(kind);
      if (merged)
        page.mergeCells(row.number, kind === 'meta' ? 2 : 1, row.number, sheet.columns.length);
      if (kind === 'header') heading = row.number;
      if (kind === 'title') row.height = 30;
      if (kind === 'meta') {
        const lines = String(values[1] || '')
          .split('\n')
          .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 80)), 0);
        row.height = Math.min(250, Math.max(18, lines * 15));
      }
      if (kind === 'item')
        row.height = Math.min(
          110,
          Math.max(
            21,
            ...values
              .filter((value) => typeof value === 'string')
              .map((value) => Math.ceil(value.length / 23) * 15),
          ),
        );
      for (let col = 1; col <= sheet.columns.length; col++) {
        const cell = row.getCell(col);
        cell.alignment = { vertical: 'middle', wrapText: true };
        if (kind === 'title' || kind === 'header') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + sheet.color } };
          cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: kind === 'title' ? 17 : 11 };
        } else if (kind === 'total' || (kind === 'meta' && col === 1)) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF1F5' } };
          cell.font = { bold: true, color: { argb: 'FF233143' } };
        } else if (kind === 'item') {
          cell.border = { bottom: { style: 'thin', color: { argb: 'FFDDE5EF' } } };
        }
        if (typeof cell.value === 'object' && cell.value && 'formula' in cell.value)
          cell.numFmt = numberFormat;
        if (kind === 'item' && ['Unit price', '单价'].includes(sheet.columns[col - 1].title))
          cell.numFmt = numberFormat;
      }
    }
    for (const { row, col, src, width, height } of sheet.artwork) {
      const [, extension, base64] = src.match(/^data:image\/(png|jpeg);base64,(.+)$/) || [];
      if (!extension) continue;
      const id = book.addImage({ base64, extension });
      page.getRow(row).height = Math.max(page.getRow(row).height || 0, height * 0.8);
      page.addImage(id, {
        tl: { col: col - 1 + 0.05, row: row - 1 + 0.05 },
        ext: { width, height },
        editAs: 'oneCell',
      });
    }
    if (heading) {
      page.pageSetup.printTitlesRow = heading + ':' + heading;
      page.views = [{ state: 'frozen', ySplit: heading }];
    }
    page.pageSetup.printArea = 'A1:' + page.getColumn(sheet.columns.length).letter + page.rowCount;
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function snapshots(doc, knowledge) {
  const result = {};
  if (!knowledge) return result;
  const catalog = knowledge();
  for (const item of doc.items) {
    if (!item.catalogId || !item.model || itemKey(item) in result) continue;
    const product = catalog.get(item.catalogId);
    if (
      !product ||
      product.status !== 'approved' ||
      (product.effectiveDate && product.effectiveDate > stampTime().slice(0, 10)) ||
      !product.documentIds?.length
    )
      continue;
    const photos = catalog.db
      .prepare(
        `SELECT jpeg FROM workbook_image_assets WHERE document_id IN (SELECT value FROM json_each(?))
      AND active=1 AND slot='主图' AND item=? COLLATE NOCASE LIMIT 2`,
      )
      .all(JSON.stringify(product.documentIds), item.model);
    if (photos.length !== 1) continue;
    try {
      const bytes = await sharp(photos[0].jpeg, { limitInputPixels: 4e6 })
        .resize(160, 100, { fit: 'inside' })
        .jpeg({ quality: 80 })
        .toBuffer();
      result[itemKey(item)] = 'data:image/jpeg;base64,' + bytes.toString('base64');
    } catch {}
  }
  return result;
}

class TradeExcel {
  constructor(documents) {
    this.db = documents.db;
    this.documents = documents;
    this.scope = documents.scope;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS trade_document_excel_config (
        scope TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, options TEXT NOT NULL, images TEXT NOT NULL,
        PRIMARY KEY(scope,id)
      );
      CREATE TABLE IF NOT EXISTS trade_document_excel_exports (
        scope TEXT NOT NULL, id TEXT NOT NULL, preview_key TEXT NOT NULL, name TEXT NOT NULL,
        exported_at TEXT NOT NULL, file BLOB NOT NULL,
        PRIMARY KEY(scope,id,preview_key)
      );
    `);
  }

  config(doc) {
    const saved = this.db
      .prepare(
        'SELECT revision,options,images FROM trade_document_excel_config WHERE scope=? AND id=?',
      )
      .get(this.scope, doc.id);
    return {
      revision: saved?.revision || 0,
      options: saved ? JSON.parse(saved.options) : defaults,
      images: saved ? JSON.parse(saved.images) : {},
    };
  }

  async save(doc, input, knowledge) {
    templateFor(doc, input?.options?.templateId);
    if (!selections.every((field) => typeof input.options[field] === 'boolean'))
      throw fault(400, 'Excel 导出配置格式无效。');
    const options = {
      templateId: input.options.templateId,
      ...Object.fromEntries(selections.map((field) => [field, input.options[field]])),
    };
    if (!templateFor(doc, options.templateId).productImages && options.productImages)
      throw fault(400, '此模板不包含商品图片栏。');
    const images = options.productImages ? await snapshots(doc, knowledge) : {};
    return this.documents.transaction(() => {
      if (
        input.revision !== this.config(doc).revision ||
        doc.version !== input.documentVersion ||
        doc.version !==
          this.db
            .prepare('SELECT version FROM trade_documents WHERE scope=? AND id=?')
            .get(this.scope, doc.id)?.version
      )
        throw fault(409, 'Excel 配置或单据版本已变化，请重新读取。');
      this.db
        .prepare(
          `INSERT INTO trade_document_excel_config VALUES(?,?,?,?,?)
        ON CONFLICT(scope,id) DO UPDATE SET revision=excluded.revision,options=excluded.options,images=excluded.images`,
        )
        .run(
          this.scope,
          doc.id,
          input.revision + 1,
          JSON.stringify(options),
          JSON.stringify(images),
        );
    });
  }

  view(doc, approvalRequired) {
    const { options, revision, images } = this.config(doc);
    const preview = makePreview(doc, options, images);
    const key = createHash('sha256')
      .update(JSON.stringify([doc.id, doc.version, revision, preview]))
      .digest('hex');
    return {
      revision,
      documentVersion: doc.version,
      options,
      preview,
      key,
      canExport: !approvalRequired || canExportDocument(doc.status),
      approvalRequired,
      templates: templates.filter(({ types }) => types.includes(doc.type)),
      imagesFound: Object.keys(images).length,
    };
  }

  async download(doc, view, previewKey) {
    if (!view.canExport) throw fault(409, '当前工作区要求此版本审批通过后才能导出 Excel。');
    if (view.key !== previewKey) throw fault(409, '当前预览已变化，请重新读取 Excel 预览。');
    const existing = this.db.prepare(
      'SELECT name,length(file) AS size FROM trade_document_excel_exports WHERE scope=? AND id=? AND preview_key=?',
    );
    const values = [this.scope, doc.id, view.key];
    const old = existing.get(...values);
    if (old) return old;
    const bytes = await writePreview(view.preview);
    const name = doc.number.replace(/[\\/:*?"<>|]/g, '-') + '-' + view.options.templateId + '.xlsx';
    return this.documents.transaction(() => {
      if (
        doc.version !==
          this.db
            .prepare('SELECT version FROM trade_documents WHERE scope=? AND id=?')
            .get(this.scope, doc.id)?.version ||
        this.config(doc).revision !== view.revision
      )
        throw fault(409, '预览期间单据或导出配置已变化，请重新读取。');
      this.db
        .prepare('INSERT OR IGNORE INTO trade_document_excel_exports VALUES(?,?,?,?,?,?)')
        .run(...values, name, stampTime(), bytes);
      return existing.get(...values);
    });
  }
}

export async function handleTradeExcel({
  path,
  method,
  viewer,
  documents,
  request,
  response,
  readJson,
  reply,
  services,
}) {
  const match = path.match(/^\/([a-f0-9-]{36})\/excel(?:\/(export))?$/);
  if (!match) throw fault(404, 'Excel 导出入口不存在。');
  const [, id, action] = match;
  const doc = documents.read(viewer, id);
  let excel = stores.get(documents);
  if (!excel) {
    excel = new TradeExcel(documents);
    stores.set(documents, excel);
  }
  const approval = services.env.TRADE_DOCUMENT_EXCEL_REQUIRE_APPROVAL === 'true';
  if (method === 'GET' && !action) return reply(excel.view(doc, approval));
  if (method === 'PUT' && !action) {
    await excel.save(doc, await readJson(request), services.knowledge);
    return reply(excel.view(doc, approval));
  }
  if (method === 'POST' && action === 'export') {
    const { key } = (await readJson(request)) || {};
    const view = excel.view(doc, approval);
    const file = await excel.download(doc, view, key);
    response.setHeader('X-ShadeFlow-Workbook-Version', view.key);
    return sendStoredFile(
      request,
      response,
      { ...file, contentType: workbookType },
      true,
      (start, count) =>
        excel.db
          .prepare(
            'SELECT substr(file,?,?) AS bytes FROM trade_document_excel_exports WHERE scope=? AND id=? AND preview_key=?',
          )
          .get(start, count, excel.scope, doc.id, view.key).bytes,
    );
  }
  throw fault(405, 'Excel 操作不支持。');
}
