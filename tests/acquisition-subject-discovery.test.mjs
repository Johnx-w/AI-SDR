import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveSubjectCandidate,
  selectSubjectCandidates,
} from '../server/acquisition-subject-discovery.mjs';
import { verificationUrlKey } from '../server/acquisition-subject.mjs';

const direct = 'https://brand.example.net/au/catalog';
const profile = 'https://supplier-list.example.org/company/coast';
const claim = 'https://coast-window.example.com.au/';
const classify = (address) =>
  address === profile
    ? { url: null, profileUrl: new URL(address), reason: '第三方供应商档案' }
    : { url: new URL(address) };

test('collapse repeated observations without collapsing profiles, direct hits, and regional operators', () => {
  const regional = 'https://brand.example.net/us/catalog';
  const prior = 'https://previous.example.net/';
  const result = selectSubjectCandidates(
    [
      { url: prior, title: 'Known' },
      { url: direct, title: 'Brand Australia' },
      { url: direct + '/', title: 'Same result again' },
      { url: regional, title: 'Brand United States' },
      { url: claim, title: 'Coast Window Company' },
      { url: profile, title: 'Coast Window Company | Supplier Directory' },
    ],
    {
      seen: [verificationUrlKey(prior)],
      classifySource: classify,
      profileWebsite: (row) =>
        row.url === profile
          ? { profile: new URL(profile), name: 'Coast Window Company', site: new URL(claim) }
          : null,
    },
  );
  assert.equal(result.skipped_existing_count, 1);
  assert.deepEqual(
    result.candidates.map((row) => row.source_url),
    [direct, regional, claim, claim],
  );
  assert.equal(result.candidates[2].discovery_profile_url, undefined);
  assert.equal(result.candidates[3].discovery_profile_url, profile);
  assert.equal(result.candidates[3].discovery_profile_name, 'Coast Window Company');
});

test('a candidate excluded by website rules retains the directory observation', () => {
  const result = selectSubjectCandidates([{ url: profile, title: 'Coast Window Company' }], {
    classifySource: classify,
    profileWebsite: () => ({
      profile: new URL(profile),
      name: 'Coast Window Company',
      site: new URL(claim),
    }),
    retainWebsite: () => false,
  });
  assert.equal(result.candidates[0].source_url, profile);
  assert.equal(result.candidates[0].third_party_profile_url, profile);
  assert.equal(result.candidates[0].discovery_profile_name, 'Coast Window Company');
});

test('a profile-looking URL cannot reopen a source blocked by discovery policy', () => {
  const address = 'https://marketplace.example.org/company/coast';
  const result = selectSubjectCandidates([{ url: address, title: 'Coast Window Company' }], {
    classifySource: () => ({ url: null, reason: '第三方平台或目录' }),
    profileWebsite: () => ({ profile: new URL(address), name: 'Coast Window Company' }),
  });
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.filtered_sources, [{ url: address, reason: '第三方平台或目录' }]);
});

test('a strict external website claim preserves the listing without treating it as the website', () => {
  const result = selectSubjectCandidates([{ url: profile, title: 'Coast Window Company' }], {
    classifySource: () => ({ url: null, reason: '第三方平台或目录' }),
    profileWebsite: () => ({
      profile: new URL(profile),
      name: 'Coast Window Company',
      site: new URL(claim),
    }),
  });
  assert.equal(result.candidates[0].source_url, claim);
  assert.equal(result.candidates[0].discovery_profile_url, profile);
  assert.equal(result.candidates[0].discovery_profile_name, 'Coast Window Company');
  assert.equal(result.candidates[0].third_party_profile_url, undefined);
});

test('resolve independent website candidates across both operating markets', async () => {
  const key = 'Company Directory';
  const queryCount = [];
  for (const [country, name, own, source] of [
    ['Australia', 'Coast Window Company', claim, profile],
    [
      'United States',
      'Sierras Covering Company',
      'https://sierras.example.com/',
      'https://supplier-list.example.org/company/sierras',
    ],
  ]) {
    const result = await resolveSubjectCandidate(
      {
        source_url: source,
        discovery_profile_url: source,
        discovery_profile_name: name,
        discovery_profile_title: name + ' | ' + key,
        third_party_profile_url: source,
      },
      {
        country,
        search: async (query) => {
          queryCount.push(query);
          return {
            results: [
              { url: source, title: name },
              { url: own, title: 'Home | ' + name },
              { url: own + 'products/', title: name + ' | Products' },
              { url: 'https://unrelated.example.net/', title: 'Unrelated | Portal', content: name },
              { url: 'https://excluded.example.org/', title: name },
            ],
          };
        },
        qualify: (url) => !url.includes('excluded.example.org'),
      },
    );
    assert.equal(result.status, 'website_candidate');
    assert.equal(result.item.source_url, own);
    assert.equal(result.item.source_title, name);
    assert.equal(result.item.discovery_profile_url, source);
    assert.equal(result.item.discovery_profile_name, name);
    assert.equal(result.item.discovery_profile_title, name + ' | ' + key);
    assert.equal(result.item.third_party_profile_url, undefined);
  }
  assert.deepEqual(queryCount, [
    '"Coast Window Company" Australia official website',
    '"Sierras Covering Company" United States official website',
  ]);
});

test('keep competing independent claims unresolved and retain the original profile', async () => {
  const item = {
    source_url: profile,
    third_party_profile_url: profile,
    discovery_profile_name: 'Bay Blinds Company',
  };
  const result = await resolveSubjectCandidate(item, {
    country: 'Australia',
    search: async () => ({
      results: [
        { url: 'https://bay-blinds.example.com/', title: 'Bay Blinds Company' },
        { url: 'https://bay-blinds.example.net/', title: 'Bay Blinds Company' },
      ],
    }),
    qualify: () => true,
  });
  assert.deepEqual(result, { status: 'unresolved', item, reason: 'competing_websites' });
});

test('approved directory entries retain their attribution with a suggested website', async () => {
  const item = { directory_id: 'approved-au', directory_name: 'Coast Window Company' };
  const result = await resolveSubjectCandidate(item, {
    country: 'Australia',
    search: async () => ({ results: [{ url: claim, title: 'Coast Window Company' }] }),
    qualify: () => true,
  });
  assert.equal(result.status, 'website_candidate');
  assert.equal(result.item.directory_id, item.directory_id);
  assert.equal(result.item.directory_name, item.directory_name);
  assert.equal(result.item.source_url, claim);
  assert.equal(result.item.discovery_profile_url, undefined);
});

test('available approved directory sites and unnamed sources need no extra lookup', async () => {
  const options = {
    country: 'Australia',
    search: () => assert.fail('Unexpected lookup'),
    qualify: () => true,
  };
  const known = {
    directory_id: 'approved-au',
    directory_name: 'Coast Window Company',
    source_url: claim,
  };
  const unnamed = { source_url: profile, third_party_profile_url: profile };
  assert.deepEqual(await resolveSubjectCandidate(known, options), {
    status: 'direct',
    item: known,
  });
  assert.deepEqual(await resolveSubjectCandidate(unnamed, options), {
    status: 'unresolved',
    item: unnamed,
    reason: 'missing_subject_name',
  });
});
