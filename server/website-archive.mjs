import { gunzipSync } from 'node:zlib';
import { websiteScope } from './website-metadata.mjs';

const indexOrigin = 'https://index.commoncrawl.org';
const dataOrigin = 'https://data.commoncrawl.org';
const day = 86_400_000;
const maxCaptureAge = 60 * day;
const requestTimeout = 5500;
const maxRecordBytes = 1024 * 1024;

export function isRecentWebsiteArchive(capturedAt, now = Date.now()) {
  const age = now - Date.parse(capturedAt);
  return Number.isFinite(age) && age >= 0 && age <= maxCaptureAge;
}

async function boundedResponse(response, maxBytes) {
  if (!response.body) throw new Error('missing archive response');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maxBytes) throw new Error('archive response too large');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function readRecord(bytes, expectedUrl, now) {
  const raw = gunzipSync(bytes, { maxOutputLength: 8 * maxRecordBytes });
  const end = raw.indexOf('\r\n\r\n');
  if (end < 0 || end > 16_384) return null;
  const fields = new Headers();
  for (const line of raw.subarray(0, end).toString().split('\r\n').slice(1)) {
    const split = line.indexOf(':');
    if (split < 1) return null;
    fields.append(line.slice(0, split), line.slice(split + 1).trim());
  }
  const captured_at = fields.get('WARC-Date');
  if (
    fields.get('WARC-Type') !== 'response' ||
    websiteScope(fields.get('WARC-Target-URI'))?.url !== expectedUrl ||
    !isRecentWebsiteArchive(captured_at, now)
  )
    return null;
  const start = end + 4;
  const endHeaders = raw.indexOf('\r\n\r\n', start);
  if (endHeaders < 0 || endHeaders - start > 16_384) return null;
  const headers = raw.subarray(start, endHeaders).toString();
  if (
    !/^HTTP\/\d(?:\.\d)? 200(?: |\r?$)/i.test(headers) ||
    !/^content-type:\s*(?:text\/html|application\/xhtml\+xml)\b/im.test(headers) ||
    /^location:/im.test(headers)
  )
    return null;
  const contentLength = Number(fields.get('Content-Length'));
  if (
    !Number.isSafeInteger(contentLength) ||
    contentLength <= endHeaders + 4 - start ||
    start + contentLength > raw.length
  )
    return null;
  return {
    content: raw.subarray(endHeaders + 4, start + contentLength).toString(),
    captured_at,
    record_id: fields.get('WARC-Record-ID'),
  };
}

export function createWebsiteArchiveReader(fetchImpl = fetch) {
  let collections;
  let collectionsExpireAt = 0;

  const get = (url, signal, options = {}) =>
    fetchImpl(url.href || url, {
      ...options,
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)])
        : AbortSignal.timeout(requestTimeout),
    });

  async function recentCollections(signal) {
    if (collections && collectionsExpireAt > Date.now()) return collections;
    const response = await get(indexOrigin + '/collinfo.json', signal);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('archive index unavailable');
    }
    const parsed = JSON.parse(await boundedResponse(response, 256 * 1024));
    const ids = parsed
      .map((entry) => entry.id)
      .filter((id) => /^CC-MAIN-\d{4}-\d{2}$/.test(id))
      .sort()
      .reverse()
      .slice(0, 2);
    if (!ids.length) throw new Error('archive index unavailable');
    collections = ids;
    collectionsExpireAt = Date.now() + 15 * 60_000;
    return collections;
  }

  async function lookup(id, url, signal, now) {
    const indexUrl = new URL('/' + id + '-index', indexOrigin);
    indexUrl.search = new URLSearchParams({ url, output: 'json', filter: 'status:200' }).toString();
    const response = await get(indexUrl, signal);
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) return [];
      throw new Error('archive lookup unavailable');
    }
    return (await boundedResponse(response, 256 * 1024))
      .toString()
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((row) => {
        const stamp = row.timestamp?.replace?.(
          /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/,
          '$1-$2-$3T$4:$5:$6Z',
        );
        return (
          isRecentWebsiteArchive(stamp, now) &&
          websiteScope(row.url)?.url === url &&
          row.status === '200' &&
          /^text\/html\b/i.test(row.mime || '') &&
          typeof row.filename === 'string' &&
          row.filename.startsWith('crawl-data/' + id + '/') &&
          /^crawl-data\/CC-MAIN-\d{4}-\d{2}\/segments\/[\d.]+\/warc\/[A-Za-z0-9.-]+\.warc\.gz$/.test(
            row.filename,
          ) &&
          Number.isSafeInteger(Number(row.offset)) &&
          Number(row.offset) >= 0 &&
          Number.isSafeInteger(Number(row.length)) &&
          Number(row.length) > 0 &&
          Number(row.length) <= maxRecordBytes
        );
      })
      .map((row) => ({ ...row, collection: id }));
  }

  return async (url, { now = Date.now(), signal } = {}) => {
    const requested = websiteScope(url)?.url;
    if (!requested) return { status: 'failed', failure_reason: 'archive_invalid_record' };
    try {
      const ids = await recentCollections(signal);
      const outcomes = await Promise.allSettled(
        ids.map((id) => lookup(id, requested, signal, now)),
      );
      const rows = outcomes.flatMap((result) =>
        result.status === 'fulfilled' ? result.value : [],
      );
      rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      const row = rows[0];
      if (!row) {
        return outcomes.some((result) => result.status === 'rejected')
          ? { status: 'unavailable', failure_reason: 'archive_unavailable' }
          : { status: 'empty', failure_reason: 'archive_no_recent_capture' };
      }
      const offset = Number(row.offset),
        size = Number(row.length);
      const range = 'bytes=' + offset + '-' + (offset + size - 1);
      const response = await get(new URL(row.filename, dataOrigin), signal, {
        headers: { Range: range },
      });
      if (
        response.status !== 206 ||
        response.headers.get('content-range')?.split('/')[0] !== range.replace('=', ' ')
      ) {
        await response.body?.cancel();
        return { status: 'unavailable', failure_reason: 'archive_unavailable' };
      }
      const bytes = await boundedResponse(response, size);
      const record = bytes.length === size && readRecord(bytes, requested, now);
      if (!record) return { status: 'failed', failure_reason: 'archive_invalid_record' };
      return {
        status: 'ok',
        content: record.content,
        archive: {
          provider: 'common_crawl',
          collection: row.collection,
          captured_at: record.captured_at,
          record_id: record.record_id,
        },
      };
    } catch {
      return { status: 'unavailable', failure_reason: 'archive_unavailable' };
    }
  };
}

export function commercialArchiveLink(sourceUrl, content, excluded) {
  const site = websiteScope(sourceUrl);
  if (!site) return undefined;
  for (const match of content.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const page = websiteScope(match[1], sourceUrl);
    if (
      page?.domain === site.domain &&
      !excluded.includes(page.url) &&
      /(?:^|[/-])(?:commercial|trade|contract)(?:$|[./-])/i.test(page.path) &&
      !/\.(?:pdf|docx?|zip)$/i.test(page.path)
    )
      return page.url;
  }
  return undefined;
}
