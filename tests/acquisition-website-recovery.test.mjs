import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CustomerArchive } from '../server/customer-archive.mjs';
import { LeadLibrary } from '../server/lead-library.mjs';
import { NativeAcquisition } from '../server/native-acquisition.mjs';
import { publicRegistration } from '../server/acquisition-subject.mjs';
import {
  ownedWebsiteLink,
  regionalParentStatement,
} from '../server/acquisition-website-recovery.mjs';

const statement =
  'Evergreen Window Systems, Inc. is the parent company of Evergreen Europe Limited, a private limited company registered in England and Wales (Company No: 01234567). Evergreen Europe Limited is a distributor of window shades in the UK and Europe.';
const owner = 'https://evergreen-systems.com/uk/en/legal/modern-slavery';
const uk = 'https://evergreen-systems.com/uk/en/blinds';
const us = 'https://evergreen-systems.com/us/en/blinds';

test('Tavily advanced follows a valid snapshot and precedes website reads and focused search', async () => {
  const calls = [];
  const linked = 'https://window-makers.example.org/blind-manufacturers/';
  const url = 'https://window-makers.example.org/';
  const app = new NativeAcquisition({
    env: {},
    readPage: async ({ href }) => {
      calls.push(['direct', href]);
      return { http_status: 403 };
    },
    providers: {
      web: {
        provider: 'tavily',
        search: async () => {
          calls.push(['search']);
          return {
            results: [{ url: linked, content: 'Search summary cannot qualify a customer.' }],
          };
        },
        extract: async ({ urls: [url], extract_depth }) => {
          calls.push([extract_depth, url]);
          return {
            results:
              url === linked
                ? [
                    {
                      url,
                      raw_content: 'We manufacture made-to-measure blinds for commercial windows.',
                    },
                  ]
                : [],
          };
        },
      },
    },
  });
  try {
    const result = await app.collect(url, {
      unified: true,
      allowFallback: true,
      preferAdvanced: true,
    });
    assert.deepEqual(calls, [['advanced', url], ['direct', url], ['search'], ['advanced', linked]]);
    assert.match(result.page_text, /We manufacture/);
    assert.doesNotMatch(result.page_text, /Search summary/);
    calls.length = 0;
    const second = await app.collect(linked, { unified: true, preferAdvanced: true });
    assert.ok(calls.every(([, requested]) => requested !== linked));
    assert.match(second.page_text, /We manufacture/);
  } finally {
    app.close();
  }
});

test('Tavily verification interstitials cannot supply business evidence', async () => {
  const recoverable = 'https://shade-maker.example.org/';
  const restricted = 'https://blind-maker.example.net/';
  const normal = 'https://curtain-maker.example.com/';
  const products = new URL('products/', recoverable).href;
  const challenge = 'Verify that you are human';
  const valid =
    'We manufacture made-to-measure curtains. Our contact form asks you to verify that you are human.';
  const direct = [];
  const app = new NativeAcquisition({
    env: {},
    readPage: async ({ href }) => {
      direct.push(href);
      return { http_status: 403 };
    },
    providers: {
      web: {
        provider: 'tavily',
        search: async ({ query }) => ({
          results: query.includes('shade-maker') ? [{ url: products }] : [],
        }),
        extract: async ({ urls }) => ({
          results: urls.map((url) => ({
            url,
            raw_content:
              url === products
                ? 'We manufacture commercial roller blinds.'
                : url === normal
                  ? valid
                  : challenge,
          })),
        }),
      },
    },
  });
  const options = { unified: true, allowFallback: true, preferAdvanced: true };
  try {
    const recovered = await app.collect(recoverable, options);
    assert.match(recovered.page_text, /We manufacture commercial roller blinds/);
    assert.doesNotMatch(recovered.page_text, /Verify that you are human/);
    await assert.rejects(app.collect(restricted, options), (error) =>
      error.collection_attempts?.some(
        (attempt) =>
          attempt.requested_url === restricted &&
          attempt.status === 'blocked' &&
          attempt.failure_reason === 'human_verification',
      ),
    );
    const unaffected = await app.collect(normal, options);
    assert.match(unaffected.page_text, /We manufacture made-to-measure curtains/);
    assert.deepEqual(direct, []);
  } finally {
    app.close();
  }
});

