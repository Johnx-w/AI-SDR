import { classifyInboundReply } from './communication-rounds.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { leadDevelopment } from './lead-development.mjs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const kinds = { conversations: 'conv_', messages: 'msg_', demands: 'dem_', tasks: 'task_' };
const channels = ['email', 'whatsapp', 'form', 'phone', 'other'];
const ownerships = ['auto', 'human'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (value, name, maximum = 500, required = false) => {
  if (value === undefined || value === null) {
    if (required) throw fail(400, '请填写' + name);
    return '';
  }
  if (
    typeof value !== 'string' ||
    value.length > maximum ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
  )
    throw fail(400, name + '格式错误或内容过长');
  const result = value.trim();
  if (required && !result) throw fail(400, '请填写' + name);
  return result;
};
const choice = (value, options, fallback, name) => {
  const result = value ?? fallback;
  if (!options.includes(result)) throw fail(400, name + '不正确');
  return result;
};
const ids = (value, name, maximum = 30) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maximum) throw fail(400, name + '格式或数量不正确');
  return [...new Set(value.map((item) => text(item, name, 180, true)))];
};
const date = (value, name, required = true) => {
  const result = text(value, name, 40, required);
  if (!result && !required) return '';
  if (
    !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/u.test(result) ||
    !Number.isFinite(Date.parse(result))
  )
    throw fail(400, name + '必须是带时区的有效时间');
  if (new Date(result.slice(0, 10)).toISOString().slice(0, 10) !== result.slice(0, 10))
    throw fail(400, name + '日期无效');
  return new Date(result).toISOString();
};
const account = (value, channel, required = false) => {
  const result = text(value, '对外账号', 240, required);
  if (!result || channel !== 'email') return result;
  if (!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/u.test(result))
    throw fail(400, '请填写有效的对外邮箱账号');
  return result.toLowerCase();
};
const safeAttachment = (value) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw fail(400, '附件必须为有效的 HTTP/HTTPS 链接');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw fail(400, '附件链接不正确');
  return url.href;
};
const canonical = (value) =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
const hash = (value) => createHash('sha256').update(canonical(value)).digest('hex');
const readOnly = new Set([
  'id',
  'version',
  'createdAt',
  'updatedAt',
  'productVersions',
  'productReadiness',
  'audit',
  'events',
  'completedAt',
  'resultMessageId',
]);
const requestHash = (value) =>
  hash(Object.fromEntries(Object.entries(value).filter(([key]) => !readOnly.has(key))));
const overlapping = (left, right) => left.some((id) => right.includes(id));
const actualEmail = (message) =>
  message.channel === 'email' &&
  ((message.direction === 'inbound' && message.deliveryStatus === 'received') ||
    (message.direction === 'outbound' && ['sent', 'accepted'].includes(message.deliveryStatus)));
