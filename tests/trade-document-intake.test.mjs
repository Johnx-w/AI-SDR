import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { createSeller, startTradeDocumentFixture } from './helpers/trade-document-fixture.mjs';
import {
  importSample,
  ocrSample,
  tradeIntakeFixtures,
  tradeOcrFixture,
} from './helpers/trade-intake-fixtures.mjs';

const upload = (req, user, mode, name, data) =>
  req(user, '/imports?mode=' + mode, 'POST', { fileName: name, base64: data.toString('base64') });
const confirm = (req, analysis, override = {}, user = 'writer') =>
  req(user, '/imports/' + analysis.id + '/confirm', 'POST', {
    revision: analysis.revision,
    confirmed: true,
    manual: analysis.status === 'failed',
    draft: { ...analysis.draft, ...override },
  });
const setup = async (req) => {
  const seller = await createSeller(randomUUID(), 'Intake Seller', 'Fixture account A', [
    'red',
    'green',
    'blue',
  ]);
  assert.equal(
    (
      await req('admin', '/settings', 'PUT', {
        revision: 0,
        defaultSellerId: seller.id,
        terms: { currency: 'USD' },
        sellers: [seller],
      })
    ).status,
    200,
  );
  return seller;
};
const workbook = async (bytes) => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  return book;
};
const rowWith = (sheet, first) =>
  sheet.getRows(1, sheet.rowCount).find((row) => row.getCell(1).value === first);
const columns = (sheet) => rowWith(sheet, 'Product').values.slice(1);
const workbookItem = (sheet) => {
  const header = rowWith(sheet, 'Product');
  const [item] = sheet.getRows(header.number + 1, 1);
  return item.values.slice(1);
};

test('导入原件与 OCR 校对原值、重试和草稿幂等，Excel 预览及实际文件跟随指定版本', async (t) => {
  const samples = await tradeIntakeFixtures();
  const ocr = tradeOcrFixture({ failFirst: true });
  const fixture = await startTradeDocumentFixture({
    env: { TRADE_DOCUMENT_OCR_ENABLED: 'true', MATERIAL_DEEPSEEK_API_KEY: 'fixture-key' },
    fetchImpl: ocr.fetch,
  });
  t.after(fixture.close);
  const req = fixture.request;
  await setup(req);
  assert.equal(
    (await upload(req, 'writer', 'document', 'unsupported.txt', Buffer.from('bad'))).status,
    415,
  );
  assert.equal(
    (await upload(req, 'outside', 'document', 'blocked.xlsx', samples.xlsx)).status,
    403,
  );
  const input = (await upload(req, 'writer', 'document', 'north.xlsx', samples.xlsx)).value
    .analysis;
  assert.equal(input.status, 'needs_review');
  assert.equal(input.draft.buyer, importSample.buyer);
  assert.equal(input.draft.items[0].model, importSample.model);
  assert.equal(input.draft.items[0].quantity, importSample.qty);
  assert.equal(input.draft.items[0].unitPrice, importSample.price);
  assert.ok(
    input.evidence.some(({ field, value }) => field === 'buyer' && value === importSample.buyer),
  );
  assert.deepEqual((await req('writer', '/imports/' + input.id + '/source')).value, samples.xlsx);
  assert.equal((await req('reader', '/imports/' + input.id + '/source')).status, 404);
  assert.equal((await req('reader', '/imports?mode=document&status=needs_review')).value.total, 0);
  assert.equal((await req('admin', '/imports?mode=document&status=needs_review')).value.total, 1);

  for (const ext of ['xls', 'csv', 'pdf']) {
    const parsed = (await upload(req, 'writer', 'document', 'north.' + ext, samples[ext])).value
      .analysis;
    assert.equal(parsed.status, 'needs_review', JSON.stringify(parsed));
    assert.equal(parsed.draft.buyer, importSample.buyer, ext);
    assert.equal(parsed.draft.items[0].model, importSample.model, ext);
  }
  const corrected = { buyer: 'Verified North Buyer' };
  const [confirmed, replay] = await Promise.all([
    confirm(req, input, corrected),
    confirm(req, input, corrected),
  ]);
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.value));
  const first = confirmed.value.document;
  assert.equal(first.id, replay.value.document.id);
  assert.equal(first.importId, input.id);
  assert.equal(first.buyer, corrected.buyer);
  assert.equal((await req('writer', '/imports/' + input.id)).value.analysis.documentId, first.id);
  assert.equal((await req('writer', '/imports?mode=document&status=needs_review')).value.total, 3);

  const failed = (await upload(req, 'writer', 'ocr', 'south.png', samples.png)).value.analysis;
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /429/);
  assert.deepEqual((await req('writer', '/imports/' + failed.id + '/source')).value, samples.png);
  const recovered = (await req('writer', '/imports/' + failed.id + '/retry', 'POST', {})).value
    .analysis;
  assert.equal(recovered.status, 'needs_review');
  assert.equal(recovered.id, failed.id);
  assert.equal(recovered.draft.items[0].model, ocrSample.model);
  assert.equal(recovered.draft.items[0].quantity, ocrSample.qty);
  assert.equal(ocr.calls.length, 2);
  assert.equal((await req('writer', '/imports?mode=ocr&status=needs_review')).value.total, 1);
  const second = (await confirm(req, recovered)).value.document;
  assert.equal(second.buyer, ocrSample.buyer);
  assert.equal(second.importMode, 'ocr');
  assert.equal((await req('writer', '/imports?mode=ocr&status=needs_review')).value.total, 0);

  const proposal = (await req('writer', '/' + first.id + '/revision', 'POST', {})).value.document;
  const revised = (
    await req('writer', '/' + proposal.id, 'PATCH', {
      ...proposal,
      version: proposal.version,
      sellerId: first.seller.id,
      items: [{ ...proposal.items[0], model: 'QR-REVISION-02', quantity: 5 }],
    })
  ).value.document;
  assert.equal(revised.revision, 2);
  assert.equal(revised.importId, input.id);
  const excel = async (doc, template, optional = {}) => {
    const state = (await req('writer', '/' + doc.id + '/excel')).value;
    const saved = (
      await req('writer', '/' + doc.id + '/excel', 'PUT', {
        revision: state.revision,
        documentVersion: state.documentVersion,
        options: { ...state.options, templateId: template, ...optional },
      })
    ).value;
    assert.equal(saved.options?.templateId, template, JSON.stringify(saved));
    assert.equal(
      (await req('writer', '/' + doc.id + '/excel/export', 'POST', { key: state.key })).status,
      409,
    );
    const downloaded = await req('writer', '/' + doc.id + '/excel/export', 'POST', {
      key: saved.key,
    });
    assert.equal(downloaded.status, 200, JSON.stringify(downloaded.value));
    assert.equal(downloaded.headers.get('x-shadeflow-workbook-version'), saved.key);
    const retry = await req('writer', '/' + doc.id + '/excel/export', 'POST', { key: saved.key });
    assert.deepEqual(retry.value, downloaded.value);
    return { saved, opened: await workbook(downloaded.value) };
  };
  const a = await excel(first, 'quote', { stamp: true, signature: true });
  const b = await excel(second, 'invoice-dual');
  const rev = await excel(revised, 'quote');
  for (const [result, expected] of [
    [a, importSample],
    [b, ocrSample],
    [rev, { ...importSample, model: 'QR-REVISION-02', qty: 5 }],
  ]) {
    const sheet = result.opened.worksheets[0];
    assert.deepEqual(columns(sheet), ['Product', 'Model', 'Qty', 'Unit', 'Unit price', 'Amount']);
    assert.equal(workbookItem(sheet)[1], expected.model);
    assert.equal(workbookItem(sheet)[2], expected.qty);
    assert.equal(workbookItem(sheet)[4], expected.price);
    assert.equal(
      workbookItem(sheet)[5].result,
      Math.round(expected.qty * expected.price * 100) / 100,
    );
    assert.match(workbookItem(sheet)[5].formula, /ROUND\(C\d+\*E\d+,2\)/);
    assert.ok(sheet.pageSetup.printArea);
    assert.ok(sheet.hasMerges);
    const preview = result.saved.preview.sheets[0].rows.find(({ kind }) => kind === 'item').values;
    assert.deepEqual(preview, workbookItem(sheet));
  }
  assert.equal(a.opened.worksheets[0].getImages().length, 3);
  assert.equal(rev.opened.worksheets[0].getImages().length, 1);
  assert.deepEqual(
    b.opened.worksheets.map(({ name }) => name),
    ['USD', 'EUR'],
  );
  assert.equal(workbookItem(b.opened.getWorksheet('EUR'))[4], '');
  assert.equal((await req('reader', '/' + first.id + '/excel')).status, 404);
  assert.equal((await req('writer', '/' + first.id + '/pdf', 'POST')).status, 409);
  const db = new DatabaseSync(fixture.path, { readOnly: true });
  try {
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM trade_documents WHERE scope=?').get(fixture.scope).n,
      3,
    );
    assert.equal(
      db
        .prepare('SELECT count(*) AS n FROM trade_document_excel_exports WHERE scope=?')
        .get(fixture.scope).n,
      3,
    );
  } finally {
    db.close();
  }
});

