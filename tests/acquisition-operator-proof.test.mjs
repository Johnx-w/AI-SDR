import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyOperatorStatements,
  operatorEvidenceResolution,
  verifiedOperatorStatements,
} from '../server/acquisition-subject.mjs';
import { CustomerArchive } from '../server/customer-archive.mjs';
import { mapFeishuRecord } from '../server/feishu.mjs';
import { LeadLibrary } from '../server/lead-library.mjs';

const site = 'https://www.harbor-shade.example.org/';
const terms = site + 'terms-conditions';
const brand = 'Harbor Shade';
const legal = 'Coastal Supply Pty Ltd';
const declaration =
  'Coastal Supply Pty Ltd (ABN 12 900 000 270) as trustee for the Coastal Family Trust (ABN 48 900 000 291) trading as Harbor Shade.';

function proofPage(text, url = terms, options = {}) {
  return {
    source_url: site,
    evidence_by_url: new Map([
      [url, { origins: [{ text, snapshotId: 'legal-snapshot', ...options }] }],
    ]),
  };
}

function statements(text, url, options) {
  return verifiedOperatorStatements(proofPage(text, url, options), {
    website_name: brand,
    status: 'website_name_only',
  });
}

function archiveFixture(t) {
  const library = new LeadLibrary({ path: ':memory:', scope: 'operator-proof' });
  const archive = new CustomerArchive({ library: () => library, remote: {} });
  void archive.library;
  t.after(async () => {
    await archive.close();
    library.close();
  });
  const seed = (record_id, name, website) =>
    library.upsert(mapFeishuRecord({ record_id, fields: { 公司名称: name, 企业官网: website } }));
  return { archive, library, seed };
}

test('官网法律声明分离经营法人、商号和受托角色，ABN 只绑定给明确记载的法人', () => {
  const body = 'Trading conditions\n\n' + declaration;
  const [proof] = statements(body);
  assert.equal(proof.legal_name, legal);
  assert.equal(proof.trading_name, brand);
  assert.deepEqual(proof.capacity, { kind: 'trustee', beneficiary: 'Coastal Family Trust' });
  assert.equal(proof.registration.key, 'au-abn:12900000270');
  assert.equal(
    proof.evidence.quote,
    body.slice(
      proof.evidence.quote_offset,
      proof.evidence.quote_offset + proof.evidence.quote.length,
    ),
  );

  const noCompanyAbn = declaration.replace(' (ABN 12 900 000 270)', '');
  const [operator] = statements(noCompanyAbn);
  assert.equal(operator.legal_name, legal);
  assert.equal(operator.registration, undefined);
  assert.equal(
    applyOperatorStatements({
      source_url: site,
      name: brand,
      operator_statements: [operator],
      registration: { key: 'au-abn:48900000291', kind: 'identifier', evidence: operator.evidence },
    }).registration,
    null,
  );
  assert.equal(
    statements(declaration.replace('12 900 000 270', '12 900 000 271'))[0].registration,
    undefined,
  );
});

test('只采用同站可追溯的第一方自述，供应商与归档回退资料不能自行建立归并关系', () => {
  assert.deepEqual(statements(declaration, 'https://directory.example.net/terms'), []);
  assert.deepEqual(statements(declaration, terms, { fromFallback: true }), []);
  assert.deepEqual(statements(declaration, terms, { snapshotId: undefined }), []);
  assert.deepEqual(statements('OUR SUPPLIER ' + declaration), []);
  assert.deepEqual(statements('Our partners include ' + declaration), []);
  assert.deepEqual(statements('The website is not operated by ' + declaration, site + 'about'), []);
});

