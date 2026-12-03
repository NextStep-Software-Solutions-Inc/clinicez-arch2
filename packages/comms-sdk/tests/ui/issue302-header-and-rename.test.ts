import { beforeAll, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import type { ThreadAttachment, ThreadMessage } from '../../src/native-ui/types';
import { createHookHarness } from '../react/hook-test-harness';

mock.module('react-native', () => ({
  Platform: { OS: 'web' },
  View: 'div',
  Text: 'span',
  Image: 'img',
  TouchableOpacity: 'button',
  TextInput: 'input',
  ScrollView: 'div',
  ActivityIndicator: 'div',
  Modal: (props: any) => (props.visible ? React.createElement('div', { ...props }) : null),
  StyleSheet: {
    create: (styles: any) => styles,
    flatten: (s: any) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s || {}),
  },
}));

let NativeMessageThread: any;
let AttachmentPreviewModal: any;

beforeAll(async () => {
  const threadMod = await import('../../src/native-ui/MessageThread');
  NativeMessageThread = threadMod.MessageThread;
  const previewMod = await import('../../src/native-ui/AttachmentPreviewModal');
  AttachmentPreviewModal = previewMod.AttachmentPreviewModal;
});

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

function getTextContent(element: any): string {
  if (!element) return '';
  if (typeof element === 'string') return element;
  if (typeof element === 'number') return String(element);
  if (Array.isArray(element)) return element.map(getTextContent).join('');
  if (element.props?.children) return getTextContent(element.props.children);
  return '';
}

