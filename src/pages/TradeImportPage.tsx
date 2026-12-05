import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty } from '../components/ui';
import { newTradeDocument, TradeDocumentEditor } from '../components/TradeDocumentEditor';
import { formatBeijingTime } from '../domain/date-time.mjs';
import {
  documentLink,
  tradeDocumentApi,
  tradeDocumentErrorText,
  type TradeDocument,
  type TradeDocumentDraft,
  type TradeDocumentSettings,
  type TradeImportAnalysis,
  type TradeImportMode,
  type TradeImportPage as TradeImportList,
  type TradeImportStatus,
} from '../services/tradeDocuments';

const labels: Record<TradeImportStatus, string> = {
  pending: '待识别',
  needs_review: '待校对',
  failed: '识别失败',
  confirmed: '已生成草稿',
};
const evidenceLabels: Record<string, string> = Object.fromEntries([
  ['number', '单据编号'],
  ['title', '标题'],
  ['issueDate', '签发日期'],
  ['validityDate', '有效期'],
  ['buyer', '买方名称'],
  ['buyerAddress', '买方地址'],
  ['buyerContact', '买方联系人'],
  ['buyerPhone', '买方电话'],
  ['buyerEmail', '买方邮箱'],
  ['buyerTaxNo', '买方税号'],
  ['seller', '原件卖方'],
  ['sellerAddress', '原件卖方地址'],
  ['bankInfo', '原件银行资料'],
  ['currency', '币种'],
  ['incoterm', '贸易条款'],
  ['paymentTerm', '付款条款'],
  ['shippingMethod', '运输方式'],
  ['portLoading', '装运港'],
  ['portDischarge', '目的港'],
  ['orderNo', '订单号'],
  ['purchaseRef', '采购参考'],
  ['deliveryTime', '交货时间'],
  ['consigneeAddress', '收货地址'],
  ['notes', '备注'],
  ['declared', '原件合计'],
]);

