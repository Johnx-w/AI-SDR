import test from 'node:test';
import assert from 'node:assert/strict';
import { assignContactResponsibilities } from '../server/contact-responsibilities.mjs';
import { buildContactPresentation } from '../src/domain/contact-presentation.mjs';

const url = 'https://buyer.example.org/contact';
const evidence = (kind, value) => ({ kind, value, source_url: url, quote: value });

test('正式岗位只归给同一卡片的姓名及联系方式，重复姓名归并，同一共享号码的冲突可见', () => {
  const email = evidence('email', 'j.doe@buyer.example.org');
  const phone = evidence('phone', '+1 2025550111');
  const extra = evidence('phone', '+1 2025550144');
  const shared = '+1 2025550122';
  const html = `<main><article class="contact-card">
    <h3>Jane Doe</h3><p>Procurement Manager</p>
    <a href="mailto:${email.value}">Email</a><a href="tel:${phone.value}">${phone.value}</a>
    <a href="tel:${shared}">${shared}</a>
   </article><article class="contact-card">
    <h3>Chris Hart</h3><p>Marketing Director</p>
    <a href="tel:${shared}">${shared}</a>
   </article><article class="contact-card">
    <a href="tel:${extra.value}">${extra.value}</a>
   </article></main>`;
  const contactEvidence = assignContactResponsibilities(
    [email, phone, evidence('phone', shared), extra],
    [{ url, content: html }],
    'United States',
  );
  const items = buildContactPresentation({
    email: email.value,
    phone: [phone.value, shared, extra.value].join('\n'),
    contactEvidence,
  }).responsibilities;
  assert.deepEqual(
    items.map(({ group }) => group),
    ['procurement', 'unknown'],
  );
  const jane = items[0].cards[0];
  assert.equal(jane.name, 'Jane Doe');
  assert.equal(jane.original_title, 'Procurement Manager');
  assert.deepEqual(
    jane.entries.map(({ value }) => value),
    [email.value, phone.value],
  );
  assert.deepEqual(
    items[1].cards.map(({ title }) => title),
    ['官网标注待核实', ''],
  );
});

test('同栏依照相邻部门标题切分，邮箱命名线索不冒充官网岗位', () => {
  const sales = evidence('email', 'windows@buyer.example.org');
  const logistics = evidence('phone', '+1 2025550111');
  const html = `<main><div class="elementor-widget-wrap">
    <div><h2>Sales Department</h2></div><div><a href="mailto:${sales.value}">Email</a></div>
    <div><h2>Forwarding Department</h2></div><div><a href="tel:${logistics.value}">${logistics.value}</a></div>
  </div></main>`;
  const contactEvidence = assignContactResponsibilities(
    [sales, logistics],
    [{ url, content: html }],
    'United States',
  );
  const { responsibilities } = buildContactPresentation({
    email: [sales.value, 'marketing@buyer.example.org', 'j.doe@buyer.example.org'].join('\n'),
    phone: logistics.value,
    contactEvidence,
  });
  assert.deepEqual(
    responsibilities.map(({ group }) => group),
    ['marketing', 'sales', 'operations', 'unknown'],
  );
  assert.equal(responsibilities[0].cards[0].inferred, true);
  assert.equal(responsibilities[0].cards[0].name, undefined);
  assert.equal(responsibilities[1].cards[0].title, '销售部');
  assert.equal(responsibilities[2].cards[0].title, '货运部');
});
