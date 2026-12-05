import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import sharp from 'sharp';
import {
  startTradeDocumentFixture,
  tradeCustomers,
  createSeller,
} from './helpers/trade-document-fixture.mjs';

const createDraft = (number, buyer, params = {}) => ({
  number,
  buyer,
  type: 'QUOTATION',
  title: 'Quote ' + buyer,
  issueDate: '2026-12-01',
  currency: 'USD',
  items: [
    {
      product: 'Sample ' + buyer,
      model: 'MB-' + number,
      quantity: 3,
      unitPrice: 9.25,
      unit: 'PCS',
    },
  ],
  ...params,
});

test('单据保存、审批、导出、报价历史和独立客户关联均按卖方、版本及工作区身份隔离', async (t) => {
  const fixture = await startTradeDocumentFixture();
  t.after(fixture.close);
  const req = fixture.request;
  const a = await createSeller(randomUUID(), 'Hearth Export', 'Hearth account 110', [
    '#c00000',
    '#00c000',
    '#0000c0',
  ]);
  const b = await createSeller(randomUUID(), 'Seabreeze Export', 'Seabreeze account 220', [
    '#a010a0',
    '#00a0a0',
    '#c0a000',
  ]);
  const defaults = {
    revision: 0,
    defaultSellerId: a.id,
    terms: { currency: 'USD', incoterm: 'FOB' },
    sellers: [a, b],
  };
  assert.equal((await req('writer', '/settings', 'PUT', defaults)).status, 403);
  assert.equal((await req('outside')).status, 403);
  assert.equal((await req('admin', '/settings', 'PUT', defaults)).status, 200);
  assert.equal((await req('admin', '/settings', 'PUT', defaults)).status, 409);

  const input = createDraft('Q-NORTH', 'Trading Name North', { requestId: randomUUID() });
  const first = (await req('writer', '', 'POST', input)).value.document;
  const replay = await req('writer', '', 'POST', input);
  assert.equal(replay.value.document.id, first.id);
  assert.equal(
    (await req('writer', '', 'POST', { ...input, buyer: 'Changed during retry' })).status,
    409,
  );
  assert.equal(first.seller.name, a.name);
  assert.equal(first.customerId, '');
  assert.equal(first.total, 27.75);
  const p2 = createDraft('Q-SOUTH', 'Trading Name South', {
    sellerId: b.id,
    items: [{ product: 'Control blind', model: 'S-02', quantity: 5, unitPrice: 7.2, unit: 'PCS' }],
  });
  const second = (await req('admin', '', 'POST', p2)).value.document;
  assert.equal(second.customerId, '');
  assert.equal(second.total, 36);
  const assets = ['letterhead', 'stamp', 'signature'];
  for (const [seller, colors] of [
    [
      first.seller,
      [
        [192, 0, 0],
        [0, 192, 0],
        [0, 0, 192],
      ],
    ],
    [
      second.seller,
      [
        [160, 16, 160],
        [0, 160, 160],
        [192, 160, 0],
      ],
    ],
  ]) {
    for (const [index, key] of assets.entries()) {
      const pixels = await sharp(Buffer.from(seller[key].split(',')[1], 'base64'))
        .raw()
        .toBuffer();
      assert.deepEqual([...pixels.subarray(0, 3)], colors[index], key);
    }
  }
  assert.equal(second.seller.bankInfo, b.bankInfo);
  assert.notEqual(first.seller.stamp, second.seller.stamp);
  assert.equal((await req('reader', '/' + first.id)).status, 404);
  assert.equal((await req('reader')).value.total, 0);
  assert.equal((await req('writer', '/' + second.id)).status, 404);
  assert.equal((await req('writer', '/' + first.id + '/pdf', 'POST')).status, 409);

  const submit = await req('writer', '/' + first.id + '/submit-approval', 'POST', {
    version: first.version,
  });
  assert.equal(submit.value.document.status, 'pending_approval');
  assert.equal(
    (
      await req('writer', '/' + first.id + '/approve', 'POST', {
        version: submit.value.document.version,
      })
    ).status,
    403,
  );
  assert.deepEqual(
    (await req('admin', '?status=pending_approval')).value.items.map(({ id }) => id),
    [first.id],
  );
  assert.equal(
    (
      await req('admin', '/' + first.id + '/reject', 'POST', {
        version: submit.value.document.version,
      })
    ).status,
    400,
  );
  const denied = (
    await req('admin', '/' + first.id + '/reject', 'POST', {
      version: submit.value.document.version,
      note: '核对报价条款',
    })
  ).value.document;
  assert.equal(denied.status, 'rejected');
  assert.equal(
    (await req('writer', '/' + first.id, 'PATCH', { ...input, version: first.version })).status,
    409,
  );
  const next = (
    await req('writer', '/' + first.id + '/submit-approval', 'POST', { version: denied.version })
  ).value.document;
  const approved = (
    await req('admin', '/' + first.id + '/approve', 'POST', {
      version: next.version,
      note: '核对完成',
    })
  ).value.document;
  assert.equal(approved.status, 'approved');
  assert.equal(
    (await req('writer', '/' + first.id, 'PATCH', { ...input, version: approved.version })).status,
    409,
  );

  const pdf = await req('writer', '/' + first.id + '/pdf', 'POST');
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-disposition'), /Q-NORTH.pdf/);
  assert.equal(pdf.value.subarray(0, 8).toString(), '%PDF-1.4');
  const converter = await PDFiumLibrary.init();
  try {
    const opened = await converter.loadDocument(pdf.value);
    try {
      const pages = [...opened.pages()];
      assert.equal(pages.length, 1);
      const rendered = await pages[0].render({ scale: 1 });
      assert.equal(rendered.width, 595);
      assert.ok(rendered.data.length > 100_000);
      const bytes = rendered.data;
      let red = 0;
      for (let i = 0; i < bytes.length; i += 4)
        if (bytes[i] > 110 && bytes[i + 1] < 100 && bytes[i + 2] < 100) red++;
      assert.ok(red > 100, '正式 PDF 包含卖方抬头图片');
      pages[0].close();
    } finally {
      opened.destroy();
    }
  } finally {
    converter.destroy();
  }

  const linked = (
    await req('writer', '/' + first.id + '/link-customer', 'POST', {
      customerId: tradeCustomers[0].id,
    })
  ).value.document;
  assert.equal(linked.buyer, input.buyer);
  assert.equal(linked.customerId, tradeCustomers[0].id);
  assert.equal(
    (await req('writer', '/' + first.id + '/link-customer', 'POST', { customerId: 'unknown' }))
      .status,
    404,
  );
  assert.equal(
    (
      await req('admin', '/' + second.id + '/link-customer', 'POST', {
        customerId: tradeCustomers[1].id,
      })
    ).status,
    200,
  );

  const established = (await req('admin', '/settings')).value;
  assert.equal(
    (
      await req('admin', '/settings', 'PUT', {
        ...established,
        defaultSellerId: b.id,
        sellers: established.sellers.map((s) =>
          s.id === a.id ? { ...s, bankInfo: 'New bank details' } : s,
        ),
      })
    ).status,
    200,
  );
  const old = (await req('admin', '/' + first.id)).value.document;
  assert.equal(old.seller.bankInfo, a.bankInfo);
  assert.deepEqual((await req('writer', '/' + first.id + '/pdf', 'POST')).value, pdf.value);
  assert.equal((await req('admin', '?metric=exported')).value.total, 1);
  const revision = (await req('writer', '/' + first.id + '/revision', 'POST', {})).value.document;
  assert.equal(revision.number, 'Q-NORTH-R2');
  assert.equal(revision.revision, 2);
  assert.equal(revision.status, 'draft');
  assert.equal(revision.seller.bankInfo, a.bankInfo);
  assert.equal(revision.customerId, tradeCustomers[0].id);
  assert.equal((await req('writer', '/' + revision.id + '/pdf', 'POST')).status, 409);
  const convert = (
    await req('writer', '/' + revision.id + '/convert', 'POST', { targetType: 'PI' })
  ).value.document;
  assert.equal(convert.type, 'PI');
  assert.equal(convert.sourceId, revision.id);
  assert.equal(convert.total, 27.75);
  assert.equal(
    (await req('writer', '/' + revision.id + '/convert', 'POST', { targetType: 'PO' })).status,
    400,
  );

  const north = (await req('admin', '?type=QUOTATION&customerId=' + tradeCustomers[0].id)).value;
  assert.deepEqual(
    north.items.map(({ number, buyer, seller, revision }) => [number, buyer, seller, revision]),
    [
      ['Q-NORTH-R2', input.buyer, a.name, 2],
      ['Q-NORTH', input.buyer, a.name, 1],
    ],
  );
  assert.deepEqual(
    (await req('admin', '?type=QUOTATION&customerId=' + tradeCustomers[1].id)).value.items.map(
      ({ number, buyer, seller }) => [number, buyer, seller],
    ),
    [['Q-SOUTH', p2.buyer, b.name]],
  );
  assert.equal((await req('admin', '?customerId=' + tradeCustomers[2].id)).value.total, 0);
  const db = new DatabaseSync(fixture.path, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM trade_document_pdf').get().n, 1);
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM trade_documents WHERE scope=?').get(fixture.scope).n,
      4,
    );
  } finally {
    db.close();
  }
  assert.deepEqual(fixture.unexpected, []);
});

test('身份网关未配置时保留单据入口并返回具体状态', async (t) => {
  const fixture = await startTradeDocumentFixture({ configured: false });
  t.after(fixture.close);
  const result = await fixture.request('admin');
  assert.equal(result.status, 503);
  assert.match(result.value.error, /权限尚未配置/);
});
