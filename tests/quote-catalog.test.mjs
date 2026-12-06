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
import { effectiveSupplierQuote, quoteRevisionPage } from '../server/supplier-quote-revisions.mjs';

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
test('供应商报价分别审核金额和配图，校对保留原始单元格及操作用途', async (t) => {
  const { k, lib, upload } = setup(t);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('供方');
  sheet.addRows([
    ['完整型号', '配置', '对客参考价', '币种', '计价单位'],
    ['WT-007', '标准款', '2.75', 'USD', '件'],
    ['WT-007', '电动款', '4.75', 'USD', '套'],
    ['WT-008', '箱装款', '5.15', 'EUR', ''],
  ]);
  const { id, documentId } = await upload(
    '逐项核对.xlsx',
    Buffer.from(await book.xlsx.writeBuffer()),
  );
  const [region] = lib.detail(id).documents[0].extraction.quoteRegions;
  const mapping = { version: lib.get(id).version, region: region.id, mapping: region.mapping };
  const { token } = await mapQuoteRegion(lib, id, documentId, mapping);
  await mapQuoteRegion(lib, id, documentId, { ...mapping, token });
  const change = (quoteReview) =>
    lib.edit(id, { version: lib.get(id).version, quoteReview: { documentId, ...quoteReview } });
  const read = () => workbookPage(k.db, id, documentId, { sheet: '供方', region: region.id }).rows;
  const standard = '["供方",2]';
  const motor = '["供方",3]';
  const missing = '["供方",4]';
  assert.throws(() => change({ action: 'approve', keys: [missing], reviewer: 'QA' }), {
    status: 400,
  });
  change({ action: 'approve', keys: [standard, motor], reviewer: 'QA' });
  assert.throws(
    () =>
      change({
        action: 'edit',
        key: standard,
        ref: 'D2',
        value: 'USD EUR',
        kind: 'correction',
        sourceRef: 'D2',
      }),
    /校正值与所选原文不一致/u,
  );
  change({ action: 'edit', key: standard, ref: 'C2', value: '2.80', kind: 'adjustment' });
  const [a, b, c] = read();
  assert.equal(a.review.eligible, false);
  assert.equal(b.review.eligible, true);
  assert.equal(c.review.eligible, false);
  const price = a.review.cells.find(({ field }) => field === '参考价格');
  assert.deepEqual(
    [price.raw, price.candidate, price.value, price.edit.kind, price.sourceRef],
    ['2.75', '2.75', '2.80', 'adjustment', 'C2'],
  );
  assert.equal(lib.detail(id).quoteReview.status, 'partial');
  change({ action: 'approve', keys: [standard], reviewer: 'QA' });
  assert.deepEqual(
    read().map(({ review }) => review.eligible),
    [true, true, false],
  );
  lib.edit(id, { version: lib.get(id).version, name: '已校对的供应商表' });
  const ask = (ids, question) =>
    answerMailQuestion(k, { ...box, knowledgeProductIds: ids }, question);
  assert.match(ask([id], 'WT-007 标准款报价？').body, /USD 2\.80 \/ 件/u);
  assert.match(ask([id], 'WT-007 电动款报价？').body, /USD 4\.75 \/ 套/u);
  assert.doesNotMatch(ask([id], 'WT-007 报价？').body, /2\.80|4\.75/u);
  assert.doesNotMatch(ask([], 'WT-007 标准款报价？').body, /2\.80/u);
  assert.doesNotMatch(ask([id], 'WT-008 箱装款报价？').body, /5\.15/u);
  change({
    action: 'edit',
    key: standard,
    ref: 'C2',
    value: '2.75',
    kind: 'correction',
    sourceRef: 'C2',
  });
  assert.equal(
    read()[0].review.cells.find(({ field }) => field === '参考价格').edit.kind,
    'correction',
  );
});
test('sends a minimum-order quote only for the stated model, configuration and order quantity', async (t) => {
  const { k, lib, upload } = setup(t);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Supplier');
  sheet.addRows([
    ['Model', 'Configuration', 'Reference price', 'Currency', 'Unit', 'MOQ'],
    ['WT-007', 'Standard', '2.80', 'USD', 'pcs', '100'],
    ['WT-007/A', 'Standard', '8.50', 'USD', 'pcs', '100'],
  ]);
  const { id, documentId } = await upload(
    'Quantity.xlsx',
    Buffer.from(await book.xlsx.writeBuffer()),
  );
  const [region] = lib.detail(id).documents[0].extraction.quoteRegions;
  const mapping = { version: lib.get(id).version, region: region.id, mapping: region.mapping };
  const { token } = await mapQuoteRegion(lib, id, documentId, mapping);
  await mapQuoteRegion(lib, id, documentId, { ...mapping, token });
  lib.edit(id, {
    version: lib.get(id).version,
    quoteReview: {
      documentId,
      action: 'approve',
      keys: ['["Supplier",2]', '["Supplier",3]'],
      reviewer: 'QA',
    },
  });
  const ask = (question) =>
    answerMailQuestion(k, { ...box, knowledgeProductIds: [id] }, question).body;
  assert.match(ask('Please quote WT-007 Standard for 100 pcs.'), /USD 2\.80/u);
  assert.match(ask('No photos, please quote WT-007 Standard for 100 pcs.'), /USD 2\.80/u);
  assert.match(ask('WT-007 Standard 报价，订购 100 件。'), /USD 2\.80/u);
  const suffix = ask('Please quote WT-007/A Standard for 100 pcs.');
  assert.match(suffix, /USD 8\.50/u);
  assert.doesNotMatch(suffix, /USD 2\.80/u);
  for (const question of [
    'Please quote WT-007 Standard. We cannot order 100 pcs.',
    'Please quote WT-007 Standard for fewer than 100 pcs.',
    'Please quote WT-007, not Standard, for 100 pcs.',
    'Please quote WT-007 Standard. We will not order 100 pcs.',
    'WT-007 Standard 报价，我们不能订购 100 件。',
    'WT-007 Standard 报价，订购少于 100 件。',
    'WT-007 报价，不要 Standard，订购 100 件。',
  ])
    assert.doesNotMatch(ask(question), /USD (?:2\.80|8\.50)/u, question);
});

