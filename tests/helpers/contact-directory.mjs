import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app.mjs';
import { seedCustomers } from './customer-library.mjs';
import { contactHandoffFormat } from '../../src/domain/contact-directory.mjs';

const customers = [
  {
    id: 'named',
    name: 'Harbour Blinds',
    host: 'harbour.example.net',
    country: 'Australia',
    email: 'alex@harbour.example.net',
    phone: '+61 2 9374 4000',
  },
  {
    id: 'department',
    name: 'Cove Awnings',
    host: 'cove.example.net',
    country: 'Australia',
    email: 'suppliers@cove.example.net',
  },
  {
    id: 'general',
    name: 'Plain Shades',
    host: 'plain.example.net',
    country: 'New Zealand',
    email: 'info@plain.example.net',
  },
];
const person =
  '<article><h2>Alex Reeves</h2><p>Procurement Manager</p><a href="mailto:alex@harbour.example.net">alex@harbour.example.net</a><a href="tel:+61290002000">+61 2 9000 2000</a></article>';
const department =
  '<article><h2>Supplier Partnerships Team</h2><a href="mailto:suppliers@cove.example.net">suppliers@cove.example.net</a></article>';
const general =
  '<article><h2>General Enquiries</h2><a href="mailto:info@plain.example.net">info@plain.example.net</a></article>';
const pages = new Map([
  [
    'https://harbour.example.net/',
    '<footer><a href="/contact">Contact</a><a href="/showrooms">Showrooms</a><a href="tel:+61290002000">+61 2 9000 2000</a></footer>',
  ],
  ['https://harbour.example.net/contact', person],
  [
    'https://harbour.example.net/showrooms',
    '<article><h2>Alex Reeves</h2><p>Procurement Manager</p><a href="tel:+61293744000">+61 2 9374 4000</a></article>',
  ],
  ['https://cove.example.net/', '<footer><a href="/contact">Contact</a></footer>'],
  ['https://cove.example.net/contact', department],
  ['https://plain.example.net/', '<footer><a href="/contact">Contact</a></footer>'],
  ['https://plain.example.net/contact', general],
]);

const customerFields = (id) => {
  const customer = customers.find((item) => item.id === id);
  return {
    customer_id: id,
    company_name: customer.name,
    company_website: 'https://' + customer.host + '/',
  };
};

export const newFacilitator = {
  ...customerFields('named'),
  status: 'found',
  kind: 'person',
  name: 'Jordan Wells',
  title: 'Category Manager',
  role: 'facilitator',
  source_url: 'https://www.linkedin.com/in/jordan-wells/',
  quote: 'Jordan Wells, Category Manager at Harbour Blinds',
  channels: [
    {
      type: 'linkedin',
      value: 'https://au.linkedin.com/in/jordan-wells/?trk=profile',
      purpose: 'product_category',
      source_url: 'https://www.linkedin.com/in/jordan-wells/',
      quote: 'Jordan Wells, Category Manager at Harbour Blinds',
    },
  ],
};

export function researchReturn() {
  return {
    format: contactHandoffFormat,
    results: [
      newFacilitator,
      {
        ...customerFields('department'),
        status: 'found',
        kind: 'department',
        name: 'Supplier Partnerships Team',
        title: 'Supplier Partnerships Team',
        role: 'buyer',
        source_url: 'https://cove.example.net/contact',
        quote: 'Supplier Partnerships Team',
        channels: [
          {
            type: 'email',
            value: 'suppliers@cove.example.net',
            purpose: 'supplier_partnership',
            source_url: 'https://cove.example.net/contact',
            quote: 'Supplier Partnerships Team — suppliers@cove.example.net',
          },
        ],
      },
      {
        ...customerFields('named'),
        status: 'found',
        kind: 'person',
        name: 'Alex Reeves',
        title: 'Procurement Manager',
        role: 'buyer',
        source_url: 'https://harbour.example.net/contact',
        quote: 'Alex Reeves — Procurement Manager',
        channels: [
          {
            type: 'email',
            value: 'alex.suppliers@harbour.example.net',
            purpose: 'supplier_partnership',
            source_url: 'https://harbour.example.net/contact',
            quote: 'Alex Reeves — alex.suppliers@harbour.example.net',
            note: '只收窗饰配件报价',
          },
        ],
      },
      {
        ...customerFields('named'),
        status: 'found',
        kind: 'person',
        name: 'Terry Other',
        title: 'Procurement Director',
        role: 'buyer',
        source_url: 'https://harbour.example.net/contact',
        quote: 'Terry Other — Procurement Director',
        channels: [
          {
            type: 'phone',
            value: '+61 (2) 9374 4000',
            purpose: 'procurement',
            source_url: 'https://harbour.example.net/contact',
            quote: 'Terry Other — +61 (2) 9374 4000',
          },
        ],
      },
      {
        ...customerFields('general'),
        status: 'found',
        kind: 'department',
        name: 'Procurement',
        title: 'Procurement',
        role: 'buyer',
        source_url: 'https://plain.example.net/contact',
        quote: 'Procurement',
        channels: [
          {
            type: 'email',
            value: 'info@plain.example.net',
            purpose: 'procurement',
            source_url: 'https://plain.example.net/contact',
            quote: 'Procurement — info@plain.example.net',
          },
        ],
      },
      { ...customerFields('general'), status: 'no_result', note: '官网只有通用咨询邮箱' },
      { ...customerFields('general'), customer_id: 'not_in_library', status: 'no_result' },
    ],
  };
}

export async function openContactFixture() {
  const tmp = await mkdtemp(join(tmpdir(), 'contact-directory-'));
  const env = {
    LEAD_LIBRARY_DB_PATH: join(tmp, 'customers.sqlite'),
    BATCH_DB_PATH: join(tmp, 'jobs.sqlite'),
    ACQUISITION_DB_PATH: join(tmp, 'research.sqlite'),
    CUSTOMER_BUSINESS_DB_PATH: join(tmp, 'business.sqlite'),
    BRANDING_CACHE_PATH: join(tmp, 'brand', 'cache.sqlite'),
  };
  seedCustomers(
    env,
    customers.map(({ id, name, host, country, email, phone }) => ({
      record_id: id,
      fields: {
        公司名称: name,
        企业官网: 'https://' + host + '/',
        国家: country,
        企业经营产品: 'roller blinds',
        初评结果: 'B',
        邮箱: email,
        电话: phone || '',
      },
    })),
  );
  const reads = [];
  const app = createApp({
    env,
    brandingOptions: { discover: async () => ({ candidates: [] }) },
    fetchImpl: async () => {
      throw Error('Unexpected external connection from fixture');
    },
    readContactWebsite: async (url) => {
      reads.push(url.href);
      return { html: pages.get(url.href) || '' };
    },
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  env.PORT = String(app.address().port);
  const base = 'http://127.0.0.1:' + env.PORT;
  return {
    base,
    reads,
    close: async () => {
      await app.shutdown();
      await rm(tmp, { recursive: true, force: true });
    },
  };
}