test('OCR 缺配置保留原件并可人工补录，工作区 Excel 审批门槛由服务端执行', async (t) => {
  const fixture = await startTradeDocumentFixture({
    env: { TRADE_DOCUMENT_EXCEL_REQUIRE_APPROVAL: 'true' },
  });
  t.after(fixture.close);
  const req = fixture.request;
  await setup(req);
  const { png } = await tradeIntakeFixtures();
  const absent = (await upload(req, 'writer', 'ocr', 'configuration.png', png)).value.analysis;
  assert.equal(absent.status, 'failed');
  assert.equal(absent.failureStatus, 503);
  assert.match(absent.error, /尚未启用/);
  assert.deepEqual((await req('writer', '/imports/' + absent.id + '/source')).value, png);
  assert.equal(
    (
      await req('writer', '/imports/' + absent.id + '/confirm', 'POST', {
        confirmed: true,
        revision: absent.revision,
      })
    ).status,
    400,
  );
  const resumed = (
    await confirm(req, absent, {
      type: 'PI',
      buyer: 'Manual Fixture',
      items: [{ product: 'Manual', model: 'M-41', quantity: 2, unitPrice: 8 }],
    })
  ).value.document;
  assert.equal(resumed.buyer, 'Manual Fixture');
  assert.equal(resumed.importId, absent.id);
  const excel = (await req('writer', '/' + resumed.id + '/excel')).value;
  assert.equal(excel.canExport, false);
  assert.equal(
    (await req('writer', '/' + resumed.id + '/excel/export', 'POST', { key: excel.key })).status,
    409,
  );
  const submitted = (
    await req('writer', '/' + resumed.id + '/submit-approval', 'POST', { version: resumed.version })
  ).value.document;
  assert.equal(
    (await req('admin', '/' + resumed.id + '/approve', 'POST', { version: submitted.version }))
      .value.document.status,
    'approved',
  );
  const approved = (await req('writer', '/' + resumed.id + '/excel')).value;
  assert.equal(approved.canExport, true);
  assert.equal(
    (await req('writer', '/' + resumed.id + '/excel/export', 'POST', { key: approved.key })).status,
    200,
  );
  assert.deepEqual(fixture.unexpected, []);
});
