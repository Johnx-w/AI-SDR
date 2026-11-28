import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { NativeAcquisition } from '../server/native-acquisition.mjs';
import { withApp } from './helpers/http.mjs';
import { OutreachMailboxes } from '../server/outreach-mailboxes.mjs';

const pine = { name: 'Pine Blinds LLC', url: 'https://pineblinds.example.org/' };
const elm = { name: 'Elm Shade Inc.', url: 'https://elmshade.example.org/en-us/' };
const fir = { name: 'Fir Screens LLC', url: 'https://firscreens.example.org/' };
const sites = [pine, elm, fir];
const evidenceText = ({ name }) =>
  name +
  ' imports and distributes made-to-measure roller blinds for building windows across the United States.';

function isolation(t, search) {
  const dir = mkdtempSync(join(tmpdir(), 'us-acquisition-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    WEB_SEARCH_PROVIDER: 'deepseek',
    WEB_SEARCH_API_KEY: 'fake',
    RESEARCH_MODEL_API_KEY: 'fake',
    BATCH_DB_PATH: join(dir, 'jobs.sqlite'),
    LEAD_LIBRARY_DB_PATH: join(dir, 'leads.sqlite'),
    CONNECTIONS_PATH: join(dir, 'absent.json'),
  };
  const calls = [],
    reads = [];
  env.OUTREACH_DB_PATH = join(dir, 'outreach.sqlite');
  env.OUTREACH_DATA_DIR = dir;
  let outbound = 0;
  t.mock.method(OutreachMailboxes.prototype, 'send', async () => {
    outbound++;
    throw Error('unexpected send');
  });
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    const provider = {
      'https://api.anysearch.com/v1/search': 'anysearch',
      'https://api.deepseek.com/v1/tools/search': 'deepseek',
    }[url];
    if (provider) {
      if (provider === 'anysearch') {
        assert.equal(new Headers(opts.headers).has('Authorization'), false);
        assert.equal(body.max_results, 10);
      }
      const call = { provider, query: body.query, id: opts.headers['X-Client-Request-Id'] };
      calls.push(call);
      const result = await search(call, calls);
      const status = result.status || 200;
      return Response.json(
        status === 200
          ? provider === 'anysearch'
            ? { code: 0, data: { results: result.items } }
            : { results: result.items, usage: { credits: 1 } }
          : { message: 'fixture quota' },
        { status, headers: { 'x-request-id': 'vendor-' + call.id } },
      );
    }
    if (url === 'https://api.deepseek.com/v1/tools/fetch') return new Response('', { status: 404 });
    assert.equal(url, 'https://api.deepseek.com/responses');
    const { pages, sources } = JSON.parse(body.input[1].content);
    let result;
    if (sources)
      result = { result: 'relevant', sources: sources.map((s) => s.i), reason: '官网经营证据' };
    else {
      const site = sites.find((s) => new URL(s.url).host === new URL(pages[0].source_url).host);
      assert.ok(site);
      const evidence = (value) => ({
        value,
        quote: evidenceText(site),
        source_url: pages[0].source_url,
      });
      result = {
        company_name: evidence(site.name),
        entity_type: evidence('business'),
        actual_country: evidence('United States'),
        customer_type: evidence('distributor'),
        admission_facts: [evidence('complete_supply')],
        products: [{ ...evidence('roller blinds'), window_use: 'window_covering' }],
      };
    }
    return Response.json({
      status: 'completed',
      output: [{ content: [{ type: 'output_text', text: JSON.stringify(result) }] }],
      usage: { input_tokens: 20, output_tokens: 7, total_tokens: 27 },
    });
  };
  const open = async (run) => {
    const nativeImpl = new NativeAcquisition({
      env,
      fetchImpl,
      readPage: async (url) => {
        reads.push(url.href);
        const site = sites.find((s) => new URL(s.url).host === url.host);
        return site ? { html: '<p>' + evidenceText(site) + '</p>' } : { html: '' };
      },
      readScraplingPage: async () => ({ status: 'unavailable' }),
    });
    await withApp({ env, nativeImpl, fetchImpl }, async (origin) =>
      run(origin + '/api/v1', nativeImpl),
    );
    assert.equal(outbound, 0);
  };
  return { calls, reads, open, env };
}
async function start(api, target, budget, key = 'regression', country = 'United States') {
  const res = await fetch(api + '/acquisition/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({
      country,
      product_scope: 'all',
      product: 'window coverings',
      query_mode: 'auto',
      acquisition_channel: 'web',
      target_count: target,
      ...(budget ? { research_budget: budget } : {}),
      auto_first_touch: false,
      auto_follow_up: false,
    }),
  });
  assert.equal(res.status, 202);
  return (await res.json()).id;
}
async function settled(api, id) {
  for (let i = 0; i < 300; i++) {
    const job = await (await fetch(api + '/acquisition/jobs/' + id)).json();
    if (!['running', 'queued', 'stopping'].includes(job.status)) return job;
    await delay(10);
  }
  assert.fail('isolated job did not finish');
}
const profile = (i, title, snippet) => ({
  url: 'https://profiles.example.org/company/' + i,
  title,
  snippet,
});

