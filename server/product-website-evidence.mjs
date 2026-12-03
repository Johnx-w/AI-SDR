import { parseDocument, DomUtils } from 'htmlparser2';
import { translatedProduct } from '../src/domain/website-evidence.mjs';
import { domainKey } from './website-identity.mjs';

const productFields = new Set([
  'products',
  'core_product',
  'secondary_product',
  'manufactured_products',
]);
const serviceFields = new Set([
  ...productFields,
  'custom_made',
  'installation_only',
  'current_supply_process',
]);
const clean = (value) =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ');
const normalize = (value) => clean(value).normalize('NFKC').toLowerCase();
const tokens = (value) =>
  normalize(value)
    .replace(/®|™/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const joinChinese = (values) =>
  values.length < 2 || values.some((value) => /和|与/.test(value))
    ? values.join('、')
    : values.slice(0, -1).join('、') + '和' + values.at(-1);

function publicLink(value, base) {
  try {
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

function productPattern(value) {
  const name = tokens(value);
  if (!name) return null;
  if (/^zipscreen (?:outdoor )?blinds?$/.test(name))
    return /\bZipscreen®?\s+(?:outdoor\s+)?blinds?®?\b/i;
  if (/^custom made curtains?$/.test(name))
    return /\b(?:made[- ]to[- ]measure|custom[- ]made)\s+curtains?\b/i;
  const words = name.split(' ');
  const last = words.at(-1);
  if (/^(?:blinds?|shades?|curtains?|awnings?|shutters?)$/.test(last))
    words[words.length - 1] = last.replace(/s$/, '') + 's?';
  return new RegExp(
    '(?<![\\p{L}\\p{N}])' + words.join('[®™\\s&/-]+') + '[®™]?(?![\\p{L}\\p{N}])',
    'iu',
  );
}

function slideshowPictures(doc) {
  const sections = DomUtils.findAll(
    (node) => node.attribs['data-settings']?.includes('background_slideshow_gallery'),
    doc.children,
  );
  return sections.flatMap((section) => {
    let gallery;
    try {
      gallery = JSON.parse(section.attribs['data-settings']).background_slideshow_gallery;
    } catch {
      return [];
    }
    if (!Array.isArray(gallery) || !gallery.length) return [];
    const lists = DomUtils.findAll(
      (node) => node.attribs.class?.split(/\s+/).includes('swiper-wrapper'),
      section.children,
    ).map((wrapper) =>
      DomUtils.findAll((node) => node.name === 'a', wrapper.children).map(
        (link) => link.attribs.href,
      ),
    );
    // Desktop and mobile sliders can differ. Only use a complete, unambiguous mapping.
    const [links] = lists;
    if (
      !links ||
      links.length !== gallery.length ||
      new Set(links).size !== links.length ||
      lists.some(
        (list) => list.length !== links.length || list.some((url, i) => !url || url !== links[i]),
      )
    )
      return [];
    return gallery.map((image, i) => ({ src: image?.url, target: links[i] }));
  });
}

function pageContent(content) {
  const doc = parseDocument(content);
  const headings = DomUtils.findAll(({ name }) => /^h[1-6]$/.test(name), doc.children)
    .map((node) => clean(DomUtils.textContent(node)))
    .filter(Boolean);
  const pictures = DomUtils.findAll(({ name }) => name === 'img', doc.children).map(
    ({ attribs }) => ({
      name: attribs.alt || attribs.title || '',
      src: attribs['data-lazyload'] || attribs['data-src'] || attribs.src,
    }),
  );
  return { headings, pictures: pictures.concat(slideshowPictures(doc)) };
}

function imageFor(product, page, excluded, pageProducts) {
  const signature = tokens(product.name);
  const brand = /^(?:zipscreen|ziptrak)\b/.exec(signature)?.[0];
  const choices = (page?.pictures || []).flatMap(({ name, src, target }) => {
    const url = src && publicLink(src, product.url);
    if (!url || excluded.has(url)) return [];
    const filename = new URL(url).pathname.split('/').pop();
    if (/(?:logo|dummy|placeholder|spinner|icon|payment|loading|\.svg$)/i.test(filename)) return [];
    const alt = tokens(name);
    const file = tokens(filename);
    if (/(?:^| )(?:handle|crank|gear|motor|control|battery|swatch)(?: |$)/.test(file)) return [];
    if (!signature) return [];
    if (alt !== signature && pageProducts.has(alt)) return [];
    if (target) {
      const link = publicLink(target, product.url);
      if (!link || domainKey(link) !== domainKey(product.url)) return [];
      const slug = tokens(new URL(link).pathname.split('/').filter(Boolean).at(-1));
      const exteriorDoor =
        slug === 'exterior doors' && signature === 'doors with modern decorative panels';
      if (slug !== signature && !exteriorDoor) return [];
      return [
        { url, caption: exteriorDoor ? '外门' : product.label, sourceUrl: product.url, score: 1 },
      ];
    }
    const score =
      alt === signature
        ? 3
        : alt.startsWith(signature + ' ') || file.startsWith(signature + ' ')
          ? 2
          : brand &&
              (!alt || alt.includes(brand)) &&
              new RegExp('(?:^| )' + brand + '(?: |$)').test(file)
            ? 1
            : 0;
    return score ? [{ url, caption: product.label, sourceUrl: product.url, score }] : [];
  });
  return choices.sort((a, b) => b.score - a.score)[0];
}

function specificServices(quote, pattern) {
  const found = [];
  for (const sentence of clean(quote).split(/(?<=[.!?;])\s+|\s+(?:while|whereas|but)\s+/i)) {
    if (
      !pattern?.test(sentence) ||
      /\b(?:do not|don't|does not|not included|you can|just came|thanks to)\b/i.test(sentence)
    )
      continue;
    const services = [
      [
        /\b(?:made[- ]to[- ]measure|custom[- ]made|built to your measurements|made to your measurements)\b/i,
        '按尺寸定制',
      ],
      [
        /\b(?:we\s+(?:(?:will|also)\s+)?(?:measure|(?:offer|provide)[^.!?]{0,40}\b(?:measuring|measurements?))|free (?:on[- ]site )?measur(?:e|ement|ing))\b/i,
        '量尺',
      ],
      [
        /\b(?:we\s+(?:also\s+)?(?:supply and |measure and |will )?install|we\s+(?:offer|provide)[^.!?]{0,40}installation|professional installation (?:for|of))\b/i,
        '安装',
      ],
    ].flatMap(([term, label]) => (term.test(sentence) ? [label] : []));
    if (services.length) {
      const nounPhrase = sentence.match(pattern)?.[0];
      found.push({
        services,
        quote:
          /^(?:made[- ]to[- ]measure|custom[- ]made)\b/i.test(nounPhrase || '') &&
          services.length === 1 &&
          services[0] === '按尺寸定制'
            ? nounPhrase
            : sentence,
      });
    }
  }
  return found;
}

export function buildProductWebsiteEvidence(lead, snapshots = []) {
  const domain = domainKey(lead.website);
  if (!domain) return [];
  const fromWebsite = (url) => url && domainKey(url) === domain;
  const facts = (lead.facts || []).flatMap((fact) => {
    const field = fact?.field || fact?.kind;
    const url = publicLink(fact?.source_url);
    const quote = typeof fact?.quote === 'string' ? fact.quote.trim() : '';
    if (!serviceFields.has(field) || !fromWebsite(url) || !quote) return [];
    return [{ field, url, value: fact.value, quote }];
  });
  const explicitPages = new Set(facts.map(({ url }) => url));
  const pages = new Map();
  for (const snapshot of snapshots) {
    const url = publicLink(snapshot.url);
    if (!fromWebsite(url) || !snapshot.content || pages.has(url)) continue;
    if (
      explicitPages.has(url) ||
      /^\/(?:$|(?:products?|collections?|services)(?:\/|$))/.test(new URL(url).pathname)
    )
      pages.set(url, pageContent(snapshot.content));
  }
  const products = new Map();
  function register(name, url, quote) {
    name = clean(name);
    const label = translatedProduct(name);
    const pattern = productPattern(name);
    if (
      !pattern ||
      name.length > 95 ||
      !quote ||
      /\b(?:we (?:do not|don't|don’t|no longer)|not (?:available|offered)|discontinued)\b/i.test(
        quote,
      )
    )
      return;
    const excerpt =
      quote.match(pattern)?.[0] ||
      pages.get(url)?.headings.find((heading) => normalize(heading) === normalize(name));
    if (!excerpt) return;
    const key = JSON.stringify([url, normalize(label)]);
    if (!products.has(key)) products.set(key, { name, label, url, excerpt, pattern });
  }
  for (const fact of facts.filter(({ field }) => productFields.has(field))) {
    for (const name of Array.isArray(fact.value) ? fact.value : [fact.value]) {
      if (typeof name === 'string') register(name, fact.url, fact.quote);
    }
  }
  if (!products.size) {
    for (const [url, page] of pages) {
      if (!/^\/(?:$|(?:products?|collections?|services)(?:\/|$))/.test(new URL(url).pathname))
        continue;
      for (const heading of page.headings)
        if (translatedProduct(heading) !== heading) register(heading, url, heading);
    }
  }
  const byPage = new Map();
  for (const product of products.values()) {
    const supports = facts
      .filter(({ url }) => url === product.url)
      .flatMap(({ quote }) => specificServices(quote, product.pattern));
    const entries = byPage.get(product.url) || [];
    entries.push({ ...product, supports });
    byPage.set(product.url, entries);
  }
  const cards = [];
  for (const [sourceUrl, entries] of byPage) {
    const pageProducts = new Set(entries.map(({ name }) => tokens(name)));
    const catalog = entries.filter(({ supports }) => !supports.length);
    const services = entries.filter(({ supports }) => supports.length).map((entry) => [entry]);
    const groups = [];
    for (let i = 0; i < catalog.length; i += 2) groups.push(catalog.slice(i, i + 2));
    for (const group of [...groups, ...services]) {
      const usedImages = new Set();
      const images = [];
      const cardProducts = group.map((product) => {
        const image = imageFor(product, pages.get(sourceUrl), usedImages, pageProducts);
        if (image) {
          usedImages.add(image.url);
          images.push({ url: image.url, caption: image.caption, sourceUrl: image.sourceUrl });
        }
        return {
          name: product.label,
          services: [...new Set(product.supports.flatMap(({ services }) => services))],
          ...(image ? { imageUrl: image.url } : {}),
        };
      });
      const serviceNames = cardProducts[0].services;
      const evidence = [
        ...new Set(
          group.flatMap(({ excerpt, supports }) => [
            excerpt,
            ...supports.map(({ quote }) => quote),
          ]),
        ),
      ].filter((quote, _, all) => !all.some((other) => other !== quote && other.includes(quote)));
      cards.push({
        sourceUrl,
        summary:
          '官网列出' +
          joinChinese(group.map(({ label }) => label)) +
          (serviceNames.length ? '，并注明可提供' + joinChinese(serviceNames) : '') +
          '。',
        quotes: evidence,
        images,
        products: cardProducts,
      });
    }
  }
  return cards;
}