test('最低订量页脚保留同一报价行证据，范围不明时保留待核对', async (t) => {
  const { k, lib, upload } = setup(t);
  const book = new ExcelJS.Workbook();
  for (const [label, model, price, footer] of [
    ['Bare', 'ST-01', '2.80', '100 件起'],
    ['Explicit', 'ST-02', '3.90', '本表报价均为 100 件起订'],
    ['Ambiguous', 'ST-03', '5.10', '100 件起'],
  ]) {
    const sheet = book.addWorksheet(label);
    sheet.addRows([
      ['完整型号', '对客参考价', '币种', '计价单位'],
      [model, price, 'USD', '件'],
      [footer],
      ...(label === 'Ambiguous' ? [['ST-04', '8.10', 'USD', '件']] : []),
    ]);
  }
  const { id, documentId } = await upload(
    '表尾订量.xlsx',
    Buffer.from(await book.xlsx.writeBuffer()),
  );
  for (const region of lib.detail(id).documents[0].extraction.quoteRegions) {
    const request = { version: lib.get(id).version, region: region.id, mapping: region.mapping };
    const { token } = await mapQuoteRegion(lib, id, documentId, request);
    await mapQuoteRegion(lib, id, documentId, { ...request, token });
  }
  const approve = (key) =>
    lib.edit(id, {
      version: lib.get(id).version,
      quoteReview: { documentId, action: 'approve', keys: [key], reviewer: 'QA' },
    });
  for (const [sheet, model, expectedPrice, raw] of [
    ['Bare', 'ST-01', /USD 2\.80/u, '100 件起'],
    ['Explicit', 'ST-02', /USD 3\.90/u, '本表报价均为 100 件起订'],
  ]) {
    const rows = workbookPage(k.db, id, documentId, { sheet }).rows;
    assert.equal(rows.length, 1);
    const minimum = rows[0].review.cells.find((cell) => cell.field === '起订量');
    assert.deepEqual([minimum.value, minimum.raw, minimum.sourceRef], ['100 件', raw, 'A3']);
    approve(JSON.stringify([sheet, 2]));
    const ask = (quantity) =>
      answerMailQuestion(k, { ...box, knowledgeProductIds: [id] }, model + ' 报价 ' + quantity);
    assert.doesNotMatch(ask('').body, expectedPrice);
    assert.doesNotMatch(ask('订购 60 件').body, expectedPrice);
    assert.match(ask('订购 150 件').body, expectedPrice);
    assert.ok(
      ask('订购 150 件').sources.some((source) => source.ref === 'A3' && source.value === '100 件'),
    );
  }
  const ambiguous = workbookPage(k.db, id, documentId, { sheet: 'Ambiguous' }).rows;
  assert.ok(ambiguous.every((row) => row.review.issues.includes('起订量需要核对')));
  assert.deepEqual(
    ambiguous.map((row) => row.review.model),
    ['ST-03', 'ST-04'],
  );
  assert.throws(() => approve('["Ambiguous",2]'), { status: 400 });
});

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
    assert.equal(row.photos.length, ext === 'xlsx' ? 0 : 1);
    const asset = ext === 'xlsx' ? extraction.figures[0].assetId : row.photos[0].id;
    if (ext === 'xlsx') {
      assert.equal(extraction.figures[0].purpose, 'pending');
      assert.equal(extraction.figures[0].candidates[0].model, 'QF-019');
    }
    const bytes = k.documents.photos.image(result.id, result.documentId, asset);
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

