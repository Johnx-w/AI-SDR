import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countryFilters,
  acquisitionMarkets,
  acquisitionContinents,
  countryFor,
} from '../src/domain/country-catalog.ts';
import { validateTarget } from '../server/search-target.mjs';
import { searchPlan } from '../server/search-plan.mjs';
import { countryMatches } from '../server/relevance.mjs';
import { LeadLibrary } from '../server/lead-library.mjs';
test('获客和客户库筛选共用外贸地区目录，保留海外市场值和历史属地识别', () => {
  assert.equal(countryFilters[0].label, '全部国家');
  assert.equal(acquisitionMarkets[0].value, 'United States');
  const codes = 'US AU CA GB SG MY NZ TH VN AE ZA GH PH PL NL DE IT BE BR CL AR CO MX KR JP'.split(
    ' ',
  );
  for (const code of codes) {
    const c = countryFor(code);
    assert.equal(countryFor(c.zh).name, c.name);
    assert.equal(countryMatches(c.iso3, [c.name]), 'matched');
    assert.deepEqual(validateTarget({ country: c.name, product_scope: 'all' }).market_countries, [
      c.name,
    ]);
  }
  const marketCodes = new Set(acquisitionMarkets.map((item) => countryFor(item.value).code));
  assert.equal(marketCodes.size, 246);
  assert.equal(acquisitionMarkets.length, 246);
  assert.equal(countryFilters.at(-1).label, '待确定');
  assert.deepEqual(
    countryFilters.slice(1, -1).map((item) => item.label),
    acquisitionMarkets.map((item) => item.label),
  );
  for (const [code, alias] of [
    ['CN', '中國大陸'],
    ['HK', '香港特別行政區'],
    ['MO', '澳門'],
    ['TW', '中國臺灣'],
  ]) {
    const country = countryFor(code);
    assert.equal(countryFor(alias), country);
    assert.equal(marketCodes.has(code), false);
    assert.ok(!countryFilters.some(({ value }) => countryFor(value)?.code === code));
    for (const scope of [
      { country: country.name },
      { country: 'Canada', market_countries: ['Canada', country.name] },
    ]) {
      assert.throws(() => validateTarget({ ...scope, product_scope: 'all' }), {
        code: 'INVALID_COUNTRY_SCOPE',
      });
    }
  }
  assert.ok(
    acquisitionMarkets.some(
      (option) => option.value === 'South Korea' && option.label === '韩国.South Korea',
    ),
  );
  assert.equal(countryFor('迪拜').code, 'AE');
  const uae = acquisitionMarkets.find((item) => item.value === 'United Arab Emirates');
  assert.match(uae.keywords, /迪拜/);
  assert.ok(
    searchPlan(validateTarget({ country: uae.value, product_scope: 'all' })).every(
      (q) => q.country === uae.value && !q.query.includes('Dubai'),
    ),
  );
  assert.deepEqual(validateTarget({ country: 'France', product_scope: 'all' }).market_countries, [
    'France',
  ]);
  assert.deepEqual(
    validateTarget({
      country: 'Canada',
      market_countries: ['Canada', 'Japan'],
      product_scope: 'all',
    }).market_countries,
    ['Canada', 'Japan'],
  );
  for (const scope of [
    { country: 'Europe' },
    { country: 'Dubai' },
    { country: 'United States', region: 'Texas' },
    { country: 'Canada', market_countries: [] },
    { country: 'Canada', market_countries: ['Canada', 'Canada'] },
    { country: 'Canada', market_countries: ['Japan', 'Canada'] },
    { country: 'Canada', market_countries: ['Canada', 'Atlantis'] },
    { country: 'Canada', target_markets: ['Japan'] },
  ]) {
    assert.throws(() => validateTarget({ ...scope, product_scope: 'all' }), { status: 400 });
    assert.throws(() => searchPlan({ ...scope, product_scope: 'all' }), { status: 400 });
  }
  assert.equal(countryMatches('Turkey', ['Türkiye']), 'matched');
  assert.equal(countryMatches('Europe', ['France']), 'unknown');
});

