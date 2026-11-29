import { websiteScope } from './website-metadata.mjs';
import { hasUsableResearchText, researchPageText } from './research-pages.mjs';

const endpoint = 'https://api.anysearch.com';
const businessPage = /(?:^|[/-])(?:commercial|trade|wholesale|contractors?)(?:$|[./_-])/i;
const productPage =
  /\/(?:products?\/[^/]+|(?:custom-)?window-[^/]+|custom-design-installation-service)\/?$/i;
const productIndex = /^\/products?\/?$/i;
const unrelatedProduct = /\b(?:cubicle|hospital-curtain|stage|shower|accessories|hardware)\b/i;
const maxBytes = 512 * 1024;

function priority(path) {
  if (unrelatedProduct.test(path) || /(?:^|\/)(?:how-to-|blog\/|news\/|resources\/)/i.test(path))
    return 0;
  if (businessPage.test(path)) return 10;
  if (productPage.test(path)) return /shades|window/i.test(path) ? 9 : 8;
  if (/about/i.test(path)) return 7;
  if (productIndex.test(path)) return 6;
  if (/contact/i.test(path)) return 4;
  return 0;
}

function ownedLinks(content, site) {
  const matches = content.matchAll(/(?:\]\(|\bhref\s*=\s*["'])(https:\/\/[^<>"'\s)]+)/gi);
  return [
    ...new Set(
      [...matches]
        .map((item) => websiteScope(item[1]))
        .filter(
          (link) =>
            link?.domain === site.domain &&
            !/\.(?:pdf|zip|jpe?g|png|gif|svg|webp|css|js|woff2?)$/i.test(link.path),
        )
        .map((link) => link.url),
    ),
  ];
}

async function readJson(response) {
  if (!response.body) throw new Error('missing AnySearch response');
  const reader = response.body.getReader(),
    chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
      size += value.byteLength;
      if (size > maxBytes) throw new Error('AnySearch response too large');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createAnySearchEvidenceReader({ fetchImpl = fetch, apiKey } = {}) {
  let unavailableUntil = 0;
  async function request(kind, body, signal) {
    if (unavailableUntil > Date.now())
      return { status: 'unavailable', failure_reason: 'anysearch_quota' };
    try {
      const timeout = AbortSignal.timeout(6500);
      const res = await fetchImpl(endpoint + '/v1/' + kind, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}),
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        // Anonymous quota errors may contain generated credentials.
        await res.body?.cancel();
        if ([401, 402, 403, 429].includes(res.status)) {
          unavailableUntil = Date.now() + 60_000;
          return { status: 'unavailable', failure_reason: 'anysearch_quota' };
        }
        return res.status === 422
          ? { status: 'empty', failure_reason: 'anysearch_no_body' }
          : { status: 'unavailable', failure_reason: 'anysearch_unavailable' };
      }
      const json = await readJson(res);
      return json?.code === 0
        ? { status: 'ok', data: json.data }
        : { status: 'unavailable', failure_reason: 'anysearch_unavailable' };
    } catch {
      return { status: 'unavailable', failure_reason: 'anysearch_unavailable' };
    }
  }

  return async (urls, { signal } = {}) => {
    const site = websiteScope(urls[0]);
    if (!site) return [];
    const candidates = new Map(),
      checked = new Set(),
      results = [];
    let queried = false;
    const add = (url, via = '') => {
      const scope = websiteScope(url);
      if (scope?.domain === site.domain && !checked.has(scope.url) && priority(scope.path))
        candidates.set(scope.url, { score: priority(scope.path), via });
    };
    const pending = [...new Set(urls)].filter((url) => websiteScope(url)?.domain === site.domain);
    while (results.length < 4 && !signal?.aborted) {
      if (!pending.length) {
        if (
          !queried &&
          results.some((result) => result.status === 'ok') &&
          ![...candidates.values()].some(({ score }) => score >= 8)
        ) {
          queried = true;
          const search = await request(
            'search',
            {
              query: 'site:' + site.domain + ' commercial window treatments products',
              max_results: 6,
            },
            signal,
          );
          // Discovery supplies URLs only. Search summaries never become evidence.
          for (const result of Array.isArray(search.data?.results) ? search.data.results : []) {
            const scope = websiteScope(result?.url);
            if (scope) add(scope.origin + scope.path);
          }
        }
        const ranked = [...candidates].sort((a, b) => b[1].score - a[1].score);
        const haveIdentityPage = results.some(
          ({ url, status }) => status === 'ok' && /about/i.test(new URL(url).pathname),
        );
        const next =
          (!haveIdentityPage && ranked.find(([url]) => /about/i.test(new URL(url).pathname))) ||
          ranked[0];
        if (!next) break;
        pending.push(next[0]);
      }
      const url = pending.shift();
      const via = candidates.get(url)?.via;
      candidates.delete(url);
      if (checked.has(url)) continue;
      checked.add(url);
      const { data, ...result } = await request('extract', { url }, signal);
      const page = { url, ...result };
      results.push(page);
      if (result.status !== 'ok') continue;
      const content = typeof data?.content === 'string' ? data.content : '';
      const links = ownedLinks(content, site);
      // The service echoes the submitted URL, including after redirects.
      // Require independently usable, absolute first-party links in the body.
      if (
        websiteScope(data?.url)?.url !== url ||
        !links.length ||
        !hasUsableResearchText(researchPageText(content, content.length), content) ||
        /\b(?:just a moment|verify (?:that )?you are human|access denied|request blocked|captcha)\b/i.test(
          content.slice(0, 850),
        )
      ) {
        Object.assign(page, { status: 'empty', failure_reason: 'anysearch_unverified_source' });
        continue;
      }
      page.content = content;
      for (const link of links) add(link, url);
      if (
        via &&
        productIndex.test(new URL(via).pathname) &&
        productPage.test(new URL(url).pathname)
      ) {
        const listing = results.find((x) => x.url === via);
        if (listing) {
          delete listing.content;
          listing.status = 'navigation';
        }
      }
    }
    return results;
  };
}
