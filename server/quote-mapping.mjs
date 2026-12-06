import { createHmac, randomBytes } from 'node:crypto';
import ExcelJS from 'exceljs';
import { readSupplierQuote } from './supplier-workbooks.mjs';
import {
  loadQuoteRevision,
  refreshQuoteRevision,
  sealQuoteRevision,
} from './supplier-quote-revisions.mjs';
import { reconcileSupplierQuoteState, supplierQuoteSummary } from './supplier-quote-review.mjs';

const previewKey = randomBytes(32);
const fail = (status, message) => Object.assign(new Error(message), { status });

export async function quoteTemplate() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('供应商报价', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: '完整型号', width: 19, style: { numFmt: '@' } },
    { header: '品名', width: 23 },
    { header: '配置', width: 20 },
    { header: '对客参考价', width: 17 },
    { header: '币种', width: 13 },
    { header: '计价单位', width: 14 },
    { header: '起订数量', width: 15 },
    { header: '适用条件', width: 29 },
    { header: '配图', width: 21 },
  ];
  sheet.properties.defaultRowHeight = 44;
  sheet.getRow(1).height = 26;
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF253655' } };
  sheet.getCell('A1').note = '填写供应商原样的完整型号，保留前导零和后缀。每行填写一个型号和配置。';
  sheet.getCell('D1').note = '只填写对客参考价的金额；币种和计价单位写入各自的列。';
  sheet.getCell('H1').note = '填写影响报价的其他条件，例如数量档、交货范围。';
  sheet.getCell('I1').note = '同一款的产品图放入同行的配图格，图片保持在该格边界内。';
  return Buffer.from(await book.xlsx.writeBuffer());
}

const sample = (row) =>
  row && {
    cells: Object.fromEntries(
      row.cells
        .filter((c) =>
          ['型号或品名', '配置', '参考价格', '币种', '单位', '起订量', '适用条件'].includes(
            c.field,
          ),
        )
        .map((c) => [c.field, c.value]),
    ),
    issues: row.cells[0].quote.issues,
  };

