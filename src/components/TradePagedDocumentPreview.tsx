import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import {
  tradeDocumentApi,
  tradeDocumentErrorText,
  type TradeDocumentDraft,
  type TradePdfPage,
} from '../services/tradeDocuments';

export function TradePagedDocumentPreview({
  documentId,
  draft,
  children,
}: {
  documentId?: string;
  draft?: TradeDocumentDraft;
  children: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [requested, setRequested] = useState(1);
  const [result, setResult] = useState<TradePdfPage>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [retry, setRetry] = useState(0);
  const [fit, setFit] = useState<'page' | 'width' | 'custom'>('page');
  const [zoom, setZoom] = useState(100);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const resize = new ResizeObserver(([entry]) =>
      setArea({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    void tradeDocumentApi
      .pdfPage(requested, controller.signal, documentId, draft)
      .then(
        (page) => {
          if (!controller.signal.aborted) setResult(page);
        },
        (failure) => {
          if (!controller.signal.aborted) setError(tradeDocumentErrorText(failure));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [requested, documentId, draft, retry]);
  const ratio = result ? result.width / result.height : 595 / 842;
  const availableWidth = area.width;
  const availableHeight = area.height;
  const viewWidth =
    fit === 'custom'
      ? (zoom / 100) * (result?.width || 595)
      : fit === 'width'
        ? availableWidth
        : Math.min(availableWidth, availableHeight * ratio);
  const shownZoom = viewWidth && result ? Math.round((viewWidth / result.width) * 100) : 0;
  function changeZoom(delta: number) {
    if (!shownZoom) return;
    setFit('custom');
    setZoom(Math.min(300, Math.max(30, shownZoom + delta)));
  }
  function go(page: number) {
    viewport.current?.scrollTo({ top: 0, left: 0 });
    setRequested(page);
  }
  return (
    <section className="trade-paged" aria-label="单据预览">
      <div className="trade-preview-toolbar" role="group" aria-label="预览控制">
        <div className="trade-preview-controls" role="group" aria-label="缩放">
          <button
            type="button"
            className="btn secondary"
            onClick={() => setFit('page')}
            aria-pressed={fit === 'page'}
          >
            适合整页
          </button>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setFit('width')}
            aria-pressed={fit === 'width'}
          >
            适合宽度
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={!result || shownZoom <= 30}
            onClick={() => changeZoom(-15)}
            aria-label="缩小"
          >
            <Minus aria-hidden="true" size={17} />
          </button>
          <span aria-label="当前缩放">{shownZoom ? shownZoom + '%' : '—'}</span>
          <button
            type="button"
            className="icon-button"
            disabled={!result || shownZoom >= 300}
            onClick={() => changeZoom(15)}
            aria-label="放大"
          >
            <Plus aria-hidden="true" size={17} />
          </button>
        </div>
        <div className="trade-preview-controls" role="group" aria-label="分页">
          <button
            type="button"
            className="icon-button"
            aria-label="上一页"
            disabled={busy || !result || result.page <= 1}
            onClick={() => result && go(result.page - 1)}
          >
            <ChevronLeft aria-hidden="true" size={18} />
          </button>
          <span aria-live="polite">
            {result ? '第 ' + result.page + ' / ' + result.pageCount + ' 页' : '—'}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="下一页"
            disabled={busy || !result || result.page >= result.pageCount}
            onClick={() => result && go(result.page + 1)}
          >
            <ChevronRight aria-hidden="true" size={18} />
          </button>
        </div>
      </div>
      {result?.source === 'stored' && <p className="trade-preview-state">已导出的原始 PDF</p>}
      {error && (
        <div className="trade-error" role="alert">
          {error}{' '}
          <button
            type="button"
            className="btn secondary"
            onClick={() => setRetry((value) => value + 1)}
          >
            重试预览
          </button>
        </div>
      )}
      <div
        className="trade-preview-viewport"
        ref={viewport}
        tabIndex={0}
        aria-label="A4 预览画布"
        aria-busy={busy}
      >
        {busy && (
          <p className="trade-preview-state" role="status">
            正在读取页面…
          </p>
        )}
        {result && !error && (
          <img
            src={result.image}
            alt={'单据第 ' + result.page + ' 页，共 ' + result.pageCount + ' 页'}
            width={Math.max(1, Math.round(viewWidth))}
            height={Math.max(1, Math.round(viewWidth / ratio))}
            data-pdf-source={result.source}
          />
        )}
      </div>
      <details className="trade-preview-text">
        <summary>查看单据文字</summary>
        {children}
      </details>
    </section>
  );
}
