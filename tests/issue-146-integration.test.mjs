import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { startIssue146Acceptance } from './helpers/issue-146-preview.mjs';
import { tradeUsers } from './helpers/trade-document-fixture.mjs';

const browserPath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));

test(
  '同一正式构建从运营总览进入邮件与单据，首页计数对应上下游原始记录',
  { timeout: 85000 },
  async (t) => {
    const fixture = await startIssue146Acceptance();
    t.after(fixture.close);
    const read = async (identity, route) => {
      const response = await fixture.api(identity, route);
      assert.equal(response.status, 200, route);
      return response.json();
    };
    const seven = await read('admin', '/api/v1/overview?period=7d');
    const thirty = await read('admin', '/api/v1/overview?period=30d');
    const counts = (entries) =>
      Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, value.count]));
    assert.deepEqual(counts(seven.operations.actions), {
      incoming: 2,
      sendExceptions: 1,
      documentApproval: 1,
      documentImport: 1,
      documentOcr: 1,
    });
    assert.deepEqual(counts(seven.operations.results), {
      newCustomers: 2,
      acquisition: 2,
      mail: 4,
      quotes: 2,
      exportedDocuments: 1,
    });
    assert.deepEqual(counts(thirty.operations.actions), counts(seven.operations.actions));
    assert.equal(thirty.operations.results.newCustomers.count, 3);
    assert.equal(thirty.operations.results.acquisition.count, 3);
    assert.deepEqual(seven.captures.map((capture) => capture.customerId).sort(), [
      'customer-north',
      'customer-south',
    ]);
    const flow = await read('admin', '/api/v1/outreach/mail-return');
    assert.deepEqual(flow.totals, {
      sent: 4,
      tracked: 2,
      opened: 2,
      clicked: 1,
      replied: 2,
      bounced: 0,
      openRate: 1,
    });
    assert.deepEqual(seven.operations.mailTotals, flow.totals);
    const pending = await read('admin', '/api/v1/trade-documents?status=pending_approval');
    assert.deepEqual(
      pending.items.map((doc) => doc.number),
      ['LOCAL-Q-SOUTH'],
    );
    const empty = await read('reader', '/api/v1/overview?period=7d');
    assert.equal(empty.operations.actions.documentApproval.count, 0);
    assert.equal(empty.operations.results.quotes.count, 0);
    const outside = await read('outside', '/api/v1/overview?period=7d');
    assert.equal(outside.operations.actions.documentApproval.state, 'forbidden');
    assert.equal(outside.operations.actions.documentApproval.count, null);
    assert.equal(outside.operations.actions.documentApproval.to, null);
    assert.equal(outside.operations.actions.incoming.count, 2);
    const anonymous = await fetch(fixture.origin + '/api/v1/outreach/mail-return');
    assert.equal(anonymous.status, 401);

    await t.test(
      'Edge 桌面与手机跨模块点击',
      { skip: !browserPath || !existsSync('dist/index.html') },
      async () => {
        const browser = await chromium.launch({ executablePath: browserPath });
        try {
          for (const mobile of [false, true]) {
            const page = await browser.newPage({
              viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
              isMobile: mobile,
              hasTouch: mobile,
              httpCredentials: { username: 'admin', password: tradeUsers.admin },
            });
            page.setDefaultTimeout(8500);
            const navigation = page.getByRole('navigation', { name: '主导航', exact: true });
            const go = async (label) => {
              if (mobile && !(await navigation.isVisible()))
                await page.getByRole('button', { name: '展开导航', exact: true }).click();
              await navigation.getByRole('link', { name: label, exact: true }).click();
            };
            const tasks = page.getByRole('region', { name: '今日待处理' });
            const results = page.getByRole('region', { name: '团队成果' });
            await page.goto(fixture.origin);
            const period = results.getByRole('combobox', { name: '成果统计期间' });
            await period.waitFor();
            assert.equal(await period.inputValue(), '7d');
            assert.ok(
              await period.evaluate((control) => {
                const style = getComputedStyle(control);
                const context = document.createElement('canvas').getContext('2d');
                context.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ');
                const width = context.measureText(control.selectedOptions[0].text).width;
                return (
                  control.clientWidth -
                    parseFloat(style.paddingLeft) -
                    parseFloat(style.paddingRight) >=
                  width
                );
              }),
              '统计期间的当前选项应完整显示',
            );
            await tasks.getByRole('link', { name: /待处理来信.*2 项/ }).click();
            await page.getByText('Re: 北区选型 · 规格确认', { exact: true }).waitFor();
            await page.getByText('Re: 南区备料 · 规格确认', { exact: true }).waitFor();
            await go('运营总览');
            await tasks.getByRole('link', { name: /发送异常待核实.*1 项/ }).click();
            const task = page.locator('.followup-row').filter({ hasText: 'North Curtain Group' });
            await task.waitFor();
            assert.ok(
              await task.evaluate((row) => {
                const bounds = row.getBoundingClientRect();
                return ['.followup-status', 'svg'].every((selector) => {
                  const control = row.querySelector(selector).getBoundingClientRect();
                  return control.width > 0 && control.right <= bounds.right;
                });
              }),
              '状态与展开按钮应完整显示在任务行内',
            );
            await go('运营总览');
            await tasks.getByRole('link', { name: /待审批单据.*1 项/ }).click();
            await page.getByText('LOCAL-Q-SOUTH', { exact: true }).waitFor();
            assert.equal(await page.getByText('LOCAL-Q-NORTH', { exact: true }).count(), 0);
            await go('运营总览');
            await tasks.getByRole('link', { name: /导入待校对.*1 项/ }).click();
            await page.getByText('待校对报价.csv', { exact: true }).waitFor();
            await go('运营总览');
            await tasks.getByRole('link', { name: /OCR 待校对.*1 项/ }).click();
            await page.getByText('待校对形式发票.png', { exact: true }).waitFor();
            await go('运营总览');
            await results.getByRole('link', { name: /外部客户发信.*4 封/ }).click();
            const sent = page.getByLabel('逐封发信');
            await sent.getByRole('button', { name: /北区选型 · 产品资料/ }).click();
            const timeline = page.getByLabel('回流时间线');
            const target = 'https://catalog.example/roller';
            assert.equal(
              await timeline.getByRole('link', { name: target, exact: true }).getAttribute('href'),
              target,
            );
            await go('运营总览');
            await results.getByRole('link', { name: /新增报价.*2 份/ }).click();
            await page.getByText('LOCAL-Q-NORTH', { exact: true }).waitFor();
            await page.getByText('LOCAL-Q-SOUTH', { exact: true }).waitFor();
            assert.ok(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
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
