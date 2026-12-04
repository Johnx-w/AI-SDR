import test from 'node:test';
import assert from 'node:assert/strict';
import { createAcquisitionProof } from '../server/acquisition-proof.mjs';
import { activitySources, verifyCompanyActivity } from '../server/activity-verification.mjs';
import { parseCompanyResearch, readResearchJson } from '../server/company-research.mjs';
import { websiteAdmissionVersion } from '../server/customer-eligibility.mjs';
import { RESEARCH_GAP } from '../server/research-text.mjs';

const response = (fields) => ({
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(fields) } }],
});
const unitedStates = {
  country: 'United States',
  product_scope: 'all',
  product: 'window coverings',
};
const australia = { ...unitedStates, country: 'Australia' };

function fixture(name, country, domain) {
  const source_url = `https://${domain}/about`;
  const identity = `${name} is a locally operated company. Our headquarters is located in ${country}.`;
  const catalogue =
    'We manufacture, sell and install custom roller blinds for residential windows.';
  const text = identity + '\n\n' + catalogue;
  const research_pages = [{ source_url, text, snapshot_id: domain }];
  const page = {
    source_url,
    admission_version: websiteAdmissionVersion,
    research_pages,
    evidence_by_url: new Map([[source_url, { origins: [{ text, snapshotId: domain }] }]]),
  };
  return { page, name, country, identity, catalogue };
}

function extracted(proof, { name, country }) {
  const [operator, catalogue] = proof.blocks.map(({ evidence_id }) => evidence_id);
  return {
    company_name: { value: name, evidence_id: operator },
    entity_type: { value: 'business', evidence_id: operator },
    actual_country: { value: country, evidence_id: operator },
    products: [{ value: 'roller blinds', window_use: 'window_covering', evidence_id: catalogue }],
    admission_facts: [{ value: 'complete_supply', evidence_id: catalogue }],
    assessment_opportunities: [
      {
        direction: 'finished',
        product: 'roller blinds',
        facts: [{ kind: 'core_product', value: 'roller blinds', evidence_id: catalogue }],
      },
    ],
  };
}

test('proof IDs retain exact, immutable positions within a source snapshot and cannot cross a removed span', () => {
  const source_url = 'https://northline-example.test/about';
  const text =
    '   Northline Blinds manufactures roller blinds.\n\n   We install them.' +
    RESEARCH_GAP +
    '\n    Customers can place orders directly.';
  const first = { source_url, text, snapshot_id: 'capture-a' };
  const second = {
    source_url: source_url + '/second',
    text: 'Another site page.',
    snapshot_id: 'capture-b',
  };
  const page = { source_url, evidence_pages: [first, second] };
  const proof = createAcquisitionProof(page);
  assert.equal(proof.blocks.length, 4);
  assert.ok(Object.isFrozen(proof.blocks));
  const original = proof.blocks.slice(0, 3);
  assert.ok(
    original.every(
      (block) =>
        Object.isFrozen(block) &&
        block.snapshot_id === 'capture-a' &&
        block.text === text.slice(block.start, block.end) &&
        !block.text.includes(RESEARCH_GAP),
    ),
  );
  assert.deepEqual(
    createAcquisitionProof({ ...page, evidence_pages: [second, first] }).blocks.slice(1),
    original,
  );
  assert.notEqual(
    createAcquisitionProof({ ...page, evidence_pages: [{ ...first, snapshot_id: 'capture-c' }] })
      .blocks[0].evidence_id,
    original[0].evidence_id,
  );
});

test('US and AU extract different operators, products and registration countries from system proof IDs', () => {
  for (const [target, name, domain] of [
    [unitedStates, 'Northline Blinds LLC', 'northline-example.test'],
    [australia, 'Harbour Shutters Pty Ltd', 'harbour-example.test'],
  ]) {
    const input = fixture(name, target.country, domain);
    const { page } = input;
    const proof = createAcquisitionProof(page);
    const { schema, messages } = proof.request(target, { focus: ['operating_identity'] });
    assert.doesNotMatch(JSON.stringify(schema), /"(?:quote|source_url)"/);
    assert.doesNotMatch(messages[0].content, /\{(?:kind,)?value,quote,source_url\}/);
    const payload = JSON.parse(messages[1].content);
    assert.deepEqual(payload.focus, ['operating_identity']);
    assert.deepEqual(
      payload.evidence.map((x) => x.evidence_id),
      proof.blocks.map((x) => x.evidence_id),
    );
    assert.equal(payload.pages, undefined);
    const hydrated = proof.hydrate(response(extracted(proof, input)));
    const research = parseCompanyResearch(hydrated, page, target);
    assert.equal(research.company_name, name);
    assert.equal(research.actual_country, target.country);
    assert.equal(research.eligibility.status, 'eligible');
    assert.equal(research.product_match, 'matched');
    const product = research.facts.find((x) => x.field === 'products');
    assert.equal(product.snapshot_id, domain);
    assert.equal(product.quote_offset, input.identity.length + 2);
    assert.equal(product.quote, input.catalogue);
    assert.equal(product.evidence_id, proof.blocks[1].evidence_id);
    assert.equal(research.assessment_opportunities[0].product, 'roller blinds');
  }
});