test('大洲组正好覆盖全球目录，南美洲和北美洲成员可跨组增减', () => {
  const grouped = acquisitionContinents.flatMap(({ countries }) => countries).sort();
  assert.deepEqual(grouped, acquisitionMarkets.map(({ value }) => value).sort());
  const southAmerica = acquisitionContinents.find(({ label }) => label === '南美洲').countries;
  assert.deepEqual(
    southAmerica.map((value) => countryFor(value).code).sort(),
    'AR BO BR BV CL CO EC FK GF GS GY PE PY SR UY VE'.split(' '),
  );
  const northAmerica = acquisitionContinents.find(({ label }) => label === '北美洲').countries;
  assert.ok(northAmerica.includes('Mexico'));
  const selected = southAmerica.filter((country) => country !== 'Brazil').concat('Mexico');
  assert.deepEqual(
    validateTarget({ country: selected[0], market_countries: selected, product_scope: 'all' })
      .market_countries,
    selected,
  );
});
test('国家、双语州名及待核实在分页和导出时使用相同筛选', () => {
  const library = new LeadLibrary({
    readLeads() {
      throw Error('本地筛选不应访问外部服务');
    },
  });
  try {
    for (let i = 0; i < 12; i++)
      library.upsert({
        id: 'lead' + i,
        name: 'Shade ' + i,
        facts: [],
        contactEvidence: [],
        fields: {},
        market: i === 11 ? '日本' : '美国',
        region: i === 10 ? '' : i === 11 ? 'JP-13 · Tokyo' : i % 2 ? 'CA · Oakland' : 'California',
        grade: 'A',
        status: '待开发',
      });
    const query = new URLSearchParams({
      market: '美国',
      region: '加利福尼亚州.California',
      page: '2',
    });
    const page = library.page(query, (x) => x);
    assert.deepEqual(
      page.facets.regions.filter((label) => label.endsWith('.Alabama')),
      ['阿拉巴马州.Alabama'],
    );
    assert.equal(page.filteredTotal, 10);
    assert.equal(page.leads.length, 2);
    assert.equal(library.exportIds(query, (x) => x).length, 10);
    assert.ok(
      page.facets.regions.indexOf('阿拉巴马州.Alabama') <
        page.facets.regions.indexOf('加利福尼亚州.California'),
    );
    assert.equal(
      library.page(new URLSearchParams({ region: '待核实' }), (x) => x).filteredTotal,
      1,
    );
    assert.ok(
      library
        .page(new URLSearchParams({ market: '日本' }), (x) => x)
        .leads[0].regionLabel.endsWith('.Tokyo'),
    );
  } finally {
    library.close();
  }
});

test('旧州名缓存重新归类后可按新译名筛选及导出，同时可搜索旧译名', () => {
  const library = new LeadLibrary({
    readLeads() {
      throw Error('unexpected refresh');
    },
  });
  try {
    library.upsert({
      id: 'old-alabama',
      name: 'Alabama Shades',
      facts: [],
      contactEvidence: [],
      fields: {},
      market: '美国',
      region: '亚拉巴马州',
      grade: 'A',
      status: '待开发',
    });
    library.db.exec(
      "UPDATE lead_library_customers SET summary=json_remove(json_set(summary,'$.regionLabel','亚拉巴马州.Alabama'),'$.regionLabelVersion')",
    );
    library.migrateVersions();
    const query = new URLSearchParams({ market: '美国', region: '阿拉巴马州.Alabama' });
    const page = library.page(query, (x) => x);
    assert.equal(page.filteredTotal, 1);
    assert.deepEqual(
      library.exportIds(query, (x) => x),
      ['old-alabama'],
    );
    assert.match(page.facets.regionKeywords['阿拉巴马州.Alabama'], /亚拉巴马州/);
  } finally {
    library.close();
  }
});