for (const country of ['Australia', 'New Zealand', 'worldwide']) {
  test(country + ' 仅获客匿名搜索，额度用尽后同词及后续词切换', async (t) => {
    const h = isolation(t, (_, calls) =>
      calls.length === 1 || calls.length === 3 ? { items: [] } : { status: 402 },
    );
    await h.open(async (api) => {
      const job = await settled(api, await start(api, 100, undefined, 'anonymous', country));
      assert.deepEqual(
        h.calls.map((call) => call.provider),
        ['anysearch', 'anysearch', 'deepseek', 'deepseek'],
      );
      assert.equal(h.calls[1].query.slice(0, 128), h.calls[2].query);
      assert.equal(job.reason, 'search_quota_exhausted');
      assert.equal(job.remainingTarget, 100);
    });
  });
}

test('仅获客任务从两个明确官网独立取证，法律主体和冲突网址留待核实', async (t) => {
  const raw = [
    profile('fir', 'Fir Screens LLC', "Fir Screens Inc.'s official website is " + fir.url),
    profile(
      'oak',
      'Oak Blinds',
      "Oak Blinds's official website is " +
        fir.url +
        '\nCorrection: the official site is https://other.example.org',
    ),
    profile(
      'pine',
      'Pine Blinds LLC - Import Records | Supplier Directory',
      "Pine Blinds LLC's official website is " + pine.url,
    ),
    profile('elm/231', 'Elm Shade Inc.', "Elm Shade Inc.'s official website is " + elm.url),
  ];
  const h = isolation(t, () => ({ items: raw }));
  await h.open(async (api) => {
    const id = await start(api, 2, raw.length);
    const job = await settled(api, id);
    assert.deepEqual(
      job.rows
        .filter((r) => r.result === 'review')
        .map((r) => r.source_url)
        .sort(),
      raw
        .slice(0, 2)
        .map((r) => r.url)
        .sort(),
    );
    assert.equal(job.inserted, 2);
    assert.deepEqual(
      job.rows.filter((r) => r.inserted_new).map((r) => [r.source_url, r.discovery_profile_url]),
      [
        [pine.url, raw[2].url],
        [elm.url, raw[3].url],
      ],
    );
    assert.ok(!h.reads.some((u) => u.startsWith(fir.url) || u.includes('profiles.example.org')));
    const { leads } = await (await fetch(api + '/leads/real/list')).json();
    assert.deepEqual(leads.map((l) => l.name).sort(), [elm.name, pine.name].sort());
    for (const l of leads) {
      const { lead } = await (await fetch(api + '/leads/real/' + l.id)).json();
      assert.equal(lead.market, 'United States');
      assert.ok(
        lead.facts.some(
          (f) =>
            f.field === 'company_name' &&
            f.snapshot_id &&
            new URL(f.source_url).host === new URL(l.website).host,
        ),
      );
    }
    assert.equal(
      job.searchStats[0].paid_requests[0].upstream_request_id,
      'vendor-' + h.calls[0].id,
    );
    t.diagnostic(
      JSON.stringify({
        inserted: job.inserted,
        review: job.review,
        leads: leads.map((l) => l.name),
        outbound: 0,
      }),
    );
  });
});

