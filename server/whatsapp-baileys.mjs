import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { whatsappError } from './whatsapp-api.mjs';

export const baileysMessageId = (id) => typeof id === 'string' && /^[\w+/=-]{5,150}$/.test(id);
const jid = (v) => (typeof v === 'string' && /^\d+@(s\.whatsapp\.net|lid)$/.test(v) ? v : '');

function contactName(saved, verified, profile) {
  const names = [profile, verified, saved];
  for (let index = names.length - 1; index >= 0; index--) {
    const value = names[index];
    if (typeof value === 'string' && value.trim())
      return { name: value.trim().slice(0, 150), nameRank: index + 1 };
  }
  return { name: '', nameRank: 0 };
}
function profileUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      /(^|\.)(whatsapp\.net|fbcdn\.net)$/.test(url.hostname) &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // Contact updates may contain placeholders in place of a URL.
  }
}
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
  let type, body, target, media;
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
    const wrapper = message.message?.ephemeralMessage?.message ?? message.message;
    if (part?.viewOnce || Object.keys(wrapper).some((k) => k.startsWith('viewOnceMessage'))) {
      type = 'view_once';
      body = '';
    } else if (
      typeof part?.directPath === 'string' &&
      part.directPath.startsWith('/') &&
      part.mediaKey
    ) {
      media = {
        mime: part.mimetype,
        name: part.fileName,
        size: Number(part.fileLength),
        hash: part.fileSha256 && Buffer.from(part.fileSha256).toString('base64'),
        source: {
          directPath: part.directPath,
          mediaKey: Buffer.from(part.mediaKey).toString('base64'),
        },
      };
    }
  }
  return {
    media,
    provider,
    customer: phoneJid?.split('@')[0] ?? '',
    bsuid: lid,
    address,
    ...contactName(
      null,
      key.fromMe ? null : message.verifiedBizName,
      key.fromMe ? null : message.pushName,
    ),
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

  status(id, includeInbox = false) {
    const session = this.sessions.get(id);
    const row = this.store.number(id);
    return {
      status: session?.status || 'disconnected',
      synchronized: session?.status === 'connected' && session.synced === true,
      qr: session?.qrExpires > this.now() ? session.qr : '',
      issue: row?.issue || '',
      ...(includeInbox &&
        session?.status === 'connected' &&
        row?.display && {
          inbox: this.store.publicNumber(
            { ...row, project_name: this.store.project(row.project)?.name },
            true,
          ),
        }),
    };
  }

  contacts(id, contacts) {
    if (!Array.isArray(contacts) || !contacts.length) return;
    this.store.atomic(() => {
      for (const item of contacts) {
        const { name, nameRank } = contactName(
          item?.name,
          item?.verifiedName,
          item?.notify || item?.username,
        );
        const image = item?.imgUrl;
        const avatarUrl = image === null || image === 'removed' ? '' : profileUrl(image);
        if (!name && avatarUrl === undefined && image !== 'changed') continue;
        const addresses = new Set(
          [item.id, item.lid, item.phoneNumber].map((value) =>
            jid(this.sdk.jidNormalizedUser(typeof value === 'string' ? value : '')),
          ),
        );
        addresses.delete('');
        if (image === 'changed') this.refreshAvatar(id, addresses.values().next().value, true);
        if (name || avatarUrl !== undefined)
          for (const address of addresses)
            this.store.saveLinkedContact(id, address, name, avatarUrl, nameRank);
      }
    });
  }

  refreshAvatar(id, address, force = false) {
    const session = this.sessions.get(id);
    if (session?.status !== 'connected' || !jid(address) || !session.socket.profilePictureUrl)
      return;
    if (
      (!force && (session.avatarChecked.get(address) ?? 0) > this.now()) ||
      session.avatarLoading >= 6
    )
      return;
    if (session.avatarChecked.size >= 1000)
      session.avatarChecked.delete(session.avatarChecked.keys().next().value);
    session.avatarChecked.set(address, this.now() + 15 * 60_000);
    session.avatarLoading++;
    void (async () => {
      try {
        const url = await session.socket.profilePictureUrl(address, 'preview', 5000);
        const avatarUrl = url ? profileUrl(url) : '';
        if (avatarUrl !== undefined && this.sessions.get(id) === session)
          this.store.saveLinkedContact(id, address, '', avatarUrl);
      } catch (error) {
        if ([401, 404].includes(error?.output?.statusCode) && this.sessions.get(id) === session)
          this.store.saveLinkedContact(id, address, '', '');
      } finally {
        session.avatarLoading--;
      }
    })().catch(() => {});
  }

  async requestHistory(id, address, anchor) {
    const session = this.sessions.get(id);
    if (session?.status !== 'connected' || !session.socket.fetchMessageHistory)
      throw whatsappError(409, '请先连接扫码号码，再同步历史消息');
    if (!jid(address) || !baileysMessageId(anchor?.provider))
      throw whatsappError(409, '这段会话暂无可用于获取更早记录的 WhatsApp 消息');
    const requested = session.historyRequest;
    if (requested && this.now() - requested.time < 5000)
      throw whatsappError(429, '历史消息请求已提交，请稍后再试');
    const request = { time: this.now() };
    session.historyRequest = request;
    try {
      const receipt = await session.socket.fetchMessageHistory(
        50,
        {
          id: anchor.provider,
          remoteJid: address,
          fromMe: anchor.kind === 'reply',
        },
        anchor.time,
      );
      if (!receipt) throw new Error('Missing WhatsApp history request ID');
    } catch {
      if (session.historyRequest === request) session.historyRequest = null;
      throw whatsappError(502, '历史消息请求未送达，请检查手机和扫码连接后重试');
    }
  }

  async connect(id, attempt = 0) {
    if (!this.available) throw whatsappError(503, 'Baileys 运行环境未配置');
    if (this.closed) throw whatsappError(503, '收件箱正在关闭');
    const row = this.store.number(id);
    if (row?.transport !== 'baileys') throw whatsappError(404, '没有找到此扫码号码');
    if (row.disconnected) throw whatsappError(409, '号码已断开连接');
    if (this.sessions.has(id)) return this.status(id);
    const session = {
      status: 'connecting',
      attempt,
      initial: [],
      avatarChecked: new Map(),
      avatarLoading: 0,
    };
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
        syncFullHistory: true,
        shouldSyncHistoryMessage: () => true,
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
      const paired = (consume) => {
        if (session.status === 'connected') consume();
        else session.initial.push(consume);
      };
      const parse = (messages) =>
        (Array.isArray(messages) ? messages : [])
          .map((message) => baileysMessage(this.sdk, message))
          .filter(Boolean);
      event('messaging-history.set', ({ messages, contacts }) =>
        paired(() => {
          this.contacts(id, contacts);
          this.onMessages(
            id,
            parse(messages).sort((a, b) => a.time - b.time),
            false,
            true,
          );
        }),
      );
      for (const name of ['contacts.upsert', 'contacts.update'])
        event(name, (contacts) => paired(() => this.contacts(id, contacts)));
      event('messages.upsert', ({ messages, type }) => {
        const live = session.status === 'connected' && type === 'notify';
        paired(() => {
          const items = parse(messages);
          this.onMessages(id, items, live);
          if (live)
            for (const item of items) if (!item.outgoing) this.refreshAvatar(id, item.address);
        });
      });
      event('messages.update', (updates) => {
        for (const { key, update } of updates) {
          const status = baileysStatus(update.status);
          if (key.fromMe && status && baileysMessageId(key.id)) this.onReceipt(id, key.id, status);
          if (
            update.messageStubType != null &&
            update.messageStubType === this.sdk.WAMessageStubType?.REVOKE &&
            baileysMessageId(update.key?.id)
          ) {
            const item = baileysMessage(this.sdk, {
              key: { ...key, id: update.key.id },
              messageTimestamp: Math.floor(this.now() / 1000),
              message: {
                protocolMessage: { type: this.sdk.proto.Message.ProtocolMessage.Type.REVOKE, key },
              },
            });
            if (item) this.onMessages(id, [item], false);
          } else if (update.message) {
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
      for (const consume of session.initial.splice(0)) consume();
      if (socket.resyncAppState && !session.contactSyncStarted) {
        session.contactSyncStarted = true;
        void socket.resyncAppState(['critical_unblock_low'], false).catch(() => {});
      }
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

  async media(source, type) {
    this.sdk ??= await this.loadSdk();
    // The pinned SDK forwards the dispatcher, but does not forward AbortSignal to fetch.
    const signal = AbortSignal.timeout(60000);
    const download = this.sdk.downloadContentFromMessage(source, type, {
      options: { dispatcher: this.sdk.dispatcher },
    });
    const deadline = new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
    const stream = await Promise.race([download, deadline]);
    if (stream.destroy)
      signal.addEventListener('abort', () => stream.destroy(signal.reason), { once: true });
    return stream;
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
