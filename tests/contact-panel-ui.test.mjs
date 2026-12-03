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
const render = (overrides = {}, editable = true) =>
  renderToStaticMarkup(
    React.createElement(ContactPanel, {
      lead: { ...lead, ...overrides },
      ...(editable ? { onSaved() {} } : {}),
    }),
  );
const initialView = (html) =>
  html.replace(/<details\b([^>]*)>([\s\S]*?)<\/details>/g, (all, attributes, content) =>
    /\bopen(?:=|\s|$)/.test(attributes)
      ? all
      : content.match(/<summary\b[^>]*>[\s\S]*?<\/summary>/)?.[0] || '',
  );
const hrefCount = (html, prefix) => (html.match(new RegExp('href="' + prefix, 'g')) || []).length;

test('展示联系与修改入口，重复联系方式合并，分机不同仍各自保留', () => {
  const html = initialView(
    render({
      contactEvidence: [
        ...lead.contactEvidence,
        ...['+1 9726960181', '+1 9726960181 ext. 4'].map((value) => ({
          kind: 'phone',
          value,
          quote: 'Main office.',
          source_url: 'https://buyer.example.org/contact',
          responsibilities: [{ group: 'general', title: '总机' }],
        })),
      ],
    }),
  );
  assert.match(html, /aria-label="修改邮箱 Sales@buyer.example.org"/);
  assert.match(html, /aria-label="添加电话"/);
  assert.equal(hrefCount(html, 'mailto:'), 2);
  assert.equal(hrefCount(html, 'tel:'), 2);
  assert.match(html, /;ext=4/);
  assert.equal((html.match(/href="https:\/\/www\.facebook\.com\/Buyer\/?"/g) || []).length, 1);
});

test('当前联系资料只出现一次，历史引文与采集网址不进入联系方式', () => {
  const html = render();
  assert.doesNotMatch(
    html,
    /来源证据|Email our company|Our sales mailbox|Telephone for the main office|The official Facebook page|Visit our showroom|evidence\.example\.org/,
  );
  assert.doesNotMatch(html, /12 Buyer Road|Sydney Region|企业地址|服务地区/);
});

test('多条联系方式先显示同一客户的前三项', () => {
  const html = render({ email: 'a@buyer.org\nb@buyer.org\nc@buyer.org\nd@buyer.org', phone: '' });
  assert.equal(hrefCount(html, 'mailto:'), 3);
  assert.match(html, /展开其余 1 项/);
  assert.doesNotMatch(html, /d@buyer.org/);
});

test('已清空的邮箱电话保持空值，历史采集记录不重新出现', () => {
  const html = render({ email: '', phone: '', social: [], locationEvidence: [] });
  const visible = initialView(html);
  assert.match(visible, /未记录邮箱或电话/);
  assert.doesNotMatch(visible, /sales@buyer\.example\.org|9726960181/);
  assert.equal(hrefCount(html, 'mailto:'), 0);
  assert.equal(hrefCount(html, 'tel:'), 0);
  assert.doesNotMatch(html, /sales@buyer\.example\.org|Telephone for the main office/);
});

test('无效邮箱电话作为文字保留，不生成危险链接或伪造网站出处', () => {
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
  assert.match(html, /sales@buyer\.example\.org\?bcc=/);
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
    false,
  );
  assert.match(html, /未记录邮箱或电话/);
  assert.doesNotMatch(html, /aria-label="(?:添加|修改)|mailto:|tel:|已核实|已验证/);
});
