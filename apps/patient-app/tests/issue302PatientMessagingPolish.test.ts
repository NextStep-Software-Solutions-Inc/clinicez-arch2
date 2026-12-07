import { afterEach, describe, expect, it, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import * as realReact from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { lightColors, radiusScale, sizes, spaceScale } from '@clinicez/design-tokens';

let useStateOverride: ((init: any) => [any, any]) | null = null;
let capturedMessageThreadProps: any = null;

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
  Image: makeStub('Image'),
  Pressable: makeStub('Pressable'),
  ScrollView: makeStub('ScrollView'),
  TextInput: ({ value, placeholder, testID, accessibilityLabel }: any) =>
    realReact.createElement('input', {
      'data-testid': testID,
      'aria-label': accessibilityLabel,
      value: value ?? '',
      placeholder,
      readOnly: true,
    }),
  TouchableOpacity: makeStub('TouchableOpacity'),
  ActivityIndicator: makeStub('ActivityIndicator'),
  Modal: makeStub('Modal'),
  Linking: { openURL: async () => {} },
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
  Dimensions: {
    get: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
    addEventListener: () => ({ remove: () => {} }),
  },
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
    replace: () => {},
    canGoBack: () => true,
    goBack: () => {},
    setOptions: () => {},
  }),
}));

mock.module('../components/layout/Screen', () => ({
  default: ({ children, footer }: any) => realReact.createElement('div', null, children, footer),
}));
mock.module('../components/ui/Card', () => ({ default: makeStub('Card') }));
mock.module('../components/ui/Button', () => ({ default: makeStub('Button') }));
mock.module('../components/ui/Input', () => ({ default: makeStub('Input') }));
mock.module('../components/ui/Badge', () => ({
  default: ({ label }: any) => realReact.createElement('span', { 'data-badge': label }, label),
}));
mock.module('../components/ui/Icon', () => ({ AppIcon: makeStub('AppIcon') }));
mock.module('../components/ui/IconButton', () => ({
  default: ({ icon, accessibilityLabel, testID }: any) =>
    realReact.createElement('button', {
      'data-component': 'IconButton',
      'data-icon': icon,
      'data-testid': testID,
      'aria-label': accessibilityLabel,
    }),
}));
mock.module('../components/ui/ThemedText', () => ({
  default: ({ children, testID }: any) =>
    realReact.createElement('span', { 'data-testid': testID }, children),
}));
mock.module('../components/ui/FilterChipBar', () => ({ default: makeStub('FilterChipBar') }));

mock.module('@clinicez/comms-sdk/native-ui', () => ({
  MessageThread: (props: any) => {
    capturedMessageThreadProps = props;
    return realReact.createElement(
      'div',
      {
        'data-component': 'MessageThread',
        'data-show-header': String(props.showHeader ?? true),
      },
      props.showHeader !== false
        ? realReact.createElement(
            'div',
            { 'data-testid': 'btn-toggle-privacy-blur' },
            props.conversationTitle,
            'Enable patient privacy blur',
          )
        : null,
    );
  },
  AttachmentPreviewModal: makeStub('AttachmentPreviewModal'),
}));

mock.module('../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    scheme: 'light',
    dark: false,
    colors: lightColors,
    spacing: spaceScale,
    radii: radiusScale,
    sizes,
    typography: {
      small: { fontSize: 13 },
      body: { fontSize: 15 },
    },
    shadows: { none: {}, sm: {}, md: {}, lg: {} },
  }),
}));
mock.module('../contexts/AuthContext', () => ({
  useAuth: () => ({ getToken: async () => 'tok', internalPatientId: 'pat-1', userId: 'user-1' }),
}));
mock.module('../contexts/PrivacyContext', () => ({
  usePrivacy: () => ({
    privacyBlurEnabled: false,
    togglePrivacyBlur: () => {},
    showHiddenConversations: false,
    hiddenConversationIds: new Set<string>(),
    hideConversation: async () => {},
  }),
}));
mock.module('../utils/dialog', () => ({
  dialog: { confirm: async () => false, alert: () => {} },
}));

