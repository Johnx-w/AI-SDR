import { discoveryUrlKey } from './acquisition-subject.mjs';
import { websiteUrl } from './branding.mjs';
import { domainKey } from './website-identity.mjs';

function titleParts(title) {
  return String(title || '')
    .split(/\s+[-–—|]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function candidateName(value) {
  const name = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    name.length > 180 ||
    !/\p{L}/u.test(name) ||
    /^(?:company profile|supplier(?: directory| list)?|business directory|import records|search results|contact us|official website)$/i.test(
      name,
    )
  )
    return '';
  return name;
}

const nameKey = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// URLs are discovery observations. A directory's claimed site still needs independent proof.
export function selectSubjectCandidates(
  results,
  { seen = [], limit = 20, classifySource, profileWebsite, retainWebsite = () => true },
) {
  const known = new Set(seen);
  const selected = new Set();
  const candidates = [];
  const skipped = [];
  const filtered = [];
  for (const result of results) {
    const title = typeof result?.title === 'string' ? result.title : '';
    const source = classifySource(result?.url, {
      title,
      text: [result?.content, result?.raw_content].filter(Boolean).join(' '),
    });
    const claimed = profileWebsite(result);
    const profileHint = claimed?.profile || source.profileUrl;
    const name = candidateName(claimed?.name || titleParts(title)[0]);
    const claimedSite =
      claimed?.site &&
      profileHint &&
      domainKey(claimed.site.href) !== domainKey(profileHint.href) &&
      retainWebsite(claimed.site.href)
        ? claimed.site
        : null;
    const profile = source.profileUrl || ((source.url || claimedSite) && claimed?.profile);
    const url = claimedSite || profile || source.url;
    if (!url) {
      filtered.push({ url: result?.url || '', reason: source.reason });
      continue;
    }
    if (!profile && !retainWebsite(url.href)) continue;
    const candidateKey = discoveryUrlKey(url.href, profile?.href);
    const domain = domainKey(url.href);
    if (known.has(candidateKey)) {
      skipped.push({
        domain,
        url: url.href,
        ...(profile ? { discovery_profile_url: profile.href } : {}),
      });
      continue;
    }
    if (selected.has(candidateKey)) continue;
    selected.add(candidateKey);
    candidates.push({
      source_url: url.href,
      source_title: profile && name ? name : title,
      source_kind: 'website',
      domain,
      ...(profile
        ? {
            discovery_profile_url: profile.href,
            discovery_profile_title: title,
            ...(name ? { discovery_profile_name: name } : {}),
            ...(!claimedSite ? { third_party_profile_url: profile.href } : {}),
          }
        : {}),
    });
    if (candidates.length >= limit) break;
  }
  return {
    candidates,
    skipped_existing: skipped,
    skipped_existing_count: skipped.length,
    filtered_sources: filtered,
  };
}

export async function resolveSubjectCandidate(item, { country, search, qualify }) {
  const source = websiteUrl(item.source_url);
  const profile = websiteUrl(item.third_party_profile_url);
  if (item.third_party_profile_url && !profile)
    return { status: 'unresolved', item, reason: 'invalid_profile_url' };
  if (source && !profile && (!item.directory_id || qualify(source.href)))
    return { status: 'direct', item };

  const name = candidateName(item.discovery_profile_name || item.directory_name);
  if (!name) return { status: 'unresolved', item, reason: 'missing_subject_name' };
  if (!search) return { status: 'unresolved', item, reason: 'website_lookup_unavailable' };
  const queryName = name.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim();
  const query = ['"' + queryName + '"', country, 'official website'].filter(Boolean).join(' ');
  const matches = new Map();
  const { results = [] } = (await search(query)) || {};
  for (const result of results) {
    const url = websiteUrl(result?.url);
    if (
      !url ||
      (profile && domainKey(url.href) === domainKey(profile.href)) ||
      !titleParts(result.title).some((part) => nameKey(part) === nameKey(name)) ||
      !qualify(url.href, {
        title: result.title,
        text: [result.content, result.raw_content].filter(Boolean).join(' '),
      })
    )
      continue;
    matches.set(discoveryUrlKey(url.href), url);
  }
  const sites = [...matches.values()];
  const roots = sites.filter((url) => url.pathname === '/' && !url.search);
  const singleDomain = new Set(sites.map((url) => domainKey(url.href))).size === 1;
  const website =
    sites.length === 1 ? sites[0] : singleDomain && roots.length === 1 ? roots[0] : null;
  if (!website) {
    return {
      status: 'unresolved',
      item,
      reason: sites.length ? 'competing_websites' : 'website_not_found',
    };
  }
  const { third_party_profile_url: priorProfile, ...candidate } = item;
  return {
    status: 'website_candidate',
    item: {
      ...candidate,
      source_url: website.href,
      source_title: name,
      source_kind: item.source_kind || 'website',
      domain: domainKey(website.href),
      ...(profile
        ? {
            discovery_profile_url: item.discovery_profile_url || priorProfile,
            discovery_profile_name: name,
          }
        : {}),
    },
  };
}
