import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ContactDirectory } from './contact-directory.mjs';
import { customerCountryLabel, leadTypeNames } from '../src/domain/lead-library-filters.ts';

const batchSize = 100;
const pageSize = 20;
const fail = (status, message) => Object.assign(new Error(message), { status });
const validId = (id) => typeof id === 'string' && /^[\w-]{1,100}$/.test(id);
const offset = (value) => (Number.isSafeInteger(+value) && +value > 0 ? +value : 0);

const csvCell = (value) => {
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
};

function csvPart(leads, number) {
  const rows = leads.map((lead) => ({
    公司名称: lead.name,
    官网名称: lead.companyIdentity?.website_name || '',
    公司别名: lead.companyIdentity?.aliases.join('、') || '',
    国家: customerCountryLabel(lead),
    类型: leadTypeNames[lead.type] || lead.type,
    产品: lead.product,
    客户评级: lead.grade,
    评级依据: lead.ratingReason || '',
    开发状态: lead.status,
    企业经营产品: lead.product,
    主营产品概况: lead.mainProductPreference || '',
    公开采购需求: lead.demandProducts || '',
    主要供货机会: lead.supplyOpportunity || '',
    待确认事项: lead.pendingQuestions || '',
    客户行业画像: lead.industryProfile || '',
    邮箱: lead.email,
    电话: lead.phone,
    企业官网: lead.website,
    来源链接: lead.source,
  }));
  const header = number === 1 ? '\uFEFF' + Object.keys(rows[0]).map(csvCell).join(',') : '';
  return header + rows.map((row) => '\r\n' + Object.values(row).map(csvCell).join(',')).join('');
}

