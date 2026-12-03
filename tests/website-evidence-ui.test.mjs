import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadModule } from './helpers/modules.mjs';

const { WebsiteEvidencePanel } = loadModule(
  new URL('../src/components/WebsiteEvidencePanel.tsx', import.meta.url),
);
const render = (facts, identityEvidence = []) =>
  renderToStaticMarkup(React.createElement(WebsiteEvidencePanel, { facts, identityEvidence }));

test('企业身份与产品引文按来源页合并，重复引文和链接各展示一次', () => {
  const source = 'https://buyer.example.org/about';
  const original = {
    field: 'company_name',
    value: 'Acme Screens',
    quote: 'This website is operated by Acme Screens.',
    source_url: source,
  };
  const repeated = {
    ...original,
    field: 'entity_type',
    value: 'business',
    quote: '  This website is operated by   Acme Screens. ',
    source_url: 'https://buyer.example.org/terms',
  };
  const product = {
    field: 'core_product',
    value: '电动户外防风帘',
    quote: 'We supply motorized screens for outdoor use.',
    source_url: source,
  };
  const html = render([original, repeated, product], [original]);
  assert.equal(html.split(original.quote).length - 1, 1);
  assert.equal(html.split('href="' + source + '"').length - 1, 1);
  assert.equal(html.split(product.quote).length - 1, 1);
  assert.match(html, /企业身份 · 经营产品/);
  assert.doesNotMatch(html, /业务结论|电动户外防风帘|buyer\.example\.org\/terms|>https:\/\//);
});

test('原文支持不同业务判断时保留两段原文和一个出处', () => {
  const source = 'https://buyer.example.org/factory';
  const html = render([
    {
      field: 'production_model',
      value: 'own_factory',
      quote: 'We operate our own factory.',
      source_url: source,
    },
    {
      field: 'production_model',
      value: 'no_own_factory',
      quote: 'We outsource all manufacturing.',
      source_url: source,
    },
    {
      field: 'demand_products',
      value: '卷帘面料',
      quote: 'We are seeking new suppliers of fabric for roller blinds.',
      source_url: 'https://buyer.example.org/procurement',
    },
  ]);
  assert.match(html, /经营依据/);
  assert.match(html, /We operate our own factory\./);
  assert.match(html, /We outsource all manufacturing\./);
  assert.match(html, /公开采购需求/);
  assert.match(html, /We are seeking new suppliers of fabric for roller blinds\./);
  assert.equal(html.split('href="' + source + '"').length - 1, 1);
  assert.doesNotMatch(html, /卷帘面料|own_factory|自有工厂/);
});

test('使用历史事实的 kind 字段并保留出处，对缺失或危险链接的引文不作展示', () => {
  const html = render([
    {
      kind: 'legal_name',
      value: 'Acme One',
      quote: 'Acme One Ltd, registered under company number 52377.',
      source_url: 'https://buyer.example.org/about',
    },
    {
      field: 'legal_company_name',
      value: 'Acme Two',
      quote: 'Unsafe source could not be verified.',
      source_url: 'javascript:alert(1)',
    },
    {
      field: 'company_name',
      value: 'Acme Three',
      quote: 'No source was saved.',
    },
    {
      field: 'company_name',
      value: 'Acme Four',
      quote: 'Credentials in public links are not supported.',
      source_url: 'https://user:pass@buyer.example.org/about',
    },
  ]);
  assert.match(html, /Acme One Ltd, registered under company number 52377\./);
  assert.match(html, /href="https:\/\/buyer\.example\.org\/about"/);
  assert.equal((html.match(/href=/g) || []).length, 1);
  assert.doesNotMatch(html, /javascript:|Unsafe source|No source was saved|Credentials in public/);
});

test('地址、经营国家、服务地区及概况只在画像场景展示', () => {
  const source_url = 'https://www.sarnawindows.eu/contact_pvc/';
  const address = '76-200 Słupsk, ul. Portowa 16';
  const html = render([
    { field: 'actual_country', value: 'Poland', quote: address, source_url },
    { field: 'address', value: address, quote: address, source_url },
    { field: 'entity_type', value: 'business', quote: address, source_url },
    { field: 'service_areas', value: 'Pomerania', quote: 'We cover Pomerania.', source_url },
    {
      field: 'industry_profile',
      value: '企业介绍',
      quote: 'Our team can describe our company.',
      source_url,
    },
    {
      field: 'products',
      value: 'Facade blinds',
      quote: 'Complete the exterior with our facade blinds.',
      source_url: 'https://www.sarnawindows.eu/facade-blinds/',
    },
  ]);
  assert.match(html, /Complete the exterior with our facade blinds\./);
  assert.doesNotMatch(
    html,
    /Poland|波兰|Portowa 16|Pomerania|team can describe|contact_pvc|服务地区|企业地址/,
  );
});

test('只有字面重复、字段值或链接时显示空状态', () => {
  const source_url = 'https://buyer.example.org/about';
  for (const facts of [
    [],
    [
      { field: 'legal_company_name', value: 'Acme Limited', quote: ' acme  limited ', source_url },
      { field: 'products', value: 'Roller Blinds', source_url },
      { field: 'products', quote: 'https://buyer.example.org/about', source_url },
      {
        field: 'production_model',
        value: 'unknown',
        quote: 'We consulted a designer.',
        source_url,
      },
    ],
  ]) {
    const html = render(facts);
    assert.match(html, /尚无可核对的官网原文/);
    assert.doesNotMatch(html, /href=|Roller Blinds|<blockquote/);
  }
});
