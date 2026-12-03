import type { ContactResponsibility, ResponsibilityGroup } from './contact-responsibilities.mjs';

type Identity = { key: string; href?: string };
export function emailIdentity(value: string): Identity;
export function phoneIdentity(value: string): Identity;
export function webIdentity(value: string): Identity;

export interface ContactPresentationRecord {
  label: string;
  value: string;
  quote: string;
  source_url: string;
}
export interface ContactPresentationValue {
  value: string;
  href?: string;
}
export interface ContactPresentationSocial {
  platform: string;
  url: string;
  href?: string;
  records: ContactPresentationRecord[];
}
export interface ContactPresentationEvidenceGroup {
  id: string;
  label: string;
  value: string;
  records: ContactPresentationRecord[];
}
export interface ContactPresentationLead {
  email?: string;
  phone?: string;
  contactEvidence?: {
    kind?: string;
    value?: string;
    url?: string;
    normalized?: string;
    quote?: string;
    source_url?: string;
    responsibilities?: ContactResponsibility[];
  }[];
  social?: { platform?: string; url?: string; quote?: string; source_url?: string }[];
  locationEvidence?: {
    name?: string;
    street?: string;
    city?: string;
    region?: string;
    quote?: string;
    source_url?: string;
  }[];
}
export function buildContactPresentation(lead?: ContactPresentationLead | null): {
  emails: ContactPresentationValue[];
  phones: ContactPresentationValue[];
  responsibilities: {
    group: ResponsibilityGroup;
    label: string;
    cards: (ContactResponsibility & {
      id: string;
      entries: (ContactPresentationValue & { field: 'email' | 'phone'; index: number })[];
    })[];
  }[];
  social: ContactPresentationSocial[];
  evidenceGroups: ContactPresentationEvidenceGroup[];
};
