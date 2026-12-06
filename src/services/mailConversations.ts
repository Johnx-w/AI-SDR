import { outreachApi } from '../outreachApi';
import { conversationListPath } from '../domain/outreach-page-paths.mjs';
import type { ReplySource } from '../components/ReplyPreview';

export type InboxFolder = 'open' | 'later' | 'done';
export interface InboxWorkflow {
  state: InboxFolder;
  snoozeUntil?: string | null;
  notes: { id: string; body: string; createdAt: string; author?: string }[];
}
export interface MailThread {
  id: string;
  mailboxId: string;
  account: string;
  participant: string;
  participantName?: string;
  subject: string;
  updatedAt: string;
  unread: boolean;
  messageCount: number;
  preview: string;
  customerId?: string;
  companyName?: string;
  recordError?: string;
}

export interface MailMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  sendOrigin?: 'outreach' | 'manual' | 'automatic';
  from: string;
  fromName?: string;
  to: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  bodyFormatVersion?: number;
  inlineImages?: MailInlineImage[];
  replyTo?: string[];
  toAddresses?: string[];
  cc?: string[];
  inReplyTo?: string;
  references?: string[];
  bodyUnavailable?: 'too_large' | 'unsupported';
  attachments?: { name: string; contentType: string; size: number | null }[];
  occurredAt: string;
  deliveryStatus: 'received' | 'sent' | 'accepted' | 'unknown' | 'failed' | 'sending';
  messageId?: string;
  source: 'imap' | 'outreach' | 'manual' | 'automatic';
  classification?: string;
  businessKind?:
    | 'positive'
    | 'refusal'
    | 'referral'
    | 'notification'
    | 'bounce'
    | 'unverified'
    | 'other';
  requestType?: 'quote' | 'catalog' | 'meeting';
}

export interface MailInlineImage {
  cid: string;
  contentType: string;
  contentBase64: string;
}
export interface MailReplyAttachment {
  id: string;
  name: string;
  contentType: string;
  size: number;
  contentBase64: string;
  restricted?: boolean;
}

export interface MailMaterialEvidence {
  id: string;
  kind: 'quote' | 'picture' | 'video' | 'fact';
  status: 'candidate' | 'used' | 'blocked' | 'stale';
  used?: boolean;
  selectable?: boolean;
  restricted?: boolean;
  reason?: string;
  productId?: string;
  documentId?: string;
  file?: string;
  supplier?: string;
  conflictRefs?: string[];
  version?: number;
  sheet?: string;
  ref?: string;
  range?: string;
  assetId?: string;
  model?: string;
  configuration?: string;
  purpose?: 'main' | 'detail' | 'shared';
  name?: string;
  fields?: {
    field: string;
    value: string;
    raw: string;
    sourceRef?: string;
    originalRef?: string;
    edited?: boolean;
  }[];
  alternatives?: MailMaterialEvidence[];
}

export interface MailMaterialReview {
  reason?: string;
  photoNote?: string;
  canRegenerate?: boolean;
  items: MailMaterialEvidence[];
}

export interface MailMaterialChoice extends MailMaterialEvidence {
  name: string;
  size: number;
}

export interface MailDraftContent {
  replyToMessageId: string;
  bodyHtml: string;
  bodyText: string;
  attachments: MailReplyAttachment[];
}
export interface MailReplyDraft extends MailDraftContent {
  materialReview?: MailMaterialReview;
  edited?: boolean;
  provenance?: {
    sources: ReplySource[];
    sourceId?: string;
    generator?: 'model';
    photoNote?: string;
    model?: string;
    reason?: string;
  };
  revision: number;
  updatedAt?: string;
}
export interface MailReplyRecord {
  messageId?: string;
  origin?: string;
  provenance?: { sources: ReplySource[] };
  id: string;
  status: 'accepted' | 'failed' | 'unknown' | 'sending';
  reason?: string;
  error?: string | null;
  archiveStatus?: string;
  archiveReason?: string;
  archiveError?: string;
  businessError?: string;
  recordError?: string;
  businessStatus?: string;
  idempotencyKey?: string;
}
export interface MailReplyContext {
  draftModel?: string | null;
  mailboxId: string;
  from: string;
  to: string;
  signature: string;
  signatureHtml?: string;
  canReply: boolean;
  canSend?: boolean;
  reason?: string;
  replyToMessageId: string;
}

export interface MailboxSyncStatus {
  mailboxId: string;
  email: string;
  lastSyncAt: string | null;
  error: string | null;
  lastError?: {
    occurredAt: string;
    message: string;
    stage: 'credentials' | 'connect' | 'folders' | 'read' | 'validate' | 'save';
    code: string;
    providerCode?: string;
    responseStatus?: string;
  } | null;
  syncing?: boolean;
  hasMore?: boolean;
  folders?: string[];
}