test('a brand ownership statement links the exact candidate while a directory link cannot', () => {
  const make = (content) => ({ content, final_url: 'https://evergreen-systems.com/brands' });
  const link = '[Dawn Shade](https://www.dawnshade.co.uk/)';
  assert.equal(
    ownedWebsiteLink(make('Dawn Shade is one of our websites.\n' + link), 'dawnshade.co.uk'),
    'Dawn Shade',
  );
  assert.equal(
    ownedWebsiteLink(
      make('<p>Sun Cove is one of our brands: <a href="https://suncove.com.au/">Sun Cove</a></p>'),
      'suncove.com.au',
    ),
    'Sun Cove',
  );
  assert.ok(
    !ownedWebsiteLink(make('Review of an unaffiliated supplier.\n' + link), 'dawnshade.co.uk'),
  );
  assert.ok(
    !ownedWebsiteLink(make('Our products are sold by this retailer.\n' + link), 'dawnshade.co.uk'),
  );
  assert.ok(
    !ownedWebsiteLink(make('Dawn Shade carries our products.\n' + link), 'dawnshades.co.uk'),
  );
});

test('separate regional registration resolves only the proven parent archive and matches its own repeat', async () => {
  assert.equal(regionalParentStatement(statement, 'Evergreen Window Systems')?.number, '01234567');
  assert.equal(regionalParentStatement(statement, 'Evergreen Window Supplies'), null);
  assert.equal(
    regionalParentStatement(
      statement.replace('a distributor', 'a parent'),
      'Evergreen Window Systems',
    ),
    null,
  );
  const lib = new LeadLibrary();
  const archive = new CustomerArchive({ library: () => lib });
  lib.upsert({
    id: 'us',
    name: 'Evergreen Window Systems',
    website: us,
    domain: 'evergreen-systems.com',
    facts: [],
    contactEvidence: [],
    fields: {},
  });
  const registry = 'https://find-and-update.company-information.service.gov.uk/company/01234567';
  const registration = {
    kind: 'identifier',
    key: 'gb-company:01234567',
    evidence: {
      field: 'legal_company_name',
      value: 'Evergreen Europe Limited',
      quote: statement,
      source_url: owner,
      snapshot_id: 'statement',
    },
    registry_evidence: { source_url: registry, snapshot_id: 'registry' },
  };
  const input = {
    source_url: uk,
    name: 'Evergreen Europe Limited',
    legal_name: 'Evergreen Europe Limited',
    registration,
    operation_id: 'regional-owner',
  };
  try {
    assert.ok(archive.acquisitionMatch(input).conflict);
    const proof = {
      record_id: 'us',
      website: us,
      archived_name: 'Evergreen Window Systems',
      parent: 'Evergreen Window Systems, Inc.',
      legal_name: input.legal_name,
      registration,
    };
    assert.ok(
      archive.acquisitionMatch({ ...input, regional_operator: { ...proof, website: uk } }).conflict,
    );
    const valid = { ...input, regional_operator: proof };
    assert.deepEqual(archive.acquisitionMatch(valid), {});
    const newRecord = await archive.write(
      'insert',
      { 公司名称: input.name, 企业官网: uk },
      null,
      'sample-regional',
      valid,
    );
    assert.deepEqual(archive.acquisitionMatch(input), { record_id: newRecord.record_id });
    assert.deepEqual(publicRegistration(registration), {
      jurisdiction: 'GB',
      number: '01234567',
      source_url: registry,
    });
  } finally {
    lib.close();
  }
});

test('registration display preserves leading zeros and hides address keys and unverifiable numbers', () => {
  const evidence = {
    quote: 'ABN 51 824 753 556',
    snapshot_id: 'abn',
    source_url: 'https://abr.business.gov.au/ABN/View?abn=51824753556',
  };
  assert.deepEqual(
    publicRegistration({ key: 'au-abn:51824753556', kind: 'identifier', evidence }),
    { jurisdiction: 'AU', number: '51824753556', source_url: evidence.source_url },
  );
  assert.equal(
    publicRegistration({ key: 'registered-office:abc', kind: 'registered_office', evidence }),
    null,
  );
  assert.equal(
    publicRegistration({ key: 'au-abn:51824753557', kind: 'identifier', evidence }),
    null,
  );
});
