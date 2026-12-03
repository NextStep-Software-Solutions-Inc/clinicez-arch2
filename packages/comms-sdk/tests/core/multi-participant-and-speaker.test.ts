import { describe, expect, it, mock, beforeAll } from 'bun:test';
import React from 'react';
import { RoomEvent } from 'livekit-client';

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
    create: (styles: any) => styles
  }
};

mock.module('react-native', () => RNMock);

import { LiveKitMediaAdapter } from '../../src/core/media/LiveKitMediaAdapter';
import { LocalPreviewMediaAdapter } from '../../src/core/media/LocalPreviewMediaAdapter';
import { useCallSession } from '../../src/react/hooks/useCallSession';
import { CallStage as WebCallStage } from '../../src/web-ui/CallStage';
import { createHookHarness, act } from '../react/hook-test-harness';

let NativeCallStage: any;
beforeAll(async () => {
  const mod = await import('../../src/native-ui/CallStage');
  NativeCallStage = mod.CallStage;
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

class MockLiveKitRoom {
  name = 'call-11111111-1111-1111-1111-111111111111';
  localParticipant: any = {
    identity: 'staff:doc-1',
    isSpeaking: false,
    videoTrackPublications: new Map(),
    audioTrackPublications: new Map(),
    setMicrophoneEnabled: async () => {},
    setCameraEnabled: async () => {},
    setScreenShareEnabled: async () => {}
  };
  remoteParticipants: Map<string, any> = new Map();
  private handlers: Map<string, Set<(...args: any[]) => void>> = new Map();

  on(event: string, fn: (...args: any[]) => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }

  emitEvent(event: string, ...args: any[]) {
    for (const fn of this.handlers.get(event) || []) {
      fn(...args);
    }
  }

  async connect() {}
  async disconnect() {}
}

describe('Multi-participant tracks, active speaker indicator, and mirror toggle', () => {
  it('LiveKitMediaAdapter returns per-participant tracks and updates speaking state via ActiveSpeakersChanged', async () => {
    const room = new MockLiveKitRoom();
    const patientCamTrack = { sid: 'cam-patient', attach: () => {}, detach: () => {} };
    const patientAudioTrack = { sid: 'aud-patient', attach: () => {}, detach: () => {} };
    const guestCamTrack = { sid: 'cam-guest', attach: () => {}, detach: () => {} };
    const guestAudioTrack = { sid: 'aud-guest', attach: () => {}, detach: () => {} };

    room.remoteParticipants.set('patient:p-1', {
      identity: 'patient:p-1',
      isMicrophoneEnabled: true,
      isCameraEnabled: true,
      isScreenShareEnabled: false,
      isSpeaking: false,
      audioLevel: 0.1,
      videoTrackPublications: new Map([
        ['v1', { source: 'camera', track: patientCamTrack, isMuted: false, isEnabled: true }]
      ]),
      audioTrackPublications: new Map([
        ['a1', { track: patientAudioTrack, isMuted: false, isEnabled: true }]
      ])
    });

    room.remoteParticipants.set('guest:otp-2', {
      identity: 'guest:otp-2',
      isMicrophoneEnabled: false, // Even if flag lags, unmuted track publication reports active mic
      isCameraEnabled: true,
      isScreenShareEnabled: false,
      isSpeaking: false,
      audioLevel: 0.72,
      videoTrackPublications: new Map([
        ['v2', { source: 'camera', track: guestCamTrack, isMuted: false, isEnabled: true }]
      ]),
      audioTrackPublications: new Map([
        ['a2', { track: guestAudioTrack, isMuted: false, isEnabled: true }]
      ])
    });

    const adapter = new LiveKitMediaAdapter({ room: room as any, skipEnvironmentCheck: true });
    await adapter.connect({
      url: 'wss://livekit.example.com',
      token: 'jwt',
      roomName: 'call-11111111-1111-1111-1111-111111111111',
      participantIdentity: 'staff:doc-1'
    });

    const speakerEvents: string[][] = [];
    adapter.on('activeSpeakersChanged', (ids) => {
      speakerEvents.push(ids as string[]);
    });

    room.emitEvent(RoomEvent.ActiveSpeakersChanged, [
      { identity: 'guest:otp-2' },
      { identity: 'staff:doc-1' }
    ]);

    expect(speakerEvents).toEqual([['guest:otp-2', 'staff:doc-1']]);
    expect(adapter.isLocalSpeaking()).toBe(true);
    expect(adapter.getActiveSpeakerIdentities()).toEqual(['guest:otp-2', 'staff:doc-1']);

    const remotes = adapter.getRemoteParticipants();
    expect(remotes.length).toBe(2);

    const patient = remotes.find((p) => p.identity === 'patient:p-1')!;
    const guest = remotes.find((p) => p.identity === 'guest:otp-2')!;

    expect(patient.videoTrack).toBe(patientCamTrack);
    expect(patient.audioTrack).toBe(patientAudioTrack);
    expect(patient.isAudioEnabled).toBe(true);
    expect(patient.isVideoEnabled).toBe(true);
    expect(patient.isSpeaking).toBe(false);

    expect(guest.videoTrack).toBe(guestCamTrack);
    expect(guest.audioTrack).toBe(guestAudioTrack);
    expect(guest.isAudioEnabled).toBe(true);
    expect(guest.isVideoEnabled).toBe(true);
    expect(guest.isSpeaking).toBe(true);
  });

  it('LiveKitMediaAdapter restores remote video track after camera off -> on even while adaptiveStream pub.isEnabled is false', async () => {
    const room = new MockLiveKitRoom();
    const camTrack = { sid: 'cam-1', isMuted: false, attach: () => {}, detach: () => {} };
    const videoPub: any = {
      source: 'camera',
      track: camTrack,
      isSubscribed: true,
      isMuted: false,
      isEnabled: true
    };
    const remoteParticipant: any = {
      identity: 'patient:p-recover',
      isMicrophoneEnabled: true,
      isCameraEnabled: true,
      isScreenShareEnabled: false,
      videoTrackPublications: new Map([['v1', videoPub]]),
      audioTrackPublications: new Map()
    };
    room.remoteParticipants.set(remoteParticipant.identity, remoteParticipant);

    const adapter = new LiveKitMediaAdapter({ room: room as any, skipEnvironmentCheck: true });
    await adapter.connect({
      url: 'wss://livekit.example.com',
      token: 'jwt',
      roomName: 'call-11111111-1111-1111-1111-111111111111',
      participantIdentity: 'staff:doc-1'
    });

    // Step 1: Remote turns camera OFF; UI unmounts video -> AdaptiveStream marks pub.isEnabled = false
    videoPub.isMuted = true;
    camTrack.isMuted = true;
    videoPub.isEnabled = false;
    remoteParticipant.isCameraEnabled = false;
    room.emitEvent(RoomEvent.TrackMuted, videoPub, remoteParticipant);

    let snapshot = adapter.getRemoteParticipants()[0];
    expect(snapshot.isVideoEnabled).toBe(false);
    expect(snapshot.videoTrack).toBeNull();

    // Step 2: Remote turns camera BACK ON; pub.isEnabled is STILL false until UI re-attaches <video>
    videoPub.isMuted = false;
    camTrack.isMuted = false;
    remoteParticipant.isCameraEnabled = true;
    room.emitEvent(RoomEvent.TrackUnmuted, videoPub, remoteParticipant);

    snapshot = adapter.getRemoteParticipants()[0];
    expect(snapshot.isVideoEnabled).toBe(true);
    expect(snapshot.videoTrack).toBe(camTrack);
    expect(adapter.getRemoteVideoTrack(remoteParticipant.identity)).toBe(camTrack);
  });

  it('useCallSession resolves distinct 3-party names, active mic/cam flags, and active speaker status', async () => {
    const adapter = new LocalPreviewMediaAdapter({
      mockMode: true,
      mockRemoteParticipants: [
        {
          identity: 'staff:doc-1',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          videoTrack: { id: 'doc-v' },
          audioTrack: { id: 'doc-a' }
        },
        {
          identity: 'guest:otp-99',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          videoTrack: { id: 'guest-v' },
          audioTrack: { id: 'guest-a' }
        }
      ]
    });

    await adapter.connect({
      url: '',
      token: '',
      roomName: 'call-11111111-1111-1111-1111-111111111111',
      participantIdentity: 'patient:pat-1'
    });

    const harness = createHookHarness(() =>
      useCallSession('11111111-1111-1111-1111-111111111111', {
        isDoctor: false,
        participantIdentity: 'patient:pat-1',
        participantName: 'Wave Ambray',
        clinicianDisplayName: 'Dr. Justine Mae Tabasan',
        patientDisplayName: 'Wave Ambray',
        mediaAdapter: adapter
      })
    );

    act(() => {
      adapter.setMockActiveSpeakers(['staff:doc-1', 'patient:pat-1']);
    });

    const participants = harness.result.current.participants;
    expect(participants.length).toBe(3);

    const local = participants.find((p) => p.isLocal)!;
    const doctor = participants.find((p) => p.identity === 'staff:doc-1')!;
    const guest = participants.find((p) => p.identity === 'guest:otp-99')!;

    expect(local.name).toBe('Wave Ambray');
    expect(local.isSpeaking).toBe(true);
    expect(local.isMicActive).toBe(true);
    expect(local.isCameraActive).toBe(true);

    expect(doctor.name).toBe('Dr. Justine Mae Tabasan');
    expect(doctor.role).toBe('Clinician');
    expect(doctor.isSpeaking).toBe(true);
    expect(doctor.isMicActive).toBe(true);
    expect(doctor.isCameraActive).toBe(true);

    expect(guest.name).toBe('Wave Ambray (Guest)');
    expect(guest.role).toBe('Guest');
    expect(guest.isSpeaking).toBe(false);
    expect(guest.isMicActive).toBe(true);
    expect(guest.isCameraActive).toBe(true);

    harness.unmount();
  });

  it('Native & Web CallStage apply glow-only speaking state on local PiP without popping badge and toggle mirror state', () => {
    let webMirrored = true;
    const webHarness = createHookHarness(() =>
      WebCallStage({
        callId: 'call-1',
        roomName: 'call-1',
        participantName: 'Dr. Santos',
        selfName: 'Wave Ambray',
        isMicEnabled: true,
        isCameraEnabled: true,
        isLocalSpeaking: true,
        isVideoMirrored: webMirrored,
        onToggleMirror: () => {
          webMirrored = !webMirrored;
        },
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );

    const webPip = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'call-stage-local-pip'
    );
    expect(webPip).not.toBeNull();
    expect(webPip.props['data-speaking']).toBe('true');
    expect(String(webPip.props.className)).toContain('border-teal-400');
    expect(
      findElement(webHarness.result.current, (el) => el.props?.['data-testid'] === 'badge-local-speaking')
    ).toBeNull();

    const webMirrorBtn = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'btn-toggle-mirror'
    );
    expect(webMirrorBtn).not.toBeNull();
    webMirrorBtn.props.onClick();
    expect(webMirrored).toBe(false);
    webHarness.unmount();

    let nativeMirrored = true;
    const nativeHarness = createHookHarness(() =>
      NativeCallStage({
        callId: 'call-1',
        roomName: 'call-1',
        participantName: 'Dr. Santos',
        selfName: 'Wave Ambray',
        isMicEnabled: true,
        isCameraEnabled: true,
        isLocalSpeaking: true,
        isVideoMirrored: nativeMirrored,
        onToggleMirror: () => {
          nativeMirrored = !nativeMirrored;
        },
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );

    const nativePip = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'call-stage-local-pip'
    );
    expect(nativePip).not.toBeNull();
    expect(String(nativePip.props.accessibilityLabel)).toContain('speaking');
    expect(
      findElement(nativeHarness.result.current, (el) => el.props?.testID === 'badge-local-speaking')
    ).toBeNull();

    const nativeMirrorBtn = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'btn-toggle-mirror'
    );
    expect(nativeMirrorBtn).not.toBeNull();
    nativeMirrorBtn.props.onPress();
    expect(nativeMirrored).toBe(false);
    nativeHarness.unmount();
  });

  it('T6: E2EE DataChannel presence resolves authentic joined user identity & disambiguates same-person multi-role calls', async () => {
    const adapter = new LocalPreviewMediaAdapter({
      mockMode: true,
      mockRemoteParticipants: [
        {
          identity: 'patient:wave-pat',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          joinedAt: new Date()
        },
        {
          identity: 'guest:wave-guest',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          joinedAt: new Date()
        }
      ]
    });
    const sentPayloads: string[] = [];
    adapter.sendDataMessage = async (payload: string) => {
      sentPayloads.push(payload);
    };

    // Scenario: Appointment is scheduled for Dr. Justine Mae Tabasan, but authenticated Clinic Admin Wave Ambray
    // joins the room alongside Wave Ambray on Patient App and Wave Ambray (or custom nickname) as Portal Web Guest.
    await adapter.connect({
      url: 'ws://localhost',
      token: 'tok',
      roomName: 'call-identity-1',
      participantIdentity: 'staff:wave-admin'
    });

    const harness = createHookHarness(() =>
      useCallSession('call-identity-1', {
        participantIdentity: 'staff:wave-admin',
        participantName: 'Wave Ambray',
        participantRole: 'Staff',
        announcePresence: true,
        clinicianDisplayName: 'Dr. Justine Mae Tabasan',
        patientDisplayName: 'Juan Dela Cruz',
        isDoctor: true,
        mediaAdapter: adapter
      })
    );

    // Local client broadcasts its own authentic identity (Wave Ambray / Staff), NOT the scheduled clinician
    expect(sentPayloads.length).toBeGreaterThanOrEqual(1);
    const presencePacket = JSON.parse(sentPayloads[0]);
    expect(presencePacket.type).toBe('presence');
    expect(presencePacket.displayName).toBe('Wave Ambray');
    expect(presencePacket.role).toBe('Staff');

    // Remote peers announce their authentic identities over DataChannel
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({ type: 'presence', displayName: 'Wave Ambray', role: 'Patient' }),
      'patient:wave-pat'
    );
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({ type: 'presence', displayName: 'Wave Ambray', role: 'Guest' }),
      'guest:wave-guest'
    );

    const localSelf = harness.result.current.participants.find((p) => p.isLocal);
    const remotePatient = harness.result.current.participants.find((p) => p.identity === 'patient:wave-pat');
    const remoteGuest = harness.result.current.participants.find((p) => p.identity === 'guest:wave-guest');

    expect(localSelf?.name).toBe('Wave Ambray');
    expect(localSelf?.role).toBe('Staff');
    // Same person across roles is cleanly disambiguated so CallStage's self-name filter never drops them
    expect(remotePatient?.name).toBe('Wave Ambray (Patient)');
    expect(remotePatient?.role).toBe('Patient');
    expect(remoteGuest?.name).toBe('Wave Ambray (Guest)');
    expect(remoteGuest?.role).toBe('Guest');

    // If the Guest changes/sets a distinct custom nickname (e.g. "Aunt Maria"), no suffix is needed
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({ type: 'presence', displayName: 'Aunt Maria', role: 'Guest' }),
      'guest:wave-guest'
    );
    const updatedGuest = harness.result.current.participants.find((p) => p.identity === 'guest:wave-guest');
    expect(updatedGuest?.name).toBe('Aunt Maria');

    harness.unmount();
  });

  it('T7: Patient App sees authenticated staff member (Wave Ambray / Staff) instead of scheduled Dr. Justine Mae Tabasan', async () => {
    const adapter = new LocalPreviewMediaAdapter({
      mockMode: true,
      mockRemoteParticipants: [
        {
          identity: 'staff:wave-admin',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          joinedAt: new Date()
        }
      ]
    });
    await adapter.connect({
      url: 'ws://localhost',
      token: 'tok',
      roomName: 'call-identity-2',
      participantIdentity: 'patient:juan'
    });

    const harness = createHookHarness(() =>
      useCallSession('call-identity-2', {
        participantIdentity: 'patient:juan',
        participantName: 'Juan Dela Cruz',
        participantRole: 'Patient',
        announcePresence: true,
        clinicianDisplayName: 'Dr. Justine Mae Tabasan',
        patientDisplayName: 'Juan Dela Cruz',
        isDoctor: false,
        mediaAdapter: adapter
      })
    );

    // Before presence arrives, fallback is scheduled clinician
    expect(harness.result.current.participants.find((p) => p.identity === 'staff:wave-admin')?.name).toBe(
      'Dr. Justine Mae Tabasan'
    );

    // Once Wave Ambray announces presence from Clinic App, Patient App immediately reflects Wave Ambray (Staff)
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({ type: 'presence', displayName: 'Wave Ambray', role: 'Staff' }),
      'staff:wave-admin'
    );

    const remoteStaff = harness.result.current.participants.find((p) => p.identity === 'staff:wave-admin');
    expect(remoteStaff?.name).toBe('Wave Ambray');
    expect(remoteStaff?.role).toBe('Staff');

    harness.unmount();
  });

  it('T8: Video mirror toggle broadcasts live over DataChannel and updates remote CallParticipant.isVideoMirrored', async () => {
    const adapter = new LocalPreviewMediaAdapter({
      mockMode: true,
      mockRemoteParticipants: [
        {
          identity: 'patient:pat-1',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          joinedAt: new Date()
        }
      ]
    });
    const sentPayloads: string[] = [];
    adapter.sendDataMessage = async (payload: string) => {
      sentPayloads.push(payload);
    };

    await adapter.connect({
      url: 'ws://localhost',
      token: 'tok',
      roomName: 'call-mirror-sync',
      participantIdentity: 'staff:doc-1'
    });

    const harness = createHookHarness(() =>
      useCallSession('call-mirror-sync', {
        participantIdentity: 'staff:doc-1',
        participantName: 'Wave Ambray',
        participantRole: 'Staff',
        announcePresence: true,
        isVideoMirrored: true,
        isDoctor: true,
        mediaAdapter: adapter
      })
    );

    const lastSent = JSON.parse(sentPayloads[sentPayloads.length - 1]);
    expect(lastSent.type).toBe('presence');
    expect(lastSent.isVideoMirrored).toBe(true);
    expect(harness.result.current.participants.find((p) => p.isLocal)?.isVideoMirrored).toBe(true);

    // Remote flips mirror ON -> remote participant immediately reflects isVideoMirrored = true
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({
        type: 'presence',
        displayName: 'Juan Dela Cruz',
        role: 'Patient',
        isVideoMirrored: true
      }),
      'patient:pat-1'
    );
    expect(
      harness.result.current.participants.find((p) => p.identity === 'patient:pat-1')?.isVideoMirrored
    ).toBe(true);

    // Remote flips mirror OFF -> remote participant immediately reflects isVideoMirrored = false
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({
        type: 'presence',
        displayName: 'Juan Dela Cruz',
        role: 'Patient',
        isVideoMirrored: false
      }),
      'patient:pat-1'
    );
    expect(
      harness.result.current.participants.find((p) => p.identity === 'patient:pat-1')?.isVideoMirrored
    ).toBe(false);

    harness.unmount();
  });

  it('T9: Local self-preview PiP exposes draggable pointer & reset controls on Web and safe layout hooks on Native', () => {
    const webHarness = createHookHarness(() =>
      WebCallStage({
        callId: 'call-drag-1',
        roomName: 'call-drag-1',
        participantName: 'Dr. Santos',
        selfName: 'Wave Ambray',
        isMicEnabled: true,
        isCameraEnabled: true,
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );

    const webPip = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'call-stage-local-pip'
    );
    expect(webPip).not.toBeNull();
    expect(webPip.props['data-draggable']).toBe('true');
    expect(webPip.props['data-dragging']).toBe('false');
    expect(typeof webPip.props.onPointerDown).toBe('function');
    expect(typeof webPip.props.onDoubleClick).toBe('function');
    expect(String(webPip.props.className)).toContain('cursor-grab');
    expect(String(webPip.props.className)).toContain('touch-none');
    webHarness.unmount();

    const nativeHarness = createHookHarness(() =>
      NativeCallStage({
        callId: 'call-drag-1',
        roomName: 'call-drag-1',
        participantName: 'Dr. Santos',
        selfName: 'Wave Ambray',
        isMicEnabled: true,
        isCameraEnabled: true,
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );

    const nativePip = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'call-stage-local-pip'
    );
    expect(nativePip).not.toBeNull();
    expect(typeof nativePip.props.onLayout).toBe('function');
    expect(String(nativePip.props.accessibilityLabel)).toContain('Drag to move');
    nativeHarness.unmount();
  });

  it('T10: Active recording indicator locks fixed height (36px) and expands horizontally without scale transforms', () => {
    const webHarness = createHookHarness(() =>
      WebCallStage({
        callId: 'call-rec-anim',
        roomName: 'call-rec-anim',
        participantName: 'Dr. Santos',
        selfName: 'Wave Ambray',
        isMicEnabled: true,
        isCameraEnabled: true,
        isRecording: true,
        recordingDurationSeconds: 12,
        canStopRecording: true,
        onStopRecording: () => {},
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );
    const webBanner = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'banner-recording-active'
    );
    expect(webBanner).not.toBeNull();
    expect(String(webBanner.props.className)).toContain('h-9');
    expect(String(webBanner.props.className)).not.toContain('scale-');
    webHarness.unmount();

    const nativeHarness = createHookHarness(() =>
      NativeCallStage({
        callId: 'call-rec-anim',
        roomName: 'call-rec-anim',
        participantName: 'Dr. Santos',
        selfName: 'Wave Ambray',
        isMicEnabled: true,
        isCameraEnabled: true,
        isRecording: true,
        recordingDurationSeconds: 12,
        canStopRecording: true,
        onStopRecording: () => {},
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );
    const nativeBanner = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'banner-recording-active'
    );
    expect(nativeBanner).not.toBeNull();
    const styles = Array.isArray(nativeBanner.props.style)
      ? Object.assign({}, ...nativeBanner.props.style.filter(Boolean))
      : nativeBanner.props.style;
    expect(styles.height).toBe(36);
    expect(styles.minHeight).toBe(36);
    expect(styles.maxHeight).toBe(36);
    nativeHarness.unmount();
  });

  it('T11: Live recording state syncs per-participant over DataChannel presence including late joiners and 3-party isolation', async () => {
    const adapter = new LocalPreviewMediaAdapter({
      mockMode: true,
      mockRemoteParticipants: [
        {
          identity: 'staff:doc-1',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          joinedAt: new Date()
        },
        {
          identity: 'patient:pat-1',
          isAudioEnabled: true,
          isVideoEnabled: true,
          isScreenSharing: false,
          joinedAt: new Date()
        }
      ]
    });

    await adapter.connect({
      url: 'ws://localhost',
      token: 'tok',
      roomName: 'call-rec-sync',
      participantIdentity: 'guest:g-1'
    });

    const harness = createHookHarness(() =>
      useCallSession('call-rec-sync', {
        participantIdentity: 'guest:g-1',
        participantName: 'Wave Companion',
        participantRole: 'Guest',
        announcePresence: true,
        isDoctor: false,
        mediaAdapter: adapter
      })
    );

    expect(harness.result.current.recordingState.isRemoteRecording).toBe(false);

    // Late joiner receives clinician's presence carrying active recording + start timestamp
    const startedAt = new Date(Date.now() - 25_000).toISOString();
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({
        type: 'presence',
        displayName: 'Wave Ambray',
        role: 'Staff',
        isRecording: true,
        recordingStartedAtUtc: startedAt
      }),
      'staff:doc-1'
    );
    expect(harness.result.current.recordingState.isRemoteRecording).toBe(true);
    expect(harness.result.current.recordingState.remoteRecordingStartedAtUtc).toBe(startedAt);

    // A 3rd participant (Patient) sends non-recording presence (e.g., toggled mirror) -> must NOT clear Staff's active recording!
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({
        type: 'presence',
        displayName: 'Wave Ambray',
        role: 'Patient',
        isVideoMirrored: true,
        isRecording: false,
        recordingStartedAtUtc: null
      }),
      'patient:pat-1'
    );
    expect(harness.result.current.recordingState.isRemoteRecording).toBe(true);

    // Clinician stops recording -> remote recording clears cleanly
    (adapter as unknown as { emit: (evt: string, ...args: unknown[]) => void }).emit(
      'dataMessageReceived',
      JSON.stringify({
        type: 'presence',
        displayName: 'Wave Ambray',
        role: 'Staff',
        isRecording: false,
        recordingStartedAtUtc: null
      }),
      'staff:doc-1'
    );
    expect(harness.result.current.recordingState.isRemoteRecording).toBe(false);
    expect(harness.result.current.recordingState.remoteRecordingStartedAtUtc).toBeNull();

    harness.unmount();
  });

  it('T12: useCallSession supports retracting/cancelling pending recording requests and clean refusal handling', async () => {
    const cancelReasons: Array<string | undefined> = [];
    const harness = createHookHarness(() =>
      useCallSession('call-rec-cancel', {
        isDoctor: true,
        onRequestRecordingConsent: async () => ({
          recordingSessionId: 'rec-sess-1',
          status: 'requested'
        }),
        onCancelRecordingConsent: async (reason) => {
          cancelReasons.push(reason);
        },
        onRespondRecordingConsent: async () => {}
      })
    );

    await harness.result.current.recordingState.requestRecordingConsent();
    expect(harness.result.current.recordingState.consentStatus).toBe('requested');
    expect(harness.result.current.recordingState.recordingSessionId).toBe('rec-sess-1');
    expect(harness.result.current.recordingState.isRecording).toBe(false);

    // Retract pending request
    await harness.result.current.recordingState.cancelRecordingConsent?.('Clinician cancelled');
    expect(cancelReasons).toEqual(['Clinician cancelled']);
    expect(harness.result.current.recordingState.consentStatus).toBe('none');
    expect(harness.result.current.recordingState.recordingSessionId).toBeNull();
    expect(harness.result.current.recordingState.isRecording).toBe(false);

    // Request again and have patient decline
    await harness.result.current.recordingState.requestRecordingConsent();
    expect(harness.result.current.recordingState.consentStatus).toBe('requested');

    await harness.result.current.recordingState.respondToRecordingConsent(false, 'No thanks');
    expect(harness.result.current.recordingState.consentStatus).toBe('declined');
    expect(harness.result.current.recordingState.isRecording).toBe(false);

    harness.unmount();
  });

  it('T13: Native & Web CallStage render Cancel button on pending recording consent pill and trigger onCancelRecordingRequest', () => {
    let webCancelled = 0;
    const webHarness = createHookHarness(() =>
      WebCallStage({
        callId: 'call-cancel-pill',
        roomName: 'call-cancel-pill',
        participantName: 'Juan Dela Cruz',
        selfName: 'Dr. Santos',
        isMicEnabled: true,
        isCameraEnabled: true,
        isRecording: false,
        recordingConsentStatus: 'requested',
        onCancelRecordingRequest: () => {
          webCancelled += 1;
        },
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );

    const webPendingPill = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'banner-recording-consent-pending'
    );
    const webCancelBtn = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'btn-cancel-recording-request'
    );
    expect(webPendingPill).not.toBeNull();
    expect(webCancelBtn).not.toBeNull();
    webCancelBtn.props.onClick();
    expect(webCancelled).toBe(1);
    webHarness.unmount();

    let nativeCancelled = 0;
    const nativeHarness = createHookHarness(() =>
      NativeCallStage({
        callId: 'call-cancel-pill',
        roomName: 'call-cancel-pill',
        participantName: 'Juan Dela Cruz',
        selfName: 'Dr. Santos',
        isMicEnabled: true,
        isCameraEnabled: true,
        isRecording: false,
        recordingConsentStatus: 'requested',
        onCancelRecordingRequest: () => {
          nativeCancelled += 1;
        },
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onEndCall: () => {}
      })
    );

    const nativePendingPill = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'banner-recording-consent-pending'
    );
    const nativeCancelBtn = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'btn-cancel-recording-request'
    );
    expect(nativePendingPill).not.toBeNull();
    expect(nativeCancelBtn).not.toBeNull();
    nativeCancelBtn.props.onPress();
    expect(nativeCancelled).toBe(1);
    nativeHarness.unmount();
  });

  it('T14: Native & Web CallStage groupSecondaryControls keeps desktop toolbar uncluttered and exposes secondary actions via More popover', () => {
    let mirrorCalls = 0;
    let pipCalls = 0;

    // Web with groupSecondaryControls={true}
    const webHarness = createHookHarness(() =>
      WebCallStage({
        callId: 'call-grouped-web',
        roomName: 'call-grouped-web',
        participantName: 'Dr. Santos',
        selfName: 'Wave Ambray',
        isMicEnabled: true,
        isCameraEnabled: true,
        isVideoMirrored: true,
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onToggleOrientation: () => {},
        onToggleMirror: () => {
          mirrorCalls += 1;
        },
        onTogglePip: () => {
          pipCalls += 1;
        },
        isPipSupported: true,
        onDockCall: () => {},
        onToggleChat: () => {},
        onToggleParticipants: () => {},
        onEndCall: () => {},
        groupSecondaryControls: true
      })
    );

    // Secondary buttons are NOT rendered directly in the main bar
    expect(
      findElement(webHarness.result.current, (el) => el.props?.['data-testid'] === 'btn-toggle-mirror')
    ).toBeNull();
    expect(
      findElement(webHarness.result.current, (el) => el.props?.['data-testid'] === 'btn-toggle-orientation')
    ).toBeNull();
    expect(
      findElement(webHarness.result.current, (el) => el.props?.['data-testid'] === 'btn-toggle-pip')
    ).toBeNull();
    // Active badge on More button reflects mirrored video
    expect(
      findElement(webHarness.result.current, (el) => el.props?.['data-testid'] === 'badge-more-active')
    ).not.toBeNull();

    const webMoreBtn = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'btn-toggle-more-controls'
    );
    expect(webMoreBtn).not.toBeNull();
    webMoreBtn.props.onClick();

    const webPopover = findElement(
      webHarness.result.current,
      (el) => el.props?.['data-testid'] === 'popover-more-controls'
    );
    expect(webPopover).not.toBeNull();
    const webMirrorRow = findElement(
      webPopover,
      (el) => el.props?.['data-testid'] === 'more-menu-toggle-mirror'
    );
    expect(webMirrorRow).not.toBeNull();
    webMirrorRow.props.onClick();
    expect(mirrorCalls).toBe(1);
    webHarness.unmount();

    // Native with groupSecondaryControls={true} at desktop width (1024px)
    const nativeHarness = createHookHarness(() =>
      NativeCallStage({
        callId: 'call-grouped-native',
        roomName: 'call-grouped-native',
        participantName: 'Juan Dela Cruz',
        selfName: 'Dr. Santos',
        isMicEnabled: true,
        isCameraEnabled: true,
        isPipActive: true,
        onToggleMic: () => {},
        onToggleCamera: () => {},
        onToggleOrientation: () => {},
        onToggleMirror: () => {},
        onTogglePip: () => {
          pipCalls += 1;
        },
        isPipSupported: true,
        onToggleChat: () => {},
        onToggleParticipants: () => {},
        onEndCall: () => {},
        groupSecondaryControls: true
      })
    );

    expect(
      findElement(nativeHarness.result.current, (el) => el.props?.testID === 'btn-toggle-mirror')
    ).toBeNull();
    expect(
      findElement(nativeHarness.result.current, (el) => el.props?.testID === 'btn-toggle-pip')
    ).toBeNull();
    expect(
      findElement(nativeHarness.result.current, (el) => el.props?.testID === 'badge-more-active')
    ).not.toBeNull();

    const nativeMoreBtn = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'btn-toggle-more-controls'
    );
    expect(nativeMoreBtn).not.toBeNull();
    nativeMoreBtn.props.onPress();

    const nativePopover = findElement(
      nativeHarness.result.current,
      (el) => el.props?.testID === 'popover-more-controls'
    );
    expect(nativePopover).not.toBeNull();
    const nativePipRow = findElement(
      nativePopover,
      (el) => el.props?.testID === 'more-menu-toggle-pip'
    );
    expect(nativePipRow).not.toBeNull();
    nativePipRow.props.onPress();
    expect(pipCalls).toBe(1);
    nativeHarness.unmount();
  });
});
