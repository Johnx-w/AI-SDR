import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { NativeAcquisition } from '../server/native-acquisition.mjs';
import { withApp } from './helpers/http.mjs';

const markets = [
  ['Australia', 'wsaa', 'Harbour', 'Coast'],
  ['United Kingdom', 'bbsa', 'North', 'Moor'],
  ['Canada', null, 'Lake', 'Pine'],
];
const expectedWebsites = {
  Australia: ['https://harbour.example.org/', 'https://coast.example.org/'],
  'United Kingdom': ['https://north.example.org/', 'https://moor.example.org/'],
  Canada: ['https://lake.example.org/', 'https://pine.example.org/'],
};
const sites = markets.flatMap(([country, id, ...names]) =>
  [...names, 'Travel ' + names[0]].map((name, index) => ({
    country,
    id,
    name: name + ' Limited',
    website: 'https://' + name.toLowerCase().replaceAll(' ', '-') + '.example.org/',
    quote:
      index < 2
        ? 'We supply custom roller blinds for residential windows and commercial buildings.'
        : 'We organise guided walking tours.',
    qualified: index < 2,
  })),
);
const sources = markets
  .filter(([, id]) => id)
  .map(([country, id]) => ({
    country,
    id,
    enabled: true,
    permission: 'approved',
    permission_reference: 'synthetic dataset created for this test',
    roles: ['retailer', 'retail_manufacturer'],
    products: ['roller blinds'],
    budget: 10,
    entries: sites
      .filter((s) => s.country === country)
      .reverse()
      .map((s) => ({ name: s.name, website: s.website, role: 'retailer', private: 'discard me' })),
  }));

