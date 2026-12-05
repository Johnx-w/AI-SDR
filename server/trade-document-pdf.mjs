import sharp from 'sharp';
import { quoteInvoiceArtwork, hasPagedTradePreview } from './trade-document-paper.mjs';
import { withPdf } from './parameter-extraction.mjs';
import { documentAmount, documentTitles } from '../src/domain/trade-document-rules.mjs';

const width = 595,
  height = 842,
  scale = 2;
const margin = 42,
  bottom = 792;
const xml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c],
  );
const money = (value) => value.toFixed(2);
const estimate = (value) =>
  /[^\u0020-\u007e]/u.test(value) ? 1.15 : /[MW@#%]/.test(value) ? 0.9 : 0.63;
function wrap(value, available, fontSize) {
  const lines = [];
  for (const paragraph of String(value).split(/\r?\n/)) {
    let line = '',
      used = 0;
    for (const char of paragraph) {
      const next = estimate(char) * fontSize;
      if (line && used + next > available) {
        lines.push(line.trimEnd());
        line = '';
        used = 0;
      }
      line += char;
      used += next;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function documentArtwork(doc) {
  const pages = [];
  let elements;
  let y;
  const text = (x, y, value, size = 10, options = '') =>
    elements.push(`<text x="${x}" y="${y}" font-size="${size}" ${options}>${xml(value)}</text>`);
  const line = (y) =>
    elements.push(`<path d="M${margin} ${y}H${width - margin}" stroke="#d3dbe5"/>`);
  const image = (data, x, y, w, h) => {
    if (data)
      elements.push(
        `<image x="${x}" y="${y}" width="${w}" height="${h}" xlink:href="${data}" preserveAspectRatio="xMinYMid meet"/>`,
      );
  };
  const bold = 'font-weight="bold"';
  function start() {
    elements = ['<rect width="100%" height="100%" fill="white"/>'];
    pages.push(elements);
    text(margin, 43, documentTitles[doc.type], 18, bold);
    text(width - margin, 43, doc.number, 11, 'text-anchor="end"');
    text(margin, 64, doc.issueDate + '   |   Revision ' + doc.revision, 10);
    line(76);
    y = 95;
  }
  const reserve = (h) => {
    if (y + h > bottom) start();
  };
  const paragraph = (label, value) => {
    if (!value) return;
    const valueLines = wrap(label + ': ' + value, width - 2 * margin, 10);
    for (const part of valueLines) {
      reserve(14);
      text(margin, y, part);
      y += 14;
    }
  };
  start();
  if (doc.seller.letterhead) {
    image(doc.seller.letterhead, margin, y, 200, 42);
    y += 56;
  }
  for (const part of wrap(doc.title, width - 2 * margin, 13)) {
    text(margin, y, part, 13, bold);
    y += 17;
  }
  y += 5;
  for (const [label, value] of [
    ['Seller', doc.seller.name],
    ['Address', doc.seller.address],
    ['Contact', doc.seller.contact],
    ['Phone', doc.seller.phone],
    ['Email', doc.seller.email],
    ['Website', doc.seller.website],
    ['Tax ID', doc.seller.taxNo],
    ['Buyer', doc.buyer],
    ['Address', doc.buyerAddress],
    ['Contact', doc.buyerContact],
    ['Phone', doc.buyerPhone],
    ['Email', doc.buyerEmail],
    ['Tax ID', doc.buyerTaxNo],
    ['Consignee', doc.consigneeAddress],
    ['Order no.', doc.orderNo],
    ['Purchase reference', doc.purchaseRef],
  ])
    paragraph(label, value);
  y += 13;
  for (const [i, item] of doc.items.entries()) {
    const details = [
      item.model && 'Model: ' + item.model,
      item.sku && 'SKU: ' + item.sku,
      item.material && 'Material: ' + item.material,
      item.finish && 'Finish: ' + item.finish,
      item.hsCode && 'HS: ' + item.hsCode,
      item.originCountry && 'Origin: ' + item.originCountry,
      item.packageCount && 'Packages: ' + item.packageCount,
      item.dimensions && 'Dimensions: ' + item.dimensions,
      item.netWeight && 'Net weight: ' + item.netWeight + ' kg',
      item.grossWeight && 'Gross weight: ' + item.grossWeight + ' kg',
    ]
      .filter(Boolean)
      .join('  |  ');
    const parts = wrap(
      i + 1 + '. ' + item.product + (details ? '\n' + details : ''),
      width - 2 * margin,
      10,
    );
    reserve((parts.length + 2) * 14);
    line(y - 10);
    parts.forEach((part) => {
      text(margin, y, part);
      y += 14;
    });
    text(
      margin,
      y,
      [
        'Quantity: ' + item.quantity + ' ' + item.unit,
        'Unit price: ' + doc.currency + ' ' + money(item.unitPrice),
        'Amount: ' + doc.currency + ' ' + money(documentAmount(item.quantity, item.unitPrice)),
      ].join('     '),
    );
    y += 21;
  }
  reserve(40);
  line(y - 10);
  text(
    width - margin,
    y + 4,
    'Total: ' + doc.currency + ' ' + money(doc.total),
    13,
    'text-anchor="end" ' + bold,
  );
  y += 30;
  for (const [label, value] of [
    ['Incoterm', doc.incoterm],
    ['Payment terms', doc.paymentTerm],
    ['Validity date', doc.validityDate],
    ['Shipping method', doc.shippingMethod],
    ['Delivery', doc.deliveryTime],
    ['Port of loading', doc.portLoading],
    ['Port of discharge', doc.portDischarge],
    ['Bank details', doc.seller.bankInfo],
    ['Notes', doc.notes],
  ])
    paragraph(label, value);
  if (doc.seller.stamp || doc.seller.signature) {
    reserve(95);
    image(doc.seller.stamp, margin, y + 10, 160, 75);
    image(doc.seller.signature, margin + 190, y + 10, 160, 75);
  }
  return pages.map(
    (page, index) =>
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g fill="#172333" font-family="Arial, Noto Sans CJK SC, Microsoft YaHei, sans-serif">${page.join('')}<text x="${width - margin}" y="814" text-anchor="end" font-size="9">${index + 1} / ${pages.length}</text></g></svg>`,
  );
}

const artworkFor = (doc) =>
  hasPagedTradePreview(doc.type) ? quoteInvoiceArtwork(doc) : documentArtwork(doc);
const encodePaperPage = (artwork) =>
  sharp(Buffer.from(artwork), { density: 72 * scale })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toBuffer();

export async function renderTradeDocumentPage(doc, requestedPage, storedPdf) {
  if (storedPdf)
    return withPdf(storedPdf, async (source) => {
      const pageCount = source.getPageCount();
      const page = Math.min(requestedPage, pageCount);
      const paper = source.getPage(page - 1);
      try {
        const bitmap = await paper.render({ scale, colorSpace: 'RGBA' });
        const image = await sharp(bitmap.data, {
          raw: { width: bitmap.width, height: bitmap.height, channels: 4 },
        })
          .flatten({ background: '#ffffff' })
          .png()
          .toBuffer();
        return {
          page,
          pageCount,
          width: bitmap.width / scale,
          height: bitmap.height / scale,
          source: 'stored',
          image: 'data:image/png;base64,' + image.toString('base64'),
        };
      } finally {
        paper.close();
      }
    });
  const artwork = artworkFor(doc);
  const page = Math.min(requestedPage, artwork.length);
  const image = await encodePaperPage(artwork[page - 1]);
  return {
    page,
    pageCount: artwork.length,
    width,
    height,
    source: 'layout',
    image: 'data:image/jpeg;base64,' + image.toString('base64'),
  };
}

export async function renderTradeDocumentPdf(doc) {
  const pages = [];
  for (const artwork of artworkFor(doc)) pages.push(await encodePaperPage(artwork));
  // Each page is one JPEG XObject. Write byte offsets for readers that require a traditional xref.
  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')],
    offsets = [0];
  let position = chunks[0].length;
  function object(id, body, stream) {
    offsets[id] = position;
    const pieces = [Buffer.from(id + ' 0 obj\n' + body)];
    if (stream) pieces.push(Buffer.from('\nstream\n'), stream, Buffer.from('\nendstream'));
    pieces.push(Buffer.from('\nendobj\n'));
    position += pieces.reduce((n, buffer) => n + buffer.length, 0);
    chunks.push(...pieces);
  }
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(
    2,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => 3 + i * 3 + ' 0 R').join(' ')}] >>`,
  );
  pages.forEach((jpeg, i) => {
    const id = 3 + i * 3;
    const content = Buffer.from(`q ${width} 0 0 ${height} 0 0 cm /Image Do Q\n`);
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Image ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
    );
    object(id + 1, `<< /Length ${content.length} >>`, content);
    object(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${width * scale} /Height ${height * scale} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
      jpeg,
    );
  });
  chunks.push(
    Buffer.from(
      `xref\n0 ${offsets.length}\n0000000000 65535 f \n` +
        offsets
          .slice(1)
          .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
          .join('') +
        `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(chunks);
}
