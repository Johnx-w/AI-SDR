import assert from 'node:assert/strict';
import test from 'node:test';
import { createAnySearchEvidenceReader } from '../server/anysearch-evidence.mjs';

const root = 'https://window.example.org/';
const about = root + 'about/';
const listing = root + 'products/';
const product = listing + 'shades/';
const wrong = 'https://wrong.example.org/products/';
const text =
  'We supply independently verified custom roller shades and blinds for commercial buildings, schools, hotels and residents. Our business makes each product to specifications.';
const body = (links) =>
  text + '\n\n' + links.map((url) => '[Website information](' + url + ')').join('\n');
const ok = (data) => Response.json({ code: 0, data });

test('AnySearch finds a same-site product page and excludes search text and broad navigation from evidence', async () => {
  const trace = [];
  const pages = new Map([
    [root, body([about])],
    [listing, body([product, listing + 'cubicle-curtains/', wrong])],
    [product, body([listing])],
    [about, body([root])],
  ]);
  const read = createAnySearchEvidenceReader({
    apiKey: 'test-only',
    fetchImpl: async (url, options) => {
      assert.match(url, /^https:\/\/api\.anysearch\.com\/v1\/(?:search|extract)$/);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer test-only');
      const args = JSON.parse(options.body);
      trace.push(args.url || args.query);
      if (url.endsWith('/search'))
        return ok({
          results: [
            { url: wrong, content: 'must never become evidence' },
            { url: listing + '?srsltid=trace', snippet: 'must never become evidence' },
            { url: about },
          ],
        });
      return ok({ url: args.url, title: 'Window business', content: pages.get(args.url) });
    },
  });
  const result = await read([root]);
  assert.deepEqual(trace, [
    root,
    'site:window.example.org commercial window treatments products',
    about,
    listing,
    product,
  ]);
  assert.deepEqual(
    result.map(({ url, status }) => [url, status]),
    [
      [root, 'ok'],
      [about, 'ok'],
      [listing, 'navigation'],
      [product, 'ok'],
    ],
  );
  assert.equal(result[2].content, undefined);
  assert.equal(result[3].content, pages.get(product));
});

test('an echoed URL alone, a challenge or an over-quota error cannot become evidence', async () => {
  for (const res of [
    ok({ url: root, content: body([wrong]) }),
    ok({ url: root, content: 'Verify you are human.\n' + body([root]) }),
    ok({ url: wrong, content: body([root]) }),
  ]) {
    const reader = createAnySearchEvidenceReader({ fetchImpl: async () => res });
    const [out] = await reader([root]);
    assert.equal(out.status, 'empty');
    assert.equal(out.content, undefined);
  }
  let calls = 0;
  const quota = createAnySearchEvidenceReader({
    fetchImpl: async () => {
      calls++;
      return new Response('fake generated password and key should not be read', { status: 402 });
    },
  });
  const out = await quota([root, about]);
  assert.equal(calls, 1);
  assert.ok(out.every((page) => page.failure_reason === 'anysearch_quota' && !page.content));
});
