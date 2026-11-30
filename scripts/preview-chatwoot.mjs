import { existsSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { createServer as createVite } from 'vite';
import { createApp } from '../server/app.mjs';
import { OutreachMailboxes } from '../server/outreach-mailboxes.mjs';
import { OutreachService } from '../server/outreach-service.mjs';
import { createChatwootPreview } from './chatwoot-preview-api.mjs';
import { createPreviewEmailReplies } from './chatwoot-preview-email-replies.mjs';
import { readChatwootPreviewMail } from './chatwoot-preview-mail.mjs';

const host = '127.0.0.1';
const port = Number(process.env.CHATWOOT_PREVIEW_PORT || 14572);
const origin = `http://${host}:${port}`;
const dist = resolve(process.env.CHATWOOT_PREVIEW_DIST || 'node_modules/.cache/chatwoot-preview');
if (!existsSync(join(dist, 'chatwoot-preview/index.html'))) {
  throw new Error('请先用 scripts/build-chatwoot-preview.sh 构建固定版本的本地会话工作区。');
}
const emailAccount = process.env.CHATWOOT_PREVIEW_MAIL_ACCOUNT?.trim();
const email = emailAccount ? await readChatwootPreviewMail(emailAccount) : null;
const emailReplies = email ? null : await createPreviewEmailReplies();
const directory = mkdtempSync(join(tmpdir(), 'shadeflow-chatwoot-'));
const denied = () => {
  throw new Error('本地预览已隔离外部连接');
};
const mailboxes = new OutreachMailboxes({
  env: {},
  path: join(directory, 'mailboxes.json'),
  seedPath: null,
  protect: async () => ({
    credential: 'preview-handle',
    credentialProtection: 'aes-256-gcm-local-key',
  }),
  unprotect: async () => 'preview-placeholder',
  transportFactory: denied,
  mailboxReaderFactory: denied,
  imapFactory: denied,
});
const customers = [
  { id: 'preview-near', name: '预览客户近', email: 'near@buyer.example' },
  { id: 'preview-far', name: '预览客户远', email: 'far@buyer.example' },
];
const service = new OutreachService({ mailboxes, customers: () => customers, fetchImpl: denied });
const accounts = await mailboxes.import(
  ['near', 'far'].map((prefix) => ({
    email: prefix + '@brand.example',
    owner: '预览业务员',
    signature: '本地预览',
    clientPassword: 'preview-placeholder',
  })),
);
service.putCampaign({
  id: 'preview-outreach',
  name: '预览触达计划',
  mode: 'production',
  status: 'active',
  scope: service.getScope(),
});
const taskCount = process.env.CHATWOOT_PREVIEW_PAGINATION === '1' ? 26 : 2;
for (let index = taskCount - 1; index >= 0; index--) {
  const customer = customers[index % customers.length];
  const mailbox = accounts[index % accounts.length];
  const first = {
    id: `preview-first-${index + 1}`,
    campaignId: 'preview-outreach',
    customerId: customer.id,
    companyName: customer.name,
    mode: 'production',
    mailboxId: mailbox.id,
    from: mailbox.email,
    to: customer.email,
    sentAt: '2026-11-23T08:00:00Z',
    status: 'accepted',
    subject: customer.name,
    bodyText: '合成首封',
    messageId: `preview-first-${index + 1}`,
  };
  service.putDelivery(first);
  service.followUps.put({
    id: first.id,
    firstId: first.id,
    campaignId: first.campaignId,
    customerId: first.customerId,
    status: 'pending',
    step: 1,
    day: 3,
    dueAt: `2026-12-${String(index + 1).padStart(2, '0')}T08:00:00Z`,
    mailboxId: mailbox.id,
    from: mailbox.email,
    to: customer.email,
  });
}
const env = {
  VITE_PORT: String(port),
  CONNECTIONS_PATH: join(directory, 'connections.json'),
  BRANDING_CACHE_PATH: join(directory, 'brands.json'),
};
const app = createApp({
  dist,
  env,
  fetchImpl: denied,
  outreachServiceFactory: () => service,
  localMailInspection: { sync: denied },
});
const application = app.listeners('request')[0];
const grants = {
  'preview-agent': { role: 'agent', mailboxes: ['preview-mail-17', 'preview-mail-18'] },
  'preview-reader': { role: 'viewer', mailboxes: ['preview-mail-17'] },
  'preview-denied': { role: 'viewer', mailboxes: [] },
};
const actor = process.env.CHATWOOT_PREVIEW_ACTOR || 'preview-agent';
if (!Object.hasOwn(grants, actor)) throw new Error('无效的本地预览账号');
const grant = grants[actor];
const official = createApp({
  dist,
  env: { ...env, SHADEFLOW_MAIL_ACCESS: JSON.stringify(grants) },
  fetchImpl: denied,
  outreachServiceFactory: () => emailReplies?.service ?? service,
});
const officialHandler = official.listeners('request')[0];
const sandboxSession = 'chatwoot-preview-signed-out';
const chatwoot = createChatwootPreview({
  email,
  emailReplies: emailReplies && {
    ...emailReplies,
    inboxes: emailReplies.inboxes.map((inbox) => ({
      ...inbox,
      authorized: grant.mailboxes.includes(`preview-mail-${inbox.channel.id}`),
    })),
  },
  canReplyToEmail: grant.role === 'agent',
  origin,
  officialMail: async (path, method = 'GET', body) => {
    const response = await fetch(`${upstream}/api/v1/outreach/conversations${path}`, {
      method,
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const result = await response.json();
    if (!response.ok)
      throw Object.assign(new Error(result.message || result.error), { status: response.status });
    return result;
  },
});
const api = createServer((request, response) => {
  const path = new URL(request.url, origin).pathname;
  const signedOut = request.headers.cookie?.split(/;\s*/).includes(`${sandboxSession}=1`);
  delete request.headers['x-shadeflow-account'];
  if (!signedOut) request.headers['x-shadeflow-account'] = actor;
  if (path.startsWith('/chatwoot-preview/api/')) {
    const { host: requestHost, origin: requestOrigin, 'sec-fetch-site': site } = request.headers;
    if (
      requestHost !== `${host}:${port}` ||
      (requestOrigin && requestOrigin !== origin) ||
      site === 'cross-site' ||
      site === 'same-site'
    ) {
      response.writeHead(403, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    const sessionAction = path.match(
      /^\/chatwoot-preview\/api\/v1\/profile\/(logout|session)$/,
    )?.[1];
    if (sessionAction && request.method === 'POST') {
      response
        .writeHead(204, {
          'Cache-Control': 'no-store',
          'Set-Cookie': `${sandboxSession}=${sessionAction === 'logout' ? '1' : '; Max-Age=0'}; Path=/; HttpOnly; SameSite=Strict`,
        })
        .end();
      return;
    }
    if (signedOut) {
      response
        .writeHead(401, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' })
        .end('{"error":"请重新进入本地预览"}');
      return;
    }
    void chatwoot(request, response);
  } else if (
    path === '/api/v1/mail-access' ||
    /^\/api\/v1\/outreach\/conversations(?:\/|$)/.test(path)
  ) {
    void officialHandler(request, response);
  } else {
    void application(request, response);
  }
});
await new Promise((done) => api.listen(0, host, done));
api.on('close', () => {
  app.emit('close');
  official.emit('close');
});
const upstream = `http://${host}:${api.address().port}`;
const vite = await createVite({
  configFile: false,
  envFile: false,
  mode: 'chatwoot-preview',
  plugins: [react()],
  server: {
    host,
    port,
    cors: email ? false : undefined,
    strictPort: true,
    proxy: {
      '/api': upstream,
      '/chatwoot-preview/': { target: upstream, changeOrigin: false },
    },
  },
});
await vite.listen();
vite.printUrls();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await vite.close();
    api.close();
    await emailReplies?.close();
  });
}
