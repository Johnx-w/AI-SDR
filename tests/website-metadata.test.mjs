import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  combineWebsiteEvidence,
  mergeWebsiteSocial,
  enrichmentFields,
  planWebsiteContactPages,
  planWebsitePages,
  extractWebsiteMetadata,
} from '../server/website-metadata.mjs';
import { mapFeishuRecord } from '../server/feishu.mjs';
const url = 'https://vtrackscreens.com/screens/florida/miami/';
const org = {
  '@type': 'Organization',
  url: 'https://vtrackscreens.com',
  name: 'V-Track Screens',
  address: {
    streetAddress: '12446 Highway 205',
    addressLocality: 'Lavon',
    addressRegion: 'TX',
    postalCode: '75166',
    addressCountry: 'US',
  },
  telephone: '+1-469-942-7193',
  sameAs: ['https://www.instagram.com/vtrackscreens'],
};
const service = {
  '@type': 'Service',
  url,
  areaServed: {
    '@type': 'City',
    name: 'Miami',
    containedInPlace: { '@type': 'State', name: 'Florida' },
  },
};
const html = `<script type="application/ld+json">${JSON.stringify([org, service])}</script><a href="https://www.facebook.com/sharer/sharer.php?u=https://vtrackscreens.com">share</a><a href="https://www.youtube.com/@Vtrackscreens"><svg/></a>`;
test('官网元数据不再提取广告追踪代码', () => {
  const evidence = combineWebsiteEvidence([
    { url, content: '<script>gtag("config", "AW-123456789"); fbq("init", "123456789");</script>' },
  ]);
  assert.equal(Object.hasOwn(evidence, 'advertising_codes'), false);
});
test('企业结构化地址与服务地区独立，分享链接不作为社媒账户', () => {
  const e = combineWebsiteEvidence([{ url, content: html }]);
  assert.equal(e.addresses[0].city, 'Lavon');
  assert.equal(e.addresses[0].region, 'TX');
  assert.equal(e.service_areas[0].name, 'Miami, Florida');
  assert.deepEqual(e.social.map((x) => x.platform).sort(), ['Instagram', 'YouTube']);
  assert.equal(e.contacts[0].normalized, '+14699427193');
  for (const s of e.social) assert.ok(html.includes(s.quote));
  const result = enrichmentFields({ task_target: { city: 'Miami', region: 'Florida' } }, e).fields;
  assert.equal(result['州 / 城市'], 'TX · Lavon');
  assert.equal(result['服务地区'], 'Miami, Florida');
  const mapped = mapFeishuRecord({ record_id: 'test', fields: result });
  assert.equal(mapped.region, 'TX · Lavon');
  assert.equal(mapped.serviceAreas, 'Miami, Florida');
  assert.equal(mapped.social.length, 1);
});
test('服务地区不收录官网宣传句', () => {
  const sourceUrl = 'https://abcblinds.com.au/';
  const content =
    '<script type="application/ld+json">' +
    JSON.stringify({ '@type': 'Organization', url: sourceUrl, areaServed: 'Western Australia' }) +
    '</script><p>Proudly serving Western Australia for over 50 years, ABC Blinds & Awnings is not just based here — we&#x27;re built here</p>' +
    '<p>Proudly serving Western Australia for over 50 years, ABC Blinds & Awnings is not just based here — we’re built here</p>';
  const evidence = combineWebsiteEvidence([{ url: sourceUrl, content }]);
  assert.deepEqual(
    evidence.service_areas.map((area) => area.name),
    ['Western Australia'],
  );
});
test('没有地址时不把目标/服务城市当成企业所在地；JSON-LD 和原文保留证据', () => {
  const e = combineWebsiteEvidence([
    { url, content: `<script type="application/ld+json">${JSON.stringify(service)}</script>` },
  ]);
  const result = enrichmentFields(
    { task_target: { country: 'United States', region: 'Florida' } },
    e,
  ).fields;
  assert.equal(result['国家'], undefined);
  assert.equal(result['州'], undefined);
  assert.equal(result['城市'], undefined);
  const postal = extractWebsiteMetadata({
    sourceUrl: 'https://magnatrackoutdoorscreens.com/',
    content: 'Office: 7839 Fruitville Rd, Sarasota, FL 34240, USA',
  });
  assert.equal(postal.addresses[0].city, 'Sarasota');
});
test('补全保留原有电话/社媒，空值不清除已有地址与服务地区', () => {
  const first = combineWebsiteEvidence([{ url, content: html }]);
  const p = enrichmentFields({}, first).profile;
  const e = combineWebsiteEvidence([{ url, content: 'No new details.' }]);
  const result = enrichmentFields(p, e, {
    电话: '+1-888-477-4202',
    Facebook: 'https://www.facebook.com/old',
  });
  assert.ok(result.fields['电话'].includes('+1 8884774202'));
  assert.equal(result.fields['州 / 城市'], 'TX · Lavon');
  assert.equal(result.fields['服务地区'], 'Miami, Florida');
  assert.equal(result.fields['Facebook'], 'https://www.facebook.com/old');
});
test('限制站内补全范围，拒绝私有域名与跨站联系页', () => {
  assert.deepEqual(
    planWebsitePages(
      'https://vtrackscreens.com',
      '<a href="contact/">Contact</a><a href="https://evil.com/contact">Contact</a>',
    ),
    ['https://vtrackscreens.com/', 'https://vtrackscreens.com/contact/'],
  );
  assert.deepEqual(planWebsitePages('https://127.0.0.1/'), []);
});

