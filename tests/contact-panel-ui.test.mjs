import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadModule } from './helpers/modules.mjs';

const { ContactPanel } = loadModule(new URL('../src/components/ContactPanel.tsx', import.meta.url));
const lead = {
  id: 'rec-contact-presentation',
  name: 'Buyer Screens',
  contact: '采购部联系人',
  email: 'Sales@buyer.example.org\nsales@buyer.example.org\nsupport@buyer.example.org',
  phone: '+1 (972) 696-0181\n+1 9726960181\n0019726960181\n+1 9726960181 ext. 4',
  website: 'https://buyer.example.org/research-page',
  address: '12 Buyer Road',
  serviceAreas: 'Sydney Region',
  contactEvidence: [
    {
      kind: 'email',
      value: 'sales@buyer.example.org',
      quote: 'Email our company sales office.',
      source_url: 'https://evidence.example.org/contact',
    },
    {
      kind: 'email',
      value: 'sales@buyer.example.org',
      quote: 'Our sales mailbox is listed on the team page.',
      source_url: 'https://evidence.example.org/team',
    },
    {
      kind: 'email',
      value: 'sales@buyer.example.org',
      quote: 'Email our company sales office.',
      source_url: 'https://evidence.example.org/contact',
    },
    {
      kind: 'phone',
      value: '+1 9726960181',
      normalized: '+19726960181',
      quote: 'Telephone for the main office.',
      source_url: 'https://evidence.example.org/office',
    },
  ],
  social: [
    {
      platform: 'Facebook',
      url: 'https://www.facebook.com/Buyer',
      quote: 'The official Facebook page.',
      source_url: 'https://evidence.example.org/social',
    },
    {
      platform: 'Facebook',
      url: 'https://www.facebook.com/Buyer/',
      quote: 'The official Facebook page.',
      source_url: 'https://evidence.example.org/social',
    },
  ],
  locationEvidence: [
    {
      street: '12 Buyer Road',
      city: 'Sydney',
      region: 'NSW',
      quote: 'Visit our showroom at 12 Buyer Road.',
      source_url: 'https://evidence.example.org/showroom',
    },
    {
      street: '12 Buyer Road',
      city: 'Sydney',
      region: 'NSW',
      quote: 'Visit our showroom at 12 Buyer Road.',
      source_url: 'https://evidence.example.org/showroom',
    },
  ],
};
const render = (overrides = {}, directory) =>
  renderToStaticMarkup(
    React.createElement(ContactPanel, {
      lead: { ...lead, ...overrides },
      directory,
    }),
  );
const hrefCount = (html, prefix) => (html.match(new RegExp('href="' + prefix, 'g')) || []).length;

test('社媒图标、邮箱、电话依次显示，推测和无归属渠道不进入页面', () => {
  const html = render({
    contactEvidence: [
      ...lead.contactEvidence,
      {
        kind: 'form',
        value: 'https://buyer.example.org/send',
        source_url: 'https://buyer.example.org/send',
      },
      {
        kind: 'phone',
        value: '+1 9726960181',
        responsibilities: [{ group: 'sales', title: '销售部' }],
        source_url: 'https://buyer.example.org/contact',
      },
    ],
  });
  assert.match(html, /社交账号[\s\S]*aria-label="邮箱"[\s\S]*aria-label="电话"/);
  assert.match(html, /aria-label="Facebook · Buyer"[^>]*target="_blank"[^>]*><svg/);
  assert.equal(hrefCount(html, 'mailto:'), 0);
  assert.equal(hrefCount(html, 'tel:'), 1);
  assert.equal(hrefCount(html, 'https://www.facebook.com/Buyer'), 1);
  assert.match(html, /销售部/);
  assert.doesNotMatch(html, /未核实的联系方式|推测|用途待确认|;ext=4|@buyer.example.org/);
  assert.doesNotMatch(
    html,
    /业务联系表单|buyer\.example\.org\/send|12 Buyer Road|Sydney Region|服务地区|企业地址/,
  );
  assert.doesNotMatch(html, /<details open/);
});

test('复核和原始采集共用一条渠道，明确用途优先于邮箱名推测，旧官网不进入当前联系方式', () => {
  const owner = {
    name: 'Avery Smith',
    title: 'Buyer',
    channels: [
      { type: 'email', value: 'sales@buyer.example.org', purpose: 'procurement', exclusion: '' },
    ],
  };
  const html = render(
    {},
    {
      owners: [owner],
      archived_owners: [
        { name: 'Old', channels: [{ type: 'email', value: 'old@buyer.example.org' }] },
      ],
    },
  );
  assert.equal(hrefCount(html, 'mailto:'), 1);
  assert.match(html, /采购[\s\S]*Avery Smith · Buyer/);
  assert.doesNotMatch(html, /销售邮箱 · 推测|mailto:old/);
  assert.doesNotMatch(html, /未核实的联系方式|old@buyer.example.org/);
});

