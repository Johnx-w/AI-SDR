import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { formatBeijingTime } from '../domain/date-time.mjs';
import type { TradeRecords } from '../services/leadLibrary';
import { evidenceUrl } from './ProfileOpportunities';

const statuses = {
  not_configured: '海关服务未接入',
  not_queried: '尚未查询',
  no_match: '在本次查询范围内未找到匹配记录',
  failed: '贸易记录查询失败',
  matched: '已匹配贸易记录',
  review: '主体待核对',
};

export function CustomerTradeRecords({
  trade,
  detailLoading,
  onRetry,
}: {
  trade?: TradeRecords;
  detailLoading?: boolean;
  onRetry?: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const status = trade?.status;
  const records = status === 'matched' || status === 'review' ? trade?.records || [] : [];
  async function retry() {
    if (!onRetry || busy) return;
    setBusy(true);
    setError('');
    try {
      await onRetry();
    } catch (failure) {
      setError((failure as Error).message || '暂时无法重试，请稍后再试');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="profile-trade-records">
      <summary>
        贸易记录{status === 'matched' && records.length > 0 ? `（${records.length} 条）` : ''}
      </summary>
      <div className="profile-trade-status" aria-live="polite">
        <p>
          {busy
            ? '正在重试查询…'
            : detailLoading && !trade
              ? '正在读取贸易资料…'
              : statuses[status || 'not_configured']}
        </p>
        {(trade?.checkedAt || trade?.scope) && (
          <p className="muted">
            {[trade.scope, trade.checkedAt && formatBeijingTime(trade.checkedAt)]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {status === 'failed' && !busy && (
          <>
            {(error || trade?.error) && <p role="alert">{error || trade?.error}</p>}
            {onRetry && (
              <button type="button" className="text-link" onClick={() => void retry()}>
                重试查询
              </button>
            )}
          </>
        )}
      </div>
      {records.map((record) => {
        const source = evidenceUrl(record.sourceUrl);
        return (
          <article
            key={record.id}
            id={'profile-trade-' + record.id}
            tabIndex={-1}
            className="profile-trade-record"
          >
            <dl className="profile-facts">
              <div>
                <dt>原始品名</dt>
                <dd>{record.description}</dd>
              </div>
              <div>
                <dt>记录公司</dt>
                <dd>{record.company}</dd>
              </div>
              <div>
                <dt>记录角色</dt>
                <dd>{record.role}</dd>
              </div>
              <div>
                <dt>记录日期</dt>
                <dd>{record.date}</dd>
              </div>
              <div>
                <dt>记录编号</dt>
                <dd>{record.id}</dd>
              </div>
              {record.source && (
                <div>
                  <dt>数据来源</dt>
                  <dd>{record.source}</dd>
                </div>
              )}
            </dl>
            {source && (
              <a
                href={source}
                target="_blank"
                rel="noopener noreferrer"
                className="prospect-website-link"
              >
                查看来源 <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            )}
          </article>
        );
      })}
    </details>
  );
}