test('档案指向名称不同的官网时保留官网核验记录并等待人工处理', async (t) => {
  const raw = profile(
    'fir',
    'Fir Screens Inc.',
    "Fir Screens Inc.'s official website is " + fir.url,
  );
  const h = isolation(t, () => ({ items: [raw] }));
  await h.open(async (api) => {
    const job = await settled(api, await start(api, 1, 1));
    assert.equal(job.inserted, 0);
    assert.equal(job.rows[0].result, 'review');
    assert.ok(h.reads.includes(fir.url));
    assert.deepEqual((await (await fetch(api + '/leads/real/list')).json()).leads, []);
  });
});

const direct = ({ name, url }) => ({ title: name, url });

test('无官网声明的外部发布者介绍页留待核实，企业自己的介绍页仍可独立取证', async (t) => {
  const claim = {
    ...direct(fir),
    url: 'https://firscreens.example.org/company/fir',
    title: 'Fir Screens LLC - Company Profile | Business Index',
    snippet: evidenceText(fir),
  };
  const own = {
    ...direct(pine),
    url: 'https://pineblinds.example.org/company/pine',
    title: 'Pine Blinds LLC - Company Profile',
  };
  const other = {
    url: 'https://elmshade.example.org/company/elm',
    title: 'Company Profile | Elm Shade Inc.',
  };
  const h = isolation(t, () => ({ items: [claim, own, other] }));
  await h.open(async (api) => {
    const job = await settled(api, await start(api, 2, 3));
    assert.deepEqual(
      job.rows.map((x) => [x.source_url, x.result]),
      [
        [claim.url, 'review'],
        [own.url, 'inserted'],
        [other.url, 'inserted'],
      ],
    );
    const { leads } = await (await fetch(api + '/leads/real/list')).json();
    assert.deepEqual(leads.map((l) => l.name).sort(), [pine.name, elm.name].sort());
    assert.ok(!h.reads.includes(claim.url));
  });
});

test('有歧义的电商平台来源计入过滤', async (t) => {
  const h = isolation(t, () => ({
    items: [
      {
        ...profile('ash', 'Ash LLC', "Ash Inc.'s official website is " + fir.url),
        url: 'https://mydeal.com.au/company/ash',
      },
      direct(pine),
    ],
  }));
  await h.open(async (api) => {
    const job = await settled(api, await start(api, 1, 1));
    assert.equal(job.searchStats[0].filtered, 1);
    assert.equal(job.researched, 1);
    assert.equal(job.inserted, 1);
  });
});

test('已保存 402 而尚未派发回退时重启，从原查询派发一次 DeepSeek', async (t) => {
  const h = isolation(t, (call, calls) =>
    calls.length === 1 ? { status: 402 } : { items: [direct(pine)] },
  );
  const saved = h.env.BATCH_DB_PATH + '.checkpoint';
  let jobId;
  await h.open(async (api, native) => {
    const save = native.store.save.bind(native.store);
    native.store.save = (op) => {
      const result = save(op);
      if (
        Object.values(op.paid_requests || {}).some(
          (r) => r.provider === 'anysearch' && r.status === 'failed' && r.http_status === 402,
        )
      ) {
        // Snapshot the durable transaction at the exact cut, before fallback dispatch.
        const db = new DatabaseSync(h.env.BATCH_DB_PATH);
        try {
          db.prepare('VACUUM INTO ?').run(saved);
        } finally {
          db.close();
        }
        throw Error('simulated process exit');
      }
      return result;
    };
    jobId = await start(api, 1, 1);
    await settled(api, jobId);
    assert.equal(h.calls.length, 1);
  });
  h.env.BATCH_DB_PATH = saved;
  await h.open(async (api) => {
    const url = api + '/acquisition/jobs/' + jobId;
    // Startup automatically resumes interrupted jobs. A manual resume races that worker.
    let job;
    for (let i = 0; i < 300; i++) {
      job = await (await fetch(url)).json();
      if (['completed', 'partial', 'failed'].includes(job.status)) break;
      await delay(10);
    }
    assert.equal(job.inserted, 1);
    assert.deepEqual(
      h.calls.map((c) => c.provider),
      ['anysearch', 'deepseek'],
    );
    assert.equal(h.calls[0].query, h.calls[1].query);
    assert.deepEqual(
      job.searchStats[0].paid_requests.map((r) => r.id),
      h.calls.map((c) => c.id),
    );
    assert.equal((await (await fetch(api + '/leads/real/list')).json()).leads[0].name, pine.name);
  });
});

