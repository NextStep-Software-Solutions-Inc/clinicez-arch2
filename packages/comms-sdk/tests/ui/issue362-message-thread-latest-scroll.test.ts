import { beforeAll, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import type { MessageThreadProps, ThreadMessage } from '../../src/native-ui/types';

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  View: 'div',
  Text: 'span',
  Image: 'img',
  TouchableOpacity: 'button',
  Pressable: 'button',
  TextInput: 'input',
  ScrollView: 'ScrollView',
  ActivityIndicator: 'div',
  Modal: (props: any) => (props.visible ? React.createElement('div', { ...props }) : null),
  Dimensions: { get: () => ({ width: 1280, height: 800 }) },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  StyleSheet: {
    create: (styles: any) => styles,
    flatten: (s: any) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s || {}),
  },
}));

let NativeMessageThread: React.FC<MessageThreadProps>;

beforeAll(async () => {
  const mod = await import('../../src/native-ui/MessageThread');
  NativeMessageThread = mod.MessageThread;
});

function makeMessages(
  conversationId: string,
  count: number,
  options?: {
    startSeq?: number;
    idPrefix?: string;
    senderId?: string;
    senderType?: ThreadMessage['senderType'];
    state?: ThreadMessage['state'];
  }
): ThreadMessage[] {
  const startSeq = options?.startSeq ?? 1;
  const idPrefix = options?.idPrefix ?? conversationId;
  const senderId = options?.senderId ?? 'staff-other';
  const senderType = options?.senderType ?? 'Staff';
  const state = options?.state ?? 'Received';

  return Array.from({ length: count }, (_, idx) => {
    const seq = startSeq + idx;
    return {
      id: `${idPrefix}-msg-${seq}`,
      seq,
      conversationId,
      senderType,
      senderId,
      senderDisplayName: senderType === 'Patient' ? 'Patient One' : 'Dr. Santos',
      contentText: `Message #${seq} in ${conversationId}`,
      visibility: 'Public',
      state,
      clientSentAtUtc: new Date(Date.UTC(2026, 11, 1, 9, Math.floor(seq / 60), seq % 60)).toISOString(),
    };
  });
}

