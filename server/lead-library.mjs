import { addressRegion, regionChoices, regionKeywords } from './library-regions.mjs';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { isDevelopmentCustomer } from './customer-eligibility.mjs';
import { countryFor } from '../src/domain/country-catalog.ts';
import { leadProductCategories } from '../src/domain/lead-library-filters.ts';
import { countryCode, customerCountry } from './customer-country.mjs';
import { domainKey } from './website-identity.mjs';

const eligible = "coalesce(json_extract(summary,'$.developmentEligible'),1) = 1";
const newest = "coalesce(json_extract(summary,'$.createdAt'),0) DESC,position,record_id";
const customerCountrySql = "json_extract(summary,'$.customerCountry')";
const detailColumns = `detail AS data,${customerCountrySql} AS customerCountry`;
const readDetail = ({ data, customerCountry }) => ({ ...JSON.parse(data), customerCountry });

const fail = (status, message) => Object.assign(new Error(message), { status });
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : '');
const contentVersion = (value) =>
  createHash('sha256')
    .update(
      JSON.stringify(value, (_key, item) =>
        plainObject(item)
          ? Object.fromEntries(
              Object.keys(item)
                .sort()
                .map((key) => [key, item[key]]),
            )
          : item,
      ),
    )
    .digest('hex');

function validateLead(lead) {
  if (
    !plainObject(lead) ||
    typeof lead.id !== 'string' ||
    !lead.id ||
    typeof lead.name !== 'string' ||
    !Array.isArray(lead.facts) ||
    !Array.isArray(lead.contactEvidence) ||
    !plainObject(lead.fields)
  )
    throw fail(502, '客户档案数据不完整');
}

export function ratingSummary(lead) {
  if (['A', 'B'].includes(lead.grade)) {
    const labels = (lead.assessment?.prioritySignals || []).map((signal) => signal.label);
    if (labels.length) return [...new Set(labels)].slice(0, 2).join('、') + '已核实';
  }
  const lines = text(lead.assessment?.evidenceReason || lead.ratingReason)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const pending = lines.find((line) => /^(待补充依据|待补充)[:：]/.test(line));
  const reason =
    (['C', '待核实', '待补全', '未评级'].includes(lead.grade) ? pending : '') ||
    lines.find((line) => /^(主营产品|明确经营品类|专业供货角色|综合供货角色)[:：]/.test(line)) ||
    (['C', '待核实', '待补全', '未评级'].includes(lead.grade)
      ? '关键依据尚未核实'
      : '查看评级依据');
  return reason.length > 46 ? reason.slice(0, 45) + '…' : reason;
}

function contactSummary(lead) {
  const count = (value) =>
    text(value)
      .split(/\n|[、；;]/)
      .map((item) => item.trim())
      .filter(Boolean).length;
  if (lead.email && lead.phone)
    return {
      label: '邮箱与电话已记录',
      detail: `${count(lead.email)} 个邮箱 · ${count(lead.phone)} 个电话`,
    };
  if (lead.email) return { label: '已记录邮箱', detail: `${count(lead.email)} 个公开邮箱入口` };
  if (lead.phone) return { label: '已记录电话', detail: `${count(lead.phone)} 个公开电话入口` };
  const forms = (lead.contactEvidence || []).filter((entry) => entry.kind === 'form');
  if (forms.length) return { label: '已有联系表单', detail: `${forms.length} 个官网表单` };
  if (lead.social?.length)
    return {
      label: '已记录社交账号',
      detail: [...new Set(lead.social.map((s) => s.platform))].join('、'),
    };
  return { label: '暂无公开联系入口', detail: '官网未见公开邮箱、办公电话或联系表单' };
}

