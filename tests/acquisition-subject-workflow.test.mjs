import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { NativeAcquisition } from '../server/native-acquisition.mjs';
import { subjectEvidenceWorkflow } from '../server/acquisition-workflow.mjs';
import { withApp } from './helpers/http.mjs';

const scenarios = [
  'direct',
  'supplement',
  'unrelated',
  'parts',
  'blocked',
  'profile',
  'duplicate',
  'wrong_subject',
  'excluded_country',
  'missing_proof',
];
const markets = [
  ['us', 'United States'],
  ['au', 'Australia'],
];
const response = (data) => ({
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }],
});

function casesFor(code, country) {
  return Array.from({ length: 50 }, (_, index) => {
    const kind = scenarios[index % 10];
    const group = Math.floor(index / 10);
    const subject = `${code.toUpperCase()} Roller Business ${kind === 'duplicate' ? group * 10 : index}`;
    const site = `https://${code}-window-works-${kind === 'duplicate' ? group * 10 : index}.example.org`;
    const website =
      site +
      (kind === 'duplicate'
        ? '/products/roller-blinds/'
        : kind === 'direct'
          ? '/en-' + code + '/author/roller-business/'
          : '/');
    const directory = ['profile', 'wrong_subject'].includes(kind);
    const profile = `https://supplier-list.example.net/suppliers/profiles/${(code === 'us' ? 100 : 200) + index}`;
    const identity = `${subject} is a locally owned business based in ${kind === 'excluded_country' ? 'China' : country}.`;
    const line =
      kind === 'parts'
        ? 'We sell spare brackets for roller blinds.'
        : kind === 'unrelated'
          ? 'We organise guided wildlife walking tours.'
          : 'We manufacture made-to-measure roller blinds for commercial windows.';
    return {
      index,
      kind,
      subject,
      website,
      site,
      source: directory ? profile : website,
      profile,
      title: kind === 'wrong_subject' ? `Different Operator ${index}` : subject,
      identity,
      line,
      country: kind === 'excluded_country' ? 'China' : country,
      expected: ['direct', 'supplement', 'profile'].includes(kind)
        ? 'inserted'
        : kind === 'duplicate'
          ? 'duplicate'
          : ['unrelated', 'parts', 'excluded_country'].includes(kind)
            ? 'rejected'
            : 'review',
    };
  });
}

