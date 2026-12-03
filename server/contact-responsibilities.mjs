import { parseDocument } from 'htmlparser2';
import { normalizePhone } from './phone-format.mjs';

const roles = [
  [
    'procurement',
    '采购',
    /^(?:(?:head|director|manager) of )?(?:procurement|purchasing|buying|sourcing)(?: (?:department|team|office|manager|director|officer|lead|head))?$|^采[购購](?:部|部[门門]|经理|經理|总监|總監|负责人|負責人)?$/i,
  ],
  [
    'procurement',
    '供应商合作',
    /^(?:supplier (?:partnerships?|relations|onboarding|management)|vendor (?:partnerships?|relations|onboarding|management))(?: (?:department|team|manager|director|head))?$|^供应商(?:合作|管理|对接)(?:部|团队|负责人)?$/i,
  ],
  [
    'procurement',
    '供应链',
    /^(?:(?:head|director|manager) of )?supply chain(?: (?:department|team|manager|director|lead|head))?$|^供应链(?:部|负责人|经理|总监)?$/i,
  ],
  [
    'product',
    '产品与品类',
    /^(?:(?:head|director|manager) of (?:product|category)|(?:product|category) (?:manager|director|lead|head|owner))$|^(?:产品|品类)(?:负责人|经理|总监)$/i,
  ],
  [
    'management',
    '管理层',
    /^(?:ceo|coo|managing director|general manager|chief executive officer|founder|co-founder|owner|president|董事[长長]|[总總][经經]理|老板|創辦人|创办人|prezes zarządu|geschäftsführer(?:in)?)$/i,
  ],
  ['management', '董事会秘书处', /^(?:board secretariat|board office|董事会秘书处)$/i],
  [
    'marketing',
    '市场与品牌',
    /^(?:(?:head|director|manager) of )?(?:marketing|brand|communications|public relations)(?: (?:department|team|office|manager|director|lead|head))?$|^(?:[市巿][场場]|品牌|[营營][销銷])(?:部|部[门門]|经理|經理|总监|總監|负责人|負責人)$/i,
  ],
  [
    'sales',
    '区域销售经理',
    /^(?:regional|territory|area) sales (?:manager|director|representative)$/i,
  ],
  ['sales', '出口经理', /^export(?: sales)? manager$/i],
  [
    'sales',
    '出口业务',
    /^(?:(?:head|director|manager) of )?export(?: sales)?(?: (?:department|team|office|manager|director|lead|head))?$/i,
  ],
  ['sales', '销售部', /^sales department$|^销售部$/i],
  [
    'sales',
    '销售',
    /^(?:(?:head|director|manager) of )?(?:sales|business development)(?: (?:department|team|office|manager|director|advisor|representative|lead|head))?$|^销售(?:部|团队|经理|总监)?$/i,
  ],
  [
    'support',
    '客服与售后',
    /^(?:customer (?:service|support|care)|technical support|after[- ]sales(?: service)?|warranty|客服|售后)(?: (?:team|department|manager))?$/i,
  ],
  ['operations', '货运部', /^forwarding department$/i],
  [
    'operations',
    '物流与运营',
    /^(?:logistics|dispatch|shipping|forwarding|operations)(?: (?:department|team|office|manager|director))?$|^物流(?:部|团队)?$/i,
  ],
  [
    'showroom',
    '门店与展厅',
    /^(?:(?:our )?(?:[\p{L}\d-]+ ){0,3}(?:showrooms?|stores?|branches)|门店|展厅)(?: (?:manager|team|office))?$/iu,
  ],
  [
    'general',
    '公司通用联系',
    /^(?:head office|main office|general enquiries|general inquiries|reception|总部|总机)$/i,
  ],
];
const hiddenTags = new Set(['script', 'style', 'svg', 'template', 'noscript']);
const marker = /^h[1-6]$|^(?:strong|b|p|dt|th|label)$/;
const heading = /^h[1-6]$/;
const personalTitle =
  /\b(?:manager|director|officer|lead|representative|founder|owner|president|ceo|coo|head|advisor|prezes zarządu|geschäftsführer(?:in)?)\b|[经經]理|[总總][监監]|[负負][责責]人|董事[长長]|老板|[创創][办辦]人/i;
