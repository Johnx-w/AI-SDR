import { useEffect, useState } from 'react';
import { ArrowDownToLine, ClipboardCopy } from 'lucide-react';
import {
  contactHandoff,
  contactReturnExample,
  contactReturnSchema,
} from '../domain/contact-directory.mjs';
import { formatBeijingTime } from '../domain/date-time.mjs';
import { Badge, Modal } from './ui';

const path = '/api/v1/leads/exports';
const selectionLabels = {
  selected: '已勾选客户',
  filtered: '当前筛选结果',
  all: '全部客户',
};
const statusLabels = { queued: '正在生成', ready: '已完成', failed: '生成失败' };
const formatLabels = { csv: '客户 CSV', ai: 'AI 联系人查找' };
type Selection = keyof typeof selectionLabels;
type Format = keyof typeof formatLabels;
type JobStatus = keyof typeof statusLabels;
type Job = {
  id: string;
  format: Format;
  selection: Selection;
  created_at: string;
  total: number;
  processed: number;
  failed: number;
  status: JobStatus;
};
type Batch = { number: number; count: number; status: JobStatus; error?: string };
type Detail = Job & { batches: Batch[]; more: boolean; error?: string };
type History = { jobs: Job[]; more: boolean };

async function exportRequest<T>(suffix: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path + suffix, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '导出操作未完成，请重试');
  return data;
}

function ExportHelp() {
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(contactHandoff);
      setMessage('已复制查找指令');
    } catch {
      setMessage('请展开「查看查找指令」并手动复制');
    }
  }
  return (
    <>
      <p className="muted">
        将每批 JSON 文件和查找指令一起交给 AI。收到结果后，从客户库的「回填联系人」上传返回文件。
      </p>
      <div className="directory-export-actions">
        <button className="btn secondary" type="button" onClick={() => void copy()}>
          <ClipboardCopy size={15} /> 复制查找指令
        </button>
        {message && <span role="status">{message}</span>}
      </div>
      <div className="directory-export-help">
        <details>
          <summary>查看查找指令</summary>
          <textarea aria-label="查找指令" rows={7} readOnly value={contactHandoff} />
        </details>
        <details>
          <summary>返回字段说明</summary>
          <pre>{JSON.stringify(contactReturnSchema, null, 2)}</pre>
        </details>
        <details>
          <summary>返回文件示例</summary>
          <pre>{JSON.stringify(contactReturnExample(), null, 2)}</pre>
        </details>
      </div>
    </>
  );
}

function JobProgress({ job }: { job: Job }) {
  return (
    <>
      <Badge tone={job.status === 'failed' ? 'amber' : job.status === 'ready' ? 'teal' : 'blue'}>
        {statusLabels[job.status]}
      </Badge>{' '}
      <span className="muted">
        已生成 {job.processed} / {job.total} 家{job.failed > 0 && ` · ${job.failed} 批失败`}
      </span>
    </>
  );
}

