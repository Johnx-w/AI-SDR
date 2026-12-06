import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { ProductKnowledge } from '../server/product-knowledge.mjs';
import { MaterialLibrary } from '../server/materials.mjs';
import { workbookPage } from '../server/product-workbooks.mjs';
import { mapQuoteRegion, quoteTemplate } from '../server/quote-mapping.mjs';
import { sourceRows } from '../server/supplier-workbooks.mjs';
import { answerMailQuestion } from '../server/mail-knowledge.mjs';

const mode = 'quote_catalog',
  box = { website: 'https://honeybadgerblinds.com', brandName: 'Honey Badger Blinds' };
function setup(t) {
  const k = new ProductKnowledge();
  t.after(() => k.close());
  const lib = new MaterialLibrary(k, [box]);
  const upload = (name, bytes, extra = {}) =>
    lib.upload({ name, bytes, mode, site: 'honeybadgerblinds.com', key: randomUUID(), ...extra });
  return { k, lib, upload };
}
test('单图可仅登记名字、品类与关键词，全程不调用模型', async (t) => {
  const { lib, upload } = setup(t);
  const bytes = await sharp({ create: { width: 30, height: 20, channels: 3, background: 'white' } })
    .png()
    .toBuffer();
  let requests = 0;
  const { id, warning } = await upload('公司展示.png', bytes, {
    mode: 'asset_only',
    fetchImpl: () => {
      requests++;
      throw Error('unexpected');
    },
  });
  assert.equal(warning, '');
  const material = lib.edit(id, {
    version: lib.get(id).version,
    name: '公司介绍图片',
    category: '公司资料',
    keywords: ['公司介绍'],
  });
  assert.equal(lib.detail(id).documents[0].extraction.model, 'manual');
  assert.deepEqual(material.keywords, ['公司介绍']);
  assert.equal(requests, 0);
});
for (const ext of ['pdf', 'docx', 'xlsx'])
  test(ext + ' 通过素材库保留报价原值与同行嵌图', async (t) => {
    const { k, lib, upload } = setup(t);
    const name = 'quote-table.' + ext;
    const result = await upload(name, readFileSync(new URL('./fixtures/' + name, import.meta.url)));
    assert.equal(result.warning, '');
    const extraction = lib.detail(result.id).documents[0].extraction;
    assert.equal(extraction.rowCount, 1);
    if (ext === 'pdf') assert.match(extraction.warnings.join(' '), /p\.2.*扫描/u);
    const page = workbookPage(k.db, result.id, result.documentId, {
      sheet: extraction.sheets[0].name,
    });
    const row = page.rows[0];
    if (ext === 'xlsx') {
      assert.equal(row.cells.find((c) => c.field === '参考价格').ref, 'E3');
      assert.equal(row.cells[0].ref, 'C3');
    }
    assert.deepEqual(Object.fromEntries(row.cells.slice(0, 4).map((c) => [c.field, c.value])), {
      型号或品名: 'QF-019',
      参考价格: '2.750',
      单位: 'PC',
      币种: 'USD',
    });
    assert.equal(row.photos.length, 1);
    const bytes = k.documents.photos.image(result.id, result.documentId, row.photos[0].id);
    assert.equal((await sharp(bytes).metadata()).format, 'jpeg');
  });

test('普通 Excel 即使没有价格，完整同行图也可按型号预览并供起草使用', async (t) => {
  const { k, lib, upload } = setup(t);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('产品介绍');
  sheet.addRows([
    ['型号', '图片', '说明'],
    ['SL-201', null, '手动卷帘轨道'],
    ['SL-202', null, '电动卷帘轨道'],
    ['SL-203', null, '无产品图'],
  ]);
  for (const [row, col, color] of [
    [1, 1, 'red'],
    [2, 1, 'blue'],
    [3, 2, 'green'],
  ]) {
    const buffer = await sharp({
      create: { width: 20, height: 20, channels: 3, background: color },
    })
      .png()
      .toBuffer();
    sheet.addImage(workbook.addImage({ buffer, extension: 'png' }), {
      tl: { row, col },
      br: { row: row + 1, col: col + 1 },
    });
  }
  const { id, documentId } = await upload(
    '产品图与说明.xlsx',
    Buffer.from(await workbook.xlsx.writeBuffer()),
    { mode: '' },
  );
  assert.deepEqual(
    k.documents.photos
      .list(id, documentId, {})
      .rows.map((row) => [row.item, row.photos.map((image) => image.slot)]),
    [
      ['SL-201', ['主图']],
      ['SL-202', ['主图']],
      ['SL-203', []],
    ],
  );
  lib.edit(id, { version: lib.get(id).version, status: 'approved', approvedBy: 'QA' });
  const draft = (q) => k.documents.draftPhotos([], q, [documentId]).map((image) => image.name);
  assert.deepEqual(draft('SL-201'), ['SL-201.jpg']);
  assert.deepEqual(draft('SL-202'), ['SL-202.jpg']);
  assert.deepEqual(draft('SL-203'), []);
});

