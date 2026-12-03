import { mailboxResponsibility, responsibilityGroups } from './contact-responsibilities.mjs';

const text = (value) => (value === undefined || value === null ? '' : String(value));
const keyText = (value) => text(value).trim().toLowerCase().replace(/\s+/g, ' ');
const control = /[\u0000-\u001f\u007f]/;
const emailPattern =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

export function emailIdentity(value) {
  const address = text(value)
    .trim()
    .replace(/^mailto:/i, '');
  return {
    key: address.toLowerCase(),
    ...(emailPattern.test(address) &&
    !control.test(address) &&
    !/[?]/.test(address) &&
    !/%0[ad]/i.test(address)
      ? { href: 'mailto:' + encodeURIComponent(address).replace(/%40/gi, '@') }
      : {}),
  };
}

export function phoneIdentity(value) {
  const raw = text(value).trim().replace(/^tel:/i, '');
  const extension = raw.match(/(?:;ext=|\bext\.?\s*|\bx\s*)(\d{1,6})\s*$/i);
  const base = (extension ? raw.slice(0, extension.index) : raw).trim();
  const international = base.startsWith('+') || base.startsWith('00');
  let digits = base.replace(/\D/g, '');
  if (international && base.startsWith('00')) digits = digits.slice(2);
  const number = (international ? '+' : '') + digits;
  const suffix = extension ? ';ext=' + extension[1] : '';
  const valid =
    !control.test(raw) &&
    /^[+\d\s().‐‑–—-]+$/.test(base) &&
    !/\+.*\+|\d.*\+/.test(base) &&
    digits.length >= 7 &&
    digits.length <= 15;
  return {
    key: valid ? number + suffix : 'raw:' + keyText(raw),
    ...(valid ? { href: 'tel:' + number + suffix } : {}),
  };
}

export function webIdentity(value) {
  const raw = text(value).trim();
  try {
    if (/[\u0000-\u0020\u007f]/.test(raw)) throw new Error();
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error();
    const path = url.pathname.replace(/\/+$/, '') || '/';
    return { key: url.origin + path + url.search + url.hash, href: url.href };
  } catch {
    return { key: 'raw:' + raw };
  }
}

function currentValues(value, kind) {
  const parts = text(value).split(
    kind === 'email' ? /[\r\n,;，；、]+/ : /\r?\n|[、；,，]|;(?!ext=)/i,
  );
  const values = new Map();
  for (const item of parts) {
    const value = item.trim();
    if (!value) continue;
    const identity = kind === 'email' ? emailIdentity(value) : phoneIdentity(value);
    if (!values.has(identity.key))
      values.set(identity.key, { value, ...(identity.href ? { href: identity.href } : {}) });
  }
  return [...values.values()];
}

function stableId(value) {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  return 'contact-evidence-' + (hash >>> 0).toString(36);
}
const recordKey = (record) =>
  JSON.stringify([record.label, record.value, record.quote, record.source_url]);
const contactLabels = {
  email: '邮箱',
  phone: '电话',
  fax: '传真',
  enquiry_page: '官网咨询入口',
  form: '业务联系表单',
};

