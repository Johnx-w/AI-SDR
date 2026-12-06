import { reviewPdfRecognition } from './fixtures/document-review-recognition.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { MaterialLibrary } from '../server/materials.mjs';
import { answerMailQuestion } from '../server/mail-knowledge.mjs';
import { ProductKnowledge } from '../server/product-knowledge.mjs';

test('Word 原生表格和配图分别审核，试运行只读取已确认且允许外发的完整型号', async (t) => {
  const k = new ProductKnowledge(),
    library = new MaterialLibrary(k);
  t.after(() => k.close());
  const bytes = readFileSync(new URL('./fixtures/document-review-catalog.docx', import.meta.url));
  const { id, documentId } = await library.upload({
    name: 'catalog.docx',
    bytes,
    mode: 'model_parameters',
    key: randomUUID(),
    fetchImpl: () => {
      throw Error('离线');
    },
  });
  const open = (version) => library.detail(id, version);
  const file = open().documents[0];
  const params = file.extraction.parameters;
  const review = file.extraction.review;
  assert.deepEqual(
    params.map(({ item, value, ref }) => [item, value, ref]),
    [
      ['WD-47', '37 mm', 'Word 正文 · 表 1 第 2 行 · 第 2 列'],
      ['WD-47H', '52 mm', 'Word 正文 · 表 1 第 3 行 · 第 2 列'],
    ],
  );
  assert.deepEqual(
    review.images.map((p) => p.item),
    ['WD-47', 'WD-47H', ''],
  );
  assert.deepEqual(
    review.blocks.filter((b) => b.text).map((b) => b.text),
    [
      'Track catalog - installation notes',
      'Spare photograph - variant unspecified',
      'End of catalog',
    ],
  );
  const first = open().currentVersion;
  const actor = 'Reviewer';
  const confirm = (key, changes = {}, version = open().currentVersion) =>
    library.edit(id, { version, approvedBy: actor, documentItem: { documentId, key, ...changes } });
  const mail = (item, selected = [id]) =>
    answerMailQuestion(
      k,
      { knowledgeProductIds: selected, website: 'https://example.test' },
      'How wide is ' + item + '?',
      Date.now(),
      { forDraft: true },
    );
  const photos = (item, selected = [id]) => {
    const documents = k
      .replyProducts({ knowledgeProductIds: selected }, '2099-01-01')
      .flatMap((p) => p.documentIds);
    return k.documents.draftPhotos([], 'Please send a photo of ' + item, documents);
  };

  assert.deepEqual(mail('WD-47').sources, []);
  assert.deepEqual(photos('WD-47'), []);
  const checked = confirm(params[0].key);
  assert.equal(mail('WD-47').sources[0].value, '37 mm');
  assert.deepEqual(mail('WD-47H').sources, []);
  assert.deepEqual(photos('WD-47'), []);
  assert.throws(() => confirm(review.images[2].key), /型号/u);
  assert.throws(() => confirm(params[1].key, {}, first), { status: 409 });
  confirm(review.images[0].key);
  assert.deepEqual(photos('WD-47'), []);
  confirm(review.images[1].key, { allowAttachment: true });
  assert.deepEqual(photos('WD-47'), []);
  assert.deepEqual(
    photos('WD-47H').map((a) => a.name),
    ['WD-47H.jpg'],
  );
  assert.deepEqual(photos('WD-47H', []), []);
  assert.deepEqual(photos('WD-47HH'), []);
  confirm(params[1].key, { value: '52.0 mm' });
  assert.equal(mail('WD-47H').sources[0].value, '52.0 mm');
  assert.deepEqual(mail('WD-47H', []).sources, []);
  assert.deepEqual(
    open(checked.version).confirmedParameters.map((p) => p.value),
    ['37 mm'],
  );
  assert.deepEqual(
    open().confirmedParameters.map((p) => [p.value, p.originalValue]),
    [
      ['37 mm', '37 mm'],
      ['52.0 mm', '52 mm'],
    ],
  );
  assert.deepEqual(
    open().confirmedImages.map((p) => [p.item, p.allowAttachment]),
    [
      ['WD-47', false],
      ['WD-47H', true],
    ],
  );
  const saved = photos('WD-47H');
  confirm(review.images[1].key, { allowAttachment: false });
  assert.deepEqual(photos('WD-47H'), []);
  assert.throws(() => k.documents.photos.guard([documentId], { attachments: saved }), {
    code: 'REPLY_POLICY_CHANGED',
  });
  assert.deepEqual(k.documents.get(id, documentId).bytes, bytes);
});

