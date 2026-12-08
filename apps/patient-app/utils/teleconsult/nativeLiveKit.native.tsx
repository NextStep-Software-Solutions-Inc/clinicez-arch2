import React, { useEffect, useMemo, useState } from 'react';
import {
  NativeEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
  StyleSheet,
} from 'react-native';
import { Camera, CameraView } from 'expo-camera';
import type {
  NativeMicMeterSample,
  NativeTeleconsultPermissionResult,
  NativeVideoTrackViewProps,
  NativeWaitingRoomCameraViewProps,
} from './nativeLiveKit';

export type {
  NativeMicMeterSample,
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

type LiveKitNativeVolumeModule = {
  createVolumeProcessor?: (pcId: number, trackId: string) => string;
  deleteVolumeProcessor?: (reactTag: string, pcId: number, trackId: string) => boolean;
  createMultibandVolumeProcessor?: (
    options: {
      bands: number;
      minFrequency: number;
      maxFrequency: number;
      updateInterval: number;
    },
    pcId: number,
    trackId: string,
  ) => string;
  deleteMultibandVolumeProcessor?: (
    reactTag: string,
    pcId: number,
    trackId: string,
  ) => boolean;
};

type LoopbackTrack = {
  id?: string;
  enabled?: boolean;
  stop?: () => void;
  _setVolume?: (volume: number) => void;
};

type LoopbackPeerConnection = {
  addTrack: (track: unknown, stream: unknown) => unknown;
  createOffer: (options?: {
    offerToReceiveAudio?: boolean;
    offerToReceiveVideo?: boolean;
  }) => Promise<unknown>;
  createAnswer: () => Promise<unknown>;
  setLocalDescription: (desc: unknown) => Promise<void>;
  setRemoteDescription: (desc: unknown) => Promise<void>;
  addIceCandidate: (candidate: unknown) => Promise<void>;
  getReceivers?: () => Array<{ track?: LoopbackTrack | null }>;
  addEventListener?: (type: string, listener: (event: any) => void) => void;
  close: () => void;
};

export function startNativeMicMeter(
  onSample: (sample: NativeMicMeterSample) => void,
): () => void {
  if (
    Platform.OS === 'web' ||
    !hasLinkedWebRtcNativeModule() ||
    !hasLinkedLiveKitNativeModule()
  ) {
    return () => {};
  }

  registerNativeWebRtcGlobals();

  const webrtc = getLiveKitWebRtcModule();
  const liveKitNativeModule = NativeModules?.LivekitReactNativeModule as
    | (LiveKitNativeVolumeModule & {
        addListener?: (eventName: string) => void;
        removeListeners?: (count: number) => void;
      })
    | undefined;

  if (
    !webrtc?.mediaDevices?.getUserMedia ||
    !liveKitNativeModule?.createVolumeProcessor
  ) {
    return () => {};
  }

  let stopped = false;
  let cleanedUp = false;
  let stream: { getAudioTracks?: () => LoopbackTrack[]; getTracks?: () => LoopbackTrack[] } | null =
    null;
  let audioTrack: LoopbackTrack | null = null;
  let senderPc: LoopbackPeerConnection | null = null;
  let receiverPc: LoopbackPeerConnection | null = null;
  let volumeTag: string | null = null;
  let multibandTag: string | null = null;
  let volumeSub: { remove?: () => void } | null = null;
  let multibandSub: { remove?: () => void } | null = null;
  let iosRecordingStarted = false;
  let decayTimer: ReturnType<typeof setInterval> | null = null;

  const cleanup = () => {
    stopped = true;
    if (cleanedUp) return;
    cleanedUp = true;

    if (decayTimer) {
      clearInterval(decayTimer);
      decayTimer = null;
    }

    try {
      volumeSub?.remove?.();
    } catch {
      // Ignore subscription cleanup error
    }
    volumeSub = null;

    try {
      multibandSub?.remove?.();
    } catch {
      // Ignore subscription cleanup error
    }
    multibandSub = null;

    const trackId = audioTrack?.id;
    if (volumeTag && trackId) {
      try {
        liveKitNativeModule.deleteVolumeProcessor?.(volumeTag, -1, trackId);
      } catch {
        // Ignore processor teardown error
      }
    }
    volumeTag = null;

    if (multibandTag && trackId) {
      try {
        liveKitNativeModule.deleteMultibandVolumeProcessor?.(multibandTag, -1, trackId);
      } catch {
        // Ignore processor teardown error
      }
    }
    multibandTag = null;

    try {
      senderPc?.close();
    } catch {
      // Ignore peer connection close error
    }
    senderPc = null;

    try {
      receiverPc?.close();
    } catch {
      // Ignore peer connection close error
    }
    receiverPc = null;

    if (Platform.OS === 'ios' && iosRecordingStarted) {
      iosRecordingStarted = false;
      try {
        void webrtc.AudioDeviceModule?.stopRecording?.().catch(() => {});
      } catch {
        // Ignore iOS recording stop error
      }
    }

    try {
      audioTrack?.stop?.();
    } catch {
      // Ignore track stop error
    }

    try {
      const tracks = stream?.getTracks?.() ?? [];
      for (const track of tracks) {
        track?.stop?.();
      }
    } catch {
      // Ignore stream track stop error
    }
    audioTrack = null;
    stream = null;
  };

  void (async () => {
    try {
      const acquired = (await webrtc.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      })) as unknown as {
        getAudioTracks?: () => LoopbackTrack[];
        getTracks?: () => LoopbackTrack[];
      } | null;

      if (stopped || !acquired) {
        if (acquired) {
          stream = acquired;
        }
        cleanup();
        return;
      }

      stream = acquired;
      const track = acquired.getAudioTracks?.()[0] ?? null;
      if (!track?.id) {
        cleanup();
        return;
      }
      audioTrack = track;

      const emitter = new NativeEventEmitter(liveKitNativeModule as never);
      let smoothLevel = 0;
      const smoothBands = [0, 0, 0, 0];
      const latestBands = [0, 0, 0, 0];
      let lastEmitAt = 0;
      let lastVolumeAt = 0;

      const emitSample = (rawLevel: number) => {
        if (stopped) return;
        smoothLevel =
          rawLevel > smoothLevel
            ? rawLevel
            : Math.round(smoothLevel * 0.68 + rawLevel * 0.32);
        for (let idx = 0; idx < 4; idx += 1) {
          const weight = idx === 1 || idx === 2 ? 1.05 : 0.82;
          const combined =
            rawLevel === 0
              ? 0
              : Math.max(Math.round(rawLevel * weight), latestBands[idx]);
          smoothBands[idx] =
            combined > smoothBands[idx]
              ? combined
              : Math.round(smoothBands[idx] * 0.68 + combined * 0.32);
        }
        onSample({
          level: smoothLevel,
          bands: [smoothBands[0], smoothBands[1], smoothBands[2], smoothBands[3]],
        });
      };

      volumeTag = liveKitNativeModule.createVolumeProcessor!(-1, track.id);
      volumeSub = emitter.addListener(
        'LK_VOLUME_PROCESSED',
        (event: { id?: string; volume?: number } | null) => {
          if (stopped || !event || event.id !== volumeTag || typeof event.volume !== 'number') {
            return;
          }
          const now = Date.now();
          if (now - lastEmitAt < 33) return;
          lastEmitAt = now;
          lastVolumeAt = now;
          const rawLevel =
            event.volume < 0.003
              ? 0
              : Math.min(100, Math.round(Math.pow(event.volume * 8.5, 0.58) * 100));
          emitSample(rawLevel);
        },
      );

      if (typeof liveKitNativeModule.createMultibandVolumeProcessor === 'function') {
        multibandTag = liveKitNativeModule.createMultibandVolumeProcessor(
          {
            bands: 4,
            minFrequency: 120,
            maxFrequency: 3400,
            updateInterval: 45,
          },
          -1,
          track.id,
        );
        multibandSub = emitter.addListener(
          'LK_MULTIBAND_PROCESSED',
          (event: { id?: string; magnitudes?: number[] } | null) => {
            if (
              stopped ||
              !event ||
              event.id !== multibandTag ||
              !Array.isArray(event.magnitudes)
            ) {
              return;
            }
            for (let idx = 0; idx < 4; idx += 1) {
              const mag = event.magnitudes[idx];
              if (typeof mag === 'number' && !Number.isNaN(mag)) {
                latestBands[idx] = Math.min(100, Math.max(0, Math.round(mag * 100)));
              }
            }
          },
        );
      }

      if (Platform.OS === 'ios') {
        await webrtc.AudioDeviceModule?.startRecording?.();
        iosRecordingStarted = true;
        if (stopped) {
          cleanup();
          return;
        }
      } else if (Platform.OS === 'android') {
        const PeerConn = webrtc.RTCPeerConnection as unknown as new (config: {
          iceServers: unknown[];
        }) => LoopbackPeerConnection;

        senderPc = new PeerConn({ iceServers: [] });
        receiverPc = new PeerConn({ iceServers: [] });

        const muteTrack = (remoteTrack?: LoopbackTrack | null) => {
          if (!remoteTrack) return;
          try {
            remoteTrack.enabled = false;
            remoteTrack._setVolume?.(0);
          } catch {
            // Ignore remote mute error
          }
        };

        const senderPendingIce: unknown[] = [];
        const receiverPendingIce: unknown[] = [];
        let senderRemoteSet = false;
        let receiverRemoteSet = false;

        receiverPc.addEventListener?.('track', (ev: { track?: LoopbackTrack | null }) => {
          muteTrack(ev?.track);
        });

        senderPc.addEventListener?.('icecandidate', (ev: { candidate?: unknown }) => {
          if (stopped || !ev?.candidate || !receiverPc) return;
          if (receiverRemoteSet) {
            void receiverPc.addIceCandidate(ev.candidate).catch(() => {});
          } else {
            receiverPendingIce.push(ev.candidate);
          }
        });

        receiverPc.addEventListener?.('icecandidate', (ev: { candidate?: unknown }) => {
          if (stopped || !ev?.candidate || !senderPc) return;
          if (senderRemoteSet) {
            void senderPc.addIceCandidate(ev.candidate).catch(() => {});
          } else {
            senderPendingIce.push(ev.candidate);
          }
        });

        senderPc.addTrack(track, acquired);

        const offer = await senderPc.createOffer({
          offerToReceiveAudio: false,
          offerToReceiveVideo: false,
        });
        if (stopped) {
          cleanup();
          return;
        }

        await senderPc.setLocalDescription(offer);
        if (stopped) {
          cleanup();
          return;
        }

        await receiverPc.setRemoteDescription(offer);
        receiverRemoteSet = true;
        for (const receiver of receiverPc.getReceivers?.() ?? []) {
          muteTrack(receiver?.track);
        }
        for (const candidate of receiverPendingIce.splice(0)) {
          void receiverPc.addIceCandidate(candidate).catch(() => {});
        }
        if (stopped) {
          cleanup();
          return;
        }

        const answer = await receiverPc.createAnswer();
        if (stopped) {
          cleanup();
          return;
        }

        await receiverPc.setLocalDescription(answer);
        if (stopped) {
          cleanup();
          return;
        }

        await senderPc.setRemoteDescription(answer);
        senderRemoteSet = true;
        for (const candidate of senderPendingIce.splice(0)) {
          void senderPc.addIceCandidate(candidate).catch(() => {});
        }
        if (stopped) {
          cleanup();
          return;
        }
      }

      decayTimer = setInterval(() => {
        if (!stopped && smoothLevel > 0 && Date.now() - lastVolumeAt > 180) {
          emitSample(0);
        }
      }, 100);
    } catch {
      cleanup();
    }
  })();

  return cleanup;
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

