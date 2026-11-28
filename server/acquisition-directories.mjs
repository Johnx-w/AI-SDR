import { readFileSync, statSync } from 'node:fs';
import { websiteUrl } from './branding.mjs';
import { acquisitionCountryNames } from '../src/domain/country-catalog.ts';
import { isAllProductScope, productTerms } from '../src/domain/acquisition-products.mjs';

export function approvedDirectories(path) {
  if (!path) return [];
  try {
    if (statSync(path).size > 4 * 1024 * 1024) throw new Error();
    const { sources } = JSON.parse(readFileSync(path, 'utf8'));
    return sources.filter(
      (s) =>
        s?.enabled === true &&
        s.permission === 'approved' &&
        typeof s.permission_reference === 'string' &&
        s.permission_reference.trim() &&
        typeof s.id === 'string' &&
        /^[a-z0-9-]{1,60}$/.test(s.id) &&
        acquisitionCountryNames.includes(s.country) &&
        Array.isArray(s.products) &&
        Array.isArray(s.roles) &&
        Number.isSafeInteger(s.budget) &&
        s.budget > 0,
    );
  } catch {
    console.warn('行业名录配置不可读取，本轮使用关键词');
    return [];
  }
}

export function nextDirectory(sources, input, country, searches) {
  const terms = isAllProductScope(input)
    ? null
    : productTerms(input).map((term) => term.toLowerCase());
  return sources.find(
    (source) =>
      source.country === country &&
      (!terms ||
        source.products.some(
          (product) => typeof product === 'string' && terms.includes(product.toLowerCase()),
        )) &&
      !searches.some((m) => m.directory_id === source.id && m.country === country),
  )?.id;
}

export function readDirectory(sources, search) {
  const source = sources.find((s) => s.id === search.directory_id && s.country === search.country);
  if (!Array.isArray(source?.entries)) throw new Error('名录样本不可用，继续关键词搜索');
  const candidates = [],
    review_candidates = [];
  for (const entry of source.entries.slice(0, Math.min(200, source.budget))) {
    if (
      !entry ||
      !source.roles.includes(entry.role) ||
      typeof entry.name !== 'string' ||
      !entry.name.trim()
    )
      continue;
    const name = entry.name.trim().slice(0, 180);
    const url = websiteUrl(entry.website);
    if (!url)
      review_candidates.push({
        name,
        directory_id: source.id,
        reason: '名录候选缺少独立官网',
        review_kind: 'missing_evidence',
      });
    else
      candidates.push({
        source_url: url.href,
        source_title: name,
        directory_name: name,
        directory_id: source.id,
      });
  }
  return { candidates, review_candidates };
}
