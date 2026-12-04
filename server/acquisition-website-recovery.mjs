import { customerEligibility } from './customer-eligibility.mjs';
import { countryFor } from '../src/domain/country-catalog.ts';
import { DomUtils, parseDocument } from 'htmlparser2';
import { websiteUrl } from './branding.mjs';
import { domainKey } from './website-identity.mjs';
import { subjectName } from './acquisition-subject.mjs';

// A referring link by itself could be a directory, reseller or review.
export function ownedWebsiteLink(snapshot, candidateDomain) {
  if (
    !snapshot?.content ||
    !snapshot.final_url ||
    domainKey(snapshot.final_url) === candidateDomain
  )
    return false;
  const owns =
    /\b(?:our (?:own )?(?:brands?|websites?|online stores?)|part of (?:our|the) (?:group|company|business)|owned and operated|a brand of)\b/i;
  const correctLabel = (label) =>
    subjectName(label) === candidateDomain.split('.')[0].replace(/-/g, '');
  const source = snapshot.raw_content || snapshot.content;
  const document = parseDocument(source);
  const dedicatedBrandPage =
    correctLabel(new URL(snapshot.final_url).pathname.split('/').filter(Boolean).at(-1)) &&
    /\bour websites\b/i.test(DomUtils.textContent(document));
  const statesOwnership = (text) =>
    owns.test(text) || (dedicatedBrandPage && /\ball of our products in one place\b/i.test(text));
  const links = DomUtils.findAll((node) => node.name === 'a', document.children);
  for (const anchor of links) {
    if (domainKey(websiteUrl(anchor.attribs.href, snapshot.final_url)?.href) !== candidateDomain)
      continue;
    let container = anchor.parent;
    for (let depth = 0; container && depth < 4; depth++, container = container.parent) {
      const text = DomUtils.textContent(container).trim().replace(/\s+/g, ' ');
      const label = DomUtils.textContent(anchor)
        .replace(/[▸›→]+\s*$/, '')
        .trim();
      if (correctLabel(label) && text.length <= 700 && statesOwnership(text)) return label;
    }
  }
  const lines = snapshot.content.split('\n');
  for (const [i, line] of lines.entries())
    for (const [, label, url] of line.matchAll(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g))
      if (
        domainKey(url) === candidateDomain &&
        correctLabel(label) &&
        statesOwnership(lines.slice(Math.max(i - 3, 0), i + 1).join(' '))
      )
        return label.replace(/[▸›→]+\s*$/, '').trim();
  return null;
}

export function archivedTradingName(page, identity, archivedName, domain) {
  const words = (value) =>
    value
      ?.normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || [];
  const archived = words(archivedName);
  const observed = words(identity.website_name || identity.name);
  if (!observed.length || archived[0] !== observed[0]) return null;
  for (const [source_url, data] of page.evidence_by_url || []) {
    if (domainKey(source_url) !== domain) continue;
    const legalPage = /terms|legal|impressum|about|warrant/.test(new URL(source_url).pathname);
    for (const { text, snapshotId } of data.origins) {
      if (!snapshotId) continue;
      const quote = text
        .split('\n')
        .map((line) => line.trim())
        .find((line) => {
          const normalized = ' ' + words(line).join(' ') + ' ';
          if (!normalized.includes(' ' + archived.join(' ') + ' ') || line.length > 450)
            return false;
          return (
            (legalPage &&
              /\b(?:operated|company|conditions|trading|retailer|manufacturer|warranty|terms)\b/i.test(
                line,
              )) ||
            (archived.length === 1 &&
              domain.split('.')[0] === archived[0] &&
              observed.join(' ') === words(line.replace(/^#+\s*/, '')).join(' '))
          );
        });
      if (quote) return { value: archivedName, quote, source_url, snapshot_id: snapshotId };
    }
  }
  return null;
}

export function regionalParentStatement(text, archivedName) {
  const prose = text.replace(/\s+/g, ' ');
  const label = archivedName
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))
    .join('\\s+');
  if (!label) return null;
  const matches = [
    ...prose.matchAll(
      new RegExp(
        '\\b(' +
          label +
          '(?:\\s+Co\\.?)?(?:[\\s,]+(?:Inc\\.?|Incorporated|Corporation|Corp\\.?|LLC))?)\\s+is the (?:direct )?parent company of\\s+' +
          '([\\p{L}\\d’& -]{2,100}?\\s+(?:Limited|Ltd\\.?)),?\\s+a [^.]{0,100}?registered in (?:England and Wales|Scotland|Northern Ireland|the United Kingdom)\\s*\\(Company (?:No\\.?|Number)\\s*:?\\s*([A-Z]{2}\\d{6}|\\d{8})\\)',
        'giu',
      ),
    ),
  ];
  if (matches.length !== 1) return null;
  const [[quote, parent, legal_name, number]] = matches;
  if (subjectName(parent) === subjectName(legal_name)) return null;
  // The regional entity must explicitly operate in the market, even within the same group.
  const nearby = prose.slice(
    matches[0].index + quote.length,
    matches[0].index + quote.length + 750,
  );
  const role = nearby.match(
    /([A-Z][\p{L}\d’& -]{1,100}?\s+(?:Limited|Ltd\.?))\s+is a (?:distributor|supplier|manufacturer|retailer)\s+of\s+[^.]{1,220}?\b(?:in|across|throughout)\s+(?:the\s+)?(?:UK|United Kingdom)\b[^.]*\./u,
  );
  if (
    !role ||
    subjectName(role[1]) !== subjectName(legal_name) ||
    !/\b(?:window (?:shades|blinds|coverings|treatments)|roller blinds|venetian blinds|plantation shutters)\b/i.test(
      role[0],
    )
  )
    return null;
  return { parent, legal_name, number: number.toUpperCase(), quote, operating_quote: role[0] };
}

export function applyRegionalOperator(parsed, regional) {
  const identity = parsed.company_identity;
  if (
    regional &&
    parsed.entity_type !== 'individual' &&
    parsed.eligibility?.status !== 'rejected' &&
    identity.status !== 'identity_conflict' &&
    (!identity.legal_name ||
      [regional.legal_name, regional.parent, regional.archived_name].some(
        (name) => subjectName(name) === subjectName(identity.legal_name),
      ))
  ) {
    const fact = regional.registration.evidence;
    const operating = {
      ...fact,
      field: 'admission_facts',
      value: 'complete_supply',
      quote: regional.operating_quote,
    };
    parsed.company_identity = {
      ...identity,
      website_name: identity.website_name || identity.name,
      name: regional.legal_name,
      legal_name: regional.legal_name,
      status: 'legal_name_self_reported',
      evidence: [...identity.evidence.filter(({ field }) => field !== 'legal_company_name'), fact],
    };
    parsed.company_name = regional.legal_name;
    parsed.actual_country = 'United Kingdom';
    parsed.market_conflict = false;
    const addressCountry = countryFor(parsed.address?.country)?.code;
    if (addressCountry && addressCountry !== 'GB') parsed.address = null;
    parsed.facts = [
      ...parsed.facts.filter(({ field }) => field !== 'legal_company_name'),
      fact,
      operating,
    ];
    if (parsed.eligibility?.code === 'entity_unknown') {
      parsed.entity_type = 'business';
      parsed.admission_facts = [...new Set([...(parsed.admission_facts || []), 'complete_supply'])];
      parsed.eligibility = customerEligibility(parsed);
      if (parsed.eligibility.status === 'eligible' && parsed.product_match === 'matched')
        parsed.reason = null;
    }
  }
}
