import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { Empty } from './ui';
import { groupWebsiteEvidence } from '../domain/website-evidence.mjs';
import { formatBeijingText } from '../domain/date-time.mjs';
import { countryFor } from '../domain/country-catalog';
import './WebsiteEvidencePanel.css';

interface EvidenceFact {
  field?: string;
  kind?: string;
  value?: unknown;
  quote?: string;
  source_url?: string;
}
const safeSource = (value: string) => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

function summaryRows(groups: ReturnType<typeof groupWebsiteEvidence>) {
  const collections = new Set([
    '经营产品',
    '制造产品',
    '客户类型',
    '业务特征',
    '服务范围',
    '经营网点',
  ]);
  const rows: (ReturnType<typeof groupWebsiteEvidence>[number] & { parts: string[] })[] = [];
  const byCategory = new Map<string, (typeof rows)[number]>();
  for (const group of groups) {
    const prefix = [group.category + '：', group.category + ':'].find((value) =>
      group.summary.startsWith(value),
    );
    const text = prefix ? group.summary.slice(prefix.length).trimStart() : group.summary;
    const existing = collections.has(group.category) && byCategory.get(group.category);
    if (existing) {
      if (!existing.parts.includes(text)) existing.parts.push(text);
      existing.records.push(...group.records);
    } else {
      const row = { ...group, records: [...group.records], parts: [text] };
      rows.push(row);
      if (collections.has(group.category)) byCategory.set(group.category, row);
    }
  }
  return rows.map((row) => {
    const visible = row.parts.slice(0, 3).join('、');
    const more = row.parts.length > 3 ? `等 ${row.parts.length} 项` : '';
    const limit = 90 - more.length;
    const summary = visible.length > limit ? visible.slice(0, limit - 1) + '…' : visible;
    return { ...row, summary: summary + more };
  });
}

export function WebsiteEvidencePanel({
  facts,
  identityEvidence = [],
}: {
  facts: EvidenceFact[];
  identityEvidence?: EvidenceFact[];
}) {
  const groups = summaryRows(groupWebsiteEvidence(facts, identityEvidence));
  if (!groups.length)
    return <Empty title="尚无官网证据" detail="企业研究完成后会显示已记录的事实与来源。" />;
  return (
    <section className="website-evidence-panel" aria-label="官网证据">
      <div className="website-evidence-list">
        {groups.map((group) => {
          const value = group.records[0]?.value.trim();
          if (value && ['经营国家', '企业地址'].includes(group.category)) {
            return (
              <div className="website-evidence-item website-evidence-fact" key={group.id}>
                <span className="website-evidence-category">{group.category}</span>
                <span>
                  {group.category === '经营国家' ? countryFor(value)?.zh || value : value}
                </span>
              </div>
            );
          }
          const sources = new Map<string, Set<string>>();
          for (const record of group.records) {
            const url = safeSource(record.source_url) || '';
            const lines = sources.get(url) || new Set<string>();
            if (
              record.value &&
              !group.summary.includes(record.value) &&
              (!record.quote || record.value.length > 90 || group.parts.length > 3)
            )
              lines.add(record.value);
            if (record.quote && record.quote !== group.summary) lines.add(record.quote);
            if (url || lines.size) sources.set(url, lines);
          }
          if (!sources.size)
            return (
              <div className="website-evidence-item website-evidence-fact" key={group.id}>
                <span className="website-evidence-category">{group.category}</span>
                <span>{formatBeijingText(group.summary)}</span>
              </div>
            );
          return (
            <details className="website-evidence-item" key={group.id}>
              <summary>
                <ChevronRight size={14} className="website-evidence-chevron" aria-hidden="true" />
                <span className="website-evidence-category">{group.category}</span>
                <span className="website-evidence-summary">{formatBeijingText(group.summary)}</span>
              </summary>
              <div className="website-evidence-originals">
                {[...sources].map(([url, lines]) => (
                  <article className="website-evidence-original" key={url}>
                    {[...lines].map((line) => (
                      <p key={line}>{formatBeijingText(line)}</p>
                    ))}
                    {url && (
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        查看官网原文 <ArrowUpRight size={12} />
                      </a>
                    )}
                  </article>
                ))}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
