import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { withPdf } from '../server/parameter-extraction.mjs';
import { quoteInvoiceArtwork } from '../server/trade-document-paper.mjs';
import { quoteInvoicePreviewSamples } from './helpers/trade-layout-fixture.mjs';
import { startTradeDocumentFixture, tradeUsers } from './helpers/trade-document-fixture.mjs';

const artifacts = process.env.TRADE_PREVIEW_OUTPUT && resolve(process.env.TRADE_PREVIEW_OUTPUT);
async function evidence(name, value) {
  if (!artifacts) return;
  await mkdir(artifacts, { recursive: true });
  await writeFile(join(artifacts, name), value);
}
const preview = (fixture, doc, page = 1, user = 'writer') =>
  fixture.request(user, '/' + doc.id + '/pdf-preview?page=' + page);
const payload = (image) => Buffer.from(image.split(',')[1], 'base64');

async function seed(t) {
  const samples = await quoteInvoicePreviewSamples();
  const fixture = await startTradeDocumentFixture();
  t.after(fixture.close);
  const defaults = {
    sellers: [samples.north, samples.south],
    defaultSellerId: samples.north.id,
    terms: { currency: 'USD' },
    revision: 0,
  };
  assert.equal((await fixture.request('admin', '/settings', 'PUT', defaults)).status, 200);
  const create = async (input) => {
    const result = await fixture.request('writer', '', 'POST', input);
    assert.equal(result.status, 201, JSON.stringify(result.value));
    return result.value.document;
  };
  const approve = async (doc) => {
    const submit = await fixture.request('writer', '/' + doc.id + '/submit-approval', 'POST', {
      version: doc.version,
    });
    const response = await fixture.request('admin', '/' + doc.id + '/approve', 'POST', {
      version: submit.value.document.version,
    });
    assert.equal(response.status, 200, JSON.stringify(response.value));
    return response.value.document;
  };
  return { fixture, samples, create, approve };
}

function jpegStreams(pdf) {
  const text = pdf.toString('latin1');
  return [...text.matchAll(/\/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/g)].map((entry) => {
    const start = entry.index + entry[0].length;
    return pdf.subarray(start, start + Number(entry[1]));
  });
}
async function analyzeArtwork(image) {
  const pixels = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = pixels.info;
  const ink = (r, g, b) => r < 245 || g < 245 || b < 245;
  const colors = { north: 0, south: 0, stamp: 0, signature: 0, outside: 0 };
  for (let y = 10; y < height - 40; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * channels;
      const [r, g, b] = [pixels.data[offset], pixels.data[offset + 1], pixels.data[offset + 2]];
      if (x < Math.floor(width * 0.045) || x > Math.ceil(width * 0.955)) {
        if (ink(r, g, b)) colors.outside++;
      }
      if (Math.abs(r - 40) < 8 && Math.abs(g - 113) < 8 && Math.abs(b - 73) < 8) colors.north++;
      if (Math.abs(r - 27) < 8 && Math.abs(g - 111) < 8 && Math.abs(b - 167) < 8) colors.south++;
      if (Math.abs(r - 180) < 8 && Math.abs(g - 53) < 8 && Math.abs(b - 64) < 8) colors.stamp++;
      if (Math.abs(r - 96) < 8 && Math.abs(g - 68) < 8 && Math.abs(b - 150) < 8) colors.signature++;
    }
  }
  return colors;
}

