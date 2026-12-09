import { beforeAll, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import { createHookHarness } from '../react/hook-test-harness';
import { COMPOSER_EMOJIS } from '../../src/core/emojiPalette';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../../src/core/attachments/AttachmentHelper';
import type { ThreadAttachment } from '../../src/native-ui/types';

mock.module('react-native', () => ({
  View: 'div',
  Text: 'span',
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

beforeAll(async () => {
  const mod = await import('../../src/native-ui/MessageThread');
  NativeMessageThread = mod.MessageThread;
});

function findAll(node: any, pred: (el: any) => boolean): any[] {
  const found: any[] = [];
  function walk(cur: any) {
    if (!cur) return;
    if (Array.isArray(cur)) {
      cur.forEach(walk);
      return;
    }
    if (typeof cur === 'object') {
      if (pred(cur)) found.push(cur);
      const children = cur.props?.children;
      if (children) {
        if (Array.isArray(children)) children.forEach(walk);
        else walk(children);
      }
    }
  }
  walk(node);
  return found;
}

describe('MessageThread composer emoji picker & 5-attachment limit', () => {
  const baseProps = {
    conversationId: 'conv-emoji-1',
    conversationTitle: 'Metro Multi-Specialty Clinic',
    conversationScope: 'Clinic',
    viewerType: 'Patient' as const,
    currentUserId: 'pat-1',
    messages: [],
    privacyBlurEnabled: false,
    onTogglePrivacyBlur: () => {},
    onSendMessage: async () => {},
    onResendMessage: async () => {},
  };

  it('renders composer-emoji-button in composerBottomRight and inserts selected emoji into message input', () => {
    const harness = createHookHarness(() =>
      NativeMessageThread({
        ...baseProps,
      }),
    );

    const composerBar = findAll(
      harness.result.current,
      (el) => el.props?.testID === 'message-composer-toolbar',
    )[0];
    expect(composerBar).toBeTruthy();

    const emojiBtn = findAll(
      harness.result.current,
      (el) => el.props?.testID === 'composer-emoji-button',
    )[0];
    expect(emojiBtn).toBeTruthy();
    expect(findAll(harness.result.current, (el) => el.props?.testID === 'composer-emoji-picker')).toHaveLength(0);

    // Open emoji picker
    emojiBtn.props.onPress();
    const picker = findAll(
      harness.result.current,
      (el) => el.props?.testID === 'composer-emoji-picker',
    )[0];
    expect(picker).toBeTruthy();

    // Switch to Care category and tap stethoscope emoji
    const healthTab = findAll(
      harness.result.current,
      (el) => el.props?.testID === 'emoji-category-health',
    )[0];
    expect(healthTab).toBeTruthy();
    healthTab.props.onPress();

    const stethoBtn = findAll(
      harness.result.current,
      (el) => el.props?.testID === 'emoji-option-stethoscope',
    )[0];
    expect(stethoBtn).toBeTruthy();
    stethoBtn.props.onPress();

    const expectedChar = COMPOSER_EMOJIS.find((e) => e.id === 'stethoscope')?.char;
    const textInput = findAll(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Message input field',
    )[0];
    expect(textInput.props.value).toBe(expectedChar);

    // Close picker via close button
    const closeBtn = findAll(
      harness.result.current,
      (el) => el.props?.testID === 'composer-emoji-close',
    )[0];
    closeBtn.props.onPress();
    expect(findAll(harness.result.current, (el) => el.props?.testID === 'composer-emoji-picker')).toHaveLength(0);
  });

  it('enforces maxAttachments = 5 on attachment pick, disables attach at cap, and invokes onAttachmentLimitReached', async () => {
    expect(MAX_ATTACHMENTS_PER_MESSAGE).toBe(5);
    const limitAlerts: number[] = [];
    const batchOfSix: ThreadAttachment[] = Array.from({ length: 6 }, (_, i) => ({
      attachmentId: `att-${i + 1}`,
      fileKey: `comms/pat-1/att-${i + 1}.png`,
      fileName: `scan-${i + 1}.png`,
      contentType: 'image/png',
      sizeBytes: 1024,
      isClean: true,
    }));

    const harness = createHookHarness(() =>
      NativeMessageThread({
        ...baseProps,
        onPickAttachment: async () => batchOfSix,
        onAttachmentLimitReached: (max: number) => limitAlerts.push(max),
      }),
    );

    const attachBtn = findAll(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Attach file',
    )[0];
    expect(attachBtn).toBeTruthy();
    await attachBtn.props.onPress();

    const countBadge = findAll(
      harness.result.current,
      (el) => el.props?.testID === 'pending-attachments-count',
    )[0];
    expect(countBadge).toBeTruthy();
    expect(countBadge.props.children.props.children.join('')).toBe('5/5');
    expect(limitAlerts).toEqual([5]);

    const attachBtnAfterCap = findAll(
      harness.result.current,
      (el) => el.props?.accessibilityLabel === 'Attach file',
    )[0];
    expect(attachBtnAfterCap.props.disabled).toBe(true);
  });
});
