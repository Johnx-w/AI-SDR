import { randomBytes } from 'node:crypto';
import { createServer, request as forward } from 'node:http';
import { access, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createApp } from '../../server/app.mjs';
import { OutreachMailboxes } from '../../server/outreach-mailboxes.mjs';
import { OutreachService } from '../../server/outreach-service.mjs';
import { materialService } from '../../tests/fixtures/deepseek-material-service.mjs';

export const accounts = {
  A: { email: 'quotes-a@shadeflow.example', label: '报价邮箱 A' },
  B: { email: 'quotes-b@shadeflow.example', label: '询价邮箱 B' },
};
export const users = { reviewer: 'local-reviewer', sales: 'local-sales', outside: 'local-outside' };
export const threads = [
  ['A', '标准款正例', '请确认 WT-007 标准款 100 件的报价，可以提供图片。'],
  ['B', '只给邮箱 A 选表的对照', '请确认 WT-007 标准款 100 件的报价，可以提供图片。'],
  ['A', '加强款旧草稿', '请确认 WT-007-H 加强款 30 套的报价，可以提供图片。'],
  ['A', '加强款新版待核对', '请确认 WT-007-H 加强款 30 盒的报价。'],
  ['A', '加强款新版确认后', '请确认 WT-007-H 加强款 30 盒的报价。'],
  ['A', '缺数量对照', '请问 WT-007 标准款的价格？'],
  ['A', '缺配置对照', '请给完整货号 WT-007 的 100 件报价。'],
  ['A', '新版期间标准款', '请确认 WT-007 标准款 100 件的报价，可以提供图片。'],
  ['A', '箱装款冲突对照', '请为 WT-008 箱装款 100 箱报价。'],
  ['A', '标准款安装图', '需要 WT-007 标准款 100 件，请提供报价和安装图。'],
  ['A', '明确拒图', '需要 WT-007 标准款 100 件的报价，不要图片，不要附件。'],
  ['A', '工厂制作演示', '请发工厂窗帘制作过程的演示视频。'],
  ['A', '公司宣传片', '请发公司简介宣传片。'],
  ['A', '无资料对照', '请给 ZQ-999 未入库款 20 件报价。'],
];

const loopback = '127.0.0.1';
const listen = (server, port) =>
  new Promise((ok, fail) => server.listen(port, loopback, ok).once('error', fail));
const closeServer = (server) => new Promise((ok) => server.close(ok));
const modelResponse = (content) =>
  Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
  });