test('100 fixed cases exercise discovery, evidence, review and archive through the normal US/AU jobs entry', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'subject-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    TAVILY_API_KEY: 'fixture',
    DEEPSEEK_API_KEY: 'fixture',
    BATCH_DB_PATH: join(dir, 'acquisition.sqlite'),
    LEAD_LIBRARY_DB_PATH: join(dir, 'archive.sqlite'),
  };
  const fixtures = markets.flatMap(([code, country]) => casesFor(code, country));
  const websites = new Map(
    fixtures.filter(({ kind }) => kind !== 'duplicate').map((x) => [x.site, x]),
  );
  let country, cursor;
  const calls = { models: 0, member: 0, supplement: 0, activity: 0, extracts: [] };
  const native = new NativeAcquisition({
    env,
    fetchImpl: () => {
      throw Error('fixture prohibited network');
    },
    readPage: async (url) => {
      const fixture = websites.get(url.origin);
      if (!fixture) return { http_status: 404 };
      const { kind, line, identity } = fixture;
      if (kind === 'blocked' || (kind === 'direct' && url.pathname.includes('/author/')))
        return { http_status: 403 };
      if (kind === 'direct' && url.pathname === '/')
        return { html: '<p>Global wholesale portal. Find your local operator.</p>' };
      if (kind === 'supplement' && url.pathname === '/') return { html: `<p>${line}</p>` };
      if (kind === 'missing_proof')
        return {
          html: '<p>Welcome to our product catalogue. Get in touch for more information.</p>',
        };
      return { html: `<p>${identity}</p><p>${line}</p>` };
    },
    readScraplingPage: async () => {
      throw Error('fixture prohibited browser');
    },
    providers: {
      web: {
        provider: 'tavily',
        async search({ query, max_results }) {
          if (max_results === 8 && query.startsWith('site:')) {
            const host = query.slice(5).split(/[ /]/)[0];
            const fixture = websites.get('https://' + host);
            if (fixture?.kind === 'supplement' && query.includes('showroom')) {
              calls.supplement++;
              return { results: [{ url: fixture.site + '/company/' }] };
            }
            return { results: [] };
          }
          if (max_results === 6 && query.includes('official website') && query.startsWith('"')) {
            const found = fixtures.find(
              (x) =>
                x.title === query.split('"')[1] && ['profile', 'wrong_subject'].includes(x.kind),
            );
            if (found) {
              calls.member++;
              return { results: [{ url: found.website, title: found.title }] };
            }
          }
          if (max_results !== 20) return { results: [] };
          const selected = fixtures.filter((x) => x.site.includes('https://' + country + '-'));
          const rows = selected.slice(cursor, cursor + 20);
          cursor += 20;
          return {
            results: rows.map((x) => ({ url: x.source, title: x.title })),
            usage: { credits: 1 },
          };
        },
        async extract({ urls }) {
          calls.extracts.push(...urls);
          return { results: [] };
        },
      },
      model: {
        provider: 'deepseek',
        async research({ messages }) {
          calls.models++;
          const { evidence, sources } = JSON.parse(messages[1].content);
          if (sources) {
            calls.activity++;
            return response({
              result: 'relevant',
              reason: '官网自营成品供货',
              sources: sources.map(({ evidence_id }) => evidence_id),
            });
          }
          assert.ok(evidence?.length, 'New job must use pinned proof references');
          const fixture = websites.get(new URL(evidence[0].source_url).origin);
          const supports = (value, quote) => {
            const block = evidence.find((x) => x.text.includes(quote));
            return block ? { value, evidence_id: block.evidence_id } : null;
          };
          const identity = supports(fixture.subject, fixture.identity);
          const trace = supports('business', fixture.identity);
          const admission = supports(
            fixture.kind === 'unrelated'
              ? 'unrelated_operator'
              : fixture.kind === 'parts'
                ? 'component_resale'
                : 'complete_supply',
            fixture.line,
          );
          const product = supports('roller blinds', fixture.line);
          return response({
            company_name: identity,
            entity_type: trace,
            actual_country: supports(fixture.country, fixture.identity),
            admission_facts: admission ? [admission] : [],
            products:
              product && ['unrelated', 'parts'].includes(fixture.kind) === false
                ? [{ ...product, window_use: 'window_covering' }]
                : [],
          });
        },
      },
    },
  });
  const forbid = () => {
    throw Error('replay prohibited production requests or outreach');
  };
  await withApp(
    { env, fetchImpl: forbid, nativeImpl: native, outreachServiceFactory: forbid },
    async (origin) => {
      const root = `${origin}/api/v1`;
      for (const [code, market] of markets) {
        country = code;
        cursor = 0;
        const start = await fetch(root + '/acquisition/jobs', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': 'new-subject-flow-' + code,
          },
          body: JSON.stringify({
            country: market,
            product_scope: 'all',
            query_mode: 'auto',
            target_count: 16,
            research_budget: 50,
            auto_first_touch: false,
          }),
        });
        const { id } = await start.json();
        assert.ok(start.ok && id);
        let job;
        for (let i = 0; i < 240; i++) {
          job = await (await fetch(root + '/acquisition/jobs/' + id)).json();
          if (job.status !== 'running') break;
          await delay(25);
        }
        assert.equal(job.workflowVersion, subjectEvidenceWorkflow);
        assert.notEqual(job.status, 'running');
        const byDiscovery = new Map(
          job.rows.map((row) => [row.discovery_source_url || row.source_url, row]),
        );
        const mismatches = casesFor(code, market).flatMap((fixture) => {
          const row = byDiscovery.get(fixture.source);
          return row?.result === fixture.expected
            ? []
            : [[fixture.source, fixture.expected, row?.result, row?.reason]];
        });
        assert.equal(
          job.rows.length,
          50,
          JSON.stringify({ market, status: job.status, reason: job.reason, mismatches }),
        );
        const actual = job.rows.map((x) => x.result).sort();
        const expected = casesFor(code, market)
          .map((x) => x.expected)
          .sort();
        assert.deepEqual(
          actual,
          expected,
          JSON.stringify(
            job.rows
              .filter((x) => x.result !== 'inserted')
              .map((x) => [x.source_url, x.result, x.reason]),
          ),
        );
        assert.equal(byDiscovery.size, 50);
        for (const fixture of casesFor(code, market)) {
          const row = byDiscovery.get(fixture.source);
          assert.equal(row?.result, fixture.expected, `${fixture.kind} ${fixture.source}`);
          if (fixture.kind === 'profile') assert.equal(row.source_url, fixture.website);
        }
        const expectedNames = casesFor(code, market)
          .filter((x) => x.expected === 'inserted')
          .map((x) => x.subject)
          .sort();
        const archived = (await (await fetch(root + '/leads/real/list')).json()).leads.filter(
          (x) => x.market === market,
        );
        assert.deepEqual(archived.map((x) => x.name).sort(), expectedNames);
        for (const row of job.rows.filter((x) => x.result === 'inserted')) {
          const operation = native.store.get(row.operation_id);
          assert.equal(operation.state, 'completed');
          const proof = operation.proof_research[0];
          assert.ok(proof.model_output);
          const { evidence } = JSON.parse(proof.decision_input);
          assert.ok(evidence.length);
          const discovered = new URL(row.discovery_source_url || row.source_url);
          if (discovered.pathname.includes('/author/'))
            assert.ok(
              evidence.some(
                (entry) => entry.source_url === discovered.origin + '/en-' + code + '/',
              ),
            );
        }
        assert.equal(job.inserted, 15);
      }
    },
  );
  assert.equal(calls.member, 20);
  assert.equal(calls.supplement, 10);
  assert.ok(calls.activity >= 30);
  assert.ok(
    calls.extracts.every((url) =>
      fixtures.every((x) => url !== x.website || !['blocked', 'direct'].includes(x.kind)),
    ),
  );
});
