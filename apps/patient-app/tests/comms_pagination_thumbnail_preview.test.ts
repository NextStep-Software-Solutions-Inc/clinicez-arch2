import { afterEach, describe, expect, it, mock } from 'bun:test';
import * as realReact from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Platform } from 'react-native';
import { lightColors, radiusScale, sizes, spaceScale } from '@clinicez/design-tokens';
import { api } from '../services/api/apiClient';
import { communicationsService } from '../services/comms/communicationsService';

let writtenBytes: Uint8Array | null = null;
let writtenPath = '';
let createCalled = false;

mock.module('expo-file-system', () => ({
  Paths: { cache: 'file:///mock-cache' },
  File: class MockFile {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
      writtenPath = this.uri;
    }
    create() {
      createCalled = true;
    }
    write(data: Uint8Array) {
      writtenBytes = data;
    }
  },
}));

let capturedMessageThreadProps: any = null;
let capturedPreviewModalProps: any = null;
let useStateOverride: ((init: any) => [any, any]) | null = null;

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
  TextInput: makeStub('TextInput'),
  TouchableOpacity: makeStub('TouchableOpacity'),
  ActivityIndicator: makeStub('ActivityIndicator'),
  Modal: makeStub('Modal'),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  Dimensions: {
    get: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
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
    canGoBack: () => true,
    goBack: () => {},
    setOptions: () => {},
  }),
}));

mock.module('../components/layout/Screen', () => ({
  default: ({ children, footer }: any) => realReact.createElement('div', null, children, footer),
}));
mock.module('../components/ui/BackButton', () => ({ default: makeStub('BackButton') }));
mock.module('../components/ui/Badge', () => ({ default: makeStub('Badge') }));
mock.module('../components/ui/EmptyState', () => ({ default: makeStub('EmptyState') }));
mock.module('../components/ui/Icon', () => ({ AppIcon: makeStub('AppIcon') }));
mock.module('../components/ui/IconButton', () => ({ default: makeStub('IconButton') }));
mock.module('../components/ui/ThemedText', () => ({
  default: ({ children }: any) => realReact.createElement('span', null, children),
}));
mock.module('../components/files/NativePdfPreview', () => ({
  renderNativePdfPreview: () => null,
  supportsNativeInlinePdf: false,
}));
mock.module('../components/files/NativeImagePreview', () => ({
  renderNativeImagePreview: ({ uri }: { uri: string }) =>
    realReact.createElement('div', { 'data-zoom-uri': uri }),
  supportsNativeZoomableImage: true,
}));
mock.module('@clinicez/comms-sdk/native-ui', () => ({
  MessageThread: (props: any) => {
    capturedMessageThreadProps = props;
    return realReact.createElement('div', { 'data-component': 'MessageThread' });
  },
  AttachmentPreviewModal: (props: any) => {
    capturedPreviewModalProps = props;
    return realReact.createElement('div', { 'data-component': 'AttachmentPreviewModal' });
  },
}));
mock.module('../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    scheme: 'light',
    dark: false,
    colors: lightColors,
    spacing: spaceScale,
    radii: radiusScale,
    sizes,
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
    hideConversation: async () => {},
  }),
}));
mock.module('../utils/dialog', () => ({
  dialog: { confirm: async () => false, alert: () => {} },
}));

