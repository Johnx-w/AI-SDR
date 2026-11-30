export function conversationListPath(filters) {
  const params = new URLSearchParams({
    mailboxId: filters.mailboxId,
    page: String(filters.page),
    pageSize: String(filters.pageSize),
  });
  if (filters.folder) params.set('folder', filters.folder);
  if (filters.customerId) params.set('customerId', filters.customerId);
  if (filters.q.trim()) params.set('q', filters.q.trim());
  if (filters.unread) params.set('unread', '1');
  if (filters.hasReply) params.set('hasReply', '1');
  if (filters.inboundOnly) params.set('inboundOnly', '1');
  return '/conversations?' + params;
}

export function campaignSequencePath(id, page = 1) {
  return '/sequences/' + encodeURIComponent(id) + '?page=' + page + '&pageSize=20';
}
