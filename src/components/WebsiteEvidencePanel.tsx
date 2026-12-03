import { ArrowUpRight } from 'lucide-react';
import { Empty } from './ui';
import type { WebsiteEvidenceInput } from '../domain/website-evidence.mjs';
import './WebsiteEvidencePanel.css';

const evidenceFields = {
  企业身份: [
    'company_name',
    'legal_company_name',
    'legal_name',
    'trading_names',
    'entity_type',
    'registration_number',
    'identity_conflict',
  ],
  经营产品: [
    'products',
    'core_product',
    'secondary_product',
    'main_product_preference',
    'manufactured_products',
  ],
  公开采购需求: ['demand_products'],
  经营依据: [
    'admission_facts',
    'production_model',
    'specialist_supply',
    'general_supply',
    'installation_only',
    'no_supply_role',
    'current_supply_process',
    'custom_made',
    'motorized_system',
    'commercial_specification',
    'active_dealer',
    'company_since',
    'company_years',
    'completed_project',
    'completed_commercial_project',
    'mandatory_requirement',
  ],
};
const topics = new Map(
  Object.entries(evidenceFields).flatMap(([label, fields]) =>
    fields.map((field) => [field, label] as const),
  ),
);

function sourceUrl(value?: string) {
  try {
    const url = new URL(value || '');
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : '';
  } catch {
    return '';
  }
}

const quoteKey = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

function evidencePages(facts: WebsiteEvidenceInput[], identityEvidence: WebsiteEvidenceInput[]) {
  const pages = new Map<string, { labels: Set<string>; quotes: string[] }>();
  const quotedAt = new Map<string, string>();
  const input = [
    ...(Array.isArray(identityEvidence) ? identityEvidence : []),
    ...(Array.isArray(facts) ? facts : []),
  ];
  const locationQuotes = new Set(
    input.flatMap((fact) =>
      typeof fact?.quote === 'string' &&
      ['address', 'service_areas'].includes(fact.field || fact.kind || '')
        ? [quoteKey(fact.quote)]
        : [],
    ),
  );

  for (const fact of input) {
    if (!fact || typeof fact !== 'object') continue;
    const field = fact.field || fact.kind || '';
    const label = topics.get(field);
    const quote = typeof fact.quote === 'string' ? fact.quote.trim() : '';
    const key = quoteKey(quote);
    const value = typeof fact.value === 'string' ? quoteKey(fact.value) : '';
    const url = sourceUrl(fact.source_url);
    if (
      !label ||
      !url ||
      !key ||
      key === value ||
      locationQuotes.has(key) ||
      /^(?:https?:\/\/|www\.)\S+$/i.test(quote) ||
      (field === 'production_model' && value === 'unknown')
    )
      continue;

    // Cite an excerpt once. Other excerpts from the same page share one link.
    const citedUrl = quotedAt.get(key);
    const pageUrl = citedUrl || url;
    const page = pages.get(pageUrl) || { labels: new Set<string>(), quotes: [] };
    page.labels.add(label);
    if (!citedUrl) {
      quotedAt.set(key, url);
      page.quotes.push(quote);
    }
    pages.set(pageUrl, page);
  }

  return pages;
}

export function WebsiteEvidencePanel({
  facts,
  identityEvidence = [],
}: {
  facts: WebsiteEvidenceInput[];
  identityEvidence?: WebsiteEvidenceInput[];
}) {
  const pages = evidencePages(facts, identityEvidence);
  if (!pages.size)
    return <Empty title="尚无可核对的官网原文" detail="有关键原文和出处时会在这里展示。" />;

  return (
    <section className="website-evidence-list" aria-label="官网证据">
      {[...pages].map(([url, page]) => (
        <article className="website-evidence-page" key={url}>
          <header>
            <h3>{[...page.labels].join(' · ')}</h3>
            <a href={url} target="_blank" rel="noopener noreferrer">
              查看官网原文 <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          </header>
          {page.quotes.map((quote) => (
            <blockquote key={quote}>{quote}</blockquote>
          ))}
        </article>
      ))}
    </section>
  );
}
