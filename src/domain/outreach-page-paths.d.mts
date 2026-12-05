export function conversationListPath(filters: {
  mailboxId: string;
  page: number;
  pageSize: number;
  folder?: string;
  customerId?: string;
  q: string;
  unread?: boolean;
  hasReply?: boolean;
  inboundOnly?: boolean;
}): string;
export function campaignSequencePath(id: string, page?: number): string;
export function mailFollowupsPath(
  filters?: URLSearchParams | Record<string, string | undefined>,
): string;