let activeWaitingRoomCameraStop: (() => void) | null = null;

export function stopNativeWaitingRoomCameraPreview(): void {
  const stop = activeWaitingRoomCameraStop;
  activeWaitingRoomCameraStop = null;
  stop?.();
}

export const NativeWaitingRoomCameraView: React.FC<NativeWaitingRoomCameraViewProps> = React.memo(
  ({ facing = 'front', mirror = false, fitMode = 'cover' }) => {
    const isWeb = Platform.OS === 'web';
    const canUseWebRtcPreview = !isWeb && hasLinkedWebRtcNativeModule();
    const [streamUrl, setStreamUrl] = useState<string>('');
    const [useCameraViewFallback, setUseCameraViewFallback] = useState<boolean>(false);

    useEffect(() => {
      if (!canUseWebRtcPreview) return;
      registerNativeWebRtcGlobals();
      const webrtc = getLiveKitWebRtcModule();
      if (!webrtc?.mediaDevices?.getUserMedia || !webrtc?.RTCView) {
        setUseCameraViewFallback(true);
        return;
      }

      type PreviewStream = {
        toURL?: () => string;
        getTracks?: () => Array<{ stop?: () => void }>;
        release?: (releaseTracks?: boolean) => void;
      };

      let cancelled = false;
      let cleanedUp = false;
      let acquiredStream: PreviewStream | null = null;

      const stopPreview = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (activeWaitingRoomCameraStop === stopPreview) {
          activeWaitingRoomCameraStop = null;
        }
        try {
          for (const track of acquiredStream?.getTracks?.() ?? []) {
            track?.stop?.();
          }
        } catch {
          // Ignore track stop errors
        }
        try {
          acquiredStream?.release?.(false);
        } catch {
          // Ignore stream release errors
        }
        acquiredStream = null;
      };

      activeWaitingRoomCameraStop = stopPreview;

      void (async () => {
        try {
          const stream = (await webrtc.mediaDevices.getUserMedia({
            video: { facingMode: facing === 'back' ? 'environment' : 'user' },
            audio: false,
          })) as unknown as PreviewStream | null;

          if (cancelled || !stream) {
            acquiredStream = stream;
            stopPreview();
            return;
          }

          acquiredStream = stream;
          const url = stream.toURL?.() ?? '';
          if (!url) {
            stopPreview();
            setUseCameraViewFallback(true);
            return;
          }

          setUseCameraViewFallback(false);
          setStreamUrl(url);
        } catch {
          stopPreview();
          if (!cancelled) {
            setUseCameraViewFallback(true);
          }
        }
      })();

      return () => {
        cancelled = true;
        setStreamUrl('');
        stopPreview();
      };
    }, [canUseWebRtcPreview, facing]);

    if (isWeb) return null;

    const webrtc = canUseWebRtcPreview ? getLiveKitWebRtcModule() : null;
    if (canUseWebRtcPreview && !useCameraViewFallback && webrtc?.RTCView) {
      if (!streamUrl) return null;
      const RTCView = webrtc.RTCView;
      return (
        <RTCView
          streamURL={streamUrl}
          mirror={mirror}
          objectFit={fitMode}
          zOrder={0}
          style={StyleSheet.absoluteFill}
        />
      );
    }

    return (
      <CameraView
        facing={facing}
        mirror={mirror}
        style={[
          StyleSheet.absoluteFill,
          mirror ? { transform: [{ scaleX: -1 }] } : null,
        ]}
      />
    );
  },
);
