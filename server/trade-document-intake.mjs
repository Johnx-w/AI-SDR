import * as XLSX from 'xlsx/xlsx.mjs';
import sharp from 'sharp';
import { DomUtils, parseDocument } from 'htmlparser2';
import { checkOfficeArchive, workbookType } from './product-workbooks.mjs';
import { withPdf } from './parameter-extraction.mjs';
import { officialKey, request, uploadBody } from './deepseek-materials.mjs';
import { tradeDocumentError as fault } from './trade-documents.mjs';
import { documentAmount } from '../src/domain/trade-document-rules.mjs';

export const importLimit = 8 * 1024 * 1024;
const formats = {
  csv: 'text/csv',
  xls: 'application/vnd.ms-excel',
  xlsx: workbookType,
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
const documentTypes = [
  ['QUOTATION', /\b(?:quotation|quote)\b|报价/iu],
  ['PI', /\b(?:proforma invoice|pro forma invoice|pi)\b|形式发票/iu],
  ['CI', /\b(?:commercial invoice|ci)\b|商业发票/iu],
  ['PL', /\b(?:packing list|pl)\b|装箱单/iu],
  ['PO', /\b(?:purchase order|po)\b|采购订单/iu],
  ['CONTRACT', /\b(?:sales contract|purchase contract)\b|销售合同|采购合同/iu],
  ['COO', /\b(?:certificate of origin|coo)\b|原产地证/iu],
  ['SHIPPING', /\bshipping (?:advice|notice)\b|装运通知/iu],
  ['MARKS', /\bshipping marks\b|运输唛头/iu],
  ['CUSTOMS', /\b(?:customs declaration|customs)\b|报关/iu],
];
const fields = {
  number: [
    'document number',
    'document no',
    'quote no',
    'invoice no',
    'quotation no',
    'quotation number',
    'no',
    '单据编号',
    '报价编号',
    '发票号',
    '发票编号',
    '编号',
  ],
  title: ['document title', 'title', '单据标题', '标题'],
  issueDate: ['issue date', 'invoice date', 'date', '日期', '制单日期', '签发日期', '开票日期'],
  validityDate: ['valid until', 'validity date', 'expiry date', '有效期', '有效日期'],
  buyer: [
    'buyer',
    'customer',
    'bill to',
    'sold to',
    '买方',
    '客户',
    '买方名称',
    '买方公司',
    '客户名称',
  ],
  buyerAddress: ['buyer address', 'billing address', '买方地址', '客户地址'],
  buyerContact: ['buyer contact', 'attention', 'contact person', '买方联系人', '联系人'],
  buyerPhone: ['buyer phone', 'buyer tel', '买方电话'],
  buyerEmail: ['buyer email', '买方邮箱'],
  buyerTaxNo: ['buyer tax id', '买方税号'],
  seller: ['seller', 'supplier', 'exporter', '卖方', '卖方公司', '供应商', '出口商'],
  sellerAddress: ['seller address', 'supplier address', '卖方地址', '供应商地址'],
  bankInfo: ['bank details', 'bank info', 'bank account', '银行资料', '银行信息'],
  currency: ['currency', '币种', '货币'],
  incoterm: ['incoterm', 'incoterms', 'trade terms', '贸易条款'],
  paymentTerm: ['payment terms', 'payment term', '付款条款', '付款方式'],
  shippingMethod: ['shipping method', 'shipment method', '运输方式'],
  portLoading: ['port of loading', 'port loading', '装运港', '装货港'],
  portDischarge: ['port of discharge', 'destination port', '目的港', '卸货港'],
  orderNo: ['order no', 'order number', '订单号'],
  purchaseRef: ['purchase ref', 'purchase reference', '采购参考'],
  deliveryTime: ['delivery time', 'delivery date', '交货时间', '交货日期'],
  consigneeAddress: ['consignee address', '收货地址'],
  notes: ['notes', 'remarks', '备注'],
  declared: ['total', 'grand total', 'total amount', 'total payable', '总计', '合计', '总额'],
};
const itemFields = {
  product: [
    'product',
    'description',
    'product description',
    'product name',
    'item',
    'item description',
    'goods description',
    '品名',
    '名称',
    '产品',
    '产品名称',
    '货物描述',
    '商品',
    '商品名称',
    '描述',
  ],
  model: ['model', 'model no', 'part no', '型号', '规格型号'],
  sku: ['sku', 'item code', '货号'],
  material: ['material', '材质'],
  finish: ['finish', 'surface treatment', '表面处理', '颜色'],
  hsCode: ['hs', 'hs code', '商品编码', '海关编码'],
  originCountry: ['country of origin', 'origin', 'origin country', '原产国', '产地'],
  quantity: ['quantity', 'qty', '数量'],
  unit: ['unit', 'uom', '单位'],
  unitPrice: ['unit price', 'unit cost', 'price', '单价'],
  amount: ['amount', 'line total', 'total', '小计', '金额'],
  netWeight: ['net weight', 'net weight kg', '净重', '净重 kg'],
  grossWeight: ['gross weight', 'gross weight kg', '毛重', '毛重 kg'],
  packageCount: ['packages', 'cartons', 'package count', '包装件数', '箱数'],
  dimensions: ['dimensions', 'size', '包装尺寸', '尺寸'],
};
const label = (value) =>
  String(value || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[.：:]+$/gu, '')
    .replace(/\s+/gu, ' ');
const invert = (entries) =>
  new Map(
    Object.entries(entries).flatMap(([key, aliases]) => aliases.map((alias) => [alias, key])),
  );
const documentLabels = invert(fields);
const itemLabels = invert(itemFields);
const cell = (value, limit = 400) =>
  String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '')
    .trim()
    .slice(0, limit);
