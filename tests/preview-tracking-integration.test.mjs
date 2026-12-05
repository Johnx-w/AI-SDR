import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { chromium } from 'playwright-core';
import { tradeRoot, tradeUsers } from './helpers/trade-document-fixture.mjs';
import {
  mailboxPath,
  recipients,
  startPreviewTrackingDemo,
  verificationTarget,
} from './helpers/preview-tracking-fixture.mjs';

const tracking = '/api/v1/connections/mail-tracking';
const flow = '/api/v1/outreach/mail-return';
const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));

test(
  '合并候选的报价和形式发票预览、正式 PDF、受控收件及回流相互贯通',
  { timeout: 90000 },
  async (t) => {
    const fixture = await startPreviewTrackingDemo({ rejectFirst: true });
    t.after(fixture.close);
    const { quote: quoteSample, pi: invoiceSample } = fixture.samples;
    const read = async (route, user = 'admin') => {
      const response = await fixture.api(user, route);
      assert.equal(response.status, 200, route);
      return response.json();
    };
    const change = async (user, route, method, payload, expected = 200) => {
      const response = await fixture.api(user, route, method, payload);
      assert.equal(response.status, expected, route);
      return response.json();
    };

    const { items } = await read(tradeRoot);
    const doc = (number) => items.find((item) => item.number === number);
    const quote = doc(quoteSample.number),
      invoice = doc(invoiceSample.number),
      historic = doc('LOCAL-Q-NORTH');
    assert.equal(
      quote.total,
      quoteSample.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
    );
    assert.equal(
      invoice.total,
      invoiceSample.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
    );
    assert.deepEqual([quote.seller, invoice.seller], ['Hearth Export', 'Seabreeze Export']);
    const quoteResponse = await read(tradeRoot + '/' + quote.id + '/pdf-preview?page=1', 'writer');
    const invoiceResponse = await read(
      tradeRoot + '/' + invoice.id + '/pdf-preview?page=1',
      'writer',
    );
    assert.equal(quoteResponse.pageCount, 1);
    assert.ok(invoiceResponse.pageCount >= 2);
    assert.equal(
      (await read(tradeRoot + '/' + historic.id + '/pdf-preview?page=1')).source,
      'stored',
    );
    assert.equal(
      (await fixture.api('reader', tradeRoot + '/' + quote.id + '/pdf-preview?page=1')).status,
      404,
    );
    assert.equal(
      (await fixture.api('writer', tradeRoot + '/' + invoice.id + '/pdf', 'POST')).status,
      409,
    );

    const downloaded = await fixture.api('writer', tradeRoot + '/' + quote.id + '/pdf', 'POST');
    assert.equal(downloaded.status, 200);
    const pdf = Buffer.from(await downloaded.arrayBuffer());
    const library = await PDFiumLibrary.init();
    try {
      const file = await library.loadDocument(pdf);
      try {
        assert.equal(file.getPageCount(), quoteResponse.pageCount);
      } finally {
        file.destroy();
      }
    } finally {
      library.destroy();
    }
    assert.deepEqual(
      Buffer.from(
        await (
          await fixture.api('writer', tradeRoot + '/' + quote.id + '/pdf', 'POST')
        ).arrayBuffer(),
      ),
      pdf,
    );

    const current = await read(tracking);
    assert.equal(current.source, 'environment');
    const config = {
      enabled: true,
      origin: current.origin,
      version: current.version,
      generateKey: true,
    };
    await change('writer', tracking, 'PUT', config, 403);
    const saved = await change('admin', tracking, 'PUT', config);
    assert.equal(saved.keySource, 'workspace');
    const sender = (mailboxId, recipient, actor = 'admin', requestId = randomUUID()) =>
      change(
        actor,
        tracking + '/test',
        'POST',
        { mailboxId, recipient, requestId },
        actor === 'admin' ? 200 : 403,
      );
    await sender('preview-north', recipients[0], 'writer');
    const failed = await sender('preview-north', recipients[0]);
    assert.equal(failed.state, 'failed');
    const requestId = randomUUID();
    const a = await sender('preview-north', recipients[0], 'admin', requestId);
    const repeated = await sender('preview-north', recipients[0], 'admin', requestId);
    const b = await sender('preview-south', recipients[1]);
    assert.deepEqual([a.state, b.state], ['waiting', 'waiting']);
    assert.equal(repeated.id, a.id);
    assert.notEqual(a.number, b.number);
    assert.equal(fixture.inbox.size, 2);
    assert.equal((await read(flow)).totals.sent, 4, '受控发信不计入日常发信');
    assert.equal((await fixture.api('writer', mailboxPath)).status, 403);
    const delivered = Array.from(fixture.inbox.values()).find((item) => item.to === recipients[1]);
    assert.ok(delivered.open && delivered.click);
    const pixels = await fetch(fixture.origin + delivered.open);
    assert.equal(pixels.status, 200);
    const redirect = await fetch(fixture.origin + delivered.click, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), verificationTarget);
    const updated = await read(tracking);
    assert.deepEqual(
      [
        updated.verification.id,
        updated.verification.state,
        updated.verification.opened,
        updated.verification.clicked,
      ],
      [b.id, 'verified', 1, 1],
    );
    const detail = (id) =>
      read(flow + '/detail?' + new URLSearchParams({ id: 'verification:' + id }));
    assert.ok((await detail(b.id)).events.some((event) => event.target === verificationTarget));
    assert.ok(
      (await detail(a.id)).events.every((event) => event.kind !== 'open' && event.kind !== 'click'),
    );
    assert.equal(
      (await fixture.api('writer', flow + '/detail?id=verification:' + b.id)).status,
      403,
    );

    await t.test(
      'Edge 桌面和手机从正常导航打开多页预览及受控回流时间线',
      {
        skip: !executablePath || !existsSync('dist/index.html'),
      },
      async () => {
        const browser = await chromium.launch({ executablePath });
        try {
          for (const width of [1440, 390]) {
            const page = await browser.newPage({
              viewport: { width, height: width === 390 ? 844 : 900 },
              isMobile: width === 390,
              hasTouch: width === 390,
              httpCredentials: { username: 'admin', password: tradeUsers.admin },
            });
            page.setDefaultTimeout(10000);
            await page.goto(fixture.origin);
            await page.locator('#root[data-interactive]').waitFor();
            const nav = page.getByRole('navigation', { name: '主导航', exact: true });
            const go = async (name) => {
              if (width === 390 && !(await nav.isVisible()))
                await page.getByRole('button', { name: '展开导航', exact: true }).click();
              await nav.getByRole('link', { name, exact: true }).click();
            };
            await go('单据平台');
            await page
              .getByRole('navigation', { name: '单据平台栏目' })
              .getByRole('button', { name: '历史单据', exact: true })
              .click();
            await page.getByRole('button', { name: invoiceSample.number, exact: true }).click();
            await page.getByRole('button', { name: '预览', exact: true }).click();
            const region = page.getByRole('region', { name: '单据预览', exact: true });
            await region
              .getByRole('img', {
                name: '单据第 1 页，共 ' + invoiceResponse.pageCount + ' 页',
                exact: true,
              })
              .waitFor();
            await region.getByRole('button', { name: '适合宽度' }).click();
            await region.getByRole('button', { name: '下一页', exact: true }).click();
            await region
              .getByRole('img', {
                name: '单据第 2 页，共 ' + invoiceResponse.pageCount + ' 页',
                exact: true,
              })
              .waitFor();
            await go('API 连接');
            await page
              .getByRole('navigation', { name: 'API 连接栏目' })
              .getByRole('button', { name: '邮件回流', exact: true })
              .click();
            await page.getByText('受控回流验证成功', { exact: true }).waitFor();
            await page.getByRole('link', { name: '查看验证邮件回流', exact: true }).click();
            await page
              .getByRole('region', { name: '回流时间线' })
              .getByRole('link', { name: verificationTarget, exact: true })
              .waitFor();
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
              true,
            );
            await page.close();
          }
        } finally {
          await browser.close();
        }
      },
    );
  },
);
