import {
  ArrowUpRight,
  Facebook,
  Instagram,
  Link2,
  Linkedin,
  Mail,
  Pencil,
  Phone,
  Twitter,
  Youtube,
} from 'lucide-react';
import { webIdentity } from '../domain/contact-presentation.mjs';
import type { ContactOwner, Directory } from '../services/contactDirectory';
import type { Prospect } from '../services/leadLibrary';
import { contactRows, type ContactRow } from './contactRows';
import './ContactPanel.css';

export function ContactSource({
  url,
  quote,
  label = '核实来源',
}: {
  url?: string;
  quote?: string;
  label?: string;
}) {
  const href = url && webIdentity(url).href;
  if (!href) return null;
  return (
    <div className="directory-source">
      <a href={href} target="_blank" rel="noreferrer">
        {label} <ArrowUpRight size={13} />
      </a>
      {quote && (
        <details>
          <summary>查看依据</summary>
          <p>{quote}</p>
        </details>
      )}
    </div>
  );
}

const icons = {
  facebook: Facebook,
  instagram: Instagram,
  linkedin: Linkedin,
  youtube: Youtube,
  twitter: Twitter,
};
function SocialIcon({ platform }: { platform: string }) {
  if (platform === 'tiktok')
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M14 2h3.2a5.6 5.6 0 0 0 5.3 5.4V11a9.1 9.1 0 0 1-5.3-1.8v7a6.8 6.8 0 1 1-7.7-6.7v3.8a3.1 3.1 0 1 0 4 3V2z" />
      </svg>
    );
  if (platform === 'whatsapp')
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <path
          stroke="currentColor"
          strokeWidth="2"
          fill="none"
          d="M7 20.2 2 22l1.6-5A9.8 9.8 0 1 1 7 20.2Z"
        />
        <path
          fill="currentColor"
          d="M8.2 6.5q.8-.2 1.1.5l1.1 2.4c.3.7-.4 1.2-1 1.9a8 8 0 0 0 3.8 3.3l1.2-1.4q.3-.4.9-.1l2.3 1.1c.8.5-.2 3.4-2.6 3.2C10.5 17 6.1 11.5 6.4 9q.1-1.8 1.8-2.5Z"
        />
      </svg>
    );
  if (platform === 'pinterest')
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 1a11 11 0 0 0-4 21.25c-.13-1.5-.05-2.5.2-3.55l1.39-5.83a5.2 5.2 0 0 1-.35-1.9c0-1.8 1.04-3.15 2.36-3.15 1.11 0 1.65.84 1.65 1.84 0 1.13-.72 2.79-1.08 4.34-.31 1.3.65 2.34 1.93 2.34 2.31 0 3.92-3.02 3.92-6.2 0-2.81-1.93-4.94-5.36-4.94-3.9 0-6.3 2.92-6.3 6.1 0 1.2.36 2.08.94 2.75.26.3.3.44.21.79l-.29 1.17c-.09.37-.39.49-.72.35-1.92-.78-2.81-2.91-2.81-5.29 0-3.94 3.32-8.66 9.53-8.66 5.09 0 8.44 3.67 8.44 7.63 0 5.23-2.91 9.13-7.19 9.13-1.44 0-2.79-.78-3.25-1.66l-.89 3.52-.74 1.72A11 11 0 1 0 12 1Z" />
      </svg>
    );
  const Icon = Object.hasOwn(icons, platform) ? icons[platform as keyof typeof icons] : Link2;
  return <Icon size={20} aria-hidden="true" />;
}

function accountLabel(row: ContactRow) {
  const url = new URL(row.href!);
  return [
    row.platform,
    row.identity,
    url.searchParams.get('phone') ||
      url.searchParams.get('id') ||
      url.pathname.split('/').filter(Boolean).pop() ||
      url.hostname,
  ]
    .filter(Boolean)
    .join(' · ');
}

