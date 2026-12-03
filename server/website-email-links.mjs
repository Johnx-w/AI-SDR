import { DomUtils, parseDocument } from 'htmlparser2';

export function protectedEmail(hex) {
  if (!/^(?:[\da-f]{2}){3,160}$/i.test(hex || '')) return '';
  const key = Number.parseInt(hex.slice(0, 2), 16);
  return hex
    .slice(2)
    .match(/../g)
    .map((pair) => String.fromCharCode(Number.parseInt(pair, 16) ^ key))
    .join('');
}

const companyKey = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const address = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
function companyBlock(link, company) {
  for (let block = link.parent; block; block = block.parent) {
    if (!['li', 'article', 'section', 'address'].includes(block.name)) continue;
    const headings = DomUtils.findAll((node) => /^h[1-6]$/.test(node.name), block.children);
    return headings.length === 1 && companyKey(DomUtils.textContent(headings[0])) === company;
  }
  return false;
}

// A single published address and its click target are one observation, not two contacts.
export function websiteEmailChecks(pages = [], name = '') {
  const company = companyKey(name);
  const published = new Set();
  const targets = new Set();
  const checks = new Map();
  for (const { content, url } of pages) {
    if (!/mailto:|email-protection#/i.test(content)) continue;
    const doc = parseDocument(content);
    for (const a of DomUtils.findAll((node) => node.name === 'a', doc.children)) {
      const href = a.attribs.href || '';
      const encoded = href.match(/\/email-protection#([a-f\d]+)/i)?.[1];
      if (!encoded && !/^mailto:/i.test(href)) continue;
      let target;
      try {
        target = decodeURIComponent(encoded ? protectedEmail(encoded) : href.slice(7).split('?')[0])
          .trim()
          .toLowerCase();
      } catch {
        continue;
      }
      if (!address.test(target)) continue;
      const span =
        encoded && DomUtils.findOne((node) => !!node.attribs['data-cfemail'], a.children);
      const value = (protectedEmail(span?.attribs['data-cfemail']) || DomUtils.textContent(a))
        .trim()
        .toLowerCase();
      if (!address.test(value)) {
        published.add(target);
        continue;
      }
      published.add(value);
      if (value !== target) {
        targets.add(target);
        checks.set(value, { value, url, status: 'mismatch' });
      } else if (
        company &&
        /^(info|contact|office|hello)@/.test(value) &&
        !checks.has(value) &&
        companyBlock(a, company)
      ) {
        checks.set(value, { value, url, status: 'company' });
      }
    }
  }
  // An address may also be independently printed elsewhere, including on a different page.
  if (targets.size) {
    for (const { content } of pages) {
      const text = content.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<[^>]*>/gi, ' ');
      for (const match of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi))
        published.add(match[0].toLowerCase());
    }
  }
  for (const value of targets)
    if (!published.has(value)) checks.set(value, { value, status: 'link_only' });
  return [...checks.values()];
}