export async function mapQuoteRegion(library, id, document, request) {
  const { version, region, mapping, token } = request ?? {};
  const current = () => {
    const p = library.get(id);
    if (version !== p.version || p.status === 'archived' || p.documentIds?.[0] !== document)
      throw fail(409, '素材已变更，请重新打开当前版本。');
    return p;
  };
  const p = current();
  const doc = library.k.documents.list(id).find((d) => d.id === document);
  const known = doc?.extraction?.quoteRegions;
  const before = known?.find((item) => item.id === region);
  if (!before) throw fail(404, '报价区域不存在');
  const expected = createHmac('sha256', previewKey)
    .update(JSON.stringify([id, document, version, region, mapping]))
    .digest('hex');
  if (token !== undefined && token !== expected) throw fail(409, '请重新预览映射后再确认。');
  const result = await readSupplierQuote(library.k.documents.workbookBytes(id, document), {
    known,
    update: { region, mapping, preview: token === undefined },
  });
  const next = result.extraction.quoteRegions.find((item) => item.id === region);
  const rowSheet = before.rowSheet || before.sheet;
  const previousRows = library.db
    .prepare(
      'SELECT row_number, data FROM product_workbook_rows WHERE document_id=? AND sheet=? AND row_number BETWEEN ? AND ?',
    )
    .all(document, rowSheet, before.mapping.dataStart, before.mapping.dataEnd)
    .map((row) => ({ number: row.row_number, cells: JSON.parse(row.data) }))
    .filter((row) => row.cells[0]?.quote?.regionId === region);
  const incoming = result.rows
    .map(([, number, , json]) => ({ number, cells: JSON.parse(json) }))
    .filter((row) => row.cells[0]?.quote?.regionId === region);
  const oldByNumber = new Map(previousRows.map((row) => [row.number, row]));
  const newByNumber = new Map(incoming.map((row) => [row.number, row]));
  const context = (row) =>
    JSON.stringify([
      row.cells[0].quote.conflicts,
      row.cells
        .filter((cell) => ['配置', '币种', '单位', '起订量', '适用条件'].includes(cell.field))
        .map((cell) => [cell.field, cell.value, cell.sourceRef, cell.raw, cell.formula]),
    ]);

  const affected = [];
  for (const edit of p.cellEdits || []) {
    if (edit.documentId !== document || edit.sheet !== rowSheet) continue;
    const number = Number(edit.ref.match(/\d+$/u)?.[0]);
    const oldRow = oldByNumber.get(number),
      newRow = newByNumber.get(number);
    const original = oldRow?.cells.find((cell) => cell.ref === edit.ref);
    if (!original) continue;
    const candidate = newRow?.cells.find((cell) => cell.ref === edit.ref);
    const originalEvidenceRow = Number(edit.sourceRef?.match(/\d+$/u)?.[0]);
    const { headerStart, headerEnd, dataStart, dataEnd } = next.mapping;
    const scopedEvidence =
      edit.kind !== 'correction' ||
      originalEvidenceRow === number ||
      (originalEvidenceRow >= headerStart && originalEvidenceRow <= headerEnd) ||
      (originalEvidenceRow >= dataStart && originalEvidenceRow <= dataEnd);
    if (
      candidate &&
      scopedEvidence &&
      original.field === candidate.field &&
      original.value === candidate.value &&
      original.raw === candidate.raw &&
      original.formula === candidate.formula &&
      original.sourceRef === candidate.sourceRef &&
      oldRow.cells[0].value === newRow.cells[0].value &&
      context(oldRow) === context(newRow)
    )
      continue;
    affected.push({
      ...edit,
      field: original.field,
      original: original.value,
      candidate: candidate?.value,
      model: oldRow.cells[0].value,
      revision: p.version,
    });
  }
  if (token === undefined) {
    const complete = incoming.find((row) => !row.cells[0].quote.issues.length);
    const pending = incoming.find((row) => row.cells[0].quote.issues.length);
    const examples = [
      ...new Set(
        [complete, pending, incoming[0], ...previousRows.slice(0, 2)]
          .filter(Boolean)
          .map((row) => row.number),
      ),
    ].slice(0, 4);
    return {
      token: expected,
      affected,
      samples: examples.map((number) => ({
        before: sample(oldByNumber.get(number)),
        after: sample(newByNumber.get(number)),
      })),
    };
  }
  const rows = result.rows.filter(([, , , data]) => JSON.parse(data)[0]?.quote.regionId === region);
  library.db.exec('BEGIN IMMEDIATE');
  try {
    current();
    if (affected.length) next.reviewEdits = [...(next.reviewEdits || []), ...affected];
    library.k.documents.saveExtraction(document, { ...result, rows }, true, region);
    const invalid = new Set(affected.map((entry) => entry.ref));
    const product = {
      ...p,
      cellEdits: (p.cellEdits || []).filter(
        (edit) => edit.documentId !== document || edit.sheet !== rowSheet || !invalid.has(edit.ref),
      ),
    };
    product.quoteReviewSet = reconcileSupplierQuoteState(library.db, product, document);
    const summary = supplierQuoteSummary(library.db, product, {
      id: document,
      extraction: result.extraction,
    });
    const revision = loadQuoteRevision(library.db, product);
    if (revision) {
      const refreshed = refreshQuoteRevision(
        library.db,
        product,
        { id: document, extraction: result.extraction },
        revision,
      );
      product.quoteRevisionSet = sealQuoteRevision(library.db, product, refreshed);
    }
    const updated = library.k.save(
      {
        ...product,
        status: summary.eligible || (revision && p.status === 'approved') ? 'approved' : 'draft',
      },
      { expectedVersion: version, reviewedDocumentItems: true },
    );
    library.db.exec('COMMIT');
    return {
      version: updated.version,
      warning: affected.length ? affected.length + ' 处原校对需要复核。' : '',
    };
  } catch (error) {
    library.db.exec('ROLLBACK');
    throw error;
  }
}