export async function startSupplierPreview({ port = 0 } = {}) {
  await access(resolve('dist/index.html'));
  await access(resolve('dist/server-render/entry-server.js'));
  const output = resolve('.codex-tmp/acceptance-155');
  await mkdir(output, { recursive: true });
  const work = await mkdtemp(join(output, 'preview-'));
  const token = randomBytes(32).toString('hex');
  const env = {
    LEAD_LIBRARY_DB_PATH: join(work, 'customers.sqlite'),
    BATCH_DB_PATH: join(work, 'acquisition.sqlite'),
    CUSTOMER_BUSINESS_DB_PATH: join(work, 'business.sqlite'),
    OUTREACH_DB_PATH: join(work, 'mail.sqlite'),
    OUTREACH_DATA_DIR: join(work, 'outreach'),
    SCHEDULE_DB_PATH: join(work, 'schedules.sqlite'),
    PRODUCT_KNOWLEDGE_DB_PATH: join(work, 'materials.sqlite'),
    PRODUCT_DB_PATH: join(work, 'products.sqlite'),
    CONNECTIONS_PATH: join(work, 'connections.json'),
    BRANDING_CACHE_PATH: join(work, 'branding'),
    SOCIAL_GATEWAY_TOKEN: token,
    DEEPSEEK_API_KEY: 'local-fixture',
    MATERIAL_DEEPSEEK_API_KEY: 'local-fixture',
  };
  const sendLog = join(work, 'send-attempts.json');
  const sendAttempts = [];
  const modelCalls = [];
  const transport = OutreachMailboxes.prototype.transport;
  const mailboxReader = OutreachMailboxes.prototype.readMailbox;
  const saveSent = OutreachMailboxes.prototype.saveSent;
  OutreachMailboxes.prototype.transport = async () => ({
    verify: async () => true,
    sendMail: async (message) => {
      sendAttempts.push({ to: message.to, subject: message.subject });
      await writeFile(sendLog, JSON.stringify(sendAttempts));
      throw new Error('隔离验收已拦截发信');
    },
  });
  OutreachMailboxes.prototype.readMailbox = async () => ({
    folderCoverage: { inbox: true, sent: true },
    folders: [],
    hasMore: false,
  });
  OutreachMailboxes.prototype.saveSent = async () => {
    throw new Error('隔离验收禁用外部已发归档');
  };
  try {
    const boxes = new OutreachMailboxes({ env, seedPath: null });
    const seeded = Object.fromEntries(
      await Promise.all(
        Object.entries(accounts).map(async ([key, value]) => {
          let account = boxes.list().find((box) => box.email === value.email);
          if (!account) {
            account = await boxes.save({
              email: value.email,
              displayName: value.label,
              owner: 'sales',
              website: 'https://shadeflow.example',
              brandName: 'ShadeFlow',
              clientPassword: 'fixture-mail-only',
              replyMode: 'manual',
              productIds: [],
              knowledgeProductIds: [],
            });
            account = await boxes.verify(account.id);
          }
          return [key, account];
        }),
      ),
    );
    await writeFile(sendLog, JSON.stringify(sendAttempts));
    const seed = new OutreachService({ path: env.OUTREACH_DB_PATH, mailboxes: boxes });
    const conversationIds = {};
    for (const [index, [key, subject, question]] of threads.entries()) {
      const box = seeded[key];
      const date = new Date(Date.now() - (threads.length - index) * 60000).toISOString();
      seed.conversations.putMessage(box, {
        direction: 'inbound',
        source: 'imap',
        deliveryStatus: 'received',
        classification: 'normal',
        from: 'buyer-' + index + '@clients.example',
        to: box.email,
        toAddresses: [box.email],
        occurredAt: date,
        receivedAt: date,
        unread: true,
        messageId: '<supplier-qa-' + index + '@clients.example>',
        subject,
        bodyText: question,
      });
      const found = seed.conversations
        .listCached({ mailboxId: box.id })
        .items.find((x) => x.subject === subject);
      if (found) conversationIds[subject] = found.id;
    }
    await seed.close();
    const app = createApp({
      env,
      fetchImpl: async (url, init) => {
        if (!init?.body || !String(url).startsWith('https://api.deepseek.com/'))
          throw new Error('隔离环境拒绝外部网络请求');
        if (String(url).endsWith('/tools/ocr')) {
          modelCalls.push('ocr');
          return materialService(url, init);
        }
        const payload = JSON.parse(init.body);
        const system = payload.messages?.[0]?.content;
        if (Array.isArray(payload.messages?.[1]?.content)) {
          modelCalls.push('vision');
          return materialService(url, init);
        }
        if (String(system).startsWith('Find terms')) {
          modelCalls.push('keywords');
          return modelResponse({ words: ['报价', '型号', '起订量', 'unit price'] });
        }
        const data = JSON.parse(
          payload.messages.find((message) => message.role === 'user').content,
        );
        modelCalls.push(data.evidence || []);
        const row = data.evidence?.find((source) => /参考价格|标准报价/u.test(source.field || ''));
        if (row) {
          const sourceIndexes = data.evidence
            .map((source, index) => (source.item === row.item ? index : -1))
            .filter((i) => i >= 0);
          return modelResponse({
            coverage: 'answered',
            body: String(row.value),
            sourceIndexes,
            language: 'zh',
          });
        }
        return modelResponse({
          coverage: 'unanswered',
          body: '',
          sourceIndexes: [],
          language: 'zh',
        });
      },
    });
    await listen(app, 0);
    const backendPort = app.address().port;
    const gateway = createServer((incoming, reply) => {
      const tokenInput = (incoming.headers.authorization || '').replace(/^Basic /, '');
      const decoded = Buffer.from(tokenInput, 'base64').toString();
      const user = Object.keys(users).find((name) => decoded === name + ':' + users[name]);
      if (!user) {
        reply.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Supplier quote acceptance"' });
        return reply.end();
      }
      const headers = {
        ...incoming.headers,
        'x-shadeflow-user': user,
        'x-shadeflow-gateway': token,
      };
      delete headers.authorization;
      const upstream = forward(
        {
          hostname: loopback,
          port: backendPort,
          path: incoming.url,
          method: incoming.method,
          headers,
        },
        (response) => {
          reply.writeHead(response.statusCode, response.headers);
          response.pipe(reply);
        },
      );
      upstream.on('error', () => {
        reply.writeHead(502);
        reply.end();
      });
      incoming.pipe(upstream);
    });
    try {
      await listen(gateway, port);
    } catch (error) {
      await app.shutdown();
      throw error;
    }
    env.PORT = String(gateway.address().port);
    const base = 'http://' + loopback + ':' + env.PORT;
    return {
      base,
      path: work,
      sendAttempts,
      modelCalls,
      conversationIds,
      accounts: seeded,
      close: async () => {
        await closeServer(gateway);
        await app.shutdown();
        OutreachMailboxes.prototype.transport = transport;
        OutreachMailboxes.prototype.readMailbox = mailboxReader;
        OutreachMailboxes.prototype.saveSent = saveSent;
      },
    };
  } catch (error) {
    OutreachMailboxes.prototype.transport = transport;
    OutreachMailboxes.prototype.readMailbox = mailboxReader;
    OutreachMailboxes.prototype.saveSent = saveSent;
    throw error;
  }
}
