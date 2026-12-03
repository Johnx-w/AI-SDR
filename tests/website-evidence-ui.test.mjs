import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildProductWebsiteEvidence } from '../server/product-website-evidence.mjs';
import { loadModule } from './helpers/modules.mjs';

const { WebsiteEvidencePanel } = loadModule(
  new URL('../src/components/WebsiteEvidencePanel.tsx', import.meta.url),
);
const website = 'https://windowshop.example.org/';
const catalog = website + 'collections/blinds';
const product = (value, quote, source_url = catalog) => ({
  field: 'products',
  value,
  quote,
  source_url,
});
const render = (cards) =>
  renderToStaticMarkup(React.createElement(WebsiteEvidencePanel, { cards }));

test('共享换季文案的品类各保留标题，官网图与发布页对应，页面仅展示摘要和来源配图', () => {
  const promo = "It's all about colour this season with bold patterns, metallics...";
  const cards = buildProductWebsiteEvidence(
    {
      website,
      facts: [
        product('Roller Blinds', 'Roller Blinds\n' + promo),
        product('Roman Blinds', 'Roman Blinds\n' + promo),
        product('Roller Blinds', 'Roller Blinds'),
      ],
    },
    [
      {
        url: catalog,
        content:
          '<img alt="Roman Blinds" src="/dummy.png" data-lazyload="/Roman-Blinds.png">' +
          '<img alt="Roller Blinds" src="/Roller-Blinds.jpg"><img alt="Roman Blinds" src="/logo.png">',
      },
    ],
  );
  assert.deepEqual(
    cards.map(({ summary, quotes }) => [summary, quotes]),
    [['官网列出卷帘和罗马帘。', ['Roller Blinds', 'Roman Blinds']]],
  );
  assert.deepEqual(
    cards[0].images.map(({ url, caption, sourceUrl }) => [url, caption, sourceUrl]),
    [
      [website + 'Roller-Blinds.jpg', '卷帘', catalog],
      [website + 'Roman-Blinds.png', '罗马帘', catalog],
    ],
  );
  const html = render(cards);
  assert.match(html, /官网列出卷帘和罗马帘。.*官网出处.*<img/);
  assert.doesNotMatch(
    html,
    /<details|查看原文|<blockquote|colour this season|dummy\.png|logo\.png/,
  );
  assert.match(
    html,
    /<a href="https:\/\/windowshop\.example\.org\/Roller-Blinds\.jpg" target="_blank"/,
  );
});

test('配套服务只归到原文明确对应的产品，保留必要片段', () => {
  const cards = buildProductWebsiteEvidence({
    website,
    facts: [
      product('Roller Blinds', 'Roller Blinds'),
      product('Roman Blinds', 'Roman Blinds'),
      product(
        'Zipscreen® Blinds',
        'Every Zipscreen® blind is unique and custom-made in our factory.',
      ),
      {
        field: 'current_supply_process',
        value: 'installation',
        quote: 'Roller Blinds are available; we measure and install Roman Blinds.',
        source_url: catalog,
      },
      {
        field: 'current_supply_process',
        value: 'installation',
        quote: 'Install a Zipscreen® by our company.',
        source_url: catalog,
      },
    ],
  });
  assert.deepEqual(
    cards.map((card) => card.summary),
    [
      '官网列出卷帘。',
      '官网列出罗马帘，并注明可提供量尺和安装。',
      '官网列出Zipscreen 户外防风帘，并注明可提供按尺寸定制。',
    ],
  );
  assert.deepEqual(cards[1].quotes, ['we measure and install Roman Blinds.']);
  assert.ok(cards.every(({ images }) => !images.length));
});

test('已存官网目录标题可单独证实品类，图片可缺省', () => {
  const cards = buildProductWebsiteEvidence({ website, facts: [] }, [
    {
      url: catalog,
      content: '<h1>Roman Blinds</h1><p>Beautiful for every season</p>',
    },
  ]);
  assert.deepEqual(cards, [
    {
      sourceUrl: catalog,
      summary: '官网列出罗马帘。',
      quotes: ['Roman Blinds'],
      images: [],
    },
  ]);
});

test('无匹配依据或第三方来源的宣传不能生成卡片', () => {
  const cards = buildProductWebsiteEvidence(
    {
      website,
      facts: [
        product('Roller Blinds', 'Discover the latest colours this season'),
        product('Roman Blinds', 'Roman Blinds', 'https://other.example.org/products/'),
        product('Roller Blinds', 'Roller Blinds', 'javascript:alert(1)'),
      ],
    },
    [{ url: catalog, content: '<h1>Get ready for summer</h1><p>Shop now!</p>' }],
  );
  assert.deepEqual(cards, []);
  assert.match(render(cards), /尚无可核对的官网产品证据/);
  assert.doesNotMatch(render(cards), /查看原文|<a\b|<img/);
});

test('按官网同一轮播的产品链接匹配背景图，图文数量或顺序冲突时不猜测', () => {
  const terms = ['Doors with modern decorative panels', 'Mosquito nets', 'Facade blinds'];
  const lead = { website, facts: terms.map((name) => product(name, name, website)) };
  const slides = (items) =>
    '<div class="swiper-wrapper">' +
    items.map((item) => '<a href="/' + item + '/"></a>').join('') +
    '</div>';
  const links = ['exterior-doors', 'facade-blinds'];
  const cards = (other) =>
    buildProductWebsiteEvidence(lead, [
      {
        url: website,
        content: `<section data-settings='{"background_slideshow_gallery":[{"url":"/door.jpg"},{"url":"/shade.webp"}]}'>${slides(links)}${slides(other)}</section>`,
      },
    ]);
  assert.deepEqual(
    cards(links).map((c) => [c.summary, c.images]),
    [
      [
        '官网列出现代装饰面板门和防蚊纱网。',
        [{ url: website + 'door.jpg', sourceUrl: website, caption: '外门' }],
      ],
      [
        '官网列出外墙遮阳百叶帘。',
        [{ url: website + 'shade.webp', sourceUrl: website, caption: '外墙遮阳百叶帘' }],
      ],
    ],
  );
  for (const order of [links.slice(1), links.slice().reverse()])
    assert.deepEqual(
      cards(order).flatMap((c) => c.images),
      [],
    );
});
