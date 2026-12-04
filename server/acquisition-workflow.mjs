import { countryFor } from '../src/domain/country-catalog.ts';
import { isExcludedAcquisitionLocation } from './customer-eligibility.mjs';

export const subjectEvidenceWorkflow = 'subject-evidence-v2';
const previousSubjectEvidenceWorkflow = 'subject-evidence-v1';

export function isSubjectEvidenceWorkflow(version) {
  return version === subjectEvidenceWorkflow || version === previousSubjectEvidenceWorkflow;
}

export function acquisitionWorkflowFor({ country, acquisition_channel }) {
  if (
    ['US', 'AU'].includes(countryFor(country)?.code) &&
    [undefined, 'web', 'tavily_web'].includes(acquisition_channel)
  )
    return subjectEvidenceWorkflow;
}

const gaps = {
  missing_company_identity: '官网经营主体证据不足或存在冲突',
  missing_archive_identity: '已有相近档案，尚缺经营主体归并或区分证据',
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
    ...new Set([
      ...fieldsByGap.missing_company_identity,
      ...(fieldsByGap[gap] || []),
      'admission_facts',
    ]),
  ];
}

export async function researchSubjectEvidence(
  page,
  {
    study,
    supplement,
    finish,
    onGaps,
    assessIdentity,
    beforeSupplement,
    completedGaps = [],
    onSupplementComplete,
  },
) {
  let evidence = await study(page);
  const attempted = new Set(completedGaps);
  while (true) {
    const missing = subjectEvidenceGaps(evidence.parsed);
    const identity = await assessIdentity?.(page, evidence.parsed, missing);
    if (identity?.outcome) {
      onGaps([]);
      return { ...evidence, ...identity.outcome };
    }
    if (identity?.gap) missing.unshift(identity.gap);
    onGaps(missing);
    if (identity?.unresolved && attempted.has(identity.gap))
      return { ...evidence, ...identity.unresolved };
    const gap = missing.find((field) => !attempted.has(field));
    if (!gap || attempted.size >= 2) break;
    beforeSupplement?.(gap);
    attempted.add(gap);
    const oldPages = new Map(page.research_pages.map(({ source_url, text }) => [source_url, text]));
    const next = await supplement(gap, identity);
    onSupplementComplete?.(gap);
    if (next.is_business_directory) return { directory: true };
    const changed = next.research_pages.filter(
      ({ source_url, text }) => oldPages.get(source_url) !== text,
    );
    Object.assign(page, next);
    if (!changed.length) continue;
    if (gap === 'missing_archive_identity') {
      const resolved = await assessIdentity?.(
        page,
        evidence.parsed,
        subjectEvidenceGaps(evidence.parsed),
      );
      if (resolved?.outcome) {
        onGaps([]);
        return { ...evidence, ...resolved.outcome };
      }
    }
    evidence = await study(page, { focus: gap, changed, prior: evidence });
  }
  return finish(page, evidence);
}
