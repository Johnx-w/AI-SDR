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

const host = '127.0.0.1';
const port = Number(process.env.CHATWOOT_PREVIEW_PORT || 14572);
const dist = resolve('node_modules/.cache/chatwoot-preview');
if (!existsSync(join(dist, 'chatwoot-preview/index.html'))) {
  throw new Error('请先用 scripts/build-chatwoot-preview.sh 构建固定版本的本地会话工作区。');
}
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
const chatwoot = createChatwootPreview();
const api = createServer((request, response) => {
  if (request.url.startsWith('/chatwoot-preview/api/')) {
    void chatwoot(request, response);
  } else {
    void application(request, response);
  }
});
await new Promise((done) => api.listen(0, host, done));
api.on('close', () => app.emit('close'));
const upstream = `http://${host}:${api.address().port}`;
const vite = await createVite({
  configFile: false,
  envFile: false,
  mode: 'chatwoot-preview',
  plugins: [react()],
  server: {
    host,
    port,
    strictPort: true,
    proxy: { '/api': upstream, '/chatwoot-preview/': upstream },
  },
});
await vite.listen();
vite.printUrls();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await vite.close();
    api.close();
  });
}