test('错误档案归属和同网址的直接官网命中分别核验', async (t) => {
  const claim = profile(
    'fir',
    'Fir Screens Inc.',
    "Fir Screens Inc.'s official website is " + fir.url,
  );
  const h = isolation(t, (_, calls) => ({
    items:
      calls.length === 1
        ? [claim, direct(fir)]
        : [profile('birch', 'Birch LLC', "Birch Inc.'s official website is " + elm.url)],
  }));
  await h.open(async (api) => {
    const job = await settled(api, await start(api, 1, 2));
    assert.equal(job.inserted, 1);
    assert.deepEqual(
      job.rows.map((x) => x.result),
      ['review', 'inserted'],
    );
    assert.equal(h.calls.length, 1);
    assert.equal((await (await fetch(api + '/leads/real/list')).json()).leads[0].name, fir.name);
  });
});
const post = (url, body = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

test('百家仅获客任务跨批次、暂停重启沿用回退，双路额度耗尽后逐主体读回缺口', async (t) => {
  const startTime = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: startTime });
  const arrived = Promise.withResolvers(),
    release = Promise.withResolvers();
  const h = isolation(t, async (call, calls) => {
    switch (calls.length) {
      case 1:
        return { items: [direct(pine)] };
      case 2:
        return { status: 402 };
      case 3:
        arrived.resolve();
        await release.promise;
        return { items: [direct(pine), direct(elm), direct(fir)] };
      case 4:
        return { status: 402 };
      case 5:
        return {
          items: [profile('maple', 'Maple LLC', "Maple Inc.'s official website is " + fir.url)],
        };
      default:
        assert.fail('extra search');
    }
  });
  let id, revision;
  await h.open(async (api) => {
    id = await start(api, 100);
    await arrived.promise;
    const url = api + '/acquisition/jobs/' + id;
    t.mock.timers.setTime(startTime + 6 * 60 * 60 * 1000 + 1);
    try {
      const response = await post(url + '/pause');
      assert.equal(response.status, 200);
      revision = (await response.json()).sourceControlRevision;
    } finally {
      release.resolve();
    }
    const job = await settled(api, id);
    assert.equal(job.status, 'paused');
    assert.equal(job.manualPaused, true);
    assert.equal(job.inserted, 1);
    // Wait for the in-flight query to save the supplier receipts before shutdown.
    for (let i = 0; i < 200; i++) {
      const state = await (await fetch(url)).json();
      if (state.searchStats.at(-1).paid_requests?.length === 2) return;
      await delay(10);
    }
    assert.fail('missing fallback receipts');
  });
  await h.open(async (api) => {
    const url = api + '/acquisition/jobs/' + id;
    assert.equal((await post(url + '/resume', { sourceControlRevision: revision })).status, 200);
    const job = await settled(api, id);
    assert.deepEqual(
      [job.status, job.reason, job.target, job.inserted, job.remainingTarget, job.queued],
      ['partial', 'search_quota_exhausted', 100, 3, 97, 0],
    );
    assert.ok(job.batch.number >= 2);
    assert.deepEqual(
      h.calls.map((c) => c.provider),
      ['anysearch', 'anysearch', 'deepseek', 'deepseek'],
    );
    assert.equal(h.calls[1].query, h.calls[2].query);
    assert.notEqual(h.calls[2].query, h.calls[3].query);
    const ledger = job.searchStats.flatMap((s) => s.paid_requests);
    assert.deepEqual(
      ledger.map((r) => [r.id, r.upstream_request_id, r.http_status]),
      h.calls.map((c, i) => [c.id, 'vendor-' + c.id, [200, 402, 200, 402][i]]),
    );
    assert.equal(new Set(ledger.map((r) => r.id)).size, 4);
    assert.ok(job.searchStats.some((s) => s.duplicates > 0));
    const { leads } = await (await fetch(api + '/leads/real/list')).json();
    const ids = job.rows.filter((row) => row.inserted_new).map((row) => row.record_id);
    assert.deepEqual(ids.sort(), leads.map((l) => l.id).sort());
    assert.deepEqual(
      leads.map((l) => [l.name, l.website]).sort(),
      sites.map((s) => [s.name, s.url]).sort(),
    );
    for (const s of sites) {
      const record = leads.find((l) => l.website === s.url);
      const { lead } = await (await fetch(api + '/leads/real/' + record.id)).json();
      assert.equal(lead.market, 'United States');
      assert.ok(
        lead.facts.some(
          (f) =>
            f.field === 'company_name' &&
            f.value === s.name &&
            f.source_url === s.url &&
            f.quote === evidenceText(s) &&
            f.snapshot_id,
        ),
      );
    }
    assert.equal(job.input.auto_first_touch, false);
    assert.equal(job.input.auto_follow_up, false);
    t.diagnostic(
      JSON.stringify({
        target: job.target,
        batches: job.batch.number,
        inserted: job.inserted,
        remaining: job.remainingTarget,
        duplicates: job.searchStats.reduce((a, s) => a + s.duplicates, 0),
        requests: ledger.map(({ provider, http_status }) => [provider, http_status]),
        unique: ids.length,
        outbound: 0,
      }),
    );
    // A fresh round starts with its own primary supplier, even in the same store.
    const nextId = await start(api, 1, 1, 'new-round');
    await settled(api, nextId);
    assert.equal(h.calls.length, 5);
    assert.equal(h.calls[4].provider, 'anysearch');
  });
});

