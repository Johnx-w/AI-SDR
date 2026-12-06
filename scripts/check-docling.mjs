import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { convertDocument } from '../server/docling.mjs';
import { readSupplierQuote } from '../server/supplier-workbooks.mjs';

// Release installations include an offline interpreter and parser. Check them before activation.
if (
  existsSync(new URL('../server/docling/reader-linux', import.meta.url)) ||
  process.env.DOCLING_PYTHON
) {
  const result = await convertDocument(Buffer.from('# Docling runtime check'), 'md');
  assert.ok(result.blocks.some((b) => b.text === 'Docling runtime check'));
  for (const extension of ['pdf', 'docx']) {
    const bytes = readFileSync(
      new URL('../tests/fixtures/quote-table.' + extension, import.meta.url),
    );
    const quote = await convertDocument(bytes, extension, { quote: true });
    assert.equal(quote.rows?.length, 1, quote.error ?? extension);
    assert.equal(quote.rows[0].images.length, 1, extension);
  }
  const workbook = readFileSync(new URL('../tests/fixtures/quote-table.xlsx', import.meta.url));
  const excel = await readSupplierQuote(workbook);
  assert.equal(excel.rows.length, 1);
  const [[sheet, number, model, cells]] = excel.rows;
  const price = JSON.parse(cells).find((cell) => cell.field === '参考价格');
  assert.deepEqual(
    [sheet, number, model, price?.value, price?.ref],
    ['Supplier', 3, 'QF-019', '2.750', 'E3'],
  );
  assert.deepEqual(
    excel.figures.map((figure) => figure.source),
    ['Supplier!A3'],
  );
  assert.ok(excel.figures[0].jpeg.length);
}
