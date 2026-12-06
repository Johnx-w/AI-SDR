import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { MaterialLibrary } from '../server/materials.mjs';
import { ProductKnowledge } from '../server/product-knowledge.mjs';
import { answerMailQuestion } from '../server/mail-knowledge.mjs';

test('MP4 原片不排入解析或自动回信；业务员可按素材适用官网和单独外发许可选用', async (t) => {
  const knowledge = new ProductKnowledge();
  const library = new MaterialLibrary(knowledge, [
    { website: 'https://example.test', brandName: 'Example' },
  ]);
  t.after(() => knowledge.close());
  const bytes = readFileSync(new URL('./fixtures/material-spec-demo.mp4', import.meta.url));
  let outside = 0;
  const input = {
    name: 'factory-tour.mp4',
    bytes,
    mode: 'rich_layout_recognition',
    site: 'example.test',
    key: randomUUID(),
    fetchImpl: () => {
      outside++;
      throw Error('离线');
    },
  };
  const { id, documentId, warning } = await library.upload(input);
  assert.equal(warning, '');
  const doc = library.detail(id).documents[0];
  assert.equal(doc.parseMode, 'asset_only');
  assert.deepEqual(doc.extraction.facts, []);
  assert.deepEqual(knowledge.documents.get(id, documentId).bytes, bytes);
  assert.equal(outside, 0);
  await assert.rejects(
    knowledge.documents.extract(id, documentId, { ...input, reparse: true, material: true }),
    { status: 400 },
  );
  const { materialVideoChoice } = await import('../server/material-video.mjs');
  const selected = { knowledgeProductIds: [id], website: 'https://example.test' };
  const unselected = { ...selected, knowledgeProductIds: [] };
  const anotherBrand = { ...unselected, website: 'https://other.invalid' };
  const choose = (box, productId = id, docId = documentId) =>
    materialVideoChoice(knowledge, box, productId, docId);
  assert.equal(choose(selected), null);
  library.edit(id, { version: 1, keywords: ['factory tour'], allowExternalOriginal: true });
  assert.equal(library.detail(id).product.status, 'draft');
  assert.equal(library.detail(id).externalOriginalAllowed, true);
  assert.deepEqual(choose(selected), {
    productId: id,
    documentId,
    version: 2,
    name: input.name,
    contentType: 'video/mp4',
    size: bytes.length,
  });
  assert.deepEqual(choose(unselected), choose(selected));
  assert.equal(choose(anotherBrand), null);
  assert.equal(choose(selected, 'pk_' + '1'.repeat(32)), null);
  library.edit(id, { version: 2, status: 'approved', approvedBy: '审核员' });
  assert.deepEqual(
    answerMailQuestion(knowledge, selected, 'Attach the factory tour video please.', Date.now(), {
      forDraft: true,
    }).sources,
    [],
  );
  library.edit(id, { version: 3, allowExternalOriginal: false });
  assert.equal(choose(selected), null);
});

test('TXT 可定位 UTF-16 原句，无法读取则仍保留下载和恢复线索', async (t) => {
  const knowledge = new ProductKnowledge();
  const library = new MaterialLibrary(knowledge);
  t.after(() => knowledge.close());
  const good = Buffer.concat([
    Buffer.from([255, 254]),
    Buffer.from('Tracks\r\nTX-47 width is 37 mm.\r\nTX-47H width is 52 mm.', 'utf16le'),
  ]);
  const fetchImpl = async (_url, init) => {
    const content = JSON.parse(init.body).messages[1].content[0].text.split('\n每条结果')[0];
    const blocks = JSON.parse(content);
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              warnings: [],
              parameters: [
                {
                  block: 1,
                  item: 'TX-47',
                  field: 'Width',
                  value: '37 mm',
                  quote: 'TX-47 width is 37 mm.',
                  uncertain: false,
                },
                {
                  block: 2,
                  item: 'TX-47H',
                  field: 'Width',
                  value: '52 mm',
                  quote: 'TX-47H width is 52 mm.',
                  uncertain: false,
                },
              ],
            }),
          },
        },
      ],
    });
  };
  const upload = (bytes) =>
    library.upload({
      name: 'tracks.txt',
      bytes,
      key: randomUUID(),
      mode: 'model_parameters',
      env: { MATERIAL_DEEPSEEK_API_KEY: 'fixture' },
      fetchImpl,
    });
  const file = await upload(good);
  const detail = library.detail(file.id);
  const { review, parameters } = detail.documents[0].extraction;
  assert.equal(review.format, 'txt');
  assert.deepEqual(
    parameters.map((p) => [p.item, p.value, p.evidence[0].ref]),
    [
      ['TX-47', '37 mm', '第 2 行'],
      ['TX-47H', '52 mm', '第 3 行'],
    ],
  );
  assert.equal(review.blocks[1].text, 'TX-47 width is 37 mm.');
  assert.deepEqual(knowledge.documents.get(file.id, file.documentId).bytes, good);
  const unusable = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]);
  const failed = await upload(unusable);
  assert.match(failed.warning, /UTF-8/u);
  assert.equal(library.detail(failed.id).documents[0].extraction.model, 'failed');
  assert.deepEqual(knowledge.documents.get(failed.id, failed.documentId).bytes, unusable);
});

test('Markdown 表格可回到重复标题下的具体源行，缺图和外链保留待核', async (t) => {
  const knowledge = new ProductKnowledge();
  const library = new MaterialLibrary(knowledge);
  t.after(() => knowledge.close());
  const bytes = Buffer.from(
    [
      '# Tracks',
      '![Unlisted](missing.png)',
      '![External](https://outside.invalid/ref.png)',
      '',
      '# Tracks',
      '| Model | Width |',
      '| --- | --- |',
      '| MD-47 | 37 mm |',
      '| MD-47H | 52 mm |',
    ].join('\n'),
  );
  let outside = 0;
  const { id } = await library.upload({
    name: 'tracks.md',
    bytes,
    key: randomUUID(),
    mode: 'model_parameters',
    fetchImpl: () => {
      outside++;
    },
  });
  const { review, parameters, warnings } = library.detail(id).documents[0].extraction;
  assert.equal(review.format, 'markdown');
  assert.deepEqual(
    parameters.map((p) => [p.item, p.value, p.evidence[0].ref]),
    [
      ['MD-47', '37 mm', 'Tracks · 第 8 行 · 第 2 列'],
      ['MD-47H', '52 mm', 'Tracks · 第 9 行 · 第 2 列'],
    ],
  );
  assert.equal(review.blocks.filter((b) => b.kind === 'row').length, 2);
  assert.ok(warnings.some((w) => w.includes('missing.png') && w.includes('待核对')));
  assert.ok(warnings.some((w) => w.includes('outside.invalid') && w.includes('待核对')));
  assert.equal(outside, 0);
});
