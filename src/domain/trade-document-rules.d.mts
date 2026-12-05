export type DocumentType =
  | 'PI'
  | 'CI'
  | 'PO'
  | 'CUSTOMS'
  | 'PL'
  | 'CONTRACT'
  | 'QUOTATION'
  | 'COO'
  | 'SHIPPING'
  | 'MARKS';
export type DocumentStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'exported';
export const documentTypes: Record<DocumentType, string>;
export const documentTitles: Record<DocumentType, string>;
export const documentStatuses: Record<DocumentStatus, string>;
export const documentConversions: Record<DocumentType, DocumentType[]>;
export function canEditDocument(status: DocumentStatus): boolean;
export function canExportDocument(status: DocumentStatus): boolean;
export function documentAmount(quantity: number, price: number): number;
export function documentTotal(items: { quantity: number; unitPrice: number }[]): number;
