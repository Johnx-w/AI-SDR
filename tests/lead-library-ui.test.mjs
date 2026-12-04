import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LeadLibrary } from '../server/lead-library.mjs';
import { buildProductWebsiteEvidence } from '../server/product-website-evidence.mjs';
import { createModuleLoader } from './helpers/modules.mjs';

const lead = {
  id: 'lead-1',
  name: 'Acme Screens',
  domain: 'acme.example.org',
  market: 'United States',
  type: 'distributor',
  product: 'roller blind fabric',
  match: '',
  score: 70,
  grade: 'B',
  status: '待开发',
  region: '',
  city: '',
  contact: '',
  email: '',
  phone: '',
  website: 'https://acme.example.org/',
  source: '',
  evidence: '',
  facts: [],
  contactEvidence: [],
  fields: {},
};

// Render the real library and its real TSX children with deterministic loaded
// data; replace only browser routing, initial state and the workspace context.
function renderLibrary(tab = '客户画像', customers = [lead], options = {}) {
  const library = new LeadLibrary({
    readLeads: async () => {
      throw new Error('unexpected sync');
    },
  });
  for (const customer of customers) library.upsert(customer);
  const snapshot = {
    ...library.page(
      new URLSearchParams({ market: options.market || '', grade: options.grade || '' }),
      (lead) => lead,
    ),
    syncedAt: '2026-10-25T01:00:00.000Z',
    total: customers.length,
    source: 'feishu',
    scope: 'fixture',
    sync: { refreshing: false, stale: false, error: '', revision: 1 },
    ...options.snapshot,
  };
  library.close();
  const entry = new URL('../src/pages/LeadLibrary.tsx', import.meta.url);
  let stateIndex = 0;
  const load = createModuleLoader((specifier, path) => {
    const key = path.href;
    if (key === entry.href) {
      if (specifier === 'react')
        return {
          ...React,
          useEffect: () => {},
          useState: (initial) => {
            const index = stateIndex++;
            return [
              index === 2 && options.detailError !== undefined
                ? options.detailError
                : index === 7 && options.market !== undefined
                  ? options.market
                  : index === 8 && options.grade !== undefined
                    ? options.grade
                    : initial === '客户画像'
                      ? tab
                      : initial,
              () => {},
            ];
          },
        };
      if (specifier === 'react-router-dom')
        return {
          useSearchParams: () => [new URLSearchParams({ lead: 'lead-1' }), () => {}],
        };
      if (specifier === '../app/WorkspaceProvider')
        return { useWorkspace: () => ({ notify() {} }) };
      if (specifier === '../services/csv') return { exportCsv() {} };
      if (specifier === '../services/leadLibrary')
        return {
          leadLibrary: {
            cachedList: () => snapshot,
            cachedDetail: (id) =>
              options.pending ? null : customers.find((item) => item.id === id),
          },
        };
    }
  });
  return renderToStaticMarkup(React.createElement(load(entry).LeadLibrary));
}