async function run(
  t,
  country,
  configured = sources,
  {
    scheduled = false,
    target = 2,
    keywordSites = sites,
    product = 'roller blinds',
    pageset = sites,
    baselineSite,
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'approved-directory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = join(dir, 'sources.json');
  writeFileSync(manifest, JSON.stringify({ sources: configured }));
  const env = {
    TAVILY_API_KEY: 'test',
    DEEPSEEK_API_KEY: 'test',
    DEEPSEEK_MODEL: 'fixture',
    ACQUISITION_DIRECTORY_FILE: manifest,
    BATCH_DB_PATH: join(dir, 'jobs.sqlite'),
    LEAD_LIBRARY_DB_PATH: join(dir, 'leads.sqlite'),
  };
  const queries = [],
    calls = [];
  let seeding = Boolean(baselineSite);
  const fetchImpl = async (url, options) => {
    calls.push(url);
    if (url.endsWith('/search')) {
      const { query } = JSON.parse(options.body);
      queries.push(query);
      return Response.json({
        results: (seeding ? [baselineSite] : keywordSites)
          .filter((s) => query.includes(s.country))
          .map((s) => ({ url: s.website, title: s.name })),
        usage: { credits: 1 },
      });
    }
    if (url.endsWith('/extract')) return Response.json({ results: [] });
    assert.equal(url, 'https://api.deepseek.com/responses');
    const { pages, sources: proof } = JSON.parse(JSON.parse(options.body).input[1].content);
    let data;
    if (proof) data = { result: 'relevant', sources: proof.map((x) => x.i), reason: '官网原文' };
    else {
      const s = pageset.find((s) => s.website === pages[0].source_url);
      const identity = s.name + ' is a company based in ' + s.country + '.';
      const fact = (value, quote) => ({ value, quote, source_url: s.website });
      data = {
        company_name: fact(s.name, identity),
        entity_type: fact('business', identity),
        actual_country: fact(s.country, identity),
        products: s.qualified
          ? [{ ...fact('roller blinds', s.quote), window_use: 'window_covering' }]
          : [],
        admission_facts: s.qualified ? [fact('complete_supply', s.quote)] : [],
        ...(s.manufactures
          ? {
              manufactured_products: [
                { ...fact('roller blinds', s.quote), window_use: 'window_covering' },
              ],
            }
          : {}),
      };
    }
    return Response.json({
      status: 'completed',
      output: [{ content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
    });
  };
  const nativeImpl = new NativeAcquisition({
    env,
    fetchImpl,
    readPage: async ({ href }) => {
      const s = pageset.find((s) => s.website === href);
      return {
        html: s
          ? '<p>' + s.name + ' is a company based in ' + s.country + '.</p><p>' + s.quote + '</p>'
          : '',
      };
    },
    readScraplingPage: async () => ({ status: 'empty' }),
  });
  let outbound = 0;
  return await withApp(
    {
      env,
      fetchImpl,
      nativeImpl,
      outreachServiceFactory: () => {
        outbound++;
        throw Error('仅获客不得启动发送');
      },
    },
    async (origin) => {
      const api = origin + '/api/v1';
      const body = {
        country,
        product,
        query_mode: 'auto',
        target_count: target,
        auto_first_touch: false,
      };
      const post = async (path, body, key = 'directory-isolation') => {
        const res = await fetch(api + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': key },
          body: JSON.stringify(body),
        });
        const value = await res.json();
        assert.ok(res.ok, JSON.stringify(value));
        return value;
      };
      const readJob = async (id) => {
        for (let i = 0; i < 550; i++) {
          const job = await (await fetch(api + '/acquisition/jobs/' + id)).json();
          if (job.status !== 'running') return job;
          await delay(10);
        }
        throw Error('隔离任务未结束');
      };
      if (seeding) {
        const prior = await post(
          '/acquisition/jobs',
          { ...body, product: 'blinds', target_count: 1 },
          'initial-library',
        );
        assert.equal((await readJob(prior.id)).inserted, 1);
        const initial = (await (await fetch(api + '/leads/real/list')).json()).leads;
        assert.deepEqual(
          initial.map((l) => l.website),
          [baselineSite.website],
        );
        seeding = false;
      }
      let id;
      if (scheduled) {
        const plan = await post('/acquisition/schedules', {
          name: 'Approved directory',
          input: body,
          timing: {
            repeat: 'once',
            startDate: '2030-01-01',
            times: ['09:00'],
            timezone: 'Asia/Shanghai',
          },
        });
        t.mock.timers.tick(15000);
        id = (await (await fetch(api + '/acquisition/schedules')).json()).schedules.find(
          (p) => p.id === plan.id,
        ).lastJobId;
      } else ({ id } = await post('/acquisition/jobs', body));
      const job = await readJob(id);
      const leads = (await (await fetch(api + '/leads/real/list')).json()).leads;
      const details = await Promise.all(
        leads.map(async (l) => (await (await fetch(api + '/leads/real/' + l.id)).json()).lead),
      );
      assert.equal(outbound, 0);
      return { job, leads, details, queries, calls };
    },
  );
}

for (const [country, id] of markets.slice(0, 2))
  test(country + ' 仅使用本国获准名录，独立官网核实后写入并读回', async (t) => {
    const { job, leads, details, queries } = await run(t, country);
    assert.equal(job.inserted, 2);
    assert.deepEqual(queries, []);
    assert.deepEqual(leads.map((l) => l.website).sort(), expectedWebsites[country].toSorted());
    assert.equal(
      job.rows.filter((r) => r.result === 'review' || r.result === 'rejected').length,
      1,
    );
    assert.deepEqual(
      job.searchStats.map((m) => m.directory_id),
      [id],
    );
    assert.ok(
      details.every((l) => l.acquisitionSources.some((source) => source.directory_id === id)),
    );
    assert.ok(!JSON.stringify(job).includes('discard me'));
  });

test('待授权、目录故障、名额耗尽和无配置市场各自回退关键词', async (t) => {
  for (const [country, config, expected] of [
    ['Australia', [{ ...sources[0], permission: 'pending' }], 'absent'],
    ['United Kingdom', [{ ...sources[1], entries: null }], 'failed'],
    ['Australia', [{ ...sources[0], budget: 1 }], 'completed'],
    ['Canada', sources, 'absent'],
  ]) {
    const { job, leads, queries } = await run(t, country, config);
    assert.deepEqual(leads.map((l) => l.website).sort(), expectedWebsites[country].toSorted());
    assert.ok(queries.length > 0 && queries.every((q) => q.includes(country)));
    const directory = job.searchStats.find((m) => m.directory_id);
    assert.equal(directory?.status || 'absent', expected);
  }
});

test('错绑名录候选待核实，同网址独立关键词命中仍按实际企业核实', async (t) => {
  const [harbour, coast] = sites;
  const config = [
    {
      ...sources[0],
      entries: [
        { name: 'Unrelated Travel', website: harbour.website, role: 'retailer' },
        { name: coast.name, website: coast.website, role: 'retailer' },
        { name: 'No Site Ltd', role: 'retailer' },
      ],
    },
  ];
  const { job, leads, details } = await run(t, 'Australia', config);
  assert.deepEqual(leads.map((l) => l.website).sort(), [harbour.website, coast.website].sort());
  assert.ok(job.rows.some((r) => r.result === 'review' && r.directory_name === 'Unrelated Travel'));
  assert.ok(job.rows.some((r) => r.name === 'No Site Ltd' && r.result === 'review'));
  assert.equal(
    details.find((l) => l.name === harbour.name).acquisitionSources[0].source_kind,
    'web',
  );
  assert.equal(job.inserted, 2);
});

test('所有国家的定时任务按实际子市场路由，缺少名录的国家仍执行关键词', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2030-01-01T00:59:50Z') });
  const { job, leads } = await run(t, 'worldwide', sources, { scheduled: true, target: 6 });
  assert.deepEqual(
    leads.map((l) => l.website).sort(),
    Object.values(expectedWebsites).flat().sort(),
  );
  assert.deepEqual(
    job.searchStats
      .filter((m) => m.directory_id)
      .map((m) => [m.country, m.directory_id])
      .sort(),
    [
      ['Australia', 'wsaa'],
      ['United Kingdom', 'bbsa'],
    ],
  );
  assert.ok(job.searchStats.some((m) => m.country === 'Canada' && !m.directory_id));
  assert.ok(job.searchStats.every((m) => m.country !== 'China'));
});

test('澳洲品牌展厅按名称与城市定位独立主体，跨门店与其他渠道重复只写一次', async (t) => {
  const { brandPilotEntries } = await import('../scripts/acquisition-brand-pilot.mjs');
  const retailer = {
    country: 'Australia',
    name: 'River Coverings Pty Ltd',
    cities: ['Brighton', 'Preston'],
    website: 'https://river.example.org/',
    qualified: true,
    quote:
      'We supply custom roller blinds for building windows from multiple brands and our own River series.',
  };
  const workshop = {
    country: 'Australia',
    name: 'Fern Works Pty Ltd',
    cities: ['Geelong'],
    website: 'https://fern.example.org/',
    qualified: true,
    manufactures: true,
    quote:
      'In our Geelong workshop we manufacture and supply custom roller blinds for building windows.',
  };
  const coast = {
    ...retailer,
    name: 'Inlet Blinds Pty Ltd',
    cities: ['Adelaide'],
    website: 'https://inlet.example.org/',
    quote: 'We supply custom roller blinds for commercial windows.',
  };
  const travel = {
    ...retailer,
    name: 'River Coverings Pty Ltd',
    cities: ['Perth'],
    website: 'https://walking.example.org/',
    qualified: false,
    quote: 'We offer walking tours.',
  };
  const pageset = [retailer, workshop, coast, travel];
  const ledger = JSON.parse(
    readFileSync(
      new URL('./fixtures/acquisition-synthetic-showrooms.json', import.meta.url),
      'utf8',
    ),
  );
  const stores = ledger.map(({ name, city, source_url }) => ({ name, city, source_url }));
  const entries = brandPilotEntries(stores, pageset);
  assert.deepEqual(
    entries.map((e) => e.website ?? null),
    ledger.map((s) => s.verified_website),
  );
  assert.deepEqual(
    entries.map(({ city, source_url }) => [city, source_url]),
    stores.map((s) => [s.city, s.source_url]),
  );
  assert.deepEqual(
    entries.map((e) => e.website),
    [retailer.website, retailer.website, workshop.website, travel.website, undefined],
  );
  const brand = { ...sources[0], id: 'synthetic-showrooms', entries };
  const directory = {
    ...sources[0],
    entries: [retailer, coast].map((s) => ({ name: s.name, website: s.website, role: 'retailer' })),
  };
  for (const [label, config, keywordSites, wanted] of [
    ['brand', [brand], [], [retailer, workshop]],
    ['wsaa', [directory], [], [retailer, coast]],
    ['keyword', [], [retailer, coast], [retailer, coast]],
    ['joint', [brand, directory], [retailer, coast], [retailer, workshop, coast]],
  ]) {
    const start = performance.now();
    const { job, leads, details, calls } = await run(t, 'Australia', config, {
      target: 4,
      keywordSites,
      pageset,
    });
    assert.deepEqual(leads.map((l) => l.website).sort(), wanted.map((s) => s.website).sort());
    assert.equal(job.inserted, wanted.length);
    if (config.includes(brand)) {
      assert.ok(
        job.rows.some(
          (r) => r.name === workshop.name && r.result === 'review' && r.reason.includes('官网'),
        ),
      );
      assert.ok(job.searchStats.some((m) => m.directory_id === brand.id && m.duplicates >= 1));
      for (const s of [workshop, retailer]) {
        const d = details.find((l) => l.website === s.website);
        assert.ok(JSON.stringify(d).includes(s.quote), '缺少独立官网供货引文');
      }
    }
    t.diagnostic(
      JSON.stringify({
        label,
        inserted: job.inserted,
        review: job.rows.filter((r) => r.result === 'review').length,
        elapsedMs: Math.round(performance.now() - start),
        peakNodeKiB: process.resourceUsage().maxRSS,
        fixtureModelCalls: calls.filter((c) => c.endsWith('/responses')).length,
      }),
    );
  }
});

test('已有客户跨名录与关键词保留原档案，跨国条目归属独立官网所在市场', async (t) => {
  const [harbour, coast, , north] = sites;
  const config = [
    {
      ...sources[0],
      entries: [harbour, coast, north].map((s) => ({
        name: s.name,
        website: s.website,
        role: 'retailer',
      })),
    },
  ];
  const local = await run(t, 'Australia', config, {
    baselineSite: harbour,
    keywordSites: [],
    target: 2,
  });
  assert.deepEqual(local.leads.map((l) => l.website).sort(), expectedWebsites.Australia.toSorted());
  assert.equal(local.job.inserted, 1);
  const global = await run(t, 'worldwide', config, { keywordSites: [], target: 3 });
  assert.equal(global.job.inserted, 3);
  assert.equal(global.details.find((l) => l.website === north.website).market, 'United Kingdom');
});