test('PDF 保留原生参数、扫描参数、跨页依据和未归属内容，各自审核后按邮箱试运行', async (t) => {
  const k = new ProductKnowledge(),
    library = new MaterialLibrary(k);
  t.after(() => k.close());
  let scans = 0;
  const bytes = readFileSync(new URL('./fixtures/document-review-catalog.pdf', import.meta.url));
  const { id, documentId } = await library.upload({
    name: 'catalog.pdf',
    bytes,
    mode: 'model_parameters',
    key: randomUUID(),
    env: { MATERIAL_DEEPSEEK_API_KEY: 'fixture' },
    fetchImpl(url, init) {
      if (url.endsWith('/v1/tools/ocr')) scans++;
      return reviewPdfRecognition(url, init);
    },
  });
  assert.equal(scans, 1);
  const get = () => library.detail(id);
  const extraction = get().documents[0].extraction;
  const known = extraction.parameters;
  assert.deepEqual(
    known.map((p) => [p.item, p.value, p.page]),
    [
      ['PD-47', '37 mm', 1],
      ['PD-47H', '52 mm', 2],
      ['', '65 mm', 2],
    ],
  );
  assert.ok(known[0].evidence[0].box.length === 4);
  assert.deepEqual(
    known[1].evidence.map((p) => p.page),
    [1, 2],
  );
  assert.ok(known[1].evidence.every((p) => p.box?.length === 4));
  const pics = extraction.review.images;
  assert.deepEqual(
    pics.map((p) => [p.item, p.evidence[0].page]),
    [
      ['PD-47', 1],
      ['PD-47H', 2],
      ['', 2],
    ],
  );
  const approve = (p, extra = {}) =>
    library.edit(id, {
      version: get().currentVersion,
      approvedBy: 'Reviewer',
      documentItem: { documentId, key: p.key, ...extra },
    });
  const answer = (item, selected = [id]) =>
    answerMailQuestion(
      k,
      { website: 'https://example.test', knowledgeProductIds: selected },
      'How wide is ' + item + '?',
      Date.now(),
      { forDraft: true },
    );
  const images = (item, selected = [id]) => {
    const docs = k
      .replyProducts({ knowledgeProductIds: selected }, '2099-01-01')
      .flatMap((p) => p.documentIds);
    return k.documents.draftPhotos([], 'Photo of ' + item, docs);
  };
  approve(known[1]);
  assert.equal(answer('PD-47H').sources[0].value, '52 mm');
  assert.deepEqual(answer('PD-47').sources, []);
  assert.deepEqual(images('PD-47H'), []);
  approve(pics[0], { allowAttachment: true });
  assert.deepEqual(
    images('PD-47').map((a) => a.name),
    ['PD-47.jpg'],
  );
  assert.deepEqual(images('PD-47H'), []);
  approve(known[0]);
  approve(pics[1], { allowAttachment: true, conditions: 'standard' });
  assert.equal(answer('PD-47').sources[0].value, '37 mm');
  assert.deepEqual(images('PD-47H'), []);
  assert.deepEqual(
    images('PD-47H standard').map((a) => a.name),
    ['PD-47H.jpg'],
  );
  assert.deepEqual(images('PD-47H standard', []), []);
  assert.deepEqual(answer('PD-47HH').sources, []);
  assert.deepEqual(answer('PD-47H', []).sources, []);
  assert.throws(() => approve(pics[2], { allowAttachment: true }), /型号/u);
  assert.throws(() => approve(known[2]), /型号/u);
  assert.deepEqual(k.documents.get(id, documentId).bytes, bytes);
});
