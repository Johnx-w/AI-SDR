// Run once per arm and candidate with a fresh output directory and an isolated library.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [checkout, manifestPath, index, output, browser = 'on'] = process.argv.slice(2);
const candidate = JSON.parse(readFileSync(manifestPath))[Number(index)];
const load = (file) => import(pathToFileURL(resolve(checkout, 'server', file)));
const { createApp } = await load('app.mjs');
const { NativeAcquisition } = await load('native-acquisition.mjs');
const frozen = process.env.ACQUISITION_REPLAY_DB;
assert.ok((frozen || process.env.RESEARCH_MODEL_API_KEY) && candidate?.url);
const pages = [],
  responses = new Map();
if (frozen) {
  const db = new DatabaseSync(frozen, { readOnly: true });
  try {
    for (const row of db.prepare('SELECT data FROM acquisition_page_snapshots').all())
      pages.push(JSON.parse(row.data));
    const op = JSON.parse(
      db
        .prepare(
          "SELECT data FROM acquisition_operations WHERE json_type(data,'$.research_response') IS NOT NULL LIMIT 1",
        )
        .get().data,
    );
    responses.set('extraction', op.research_response);
    for (const row of db.prepare('SELECT response FROM research_model_responses').all()) {
      const response = JSON.parse(row.response);
      if (JSON.parse(response.output[0].content[0].text).result)
        responses.set('activity', response);
    }
  } finally {
    db.close();
  }
}
assert.ok(['on', 'off'].includes(browser));
mkdirSync(output);
const env = {
  TAVILY_API_KEY: 'fixed-discovery',
  RESEARCH_MODEL_API_KEY: frozen ? 'local-replay' : process.env.RESEARCH_MODEL_API_KEY,
  RESEARCH_MODEL_MODEL: 'deepseek-v4-flash',
  RESEARCH_MODEL_MAX_OUTPUT_TOKENS: '4096',
  SCRAPLING_PYTHON: process.env.SCRAPLING_PYTHON,
  BATCH_DB_PATH: join(output, 'jobs.sqlite'),
  LEAD_LIBRARY_DB_PATH: join(output, 'leads.sqlite'),
};
let queries = 0,
  fallbacks = 0,
  modelCalls = 0,
  outbound = 0;
const usage = [];
const fetchImpl = async (url, options) => {
  if (url === 'https://api.tavily.com/search')
    return Response.json({
      results: ++queries === 1 ? [{ url: candidate.url, title: candidate.subject }] : [],
      usage: { credits: 0 },
    });
  if (url === 'https://api.tavily.com/extract') {
    fallbacks++;
    return Response.json({ results: [], usage: { credits: 0 } });
  }
  assert.equal(url, 'https://api.deepseek.com/responses');
  if (modelCalls >= 5)
    return Response.json({ error: { message: 'isolated model cap' } }, { status: 400 });
  modelCalls++;
  if (frozen) {
    const input = JSON.parse(JSON.parse(options.body).input[1].content);
    const response = responses.get(input.sources ? 'activity' : 'extraction');
    return response
      ? Response.json(response)
      : Response.json({ error: { message: 'no recorded model response' } }, { status: 400 });
  }
  const response = await fetch(url, options);
  const data = await response
    .clone()
    .json()
    .catch(() => ({}));
  usage.push({ status: response.status, model: data.model, usage: data.usage ?? null });
  return response;
};
const nativeImpl = new NativeAcquisition({
  env,
  fetchImpl,
  ...(frozen && {
    readPage: async (url) => ({
      html: pages.find((p) => p.method === 'node' && p.requested_url === url.href)?.content || '',
    }),
    readScraplingPage: async (url) =>
      pages.find((p) => p.method === 'scrapling' && p.requested_url === String(url)) || {
        status: 'unavailable',
      },
  }),
  ...(browser === 'off' ? { readScraplingPage: async () => ({ status: 'unavailable' }) } : {}),
});
const app = createApp({
  env,
  fetchImpl,
  nativeImpl,
  outreachServiceFactory: () => {
    outbound++;
    throw Error('Outbound disabled for acquisition acceptance');
  },
});
await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
const api = 'http://127.0.0.1:' + app.address().port + '/api/v1';
const start = performance.now();
try {
  const response = await fetch(api + '/acquisition/jobs', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'fixed-pair' },
    body: JSON.stringify({
      country: 'Australia',
      product: 'roller blinds',
      query_mode: 'auto',
      target_count: 1,
      auto_first_touch: false,
    }),
  });
  const { id } = await response.json();
  assert.ok(id);
  let job;
  do {
    await delay(100);
    job = await (await fetch(api + '/acquisition/jobs/' + id)).json();
  } while (job.status === 'running' && performance.now() - start < 600000);
  assert.notEqual(job.status, 'running');
  const leads = (await (await fetch(api + '/leads/real/list')).json()).leads;
  const rows = job.rows.map((row) => {
    const op = row.operation_id && nativeImpl.store.get(row.operation_id);
    return {
      result: row.result,
      reason: row.reason,
      name: row.name,
      attempts: op?.collection_attempts || [],
      facts: op?.research?.facts || [],
      trace: op?.research_trace,
    };
  });
  const metrics = {
    candidate,
    browser,
    elapsedMs: Math.round(performance.now() - start),
    nodePeakKiB: process.resourceUsage().maxRSS,
    status: job.status,
    reason: job.reason,
    leads: leads.map((l) => ({ id: l.id, name: l.name, website: l.website })),
    queries,
    fallbacks,
    modelCalls,
    usage,
    outbound,
    rows,
  };
  writeFileSync(join(output, 'result.json'), JSON.stringify(metrics, null, 2));
  console.log(candidate.subject, browser, job.status, leads.length, metrics.elapsedMs);
} finally {
  await new Promise((resolve) => app.close(resolve));
}