describe('Issue #302 — MessageThread showHeader={false}, inline attachment rename & AttachmentPreviewModal display', () => {
  const sampleMessages: ThreadMessage[] = [
    {
      id: 'msg-1',
      seq: 1,
      conversationId: 'conv-302',
      senderType: 'Staff',
      senderId: 'staff-1',
      senderDisplayName: 'Nextstep OPD',
      contentText: 'Please share your latest lab result.',
      visibility: 'Public',
      state: 'Received',
      clientSentAtUtc: '2026-11-30T08:00:00Z',
    },
  ];

  it('omits inner thread header and duplicate btn-toggle-privacy-blur when showHeader={false}', () => {
    const harness = createHookHarness(() =>
      NativeMessageThread({
        conversationId: 'conv-302',
        conversationTitle: 'Nextstep OPD',
        conversationScope: 'Clinic',
        viewerType: 'Patient',
        currentUserId: 'pat-1',
        messages: sampleMessages,
        privacyBlurEnabled: true,
        onTogglePrivacyBlur: () => {},
        showHeader: false,
        onSendMessage: async () => {},
        onResendMessage: async () => {},
      }),
    );

    const tree = harness.result.current;
    const privacyButtons = findAllElements(
      tree,
      (el) => el?.props?.testID === 'btn-toggle-privacy-blur',
    );
    expect(privacyButtons).toHaveLength(0);

    // Privacy blur still obscures message body text even when header is hidden
    const fullText = getTextContent(tree);
    expect(fullText).not.toContain('Please share your latest lab result.');
    expect(fullText).toContain('••••');
  });

  it('allows renaming pending attachments inline while preserving extension before sending', async () => {
    const pickedAttachment: ThreadAttachment = {
      attachmentId: 'att-302-1',
      fileKey: 'comms/attachments/pat-1/att-302-1/EPRESS_123456.pdf',
      fileName: 'EPRESS_YNXTSTP_TP1003883120261100001.pdf',
      contentType: 'application/pdf',
      sizeBytes: 42000,
      isClean: true,
    };

    let sentAttachments: ThreadAttachment[] | undefined;
    const harness = createHookHarness(() =>
      NativeMessageThread({
        conversationId: 'conv-302',
        conversationTitle: 'Nextstep OPD',
        conversationScope: 'Clinic',
        viewerType: 'Patient',
        currentUserId: 'pat-1',
        messages: sampleMessages,
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        showHeader: false,
        allowAttachmentRename: true,
        onPickAttachment: async () => pickedAttachment,
        onSendMessage: async (_text: string, _isInternal: boolean, attachments?: ThreadAttachment[]) => {
          sentAttachments = attachments;
        },
        onResendMessage: async () => {},
      }),
    );

    // 1. Pick attachment
    const attachBtn = findAllElements(
      harness.result.current,
      (el) => el?.props?.accessibilityLabel === 'Attach file',
    )[0];
    expect(attachBtn).toBeDefined();
    await attachBtn.props.onPress();
    harness.rerender();

    // 2. Rename button renders on pending attachment pill
    const renameBtn = findAllElements(
      harness.result.current,
      (el) => el?.props?.testID === `btn-rename-attachment-${pickedAttachment.fileKey}`,
    )[0];
    expect(renameBtn).toBeDefined();
    renameBtn.props.onPress();
    harness.rerender();

    // 3. Inline rename input and preserved .pdf extension render
    const renameInput = findAllElements(
      harness.result.current,
      (el) => el?.props?.testID === 'input-rename-attachment',
    )[0];
    const extBadge = findAllElements(
      harness.result.current,
      (el) => el?.props?.testID === 'rename-attachment-ext',
    )[0];
    expect(renameInput).toBeDefined();
    expect(renameInput.props.value).toBe('EPRESS_YNXTSTP_TP1003883120261100001');
    expect(getTextContent(extBadge)).toBe('.pdf');

    // 4. Edit base name & save
    renameInput.props.onChangeText('Lab Result - Nov 2026');
    harness.rerender();

    const saveBtn = findAllElements(
      harness.result.current,
      (el) => el?.props?.testID === 'btn-save-attachment-rename',
    )[0];
    expect(saveBtn).toBeDefined();
    saveBtn.props.onPress();
    harness.rerender();

    // 5. Pending pill now displays renamed filename with preserved .pdf extension
    const pendingRow = findAllElements(
      harness.result.current,
      (el) => el?.props?.testID === 'pending-attachments-row',
    )[0];
    expect(getTextContent(pendingRow)).toContain('Lab Result - Nov 2026.pdf');

    // 6. Sending delivers the renamed filename to onSendMessage
    const sendBtn = findAllElements(
      harness.result.current,
      (el) => el?.props?.accessibilityLabel === 'Send message',
    )[0];
    await sendBtn.props.onPress();
    expect(sentAttachments).toHaveLength(1);
    expect(sentAttachments![0].fileName).toBe('Lab Result - Nov 2026.pdf');
    expect(sentAttachments![0].fileKey).toBe(pickedAttachment.fileKey);
  });

  it('auto-commits an in-progress attachment rename if user clicks Send directly', async () => {
    const pickedAttachment: ThreadAttachment = {
      attachmentId: 'att-302-2',
      fileKey: 'comms/attachments/pat-1/att-302-2/IMG_20261130.jpg',
      fileName: 'IMG_20261130_123456.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 18500,
      isClean: true,
    };

    let sentAttachments: ThreadAttachment[] | undefined;
    const harness = createHookHarness(() =>
      NativeMessageThread({
        conversationId: 'conv-302',
        conversationTitle: 'Nextstep OPD',
        conversationScope: 'Clinic',
        viewerType: 'Patient',
        currentUserId: 'pat-1',
        messages: sampleMessages,
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        showHeader: false,
        allowAttachmentRename: true,
        onPickAttachment: async () => pickedAttachment,
        onSendMessage: async (_text: string, _isInternal: boolean, attachments?: ThreadAttachment[]) => {
          sentAttachments = attachments;
        },
        onResendMessage: async () => {},
      }),
    );

    const attachBtn = findAllElements(
      harness.result.current,
      (el) => el?.props?.accessibilityLabel === 'Attach file',
    )[0];
    await attachBtn.props.onPress();
    harness.rerender();

    const renameBtn = findAllElements(
      harness.result.current,
      (el) => el?.props?.testID === `btn-rename-attachment-${pickedAttachment.fileKey}`,
    )[0];
    renameBtn.props.onPress();
    harness.rerender();

    const renameInput = findAllElements(
      harness.result.current,
      (el) => el?.props?.testID === 'input-rename-attachment',
    )[0];
    renameInput.props.onChangeText('Prescription Bottle');
    harness.rerender();

    // Send directly without pressing Save button first
    const sendBtn = findAllElements(
      harness.result.current,
      (el) => el?.props?.accessibilityLabel === 'Send message',
    )[0];
    await sendBtn.props.onPress();

    expect(sentAttachments).toHaveLength(1);
    expect(sentAttachments![0].fileName).toBe('Prescription Bottle.jpg');
  });

  it('displays renamed filename consistently inside AttachmentPreviewModal', () => {
    const renamedAttachment: ThreadAttachment = {
      attachmentId: 'att-302-preview',
      fileKey: 'comms/attachments/pat-1/att-302-preview/EPRESS_12345.pdf',
      fileName: 'Lab Result - Nov 2026.pdf',
      contentType: 'application/pdf',
      sizeBytes: 102400,
      isClean: true,
    };

    const harness = createHookHarness(() =>
      AttachmentPreviewModal({
        visible: true,
        attachment: renamedAttachment,
        onClose: () => {},
        preview: {
          uri: 'blob:https://my.dev.clinicez.net/abc',
          mimeType: 'application/pdf',
          fileName: renamedAttachment.fileName,
          sizeBytes: renamedAttachment.sizeBytes,
        },
      }),
    );

    const modalText = getTextContent(harness.result.current);
    expect(modalText).toContain('Lab Result - Nov 2026.pdf');
    expect(modalText).not.toContain('EPRESS_12345.pdf');
  });
});
