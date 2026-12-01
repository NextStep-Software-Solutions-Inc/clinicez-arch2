import { resolveConversationDisplayTitle } from './conversationTitle';
import type { ConversationDto, RequestStatus } from './types';

export const TERMINAL_CONVERSATION_STATUSES: ReadonlySet<RequestStatus> = new Set<RequestStatus>([
  'Closed',
  'Answered',
  'NeedsVisit',
  'Declined',
  'Resolved',
]);

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  Submitted: 'Submitted',
  WithTriage: 'With Triage',
  Routed: 'Routed',
  Answered: 'Answered',
  NeedsVisit: 'Needs Visit',
  Declined: 'Declined',
  Resolved: 'Resolved',
  Closed: 'Closed',
};

const CANONICAL_REQUEST_STATUS_KEYS = Object.keys(REQUEST_STATUS_LABELS) as RequestStatus[];

/**
 * Formats a raw RequestStatus enum value (e.g. "WithTriage", "NeedsVisit") into a clean,
 * human-readable display label (e.g. "With Triage", "Needs Visit"). Splits PascalCase/camelCase
 * boundaries as a fallback for unrecognized values.
 */
export function formatRequestStatus(status?: string | null): string {
  const trimmed = (status || '').trim();
  if (!trimmed) {
    return '';
  }

  const lower = trimmed.toLowerCase();
  const canonical = CANONICAL_REQUEST_STATUS_KEYS.find((k) => k.toLowerCase() === lower);
  if (canonical) {
    return REQUEST_STATUS_LABELS[canonical];
  }

  if (/[\s/-]/.test(trimmed)) {
    return trimmed;
  }

  return trimmed.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

export function isConversationClosed(
  conversation?: Pick<ConversationDto, 'status' | 'closedAtUtc'> | null,
): boolean {
  if (!conversation) return false;
  if (conversation.closedAtUtc != null && conversation.closedAtUtc !== '') return true;
  return TERMINAL_CONVERSATION_STATUSES.has(conversation.status);
}

export function getClosedConversationLabel(
  conversation?: Pick<ConversationDto, 'status' | 'triageDisposition' | 'closedAtUtc'> | null,
): string {
  if (!conversation) return 'Closed';
  switch (conversation.status) {
    case 'Answered':
      return 'Answered';
    case 'NeedsVisit':
      return 'Needs Visit';
    case 'Declined':
      return 'Declined';
    case 'Resolved':
      return 'Resolved';
    case 'Closed':
      return 'Closed / Archived';
    default:
      if (conversation.triageDisposition === 'Answered') return 'Answered';
      if (conversation.triageDisposition === 'NeedsVisit') return 'Needs Visit';
      if (conversation.triageDisposition === 'Declined') return 'Declined';
      return 'Closed';
  }
}

export type ScopeFilterableConversation = Pick<
  ConversationDto,
  'id' | 'scope' | 'status' | 'title' | 'lastMessageSnippet' | 'participants' | 'unreadCount'
> & {
  closedAtUtc?: string | null;
};

export function filterConversationsByScopeAndQuery<T extends ScopeFilterableConversation>(
  conversations: readonly T[],
  selectedScope: string,
  searchQuery: string,
): T[] {
  const trimmedQuery = searchQuery.trim().toLowerCase();

  return conversations.filter((c) => {
    const isArchived = c.status === 'Closed' || Boolean(c.closedAtUtc);
    if (selectedScope === 'Archived') {
      if (!isArchived) return false;
    } else if (selectedScope === 'Unread') {
      if (isArchived) return false;
      if ((c.unreadCount ?? 0) <= 0) return false;
    } else {
      if (isArchived) return false;
      if (selectedScope !== 'All' && c.scope !== selectedScope) return false;
    }

    if (trimmedQuery) {
      const displayTitle = resolveConversationDisplayTitle(c).toLowerCase();
      return (
        displayTitle.includes(trimmedQuery) ||
        Boolean(c.title?.toLowerCase().includes(trimmedQuery)) ||
        Boolean(c.lastMessageSnippet?.toLowerCase().includes(trimmedQuery))
      );
    }

    return true;
  });
}

export function countActiveUnreadConversations(
  conversations: ReadonlyArray<
    Pick<ConversationDto, 'status' | 'unreadCount'> & { closedAtUtc?: string | null }
  >,
): number {
  return conversations.reduce(
    (acc, c) => (c.status === 'Closed' || Boolean(c.closedAtUtc) ? acc : acc + (c.unreadCount || 0)),
    0,
  );
}

export function countUnreadConversations(
  conversations: ReadonlyArray<
    Pick<ConversationDto, 'status' | 'unreadCount'> & { closedAtUtc?: string | null }
  >,
): number {
  return conversations.reduce((acc, c) => {
    if (isConversationClosed(c)) return acc;
    return (c.unreadCount ?? 0) > 0 ? acc + 1 : acc;
  }, 0);
}

/**
 * Merges a real-time `conversationUpdated` event into an existing conversation record
 * without allowing shared facility-wide SignalR broadcasts (which carry default `unreadCount: 0`
 * or omit `unreadCount`) to clobber or suppress per-staff unread increments.
 */
export function mergeConversationUpdate(
  prevConv: ConversationDto,
  incoming: Partial<ConversationDto> & { conversationId?: string },
  currentStaffId?: string | null,
): ConversationDto {
  const prevSeq = typeof prevConv.lastSeq === 'number' ? prevConv.lastSeq : 0;
  const incomingSeq = typeof incoming.lastSeq === 'number' ? incoming.lastSeq : prevSeq;
  const prevMsgCount = typeof prevConv.messageCount === 'number' ? prevConv.messageCount : 0;
  const incomingMsgCount =
    typeof incoming.messageCount === 'number' ? incoming.messageCount : prevMsgCount;

  const seqDelta = incomingSeq > prevSeq ? incomingSeq - prevSeq : 0;
  const msgCountDelta = incomingMsgCount > prevMsgCount ? incomingMsgCount - prevMsgCount : 0;
  const newMessageDelta = seqDelta > 0 ? seqDelta : msgCountDelta;

  const isStaleSeq =
    typeof incoming.lastSeq === 'number' && prevSeq > 0 && incoming.lastSeq < prevSeq;

  const merged: ConversationDto = {
    ...prevConv,
    ...incoming,
    id: prevConv.id,
    lastSeq: Math.max(prevSeq, incomingSeq),
    messageCount: Math.max(prevMsgCount, incomingMsgCount),
    ...(isStaleSeq
      ? {
          lastMessageAtUtc: prevConv.lastMessageAtUtc,
          lastMessageSnippet: prevConv.lastMessageSnippet,
          lastMessageSenderId: prevConv.lastMessageSenderId,
        }
      : {}),
  };

  // Explicit local read/rollback patches emitted by markAsRead / markConversationRead
  // carry only `id` + `unreadCount` without broadcast sequence or tenant metadata.
  const isExplicitReadPatch =
    typeof incoming.unreadCount === 'number' &&
    newMessageDelta === 0 &&
    incoming.lastSeq === undefined &&
    incoming.messageCount === undefined &&
    incoming.tenantId === undefined;

  if (isExplicitReadPatch) {
    return {
      ...merged,
      unreadCount: Math.max(0, incoming.unreadCount!),
    };
  }

  const prevUnread = prevConv.unreadCount ?? 0;
  const isOwn = Boolean(
    incoming.lastMessageSenderId &&
      currentStaffId &&
      incoming.lastMessageSenderId === currentStaffId,
  );
  const isClosed = isConversationClosed(merged);

  let nextUnread = prevUnread;
  if (newMessageDelta > 0) {
    if (!isOwn && !isClosed) {
      nextUnread =
        typeof incoming.unreadCount === 'number' && incoming.unreadCount > prevUnread
          ? incoming.unreadCount
          : prevUnread + newMessageDelta;
    }
  } else if (typeof incoming.unreadCount === 'number' && incoming.unreadCount > prevUnread) {
    nextUnread = incoming.unreadCount;
  }

  return {
    ...merged,
    unreadCount: nextUnread,
  };
}

/**
 * Normalizes a newly broadcast conversation (`conversationCreated`) so inbound threads
 * that already contain messages from another sender (e.g., new patient inquiries) start
 * with an accurate unread count in real time without waiting for a manual refresh.
 */
export function normalizeCreatedConversation(
  conv: ConversationDto,
  currentStaffId?: string | null,
): ConversationDto {
  if (isConversationClosed(conv)) {
    return conv;
  }
  const existingUnread = conv.unreadCount ?? 0;
  if (existingUnread > 0) {
    return conv;
  }
  const messageDepth = Math.max(
    typeof conv.lastSeq === 'number' ? conv.lastSeq : 0,
    typeof conv.messageCount === 'number' ? conv.messageCount : 0,
  );
  if (messageDepth <= 0) {
    return conv;
  }
  const senderId = conv.lastMessageSenderId ?? conv.createdBy;
  const isOwn = Boolean(senderId && currentStaffId && senderId === currentStaffId);
  if (isOwn) {
    return conv;
  }
  return {
    ...conv,
    unreadCount: messageDepth,
  };
}