test('客户库按所属国家筛选，保留 A/B/C 评级和开发状态', () => {
  const html = renderLibrary('客户画像', [
    { ...lead, market: 'Canada', grade: 'C', status: '待开发' },
    { ...lead, id: 'other', grade: 'A', status: '人工跟进中' },
  ]);
  assert.match(html, /aria-label="客户所属国家筛选"/);
  assert.doesNotMatch(html, /获客目标国家筛选|全部获客目标国家/);
  assert.match(html, /aria-label="州／地区筛选"/);
  assert.match(html, /全部所属国家/);
  assert.match(html, /全部州／地区/);
  assert.match(
    html,
    /<option value="A">A<\/option><option value="B">B<\/option><option value="C">C<\/option>/,
  );
  assert.doesNotMatch(html, /C（旧版）|独立待核实评级/);
  for (const status of [
    '待开发',
    '已联系',
    '已回复',
    '跟进中',
    '已成交',
    '停止开发',
    '停止开发',
    '人工跟进中',
  ])
    assert.ok(html.includes(`<option value="${status}">${status}</option>`));
  assert.doesNotMatch(html, /<option value="未记录">/);
  const productOptions = html.match(/<select aria-label="产品筛选"[^>]*>([\s\S]*?)<\/select>/)?.[1];
  assert.ok(productOptions);
  assert.deepEqual(
    [...productOptions.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map((match) => match[1]),
    [
      '全部产品',
      'Plantation Shutters（透气窗）',
      'Venetian Blinds（百叶窗）',
      'Outdoor Shading（户外遮阳）',
      'Indoor Window Coverings（室内成品帘）',
      'Fabrics &amp; Components（面料与配件）',
    ],
  );
  assert.match(html, /清空筛选/);
});

test('待确定国家筛选包含国家空值及未知标记，排除已知国家且选项不重复', () => {
  const customers = [
    { ...lead, id: 'known', name: 'Known Country', market: 'Canada' },
    { ...lead, id: 'empty', name: 'Empty Country', market: '' },
    { ...lead, id: 'blank', name: 'Blank Country', market: '  ' },
    { ...lead, id: 'unknown', name: 'Unknown Country', market: 'unknown' },
    { ...lead, id: 'unrecorded', name: 'Unrecorded Country', market: '未记录' },
  ];
  const originalMarkets = customers.map((customer) => customer.market);
  const html = renderLibrary('客户画像', customers, { market: '待确定', pending: true });
  const table = html.match(/<table\b[^>]*>([\s\S]*?)<\/table>/)?.[1];
  assert.ok(table);
  assert.doesNotMatch(table, /Known Country/);
  for (const name of ['Empty Country', 'Blank Country', 'Unknown Country', 'Unrecorded Country'])
    assert.ok(table.includes(name), name);
  assert.match(table, /待确定/);
  assert.deepEqual(
    customers.map((customer) => customer.market),
    originalMarkets,
  );
  const knownHtml = renderLibrary('客户画像', customers, { market: '加拿大', pending: true });
  assert.match(knownHtml, /Known Country/);
  assert.doesNotMatch(knownHtml, /Empty Country|Blank Country|Unknown Country|Unrecorded Country/);
});

test('客户列表为空时仍提供所属国家筛选', () => {
  const html = renderLibrary('客户画像', [], { pending: true });
  assert.match(html, /全部所属国家/);
  assert.match(html, /aria-label="客户所属国家筛选"/);
  assert.doesNotMatch(html, /获客目标国家筛选|全部获客目标国家/);
});

test('客户评级只显示一次字母并保留依据入口，各开发状态使用各自颜色', () => {
  const statuses = ['待开发', '已联系', '已回复', '跟进中', '已成交', '停止开发'];
  const html = renderLibrary(
    '客户画像',
    statuses.map((status, index) => ({
      ...lead,
      id: 'status-' + index,
      grade: ['A', 'B', 'C'][index % 3],
      matchLevel: '明确匹配',
      status,
    })),
    { pending: true },
  );
  const table = html.match(/<table\b[^>]*>([\s\S]*?)<\/table>/)?.[1];
  assert.ok(table);
  const scores = [...table.matchAll(/<div class="reference-score">([\s\S]*?)<\/td>/g)];
  assert.equal(scores.length, 6);
  for (const [, score] of scores) {
    assert.equal((score.match(/>[ABC]</g) || []).length, 1);
    assert.doesNotMatch(score, /匹配等级|明确匹配/);
    assert.match(score, /查看 Acme Screens 的评级依据/);
  }
  const tones = ['neutral', 'blue', 'teal', 'amber', 'green', 'red'];
  for (const [index, status] of statuses.entries())
    assert.ok(table.includes(`class="badge ${tones[index]}">${status}</span>`));
});

test('客户在分页前按首次录入时间倒序，评级和研究更新不置顶', () => {
  const customers = [
    { ...lead, id: 'unknown-1', name: 'Unknown First', createdAt: null, updatedAt: 9999999999999 },
    ...Array.from({ length: 8 }, (_, index) => ({
      ...lead,
      id: `old-${index}`,
      name: `Old Customer ${index}`,
      grade: 'A',
      createdAt: 1000,
    })),
    { ...lead, id: 'unknown-2', name: 'Unknown Second' },
    { ...lead, id: 'new', name: 'Newest Customer', grade: 'C', createdAt: 2000 },
  ];
  const originalOrder = customers.map((customer) => customer.id);
  const html = renderLibrary('客户画像', customers, { pending: true });
  const table = html.match(/<table\b[^>]*>([\s\S]*?)<\/table>/)?.[1];
  assert.ok(table);
  assert.ok(table.indexOf('Newest Customer') < table.indexOf('Old Customer 0'));
  assert.ok(table.indexOf('Old Customer 0') < table.indexOf('Old Customer 1'));
  assert.doesNotMatch(table, /Old Customer 7|Unknown First|Unknown Second/);
  assert.deepEqual(
    customers.map((customer) => customer.id),
    originalOrder,
  );
  const smallTable = renderLibrary('客户画像', [customers[0], customers[10], customers[9]], {
    pending: true,
  });
  assert.ok(smallTable.indexOf('Newest Customer') < smallTable.indexOf('Unknown First'));
  assert.ok(smallTable.indexOf('Unknown First') < smallTable.indexOf('Unknown Second'));
  assert.match(html, /<span>共 11 条线索<\/span>/);
  assert.doesNotMatch(html, /A 级先显示/);
});

test('不同评级客户按入库时间排序，评级筛选仍可用', () => {
  const customers = [
    { ...lead, id: 'low', name: 'Low Lead', grade: 'C', score: 70, createdAt: 3000 },
    { ...lead, id: 'regular', name: 'Regular Lead', grade: 'B', score: 70, createdAt: 2000 },
    { ...lead, id: 'high', name: 'High Lead', grade: 'A', score: 70, createdAt: 1000 },
  ];
  const original = customers.map((item) => item.id);
  const html = renderLibrary('客户画像', customers, { pending: true });
  const table = html.match(/<table\b[^>]*>([\s\S]*?)<\/table>/)?.[1];
  assert.ok(table);
  assert.ok(table.indexOf('Low Lead') < table.indexOf('Regular Lead'));
  assert.ok(table.indexOf('Regular Lead') < table.indexOf('High Lead'));
  assert.doesNotMatch(table, /旧版|旧规则70分/);
  assert.deepEqual(
    customers.map((item) => item.id),
    original,
  );
  const highOnly = renderLibrary('客户画像', customers, { pending: true, grade: 'A' });
  assert.match(highOnly, /High Lead/);
  assert.doesNotMatch(highOnly, /Regular Lead|Low Lead/);
});

test('后台同步保留精简列表，档案尚未加载时显示独立加载状态', () => {
  const html = renderLibrary('客户画像', [lead], {
    pending: true,
    snapshot: {
      sync: { refreshing: true, stale: true, error: '', revision: 1 },
    },
  });
  assert.match(html, /Acme Screens/);
  assert.match(html, /<table\b[^>]*>[\s\S]*Acme Screens[\s\S]*?<\/table>/);
  assert.match(html, /正在后台推送/);
  assert.match(html, /正在读取客户档案/);
});

test('推送失败时保留客户列表，并展示待推送数量与错误', () => {
  const html = renderLibrary('客户画像', [lead], {
    snapshot: {
      sync: { refreshing: false, pendingWrites: 1, writeError: '飞书暂时不可用', revision: 1 },
    },
  });
  assert.match(html, /<table\b[^>]*>[\s\S]*Acme Screens[\s\S]*?<\/table>/);
  assert.match(html, /1 位客户待同步飞书：飞书暂时不可用/);
});

test('档案更新失败时保留已加载资料，并只显示一次重试提醒', () => {
  const html = renderLibrary('客户画像', [lead], { detailError: '网络中断' });
  assert.match(html, /Acme Screens/);
  assert.equal((html.match(/档案更新未完成/g) || []).length, 1);
  assert.equal((html.match(/重新读取档案/g) || []).length, 1);
  assert.match(html, /档案更新未完成，正在显示已加载资料：网络中断/);
});

test('同步状态只展示向飞书推送的进度', () => {
  const html = renderLibrary('客户画像', [lead], {
    snapshot: { sync: { pendingWrites: 2, writeError: '权限不足' } },
  });
  assert.match(html, /推送到飞书/);
  assert.match(html, /2 位客户待同步飞书/);
  assert.match(html, /权限不足/);
});
test('档案在客户画像集中展示官网资料，保留联系方式与归档来源入口', () => {
  const customer = {
    ...lead,
    audience: 'C',
    address: '12 Example Street',
    serviceAreas: 'West Coast',
    website: 'https://acme.example.org/our-company/',
    email: 'sales@acme.example.org',
    contactResponsibilitiesLoaded: true,
    socialPostUrls: ['https://facebook.com/acme/posts/1', 'javascript:alert(1)'],
    fields: {
      公司名称: 'Acme Screens',
      国家: 'United States',
      企业经营产品: 'Roller Blinds\nRoman Blinds',
      备注: '',
    },
    facts: [
      { field: 'audience', value: 'C', quote: 'We supply blinds to homeowners.' },
      {
        field: 'products',
        value: 'Roller Blinds',
        quote: 'We stock Roller Blinds.',
        source_url: 'https://acme.example.org/catalog/',
      },
    ],
  };
  customer.websiteProductEvidence = buildProductWebsiteEvidence(customer);
  const dossier = (tab) => renderLibrary(tab, [customer]).split('<div class="prospect-title">')[1];
  for (const tab of ['客户画像', '联系方式', '沟通与跟进', '原始字段']) {
    const title = dossier(tab).split('<div class="detail-tabs">')[0];
    assert.match(title, /<h2>Acme Screens<\/h2>.*删除客户/);
    assert.doesNotMatch(title, /href=|美国|12 Example Street|West Coast/);
  }
  const profile = dossier('客户画像');
  assert.match(profile, /个人客户.*our-company\/.*美国.*12 Example Street.*West Coast/);
  assert.match(
    profile,
    /主营产品与服务.*潜在供货机会.*更多资料.*官网资料.*官网列出卷帘.*catalog\//,
  );
  assert.doesNotMatch(profile, />官网证据<|facebook\.com|sales@acme/);
  assert.match(profile, /<summary>贸易记录<\/summary>.*海关服务未接入/);
  assert.match(dossier('联系方式'), /正在读取联系方式.*复核官网.*新增联系方式/);
  assert.doesNotMatch(dossier('联系方式'), /sales@acme\.example\.org|未核实的联系方式/);
  assert.doesNotMatch(dossier('联系方式'), /12 Example Street|West Coast|our-company\//);
  assert.match(
    dossier('原始字段'),
    /<details class="raw-field"><summary>发现原帖<\/summary>.*facebook\.com/,
  );
  const raw = dossier('原始字段');
  assert.match(raw, /<dt>国家<\/dt><dd>United States<\/dd>/);
  assert.match(raw, /<summary>企业经营产品<\/summary><pre>Roller Blinds\nRoman Blinds<\/pre>/);
  assert.doesNotMatch(raw, /采集原文|We stock Roller Blinds\.|We supply blinds to homeowners\./);
  assert.match(raw, /未填写字段（1 项）.*备注/);
  assert.doesNotMatch(raw, /javascript:/);
  assert.match(renderLibrary('原始字段'), /尚无已保存的档案字段或发现原帖/);
});
