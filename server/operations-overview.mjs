import { mailFollowupsPath } from '../src/domain/outreach-page-paths.mjs';
import { listFollowupTasks } from './followup-task-view.mjs';
import { mailReturnFlowSummary } from './mail-return-flow.mjs';
import { tradeDocumentViewer } from './trade-documents-http.mjs';
import { tradeImportPendingCount } from './trade-document-imports.mjs';

const location = (path, filters) => path + '?' + new URLSearchParams(filters);
const entry = (to, count, state = 'ready', note = '') => ({
  count,
  state,
  to: state === 'forbidden' ? null : to,
  note,
});

function measure(to, count) {
  try {
    const result = count();
    return typeof result === 'number'
      ? entry(to, result)
      : entry(to, result.count, result.state, result.note);
  } catch {
    return entry(to, null, 'unavailable', '读取失败，请刷新总览重试');
  }
}

export function operationsOverview(result, { getOutreach, getDocuments, getJobs, env, request }) {
  const period = { from: result.range.start, to: result.range.end };
  const documentsPath = (tab, filters) => location('/documents', { tab, ...filters });
  const mailPath = location('/inbox', { tab: 'return-flow', ...period });
  let viewer;
  let permission = 'ready';
  let permissionNote = '';
  try {
    viewer = tradeDocumentViewer(env, request);
  } catch (error) {
    permission =
      error.status === 503
        ? 'unconfigured'
        : [401, 403].includes(error.status)
          ? 'forbidden'
          : 'unavailable';
    permissionNote =
      permission === 'unconfigured'
        ? '单据平台尚未配置工作区权限'
        : permission === 'forbidden'
          ? '当前账号没有单据平台权限'
          : '单据权限读取失败';
  }

  const documentMetric = (path, read) =>
    viewer
      ? measure(path, () => read(getDocuments()))
      : entry(path, null, permission, permissionNote);
  const documentCount = (tab, filters) =>
    documentMetric(documentsPath(tab, filters), (documents) =>
      documents.count(viewer, new URLSearchParams(filters)),
    );
  const importCount = (tab, mode) =>
    documentMetric(documentsPath(tab, { status: 'needs_review' }), (documents) =>
      tradeImportPendingCount(documents, viewer, mode),
    );

  const incoming = measure(mailFollowupsPath({ view: 'replies', kind: 'pending' }), () => {
    const service = getOutreach();
    const { total } = service.conversations.replyHistory({ kind: 'pending', totalsOnly: true });
    return total || service.mailboxes.list().some((box) => box.configured)
      ? total
      : { count: null, state: 'unconfigured', note: '邮箱尚未配置，可从邮件中心连接邮箱' };
  });
  const sendExceptions = measure(
    mailFollowupsPath({ queue: 'review' }),
    () => listFollowupTasks(getOutreach(), new URLSearchParams({ queue: 'review' }), false).total,
  );
  let mailTotals = null;
  const mail = measure(mailPath, () => {
    const service = getOutreach();
    mailTotals = mailReturnFlowSummary(service, period).totals;
    return {
      count: mailTotals.sent,
      state: 'ready',
      note: service.mailReturnFlow.status().enabled
        ? ''
        : '当前追踪未启用，继续显示已保存的发信及回流',
    };
  });
  return {
    actions: {
      incoming,
      sendExceptions,
      documentApproval: documentCount('history', { status: 'pending_approval' }),
      documentImport: importCount('import', 'document'),
      documentOcr: importCount('ocr', 'ocr'),
    },
    results: {
      newCustomers: entry(
        result.links.newCompanies,
        result.metrics.newCompanies,
        result.sources.acquisition.state,
        result.sources.acquisition.error,
      ),
      acquisition: measure(location('/automation', { tab: 'runs', ...period }), () =>
        getJobs().countExecutionRecords(new URLSearchParams(period)),
      ),
      mail,
      quotes: documentCount('quotes', { type: 'QUOTATION', ...period }),
      exportedDocuments: documentCount('history', { metric: 'exported', ...period }),
    },
    mailTotals,
  };
}
