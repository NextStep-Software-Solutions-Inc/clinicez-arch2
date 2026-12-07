import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import { darkColors, isLiveWebDom, lightColors } from '@clinicez/design-tokens';
import type {
  AttachmentPreviewData,
  ThreadAttachment,
  ThreadMessage,
} from '../../src/native-ui/types';
import { createHookHarness } from '../react/hook-test-harness';

let mockedPlatformOs: 'web' | 'android' | 'ios' = 'android';
let mockedDimensions = { width: 390, height: 844 };
let hasIsolatedNativeRnNamespace = false;

let MessageThread: any;
let AttachmentPreviewModal: any;

beforeAll(async () => {
  const previewResolved = require.resolve('../../src/native-ui/AttachmentPreviewModal');
  const threadResolved = require.resolve('../../src/native-ui/MessageThread');
  const wasAlreadyLoaded = Boolean(require.cache[previewResolved] || require.cache[threadResolved]);

  mock.module('react-native', () => ({
    Platform: {
      get OS() {
        return mockedPlatformOs;
      },
      select: (obj: any) => obj?.[mockedPlatformOs] ?? obj?.default,
    },
    useWindowDimensions: () => mockedDimensions,
    View: 'div',
    Text: 'span',
    Image: 'rn-image',
    TouchableOpacity: 'button',
    TextInput: 'input',
    ScrollView: 'div',
    ActivityIndicator: 'div',
    Modal: (props: any) => (props.visible ? React.createElement('div', { ...props }) : null),
    StyleSheet: {
      create: (styles: any) => styles,
      flatten: (s: any) => (Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s || {}),
    },
  }));

  const rnCheck = (await import('react-native')) as Record<string, any>;
  mockedPlatformOs = 'android';
  mockedDimensions = { width: 390, height: 844 };
  hasIsolatedNativeRnNamespace =
    !isLiveWebDom &&
    !wasAlreadyLoaded &&
    rnCheck.Platform?.OS === 'android' &&
    rnCheck.Image === 'rn-image' &&
    typeof rnCheck.useWindowDimensions === 'function' &&
    rnCheck.useWindowDimensions()?.width === 390;

  const threadMod = await import('../../src/native-ui/MessageThread');
  MessageThread = threadMod.MessageThread;
  const previewMod = await import('../../src/native-ui/AttachmentPreviewModal');
  AttachmentPreviewModal = previewMod.AttachmentPreviewModal;
});

afterAll(() => {
  mockedPlatformOs = 'web';
  mockedDimensions = { width: 1024, height: 800 };
});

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

