import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTarget } from '../server/search-target.mjs';
import { parseCompanyResearch, researchFields } from '../server/company-research.mjs';
import {
  extractWebsiteMetadata,
  extractCatalogProducts,
  planWebsitePages,
} from '../server/website-metadata.mjs';
import { extractContacts } from '../server/contact-extractor.mjs';
const target = { country: 'Germany', region: '', product: 'screens' };
test('获客条件仅接受一个国家', () => {
  assert.deepEqual(validateTarget(target).market_countries, ['Germany']);
  assert.throws(() => validateTarget({ ...target, country: 'Southeast Asia' }), /支持的国家/);
  assert.throws(() => validateTarget({ ...target, region: 'Florida' }));
  assert.throws(() => validateTarget({ ...target, audience: 'both' }));
});
test('AI 剔除无依据事实，保留服务 C 端的企业及其客群事实', () => {
  const source_url = 'https://business.example.org/';
  const page = {
    source_url,
    research_pages: [
      {
        source_url,
        text: 'Acme imports residential shades from other factories and supplies homeowners nationwide, without its own factory.',
      },
    ],
  };
  const raw = {
    company_name: 'Acme',
    actual_country: 'United States',
    audience: 'C',
    products: ['shades', 'motors'],
    main_product_preference: '以住宅遮阳帘为主',
    facts: [
      {
        field: 'entity_type',
        value: 'business',
        quote: 'Acme imports residential shades',
        source_url,
      },
      {
        field: 'production_model',
        value: 'no_own_factory',
        quote: 'without its own factory',
        source_url,
      },
      {
        field: 'operating_model',
        value: 'beyond_local',
        quote: 'supplies homeowners nationwide',
        source_url,
      },
      { field: 'company_name', value: 'Acme', quote: 'Acme', source_url },
      { field: 'audience', value: 'C', quote: 'supplies homeowners nationwide', source_url },
      { field: 'products', value: 'shades', quote: 'residential shades', source_url },
      { field: 'products', value: 'motors', quote: 'invented quote', source_url },
      {
        field: 'main_product_preference',
        value: '以住宅遮阳帘为主',
        quote: 'imports residential shades',
        source_url,
      },
    ],
  };
  const response = {
    status: 'completed',
    output: [{ content: [{ type: 'output_text', text: raw }] }],
  };
  const r = parseCompanyResearch(response, page);
  assert.equal(r.ok, true);
  assert.equal(r.audience, 'C');
  assert.equal(Object.hasOwn(r, 'audience_match'), false);
  assert.equal(r.actual_country, null);
  assert.deepEqual(r.products, ['shades']);
  const fields = researchFields(r, { addresses: [], contacts: [], social: [], service_areas: [] });
  assert.equal(fields['服务客群'], 'C端');
  assert.equal(fields['主营产品偏好'], '以住宅遮阳帘为主');
  assert.equal(fields['客户等级'], undefined);
  assert.equal(fields['画像JSON'], undefined);
  assert.equal(fields['社媒JSON'], undefined);
});
test('购物地区选择器引用不能作为企业国家证据，独立官网邮政地址仍可用', () => {
  const source_url = 'https://business.example.org/';
  const quote = 'Shopping From Canada?\nSelect Blinds Canada';
  const target = { country: 'United States', market_countries: ['United States'] };
  const respond = (value, evidence) => ({
    status: 'completed',
    output: [
      {
        content: [
          {
            type: 'output_text',
            text: {
              entity_type: { value: 'business', quote: evidence, source_url },
              actual_country: { value, quote: evidence, source_url },
            },
          },
        ],
      },
    ],
  });
  const page = { source_url, research_pages: [{ source_url, text: quote }] };
  const unverified = parseCompanyResearch(respond('United States', quote), page, target);
  assert.equal(unverified.actual_country, null);
  assert.equal(unverified.country_match, 'unknown');
  for (const address of [
    'Registered office: 120 Trade Road, Chandler, AZ 85226, United States.',
    'Distribution office: 30 Business Way, Miami, FL 33167, United States.',
  ]) {
    const verified = parseCompanyResearch(
      respond('United States', address),
      {
        source_url,
        research_pages: [{ source_url, text: address + '\n' + quote }],
      },
      target,
    );
    assert.equal(verified.actual_country, 'United States');
    assert.equal(verified.country_match, 'unknown');
  }
});
test('配送范围须有对应国家的原文，单独所在地和错误引用不构成市场排除', () => {
  const source_url = 'https://business.example.org/';
  for (const [field, value, quote, expected] of [
    ['excluded_service_areas', 'New Zealand', 'Our head office is in Australia.', 'unknown'],
    ['excluded_service_areas', 'New Zealand', 'We do not deliver to Australia.', 'unknown'],
    ['excluded_service_areas', 'New Zealand', 'We do not ship to NZ.', 'not_matched'],
    ['exclusive_service_areas', 'New Zealand', 'We only ship to New Zealand.', 'matched'],
    ['exclusive_service_areas', 'Australia', 'We only ship to Australia.', 'not_matched'],
  ]) {
    const response = {
      status: 'completed',
      output: [
        { content: [{ type: 'output_text', text: { [field]: [{ value, quote, source_url }] } }] },
      ],
    };
    const result = parseCompanyResearch(
      response,
      { source_url, research_pages: [{ source_url, text: quote }] },
      { country: 'New Zealand', market_countries: ['New Zealand'] },
    );
    assert.equal(result.country_match, expected, quote);
  }
});
test('电话尾行不会拼入邮政地址；仅收集支持的企业社媒账号链接', () => {
  const e = extractWebsiteMetadata({
    sourceUrl: 'https://business.example.org/',
    content:
      'Phone 817-502-6200\n535 S. Nolen Drive Ste 200, Southlake, TX 76092 <a href="https://youtube.com/@acme">YouTube</a><a href="https://x.com/acme/status/765">原帖</a><a href="https://twitter.com/Acme">X</a><a href="https://www.instagram.com/acme">Instagram</a>',
  });
  assert.equal(e.addresses[0].street, '535 S. Nolen Drive Ste 200');
  assert.deepEqual(
    e.social.map((s) => s.platform),
    ['YouTube', 'X', 'Instagram'],
  );
  assert.equal(e.social[1].url, 'https://x.com/acme');
});

