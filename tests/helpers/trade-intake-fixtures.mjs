import * as XLSX from 'xlsx/xlsx.mjs';
import sharp from 'sharp';

export const importSample = {
  number: 'INTAKE-Q1',
  buyer: 'Fixture North Buyer',
  model: 'QR-014',
  qty: 4,
  price: 18.5,
};
export const ocrSample = {
  number: 'OCR-PI1',
  buyer: 'Fixture South Buyer',
  model: 'OCR-092',
  qty: 7,
  price: 12.2,
};
const date = '2026-12-01';
const amount = ({ qty, price }) => Number((qty * price).toFixed(2));
const rowsFor = (sample, type) => [
  [type],
  ['Document number', sample.number],
  ['Buyer', sample.buyer],
  ['Currency', 'USD'],
  ['Issue date', date],
  ['Product', 'Model', 'Quantity', 'Unit', 'Unit price', 'Amount'],
  ['Screen profile', sample.model, sample.qty, 'PCS', sample.price, amount(sample)],
  ['Total', amount(sample)],
];

export async function tradeIntakeFixtures() {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet(rowsFor(importSample, 'Quotation')),
    'Quote source',
  );
  const xlsx = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  const xls = XLSX.write(book, { type: 'buffer', bookType: 'biff8' });
  const csv = Buffer.from(XLSX.utils.sheet_to_csv(book.Sheets['Quote source']));
  const lines = rowsFor(ocrSample, 'PROFORMA INVOICE').map((row) => row.join('  |  '));
  const png = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="760" height="280">' +
        '<rect width="100%" height="100%" fill="white"/>' +
        lines
          .map(
            (line, index) =>
              '<text x="28" y="' +
              (36 + index * 27) +
              '" font-family="Arial" font-size="17">' +
              line +
              '</text>',
          )
          .join('') +
        '</svg>',
    ),
  )
    .png()
    .toBuffer();
  const pdf = textPdf(rowsFor(importSample, 'Quotation').map((row) => row.join('  |  ')));
  return { xlsx, xls, csv, pdf, png };
}

function textPdf(lines) {
  const stream =
    'BT /F1 12 Tf 48 770 Td ' +
    lines
      .map(
        (line, index) =>
          (index ? '0 -22 Td ' : '') + '(' + line.replace(/[()\\]/g, '\\$&') + ') Tj',
      )
      .join('\n') +
    ' ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let output = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(output);
    output += index + 1 + ' 0 obj\n' + object + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n ';
  });
  const start = Buffer.byteLength(output);
  output +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.join('\n') +
    '\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF\n';
  return Buffer.from(output);
}

export function tradeOcrFixture({ failFirst = false } = {}) {
  let fail = failFirst;
  const calls = [];
  return {
    calls,
    async fetch(url, init) {
      if (String(url) !== 'https://api.deepseek.com/v1/tools/ocr')
        throw Error('Unexpected trade OCR request');
      const file = init.body.get('file');
      if (file?.type !== 'image/jpeg' || init.body.get('purpose') !== 'text_recognition')
        throw Error('Unexpected trade OCR upload');
      calls.push({ name: file.name, size: file.size });
      if (fail) {
        fail = false;
        return Response.json({ error: { code: 'rate_limited' } }, { status: 429 });
      }
      return Response.json({
        pages: [
          {
            text: rowsFor(ocrSample, 'PROFORMA INVOICE')
              .map((row) => row.join(' | '))
              .join('\n'),
            finish_reason: 'stop',
          },
        ],
      });
    },
  };
}
