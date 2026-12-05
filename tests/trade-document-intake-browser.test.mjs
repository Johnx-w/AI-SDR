import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { chromium } from 'playwright-core';
import ExcelJS from 'exceljs';
import {
  createSeller,
  startTradeDocumentFixture,
  tradeUsers,
} from './helpers/trade-document-fixture.mjs';
import {
  importSample,
  ocrSample,
  tradeIntakeFixtures,
  tradeOcrFixture,
} from './helpers/trade-intake-fixtures.mjs';

const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
const exact = (page, role, name) => page.getByRole(role, { name, exact: true });
const sidebar = (page) => exact(page, 'navigation', '单据平台栏目');
const tab = (page, name) => exact(sidebar(page), 'button', name).click();

async function open(browser, fixture, user, mobile = false) {
  const page = await browser.newPage({
    httpCredentials: { username: user, password: tradeUsers[user] },
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    acceptDownloads: true,
  });
  page.setDefaultTimeout(9000);
  await page.goto(fixture.origin);
  if (mobile) await exact(page, 'button', '展开导航').click();
  await exact(exact(page, 'navigation', '主导航'), 'link', '单据平台').click();
  await sidebar(page).waitFor();
  return page;
}
async function download(page, sample) {
  const event = page.waitForEvent('download');
  await exact(page, 'button', '下载 Excel').click();
  const file = await event;
  assert.match(file.suggestedFilename(), /\.xlsx$/);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await readFile(await file.path()));
  const sheet = book.worksheets[0];
  const start = sheet
    .getRows(1, sheet.rowCount)
    .find((row) => row.getCell(1).value === 'Product').number;
  const row = sheet.getRow(start + 1);
  assert.equal(row.getCell(2).value, sample.model);
  assert.equal(row.getCell(3).value, sample.qty);
  assert.equal(row.getCell(5).value, sample.price);
  assert.equal(row.getCell(6).value.result, Math.round(sample.qty * sample.price * 100) / 100);
  return book;
}

