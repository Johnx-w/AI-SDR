import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { whatsappError } from './whatsapp-api.mjs';

export const baileysMessageId = (id) => typeof id === 'string' && /^[\w+/=-]{5,150}$/.test(id);
const jid = (v) => (typeof v === 'string' && /^\d+@(s\.whatsapp\.net|lid)$/.test(v) ? v : '');
export const baileysStatus = (status) =>
  ({ 0: 'failed', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' })[status];

export function baileysRuntime(directory, proxy) {
  if (!directory) return null;
  try {
    const require = createRequire(resolve(directory, 'package.json'));
    const sdk = pathToFileURL(require.resolve('@whiskeysockets/baileys'));
    const logger = require('pino')({ level: 'silent' });
    const qr = require('qrcode');
    let agent, dispatcher;
    if (proxy) {
      const url = new URL(proxy);
      if (!['http:', 'https:'].includes(url.protocol)) return null;
      const { HttpsProxyAgent } = require('https-proxy-agent');
      const { ProxyAgent } = require('undici');
      agent = new HttpsProxyAgent(url);
      dispatcher = new ProxyAgent(proxy);
    }
    return async () => ({ ...(await import(sdk.href)), logger, qr, agent, dispatcher });
  } catch {
    return null;
  }
}

export function baileysMessage(sdk, message) {
  const key = message?.key;
  const provider = key?.id;
  if (!baileysMessageId(provider)) return;
  const primary = jid(sdk.jidNormalizedUser(key.remoteJid || ''));
  if (key.remoteJid && !primary) return;
  const alt = jid(sdk.jidNormalizedUser(key.remoteJidAlt || ''));
  const phoneJid = [primary, alt].find((v) => v.endsWith('@s.whatsapp.net'));
  const lid = [primary, alt].find((v) => v.endsWith('@lid')) || '';
  const address = primary || alt;
  const time = Number(message.messageTimestamp) * 1000;
  const content = sdk.normalizeMessageContent(message.message);
  if (!address || !Number.isSafeInteger(time) || time <= 0 || !content) return;
  const protocol = content.protocolMessage;
  let type, body, target;
  if (protocol) {
    if (!baileysMessageId(protocol.key?.id)) return;
    if (protocol.type === sdk.proto.Message.ProtocolMessage.Type.REVOKE) {
      type = 'revoke';
      target = protocol.key.id;
    } else if (protocol.type === sdk.proto.Message.ProtocolMessage.Type.MESSAGE_EDIT) {
      type = 'edit';
      target = protocol.key.id;
      const edited = sdk.normalizeMessageContent(protocol.editedMessage);
      body = edited?.conversation ?? edited?.extendedTextMessage?.text;
      if (!body) return;
    } else return;
  } else {
    const kind = sdk.getContentType(content);
    if (!kind || /Reaction|SenderKey|DeviceSent/i.test(kind)) return;
    type = ['conversation', 'extendedTextMessage'].includes(kind)
      ? 'text'
      : kind.replace(/Message$/, '');
    const part = content[kind];
    body = type === 'text' ? (typeof part === 'string' ? part : part?.text) : part?.caption;
    target = part?.contextInfo?.stanzaId;
  }
  return {
    provider,
    customer: phoneJid?.split('@')[0] ?? '',
    bsuid: lid,
    address,
    name: key.fromMe ? '' : String(message.pushName || '').slice(0, 150),
    type,
    time,
    body: String(body || '').slice(0, 4096),
    outgoing: Boolean(key.fromMe),
    target: baileysMessageId(target) ? target : null,
  };
}

export class WhatsAppLinkedDevice {
  constructor({ store, credentials, loadSdk, onMessages, onReceipt, now }) {
    Object.assign(this, { store, credentials, loadSdk, onMessages, onReceipt, now });
    this.sessions = new Map();
    this.closed = false;
  }

  get available() {
    return Boolean(this.loadSdk);
  }

  auth(id, sdk, current) {
    const db = this.store.db;
    const read = db.prepare(
      'SELECT cipher FROM wa_baileys_auth WHERE phone=? AND category=? AND key=?',
    );
    const write = db.prepare(`INSERT INTO wa_baileys_auth VALUES(?,?,?,?)
      ON CONFLICT(phone,category,key) DO UPDATE SET cipher=excluded.cipher`);
    const remove = db.prepare('DELETE FROM wa_baileys_auth WHERE phone=? AND category=? AND key=?');
    const scope = (category, key) => JSON.stringify([id, category, key]);
    const lookup = (category, key) => {
      const found = read.get(id, category, key);
      return found
        ? JSON.parse(
            this.credentials.open(found.cipher, scope(category, key)),
            sdk.BufferJSON.reviver,
          )
        : null;
    };
    const save = (category, key, value) => {
      if (value == null) remove.run(id, category, key);
      else
        write.run(
          id,
          category,
          key,
          this.credentials.seal(
            JSON.stringify(value, sdk.BufferJSON.replacer),
            scope(category, key),
          ),
        );
    };
    const creds = lookup('creds', 'main') ?? sdk.initAuthCreds();
    return {
      creds,
      saveCreds: () => {
        if (current()) save('creds', 'main', creds);
      },
      keys: {
        get: async (type, ids) =>
          Object.fromEntries(
            ids.flatMap((key) => {
              const value = lookup(type, key);
              return value
                ? [
                    [
                      key,
                      type === 'app-state-sync-key'
                        ? sdk.proto.Message.AppStateSyncKeyData.fromObject(value)
                        : value,
                    ],
                  ]
                : [];
            }),
          ),
        set: async (keys) => {
          if (!current()) return;
          this.store.atomic(() => {
            for (const [type, items] of Object.entries(keys))
              for (const [key, value] of Object.entries(items ?? {})) save(type, key, value);
          });
        },
      },
    };
  }

  status(id) {
    const session = this.sessions.get(id);
    return {
      status: session?.status || 'disconnected',
      synchronized: session?.status === 'connected' && session.synced === true,
      qr: session?.qrExpires > this.now() ? session.qr : '',
      issue: this.store.number(id)?.issue || '',
    };
  }

  async connect(id, attempt = 0) {
    if (!this.available) throw whatsappError(503, 'Baileys 运行环境未配置');
    if (this.closed) throw whatsappError(503, '收件箱正在关闭');
    const row = this.store.number(id);
    if (row?.transport !== 'baileys') throw whatsappError(404, '没有找到此扫码号码');
    if (row.disconnected) throw whatsappError(409, '号码已断开连接');
    if (this.sessions.has(id)) return this.status(id);
    const session = { status: 'connecting', attempt };
    this.sessions.set(id, session);
    const current = () => !this.closed && this.sessions.get(id) === session;
    try {
      this.sdk ??= await this.loadSdk();
      if (!current()) return this.status(id);
      const { agent, dispatcher } = this.sdk;
      const version = await this.sdk
        .fetchLatestBaileysVersion?.({
          signal: AbortSignal.timeout(6000),
          ...(dispatcher && { dispatcher }),
        })
        .catch(() => null);
      if (!current()) return this.status(id);
      const { creds, keys, saveCreds } = this.auth(id, this.sdk, current);
      const socket = this.sdk.makeWASocket({
        auth: { creds, keys },
        ...(version?.version && { version: version.version }),
        ...(agent && { agent, fetchAgent: agent, options: { dispatcher } }),
        logger: this.sdk.logger,
        browser: this.sdk.Browsers.macOS('ShadeFlow'),
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        emitOwnEvents: true,
        connectTimeoutMs: 15000,
      });
      session.socket = socket;
      const event = (name, fn) =>
        socket.ev.on(name, (...args) => {
          if (!current()) return;
          void Promise.resolve()
            .then(() => {
              if (current()) return fn(...args);
            })
            .catch(() => {
              if (!current()) return;
              session.synced = false;
              this.store.db
                .prepare('UPDATE wa_numbers SET delayed_at=? WHERE id=?')
                .run(this.now(), id);
            });
        });
      event('creds.update', saveCreds);
      event('connection.update', (update) =>
        this.connection(id, session, update, current, saveCreds),
      );
      event('messages.upsert', ({ messages, type }) => {
        if (session.status !== 'connected' || !Array.isArray(messages)) return;
        this.onMessages(
          id,
          messages.map((m) => baileysMessage(this.sdk, m)).filter(Boolean),
          type === 'notify',
        );
      });
      event('messages.update', (updates) => {
        for (const { key, update } of updates) {
          const status = baileysStatus(update.status);
          if (key.fromMe && status && baileysMessageId(key.id)) this.onReceipt(id, key.id, status);
          if (update.message) {
            const item = baileysMessage(this.sdk, { key, ...update });
            if (item) this.onMessages(id, [item], false);
          }
        }
      });
    } catch {
      if (current()) {
        this.sessions.delete(id);
        this.store.db
          .prepare('UPDATE wa_numbers SET issue=? WHERE id=?')
          .run('Baileys 连接未建立，请检查运行环境及网络后重试', id);
      }
      throw whatsappError(502, 'Baileys 连接未建立，请检查运行环境及网络后重试');
    }
    return this.status(id);
  }

  async connection(id, session, update, current, saveCreds) {
    const { socket } = session;
    if (update.receivedPendingNotifications === true) session.synced = true;
    if (update.qr) {
      const generation = (session.qrGeneration || 0) + 1;
      session.qrGeneration = generation;
      session.status = 'waiting_qr';
      const image = await this.sdk.qr.toDataURL(update.qr, { width: 256, margin: 2 });
      if (current() && session.status === 'waiting_qr' && session.qrGeneration === generation) {
        session.qr = image;
        session.qrExpires = this.now() + 25000;
      }
    }
    if (!current()) return;
    if (update.connection === 'open') {
      const normalized = this.sdk.jidNormalizedUser(socket.user?.id || '');
      const number =
        jid(normalized) && normalized.endsWith('@s.whatsapp.net')
          ? '+' + normalized.split('@')[0]
          : '';
      const existing = this.store.number(id);
      const other = this.store.db
        .prepare('SELECT id FROM wa_numbers WHERE display=? AND id<>?')
        .get(number, id);
      if (!number || other || (existing.display && existing.display !== number)) {
        this.sessions.delete(id);
        this.store.db.prepare('DELETE FROM wa_baileys_auth WHERE phone=?').run(id);
        this.store.db
          .prepare('UPDATE wa_numbers SET issue=? WHERE id=?')
          .run(
            !number
              ? '未能确认扫码的号码'
              : other
                ? '此号码已被另一个收件箱接入'
                : '请使用原收件箱号码重新扫码',
            id,
          );
        await socket.logout().catch(() => socket.end());
        return;
      }
      saveCreds();
      this.store.db.prepare("UPDATE wa_numbers SET display=?,issue='' WHERE id=?").run(number, id);
      this.store.db.prepare('UPDATE wa_threads SET version=version+1 WHERE phone=?').run(id);
      session.status = 'connected';
      session.qr = '';
      session.attempt = 0;
    }
    if (update.connection === 'close') {
      this.sessions.delete(id);
      const code = update.lastDisconnect?.error?.output?.statusCode;
      const logout = code === this.sdk.DisconnectReason.loggedOut;
      const saved = this.store.db
        .prepare(
          `SELECT 1 FROM wa_baileys_auth
        WHERE phone=? AND category='creds' AND key='main'`,
        )
        .get(id);
      if (logout) this.store.db.prepare('DELETE FROM wa_baileys_auth WHERE phone=?').run(id);
      this.store.db
        .prepare('UPDATE wa_numbers SET issue=?,delayed_at=? WHERE id=?')
        .run(
          logout
            ? '手机已解除关联，请重新扫码'
            : code === 408
              ? '连接 WhatsApp Web 超时，请管理员检查服务器网络后重试'
              : '暂未连上 WhatsApp，请打开渠道设置重试',
          this.now(),
          id,
        );
      this.store.db.prepare('UPDATE wa_threads SET version=version+1 WHERE phone=?').run(id);
      if (!logout && (saved || code === this.sdk.DisconnectReason.restartRequired)) {
        const attempt = session.attempt + 1;
        const reconnect = { status: 'reconnecting', attempt };
        reconnect.timer = setTimeout(
          () => {
            if (this.sessions.get(id) !== reconnect || this.closed) return;
            this.sessions.delete(id);
            void this.connect(id, attempt).catch(() => {});
          },
          Math.min(30000, 1000 * 2 ** Math.min(5, attempt - 1)),
        );
        reconnect.timer.unref();
        this.sessions.set(id, reconnect);
      }
    }
  }

  recover() {
    if (!this.available) return;
    const rows = this.store.db
      .prepare(
        `SELECT a.phone FROM wa_baileys_auth a JOIN wa_numbers n ON n.id=a.phone
        WHERE a.category='creds' AND a.key='main' AND n.disconnected=0`,
      )
      .all();
    for (const { phone } of rows) void this.connect(phone).catch(() => {});
  }

  numberIssue(id) {
    if (this.sessions.get(id)?.status === 'connected') return '';
    if (!this.available) return 'Baileys 运行环境未配置';
    return this.store.number(id)?.issue || '扫码通道尚未连接';
  }

  async disconnect(id) {
    const session = this.sessions.get(id);
    this.sessions.delete(id);
    clearTimeout(session?.timer);
    const socket = session?.socket;
    if (!socket) return false;
    let timeout;
    try {
      if (session.status !== 'connected') return false;
      return await Promise.race([
        socket.logout().then(() => true),
        new Promise((resolve) => {
          timeout = setTimeout(() => resolve(false), 5000);
        }),
      ]);
    } catch {
      return false;
    } finally {
      socket.end();
      clearTimeout(timeout);
    }
  }

  prepare(id, address) {
    const session = this.sessions.get(id);
    if (session?.status !== 'connected' || !jid(address))
      throw whatsappError(409, '扫码通道尚未连接');
    const { socket } = session;
    const provider = this.sdk.generateMessageIDV2(socket.user?.id);
    return {
      provider,
      send: async (body) => {
        try {
          const result = await socket.sendMessage(address, { text: body }, { messageId: provider });
          if (result?.key?.id === provider) return provider;
        } catch {
          // A WebSocket interruption can happen after transmission.
        }
        throw Object.assign(whatsappError(502, '扫码发送结果待确认，请在手机核对'), {
          uncertain: true,
        });
      },
    };
  }

  suspend() {
    const sessions = [...this.sessions];
    this.sessions.clear();
    for (const [id, { timer, socket }] of sessions) {
      clearTimeout(timer);
      socket?.end();
      this.store.db.prepare('UPDATE wa_numbers SET delayed_at=? WHERE id=?').run(this.now(), id);
    }
  }

  async close() {
    this.closed = true;
    this.suspend();
    await this.sdk?.dispatcher?.destroy();
  }
}
