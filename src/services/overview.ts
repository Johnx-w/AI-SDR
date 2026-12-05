import type { OverviewPeriod, OverviewRange } from '../domain/overview-rules.mjs';

export interface OverviewSource {
  state: 'ready' | 'stale' | 'unavailable';
  updatedAt: string | null;
  error: string;
}
export interface OverviewCapture {
  customerId: string;
  name: string;
  domain: string;
  capturedAt: string;
  jobId: string;
  mode?: 'automatic' | 'manual';
  available: boolean | null;
}
export interface OperationsMetric {
  state: 'ready' | 'stale' | 'unavailable' | 'forbidden' | 'unconfigured';
  count: number | null;
  to: string | null;
  note: string;
}
export interface OperationsOverview {
  actions: Record<
    'incoming' | 'sendExceptions' | 'documentApproval' | 'documentImport' | 'documentOcr',
    OperationsMetric
  >;
  results: Record<
    'newCustomers' | 'acquisition' | 'mail' | 'quotes' | 'exportedDocuments',
    OperationsMetric
  >;
  mailTotals: Record<
    'sent' | 'tracked' | 'opened' | 'clicked' | 'replied' | 'bounced',
    number
  > | null;
}

export interface OverviewData {
  scope: string;
  operations?: OperationsOverview;
  asOf: string;
  timeZone: 'Asia/Shanghai';
  range: OverviewRange;
  sources: Record<'customers' | 'business' | 'acquisition' | 'products', OverviewSource>;
  metrics: {
    companies: number | null;
    newCompanies: number | null;
    dueTasks: number | null;
  };
  work: { overdue: number | null; today: number | null };
  links: {
    companies: string;
    newCompanies: string;
    dueTasks: string;
    overdue: string;
    today: string;
  };
  priority: {
    customerId: string;
    name: string;
    market: string;
    grade: string;
    reason: string;
    action: string;
    dueAt?: string;
    owner?: string;
    to: string;
  }[];
  jobs: {
    id: string;
    title: string;
    status: string;
    inserted: number;
    target: number;
    updated: number;
    pending: number;
    reason: string;
    createdAt: string;
    updatedAt?: string;
    to: string;
  }[];
  schedules: { id: string; name: string; status: string; nextRunAt: string | null; to: string }[];
  trend: { date: string; count: number | null }[];
  captures: OverviewCapture[];
  positiveReplyTotal: number;
  positiveReplyPage: number;
  positiveReplyPageSize: number | null;
  positiveReplies: {
    id: string;
    customer: string;
    requestType: 'quote' | 'catalog' | 'meeting';
    waitingHours: number;
    receivedAt: string;
    subject: string;
    to: string;
  }[];
  products: { draft: number | null; to: string; syncIssues: number | null };
  coverage: { recordedOnly: true; note: string };
}

export const overviewApi = {
  async positiveReplies(
    page: number,
    scope: string,
    signal: AbortSignal,
  ): Promise<
    Pick<
      OverviewData,
      'positiveReplies' | 'positiveReplyTotal' | 'positiveReplyPage' | 'positiveReplyPageSize'
    >
  > {
    const params = new URLSearchParams({
      view: 'positive-replies',
      positivePage: String(page),
      scope,
    });
    const response = await fetch('/api/v1/overview?' + params, { signal });
    const body = await response.json();
    if (!response.ok) throw new Error(body?.error || '积极回复读取失败，请重试');
    return body;
  },
  async reminderCount(signal: AbortSignal): Promise<number> {
    const response = await fetch('/api/v1/overview?summary=reminders', { signal });
    if (!response.ok) throw new Error('提醒计数读取失败');
    return (await response.json()).count;
  },
  async get(
    period: OverviewPeriod = '7d',
    signal?: AbortSignal,
    asOf?: string,
    positivePage = 1,
  ): Promise<OverviewData> {
    const params = new URLSearchParams({ period });
    if (asOf) params.set('asOf', asOf);
    if (positivePage > 1) params.set('positivePage', String(positivePage));
    const response = await fetch(`/api/v1/overview?${params}`, {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(body?.error || '运营总览读取失败，请稍后重试');
    return body as OverviewData;
  },
};
