export type ResponsibilityGroup =
  | 'procurement'
  | 'management'
  | 'marketing'
  | 'sales'
  | 'showroom'
  | 'support'
  | 'operations'
  | 'general'
  | 'unknown';

export interface ContactResponsibility {
  group: ResponsibilityGroup;
  title: string;
  original_title?: string;
  name?: string;
  scope?: string;
  source_url?: string;
  inferred?: boolean;
}
export const responsibilityGroups: Record<ResponsibilityGroup, string>;
export function mailboxResponsibility(value?: string): ContactResponsibility | null;