// Persist the projection separately so a list read never parses the research dossier.
export function summarizeLead(lead) {
  const country = customerCountry(lead);
  const fields = [
    'id',
    'name',
    'domain',
    'market',
    'type',
    'product',
    'score',
    'grade',
    'status',
    'city',
    'contact',
    'email',
    'phone',
    'website',
    'source',
    'createdAt',
    'updatedAt',
  ];
  return {
    customerCountry: country,
    regionLabel: addressRegion(lead, country),
    regionLabelVersion: 3,
    version: contentVersion(lead),
    ...Object.fromEntries(
      fields.map((key) => [
        key,
        lead[key] ?? (['score', 'createdAt', 'updatedAt'].includes(key) ? null : ''),
      ]),
    ),
    companyIdentity: lead.companyIdentity
      ? {
          legal_name: lead.companyIdentity.legal_name ?? null,
          website_name: lead.companyIdentity.website_name ?? null,
          aliases: lead.companyIdentity.aliases || [],
          status: lead.companyIdentity.status || '',
        }
      : null,
    developmentEligible: isDevelopmentCustomer(lead),
    matchLevel: text(lead.assessment?.matchLevel),
    ratingSummary: ratingSummary(lead),
    contactSummary: contactSummary(lead),
  };
}

export class LeadLibrary {
  constructor({ path = ':memory:', scope = '', isSyncing = () => false, acquisitionHistory } = {}) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.scope = scope;
    this.isSyncing = isSyncing;
    this.closed = false;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS followup_priority(scope TEXT,customer_id TEXT,marked_at TEXT,PRIMARY KEY(scope,customer_id));
      CREATE TABLE IF NOT EXISTS removed_customers(scope TEXT NOT NULL,record_id TEXT NOT NULL,PRIMARY KEY(scope,record_id));
      CREATE TABLE IF NOT EXISTS lead_library_customers (
        scope TEXT NOT NULL, record_id TEXT NOT NULL, position INTEGER NOT NULL,
        summary TEXT NOT NULL, detail TEXT NOT NULL, version TEXT NOT NULL DEFAULT '',
        PRIMARY KEY(scope,record_id)
      );
      CREATE INDEX IF NOT EXISTS lead_library_order ON lead_library_customers(scope,position);
      CREATE TABLE IF NOT EXISTS lead_contact_directory (
        scope TEXT NOT NULL, record_id TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(scope,record_id)
      );
      CREATE TABLE IF NOT EXISTS lead_contact_imports (
        scope TEXT NOT NULL, token TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(scope,token)
      );
      CREATE INDEX IF NOT EXISTS lead_contact_imports_recent ON lead_contact_imports(scope,created_at DESC);
      CREATE INDEX IF NOT EXISTS lead_contact_import_file
        ON lead_contact_imports(scope,json_extract(data,'$.file_hash'));
      CREATE INDEX IF NOT EXISTS lead_contact_pending_recent
        ON lead_contact_imports(scope,created_at DESC,token) WHERE json_array_length(data,'$.pending')>0;
      CREATE TABLE IF NOT EXISTS lead_library_target_countries (
        scope TEXT NOT NULL, country TEXT NOT NULL, record_id TEXT NOT NULL,
        PRIMARY KEY(scope,country,record_id)
      );
      CREATE TABLE IF NOT EXISTS lead_library_country_backfill (scope TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS lead_library_sync (
        scope TEXT PRIMARY KEY, synced_at TEXT NOT NULL, refreshed_at INTEGER NOT NULL,
        revision INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS customer_archive_sync (
        scope TEXT NOT NULL, record_id TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(scope,record_id)
      );
      CREATE TABLE IF NOT EXISTS customer_archive_schema (
        scope TEXT PRIMARY KEY, data TEXT NOT NULL
      );`);
    this.migrateVersions();
    this.migrateTargetCountries(acquisitionHistory);
    this.db
      .exec(`CREATE INDEX IF NOT EXISTS lead_page_order ON lead_library_customers(scope,${newest}) WHERE ${eligible};
      CREATE INDEX IF NOT EXISTS lead_customer_country_page ON lead_library_customers(scope,${customerCountrySql},${newest}) WHERE ${eligible};
      CREATE INDEX IF NOT EXISTS archive_pending_by_scope ON customer_archive_sync(scope) WHERE json_extract(data,'$.revision') > json_extract(data,'$.syncedRevision')`);
    this.db.function('lead_has_product', (value, category) =>
      Number(leadProductCategories(value || '').includes(category)),
    );
    this.db.function('lead_status', (id, status) => this.pageDecorator({ id, status }).status);
    this.db.function('lead_search', (value, q) => {
      const lead = JSON.parse(value);
      return Number(
        `${lead.name} ${(lead.companyIdentity?.aliases || []).join(' ')} ${lead.domain} ${lead.contact} ${lead.email} ${lead.source}`
          .toLowerCase()
          .includes(q),
      );
    });
    this.meta = this.db
      .prepare('SELECT synced_at,refreshed_at,revision FROM lead_library_sync WHERE scope=?')
      .get(scope);
  }

  migrateVersions() {
    // Upgrade the prior read replica in place; dossiers, ordering and revision remain intact.
    const columns = this.db.prepare('PRAGMA table_info(lead_library_customers)').all();
    if (!columns.some((column) => column.name === 'version'))
      this.db.exec(
        "ALTER TABLE lead_library_customers ADD COLUMN version TEXT NOT NULL DEFAULT ''",
      );
    const rows = this.db
      .prepare(
        "SELECT scope,record_id,detail FROM lead_library_customers WHERE version='' OR json_extract(summary,'$.regionLabelVersion') IS NOT 3",
      )
      .all();
    if (!rows.length) return;
    const backfill = rows.map((row) => {
      const summary = summarizeLead(JSON.parse(row.detail));
      return { ...row, version: summary.version, summary: JSON.stringify(summary) };
    });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const update = this.db.prepare(
        'UPDATE lead_library_customers SET version=?,summary=? WHERE scope=? AND record_id=?',
      );
      for (const row of backfill) update.run(row.version, row.summary, row.scope, row.record_id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  migrateTargetCountries(history) {
    if (
      !history?.path ||
      history.path === ':memory:' ||
      !existsSync(history.path) ||
      this.db.prepare('SELECT 1 FROM lead_library_country_backfill WHERE scope=?').get(this.scope)
    )
      return;
    const source = new DatabaseSync(history.path, { readOnly: true });
    let rows;
    try {
      if (!source.prepare("SELECT 1 FROM sqlite_master WHERE name='acquisition_operations'").get())
        return;
      rows = source
        .prepare(
          `SELECT json_extract(data,'$.recordId') AS id,
            json_extract(data,'$.input.input.country') AS country,
            json_extract(data,'$.source_url') AS website
          FROM acquisition_operations
          WHERE json_extract(data,'$.state')='completed' AND json_extract(data,'$.scope')=?
            AND json_extract(data,'$.recordVerifiedAt') IS NOT NULL
            AND json_extract(data,'$.input.item.search_id') IS NOT NULL`,
        )
        .all(history.scope);
    } finally {
      source.close();
    }
    const find = this.db.prepare(
      "SELECT json_extract(summary,'$.website') AS website FROM lead_library_customers WHERE scope=? AND record_id=?",
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        const domain = domainKey(row.website);
        if (domain && domain === domainKey(find.get(this.scope, row.id)?.website))
          this.recordTargetCountry(row.id, row.country);
      }
      this.db.prepare('INSERT INTO lead_library_country_backfill VALUES(?)').run(this.scope);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  recordTargetCountry(id, value) {
    this.assertOpen();
    const country = countryCode(value);
    if (!id || !country) return false;
    return Boolean(
      this.db
        .prepare(
          `INSERT OR IGNORE INTO lead_library_target_countries(scope,country,record_id)
          SELECT scope,?,record_id FROM lead_library_customers WHERE scope=? AND record_id=?`,
        )
        .run(country, this.scope, id).changes,
    );
  }

  assertOpen() {
    if (this.closed) throw fail(503, '客户库正在关闭，请稍后重试');
  }

  metadata() {
    return {
      syncedAt: this.meta?.synced_at || null,
      total: this.db
        .prepare('SELECT count(*) AS count FROM lead_library_customers WHERE scope=?')
        .get(this.scope).count,
      source: 'sqlite',
      scope: this.scope,
      sync: {
        refreshing: this.isSyncing(),
        revision: this.meta?.revision || 0,
        ...this.mirrorStatus(),
      },
    };
  }

  mirrorStatus() {
    return {
      ...this.db
        .prepare(
          `SELECT count(*) AS pendingWrites,
      coalesce(max(nullif(json_extract(data,'$.error'),'')),'') AS writeError
      FROM customer_archive_sync WHERE scope=?
      AND json_extract(data,'$.revision') > json_extract(data,'$.syncedRevision')`,
        )
        .get(this.scope),
    };
  }

  snapshot(full = false) {
    return {
      leads: this.db
        .prepare(
          `SELECT ${full ? detailColumns : 'summary AS data'} FROM lead_library_customers WHERE scope=? ORDER BY position,record_id`,
        )
        .all(this.scope)
        .map(full ? readDetail : (row) => JSON.parse(row.data)),
      ...this.metadata(),
    };
  }
  mailContacts() {
    const revision = this.meta?.revision || 0;
    if (this.contactsRevision !== revision) {
      this.mailDirectory = this.db
        .prepare(
          "SELECT record_id AS id,json_extract(summary,'$.name') AS name,json_extract(summary,'$.email') AS email,json_extract(detail,'$.contactEvidence') AS evidence FROM lead_library_customers WHERE scope=?",
        )
        .all(this.scope)
        .map(({ id, name, email, evidence }) => ({
          id,
          name,
          email,
          contactEvidence: (JSON.parse(evidence || '[]') || [])
            .filter((item) => item.kind === 'email')
            .map(({ kind, value }) => ({ kind, value })),
        }));
      this.contactsRevision = revision;
    }
    return this.mailDirectory;
  }

  async list() {
    this.assertOpen();
    return this.snapshot();
  }

  selection(filters) {
    const where = [];
    const args = [this.scope];
    for (const [key, condition] of Object.entries({
      q: 'lead_search(summary,?)',
      region: "json_extract(summary,'$.regionLabel')=?",
      grade: "json_extract(summary,'$.grade')=?",
      product: "lead_has_product(json_extract(summary,'$.product'),?)",
      status: "lead_status(record_id,json_extract(summary,'$.status'))=?",
    })) {
      const value = filters.get(key);
      if (!value) continue;
      where.push(condition);
      args.push(key === 'q' ? value.toLowerCase() : value);
    }
    const market = filters.get('market');
    if (market) {
      where.push(`${customerCountrySql}=?`);
      args.push(['待确定', '待核实'].includes(market) ? '' : countryCode(market) || market);
    }
    const target = filters.get('targetCountry');
    if (target) {
      where.push(
        'record_id IN (SELECT record_id FROM lead_library_target_countries WHERE scope=? AND country=?)',
      );
      args.push(this.scope, countryCode(target));
    }
    const base = `FROM lead_library_customers WHERE scope=? AND ${eligible}`;
    return { source: base + (where.length ? ' AND ' + where.join(' AND ') : ''), args };
  }

  page(filters, decorate, { prepareDossiers } = {}) {
    this.assertOpen();
    const revision = this.meta?.revision || 0;
    const base = `FROM lead_library_customers WHERE scope=? AND ${eligible}`;
    if (this.pageDecorator !== decorate || this.facetRevision !== revision) {
      this.pageDecorator = decorate;
      const grades = Object.create(null),
        regions = new Set(),
        markets = new Set(),
        statuses = new Set();
      let total = 0;
      for (const row of this.db
        .prepare(
          `SELECT json_extract(summary,'$.grade') AS grade,${customerCountrySql} AS market,json_extract(summary,'$.regionLabel') AS region,lead_status(record_id,json_extract(summary,'$.status')) AS status,count(*) AS count ${base} GROUP BY grade,market,region,status`,
        )
        .all(this.scope)) {
        grades[row.grade] = (grades[row.grade] || 0) + row.count;
        markets.add(countryFor(row.market)?.zh || '待确定');
        regions.add(row.region);
        statuses.add(row.status);
        total += row.count;
      }
      this.facets = {
        grades,
        regions: regionChoices('', regions),
        markets: [...markets],
        statuses: [...statuses],
        total,
      };
      this.facetRevision = revision;
    }
    const { source, args } = this.selection(filters);
    const filteredTotal =
      args.length > 1
        ? this.db.prepare(`SELECT count(*) AS total ${source}`).get(...args).total
        : this.facets.total;
    const requested = Number(filters.get('page'));
    const page = Math.min(
      Math.max(1, Math.ceil(filteredTotal / 8)),
      Number.isSafeInteger(requested) && requested > 0 ? requested : 1,
    );
    const rows = this.db
      .prepare(
        `SELECT summary AS data${prepareDossiers ? ',detail' : ''} ${source} ORDER BY ${newest} LIMIT 8 OFFSET ?`,
      )
      .all(...args, (page - 1) * 8);
    const leads = rows.map(({ data }) => decorate(JSON.parse(data)));
    const facetRegions = filters.get('market')
      ? regionChoices(filters.get('market'), [])
      : this.facets.regions;
    return {
      ...this.metadata(),
      leads,
      ...(prepareDossiers
        ? {
            dossiers: prepareDossiers(rows.map((row) => JSON.parse(row.detail))).map((lead, i) => ({
              lead: decorate({ ...lead, customerCountry: leads[i].customerCountry }),
              version: leads[i].version,
            })),
          }
        : {}),
      total: this.facets.total,
      filteredTotal,
      page,
      facets: {
        ...this.facets,
        regions: facetRegions,
        regionKeywords: regionKeywords(facetRegions),
      },
    };
  }

  async all() {
    this.assertOpen();
    return this.snapshot(true);
  }

  async detailsForIds(ids) {
    this.assertOpen();
    if (!ids.length) return [];
    const ordered = this.db
      .prepare(
        `SELECT c.record_id AS id
      FROM (SELECT DISTINCT value AS id FROM json_each(?)) wanted
      CROSS JOIN lead_library_customers c WHERE c.scope=? AND c.record_id=wanted.id
      ORDER BY c.position,c.record_id`,
      )
      .all(JSON.stringify(ids), this.scope);
    const read = this.db.prepare(
      'SELECT detail FROM lead_library_customers WHERE scope=? AND record_id=?',
    );
    const leads = [];
    for (const [index, { id }] of ordered.entries()) {
      if (index && index % 16 === 0) await yieldToRequests();
      const row = read.get(this.scope, id);
      if (row) leads.push(JSON.parse(row.detail));
    }
    return leads;
  }

  previewLeads(category, after = '', id = '') {
    this.assertOpen();
    return this.db
      .prepare(
        `SELECT record_id AS id, detail FROM lead_library_customers
      WHERE scope=? AND ${eligible} AND record_id>? AND (?='' OR record_id=?)
      AND EXISTS (SELECT 1 FROM json_each(detail,'$.facts') f
        WHERE json_extract(f.value,'$.field') IN ('customer_type','customer_types')
        AND json_extract(f.value,'$.value')=?)
      ORDER BY record_id LIMIT 50`,
      )
      .all(this.scope, after, id, id, category)
      .map((row) => ({ id: row.id, lead: JSON.parse(row.detail) }));
  }

  async detail(id) {
    this.assertOpen();
    return this.localDetail(id);
  }

  exportIds(filters, decorate, ids) {
    this.assertOpen();
    const previous = this.pageDecorator;
    this.pageDecorator = decorate;
    try {
      const { source, args } = this.selection(filters);
      return this.db
        .prepare(
          `SELECT record_id AS id ${source}${ids ? ' AND record_id IN (SELECT value FROM json_each(?))' : ''}
          ORDER BY ${newest}`,
        )
        .all(...args, ...(ids ? [JSON.stringify(ids)] : []))
        .map(({ id }) => id);
    } finally {
      this.pageDecorator = previous;
    }
  }

  exportRows(ids, summaryOnly) {
    return this.db
      .prepare(
        `SELECT ${summaryOnly ? 'summary AS data' : detailColumns} FROM json_each(?) wanted
        CROSS JOIN lead_library_customers c WHERE c.scope=? AND c.record_id=wanted.value AND ${eligible}
        ORDER BY wanted.key`,
      )
      .all(JSON.stringify(ids), this.scope)
      .map(summaryOnly ? ({ data }) => JSON.parse(data) : readDetail);
  }

  localDetail(id, { withMetadata = true, eligibleOnly = false } = {}) {
    this.assertOpen();
    const row = this.db
      .prepare(
        `SELECT ${detailColumns},version FROM lead_library_customers WHERE scope=? AND record_id=?` +
          (eligibleOnly ? ' AND ' + eligible : ''),
      )
      .get(this.scope, id);
    if (!row) throw fail(404, '客户不存在，请刷新客户库');
    return {
      lead: readDetail(row),
      version: row.version,
      ...(withMetadata ? this.metadata() : {}),
    };
  }

  remove(id) {
    this.assertOpen();
    if (this.isSyncing()) throw fail(409, '客户档案正在同步，请稍后重试');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const removed = this.db
        .prepare('DELETE FROM lead_library_customers WHERE scope=? AND record_id=?')
        .run(this.scope, id);
      if (removed.changes) {
        this.db.prepare('INSERT OR IGNORE INTO removed_customers VALUES(?,?)').run(this.scope, id);
        this.db
          .prepare('DELETE FROM lead_contact_directory WHERE scope=? AND record_id=?')
          .run(this.scope, id);
        this.db
          .prepare('DELETE FROM lead_library_target_countries WHERE scope=? AND record_id=?')
          .run(this.scope, id);
        this.db
          .prepare('DELETE FROM customer_archive_sync WHERE scope=? AND record_id=?')
          .run(this.scope, id);
        this.db
          .prepare('DELETE FROM followup_priority WHERE scope=? AND customer_id=?')
          .run(this.scope, id);
        if (
          this.db
            .prepare(
              "SELECT 1 FROM sqlite_master WHERE type='table' AND name='acquisition_archive_sources'",
            )
            .get()
        ) {
          this.db
            .prepare('DELETE FROM acquisition_archive_sources WHERE scope=? AND record_id=?')
            .run(this.scope, id);
        }
        this.db
          .prepare('UPDATE lead_library_sync SET revision=revision+1 WHERE scope=?')
          .run(this.scope);
      } else if (
        !this.db
          .prepare('SELECT 1 FROM removed_customers WHERE scope=? AND record_id=?')
          .get(this.scope, id)
      ) {
        throw fail(404, '客户不存在，请刷新客户库');
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.meta = this.db
      .prepare('SELECT synced_at,refreshed_at,revision FROM lead_library_sync WHERE scope=?')
      .get(this.scope);
    return this.metadata();
  }

  upsert(patch, { mirror } = {}) {
    this.assertOpen();
    if (!plainObject(patch) || typeof patch.id !== 'string' || !patch.id)
      throw fail(400, '客户编号无效');
    const prior = this.db
      .prepare(
        'SELECT detail,position,version FROM lead_library_customers WHERE scope=? AND record_id=?',
      )
      .get(this.scope, patch.id);
    if (
      !prior &&
      this.db
        .prepare('SELECT 1 FROM removed_customers WHERE scope=? AND record_id=?')
        .get(this.scope, patch.id)
    )
      throw fail(409, '客户已从客户库删除');
    const lead = { ...(prior ? JSON.parse(prior.detail) : {}), ...patch };
    delete lead.customerCountry;
    validateLead(lead);
    const projection = summarizeLead(lead);
    if (prior?.version === projection.version && !mirror) return lead;
    const summary = JSON.stringify(projection);
    const detail = JSON.stringify(lead);
    const position =
      prior?.position ??
      this.db
        .prepare(
          'SELECT coalesce(max(position)+1,0) AS position FROM lead_library_customers WHERE scope=?',
        )
        .get(this.scope).position;
    const revision = (this.meta?.revision || 0) + 1;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO lead_library_customers(scope,record_id,position,summary,detail,version)
          VALUES(?,?,?,?,?,?) ON CONFLICT(scope,record_id) DO UPDATE SET
          summary=excluded.summary,detail=excluded.detail,version=excluded.version`,
        )
        .run(this.scope, lead.id, position, summary, detail, projection.version);
      if (mirror)
        this.db
          .prepare(
            `INSERT INTO customer_archive_sync VALUES(?,?,?)
            ON CONFLICT(scope,record_id) DO UPDATE SET data=excluded.data`,
          )
          .run(this.scope, lead.id, JSON.stringify(mirror));
      this.db
        .prepare('INSERT OR REPLACE INTO lead_library_sync VALUES(?,?,?,?)')
        .run(this.scope, this.meta?.synced_at || '', this.meta?.refreshed_at || 0, revision);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.meta = { synced_at: '', refreshed_at: 0, ...this.meta, revision };
    return lead;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