function number(value) {
  const str = cell(value)
    .replace(/^(?:[A-Z]{3}|[$¥€£])\s*/i, '')
    .replace(/\s*(?:[A-Z]{3}|[$¥€£])$/i, '');
  const normalized = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(str) ? str.replaceAll(',', '') : str;
  const n = /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
  return Number.isFinite(n) && n <= 1e9 ? n : null;
}
function date(value) {
  const normalized = value.replace(/[/.]/g, '-');
  const match = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return '';
  const formatted = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0');
  return Number.isFinite(Date.parse(formatted)) &&
    new Date(formatted).toISOString().slice(0, 10) === formatted
    ? formatted
    : '';
}

export async function tradeImportSource(fileName, mode, bytes) {
  const name = String(fileName || '').normalize('NFC');
  if (
    !name ||
    name.length > 200 ||
    /[\\/:\u0000-\u001f]/u.test(name) ||
    !bytes.length ||
    bytes.length > importLimit
  )
    throw fault(400, '文件名无效，或文件超过 8 MB');
  const extension = name.split('.').at(-1).toLowerCase();
  const contentType = formats[extension];
  if (mode === 'ocr') {
    if (!['png', 'jpg', 'jpeg', 'webp'].includes(extension))
      throw fault(415, 'OCR 识别支持 PNG、JPEG 和 WebP 图片');
    try {
      const meta = await sharp(bytes, { limitInputPixels: 24_000_000 }).metadata();
      if (
        'image/' + meta.format !== contentType ||
        !meta.width ||
        !meta.height ||
        meta.width * meta.height > 24_000_000 ||
        meta.pages > 1
      )
        throw Error('不支持的图片格式');
    } catch {
      throw fault(415, '图片内容与类型不符，或尺寸超过 2400 万像素');
    }
  } else {
    const signature = bytes.subarray(0, 8).toString('hex');
    const csv = extension === 'csv' && !bytes.subarray(0, 65536).includes(0);
    const valid =
      csv ||
      (extension === 'xlsx' && signature.startsWith('504b0304')) ||
      (extension === 'xls' && signature === 'd0cf11e0a1b11ae1') ||
      (extension === 'pdf' && bytes.subarray(0, 5).toString('ascii') === '%PDF-');
    if (!valid) throw fault(415, '导入分析支持实际 XLSX、XLS、CSV 或可提取文本的 PDF');
    if (extension === 'xlsx') checkOfficeArchive(bytes);
  }
  return { name, extension, bytes, contentType, size: bytes.length };
}

function textRows(text) {
  const parsed = parseDocument(
    text
      .replace(/<[｜|](?:ref|box)[｜|]>[^<]*<\/[｜|](?:ref|box)[｜|]>/gu, '')
      .replace(/<\/(?:td|th)>/giu, ' | ')
      .replace(/<\/tr>/giu, '\n')
      .replace(/<br\s*\/?\s*>/giu, '\n'),
  );
  const source = DomUtils.textContent(parsed);
  return source
    .split(/\r?\n/u)
    .slice(0, 1000)
    .map((line) => {
      const value = line.trim();
      if (value.includes('|')) {
        const parts = value.split('|');
        if (!parts[0].trim()) parts.shift();
        if (!parts.at(-1)?.trim()) parts.pop();
        return parts.map((part) => cell(part));
      }
      return value.split(/ {2,}|\t/gu).map((part) => cell(part));
    })
    .filter((row) => row.some(Boolean));
}

