import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { withApp } from './helpers/http.mjs';
import { BatchJobs } from '../server/batch-jobs.mjs';
import { acquisitionIdentityVersion } from '../server/acquisition-subject.mjs';
import {
  configuredPlatformMatch,
  readPlatformFilters,
  savePlatformFilters,
} from '../server/acquisition-platforms.mjs';

const route = '/api/v1/acquisition/platform-filters';
const put = (url, body) =>
  fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const rule = (domain, options = {}) => ({
  domain,
  scope: 'all',
  subdomains: true,
  active: true,
  ...options,
});

test('平台设置仅使用本地 SQLite，拒绝无效域名及过期写入，服务重启后可读回', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'platform-filters-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let externalCalls = 0;
  const options = {
    env: { BATCH_DB_PATH: join(dir, 'jobs.sqlite') },
    fetchImpl: async () => {
      externalCalls++;
      throw new Error('外部服务不可访问');
    },
  };
  let saved;
  await withApp(options, async (base) => {
    const url = base + route;
    const original = await (await fetch(url)).json();
    assert.equal(original.revision, 0);
    assert.deepEqual(
      original.postPlatforms.map(({ id }) => id),
      ['instagram', 'facebook', 'linkedin', 'x'],
    );
    assert.ok(original.websiteDomains.includes('mydeal.com.au'));
    assert.ok(original.websiteLabels.includes('houzz'));
    const input = { revision: original.revision, disabledPostPlatforms: ['x'] };
    assert.equal(
      (await put(url, { ...input, domainRules: [rule('https://example.org/path')] })).status,
      400,
    );
    const result = await put(url, {
      ...input,
      domainRules: [
        rule('WWW.Example.ORG.', { scope: 'website', subdomains: false }),
        rule('other.example.org', { active: false }),
      ],
    });
    assert.equal(result.status, 200);
    saved = await result.json();
    assert.deepEqual(saved.domainRules, [
      rule('example.org', { scope: 'website', subdomains: false }),
      rule('other.example.org', { active: false }),
    ]);
    assert.deepEqual(saved.disabledPostPlatforms, ['x']);
    assert.equal((await put(url, { ...input, domainRules: [] })).status, 409);
    const preview = async (
      link,
      domainRules = saved.domainRules,
      disabledPostPlatforms = saved.disabledPostPlatforms,
    ) => {
      const result = await fetch(url + '/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link, domainRules, disabledPostPlatforms }),
      });
      assert.equal(result.status, 200);
      const value = await result.json();
      return [value.discovery.allowed, value.website.allowed];
    };
    assert.deepEqual(await preview('https://example.org/products'), [true, false]);
    assert.deepEqual(await preview('https://store.example.org/products'), [true, true]);
    assert.deepEqual(await preview('https://other.example.org/products'), [true, true]);
    const facebook = 'https://www.facebook.com/shop/posts/1001';
    const linkedIn = 'https://www.linkedin.com/company/coast-blinds';
    assert.deepEqual(await preview(facebook), [true, false]);
    assert.deepEqual(await preview(facebook, [], ['facebook']), [false, false]);
    assert.deepEqual(await preview(linkedIn, [rule('linkedin.com', { scope: 'website' })]), [
      true,
      false,
    ]);
    assert.deepEqual(await preview(linkedIn, [rule('linkedin.com')]), [false, false]);
    assert.deepEqual(await (await fetch(url)).json(), saved);
  });
  await withApp(options, async (base) => {
    assert.deepEqual(await (await fetch(base + route)).json(), saved);
  });
  assert.equal(externalCalls, 0);
});

test('平台设置变更只影响新轮次，原轮次继续使用创建时的域名规则', async () => {
  const snapshots = [];
  const jobs = new BatchJobs({
    schedule: false,
    identityVersion: acquisitionIdentityVersion,
    discover: async (_input, _search, _seen, { platformFilters }) => {
      snapshots.push(platformFilters);
      return { candidates: [] };
    },
  });
  try {
    const initial = savePlatformFilters(jobs.db, {
      revision: 0,
      domainRules: [rule('first.example.org')],
      disabledPostPlatforms: ['facebook'],
    });
    const task = {
      country: 'Australia',
      product: 'roller blinds',
      query_mode: 'auto',
      target_count: 1,
    };
    const prior = jobs.create(task, 'before-settings-change');
    savePlatformFilters(jobs.db, {
      revision: initial.revision,
      domainRules: [rule('second.example.org', { scope: 'website', subdomains: false })],
      disabledPostPlatforms: ['x'],
    });
    await jobs.work(prior.id);
    assert.ok(snapshots.length);
    assert.ok(snapshots.every(({ domainRules }) => domainRules[0].domain === 'first.example.org'));
    const latest = jobs.create({ ...task, country: 'Canada' }, 'after-settings-change');
    assert.deepEqual(latest.platformFilters, {
      domainRules: [rule('second.example.org', { scope: 'website', subdomains: false })],
      disabledPostPlatforms: ['x'],
    });
    assert.ok(latest.queryPlan.some(({ query }) => query.startsWith('site:facebook.com')));
    assert.ok(latest.queryPlan.every(({ query }) => !query.startsWith('site:x.com')));
  } finally {
    await jobs.close();
  }
});

test('旧域名列表和已运行轮次的旧快照继续按域名及子域名排除', async () => {
  const jobs = new BatchJobs({ schedule: false });
  try {
    const legacy = { blockedDomains: ['first.example.org'], disabledPostPlatforms: ['x'] };
    jobs.db
      .prepare('UPDATE acquisition_platform_filters SET data=? WHERE id=1')
      .run(JSON.stringify(legacy));
    assert.deepEqual(readPlatformFilters(jobs.db).domainRules, [rule('first.example.org')]);
    assert.deepEqual(configuredPlatformMatch('https://shop.first.example.org', legacy), {
      domain: 'first.example.org',
    });
    assert.equal(configuredPlatformMatch('https://second.example.org', legacy), null);
    assert.ok(configuredPlatformMatch('https://twitter.com/vendor/status/1', legacy)?.platform);
  } finally {
    await jobs.close();
  }
});
