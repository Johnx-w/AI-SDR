import type { DocumentStatus, DocumentType } from '../domain/trade-document-rules.mjs';

export interface TradePdfPage {
  page: number;
  pageCount: number;
  width: number;
  height: number;
  source: 'layout' | 'stored';
  image: string;
}

export interface SellerProfile {
  id: string;
  name: string;
  address: string;
  contact: string;
  phone: string;
  email: string;
  website: string;
  taxNo: string;
  bankInfo: string;
  letterhead: string;
  stamp: string;
  signature: string;
}

export interface DocumentTerms {
  currency: string;
  incoterm: string;
  paymentTerm: string;
  shippingMethod: string;
  portLoading: string;
  portDischarge: string;
  notes: string;
}

export interface TradeDocumentSettings {
  revision: number;
  sellers: SellerProfile[];
  defaultSellerId: string;
  terms: DocumentTerms;
  canManage: boolean;
}

export interface TradeDocumentItem {
  catalogId: string;
  product: string;
  model: string;
  sku: string;
  material: string;
  finish: string;
  hsCode: string;
  originCountry: string;
  unit: string;
  dimensions: string;
  quantity: number;
  unitPrice: number;
  netWeight: number;
  grossWeight: number;
  packageCount: number;
}

export interface TradeDocumentDraft extends DocumentTerms {
  type: DocumentType;
  title: string;
  number: string;
  issueDate: string;
  buyer: string;
  buyerAddress: string;
  buyerContact: string;
  buyerPhone: string;
  buyerEmail: string;
  buyerTaxNo: string;
  orderNo: string;
  purchaseRef: string;
  consigneeAddress: string;
  deliveryTime: string;
  validityDate: string;
  sellerId: string;
  items: TradeDocumentItem[];
}

export interface TradeDocument extends Omit<TradeDocumentDraft, 'sellerId'> {
  id: string;
  familyId: string;
  status: DocumentStatus;
  revision: number;
  version: number;
  owner: string;
  customerId: string;
  seller: SellerProfile;
  total: number;
  sourceId?: string;
  importId?: string;
  importMode?: TradeImportMode;
  approvalNote?: string;
  submittedAt?: string;
  submittedBy?: string;
  approvedAt?: string;
  approvedBy?: string;
  rejectedAt?: string;
  rejectedBy?: string;
  createdAt: string;
  updatedAt: string;
  exportedAt?: string;
}

export interface TradeDocumentRow
  extends Pick<
    TradeDocument,
    | 'id'
    | 'familyId'
    | 'number'
    | 'revision'
    | 'issueDate'
    | 'type'
    | 'status'
    | 'buyer'
    | 'customerId'
    | 'currency'
    | 'total'
    | 'createdAt'
    | 'updatedAt'
    | 'exportedAt'
  > {
  seller: string;
}
export interface TradeDocumentPage {
  items: TradeDocumentRow[];
  total: number;
  page: number;
  pageSize: number;
  canManage: boolean;
}
export type TradeImportMode = 'document' | 'ocr';
export type TradeImportStatus = 'pending' | 'needs_review' | 'failed' | 'confirmed';
export interface TradeImportRow {
  id: string;
  name: string;
  mode: TradeImportMode;
  status: TradeImportStatus;
  updatedAt: string;
  documentId: string;
}
export interface TradeImportPage {
  items: TradeImportRow[];
  total: number;
  page: number;
  pageSize: number;
  ocrEnabled: boolean;
  ocrConfigured: boolean;
}
export interface TradeImportAnalysis extends TradeImportRow {
  contentType: string;
  revision: number;
  size: number;
  busy: boolean;
  error?: string;
  failureStatus?: number;
  draft?: Partial<Omit<TradeDocumentDraft, 'items'>> & { items: Partial<TradeDocumentItem>[] };
  evidence?: { field: string; value: string; location: string; line: number }[];
  warnings?: string[];
  preview?: { location: string; line: number; text: string }[];
}
export interface TradeExcelOptions {
  templateId: string;
  letterhead: boolean;
  stamp: boolean;
  signature: boolean;
  productImages: boolean;
}
export interface TradeExcelSheet {
  name: string;
  color: string;
  columns: { title: string; width: number }[];
  rows: {
    kind: 'title' | 'header' | 'item' | 'meta' | 'notice' | 'total' | 'asset';
    values: (string | number | { formula: string; result: number })[];
  }[];
  artwork: {
    col: number;
    row: number;
    src: string;
    label: string;
    width: number;
    height: number;
  }[];
}
export interface TradeExcelState {
  revision: number;
  documentVersion: number;
  key: string;
  options: TradeExcelOptions;
  approvalRequired: boolean;
  canExport: boolean;
  imagesFound: number;
  templates: { id: string; name: string; maxItems: number; productImages: boolean }[];
  preview: { template: string; sheets: TradeExcelSheet[] };
}
type DocumentAction =
  | 'revision'
  | 'convert'
  | 'submit-approval'
  | 'approve'
  | 'reject'
  | 'link-customer';