test('卡片式服务城市只从明确服务标题中提取，后续产品区不混入', () => {
  const e = extractWebsiteMetadata({
    sourceUrl: 'https://business.example.org/',
    content:
      '<h2>Service Areas We Cover</h2><div><a href="/service/frisco">Frisco</a><a href="/service/plano">Plano</a></div><h2>Products</h2><a href="/products/shutters">Shutters</a>',
  });
  assert.deepEqual(
    e.service_areas.map((x) => x.name),
    ['Frisco', 'Plano'],
  );
});

test('未通过引文校验的公司名和分析不覆盖原值；可从已验证产品归纳', () => {
  const source_url = 'https://business.example.org/';
  const response = {
    status: 'completed',
    output: [
      {
        content: [
          {
            type: 'output_text',
            text: {
              company_name: { value: 'Invented Company', quote: 'No such company', source_url },
              main_product_preference: {
                value: '无依据分析',
                quote: 'No such statement',
                source_url,
              },
              products: [{ value: 'solar screens', quote: 'We supply solar screens.', source_url }],
            },
          },
        ],
      },
    ],
  };
  const r = parseCompanyResearch(response, {
    source_url,
    research_pages: [{ source_url, text: 'We supply solar screens.' }],
  });
  assert.equal(r.company_name, null);
  assert.match(r.main_product_preference, /solar screens/);
  assert.ok(r.facts.some((f) => f.method === 'summary_of_verified_products'));
  const fields = researchFields(
    r,
    { addresses: [], contacts: [], social: [], service_areas: [] },
    { 客户名称: 'Existing Company', 客户等级: 'A' },
  );
  assert.equal(fields['客户名称'], undefined);
  assert.equal(fields['客户等级'], undefined);
});

test('从 HTML 补充产品证据，只收录本站实际产品链接', () => {
  const e = extractCatalogProducts(
    '<a href="/e-zip-blinds">E ZIP Blinds</a><a href="/awnings">Awnings</a><a href="/blog/roller-blinds">Roller Blinds</a><a href="https://external.org/curtains">Curtains</a>',
    'https://business.example.org/',
  );
  assert.deepEqual(
    e.map((x) => x.value),
    ['E ZIP Blinds', 'Awnings'],
  );
  assert.deepEqual(
    extractCatalogProducts(
      'We do not install interior blinds.<a href="/blinds">Blinds</a>',
      'https://business.example.org/',
    ),
    [],
  );
});

test('补抓只发现同站正文页面，忽略联系表单插件 CSS 和 oEmbed', () => {
  const source_url = 'https://business.example.org/';
  const html =
    '<link href="/wp-content/plugins/contact-form/styles.css"><link href="/wp-json/oembed?url=contact"><a href="/about/">About</a><a href="https://other.org/contact">Contact</a>';
  assert.deepEqual(planWebsitePages(source_url, html), [source_url, source_url + 'about/']);
});

test('加拿大本地格式电话可提取，欧洲和东南亚地址国家代码保存为英文国家名', () => {
  assert.equal(
    extractContacts({
      content: 'Call 416-555-0123',
      sourceUrl: 'https://business.example.org/',
      country: 'Canada',
    })[0].normalized,
    '+14165550123',
  );
  for (const [code, name] of [
    ['DE', 'Germany'],
    ['SG', 'Singapore'],
    ['FR', 'France'],
    ['TR', 'Türkiye'],
    ['BR', 'Brazil'],
    ['VN', 'Vietnam'],
  ]) {
    const content =
      '<script type="application/ld+json">' +
      JSON.stringify({
        '@type': 'LocalBusiness',
        name: 'Acme',
        address: {
          streetAddress: '1 Business St',
          addressLocality: 'Office City',
          addressCountry: code,
        },
      }) +
      '</script>';
    assert.equal(
      extractWebsiteMetadata({ content, sourceUrl: 'https://business.example.org/' }).addresses[0]
        .country,
      name,
    );
  }
});