test('法人角色描述按当事方身份核对，文档中的 ACN 和标点差异不构成新的法人', () => {
  const [proof] = statements(declaration.replace('270)', '270 ACN 900 000 270)'));
  const input = {
    source_url: site,
    name: brand,
    website_name: brand,
    operator_statements: [proof],
  };
  const accepted = applyOperatorStatements({ ...input, legal_name: declaration });
  assert.equal(accepted.name, legal);
  assert.equal(accepted.operator_conflict, undefined);
  assert.equal(accepted.registration.key, 'au-abn:12900000270');
  for (const legal_name of [
    declaration.replace('Coastal Family Trust', 'Another Family Trust'),
    declaration.replace('12 900 000 270', '48 900 000 291'),
    declaration.replace(legal, 'Separate Operator Pty Ltd'),
  ]) {
    assert.equal(applyOperatorStatements({ ...input, legal_name }).operator_conflict, true);
  }
});

test('同域已存法人通过官网明确商号关联归并，软匹配与不同法人声明保留待核实', async (t) => {
  const { archive, library, seed } = archiveFixture(t);
  seed('evidence-operator', legal, site + 'products');
  const candidate = {
    source_url: site,
    name: brand,
    website_name: brand,
    identity_resolution: operatorEvidenceResolution,
    operation_id: 'known-brand',
  };
  const initial = archive.probeAcquisitionIdentity(candidate);
  assert.equal(initial.status, 'ambiguous');
  assert.deepEqual(
    initial.comparators.map(({ record_id }) => record_id),
    ['evidence-operator'],
  );
  const attributed = { ...candidate, operator_statements: statements(declaration) };
  assert.equal(archive.probeAcquisitionIdentity(attributed).status, 'same');
  const write = await archive.write(
    'insert',
    { 公司名称: brand, 企业官网: site },
    null,
    'known-brand',
    attributed,
  );
  assert.deepEqual(write, { record_id: 'evidence-operator', acquisition_duplicate: true });
  assert.equal(library.snapshot().leads.length, 1);
  assert.equal(
    archive.probeAcquisitionIdentity({
      ...attributed,
      operator_statements: statements(
        declaration + '\n\n' + declaration.replace(legal, 'Shore Services Pty Ltd'),
      ),
    }).status,
    'ambiguous',
  );
});

test('同名异域需要双方独立法人证据，同域或证据未闭合时不能作为独立主体插入', async (t) => {
  const { archive, library, seed } = archiveFixture(t);
  const remote = 'https://harbor.example.net/';
  seed('other-operator', brand, remote);
  const evidence = (name, source_url) => ({
    field: 'legal_company_name',
    value: name,
    source_url,
    quote: 'This site is operated by ' + name,
    snapshot_id: 'snapshot-' + name,
  });
  const comparedLegal = 'Harbor Window Systems Pty Ltd';
  const candidate = {
    source_url: site,
    name: brand,
    legal_name: legal,
    identity_resolution: operatorEvidenceResolution,
    operator_evidence: [evidence(legal, site)],
  };
  const comparison = {
    record_id: 'other-operator',
    name: brand,
    legal_name: comparedLegal,
    source_url: remote,
    evidence: [evidence(comparedLegal, remote)],
  };
  assert.equal(archive.probeAcquisitionIdentity(candidate).status, 'ambiguous');
  assert.equal(
    archive.probeAcquisitionIdentity({
      ...candidate,
      comparisons: [{ ...comparison, evidence: [evidence(comparedLegal, site)] }],
    }).status,
    'ambiguous',
  );
  assert.equal(
    archive.probeAcquisitionIdentity({
      ...candidate,
      comparisons: [{ ...comparison, legal_name: legal, evidence: [evidence(legal, remote)] }],
    }).status,
    'ambiguous',
  );
  const proven = { ...candidate, comparisons: [comparison], operation_id: 'independent-operator' };
  assert.equal(archive.probeAcquisitionIdentity(proven).status, 'distinct');
  const insert = () =>
    archive.write(
      'insert',
      { 公司名称: brand, 企业官网: site },
      null,
      'independent-operator',
      proven,
    );
  const [first, retry] = await Promise.all([insert(), insert()]);
  assert.equal(first.record_id, retry.record_id);
  assert.equal(library.snapshot().leads.length, 2);
  assert.equal((await archive.record(first.record_id)).fields.企业官网, site);
});
