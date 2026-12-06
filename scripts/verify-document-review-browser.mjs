import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { createApp } from '../server/app.mjs';
import { answerMailQuestion } from '../server/mail-knowledge.mjs';
import { OutreachMailboxes } from '../server/outreach-mailboxes.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import { ProductKnowledge } from '../server/product-knowledge.mjs';
import { scopedPhotoDocs } from '../server/workbook-photos.mjs';
import { reviewPdfRecognition } from '../tests/fixtures/document-review-recognition.mjs';

const output = resolve('.codex-tmp');
mkdirSync(output, { recursive: true });
const dir = mkdtempSync(join(output, 'review-157-'));
const env = {
  CONNECTIONS_PATH: join(dir, 'connections.json'),
  PRODUCT_KNOWLEDGE_DB_PATH: join(dir, 'knowledge.sqlite'),
  OUTREACH_DB_PATH: join(dir, 'outreach.sqlite'),
  BRANDING_CACHE_PATH: join(dir, 'branding'),
  DEEPSEEK_API_KEY: 'review-fixture',
};
const knowledge = new ProductKnowledge(env.PRODUCT_KNOWLEDGE_DB_PATH);
const sends = [];
const boxes = new OutreachMailboxes({
  env: {},
  path: join(dir, 'mailboxes.json'),
  seedPath: null,
  protect: async () => ({
    credential: 'synthetic-handle',
    credentialProtection: 'aes-256-gcm-local-key',
  }),
  unprotect: async () => 'synthetic',
  transportFactory: () => ({
    verify: async () => true,
    sendMail: async (mail) => {
      sends.push(mail);
      throw Error('此验收禁止发送');
    },
  }),
  mailboxReaderFactory: () => ({ read: async () => ({ folders: [], hasMore: false }) }),
  imapFactory: () => {
    throw Error('此验收禁止外部 IMAP');
  },
});
const [a, b] = await Promise.all(
  ['A', 'B'].map((label) =>
    boxes.save({
      email: 'sales@review-' + label.toLowerCase() + '.test',
      website: 'https://review-' + label.toLowerCase() + '.test',
      displayName: 'QA ' + label,
      brandName: 'Review ' + label,
      owner: 'QA ' + label,
      clientPassword: 'local-test-only',
      signature: 'Review QA',
      replyMode: 'manual',
    }),
  ),
);
const service = new OutreachService({
  path: env.OUTREACH_DB_PATH,
  mailboxes: boxes,
  products: () => knowledge.list(),
  materialKnowledge: () => knowledge,
  answerQuestion: (...args) => answerMailQuestion(knowledge, ...args),
  matchDraftPhotos({ box, mail, question, sources }) {
    const query = mail.subject + ' ' + question;
    const photos = knowledge.documents.photos;
    return photos.automaticMatch(
      photos.options(
        scopedPhotoDocs(knowledge, box, Date.now(), query),
        query,
        sources.map((s) => s.item),
      ),
      query,
    );
  },
});
const modelJson = (value) =>
  Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
  });