test(
  '桌面从导入分析校对并下载 Excel，手机从 OCR 故障恢复后保存和下载',
  {
    skip: !executablePath || !existsSync('dist/index.html'),
    timeout: 75_000,
  },
  async (t) => {
    const ocr = tradeOcrFixture({ failFirst: true });
    const fixture = await startTradeDocumentFixture({
      env: { TRADE_DOCUMENT_OCR_ENABLED: 'true', MATERIAL_DEEPSEEK_API_KEY: 'fixture-key' },
      fetchImpl: ocr.fetch,
    });
    t.after(fixture.close);
    const seller = await createSeller(randomUUID(), 'Fixture Excel Seller', 'TEST-001', [
      'red',
      'green',
      'blue',
    ]);
    assert.equal(
      (
        await fixture.request('admin', '/settings', 'PUT', {
          revision: 0,
          defaultSellerId: seller.id,
          terms: { currency: 'USD' },
          sellers: [seller],
        })
      ).status,
      200,
    );
    const samples = await tradeIntakeFixtures();
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const desktop = await open(browser, fixture, 'writer');
    await tab(desktop, '导入分析');
    await desktop.getByLabel('选择原件').setInputFiles({
      name: 'import-north.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: samples.xlsx,
    });
    await exact(desktop, 'button', '开始分析').click();
    await exact(desktop, 'heading', '校对单据').waitFor();
    await desktop.getByText('QR-014', { exact: false }).first().waitFor();
    assert.equal(
      await desktop.getByLabel('买方名称', { exact: true }).inputValue(),
      importSample.buyer,
    );
    assert.equal(
      await desktop.getByLabel('型号', { exact: true }).inputValue(),
      importSample.model,
    );
    const raw = desktop.waitForEvent('download');
    await exact(desktop, 'link', '下载原件').click();
    assert.deepEqual(await readFile(await (await raw).path()), samples.xlsx);
    await desktop.getByLabel('买方名称', { exact: true }).fill('Corrected Desktop Buyer');
    await exact(desktop, 'button', '确认校对并保存草稿').click();
    await exact(desktop, 'heading', importSample.number).waitFor();
    await exact(desktop, 'link', '查看导入原件').waitFor();
    await tab(desktop, '高级 Excel');
    await exact(desktop, 'combobox', 'Excel 模板').selectOption('quote');
    await exact(desktop, 'checkbox', '印章').check();
    await exact(exact(desktop, 'region', '高级 Excel'), 'button', '保存配置').click();
    await desktop.getByText('已保存配置并更新预览。', { exact: true }).waitFor();
    await exact(
      exact(desktop, 'region', 'Document 工作表预览'),
      'cell',
      importSample.model,
    ).waitFor();
    assert.equal(
      await exact(exact(desktop, 'region', 'Document 工作表预览'), 'cell', '74.00').count(),
      2,
    );
    assert.equal((await download(desktop, importSample)).worksheets[0].getImages().length, 2);
    await exact(desktop, 'link', '返回当前单据').click();
    assert.equal(
      await desktop.getByLabel('买方名称', { exact: true }).inputValue(),
      'Corrected Desktop Buyer',
    );

    const phone = await open(browser, fixture, 'writer', true);
    await tab(phone, 'OCR 识别');
    await phone
      .getByLabel('选择原件')
      .setInputFiles({ name: 'ocr-south.png', mimeType: 'image/png', buffer: samples.png });
    await exact(phone, 'button', '开始识别').click();
    await phone.getByRole('alert').filter({ hasText: '429' }).waitFor();
    await exact(phone, 'img', '待校对的原件图片').waitFor();
    await exact(phone, 'button', '重试此原件').click();
    await exact(phone, 'heading', '校对单据').waitFor();
    assert.equal(await phone.getByLabel('型号', { exact: true }).inputValue(), ocrSample.model);
    assert.equal(
      await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    );
    await phone.getByLabel('型号', { exact: true }).fill('OCR-092-FINAL');
    await exact(phone, 'button', '确认校对并保存草稿').click();
    await exact(phone, 'heading', ocrSample.number).waitFor();
    await tab(phone, '高级 Excel');
    await exact(phone, 'combobox', 'Excel 模板').selectOption('invoice-dual');
    await tab(phone, '保存配置');
    await phone.getByText('已保存配置并更新预览。', { exact: true }).waitFor();
    await exact(exact(phone, 'region', 'USD 工作表预览'), 'cell', 'OCR-092-FINAL').waitFor();
    await exact(phone, 'combobox', '工作表').selectOption('1');
    await exact(phone, 'region', 'EUR 工作表预览').waitFor();
    assert.equal(
      await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    );
    const invoice = await download(phone, { ...ocrSample, model: 'OCR-092-FINAL' });
    assert.deepEqual(
      invoice.worksheets.map(({ name }) => name),
      ['USD', 'EUR'],
    );
    assert.equal(ocr.calls.length, 2);

    const restricted = await open(browser, fixture, 'outside');
    await tab(restricted, 'OCR 识别');
    await restricted.getByRole('alert').filter({ hasText: '当前账号没有单据平台权限' }).waitFor();
    assert.equal(await restricted.getByLabel('选择原件').isDisabled(), true);
    const empty = await open(browser, fixture, 'reader');
    await tab(empty, '高级 Excel');
    await exact(empty, 'heading', '暂无匹配的单据').waitFor();

    const unconfigured = await startTradeDocumentFixture({
      env: { TRADE_DOCUMENT_OCR_ENABLED: 'true' },
    });
    t.after(unconfigured.close);
    assert.equal(
      (
        await unconfigured.request('admin', '/settings', 'PUT', {
          revision: 0,
          defaultSellerId: seller.id,
          terms: { currency: 'USD' },
          sellers: [seller],
        })
      ).status,
      200,
    );
    const manual = await open(browser, unconfigured, 'writer', true);
    await tab(manual, 'OCR 识别');
    await manual.getByRole('status').filter({ hasText: '尚未配置识别服务' }).waitFor();
    await manual
      .getByLabel('选择原件')
      .setInputFiles({ name: 'manual.png', mimeType: 'image/png', buffer: samples.png });
    await exact(manual, 'button', '上传原件并人工补录').click();
    await manual.getByRole('alert').filter({ hasText: 'DeepSeek API Key' }).waitFor();
    assert.equal(await exact(manual, 'button', '重试此原件').isDisabled(), true);
    await exact(manual, 'button', '人工补录').click();
    await manual.getByLabel('买方名称', { exact: true }).fill('Manual Browser Buyer');
    await manual.getByLabel('品名', { exact: true }).fill('Manual Screen');
    await exact(manual, 'button', '确认校对并保存草稿').click();
    await exact(manual, 'link', '查看导入原件').waitFor();
    assert.deepEqual(unconfigured.unexpected, []);
  },
);
