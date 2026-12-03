import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import * as realReact from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { lightColors, radiusScale, sizes, spaceScale } from '@clinicez/design-tokens';
import type { RequestStatus } from '@clinicez/comms-sdk/core';
import { ApiError } from '../services/api/apiClient';
import { communicationsService } from '../services/comms/communicationsService';
import {
  formatDeclineReasonCode,
  getPatientClosedBannerText,
  getPatientStatusBadgeTone,
  isTerminalSendError,
} from '../services/comms/threadHelpers';

let useStateOverride: ((init: any) => [any, any]) | null = null;
let capturedMessageThreadProps: any = null;
const alertCalls: Array<{ title: string; message?: string }> = [];

const originalGetConversationDetail = communicationsService.getConversationDetail;
const originalSendMessage = communicationsService.sendMessage;
const originalResendMessage = communicationsService.resendMessage;

const mockService = {
  getConversationDetail: mock(async () => ({
    id: 'conv-322',
    patientId: 'pat-1',
    homeTenantId: 't1',
    homeFacilityId: '45f95f27-6231-4183-ac0b-1b5a76e22901',
    homeFacilityType: 'Clinic',
    facilityName: 'Nextstep OPD',
    category: 'PostVisitFollowUp',
    subject: 'Sample',
    status: 'Routed',
    triageDisposition: null,
    declineReasonCode: null,
    isHiddenByPatient: false,
    openedAtUtc: '2026-12-01T03:46:09Z',
    closedAtUtc: null,
    messages: [],
  })),
  sendMessage: mock(async () => ({
    id: 'server-msg-1',
    conversationId: 'conv-322',
    seq: 2,
    clientMessageId: 'client-uuid-1',
    senderType: 'Patient',
    senderId: 'pat-1',
    senderName: 'Me',
    contentText: 'Hello',
    requiresAcknowledgement: false,
    isAcknowledged: false,
    deliveryState: 'Waiting',
    createdAtUtc: '2026-12-01T03:47:00Z',
    retentionDeadlineUtc: '2026-12-08T03:47:00Z',
    attachments: [],
  })),
  resendMessage: mock(async () => ({
    id: 'server-persisted-msg-99',
    conversationId: 'conv-322',
    seq: 1,
    clientMessageId: 'server-client-99',
    senderType: 'Patient',
    senderId: 'pat-1',
    senderName: 'Me',
    contentText: 'Previously expired message',
    requiresAcknowledgement: false,
    isAcknowledged: false,
    deliveryState: 'Waiting',
    createdAtUtc: '2026-12-01T03:46:09Z',
    retentionDeadlineUtc: '2026-12-08T03:46:09Z',
    attachments: [],
  })),
};

mock.module('react', () => ({
  ...realReact,
  default: {
    ...realReact,
    useState: (init: any) =>
      useStateOverride ? useStateOverride(init) : realReact.useState(init),
  },
  useState: (init: any) =>
    useStateOverride ? useStateOverride(init) : realReact.useState(init),
}));

const makeStub = (name: string) => {
  const Comp = ({ children, label, title, style: _style, ...rest }: any) =>
    realReact.createElement('div', { 'data-component': name, ...rest }, label ?? title, children);
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (obj: any) => obj?.web ?? obj?.default },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, hairlineWidth: 1 },
  View: makeStub('View'),
  Text: makeStub('Text'),
  Pressable: makeStub('Pressable'),
  ScrollView: makeStub('ScrollView'),
  TextInput: makeStub('TextInput'),
  TouchableOpacity: makeStub('TouchableOpacity'),
  ActivityIndicator: makeStub('ActivityIndicator'),
  Modal: makeStub('Modal'),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
  Dimensions: {
    get: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
    addEventListener: () => ({ remove: () => {} }),
  },
}));

mock.module('expo-crypto', () => ({
  randomUUID: () => 'optimistic-client-uuid-322',
}));
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
mock.module('expo-document-picker', () => ({
  getDocumentAsync: async () => ({ canceled: true, assets: [] }),
}));
mock.module('@react-navigation/native', () => ({
  useFocusEffect: () => {},
  useNavigation: () => ({
    navigate: () => {},
    goBack: () => {},
    canGoBack: () => true,
  }),
}));