test('跨行图按明确图注给候选，须逐配置确认，共用图不替代邮件主图', async (t) => {
  const { k, lib, upload } = setup(t);
  const workbook = new ExcelJS.Workbook();
  const hand = workbook.addWorksheet('手动款');
  const motor = workbook.addWorksheet('电动款');
  const headers = ['型号', '配置', '图片', 'Unit Price (USD)', '单位', '说明'];
  hand.addRows([
    headers,
    ['QF-019', '标准版', null, 2.75, '件', '标准版修订'],
    ['QF-019-H', '加强版', null, 3.1, '件', '使用系列安装说明'],
    ['QF-020', '入门版', null, 2.1, '件', '无图片'],
    ['QF-019', '室外版', null, 6.3, '件', '同表同号配置对照'],
  ]);
  hand.getCell('C4').value = '共用图：QF-019（标准版）及 QF-019-H（加强版）安装示意';
  motor.addRows([headers, ['QF-019', '电动版', null, 4.2, '件']]);
  for (const [color, start, end] of [
    ['red', 1, 2],
    ['green', 1, 3],
    ['blue', 3, 5],
  ]) {
    const buffer = await sharp({
      create: { width: 20, height: 20, channels: 3, background: color },
    })
      .png()
      .toBuffer();
    hand.addImage(workbook.addImage({ buffer, extension: 'png' }), {
      tl: { col: 2, row: start },
      br: { col: 3, row: end },
    });
  }

  const { id, documentId } = await upload(
    '供应商配图.xlsx',
    Buffer.from(await workbook.xlsx.writeBuffer()),
  );
  for (const region of lib.detail(id).documents[0].extraction.quoteRegions) {
    const mapping = { region: region.id, version: lib.get(id).version, mapping: region.mapping };
    const { token } = await mapQuoteRegion(lib, id, documentId, mapping);
    await mapQuoteRegion(lib, id, documentId, { ...mapping, token });
  }
  const figures = lib.detail(id).documents[0].extraction.figures;
  const source = figures.find((f) => f.source === '手动款!C2:C3');
  const main = figures.find((f) => f.source === '手动款!C2');
  const unexplained = figures.find((f) => f.source === '手动款!C4:C5');
  assert.equal(source.source, '手动款!C2:C3');
  assert.deepEqual(
    source.candidates.map((candidate) => candidate.configuration),
    ['标准版', '加强版'],
  );
  assert.deepEqual(unexplained.candidates, []);
  assert.deepEqual(
    main.candidates.map((candidate) => candidate.configuration),
    ['标准版'],
  );
  assert.deepEqual(
    lib.detail(id).documents[0].extraction.figures.map((figure) => figure.purpose),
    ['pending', 'pending', 'pending'],
  );
  const photos = k.documents.photos;
  const read = (sheet) => workbookPage(k.db, id, documentId, { sheet }).rows;
  const standard = '["手动款",2]';
  const reinforced = '["手动款",3]';
  const use = (key, purpose, keys) =>
    lib.edit(id, {
      version: lib.get(id).version,
      quoteReview: {
        documentId,
        action: 'picture',
        reviewer: 'QA',
        key,
        purpose,
        keys,
        allowAttachment: true,
      },
    });
  const attach = (query) => photos.automatically(photos.options([documentId], query), query);
  assert.deepEqual(attach('QF-019 标准版'), []);
  use(main.reviewKey, 'main', [standard]);
  use(source.reviewKey, 'shared', [standard, reinforced]);
  assert.deepEqual(
    read('手动款').map((row) => row.photos.map((photo) => photo.slot)),
    [['主图', '共用图'], ['共用图'], [], []],
  );
  assert.ok(read('手动款')[1].photos[0].origin.includes('手动款!C2:C3'));
  assert.deepEqual(read('电动款')[0].photos, []);
  assert.deepEqual(
    attach('手动款 QF-019 标准版').map((image) => image.name),
    ['QF-019.jpg'],
  );
  for (const query of [
    'QF-019',
    'QF-019-H 加强版',
    'QF-019 室外版',
    'QF-019 电动版',
    'QF-019 标准版 不要图片',
  ])
    assert.deepEqual(attach(query), []);
  const prior = lib.get(id).version;
  lib.edit(id, {
    version: prior,
    quoteReview: {
      documentId,
      action: 'edit',
      key: standard,
      ref: 'B2',
      sourceRef: 'F2',
      value: '标准版修订',
      kind: 'correction',
    },
  });
  assert.deepEqual(read('手动款')[0].photos, []);
  assert.ok(read('手动款')[1].photos[0].origin.includes('手动款!C2:C3'));
  const historic = lib
    .detail(id, prior)
    .documents[0].extraction.figures.find((figure) => figure.reviewKey === source.reviewKey);
  assert.deepEqual(
    historic.bindings.map(({ key }) => key),
    [standard, reinforced],
  );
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
  const product = lib.edit(id, {
    version: lib.get(id).version,
    quoteReview: {
      documentId,
      action: 'edit',
      key: '["供应商原表",7]',
      ref: 'D7',
      value: '2.80',
      kind: 'adjustment',
    },
  });
  const correction = product.cellEdits[0];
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
    const { figures } = lib.detail(id).documents[0].extraction;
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
      assert.equal(row.photos.length, 0);
      const picture = figures.find((f) => f.source === '旧表!' + anchor);
      const jpeg = k.documents.photos.image(id, documentId, picture.assetId);
      const means = (await sharp(jpeg).stats()).channels.map((channel) => channel.mean);
      assert.equal(means[dominantChannel], Math.max(...means));
    }
  },
);

