import { afterEach, beforeAll, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import { lightColors, createShadows, spaceScale } from '@clinicez/design-tokens';

const RNMock = {
  View: 'div',
  Text: 'span',
  TouchableOpacity: 'button',
  TextInput: 'input',
  ScrollView: 'div',
  ActivityIndicator: 'div',
  Modal: (props: any) =>
    props.visible ? React.createElement('div', { ...props, 'data-modal': 'true' }) : null,
  StyleSheet: {
    create: (styles: any) => styles,
  },
};

mock.module('react-native', () => RNMock);

import { CallStage as WebCallStage } from '../../src/web-ui/CallStage';
import { OverlayTooltip as WebOverlayTooltip } from '../../src/web-ui/OverlayTooltip';
import {
  LiveKitMediaAdapter,
  isWebRtcSupported,
} from '../../src/core/media/LiveKitMediaAdapter';
import { createHookHarness, act } from '../react/hook-test-harness';

let NativeCallStage: any;
let NativeOverlayTooltip: any;

beforeAll(async () => {
  const stageMod = await import('../../src/native-ui/CallStage');
  NativeCallStage = stageMod.CallStage;
  const tooltipMod = await import('../../src/native-ui/OverlayTooltip');
  NativeOverlayTooltip = tooltipMod.OverlayTooltip;
});

function findElement(element: any, predicate: (el: any) => boolean): any {
  if (!element) return null;
  if (predicate(element)) return element;
  if (Array.isArray(element)) {
    for (const child of element) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  }
  if (element.props?.children) {
    if (Array.isArray(element.props.children)) {
      for (const child of element.props.children) {
        const found = findElement(child, predicate);
        if (found) return found;
      }
    } else {
      return findElement(element.props.children, predicate);
    }
  }
  return null;
}

const baseStageProps = {
  callId: 'call-safe-1',
  roomName: 'call-00000000-0000-0000-0000-000000000001',
  userRole: 'Patient' as const,
  participantName: 'Dr. Justine Mae Tabasan',
  selfName: 'Clinic Z',
  isMicEnabled: true,
  isCameraEnabled: true,
  isScreenSharing: false,
  onToggleMic: () => {},
  onToggleCamera: () => {},
  onEndCall: () => {},
  colors: lightColors,
  shadows: createShadows(lightColors),
};

describe('Teleconsult Mobile Safe Areas, Drawer Layering, Native SwitchCamera & Touch Tooltips', () => {
  afterEach(() => {
    delete (globalThis as any).RTCPeerConnection;
  });

  it('applies safeAreaInsets offsets to native CallStage overlays, PiP, nameplate, and bottom toolbar', () => {
    const insets = { top: 44, bottom: 34, left: 8, right: 10 };
    const harness = createHookHarness(() =>
      NativeCallStage({
        ...baseStageProps,
        safeAreaInsets: insets,
      })
    );

    const timerPill = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'call-duration-timer'
    );
    expect(timerPill).not.toBeNull();
    const timerStyle = Object.assign({}, ...[].concat(timerPill.props.style).filter(Boolean));
    expect(timerStyle.top).toBe(spaceScale.md + 44);
    expect(timerStyle.left).toBe(spaceScale.md + 8);

    const pip = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'call-stage-local-pip'
    );
    const pipStyle = Object.assign({}, ...[].concat(pip.props.style).filter(Boolean));
    expect(pipStyle.top).toBe(spaceScale.md + 44);
    expect(pipStyle.right).toBe(spaceScale.md + 10);

    const nameplate = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'remote-placeholder-nameplate'
    );
    const nameplateStyle = Object.assign({}, ...[].concat(nameplate.props.style).filter(Boolean));
    expect(nameplateStyle.bottom).toBe(96 + 34);

    harness.unmount();
  });

  it('hides callDurationPill on compact screens and raises drawer zIndex/elevation when Chat or Participants is open', async () => {
    const harness = createHookHarness(() =>
      NativeCallStage({
        ...baseStageProps,
        isChatOpen: true,
        renderChatDrawer: () => React.createElement('div', { testID: 'chat-content' }, 'Messages'),
      })
    );

    await act(async () => {
      harness.result.current.props.onLayout?.({
        nativeEvent: { layout: { width: 390, height: 844 } },
      });
    });

    expect(
      findElement(harness.result.current, (el) => el.props?.testID === 'call-duration-timer')
    ).toBeNull();

    const chatPanel = findElement(
      harness.result.current,
      (el) => el.props?.testID === 'panel-in-call-chat'
    );
    expect(chatPanel).not.toBeNull();
    const chatPanelStyle = Object.assign({}, ...[].concat(chatPanel.props.style).filter(Boolean));
    expect(chatPanelStyle.zIndex).toBeGreaterThanOrEqual(40);
    expect(chatPanelStyle.elevation).toBeGreaterThanOrEqual(40);
    harness.unmount();

    const participantsHarness = createHookHarness(() =>
      NativeCallStage({
        ...baseStageProps,
        isParticipantsOpen: true,
      })
    );
    await act(async () => {
      participantsHarness.result.current.props.onLayout?.({
        nativeEvent: { layout: { width: 390, height: 844 } },
      });
    });
    expect(
      findElement(
        participantsHarness.result.current,
        (el) => el.props?.testID === 'call-duration-timer'
      )
    ).toBeNull();
    const rosterPanel = findElement(
      participantsHarness.result.current,
      (el) => el.props?.testID === 'panel-participants-roster'
    );
    const rosterStyle = Object.assign({}, ...[].concat(rosterPanel.props.style).filter(Boolean));
    expect(rosterStyle.zIndex).toBeGreaterThanOrEqual(40);
    expect(rosterStyle.elevation).toBeGreaterThanOrEqual(40);
    participantsHarness.unmount();
  });

  it('Web CallStage hides duration pill on mobile when a drawer is open and uses z-50 for drawers', () => {
    const harness = createHookHarness(() =>
      WebCallStage({
        ...baseStageProps,
        isParticipantsOpen: true,
      })
    );
    const timer = findElement(
      harness.result.current,
      (el) => el.props?.['data-testid'] === 'call-duration-timer'
    );
    expect(timer).not.toBeNull();
    expect(String(timer.props.className)).toContain('hidden sm:inline-flex');

    const rosterAside = findElement(
      harness.result.current,
      (el) => el.props?.['data-testid'] === 'panel-participants-roster'
    );
    expect(rosterAside).not.toBeNull();
    expect(String(rosterAside.props.className)).toContain('z-50');
    harness.unmount();
  });

  it('isWebRtcSupported checks globalThis navigator.mediaDevices + RTCPeerConnection for React Native globals', () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origRtc = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');

    try {
      Object.defineProperty(globalThis, 'RTCPeerConnection', {
        value: undefined,
        configurable: true,
      });
      expect(isWebRtcSupported()).toBe(false);

      Object.defineProperty(globalThis, 'navigator', {
        value: { mediaDevices: {} },
        configurable: true,
      });
      Object.defineProperty(globalThis, 'RTCPeerConnection', {
        value: function MockRtc() {},
        configurable: true,
      });
      expect(isWebRtcSupported()).toBe(true);
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      if (origRtc) Object.defineProperty(globalThis, 'RTCPeerConnection', origRtc);
      else delete (globalThis as any).RTCPeerConnection;
    }
  });

  it('LiveKitMediaAdapter.switchCamera falls back to react-native-webrtc _switchCamera() when device list is unavailable', async () => {
    let switchCalled = 0;
    let localTrackChangedCount = 0;
    const camPub = {
      source: 'camera',
      isMuted: false,
      isSubscribed: true,
      track: {
        isMuted: false,
        mediaStreamTrack: {
          readyState: 'live',
          _switchCamera: () => {
            switchCalled += 1;
          },
        },
      },
    };
    const fakeRoom = {
      localParticipant: {
        videoTrackPublications: new Map([['cam-1', camPub]]),
      },
      switchActiveDevice: async () => {},
    } as any;

    const adapter = new LiveKitMediaAdapter({ room: fakeRoom, skipEnvironmentCheck: true });
    adapter.on('localTrackChanged', (kind, enabled) => {
      if (kind === 'video' && enabled === true) {
        localTrackChangedCount += 1;
      }
    });

    await adapter.switchCamera();
    expect(switchCalled).toBe(1);
    expect(localTrackChangedCount).toBe(1);
  });

  it('OverlayTooltip (web-ui & native-ui) clears hover tooltips on pointerdown/click/touchstart', async () => {
    const webHarness = createHookHarness(() =>
      WebOverlayTooltip({
        label: 'Hide participants',
        children: React.createElement('button', { type: 'button' }, 'Users'),
      })
    );
    await act(async () => {
      webHarness.result.current.props.onMouseEnter?.({});
    });
    expect(
      findElement(webHarness.result.current, (el) => el.props?.role === 'tooltip')
    ).not.toBeNull();

    await act(async () => {
      webHarness.result.current.props.onPointerDown?.();
    });
    expect(
      findElement(webHarness.result.current, (el) => el.props?.role === 'tooltip')
    ).toBeNull();
    webHarness.unmount();

    const nativeHarness = createHookHarness(() =>
      NativeOverlayTooltip({
        label: 'Open in-call chat',
        children: React.createElement('button', { type: 'button' }, 'Chat'),
      })
    );
    await act(async () => {
      nativeHarness.result.current.props.onMouseEnter?.({});
    });
    expect(
      findElement(
        nativeHarness.result.current,
        (el) => el.props?.accessibilityRole === 'text' && el.props?.children?.props?.children === 'Open in-call chat'
      )
    ).not.toBeNull();

    await act(async () => {
      nativeHarness.result.current.props.onPointerDown?.();
    });
    expect(
      findElement(
        nativeHarness.result.current,
        (el) => el.props?.accessibilityRole === 'text'
      )
    ).toBeNull();
    nativeHarness.unmount();
  });
});