describe('Patient Comms Pagination, Low-Res Thumbnails & Native Blob Viewing Fix', () => {
  const originalApiGet = api.get;
  const originalApiGetBlob = api.getBlob;
  const originalPlatformOS = Platform.OS;
  const originalFileReader = globalThis.FileReader;

  afterEach(() => {
    api.get = originalApiGet;
    api.getBlob = originalApiGetBlob;
    (Platform as { OS: string }).OS = originalPlatformOS;
    globalThis.FileReader = originalFileReader;
    writtenBytes = null;
    writtenPath = '';
    createCalled = false;
    capturedMessageThreadProps = null;
    capturedPreviewModalProps = null;
    useStateOverride = null;
  });

  it('requests paginated messages and thumbnail variant query parameters cleanly', async () => {
    const requestedPaths: string[] = [];
    api.get = (async (_getToken: any, reqPath: string) => {
      requestedPaths.push(reqPath);
      return { items: [], hasMore: false, nextBeforeSeq: null, nextBeforeMessageId: null };
    }) as typeof api.get;

    await communicationsService.getConversationMessages(async () => 'tok', 'conv-1', {
      beforeSeq: 31,
      beforeMessageId: 'msg-31',
      limit: 30,
    });

    expect(requestedPaths[0]).toBe(
      '/patient/conversations/conv-1/messages?limit=30&beforeSeq=31&beforeMessageId=msg-31',
    );

    const blobPaths: string[] = [];
    api.getBlob = (async (_getToken: any, reqPath: string) => {
      blobPaths.push(reqPath);
      return new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' });
    }) as typeof api.getBlob;

    await communicationsService.fetchAttachmentBlob(async () => 'tok', 'att-9', 'image/png', {
      variant: 'thumbnail',
      maxWidth: 320,
    });
    await communicationsService.fetchAttachmentBlob(async () => 'tok', 'att-9', 'image/png');

    expect(blobPaths).toEqual([
      '/patient/communications/attachments/att-9/download?variant=thumbnail&maxWidth=320',
      '/patient/communications/attachments/att-9/download',
    ]);
  });

  it('writeAttachmentBlobToCache handles React Native Hermes Blobs lacking blob.arrayBuffer() without throwing undefined is not a function', async () => {
    (Platform as { OS: string }).OS = 'android';
    const expected = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 10, 20, 30]);

    // Simulate a React Native Hermes Blob that has NO arrayBuffer() method
    const rnHermesBlob = {
      size: expected.byteLength,
      type: 'image/png',
    } as unknown as Blob;

    class MockFileReader {
      result: ArrayBuffer | null = null;
      error: Error | null = null;
      onloadend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsArrayBuffer(_blob: Blob) {
        this.result = expected.buffer.slice(0);
        this.onloadend?.();
      }
    }
    globalThis.FileReader = MockFileReader as unknown as typeof FileReader;

    const uri = await communicationsService.writeAttachmentBlobToCache(
      rnHermesBlob,
      'Screenshot 2026-12-07.png',
      'full_att-1',
    );

    expect(createCalled).toBe(true);
    expect(writtenPath).toBe('file:///mock-cache/full_att-1_Screenshot_2026-12-07.png');
    expect(uri).toBe('file:///mock-cache/full_att-1_Screenshot_2026-12-07.png');
    expect(writtenBytes).toEqual(expected);
  });

  it('ConversationThreadScreen wires loadAttachmentThumbnail, pagination props, and native zoomable image preview', async () => {
    const sampleAttachment = {
      attachmentId: 'att-img-1',
      fileKey: 'comms/attachments/pat-1/photo.png',
      fileName: 'photo.png',
      contentType: 'image/png',
      sizeBytes: 176600,
      isClean: true,
    };

    let stateCall = 0;
    useStateOverride = (init: any) => {
      const idx = stateCall++;
      if (idx === 0) {
        return [
          {
            id: 'conv-pag-1',
            patientId: 'pat-1',
            homeTenantId: 't1',
            homeFacilityId: 'f1',
            homeFacilityType: 'Clinic',
            facilityName: 'Nextstep OPD',
            category: 'PostVisitFollowUp',
            subject: 'Follow Up',
            status: 'Routed',
            isHiddenByPatient: false,
            openedAtUtc: '2026-12-07T08:00:00Z',
            messages: [],
          },
          () => {},
        ];
      }
      if (idx === 2) return [false, () => {}];
      if (idx === 4) return [sampleAttachment, () => {}];
      if (idx === 5) return [true, () => {}]; // hasEarlierMessages
      return [init, () => {}];
    };

    const mod = await import('../navigation/screens/messages/ConversationThread.screen');
    renderToStaticMarkup(
      realReact.createElement(mod.default, {
        route: { params: { conversationId: 'conv-pag-1', title: 'Nextstep OPD', scope: 'Clinic' } } as any,
      }),
    );

    expect(capturedMessageThreadProps).not.toBeNull();
    expect(typeof capturedMessageThreadProps.loadAttachmentThumbnail).toBe('function');
    expect(typeof capturedMessageThreadProps.loadAttachmentPreview).toBe('function');
    expect(capturedMessageThreadProps.hasMoreHistory).toBe(true);
    expect(typeof capturedMessageThreadProps.onLoadMoreHistory).toBe('function');

    expect(capturedPreviewModalProps).not.toBeNull();
    expect(typeof capturedPreviewModalProps.loadPreview).toBe('function');
    expect(typeof capturedPreviewModalProps.renderNativeImage).toBe('function');
    expect(typeof capturedMessageThreadProps.onRemovePendingAttachment).toBe('function');
  });

  it('communicationsService.deleteStagedAttachment calls DELETE /patient/communications/attachments/{attachmentId}', async () => {
    const deleteCalls: string[] = [];
    const origDelete = api.delete;
    (api as any).delete = async (_getToken: any, path: string) => {
      deleteCalls.push(path);
      return true;
    };

    try {
      const result = await communicationsService.deleteStagedAttachment(
        async () => 'tok',
        'att-staged-42',
      );
      expect(result).toBe(true);
      expect(deleteCalls).toEqual(['/patient/communications/attachments/att-staged-42']);
    } finally {
      (api as any).delete = origDelete;
    }
  });
});
