import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { acquisitionResourceBudgetExhausted } from '../server/acquisition-budget.mjs';
import { acquisitionEvidenceVersion } from '../server/acquisition-evidence-selection.mjs';
import { NativeAcquisition } from '../server/native-acquisition.mjs';

const options = {
  unified: true,
  subjectFlow: true,
  orchestrated: true,
  allowFallback: true,
  preferAdvanced: true,
  target: { product_scope: 'all' },
};

function harness(t, readPage, web = {}, readBrowser) {
  const calls = [];
  const unexpected =
    (channel) =>
    async (...args) => {
      calls.push([channel, ...args]);
      assert.fail('Unexpected acquisition work: ' + channel);
    };
  const native = new NativeAcquisition({
    env: {
      ACQUISITION_SCRAPLING_ENABLED: 'true',
      ACQUISITION_ANYSEARCH_FALLBACK: 'true',
    },
    readPage: async (url) => {
      calls.push(['direct', url.href]);
      return readPage(url.href);
    },
    readAnySearchEvidence: unexpected('live alternate'),
    readScraplingPage: readBrowser
      ? async (url) => {
          calls.push(['browser', url]);
          return readBrowser(url);
        }
      : unexpected('browser'),
    providers: {
      web: {
        provider: 'tavily',
        extract: unexpected('extract'),
        search: unexpected('search'),
        ...web,
      },
    },
  });
  t.after(() => native.close());
  return { native, calls };
}

function capture(store, url, text, capturedAt, { finalUrl = url } = {}) {
  store.savePageSnapshot({
    requested_url: url,
    final_url: finalUrl,
    acquired_at: new Date(capturedAt).toISOString(),
    method: 'external',
    status: 'ok',
    content: text,
    content_hash: createHash('sha256').update(text).digest('hex'),
    evidence_version: acquisitionEvidenceVersion,
    gaps: [],
  });
}

test('retained official product proof is available to an independent request without accessing a denied website again', async (t) => {
  const { native, calls } = harness(t, async () => ({ http_status: 403 }));
  const source = 'https://harbour-roller.example.org/quote';
  const retained = 'https://harbour-roller.example.org/products/roller-blinds/';
  const unrelated = 'https://harbour-roller.example.org.other.net/products/roller-blinds/';
  const changed = 'https://harbour-roller.example.org/contact/';
  const stale = 'https://harbour-roller.example.org/company/legal/';
  const now = Date.now();
  const proof = 'Harbour Roller is based in Perth and supplies made-to-measure roller blinds.';
  capture(native.store, retained, proof, now);
  capture(native.store, unrelated, 'External proof must not appear.', now);
  capture(native.store, changed, 'The final authority differs.', now, {
    finalUrl: 'https://www.harbour-roller.example.org/contact/',
  });
  capture(native.store, stale, 'This proof has expired.', now - 25 * 60 * 60_000);
  assert.deepEqual(native.store.retainedAuthorityPageUrls(source, { now }).sort(), [
    changed,
    retained,
  ]);
  const result = await native.collect(source, { ...options, now });
  assert.match(result.page_text, new RegExp(proof));
  assert.doesNotMatch(result.page_text, /External proof|final authority differs|has expired/);
  assert.ok(result.collection_attempts.some((a) => a.reused && a.final_url === retained));
  assert.deepEqual(calls, [
    ['direct', 'https://harbour-roller.example.org/'],
    ['direct', source],
  ]);
});

test('two explicit denials stop live collection and empty ownership hints cannot trigger external detours', async (t) => {
  const home = 'https://township-shades.example.org/';
  const showroom = home + 'showroom';
  const { native, calls } = harness(t, async () => ({ http_status: 403 }));
  await assert.rejects(
    native.collect(showroom, {
      ...options,
      onRelatedWebsite: {
        hints: () => [],
        read: () => assert.fail('Unsubstantiated cross-site ownership request'),
      },
    }),
    (error) =>
      error.collection_attempts?.filter((a) => a.failure_reason === 'origin_access_denied')
        .length === 2,
  );
  assert.deepEqual(calls, [
    ['direct', home],
    ['direct', showroom],
  ]);
});

test('third-party company listings cannot trigger a cross-site evidence request', async (t) => {
  const home = 'https://township-shades.example.org/';
  const showroom = home + 'showroom';
  const catalogue = 'https://directory-hub.example.net/knowledge/company/123/';
  const { native, calls } = harness(t, async () => ({ http_status: 403 }), {
    search: async ({ query }) => {
      calls.push(['search', query]);
      return { results: [{ url: catalogue, title: 'Township Shades – Company Profile' }] };
    },
  });
  await assert.rejects(
    native.collect(showroom, {
      ...options,
      onRelatedWebsite: {
        hints: () => ['Township Shades'],
        read: () => assert.fail('A listing only suggests a lead and cannot prove ownership'),
      },
    }),
    (error) => error.collection_attempts?.length === 2,
  );
  assert.deepEqual(
    calls.map(([method]) => method),
    ['direct', 'direct', 'search'],
  );
});

