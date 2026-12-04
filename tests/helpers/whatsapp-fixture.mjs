import { createHmac, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createServer, request as proxyRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app.mjs';

export const social = '/api/v1/social/connections/';
export const customer = '12025550100';
export const metaPhone = '10001';
export const unboundPhone = '10003';
const waba = '30001';
const businessApp = '90001';
const providerName = { [metaPhone]: '北美销售', [unboundPhone]: '接待备用号' };
const numbers = { [metaPhone]: '+12025550101', [unboundPhone]: '+447700900123' };
export const linkedNumber = '8613800000000';
export const faqId = (digit) => 'faq_' + String(digit).repeat(32);
export const hours = '营业时间';
export const users = { owner: 'owner-test', helper: 'helper-test', outside: 'outside-test' };

function listen(server) {
  return new Promise((resolve, reject) =>
    server.listen(0, '127.0.0.1', resolve).once('error', reject),
  );
}
export async function eventually(check, description = '等待测试状态') {
  for (let n = 0; n < 180; n++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(description);
}

export async function startWhatsAppFixture({ autoDelayMs = 500, authGateway = false } = {}) {
  const path = await mkdtemp(join(tmpdir(), 'shadeflow-whatsapp-'));
  const secret = randomBytes(24).toString('hex'),
    token = randomBytes(24).toString('hex');
  const env = {
    OUTREACH_DB_PATH: join(path, 'outreach.sqlite'),
    PRODUCT_KNOWLEDGE_DB_PATH: join(path, 'materials.sqlite'),
    DEEPSEEK_API_KEY: 'fixture-model',
    WHATSAPP_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
    SOCIAL_GATEWAY_TOKEN: randomBytes(32).toString('hex'),
    WHATSAPP_ADMIN_USERS: 'owner',
    SOCIAL_WHATSAPP_APP_ID: businessApp,
    SOCIAL_WHATSAPP_APP_SECRET: secret,
    SOCIAL_WHATSAPP_WEBHOOK_TOKEN: token,
  };
  const sent = [],
    mobile = [],
    modelCalls = [],
    graphCalls = [],
    sockets = [],
    historyRequests = [],
    contactSyncs = [],
    savedContacts = [];
  let offset = 0,
    version = 0;
  const now = () => Date.now() + offset;
  let failure = '';
  let hold;
  const mediaFiles = new Map([['/photo', Buffer.from('photo')]]);
  const sdk = {
    async downloadContentFromMessage({ directPath }) {
      const data = mediaFiles.get(directPath);
      if (!data) throw Error('附件不可用');
      return [data];
    },
    Browsers: { macOS: () => ['ShadeFlow', 'macOS', '1'] },
    makeWASocket: ({ auth, syncFullHistory }) => {
      const ev = new EventEmitter();
      const socket = {
        ev,
        user: { id: linkedNumber + ':1@s.whatsapp.net' },
        end() {},
        async logout() {
          socket.loggedOut = true;
        },
        async fetchMessageHistory(count, key, time) {
          historyRequests.push({ count, key, time });
          return 'history-request';
        },
        async resyncAppState(collections, initial) {
          contactSyncs.push({ collections, initial });
          if (savedContacts.length) ev.emit('contacts.upsert', savedContacts);
        },
        async profilePictureUrl(address) {
          if (address === customer + '@s.whatsapp.net')
            return 'https://pps.whatsapp.net/fixture-contact.png';
        },
        async sendMessage(address, body, { messageId }) {
          sent.push({
            transport: 'baileys',
            phone: linkedNumber,
            address,
            body: body.text,
            id: messageId,
          });
          mobile.push({ phone: linkedNumber, customer: address.split('@')[0], body: body.text });
          ev.emit('messages.upsert', {
            type: 'append',
            messages: [packet(messageId, body.text, true, now(), address)],
          });
          return { key: { id: messageId } };
        },
      };
      sockets.push({ socket, auth, syncFullHistory });
      setTimeout(() => ev.emit('connection.update', { qr: 'fixture-qr' }), 5).unref();
      return socket;
    },
    BufferJSON: { replacer: (_key, v) => v, reviver: (_key, v) => v },
    initAuthCreds: () => ({ device: 'fixture-credential' }),
    normalizeMessageContent: (v) => v,
    getContentType: (v) => Object.keys(v)[0],
    jidNormalizedUser: (v) => v.replace(/:\d+@/, '@'),
    proto: { Message: { ProtocolMessage: { Type: { REVOKE: 0, MESSAGE_EDIT: 14 } } } },
    qr: {
      toDataURL: async () =>
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO2YAAAAASUVORK5CYII=',
    },
    logger: {},
    generateMessageIDV2: () => 'fixture-send-' + ++version,
    DisconnectReason: { loggedOut: 401, restartRequired: 515 },
  };
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const p = url.pathname.split('/').filter(Boolean);
    if (
      url.hostname === 'lookaside.fbsbx.com' &&
      init.headers.Authorization === 'Bearer fixture-token'
    )
      return new Response(mediaFiles.get(url.pathname));
    if (url.hostname === 'api.facebook.com' && p[1] === 'agent_eligibility') {
      graphCalls.push({ method: init.method, path: url.pathname });
      if (
        init.headers.Authorization !== 'Bearer fixture-token' ||
        init.headers['X-API-Version'] !== '2.0.0'
      )
        return Response.json({ detail: 'missing credentials' }, { status: 401 });
      return Response.json(
        p[0] === metaPhone
          ? { is_eligible: false, ineligibility_reason: '测试号码地区暂未开放' }
          : { is_eligible: true },
      );
    }
    if (url.hostname === 'graph.facebook.com') {
      if (mediaFiles.has('/' + p[1]) && url.searchParams.get('phone_number_id') === metaPhone)
        return Response.json({ url: 'https://lookaside.fbsbx.com/' + p[1] });
      graphCalls.push({ method: init.method, path: url.pathname });
      if (p[1] === 'debug_token')
        return Response.json({
          data: {
            is_valid: url.searchParams.get('input_token') === 'fixture-token',
            app_id: businessApp,
            scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
          },
        });
      if (p[1] === waba && p[2] === 'phone_numbers')
        return Response.json({
          data: Object.entries(numbers).map(([id, display]) => ({
            id,
            display_phone_number: display,
            verified_name: providerName[id],
          })),
        });
      if (p[2] === 'subscribed_apps' && p[1] === waba) return Response.json({ success: true });
      if (numbers[p[1]] && p.length === 2)
        return Response.json({
          status: 'CONNECTED',
          platform_type: 'CLOUD_API',
          is_on_biz_app: p[1] === metaPhone,
        });
      if (numbers[p[1]] && p[2] === 'messages') {
        const msg = JSON.parse(init.body),
          id = 'wamid.sent-' + ++version;
        const entry = {
          transport: 'meta',
          phone: p[1],
          body: msg.text.body,
          target: msg.context?.message_id,
          to: msg.to ?? msg.recipient,
          clientId: msg.biz_opaque_callback_data,
          id,
        };
        sent.push(entry);
        if (failure === 'unknown') {
          failure = '';
          throw new Error('fake dropped response');
        }
        if (failure === 'failed') {
          failure = '';
          return Response.json({ error: { code: 131047 } }, { status: 400 });
        }
        if (p[1] === metaPhone)
          mobile.push({ phone: p[1], customer: msg.to ?? customer, body: msg.text.body });
        return Response.json({ messages: [{ id }] });
      }
    }
    if (url.hostname === 'api.deepseek.com' && url.pathname.endsWith('/chat/completions')) {
      const request = JSON.parse(init.body);
      const data = JSON.parse(request.messages[1].content);
      modelCalls.push(data);
      if (hold && data.customer.includes(hold.match)) await hold.promise;
      const topics = data.customer.split('以及');
      const matches = topics.map((topic) => data.materials.find((row) => topic.includes(row.file)));
      const responseFacts =
        topics.length > 1 ? [...new Set(matches.filter(Boolean))] : data.materials.slice(0, 1);
      const answer =
        data.writing !== undefined
          ? {
              reply:
                (data.writing ? data.writing + ' ' : '') +
                (responseFacts.map((row) => row.value).join(' ') || '请人工确认'),
              citations: responseFacts.map((row) => ({ index: row.index, quote: row.value })),
            }
          : {
              verdict: data.materials.some((row) => row.value.includes('冲突样本'))
                ? 'conflict'
                : data.customer.includes('无资料') || matches.some((row) => !row)
                  ? 'missing'
                  : 'routine',
            };
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }],
      });
    }
    throw new Error('Fixture has no external transport');
  };
  const app = createApp({
    env,
    fetchImpl,
    whatsappOptions: { now, autoDelayMs, pollMs: 20, loadBaileys: async () => sdk },
  });
  await listen(app);
  const backend = 'http://127.0.0.1:' + app.address().port;
  const request = (pathname, { user = 'owner', body, method, headers = {}, trusted = true } = {}) =>
    fetch(backend + pathname, {
      method: method || (body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers,
        ...(trusted && {
          'X-Shadeflow-Gateway': env.SOCIAL_GATEWAY_TOKEN,
          'X-Shadeflow-User': user,
        }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function read(pathname, options) {
    const response = await request(pathname, options);
    const result = await response.json();
    if (!response.ok) throw new Error(response.status + ' ' + JSON.stringify(result));
    return result;
  }
  const api = (path, opts) => read(social + path, opts);
  const packet = (id, body, fromMe, time, address = customer + '@s.whatsapp.net') => ({
    key: { id, fromMe, remoteJid: address },
    message: { conversation: body },
    messageTimestamp: Math.floor(time / 1000),
    pushName: '同一客户',
  });
  async function webhook(payload, correct = true) {
    const raw = JSON.stringify(payload);
    return fetch(backend + social + 'whatsapp/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256':
          'sha256=' +
          createHmac('sha256', correct ? secret : 'incorrect')
            .update(raw)
            .digest('hex'),
      },
      body: raw,
    });
  }
  function event(phone, fields, change = 'messages', account = waba) {
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: account,
          changes: [
            {
              field: change,
              value: {
                metadata: { phone_number_id: phone },
                contacts: [{ wa_id: customer, profile: { name: '同一客户' } }],
                ...fields,
              },
            },
          ],
        },
      ],
    };
  }
  function metaEvent(phone, id, body, options = {}) {
    const direction = options.outgoing ? 'smb_message_echoes' : 'messages';
    const timestamp = Math.floor((options.time ?? now()) / 1000);
    const raw = {
      id: 'wamid.' + id,
      timestamp: String(timestamp),
      type: 'text',
      text: { body },
      ...(options.outgoing ? { to: customer } : { from: customer }),
      ...(options.target && { context: { id: 'wamid.' + options.target } }),
    };
    return webhook(
      event(
        phone,
        { [options.outgoing ? 'message_echoes' : 'messages']: [raw] },
        direction,
        options.waba,
      ),
      options.signed,
    );
  }
  function linkedEvent(
    id,
    body,
    {
      outgoing = false,
      time = now(),
      history = false,
      address,
      addressAlt,
      name = '同一客户',
      verifiedName,
      content,
    } = {},
  ) {
    const message = packet(id, body, outgoing, time, address);
    if (content) message.message = content;
    if (addressAlt) message.key.remoteJidAlt = addressAlt;
    sockets.at(-1).socket.ev.emit('messages.upsert', {
      type: history ? 'append' : 'notify',
      messages: [{ ...message, pushName: name, verifiedBizName: verifiedName }],
    });
  }
  async function connectMeta(phone = metaPhone, previous) {
    const { session } = await api('whatsapp/verify', {
      body: { businessAccountId: waba, phoneNumberId: phone, accessToken: 'fixture-token' },
    });
    return (
      await api('sessions/' + session + '/bind', {
        body: {
          assetId: phone,
          name: providerName[phone],
          ...(previous && { inboxId: previous.id, inboxVersion: previous.version }),
        },
      })
    ).inbox;
  }
  async function completeLink(id) {
    await eventually(async () => Boolean((await api('whatsapp/baileys/' + id)).qr), '扫码二维码');
    sockets.at(-1).socket.ev.emit('connection.update', {
      connection: 'open',
      receivedPendingNotifications: true,
    });
    await eventually(
      async () => (await api('whatsapp/baileys/' + id)).status === 'connected',
      '扫码连接',
    );
  }
  const inboxes = () => api('workspace?settings=1').then((r) => r.inboxes);
  const saveNumber = async (id, changes) => {
    const prior = (await inboxes()).find((n) => n.id === id);
    return (await api('inboxes/' + id, { body: { ...prior, ...changes } })).inbox;
  };
  const addProject = (name, instruction, materialIds, members = ['helper']) =>
    api('projects', { body: { name, instruction, materialIds, members } }).then((r) => r.project);
  const saveFaq = (id, answer, version = 0, question = hours) =>
    read('/api/v1/materials/faq', {
      body: { id, version, question, answer, keywords: [question], attachments: [] },
    });
  const threads = (query = '', user = 'owner') =>
    api('workspace?' + query, { user }).then((r) => r.conversations);
  const detail = (id, user = 'owner') => api('threads/' + id, { user });
  let proxy;
  if (authGateway) {
    proxy = createServer((req, res) => {
      const authorization = req.headers.authorization || '';
      const [name, password] = Buffer.from(authorization.replace(/^Basic /u, ''), 'base64')
        .toString()
        .split(':');
      if (!Object.hasOwn(users, name) || users[name] !== password) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="ShadeFlow WhatsApp Test"' });
        res.end();
        return;
      }
      const upstream = proxyRequest(
        backend + req.url,
        {
          method: req.method,
          headers: {
            ...req.headers,
            authorization: '',
            'x-shadeflow-user': name,
            'x-shadeflow-gateway': env.SOCIAL_GATEWAY_TOKEN,
          },
        },
        (source) => {
          res.writeHead(source.statusCode, source.headers);
          source.pipe(res);
        },
      );
      upstream.once('error', () => {
        res.statusCode = 502;
        res.end();
      });
      req.pipe(upstream);
    });
    await listen(proxy);
    env.PORT = proxy.address().port;
  }
  return {
    backend,
    origin: proxy ? 'http://127.0.0.1:' + proxy.address().port : backend,
    sent,
    mobile,
    modelCalls,
    graphCalls,
    mediaFiles,
    sockets,
    historyRequests,
    contactSyncs,
    savedContacts,
    packet,
    now,
    path,
    request,
    api,
    webhook,
    event,
    metaEvent,
    linkedEvent,
    connectMeta,
    completeLink,
    inboxes,
    saveNumber,
    designatePilot: (id) => {
      env.WHATSAPP_FAQ_PILOT_NUMBER_ID = id;
    },
    addProject,
    saveFaq,
    threads,
    detail,
    advance: (ms) => {
      offset += ms;
    },
    failNext: (why) => {
      failure = why;
    },
    holdModel: (match) => {
      let release;
      hold = {
        match,
        promise: new Promise((resolve) => {
          release = resolve;
        }),
      };
      return release;
    },
    close: async () => {
      if (proxy) await new Promise((r) => proxy.close(r));
      await app.shutdown();
      await rm(path, { recursive: true, force: true });
    },
  };
}
