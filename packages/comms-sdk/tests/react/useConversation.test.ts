import { describe, expect, it } from 'bun:test';
import { CommsContext, InternalCommsContextValue } from '../../src/react/CommsContext';
import { useConversation } from '../../src/react/hooks/useConversation';
import { OptimisticStore } from '../../src/react/internal/OptimisticStore';
import { SubscriptionTracker } from '../../src/react/internal/SubscriptionTracker';
import { MockCommsClient } from '../mocks/MockCommsClient';
import { createHookHarness } from './hook-test-harness';

function createMockContext(
  client = new MockCommsClient(),
  store = new OptimisticStore(),
  tracker = new SubscriptionTracker(),
  baseUrl = ''
): InternalCommsContextValue {
  return {
    client,
    connectionState: {
      status: 'connected',
      reconnectAttempt: 0,
      lastConnectedAt: new Date(),
      lastDisconnectedAt: null,
      error: null
    },
    activeTicket: { ticket: 'mock', expiresAtUtc: new Date().toISOString() },
    tenantId: 't1',
    facilityId: 'f1',
    staffId: 'staff-42',
    staffDisplayName: 'Dr. Reyes',
    baseUrl,
    connect: async () => {},
    disconnect: async () => {},
    reconnect: async () => {},
    refreshTicket: async () => ({ ticket: 'mock', expiresAtUtc: new Date().toISOString() }),
    store,
    subscriptionTracker: tracker
  };
}

