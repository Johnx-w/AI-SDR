import { useState } from 'react';
import { ArrowUpRight, ChevronDown, Mail, Pencil, Phone, Plus, UserRound } from 'lucide-react';
import { buildContactPresentation } from '../domain/contact-presentation.mjs';
import './ContactPanel.css';

interface Contact {
  kind: string;
  value: string;
  normalized?: string;
  quote: string;
  source_url: string;
  method?: string;
}
interface ContactLead {
  id: string;
  name: string;
  contact: string;
  email: string;
  phone: string;
  website: string;
  contactEvidence: Contact[];
  address?: string;
  serviceAreas?: string;
  social?: { platform: string; url: string; quote: string; source_url: string }[];
  locationEvidence?: {
    name?: string;
    street?: string;
    city?: string;
    region?: string;
    quote: string;
    source_url: string;
  }[];
}
const webUrl = (s: string) => {
  try {
    const u = new URL(s);
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
};
type ContactValues = Pick<ContactLead, 'contact' | 'email' | 'phone'>;
type Field = keyof ContactValues;
type Entry = { value: string; href?: string };
type Edit = {
  field: Field;
  index: number;
  original: string[];
  text: string;
  expected: ContactValues;
};
const labels = { email: '邮箱', phone: '电话', contact: '联系人' };
const icons = { email: Mail, phone: Phone, contact: UserRound };
const previewCount = 3;
function accountLabel(href: string) {
  const url = new URL(href);
  return (
    url.searchParams.get('phone') ||
    url.searchParams.get('id') ||
    url.pathname.split('/').filter(Boolean).pop() ||
    url.hostname
  );
}

export function ContactPanel({
  lead,
  onSaved,
}: {
  lead: ContactLead;
  onSaved?: (saved: ContactValues & { fields: Record<string, string> }) => void;
}) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [expanded, setExpanded] = useState({ email: false, phone: false, contact: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const presentation = buildContactPresentation(lead);
  const channels: Record<Field, Entry[]> = {
    email: presentation.emails,
    phone: presentation.phones,
    contact: lead.contact ? [{ value: lead.contact }] : [],
  };
  function start(field: Field, index: number) {
    const original = channels[field].map((item) => item.value);
    setEdit({
      field,
      index,
      original,
      text: original[index] || '',
      expected: {
        email: lead.email,
        phone: lead.phone,
        contact: lead.contact,
      },
    });
    setError('');
  }
  async function save(remove = false) {
    if (!edit || saving) return;
    const { field, index, original, expected } = edit;
    const entries = [...original];
    if (remove) entries.splice(index, 1);
    else entries[index] = edit.text.trim();
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/v1/leads/real/${encodeURIComponent(lead.id)}/contacts`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contacts: { [field]: entries.join('\n') }, expected }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '联系方式保存失败，请重试');
      onSaved?.({ ...data.contacts, fields: data.lead.fields });
      if (index >= previewCount) setExpanded((prev) => ({ ...prev, [field]: true }));
      setEdit(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  function editor(active: Edit) {
    return (
      <form
        className="contact-inline-edit"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (!saving) setEdit(null);
          }
        }}
      >
        <input
          aria-label={labels[active.field]}
          type={active.field === 'email' ? 'email' : active.field === 'phone' ? 'tel' : 'text'}
          required
          autoFocus
          disabled={saving}
          value={active.text}
          maxLength={active.field === 'contact' ? 200 : 5000}
          onChange={(event) => setEdit({ ...active, text: event.target.value })}
        />
        {error && (
          <p role="alert" className="contact-edit-error">
            {error}
          </p>
        )}
        <div className="contact-edit-actions">
          <button
            className="btn primary"
            disabled={
              saving || !active.text.trim() || active.text.trim() === active.original[active.index]
            }
          >
            {saving ? '保存中…' : '保存'}
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={saving}
            onClick={() => setEdit(null)}
          >
            取消
          </button>
          {active.index < active.original.length && (
            <button
              type="button"
              className="contact-remove"
              disabled={saving}
              onClick={() => void save(true)}
            >
              移除这项
            </button>
          )}
        </div>
      </form>
    );
  }
  function channel(field: Field) {
    const label = labels[field],
      Icon = icons[field],
      entries = channels[field];
    const active = edit?.field === field ? edit : null;
    const visible = expanded[field] ? entries : entries.slice(0, previewCount);
    return (
      <section className="contact-channel" aria-label={label}>
        <div className="contact-channel-head">
          <h3>
            <Icon size={16} aria-hidden="true" />
            {label}
          </h3>
          {onSaved && (field !== 'contact' || !entries.length) && (
            <button
              type="button"
              className="contact-icon"
              title={'添加' + label}
              aria-label={'添加' + label}
              disabled={!!edit}
              onClick={() => start(field, entries.length)}
            >
              <Plus size={16} />
            </button>
          )}
        </div>
        {visible.map((item, index) => (
          <div className="contact-entry" key={item.value}>
            {active?.index === index ? (
              editor(active)
            ) : (
              <>
                {item.href ? <a href={item.href}>{item.value}</a> : <span>{item.value}</span>}
                {onSaved && (
                  <button
                    type="button"
                    className="contact-icon"
                    title={'修改' + label}
                    aria-label={'修改' + label + ' ' + item.value}
                    disabled={!!edit}
                    onClick={() => start(field, index)}
                  >
                    <Pencil size={14} />
                  </button>
                )}
              </>
            )}
          </div>
        ))}
        {!entries.length && !active && <p className="contact-empty">未记录{label}</p>}
        {entries.length > previewCount && (
          <button
            type="button"
            className="contact-expand"
            disabled={!!edit}
            aria-expanded={expanded[field]}
            onClick={() => setExpanded((prev) => ({ ...prev, [field]: !prev[field] }))}
          >
            <ChevronDown size={14} />
            {expanded[field]
              ? '收起'
              : '展开其余 ' + (entries.length - previewCount) + ' 个' + label}
          </button>
        )}
        {active?.index === entries.length && editor(active)}
      </section>
    );
  }
  function locations(label: string, current?: string) {
    const saved = (current || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const collected = presentation.evidenceGroups
      .filter((group) => group.label === label && group.value)
      .map((group) => group.value);
    const values = [...new Set([...saved, ...collected])];
    return values
      .filter((value) => !values.some((other) => other.startsWith(value + ', ')))
      .join('\n');
  }
  const address = locations('企业地址', lead.address);
  const serviceAreas = locations('服务地区', lead.serviceAreas);
  const other = presentation.evidenceGroups.filter(
    (group) =>
      group.label === '传真' ||
      (['业务联系表单', '官网咨询入口'].includes(group.label) && webUrl(group.value)),
  );
  return (
    <section className="contact-panel" aria-label="联系方式">
      <div className="contact-primary-grid">
        {channel('email')}
        {channel('phone')}
      </div>
      {presentation.social.length > 0 && (
        <section className="contact-social">
          <h3>社交账号</h3>
          <div className="contact-social-links">
            {presentation.social.map((account) =>
              account.href ? (
                <a
                  key={account.platform + account.url}
                  href={account.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <strong>{account.platform}</strong>
                  <span>{accountLabel(account.href)}</span>
                  <ArrowUpRight size={14} />
                </a>
              ) : (
                <span key={account.platform + account.url}>
                  {account.platform} · {account.url}
                </span>
              ),
            )}
          </div>
        </section>
      )}
      {(lead.contact || onSaved) && channel('contact')}
      {(other.length > 0 || address || serviceAreas) && (
        <dl className="contact-facts">
          {other.map((group) => (
            <div key={group.id}>
              <dt>{group.label}</dt>
              <dd>
                {group.label === '传真' ? (
                  group.value
                ) : (
                  <a href={webUrl(group.value)} target="_blank" rel="noopener noreferrer">
                    {group.value}
                    <ArrowUpRight size={12} />
                  </a>
                )}
              </dd>
            </div>
          ))}
          {address && (
            <div>
              <dt>企业地址</dt>
              <dd>{address}</dd>
            </div>
          )}
          {serviceAreas && (
            <div>
              <dt>服务地区</dt>
              <dd>{serviceAreas}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