const personName = /^(?:[\p{Lu}][\p{L}'’.-]+\s+){1,4}[\p{Lu}][\p{L}'’.-]+$/u;
const isPersonName = (line) =>
  (personName.test(line) || /^\p{Script=Han}{2,4}$/u.test(line)) &&
  !/\b(?:ltd|llc|inc|corporation|company|department|team|office|group|showroom)\b/i.test(line);
const scopeName = /^(?:(?:Region|Territory|Zone) [\p{L}\d -]{1,27}|[A-Z]{3,24})$/iu;
const emailInText = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const phoneInText =
  /\b(?:phone|telephone|direct line|tel|mobile)\s*[:：]\s*(\+?[\d(][\d ().-]{5,25}\d)/gi;
const clean = (s) =>
  String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
const businessHeading = /^(?:[\p{L}\d.-]+ ){1,4}(?:blinds|curtains|awnings)$/iu;
const hidden = (node) =>
  hiddenTags.has(node.name) ||
  Object.hasOwn(node.attribs || {}, 'hidden') ||
  /display\s*:\s*none|visibility\s*:\s*hidden/i.test(node.attribs?.style || '');

function* descendants(node) {
  const pending = [...(node.children || [])].reverse();
  while (pending.length) {
    const child = pending.pop();
    if (hidden(child)) continue;
    yield child;
    for (let i = (child.children?.length || 0) - 1; i >= 0; i--) pending.push(child.children[i]);
  }
}

function lines(node) {
  let output = '';
  for (const part of descendants(node)) {
    if (part.name === 'br') output += '\n';
    if (part.type === 'text') output += part.data;
    if (output.length > 1300) break;
  }
  return output.split('\n').map(clean).filter(Boolean);
}

function contextFor(start, cache) {
  let best = null;
  for (let block = start, depth = 0; block?.name && depth < 8; block = block.parent, depth++) {
    if (['body', 'main', 'nav', 'footer', 'header', 'html'].includes(block.name)) break;
    if (cache.has(block)) {
      const known = cache.get(block);
      if (known) {
        if (best && best.group !== known.group) break;
        if (known.name) return known;
        best ||= known;
      }
      continue;
    }
    let elements = [...descendants(block)].filter((node) => node.name);
    let headers = elements.filter((node) => heading.test(node.name));
    const segmented = headers.length > 1;
    if (segmented) {
      // Only use a preceding heading within the same sequence of heading/content widgets.
      const sectioned =
        headers.every((node) => node.parent === block) ||
        /(?:^|\s)elementor-widget-wrap(?:\s|$)/.test(block.attribs?.class || '');
      if (!sectioned) break;
      const position = elements.indexOf(start);
      const before = headers.findLast((node) => elements.indexOf(node) < position);
      if (!before) break;
      const after = headers.find((node) => elements.indexOf(node) > position);
      elements = elements.slice(
        elements.indexOf(before),
        after ? elements.indexOf(after) : undefined,
      );
      headers = [before];
    } else if (lines(block).join(' ').length > 950) break;
    const candidates = elements
      .filter((node) => marker.test(node.name) || node.attribs?.itemprop === 'jobTitle')
      .flatMap(lines);
    const titles = [...new Set(candidates)].flatMap((title) => {
      const match = roles.find(([, , pattern]) => pattern.test(title));
      return match ? [{ group: match[0], title: match[1], original: title }] : [];
    });
    if (!titles.length) {
      const unit = headers.flatMap(lines).find((title) => businessHeading.test(title));
      if (unit) {
        const result = { group: 'sales', title: '窗饰业务联系', original_title: unit, scope: unit };
        if (!segmented) cache.set(block, result);
        return best || result;
      }
      if (
        ['li', 'tr', 'article'].includes(block.name) ||
        /(?:^|\s)contact-card(?:\s|$)/.test(block.attribs?.class || '')
      )
        break;
      if (!segmented) cache.set(block, null);
      continue;
    }
    if (
      titles.some((role) => role.group !== titles[0].group) ||
      (best && best.group !== titles[0].group)
    )
      break;
    const role = titles.find(({ original }) => personalTitle.test(original)) || titles[0];
    const headingLines = headers.flatMap(lines);
    const explicitName = elements.find((node) => node.attribs?.itemprop === 'name');
    const name =
      role.group !== 'general' &&
      personalTitle.test(role.original) &&
      [...(explicitName ? lines(explicitName) : []), ...headingLines].find(
        (line) => isPersonName(line) && !roles.some(([, , pattern]) => pattern.test(line)),
      );
    const scope = headingLines.find(
      (line) => /^Region|^Territory|^Zone/i.test(line) && scopeName.test(line),
    );
    const result = {
      group: role.group,
      title: role.title,
      original_title: role.original,
      ...(name ? { name } : {}),
      ...(scope ? { scope } : {}),
    };
    if (!segmented) cache.set(block, result);
    if (result.name) return result;
    best ||= result;
  }
  return best;
}

function protectedEmail(hex) {
  if (!/^(?:[\da-f]{2}){3,160}$/i.test(hex || '')) return '';
  const key = Number.parseInt(hex.slice(0, 2), 16);
  return hex
    .slice(2)
    .match(/../g)
    .map((pair) => String.fromCharCode(Number.parseInt(pair, 16) ^ key))
    .join('');
}

function contactKey(kind, value, country) {
  if (kind === 'email') return 'email:' + String(value || '').toLowerCase();
  const phone = normalizePhone(value, country);
  return phone ? 'phone:' + phone.normalized : '';
}

export function assignContactResponsibilities(contacts, pages, country = '') {
  const index = new Map();
  const wanted = new Set(
    contacts
      .filter(({ kind }) => ['email', 'phone'].includes(kind))
      .map(({ kind, value }) => contactKey(kind, value, country))
      .filter(Boolean),
  );
  if (!wanted.size) return contacts;
  for (const { url, content } of pages) {
    const cache = new Map();
    for (const node of descendants(parseDocument(content || ''))) {
      const href = node.name === 'a' ? node.attribs.href || '' : '';
      const encoded =
        node.attribs?.['data-cfemail'] ||
        /\/cdn-cgi\/l\/email-protection#([a-f\d]+)/i.exec(href)?.[1];
      const candidate =
        /^(?:tel|callto):/i.test(href) && !/^fax/i.test(lines(node).join(' '))
          ? contactKey(
              'phone',
              normalizePhone(lines(node).join(' '), country)?.value || href,
              country,
            )
          : encoded || /^mailto:/i.test(href)
            ? contactKey(
                'email',
                protectedEmail(encoded) || href.replace(/^mailto:/i, '').split('?')[0],
                country,
              )
            : '';
      const keys =
        node.type === 'text'
          ? [
              ...(node.data.match(emailInText) || []).map((value) =>
                contactKey('email', value, country),
              ),
              ...[...node.data.matchAll(phoneInText)].map(([, value]) =>
                contactKey('phone', value, country),
              ),
            ].filter((key) => wanted.has(key))
          : wanted.has(candidate)
            ? [candidate]
            : [];
      if (!keys.length) continue;
      const context = contextFor(node.type === 'text' ? node.parent : node, cache);
      if (!context) continue;
      const identity = JSON.stringify([context.group, context.title, context.name, context.scope]);
      for (const key of keys) {
        const matches = index.get(key) || new Map();
        if (!matches.has(identity)) matches.set(identity, { ...context, source_url: url });
        index.set(key, matches);
      }
    }
  }
  return contacts.map((contact) => {
    if (!['email', 'phone'].includes(contact.kind)) return contact;
    const matches = index.get(contactKey(contact.kind, contact.value, country));
    return matches?.size ? { ...contact, responsibilities: [...matches.values()] } : contact;
  });
}