test('报价与形式发票逐页使用正式首次导出的同一 A4 画面，并回读历史原件', async (t) => {
  const { fixture, samples, create, approve } = await seed(t);
  await evidence('ai-sdr-test-inputs.json', JSON.stringify(samples, null, 2));
  const qDraft = await create(samples.quote);
  const pDraft = await create(samples.pi);
  assert.equal(qDraft.total, samples.quoteTotal);
  assert.equal(pDraft.total, samples.piTotal);
  const unsaved = await fixture.request('writer', '/pdf-preview', 'POST', {
    ...samples.quote,
    buyer: 'Unsaved control',
  });
  assert.equal(unsaved.status, 200);
  assert.equal(unsaved.value.source, 'layout');
  assert.equal((await fixture.request('writer', '/' + qDraft.id + '/pdf', 'POST')).status, 409);
  assert.equal((await preview(fixture, qDraft, 1, 'reader')).status, 404);
  assert.equal((await preview(fixture, qDraft, 1, 'outside')).status, 403);
  assert.equal((await preview(fixture, qDraft, 0)).status, 400);
  assert.equal((await fixture.request('writer', '?q=Unsaved%20control')).value.total, 0);
  const q = await approve(qDraft);
  const p = await approve(pDraft);
  for (const [doc, key, expected] of [
    [q, 'quote', 'north'],
    [p, 'pi', 'south'],
  ]) {
    const first = await preview(fixture, doc);
    assert.equal(first.status, 200, JSON.stringify(first.value));
    assert.equal(first.value.source, 'layout');
    const n = first.value.pageCount;
    assert.equal(n, key === 'quote' ? 1 : 2);
    const bytes = [];
    const group = { north: 0, south: 0, stamp: 0, signature: 0 };
    for (let i = 1; i <= n; i++) {
      const response = i === 1 ? first : await preview(fixture, doc, i);
      assert.equal(response.value.page, i);
      assert.equal(response.value.pageCount, n);
      assert.deepEqual([response.value.width, response.value.height], [595, 842]);
      bytes.push(payload(response.value.image));
      const colors = await analyzeArtwork(bytes.at(-1));
      assert.equal(colors.outside, 0);
      for (const color of Object.keys(group)) group[color] += colors[color];
      await evidence('ai-sdr-layout-' + key + '-' + i + '.jpg', bytes.at(-1));
    }
    assert.ok(group[expected] > 300);
    assert.equal(group[expected === 'north' ? 'south' : 'north'], 0);
    if (key === 'quote') assert.ok(group.stamp > 300 && group.signature > 300);
    else assert.equal(group.stamp + group.signature, 0);
    const download = await fixture.request('writer', '/' + doc.id + '/pdf', 'POST');
    assert.equal(download.status, 200);
    assert.deepEqual(jpegStreams(download.value), bytes);
    await evidence('ai-sdr-final-' + key + '.pdf', download.value);
    const stored = await preview(fixture, doc, 1);
    assert.equal(stored.value.source, 'stored');
    assert.equal(stored.value.pageCount, n);
    assert.deepEqual(
      (await fixture.request('writer', '/' + doc.id + '/pdf', 'POST')).value,
      download.value,
    );
  }
  const r = (await fixture.request('writer', '/' + q.id + '/revision', 'POST', {})).value.document;
  assert.equal(r.revision, 2);
  assert.equal((await preview(fixture, r)).value.source, 'layout');
  assert.equal((await preview(fixture, q)).value.source, 'stored');
  const old = await approve(await create({ ...samples.quote, number: 'OLD-PAPER-QUOTE' }));
  const legacy = await readFile('tests/fixtures/quote-table.pdf');
  const db = new DatabaseSync(fixture.path);
  db.prepare(
    "UPDATE trade_documents SET status='exported',exported_at='2026-11-30T00:00:00.000Z' WHERE id=?",
  ).run(old.id);
  db.prepare('INSERT INTO trade_document_pdf VALUES(?,?,?)').run(fixture.scope, old.id, legacy);
  db.close();
  const oldImage = await preview(fixture, old);
  assert.equal(oldImage.value.source, 'stored');
  const expectedPixels = await withPdf(legacy, async (pdf) => {
    const page = pdf.getPage(0);
    try {
      return await page.render({ scale: 2, colorSpace: 'RGBA' });
    } finally {
      page.close();
    }
  });
  const pixels = await sharp(expectedPixels.data, {
    raw: { width: expectedPixels.width, height: expectedPixels.height, channels: 4 },
  })
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer();
  assert.deepEqual(payload(oldImage.value.image), pixels);
  assert.deepEqual((await fixture.request('writer', '/' + old.id + '/pdf', 'POST')).value, legacy);
  await evidence('historic-stored-preview.png', payload(oldImage.value.image));
  assert.deepEqual(fixture.unexpected, []);
});