export function TradeImportPage({
  mode,
  params,
  settings,
  savedCorrection,
  onChange,
  onDefaults,
  onDocument,
}: {
  mode: TradeImportMode;
  params: URLSearchParams;
  settings?: TradeDocumentSettings;
  savedCorrection?: TradeDocumentDraft;
  onChange: (params: URLSearchParams) => void;
  onDefaults: (draft: TradeDocumentDraft) => void;
  onDocument: (doc: TradeDocument) => void;
}) {
  const id = params.get('analysis') || '';
  const status = params.get('status') || '';
  const page = params.get('page') || '1';
  const isOcr = mode === 'ocr';
  const [list, setList] = useState<TradeImportList>();
  const [analysis, setAnalysis] = useState<TradeImportAnalysis>();
  const [file, setFile] = useState<File>();
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [manual, setManual] = useState(false);
  const active = analysis?.id === id ? analysis : undefined;
  useEffect(() => {
    const controller = new AbortController();
    setReadError('');
    void tradeDocumentApi
      .imports(new URLSearchParams({ mode, page, ...(status && { status }) }), controller.signal)
      .then(
        (result) => {
          if (!controller.signal.aborted) setList(result);
        },
        (error) => {
          if (!controller.signal.aborted) setReadError(tradeDocumentErrorText(error));
        },
      );
    return () => controller.abort();
  }, [mode, status, page, reload]);
  useEffect(() => {
    setManual(false);
    if (!id) return;
    const controller = new AbortController();
    void tradeDocumentApi.analysis(id, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setAnalysis(result);
      },
      (error) => {
        if (!controller.signal.aborted) setReadError(tradeDocumentErrorText(error));
      },
    );
    return () => controller.abort();
  }, [id, reload]);
  function select(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'status') next.delete('page');
    onChange(next);
  }
  function parse(work: () => Promise<TradeImportAnalysis>) {
    if (busy) return;
    setBusy(true);
    setError('');
    void work()
      .then(
        (result) => {
          setAnalysis(result);
          select('analysis', result.id);
          setReload((value) => value + 1);
        },
        (error) => setError(tradeDocumentErrorText(error)),
      )
      .finally(() => setBusy(false));
  }
  const openOriginal = active ? tradeDocumentApi.sourceImport(active.id) : '';
  const preload = active?.draft;
  const sourceSettings = !active ? undefined : settings;
  const blank = sourceSettings ? newTradeDocument(sourceSettings).items[0] : undefined;
  const seed = savedCorrection
    ? { ...savedCorrection, sellerId: settings?.defaultSellerId || '' }
    : preload && blank
      ? {
          ...preload,
          ...(preload.items.length
            ? { items: preload.items.map((item) => ({ ...blank, ...item })) }
            : { items: [blank] }),
        }
      : undefined;
  return (
    <div className="trade-intake">
      {readError && (
        <div className="trade-error">
          <p role="alert">{readError}</p>
          <button className="btn secondary" onClick={() => setReload((value) => value + 1)}>
            重新读取
          </button>
        </div>
      )}
      {error && (
        <p className="trade-error" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">{isOcr ? '正在读取图片文字…' : '正在分析原件…'}</p>}
      {!id && (
        <form
          className="trade-upload"
          onSubmit={(event) => {
            event.preventDefault();
            if (!file) return;
            if (!file.size || file.size > 8 * 1024 * 1024) {
              setError('请选择不超过 8 MB 的非空文件。');
              return;
            }
            parse(() => tradeDocumentApi.upload(mode, file));
          }}
        >
          <label>
            选择原件
            <input
              type="file"
              disabled={busy || !list || !!readError}
              accept={isOcr ? '.png,.jpg,.jpeg,.webp' : '.xlsx,.xls,.csv,.pdf'}
              onChange={(event) => {
                setFile(event.currentTarget.files?.[0]);
                setError('');
              }}
            />
          </label>
          <p>
            {isOcr
              ? '支持 PNG、JPEG 和 WebP 图片，单文件最多 8 MB。'
              : '支持 XLSX、XLS、CSV 和可提取文本的 PDF，单文件最多 8 MB。'}
          </p>
          {isOcr && list && !list.ocrConfigured && (
            <p role="status">
              {list.ocrEnabled
                ? '尚未配置识别服务。请在 API 连接中检查素材库的文档解析密钥，或上传原件后人工补录。'
                : '单据 OCR 尚未启用。可联系管理员，或上传原件后人工补录。'}
            </p>
          )}
          <button type="submit" className="btn primary" disabled={busy || !file || !list}>
            {isOcr ? (list && !list.ocrConfigured ? '上传原件并人工补录' : '开始识别') : '开始分析'}
          </button>
        </form>
      )}
      {id && !active && !readError && <p role="status">正在读取原件及识别结果…</p>}
      {active && (
        <section className="trade-intake-result" aria-label="识别结果">
          <div className="trade-toolbar">
            <h2>{active.name}</h2>
            <span>
              {labels[active.status]} · {(active.size / 1024).toFixed(1)} KB
            </span>
            <a className="btn secondary" href={openOriginal + '?download=1'}>
              下载原件
            </a>
            <button
              className="btn secondary"
              disabled={busy}
              onClick={() => select('analysis', '')}
            >
              返回上传与记录
            </button>
          </div>
          {active.contentType.startsWith('image/') && (
            <img className="trade-intake-image" src={openOriginal} alt="待校对的原件图片" />
          )}
          {active.status === 'confirmed' && (
            <p>
              <Link className="btn primary" to={documentLink(active.documentId)}>
                打开已生成的单据草稿
              </Link>
            </p>
          )}
          {active.status === 'pending' && <p>原件已保存。可以重新运行识别。</p>}
          {active.status === 'failed' && (
            <p className="trade-error" role="alert">
              {active.error}
            </p>
          )}
          {active.status === 'needs_review' && (
            <p>请对照原件校正字段和明细。卖方资料使用所选的工作区卖方。</p>
          )}
          {!!active.warnings?.length && (
            <ul>
              {active.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          {!!active.preview?.length && (
            <details open={active.status === 'needs_review'}>
              <summary>原件文字与单元格</summary>
              <div className="trade-source-rows">
                {active.preview.map((row) => (
                  <p key={row.location + ':' + row.line}>
                    <small>
                      {row.location} · 第 {row.line} 行
                    </small>
                    {row.text}
                  </p>
                ))}
              </div>
            </details>
          )}
          {!!active.evidence?.length && (
            <details>
              <summary>识别字段与原件位置</summary>
              <dl className="trade-source-rows">
                {active.evidence.map((item, index) => (
                  <div key={index}>
                    <dt>{evidenceLabels[item.field] || item.field}</dt>
                    <dd>
                      {item.value} · {item.location} 第 {item.line} 行
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          {['pending', 'failed'].includes(active.status) && (
            <div className="trade-toolbar">
              <button
                className="btn secondary"
                disabled={busy || active.busy || (isOcr && !list?.ocrConfigured)}
                onClick={() => parse(() => tradeDocumentApi.retryImport(active.id))}
              >
                重试此原件
              </button>
              {active.status === 'failed' && (
                <button className="btn secondary" onClick={() => setManual(true)} disabled={busy}>
                  人工补录
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {active &&
        settings &&
        (active.status === 'needs_review' ||
          (active.status === 'failed' && (manual || savedCorrection))) && (
          <>
            <h2>{active.status === 'failed' ? '人工补录' : '校对单据'}</h2>
            <TradeDocumentEditor
              key={active.id + ':' + active.revision}
              settings={settings}
              seed={seed}
              onDefaults={onDefaults}
              onDocument={onDocument}
              onPdf={() => {}}
              saveLabel="确认校对并保存草稿"
              onSaveDraft={(draft) => tradeDocumentApi.confirmImport(active, draft)}
            />
          </>
        )}
      {!id && list && (
        <section className="trade-import-history" aria-label="最近识别记录">
          <div className="trade-toolbar">
            <h2>{isOcr ? '识别记录' : '导入记录'}</h2>
            <label>
              处理状态
              <select
                value={status}
                onChange={(event) => select('status', event.currentTarget.value)}
              >
                <option value="">全部状态</option>
                {Object.entries(labels).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!list.items.length ? (
            <Empty title="暂无匹配记录" detail="上传支持的原件开始识别。" />
          ) : (
            <>
              <ul>
                {list.items.map((row) => (
                  <li key={row.id}>
                    <button className="text-link" onClick={() => select('analysis', row.id)}>
                      {row.name}
                    </button>
                    <span>
                      {labels[row.status]} · {formatBeijingTime(row.updatedAt)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="trade-pagination">
                <span>
                  共 {list.total} 份 · 第 {list.page} 页
                </span>
                <button
                  className="btn secondary"
                  disabled={list.page <= 1}
                  onClick={() => select('page', String(list.page - 1))}
                >
                  上一页
                </button>
                <button
                  className="btn secondary"
                  disabled={list.page * list.pageSize >= list.total}
                  onClick={() => select('page', String(list.page + 1))}
                >
                  下一页
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