test('跨行原图只关联人工选中的款式，且共用图不替代邮件主图', async (t) => {
  const { k, lib, upload } = setup(t);
  const workbook = new ExcelJS.Workbook();
  const hand = workbook.addWorksheet('手动款');
  const motor = workbook.addWorksheet('电动款');
  const headers = ['型号', '配置', '图片', 'Unit Price (USD)', '单位', '说明'];
  hand.addRows([
    headers,
    ['QF-019', '标准版', null, 2.75, '件', '使用系列安装说明'],
    ['QF-019-H', '加强版', null, 3.1, '件', '使用系列安装说明'],
    ['QF-020', '入门版', null, 2.1, '件', '无图片'],
  ]);
  motor.addRows([headers, ['QF-019', '电动版', null, 4.2, '件']]);
  for (const [color, end] of [
    ['red', 2],
    ['green', 3],
  ]) {
    const buffer = await sharp({
      create: { width: 20, height: 20, channels: 3, background: color },
    })
      .png()
      .toBuffer();
    hand.addImage(workbook.addImage({ buffer, extension: 'png' }), {
      tl: { col: 2, row: 1 },
      br: { col: 3, row: end },
    });
  }

  const { id, documentId } = await upload(
    '供应商配图.xlsx',
    Buffer.from(await workbook.xlsx.writeBuffer()),
  );
  const [source] = lib.detail(id).documents[0].extraction.figures;
  assert.equal(source.source, '手动款!C2:C3');
  assert.ok(source.reviewKey);
  const photos = k.documents.photos;
  assert.deepEqual(
    photos.list(id, documentId, {}).rows.map((row) => row.variant),
    ['标准版', '加强版', '入门版', '电动版'],
  );
  const read = (sheet) => workbookPage(k.db, id, documentId, { sheet }).rows;
  assert.deepEqual(
    read('手动款').map((row) => row.photos.map((photo) => photo.slot)),
    [['主图'], [], []],
  );

  const use = (item, key = source.reviewKey) =>
    photos.change(id, documentId, {
      sheet: '手动款',
      item,
      slot: '共用图',
      expectedId: null,
      figure: { index: source.index, key },
    });
  await assert.rejects(use('QF-019', '0'.repeat(64)), { status: 409 });
  await use('QF-019');
  await use('QF-019-H');
  assert.deepEqual(
    read('手动款').map((row) => row.photos.map((photo) => photo.slot)),
    [['主图', '共用图'], ['共用图'], []],
  );
  assert.ok(read('手动款')[1].photos[0].origin.includes('手动款!C2:C3'));
  assert.deepEqual(read('电动款')[0].photos, []);
  lib.edit(id, { version: lib.get(id).version, status: 'approved', approvedBy: 'QA' });

  const attach = (query) => photos.automatically(photos.options([documentId], query), query);
  assert.deepEqual(
    attach('手动款 QF-019').map((image) => image.name),
    ['QF-019.jpg'],
  );
  assert.deepEqual(attach('手动款 QF-019-H'), []);
  const shared = read('手动款')[0].photos.find((photo) => photo.slot === '共用图');
  await photos.change(id, documentId, {
    sheet: '手动款',
    item: 'QF-019',
    slot: '共用图',
    expectedId: shared.id,
    remove: true,
  });
  assert.deepEqual(
    read('手动款')[0].photos.map((photo) => photo.slot),
    ['主图'],
  );
  assert.ok(read('手动款')[1].photos[0].origin.includes('手动款!C2:C3'));
});

