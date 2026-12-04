import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { openContactFixture } from './helpers/contact-directory.mjs';
import { openExportFixture } from './helpers/customer-exports.mjs';

const previewUrl = process.env.CONTACT_EXPORT_PREVIEW_URL;
const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));

test(
  '桌面和手机从客户库导出 CSV、逐批下载 AI 文件并在重新打开后恢复失败批次',
  {
    skip: (!process.env.CONTACT_EXPORT_BROWSER && !previewUrl) || !executablePath,
    timeout: 60_000,
  },
  async (t) => {
    const fixture = await openExportFixture(t);
    const { base } = await fixture.start();
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1150, height: 713 } });
    page.setDefaultTimeout(8000);
    await page.goto(base);
    await page.locator('a[href="/leads"]:visible').first().click();
    const heading = page.locator('.heading-actions');
    const trigger = heading.getByRole('button', { name: '导出客户', exact: true });
    const close = () => page.getByRole('button', { name: '关闭弹窗' }).click();
    async function open(label) {
      await trigger.click();
      await heading.getByRole('button', { name: label, exact: true }).click();
    }
    await trigger.click();
    await heading.getByRole('button', { name: '导出客户 CSV' }).waitFor();
    await trigger.press('Escape');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    await page.getByRole('checkbox', { name: '选择 Coral Shades' }).first().check();
    await page.getByRole('button', { name: '下一页' }).click();
    await page.getByRole('checkbox', { name: '选择 Shades 8', exact: true }).check();

    await open('导出客户 CSV');
    const csv = page.getByRole('dialog', { name: '导出客户 CSV' });
    const range = csv.getByRole('combobox', { name: '导出范围' });
    assert.equal(await range.inputValue(), 'selected');
    assert.deepEqual(await range.locator('option').allTextContents(), [
      '已勾选客户 · 2 家',
      '当前筛选结果（含其他分页） · 122 家',
      '全部客户 · 122 家',
    ]);
    await csv.getByRole('button', { name: '开始导出' }).click();
    const history = page.getByRole('dialog', { name: '导出记录' });
    async function download(label) {
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        history.getByRole('link', { name: label, exact: true }).click(),
      ]);
      return readFile(await file.path(), 'utf8');
    }
    const csvText = await download('下载 CSV');
    assert.equal(csvText.split('\r\n').length, 3);
    assert.match(csvText, /shades-0\.example\.net/);
    assert.match(csvText, /shades-8\.example\.net/);
    await close();

    await open('导出给 AI');
    const ai = page.getByRole('dialog', { name: '导出给 AI 查找联系人' });
    const aiRange = ai.getByRole('combobox', { name: '导出范围' });
    assert.equal(await aiRange.inputValue(), 'selected');
    await ai.getByRole('button', { name: '开始导出' }).click();
    assert.deepEqual(
      JSON.parse(await download('下载第 1 批')).customers.map(({ customer_id }) => customer_id),
      ['export-0', 'export-8'],
    );
    await close();

    const query = page.getByRole('textbox', { name: '搜索公司或域名' });
    await query.fill('Shades 10');
    await page.getByText('共 11 条线索', { exact: true }).waitFor();
    await page.getByRole('button', { name: '下一页' }).click();
    await page.getByRole('checkbox', { name: '选择 Shades 107', exact: true }).waitFor();
    await open('导出客户 CSV');
    await range.selectOption('filtered');
    await csv.getByRole('button', { name: '开始导出' }).click();
    const filtered = await download('下载 CSV');
    assert.deepEqual(
      filtered
        .split('\r\n')
        .slice(1)
        .map((row) => Number(/https:\/\/shades-(\d+)\.example\.net\//.exec(row)?.[1])),
      [10, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109],
    );
    await close();

    await page.setViewportSize({ width: 390, height: 844 });
    await query.fill('nothing-in-fixture');
    await page.getByText('共 0 条线索', { exact: true }).waitFor();
    await open('导出给 AI');
    await aiRange.selectOption('filtered');
    await ai.getByText('没有可导出的客户').waitFor();
    assert.equal(await ai.getByRole('button', { name: '开始导出' }).isDisabled(), true);
    await aiRange.selectOption('all');
    assert.equal(await ai.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1), true);
    fixture.changeDirectory('export-101', true);
    await ai.getByRole('button', { name: '开始导出' }).click();
    await history.waitFor();
    await close();
    await page.reload();
    await open('导出记录');
    await history
      .locator('li')
      .filter({ hasText: 'AI 联系人查找' })
      .filter({ hasText: '全部客户' })
      .getByRole('button', { name: '查看详情' })
      .click();
    const first = JSON.parse(await download('下载第 1 批'));
    assert.equal(first.customers.length, 100);
    await history.getByRole('button', { name: '重试第 2 批' }).waitFor();
    fixture.changeDirectory('export-101', false);
    await history.getByRole('button', { name: '重试第 2 批' }).click();
    const second = JSON.parse(await download('下载第 2 批'));
    assert.deepEqual(
      [...first.customers, ...second.customers].map(({ customer_id }) => customer_id),
      fixture.records.map(({ record_id }) => record_id),
    );
    await history.getByRole('button', { name: '复制查找指令' }).waitFor();
    await history.getByText('查看查找指令', { exact: true }).click();
    assert.match(await history.getByRole('textbox', { name: '查找指令' }).inputValue(), /LinkedIn/);
    assert.equal(
      await history.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1),
      true,
    );
    await close();

    await query.fill('Shades 11');
    await page.getByText('共 11 条线索', { exact: true }).waitFor();
    await open('导出给 AI');
    assert.equal(await aiRange.inputValue(), 'filtered');
    await ai.getByRole('button', { name: '开始导出' }).click();
    assert.deepEqual(
      JSON.parse(await download('下载第 1 批')).customers.map(({ customer_id }) => customer_id),
      [11, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119].map((id) => 'export-' + id),
    );
    await close();
    await open('导出客户 CSV');
    await range.selectOption('all');
    await csv.getByRole('button', { name: '开始导出' }).click();
    assert.equal((await download('下载 CSV')).split('\r\n').length, 123);
    await close();

    await heading.getByRole('button', { name: '回填联系人', exact: true }).click();
    await page
      .getByRole('dialog', { name: '预览并回填联系人' })
      .getByLabel('上传 AI 返回的 JSON')
      .waitFor();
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
      assert.doesNotMatch(
        await result.textContent(),
        /未核实的联系方式|info@plain.example.net|290002000|用途待确认/,
      );
      if (owner) {
        const rows = result.locator('.contact-line').filter({ hasText: owner });
        assert.equal(await rows.count(), count);
        assert.match(await rows.first().innerText(), count === 2 ? /采购/ : /供应商合作/);
      } else {
        assert.equal(await result.locator('a[href^="mailto:"],a[href^="tel:"]').count(), 0);
        await result.getByText('暂无邮箱').waitFor();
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
          await form.getByRole('button', { name: '确认已核实并保存' }).click();
          await dialog
            .getByRole('alert')
            .filter({ hasText: /有效的 wa.me 链接/ })
            .waitFor();
          assert.equal(await form.getByLabel('名字').inputValue(), 'Morgan Lee');
          await form.getByLabel('WhatsApp').fill(phone);
        }
        await form.getByRole('button', { name: '确认已核实并保存' }).click();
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
        await form.getByRole('button', { name: '确认已核实并保存' }).click();
        await result.getByText('Morgan Lee · Senior Buyer', { exact: true }).first().waitFor();
        assert.equal(await result.locator('a[href="https://wa.me/' + digits + '"]').count(), 1);
      }
      await dialog.getByRole('button', { name: '关闭弹窗' }).click();
    }
  },
);
