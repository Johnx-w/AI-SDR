import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { basename, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { createApp } from '../server/app.mjs';
import { answerMailQuestion } from '../server/mail-knowledge.mjs';
import { materialVideoChoice } from '../server/material-video.mjs';
import { ProductKnowledge } from '../server/product-knowledge.mjs';

const samples = resolve(process.argv[2] || '.codex-tmp/issue-155/samples');
const videos = ['curtain-production.mp4', 'company-profile.mp4', 'company-profile-over-limit.mp4'];
for (const file of videos) assert.ok(existsSync(join(samples, file)), '缺少样例 ' + file);
const dir = mkdtempSync(join(samples, '..', 'review-159-'));
const env = {
  CONNECTIONS_PATH: join(dir, 'connections.json'),
  PRODUCT_KNOWLEDGE_DB_PATH: join(dir, 'knowledge.sqlite'),
  MATERIAL_DEEPSEEK_API_KEY: 'source-review-fixture',
};
const boxes = ['a', 'b'].map((label) => ({ website: 'https://review-' + label + '.test' }));
const credentials = { username: 'review-159', password: 'isolated-review' };
const basic =
  'Basic ' + Buffer.from(credentials.username + ':' + credentials.password).toString('base64');
const knowledge = new ProductKnowledge(env.PRODUCT_KNOWLEDGE_DB_PATH);
let recognitionCalls = 0;
let sent = 0;
const decode = (str) => JSON.parse(str.split('\n每条结果')[0]);
const app = createApp({
  env,
  outreachServiceFactory: () => ({
    mailboxes: { list: () => boxes },
    close() {},
    send() {
      sent++;
      throw Error('验收禁止外发');
    },
  }),
  async fetchImpl(url, init) {
    assert.match(String(url), /^https:\/\/api\.deepseek\.com\//u);
    recognitionCalls++;
    if (url.endsWith('/tools/ocr'))
      return Response.json({
        pages: [
          {
            text: 'IM-47 Width 37 mm\nIM-47H Width 52 mm\nUnassigned 65 mm',
            finish_reason: 'stop',
          },
        ],
      });
    const [, message] = JSON.parse(init.body).messages;
    const blocks = decode(message.content[0].text);
    const parameters = [
      ['IM-47', '37 mm', [30, 350, 450, 550]],
      ['IM-47H', '52 mm', [550, 350, 950, 550]],
      ['', '65 mm', [270, 790, 750, 930]],
      ['TX-47', '37 mm', null],
      ['TX-47H', '52 mm', null],
    ].flatMap(([item, value, box]) => {
      const marker = item ? item + ' width ' + (box ? '' : 'is ') + value : 'unassigned 65 mm';
      const source = blocks.find((b) => b.text.toLowerCase().includes(marker.toLowerCase()));
      return source
        ? [
            {
              block: source.id,
              item,
              field: 'Width',
              value,
              box,
              quote: marker,
              uncertain: !!!item,
            },
          ]
        : [];
    });
    const pictures = parameters.filter((p) => p.box).map((p) => ({ item: p.item, box: p.box }));
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: JSON.stringify({ parameters, pictures, warnings: [] }) },
        },
      ],
    });
  },
});
const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', done));
await listen(app);
const proxy = createServer((req, res) => {
  if (req.headers.authorization !== basic) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="isolated workspace"' });
    return res.end();
  }
  const upstream = request(
    {
      hostname: '127.0.0.1',
      port: app.address().port,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, authorization: '' },
    },
    (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    },
  );
  req.pipe(upstream);
});
await listen(proxy);
env.PORT = String(proxy.address().port);
const base = 'http://127.0.0.1:' + proxy.address().port;
const api = base + '/api/v1/materials';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const image = await sharp(
  Buffer.from(
    '<svg width="700" height="380" xmlns="http://www.w3.org/2000/svg">' +
      '<rect width="700" height="380" fill="white"/><rect x="21" y="133" width="294" height="76" fill="#dce7f7"/>' +
      '<rect x="385" y="133" width="280" height="76" fill="#ffe2a5"/>' +
      '<g font-family="sans-serif" font-size="26"><text x="40" y="178">IM-47 Width 37 mm</text>' +
      '<text x="403" y="178">IM-47H Width 52 mm</text><text x="215" y="338">Unassigned 65 mm</text></g></svg>',
  ),
)
  .png()
  .toBuffer();
