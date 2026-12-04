import { verificationUrlKey } from './acquisition-subject.mjs';
import { websiteUrl } from './branding.mjs';
import { websiteEvidencePagePriority } from './website-metadata.mjs';

const maxCandidates = 32;
const queries = {
  missing_page_body: 'company about manufacturer blinds shutters curtains products',
  missing_operating_evidence:
    'company manufacturer made to measure blinds shutters curtains products',
  missing_company_identity: 'company about locations showroom legal registered office',
  missing_archive_identity: 'terms conditions trading as legal company business registration',
  missing_market_evidence: 'contact locations showroom registered address',
};

// Strip known tracking and slash variants with the existing provenance keys,
// while keeping HTTP outcomes isolated to the actual website authority.
function key(url) {
  return new URL(url).origin + '|' + verificationUrlKey(url);
}

export function createAcquisitionEvidencePlan({ seeds, includes, matchedPages }) {
  const candidates = new Map();
  const tried = new Set();
  const deniedUrls = new Set();
  const refusedAuthorities = new Map();
  const limits = new Set();
  const seedOrder = new Map(seeds.map((url, index) => [key(url), index]));
  const evidenceRoles = [
    'missing_company_identity',
    'missing_market_evidence',
    'missing_operating_evidence',
  ];

  const plan = {
    offer(urls) {
      for (const value of urls) {
        const url = websiteUrl(value)?.href;
        if (url && includes(url) && !candidates.has(key(url))) candidates.set(key(url), url);
      }
      if (candidates.size > maxCandidates) {
        // A long catalog menu must not displace legal or operating-location sources.
        const retained = new Set(seeds.map(key));
        const urls = [...candidates.values()];
        for (const role of evidenceRoles) {
          for (const url of plan.rank(role, { urls }).slice(0, 6)) retained.add(key(url));
        }
        for (const id of candidates.keys()) {
          if (retained.size >= maxCandidates) break;
          if (!tried.has(id)) retained.add(id);
        }
        for (const id of candidates.keys()) {
          if (!retained.has(id)) candidates.delete(id);
        }
      }
    },
    rank(
      gap,
      {
        urls = [...candidates.values()],
        includeSeeds = false,
        includeVisited = false,
        allowUnclassified = false,
        available,
      } = {},
    ) {
      const scores = new Map();
      for (const url of urls) {
        const id = key(url);
        if ((!includeVisited && tried.has(id)) || scores.has(id) || (available && !available(url)))
          continue;
        const score =
          includeSeeds && seedOrder.has(id)
            ? 10 - seedOrder.get(id)
            : websiteEvidencePagePriority(url, gap, matchedPages);
        if (score > 0 || includeSeeds || (score === 0 && allowUnclassified))
          scores.set(id, { url, score });
      }
      return [...scores.values()].sort((a, b) => b.score - a.score).map(({ url }) => url);
    },
    visit(url) {
      tried.add(key(url));
    },
    observe({ requested_url, final_url, http_status, reason, failure_reason }) {
      const restricted = reason === 'non_public_source' || http_status === 429;
      const refused = [401, 403].includes(http_status) || failure_reason === 'human_verification';
      if (!restricted && !refused) return;
      const terminal = final_url || requested_url;
      const origin = new URL(terminal).origin;
      deniedUrls.add(key(requested_url));
      deniedUrls.add(key(terminal));
      if (restricted) {
        limits.add(origin);
        return;
      }
      if (!refusedAuthorities.has(origin)) refusedAuthorities.set(origin, new Set());
      // A redirecting request and its denied final page are one observed refusal.
      refusedAuthorities.get(origin).add(key(terminal));
    },
    canDispatch(url) {
      return plan.canProbeAuthority(url) && !deniedUrls.has(key(url));
    },
    canProbeAuthority(url) {
      const origin = new URL(url).origin;
      return !limits.has(origin) && (refusedAuthorities.get(origin)?.size || 0) < 2;
    },
    searchTerms(gap) {
      return queries[gap];
    },
  };
  plan.offer(seeds);
  return plan;
}