export interface MailConversationList {
  items: MailThread[];
  mailboxes: MailboxSyncStatus[];
  total: number;
  page: number;
  pageSize: number;
  hasMore?: boolean;
}

export interface MailConversationDetail {
  workflow?: InboxWorkflow;
  reception?: {
    sourceId?: string;
    state?: string;
    reason: string;
    owner?: string;
    human: boolean;
    stopped: boolean;
  };
  demands?: {
    id: string;
    title: string;
    productText: string;
    specifications: string;
    quantity: string;
    unit: string;
    evidenceQuote: string;
  }[];
  demandNotices?: string[];
  conversation: MailThread;
  messages: MailMessage[];
  draft?: MailReplyDraft | null;
  replies?: MailReplyRecord[];
  replyContext?: MailReplyContext;
}

export const mailConversationsApi = {
  list(
    filters: {
      mailboxId: string;
      customerId?: string;
      q: string;
      page: number;
      pageSize: number;
      folder?: InboxFolder;
      unread: boolean;
      hasReply?: boolean;
      inboundOnly?: boolean;
    },
    signal?: AbortSignal,
  ) {
    return outreachApi<MailConversationList>(conversationListPath(filters), { signal });
  },
  detail(id: string, signal?: AbortSignal) {
    return outreachApi<MailConversationDetail>(`/conversations/${encodeURIComponent(id)}`, {
      signal,
    });
  },
  sync(mailboxId: string) {
    return outreachApi<{ imported: number; mailboxes: MailboxSyncStatus[] }>(
      '/conversations/sync',
      {
        method: 'POST',
        body: JSON.stringify({ mailboxId }),
      },
    );
  },
  workflow(id: string, state: InboxFolder, snoozeUntil?: string) {
    return outreachApi<InboxWorkflow>(`/conversations/${encodeURIComponent(id)}/workflow`, {
      method: 'PATCH',
      body: JSON.stringify({ state, snoozeUntil }),
    });
  },
  note(id: string, body: string, clientId: string) {
    return outreachApi<InboxWorkflow>(`/conversations/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body, clientId }),
    });
  },
  markRead(id: string) {
    return outreachApi<{ conversation: MailThread }>(
      `/conversations/${encodeURIComponent(id)}/read`,
      { method: 'POST', body: JSON.stringify({ unread: false }) },
    );
  },
  draft(id: string, signal?: AbortSignal) {
    return outreachApi<{ draft: MailReplyDraft | null }>(
      `/conversations/${encodeURIComponent(id)}/draft`,
      { signal },
    );
  },
  generateDraft(
    id: string,
    sourceId: string,
    expectedRevision: number,
    options?: { replace: true; quoteId?: string },
  ) {
    return outreachApi<{ draft: MailReplyDraft }>(
      `/conversations/${encodeURIComponent(id)}/generate-draft`,
      {
        method: 'POST',
        body: JSON.stringify({ sourceId, expectedRevision, ...options }),
      },
    );
  },
  materialAttachments(id: string, sourceId: string, page: number) {
    return outreachApi<{
      choices: MailMaterialChoice[];
      total: number;
      page: number;
      pageSize: number;
    }>(
      '/conversations/' +
        encodeURIComponent(id) +
        '/material-attachments?' +
        new URLSearchParams({ sourceId, page: String(page) }),
    );
  },
  addMaterialAttachment(
    id: string,
    sourceId: string,
    expectedRevision: number,
    choice: MailMaterialChoice,
  ) {
    return outreachApi<{ draft: MailReplyDraft }>(
      '/conversations/' + encodeURIComponent(id) + '/material-attachments',
      {
        method: 'POST',
        body: JSON.stringify({
          sourceId,
          expectedRevision,
          choiceId: choice.id,
          ...(choice.kind === 'video' && {
            productId: choice.productId,
            documentId: choice.documentId,
          }),
        }),
      },
    );
  },
  saveDraft(id: string, draft: MailDraftContent & { revision?: number }) {
    return outreachApi<{ draft: MailReplyDraft }>(
      `/conversations/${encodeURIComponent(id)}/draft`,
      { method: 'PUT', body: JSON.stringify(draft) },
    );
  },
  deleteDraft(id: string, revision: number) {
    return outreachApi<{ draft: null }>(`/conversations/${encodeURIComponent(id)}/draft`, {
      method: 'DELETE',
      body: JSON.stringify({ revision }),
    });
  },
  reply(id: string, value: MailDraftContent & { draftRevision?: number; idempotencyKey: string }) {
    return outreachApi<MailConversationDetail & { reply: MailReplyRecord }>(
      `/conversations/${encodeURIComponent(id)}/reply`,
      { method: 'POST', body: JSON.stringify(value) },
    );
  },
};