test('合法多行抬头、条款和同一商品明细完整续页，正文保持在 A4 底线内', async (t) => {
  const { fixture, samples, create, approve } = await seed(t);
  const { value: settings } = await fixture.request('admin', '/settings');
  settings.sellers.find(({ id }) => id === samples.north.id).name = 'S\n'.repeat(90) + 'SELLER-END';
  assert.equal((await fixture.request('admin', '/settings', 'PUT', settings)).status, 200);
  const doc = await approve(
    await create({
      ...samples.quote,
      number: 'N\n'.repeat(32) + 'NUMBER-END',
      title: 'T\n'.repeat(100) + 'TITLE-END',
      paymentTerm: 'A\n'.repeat(100) + 'TERMS-END',
      items: [
        {
          ...samples.quote.items[0],
          product: 'B\n'.repeat(126) + 'PRODUCT-END',
          model: 'M\n'.repeat(50) + 'MODEL-END',
        },
      ],
    }),
  );
  const artwork = quoteInvoiceArtwork(doc);
  assert.ok(artwork.length >= 5);
  const values = [];
  for (const page of artwork) {
    const texts = [...page.matchAll(/<text x="[^"]+" y="([^"]+)"[^>]*>([^<]*)<\/text>/g)];
    values.push(...texts.map(([, , value]) => value));
    for (const [, y, value] of texts) {
      if (/^\d+ \/ \d+$/.test(value)) assert.equal(Number(y), 815);
      else assert.ok(Number(y) <= 795, value + ' at ' + y);
    }
    for (const [, y, h] of page.matchAll(
      /<rect x="[^"]+" y="([^"]+)" width="[^"]+" height="([^"]+)"/g,
    )) {
      if (Number(h) !== 842) assert.ok(Number(y) + Number(h) <= 795);
    }
    if (texts.some(([, , value]) => value === 'B' || value === 'PRODUCT-END'))
      assert.ok(
        texts.some(([, , value]) => value === 'Description'),
        '续页必须重复表头',
      );
  }
  for (const [value, count] of [
    ['A', 100],
    ['B', 126],
    ['M', 50],
  ])
    assert.equal(values.filter((line) => line === value).length, count);
  for (const value of [
    'SELLER-END',
    'NUMBER-END',
    'TITLE-END',
    'TERMS-END',
    'PRODUCT-END',
    'MODEL-END',
  ])
    assert.ok(values.join(' ').replaceAll('- ', '-').includes(value), value);
  assert.equal(values.filter((line) => line === '27.75').length, 1, '续页不重复计入本行金额');
  const largeTotal = quoteInvoiceArtwork({ ...doc, total: 89999999999999.98 }).join('');
  const totalLabel = largeTotal.match(/<text x="([^"]+)"[^>]*>Total Amount<\/text>/);
  assert.ok(Number(totalLabel?.[1]) < 400, '大额合计须预留金额宽度');

  const last = await preview(fixture, doc, artwork.length);
  assert.equal(last.value.page, artwork.length);
  const file = await fixture.request('writer', '/' + doc.id + '/pdf', 'POST');
  assert.equal(file.status, 200);
  assert.equal(jpegStreams(file.value).length, artwork.length);
  assert.deepEqual(jpegStreams(file.value).at(-1), payload(last.value.image));
});

const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
const exact = (page, role, name) => page.getByRole(role, { name, exact: true });
const side = (page) => exact(page, 'navigation', '单据平台栏目');
async function capturePage(locator, name) {
  if (!artifacts) return;
  await mkdir(artifacts, { recursive: true });
  await locator.screenshot({ path: join(artifacts, name) });
}
test(
  '桌面与手机沿正常单据导航预览、翻页、缩放、导出并返回历史版本',
  { skip: !executablePath || !existsSync('dist/index.html'), timeout: 55_000 },
  async (t) => {
    const { fixture, samples, create, approve } = await seed(t);
    const quote = await approve(await create(samples.quote));
    const pi = await approve(await create(samples.pi));
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const open = async (mobile, user = 'writer') => {
      const page = await browser.newPage({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        isMobile: mobile,
        hasTouch: mobile,
        httpCredentials: { username: user, password: tradeUsers[user] },
        acceptDownloads: true,
      });
      page.setDefaultTimeout(9000);
      await page.goto(fixture.origin);
      if (mobile) await exact(page, 'button', '展开导航').click();
      await exact(exact(page, 'navigation', '主导航'), 'link', '单据平台').click();
      return page;
    };
    const desktop = await open(false);
    await exact(side(desktop), 'button', '报价历史').click();
    await exact(desktop, 'button', quote.number).click();
    const quotePreview = exact(desktop, 'region', '单据预览');
    await exact(quotePreview, 'img', '单据第 1 页，共 1 页').waitFor();
    assert.equal(await exact(quotePreview, 'button', '下一页').isDisabled(), true);
    await capturePage(quotePreview, 'ai-sdr-after-quote-desktop.png');
    const fitPage = (await exact(quotePreview, 'img', '单据第 1 页，共 1 页').boundingBox()).width;
    await exact(quotePreview, 'button', '适合宽度').click();
    assert.ok(
      (await exact(quotePreview, 'img', '单据第 1 页，共 1 页').boundingBox()).width > fitPage,
    );
    await exact(quotePreview, 'button', '放大').click();
    assert.equal(
      await exact(quotePreview, 'button', '适合宽度').getAttribute('aria-pressed'),
      'false',
    );
    await exact(quotePreview, 'button', '适合整页').click();

    const phone = await open(true);
    await exact(side(phone), 'button', '历史单据').click();
    await exact(phone, 'button', pi.number).click();
    const piPreview = exact(phone, 'region', '单据预览');
    const first = piPreview.getByRole('img', { name: /单据第 1 页，共 [2-9] 页/ });
    await first.waitFor();
    await capturePage(piPreview, 'ai-sdr-after-pi-mobile-page1.png');
    await exact(piPreview, 'button', '下一页').click();
    const second = piPreview.getByRole('img', { name: /单据第 2 页/ });
    await second.waitFor();
    await exact(piPreview, 'button', '适合宽度').click();
    assert.equal(
      await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    );
    await capturePage(piPreview, 'ai-sdr-after-pi-mobile-page2.png');
    await exact(piPreview, 'button', '上一页').click();
    await first.waitFor();
    await exact(side(phone), 'button', '导出 PDF').click();
    const downloading = phone.waitForEvent('download');
    await exact(phone, 'button', '下载正式 PDF').click();
    const file = await downloading;
    assert.equal(file.suggestedFilename(), pi.number + '.pdf');
    assert.ok((await readFile(await file.path())).subarray(0, 5).equals(Buffer.from('%PDF-')));
    await exact(phone, 'link', '打开单据').click();
    await exact(phone, 'region', '单据预览')
      .getByText('已导出的原始 PDF', { exact: true })
      .waitFor();
    await exact(phone, 'button', '另存修订').click();
    await exact(phone, 'heading', pi.number + '-R2').waitFor();
    await exact(phone, 'button', '预览').click();
    await phone.getByRole('img', { name: /单据第 1 页/ }).waitFor();
    assert.equal(await phone.getByText('已导出的原始 PDF', { exact: true }).count(), 0);
    await exact(side(phone), 'button', '导出 PDF').click();
    await phone.getByText('当前版本须审批通过后才能导出正式 PDF。', { exact: true }).waitFor();
    assert.equal(await exact(phone, 'button', '下载正式 PDF').isDisabled(), true);

    const denied = await open(false, 'reader');
    await denied.goto(fixture.origin + '/documents?tab=quotes&id=' + quote.id);
    await denied
      .getByRole('alert')
      .getByText('单据不存在或当前账号无权查看', { exact: true })
      .waitFor();
    assert.equal(await denied.locator('.trade-preview-viewport img').count(), 0);
  },
);
