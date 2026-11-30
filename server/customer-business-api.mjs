import { emptyBusinessCounts } from '../src/domain/reply-classification.mjs';
import { extractAutomaticDemands } from './automatic-demands.mjs';
import { createHash } from 'node:crypto';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { CustomerBusiness } from './customer-business.mjs';
import { CustomerBusinessFeishu } from './customer-business-feishu.mjs';
import { isOriginalT5, ProductKnowledgeFeishu } from './product-knowledge-feishu.mjs';
import { fieldText } from './feishu.mjs';
import { decorateLeadDevelopment } from './lead-development.mjs';
import { customerMirrorFields } from './customer-mirror.mjs';
import { enrichCommunicationMessages } from './communication-analysis.mjs';
import { BUSINESS_TABLE_ID_ENV } from './feishu-business-client.mjs';
import { FollowUpFeishu, followUpEnvironment } from './follow-up-feishu.mjs';
import { checkMirrorMaintenance } from './mirror-maintenance.mjs';

export const CUSTOMER_BUSINESS_VERSION = 't1-t3-t4-v2';
const kinds = new Set(['conversations', 'messages', 'demands', 'tasks']);
const fail = (status, message) => Object.assign(new Error(message), { status });
const mirrorHash = (workspace, products, env) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        version: CUSTOMER_BUSINESS_VERSION,
        workspace: {
          ...workspace,
          tasks: workspace.tasks.filter((task) => task.origin === 'automatic-followup'),
        },
        products,
        tables: Object.values(BUSINESS_TABLE_ID_ENV).map((key) => env[key] || ''),
        followUpDestination: [env.FOLLOWUP_FEISHU_APP_TOKEN, env.FOLLOWUP_FEISHU_TABLE_ID],
      }),
    )
    .digest('hex');

