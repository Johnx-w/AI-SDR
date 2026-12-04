import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../server/app.mjs';
import { seedCustomers } from './customer-library.mjs';

const record = (index, country, address) => ({
  record_id: 'export-' + index,
  fields: {
    公司名称: [0, 1].includes(index) ? 'Coral Shades' : `Shades ${index}`,
    企业官网: `https://shades-${index}.example.net/`,
    国家: country,
    详细地址: address,
    客户等级: 'B',
    企业经营产品: 'roller blinds',
    邮箱: `buyer-${index}@example.net`,
    画像JSON: JSON.stringify({
      facts: [
        {
          field: 'products',
          value: 'roller blinds',
          quote: 'Roller blind catalogue. '.repeat(100),
        },
      ],
    }),
  },
});

export async function openExportFixture(t, size = 122) {
  const directory = await mkdtemp(join(tmpdir(), 'customer-exports-'));
  const env = {
    LEAD_LIBRARY_DB_PATH: join(directory, 'customers.sqlite'),
    CUSTOMER_BUSINESS_DB_PATH: join(directory, 'business.sqlite'),
    BATCH_DB_PATH: join(directory, 'jobs.sqlite'),
    ACQUISITION_DB_PATH: join(directory, 'acquisition.sqlite'),
    BRANDING_CACHE_PATH: join(directory, 'branding.sqlite'),
  };
  const records = Array.from({ length: size }, (_, index) =>
    record(index, index < 104 ? 'Australia' : 'New Zealand'),
  );
  seedCustomers(env, [...records, record(-1, 'Australia')]);
  const seed = new DatabaseSync(env.LEAD_LIBRARY_DB_PATH);
  try {
    seed.exec(`UPDATE lead_library_customers
      SET summary=json_set(summary,'$.developmentEligible',json('false')),
          detail=json_set(detail,'$.developmentEligible',json('false'))
      WHERE record_id='export--1'`);
  } finally {
    seed.close();
  }
  const servers = new Set();
  async function start(overrides = {}) {
    const options = { ...env, ...overrides };
    const app = createApp({
      env: options,
      fetchImpl: async () => {
        throw new Error('Unexpected external connection');
      },
      brandingOptions: { discover: async () => ({ candidates: [] }) },
    });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    options.PORT = String(app.address().port);
    servers.add(app);
    return {
      base: 'http://127.0.0.1:' + options.PORT,
      close: async () => {
        await app.shutdown();
        servers.delete(app);
      },
    };
  }
  t.after(async () => {
    await Promise.all([...servers].map((app) => app.shutdown()));
    await rm(directory, { recursive: true, force: true });
  });
  function changeDirectory(id, corrupt) {
    const db = new DatabaseSync(env.LEAD_LIBRARY_DB_PATH);
    try {
      const { scope } = db.prepare('SELECT scope FROM lead_library_customers LIMIT 1').get();
      if (corrupt)
        db.prepare('INSERT INTO lead_contact_directory VALUES(?,?,?)').run(scope, id, '{');
      else
        db.prepare('DELETE FROM lead_contact_directory WHERE scope=? AND record_id=?').run(
          scope,
          id,
        );
    } finally {
      db.close();
    }
  }
  return {
    records,
    start,
    changeDirectory,
    add: (id, country = 'Australia', address) => seedCustomers(env, [record(id, country, address)]),
  };
}