const root = '/api/v1/trade-documents';

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch(root + path, { cache: 'no-store', ...init });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || '单据服务暂时不可用，请重试');
  }
  return response;
}

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await request(path, { signal })).json();
}
async function write<T>(path: string, method: string, body: unknown): Promise<T> {
  return (
    await request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).json();
}

function fileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result.slice(reader.result.indexOf(',') + 1))
        : reject(new Error('读取原件失败。'));
    reader.onerror = () => reject(new Error('读取原件失败。'));
    reader.readAsDataURL(file);
  });
}
export const tradeDocumentApi = {
  list: (query: URLSearchParams, signal?: AbortSignal) =>
    read<TradeDocumentPage>('?' + query, signal),
  settings: (signal?: AbortSignal) => read<TradeDocumentSettings>('/settings', signal),
  saveSettings: (settings: TradeDocumentSettings) =>
    write<TradeDocumentSettings>('/settings', 'PUT', settings),
  detail: async (id: string, signal?: AbortSignal) =>
    (await read<{ document: TradeDocument }>('/' + id, signal)).document,
  save: async (draft: TradeDocumentDraft, id?: string, version?: number, requestId?: string) =>
    (
      await write<{ document: TradeDocument }>(id ? '/' + id : '', id ? 'PATCH' : 'POST', {
        ...draft,
        version,
        requestId,
      })
    ).document,
  action: async (id: string, action: DocumentAction, body: object = {}) =>
    (await write<{ document: TradeDocument }>('/' + id + '/' + action, 'POST', body)).document,
  imports: (query: URLSearchParams, signal?: AbortSignal) =>
    read<TradeImportPage>('/imports?' + query, signal),
  analysis: async (id: string, signal?: AbortSignal) =>
    (await read<{ analysis: TradeImportAnalysis }>('/imports/' + id, signal)).analysis,
  upload: async (mode: TradeImportMode, file: File) =>
    (
      await write<{ analysis: TradeImportAnalysis }>('/imports?mode=' + mode, 'POST', {
        fileName: file.name,
        base64: await fileBase64(file),
      })
    ).analysis,
  retryImport: async (id: string) =>
    (await write<{ analysis: TradeImportAnalysis }>('/imports/' + id + '/retry', 'POST', {}))
      .analysis,
  confirmImport: async (analysis: TradeImportAnalysis, draft: TradeDocumentDraft) =>
    (
      await write<{ document: TradeDocument }>('/imports/' + analysis.id + '/confirm', 'POST', {
        revision: analysis.revision,
        confirmed: true,
        manual: analysis.status === 'failed',
        draft,
      })
    ).document,
  sourceImport: (id: string) => root + '/imports/' + id + '/source',
  excel: (id: string, signal?: AbortSignal) => read<TradeExcelState>('/' + id + '/excel', signal),
  saveExcel: (id: string, state: TradeExcelState, options: TradeExcelOptions) =>
    write<TradeExcelState>('/' + id + '/excel', 'PUT', {
      revision: state.revision,
      documentVersion: state.documentVersion,
      options,
    }),
  excelFile: async (id: string, key: string) => {
    const response = await request('/' + id + '/excel/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    const encoded = response.headers
      .get('content-disposition')
      ?.match(/filename\*=UTF-8''(.+)$/)?.[1];
    return {
      blob: await response.blob(),
      name: encoded ? decodeURIComponent(encoded) : 'Document.xlsx',
    };
  },
  pdfPage: async (
    page: number,
    signal: AbortSignal,
    id?: string,
    draft?: TradeDocumentDraft,
  ): Promise<TradePdfPage> =>
    (
      await request(
        (id ? '/' + id : '') + '/pdf-preview?page=' + page,
        draft
          ? {
              signal,
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(draft),
            }
          : { signal },
      )
    ).json(),
  pdf: async (id: string) => (await request('/' + id + '/pdf', { method: 'POST' })).blob(),
};

export function documentLink(id: string, tab = 'history') {
  return '/documents?' + new URLSearchParams({ tab, id });
}

export const tradeDocumentErrorText = (error: unknown) =>
  error instanceof Error ? error.message : '操作失败，请重试';
