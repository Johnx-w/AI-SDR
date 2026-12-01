import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';

test(
  '添加名录只接受文件，批量导入后可归类且客户只读',
  { skip: !process.env.DIRECTORY_PREVIEW_URL },
  async (t) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1100, height: 713 } });
    await page.goto(new URL('/automation?tab=directories', process.env.DIRECTORY_PREVIEW_URL).href);
    const dialog = page.getByRole('dialog'),
      add = page.getByRole('button', { name: '添加名录', exact: true });
    const upload = (name, source) => ({
      name,
      mimeType: name.endsWith('.csv') ? 'text/csv' : 'application/json',
      buffer: Buffer.from(source),
    });
    const csv = upload(
      '协会会员.csv',
      '企业名称,独立官网,经营角色\n南方窗饰,https://south.example.org,零售商\n北方贸易,,进口商',
    );
    const companies = Array.from({ length: 205 }, (_, i) => ({ name: 'Member ' + (i + 1) }));
    const json = upload('展会参展商.json', JSON.stringify(companies));
    const empty = upload('空名单.json', '[]');
    const picker = dialog.locator('input[type=file]'),
      confirm = dialog.getByRole('button', { name: '确认导入' });
    await add.click();
    assert.equal(await picker.getAttribute('multiple'), '');
    assert.equal(await dialog.getByText('手动填写').count(), 0);
    assert.ok(await confirm.isDisabled());
    await picker.setInputFiles([csv, empty]);
    await dialog
      .getByRole('alert')
      .filter({ hasText: /空名单.json.*至少.*客户/ })
      .waitFor();
    assert.ok(await confirm.isDisabled());
    await picker.setInputFiles([csv, json]);
    await dialog.getByRole('row', { name: /协会会员.*待归类.*2/ }).waitFor();
    await dialog.getByRole('row', { name: /展会参展商.*待归类.*205/ }).waitFor();
    await confirm.click();
    const edit = (name) => page.getByRole('button', { name: '编辑 ' + name, exact: true }).click();
    const customers = dialog.getByRole('region', { name: '文件中的客户' });
    await edit('协会会员');
    assert.equal(await customers.locator('input,select,textarea').count(), 0);
    assert.deepEqual(await customers.locator('tbody tr').allTextContents(), [
      '南方窗饰https://south.example.org零售商',
      '北方贸易—进口商',
    ]);
    await dialog.getByLabel('名录名称').fill('澳洲协会会员');
    await dialog.getByRole('combobox', { name: '目标市场' }).selectOption('Australia');
    const products = dialog.getByRole('combobox', { name: '适用产品' });
    await products.fill('卷帘');
    await dialog.getByRole('option', { name: '卷帘', exact: true }).click();
    await dialog.getByRole('button', { name: '保存名录' }).click();
    await edit('澳洲协会会员');
    assert.equal(
      await dialog.getByRole('combobox', { name: '目标市场' }).inputValue(),
      'Australia',
    );
    assert.equal(await customers.locator('tbody tr').count(), 2);
    assert.ok(await customers.getByText('来源文件 · 协会会员.csv').isVisible());
    await dialog.getByRole('button', { name: '取消' }).click();
    await edit('展会参展商');
    assert.equal(await dialog.getByRole('combobox', { name: '目标市场' }).inputValue(), '');
    assert.equal(await customers.locator('tbody tr').count(), 20);
    await page.setViewportSize({ width: 390, height: 713 });
    for (let i = 0; i < 10; i++) await customers.getByRole('button', { name: '下一页' }).click();
    assert.deepEqual(await customers.locator('tbody tr th').allTextContents(), [
      'Member 201',
      'Member 202',
      'Member 203',
      'Member 204',
      'Member 205',
    ]);
    await dialog.getByRole('button', { name: '取消' }).click();
    await add.click();
    await picker.setInputFiles(csv);
    await dialog
      .getByRole('alert')
      .filter({ hasText: /已导入/ })
      .waitFor();
    assert.ok(await confirm.isDisabled());
    await dialog.getByRole('button', { name: '取消' }).click();
    await edit('WSAA（界面示例）');
    assert.ok(await customers.getByText('这份名录暂无客户。').isVisible());
  },
);
