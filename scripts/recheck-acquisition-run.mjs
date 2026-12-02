import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { domainKey } from '../server/website-identity.mjs';

const legacyReason = '官网所在国家与目标市场不符';
const recorded = (status) => ['inserted', 'updated', 'duplicate'].includes(status);

// Freeze row identities before completed reviews change the visible pagination.
export function recheckSample(job, all = false) {
  const rows = job.rows.map((row, index) => ({ row, index }));
  const review = rows
    .filter(
      ({ row }) =>
        row.result === 'review' &&
        !['dismissed', 'rejected'].includes(row.review_resolution?.status) &&
        !recorded(row.review_resolution?.status),
    )
    .slice(0, all ? undefined : 20);
  return [
    ...review,
    ...rows.filter(
      ({ row }) =>
        row.result === 'rejected' &&
        row.reason === legacyReason &&
        !['dismissed', 'rejected', 'inserted', 'updated', 'duplicate'].includes(
          row.review_resolution?.status,
        ),
    ),
  ].map(({ row, index }) => ({
    index,
    operation: row.operation_id || null,
    url: row.source_url || '',
    reason: row.reason || '',
    result: row.result,
  }));
}

export async function recheckRun(jobId, manifest, apply, request, onProgress) {
  const path = '/api/v1/acquisition/jobs/' + encodeURIComponent(jobId);
  const job = await request(path);
  if (job.id !== jobId || !Array.isArray(job.rows)) throw Error('无法核对运行记录');
  const dismissed = new Set(
    job.rows
      .filter((r) => r.review_resolution?.status === 'dismissed')
      .map((r) => domainKey(r.source_url))
      .filter(Boolean),
  );
  const outcomes = [];
  for (const item of manifest.rows) {
    const row = job.rows[item.index];
    if (
      !row ||
      (row.operation_id || null) !== item.operation ||
      row.result !== item.result ||
      (row.source_url || '') !== item.url
    )
      throw Error('样本与当前原行不一致，请检查清单');
    const current = row.review_resolution;
    const key =
      'recheck-' +
      createHash('sha256')
        .update(JSON.stringify([jobId, item]))
        .digest('hex')
        .slice(0, 40);
    let status = 'ready',
      reason = item.reason,
      record_id = null;
    let url = item.url;
    if (!url && item.reason === legacyReason && item.operation && current?.status !== 'dismissed') {
      try {
        const original = await request(path + '/reviews/' + item.index);
        url = original.original_source_url || '';
      } catch (err) {
        reason = '无法读取原采集操作：' + err.message;
      }
    }
    if (current?.status === 'dismissed') status = 'dismissed';
    else if (!url || dismissed.has(domainKey(url))) {
      status = 'review';
      reason = !url
        ? reason === item.reason
          ? '历史记录缺少原始网址'
          : reason
        : '同域有人工删除记录，保留原决定并等待区分主体';
    } else if (current?.source_url && current.source_url !== url) {
      status = 'review';
      reason = '已有人更正官网，保留原核实记录';
    } else if (!current && !apply) status = 'ready';
    else if (
      current &&
      (recorded(current.status) ||
        current.status === 'rejected' ||
        (['pending', 'uncertain'].includes(current.status) && current.key !== key))
    ) {
      ({ status, reason, record_id } = current);
    } else if (apply) {
      try {
        const response = await request(path + '/reviews/' + item.index, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body: JSON.stringify({ source_url: url }),
        });
        ({ status, reason, record_id } = response.resolution);
        if (record_id) {
          const { lead } = await request(
            '/api/v1/leads/real/' + encodeURIComponent(record_id) + '?local=1',
          );
          if (lead.id !== record_id) throw Error('客户档案读回不一致');
        }
      } catch (err) {
        status = 'uncertain';
        reason = err.message;
        record_id = null;
      }
    } else if (current) ({ status, reason, record_id } = current);
    outcomes.push({ ...item, url, status, reason, record_id });
    onProgress?.(outcomes.length, manifest.rows.length, status);
  }
  const inserted = new Set(
    outcomes.filter((r) => r.status === 'inserted' && r.record_id).map((r) => r.record_id),
  );
  const updated = new Set(
    outcomes
      .filter((r) => recorded(r.status) && r.record_id && !inserted.has(r.record_id))
      .map((r) => r.record_id),
  );
  return {
    job: jobId,
    rows: outcomes.length,
    insertedCompanies: inserted.size,
    updatedCompanies: updated.size,
    rowCounts: Object.fromEntries(
      [...new Set(outcomes.map((r) => r.status))].map((s) => [
        s,
        outcomes.filter((r) => r.status === s).length,
      ]),
    ),
    outcomes,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [address, jobId, file, ...flags] = process.argv.slice(2);
  const all = flags.includes('--all');
  if (!address || !jobId || !file || flags.some((f) => !['--all', '--apply'].includes(f)))
    throw Error(
      '用法：node scripts/recheck-acquisition-run.mjs 项目地址 运行编号 清单文件 [--all] [--apply]',
    );
  const origin = new URL(address);
  if (
    origin.username ||
    origin.password ||
    !(
      origin.protocol === 'https:' ||
      (origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname))
    )
  )
    throw Error('项目地址无效');
  const request = async (path, init = {}) => {
    const response = await fetch(new URL(path, origin.origin), {
      ...init,
      redirect: 'error',
      headers: {
        ...(process.env.ACQUISITION_RECHECK_AUTHORIZATION
          ? { Authorization: process.env.ACQUISITION_RECHECK_AUTHORIZATION }
          : {}),
        ...init.headers,
      },
    });
    if (!response.ok) throw Error('项目接口返回 HTTP ' + response.status);
    return response.json();
  };
  if (!existsSync(file)) {
    const job = await request('/api/v1/acquisition/jobs/' + encodeURIComponent(jobId));
    if (job.id !== jobId) throw Error('运行编号不一致');
    writeFileSync(
      file,
      JSON.stringify(
        {
          origin: origin.origin,
          job: job.id,
          all,
          totalRows: job.rows.length,
          dismissedRows: job.rows.filter((row) => row.review_resolution?.status === 'dismissed')
            .length,
          rows: recheckSample(job, all),
        },
        null,
        2,
      ),
      { flag: 'wx' },
    );
  }
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  if (Boolean(manifest.all) !== all) throw Error('清单范围与本次回查不一致，请使用对应范围的清单');
  if (manifest.origin !== origin.origin || manifest.job !== jobId)
    throw Error('清单来自其他项目或任务');
  console.log(
    JSON.stringify(
      await recheckRun(
        jobId,
        manifest,
        flags.includes('--apply'),
        request,
        (done, total, status) => {
          if (done % 10 === 0 || done === total) console.error(done + '/' + total + ' ' + status);
        },
      ),
      null,
      2,
    ),
  );
}