function findElement(element: any, predicate: (el: any) => boolean): any | null {
  if (!element) return null;
  if (Array.isArray(element)) {
    for (const child of element) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (typeof element === 'object' && predicate(element)) {
    return element;
  }
  if (element?.props?.children) {
    return findElement(element.props.children, predicate);
  }
  return null;
}

function getTextContent(element: any): string {
  if (!element) return '';
  if (typeof element === 'string') return element;
  if (typeof element === 'number') return String(element);
  if (Array.isArray(element)) return element.map(getTextContent).join('');
  if (element?.props?.children) return getTextContent(element.props.children);
  return '';
}

interface ScrollCall {
  animated: boolean;
}

/**
 * Stateful component harness that mirrors React's real commit order:
 * render -> attach/detach ScrollView ref -> run layout/passive effects.
 */
function mountMessageThread(initialProps: MessageThreadProps) {
  let stateSlots: any[] = [];
  let slotIndex = 0;
  let effectSlots: Array<{ fn: () => any; cleanup?: any; deps: any[]; hasChanged: boolean }> = [];
  let effectIndex = 0;
  let refSlots: Array<{ current: any }> = [];
  let refIndex = 0;
  let memoSlots: Array<{ value: any; deps: any[] }> = [];
  let memoIndex = 0;
  let currentProps = initialProps;
  let tree: any = null;

  const scrollCalls: ScrollCall[] = [];
  const mockScrollNode = {
    scrollToEnd: (opts?: { animated?: boolean }) => {
      scrollCalls.push({ animated: opts?.animated !== false });
    },
  };
  let lastAttachedScrollRef: { current: any } | null = null;

  const mockHooks: any = {
    useState: (initial: any) => {
      const idx = slotIndex++;
      if (stateSlots.length <= idx) {
        stateSlots.push(typeof initial === 'function' ? initial() : initial);
      }
      const setState = (newVal: any) => {
        const nextVal = typeof newVal === 'function' ? newVal(stateSlots[idx]) : newVal;
        if (stateSlots[idx] !== nextVal) {
          stateSlots[idx] = nextVal;
          scheduleRender();
        }
      };
      return [stateSlots[idx], setState];
    },
    useRef: (initial: any) => {
      const idx = refIndex++;
      if (refSlots.length <= idx) {
        refSlots.push({ current: initial });
      }
      return refSlots[idx];
    },
    useCallback: (fn: any, deps: any[]) => mockHooks.useMemo(() => fn, deps),
    useMemo: (fn: any, deps: any[]) => {
      const idx = memoIndex++;
      const prev = memoSlots[idx];
      const hasChanged = !prev || !deps || deps.some((d, i) => d !== prev.deps[i]);
      if (hasChanged) {
        const value = fn();
        memoSlots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useEffect: (fn: any, deps: any[]) => {
      const idx = effectIndex++;
      const prev = effectSlots[idx];
      const hasChanged = !prev || !deps || deps.some((d, i) => d !== prev?.deps[i]);
      effectSlots[idx] = { fn, deps, hasChanged, cleanup: prev?.cleanup };
    },
    useLayoutEffect: (fn: any, deps: any[]) => mockHooks.useEffect(fn, deps),
    useContext: (context: any) => context?._currentValue,
  };

  let isRendering = false;
  let hasPendingRender = false;

  function scheduleRender() {
    if (isRendering) {
      hasPendingRender = true;
      return;
    }
    render();
  }

  function findScrollView(el: any) {
    return findElement(
      el,
      (node) =>
        typeof node?.props?.onScroll === 'function' &&
        typeof node?.props?.onContentSizeChange === 'function'
    );
  }

  function syncScrollViewRef(renderedTree: any) {
    const sv = findScrollView(renderedTree);
    const refObj = sv?.props?.ref ?? sv?.ref ?? null;
    if (refObj && typeof refObj === 'object') {
      refObj.current = mockScrollNode;
      lastAttachedScrollRef = refObj;
    } else if (lastAttachedScrollRef) {
      lastAttachedScrollRef.current = null;
      lastAttachedScrollRef = null;
    }
  }

  function render() {
    if (isRendering) return;
    isRendering = true;
    try {
      do {
        hasPendingRender = false;
        slotIndex = 0;
        effectIndex = 0;
        refIndex = 0;
        memoIndex = 0;

        const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
        const prevDispatcher = internals ? internals.H : null;
        if (internals) {
          internals.H = mockHooks;
        }
        try {
          tree = NativeMessageThread(currentProps);
        } finally {
          if (internals) {
            internals.H = prevDispatcher;
          }
        }

        // Commit phase: attach or detach ScrollView ref before running effects
        syncScrollViewRef(tree);

        for (const eff of effectSlots) {
          if (eff.hasChanged) {
            eff.hasChanged = false;
            if (typeof eff.cleanup === 'function') {
              eff.cleanup();
            }
            eff.cleanup = eff.fn();
          }
        }
      } while (hasPendingRender);
    } finally {
      isRendering = false;
    }
  }

  render();

  return {
    get tree() {
      return tree;
    },
    get scrollCalls() {
      return scrollCalls;
    },
    clearScrollCalls() {
      scrollCalls.length = 0;
    },
    getScrollView() {
      return findScrollView(tree);
    },
    getNewMessagesPill() {
      return findElement(tree, (el) => el?.props?.accessibilityLabel === 'Scroll to new messages');
    },
    getLoadMoreButton() {
      return findElement(
        tree,
        (el) => typeof el?.props?.onPress === 'function' && getTextContent(el).includes('Load earlier messages')
      );
    },
    getMessageInput() {
      return findElement(tree, (el) => el?.props?.accessibilityLabel === 'Message input field');
    },
    getSendButton() {
      return findElement(tree, (el) => el?.props?.accessibilityLabel === 'Send message');
    },
    rerender(nextProps: Partial<MessageThreadProps>) {
      currentProps = { ...currentProps, ...nextProps };
      render();
    },
    unmount() {
      for (const eff of effectSlots) {
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
        }
      }
    },
  };
}

function baseProps(overrides: Partial<MessageThreadProps> = {}): MessageThreadProps {
  return {
    conversationId: 'conv-a',
    conversationTitle: 'Dr. Santos',
    conversationScope: 'Direct',
    messages: makeMessages('conv-a', 20),
    currentUserId: 'staff-me',
    viewerType: 'Staff',
    onSendMessage: async () => {},
    onResendMessage: async () => {},
    ...overrides,
  };
}

describe('Issue #362 — MessageThread default latest message view & scroll lifecycle', () => {
  it('snaps immediately to bottom (animated: false) on mount with cached/already-hydrated messages and completes via onContentSizeChange', () => {
    const onLoadMoreHistory = mock(() => {});
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-cached',
        messages: makeMessages('conv-cached', 25),
        isLoading: false,
        hasMoreHistory: true,
        onLoadMoreHistory,
      })
    );

    // Mount immediately invokes non-animated scrollToEnd even though prevMessagesCountRef started at 25
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);

    const sv = mounted.getScrollView();
    expect(sv).not.toBeNull();

    // Synthetic y=0 scroll before content measurement must NOT trigger top auto-pagination
    sv.props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 0 },
        contentSize: { height: 2200 },
      },
    });
    expect(onLoadMoreHistory).not.toHaveBeenCalled();

    // Native layout finishes measuring content height -> snaps again (animated: false) and clears initial pending flag
    sv.props.onContentSizeChange(420, 2200);
    expect(mounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);

    mounted.unmount();
  });

  it('snaps to bottom after async hydration even when messages populate before isLoading flips false', () => {
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-async',
        messages: [],
        isLoading: true,
      })
    );

    // ScrollView is unmounted while loading skeleton is shown
    expect(mounted.getScrollView()).toBeNull();
    expect(mounted.scrollCalls).toHaveLength(0);

    // Render 2a: messages arrive while isLoading is still true (ScrollView still unmounted)
    const loadedMessages = makeMessages('conv-async', 18);
    mounted.rerender({ messages: loadedMessages, isLoading: true });
    expect(mounted.getScrollView()).toBeNull();
    expect(mounted.scrollCalls).toHaveLength(0);

    // Render 2b: isLoading becomes false -> ScrollView mounts and immediately snaps to bottom!
    mounted.rerender({ messages: loadedMessages, isLoading: false });
    expect(mounted.getScrollView()).not.toBeNull();
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);

    // onContentSizeChange completes native layout positioning
    mounted.getScrollView().props.onContentSizeChange(400, 1650);
    expect(mounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);

    mounted.unmount();
  });

  it('resets state and snaps to bottom when switching conversationId without remounting (fewer, equal, more, and empty-then-loaded)', () => {
    const onLoadMoreHistory = mock(() => {});
    const threadAMsgs = makeMessages('conv-a', 20);
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-a',
        messages: threadAMsgs,
        hasMoreHistory: true,
        onLoadMoreHistory,
      })
    );
    mounted.getScrollView().props.onContentSizeChange(420, 1800);

    // User scrolls up in Thread A and receives an incoming message -> "New messages" pill appears
    mounted.getScrollView().props.onScrollBeginDrag();
    mounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 300 },
        contentSize: { height: 1800 },
      },
    });
    mounted.rerender({
      messages: [...threadAMsgs, ...makeMessages('conv-a', 1, { startSeq: 21 })],
    });
    expect(mounted.getNewMessagesPill()).not.toBeNull();
    mounted.clearScrollCalls();

    // 1. Switch to Thread B with FEWER messages (21 -> 5) without remounting
    const threadBMsgs = makeMessages('conv-b', 5);
    mounted.rerender({ conversationId: 'conv-b', messages: threadBMsgs });
    expect(mounted.getNewMessagesPill()).toBeNull();
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);

    // Clamped y=0 scroll on switch must NOT auto-load earlier history
    mounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 0 },
        contentSize: { height: 900 },
      },
    });
    expect(onLoadMoreHistory).not.toHaveBeenCalled();

    mounted.getScrollView().props.onContentSizeChange(420, 900);
    expect(mounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);

    // 2. Switch to Thread C with EQUAL message count (5 -> 5)
    mounted.clearScrollCalls();
    mounted.rerender({ conversationId: 'conv-c', messages: makeMessages('conv-c', 5) });
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);
    mounted.getScrollView().props.onContentSizeChange(420, 920);
    expect(mounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);

    // 3. Switch to Thread D with MORE messages and different firstId (5 -> 25) -> MUST NOT misclassify as prependedEarlier!
    mounted.clearScrollCalls();
    mounted.rerender({ conversationId: 'conv-d', messages: makeMessages('conv-d', 25) });
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);
    mounted.getScrollView().props.onContentSizeChange(420, 2400);
    expect(mounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);

    // 4. Switch to uncached Thread E (empty + loading -> then 12 messages load)
    mounted.clearScrollCalls();
    mounted.rerender({ conversationId: 'conv-e', messages: [], isLoading: true });
    expect(mounted.getScrollView()).toBeNull();
    expect(mounted.scrollCalls).toHaveLength(0);

    mounted.rerender({ conversationId: 'conv-e', messages: makeMessages('conv-e', 12), isLoading: false });
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);
    mounted.getScrollView().props.onContentSizeChange(420, 1200);
    expect(mounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);

    mounted.unmount();
  });

  it('preserves scroll position and NEVER force-scrolls to bottom when loading earlier messages via button click or top scroll', () => {
    const onLoadMoreHistory = mock(() => {});
    const initialMsgs = makeMessages('conv-paged', 15, { startSeq: 21 });
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-paged',
        messages: initialMsgs,
        hasMoreHistory: true,
        isLoadingMoreHistory: false,
        onLoadMoreHistory,
      })
    );
    mounted.getScrollView().props.onContentSizeChange(420, 1500);
    mounted.clearScrollCalls();

    // User clicks "Load earlier messages"
    const loadMoreBtn = mounted.getLoadMoreButton();
    expect(loadMoreBtn).not.toBeNull();
    loadMoreBtn.props.onPress();
    expect(onLoadMoreHistory).toHaveBeenCalledTimes(1);

    // Loading starts, then 20 earlier messages prepend (seq 1..20 + 21..35)
    mounted.rerender({ isLoadingMoreHistory: true });
    const earlierMsgs = makeMessages('conv-paged', 20, { startSeq: 1 });
    mounted.rerender({
      messages: [...earlierMsgs, ...initialMsgs],
      isLoadingMoreHistory: false,
      hasMoreHistory: false,
    });

    // Content size increases due to prepended history -> MUST NOT scroll to bottom!
    mounted.getScrollView().props.onContentSizeChange(420, 3400);
    expect(mounted.scrollCalls).toHaveLength(0);
    expect(mounted.getNewMessagesPill()).toBeNull();

    mounted.unmount();
  });

  it('smooth-scrolls for incoming messages while near bottom, and shows "New messages" pill without yanking when scrolled up', async () => {
    const initialMsgs = makeMessages('conv-live', 15);
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-live',
        messages: initialMsgs,
      })
    );
    mounted.getScrollView().props.onContentSizeChange(420, 1500);
    mounted.clearScrollCalls();

    // 1. Incoming message while pinned near bottom -> smooth scroll via onContentSizeChange
    const withMsg16 = [...initialMsgs, ...makeMessages('conv-live', 1, { startSeq: 16 })];
    mounted.rerender({ messages: withMsg16 });
    mounted.getScrollView().props.onContentSizeChange(420, 1590);
    expect(mounted.scrollCalls).toEqual([{ animated: true }]);
    expect(mounted.getNewMessagesPill()).toBeNull();

    // 2. Incoming message while near bottom without immediate onContentSizeChange -> 40ms fallback timer smooth-scrolls
    mounted.clearScrollCalls();
    const withMsg17 = [...withMsg16, ...makeMessages('conv-live', 1, { startSeq: 17 })];
    mounted.rerender({ messages: withMsg17 });
    await new Promise((r) => setTimeout(r, 60));
    expect(mounted.scrollCalls).toEqual([{ animated: true }]);

    // 3. User scrolls up to read older messages
    mounted.clearScrollCalls();
    mounted.getScrollView().props.onScrollBeginDrag();
    mounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 220 },
        contentSize: { height: 1680 },
      },
    });

    // Incoming message from another participant arrives while scrolled up -> MUST NOT yank scroll!
    const withMsg18 = [...withMsg17, ...makeMessages('conv-live', 1, { startSeq: 18, senderId: 'staff-other' })];
    mounted.rerender({ messages: withMsg18 });
    mounted.getScrollView().props.onContentSizeChange(420, 1770);
    await new Promise((r) => setTimeout(r, 60));
    expect(mounted.scrollCalls).toHaveLength(0);

    // "New messages" pill appears and clicking it smoothly scrolls to bottom
    const pill = mounted.getNewMessagesPill();
    expect(pill).not.toBeNull();
    pill.props.onPress();
    expect(mounted.scrollCalls).toEqual([{ animated: true }]);
    expect(mounted.getNewMessagesPill()).toBeNull();

    mounted.unmount();
  });

  it('smoothly scrolls to bottom when the current user sends a reply while scrolled up (composer or quick-reply optimistic send)', async () => {
    const initialMsgs = makeMessages('conv-send', 15);
    let currentMsgs = initialMsgs;
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-send',
        currentUserId: 'staff-me',
        messages: initialMsgs,
        onSendMessage: async (text) => {
          currentMsgs = [
            ...currentMsgs,
            ...makeMessages('conv-send', 1, {
              startSeq: currentMsgs.length + 1,
              senderId: 'staff-me',
              senderType: 'Staff',
              state: 'Waiting',
            }).map((m) => ({ ...m, contentText: text })),
          ];
          mounted.rerender({ messages: currentMsgs });
        },
      })
    );
    mounted.getScrollView().props.onContentSizeChange(420, 1500);

    // Scroll up away from bottom
    mounted.getScrollView().props.onScrollBeginDrag();
    mounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 180 },
        contentSize: { height: 1500 },
      },
    });
    mounted.clearScrollCalls();

    // 1. Composer send while scrolled up
    mounted.getMessageInput().props.onChangeText('On my way now');
    await mounted.getSendButton().props.onPress();
    mounted.getScrollView().props.onContentSizeChange(420, 1590);
    expect(mounted.scrollCalls).toEqual([{ animated: true }]);
    expect(mounted.getNewMessagesPill()).toBeNull();

    // 2. Scroll up again and send via external quick-reply pill (optimistic state='Sending' from currentUserId)
    mounted.getScrollView().props.onScrollBeginDrag();
    mounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 180 },
        contentSize: { height: 1590 },
      },
    });
    mounted.clearScrollCalls();

    currentMsgs = [
      ...currentMsgs,
      ...makeMessages('conv-send', 1, {
        startSeq: currentMsgs.length + 1,
        senderId: 'staff-me',
        senderType: 'Staff',
        state: 'Sending',
      }),
    ];
    mounted.rerender({ messages: currentMsgs });
    mounted.getScrollView().props.onContentSizeChange(420, 1680);
    expect(mounted.scrollCalls).toEqual([{ animated: true }]);
    expect(mounted.getNewMessagesPill()).toBeNull();

    mounted.unmount();
  });

  it('re-pins bottom on image thumbnail height growth and viewport shrink ONLY when pinned at bottom (never when scrolled up)', () => {
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-media',
        messages: makeMessages('conv-media', 12),
      })
    );
    mounted.getScrollView().props.onLayout({ nativeEvent: { layout: { width: 420, height: 640 } } });
    mounted.getScrollView().props.onContentSizeChange(420, 1600);
    mounted.clearScrollCalls();

    // Image thumbnail finishes decoding while pinned at bottom (1600 -> 1820) -> snaps to keep latest message visible
    mounted.getScrollView().props.onContentSizeChange(420, 1820);
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);

    // Mobile keyboard / composer grows and shrinks ScrollView viewport (640 -> 360) while pinned -> re-pins bottom
    mounted.clearScrollCalls();
    mounted.getScrollView().props.onLayout({ nativeEvent: { layout: { width: 420, height: 360 } } });
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);

    // Now user scrolls up -> neither image height growth nor viewport resize may scroll
    mounted.clearScrollCalls();
    mounted.getScrollView().props.onScrollBeginDrag();
    mounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 360 },
        contentOffset: { y: 200 },
        contentSize: { height: 1820 },
      },
    });
    mounted.getScrollView().props.onContentSizeChange(420, 2040);
    mounted.getScrollView().props.onLayout({ nativeEvent: { layout: { width: 420, height: 640 } } });
    expect(mounted.scrollCalls).toHaveLength(0);

    mounted.unmount();
  });

  it('aligns deep virtualized threads (> 120 messages) to the bottom window and preserves patient-app 10s polling stability', () => {
    // 1. Deep thread (> 120 messages)
    const deepMsgs = makeMessages('conv-deep', 150);
    const deepMounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-deep',
        messages: deepMsgs,
      })
    );
    expect(deepMounted.scrollCalls).toEqual([{ animated: false }]);
    expect(getTextContent(deepMounted.tree)).toContain('Message #150 in conv-deep');
    deepMounted.getScrollView().props.onContentSizeChange(420, 11000);
    expect(deepMounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);
    deepMounted.unmount();

    // 2. patient-app 10s focus-poll produces a new messages array reference with identical items
    const patientMsgs = makeMessages('conv-patient', 14, { senderId: 'clinic-staff', senderType: 'Staff' });
    const patientMounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-patient',
        viewerType: 'Patient',
        currentUserId: 'patient-1',
        messages: patientMsgs,
      })
    );
    patientMounted.getScrollView().props.onContentSizeChange(390, 1400);
    patientMounted.getScrollView().props.onScrollBeginDrag();
    patientMounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 150 },
        contentSize: { height: 1400 },
      },
    });
    patientMounted.clearScrollCalls();

    // Simulate 3 poll ticks with fresh cloned arrays containing identical messages
    for (let tick = 0; tick < 3; tick += 1) {
      patientMounted.rerender({ messages: patientMsgs.map((m) => ({ ...m })) });
    }
    expect(patientMounted.scrollCalls).toHaveLength(0);
    expect(patientMounted.getNewMessagesPill()).toBeNull();

    patientMounted.unmount();
  });

  it('triggers top auto-pagination only after user scrolls near top and re-arms initial snap after empty-search or error recovery', () => {
    const onLoadMoreHistory = mock(() => {});
    const initialMsgs = makeMessages('conv-top-scroll', 15, { startSeq: 21 });
    const mounted = mountMessageThread(
      baseProps({
        conversationId: 'conv-top-scroll',
        messages: initialMsgs,
        hasMoreHistory: true,
        isLoadingMoreHistory: false,
        onLoadMoreHistory,
      })
    );
    mounted.getScrollView().props.onContentSizeChange(420, 1500);
    mounted.clearScrollCalls();

    // User drags up and scrolls near the top (y = 80 <= 140) -> triggers backward cursor load
    mounted.getScrollView().props.onScrollBeginDrag();
    mounted.getScrollView().props.onScroll({
      nativeEvent: {
        layoutMeasurement: { height: 600 },
        contentOffset: { y: 80 },
        contentSize: { height: 1500 },
      },
    });
    expect(onLoadMoreHistory).toHaveBeenCalledTimes(1);

    // Prepending earlier page must NOT jump back to bottom
    mounted.rerender({ isLoadingMoreHistory: true });
    mounted.rerender({
      messages: [...makeMessages('conv-top-scroll', 20, { startSeq: 1 }), ...initialMsgs],
      isLoadingMoreHistory: false,
      hasMoreHistory: false,
    });
    mounted.getScrollView().props.onContentSizeChange(420, 3400);
    expect(mounted.scrollCalls).toHaveLength(0);

    // Clearing an empty search result (0 -> N) or recovering from error re-arms initial snap to latest message
    mounted.rerender({ messages: [] });
    expect(mounted.getScrollView()).toBeNull();
    mounted.rerender({ messages: initialMsgs });
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);
    mounted.getScrollView().props.onContentSizeChange(420, 1500);
    expect(mounted.scrollCalls).toEqual([{ animated: false }, { animated: false }]);

    mounted.clearScrollCalls();
    mounted.rerender({ error: 'Temporary error' });
    expect(mounted.getScrollView()).toBeNull();
    mounted.rerender({ error: null });
    expect(mounted.scrollCalls).toEqual([{ animated: false }]);

    mounted.unmount();
  });
});