const doc = Buffer.concat([
  Buffer.from([0xfe, 0xff]),
  Buffer.from('Width guide\r\nTX-47 width is 37 mm.\r\nTX-47H width is 52 mm.', 'utf16le').swap16(),
]);
const md = Buffer.from(
  [
    '# Tracks',
    '![Fitting](./fitting.png)',
    '![Missing](not-in-this-delivery.png)',
    '![External](https://example.invalid/outside.png)',
    '',
    '# Tracks',
    '| Model | Width |',
    '| --- | --- |',
    '| MD-47 | 37 mm |',
    '| MD-47H | 52 mm |',
  ].join('\n'),
);
const attached = await sharp({
  create: { width: 60, height: 45, channels: 3, background: '#4e705b' },
})
  .png()
  .toBuffer();
const broken = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]);
const inputs = {
  'two-track-regions.png': image,
  'track-notes-utf16be.txt': doc,
  'unreadable-encoding.txt': broken,
  'track-markdown.md': md,
  'fitting.png': attached,
};
for (const [name, bytes] of Object.entries(inputs)) writeFileSync(join(samples, name), bytes);
const accepted = new Map();
const errors = [];
const outside = [];
let browser;
try {
  const executablePath = [
    process.env.MAIL_BROWSER_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
  ].find((value) => value && existsSync(value));
  browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    httpCredentials: credentials,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.request().method() === 'POST')
      console.error(response.status(), response.url());
  });
  page.on('request', (req) => {
    if (req.url().startsWith('https://example.invalid')) outside.push(req.url());
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const source = page.getByRole('region', { name: '同版本原文' });
  const review = page.getByRole('region', { name: '分项审核' });
  const open = (name) => button('预览 ' + basename(name).replace(/\.[^.]+$/u, '')).click();
  const fit = async () =>
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  async function upload(name, type, bytes) {
    await button('新建 / 导入').click();
    const choosing = page.waitForEvent('filechooser');
    const saving = page.waitForResponse(
      (r) =>
        r.url().startsWith(api) &&
        r.request().method() === 'POST' &&
        (r.status() === 201 || r.status() === 202) &&
        new URL(r.url()).searchParams.get('name') === name,
    );
    await page.getByRole('button', { name: '选择文件上传' }).click();
    await (await choosing).setFiles({ name, mimeType: type, buffer: bytes });
    await saving;
    await open(name);
    const r = await page.request.get(api + '?q=' + encodeURIComponent(name));
    const listing = await r.json();
    assert.equal(listing.total, 1);
    const item = listing.items[0];
    accepted.set(name, item);
    const original = api + '/' + item.id + '/document/' + item.documentId;
    const downloaded = await page.request.get(original);
    assert.equal(sha256(await downloaded.body()), sha256(bytes), name);
    return { ...item, original };
  }
  async function confirm(item, field) {
    await review
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: item, exact: true }) })
      .getByRole('button', { name: field, exact: true })
      .click();
    if (item.startsWith('IM')) await source.getByLabel('原文标注区域').waitFor();
    else
      assert.equal(
        await source.locator('[data-located="true"]').textContent(),
        field.split(' · ')[1],
      );
    await review.getByLabel('审核人', { exact: true }).fill('QA 159');
    await button('保存并确认').click();
    await page.getByText('已保存确认', { exact: true }).waitFor();
  }
  await page.goto(base + '/materials');
  await upload('two-track-regions.png', 'image/png', image);
  await confirm('IM-47', 'Width · 37 mm');
  assert.deepEqual(await review.getByLabel('可作为该型号的专用主图外发').count(), 0);
  await button('返回素材库').click();
  const txt = await upload('track-notes-utf16be.txt', 'text/plain', doc);
  await review.getByRole('button', { name: 'Width · 37 mm', exact: true }).click();
  assert.equal(
    await source.locator('[data-located="true"]').textContent(),
    'TX-47 width is 37 mm.',
  );
  await review.getByLabel('审核人', { exact: true }).fill('QA 159');
  await button('保存并确认').click();
  await page.getByText('已保存确认', { exact: true }).waitFor();
  await button('返回素材库').click();
  await upload('unreadable-encoding.txt', 'text/plain', broken);
  await page
    .getByText(/无法完整读取此文本的编码/u)
    .first()
    .waitFor();
  await button('返回素材库').click();
  const markdown = await upload('track-markdown.md', 'text/markdown', md);
  await confirm('MD-47', 'Width · 37 mm');
  const attachmentSaved = page.waitForResponse(
    (r) => r.url().includes('/evidence?') && r.status() === 201,
  );
  await source.getByLabel('添加随附图片', { exact: true }).setInputFiles({
    name: 'fitting.png',
    mimeType: 'image/png',
    buffer: attached,
  });
  await attachmentSaved;
  await page.getByText('已关联随附图片', { exact: true }).waitFor();
  const related = source.locator('img').first();
  await related.waitFor();
  assert.equal(await related.evaluate((el) => el.naturalWidth > 0), true);
  await source.getByText(/not-in-this-delivery.*待核对/u).waitFor();
  await source.getByText(/outside.png.*待核对/u).waitFor();
  assert.equal((await fetch(markdown.original)).status, 401);
  const wrongEvidence =
    markdown.original.replace(markdown.id, txt.id) +
    '/review-image?key=' +
    (await related.getAttribute('src')).split('key=')[1];
  assert.equal((await page.request.get(wrongEvidence)).status(), 404);
  await button('返回素材库').click();
  const priorRecognition = recognitionCalls;
  for (const [i, name] of videos.entries()) {
    const bytes = readFileSync(join(samples, name));
    const file = await upload(name, 'video/mp4', bytes);
    const player = page.getByLabel(name, { exact: true }).filter({ visible: true });
    if (i < 2) {
      assert.equal(await player.evaluate((el) => el.tagName), 'VIDEO');
      await player.evaluate(async (el) => {
        el.muted = true;
        await el.play();
      });
      await page.waitForFunction(() =>
        [...document.querySelectorAll('video')].some((el) => el.currentTime > 0.15),
      );
      const part = await page.request.get(file.original, { headers: { Range: 'bytes=3-8' } });
      assert.equal(part.status(), 206);
      assert.deepEqual(await part.body(), bytes.subarray(3, 9));
    }
    await button('允许作为邮件附件外发').click();
    await page.getByText('已允许外发原片', { exact: true }).waitFor();
    const eligible = materialVideoChoice(knowledge, boxes[0], file.id, file.documentId);
    assert.equal(Boolean(eligible), i < 2);
    const reparse = await page.request.post(
      api + '/' + file.id + '/extract/' + file.documentId + '?reparse=1',
    );
    assert.equal(reparse.status(), 400);
    await fit();
    await button('返回素材库').click();
  }
  assert.equal(recognitionCalls, priorRecognition);
  assert.equal(
    (
      await fetch(
        api + '/' + accepted.get(videos[0]).id + '/document/' + accepted.get(videos[0]).documentId,
      )
    ).status,
    401,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  for (const [name, item, value] of [
    ['two-track-regions.png', 'IM-47H', '52 mm'],
    ['track-notes-utf16be.txt', 'TX-47H', '52 mm'],
    ['track-markdown.md', 'MD-47H', '52 mm'],
  ]) {
    await open(name);
    await review.getByRole('button', { name: 'Width · 52 mm', exact: true }).click();
    if (item.startsWith('IM')) await source.getByLabel('原文标注区域').waitFor();
    else assert.ok((await source.locator('[data-located="true"]').textContent()).includes('52 mm'));
    await review.getByLabel('审核人', { exact: true }).fill('QA 159');
    await button('保存并确认').click();
    await page.getByText('已保存确认', { exact: true }).waitFor();
    await fit();
    const file = accepted.get(name);
    const reloaded = await (await page.request.get(api + '/' + file.id)).json();
    assert.equal(reloaded.confirmedParameters.find((p) => p.item === item).value, value);
    const answer = (box, model, picked) =>
      answerMailQuestion(
        knowledge,
        { ...box, knowledgeProductIds: picked },
        'How wide is ' + model + '?',
        Date.now(),
        { forDraft: true },
      );
    assert.equal(answer(boxes[0], item, [file.id]).sources[0].value, value);
    assert.ok(answer(boxes[0], item, [file.id]).sources[0].evidence[0].ref);
    assert.deepEqual(answer(boxes[1], item, []).sources, []);
    assert.deepEqual(answer(boxes[0], item + 'X', [file.id]).sources, []);
    if (item === 'IM-47H') {
      await source.getByRole('button', { name: '标注原图区域' }).click();
      const originalImage = source.getByRole('img', { name });
      await originalImage.click({ position: { x: 180, y: 52 } });
      await originalImage.click({ position: { x: 260, y: 92 } });
      await source.getByLabel('标注内容').selectOption('image');
      await source.getByLabel('完整型号', { exact: true }).fill(item);
      await source.getByRole('button', { name: '确认标注' }).click();
      await page.getByText('已保存确认', { exact: true }).waitFor();
      const marked = await (await page.request.get(api + '/' + file.id)).json();
      assert.deepEqual(
        marked.confirmedImages.map((image) => [
          image.item,
          image.allowAttachment,
          image.evidence[0].box.length,
        ]),
        [[item, false, 4]],
      );
    }
    await button('返回素材库').click();
  }
  await open('track-markdown.md');
  await review.getByLabel('审核状态').selectOption('未归属');
  await review.getByRole('button', { name: '配图', exact: true }).click();
  await review.getByLabel('完整型号', { exact: true }).fill('MD-47');
  await review.getByLabel('审核人', { exact: true }).fill('QA 159');
  await button('保存并确认').click();
  await page.getByText('已保存确认', { exact: true }).waitFor();
  assert.deepEqual(
    (await (await page.request.get(api + '/' + markdown.id)).json()).confirmedImages.map((p) => [
      p.item,
      p.allowAttachment,
    ]),
    [['MD-47', false]],
  );
  await button('返回素材库').click();
  for (const name of videos.slice(0, 2)) {
    await open(name);
    const player = page.getByLabel(name, { exact: true }).filter({ visible: true });
    await player.evaluate(async (el) => {
      el.muted = true;
      await el.play();
    });
    await page.waitForFunction(() =>
      [...document.querySelectorAll('video')].some((el) => el.currentTime > 0.15),
    );
    assert.equal(await player.evaluate((el) => el.playsInline), true);
    await fit();
    await button('返回素材库').click();
  }
  const timings = {};
  for (const { id, fileName } of accepted.values()) {
    const times = [];
    let size;
    for (let n = 0; n < 12; n++) {
      const start = performance.now();
      const read = await page.request.get(api + '/' + id);
      assert.equal(read.status(), 200);
      size = (await read.body()).length;
      times.push(performance.now() - start);
    }
    timings[fileName] = {
      first: Math.round(times.shift()),
      median: Math.round(times.sort((a, b) => a - b)[5]),
      max: Math.round(Math.max(...times)),
      bytes: size,
    };
  }
  assert.deepEqual(outside, []);
  assert.deepEqual(errors, []);
  assert.equal(sent, 0);
  console.log(
    JSON.stringify(
      { desktop: '1440x900', mobile: '390x844', sent, recognitionCalls, timings },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await new Promise((done) => proxy.close(done));
  await app.shutdown();
  knowledge.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
