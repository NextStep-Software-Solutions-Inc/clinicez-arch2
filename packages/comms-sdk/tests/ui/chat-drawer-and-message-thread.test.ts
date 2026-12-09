import { beforeAll, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import { createShadows, lightColors } from '@clinicez/design-tokens';
import {
  getClosedConversationLabel,
  isConversationClosed,
  TERMINAL_CONVERSATION_STATUSES
} from '../../src/core/conversationFilters';
import type { RequestStatus } from '../../src/core/types';
import type {
  ChatDrawerItem,
  ConversationScopeFilter,
  ThreadMessage
} from '../../src/native-ui/types';
import { createHookHarness } from '../react/hook-test-harness';

mock.module('react-native', () => ({
  View: 'div',
  Text: 'span',
  TouchableOpacity: 'button',
  TextInput: 'input',
  ScrollView: 'div',
  ActivityIndicator: 'div',
  Modal: (props: any) => (props.visible ? React.createElement('div', { ...props }) : null),
  StyleSheet: {
    create: (styles: any) => styles
  }
}));

let ChatDrawer: any;
let MessageThread: any;
let TriageQueueView: any;
let WebChatDrawer: any;
let WebMessageThread: any;
let WebTriageQueueView: any;

beforeAll(async () => {
  const drawerMod = await import('../../src/native-ui/ChatDrawer');
  ChatDrawer = drawerMod.ChatDrawer;
  const threadMod = await import('../../src/native-ui/MessageThread');
  MessageThread = threadMod.MessageThread;
  const triageMod = await import('../../src/native-ui/TriageQueueView');
  TriageQueueView = triageMod.TriageQueueView;
  const webDrawerMod = await import('../../src/web-ui/ChatDrawer');
  WebChatDrawer = webDrawerMod.ChatDrawer;
  const webThreadMod = await import('../../src/web-ui/MessageThread');
  WebMessageThread = webThreadMod.MessageThread;
  const webTriageMod = await import('../../src/web-ui/TriageQueueView');
  WebTriageQueueView = webTriageMod.TriageQueueView;
});

function getTextContent(element: any): string {
  if (!element) return '';
  if (typeof element === 'string') return element;
  if (typeof element === 'number') return String(element);
  if (Array.isArray(element)) return element.map(getTextContent).join(' ');
  if (element.props?.children) return getTextContent(element.props.children);
  return '';
}

function findElement(element: any, predicate: (el: any) => boolean): any {
  if (!element) return null;
  if (Array.isArray(element)) {
    for (const child of element) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (predicate(element)) return element;
  if (element.props?.children) {
    return findElement(element.props.children, predicate);
  }
  return null;
}

function findAllElements(element: any, predicate: (el: any) => boolean): any[] {
  const results: any[] = [];
  function search(el: any) {
    if (!el) return;
    if (Array.isArray(el)) {
      el.forEach(search);
      return;
    }
    if (predicate(el)) results.push(el);
    if (el.props?.children) {
      if (Array.isArray(el.props.children)) {
        el.props.children.forEach(search);
      } else {
        search(el.props.children);
      }
    }
  }
  search(element);
  return results;
}

describe('Native UI ChatDrawer & MessageThread (#212, #213, #158)', () => {
  it('ChatDrawer renders Archived scope chip and allows selecting Archived scope', () => {
    let selectedScope: ConversationScopeFilter = 'All';
    const items: ChatDrawerItem[] = [
      {
        id: 'conv-archived-1',
        scope: 'Direct',
        title: 'Closed Consult',
        lastMessageSnippet: 'Final follow-up complete',
        unreadCount: 0,
        isArchived: true,
        isMuted: true
      }
    ];

    const harness = createHookHarness(() =>
      ChatDrawer({
        items,
        selectedScope,
        onSelectScope: (next: ConversationScopeFilter) => {
          selectedScope = next;
        },
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    const archivedChip = findElement(
      harness.result.current,
      (el) => el.props?.accessibilityRole === 'button' && getTextContent(el).trim() === 'Archived'
    );
    expect(archivedChip).not.toBeNull();

    archivedChip.props.onPress();
    expect(selectedScope).toBe('Archived');

    // Archived badge uses design tokens (surfaceSubtle, border, textMuted)
    const archivedBadge = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'badge-archived-conv-archived-1'
    );
    expect(archivedBadge).not.toBeNull();
    expect(archivedBadge.props.style.backgroundColor).toBe(lightColors.surfaceSubtle);
    expect(archivedBadge.props.style.borderColor).toBe(lightColors.border);

    const badgeText = findElement(
      archivedBadge,
      (el) => el.type === 'span' && getTextContent(el).trim() === 'Closed / Archived'
    );
    expect(badgeText).not.toBeNull();
    expect(badgeText.props.style.color).toBe(lightColors.textMuted);

    const mutedBadge = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'badge-muted-conv-archived-1'
    );
    expect(mutedBadge).not.toBeNull();

    harness.unmount();
  });

  it('MessageThread renders noticeBannerText using design tokens when provided and hides it when undefined', () => {
    const noticeMsg =
      'Patient has not joined the video room yet — public messages will be delivered automatically when they join.';
    const sampleMsg: ThreadMessage = {
      id: 'opt-cid-99',
      clientMessageId: 'cid-99',
      seq: 1,
      conversationId: 'conv-call-1',
      senderType: 'Staff',
      senderId: 'doc-1',
      senderDisplayName: 'Dr. Reyes',
      contentText: 'Ready whenever you join.',
      visibility: 'Public',
      state: 'Sending',
      clientSentAtUtc: '2026-11-17T08:00:00Z'
    };

    const withNotice = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-call-1',
        conversationTitle: 'Teleconsult Chat',
        conversationScope: 'StaffContext',
        messages: [sampleMsg],
        currentUserId: 'doc-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        noticeBannerText: noticeMsg,
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    const banner = findElement(
      withNotice.result.current,
      (el) => el.props?.testID === 'message-thread-notice-banner'
    );
    expect(banner).not.toBeNull();
    expect(banner.props.style.backgroundColor).toBe(lightColors.surfaceSubtle);
    expect(banner.props.style.borderBottomColor).toBe(lightColors.border);
    expect(getTextContent(banner)).toContain(noticeMsg);

    const bannerTextEl = findElement(
      banner,
      (el) => el.type === 'span' && getTextContent(el).includes('Patient has not joined')
    );
    expect(bannerTextEl.props.style.color).toBe(lightColors.textSecondary);
    withNotice.unmount();

    const withoutNotice = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-call-1',
        conversationTitle: 'Teleconsult Chat',
        conversationScope: 'StaffContext',
        messages: [sampleMsg],
        currentUserId: 'doc-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );
    expect(
      findElement(
        withoutNotice.result.current,
        (el) => el.props?.testID === 'message-thread-notice-banner'
      )
    ).toBeNull();
    withoutNotice.unmount();
  });

  it('MessageThread hides input composer and renders read-only banner when isArchived is true (#212)', () => {
    const messages: ThreadMessage[] = [
      {
        id: 'm-1',
        clientMessageId: 'cid-1',
        seq: 1,
        conversationId: 'conv-arch-1',
        senderType: 'Staff',
        senderId: 'doc-1',
        senderDisplayName: 'Dr. Reyes',
        contentText: 'Case closed.',
        visibility: 'Public',
        state: 'Received',
        clientSentAtUtc: '2026-11-17T08:00:00Z'
      }
    ];

    const defaultBannerHarness = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-arch-1',
        conversationTitle: 'Archived Case',
        conversationScope: 'Direct',
        messages,
        currentUserId: 'doc-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        isArchived: true,
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    // Input composer & send button must NOT be rendered
    const inputs = findAllElements(
      defaultBannerHarness.result.current,
      (el) => el.props?.accessibilityLabel === 'Message input field'
    );
    const sendButtons = findAllElements(
      defaultBannerHarness.result.current,
      (el) => el.props?.accessibilityLabel === 'Send message'
    );
    expect(inputs.length).toBe(0);
    expect(sendButtons.length).toBe(0);

    const archivedBanner = findElement(
      defaultBannerHarness.result.current,
      (el) => el.props?.testID === 'message-thread-archived-banner'
    );
    expect(archivedBanner).not.toBeNull();
    expect(getTextContent(archivedBanner)).toContain(
      'This conversation is closed and archived. Message history is read-only.'
    );
    defaultBannerHarness.unmount();

    // Custom archivedBannerText overrides default text
    const customBannerHarness = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-arch-1',
        conversationTitle: 'Archived Case',
        conversationScope: 'Direct',
        messages,
        currentUserId: 'doc-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        isArchived: true,
        archivedBannerText: 'Archived clinical thread — read only.',
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    const customBanner = findElement(
      customBannerHarness.result.current,
      (el) => el.props?.testID === 'message-thread-archived-banner'
    );
    expect(getTextContent(customBanner)).toContain('Archived clinical thread — read only.');
    customBannerHarness.unmount();
  });

  it('ChatDrawer renders "No Archived Conversations" without CTA and excludes archived items from collapsed/card unread badges (#212)', () => {
    const emptyArchivedHarness = createHookHarness(() =>
      ChatDrawer({
        items: [],
        selectedScope: 'Archived',
        onSelectScope: () => {},
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        onNewConversation: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    const emptyText = getTextContent(emptyArchivedHarness.result.current);
    expect(emptyText).toContain('No Archived Conversations');
    expect(emptyText).not.toContain('Start Conversation');
    emptyArchivedHarness.unmount();

    const archivedUnreadItems: ChatDrawerItem[] = [
      {
        id: 'conv-arch-unread',
        scope: 'Direct',
        title: 'Closed Consult',
        unreadCount: 5,
        isArchived: true
      }
    ];

    const collapsedHarness = createHookHarness(() =>
      ChatDrawer({
        items: archivedUnreadItems,
        selectedScope: 'Archived',
        onSelectScope: () => {},
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        isCollapsed: true,
        onToggleCollapse: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    // Collapsed dot must not render when only archived items have unreadCount > 0
    const collapsedSpans = findAllElements(
      collapsedHarness.result.current,
      (el) => el.type === 'span' && getTextContent(el).trim() === '•'
    );
    // Only the expand button fallback icon should render (1), not a second badge dot
    expect(collapsedSpans.length).toBe(1);
    collapsedHarness.unmount();

    // Expanded view must also suppress unread pill on archived card
    const expandedHarness = createHookHarness(() =>
      ChatDrawer({
        items: archivedUnreadItems,
        selectedScope: 'Archived',
        onSelectScope: () => {},
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );
    const unreadPillText = findElement(
      expandedHarness.result.current,
      (el) => el.type === 'span' && getTextContent(el).trim() === '5'
    );
    expect(unreadPillText).toBeNull();
    expandedHarness.unmount();
  });

  it('MessageThread supports isReadOnly and custom readOnlyBanner ReactNode (#212)', () => {
    const customBannerNode = React.createElement(
      'div',
      { testID: 'custom-readonly-banner' },
      'Custom read-only clinical archive notice'
    );

    const harness = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-ro-1',
        conversationTitle: 'Closed Consult',
        conversationScope: 'Direct',
        messages: [],
        currentUserId: 'doc-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        isReadOnly: true,
        readOnlyBanner: customBannerNode,
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    const inputs = findAllElements(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Message input field'
    );
    expect(inputs.length).toBe(0);

    const customBanner = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'custom-readonly-banner'
    );
    expect(customBanner).not.toBeNull();
    expect(getTextContent(customBanner)).toContain('Custom read-only clinical archive notice');
    harness.unmount();
  });

  it('Web UI ChatDrawer & MessageThread support Archived scope, Closed / Archived badge, empty state, and isReadOnly (#212)', () => {
    let selectedScope: ConversationScopeFilter = 'All';
    const items: ChatDrawerItem[] = [
      {
        id: 'web-arch-1',
        scope: 'Facility',
        title: 'Closed Facility Thread',
        lastMessageSnippet: 'Closed last week',
        unreadCount: 3,
        isArchived: true
      }
    ];

    const webDrawerHarness = createHookHarness(() =>
      WebChatDrawer({
        isOpen: true,
        onClose: () => {},
        items,
        selectedScope,
        onSelectScope: (next: ConversationScopeFilter) => {
          selectedScope = next;
        },
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        onNewConversation: () => {}
      })
    );

    const archivedTab = findElement(
      webDrawerHarness.result.current,
      (el) => el.type === 'button' && el.props?.role === 'tab' && getTextContent(el).trim() === 'Archived'
    );
    expect(archivedTab).not.toBeNull();
    archivedTab.props.onClick();
    expect(selectedScope).toBe('Archived');

    const archivedBadge = findElement(
      webDrawerHarness.result.current,
      (el) => el.props?.['data-testid'] === 'badge-archived-web-arch-1'
    );
    expect(archivedBadge).not.toBeNull();
    expect(getTextContent(archivedBadge).trim()).toBe('Closed / Archived');

    // Unread pill suppressed for archived web item
    const unreadPill = findElement(
      webDrawerHarness.result.current,
      (el) => el.type === 'span' && getTextContent(el).trim() === '3'
    );
    expect(unreadPill).toBeNull();
    webDrawerHarness.unmount();

    // Empty Archived state without CTA
    const webEmptyArchived = createHookHarness(() =>
      WebChatDrawer({
        isOpen: true,
        onClose: () => {},
        items: [],
        selectedScope: 'Archived',
        onSelectScope: () => {},
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        onNewConversation: () => {}
      })
    );
    const emptyText = getTextContent(webEmptyArchived.result.current);
    expect(emptyText).toContain('No Archived Conversations');
    expect(emptyText).not.toContain('Start Conversation');
    webEmptyArchived.unmount();

    // Web MessageThread read-only mode
    const webThreadHarness = createHookHarness(() =>
      WebMessageThread({
        conversationId: 'web-arch-1',
        conversationTitle: 'Closed Facility Thread',
        conversationScope: 'Facility',
        messages: [],
        currentUserId: 'doc-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        isReadOnly: true
      })
    );
    const forms = findAllElements(webThreadHarness.result.current, (el) => el.type === 'form');
    expect(forms.length).toBe(0);
    const banner = findElement(
      webThreadHarness.result.current,
      (el) => el.props?.['data-testid'] === 'message-thread-archived-banner'
    );
    expect(banner).not.toBeNull();
    expect(getTextContent(banner)).toContain(
      'This conversation is closed and archived. Message history is read-only.'
    );
    webThreadHarness.unmount();
  });

  it('isConversationClosed and getClosedConversationLabel classify all terminal statuses and closedAtUtc (#282)', () => {
    const activeStatuses: RequestStatus[] = ['Submitted', 'WithTriage', 'Routed'];
    for (const status of activeStatuses) {
      expect(isConversationClosed({ status, closedAtUtc: null })).toBe(false);
      expect(isConversationClosed({ status, closedAtUtc: '2026-11-25T08:00:00Z' })).toBe(true);
    }

    const terminalExpectations: Array<[RequestStatus, string]> = [
      ['Answered', 'Answered'],
      ['NeedsVisit', 'Needs Visit'],
      ['Declined', 'Declined'],
      ['Resolved', 'Resolved'],
      ['Closed', 'Closed / Archived'],
    ];
    for (const [status, expectedLabel] of terminalExpectations) {
      expect(TERMINAL_CONVERSATION_STATUSES.has(status)).toBe(true);
      expect(isConversationClosed({ status, closedAtUtc: null })).toBe(true);
      expect(getClosedConversationLabel({ status, closedAtUtc: null })).toBe(expectedLabel);
    }

    expect(isConversationClosed(null)).toBe(false);
    expect(isConversationClosed(undefined)).toBe(false);
  });

  it('TriageQueueView (native & web) and ChatDrawer render formatted category labels and subtitles (#284)', () => {
    const triageItem = {
      conversationId: 't-284',
      requestId: 't-284',
      patientId: 'pat-284',
      patientNameMasked: 'Justine Mae Tabasan',
      category: 'PostVisitFollowUp',
      contentText: 'Checking on my post-visit labs.',
      priority: 'Routine' as const,
      status: 'WithTriage' as const,
      submittedAtUtc: '2026-11-25T10:00:00Z',
      triageDueAtUtc: '2026-11-25T12:00:00Z',
      isOffHours: false,
      slaBreached: false,
      isEmergencyConfirmed: false,
    };

    const nativeTriage = createHookHarness(() =>
      TriageQueueView({
        items: [triageItem],
        facilityName: 'Nextstep OPD',
        onExecuteDisposition: async () => {},
        onRefresh: () => {},
      })
    );
    const nativeTriageText = getTextContent(nativeTriage.result.current);
    expect(nativeTriageText).toContain('Justine Mae Tabasan');
    expect(nativeTriageText).toContain('Post-Visit Follow-Up');
    expect(nativeTriageText).not.toContain('PostVisitFollowUp');
    nativeTriage.unmount();

    const webTriage = createHookHarness(() =>
      WebTriageQueueView({
        items: [triageItem],
        facilityName: 'Nextstep OPD',
        onExecuteDisposition: async () => {},
        onRefresh: () => {},
      })
    );
    const webTriageText = getTextContent(webTriage.result.current);
    expect(webTriageText).toContain('Justine Mae Tabasan');
    expect(webTriageText).toContain('Post-Visit Follow-Up');
    expect(webTriageText).not.toContain('PostVisitFollowUp');
    webTriage.unmount();

    const drawerItems: ChatDrawerItem[] = [
      {
        id: 'd-284',
        scope: 'PatientFacility',
        title: 'Justine Mae Tabasan',
        subtitle: 'Post-Visit Follow-Up',
        lastMessageSnippet: 'Checking on my post-visit labs.',
        unreadCount: 1,
      },
    ];

    const nativeDrawer = createHookHarness(() =>
      ChatDrawer({
        items: drawerItems,
        selectedScope: 'All',
        onSelectScope: () => {},
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
      })
    );
    const nativeDrawerText = getTextContent(nativeDrawer.result.current);
    expect(nativeDrawerText).toContain('Justine Mae Tabasan');
    expect(nativeDrawerText).toContain('Post-Visit Follow-Up');
    nativeDrawer.unmount();

    const webDrawer = createHookHarness(() =>
      WebChatDrawer({
        isOpen: true,
        onClose: () => {},
        items: drawerItems,
        selectedScope: 'All',
        onSelectScope: () => {},
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
      })
    );
    const webDrawerText = getTextContent(webDrawer.result.current);
    expect(webDrawerText).toContain('Justine Mae Tabasan');
    expect(webDrawerText).toContain('Post-Visit Follow-Up');
    webDrawer.unmount();
  });

  it('Native UI ChatDrawer renders Unread filter chip with count, visually distinguishes unread vs read rows, and shows empty Unread state (#330)', () => {
    let selectedScope: ConversationScopeFilter = 'All';
    const items: ChatDrawerItem[] = [
      {
        id: 'conv-unread-1',
        scope: 'Direct',
        title: 'Dr. Elena Cruz',
        lastMessageSnippet: 'Lab values need review',
        lastMessageAtUtc: '2026-12-01T08:00:00Z',
        unreadCount: 3,
      },
      {
        id: 'conv-read-1',
        scope: 'Facility',
        title: 'Nursing Station',
        lastMessageSnippet: 'Shift handoff completed',
        lastMessageAtUtc: '2026-12-01T07:30:00Z',
        unreadCount: 0,
      },
      {
        id: 'conv-arch-unread',
        scope: 'Direct',
        title: 'Archived Follow-up',
        lastMessageSnippet: 'Closed case',
        unreadCount: 4,
        isArchived: true,
      },
    ];

    const harness = createHookHarness(() =>
      ChatDrawer({
        items,
        selectedScope,
        onSelectScope: (next: ConversationScopeFilter) => {
          selectedScope = next;
        },
        unreadFilterCount: 2,
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors),
      })
    );

    const unreadChip = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'scope-chip-Unread'
    );
    expect(unreadChip).not.toBeNull();
    expect(getTextContent(unreadChip).trim()).toBe('Unread (2)');
    unreadChip.props.onPress();
    expect(selectedScope).toBe('Unread');

    // Unread row: muted surface tint, primary dot, bold title, semibold snippet, unread count badge
    const unreadRow = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'conversation-row-conv-unread-1'
    );
    expect(unreadRow).not.toBeNull();
    const unreadRowStyle = Array.isArray(unreadRow.props.style)
      ? Object.assign({}, ...unreadRow.props.style.filter(Boolean))
      : unreadRow.props.style;
    expect(unreadRowStyle.backgroundColor).toBe(lightColors.surfaceMuted);

    const unreadDot = findElement(unreadRow, (el) => el.props?.testID === 'unread-dot-conv-unread-1');
    expect(unreadDot).not.toBeNull();
    expect(unreadDot.props.style.backgroundColor).toBe(lightColors.primary);

    const unreadBadge = findElement(unreadRow, (el) => el.props?.testID === 'unread-badge-conv-unread-1');
    expect(unreadBadge).not.toBeNull();
    expect(getTextContent(unreadBadge).trim()).toBe('3');

    const unreadTitleEl = findElement(
      unreadRow,
      (el) => el.type === 'span' && getTextContent(el).trim() === 'Dr. Elena Cruz'
    );
    const unreadTitleStyle = Object.assign({}, ...(unreadTitleEl.props.style || []).filter(Boolean));
    expect(unreadTitleStyle.fontWeight).toBe('700');

    const unreadSnippetEl = findElement(
      unreadRow,
      (el) => el.type === 'span' && getTextContent(el).trim() === 'Lab values need review'
    );
    const unreadSnippetStyle = Object.assign({}, ...(unreadSnippetEl.props.style || []).filter(Boolean));
    expect(unreadSnippetStyle.fontWeight).toBe('600');
    expect(unreadSnippetStyle.color).toBe(lightColors.text);

    // Read row: standard surface background, normal weight title/snippet, no unread dot or badge
    const readRow = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'conversation-row-conv-read-1'
    );
    expect(readRow).not.toBeNull();
    const readRowStyle = Object.assign({}, ...(readRow.props.style || []).filter(Boolean));
    expect(readRowStyle.backgroundColor).toBe(lightColors.surface);
    expect(findElement(readRow, (el) => el.props?.testID === 'unread-dot-conv-read-1')).toBeNull();
    expect(findElement(readRow, (el) => el.props?.testID === 'unread-badge-conv-read-1')).toBeNull();

    const readTitleEl = findElement(
      readRow,
      (el) => el.type === 'span' && getTextContent(el).trim() === 'Nursing Station'
    );
    const readTitleStyle = Object.assign({}, ...(readTitleEl.props.style || []).filter(Boolean));
    expect(readTitleStyle.fontWeight).toBe('400');

    const readSnippetEl = findElement(
      readRow,
      (el) => el.type === 'span' && getTextContent(el).trim() === 'Shift handoff completed'
    );
    const readSnippetStyle = Object.assign({}, ...(readSnippetEl.props.style || []).filter(Boolean));
    expect(readSnippetStyle.fontWeight).toBe('400');

    // Archived row with unreadCount > 0 still suppresses unread dot & badge
    const archivedRow = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'conversation-row-conv-arch-unread'
    );
    expect(findElement(archivedRow, (el) => el.props?.testID === 'unread-dot-conv-arch-unread')).toBeNull();
    expect(findElement(archivedRow, (el) => el.props?.testID === 'unread-badge-conv-arch-unread')).toBeNull();
    harness.unmount();

    // Empty Unread state with 0 unread renders "Unread" without count and no CTA
    const emptyUnreadHarness = createHookHarness(() =>
      ChatDrawer({
        items: [],
        selectedScope: 'Unread',
        onSelectScope: () => {},
        unreadFilterCount: 0,
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        onNewConversation: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors),
      })
    );
    const zeroUnreadChip = findElement(
      emptyUnreadHarness.result.current,
      (el) => el.props?.testID === 'scope-chip-Unread'
    );
    expect(getTextContent(zeroUnreadChip).trim()).toBe('Unread');
    const emptyUnreadText = getTextContent(emptyUnreadHarness.result.current);
    expect(emptyUnreadText).toContain('No Unread Conversations');
    expect(emptyUnreadText).not.toContain('Start Conversation');
    emptyUnreadHarness.unmount();
  });

  it('Web UI ChatDrawer supports Unread filter chip, unread vs read styling, and empty Unread state (#330)', () => {
    let selectedScope: ConversationScopeFilter = 'All';
    const items: ChatDrawerItem[] = [
      {
        id: 'web-unread-1',
        scope: 'Direct',
        title: 'Dr. Reyes',
        lastMessageSnippet: 'New lab alert',
        lastMessageAtUtc: '2026-12-01T08:00:00Z',
        unreadCount: 2,
      },
      {
        id: 'web-read-1',
        scope: 'Facility',
        title: 'Front Desk',
        lastMessageSnippet: 'All set',
        lastMessageAtUtc: '2026-12-01T07:00:00Z',
        unreadCount: 0,
      },
    ];

    const webHarness = createHookHarness(() =>
      WebChatDrawer({
        isOpen: true,
        onClose: () => {},
        items,
        selectedScope,
        onSelectScope: (next: ConversationScopeFilter) => {
          selectedScope = next;
        },
        unreadFilterCount: 1,
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        onNewConversation: () => {},
      })
    );

    const unreadTab = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'scope-chip-Unread'
    );
    expect(unreadTab).not.toBeNull();
    expect(getTextContent(unreadTab).trim()).toBe('Unread (1)');
    unreadTab.props.onClick();
    expect(selectedScope).toBe('Unread');

    const unreadRow = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'conversation-row-web-unread-1'
    );
    expect(findElement(unreadRow, (el) => el.props?.['data-testid'] === 'unread-dot-web-unread-1')).not.toBeNull();
    expect(findElement(unreadRow, (el) => el.props?.['data-testid'] === 'unread-badge-web-unread-1')).not.toBeNull();
    const unreadTitle = findElement(
      unreadRow,
      (el) => el.type === 'span' && getTextContent(el).trim() === 'Dr. Reyes'
    );
    expect(unreadTitle.props.className).toContain('font-bold');

    const readRow = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'conversation-row-web-read-1'
    );
    expect(findElement(readRow, (el) => el.props?.['data-testid'] === 'unread-dot-web-read-1')).toBeNull();
    expect(findElement(readRow, (el) => el.props?.['data-testid'] === 'unread-badge-web-read-1')).toBeNull();
    const readTitle = findElement(
      readRow,
      (el) => el.type === 'span' && getTextContent(el).trim() === 'Front Desk'
    );
    expect(readTitle.props.className).toContain('font-normal');
    webHarness.unmount();

    const emptyWebUnread = createHookHarness(() =>
      WebChatDrawer({
        isOpen: true,
        onClose: () => {},
        items: [],
        selectedScope: 'Unread',
        onSelectScope: () => {},
        unreadFilterCount: 0,
        onSelectConversation: () => {},
        searchQuery: '',
        onSearchChange: () => {},
        onNewConversation: () => {},
      })
    );
    const emptyText = getTextContent(emptyWebUnread.result.current);
    expect(emptyText).toContain('No Unread Conversations');
    expect(emptyText).not.toContain('Start Conversation');
    emptyWebUnread.unmount();
  });

  it('ChatDrawer immediately shows Unread (1), unread dot, bold row text, and unread badge on incoming SignalR conversationUpdated without manual refresh (#338)', async () => {
    const { CommsContext } = await import('../../src/react/CommsContext');
    const { useConversations } = await import('../../src/react/hooks/useConversations');
    const { OptimisticStore } = await import('../../src/react/internal/OptimisticStore');
    const { SubscriptionTracker } = await import('../../src/react/internal/SubscriptionTracker');
    const { MockCommsClient } = await import('../mocks/MockCommsClient');

    const client = new MockCommsClient();
    const contextMap = new Map();
    contextMap.set(CommsContext, {
      client,
      connectionState: {
        status: 'connected',
        reconnectAttempt: 0,
        lastConnectedAt: new Date(),
        lastDisconnectedAt: null,
        error: null,
      },
      activeTicket: { ticket: 'ticket-338', expiresAtUtc: new Date().toISOString() },
      tenantId: 'tenant-100',
      facilityId: 'facility-50',
      staffId: 'staff-nurse-1',
      staffDisplayName: 'Nurse Joy',
      baseUrl: '',
      connect: async () => {},
      disconnect: async () => {},
      reconnect: async () => {},
      refreshTicket: async () => ({ ticket: 'ticket-338', expiresAtUtc: new Date().toISOString() }),
      store: new OptimisticStore(),
      subscriptionTracker: new SubscriptionTracker(),
    });

    const convHarness = createHookHarness(() => useConversations(), {
      contextValues: contextMap,
    });

    // Existing read conversation on Conversations list
    client.events.emit('conversationCreated', {
      id: 'conv-ui-338',
      tenantId: 'tenant-100',
      facilityId: 'facility-50',
      scope: 'PatientFacility',
      kind: 'PatientTriage',
      title: 'Justine Mae',
      status: 'WithTriage',
      isEmergencyConfirmed: false,
      isLocalOnly: false,
      reopenCount: 0,
      messageCount: 1,
      unreadCount: 0,
      lastSeq: 1,
      lastMessageSnippet: 'Earlier message',
      lastMessageAtUtc: '2026-12-01T09:00:00Z',
      createdAtUtc: '2026-12-01T09:00:00Z',
      createdBy: 'staff-nurse-1',
      participants: [],
    });

    const renderDrawer = () => {
      const items: ChatDrawerItem[] = convHarness.result.current.conversations.map((c) => ({
        id: c.id,
        scope: c.scope,
        title: c.title || 'Patient',
        lastMessageSnippet: c.lastMessageSnippet ?? undefined,
        lastMessageAtUtc: c.lastMessageAtUtc ?? undefined,
        unreadCount: c.unreadCount ?? 0,
      }));
      const unreadFilterCount = items.filter((i) => !i.isArchived && i.unreadCount > 0).length;
      const drawerHarness = createHookHarness(() =>
        ChatDrawer({
          items,
          selectedScope: 'All',
          onSelectScope: () => {},
          unreadFilterCount,
          onSelectConversation: () => {},
          searchQuery: '',
          onSearchChange: () => {},
        })
      );
      const rendered = drawerHarness.result.current;
      drawerHarness.unmount();
      return rendered;
    };

    // Before incoming SignalR message -> Unread chip has no count, no dot, no badge
    const beforeEl = renderDrawer();
    const beforeChip = findElement(beforeEl, (el) => el.props?.testID === 'scope-chip-Unread');
    expect(getTextContent(beforeChip).trim()).toBe('Unread');
    expect(findElement(beforeEl, (el) => el.props?.testID === 'unread-dot-conv-ui-338')).toBeNull();
    expect(findElement(beforeEl, (el) => el.props?.testID === 'unread-badge-conv-ui-338')).toBeNull();

    // Patient sends "Hello, again!" -> backend broadcasts OnConversationUpdated with unreadCount: 0
    client.events.emit('conversationUpdated', {
      id: 'conv-ui-338',
      tenantId: 'tenant-100',
      facilityId: 'facility-50',
      scope: 'PatientFacility',
      kind: 'PatientTriage',
      title: 'Justine Mae',
      status: 'WithTriage',
      isEmergencyConfirmed: false,
      isLocalOnly: false,
      reopenCount: 0,
      messageCount: 2,
      unreadCount: 0,
      lastSeq: 2,
      lastMessageSnippet: 'Hello, again!',
      lastMessageAtUtc: '2026-12-01T09:15:00Z',
      lastMessageSenderId: 'patient-99',
      createdAtUtc: '2026-12-01T09:00:00Z',
      createdBy: 'staff-nurse-1',
      participants: [],
    });

    // Without calling refresh(), ChatDrawer immediately renders Unread (1), unread dot, bold row text, and badge 1
    const afterEl = renderDrawer();
    const afterChip = findElement(afterEl, (el) => el.props?.testID === 'scope-chip-Unread');
    expect(getTextContent(afterChip).trim()).toBe('Unread (1)');
    expect(findElement(afterEl, (el) => el.props?.testID === 'unread-dot-conv-ui-338')).not.toBeNull();
    const badge = findElement(afterEl, (el) => el.props?.testID === 'unread-badge-conv-ui-338');
    expect(badge).not.toBeNull();
    expect(getTextContent(badge).trim()).toBe('1');
    const row = findElement(afterEl, (el) => el.props?.testID === 'conversation-row-conv-ui-338');
    expect(getTextContent(row)).toContain('Hello, again!');
    const titleEl = findElement(row, (el) => getTextContent(el).trim() === 'Justine Mae' && Array.isArray(el.props?.style));
    expect(titleEl).not.toBeNull();
    const flattenedTitleStyle = Object.assign({}, ...titleEl.props.style.filter(Boolean));
    expect(flattenedTitleStyle.fontWeight).toBe('700');

    convHarness.unmount();
  });

  it('MessageThread native text Send fallback expands to a pill button instead of a cramped fixed circle', () => {
    const harness = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-send-fallback',
        conversationTitle: 'Nextstep OPD',
        conversationScope: 'Clinic',
        messages: [],
        currentUserId: 'pat-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    const inputEl = findElement(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Message input field'
    );
    expect(inputEl).not.toBeNull();
    inputEl.props.onChangeText('need help');
    harness.rerender();

    const sendBtn = findElement(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Send message'
    );
    expect(sendBtn).not.toBeNull();
    expect(getTextContent(sendBtn).trim()).toBe('Send');
    const flattenedSendStyle = Object.assign(
      {},
      ...(Array.isArray(sendBtn.props.style) ? sendBtn.props.style.filter(Boolean) : [sendBtn.props.style])
    );
    expect(flattenedSendStyle.minWidth).toBeGreaterThanOrEqual(64);
    expect(flattenedSendStyle.width).toBeUndefined();

    harness.unmount();
  });

  it('MessageThread docked composer mode pins inputContainer non-absolutely at bottom with bottom inset', () => {
    const harness = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-docked',
        conversationTitle: 'Nextstep OPD',
        conversationScope: 'Clinic',
        messages: [],
        currentUserId: 'pat-1',
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        composerVariant: 'docked',
        composerBottomInset: 24,
        colors: lightColors,
        shadows: createShadows(lightColors)
      })
    );

    const composerBox = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'message-composer-box'
    );
    expect(composerBox).not.toBeNull();

    // Locate parent container holding composerBox (inputContainer)
    const inputContainerEl = findElement(
      harness.result.current,
      (el) =>
        Array.isArray(el.props?.children) &&
        el.props.children.some((child: any) => child?.props?.testID === 'message-composer-box')
    );
    expect(inputContainerEl).not.toBeNull();
    const flattenedContainerStyle = Object.assign(
      {},
      ...(Array.isArray(inputContainerEl.props.style)
        ? inputContainerEl.props.style.filter(Boolean)
        : [inputContainerEl.props.style])
    );
    expect(flattenedContainerStyle.position).toBe('relative');
    expect(flattenedContainerStyle.paddingBottom).toBe(24);

    harness.unmount();
  });
});
