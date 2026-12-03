import { contactPurposes } from '../domain/contact-directory.mjs';
import {
  buildContactPresentation,
  emailIdentity,
  phoneIdentity,
  webIdentity,
} from '../domain/contact-presentation.mjs';
import type { ContactOwner, Directory } from '../services/contactDirectory';
import type { Prospect } from '../services/leadLibrary';

type Detail = { url: string; quote?: string; label: string };
export type ContactRow = {
  key: string;
  type: 'email' | 'phone' | 'social' | 'contact';
  value: string;
  href?: string;
  platform?: string;
  purpose?: string;
  identity?: string;
  reason?: string;
  note?: string;
  owner?: ContactOwner;
  sources: Detail[];
};

function link(type: 'email' | 'phone', value: string) {
  const result = type === 'email' ? emailIdentity(value) : phoneIdentity(value);
  return { key: type + ':' + result.key, href: result.href };
}

function socialKey(href: string) {
  const url = new URL(href);
  if (/^(?:www\.)?linkedin\.com$/.test(url.hostname))
    return 'linkedin:' + url.pathname.replace(/\/$/, '').toLowerCase();
  if (url.hostname === 'wa.me') return 'whatsapp:' + url.pathname.replace(/\D/g, '');
  if (/^(?:api\.|www\.)?whatsapp\.com$/.test(url.hostname) && url.searchParams.has('phone'))
    return 'whatsapp:' + url.searchParams.get('phone')!.replace(/\D/g, '');
  return webIdentity(href).key;
}

function addSource(row: ContactRow, url?: string, quote?: string, label = '官网出处') {
  const href = url && webIdentity(url).href;
  if (!href || row.sources.some((item) => item.url === href && item.quote === quote)) return;
  row.sources.push({ url: href, quote, label });
}

export function contactRows(lead: Prospect, directory?: Directory) {
  const presentation = buildContactPresentation(lead);
  const rows = new Map<string, ContactRow>();
  for (const { platform, href } of presentation.social) {
    if (!href) continue;
    const key = socialKey(href);
    rows.set(key, { key, type: 'social', platform, href, value: href, sources: [] });
  }
  for (const { cards } of presentation.responsibilities) {
    for (const card of cards) {
      for (const { field, value } of card.entries) {
        const info = link(field, value);
        const uncertain = card.group === 'unknown' || card.inferred;
        rows.set(info.key, {
          ...info,
          type: field,
          value,
          purpose: card.title ? card.title + (card.inferred ? ' · 推测' : '') : undefined,
          identity: [card.name, card.scope].filter(Boolean).join(' · '),
          reason: uncertain ? (card.inferred ? '仅根据邮箱名称推测用途' : '归属或用途待核实') : '',
          sources: [],
        });
      }
    }
  }
  for (const item of directory?.review?.entries || []) {
    if (item.type !== 'email' && item.type !== 'phone') continue;
    const info = link(item.type, item.value);
    const row: ContactRow = rows.get(info.key) || {
      ...info,
      type: item.type,
      value: item.value,
      sources: [],
    };
    const duty = item.exclusion?.match(/^官网标注为「(.+)」$/)?.[1];
    const general = item.exclusion === '官网通用入口';
    // A generic mailbox name must not mask an explicit website department.
    const explicitDuty = general && row.purpose && !row.reason;
    if (general && !explicitDuty) row.purpose = item.type === 'email' ? '通用咨询' : '通用电话';
    else if (duty) row.purpose = duty;
    else if (item.purpose !== 'unknown') row.purpose = contactPurposes[item.purpose];
    row.reason = duty || explicitDuty ? '' : item.exclusion;
    addSource(row, item.source_url, item.quote, item.live ? '官网出处' : '官网出处（留存）');
    for (const url of item.competing_sources || [])
      if (url !== item.source_url) addSource(row, url, undefined, '其他归属来源');
    rows.set(row.key, row);
  }
  for (const entry of lead.contactEvidence || []) {
    if (entry.kind !== 'email' && entry.kind !== 'phone') continue;
    const row = rows.get(link(entry.kind, entry.value).key);
    if (row && !row.sources.some((source) => source.url === entry.source_url))
      addSource(row, entry.source_url, entry.quote, '采集出处');
  }
  function include(owner: ContactOwner, archived: boolean) {
    const identity = [owner.name, owner.title, owner.department].filter(Boolean).join(' · ');
    const prefix = archived ? 'former:' + rows.size + ':' : '';
    if (!owner.channels.length) {
      const key = prefix + (owner.id || owner.name);
      rows.set(key, {
        key,
        type: 'contact',
        value: identity,
        sources: [],
        reason: archived ? '旧官网记录' : '待补联系方式',
        owner: archived ? undefined : owner,
      });
    }
    for (const channel of owner.channels) {
      const { type, value } = channel;
      const social = type === 'whatsapp' || type === 'linkedin';
      const href =
        type === 'whatsapp' ? 'https://wa.me/' + value.replace(/\D/g, '') : webIdentity(value).href;
      const info = social ? { key: href ? socialKey(href) : value, href } : link(type, value);
      const key = prefix + info.key;
      const row: ContactRow = rows.get(key) || {
        ...info,
        key,
        type: social ? 'social' : type,
        value,
        sources: [],
      };
      if (archived) row.type = 'contact';
      if (social) row.platform = type === 'whatsapp' ? 'WhatsApp' : 'LinkedIn';
      row.identity = identity;
      row.note = channel.note;
      row.owner = archived ? undefined : owner;
      row.reason = archived ? '旧官网记录，需重新核实' : channel.exclusion;
      if (channel.purpose !== 'unknown') row.purpose = contactPurposes[channel.purpose];
      addSource(row, channel.source_url, channel.quote, '渠道归属来源');
      addSource(row, owner.source_url, owner.quote, '任职或职责来源');
      rows.set(key, row);
    }
  }
  for (const owner of directory?.owners || [])
    include(owner, directory?.former_website !== undefined);
  for (const owner of directory?.archived_owners || []) include(owner, true);
  if (lead.contact && !directory?.owners.some((owner) => owner.name === lead.contact))
    rows.set('legacy', {
      key: 'legacy',
      type: 'contact',
      value: lead.contact,
      reason: '原始联系人，渠道归属待核实',
      sources: [],
    });
  return [...rows.values()];
}
