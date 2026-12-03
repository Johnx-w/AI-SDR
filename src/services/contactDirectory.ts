import type { channelTypes, contactPurposes, contactRoles } from '../domain/contact-directory.mjs';

export type ChannelType = keyof typeof channelTypes;
export type ContactPurpose = keyof typeof contactPurposes;
export type ContactRole = keyof typeof contactRoles;
export type Channel = {
  type: ChannelType;
  value: string;
  purpose: ContactPurpose;
  note: string;
  source_url: string;
  quote: string;
  key?: string;
  exclusion?: string;
  confirmed?: boolean;
};
export type ContactOwner = {
  id?: string;
  kind: 'person' | 'department';
  name: string;
  title: string;
  department: string;
  role: ContactRole;
  source_url: string;
  quote: string;
  channels: Channel[];
};
export type Directory = {
  revision: number;
  owners: ContactOwner[];
  former_website?: string;
  review: {
    reviewed_at: string;
    emailLinksChecked?: boolean;
    pages: { url: string; live: boolean }[];
    entries: (Channel & { owner?: ContactOwner; live?: boolean; duty?: string })[];
  } | null;
};
export type ContactChange = {
  row: number;
  status:
    | 'new_owner'
    | 'new_channel'
    | 'supplement'
    | 'duplicate'
    | 'conflict'
    | 'unmatched'
    | 'invalid'
    | 'no_result'
    | 'insufficient_evidence';
  customer_id: string;
  company_name: string;
  name: string;
  title: string;
  role: ContactRole;
  type?: ChannelType;
  value?: string;
  purpose?: ContactPurpose;
  reason?: string;
  quote?: string;
  channel_quote?: string;
  note?: string;
  channel_note?: string;
  source_url?: string;
  channel_source_url?: string;
};
export type ContactPreview = {
  token: string;
  entries: ContactChange[];
  mergeable: number;
  confirmed_at?: string;
};
export type PendingBatch = { token: string; created_at: string; entries: ContactChange[] };
export type ContactExport = { customers: { customer_id: string; company_name: string }[] };

async function request<T>(path: string, method = 'GET', input?: unknown): Promise<T> {
  const response = await fetch('/api/v1/leads/' + path, {
    method,
    ...(input === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '操作未完成，请稍后重试');
  return data;
}

const directoryPath = (id: string) => 'real/' + encodeURIComponent(id) + '/contact-directory';

export const contactDirectory = {
  get: (id: string) => request<Directory>(directoryPath(id)),
  review: (id: string) => request<Directory>(directoryPath(id) + '/review', 'POST'),
  save: (id: string, revision: number, owner: ContactOwner) =>
    request<Directory>(directoryPath(id), 'PUT', { revision, owner, confirmed: true }),
  export: (filters: { market?: string; ids?: string[]; limit: number }) =>
    request<ContactExport>('contact-directory/export', 'POST', filters),
  preview: (file: unknown) =>
    request<ContactPreview>('contact-directory/preview', 'POST', { file }),
  confirm: (file: unknown, token: string) =>
    request<ContactPreview>('contact-directory/confirm', 'POST', { file, token }),
  pending: (offset = 0) => request<PendingBatch[]>('contact-directory/pending?offset=' + offset),
};