// The HTTP entry point owns graph persistence and its collaboration mirror.
// A saved business record remains readable when the mirror needs reconciliation.
export class CustomerBusinessApi {
  constructor({
    getEnv,
    fetchImpl = fetch,
    knowledge,
    loadCustomers,
    customerRecord,
    customerRemoteId,
    syncCustomers,
    saveCustomerFields,
    communicationModel,
    isMaintaining = () => false,
  }) {
    this.getEnv = getEnv;
    this.fetch = fetchImpl;
    this.knowledge = knowledge;
    this.loadCustomers = loadCustomers;
    this.customerRecord = customerRecord;
    this.customerRemoteId = customerRemoteId;
    this.syncCustomers = syncCustomers;
    this.saveCustomerFields = saveCustomerFields;
    this.communicationModel = communicationModel;
    this.isMaintaining = isMaintaining;
    this.active = 0;
    this.current = null;
    this.syncTail = Promise.resolve();
  }
  state() {
    const env = this.getEnv();
    const path = env.CUSTOMER_BUSINESS_DB_PATH || env.BATCH_DB_PATH || ':memory:';
    const scope = String(env.FEISHU_APP_TOKEN || '') + '/' + String(env.FEISHU_TABLE_ID || '');
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          path,
          scope,
          env.FEISHU_APP_ID || '',
          env.FEISHU_APP_SECRET || '',
          Object.entries(env).filter(
            ([key]) =>
              Object.values(BUSINESS_TABLE_ID_ENV).includes(key) ||
              /^(RESEARCH_MODEL_|DEEPSEEK_|FOLLOWUP_FEISHU_)/.test(key),
          ),
        ]),
      )
      .digest('hex');
    if (this.current?.fingerprint === fingerprint) return this.current;
    this.reset();
    const store = new CustomerBusiness({
      path,
      scope,
      customer: this.customerRecord,
      product: async (id) => this.knowledge().get(id),
    });
    const tasksOnly = Boolean(env.FOLLOWUP_FEISHU_APP_TOKEN);
    const mirrorEnv = tasksOnly ? followUpEnvironment(env) : env;
    const Mirror = tasksOnly ? FollowUpFeishu : CustomerBusinessFeishu;
    const mirror = new Mirror({
      isMaintaining: this.isMaintaining,
      env: mirrorEnv,
      customerRemoteId: this.customerRemoteId,
      fetchImpl: this.fetch,
      journalPath:
        env.BUSINESS_MIRROR_JOURNAL_PATH || (path === ':memory:' ? ':memory:' : undefined),
    });
    // Both destinations share the journal in memory as well as on disk.
    const businessMirror = tasksOnly
      ? new CustomerBusinessFeishu({
          isMaintaining: this.isMaintaining,
          env,
          customerRemoteId: this.customerRemoteId,
          fetchImpl: this.fetch,
          journal: mirror.journal,
          journalPath: mirror.journalPath || ':memory:',
        })
      : mirror;
    this.current = { fingerprint, store, mirror, businessMirror, env, tasksOnly };
    return this.current;
  }
  reset() {
    this.current?.store.close();
    this.current = null;
  }
  close() {
    clearInterval(this.timer);
    if (this.syncing) return this.syncTail.catch(() => {}).finally(() => this.reset());
    this.reset();
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.isMaintaining() && !this.syncing)
        void this.synchronize({ force: false }).catch(() => {});
    }, 60000);
    this.timer.unref();
  }
  async synchronize({ force = true } = {}) {
    const state = this.state();
    this.syncing = (this.syncing || 0) + 1;
    const operation = this.syncTail
      .catch(() => {})
      .then(async () => {
        try {
          checkMirrorMaintenance(this.isMaintaining);
          await extractAutomaticDemands(state.store, {
            env: state.env,
            fetchImpl: this.fetch,
            model: this.communicationModel,
            isMaintaining: this.isMaintaining,
          });
          await setImmediate();
          checkMirrorMaintenance(this.isMaintaining);
          const workspace = state.store.view();
          workspace.tasks = workspace.tasks.filter((task) => task.origin === 'automatic-followup');
          await setImmediate();
          checkMirrorMaintenance(this.isMaintaining);
          const customers = await this.loadCustomers();
          checkMirrorMaintenance(this.isMaintaining);
          // Historical communication may outlive a local dossier; retain it in SQLite.
          const knownCustomers = new Set(customers.map((customer) => customer.id));
          const missingCustomers = new Set(
            ['conversations', 'messages', 'demands', 'tasks']
              .flatMap((kind) => workspace[kind] || [])
              .map((entry) => entry.customerId)
              .filter(
                (id) =>
                  id &&
                  !knownCustomers.has(id) &&
                  this.customerRemoteId &&
                  !this.customerRemoteId(id),
              ),
          );
          for (const kind of ['conversations', 'messages', 'demands', 'tasks'])
            workspace[kind] = (workspace[kind] || []).filter(
              (entry) => !missingCustomers.has(entry.customerId),
            );
          const missingCustomerError = missingCustomers.size
            ? `${missingCustomers.size} 个客户档案已不在客户库，相关业务历史保留在后台，其余记录正常同步`
            : '';
          const taskResult = state.tasksOnly
            ? await state.mirror
                .sync(workspace, { customers })
                .catch(() => ({ status: 'pending', error: 'T4 同步未完成，稍后自动重试' }))
            : null;
          if (this.saveCustomerFields) {
            const byId = new Map(customers.map((lead) => [lead.id, lead]));
            const updates = customerMirrorFields(customers, workspace, {
              emailValidity: Boolean(state.env.FEISHU_MESSAGES_TABLE_ID?.trim()),
            });
            let writes = 0;
            for (const { id, fields } of updates) {
              checkMirrorMaintenance(this.isMaintaining);
              const changed = Object.fromEntries(
                Object.entries(fields).filter(
                  ([key, value]) => fieldText(byId.get(id).fields?.[key]) !== fieldText(value),
                ),
              );
              if (Object.keys(changed).length) {
                if (writes++ % 8 === 0) await delay(15);
                checkMirrorMaintenance(this.isMaintaining);
                await this.saveCustomerFields(id, changed);
              }
            }
          }
          await this.syncCustomers?.();
          checkMirrorMaintenance(this.isMaintaining);
          const products = this.knowledge().list();
          const hash = mirrorHash(workspace, products, state.env);
          const prior = state.store.db
            .prepare('SELECT hash,error FROM customer_business_sync WHERE scope=?')
            .get(state.store.scope);
          if (
            !force &&
            prior?.hash === hash &&
            (!prior.error || prior.error === missingCustomerError) &&
            (!taskResult || taskResult.status === 'synced')
          )
            return missingCustomerError
              ? { status: 'pending', error: missingCustomerError }
              : { status: 'synced' };
          const productIds = new Set(products.map((product) => product.id));
          const productMirror = new ProductKnowledgeFeishu({
            env: state.env,
            fetchImpl: this.fetch,
          });
          for (const id of isOriginalT5(state.env) ? [] : productIds) {
            checkMirrorMaintenance(this.isMaintaining);
            const product = this.knowledge().get(id);
            if (!product) throw new Error('关联产品资料不存在，请核对后重新同步');
            const result = await productMirror.sync(product);
            if (result.status !== 'synced')
              throw new Error('T5 产品资料尚未核对同步，请先处理产品资料');
          }
          const mirrorWorkspace = state.env.FEISHU_MESSAGES_TABLE_ID?.trim()
            ? {
                ...workspace,
                messages: await enrichCommunicationMessages(state.store, workspace.messages, {
                  env: state.env,
                  fetchImpl: this.fetch,
                  model: this.communicationModel,
                  isMaintaining: this.isMaintaining,
                }),
              }
            : workspace;
          const mainResult = await (state.tasksOnly ? state.businessMirror : state.mirror).sync(
            state.tasksOnly ? { ...mirrorWorkspace, tasks: [] } : mirrorWorkspace,
            { products },
          );
          checkMirrorMaintenance(this.isMaintaining);
          const result = taskResult && taskResult.status !== 'synced' ? taskResult : mainResult;
          state.store.db
            .prepare('INSERT OR REPLACE INTO customer_business_sync VALUES(?,?,?)')
            .run(
              state.store.scope,
              result.status === 'synced' ? hash : prior?.hash || '',
              result.error ||
                (result.status === 'synced' ? missingCustomerError : '飞书同步未完成'),
            );
          return result.status === 'synced' && missingCustomerError
            ? { ...result, status: 'pending', error: missingCustomerError }
            : result;
        } catch (error) {
          if (error.maintenance) return { status: 'pending', error: error.message };
          state.store.db
            .prepare('INSERT OR REPLACE INTO customer_business_sync VALUES(?,?,?)')
            .run(state.store.scope, '', error.message);
          return {
            status: 'pending',
            error: '业务记录已保存在后台，飞书同步未完成，稍后自动重试',
          };
        }
      })
      .finally(() => {
        this.syncing--;
      });
    this.syncTail = operation;
    return operation;
  }
  async workspace(url) {
    const { store, mirror, env } = this.state();
    const data = store.view({
      customerId: url.searchParams.get('customerId') || undefined,
      productId: url.searchParams.get('productId') || undefined,
    });
    let customers = [];
    let customerError = '';
    try {
      customers = decorateLeadDevelopment(
        { leads: await this.loadCustomers() },
        store.view(),
      ).leads.map((row) => ({
        id: row.id,
        name: row.name,
        website: row.website,
        grade: row.grade,
        status: row.status,
      }));
    } catch {
      customerError = 'T2 企业资料暂时无法读取；已保存的业务记录仍可查看';
    }
    const sync = store.db
      .prepare('SELECT hash,error FROM customer_business_sync WHERE scope=?')
      .get(store.scope);
    const products = this.knowledge().list();
    const pending = sync?.hash !== mirrorHash(store.view(), products, env) || Boolean(sync?.error);
    return {
      schemaVersion: CUSTOMER_BUSINESS_VERSION,
      ...data,
      tasks: data.tasks.filter((task) => task.origin === 'automatic-followup'),
      customers,
      products,
      customerError,
      feishu: {
        configured: mirror.configured,
        status: !mirror.configured ? 'not_configured' : pending ? 'pending' : 'synced',
        error: sync?.error || '',
      },
    };
  }
  async handle(request, url, readJson) {
    this.active++;
    try {
      const suffix = url.pathname.slice('/api/v1/business'.length).split('/').filter(Boolean);
      if (!suffix.length && request.method === 'GET')
        return { status: 200, body: await this.workspace(url) };
      if (suffix.length === 1 && suffix[0] === 'schema' && request.method === 'GET')
        return {
          status: 200,
          body: {
            schemaVersion: CUSTOMER_BUSINESS_VERSION,
            feishu: await this.state().mirror.info(),
          },
        };
      if (suffix.length === 1 && suffix[0] === 'sync' && request.method === 'POST')
        return { status: 200, body: { feishu: await this.synchronize() } };
      const [kind, id, action] = suffix;
      if (!kinds.has(kind) || suffix.length > 3) throw fail(404, '业务记录入口不存在');
      if (id && !/^[\w-]{1,100}$/.test(id)) throw fail(400, '业务记录编号无效');
      const store = this.state().store;
      if (request.method === 'GET') {
        if (action) throw fail(405, '不支持的业务记录读取操作');
        if (!id) {
          const records = (await this.workspace(url))[kind];
          if (kind === 'messages') {
            const businessCounts = emptyBusinessCounts();
            for (const m of records)
              if (m.direction === 'inbound') businessCounts[m.businessKind]++;
            return { status: 200, body: { records, businessCounts } };
          }
          return { status: 200, body: { records } };
        }
        const record = store.get(kind, id);
        if (!record) throw fail(404, '业务记录不存在，请刷新列表');
        return { status: 200, body: { record } };
      }
      throw fail(405, '客户需求、沟通和跟进任务由系统自动记录，不支持手工维护');
    } finally {
      this.active--;
    }
  }
}