test('Markdown 清单保存多图、原位改价、版本校对及历史，重复型号与外链保留人工确认', async (t) => {
  const { k, lib, upload } = setup(t);
  const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'navy' } })
    .png()
    .toBuffer();
  const img = '![样品](data:image/png;base64,' + bytes.toString('base64') + ')';
  const head = '| 型号 | 图片 | 单价 | 单位 | 币种 |\n|---|---|---|---|---|\n';
  const table = (price, prefix = '') =>
    Buffer.from(
      prefix + head + '| QF-019 | ' + img + ' ' + img + ' | ' + price + ' | PC | USD |\n',
    );
  const first = await upload('supplier.md', table('2.750'));
  const { id, documentId } = first;
  const sheet = '表 1',
    row = workbookPage(k.db, id, documentId, { sheet }).rows[0],
    cell = row.cells.find((c) => c.field === '参考价格');
  assert.equal(row.photos.length, 2);
  const corrected = lib.edit(id, {
    version: lib.get(id).version,
    cellEdits: [{ documentId, sheet, ref: cell.ref, value: '3.125' }],
  });
  const approved = lib.edit(id, {
    version: corrected.version,
    status: 'approved',
    approvedBy: 'QA',
  });
  const ask = (ids) =>
    answerMailQuestion(k, { ...box, knowledgeProductIds: ids }, 'What is the price of QF-019?');
  assert.equal(ask([id]).sources.find((s) => s.field === '参考价格').value, '3.125');
  assert.equal(ask([]).sources.length, 0);
  const next = await upload('supplier-v2.md', table('2.750', '\n'), {
    id,
    version: approved.version,
  });
  assert.equal(next.warning, '');
  const replacement = lib.get(id);
  assert.equal(replacement.status, 'draft');
  assert.equal(replacement.cellEdits[0].value, '3.125');
  assert.equal(replacement.cellEdits[0].documentId, next.documentId);
  assert.notEqual(replacement.cellEdits[0].ref, cell.ref);
  const changed = await upload('supplier-v3.md', table('4.000'), {
    id,
    version: replacement.version,
  });
  assert.match(changed.warning, /重新确认/u);
  assert.equal((lib.get(id).cellEdits || []).length, 0);
  assert.equal(lib.detail(id, approved.version).product.cellEdits[0].value, '3.125');
  const unclear = await upload(
    'ambiguous.md',
    Buffer.from(
      head +
        '| AA-02 | ' +
        img +
        ' | 2 | PC | EUR |\n| AA-02 | ![x](https://example.invalid/x.jpg) | 1 | PC | EUR |',
    ),
  );
  const x = lib.detail(unclear.id).documents[0].extraction;
  assert.match(x.warnings.join(' '), /型号重复/u);
  assert.match(x.warnings.join(' '), /图片未内嵌/u);
  assert.equal(
    workbookPage(k.db, unclear.id, unclear.documentId, { sheet }).rows[0].photos.length,
    0,
  );
});

test('文件级报价条件保留复核，逐型号引用仅使用本行明确条件', async (t) => {
  const { k, lib, upload } = setup(t);
  const table = (model, condition) =>
    '| Model | Unit Price | Unit | Currency | 适用条件 |\n' +
    '|---|---|---|---|---|\n' +
    `| ${model} | 2.75 | PC | USD | ${condition} |\n`;
  const terms = ['XA 系列单独条款：定金 30%。', 'XB 系列单独条款：定金 50%。'];
  const { id, documentId } = await upload(
    'separate-terms.md',
    Buffer.from(
      table('XA-01', 'XA 原行：最低 100 件') +
        '\n> 报价条件 · ' +
        terms[0] +
        '\n\n' +
        table('XB-01', 'XB 原行：最低 200 件') +
        '\n> 报价条件 · ' +
        terms[1],
    ),
  );
  const extraction = lib.detail(id).documents[0].extraction;
  assert.deepEqual(extraction.terms, terms);
  assert.match(extraction.warnings.join(' '), /适用型号尚未确认/u);
  lib.edit(id, { version: lib.get(id).version, status: 'approved', approvedBy: 'QA' });
  for (const [model, condition, sheet] of [
    ['XA-01', 'XA 原行：最低 100 件', '表 1'],
    ['XB-01', 'XB 原行：最低 200 件', '表 2'],
  ]) {
    const row = workbookPage(k.db, id, documentId, { sheet }).rows[0];
    assert.equal(row.cells.find((cell) => cell.field === '适用条件').value, condition);
    const answer = answerMailQuestion(
      k,
      { ...box, knowledgeProductIds: [id] },
      `请报 ${model} 的价格`,
    );
    assert.equal(answer.sources.find((source) => source.field === '适用条件').value, condition);
    assert.ok(!answer.sources.some((source) => /定金|30%|50%/u.test(source.value)));
  }
});