test('a denied landing page leaves useful official navigation and legal proof available to other requirements', async (t) => {
  const home = 'https://seaside-curtains.example.net/';
  const source = home + 'products/roller-blinds';
  const terms = home + 'terms-conditions';
  const productMenu = Array.from(
    { length: 36 },
    (_, index) => `<a href="/products/shutters-${index}">Shutters ${index}</a>`,
  ).join('');
  const supplies =
    'Seaside Curtains supplies Australian businesses with made-to-measure roller blinds.';
  const operates = 'Anchor Interiors Pty Ltd trades as Seaside Curtains.';
  const { native, calls } = harness(t, async (url) => {
    if (url === home) return { redirect: '/access' };
    if (url === home + 'access') return { http_status: 403 };
    if (url === source)
      return {
        html: `<p>${supplies}</p>${productMenu}<footer>
          <a href="/terms-conditions">Trading terms</a><a href="/about">About us</a></footer>`,
      };
    if (url === terms) return { html: `<p>${operates}</p>` };
    return { html: '<p>We also supply shutters.</p>' };
  });
  const result = await native.collect(source, options);
  assert.match(result.page_text, new RegExp(supplies));
  assert.doesNotMatch(result.page_text, /trades as/);
  const supplemented = await result.supplement('missing_archive_identity');
  assert.match(supplemented.page_text, new RegExp(operates));
  assert.equal(
    supplemented.collection_attempts.find((a) => a.final_url === terms).reason,
    'targeted_search',
  );
  assert.ok(calls.every(([lane]) => lane === 'direct'));
  assert.equal(calls.filter(([, url]) => url === home).length, 1);
});

test('a direct-read resource shortfall preserves available proof and causes no paid fallback without it', async (t) => {
  const home = 'https://river-awnings.example.com/';
  const empty = 'https://other-awning.example.org/';
  const { native, calls } = harness(t, async () => assert.fail('must use budget-aware adapter'));
  const now = Date.now();
  capture(
    native.store,
    home + 'products/awnings',
    'River Awnings manufactures custom awnings.',
    now,
  );
  const readDirect = async () => {
    throw acquisitionResourceBudgetExhausted('directReads');
  };
  const retained = await native.collect(home, { ...options, now, readDirect });
  assert.match(retained.page_text, /River Awnings manufactures/);
  await assert.rejects(native.collect(empty, { ...options, now, readDirect }), {
    code: 'ACQUISITION_RESOURCE_BUDGET',
    lane: 'directReads',
  });
  assert.deepEqual(calls, []);
});

test('usable home proof defers supplemental site extraction until an operating gap needs the page', async (t) => {
  const home = 'https://ridge-shutters.example.com/';
  const catalog = home + 'products';
  const manufacturing = 'Ridge Shutters manufactures hardwood plantation shutters.';
  const { native, calls } = harness(
    t,
    async (url) =>
      url === home
        ? { html: '<p>Ridge Shutters operates in Ohio.</p><a href="/products">Products</a>' }
        : { html: '<p>Enable JavaScript.</p>' },
    {
      extract: async ({ urls }) => {
        calls.push(['extract', ...urls]);
        return { results: [{ url: catalog, raw_content: manufacturing }] };
      },
    },
    async () => ({ status: 'unavailable' }),
  );
  const result = await native.collect(home, options);
  assert.match(result.page_text, /Ridge Shutters operates in Ohio/);
  assert.deepEqual(calls, [
    ['direct', home],
    ['direct', catalog],
  ]);
  const supplemented = await result.supplement('missing_operating_evidence');
  assert.match(supplemented.page_text, new RegExp(manufacturing));
  assert.deepEqual(calls.slice(2), [
    ['browser', catalog],
    ['extract', catalog],
  ]);
});

test('an enabled browser can recover a first-party shell when no usable base proof exists', async (t) => {
  const home = 'https://orchard-shades.example.org/';
  const { native, calls } = harness(
    t,
    async () => ({ html: '<p>Enable JavaScript.</p>' }),
    {
      extract: async ({ urls }) => {
        calls.push(['extract', ...urls]);
        return { results: [] };
      },
    },
    async (url) => ({
      status: 'ok',
      final_url: url,
      content: '<p>Orchard Shades manufactures roller shades for commercial windows.</p>',
    }),
  );
  const result = await native.collect(home, options);
  assert.match(result.page_text, /Orchard Shades manufactures/);
  assert.deepEqual(calls, [
    ['direct', home],
    ['extract', home],
    ['browser', home],
  ]);
});
