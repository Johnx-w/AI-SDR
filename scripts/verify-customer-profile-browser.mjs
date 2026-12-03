import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startCustomerProfileAcceptance } from './acceptance-customer-profile.mjs';

const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));
assert.ok(executablePath, '需要安装 Edge 或 Chromium，或设置 MAIL_BROWSER_PATH');

const screenshotDir = process.argv[2];
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
const takeScreenshot = (page, filename) =>
  screenshotDir && page.screenshot({ path: join(screenshotDir, filename + '.png') });
const browser = await chromium.launch({ executablePath });

async function checkLayout(page, dialog) {
  assert.ok(
    await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const body = element.querySelector('.prospect-detail');
      return (
        rect.left >= -1 &&
        rect.right <= innerWidth + 1 &&
        body.clientWidth > 0 &&
        body.scrollWidth <= body.clientWidth + 1
      );
    }),
    '客户详情或正文在水平方向溢出',
  );
  assert.equal(await page.getByRole('button', { name: '官网证据', exact: true }).count(), 0);
  for (const name of ['客户画像', '联系方式', '沟通与跟进', '原始字段'])
    assert.ok(await dialog.getByRole('button', { name, exact: true }).isVisible());
}

async function verify(platform, viewport) {
  const acceptance = await startCustomerProfileAcceptance(0);
  const context = await browser.newContext({
    viewport,
    hasTouch: platform === 'mobile',
    locale: 'zh-CN',
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const retryRequests = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/trade-records/retry')) retryRequests.push(req.method());
    });
    await page.goto(acceptance.url + '/leads');
    await page.getByRole('heading', { name: '客户库', exact: true }).waitFor();
    const dialog = page.getByRole('dialog', { name: '客户档案' });
    const opportunity = dialog.getByRole('region', { name: '潜在供货机会' });
    const products = dialog.getByRole('region', { name: '主营产品与服务' });
    const summary = (name) => dialog.locator('summary').filter({ hasText: name }).first();
    const open = async (name) => {
      if (await dialog.isVisible()) await dialog.getByRole('button', { name: '关闭弹窗' }).click();
      await page.getByRole('button', { name: '查看 ' + name, exact: true }).click();
      await dialog.getByRole('heading', { name, exact: true }).waitFor();
      await opportunity.waitFor();
      await checkLayout(page, dialog);
    };
    const expand = async (name) => {
      const row = summary(name);
      if (!(await row.evaluate((node) => node.parentElement.open))) await row.click();
    };
    const openTrades = async () => {
      await expand(/^更多资料/);
      await expand(/^贸易记录/);
      return summary(/^贸易记录/).locator('..');
    };
    const hasTrade = (record) => opportunity.getByText(record, { exact: false });
    const firstRecord = 'POLYESTER FABRIC FOR ROLLER BLINDS';
    const secondRecord = 'ASSEMBLED MANUAL ROLLER BLINDS';
    const unrelatedRecord = 'VERTICAL BLIND SAMPLE SWATCHES';
    const operatingQuote = 'We make roller blinds in our own workshop.';
    const rawFields = dialog.getByRole('region', { name: '原始字段' });
    const showRawFields = async () => {
      await dialog.getByRole('button', { name: '原始字段', exact: true }).click();
      await rawFields.waitFor();
      await checkLayout(page, dialog);
    };

    await open('Harbor Window Works');
    const honeycomb = products.getByRole('img', { name: '蜂巢帘', exact: true }).first();
    await honeycomb.waitFor();
    await honeycomb.scrollIntoViewIfNeeded();
    await page.waitForFunction(() =>
      [...document.images].some((img) => img.alt === '蜂巢帘' && img.naturalWidth > 0),
    );
    assert.ok(await products.getByText('按尺寸定制', { exact: true }).first().isVisible());
    assert.ok(!(await products.getByText(firstRecord).count()), '提单品名被混入主营产品');
    await takeScreenshot(page, platform + '-products');
    const [image] = await Promise.all([page.waitForEvent('popup'), honeycomb.click()]);
    assert.match(image.url(), /\/fixture-image\/honeycomb$/);
    await image.close();
    await expand(/^查看全部产品/);
    assert.ok(await products.getByText('百褶帘', { exact: true }).isVisible());
    const [website] = await Promise.all([
      page.waitForEvent('popup'),
      products
        .getByRole('link', { name: /官网出处/ })
        .first()
        .click(),
    ]);
    await website.getByRole('heading', { name: 'Window coverings' }).waitFor();
    await website.close();
    await opportunity.getByText(/通常多久补货一次/).waitFor();
    await hasTrade(firstRecord).waitFor();
    assert.equal(await hasTrade(unrelatedRecord).count(), 0, '无关记录关联到了当前机会');
    assert.equal(await hasTrade(secondRecord).count(), 0, '另一家客户的记录串到当前客户');
    await opportunity.scrollIntoViewIfNeeded();
    await takeScreenshot(page, platform + '-opportunities');
    await opportunity.getByRole('button', { name: '查看记录', exact: true }).click();
    let trades = summary(/^贸易记录/).locator('..');
    for (const value of [firstRecord, 'Harbor Window Works Pty Ltd', '收货人', '2026-09-18'])
      await trades.getByText(value, { exact: false }).first().waitFor();
    await trades.getByText(unrelatedRecord, { exact: false }).waitFor();
    await checkLayout(page, dialog);
    await takeScreenshot(page, platform + '-trade-record');
    await products.getByRole('button', { name: '查看官网资料', exact: true }).click();
    await dialog.getByText('官网提供按尺寸定制的卷帘，并展示斑马帘。', { exact: true }).waitFor();
    assert.equal(await dialog.locator('.website-evidence-quotes').count(), 0);
    const primary = opportunity.getByRole('article', { name: '供货机会：材料配件 · 卷帘面料' });
    await expand(/^查看依据 · 经营角色$/);
    await primary.locator('blockquote').getByText(operatingQuote, { exact: true }).waitFor();
    await primary.getByRole('link', { name: '查看出处', exact: false }).first().waitFor();
    assert.equal(await primary.locator('blockquote').count(), 1);
    await takeScreenshot(page, platform + '-opportunity-quote');
    await showRawFields();
    await rawFields.getByText('Sydney', { exact: true }).waitFor();
    await expand(/^企业经营产品$/);
    await rawFields
      .locator('pre')
      .getByText(/Pleated blinds/)
      .waitFor();
    assert.equal(await rawFields.locator('blockquote').count(), 0);
    assert.equal(await rawFields.getByText(operatingQuote, { exact: true }).count(), 0);
    await checkLayout(page, dialog);
    await takeScreenshot(page, platform + '-raw-fields');

    await open('Linden Shade Supply');
    await opportunity.getByText(/对交付有什么要求/).waitFor();
    await hasTrade(secondRecord).waitFor();
    assert.equal(await hasTrade(firstRecord).count(), 0);
    assert.equal(await hasTrade(unrelatedRecord).count(), 0);
    await showRawFields();
    await rawFields.getByText('Toronto', { exact: true }).waitFor();
    assert.equal(await rawFields.getByText('Sydney', { exact: true }).count(), 0);
    assert.equal(await rawFields.getByText(/采集原文/).count(), 0);
    assert.equal(await rawFields.getByText('Pleated blinds', { exact: true }).count(), 0);

    await open('Westhaven Blinds');
    assert.equal(await products.locator('img').count(), 0);
    await products.getByText('卷帘', { exact: true }).first().waitFor();
    await products.getByRole('link', { name: '卷帘 · 官网出处', exact: true }).waitFor();
    await opportunity.getByRole('link', { name: '查看出处', exact: false }).first().waitFor();
    assert.equal(await opportunity.locator('blockquote').count(), 0);
    assert.equal(await opportunity.locator('details.profile-evidence').count(), 0);
    await showRawFields();
    assert.equal(await rawFields.getByText(/采集原文/).count(), 0);
    await dialog.getByRole('button', { name: '客户画像', exact: true }).click();
    assert.equal(
      await opportunity.getByRole('button', { name: '查看记录', exact: true }).count(),
      0,
    );
    trades = await openTrades();
    await trades.getByText('海关服务未接入', { exact: false }).waitFor();
    await takeScreenshot(page, platform + '-no-service');

    await open('Cedar Measure & Fit');
    assert.equal(
      await opportunity.getByRole('button', { name: '查看记录', exact: true }).count(),
      0,
    );
    trades = await openTrades();
    await trades.getByText('在本次查询范围内未找到匹配记录', { exact: false }).waitFor();
    await trades.getByText('澳大利亚、加拿大 · 2025–2026 年', { exact: false }).waitFor();

    await open('Alder Screen Company');
    assert.equal(await hasTrade('WOVEN BLACKOUT FABRIC').count(), 0);
    trades = await openTrades();
    await trades.getByText('主体待核对', { exact: false }).first().waitFor();
    await trades.getByText('Alder Screen Logistics', { exact: false }).waitFor();

    await open('Beacon Window Retail');
    trades = await openTrades();
    await trades.getByText('尚未查询', { exact: false }).waitFor();
    assert.equal(await opportunity.locator('details.profile-evidence').count(), 0);
    await showRawFields();
    await rawFields.getByText('尚无已保存的档案字段或发现原帖。', { exact: true }).waitFor();

    await open('Northpoint Window Systems');
    assert.deepEqual(retryRequests, [], '打开档案不应自动触发外部查询');
    trades = await openTrades();
    await trades.getByText('贸易记录查询失败', { exact: false }).waitFor();
    await trades.getByText('服务商响应超时', { exact: false }).waitFor();
    const retry = trades.getByRole('button', { name: '重试查询', exact: true });
    await retry.click();
    await trades.getByText('在本次查询范围内未找到匹配记录', { exact: false }).waitFor();
    assert.deepEqual(retryRequests, ['POST']);
    await checkLayout(page, dialog);
    assert.deepEqual(errors, []);
    console.log(
      platform +
        ' ' +
        viewport.width +
        '×' +
        viewport.height +
        '：7 家客户、三类原文、图片与出处、证据归属、查询失败与恢复通过',
    );
  } finally {
    await context.close();
    await acceptance.close();
  }
}

try {
  await verify('desktop', { width: 1440, height: 960 });
  await verify('mobile', { width: 390, height: 844 });
} finally {
  await browser.close();
}