test('陌生工作簿按区域解释合并表头、冲突和缺值，并保留原件', async (t) => {
  const { k, lib, upload } = setup(t);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('供应商原表');
  sheet.getCell('A1').value = '演示供应商报价';
  sheet.getCell('D5').value = '报价（USD／件）';
  sheet.mergeCells('D5:E5');
  sheet.getRow(6).values = ['品名', '完整货号', '销售组合', '外销参考', '最少订数', '计价单位'];
  sheet.getRow(7).values = ['轨道', '0128', '标准款', '2.750', 100];
  sheet.getRow(8).values = ['支架', '0128-H', '加强款', '3.40', 100, 'EUR／箱'];
  sheet.getRow(9).values = ['配件', '128', '标准款', null, 100];
  sheet.getRow(10).values = ['交期另议'];
  sheet.getRow(13).values = ['对客参考价', '计价单位', '货号全称', '币种', '配置'];
  sheet.getRow(14).values = ['4.20', '套', 'M-022', 'USD', '电动款'];
  sheet.getRow(15).values = ['5.30', null, 'M-023', 'USD', '静音款'];
  const data = Buffer.from(await book.xlsx.writeBuffer());
  const { id, documentId, warning } = await upload('陌生报价.xlsx', data, { supplier: '甲厂' });
  assert.equal(warning, '');
  const document = lib.detail(id).documents[0];
  assert.equal(document.supplier, '甲厂');
  assert.deepEqual(k.documents.get(id, documentId).bytes, data);
  const regions = document.extraction.quoteRegions;
  assert.equal(regions.length, 2);
  assert.deepEqual(
    regions.map((region) => region.status),
    ['suggested', 'suggested'],
  );
  const { rows } = workbookPage(k.db, id, documentId, { sheet: '供应商原表' });
  assert.deepEqual(
    rows.map((row) => row.cells[0].value),
    ['0128', '0128-H', '128', 'M-022', 'M-023'],
  );
  const cell = (row, field) => rows[row].cells.find((c) => c.field === field);
  assert.equal(cell(0, '参考价格').value, '2.750');
  assert.equal(cell(0, '单位').value, '件');
  assert.equal(cell(0, '单位').sourceRef, 'D5');
  assert.equal(cell(0, '起订量').value, '100');
  assert.deepEqual(
    rows[1].quote.conflicts.map(({ ref, text }) => [ref, text]),
    [
      ['D5', '报价（USD／件）'],
      ['F8', 'EUR／箱'],
    ],
  );
  assert.ok(rows[2].quote.issues.includes('缺少金额'));
  assert.equal(cell(3, '单位').value, '套');
  assert.ok(rows[4].quote.issues.includes('缺少计价单位'));

  assert.equal(
    sourceRows(data, '供应商原表', 5, 'D5,F8')
      .rows.flatMap((row) => row.cells)
      .filter((cell) => cell.highlighted).length,
    2,
  );

  const beforeSecond = workbookPage(k.db, id, documentId, {
    sheet: '供应商原表',
    region: regions[1].id,
  }).rows;
  const correction = { documentId, sheet: '供应商原表', ref: 'D7', value: '2.80' };
  const product = lib.edit(id, { version: lib.get(id).version, cellEdits: [correction] });
  const mapping = {
    ...regions[0].mapping,
    fields: { ...regions[0].mapping.fields, minimum: 4, price: 5 },
  };
  const request = { region: regions[0].id, version: product.version, mapping };
  await assert.rejects(
    mapQuoteRegion(lib, id, documentId, {
      version: product.version,
      region: regions[1].id,
      mapping: { ...regions[1].mapping, headerStart: 8, headerEnd: 8, dataStart: 9 },
    }),
    /其他区域重叠/u,
  );
  const preview = await mapQuoteRegion(lib, id, documentId, request);
  assert.equal(preview.samples[0].before.cells['参考价格'], '2.750');
  assert.equal(preview.samples[0].after.cells['参考价格'], '100');
  assert.equal(preview.affected[0].value, '2.80');
  assert.deepEqual(lib.get(id).cellEdits, [correction]);
  await assert.rejects(mapQuoteRegion(lib, id, documentId, { ...request, token: '0'.repeat(64) }), {
    status: 409,
  });
  await mapQuoteRegion(lib, id, documentId, { ...request, token: preview.token });
  assert.equal(lib.get(id).cellEdits?.length ?? 0, 0);
  const updated = lib.detail(id).documents[0].extraction.quoteRegions;
  assert.deepEqual(
    updated.map((region) => region.status),
    ['confirmed', 'suggested'],
  );
  assert.equal(updated[0].reviewEdits[0].value, '2.80');
  assert.equal(updated[0].reviewEdits[0].original, '2.750');
  assert.deepEqual(
    workbookPage(k.db, id, documentId, { sheet: '供应商原表', region: regions[1].id }).rows,
    beforeSecond,
  );
  await assert.rejects(mapQuoteRegion(lib, id, documentId, { ...request, token: preview.token }), {
    status: 409,
  });

  const newBook = new ExcelJS.Workbook();
  const newSheet = newBook.addWorksheet('供应商原表');
  newSheet.addRows([
    ['新列顺序'],
    ['对客参考价', '计价单位', '货号全称', '起订数量', '币种', '配置'],
    ['3.150', '件', '0128', '100', 'USD', '标准款'],
  ]);
  const newData = Buffer.from(await newBook.xlsx.writeBuffer());
  const again = await upload('换序报价.xlsx', newData, { supplier: '甲厂' });
  const different = await upload('另一供应商.xlsx', newData, { supplier: '乙厂' });
  const newRegion = lib.detail(again.id).documents[0].extraction.quoteRegions[0];
  const differentRegion = lib.detail(different.id).documents[0].extraction.quoteRegions[0];
  assert.equal(newRegion.status, 'suggested');
  assert.equal(newRegion.historical, true);
  assert.equal(differentRegion.historical, false);
  assert.equal(differentRegion.mapping.fields.price, 1);
  assert.equal(differentRegion.mapping.fields.minimum, 4);
});