describe('Issue #302: Patient Portal Messaging Header Deduplication & Attachment Filename Renaming', () => {
  afterEach(() => {
    useStateOverride = null;
    capturedMessageThreadProps = null;
  });

  it('ConversationThreadScreen renders exactly one Nextstep OPD header, Clinic scope badge, and one Privacy Blur toggle', async () => {
    const mockDetail = {
      id: 'conv-302',
      patientId: 'pat-1',
      homeTenantId: 't1',
      homeFacilityId: 'f1',
      homeFacilityType: 'Clinic',
      facilityName: 'Nextstep OPD',
      category: 'PrescriptionRefill',
      subject: 'Prescription Refill Request',
      status: 'WithTriage',
      isHiddenByPatient: false,
      openedAtUtc: '2026-11-30T08:00:00Z',
      messages: [],
    };

    let stateCall = 0;
    useStateOverride = (init: any) => {
      const idx = stateCall++;
      if (idx === 0) return [mockDetail, () => {}];
      if (idx === 2) return [false, () => {}];
      return [init, () => {}];
    };

    const mod = await import('../navigation/screens/messages/ConversationThread.screen');
    const html = renderToStaticMarkup(
      realReact.createElement(mod.default, {
        route: { params: { conversationId: 'conv-302', title: 'Nextstep OPD', scope: 'Clinic' } } as any,
      }),
    );

    // Embedded MessageThread receives showHeader={false}, allowAttachmentRename={true}, docked composer, and custom composer icon renderers
    expect(capturedMessageThreadProps).not.toBeNull();
    expect(capturedMessageThreadProps.showHeader).toBe(false);
    expect(capturedMessageThreadProps.allowAttachmentRename).toBe(true);
    expect(capturedMessageThreadProps.composerVariant).toBe('docked');
    expect(typeof capturedMessageThreadProps.renderRenameIcon).toBe('function');
    expect(typeof capturedMessageThreadProps.renderSendIcon).toBe('function');
    expect(typeof capturedMessageThreadProps.renderAttachButton).toBe('function');

    // Only one Nextstep OPD heading rendered (no duplicate SDK thread header)
    expect(html.match(/Nextstep OPD/g)?.length).toBe(1);

    // Scope badge pill rendered in the single remaining header
    expect(html).toContain('data-badge="Clinic"');

    // Only one Privacy Blur eye button exists; Hide My Copy uses archive (not trash)
    expect(html.match(/Enable Privacy Blur/g)?.length).toBe(1);
    expect(html).toContain('data-icon="archive"');
    expect(html).not.toContain('data-icon="trash"');
    expect(html).not.toContain('btn-toggle-privacy-blur');
    expect(html).not.toContain('Enable patient privacy blur');
  });

  it('MessagesInboxScreen matches Health Records header, wires SwipeableConversationRow, and uses non-scrolling docked thread layout', () => {
    const inboxPath = path.resolve(
      import.meta.dir,
      '../navigation/screens/messages/MessagesInbox.screen.tsx',
    );
    const src = fs.readFileSync(inboxPath, 'utf8');
    expect(src).toContain('styles.compactTitleRow');
    expect(src).toContain('size="md"');
    expect(src).toContain('SwipeableConversationRow');
    expect(src).toContain("const useSwipeActions = Platform.OS !== 'web' || isCompact");
    expect(src).toContain('icon="archive"');
    expect(src).toContain('accessibilityLabel="Hide My Copy"');
    expect(src).not.toMatch(/rowHideSlot[\s\S]*?icon="eyeOff"/);

    for (const rel of [
      '../components/messages/SwipeableConversationRow.tsx',
      '../components/messages/SwipeableConversationRow.web.tsx',
      '../navigation/screens/Notification.screen.tsx',
      '../navigation/screens/Notification.screen.web.tsx',
    ]) {
      const swipeSrc = fs.readFileSync(path.resolve(import.meta.dir, rel), 'utf8');
      expect(swipeSrc).toContain('SwipeActionStrip');
    }

    const threadPath = path.resolve(
      import.meta.dir,
      '../navigation/screens/messages/ConversationThread.screen.tsx',
    );
    const threadSrc = fs.readFileSync(threadPath, 'utf8');
    expect(threadSrc).toContain('scroll={false}');
    expect(threadSrc).toContain('padded={false}');
    expect(threadSrc).toContain('composerVariant="docked"');

    const buttonPath = path.resolve(
      import.meta.dir,
      '../components/ui/Button.tsx',
    );
    const buttonSrc = fs.readFileSync(buttonPath, 'utf8');
    expect(buttonSrc).toMatch(/fullWidth:\s*\{[\s\S]*?width:\s*'100%'/);
  });

  it('WebAppFrame suppresses duplicate WebPageHeader on ConversationThreadScreen', () => {
    const webFramePath = path.resolve(import.meta.dir, '../components/layout/WebAppFrame.web.tsx');
    const src = fs.readFileSync(webFramePath, 'utf8');
    const match = src.match(/SELF_HEADER_PUSHED_SCREENS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
    expect(match).not.toBeNull();
    expect(match![1]).toContain("'ConversationThreadScreen'");
  });

  it('NewMessageInquiryScreen renders inline rename controls for attached files and preserves extension in edit mode', async () => {
    const attached = [
      {
        attachmentId: 'att-1',
        fileKey: 'comms/attachments/pat-1/att-1/EPRESS_12345.pdf',
        fileName: 'EPRESS_YNXTSTP_TP1003883120261100001.pdf',
        contentType: 'application/pdf',
        sizeBytes: 24576,
      },
    ];

    // Non-editing state: shows rename pencil IconButton for attached file
    let stateCall = 0;
    useStateOverride = (init: any) => {
      const idx = stateCall++;
      if (idx === 0) return [false, () => {}]; // emergencyAcknowledged = false
      if (idx === 1) return [false, () => {}]; // emergencyBlocked = false
      if (idx === 8) return [attached, () => {}]; // attachments
      return [init, () => {}];
    };

    const mod = await import('../navigation/screens/messages/NewMessageInquiry.screen');
    const htmlIdle = renderToStaticMarkup(realReact.createElement(mod.default));
    expect(htmlIdle).toContain('EPRESS_YNXTSTP_TP1003883120261100001.pdf');
    expect(htmlIdle).toContain(`btn-rename-inquiry-attachment-${attached[0].fileKey}`);
    expect(htmlIdle).toContain('data-icon="edit"');

    // Editing state: shows inline input, preserved .pdf extension, save and cancel buttons
    stateCall = 0;
    useStateOverride = (init: any) => {
      const idx = stateCall++;
      if (idx === 0) return [false, () => {}];
      if (idx === 1) return [false, () => {}];
      if (idx === 8) return [attached, () => {}];
      if (idx === 9) return [attached[0].fileKey, () => {}]; // editingAttachmentKey
      if (idx === 10) return ['Lab Result - Nov 2026', () => {}]; // editingAttachmentDraft
      return [init, () => {}];
    };

    const htmlEditing = renderToStaticMarkup(realReact.createElement(mod.default));
    expect(htmlEditing).toContain('input-rename-inquiry-attachment');
    expect(htmlEditing).toContain('value="Lab Result - Nov 2026"');
    expect(htmlEditing).toContain('inquiry-rename-attachment-ext');
    expect(htmlEditing).toContain('>.pdf<');
    expect(htmlEditing).toContain('btn-save-inquiry-attachment-rename');
    expect(htmlEditing).toContain('btn-cancel-inquiry-attachment-rename');
  });
});
