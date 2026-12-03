import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { openContactFixture } from './helpers/contact-directory.mjs';

const previewUrl = process.env.CONTACT_EXPORT_PREVIEW_URL;
const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));

test(
  '导出国家列表在弹窗内展开、翻转和滚动，数量字段按屏宽排布',
  {
    skip: !previewUrl || !executablePath,
    timeout: 45_000,
  },
  async (t) => {
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());

    const page = await browser.newPage({ viewport: { width: 1440, height: 820 } });
    page.setDefaultTimeout(8000);
    await page.goto(new URL('/', previewUrl).href);
    await page.locator('a[href="/leads"]:visible').first().click();
    const heading = page.locator('.heading-actions');
    const trigger = heading.getByRole('button', { name: '导出客户', exact: true });
    const refill = heading.getByRole('button', { name: '回填联系人', exact: true });
    async function openExport() {
      await trigger.click();
      await heading.getByRole('button', { name: '导出给 AI', exact: true }).click();
    }
    await trigger.click();
    await heading.getByRole('button', { name: '导出客户 CSV' }).waitFor();
    await trigger.press('Escape');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.doesNotMatch(await page.locator('.library-toolbar').innerText(), /导出给 AI|回填联系人/);
    for (const dimension of ['width', 'height']) {
      assert.equal(
        (await trigger.boundingBox())[dimension],
        (await refill.boundingBox())[dimension],
      );
    }
    await openExport();
    const dialog = page.getByRole('dialog', { name: '导出给 AI 查找联系人' });
    const country = dialog.getByRole('combobox', { name: '导出国家' });
    const number = dialog.getByRole('spinbutton', { name: '最多导出家数' });
    const listbox = dialog.getByRole('listbox');

    async function menuBounds(direction) {
      await page.waitForFunction(
        (side) => {
          const menu = document.querySelector('.geo__menu');
          const bounds = menu?.closest('.directory-transfer')?.getBoundingClientRect();
          const control = document
            .querySelector('.directory-export-fields .geo__control')
            ?.getBoundingClientRect();
          const list = menu?.getBoundingClientRect();
          return (
            bounds &&
            control &&
            list &&
            list.height > 0 &&
            list.top >= bounds.top - 1 &&
            list.bottom <= bounds.bottom + 1 &&
            (side === 'down' ? list.top >= control.bottom : list.bottom <= control.top)
          );
        },
        direction,
        { timeout: 6000 },
      );
    }

    assert.ok(Math.abs((await dialog.boundingBox()).width - 720) < 1);
    assert.ok(Math.abs((await number.boundingBox()).width - 120) < 1);
    assert.ok(Math.abs((await dialog.boundingBox()).height - 584) < 1);
    assert.equal(
      await dialog.locator('form').evaluate((form) => getComputedStyle(form).borderTopWidth),
      '0px',
    );
    await dialog.getByRole('button', { name: '复制查找指令' }).waitFor();
    for (const title of ['查看查找指令', '返回字段说明', '返回文件示例']) {
      const summary = dialog.getByText(title, { exact: true });
      await summary.click();
      assert.equal(await summary.evaluate((el) => el.parentElement.open), true);
      await summary.click();
    }
    await dialog.locator('.directory-transfer').evaluate((el) => {
      el.scrollTop = 0;
    });
    await country.click();
    await menuBounds('down');
    await country.press('End');
    assert.ok(await listbox.evaluate((list) => list.scrollTop > 0));
    assert.equal(await country.evaluate((input) => document.activeElement === input), true);

    await page.setViewportSize({ width: 1000, height: 290 });
    await menuBounds('up');
    await country.fill('Australia');
    await dialog.getByRole('option', { name: /Australia/ }).click();
    assert.match(await dialog.locator('.geo__single-value').innerText(), /Australia/);
    await dialog.getByRole('button', { name: '关闭弹窗' }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await openExport();
    await country.click();
    await menuBounds('down');
    const countryBox = await dialog.locator('.geo__control').boundingBox();
    const numberBox = await number.boundingBox();
    assert.ok(numberBox.y >= countryBox.y + countryBox.height);
    assert.ok(Math.abs(countryBox.width - numberBox.width) < 1);
    await dialog.getByRole('button', { name: '关闭弹窗' }).click();

    await page.setViewportSize({ width: 1440, height: 820 });
    await page.getByRole('button', { name: '回填联系人', exact: true }).click();
    const importDialog = page.getByRole('dialog', { name: '预览并回填联系人' });
    assert.ok((await importDialog.boundingBox()).width > 720);
  },
);

test(
  '客户档案区分未复核、具名联系人、对口部门和仅有通用渠道的结果',
  { skip: !previewUrl || !executablePath, timeout: 45_000 },
  async (t) => {
    const fixture = await openContactFixture();
    t.after(() => fixture.close());
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1104, height: 713 } });
    page.setDefaultTimeout(8000);
    await page.goto(fixture.base);
    await page.locator('a[href="/leads"]:visible').first().click();
    const dialog = page.getByRole('dialog', { name: '客户档案' });
    const result = dialog.getByRole('region', { name: '开发名单概况' });
    const add = dialog.getByRole('button', { name: '新增联系方式' });
    for (const [company, owner, count] of [
      ['Harbour Blinds', 'Alex Reeves', 2],
      ['Cove Awnings', 'Supplier Partnerships Team', 1],
      ['Plain Shades', '', 0],
    ]) {
      if (!count) await page.setViewportSize({ width: 390, height: 844 });
      await page.getByText(company, { exact: true }).first().click();
      await dialog.getByRole('button', { name: '联系方式', exact: true }).click();
      await result.getByText(/尚未复核官网/).waitFor();
      await dialog.getByRole('button', { name: '复核官网' }).click();
      await result.getByText('复核详情', { exact: true }).waitFor();
      assert.doesNotMatch(await result.innerText(), /可先复核|个实时页面/);
      await result.getByText('复核详情', { exact: true }).click();
      await result.getByText(/个实时页面/).waitFor();
      const expected = count ? `可开发渠道 ${count} 条` : '已复核官网，暂无可开发渠道';
      assert.equal(await result.getByRole('status').innerText(), expected);
      if (owner) {
        const card = dialog.getByRole('article', { name: owner });
        assert.equal(await card.locator('.directory-channel').count(), count);
        if (count === 1) assert.doesNotMatch(await result.innerText(), /未纳入原因/);
      } else {
        assert.equal(await dialog.locator('.directory-owner:visible').count(), 0);
        await result.getByText('查看 1 条未纳入原因').click();
        await result.getByText('官网通用入口').waitFor();
        assert.equal(
          await result.getByRole('link', { name: '官网出处' }).getAttribute('href'),
          'https://plain.example.net/contact',
        );
        await dialog.getByText('原始采集记录', { exact: true }).click();
        await dialog
          .getByRole('link', { name: 'info@plain.example.net', exact: true })
          .first()
          .waitFor();
      }
      await add.click();
      await dialog.getByRole('button', { name: '先建联系人或部门' }).waitFor();
      await dialog.getByRole('button', { name: '先录渠道' }).press('Escape');
      assert.equal(await add.getAttribute('aria-expanded'), 'false');
      await dialog.getByRole('button', { name: '关闭弹窗' }).click();
    }
  },
);