let failScan = false;
const app = createApp({
  env,
  outreachServiceFactory: () => service,
  async fetchImpl(url, init) {
    assert.match(String(url), /^https:\/\/api\.deepseek\.com\//u);
    if (url.endsWith('/tools/ocr') && failScan)
      return Response.json({ error: { code: 'fixture' } }, { status: 503 });
    if (url.endsWith('/tools/ocr')) return reviewPdfRecognition(url, init);
    assert.ok(url.endsWith('/chat/completions'));
    const { messages } = JSON.parse(init.body);
    if (Array.isArray(messages[1].content)) return reviewPdfRecognition(url, init);
    if (messages[0].content.startsWith('Find terms')) return modelJson({ words: [] });
    const { evidence } = JSON.parse(messages[1].content);
    if (!evidence.length) return modelJson({ coverage: 'unanswered', body: '', sourceIndexes: [] });
    const [item] = evidence;
    return modelJson({
      coverage: 'answered',
      body: item.item + ' is ' + item.value + ' wide.',
      sourceIndexes: [0],
    });
  },
});
await new Promise((done) => app.listen(0, '127.0.0.1', done));
const base = 'http://127.0.0.1:' + app.address().port;
env.PORT = String(app.address().port);
const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
].find((candidate) => candidate && existsSync(candidate));
let browser;
try {
  browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  const detailTimings = [];
  const expectedImages = new Map();
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on('dialog', (dialog) => dialog.accept());
  page.on('response', (response) => {
    if (
      response.status() >= 400 &&
      response.url().includes('/api/v1/') &&
      response.request().method() !== 'GET'
    )
      console.error(response.status(), response.url());
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = (name) => page.getByLabel(name, { exact: true });
  const area = page.getByRole('region', { name: '分项审核' });
  const source = page.getByRole('region', { name: '同版本原文' });
  const choose = (item, pattern) =>
    area
      .locator('section')
      .filter({
        has: page.getByRole('heading', { name: item, exact: true }),
      })
      .getByRole('button', { name: pattern })
      .click();
  const check = async (locator) => {
    await locator.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  };
  const confirm = async (allow = false) => {
    await input('审核人').fill('QA');
    if (allow) await input('可作为该型号的专用主图外发').check();
    await button('保存并确认').click();
    await page.getByText('已保存确认', { exact: true }).waitFor();
  };
  const upload = async (file, name, MIME) => {
    await button('新建 / 导入').click();
    const choosing = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /选择文件上传/u }).click();
    await (await choosing).setFiles({ name, mimeType: MIME, buffer: readFileSync(file) });
  };
  await page.goto(base + '/materials');
  console.log('Open materials ' + base);
  const word = resolve('tests/fixtures/document-review-catalog.docx');
  await upload(word, 'old-catalog.doc', 'application/msword');
  await page.getByText(/请在 Word 中另存为 .docx，再上传原件/u).waitFor();
  for (const [format, mime, prefix] of [
    ['pdf', 'application/pdf', 'PD-47'],
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'WD-47'],
  ]) {
    const name = format + '-catalog';
    const file = resolve('tests/fixtures/document-review-catalog.' + format);
    failScan = format === 'pdf';
    await upload(file, name + '.' + format, mime);
    await button('预览 ' + name).click({ timeout: 90_000 });
    await page.getByRole('heading', { name: '解析详情' }).waitFor();
    const originalUrl = await source.getByRole('link').getAttribute('href');
    const detailUrl = new URL(originalUrl.split('/document/')[0], base).href;
    const probes = [];
    let detailSize;
    for (let n = 0; n < 12; n++) {
      const start = performance.now();
      const response = await page.request.get(detailUrl);
      detailSize = (await response.body()).byteLength;
      probes.push(performance.now() - start);
    }
    const timings = probes.slice(1).sort((x, y) => x - y);
    detailTimings.push({
      format,
      bytes: detailSize,
      first: Math.round(probes[0]),
      median: Math.round(timings[5]),
      slowest: Math.round(timings.at(-1)),
    });
    const original = await page.request.get(new URL(originalUrl, base).href);
    assert.deepEqual(await original.body(), readFileSync(file));
    if (format === 'pdf') {
      await page.locator('.material-review-warnings summary').click();
      await area.getByText(/第 2 页.*识别未完成/u).waitFor();
      assert.equal(await area.getByRole('button', { name: /52 mm/u }).count(), 0);
      failScan = false;
      await button('重新解析').click();
      await page
        .getByText('解析结果已更新，请核对条目', { exact: true })
        .waitFor({ timeout: 60_000 });
      assert.deepEqual(
        await (await page.request.get(new URL(originalUrl, base).href)).body(),
        readFileSync(file),
      );
    }
    await choose(prefix, /Width · 37 mm/u);
    await button('下一条').click();
    await input('可作为该型号的专用主图外发').waitFor();
    await button('上一条').click();
    if (format === 'pdf') {
      await check(source.getByRole('img', { name: 'PDF 原文第 1 页' }));
      await source.locator('.material-review-highlight').waitFor();
    } else {
      await check(source.locator('[data-located=true]').filter({ hasText: '37 mm' }));
    }
    await confirm();
    await input('审核状态').selectOption('待核对');
    const second = prefix + 'H';
    await choose(second, /Width · 52 mm/u);
    if (format === 'pdf') {
      await source.getByRole('button', { name: '第 1 页', exact: true }).click();
      await check(source.getByRole('img', { name: 'PDF 原文第 1 页' }));
      await source.getByRole('button', { name: '第 2 页', exact: true }).click();
      await check(source.getByRole('img', { name: 'PDF 原文第 2 页' }));
      await source.locator('.material-review-highlight').waitFor();
    }
    await confirm();
    await input('审核状态').selectOption('待核对');
    await choose(prefix, /^配图$/u);
    await confirm(false);
    await input('审核状态').selectOption('待核对');
    await choose(second, /^配图$/u);
    if (format === 'docx') await check(source.locator('figure[data-located=true] img'));
    await confirm(true);
    const review = (await (await page.request.get(detailUrl)).json()).documents[0].extraction
      .review;
    const confirmedImage = review.images.find((picture) => picture.item === second);
    const originalImage = await page.request.get(
      detailUrl +
        '/document/' +
        new URL(originalUrl, base).pathname.split('/').at(-1) +
        '/review-image?key=' +
        confirmedImage.key,
    );
    assert.equal(originalImage.status(), 200);
    expectedImages.set(second, await originalImage.body());
    await input('审核状态').selectOption('未归属');
    await check(area.getByRole('heading', { name: '未归属', exact: true }));
    await button('返回素材库').click();
    await button('预览 ' + name).click();
    await input('审核状态').selectOption('已确认');
    await choose(second, /Width · 52 mm/u);
    await page.screenshot({ path: join(output, 'issue-157-' + format + '-desktop.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await button('返回素材库').click();
    await button('预览 ' + name).click();
    await page.reload();
    await input('审核状态').selectOption('已确认');
    await choose(second, /Width · 52 mm/u);
    await check(
      format === 'pdf'
        ? source.getByRole('img', { name: 'PDF 原文第 2 页' })
        : source.locator('[data-located=true]').filter({ hasText: '52 mm' }),
    );
    await page.screenshot({ path: join(output, 'issue-157-' + format + '-mobile.png') });
    await source.getByRole('button', { name: '返回审核' }).click();
    await button('返回素材库').click();
    await page.setViewportSize({ width: 1440, height: 900 });
    console.log('PASS ' + format + ' 上传、同源字节、分别审核、未归属、重开及手机定位');
  }
  await page.goto(base + '/inbox');
  await page
    .locator('.outreach-mailbox-card')
    .filter({ hasText: a.email })
    .getByRole('link', { name: '自动回复设置', exact: true })
    .click();
  await input('当前邮箱').selectOption(a.id);
  await page.locator('summary').filter({ hasText: '引用资料' }).click();
  for (const name of ['pdf-catalog', 'docx-catalog']) {
    await input('搜索文件名').fill(name);
    await page.getByRole('checkbox', { name: new RegExp('选择 ' + name) }).check();
  }
  await button('保存设置').click();
  await page.getByText('设置已保存', { exact: true }).waitFor();
  await button('试运行').click();
  await input('主题').waitFor();
  for (const [box, model, expected, expectedImage] of [
    [a, 'PD-47', '37 mm', false],
    [a, 'PD-47H', '52 mm', true],
    [a, 'WD-47', '37 mm', false],
    [a, 'WD-47H', '52 mm', true],
    [a, 'WD-47HH', '', false],
    [b, 'PD-47H', '', false],
    [b, 'WD-47H', '', false],
  ]) {
    if ((await input('当前邮箱').inputValue()) !== box.id)
      await input('当前邮箱').selectOption(box.id);
    await input('主题').fill('Specification');
    await input('客户来信').fill('How wide is ' + model + '? Please include a photo.');
    const result = page.waitForResponse(
      (response) =>
        response.url().endsWith('/mailboxes/' + box.id + '/preview') &&
        response.request().method() === 'POST',
    );
    await button('预览回复').click();
    const response = await result;
    assert.equal(response.status(), 200);
    const preview = await response.json();
    await page.locator('.studio-mail').filter({ hasText: preview.body }).waitFor();
    assert.deepEqual(
      preview.sources.map((s) => s.value),
      expected ? [expected] : [],
    );
    assert.deepEqual(
      (preview.attachments ?? []).map((attachment) => attachment.name),
      expectedImage ? [model + '.jpg'] : [],
    );
    if (expected) assert.match(preview.body, new RegExp(model + ' is ' + expected));
    else assert.doesNotMatch(preview.body, /37 mm|52 mm|65 mm/u);
    if (box === a && model === 'PD-47H') {
      const summary = page.getByText('查看回复依据 · 1', { exact: true });
      await summary.click();
      const link = page.getByRole('link', { name: /pdf-catalog.pdf.*第 2 页/u });
      const target = await link.getAttribute('href');
      assert.match(target, /revision=\d+&parameter=[a-f0-9]{64}/u);
      const citation = await page.context().newPage();
      await citation.goto(new URL(target, base).href);
      await citation.getByRole('img', { name: 'PDF 原文第 2 页' }).waitFor();
      assert.equal(
        await citation.getByRole('textbox', { name: '参数值与单位' }).inputValue(),
        '52 mm',
      );
      await citation.close();
    }
    const [attachment] = preview.attachments ?? [];
    if (attachment) {
      const bytes = Buffer.from(attachment.contentBase64, 'base64');
      assert.equal(bytes.length, attachment.size);
      assert.deepEqual(bytes, expectedImages.get(model));
      const { data: rgb, info } = await sharp(bytes)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const middle =
        (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
      assert.ok(rgb[middle + 2] > rgb[middle] + 80, '应为相似后缀型号的蓝色配图');
      console.log(
        'PASS 邮件试运行 ' +
          model +
          ' ' +
          expected +
          ' · ' +
          attachment.name +
          ' · ' +
          attachment.size +
          ' B',
      );
    }
  }
  const paths = knowledge.list().map((product) => [product.id, product.documentIds[0]]);
  const rejected = await page.request.get(
    base + '/api/v1/materials/' + paths[0][0] + '/document/' + paths[1][1] + '/pdf-page?page=1',
  );
  assert.equal(rejected.status(), 404);
  console.log('DETAIL HTTP local ' + JSON.stringify(detailTimings));
  assert.equal(sends.length, 0);
  assert.deepEqual(errors, []);
  console.log('PASS 双邮箱试运行、无匹配对照、实际附件字节、零发送');
} catch (error) {
  console.error(error);
  if (browser?.contexts()[0]?.pages()[0])
    await browser
      .contexts()[0]
      .pages()[0]
      .screenshot({ path: join(output, 'issue-157-failure.png') });
  process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise((done) => app.close(done));
  await service.close();
  knowledge.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