test('通用邮箱的复核分类保留官网明确标注的职责', () => {
  const value = 'info@buyer.example.org';
  const html = render(
    {
      email: value,
      phone: '',
      contact: '',
      contactEvidence: [
        {
          kind: 'email',
          value,
          responsibilities: [{ group: 'management', title: '董事会秘书处' }],
        },
      ],
    },
    {
      owners: [],
      review: {
        entries: [
          {
            type: 'email',
            value,
            duty: '董事会秘书处',
            source_url: 'https://buyer.example.org/team',
            purpose: 'unknown',
          },
        ],
      },
    },
  );
  assert.match(html, /董事会秘书处/);
  assert.doesNotMatch(html, /通用咨询|推测/);
  assert.equal(hrefCount(html, 'mailto:'), 1);
});

test('长列表保留全部邮箱，默认折叠其余项', () => {
  const html = render({
    email: 'a@buyer.org\nb@buyer.org\nc@buyer.org\nd@buyer.org\ne@buyer.org',
    contactEvidence: [...'abcde'].map((letter) => ({
      kind: 'email',
      value: letter + '@buyer.org',
      source_url: 'https://buyer.org/contact',
      responsibilities: [{ group: 'procurement', title: '采购' }],
    })),
    phone: '',
  });
  assert.equal(hrefCount(html, 'mailto:'), 5);
  assert.match(html, /其余 1 条邮箱[\s\S]*e@buyer.org/);
});

test('已清空的邮箱电话保持空值，历史采集记录不重新出现', () => {
  const html = render({ email: '', phone: '', social: [], locationEvidence: [] });
  const visible = html;
  assert.match(visible, /暂无邮箱[\s\S]*暂无电话/);
  assert.doesNotMatch(visible, /sales@buyer\.example\.org|9726960181/);
  assert.equal(hrefCount(html, 'mailto:'), 0);
  assert.equal(hrefCount(html, 'tel:'), 0);
  assert.doesNotMatch(html, /sales@buyer\.example\.org|Telephone for the main office/);
});

test('无效邮箱电话不显示，不生成危险链接或伪造网站出处', () => {
  const html = render({
    email: 'sales@buyer.example.org?bcc=other@example.org',
    phone: '+1 9726960181?foo=bar',
    social: [],
    locationEvidence: [],
    contactEvidence: [
      {
        kind: 'email',
        value: 'old@buyer.example.org',
        quote: 'Original source still retained.',
        source_url: 'javascript:alert(1)',
      },
      {
        kind: 'email',
        value: 'none@buyer.example.org',
        quote: 'Source link was not recorded.',
        source_url: '',
      },
    ],
  });
  assert.equal(hrefCount(html, 'mailto:'), 0);
  assert.equal(hrefCount(html, 'tel:'), 0);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.doesNotMatch(html, /sales@buyer\.example\.org\?bcc=/);
  assert.doesNotMatch(html, /javascript:alert/);
  assert.doesNotMatch(html, /href="https:\/\/buyer\.example\.org\/research-page"/);
});

test('只读或资料为空时仍展示邮箱电话空态，不生成修改权限或历史联系方式', () => {
  const html = render(
    {
      email: '',
      phone: '',
      contact: '',
      address: '',
      serviceAreas: '',
      social: [],
      locationEvidence: [],
      contactEvidence: [],
    },
    undefined,
  );
  assert.match(html, /暂无邮箱[\s\S]*暂无电话/);
  assert.doesNotMatch(html, /aria-label="(?:添加|修改)|mailto:|tel:|已核实|已验证/);
});

test('同平台多个不同链接直接显示账号名，旧复核中的错链邮箱不再重复显示', () => {
  const url = lead.website;
  const social = ['Buyer', 'BuyerBlinds'].map((name) => ({
    ...lead.social[0],
    url: 'https://www.facebook.com/' + name,
  }));
  const emailChecks = [
    { value: 'sales@buyer.example.org', status: 'link_only' },
    { value: 'support@buyer.example.org', status: 'mismatch', url },
    { value: 'info@buyer.example.org', status: 'company', url },
  ];
  const entries = emailChecks
    .slice(0, 2)
    .map(({ value }) => ({ type: 'email', value, source_url: url, duty: '窗饰业务联系' }));
  const html = render({ social, emailChecks }, { owners: [], review: { entries } });
  assert.match(html, /<span>Buyer<\/span>.*<span>BuyerBlinds<\/span>/);
  assert.doesNotMatch(html, /mailto:sales@/);
  assert.match(html, /mailto:support@.*发送前请核对/);
  assert.match(html, /公司总邮箱.*mailto:info@/);
  const refreshed = render(
    { emailChecks },
    { owners: [], review: { entries: [], emailLinksChecked: true } },
  );
  assert.equal(hrefCount(refreshed, 'mailto:'), 0);
});