test('联系方式从页脚优先发现，跳过跨站和畸形链接', () => {
  const root = 'https://windows.example.org/';
  const html = [
    '<a href="/contact/">Contact</a>',
    '<a href="/blog/">Blog</a>',
    '<a href="/contact/&quot;&quot;">Contact</a>',
    '<a href="">Contact</a>',
    '<a href="https://other.example.org/showrooms/">Showrooms</a>',
    '<a href="https://instagram.com/windowshop">Instagram</a>',
    '<footer><a href="/showrooms/">Visit us</a>',
    '<a href="/contact/">Contact</a>',
    '<a href="https://instagram.com/windowshop">Our Instagram</a></footer>',
  ].join('');
  assert.deepEqual(planWebsiteContactPages(root, html), [root + 'showrooms/', root + 'contact/']);
  const accounts = extractWebsiteMetadata({ content: html, sourceUrl: root }).social;
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].method, 'footer_link');
});

test('全部窗饰业务跟进官网自身的窗饰子目录，略过同级无关产品', () => {
  const root = 'https://windows.example.org/';
  const plan = planWebsitePages(
    root,
    '<a href="/collections">Catalog</a><a href="/collections/hose">Hoses</a>' +
      '<a href="/collections/company-blinds">Company Blinds</a>',
    { includeProducts: true, target: { product_scope: 'all' }, matchedPages: new Set() },
  );
  assert.deepEqual(plan, [root, root + 'collections/company-blinds', root + 'collections']);
});

test('官网联系页与 About 页优先于重复商品分页，保留主目录与站内约束', () => {
  for (const [root, catalog, about, contact] of [
    [
      'https://curtain-wholesale.example.org',
      '/collections/curtains',
      '/pages/about-us',
      '/pages/contact-us',
    ],
    ['https://shade-dealer.example.org', '/shop', '/company/about', '/contact'],
    ['https://windows.example.org', '/products', '/about-us', '/contact_pvc/'],
  ]) {
    const links = [
      catalog,
      catalog + '?page=2',
      catalog + '?page=3',
      catalog + '?page=4',
      about,
      contact,
      'https://external.example.org/contact',
    ];
    const html = links.map((href) => '<a href="' + href + '">' + href + '</a>').join('');
    const plan = planWebsitePages(root + '/', html, { includeProducts: true });
    assert.deepEqual(
      plan,
      ['/', catalog, contact, about, catalog + '?page=2'].map((path) => root + path),
    );
  }
});

test('官网渠道保留同平台多个账号，跨页归一化，分享按钮和视频不入档', () => {
  const urls = [
    'https://www.youtube.com/@North',
    'https://www.youtube.com/channel/UC123',
    'https://api.whatsapp.com/send?phone=6596218188&text=hello',
    'https://nz.pinterest.com/north/pins/',
    'https://www.tiktok.com/@north',
  ];
  const anchors = (list) => list.map((link) => '<a href="' + link + '">link</a>').join('');
  const pages = [
    {
      url,
      content: anchors([
        ...urls,
        'https://www.youtube.com/watch?v=1',
        'https://www.facebook.com/sharer.php?u=x',
      ]),
    },
    { url: new URL('/contact', url).href, content: anchors(['https://wa.me/6596218188']) },
  ];
  const evidence = combineWebsiteEvidence(pages);
  const saved = enrichmentFields({}, evidence);
  const doc = mapFeishuRecord({
    record_id: 'north',
    fields: { ...saved.fields, 画像JSON: JSON.stringify(saved.profile) },
  });
  assert.deepEqual(
    doc.social.map((s) => s.url),
    [urls[0], urls[1], 'https://wa.me/6596218188', 'https://www.pinterest.com/north', urls[4]],
  );
  assert.equal(doc.social[2].source_url, pages[1].url);
});

test('同平台优先显示直接链接，保留不同业务账号，其他平台仍可回退到结构化数据', () => {
  const profile = (method, url, platform = 'Facebook') => ({ method, url, platform });
  const old = profile('json_ld', 'https://www.facebook.com/old');
  const footer = profile('footer_link', 'https://www.facebook.com/main');
  const division = profile('website_link', 'https://www.facebook.com/blinds');
  const instagram = profile('json_ld', 'https://www.instagram.com/shop', 'Instagram');
  assert.deepEqual(mergeWebsiteSocial([old], [footer, division, instagram]), [
    footer,
    division,
    instagram,
  ]);
  assert.deepEqual(mergeWebsiteSocial([division], [old, { ...division, method: 'json_ld' }]), [
    division,
  ]);
  assert.deepEqual(mergeWebsiteSocial([old]), [old]);
});