async function inputSections(file, mode, { env, fetchImpl }) {
  if (mode === 'ocr') {
    if (env.TRADE_DOCUMENT_OCR_ENABLED !== 'true')
      throw fault(503, '单据 OCR 尚未启用，请联系管理员。');
    const key = officialKey(env);
    const bytes = await sharp(file.bytes, { limitInputPixels: 24_000_000 })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    const output = await request(fetchImpl, key, '/v1/tools/ocr', {
      method: 'POST',
      body: uploadBody(
        { bytes, name: 'trade-document.jpg', contentType: 'image/jpeg' },
        'text_recognition',
      ),
    });
    const page = output?.pages?.[0];
    if (
      !page ||
      output.pages.length !== 1 ||
      typeof page.text !== 'string' ||
      !page.text.trim() ||
      page.finish_reason === 'length'
    )
      throw fault(422, 'OCR 未返回完整文字，请核对图片后换件或人工补录。');
    return [{ location: '原件图片', rows: textRows(page.text.slice(0, 100000)) }];
  }
  if (file.extension === 'pdf') {
    try {
      return await withPdf(file.bytes, (doc) => {
        if (doc.getPageCount() > 20) throw fault(413, '文本型 PDF 最多分析 20 页，请先拆分。');
        const sections = [];
        for (const page of doc.pages()) {
          try {
            sections.push({
              location: 'PDF 第 ' + page.number + ' 页',
              rows: textRows(page.getText().slice(0, 100000)),
            });
          } finally {
            page.close();
          }
        }
        if (!sections.some(({ rows }) => rows.flat().some((value) => value.length >= 5)))
          throw fault(422, 'PDF 无法提取文字。扫描件请转成 PNG、JPEG 或 WebP 后进入 OCR 识别。');
        return sections;
      });
    } catch (error) {
      if (error.status) throw error;
      throw fault(422, 'PDF 无法读取，请检查原件是否损坏或加密。');
    }
  }
  try {
    const book = XLSX.read(file.bytes, {
      type: 'buffer',
      raw: true,
      cellFormula: false,
      cellDates: true,
      sheetRows: 1001,
    });
    if (!book.SheetNames.length || book.SheetNames.length > 12)
      throw fault(422, '每份文件支持 1–12 张有效工作表。');
    return book.SheetNames.map((sheet) => {
      const selected = book.Sheets[sheet];
      if (!selected['!ref']) return { location: sheet, rows: [] };
      const range = XLSX.utils.decode_range(selected['!ref']);
      if (range.e.c > 79) throw fault(413, '导入工作表最多读取 80 列，请拆分宽表。');
      if (selected['!fullref'] && XLSX.utils.decode_range(selected['!fullref']).e.r > 1000)
        throw fault(413, '导入工作表最多读取 1000 行，请分拆。');
      const rows = XLSX.utils.sheet_to_json(selected, {
        header: 1,
        raw: false,
        blankrows: true,
        defval: '',
      });
      return {
        location: sheet,
        start: range.s.r,
        rows: rows.map((row) => row.map((value) => cell(value))),
      };
    });
  } catch (error) {
    if (error.status) throw error;
    throw fault(422, '工作表无法读取，请检查原件是否损坏或加密。');
  }
}

function scanFields(rows) {
  const evidence = [],
    draft = {},
    issues = [];
  let declared, exactType;
  const assign = (key, value, location, line) => {
    if (!value || key in draft || (key === 'declared' && declared !== undefined)) return;
    let formatted = value;
    if (key === 'issueDate' || key === 'validityDate') {
      formatted = date(value);
      if (!formatted) issues.push('日期格式待核对 · ' + value);
    }
    if (key === 'currency') formatted = value.match(/\b[A-Z]{3}\b/i)?.[0].toUpperCase() || '';
    if (key === 'declared') declared = number(value);
    else draft[key] = formatted;
    evidence.push({ field: key, value, location, line });
  };
  for (const { values, location, line } of rows) {
    if (!exactType && values.filter(Boolean).length <= 3) {
      const heading = values.find(Boolean) || '';
      exactType = documentTypes.find(([, pattern]) => pattern.test(heading))?.[0];
    }
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (!value) continue;
      const [prefix, ...rest] = value.split(/[:：]/u);
      const key = documentLabels.get(label(prefix));
      if (!key) continue;
      const explicit = rest.join(':').trim();
      const next = values[i + 1];
      if (explicit) assign(key, explicit, location, line);
      else if (next && !documentLabels.has(label(next)) && !itemLabels.has(label(next)))
        assign(key, next, location, line);
    }
  }
  if (exactType) draft.type = exactType;
  return { draft, evidence, declared, issues };
}

