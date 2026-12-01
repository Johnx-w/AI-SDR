import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { withApp } from './helpers/http.mjs';
import { BatchJobs } from '../server/batch-jobs.mjs';
import { acquisitionIdentityVersion } from '../server/acquisition-subject.mjs';
import { savePlatformFilters } from '../server/acquisition-platforms.mjs';

const route = '/api/v1/acquisition/platform-filters';
const put = (url, body) =>
  fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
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
      (await put(url, { ...input, blockedDomains: ['https://example.org/path'] })).status,
      400,
    );
    const result = await put(url, {
      ...input,
      blockedDomains: ['WWW.Example.ORG.', 'example.org'],
    });
    assert.equal(result.status, 200);
    saved = await result.json();
    assert.deepEqual(saved.blockedDomains, ['example.org']);
    assert.deepEqual(saved.disabledPostPlatforms, ['x']);
    assert.equal((await put(url, { ...input, blockedDomains: [] })).status, 409);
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
      blockedDomains: ['first.example.org'],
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
      blockedDomains: ['second.example.org'],
      disabledPostPlatforms: ['x'],
    });
    await jobs.work(prior.id);
    assert.ok(snapshots.length);
    assert.ok(snapshots.every((rule) => rule.blockedDomains[0] === 'first.example.org'));
    const latest = jobs.create({ ...task, country: 'Canada' }, 'after-settings-change');
    assert.deepEqual(latest.platformFilters, {
      blockedDomains: ['second.example.org'],
      disabledPostPlatforms: ['x'],
    });
    assert.ok(latest.queryPlan.some(({ query }) => query.startsWith('site:facebook.com')));
    assert.ok(latest.queryPlan.every(({ query }) => !query.startsWith('site:x.com')));
  } finally {
    await jobs.close();
  }
});
