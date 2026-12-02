import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { mock } from 'node:test';
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { join } from 'node:path';
import { BatchJobs } from '../server/batch-jobs.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import { seedCustomers } from '../tests/helpers/customer-library.mjs';
import { withApp } from '../tests/helpers/http.mjs';

const scope = createHash('sha256')
  .update(JSON.stringify(['', '']))
  .digest('hex');
const legacy = process.argv.includes('--baseline');
const p95 = (rows) =>
  Number(rows.toSorted((a, b) => a - b)[Math.ceil(rows.length * 0.95) - 1].toFixed(2));
// Aggregated byte-size buckets from the 2026-12-01 read-only snapshot. No production row contents.
const sizeBuckets = [
  [15, 3],
  [16, 5],
  [17, 16],
  [18, 35],
  [19, 39],
  [20, 2],
  [21, 2],
  [22, 5],
  [24, 4],
  [25, 2],
];
const snapshotSizes = sizeBuckets.flatMap(([power, count]) =>
  Array(count).fill(3 * 2 ** (power - 2)),
);
const snapshot = process.argv.includes('--snapshot-shape');
const samples = snapshot ? 20 : 40;
async function runBenchmarks() {
  for (const history of snapshot ? [snapshotSizes.length, 2 * snapshotSizes.length] : [512, 1024]) {
    const folder = mkdtempSync(join(tmpdir(), 'overview-bench-'));
    try {
      const env = {
        BATCH_DB_PATH: join(folder, 'batch.sqlite'),
        LEAD_LIBRARY_DB_PATH: join(folder, 'leads.sqlite'),
      };
      seedCustomers(env, [
        { record_id: 'customer-one', fields: { 公司名称: 'Fixture company', 用户评级: 'A' } },
      ]);
      const jobs = new BatchJobs({ path: env.BATCH_DB_PATH, scope, schedule: false });
      const insert = jobs.db.prepare('INSERT INTO jobs VALUES(?,?,?,?)');
      jobs.db.exec('BEGIN');
      for (let i = 0; i < history; i++) {
        const id = 'job-' + i;
        insert.run(
          id,
          id,
          'fixture',
          JSON.stringify({
            id,
            scope: i % 3 ? scope : 'foreign',
            input: {},
            status: 'completed',
            countPolicy: 'broad-business-v1',
            createdAt: new Date(1700000000000 + i).toISOString(),
            evidence: 'x'.repeat(snapshot ? snapshotSizes[(i * 59) % snapshotSizes.length] : 32768),
          }),
        );
      }
      jobs.db.exec('COMMIT');
      // Simulate a populated database from the prior release, including its first index build.
      jobs.db.exec(
        'DROP INDEX IF EXISTS jobs_overview_card; DROP INDEX IF EXISTS jobs_overview_rank; DROP INDEX IF EXISTS jobs_overview_updated',
      );
      jobs.close();
      const opening = performance.now();
      const reopened = new BatchJobs({ path: env.BATCH_DB_PATH, scope, schedule: false });
      console.log(
        JSON.stringify({ history, openMs: Number((performance.now() - opening).toFixed(2)) }),
      );
      reopened.close();
      const box = { id: 'sales', email: 'sales@example.test', configured: true };
      const out = new OutreachService({ mailboxes: { list: () => [box], send: assert.fail } });
      for (let i = 0; i < 28; i++)
        out.conversations.putMessage(box, {
          messageId: '<msg' + i + '@buyer.test>',
          direction: 'inbound',
          source: 'imap',
          deliveryStatus: 'received',
          from: 'buyer@buyer.test',
          to: box.email,
          toAddresses: [box.email],
          subject: 'Quote ' + i,
          bodyText: 'Please send your price list.',
          occurredAt: new Date(1700000000000 + i * 1000).toISOString(),
        });
      await withApp(
        { env, outreachServiceFactory: () => out, fetchImpl: assert.fail },
        async (root) => {
          // Keep HTTP timing independent of synchronous SQLite work in the server.
          const client = new Worker(new URL(import.meta.url), {
            workerData: { root, history, legacy, samples },
          });
          await new Promise((resolve, reject) => {
            client.once('error', reject);
            client.once('exit', (code) =>
              code === 0 ? resolve() : reject(new Error('Benchmark client exited ' + code)),
            );
          });
        },
      );
      if (!legacy) {
        const inspection = new BatchJobs({ path: env.BATCH_DB_PATH, scope, schedule: false });
        const prepared = mock.method(inspection.db, 'prepare');
        await inspection.overview();
        const statement = prepared.mock.calls
          .map((call) => call.arguments[0])
          .find((sql) => sql.includes('LIMIT 6'));
        prepared.mock.restore();
        const plan = inspection.db
          .prepare('EXPLAIN QUERY PLAN ' + statement)
          .all(scope)
          .map((row) => row.detail);
        assert.match(plan.join(' '), /SEARCH ranked USING INDEX jobs_overview_rank/);
        assert.doesNotMatch(plan.join(' '), /SCAN (?:jobs|ranked)|TEMP B-TREE/);
        console.log(JSON.stringify({ history, plan }));
        inspection.close();
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}
async function measureReads({ root, history, samples, legacy }) {
  async function measure(path, verify) {
    const started = performance.now();
    const response = await fetch(root + path);
    assert.equal(response.status, 200);
    const bytes = await response.arrayBuffer();
    const data = JSON.parse(Buffer.from(bytes).toString());
    const ms = performance.now() - started;
    verify(data);
    return { ms, bytes: bytes.byteLength };
  }
  for (let run = 1; run <= 3; run++) {
    const full = [],
      detail = [],
      page = [];
    for (let i = 0; i < samples + 5; i++) {
      const [a, b] = await Promise.all([
        measure('/api/v1/overview', (data) => {
          assert.equal(data.jobs.length, 6);
          assert.equal(data.sources.acquisition.state, 'ready');
        }),
        measure('/api/v1/leads/real/customer-one?local=1', (data) =>
          assert.equal(data.lead.id, 'customer-one'),
        ),
      ]);
      const c = await measure(
        '/api/v1/overview?positivePage=2' + (legacy ? '' : '&view=positive-replies'),
        (data) => {
          assert.equal(data.positiveReplyPage, 2);
          assert.equal(data.positiveReplies.length, 3);
        },
      );
      if (run === 1 && i === 0)
        console.log(JSON.stringify({ history, cold: { overview: a, detail: b, page: c } }));
      if (i >= 5) {
        full.push(a);
        detail.push(b);
        page.push(c);
      }
    }
    const stats = (rows) => {
      const ms = rows.map((item) => item.ms).toSorted((a, b) => a - b);
      return {
        p95: p95(ms),
        median: Number(((ms[samples / 2 - 1] + ms[samples / 2]) / 2).toFixed(2)),
        max: Number(ms.at(-1).toFixed(2)),
        bytes: rows[0].bytes,
      };
    };
    console.log(
      JSON.stringify({
        history,
        run,
        n: full.length,
        overview: stats(full),
        detail: stats(detail),
        page: stats(page),
      }),
    );
  }
}
if (isMainThread) await runBenchmarks();
else await measureReads(workerData);