// This graph records real business activity. It does not fetch mail, send mail,
// turn acquisition scores into inquiries, or share the technical mailbox pilot.
export class CustomerBusiness {
  constructor({
    path = ':memory:',
    scope = '',
    customer = async () => null,
    product = async () => null,
    now = () => new Date(),
  } = {}) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.scope = String(scope);
    this.customer = customer;
    this.product = product;
    this.now = now;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS customer_business_entities(
        scope TEXT NOT NULL,kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,
        PRIMARY KEY(scope,kind,id));
      CREATE TABLE IF NOT EXISTS customer_business_requests(
        scope TEXT NOT NULL,kind TEXT NOT NULL,request_key TEXT NOT NULL,body_hash TEXT NOT NULL,entity_id TEXT NOT NULL,
        PRIMARY KEY(scope,kind,request_key));
      CREATE INDEX IF NOT EXISTS business_entity_customer ON customer_business_entities(scope,kind,json_extract(data,'$.customerId'));
      CREATE INDEX IF NOT EXISTS business_external_message ON customer_business_entities(scope,json_extract(data,'$.externalId')) WHERE kind='messages';
      CREATE INDEX IF NOT EXISTS business_mailbox_message ON customer_business_entities(scope,json_extract(data,'$.mailboxMessageId')) WHERE kind='messages';
      CREATE TABLE IF NOT EXISTS customer_business_contexts(
        scope TEXT NOT NULL,customer_id TEXT NOT NULL,data TEXT NOT NULL,
        PRIMARY KEY(scope,customer_id));
      CREATE TABLE IF NOT EXISTS customer_business_sync(
        scope TEXT PRIMARY KEY, hash TEXT NOT NULL, error TEXT NOT NULL);`);
    this.db.exec('CREATE TABLE IF NOT EXISTS business_reply_migrations(scope TEXT PRIMARY KEY)');
    if (!this.db.prepare('SELECT 1 FROM business_reply_migrations WHERE scope=?').get(this.scope)) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        if (
          this.db
            .prepare('INSERT OR IGNORE INTO business_reply_migrations VALUES(?)')
            .run(this.scope).changes
        ) {
          for (const message of this.all('messages')) {
            if (message.direction === 'inbound') this.put('messages', message);
          }
        }
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }
  timestamp() {
    const now = this.now();
    const result = now instanceof Date ? now : new Date(now);
    if (!Number.isFinite(result.getTime())) throw fail(500, '业务记录时间不可用');
    return result.toISOString();
  }
  get(kind, id) {
    if (!Object.hasOwn(kinds, kind)) throw fail(400, '业务记录类型不正确');
    const row = this.db
      .prepare('SELECT data FROM customer_business_entities WHERE scope=? AND kind=? AND id=?')
      .get(this.scope, kind, id);
    return row ? JSON.parse(row.data) : null;
  }
  all(kind, customerId) {
    return this.db
      .prepare(
        `SELECT data FROM customer_business_entities WHERE scope=? AND kind=?${customerId ? " AND json_extract(data,'$.customerId')=?" : ''} ORDER BY rowid`,
      )
      .all(this.scope, kind, ...(customerId ? [customerId] : []))
      .map((row) => JSON.parse(row.data));
  }
  findMessageReference(customerId, externalId) {
    if (!customerId || !externalId) return null;
    return (
      this.db
        .prepare(
          `SELECT id, json_extract(data,'$.conversationId') AS conversationId
           FROM customer_business_entities INDEXED BY business_external_message
           WHERE scope=? AND kind='messages' AND json_extract(data,'$.externalId')=?
             AND json_extract(data,'$.customerId')=?
           ORDER BY rowid LIMIT 1`,
        )
        .get(this.scope, externalId, customerId) || null
    );
  }
  context(customerId) {
    const row = this.db
      .prepare('SELECT data FROM customer_business_contexts WHERE scope=? AND customer_id=?')
      .get(this.scope, customerId);
    const context = row
      ? JSON.parse(row.data)
      : { customerId, fixedEmail: '', doNotContact: false, refusalMessageId: '', updatedAt: '' };
    return context;
  }
  contexts() {
    return this.db
      .prepare('SELECT data FROM customer_business_contexts WHERE scope=? ORDER BY rowid')
      .all(this.scope)
      .map(({ data }) => JSON.parse(data));
  }
  overview() {
    return {
      conversations: this.all('conversations'),
      demands: this.all('demands'),
      tasks: this.all('tasks'),
      messages: this.db
        .prepare(
          `SELECT data->>'customerId' AS customerId, data->>'updatedAt' AS updatedAt,
            data->>'capturedAt' AS capturedAt, data->>'createdAt' AS createdAt
          FROM customer_business_entities WHERE scope=? AND kind='messages' ORDER BY rowid`,
        )
        .all(this.scope),
      customerContexts: this.contexts(),
    };
  }
  outreachContactFacts() {
    return {
      conversations: this.db
        .prepare(
          `SELECT data->>'customerId' AS customerId,
        data->>'ownership' AS ownership,data->>'status' AS status
        FROM customer_business_entities WHERE scope=? AND kind='conversations'`,
        )
        .all(this.scope),
      messages: this.db
        .prepare(
          `SELECT data->>'customerId' AS customerId,data->>'deliveryStatus' AS deliveryStatus
        FROM customer_business_entities WHERE scope=? AND kind='messages'`,
        )
        .all(this.scope),
      customerContexts: this.contexts(),
    };
  }
  development(customerId) {
    const { revision } = this.db
      .prepare("SELECT total_changes() || ':' || data_version AS revision FROM pragma_data_version")
      .get();
    if (revision !== this.developmentRevision) {
      if (customerId)
        return leadDevelopment({
          customerContexts: [this.context(customerId)],
          messages: this.all('messages', customerId),
          demands: this.all('demands', customerId),
        });
      this.decorate = leadDevelopment({
        customerContexts: this.contexts(),
        messages: this.all('messages'),
        demands: this.all('demands'),
      });
      this.developmentRevision = revision;
    }
    return this.decorate;
  }
  putContext(context) {
    const current = this.context(context.customerId);
    this.db
      .prepare(
        'INSERT INTO customer_business_contexts VALUES(?,?,?) ON CONFLICT(scope,customer_id) DO UPDATE SET data=excluded.data',
      )
      .run(this.scope, context.customerId, JSON.stringify({ ...current, ...context }));
  }
  put(kind, record) {
    if (kind === 'messages' && record.direction === 'inbound') {
      const decision = classifyInboundReply(record);
      record = { ...record, businessKind: decision.kind, requestType: decision.requestType };
    }
    this.db
      .prepare(
        'INSERT INTO customer_business_entities VALUES(?,?,?,?) ON CONFLICT(scope,kind,id) DO UPDATE SET data=excluded.data',
      )
      .run(this.scope, kind, record.id, JSON.stringify(record));
  }
  required(kind, id, name) {
    const record = this.get(kind, text(id, name, 180, true));
    if (!record) throw fail(404, name + '不存在或属于其他客户表');
    return record;
  }
  async actualCustomer(id) {
    const result = await this.customer(id);
    if (!result || result.record_id !== id) throw fail(404, '客户不存在，请先在 T2 核对企业档案');
    return result;
  }
  sameCustomer(record, customerId, name) {
    if (record.customerId !== customerId) throw fail(409, name + '属于其他客户，不能关联');
  }
  sameConversation(record, conversationId, name) {
    if (record.conversationId !== conversationId) throw fail(409, name + '属于其他会话，不能关联');
  }
  async products(productIds) {
    const versions = {};
    let ready = productIds.length > 0;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(
      new Date(this.timestamp()),
    );
    for (const id of productIds) {
      const item = await this.product(id);
      if (!item || item.id !== id || !Number.isInteger(item.version))
        throw fail(404, '关联产品不存在，请先在 T5 核对资料');
      versions[id] = item.version;
      if (item.status !== 'approved' || (item.effectiveDate && item.effectiveDate > today))
        ready = false;
    }
    return {
      productVersions: versions,
      productReadiness: !productIds.length ? 'unlinked' : ready ? 'ready' : 'pending',
    };
  }
  view({ customerId, productId } = {}) {
    let conversations = this.all('conversations');
    let messages = this.all('messages');
    let demands = this.all('demands');
    let tasks = this.all('tasks');
    if (customerId) {
      conversations = conversations.filter((record) => record.customerId === customerId);
      messages = messages.filter((record) => record.customerId === customerId);
      demands = demands.filter((record) => record.customerId === customerId);
      tasks = tasks.filter((record) => record.customerId === customerId);
    }
    if (productId) {
      demands = demands.filter((record) => record.productIds.includes(productId));
      const demandIds = demands.map((record) => record.id);
      tasks = tasks.filter(
        (record) =>
          record.productIds.includes(productId) || overlapping(record.demandIds, demandIds),
      );
      const conversationIds = new Set(
        [...demands, ...tasks].map((record) => record.conversationId).filter(Boolean),
      );
      conversations = conversations.filter((record) => conversationIds.has(record.id));
      messages = messages.filter((record) => conversationIds.has(record.conversationId));
    }
    const customerIds = new Set(
      [...conversations, ...messages, ...demands, ...tasks].map((record) => record.customerId),
    );
    const contexts = this.contexts();
    if (!productId)
      for (const context of contexts)
        if (!customerId || context.customerId === customerId) customerIds.add(context.customerId);
    if (customerId) customerIds.add(customerId);
    const contextMap = new Map(contexts.map((context) => [context.customerId, context]));
    return {
      conversations,
      messages,
      demands,
      tasks,
      customerContexts: [...customerIds].map((id) => contextMap.get(id) || this.context(id)),
    };
  }
  async save(kind, value, options, normalize, after) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw fail(400, '业务记录格式不正确');
    const prior = value.id ? this.required(kind, value.id, '业务记录') : null;
    const { expectedVersion, idempotencyKey } = options || {};
    if (
      idempotencyKey !== undefined &&
      (prior || typeof idempotencyKey !== 'string' || !/^[\w-]{8,100}$/u.test(idempotencyKey))
    )
      throw fail(400, '新增业务记录需要有效的操作编号');
    const bodyHash = requestHash(value);
    if (idempotencyKey) {
      const request = this.db
        .prepare(
          'SELECT * FROM customer_business_requests WHERE scope=? AND kind=? AND request_key=?',
        )
        .get(this.scope, kind, idempotencyKey);
      if (request) {
        if (request.body_hash !== bodyHash) throw fail(409, '同一操作编号不能提交不同业务内容');
        return this.required(kind, request.entity_id, '原操作记录');
      }
    }
    const normalized = await normalize.call(this, value, prior);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (idempotencyKey) {
        const request = this.db
          .prepare(
            'SELECT * FROM customer_business_requests WHERE scope=? AND kind=? AND request_key=?',
          )
          .get(this.scope, kind, idempotencyKey);
        if (request) {
          if (request.body_hash !== bodyHash) throw fail(409, '同一操作编号不能提交不同业务内容');
          const existing = this.required(kind, request.entity_id, '原操作记录');
          this.db.exec('COMMIT');
          return existing;
        }
      }
      const current = prior ? this.required(kind, prior.id, '业务记录') : null;
      const expected = expectedVersion ?? value.version;
      if (current && (!Number.isInteger(expected) || current.version !== expected))
        throw fail(409, '业务记录已更新，请刷新后再操作');
      if (!current && expected !== undefined && expected !== 0)
        throw fail(409, '新记录不能指定已有版本');
      let record;
      if (kind === 'messages' && normalized.externalId && !current) {
        const duplicates = this.all('messages').filter(
          (message) =>
            message.externalId === normalized.externalId &&
            message.channel === normalized.channel &&
            message.account === normalized.account,
        );
        if (duplicates.length > 1) throw fail(409, '存在重复外部消息编号，请先核对');
        if (duplicates[0]) {
          if (!this.sameOriginalMessage(duplicates[0], normalized))
            throw fail(409, '同一外部消息编号不能记录不同的原文或归属');
          record = duplicates[0];
        }
      }
      if (!record) {
        const now = this.timestamp();
        record = {
          ...normalized,
          id: current?.id || kinds[kind] + randomUUID().replaceAll('-', ''),
          version: (current?.version || 0) + 1,
          createdAt: current?.createdAt || now,
          updatedAt: now,
        };
        this.put(kind, record);
        after?.call(this, record, current);
        record = this.get(kind, record.id);
      }
      if (idempotencyKey)
        this.db
          .prepare('INSERT INTO customer_business_requests VALUES(?,?,?,?,?)')
          .run(this.scope, kind, idempotencyKey, bodyHash, record.id);
      this.db.exec('COMMIT');
      return record;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  async normalizeConversation(value, prior) {
    const customerId = text(value.customerId, '客户编号', 180, true);
    await this.actualCustomer(customerId);
    if (prior && prior.customerId !== customerId) throw fail(409, '会话不能更换所属企业');
    const channel = choice(value.channel, channels, 'email', '沟通渠道');
    if (
      prior &&
      prior.channel !== channel &&
      this.all('messages').some((message) => message.conversationId === prior.id)
    )
      throw fail(409, '已有消息的会话不能更换渠道');
    const outward = account(value.account, channel);
    const fixed = this.context(customerId).fixedEmail;
    if (channel === 'email' && fixed && outward && fixed !== outward)
      throw fail(409, '客户已经绑定固定邮箱，请沿用 ' + fixed);
    if (
      prior &&
      prior.account !== outward &&
      this.all('messages').some(
        (message) => message.conversationId === prior.id && actualEmail(message),
      )
    )
      throw fail(409, '已开始邮件沟通的会话不能更换对外邮箱');
    return {
      customerId,
      title: text(value.title, '会话主题', 240, true),
      channel,
      account: outward,
      participant: text(value.participant, '客户联系入口', 500),
      ownership: choice(value.ownership, ownerships, 'auto', '接待归属'),
      owner: text(value.owner, '负责人', 120),
      status: choice(value.status, ['active', 'closed'], 'active', '会话状态'),
      audit: prior?.audit || [],
    };
  }
  saveConversation(value, options = {}) {
    return this.save(
      'conversations',
      value,
      options,
      this.normalizeConversation,
      function (record) {
        const context = this.context(record.customerId);
        if (
          record.channel === 'email' &&
          context.fixedEmail &&
          record.account &&
          record.account !== context.fixedEmail
        )
          throw fail(409, '客户已经绑定固定邮箱，请沿用 ' + context.fixedEmail);
        if (!context.updatedAt) this.putContext({ ...context, updatedAt: record.updatedAt });
      },
    );
  }
  sameOriginalMessage(left, right) {
    return [
      'customerId',
      'conversationId',
      'channel',
      'direction',
      'subject',
      'body',
      'from',
      'to',
      'account',
      'occurredAt',
      'deliveryStatus',
      'classification',
      'externalId',
      'attachments',
      'actualConfirmed',
      'origin',
    ].every((key) => canonical(left[key]) === canonical(right[key]));
  }
  async normalizeMessage(value, prior) {
    const customerId = text(value.customerId, '客户编号', 180, true);
    await this.actualCustomer(customerId);
    const conversationId = text(value.conversationId, '会话编号', 180, true);
    const conversation = this.required('conversations', conversationId, '会话');
    this.sameCustomer(conversation, customerId, '会话');
    const channel = choice(value.channel, channels, conversation.channel, '沟通渠道');
    const direction = choice(
      value.direction,
      ['inbound', 'outbound', 'note'],
      undefined,
      '消息方向',
    );
    const deliveryStatus = choice(
      value.deliveryStatus,
      ['received', 'sent', 'accepted', 'failed', 'unknown', 'recorded'],
      undefined,
      '消息实际状态',
    );
    if (
      (direction === 'inbound' && deliveryStatus !== 'received') ||
      (direction === 'outbound' &&
        !['sent', 'accepted', 'failed', 'unknown'].includes(deliveryStatus)) ||
      (direction === 'note' && deliveryStatus !== 'recorded')
    )
      throw fail(400, '消息方向与实际收发状态不一致，草稿不能记为已发送');
    if (channel !== conversation.channel && direction !== 'note')
      throw fail(409, '消息渠道与所属会话不一致');
    if (value.actualConfirmed !== true || (value.origin !== undefined && value.origin !== 'manual'))
      throw fail(400, '请确认登记的是真实沟通；本入口不接入邮箱试点或自动发信');
    const outward = account(
      value.account ?? conversation.account,
      channel,
      channel === 'email' && direction !== 'note',
    );
    const fixed = this.context(customerId).fixedEmail;
    if (channel === 'email' && fixed && outward && fixed !== outward)
      throw fail(409, '客户已经绑定固定邮箱，请沿用 ' + fixed);
    if (
      channel === 'email' &&
      direction !== 'note' &&
      conversation.account &&
      outward !== conversation.account
    )
      throw fail(409, '消息对外邮箱与会话账号不一致');
    const from = text(value.from, '发件方', 500, direction !== 'note');
    const to = text(value.to, '收件方', 500, direction !== 'note');
    if (channel === 'email' && direction !== 'note') {
      const side = direction === 'inbound' ? to : from;
      const addresses = side.match(/[^\s<>@,;]+@[^\s<>@,;]+/gu) || [];
      if (!addresses.map((item) => item.toLowerCase()).includes(outward))
        throw fail(400, '真实邮件的收发方必须包含所填对外邮箱');
    }
    const demandIds = ids(value.demandIds, '关联需求');
    for (const id of demandIds) {
      const demand = this.required('demands', id, '需求');
      this.sameCustomer(demand, customerId, '需求');
      this.sameConversation(demand, conversationId, '需求');
    }
    const classification = choice(
      value.classification,
      ['normal', 'auto_reply', 'unverified', 'unsubscribe', 'hard_bounce', 'complaint'],
      'normal',
      '消息分类',
    );
    if (
      direction === 'outbound' &&
      ['unsubscribe', 'hard_bounce', 'complaint'].includes(classification)
    )
      throw fail(400, '客户拒绝、退信或投诉必须登记为实际收到的消息或确认记录');
    if (
      value.attachments !== undefined &&
      (!Array.isArray(value.attachments) || value.attachments.length > 10)
    )
      throw fail(400, '附件链接格式或数量不正确');
    const attachments = [
      ...new Set(
        (value.attachments || []).map((item) => safeAttachment(text(item, '附件链接', 2000, true))),
      ),
    ];
    const record = {
      customerId,
      conversationId,
      channel,
      direction,
      subject: text(value.subject, '消息主题', 500),
      body: text(value.body, '沟通原文', 20000, true),
      from,
      to,
      account: outward,
      occurredAt: date(value.occurredAt, '实际沟通时间'),
      deliveryStatus,
      classification,
      externalId: text(value.externalId, '外部消息编号', 500),
      attachments,
      demandIds,
      actualConfirmed: true,
      origin: 'manual',
      notes: text(value.notes, '沟通备注', 2000),
    };
    if (prior && !this.sameOriginalMessage(prior, record))
      throw fail(409, '沟通原文及实际收发事实不可覆盖，只能补充需求关联和备注');
    if (prior)
      for (const demand of this.all('demands').filter(
        (item) => item.sourceMessageId === prior.id,
      )) {
        if (!record.demandIds.includes(demand.id))
          throw fail(409, '不能移除作为需求原始依据的消息关联');
      }
    return record;
  }
  saveMessage(value, options = {}) {
    return this.save('messages', value, options, this.normalizeMessage, function (record, prior) {
      if (!prior && actualEmail(record)) {
        const context = this.context(record.customerId);
        if (context.fixedEmail && context.fixedEmail !== record.account)
          throw fail(409, '客户已有其他固定邮箱');
        this.putContext({ ...context, fixedEmail: record.account, updatedAt: record.updatedAt });
        const conversation = this.required('conversations', record.conversationId, '会话');
        if (!conversation.account)
          this.put('conversations', {
            ...conversation,
            account: record.account,
            version: conversation.version + 1,
            updatedAt: record.updatedAt,
          });
      }
      if (!prior) this.applyIncoming(record);
    });
  }
  async normalizeDemand(value, prior) {
    const customerId = text(value.customerId, '客户编号', 180, true);
    await this.actualCustomer(customerId);
    const conversationId = text(value.conversationId, '会话编号', 180, true);
    const conversation = this.required('conversations', conversationId, '会话');
    this.sameCustomer(conversation, customerId, '会话');
    const sourceMessageId = text(value.sourceMessageId, '需求来源消息', 180, true);
    const source = this.required('messages', sourceMessageId, '来源消息');
    this.sameCustomer(source, customerId, '来源消息');
    this.sameConversation(source, conversationId, '来源消息');
    if (
      prior &&
      ['customerId', 'conversationId', 'sourceMessageId'].some(
        (key) => prior[key] !== { customerId, conversationId, sourceMessageId }[key],
      )
    )
      throw fail(409, '需求不能更换企业、会话或原始依据');
    if (
      !source.actualConfirmed ||
      !(
        (source.direction === 'inbound' && source.deliveryStatus === 'received') ||
        (source.direction === 'note' &&
          source.channel === 'phone' &&
          source.deliveryStatus === 'recorded')
      ) ||
      ['auto_reply', 'unverified', 'unsubscribe', 'hard_bounce'].includes(source.classification)
    )
      throw fail(409, '需求必须依据客户实际来信或已确认的通话记录，不能由潜客评分或已发邮件生成');
    const evidenceQuote = text(value.evidenceQuote, '需求原文引文', 5000, true);
    if (!source.body.includes(evidenceQuote))
      throw fail(400, '需求引文必须逐字出现在来源消息原文中');
    const evidence = value.evidence || prior?.evidence || [];
    if (!Array.isArray(evidence) || evidence.length > 500) throw fail(400, '需求依据格式错误');
    for (const item of evidence) {
      const message = this.required('messages', item.messageId, '需求依据消息');
      this.sameCustomer(message, customerId, '需求依据');
      this.sameConversation(message, conversationId, '需求依据');
      if (
        !message.actualConfirmed ||
        message.direction !== 'inbound' ||
        message.deliveryStatus !== 'received' ||
        ['auto_reply', 'unverified', 'unsubscribe', 'hard_bounce'].includes(
          message.classification,
        ) ||
        !message.body.includes(text(item.quote, '需求引文', 5000, true))
      )
        throw fail(400, '需求补充必须有同会话真实客户原文');
    }
    const productIds = ids(value.productIds, '产品资料');
    return {
      customerId,
      conversationId,
      sourceMessageId,
      evidence,
      origin: value.origin === 'automatic' ? 'automatic' : prior?.origin || 'manual',
      title: text(value.title, '需求名称', 240, true),
      category: choice(
        value.category,
        ['ventilation', 'shutters', 'indoor', 'outdoor', 'other'],
        'other',
        '品类',
      ),
      direction: choice(value.direction, ['finished', 'materials', 'samples', ''], '', '供货方向'),
      productText: text(value.productText, '客户所需产品', 1000),
      productIds,
      ...(await this.products(productIds)),
      specifications: text(value.specifications, '客户规格要求', 6000),
      quantity: text(value.quantity, '客户所需数量', 200),
      unit: text(value.unit, '数量单位', 100),
      stage: choice(
        value.stage,
        ['new', 'clarifying', 'quoting', 'sampling', 'negotiating', 'won', 'lost', 'closed'],
        'new',
        '需求阶段',
      ),
      owner: text(value.owner, '负责人', 120),
      ownership: choice(value.ownership, ownerships, 'auto', '需求接待归属'),
      evidenceQuote,
    };
  }
  saveDemand(value, options = {}) {
    return this.save('demands', value, options, this.normalizeDemand, function (record) {
      for (const id of new Set([
        record.sourceMessageId,
        ...(record.evidence || []).map((e) => e.messageId),
      ])) {
        const source = this.required('messages', id, '来源消息');
        if (!source.demandIds.includes(record.id))
          this.put('messages', {
            ...source,
            demandIds: [...source.demandIds, record.id],
            version: source.version + 1,
            updatedAt: record.updatedAt,
          });
      }
    });
  }
  applyIncoming(message) {
    if (message.classification === 'unsubscribe' && !message.demandIds.length)
      this.putContext({
        ...this.context(message.customerId),
        doNotContact: true,
        refusalMessageId: message.id,
        updatedAt: message.updatedAt,
      });
    if (message.classification === 'complaint') {
      const conversation = this.required('conversations', message.conversationId, '会话');
      this.put('conversations', {
        ...conversation,
        ownership: 'human',
        version: conversation.version + 1,
        updatedAt: message.updatedAt,
        audit: [
          ...conversation.audit,
          { action: 'complaint_handoff', at: message.updatedAt, messageId: message.id },
        ],
      });
    }
  }
  close() {
    this.db.close();
  }
}