mock.module('../components/layout/Screen', () => ({
  default: ({ children }: any) => realReact.createElement('div', null, children),
}));
mock.module('../components/ui/Badge', () => ({
  default: ({ label, tone }: any) =>
    realReact.createElement('span', { 'data-badge': label, 'data-tone': tone }, label),
}));
mock.module('../components/ui/Icon', () => ({ AppIcon: makeStub('AppIcon') }));
mock.module('../components/ui/IconButton', () => ({ default: makeStub('IconButton') }));
mock.module('../components/ui/ThemedText', () => ({
  default: ({ children }: any) => realReact.createElement('span', null, children),
}));
mock.module('../components/files/NativePdfPreview', () => ({
  renderNativePdfPreview: () => null,
  supportsNativeInlinePdf: false,
}));
mock.module('@clinicez/comms-sdk/native-ui', () => ({
  AttachmentPreviewModal: makeStub('AttachmentPreviewModal'),
  MessageThread: (props: any) => {
    capturedMessageThreadProps = props;
    return realReact.createElement(
      'div',
      {
        'data-component': 'MessageThread',
        'data-readonly': String(Boolean(props.isReadOnly)),
        'data-archived': String(Boolean(props.isArchived)),
      },
      props.readOnlyBanner,
    );
  },
}));
mock.module('../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    colors: lightColors,
    spacing: spaceScale,
    radii: radiusScale,
    sizes,
    shadows: { sm: {}, md: {} },
  }),
}));
mock.module('../contexts/AuthContext', () => ({
  useAuth: () => ({ getToken: async () => 'tok', internalPatientId: 'pat-1', userId: 'user-1' }),
}));
mock.module('../contexts/PrivacyContext', () => ({
  usePrivacy: () => ({
    privacyBlurEnabled: false,
    togglePrivacyBlur: () => {},
    hideConversation: async () => {},
  }),
}));
mock.module('../utils/dialog', () => ({
  dialog: {
    confirm: async () => false,
    alert: (title: string, message?: string) => {
      alertCalls.push({ title, message });
    },
  },
}));