function scanItems(rows, known, limit) {
  let columns, previousLocation, lastLine;
  const items = [],
    itemEvidence = [],
    issues = [];
  for (const { values, location, line } of rows) {
    if (previousLocation !== location) {
      columns = undefined;
      previousLocation = location;
    }
    const mapping = values.map((value) => itemLabels.get(label(value)));
    if (
      (mapping.includes('product') || mapping.includes('model')) &&
      ['quantity', 'unitPrice', 'netWeight', 'packageCount'].some((field) =>
        mapping.includes(field),
      )
    ) {
      columns = mapping;
      continue;
    }
    const nonEmpty = values.filter(Boolean);
    const caption = label(nonEmpty[0]);
    if (!columns || !nonEmpty.length || nonEmpty.every((value) => /^[-:]+$/.test(value))) continue;
    if (documentLabels.has(caption) || /^sub[- ]?total|^小计|^footer/i.test(caption)) {
      columns = undefined;
      continue;
    }
    const entries = Object.fromEntries(
      columns.flatMap((field, i) => (field && values[i] ? [[field, values[i]]] : [])),
    );
    if (!entries.product && !entries.model) continue;
    if (nonEmpty.length === 1 && (!lastLine || lastLine + 1 !== line)) continue;
    const numeric = ['quantity', 'unitPrice', 'netWeight', 'grossWeight', 'packageCount'];
    const row = Object.fromEntries(
      Object.entries(entries)
        .filter(([field]) => field !== 'amount')
        .map(([field, value]) => [
          field,
          numeric.includes(field)
            ? (number(value) ?? 0)
            : cell(value, field === 'product' ? 300 : 80),
        ]),
    );
    if (
      row.quantity === undefined ||
      row.unitPrice === undefined ||
      (entries.quantity && number(entries.quantity) === null) ||
      (entries.unitPrice && number(entries.unitPrice) === null)
    )
      issues.push(location + ' 第 ' + line + ' 行的数量或单价待核对。');
    if (known) {
      const printedAmount = number(entries.amount);
      if (
        printedAmount !== null &&
        Math.abs(printedAmount - documentAmount(row.quantity || 0, row.unitPrice || 0)) > 0.01
      )
        issues.push(location + ' 第 ' + line + ' 行原件金额与数量乘单价不一致。');
    }
    items.push(row);
    itemEvidence.push({
      field: '第 ' + items.length + ' 条明细',
      value: nonEmpty.join(' · '),
      location,
      line,
    });
    lastLine = line;
    if (items.length >= limit) {
      issues.push('商品明细最多预填 80 条，请核对原件中的其余行。');
      break;
    }
  }
  return { items, itemEvidence, issues };
}

export async function analyzeTradeImport(file, mode, services) {
  const sections = await inputSections(file, mode, services);
  const rows = sections.flatMap(({ rows, location, start = 0 }) =>
    rows.map((values, index) => ({ location, line: start + index + 1, values })),
  );
  const readings =
    file.extension === 'pdf'
      ? [rows]
      : sections.map(({ location }) => rows.filter((row) => row.location === location));
  const candidates = readings
    .map((group) => {
      const { draft, evidence, declared, issues } = scanFields(group);
      const detail = scanItems(group, true, 80);
      return {
        draft,
        evidence,
        declared,
        issues: [...issues, ...detail.issues],
        ...{ items: detail.items, itemEvidence: detail.itemEvidence },
        group,
      };
    })
    .sort(
      (a, b) =>
        (b.items.length > 0) - (a.items.length > 0) || b.evidence.length - a.evidence.length,
    );
  const best = candidates[0];
  if (!best || !best.group.some(({ values }) => values.some(Boolean)))
    throw fault(422, '文件没有可核对的文字或单元格。');
  const { draft, evidence, declared, issues, items, itemEvidence } = best;
  delete draft.seller;
  delete draft.sellerAddress;
  delete draft.bankInfo;
  const total = items.reduce(
    (sum, item) => sum + documentAmount(item.quantity || 0, item.unitPrice || 0),
    0,
  );
  if (declared !== undefined && declared !== null && Math.abs(total - declared) > 0.01)
    issues.push('原件合计与识别明细计算结果不一致，请人工复核。');
  if (!items.length) issues.push('未识别到结构化商品明细，请对照原件补录。');
  if (sections.length > 1 && file.extension !== 'pdf')
    issues.push('已选择一张匹配的工作表预填，请核对归属。');
  const preview = best.group
    .filter(({ values }) => values.some(Boolean))
    .slice(0, 60)
    .map(({ location, line, values }) => ({
      location,
      line,
      text: values.filter(Boolean).join(' · ').slice(0, 640),
    }));
  return {
    draft: { ...draft, items },
    evidence: [...evidence, ...itemEvidence],
    warnings: [...new Set(issues)],
    preview,
  };
}