function runIsolatedSubprocessIfPolluted(testNamePattern: string): boolean {
  if (hasIsolatedNativeRnNamespace || process.env.COMMS_NATIVE_THUMB_SUBPROCESS === '1') {
    return false;
  }
  const proc = Bun.spawnSync(
    ['bun', 'test', 'tests/ui/attachment-thumbnail-and-preview-dialog.test.ts', '-t', testNamePattern],
    {
      cwd: process.cwd(),
      env: { ...process.env, COMMS_NATIVE_THUMB_SUBPROCESS: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  if (proc.exitCode !== 0) {
    throw new Error(
      `Isolated native test subprocess failed (exit ${proc.exitCode}):\n${proc.stdout.toString()}\n${proc.stderr.toString()}`,
    );
  }
  return true;
}

describe('Image Thumbnails (Low-Res In-Thread, High-Res On-Open) & Responsive View Dialog', () => {
  const imageAttachment: ThreadAttachment = {
    attachmentId: 'att-img-thumb-1',
    fileKey: 'comms/attachments/pat-1/photo.png',
    fileName: 'Screenshot_2026-12-07.png',
    contentType: 'image/png',
    sizeBytes: 180838,
    isClean: true,
  };

  const imageMessage: ThreadMessage = {
    id: 'msg-img-1',
    seq: 1,
    conversationId: 'conv-thumb-1',
    senderType: 'Patient',
    senderId: 'pat-1',
    senderDisplayName: 'Me',
    contentText: 'Sent attachment',
    visibility: 'Public',
    state: 'Received',
    clientSentAtUtc: '2026-12-07T12:39:00Z',
    attachments: [imageAttachment],
  };

  it('loads low-res thumbnails on native, renders RN Image instead of plain text, and loads high-res only via onOpenAttachment', async () => {
    if (
      runIsolatedSubprocessIfPolluted(
        'loads low-res thumbnails on native, renders RN Image instead of plain text, and loads high-res only via onOpenAttachment',
      )
    ) {
      return;
    }

    mockedPlatformOs = 'android';
    mockedDimensions = { width: 390, height: 844 };

    const thumbnailCalls: string[] = [];
    const fullPreviewCalls: string[] = [];
    const openedAttachments: ThreadAttachment[] = [];

    const loadAttachmentThumbnail = async (att: ThreadAttachment): Promise<AttachmentPreviewData> => {
      thumbnailCalls.push(att.attachmentId ?? att.fileKey);
      return {
        uri: 'file:///data/user/0/app/cache/thumb_att-img-thumb-1_Screenshot_2026-12-07.png',
        mimeType: 'image/webp',
        fileName: att.fileName,
        sizeBytes: att.sizeBytes,
      };
    };

    const loadAttachmentPreview = async (att: ThreadAttachment): Promise<AttachmentPreviewData> => {
      fullPreviewCalls.push(att.attachmentId ?? att.fileKey);
      return {
        uri: 'file:///data/user/0/app/cache/full_att-img-thumb-1_Screenshot_2026-12-07.png',
        mimeType: 'image/png',
        fileName: att.fileName,
        sizeBytes: att.sizeBytes,
      };
    };

    const harness = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-thumb-1',
        conversationTitle: 'Nextstep OPD',
        conversationScope: 'Clinic',
        viewerType: 'Patient',
        currentUserId: 'pat-1',
        messages: [imageMessage],
        onSendMessage: async () => {},
        onResendMessage: async () => {},
        onOpenAttachment: (att) => {
          openedAttachments.push(att);
        },
        loadAttachmentThumbnail,
        loadAttachmentPreview,
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        colors: lightColors,
      }),
    );

    await new Promise((r) => setTimeout(r, 20));

    expect(thumbnailCalls).toEqual(['att-img-thumb-1']);
    expect(fullPreviewCalls).toEqual([]);

    // On native (!isLiveWebDom), MessageThread renders the RN Image component with the thumbnail URI
    const rnImg = findElement(
      harness.result.current,
      (el) => Boolean(el.props?.source?.uri),
    );
    expect(rnImg).not.toBeNull();
    expect(rnImg.props.source?.uri).toBe(
      'file:///data/user/0/app/cache/thumb_att-img-thumb-1_Screenshot_2026-12-07.png',
    );

    // Tapping the thumbnail opens the dialog without calling loadAttachmentPreview inside MessageThread
    const thumbBtn = findElement(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Open attachment Screenshot_2026-12-07.png',
    );
    expect(thumbBtn).not.toBeNull();
    thumbBtn.props.onPress();
    await new Promise((r) => setTimeout(r, 10));

    expect(openedAttachments).toEqual([imageAttachment]);
    expect(fullPreviewCalls).toEqual([]);

    harness.unmount();
  });

  it('restyled AttachmentPreviewModal uses bottom-sheet layout + custom native zoomable image on compact mobile', async () => {
    if (
      runIsolatedSubprocessIfPolluted(
        'restyled AttachmentPreviewModal uses bottom-sheet layout',
      )
    ) {
      return;
    }

    mockedPlatformOs = 'android';
    mockedDimensions = { width: 390, height: 844 };

    const previewData: AttachmentPreviewData = {
      uri: 'file:///cache/full_image.png',
      mimeType: 'image/png',
      fileName: 'Screenshot_2026-12-07.png',
      sizeBytes: 180838,
    };

    const nativeImageCalls: string[] = [];
    const harness = createHookHarness(() =>
      AttachmentPreviewModal({
        visible: true,
        attachment: imageAttachment,
        preview: previewData,
        onClose: () => {},
        onDownload: () => {},
        renderNativeImage: (uri: string) => {
          nativeImageCalls.push(uri);
          return React.createElement('custom-zoomable-image', { uri });
        },
        colors: darkColors,
      }),
    );

    const tree = harness.result.current;
    const overlay = findElement(tree, (el) => el.props?.testID === 'attachment-preview-modal-overlay');
    const card = findElement(tree, (el) => el.props?.testID === 'attachment-preview-modal-card');
    expect(overlay).not.toBeNull();
    expect(card).not.toBeNull();

    // Compact sheet anchors to bottom with 0 bottom radius (driven automatically by useWindowDimensions 390x844)
    const cardStyle = Array.isArray(card.props.style)
      ? Object.assign({}, ...card.props.style.filter(Boolean))
      : card.props.style;
    expect(cardStyle.borderBottomLeftRadius).toBe(0);
    expect(cardStyle.borderBottomRightRadius).toBe(0);

    // Custom native zoomable image renderer is invoked on native platforms
    expect(nativeImageCalls).toEqual(['file:///cache/full_image.png']);
    const customZoom = findElement(tree, (el) => el.type === 'custom-zoomable-image');
    expect(customZoom).not.toBeNull();

    // Compact footer download button is present and functional
    const downloadBtn = findElement(
      tree,
      (el) => el.props?.testID === 'attachment-preview-modal-download-btn',
    );
    expect(downloadBtn).not.toBeNull();

    harness.unmount();
  });

  it('MessageThread invokes onRemovePendingAttachment when a pending attachment is removed', async () => {
    if (
      runIsolatedSubprocessIfPolluted(
        'MessageThread invokes onRemovePendingAttachment when a pending attachment is removed',
      )
    ) {
      return;
    }

    mockedPlatformOs = 'android';
    mockedDimensions = { width: 390, height: 844 };

    const stagedAttachment: ThreadAttachment = {
      attachmentId: 'att-staged-99',
      fileKey: 'comms/attachments/pat-1/att-staged-99/photo.jpg',
      fileName: 'photo.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 4096,
      isClean: true,
    };
    const removedCallbacks: ThreadAttachment[] = [];

    const harness = createHookHarness(() =>
      MessageThread({
        conversationId: 'conv-staged-1',
        conversationTitle: 'Nextstep OPD',
        conversationScope: 'Clinic',
        messages: [],
        currentUserId: 'pat-1',
        viewerType: 'Patient',
        onSendMessage: async () => {},
        onPickAttachment: async () => stagedAttachment,
        onRemovePendingAttachment: async (att) => {
          removedCallbacks.push(att);
        },
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        colors: lightColors,
      }),
    );

    const attachBtn = findElement(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Attach file',
    );
    expect(attachBtn).not.toBeNull();
    await attachBtn.props.onPress();
    await new Promise((r) => setTimeout(r, 15));

    const removeBtn = findElement(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === `Remove attachment ${stagedAttachment.fileName}`,
    );
    expect(removeBtn).not.toBeNull();
    removeBtn.props.onPress();
    await new Promise((r) => setTimeout(r, 10));

    expect(removedCallbacks).toEqual([stagedAttachment]);

    // Pick again and unmount without sending -> should clean up abandoned attachment
    await attachBtn.props.onPress();
    await new Promise((r) => setTimeout(r, 15));
    harness.unmount();
    await new Promise((r) => setTimeout(r, 10));

    expect(removedCallbacks).toEqual([stagedAttachment, stagedAttachment]);
  });
});
