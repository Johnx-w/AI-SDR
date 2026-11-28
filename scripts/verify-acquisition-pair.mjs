// Run once per arm and candidate with a fresh output directory and an isolated library.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [checkout, manifestPath, index, output, browser = 'on'] = process.argv.slice(2);
const candidate = JSON.parse(readFileSync(manifestPath))[Number(index)];
const load = (file) => import(pathToFileURL(resolve(checkout, 'server', file)));
const { createApp } = await load('app.mjs');
const { NativeAcquisition } = await load('native-acquisition.mjs');
assert.ok(process.env.RESEARCH_MODEL_API_KEY && candidate?.url);
assert.ok(['on', 'off'].includes(browser));
mkdirSync(output);
const env = {
  TAVILY_API_KEY: 'fixed-discovery',
  RESEARCH_MODEL_API_KEY: process.env.RESEARCH_MODEL_API_KEY,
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