// Presentation only: saved contact strings remain untouched for edit/version checks.
export function buildContactPresentation(lead = {}) {
  lead ??= {};
  const groups = new Map();
  const rolesByValue = new Map();
  const addEvidence = (key, label, value, record) => {
    let group = groups.get(key);
    if (!group) {
      group = { id: stableId(key), label, value, records: [] };
      groups.set(key, group);
    }
    if (!group.records.some((saved) => recordKey(saved) === recordKey(record)))
      group.records.push({ ...record });
  };
  for (const entry of Array.isArray(lead.contactEvidence) ? lead.contactEvidence : []) {
    if (!entry || typeof entry !== 'object') continue;
    const kind = text(entry.kind).trim();
    const value = text(entry.value ?? entry.url);
    const quote = text(entry.quote);
    const source_url = text(entry.source_url);
    if (!value && !quote && !source_url) continue;
    const label = Object.hasOwn(contactLabels, kind) ? contactLabels[kind] : '其他联系线索';
    const identity =
      kind === 'email'
        ? emailIdentity(value)
        : kind === 'phone'
          ? phoneIdentity(entry.normalized || value)
          : kind === 'form'
            ? webIdentity(value)
            : { key: keyText(value) };
    const emptyKey = !value.trim() ? JSON.stringify([quote, source_url]) : identity.key;
    if (['email', 'phone'].includes(kind) && Array.isArray(entry.responsibilities)) {
      const key = kind + ':' + identity.key;
      const roles = entry.responsibilities.filter(
        (role) =>
          role && Object.hasOwn(responsibilityGroups, role.group) && typeof role.title === 'string',
      );
      rolesByValue.set(key, [...(rolesByValue.get(key) || []), ...roles]);
    }
    addEvidence(JSON.stringify(['contact', kind, emptyKey]), label, value.trim(), {
      label,
      value,
      quote,
      source_url,
    });
  }

  const socials = new Map();
  for (const entry of Array.isArray(lead.social) ? lead.social : []) {
    if (!entry || typeof entry !== 'object') continue;
    const platform = text(entry.platform).trim() || '社交账号';
    const url = text(entry.url).trim();
    const identity = webIdentity(url);
    const key = JSON.stringify([keyText(platform), identity.key]);
    let social = socials.get(key);
    if (!social) {
      social = { platform, url, ...(identity.href ? { href: identity.href } : {}), records: [] };
      socials.set(key, social);
    }
    const label = platform === '社交账号' ? platform : platform + ' 社交账号';
    const record = {
      label,
      value: text(entry.url),
      quote: text(entry.quote),
      source_url: text(entry.source_url),
    };
    if (!social.records.some((saved) => recordKey(saved) === recordKey(record)))
      social.records.push(record);
    addEvidence(JSON.stringify(['social', key]), label, url, record);
  }

  for (const entry of Array.isArray(lead.locationEvidence) ? lead.locationEvidence : []) {
    if (!entry || typeof entry !== 'object') continue;
    const value =
      text(entry.name).trim() ||
      [entry.street, entry.city, entry.region].map(text).filter(Boolean).join(', ');
    const label = entry.street || entry.city || entry.region ? '企业地址' : '服务地区';
    const quote = text(entry.quote),
      source_url = text(entry.source_url);
    if (!value && !quote && !source_url) continue;
    const identity = value ? keyText(value) : JSON.stringify([quote, source_url]);
    addEvidence(JSON.stringify(['location', label, identity]), label, value, {
      label,
      value,
      quote,
      source_url,
    });
  }

  const emails = currentValues(lead.email, 'email');
  const phones = currentValues(lead.phone, 'phone');
  const responsibilityCards = new Map();
  for (const [field, values, identify] of [
    ['email', emails, emailIdentity],
    ['phone', phones, phoneIdentity],
  ]) {
    values.forEach((entry, index) => {
      const key = field + ':' + identify(entry.value).key;
      const candidates = rolesByValue.get(key) || [];
      const names = new Set(candidates.map((role) => keyText(role.name)).filter(Boolean));
      const conflict = names.size > 1 || new Set(candidates.map((role) => role.group)).size > 1;
      const named = candidates.find(({ name }) => name);
      const shared = candidates[0] && {
        ...candidates[0],
        title: [...new Set(candidates.map(({ title }) => title))].join('／'),
        original_title: [
          ...new Set(candidates.map(({ original_title }) => original_title).filter(Boolean)),
        ].join(' / '),
      };
      const responsibility = conflict
        ? { group: 'unknown', title: '官网标注待核实' }
        : named ||
          shared ||
          (field === 'email' && entry.href && mailboxResponsibility(entry.value)) || {
            group: 'unknown',
            title: '',
          };
      const cardKey =
        responsibility.inferred || responsibility.group === 'unknown'
          ? key
          : JSON.stringify([
              responsibility.group,
              responsibility.title,
              responsibility.name,
              responsibility.scope,
            ]);
      if (!responsibilityCards.has(cardKey))
        responsibilityCards.set(cardKey, { id: cardKey, ...responsibility, entries: [] });
      responsibilityCards.get(cardKey).entries.push({ ...entry, field, index });
    });
  }
  const responsibilities = Object.entries(responsibilityGroups).flatMap(([group, label]) => {
    const cards = [...responsibilityCards.values()]
      .filter((card) => card.group === group)
      .sort((a, b) => Number(Boolean(b.name)) - Number(Boolean(a.name)));
    return cards.length ? [{ group, label, cards }] : [];
  });
  return {
    emails,
    phones,
    responsibilities,
    social: [...socials.values()],
    evidenceGroups: [...groups.values()],
  };
}