function ExportHistory({ initialJob }: { initialJob?: string }) {
  const [id, setId] = useState(initialJob);
  const [offset, setOffset] = useState(0);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [result, setResult] = useState<Detail | History>();
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function load() {
      try {
        const data = await exportRequest<Detail | History>(
          id ? `/${id}?after=${offset}` : `?offset=${historyOffset}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setError('');
        setResult(data);
        const running =
          'jobs' in data
            ? data.jobs.some((job) => job.status === 'queued')
            : data.status === 'queued';
        if (running) timer = window.setTimeout(() => void load(), 1500);
      } catch (failure) {
        if (!controller.signal.aborted) setError((failure as Error).message);
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [id, offset, historyOffset, attempt]);

  const show = (next?: string, nextPage = 0) => {
    setResult(undefined);
    setError('');
    setOffset(nextPage);
    setId(next);
  };
  async function retry(number?: number) {
    setRetrying(true);
    setError('');
    try {
      await exportRequest(`/${id}/retry${number ? '/' + number : ''}`, { method: 'POST' });
      setAttempt((value) => value + 1);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setRetrying(false);
    }
  }

  const job = result && 'batches' in result ? result : undefined;
  const history = result && 'jobs' in result ? result : undefined;
  return (
    <section className="directory-editor" aria-label={id ? '导出任务详情' : '导出任务列表'}>
      {id && (
        <div className="directory-export-actions">
          <button
            className="btn secondary"
            type="button"
            disabled={retrying}
            onClick={() => show()}
          >
            返回导出记录
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="directory-error">
          <p>{error}</p>
          <button className="btn secondary" onClick={() => setAttempt((value) => value + 1)}>
            刷新记录
          </button>
        </div>
      )}
      {!result && !error && <p role="status">正在读取导出记录…</p>}
      {history && (
        <>
          {!history.jobs.length && <p className="muted">暂无导出记录</p>}
          <ul className="customer-export-files">
            {history.jobs.map((entry) => (
              <li key={entry.id}>
                <div>
                  <strong>{formatLabels[entry.format]}</strong>
                  <p className="muted">
                    {selectionLabels[entry.selection]} · {formatBeijingTime(entry.created_at)}
                  </p>
                  <JobProgress job={entry} />
                </div>
                <button className="btn secondary" onClick={() => show(entry.id)}>
                  查看详情
                </button>
              </li>
            ))}
          </ul>
          {(historyOffset > 0 || history.more) && (
            <div className="directory-export-actions">
              {historyOffset > 0 && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    show();
                    setHistoryOffset(historyOffset - 20);
                  }}
                >
                  较新的记录
                </button>
              )}
              {history.more && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    show();
                    setHistoryOffset(historyOffset + 20);
                  }}
                >
                  较早的记录
                </button>
              )}
            </div>
          )}
        </>
      )}
      {job && (
        <>
          <div>
            <h3>{formatLabels[job.format]}</h3>
            <p className="muted">
              {selectionLabels[job.selection]} · {formatBeijingTime(job.created_at)}
            </p>
            <JobProgress job={job} />
          </div>
          {job.format === 'csv' ? (
            <div className="directory-export-actions">
              {job.status === 'ready' && (
                <a className="btn primary" href={`${path}/${job.id}/download`} download>
                  <ArrowDownToLine size={16} /> 下载 CSV
                </a>
              )}
              {job.error && <p className="directory-error">{job.error}</p>}
              {job.failed > 0 && (
                <button className="btn secondary" disabled={retrying} onClick={() => void retry()}>
                  重试失败部分
                </button>
              )}
            </div>
          ) : (
            <>
              <ul className="customer-export-files">
                {job.batches.map((batch) => (
                  <li key={batch.number}>
                    <div>
                      <strong>
                        第 {batch.number} 批 · {batch.count} 家
                      </strong>
                      {batch.status === 'queued' && <p className="muted">等待生成</p>}
                      {batch.error && <p className="directory-error">{batch.error}</p>}
                    </div>
                    {batch.status === 'ready' && (
                      <a
                        className="btn secondary"
                        href={`${path}/${job.id}/download/${batch.number}`}
                        download
                      >
                        下载第 {batch.number} 批
                      </a>
                    )}
                    {batch.status === 'failed' && (
                      <button
                        className="btn secondary"
                        disabled={retrying}
                        onClick={() => void retry(batch.number)}
                      >
                        重试第 {batch.number} 批
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {(offset > 0 || job.more) && (
                <div className="directory-export-actions">
                  {offset > 0 && (
                    <button
                      className="btn secondary"
                      disabled={retrying}
                      onClick={() => show(id, offset - 20)}
                    >
                      上一页批次
                    </button>
                  )}
                  {job.more && (
                    <button
                      className="btn secondary"
                      disabled={retrying}
                      onClick={() => show(id, job.batches.at(-1)?.number)}
                    >
                      下一页批次
                    </button>
                  )}
                </div>
              )}
              <ExportHelp />
            </>
          )}
        </>
      )}
    </section>
  );
}

export function CustomerExport({
  mode,
  selected,
  filters,
  filtered,
  total,
  scope,
  onClose,
}: {
  mode: Format | 'history';
  selected: string[];
  filters: string;
  filtered?: number;
  total?: number;
  scope?: string;
  onClose: () => void;
}) {
  const [selection, setSelection] = useState<Selection>(selected.length ? 'selected' : 'filtered');
  const [job, setJob] = useState<Job>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const counts = { selected: selected.length, filtered, all: total };
  const history = job || mode === 'history';
  async function submit() {
    setBusy(true);
    setError('');
    try {
      setJob(
        await exportRequest<Job>('', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            format: mode,
            selection,
            scope,
            ...(selection === 'filtered' ? { filters } : {}),
            ...(selection === 'selected' ? { ids: selected } : {}),
          }),
        }),
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={history ? '导出记录' : mode === 'ai' ? '导出给 AI 查找联系人' : '导出客户 CSV'}
      wide
      onClose={onClose}
    >
      <div className="directory-transfer directory-transfer--export">
        {history ? (
          <ExportHistory initialJob={job?.id} />
        ) : (
          <form
            className="directory-editor"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && counts[selection] !== 0) void submit();
            }}
          >
            <label>
              导出范围
              <select
                value={selection}
                disabled={busy}
                onChange={(event) => {
                  setSelection(event.target.value as Selection);
                  setError('');
                }}
              >
                {(Object.keys(selectionLabels) as Selection[]).map((key) => (
                  <option key={key} value={key}>
                    {selectionLabels[key]}
                    {key === 'filtered' ? '（含其他分页）' : ''}
                    {counts[key] !== undefined ? ` · ${counts[key]} 家` : ''}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">
              {mode === 'ai'
                ? '系统会在后台分批生成 JSON，每完成一批即可下载。'
                : '系统会在后台生成 CSV，完成后可从导出记录下载。'}
            </p>
            {counts[selection] === 0 && <p role="status">没有可导出的客户</p>}
            {error && (
              <p className="directory-error" role="alert">
                {error}
              </p>
            )}
            <div className="directory-export-actions">
              <button
                className="btn primary"
                type="submit"
                disabled={busy || counts[selection] === 0}
              >
                {busy ? '正在提交…' : '开始导出'}
              </button>
            </div>
            {mode === 'ai' && <ExportHelp />}
          </form>
        )}
      </div>
    </Modal>
  );
}
