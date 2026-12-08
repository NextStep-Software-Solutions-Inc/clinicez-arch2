import React, { useEffect, useMemo } from 'react';
import { NativeModules, PermissionsAndroid, Platform, StyleSheet } from 'react-native';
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

type LiveKitReactNativeModule = typeof import('@livekit/react-native');
type LiveKitWebRtcModule = typeof import('@livekit/react-native-webrtc');

let hasRegisteredGlobals = false;
let cachedLiveKitModule: LiveKitReactNativeModule | null | undefined;
let cachedWebRtcModule: LiveKitWebRtcModule | null | undefined;

function hasLinkedWebRtcNativeModule(): boolean {
  return Platform.OS !== 'web' && Boolean(NativeModules?.LKRNWebRTCModule);
}

function hasLinkedLiveKitNativeModule(): boolean {
  return Platform.OS !== 'web' && Boolean(NativeModules?.LivekitReactNativeModule);
}

function getLiveKitReactNativeModule(): LiveKitReactNativeModule | null {
  if (!hasLinkedWebRtcNativeModule()) {
    return null;
  }
  if (cachedLiveKitModule !== undefined) {
    return cachedLiveKitModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedLiveKitModule = require('@livekit/react-native') as LiveKitReactNativeModule;
  } catch {
    cachedLiveKitModule = null;
  }
  return cachedLiveKitModule;
}

function getLiveKitWebRtcModule(): LiveKitWebRtcModule | null {
  if (!hasLinkedWebRtcNativeModule()) {
    return null;
  }
  if (cachedWebRtcModule !== undefined) {
    return cachedWebRtcModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedWebRtcModule = require('@livekit/react-native-webrtc') as LiveKitWebRtcModule;
  } catch {
    cachedWebRtcModule = null;
  }
  return cachedWebRtcModule;
}

export function registerNativeWebRtcGlobals(): boolean {
  if (Platform.OS === 'web' || !hasLinkedWebRtcNativeModule()) {
    return false;
  }
  if (!hasRegisteredGlobals) {
    try {
      const lk = getLiveKitReactNativeModule();
      if (lk?.registerGlobals) {
        lk.registerGlobals();
        hasRegisteredGlobals = true;
      }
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

export async function checkNativeTeleconsultPermissions(): Promise<NativeTeleconsultPermissionResult> {
  if (Platform.OS === 'android') {
    try {
      const [camera, microphone] = await Promise.all([
        PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA),
        PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO),
      ]);
      return {
        camera: Boolean(camera),
        microphone: Boolean(microphone),
        canAskAgain: true,
      };
    } catch {
      return { camera: false, microphone: false, canAskAgain: true };
    }
  }

  try {
    const camRes = await Camera.getCameraPermissionsAsync();
    const micRes = await Camera.getMicrophonePermissionsAsync();
    return {
      camera: camRes.status === 'granted',
      microphone: micRes.status === 'granted',
      canAskAgain: Boolean(camRes.canAskAgain && micRes.canAskAgain),
    };
  } catch {
    return { camera: false, microphone: false, canAskAgain: true };
  }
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
      // Fall back to Expo Camera permission prompts if PermissionsAndroid fails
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
  if (Platform.OS === 'web' || !hasLinkedLiveKitNativeModule()) return;
  try {
    const lk = getLiveKitReactNativeModule();
    if (!lk?.AudioSession) return;
    await lk.AudioSession.configureAudio({
      android: {
        preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece'],
        audioTypeOptions: lk.AndroidAudioTypePresets.communication,
      },
      ios: {
        defaultOutput: 'speaker',
      },
    });
    await lk.AudioSession.startAudioSession();
  } catch {
    // Non-fatal if AudioSession native module is unavailable
  }
}

export async function stopNativeAudioSession(): Promise<void> {
  if (Platform.OS === 'web' || !hasLinkedLiveKitNativeModule()) return;
  try {
    const lk = getLiveKitReactNativeModule();
    if (!lk?.AudioSession) return;
    await lk.AudioSession.stopAudioSession();
  } catch {
    // Ignore cleanup errors
  }
}

export const NativeVideoTrackView: React.FC<NativeVideoTrackViewProps> = React.memo(
  ({ track, mirror = false, objectFit = 'cover', zOrder = 0 }) => {
    const lk = getLiveKitReactNativeModule();
    const webrtc = getLiveKitWebRtcModule();
    const isLiveKitTrack = Boolean(
      lk?.VideoView && (track as { mediaStream?: unknown } | null)?.mediaStream,
    );
    const rawMediaTrack = (track as { mediaStreamTrack?: unknown } | null)?.mediaStreamTrack ?? track;

    const stream = useMemo(() => {
      if (isLiveKitTrack || !webrtc?.MediaStream || !rawMediaTrack || typeof rawMediaTrack !== 'object') {
        return null;
      }
      try {
        return new webrtc.MediaStream([rawMediaTrack as never]);
      } catch {
        return null;
      }
    }, [isLiveKitTrack, rawMediaTrack, webrtc]);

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

    if (isLiveKitTrack && lk?.VideoView) {
      const VideoView = lk.VideoView;
      return (
        <VideoView
          videoTrack={track as never}
          objectFit={objectFit}
          mirror={mirror}
          zOrder={zOrder}
          style={StyleSheet.absoluteFill}
        />
      );
    }

    if (!streamUrl || !webrtc?.RTCView) return null;

    const RTCView = webrtc.RTCView;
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
