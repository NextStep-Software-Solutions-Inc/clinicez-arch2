import React, { useEffect, useMemo } from 'react';
import { PermissionsAndroid, Platform, StyleSheet } from 'react-native';
import {
  AndroidAudioTypePresets,
  AudioSession,
  registerGlobals,
} from '@livekit/react-native';
import { MediaStream as NativeMediaStream, RTCView } from '@livekit/react-native-webrtc';
import { Camera, CameraView } from 'expo-camera';
import type {
  NativeTeleconsultPermissionResult,
  NativeVideoTrackViewProps,
  NativeWaitingRoomCameraViewProps,
} from './nativeLiveKit';

export type {
  NativeTeleconsultPermissionResult,
  NativeVideoTrackViewProps,
  NativeWaitingRoomCameraViewProps,
};

let hasRegisteredGlobals = false;

export function registerNativeWebRtcGlobals(): boolean {
  if (Platform.OS === 'web') {
    return false;
  }
  if (!hasRegisteredGlobals) {
    try {
      registerGlobals();
      hasRegisteredGlobals = true;
    } catch {
      // Ignore registration error when running without native WebRTC binary (e.g. Expo Go)
    }
  }
  const g = globalThis as {
    RTCPeerConnection?: unknown;
    navigator?: { mediaDevices?: unknown };
  };
  return Boolean(g?.RTCPeerConnection && g?.navigator?.mediaDevices);
}

export async function requestNativeTeleconsultPermissions(): Promise<NativeTeleconsultPermissionResult> {
  if (Platform.OS === 'android') {
    try {
      const results = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.CAMERA,
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      ]);
      const cam = results[PermissionsAndroid.PERMISSIONS.CAMERA];
      const mic = results[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
      return {
        camera: cam === PermissionsAndroid.RESULTS.GRANTED,
        microphone: mic === PermissionsAndroid.RESULTS.GRANTED,
        canAskAgain:
          cam !== PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN &&
          mic !== PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
      };
    } catch {
      return { camera: false, microphone: false, canAskAgain: true };
    }
  }

  try {
    const camRes = await Camera.requestCameraPermissionsAsync();
    const micRes = await Camera.requestMicrophonePermissionsAsync();
    return {
      camera: camRes.status === 'granted',
      microphone: micRes.status === 'granted',
      canAskAgain: Boolean(camRes.canAskAgain && micRes.canAskAgain),
    };
  } catch {
    return { camera: false, microphone: false, canAskAgain: true };
  }
}

export async function startNativeAudioSession(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await AudioSession.configureAudio({
      android: {
        preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece'],
        audioTypeOptions: AndroidAudioTypePresets.communication,
      },
      ios: {
        defaultOutput: 'speaker',
      },
    });
    await AudioSession.startAudioSession();
  } catch {
    // Non-fatal if AudioSession native module is unavailable
  }
}

export async function stopNativeAudioSession(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await AudioSession.stopAudioSession();
  } catch {
    // Ignore cleanup errors
  }
}

export const NativeVideoTrackView: React.FC<NativeVideoTrackViewProps> = React.memo(
  ({ track, mirror = false, objectFit = 'cover', zOrder = 0 }) => {
    const rawMediaTrack = (track as { mediaStreamTrack?: unknown } | null)?.mediaStreamTrack ?? track;

    const stream = useMemo(() => {
      if (!rawMediaTrack || typeof rawMediaTrack !== 'object') return null;
      try {
        return new NativeMediaStream([rawMediaTrack as never]);
      } catch {
        return null;
      }
    }, [rawMediaTrack]);

    const streamUrl = useMemo(() => {
      if (!stream || typeof stream.toURL !== 'function') return '';
      try {
        return stream.toURL();
      } catch {
        return '';
      }
    }, [stream]);

    useEffect(() => {
      return () => {
        if (stream && typeof stream.release === 'function') {
          try {
            stream.release(false);
          } catch {
            // Ignore stream wrapper release failure
          }
        }
      };
    }, [stream]);

    if (!streamUrl) return null;

    return (
      <RTCView
        streamURL={streamUrl}
        objectFit={objectFit}
        mirror={mirror}
        zOrder={zOrder}
        style={StyleSheet.absoluteFill}
      />
    );
  },
);

export const NativeWaitingRoomCameraView: React.FC<NativeWaitingRoomCameraViewProps> = React.memo(
  ({ facing = 'front', mirror = false }) => {
    if (Platform.OS === 'web') return null;
    return (
      <CameraView
        facing={facing}
        style={[
          StyleSheet.absoluteFill,
          mirror ? { transform: [{ scaleX: -1 }] } : null,
        ]}
      />
    );
  },
);
