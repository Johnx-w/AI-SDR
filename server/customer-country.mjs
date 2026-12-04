import { countryFor } from '../src/domain/country-catalog.ts';
import { domainKey } from './website-identity.mjs';

export const countryCode = (value) =>
  typeof value === 'string' ? countryFor(value)?.code || '' : '';

// These extensions are commonly used by companies outside the registered territory.
const genericExtensions = new Set([
  'ai',
  'cc',
  'co',
  'fm',
  'gg',
  'io',
  'ly',
  'me',
  'to',
  'tv',
  'ws',
]);

export function customerCountry(lead) {
  const addressCountry = String(lead.address || '')
    .split(/[,，]/)
    .at(-1)
    .trim();
  const evidence = new Set(
    [
      lead.market,
      // A free-text subdivision abbreviation such as CA is not a country code.
      /^[a-z]{2,3}$/i.test(addressCountry) ? '' : addressCountry,
      ...(Array.isArray(lead.locationEvidence) ? lead.locationEvidence : [])
        .filter((address) => address?.street)
        .map((address) => address.country),
      ...(Array.isArray(lead.facts) ? lead.facts : [])
        .filter((fact) => fact?.field === 'actual_country')
        .map((fact) => fact.value),
    ]
      .map(countryCode)
      .filter(Boolean),
  );
  if (evidence.size) return evidence.size === 1 ? [...evidence][0] : '';

  const host = domainKey(lead.website);
  const extension = host.split('.').at(-1);
  if (!/^[a-z]{2}$/.test(extension)) return '';
  const labels = host.split('.');
  if (
    genericExtensions.has(extension) &&
    !(labels.length > 2 && ['com', 'net', 'org'].includes(labels.at(-2)))
  )
    return '';
  return countryCode(extension);
}
