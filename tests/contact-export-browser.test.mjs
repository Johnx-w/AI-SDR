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
    const result = dialog.locator('.contact-channels');
    const add = dialog.getByRole('button', { name: '新增联系方式' });
    for (const [company, owner, count] of [
      ['Harbour Blinds', 'Alex Reeves', 2],
      ['Cove Awnings', 'Supplier Partnerships Team', 1],
      ['Plain Shades', '', 0],
    ]) {
      if (!count) await page.setViewportSize({ width: 390, height: 844 });
      await page.getByText(company, { exact: true }).first().click();
      await dialog.getByRole('button', { name: '联系方式', exact: true }).click();
      await dialog.getByRole('button', { name: '复核官网' }).click();
      await dialog.getByText('已复核官网', { exact: true }).waitFor();
      assert.doesNotMatch(await result.innerText(), /业务联系表单|开发名单|原始采集记录/);
      const pending = result.locator('.contact-unverified');
      assert.equal(await pending.evaluate((el) => el.open), false);
      if (owner) {
        const rows = result.locator('.contact-line').filter({ hasText: owner });
        assert.equal(await rows.count(), count);
        assert.match(await rows.first().innerText(), count === 2 ? /采购/ : /供应商合作/);
        if (count === 1) assert.match(await pending.innerText(), /（0）/);
      } else {
        await result.getByRole('link', { name: 'info@plain.example.net' }).waitFor();
        await pending.getByText('未核实的联系方式（1）').click();
        await pending.getByText('官网通用入口').waitFor();
        assert.equal(
          await pending.getByRole('link', { name: '官网出处' }).getAttribute('href'),
          'https://plain.example.net/contact',
        );
      }
      await add.click();
      const form = dialog.locator('form.contact-editor');
      assert.deepEqual(await form.locator('label').allTextContents(), [
        '名字',
        '职位',
        '邮箱',
        '电话',
        'WhatsApp',
        '领英',
      ]);
      assert.equal(await form.locator('select').count(), 0);
      if (count === 1) await form.getByRole('button', { name: '取消' }).click();
      else {
        const phone = count ? '+61 412345678' : '+64 212345678';
        for (const [label, value] of Object.entries({
          名字: 'Morgan Lee',
          职位: 'Buyer',
          邮箱: 'morgan@example.net',
          电话: phone,
          WhatsApp: 'https://wa.me/' + phone.replace(/\D/g, ''),
          领英: 'https://www.linkedin.com/in/morgan-lee/',
        }))
          await form.getByLabel(label, { exact: true }).fill(value);
        if (!count) {
          await form.getByLabel('WhatsApp').fill('wa.me/123');
          await form.getByRole('button', { name: '保存联系方式' }).click();
          await dialog
            .getByRole('alert')
            .filter({ hasText: /有效的 wa.me 链接/ })
            .waitFor();
          assert.equal(await form.getByLabel('名字').inputValue(), 'Morgan Lee');
          await form.getByLabel('WhatsApp').fill(phone);
        }
        await form.getByRole('button', { name: '保存联系方式' }).click();
        await dialog.getByText('联系方式已保存').waitFor();
        await dialog.getByRole('button', { name: '关闭弹窗' }).click();
        await page.getByText(company, { exact: true }).first().click();
        await dialog.getByRole('button', { name: '联系方式', exact: true }).click();
        await result.getByRole('link', { name: 'morgan@example.net' }).waitFor();
        const digits = phone.replace(/\D/g, '');
        for (const target of [
          'tel:+' + digits,
          'https://wa.me/' + digits,
          'https://www.linkedin.com/in/morgan-lee/',
        ]) {
          assert.equal(await result.locator('a[href="' + target + '"]').count(), 1);
        }
        assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
        await result.getByRole('button', { name: '编辑 Morgan Lee 的morgan@example.net' }).click();
        assert.equal(await form.getByLabel('职位').inputValue(), 'Buyer');
        await form.getByLabel('职位').fill('Senior Buyer');
        await form.getByRole('button', { name: '保存联系方式' }).click();
        await result.getByText('Morgan Lee · Senior Buyer', { exact: true }).first().waitFor();
        assert.equal(await result.locator('a[href="https://wa.me/' + digits + '"]').count(), 1);
      }
      await dialog.getByRole('button', { name: '关闭弹窗' }).click();
    }
  },
);