type Edit = (owner: ContactOwner) => void;
function RowActions({ row, onEdit }: { row: ContactRow; onEdit?: Edit }) {
  const owner = row.owner;
  return (
    <>
      {!row.reason && row.sources.length > 0 && (
        <details className="contact-proof">
          <summary>来源</summary>
          {row.sources.map((source, i) => (
            <ContactSource key={i} {...source} />
          ))}
        </details>
      )}
      {owner && onEdit && (
        <button
          className="contact-edit"
          type="button"
          aria-label={'编辑 ' + owner.name + ' 的' + (row.platform || row.value)}
          title={'编辑 ' + owner.name}
          onClick={() => onEdit(owner)}
        >
          <Pencil size={14} />
        </button>
      )}
    </>
  );
}

function ContactList({
  rows,
  type,
  onEdit,
}: {
  rows: ContactRow[];
  type: 'email' | 'phone';
  onEdit?: Edit;
}) {
  const label = type === 'email' ? '邮箱' : '电话';
  const Icon = type === 'email' ? Mail : Phone;
  const render = (row: ContactRow) => (
    <div key={row.key} className="contact-line">
      <div className="contact-purpose">{row.purpose || '用途待确认'}</div>
      <div className="contact-value">
        {row.href ? <a href={row.href}>{row.value}</a> : row.value}
        {row.identity && <small>{row.identity}</small>}
        {row.note && <small>{row.note}</small>}
      </div>
      <RowActions row={row} onEdit={onEdit} />
    </div>
  );
  return (
    <section className="contact-group" aria-label={label}>
      <h3>
        <Icon size={16} />
        {label}
        <span>{rows.length}</span>
      </h3>
      {rows.length ? (
        rows.slice(0, 4).map(render)
      ) : (
        <span className="contact-empty">暂无{label}</span>
      )}
      {rows.length > 4 && (
        <details className="contact-more">
          <summary>
            其余 {rows.length - 4} 条{label}
          </summary>
          {rows.slice(4).map(render)}
        </details>
      )}
    </section>
  );
}

export function ContactPanel({
  lead,
  directory,
  onEdit,
}: {
  lead: Prospect;
  directory?: Directory;
  onEdit?: Edit;
}) {
  const rows = contactRows(lead, directory);
  const socials = rows.filter((row) => row.type === 'social' && row.href);
  const pending = rows.filter((row) => row.reason);
  return (
    <div className="contact-channels">
      <section className="contact-social" aria-label="社交账号">
        <h3>社交账号</h3>
        {!socials.length && <span className="contact-empty">暂无社交账号</span>}
        {socials.map((row) => {
          const label = accountLabel(row);
          const platform = row.platform!.toLowerCase();
          return (
            <div key={row.key} className="contact-account">
              <a
                aria-label={label}
                title={label}
                data-platform={platform}
                href={row.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                <SocialIcon platform={platform} />
              </a>
              {row.identity && <span>{row.identity}</span>}
              <RowActions row={row} onEdit={onEdit} />
            </div>
          );
        })}
      </section>
      <ContactList rows={rows.filter((row) => row.type === 'email')} type="email" onEdit={onEdit} />
      <ContactList rows={rows.filter((row) => row.type === 'phone')} type="phone" onEdit={onEdit} />
      <details className="contact-unverified">
        <summary>未核实的联系方式（{pending.length}）</summary>
        {!pending.length && <span className="contact-empty">暂无未核实的联系方式</span>}
        {pending.map((row) => (
          <div className="contact-pending" key={row.key}>
            <div>
              <strong>
                {row.platform && row.platform + ' · '}
                {row.value}
              </strong>
              {row.identity && <span>{row.identity}</span>}
              <span>{row.reason}</span>
              {row.sources.map((source, i) => (
                <ContactSource key={i} {...source} />
              ))}
              {!row.sources.length && <span>暂无核实来源</span>}
            </div>
            {row.type === 'contact' && <RowActions row={row} onEdit={onEdit} />}
          </div>
        ))}
      </details>
    </div>
  );
}
