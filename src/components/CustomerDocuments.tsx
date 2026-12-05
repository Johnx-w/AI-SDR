import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { documentStatuses, documentTypes } from '../domain/trade-document-rules.mjs';
import {
  documentLink,
  tradeDocumentApi,
  tradeDocumentErrorText,
  type TradeDocumentPage,
} from '../services/tradeDocuments';

export function CustomerDocuments({ customerId }: { customerId: string }) {
  const [opened, setOpened] = useState(false);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<TradeDocumentPage>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    setResult(undefined);
    setError('');
    tradeDocumentApi.list(new URLSearchParams({ customerId }), controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult(value);
      },
      (value) => {
        if (!controller.signal.aborted) setError(tradeDocumentErrorText(value));
      },
    );
    return () => controller.abort();
  }, [opened, customerId, revision]);
  return (
    <details
      className="profile-business-card"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary>客户单据</summary>
      {opened && (
        <>
          {error ? (
            <>
              <p role="alert">{error}</p>
              <button className="btn subtle" onClick={() => setRevision((n) => n + 1)}>
                重试
              </button>
            </>
          ) : !result ? (
            <p role="status">正在读取客户单据…</p>
          ) : !result.total ? (
            <p>此客户暂无关联单据。</p>
          ) : (
            <>
              <ul>
                {result.items.map((item) => (
                  <li key={item.id}>
                    <Link to={documentLink(item.id)}>
                      {item.number} · {documentTypes[item.type]} · v{item.revision} ·{' '}
                      {documentStatuses[item.status]}
                    </Link>
                  </li>
                ))}
              </ul>
              {result.total > result.pageSize && (
                <Link to={'/documents?' + new URLSearchParams({ tab: 'history', customerId })}>
                  查看全部关联单据
                </Link>
              )}
            </>
          )}
        </>
      )}
    </details>
  );
}
