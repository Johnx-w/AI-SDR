import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { commercialArchiveLink, createWebsiteArchiveReader } from '../server/website-archive.mjs';

const website = 'https://shades.example.org/help/commercial';
const today = Date.parse('2026-11-28T04:00:00Z');
const collection = 'CC-MAIN-2026-47';
const filename = 'crawl-data/' + collection + '/segments/1234.0/warc/fixture.warc.gz';

function providers({
  recordUrl = website,
  date = '2026-11-09T12:00:00Z',
  archiveIndexStatus = 200,
  outOfRange = false,
} = {}) {
  const html = '<html><body>We make custom roller shades for commercial buildings.</body></html>';
  const http = 'HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n' + html;
  const record = gzipSync(
    'WARC/1.0\r\nWARC-Type: response\r\nWARC-Target-URI: ' +
      recordUrl +
      '\r\nWARC-Date: ' +
      date +
      '\r\nWARC-Record-ID: <urn:uuid:fixture>\r\nContent-Length: ' +
      Buffer.byteLength(http) +
      '\r\n\r\n' +
      http +
      '\r\n\r\n',
  );
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push([String(url), options]);
    assert.equal(options.redirect, 'error');
    const u = new URL(url);
    if (u.pathname === '/collinfo.json')
      return Response.json([{ id: collection }, { id: '../../untrusted' }]);
    if (u.hostname === 'index.commoncrawl.org') {
      assert.equal(u.searchParams.get('url'), website);
      if (archiveIndexStatus !== 200) return new Response('', { status: archiveIndexStatus });
      return new Response(
        JSON.stringify({
          url: website,
          timestamp: '20261109120000',
          status: '200',
          mime: 'text/html',
          offset: '100',
          length: String(record.length),
          filename,
        }),
      );
    }
    assert.equal(u.hostname, 'data.commoncrawl.org');
    assert.equal(options.headers.Range, 'bytes=100-' + (99 + record.length));
    return new Response(record, {
      status: 206,
      headers: {
        'content-range': 'bytes 100-' + (outOfRange ? 111 : 99 + record.length) + '/10000',
      },
    });
  };
  return { fetchImpl, requests, html };
}

test('公共官网档案校验原网址、抓取时间、正文和下载范围', async () => {
  const { fetchImpl, requests, html } = providers();
  const archive = createWebsiteArchiveReader(fetchImpl);
  const page = await archive(website, { now: today });
  assert.equal(page.status, 'ok');
  assert.equal(page.content, html);
  assert.deepEqual(page.archive, {
    provider: 'common_crawl',
    collection,
    captured_at: '2026-11-09T12:00:00Z',
    record_id: '<urn:uuid:fixture>',
  });
  assert.equal(requests.length, 3);
  assert.ok(requests.every(([url]) => new URL(url).hostname.endsWith('.commoncrawl.org')));
});

test('过期、错域、错范围、索引缺失或不可用均不产生可入库正文', async () => {
  for (const [option, status] of [
    [{ date: '2026-08-01T00:00:00Z' }, 'failed'],
    [{ recordUrl: 'https://another.example.org/' }, 'failed'],
    [{ outOfRange: true }, 'unavailable'],
    [{ archiveIndexStatus: 404 }, 'empty'],
    [{ archiveIndexStatus: 503 }, 'unavailable'],
  ]) {
    const read = createWebsiteArchiveReader(providers(option).fetchImpl);
    const page = await read(website, { now: today });
    assert.equal(page.status, status);
    assert.equal(page.content, undefined);
  }
});

test('仅从同一官网的存档导航选择尚未尝试的商用证据页', () => {
  const html =
    '<a href="https://other.example.org/commercial">Other</a>' +
    '<a href="/shop">Shop</a><a href="/help/commercial">Commercial</a>';
  assert.equal(commercialArchiveLink('https://shades.example.org/', html, []), website);
  assert.equal(commercialArchiveLink('https://shades.example.org/', html, [website]), undefined);
});