test('同词回退应答丢失后仅凭原编号对账并处理返回候选', async (t) => {
  const h = isolation(t, (call, calls) => {
    if (calls.length === 1 || calls.length === 3) return { status: 402 };
    if (calls.length === 2) throw Error('response lost');
    assert.fail('uncertain paid request was resent');
  });
  let id;
  await h.open(async (api) => {
    id = await start(api, 100);
    const job = await settled(api, id);
    assert.equal(job.reason, 'paid_uncertain');
    assert.equal(job.inserted, 0);
    assert.deepEqual(
      h.calls.map((c) => c.provider),
      ['anysearch', 'deepseek', 'deepseek'],
    );
  });
  await h.open(async (api, native) => {
    const url = api + '/acquisition/jobs/' + id;
    assert.equal((await post(url + '/resume')).status, 409);
    const lookups = [];
    native.providers.web.reconcile = async ({ id }) => {
      lookups.push(id);
      return {
        status: 'completed',
        http_status: 200,
        upstream_request_id: 'restored-receipt',
        response: { results: [direct(elm)], usage: { credits: 1 } },
      };
    };
    assert.equal((await post(url + '/resume')).status, 200);
    const job = await settled(api, id);
    assert.deepEqual(
      [job.reason, job.inserted, job.remainingTarget],
      ['search_quota_exhausted', 1, 99],
    );
    assert.deepEqual(lookups, [h.calls[1].id]);
    assert.equal(h.calls.length, 3);
    const receipt = job.searchStats[0].paid_requests[1];
    assert.deepEqual(
      [receipt.status, receipt.http_status, receipt.upstream_request_id, receipt.usage],
      ['completed', 200, 'restored-receipt', { credits: 1 }],
    );
    assert.equal((await (await fetch(api + '/leads/real/list')).json()).leads[0].name, elm.name);
  });
});

test('原 AnySearch 请求迟到的 402 对账回执不再向已耗尽的 DeepSeek 派单', async (t) => {
  const h = isolation(t, (_, calls) => {
    if (calls.length === 1) throw Error('response lost');
    return { status: 402 };
  });
  await h.open(async (api, native) => {
    const id = await start(api, 100);
    const job = await settled(api, id);
    assert.equal(job.reason, 'paid_uncertain');
    native.providers.anySearch.reconcile = async ({ id }) => {
      assert.equal(id, h.calls[0].id);
      return { status: 'failed', http_status: 402, upstream_request_id: 'delayed-receipt' };
    };
    assert.equal((await post(api + '/acquisition/jobs/' + id + '/resume')).status, 200);
    const done = await settled(api, id);
    assert.equal(done.reason, 'search_quota_exhausted');
    const [receipt] = done.searchStats[0].paid_requests;
    assert.deepEqual([receipt.http_status, receipt.upstream_request_id], [402, 'delayed-receipt']);
    assert.equal(h.calls.length, 3);
  });
});
