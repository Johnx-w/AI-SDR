import { documentAmount } from '../src/domain/trade-document-rules.mjs';

const width = 595,
  height = 842,
  left = 29,
  right = 566,
  paper = right - left,
  bottom = 795;
const accent = '#a63553',
  blush = '#fbf0f3',
  panel = '#f4f6f8',
  border = '#dce3ea';
const ink = '#202a39',
  quiet = '#566577';
const font = 'Arial, Noto Sans CJK SC, Microsoft YaHei, sans-serif';
const money = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (key) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[key],
  );
const glyph = (char) =>
  /[^\x20-\x7e]/u.test(char)
    ? 1.04
    : /[MW@%]/.test(char)
      ? 0.98
      : /[il1:.,'!| ]/.test(char)
        ? 0.34
        : /[A-Z]/.test(char)
          ? 0.74
          : 0.62;
function wraps(value, max, size) {
  const lines = [];
  for (const paragraph of String(value || '').split(/\r?\n/u)) {
    let word = '',
      used = 0,
      lastSpace = 0;
    for (const char of paragraph) {
      const advance = glyph(char) * size;
      if (word && used + advance > max) {
        const end = lastSpace > 0 ? lastSpace : word.length;
        lines.push(word.slice(0, end).trimEnd());
        word = word.slice(end).trimStart();
        used = [...word].reduce((sum, c) => sum + glyph(c) * size, 0);
        lastSpace = 0;
      }
      word += char;
      used += advance;
      if (/\s/u.test(char) || char === '-') lastSpace = word.length;
    }
    lines.push(word.trimEnd());
  }
  return lines;
}

export function hasPagedTradePreview(type) {
  return type === 'QUOTATION' || type === 'PI';
}

export function quoteInvoiceArtwork(doc) {
  const quote = doc.type === 'QUOTATION';
  const title = quote ? 'Quotation' : 'Proforma Invoice';
  const pages = [];
  let body, y;
  const text = (
    value,
    x,
    baseline,
    { size = 9, fill = ink, bold = false, anchor = 'start' } = {},
  ) =>
    body.push(
      `<text x="${x}" y="${baseline}" font-size="${size}" fill="${fill}" font-weight="${bold ? 'bold' : 'normal'}" text-anchor="${anchor}">${escape(value)}</text>`,
    );
  const box = (x, top, w, h, fill, stroke = 'none', radius = 0) =>
    body.push(
      `<rect x="${x}" y="${top}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="0.7"/>`,
    );
  const line = (x1, top, x2, stroke = border) =>
    body.push(
      `<line x1="${x1}" y1="${top}" x2="${x2}" y2="${top}" stroke="${stroke}" stroke-width="0.8"/>`,
    );
  const image = (src, x, top, w, h) =>
    body.push(
      `<image x="${x}" y="${top}" width="${w}" height="${h}" xlink:href="${escape(src)}" preserveAspectRatio="xMidYMid meet"/>`,
    );
  const linesAt = (lines, x, first, size, leading, opts = {}) =>
    lines.forEach((value, index) => text(value, x, first + index * leading, { size, ...opts }));
  const singleLine = (value) =>
    String(value || '')
      .replace(/\s+/gu, ' ')
      .trim();
  const no = singleLine(doc.number) || '-';
  const continuationInfo = wraps(no + '  ·  Rev. ' + doc.revision, paper - 180, 9);
  const continuationStart = 66 + (continuationInfo.length - 1) * 12;
  function start(first = false) {
    body = [];
    pages.push(body);
    box(0, 0, width, height, '#fff');
    box(0, 0, width, 3, accent);
    if (first) {
      y = 28;
      return;
    }
    text(title, left, 40, { size: 14, bold: true, fill: accent });
    linesAt(continuationInfo, right, 40, 9, 12, { anchor: 'end', fill: quiet });
    line(left, continuationStart - 12, right, accent);
    y = continuationStart;
  }
  function reserve(space) {
    if (y + space > bottom) start();
  }
  function masthead() {
    const metricWidth = 163,
      metricX = right - metricWidth;
    const brandX = left + 51;
    const sellerLines = wraps(singleLine(doc.seller.name) || 'Seller', metricX - brandX - 16, 13);
    const sellerAddress = doc.seller.address
      ? wraps(singleLine(doc.seller.address), metricX - brandX - 16, 8)[0]
      : '';
    const metrics = [
      [quote ? 'Quote No.' : 'Invoice No.', no],
      ['Date', doc.issueDate || '-'],
      ['Rev.', doc.revision],
      ['Currency', doc.currency || '-'],
    ].map(([label, value]) => wraps(label + '  ' + value, metricWidth - 18, 9));
    const headerHeight = Math.max(
      72,
      sellerLines.length * 16 + 22,
      metrics.flat().length * 13 + 14,
    );
    if (doc.seller.letterhead) image(doc.seller.letterhead, left, y + 16, 42, 40);
    else if (doc.seller.name) {
      box(left, y + 16, 34, 34, accent, 'none', 6);
      const initials = [...doc.seller.name.trim()].slice(0, 2).join('').toUpperCase();
      text(initials, left + 17, y + 38, { size: 12, fill: '#fff', bold: true, anchor: 'middle' });
    }
    linesAt(sellerLines, brandX, y + 28, 13, 16, { bold: true });
    if (sellerAddress)
      text(sellerAddress, brandX, y + 31 + sellerLines.length * 16, { size: 8, fill: quiet });
    box(metricX, y, metricWidth, headerHeight, panel, border, 6);
    let baseline = y + 16;
    for (const metric of metrics) {
      linesAt(metric, right - 9, baseline, 9, 13, { anchor: 'end' });
      baseline += metric.length * 13;
    }
    y += headerHeight + 13;
    line(left, y, right, accent);
    y += 13;
    const titleLine = singleLine(doc.title);
    const subtitle =
      titleLine && titleLine.toLowerCase() !== title.toLowerCase()
        ? wraps(titleLine, paper - 23, 9)
        : [];
    const banner = 34 + subtitle.length * 12;
    reserve(banner);
    box(left, y, paper, banner, blush);
    box(left, y, 3, banner, accent);
    text(title, left + 11, y + 23, { size: 21, bold: true, fill: accent });
    linesAt(subtitle, left + 12, y + 36, 9, 12, { fill: quiet });
    y += banner + 11;
  }
  function parties() {
    const gap = 10,
      w = (paper - gap) / 2;
    const breakLines = (entries) =>
      entries.filter(Boolean).flatMap((value) => wraps(value, w - 24, 9));
    const sellers = breakLines([
      doc.seller.name,
      doc.seller.address,
      doc.seller.contact,
      doc.seller.phone,
      doc.seller.email,
      doc.seller.website,
      doc.seller.taxNo && 'Tax ID: ' + doc.seller.taxNo,
    ]);
    const buyers = breakLines([
      doc.buyer,
      doc.buyerAddress,
      doc.buyerContact,
      doc.buyerPhone,
      doc.buyerEmail,
      doc.buyerTaxNo && 'Tax ID: ' + doc.buyerTaxNo,
    ]);
    let cursor = 0;
    const rows = Math.max(sellers.length, buyers.length, 1);
    while (cursor < rows) {
      reserve(50);
      const take = Math.min(rows - cursor, Math.floor((bottom - y - 29) / 12));
      const h = Math.max(50, 29 + take * 12);
      reserve(h);
      for (const [i, values] of [sellers, buyers].entries()) {
        const x = left + i * (w + gap);
        box(x, y, w, h, panel, border, 5);
        text((i ? 'Buyer' : 'Seller') + (cursor ? ' (continued)' : ''), x + 9, y + 15, {
          bold: true,
          fill: accent,
        });
        values
          .slice(cursor, cursor + take)
          .forEach((value, index) =>
            text(value, x + 9, y + 29 + 12 * index, { bold: !cursor && !index }),
          );
      }
      cursor += take;
      y += h + 10;
    }
  }
  function terms() {
    const blocks = [
      ['Incoterm', doc.incoterm],
      ['Payment', doc.paymentTerm],
      ['Shipment', doc.shippingMethod],
      ['Validity', doc.validityDate],
      ['Port of Loading', doc.portLoading],
      ['Port of Discharge', doc.portDischarge],
    ];
    const gap = 6,
      w = (paper - gap * 2) / 3;
    for (let offset = 0; offset < blocks.length; offset += 3) {
      const row = blocks
        .slice(offset, offset + 3)
        .map(([label, value]) => [label, wraps(value || '-', w - 22, 9)]);
      const rows = Math.max(...row.map(([, parts]) => parts.length));
      const fullHeight = 26 + rows * 12;
      reserve(fullHeight <= bottom - continuationStart ? fullHeight : 50);
      let cursor = 0;
      while (cursor < rows) {
        const take = Math.min(rows - cursor, Math.floor((bottom - y - 26) / 12));
        const h = 26 + take * 12;
        row.forEach(([label, parts], col) => {
          if (cursor >= parts.length) return;
          const x = left + col * (w + gap);
          box(x, y, w, h, panel, 'none', 5);
          text(label + (cursor ? ' (continued)' : ''), x + 8, y + 13, { size: 8, fill: quiet });
          linesAt(parts.slice(cursor, cursor + take), x + 8, y + 26, 9, 12, { bold: true });
        });
        y += h + 6;
        cursor += take;
        if (cursor < rows) start();
      }
    }
    if (quote) {
      reserve(29);
      box(left, y + 3, paper, 24, blush, accent, 4);
      text('Quote Valid Until', left + 11, y + 18, { size: 9, fill: accent, bold: true });
      text(doc.validityDate || '-', left + 117, y + 18, { bold: true });
      y += 36;
    } else y += 5;
  }
  const widths = [24, 183, 85, 54, 49, 67, 75];
  const positions = widths.map(
    (_, index) => left + widths.slice(0, index).reduce((sum, value) => sum + value, 0),
  );
  function tableHeading() {
    box(left, y, paper, 23, accent);
    ['#', 'Description', 'Model', 'HS Code', 'Qty', 'Unit Price', 'Amount'].forEach(
      (label, index) => {
        const rightAlign = index >= 5;
        text(label, positions[index] + (rightAlign ? widths[index] - 7 : 6), y + 15, {
          size: 8.5,
          bold: true,
          fill: '#fff',
          anchor: rightAlign ? 'end' : 'start',
        });
      },
    );
    y += 23;
  }
  function items() {
    let headingShown = false;
    const headingHeight = 23;
    const availableOnNewPage = bottom - continuationStart - headingHeight;
    for (const [index, item] of doc.items.entries()) {
      const extras = [
        item.sku && 'SKU: ' + item.sku,
        item.material && 'Material: ' + item.material,
        item.finish && 'Finish: ' + item.finish,
        item.originCountry && 'Origin: ' + item.originCountry,
        item.dimensions && 'Size: ' + item.dimensions,
        item.packageCount && 'Pkgs: ' + item.packageCount,
        item.netWeight && 'Net: ' + item.netWeight + ' kg',
        item.grossWeight && 'Gross: ' + item.grossWeight + ' kg',
      ].filter(Boolean);
      const values = [
        String(index + 1),
        [item.product || '-', ...extras].join('\n'),
        item.model || '-',
        item.hsCode || '-',
        String(item.quantity) + (item.unit ? ' ' + item.unit : ''),
        money.format(item.unitPrice),
        money.format(documentAmount(item.quantity, item.unitPrice)),
      ].map((value, col) => wraps(value, widths[col] - 13, 8.8));
      const rows = Math.max(...values.map((cell) => cell.length));
      const fullHeight = 13 + rows * 11.5;
      const needed = fullHeight <= availableOnNewPage ? fullHeight : 13 + 2 * 11.5;
      if (y + needed + (headingShown ? 0 : headingHeight) > bottom) {
        start();
        headingShown = false;
      }
      if (!headingShown) {
        tableHeading();
        headingShown = true;
      }
      let cursor = 0;
      while (cursor < rows) {
        const take = Math.min(rows - cursor, Math.floor((bottom - y - 13) / 11.5));
        const rowSize = 13 + take * 11.5;
        box(left, y, paper, rowSize, index % 2 ? '#f9fafb' : '#fff', border);
        for (const [col, parts] of values.entries()) {
          const x = positions[col],
            rightAlign = col >= 5;
          if (col)
            body.push(
              `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + rowSize}" stroke="${border}" stroke-width=".65"/>`,
            );
          const chunk =
            col === 0 && cursor ? [String(index + 1)] : parts.slice(cursor, cursor + take);
          linesAt(chunk, x + (rightAlign ? widths[col] - 7 : 6), y + 14, 8.8, 11.5, {
            anchor: rightAlign ? 'end' : 'start',
            bold: col === 6,
          });
        }
        cursor += take;
        y += rowSize;
        if (cursor < rows) {
          start();
          tableHeading();
        }
      }
    }
    reserve(39);
    y += 8;
    line(left, y, right, accent);
    const total = (doc.currency || '') + ' ' + money.format(doc.total);
    const amountWidth = 16 + 13 * [...total].reduce((sum, char) => sum + glyph(char), 0);
    text('Total Amount', right - Math.max(133, amountWidth), y + 16, {
      size: 10,
      anchor: 'end',
      fill: quiet,
    });
    text(total, right, y + 16, {
      size: 13,
      anchor: 'end',
      bold: true,
      fill: accent,
    });
    y += 28;
  }
  function note(label, value, background = panel) {
    if (!value) return;
    const content = wraps(value, paper - 23, 9);
    let i = 0;
    while (i < content.length) {
      reserve(26 + Math.min(content.length - i, 3) * 12);
      const chunk = content.slice(i, i + Math.floor((bottom - y - 26) / 12));
      const h = 26 + chunk.length * 12;
      box(left, y, paper, h, background, border, 5);
      text(label + (i ? ' (continued)' : ''), left + 9, y + 15, { bold: true, fill: accent });
      linesAt(chunk, left + 9, y + 28, 9, 12);
      i += chunk.length;
      y += h + 8;
    }
  }
  function closing() {
    note(
      'Delivery Details',
      [
        doc.deliveryTime && 'Delivery: ' + doc.deliveryTime,
        doc.orderNo && 'Order No.: ' + doc.orderNo,
        doc.purchaseRef && 'Purchase Ref.: ' + doc.purchaseRef,
        doc.consigneeAddress && 'Consignee: ' + doc.consigneeAddress,
      ]
        .filter(Boolean)
        .join('\n'),
    );
    if (quote) {
      note('Quotation Terms', doc.notes, blush);
      note('Bank Details', doc.seller.bankInfo);
    } else {
      note('Bank / Notes', [doc.seller.bankInfo, doc.notes].filter(Boolean).join('\n'));
    }
    const assets = [
      [doc.seller.stamp, 'Seller Stamp'],
      [doc.seller.signature, 'Seller Signature'],
    ].filter(([src]) => src);
    if (assets.length) {
      reserve(78);
      assets.forEach(([src, label], index) => {
        const x = left + index * 154;
        box(x, y, 139, 68, '#fff', border, 5);
        image(src, x + 7, y + 3, 125, 49);
        text(label, x + 69.5, y + 61, { size: 8, fill: quiet, anchor: 'middle' });
      });
      y += 76;
    }
    if (quote) {
      reserve(33);
      const w = (paper - 19) / 2;
      line(left, y + 6, left + w, accent);
      line(right - w, y + 6, right, accent);
      text('Quoted By', left, y + 20, { fill: quiet });
      text('Accepted By', right - w, y + 20, { fill: quiet });
    }
  }
  start(true);
  masthead();
  parties();
  terms();
  items();
  closing();
  return pages.map(
    (content, index) =>
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g font-family="${font}">${content.join('')}<text x="${right}" y="815" fill="${quiet}" font-size="8" text-anchor="end">${index + 1} / ${pages.length}</text></g></svg>`,
  );
}