export class CustomerExports {
  constructor(library, decorate, isMaintaining) {
    this.library = library;
    this.db = library.db;
    this.scope = library.scope;
    this.directory = new ContactDirectory(library);
    this.decorate = decorate;
    this.isMaintaining = isMaintaining;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS customer_exports (
        scope TEXT NOT NULL, id TEXT NOT NULL, created_at TEXT NOT NULL,
        format TEXT NOT NULL, selection TEXT NOT NULL, total INTEGER NOT NULL,
        PRIMARY KEY (scope,id)
      );
      CREATE INDEX IF NOT EXISTS customer_exports_recent ON customer_exports(scope,created_at DESC,id DESC);
      CREATE TABLE IF NOT EXISTS customer_export_batches (
        scope TEXT NOT NULL, job_id TEXT NOT NULL, number INTEGER NOT NULL,
        ids TEXT NOT NULL, count INTEGER NOT NULL, status TEXT NOT NULL,
        content TEXT, error TEXT,
        PRIMARY KEY (scope,job_id,number)
      );
      CREATE INDEX IF NOT EXISTS customer_export_queued
        ON customer_export_batches(scope,job_id,number) WHERE status='queued';
    `);
  }

  submit(input) {
    const { format, selection, filters, ids, scope } = input || {};
    if (!['csv', 'ai'].includes(format) || !['selected', 'filtered', 'all'].includes(selection))
      throw fail(400, '请选择有效的文件格式和导出范围');
    if (scope !== undefined && scope !== this.scope)
      throw fail(409, '客户库连接已变更，请刷新后重新导出');
    if (selection === 'filtered' && typeof filters !== 'string')
      throw fail(400, '请提供当前筛选条件');
    if (selection === 'selected' && (!Array.isArray(ids) || !ids.every(validId)))
      throw fail(400, '请选择有效的客户');

    const selected = selection === 'selected' ? [...new Set(ids)] : undefined;
    const job = {
      id: randomUUID(),
      created_at: new Date().toISOString(),
      format,
      selection,
    };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const snapshot = this.library.exportIds(
        new URLSearchParams(selection === 'filtered' ? filters : ''),
        this.decorate(),
        selected,
      );
      if (!snapshot.length) throw fail(400, '没有可导出的客户');
      if (selected && snapshot.length !== selected.length)
        throw fail(409, '部分已勾选客户已不可用，请更新勾选后重新导出');
      job.total = snapshot.length;
      this.db
        .prepare('INSERT INTO customer_exports VALUES(?,?,?,?,?,?)')
        .run(this.scope, job.id, job.created_at, format, selection, job.total);
      const write = this.db.prepare(`
        INSERT INTO customer_export_batches(scope,job_id,number,ids,count,status)
        VALUES(?,?,?,?,?,'queued')`);
      for (let start = 0; start < snapshot.length; start += batchSize) {
        const batch = snapshot.slice(start, start + batchSize);
        write.run(this.scope, job.id, start / batchSize + 1, JSON.stringify(batch), batch.length);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.wake();
    return this.summary(job);
  }

  job(id) {
    const job = this.db
      .prepare(
        `
      SELECT id,created_at,format,selection,total FROM customer_exports WHERE scope=? AND id=?
    `,
      )
      .get(this.scope, id);
    if (!job) throw fail(404, '导出任务不存在');
    return job;
  }

  summary(job) {
    const { processed, queued, failed } = this.db
      .prepare(
        `
      SELECT coalesce(sum(count) FILTER (WHERE status='ready'),0) AS processed,
        count(*) FILTER (WHERE status='queued') AS queued,
        count(*) FILTER (WHERE status='failed') AS failed
      FROM customer_export_batches WHERE scope=? AND job_id=?
    `,
      )
      .get(this.scope, job.id);
    return { ...job, processed, failed, status: queued ? 'queued' : failed ? 'failed' : 'ready' };
  }

  list(after) {
    const rows = this.db
      .prepare(
        `
      SELECT id,created_at,format,selection,total FROM customer_exports
      WHERE scope=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?
    `,
      )
      .all(this.scope, pageSize + 1, offset(after));
    return {
      jobs: rows.slice(0, pageSize).map((row) => this.summary(row)),
      more: rows.length > pageSize,
    };
  }

  detail(id, after) {
    const job = this.summary(this.job(id));
    if (job.format === 'csv') {
      const failure = this.db
        .prepare(
          `
        SELECT error FROM customer_export_batches
        WHERE scope=? AND job_id=? AND status='failed' ORDER BY number LIMIT 1
      `,
        )
        .get(this.scope, id);
      return { ...job, batches: [], more: false, error: failure?.error };
    }
    const batches = this.db
      .prepare(
        `
      SELECT number,count,status,error FROM customer_export_batches
      WHERE scope=? AND job_id=? AND number>? ORDER BY number LIMIT ?
    `,
      )
      .all(this.scope, id, offset(after), pageSize + 1);
    return { ...job, batches: batches.slice(0, pageSize), more: batches.length > pageSize };
  }

  retry(id, number) {
    const job = this.job(id);
    if ((job.format === 'ai') !== (number !== undefined)) throw fail(400, '请选择失败的导出文件');
    const changed = this.db
      .prepare(
        `
      UPDATE customer_export_batches SET status='queued', error=NULL
      WHERE scope=? AND job_id=? AND status='failed' AND (? IS NULL OR number=?)
    `,
      )
      .run(this.scope, id, number ?? null, number ?? null).changes;
    if (!changed) throw fail(409, '导出状态已变化，请刷新记录');
    this.wake();
    return this.summary(job);
  }

  wake() {
    if (this.scheduled || this.library.closed || this.isMaintaining()) return;
    this.scheduled = setImmediate(() => {
      this.scheduled = undefined;
      if (this.library.closed || this.isMaintaining()) return;
      try {
        if (this.processBatch()) this.wake();
      } catch (error) {
        console.error('客户导出处理失败', error);
      }
    }).unref();
  }

  processBatch() {
    const pending = this.db
      .prepare(
        `
      SELECT job_id,number FROM customer_export_batches
      WHERE scope=? AND status='queued' ORDER BY job_id,number LIMIT 1
    `,
      )
      .get(this.scope);
    if (!pending) return false;
    const { job_id: id, number } = pending;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const batch = this.db
        .prepare(
          `
        SELECT ids FROM customer_export_batches
        WHERE scope=? AND job_id=? AND number=? AND status='queued'
      `,
        )
        .get(this.scope, id, number);
      if (batch) {
        const ids = JSON.parse(batch.ids);
        const ai = this.job(id).format === 'ai';
        let content;
        let error;
        try {
          const leads = this.library.exportRows(ids, ai);
          if (leads.length !== ids.length)
            throw fail(409, '这批客户有档案已不可用，请核对客户库后重试');
          content = ai
            ? JSON.stringify(this.directory.export(leads), null, 2) + '\n'
            : csvPart(leads.map(this.decorate()), number);
        } catch (failure) {
          error = failure.status ? failure.message : '文件生成失败，请重试';
          if (!failure.status)
            console.error('客户导出文件生成失败', {
              id,
              number,
              code: failure.code || failure.name,
            });
        }
        this.db
          .prepare(
            `
          UPDATE customer_export_batches SET status=?,content=?,error=?
          WHERE scope=? AND job_id=? AND number=?
        `,
          )
          .run(error ? 'failed' : 'ready', content ?? null, error ?? null, this.scope, id, number);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return true;
  }

  async download(response, id, number) {
    const job = this.job(id);
    const ai = job.format === 'ai';
    if (ai !== (number !== undefined)) throw fail(404, '导出文件不存在');
    const read = this.db.prepare(`
      SELECT content FROM customer_export_batches
      WHERE scope=? AND job_id=? AND number=? AND status='ready'
    `);
    const batch = ai ? read.get(this.scope, id, number) : undefined;
    if (ai ? !batch : this.summary(job).status !== 'ready')
      throw fail(409, '文件尚未生成，请返回导出记录查看');
    const parts = ai
      ? []
      : this.db
          .prepare(
            `
      SELECT number FROM customer_export_batches WHERE scope=? AND job_id=? ORDER BY number
    `,
          )
          .all(this.scope, id);
    const filename = ai ? `客户库-AI联系人查找-第${number}批.json` : '飞书真实客户.csv';
    response.writeHead(200, {
      'Content-Type': ai ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (batch) return response.end(batch.content);
    const scope = this.scope;
    function* chunks() {
      for (const { number } of parts) yield read.get(scope, id, number).content;
    }
    await pipeline(Readable.from(chunks()), response).catch((error) => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('客户导出下载失败', error);
    });
  }
}