describe('useConversation Hook', () => {
  it('retains room in SubscriptionTracker on mount and releases on unmount', () => {
    const client = new MockCommsClient();
    const tracker = new SubscriptionTracker();
    const store = new OptimisticStore();
    const mockContext = createMockContext(client, store, tracker);

    const contextMap = new Map();
    contextMap.set(CommsContext, mockContext);

    const harness = createHookHarness(() => useConversation('conv-room-1'), {
      contextValues: contextMap
    });

    expect(tracker.getRefCount('conv-room-1')).toBe(1);
    expect(client.joinedRooms.has('conv-room-1')).toBe(true);

    harness.unmount();
    expect(tracker.getRefCount('conv-room-1')).toBe(0);
  });

  it('supports acknowledgeMessage, sendReaction, and confirmDelivery', async () => {
    const client = new MockCommsClient();
    const tracker = new SubscriptionTracker();
    const store = new OptimisticStore();
    const mockContext = createMockContext(client, store, tracker);

    const contextMap = new Map();
    contextMap.set(CommsContext, mockContext);

    const harness = createHookHarness(() => useConversation('conv-room-2'), {
      contextValues: contextMap
    });

    await harness.result.current.acknowledgeMessage('msg-101');
    expect(client.acknowledgedMessageIds).toContain('msg-101');

    await harness.result.current.sendReaction('msg-101', '👍');
    expect(client.sentReactions.some((r) => r.messageId === 'msg-101' && r.reaction === '👍')).toBe(true);

    await harness.result.current.confirmDelivery('msg-101');
    expect(client.confirmedDeliveryMessageIds).toContain('msg-101');
  });

  it('hydrates persisted message history from client.getMessagesAfterSeq on mount', async () => {
    const client = new MockCommsClient();
    const persistedMessages = [
      {
        messageId: 'msg-persisted-1',
        conversationId: 'conv-persisted-1',
        seq: 1,
        senderType: 'Staff',
        senderId: 'staff-1',
        senderDisplayName: 'Dr. Santos',
        contentText: 'Initial lab report received',
        visibility: 'Public',
        requiresAcknowledgement: false,
        isAcknowledged: false,
        acknowledgedAtUtc: null,
        acknowledgedByAccountId: null,
        acknowledgedByName: null,
        attachments: [],
        deliveryState: 'Waiting',
        sentAtUtc: new Date().toISOString()
      },
      {
        messageId: 'msg-persisted-2',
        conversationId: 'conv-persisted-1',
        seq: 2,
        senderType: 'Staff',
        senderId: 'staff-2',
        senderDisplayName: 'Nurse Joy',
        contentText: 'Vitals charted: BP 120/80',
        visibility: 'Public',
        requiresAcknowledgement: false,
        isAcknowledged: false,
        acknowledgedAtUtc: null,
        acknowledgedByAccountId: null,
        acknowledgedByName: null,
        attachments: [],
        deliveryState: 'Received',
        sentAtUtc: new Date().toISOString()
      }
    ];

    client.getMessagesAfterSeq = async (convId: string, seq: number) => {
      if (convId === 'conv-persisted-1') return persistedMessages as any;
      return [];
    };

    const tracker = new SubscriptionTracker();
    const store = new OptimisticStore();
    const mockContext = createMockContext(client, store, tracker);

    const contextMap = new Map();
    contextMap.set(CommsContext, mockContext);

    const harness = createHookHarness(() => useConversation('conv-persisted-1'), {
      contextValues: contextMap
    });

    // Allow async refresh on mount to resolve
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(harness.result.current.messages.length).toBe(2);
    expect(harness.result.current.messages[0].contentText).toBe('Initial lab report received');
    expect(harness.result.current.messages[1].contentText).toBe('Vitals charted: BP 120/80');
  });

  it('fetches conversation metadata from baseUrl /api/v1/comms/conversations/:id', async () => {
    const originalFetch = globalThis.fetch;
    const mockConv = {
      id: 'conv-meta-99',
      tenantId: 't1',
      facilityId: 'f1',
      scope: 'Facility',
      kind: 'General',
      title: 'Emergency Response Channel',
      status: 'Submitted',
      isEmergencyConfirmed: true,
      isLocalOnly: false,
      reopenCount: 0,
      messageCount: 5,
      lastSeq: 5,
      createdAtUtc: new Date().toISOString(),
      participants: []
    };

    globalThis.fetch = (async (url: string) => {
      if (url.includes('/api/v1/comms/conversations/conv-meta-99')) {
        return {
          ok: true,
          status: 200,
          json: async () => mockConv
        };
      }
      return { ok: false, status: 404 };
    }) as any;

    try {
      const client = new MockCommsClient();
      const tracker = new SubscriptionTracker();
      const store = new OptimisticStore();
      const mockContext = createMockContext(client, store, tracker, 'https://comms.test');

      const contextMap = new Map();
      contextMap.set(CommsContext, mockContext);

      const harness = createHookHarness(() => useConversation('conv-meta-99'), {
        contextValues: contextMap
      });

      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(harness.result.current.conversation).not.toBeNull();
      expect(harness.result.current.conversation?.title).toBe('Emergency Response Channel');
      expect(harness.result.current.conversation?.isEmergencyConfirmed).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('auto-marks conversation read on mount and on incoming messageReceived while open, emitting conversationUpdated (#158)', async () => {
    const originalFetch = globalThis.fetch;
    const readCalls: Array<{ url: string; body: any }> = [];

    globalThis.fetch = (async (url: string, options: any) => {
      if (url.endsWith('/read') && options?.method === 'POST') {
        readCalls.push({ url, body: options?.body ? JSON.parse(options.body) : null });
        return new Response(JSON.stringify({ conversationId: 'conv-open-1', unreadCount: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({
        id: 'conv-open-1',
        tenantId: 't1',
        facilityId: 'f1',
        scope: 'Direct',
        kind: 'Direct',
        title: 'Dr. Santos',
        status: 'Submitted',
        isEmergencyConfirmed: false,
        isLocalOnly: false,
        reopenCount: 0,
        messageCount: 1,
        unreadCount: 2,
        lastSeq: 1,
        createdAtUtc: new Date().toISOString(),
        createdBy: 'staff-42',
        participants: []
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }) as any;

    try {
      const client = new MockCommsClient();
      const tracker = new SubscriptionTracker();
      const store = new OptimisticStore();
      const mockContext = createMockContext(client, store, tracker, 'https://comms.test');

      const updatedEvents: any[] = [];
      client.events.on('conversationUpdated', (conv) => {
        updatedEvents.push(conv);
      });

      const contextMap = new Map();
      contextMap.set(CommsContext, mockContext);

      const harness = createHookHarness(() => useConversation('conv-open-1'), {
        contextValues: contextMap
      });

      await new Promise((resolve) => setTimeout(resolve, 20));

      // Mount auto-marked read
      expect(readCalls.some((c) => c.url.endsWith('/api/v1/comms/conversations/conv-open-1/read'))).toBe(true);
      expect(updatedEvents.some((e) => e.id === 'conv-open-1' && e.unreadCount === 0)).toBe(true);

      const mountReadCount = readCalls.length;

      // Incoming message from other sender while open triggers another POST /read with that messageId
      client.events.emit('messageReceived', {
        messageId: 'msg-incoming-77',
        conversationId: 'conv-open-1',
        seq: 2,
        clientMessageId: 'c77',
        senderType: 'Staff',
        senderId: 'staff-other-9',
        senderDisplayName: 'Dr. Santos',
        contentText: 'Lab result attached',
        visibility: 'Public',
        requiresAcknowledgement: false,
        isAcknowledged: false,
        acknowledgedAtUtc: null,
        acknowledgedByAccountId: null,
        acknowledgedByName: null,
        attachments: [],
        deliveryState: 'Waiting',
        sentAtUtc: new Date().toISOString()
      });

      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(readCalls.length).toBeGreaterThan(mountReadCount);
      expect(readCalls[readCalls.length - 1].body).toEqual({ lastReadMessageId: 'msg-incoming-77' });

      harness.unmount();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('skips automatic POST /read when markAsReadOnMount is false', async () => {
    const originalFetch = globalThis.fetch;
    const readCalls: string[] = [];

    globalThis.fetch = (async (url: string, options: any) => {
      if (url.endsWith('/read') && options?.method === 'POST') {
        readCalls.push(url);
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as any;

    try {
      const client = new MockCommsClient();
      const tracker = new SubscriptionTracker();
      const store = new OptimisticStore();
      const mockContext = createMockContext(client, store, tracker, 'https://comms.test');

      const contextMap = new Map();
      contextMap.set(CommsContext, mockContext);

      const harness = createHookHarness(
        () => useConversation('conv-no-auto-read', { markAsReadOnMount: false }),
        { contextValues: contextMap }
      );

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(readCalls.length).toBe(0);

      harness.unmount();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('updates conversation state in real time on conversationUpdated and threadStateChanged (#282)', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          id: 'conv-live-282',
          tenantId: 't1',
          facilityId: 'f1',
          scope: 'PatientFacility',
          kind: 'PatientTriage',
          title: 'Patient Inquiry',
          status: 'WithTriage',
          isEmergencyConfirmed: false,
          isLocalOnly: false,
          reopenCount: 0,
          messageCount: 1,
          lastSeq: 1,
          createdAtUtc: '2026-11-25T00:00:00Z',
          createdBy: 'patient-1',
          closedAtUtc: null,
          participants: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as any;

    try {
      const client = new MockCommsClient();
      const tracker = new SubscriptionTracker();
      const store = new OptimisticStore();
      const mockContext = createMockContext(client, store, tracker, 'https://comms.test');

      const contextMap = new Map();
      contextMap.set(CommsContext, mockContext);

      const harness = createHookHarness(
        () => useConversation('conv-live-282', { markAsReadOnMount: false }),
        { contextValues: contextMap }
      );

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(harness.result.current.conversation?.status).toBe('WithTriage');
      expect(harness.result.current.conversation?.closedAtUtc).toBeNull();

      // Transition via threadStateChanged (e.g. Answered)
      client.events.emit('threadStateChanged', {
        conversationId: 'conv-live-282',
        newStatus: 'Answered',
        disposition: 'Answered',
      });
      expect(harness.result.current.conversation?.status).toBe('Answered');
      expect(harness.result.current.conversation?.triageDisposition).toBe('Answered');
      expect(harness.result.current.conversation?.closedAtUtc).toBeTruthy();

      // Transition via conversationUpdated (e.g. Reopened)
      client.events.emit('conversationUpdated', {
        id: 'conv-live-282',
        tenantId: 't1',
        facilityId: 'f1',
        scope: 'PatientFacility',
        kind: 'PatientTriage',
        status: 'WithTriage',
        triageDisposition: null,
        isEmergencyConfirmed: false,
        isLocalOnly: false,
        reopenCount: 1,
        messageCount: 2,
        lastSeq: 2,
        createdAtUtc: '2026-11-25T00:00:00Z',
        createdBy: 'patient-1',
        closedAtUtc: null,
        participants: [],
      });
      expect(harness.result.current.conversation?.status).toBe('WithTriage');
      expect(harness.result.current.conversation?.closedAtUtc).toBeNull();
      expect(harness.result.current.conversation?.reopenCount).toBe(1);

      harness.unmount();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('hydrates newest cursor page via GET /messages?limit=30 and prepends earlier pages chronologically via beforeSeq', async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    let releaseSecondPage: (() => void) | null = null;

    const makeMsg = (seq: number) => ({
      messageId: `msg-${seq}`,
      conversationId: 'conv-paged-1',
      seq,
      clientMessageId: `client-${seq}`,
      senderType: 'Staff',
      senderId: 'staff-1',
      senderDisplayName: 'Dr. Santos',
      contentText: `Message #${seq}`,
      visibility: 'Public',
      requiresAcknowledgement: false,
      isAcknowledged: false,
      attachments: [],
      deliveryState: 'Received',
      sentAtUtc: new Date(Date.UTC(2026, 11, 1, 10, seq, 0)).toISOString(),
    });

    globalThis.fetch = (async (url: string) => {
      requestedUrls.push(url);
      if (url.includes('/messages?') && url.includes('beforeSeq=31')) {
        // Hold second page briefly so we can assert isLoadingEarlier === true while in-flight
        await new Promise<void>((resolve) => {
          releaseSecondPage = resolve;
        });
        return new Response(
          JSON.stringify({
            items: Array.from({ length: 10 }, (_, idx) => makeMsg(21 + idx)),
            hasMore: false,
            nextBeforeSeq: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/messages?limit=30')) {
        return new Response(
          JSON.stringify({
            items: Array.from({ length: 10 }, (_, idx) => makeMsg(31 + idx)),
            hasMore: true,
            nextBeforeSeq: 31,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          id: 'conv-paged-1',
          tenantId: 't1',
          facilityId: 'f1',
          scope: 'Direct',
          kind: 'Direct',
          title: 'Dr. Santos',
          status: 'Submitted',
          isEmergencyConfirmed: false,
          isLocalOnly: false,
          reopenCount: 0,
          messageCount: 20,
          lastSeq: 40,
          createdAtUtc: '2026-12-01T00:00:00Z',
          createdBy: 'staff-1',
          participants: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    try {
      const client = new MockCommsClient();
      const tracker = new SubscriptionTracker();
      const store = new OptimisticStore();
      const mockContext = createMockContext(client, store, tracker, 'https://comms.test');
      const contextMap = new Map();
      contextMap.set(CommsContext, mockContext);

      const harness = createHookHarness(
        () => useConversation('conv-paged-1', { markAsReadOnMount: false }),
        { contextValues: contextMap }
      );

      await new Promise((resolve) => setTimeout(resolve, 25));

      expect(requestedUrls.some((u) => u.endsWith('/api/v1/comms/conversations/conv-paged-1/messages?limit=30'))).toBe(true);
      expect(harness.result.current.messages.map((m) => m.seq)).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40]);
      expect(harness.result.current.hasEarlierMessages).toBe(true);
      expect(harness.result.current.isLoadingEarlier).toBe(false);

      // Trigger cursor backread
      const loadPromise = harness.result.current.loadEarlierMessages();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(harness.result.current.isLoadingEarlier).toBe(true);

      // Resolve earlier page and verify chronological prepend + indicator reset
      releaseSecondPage?.();
      await loadPromise;
      await new Promise((resolve) => setTimeout(resolve, 15));

      expect(requestedUrls.some((u) => u.endsWith('/api/v1/comms/conversations/conv-paged-1/messages?limit=30&beforeSeq=31'))).toBe(true);
      expect(harness.result.current.isLoadingEarlier).toBe(false);
      expect(harness.result.current.hasEarlierMessages).toBe(false);
      expect(harness.result.current.messages.map((m) => m.seq)).toEqual(
        Array.from({ length: 20 }, (_, i) => 21 + i)
      );

      harness.unmount();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('synchronously switches to cached messages and guards stale in-flight refresh when conversationId changes in-place (#362)', async () => {
    const client = new MockCommsClient();
    const tracker = new SubscriptionTracker();
    const store = new OptimisticStore();

    const makeDto = (conversationId: string, seq: number) => ({
      messageId: `${conversationId}-msg-${seq}`,
      conversationId,
      seq,
      clientMessageId: `client-${conversationId}-${seq}`,
      senderType: 'Staff' as const,
      senderId: 'staff-1',
      senderDisplayName: 'Dr. Santos',
      contentText: `${conversationId} message ${seq}`,
      visibility: 'Public' as const,
      requiresAcknowledgement: false,
      isAcknowledged: false,
      acknowledgedAtUtc: null,
      acknowledgedByAccountId: null,
      acknowledgedByName: null,
      attachments: [],
      deliveryState: 'Received' as const,
      sentAtUtc: new Date(Date.UTC(2026, 11, 1, 10, seq, 0)).toISOString(),
    });

    // Pre-cache Thread A (10 msgs) and Thread B (4 msgs); leave Thread C uncached
    store.mergeMessages('conv-switch-a', Array.from({ length: 10 }, (_, i) => makeDto('conv-switch-a', i + 1)));
    store.mergeMessages('conv-switch-b', Array.from({ length: 4 }, (_, i) => makeDto('conv-switch-b', i + 1)));

    let releaseThreadCRefresh: (() => void) | null = null;
    client.getMessagesAfterSeq = async (convId: string) => {
      if (convId === 'conv-switch-c') {
        await new Promise<void>((resolve) => {
          releaseThreadCRefresh = resolve;
        });
        return [makeDto('conv-switch-c', 1), makeDto('conv-switch-c', 2)];
      }
      // Cached threads have 0 missed messages -> store.mergeMessages will NOT be called
      return [];
    };

    const mockContext = createMockContext(client, store, tracker);
    const contextMap = new Map();
    contextMap.set(CommsContext, mockContext);

    const harness = createHookHarness(
      (convId: string) => useConversation(convId, { markAsReadOnMount: false }),
      { initialProps: 'conv-switch-a', contextValues: contextMap }
    );

    expect(harness.result.current.messages).toHaveLength(10);
    expect(harness.result.current.isLoading).toBe(false);

    // 1. Switch in-place from Thread A (10 msgs) to already-cached Thread B (4 msgs, 0 missed)
    harness.rerender('conv-switch-b');
    expect(harness.result.current.messages).toHaveLength(4);
    expect(harness.result.current.messages[0].conversationId).toBe('conv-switch-b');
    expect(harness.result.current.messages[3].messageId).toBe('conv-switch-b-msg-4');
    expect(harness.result.current.isLoading).toBe(false);

    // 2. Switch in-place to uncached Thread C -> immediately shows empty + isLoading=true
    harness.rerender('conv-switch-c');
    expect(harness.result.current.messages).toHaveLength(0);
    expect(harness.result.current.isLoading).toBe(true);

    // Switch away to Thread A while Thread C's refresh is still in-flight, then switch to another uncached Thread D
    let releaseThreadDRefresh: (() => void) | null = null;
    const origGet = client.getMessagesAfterSeq;
    client.getMessagesAfterSeq = async (convId: string, afterSeq: number) => {
      if (convId === 'conv-switch-d') {
        await new Promise<void>((resolve) => {
          releaseThreadDRefresh = resolve;
        });
        return [makeDto('conv-switch-d', 1)];
      }
      return origGet(convId, afterSeq);
    };

    harness.rerender('conv-switch-d');
    expect(harness.result.current.messages).toHaveLength(0);
    expect(harness.result.current.isLoading).toBe(true);

    // Resolving stale Thread C refresh MUST NOT clear isLoading on Thread D or leak Thread C messages
    releaseThreadCRefresh?.();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(harness.result.current.isLoading).toBe(true);
    expect(harness.result.current.messages).toHaveLength(0);

    // Resolving Thread D refresh populates Thread D and clears isLoading
    releaseThreadDRefresh?.();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(harness.result.current.isLoading).toBe(false);
    expect(harness.result.current.messages.map((m) => m.messageId)).toEqual(['conv-switch-d-msg-1']);

    harness.unmount();
  });
});
