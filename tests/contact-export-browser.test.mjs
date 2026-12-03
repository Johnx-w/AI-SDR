import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';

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
    const open = page.getByRole('button', { name: '导出给 AI', exact: true });
    await open.click();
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
    await open.click();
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