test('网页报价模板只有一个对客参考价字段，填入带前导零的型号后可重新上传', async (t) => {
  const { lib, k, upload } = setup(t);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await quoteTemplate());
  const sheet = book.getWorksheet('供应商报价');
  assert.deepEqual(
    sheet
      .getRow(1)
      .values.slice(1)
      .filter((value) => /价/u.test(value) && value !== '计价单位'),
    ['对客参考价'],
  );
  sheet.addRow(['00061', '模板样例', '测试款', 6.3, 'USD', '件', 40]);
  const { id, documentId, warning } = await upload(
    '填写后的模板.xlsx',
    Buffer.from(await book.xlsx.writeBuffer()),
  );
  assert.equal(warning, '');
  const [row] = workbookPage(k.db, id, documentId, { sheet: '供应商报价' }).rows;
  assert.equal(row.cells[0].value, '00061');
  assert.equal(row.cells.find((c) => c.field === '参考价格').value, '6.3');
});

test('旧版 XLS 损坏或转换器不可用时保留原件并提示另存为 XLSX', async (t) => {
  const { k, lib, upload } = setup(t);
  const valid = readFileSync(new URL('./fixtures/legacy-supplier-quote.xls', import.meta.url));
  const outcomes = [
    ['无工作簿流.xls', valid.subarray(0, 512), {}],
    ['转换器不可用.xls', valid, { XLS_CONVERTER: 'nonexistent-test-office-converter' }],
  ];
  for (const [name, original, env] of outcomes) {
    const { id, documentId, warning } = await upload(name, original, { env });
    assert.match(warning, /请在 Excel 中另存为 .xlsx 后重新上传/u);
    const document = lib.detail(id).documents[0];
    assert.equal(document.name, name);
    assert.equal(document.contentType, 'application/vnd.ms-excel');
    assert.equal(document.extraction.model, 'failed');
    assert.deepEqual(k.documents.get(id, documentId).bytes, original);
  }
});

test(
  '旧版 XLS 转换后保留公式结果、同行嵌图和上传的原件',
  { skip: !process.env.XLS_CONVERTER },
  async (t) => {
    const { k, lib, upload } = setup(t);
    const original = readFileSync(new URL('./fixtures/legacy-supplier-quote.xls', import.meta.url));
    const { id, documentId, warning } = await upload('旧报价.xls', original);
    assert.equal(warning, '');
    assert.deepEqual(k.documents.get(id, documentId).bytes, original);
    const [manual, motor] = workbookPage(k.db, id, documentId, { sheet: '旧表' }).rows;
    const expectations = [
      [manual, 'LX-001', 'D2', '11/4', 2.75, 'C2', 0],
      [motor, 'LX-002', 'D3', '9/2', 4.5, 'C3', 2],
    ];
    for (const [row, model, ref, formula, amount, anchor, dominantChannel] of expectations) {
      assert.equal(row.cells[0].value, model);
      assert.equal(row.quote.evidence.price.ref, ref);
      assert.equal(row.quote.evidence.price.formula, formula);
      assert.equal(Number(row.cells.find((c) => c.field === '参考价格').value), amount);
      assert.equal(row.photos.length, 1);
      assert.equal(row.photos[0].origin, '原件 · 旧表!' + anchor);
      const jpeg = k.documents.photos.image(id, documentId, row.photos[0].id);
      const means = (await sharp(jpeg).stats()).channels.map((channel) => channel.mean);
      assert.equal(means[dominantChannel], Math.max(...means));
    }
  },
);
