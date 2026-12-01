import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TERMINAL_CONVERSATION_STATUSES } from '../../core/conversationFilters';
import { ConversationDto, MessageDto, ParticipantDto } from '../../core/types';
import { useCommsContext } from '../CommsContext';
import { resolveCommsAuthHeaders } from '../internal/authHeaders';
import { TypingParticipant, UseConversationOptions, UseConversationResult } from '../types';

export function useConversation(
  conversationId: string | null,
  options?: UseConversationOptions
): UseConversationResult {
  const {
    client,
    store,
    subscriptionTracker,
    connectionState,
    baseUrl,
    activeTicket,
    refreshTicket,
    staffId
  } = useCommsContext();

  const [conversation, setConversation] = useState<ConversationDto | null>(null);
  const [messages, setMessages] = useState<MessageDto[]>(() =>
    conversationId ? store.getMessages(conversationId) : []
  );
  const [participants, setParticipants] = useState<ParticipantDto[]>([]);
  const [typingParticipants, setTypingParticipants] = useState<TypingParticipant[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    Boolean(conversationId && store.getMessages(conversationId).length === 0)
  );
  const [isLoadingEarlier, setIsLoadingEarlier] = useState<boolean>(false);
  const [hasEarlierMessages, setHasEarlierMessages] = useState<boolean>(false);
  const [error, setError] = useState<Error | null>(null);

  const typingTimeoutRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const oldestCursorRef = useRef<number | null>(null);
  const isLoadingEarlierRef = useRef<boolean>(false);
  const initialPageLoadedForRef = useRef<string | null>(null);
  const PAGE_SIZE = 30;

  // Reset pagination cursors when switching conversations
  useEffect(() => {
    oldestCursorRef.current = null;
    isLoadingEarlierRef.current = false;
    initialPageLoadedForRef.current = null;
    setHasEarlierMessages(false);
    setIsLoadingEarlier(false);
  }, [conversationId]);

  const fetchCursorPage = useCallback(
    async (
      convId: string,
      beforeSeq: number | null,
      limit: number
    ): Promise<{ items: MessageDto[]; hasMore: boolean; nextBeforeSeq: number | null } | null> => {
      if (!baseUrl) return null;
      const cleanBase = baseUrl.replace(/\/$/, '');
      const headers = await resolveCommsAuthHeaders(activeTicket, refreshTicket);
      const qs = new URLSearchParams({ limit: String(limit) });
      if (beforeSeq !== null && beforeSeq > 0) {
        qs.set('beforeSeq', String(beforeSeq));
      }
      const res = await fetch(`${cleanBase}/api/v1/comms/conversations/${convId}/messages?${qs.toString()}`, {
        method: 'GET',
        headers
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        items?: MessageDto[];
        hasMore?: boolean;
        nextBeforeSeq?: number | null;
      };
      if (!data || !Array.isArray(data.items)) return null;
      return {
        items: data.items,
        hasMore: Boolean(data.hasMore),
        nextBeforeSeq: typeof data.nextBeforeSeq === 'number' ? data.nextBeforeSeq : null
      };
    },
    [activeTicket, baseUrl, refreshTicket]
  );

  const refresh = useCallback(async (): Promise<void> => {
    if (!conversationId) return;
    try {
      const current = store.getMessages(conversationId);
      const maxSeq = current.reduce((max, m) => Math.max(max, m.seq), 0);

      // On first load of a thread, fetch only the most recent cursor page (30 latest messages)
      // so deep conversations stay instant and memory-bounded.
      if (maxSeq === 0 && initialPageLoadedForRef.current !== conversationId && baseUrl) {
        try {
          const page = await fetchCursorPage(conversationId, null, PAGE_SIZE);
          if (page) {
            initialPageLoadedForRef.current = conversationId;
            if (page.items.length > 0) {
              store.mergeMessages(conversationId, page.items);
            }
            oldestCursorRef.current =
              page.nextBeforeSeq ?? (page.items.length > 0 ? page.items[0].seq : null);
            setHasEarlierMessages(page.hasMore);
            setError(null);
            return;
          }
        } catch {
          // Fall back cleanly to SignalR catch-up when REST history endpoint is unavailable
        }
      }

      const missed = await client.getMessagesAfterSeq(conversationId, maxSeq);
      if (Array.isArray(missed) && missed.length > 0) {
        store.mergeMessages(conversationId, missed);
      }
      setError(null);
    } catch (err: any) {
      console.warn('refresh messages error:', err);
    } finally {
      setIsLoading(false);
    }
  }, [baseUrl, client, conversationId, fetchCursorPage, store]);

  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  // Fetch conversation metadata from server if baseUrl is present
  useEffect(() => {
    if (!conversationId) {
      setConversation(null);
      return;
    }

    let isMounted = true;
    const fetchConversationDetails = async () => {
      if (!baseUrl) return;
      try {
        const cleanBase = baseUrl.replace(/\/$/, '');
        const headers = await resolveCommsAuthHeaders(activeTicket, refreshTicket);
        const url = `${cleanBase}/api/v1/comms/conversations/${conversationId}`;
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
        try {
          const res = await fetch(url, {
            method: 'GET',
            headers,
            ...(controller ? { signal: controller.signal } : {})
          });
          if (res.ok) {
            const data: ConversationDto = await res.json();
            if (isMounted) {
              setConversation(data);
              if (data.participants && Array.isArray(data.participants)) {
                setParticipants(data.participants);
              }
            }
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      } catch (err) {
        // Non-blocking metadata fetch failure
      }
    };

    fetchConversationDetails();
    return () => {
      isMounted = false;
    };
  }, [activeTicket?.ticket, baseUrl, conversationId, refreshTicket]);

  const markAsRead = useCallback(
    async (overrideLastReadMessageId?: string): Promise<void> => {
      if (!conversationId) return;

      const currentMessages = store.getMessages(conversationId);
      const latestServerMsg = [...currentMessages]
        .reverse()
        .find((m) => !m.messageId.startsWith('opt-'));
      const explicitMsgId =
        typeof overrideLastReadMessageId === 'string' && overrideLastReadMessageId.length > 0
          ? overrideLastReadMessageId
          : undefined;
      const lastReadMessageId = explicitMsgId ?? latestServerMsg?.messageId ?? null;

      setConversation((prev) => (prev ? { ...prev, unreadCount: 0 } : prev));
      client.events.emit('conversationUpdated', {
        id: conversationId,
        unreadCount: 0
      } as ConversationDto);

      if (!baseUrl) {
        Promise.resolve().then(() => {
          client.events.emit('conversationUpdated', {
            id: conversationId,
            unreadCount: 0
          } as ConversationDto);
        });
        return;
      }

      try {
        const cleanBase = baseUrl.replace(/\/$/, '');
        const headers = await resolveCommsAuthHeaders(activeTicket, refreshTicket);
        const res = await fetch(
          `${cleanBase}/api/v1/comms/conversations/${conversationId}/read`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ lastReadMessageId })
          }
        );
        if (res.ok) {
          client.events.emit('conversationUpdated', {
            id: conversationId,
            unreadCount: 0
          } as ConversationDto);
        }
      } catch {
        // Non-blocking read-receipt persistence
      }
    },
    [activeTicket, baseUrl, client, conversationId, refreshTicket, store]
  );

  const markAsReadRef = useRef(markAsRead);
  useEffect(() => {
    markAsReadRef.current = markAsRead;
  }, [markAsRead]);

  // Room subscription retain/release, initial message load, and mark-as-read on mount
  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setIsLoading(false);
      return;
    }

    subscriptionTracker.retainRoom(client, conversationId).catch((err) => {
      console.warn('retainRoom error:', err);
    });

    refreshRef.current().catch(() => {});

    if (options?.markAsReadOnMount !== false) {
      markAsReadRef.current().catch(() => {});
    }

    return () => {
      subscriptionTracker.releaseRoom(client, conversationId).catch((err) => {
        console.warn('releaseRoom error:', err);
      });
    };
  }, [client, conversationId, options?.markAsReadOnMount, subscriptionTracker]);

  // Mark incoming messages as read automatically while conversation is open
  useEffect(() => {
    if (!conversationId || options?.markAsReadOnMount === false) return;

    const unsub = client.events.on('messageReceived', (msg) => {
      if (msg.conversationId !== conversationId) return;
      const isOwn = Boolean(msg.senderId && staffId && msg.senderId === staffId);
      if (!isOwn) {
        markAsReadRef.current(msg.messageId).catch(() => {});
      }
    });

    return () => {
      unsub();
    };
  }, [client, conversationId, options?.markAsReadOnMount, staffId]);

  // Sync when connection connects or reconnects
  useEffect(() => {
    if (!conversationId) return;

    const unsub = client.events.on('connectionStateChanged', (state) => {
      if (state === 'Connected') {
        subscriptionTracker
          .ensureJoined(client, conversationId)
          .catch(() => {})
          .finally(() => {
            refreshRef.current().catch(() => {});
          });
      }
    });

    return () => {
      unsub();
    };
  }, [client, conversationId, subscriptionTracker]);

  // Sync with OptimisticStore
  useEffect(() => {
    if (!conversationId) return;

    const unsub = store.subscribe(() => {
      setMessages([...store.getMessages(conversationId)]);
    });

    return () => {
      unsub();
    };
  }, [conversationId, store]);

  // Hook typing indicators & participant events
  useEffect(() => {
    if (!conversationId) return;

    const unsubPartJoined = client.events.on('participantJoined', (payload) => {
      if (payload.conversationId === conversationId) {
        setParticipants((prev) => {
          if (prev.some((p) => p.userId === payload.participantId)) return prev;
          return [
            ...prev,
            {
              id: payload.participantId,
              userId: payload.participantId,
              displayName: payload.displayName,
              role: payload.role,
              joinedAtUtc: new Date().toISOString()
            }
          ];
        });
      }
    });

    const unsubPartLeft = client.events.on('participantLeft', (payload) => {
      if (payload.conversationId === conversationId) {
        setParticipants((prev) => prev.filter((p) => p.userId !== payload.participantId));
      }
    });

    const unsubConvUpdated = client.events.on('conversationUpdated', (conv) => {
      const targetId = conv.id || (conv as { conversationId?: string }).conversationId;
      if (targetId !== conversationId) return;
      setConversation((prev) => (prev ? { ...prev, ...conv, id: prev.id } : conv));
      if (Array.isArray(conv.participants)) {
        setParticipants(conv.participants);
      }

      if (
        options?.markAsReadOnMount !== false &&
        typeof conv.lastSeq === 'number' &&
        conv.lastSeq > 0
      ) {
        const isOwn = Boolean(
          conv.lastMessageSenderId && staffId && conv.lastMessageSenderId === staffId
        );
        const maxStoreSeq = store
          .getMessages(conversationId)
          .reduce((max, m) => Math.max(max, m.seq), 0);
        if (!isOwn && conv.lastSeq > maxStoreSeq) {
          refreshRef
            .current()
            .catch(() => {})
            .finally(() => {
              markAsReadRef.current().catch(() => {});
            });
        }
      }
    });

    const unsubThreadState = client.events.on('threadStateChanged', (payload) => {
      if (payload.conversationId !== conversationId) return;
      setConversation((prev) => {
        if (!prev) return prev;
        const isTerminal = TERMINAL_CONVERSATION_STATUSES.has(payload.newStatus);
        return {
          ...prev,
          status: payload.newStatus,
          triageDisposition:
            payload.disposition !== undefined ? payload.disposition : prev.triageDisposition,
          assignedStaffId:
            payload.assignedStaffId !== undefined ? payload.assignedStaffId : prev.assignedStaffId,
          assignedStaffName:
            payload.assignedStaffName !== undefined
              ? payload.assignedStaffName
              : prev.assignedStaffName,
          closedAtUtc: isTerminal ? (prev.closedAtUtc ?? new Date().toISOString()) : null,
        };
      });
    });

    return () => {
      unsubPartJoined();
      unsubPartLeft();
      unsubConvUpdated();
      unsubThreadState();
    };
  }, [client, conversationId, options?.markAsReadOnMount, staffId, store]);

  const loadEarlierMessages = useCallback(async (): Promise<void> => {
    if (!conversationId || isLoadingEarlierRef.current || !hasEarlierMessages) return;
    isLoadingEarlierRef.current = true;
    setIsLoadingEarlier(true);
    try {
      const currentMessages = store.getMessages(conversationId);
      const lowestServerSeq = currentMessages.reduce((min, m) => {
        if (m.messageId.startsWith('opt-') || m.seq <= 0) return min;
        return min === 0 ? m.seq : Math.min(min, m.seq);
      }, 0);
      const cursor = oldestCursorRef.current ?? (lowestServerSeq > 0 ? lowestServerSeq : null);

      if (cursor !== null && cursor > 1 && baseUrl) {
        const page = await fetchCursorPage(conversationId, cursor, PAGE_SIZE);
        if (page) {
          if (page.items.length > 0) {
            store.mergeMessages(conversationId, page.items);
          }
          oldestCursorRef.current =
            page.nextBeforeSeq ?? (page.items.length > 0 ? page.items[0].seq : cursor);
          setHasEarlierMessages(page.hasMore && page.items.length > 0);
        } else {
          setHasEarlierMessages(false);
        }
      } else {
        setHasEarlierMessages(false);
      }
    } catch (err: any) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      isLoadingEarlierRef.current = false;
      setIsLoadingEarlier(false);
    }
  }, [baseUrl, conversationId, fetchCursorPage, hasEarlierMessages, store]);

  const sendTypingIndicator = useCallback(
    (isTyping: boolean) => {
      // Broadcast typing status (no-op in offline mode)
    },
    []
  );

  const acknowledgeMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!conversationId) return false;
      try {
        await client.acknowledgeMessage(messageId);
        return true;
      } catch (err: any) {
        setError(err instanceof Error ? err : new Error(String(err)));
        return false;
      }
    },
    [client, conversationId]
  );

  const sendReaction = useCallback(
    async (messageId: string, reaction: string): Promise<void> => {
      if (!conversationId) return;
      try {
        await client.sendReaction(messageId, reaction);
      } catch (err: any) {
        setError(err instanceof Error ? err : new Error(String(err)));
      }
    },
    [client, conversationId]
  );

  const confirmDelivery = useCallback(
    async (messageId: string): Promise<void> => {
      if (!conversationId) return;
      try {
        await client.confirmDelivery(messageId);
      } catch (err: any) {
        setError(err instanceof Error ? err : new Error(String(err)));
      }
    },
    [client, conversationId]
  );

  return {
    conversation,
    messages,
    participants,
    typingParticipants,
    isLoading,
    isLoadingEarlier,
    hasEarlierMessages,
    error,
    loadEarlierMessages,
    sendTypingIndicator,
    markAsRead,
    acknowledgeMessage,
    sendReaction,
    confirmDelivery,
    refresh
  };
}
