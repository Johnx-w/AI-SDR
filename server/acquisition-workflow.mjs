import { countryFor } from '../src/domain/country-catalog.ts';
import { isExcludedAcquisitionLocation } from './customer-eligibility.mjs';

export const subjectEvidenceWorkflow = 'subject-evidence-v1';

export function acquisitionWorkflowFor({ country, acquisition_channel }) {
  if (
    ['US', 'AU'].includes(countryFor(country)?.code) &&
    [undefined, 'web', 'tavily_web'].includes(acquisition_channel)
  )
    return subjectEvidenceWorkflow;
}

const gaps = {
  missing_company_identity: '官网经营主体证据不足或存在冲突',
  missing_market_evidence: '官网经营主体属地或市场证据不足',
  missing_operating_evidence: '官网目标产品或成品供货证据不足',
};

export function subjectEvidenceGaps(research) {
  if (
    research.eligibility?.status === 'rejected' ||
    research.eligibility?.code === 'official_site_missing' ||
    isExcludedAcquisitionLocation(research.actual_country) ||
    [research.country_match, research.customer_type_match, research.profile_match].includes(
      'not_matched',
    )
  )
    return [];
  const missing = [];
  if (
    research.entity_type !== 'business' ||
    !research.company_identity?.name ||
    research.company_identity.status === 'identity_conflict'
  )
    missing.push('missing_company_identity');
  if (research.acquisition_location_review || research.market_conflict)
    missing.push('missing_market_evidence');
  if (research.eligibility?.status !== 'eligible' || research.product_match !== 'matched')
    missing.push('missing_operating_evidence');
  return missing;
}

export function subjectReviewReason(research) {
  if (research.eligibility?.code === 'official_site_missing') return research.eligibility.reason;
  const [first] = subjectEvidenceGaps(research);
  return first ? gaps[first] : research.reason;
}

const fieldsByGap = {
  missing_company_identity: [
    'company_name',
    'legal_company_name',
    'trading_names',
    'entity_type',
    'actual_country',
    'address',
  ],
  missing_market_evidence: [
    'actual_country',
    'address',
    'service_areas',
    'excluded_service_areas',
    'exclusive_service_areas',
  ],
  missing_operating_evidence: [
    'products',
    'admission_facts',
    'manufactured_products',
    'customer_type',
    'customer_types',
    'operating_model',
    'main_product_preference',
    'audience',
  ],
};

export function fieldsForGap(gap) {
  // Every supplemental pass may discover a conflict about who owns this evidence.
  return [
    ...new Set([...fieldsByGap.missing_company_identity, ...fieldsByGap[gap], 'admission_facts']),
  ];
}

export async function researchSubjectEvidence(page, { study, supplement, finish, onGaps }) {
  let evidence = await study(page);
  const attempted = new Set();
  while (attempted.size < 2) {
    const missing = subjectEvidenceGaps(evidence.parsed);
    const gap = missing.find((field) => !attempted.has(field));
    if (!gap) break;
    attempted.add(gap);
    onGaps(missing);
    const oldPages = new Map(page.research_pages.map(({ source_url, text }) => [source_url, text]));
    const next = await supplement(gap);
    if (next.is_business_directory) return { directory: true };
    const changed = next.research_pages.filter(
      ({ source_url, text }) => oldPages.get(source_url) !== text,
    );
    Object.assign(page, next);
    if (!changed.length) continue;
    evidence = await study(page, { focus: gap, changed, prior: evidence });
  }
  onGaps(subjectEvidenceGaps(evidence.parsed));
  return finish(page, evidence);
}