describe('Issue #322 — Patient Portal Closed/Declined Composer Guard & Resend Recovery', () => {
  beforeEach(() => {
    capturedMessageThreadProps = null;
    useStateOverride = null;
    alertCalls.length = 0;
    mockService.getConversationDetail.mockClear();
    mockService.sendMessage.mockClear();
    mockService.resendMessage.mockClear();
    communicationsService.getConversationDetail = mockService.getConversationDetail as any;
    communicationsService.sendMessage = mockService.sendMessage as any;
    communicationsService.resendMessage = mockService.resendMessage as any;
  });

  afterEach(() => {
    communicationsService.getConversationDetail = originalGetConversationDetail;
    communicationsService.sendMessage = originalSendMessage;
    communicationsService.resendMessage = originalResendMessage;
  });

  it('helper functions classify decline reason codes, banner text, status tones, and terminal send errors', () => {
    expect(formatDeclineReasonCode('DECLINE-02')).toContain('DECLINE-02');
    expect(formatDeclineReasonCode('OUT_OF_SCOPE')).toContain('Out of clinic scope');
    expect(formatDeclineReasonCode('CAP_EXCEEDED')).toContain('Active inquiry limit reached');

    expect(
      getPatientClosedBannerText({
        status: 'Declined',
        triageDisposition: 'Declined',
        declineReasonCode: 'DECLINE-02',
        closedAtUtc: null,
      }),
    ).toContain('DECLINE-02');

    expect(getPatientStatusBadgeTone('Declined')).toBe('danger');
    expect(getPatientStatusBadgeTone('Routed')).toBe('success');
    expect(getPatientStatusBadgeTone('WithTriage')).toBe('warning');
    expect(getPatientStatusBadgeTone('Closed')).toBe('neutral');

    expect(
      isTerminalSendError(
        new ApiError('Cannot send a message to a closed conversation.', 400, [
          { field: null, code: 'VALIDATION_ERROR', message: 'Cannot send a message to a closed conversation.' },
        ]),
      ),
    ).toBe(true);
    expect(isTerminalSendError(new ApiError('Gateway Timeout', 504))).toBe(false);
    expect(isTerminalSendError(new Error('Network request failed'))).toBe(false);
  });

  it('ConversationThreadScreen hides composer and displays read-only banner for Declined, Answered, NeedsVisit, Closed, and Resolved', async () => {
    const mod = await import('../navigation/screens/messages/ConversationThread.screen');

    const closedCases: Array<{
      status: RequestStatus;
      declineReasonCode?: string | null;
      expectedSnippet: string;
    }> = [
      { status: 'Declined', declineReasonCode: 'DECLINE-02', expectedSnippet: 'DECLINE-02' },
      { status: 'Answered', expectedSnippet: 'answered and closed' },
      { status: 'NeedsVisit', expectedSnippet: 'in-person visit' },
      { status: 'Closed', expectedSnippet: 'closed and archived' },
      { status: 'Resolved', expectedSnippet: 'resolved and closed' },
    ];

    for (const tc of closedCases) {
      capturedMessageThreadProps = null;
      const detail = {
        id: 'conv-322',
        patientId: 'pat-1',
        homeTenantId: 't1',
        homeFacilityId: '45f95f27-6231-4183-ac0b-1b5a76e22901',
        homeFacilityType: 'Clinic',
        facilityName: 'Nextstep OPD',
        category: 'PostVisitFollowUp',
        subject: 'Sample',
        status: tc.status,
        triageDisposition: tc.status === 'Declined' ? 'Declined' : null,
        declineReasonCode: tc.declineReasonCode ?? null,
        isHiddenByPatient: false,
        openedAtUtc: '2026-12-01T03:46:09Z',
        closedAtUtc: null,
        messages: [],
      };

      let stateCall = 0;
      useStateOverride = (init: any) => {
        const idx = stateCall++;
        if (idx === 0) return [detail, () => {}];
        if (idx === 2) return [false, () => {}];
        return [init, () => {}];
      };

      const html = renderToStaticMarkup(
        realReact.createElement(mod.default, {
          route: { params: { conversationId: 'conv-322', title: 'Nextstep OPD', scope: 'Clinic' } } as any,
        }),
      );

      expect(capturedMessageThreadProps).not.toBeNull();
      expect(capturedMessageThreadProps.isReadOnly).toBe(true);
      expect(capturedMessageThreadProps.isArchived).toBe(true);
      expect(capturedMessageThreadProps.onPickAttachment).toBeUndefined();
      expect(html).toContain('patient-thread-closed-banner');
      expect(html).toContain(tc.expectedSnippet);
    }
  });

  it('ConversationThreadScreen keeps composer active for open WithTriage/Routed conversations', async () => {
    const mod = await import('../navigation/screens/messages/ConversationThread.screen');
    const detail = {
      id: 'conv-open',
      patientId: 'pat-1',
      homeTenantId: 't1',
      homeFacilityId: 'f1',
      homeFacilityType: 'Clinic',
      facilityName: 'Nextstep OPD',
      category: 'PostVisitFollowUp',
      subject: 'Sample',
      status: 'WithTriage',
      isHiddenByPatient: false,
      openedAtUtc: '2026-12-01T03:46:09Z',
      closedAtUtc: null,
      messages: [],
    };

    let stateCall = 0;
    useStateOverride = (init: any) => {
      const idx = stateCall++;
      if (idx === 0) return [detail, () => {}];
      if (idx === 2) return [false, () => {}];
      return [init, () => {}];
    };

    const html = renderToStaticMarkup(
      realReact.createElement(mod.default, {
        route: { params: { conversationId: 'conv-open', title: 'Nextstep OPD', scope: 'Clinic' } } as any,
      }),
    );

    expect(capturedMessageThreadProps.isReadOnly).toBe(false);
    expect(capturedMessageThreadProps.isArchived).toBe(false);
    expect(typeof capturedMessageThreadProps.onPickAttachment).toBe('function');
    expect(html).not.toContain('patient-thread-closed-banner');
  });

  it('! Resend retries sendMessage with original payload for unsent optimistic messages and uses resendMessage for server-persisted messages', async () => {
    const mod = await import('../navigation/screens/messages/ConversationThread.screen');
    let trackedMessages: any[] = [];
    const detail = {
      id: 'conv-322',
      patientId: 'pat-1',
      homeTenantId: 't1',
      homeFacilityId: 'f1',
      homeFacilityType: 'Clinic',
      facilityName: 'Nextstep OPD',
      category: 'PostVisitFollowUp',
      subject: 'Sample',
      status: 'Routed',
      isHiddenByPatient: false,
      openedAtUtc: '2026-12-01T03:46:09Z',
      closedAtUtc: null,
      messages: [],
    };

    let stateCall = 0;
    useStateOverride = (init: any) => {
      const idx = stateCall++;
      if (idx === 0) return [detail, () => {}];
      if (idx === 1) {
        return [
          trackedMessages,
          (updater: any) => {
            trackedMessages = typeof updater === 'function' ? updater(trackedMessages) : updater;
          },
        ];
      }
      if (idx === 2) return [false, () => {}];
      return [init, () => {}];
    };

    renderToStaticMarkup(
      realReact.createElement(mod.default, {
        route: { params: { conversationId: 'conv-322', title: 'Nextstep OPD', scope: 'Clinic' } } as any,
      }),
    );

    // 1. Transient network error on sendMessage leaves optimistic message as NotReceived
    mockService.sendMessage.mockRejectedValueOnce(new Error('Network timeout'));
    await expect(capturedMessageThreadProps.onSendMessage('Transient hello', false)).rejects.toThrow(
      'Network timeout',
    );
    expect(trackedMessages).toHaveLength(1);
    expect(trackedMessages[0].id).toBe('optimistic-client-uuid-322');
    expect(trackedMessages[0].state).toBe('NotReceived');

    // 2. Clicking ! Resend on that unsent optimistic message retries sendMessage (NOT /resend)
    await capturedMessageThreadProps.onResendMessage('optimistic-client-uuid-322');
    expect(mockService.sendMessage).toHaveBeenCalledTimes(2);
    expect(mockService.resendMessage).not.toHaveBeenCalled();
    expect(trackedMessages[0].id).toBe('server-msg-1');
    expect(trackedMessages[0].state).toBe('Waiting');

    // 3. Clicking ! Resend on a server-persisted NotReceived message calls resendMessage
    await capturedMessageThreadProps.onResendMessage('server-persisted-msg-99');
    expect(mockService.resendMessage).toHaveBeenCalledTimes(1);
  });

  it('terminal validation error (closed conversation) removes optimistic bubble, alerts user, and refreshes thread instead of showing broken ! Resend', async () => {
    const mod = await import('../navigation/screens/messages/ConversationThread.screen');
    let trackedMessages: any[] = [];
    const detail = {
      id: 'conv-322',
      patientId: 'pat-1',
      homeTenantId: 't1',
      homeFacilityId: 'f1',
      homeFacilityType: 'Clinic',
      facilityName: 'Nextstep OPD',
      category: 'PostVisitFollowUp',
      subject: 'Sample',
      status: 'Routed',
      isHiddenByPatient: false,
      openedAtUtc: '2026-12-01T03:46:09Z',
      closedAtUtc: null,
      messages: [],
    };

    let stateCall = 0;
    useStateOverride = (init: any) => {
      const idx = stateCall++;
      if (idx === 0) return [detail, () => {}];
      if (idx === 1) {
        return [
          trackedMessages,
          (updater: any) => {
            trackedMessages = typeof updater === 'function' ? updater(trackedMessages) : updater;
          },
        ];
      }
      if (idx === 2) return [false, () => {}];
      return [init, () => {}];
    };

    renderToStaticMarkup(
      realReact.createElement(mod.default, {
        route: { params: { conversationId: 'conv-322', title: 'Nextstep OPD', scope: 'Clinic' } } as any,
      }),
    );

    mockService.sendMessage.mockRejectedValueOnce(
      new ApiError('Cannot send a message to a closed conversation.', 400, [
        { field: null, code: 'VALIDATION_ERROR', message: 'Cannot send a message to a closed conversation.' },
      ]),
    );

    await expect(capturedMessageThreadProps.onSendMessage('Hello', false)).rejects.toThrow(
      'Cannot send a message to a closed conversation.',
    );

    // No un-resendable ! Resend bubble left behind
    expect(trackedMessages).toHaveLength(0);
    expect(alertCalls.some((a) => a.message?.includes('Cannot send a message to a closed conversation.'))).toBe(true);
    expect(mockService.getConversationDetail).toHaveBeenCalledTimes(1);
  });
});