test('unknown IDs and invalid values disappear, and a model cannot rename an external proof source', () => {
  const { page, catalogue } = fixture(
    'Northline Blinds LLC',
    'United States',
    'northline-example.test',
  );
  const supplier = 'https://third-party-example.test/about';
  page.research_pages.push({
    source_url: supplier,
    text: 'Northline Overseas LLC supplies motors.',
  });
  const proof = createAcquisitionProof(page);
  const output = proof.hydrate(
    response({
      company_name: {
        value: 'Northline Overseas LLC',
        evidence_id: proof.blocks[2].evidence_id,
        source_url: page.source_url,
        quote: 'Forged source.',
      },
      entity_type: { value: 'business', evidence_id: 'unsubmitted-proof-id' },
      actual_country: { value: ['United States'], evidence_id: proof.blocks[0].evidence_id },
      products: [
        {
          value: 'roller blinds',
          window_use: 'window_covering',
          evidence_id: proof.blocks[1].evidence_id,
          source_url: supplier,
          quote: 'Invented quote.',
        },
      ],
      facts: [
        { field: 'entity_type', value: 'business', source_url: page.source_url, quote: catalogue },
      ],
    }),
  );
  const fields = readResearchJson(output);
  assert.equal(fields.company_name.source_url, supplier);
  assert.equal(fields.products[0].source_url, page.source_url);
  assert.equal(fields.products[0].quote, catalogue);
  assert.equal(fields.entity_type, undefined);
  assert.equal(fields.actual_country, undefined);
  assert.equal(fields.facts, undefined);
  const research = parseCompanyResearch(output, page, unitedStates);
  assert.equal(research.company_name, null);
  assert.notEqual(research.eligibility.status, 'eligible');
});

test('activity verifies type and value against exact submitted proof IDs and rejects a fabricated reference', async () => {
  const input = fixture('Northline Blinds LLC', 'United States', 'northline-example.test');
  const { page } = input;
  const proof = createAcquisitionProof(page);
  const research = parseCompanyResearch(
    proof.hydrate(response(extracted(proof, input))),
    page,
    unitedStates,
  );
  const sources = activitySources(research.facts, page.source_url, page.research_pages);
  const usage = { model_calls: 0, input_chars: 0 };
  const store = { modelResponse: () => null, saveModelResponse() {} };
  const company = { name: input.name, website: page.source_url };
  const verify = (research, candidateSources = sources) =>
    verifyCompanyActivity(
      { research },
      store,
      usage,
      candidateSources,
      unitedStates,
      company,
      null,
      null,
      proof,
    );
  await assert.rejects(
    () =>
      verify(async () =>
        response({
          result: 'relevant',
          reason: 'invented pointer',
          sources: ['missing-proof-id'],
        }),
      ),
    /证据编号无效/,
  );
  const result = await verify(async (request) => {
    const [item] = JSON.parse(request.messages[1].content).sources;
    assert.equal(item.candidate_product, 'roller blinds');
    assert.equal(item.quote, input.catalogue);
    assert.equal(item.proof_id, proof.blocks[1].evidence_id);
    return response({
      result: 'relevant',
      reason: 'Own-site supply confirmed',
      sources: [item.evidence_id],
    });
  });
  assert.equal(result.result, 'relevant');
  assert.deepEqual(result.sources, sources);
  const uncertain = await verify(
    () => assert.fail('Uncaptured evidence must not dispatch a model request'),
    [{ ...sources[0], source_url: 'https://other-example.test/' }],
  );
  assert.equal(uncertain.result, 'uncertain');
});
