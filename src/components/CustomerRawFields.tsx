import { ArrowUpRight } from 'lucide-react';
import { formatBeijingText, formatBeijingTime } from '../domain/date-time.mjs';
import { websiteEvidenceFieldLabel } from '../domain/website-evidence.mjs';
import type { Prospect } from '../services/leadLibrary';
import { evidenceUrl } from './ProfileOpportunities';

const fieldText = (label: string, value: string) =>
  /时间$/.test(label) && /^\d{13}$/.test(value)
    ? formatBeijingTime(Number(value))
    : formatBeijingText(value);

function SourceLink({ url, children }: { url: string; children: string }) {
  return (
    <a className="prospect-website-link" href={url} target="_blank" rel="noopener noreferrer">
      {children} <ArrowUpRight size={12} aria-hidden="true" />
    </a>
  );
}

export function CustomerRawFields({ lead }: { lead: Prospect }) {
  const fields = Object.entries(lead.fields);
  const filled = fields.filter(([, value]) => value.trim());
  const isShort = (value: string) => value.length <= 120 && !/[\r\n]/.test(value);
  const short = filled.filter(([, value]) => isShort(value));
  const long = filled.filter(([, value]) => !isShort(value));
  const blank = fields.filter(([, value]) => !value.trim());
  const posts = [
    ...new Set((lead.socialPostUrls || []).map(evidenceUrl).filter((url) => url !== undefined)),
  ];
  const facts = [
    ...new Map(
      (lead.facts || []).flatMap(({ field, quote, source_url }) => {
        const text = quote?.trim();
        if (!text) return [];
        const url = evidenceUrl(source_url);
        const key = JSON.stringify([field, text, url]);
        return [[key, { key, field, text, url }]] as const;
      }),
    ).values(),
  ];
  return (
    <section className="customer-raw-fields" aria-label="原始字段">
      {filled.length > 0 && (
        <>
          <h3>档案字段</h3>
          {!!short.length && (
            <dl className="raw-field-grid">
              {short.map(([label, value]) => {
                const url = evidenceUrl(value);
                return (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      {url ? <SourceLink url={url}>{value}</SourceLink> : fieldText(label, value)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          {long.map(([label, value]) => (
            <details className="raw-field" key={label}>
              <summary>{label}</summary>
              <pre>{fieldText(label, value)}</pre>
            </details>
          ))}
        </>
      )}
      {facts.length > 0 && (
        <details className="raw-field">
          <summary>采集原文（{facts.length} 条）</summary>
          <ul className="raw-field-quotes">
            {facts.map(({ key, field, text, url }) => (
              <li key={key}>
                <strong>{websiteEvidenceFieldLabel(field)}</strong>
                <blockquote>{text}</blockquote>
                {url && <SourceLink url={url}>查看出处</SourceLink>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!posts.length && (
        <details className="raw-field">
          <summary>发现原帖</summary>
          <ul className="raw-field-sources">
            {posts.map((url) => (
              <li key={url}>
                <SourceLink url={url}>
                  {new URL(url).hostname.replace(/^www\./, '') + ' 原帖'}
                </SourceLink>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!blank.length && (
        <details className="raw-field">
          <summary>未填写字段（{blank.length} 项）</summary>
          <p>{blank.map(([label]) => label).join('、')}</p>
        </details>
      )}
      {!fields.length && !facts.length && !posts.length && (
        <p className="muted">尚无已保存的档案字段或采集原文。</p>
      )}
    </section>
  );
}