test('换版待审时原价可回看，只有无冲突的旧审核价继续用于邮件', async (t) => {
  const { k, lib, upload } = setup(t);
  async function original(rows) {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('供方');
    sheet.addRows([['完整型号', '配置', '对客参考价', '币种', '计价单位'], ...rows]);
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  const standard = ['WT-007', '标准款', '2.75', 'USD', '件'];
  const changed = ['WT-007-H', '加强款', '3.40', 'USD', '套'];
  const retired = ['WT-010', '备选款', '7.20', 'USD', '件'];
  const extra = Array.from({ length: 15 }, (_, i) => [
    'EX-' + (i + 10),
    '备用款',
    '1.20',
    'USD',
    '件',
  ]);
  const first = await original([standard, changed, retired, ...extra]);
  const second = await original([
    ['WT-007-H', '加强款', '3.90', 'USD', '盒'],
    ['WT-007', '标准款', '2.750', 'USD', '件'],
    ...extra,
  ]);
  const { id, documentId } = await upload('第一版.xlsx', first, { supplier: '供应商 S' });
  const map = async (documentId) => {
    const [region] = lib.detail(id).documents[0].extraction.quoteRegions;
    const mapping = { version: lib.get(id).version, region: region.id, mapping: region.mapping };
    const { token } = await mapQuoteRegion(lib, id, documentId, mapping);
    return mapQuoteRegion(lib, id, documentId, { ...mapping, token });
  };
  await map(documentId);
  const change = (documentId, quoteReview) =>
    lib.edit(id, { version: lib.get(id).version, quoteReview: { documentId, ...quoteReview } });
  const ask = (ids, question) =>
    answerMailQuestion(k, { ...box, knowledgeProductIds: ids }, question);
  change(documentId, {
    action: 'edit',
    key: '["供方",2]',
    ref: 'C2',
    value: '2.80',
    kind: 'adjustment',
  });
  change(documentId, {
    action: 'approve',
    keys: [
      '["供方",2]',
      '["供方",3]',
      '["供方",4]',
      ...extra.map((_, i) => JSON.stringify(['供方', i + 5])),
    ],
    reviewer: 'QA',
  });
  const old = lib.get(id).version;
  const next = await upload('第二版.xlsx', second, { id, version: old });
  assert.match(ask([id], 'WT-007 标准款报价？').body, /USD 2\.80 \/ 件/u);
  assert.doesNotMatch(ask([id], 'WT-007-H 加强款报价？').body, /3\.40|3\.90/u);
  assert.doesNotMatch(ask([], 'WT-007 标准款报价？').body, /2\.80/u);
  assert.deepEqual(k.documents.get(id, documentId).bytes, first);
  assert.deepEqual(k.documents.get(id, next.documentId).bytes, second);
  assert.equal(
    workbookPage(k.db, id, documentId, { sheet: '供方', revision: old }).rows[0].review.cells.find(
      (cell) => cell.field === '参考价格',
    ).value,
    '2.80',
  );
  const compare = () => {
    const { product, documents } = lib.detail(id);
    return quoteRevisionPage(k.db, product, documents[0]).entries;
  };
  assert.equal(compare().find(({ old }) => old.value.model === 'WT-007').kind, 'mapping');
  assert.match(ask([id], 'WT-010 备选款报价？').body, /7\.20/u);
  await map(next.documentId);
  const currentComparison = lib.detail(id);
  const revisions = (options) =>
    quoteRevisionPage(k.db, currentComparison.product, currentComparison.documents[0], options);
  const page1 = revisions();
  const page2 = revisions({ page: '2' });
  assert.equal(page1.total, 18);
  assert.deepEqual([page1.entries.length, page2.entries.length], [12, 6]);
  assert.equal(new Set([...page1.entries, ...page2.entries].map((entry) => entry.id)).size, 18);
  const filtered = revisions({ q: 'ｅｘ-２４' });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.entries[0].old.value.model, 'EX-24');
  const [carry, update, absent] = ['WT-007', 'WT-007-H', 'WT-010'].map((model) =>
    compare().find(({ old }) => old.value.model === model),
  );
  assert.deepEqual([carry.kind, update.kind, absent.kind], ['carry', 'changed', 'missing']);
  assert.deepEqual(
    [
      carry.old.value.values.find(({ field }) => field === '参考价格').raw,
      carry.old.value.values.find(({ field }) => field === '参考价格').value,
      carry.candidates[0].values.find(({ field }) => field === '参考价格').raw,
    ],
    ['2.75', '2.80', '2.750'],
  );
  const version = lib.get(id).version;
  const duplicate = await upload('更名的第一版.xlsx', first, { id, version });
  assert.equal(duplicate.reused, true);
  assert.equal(duplicate.documentId, documentId);
  assert.equal(lib.get(id).version, version);
  assert.equal(lib.get(id).documentIds[0], next.documentId);
  assert.deepEqual(lib.detail(id).quoteRevision.carryRegions, [
    { id: carry.candidates[0].regionId, count: 16 },
  ]);
  change(next.documentId, {
    action: 'carry',
    region: carry.candidates[0].regionId,
    reviewer: 'QA',
  });
  assert.throws(
    () =>
      lib.edit(id, {
        version,
        quoteReview: {
          documentId: next.documentId,
          action: 'history',
          keys: [absent.id],
          reviewer: 'QA',
          reason: '新版已核',
        },
      }),
    { status: 409 },
  );
  assert.throws(
    () =>
      change(next.documentId, {
        action: 'approve',
        keys: ['["供方",2]'],
        reviewer: 'QA',
      }),
    { status: 400 },
  );
  change(next.documentId, {
    action: 'approve',
    keys: ['["供方",2]'],
    reviewer: 'QA',
    reason: '供应商已改为盒装',
  });
  change(next.documentId, {
    action: 'history',
    keys: [absent.id],
    reviewer: 'QA',
    reason: '已完整核对新版范围',
  });
  assert.match(ask([id], 'WT-007 标准款报价？').body, /USD 2\.80 \/ 件/u);
  assert.match(ask([id], 'WT-007-H 加强款报价？').body, /USD 3\.90 \/ 盒/u);
  assert.doesNotMatch(ask([id], 'WT-010 备选款报价？').body, /7\.20/u);
  const effective = effectiveSupplierQuote(k.db, lib.get(id));
  assert.equal(
    effective.rows.filter(
      ({ row, documentId }) => row.model.startsWith('EX-') && documentId === next.documentId,
    ).length,
    15,
  );
  assert.deepEqual(
    effective.rows
      .filter(({ row }) => row.model.startsWith('WT-'))
      .map(({ row, documentId }) => [row.model, documentId]),
    [
      ['WT-007-H', next.documentId],
      ['WT-007', next.documentId],
    ],
  );
  assert.equal(compare().find(({ id }) => id === update.id).decision.reason, '供应商已改为盒装');
  const current = lib.get(id);
  await lib.parseQuoteRevision(id, next.documentId, current.version);
  assert.equal(lib.get(id).version, current.version);
  assert.deepEqual(k.documents.get(id, next.documentId).bytes, second);
});
