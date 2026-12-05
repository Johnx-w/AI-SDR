import { createHash, randomBytes } from 'node:crypto';
import { createServer, request as proxyRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createApp } from '../../server/app.mjs';
import { LeadLibrary } from '../../server/lead-library.mjs';

export const tradeRoot = '/api/v1/trade-documents';
export const tradeUsers = {
  admin: 'trade-admin-local',
  writer: 'trade-writer-local',
  reader: 'trade-reader-local',
  outside: 'trade-outside-local',
};
export const tradeCustomers = [
  { id: 'customer-north', name: 'North Curtain Group', domain: 'north-curtain.example' },
  { id: 'customer-south', name: 'South Drapery Labs', domain: 'south-drapery.example' },
  { id: 'customer-empty', name: 'No Document Company', domain: 'no-document.example' },
];
export const createSeller = async (id, name, bankInfo, colors) => {
  const [letterhead, stamp, signature] = await Promise.all(
    colors.map(
      async (background) =>
        'data:image/png;base64,' +
        (
          await sharp({ create: { width: 16, height: 12, channels: 4, background } })
            .png()
            .toBuffer()
        ).toString('base64'),
    ),
  );
  return {
    id,
    name,
    bankInfo,
    letterhead,
    stamp,
    signature,
    address: name + ' Suite 8',
    contact: name + ' Sales',
  };
};
const listen = (server) =>
  new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));

export async function startTradeDocumentFixture({
  configured = true,
  env = {},
  fetchImpl,
  outreachServiceFactory,
  publicMailReturn = false,
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'shadeflow-trade-'));
  const path = join(dir, 'customers.sqlite');
  const token = randomBytes(28).toString('hex');
  const scope = createHash('sha256')
    .update(JSON.stringify(['native', '', '', '', '']))
    .digest('hex');
  const lib = new LeadLibrary({ path, scope });
  for (const c of tradeCustomers) {
    lib.upsert({
      ...c,
      website: 'https://' + c.domain,
      market: 'US',
      type: 'manufacturer',
      product: 'roller blinds',
      grade: 'A',
      score: 80,
      status: '待开发',
      email: 'sales@' + c.domain,
      facts: [],
      contactEvidence: [],
      fields: {},
    });
  }
  lib.close();
  const unexpected = [];
  const app = createApp({
    outreachServiceFactory,
    env: {
      LEAD_LIBRARY_DB_PATH: path,
      ...env,
      ...(configured && {
        SOCIAL_GATEWAY_TOKEN: token,
        TRADE_DOCUMENT_ADMIN_USERS: 'admin',
        TRADE_DOCUMENT_USERS: 'writer,reader',
      }),
    },
    fetchImpl: async (value, init) => {
      if (fetchImpl) return fetchImpl(value, init);
      unexpected.push(String(value));
      throw Error('验收环境禁止外部请求');
    },
  });
  await listen(app);
  const backend = app.address().port;
  const gateway = createServer((req, res) => {
    const identity = Buffer.from(
      (req.headers.authorization || '').replace(/^Basic /, ''),
      'base64',
    ).toString();
    const user = Object.keys(tradeUsers).find((name) => identity === name + ':' + tradeUsers[name]);
    const callback =
      publicMailReturn && /^\/api\/v1\/mail-return\/(?:open\.gif|click)(?:\?|$)/u.test(req.url);
    if (!user && !callback) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="ShadeFlow local trade documents"' });
      return res.end();
    }
    const headers = { ...req.headers };
    if (callback) {
      delete headers['x-shadeflow-user'];
      delete headers['x-shadeflow-gateway'];
    } else {
      headers['x-shadeflow-user'] = user;
      headers['x-shadeflow-gateway'] = token;
    }
    delete headers.authorization;
    // Match the same-origin validation at the production gateway.
    delete headers.origin;
    const upstream = proxyRequest(
      { host: '127.0.0.1', port: backend, path: req.url, method: req.method, headers },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on('error', () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  await listen(gateway);
  const origin = 'http://127.0.0.1:' + gateway.address().port;
  return {
    origin,
    path,
    scope,
    unexpected,
    async request(user, path = '', method = 'GET', body) {
      const response = await fetch(origin + (path.startsWith('/api/') ? path : tradeRoot + path), {
        method,
        headers: {
          Authorization: 'Basic ' + Buffer.from(user + ':' + tradeUsers[user]).toString('base64'),
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const value = !response.headers.get('content-type')?.startsWith('application/json')
        ? Buffer.from(await response.arrayBuffer())
        : await response.json();
      return { status: response.status, value, headers: response.headers };
    },
    async close() {
      await new Promise((resolve) => gateway.close(resolve));
      await app.shutdown();
      await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}
