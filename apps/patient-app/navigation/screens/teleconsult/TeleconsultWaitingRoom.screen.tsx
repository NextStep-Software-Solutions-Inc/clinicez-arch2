import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { StaticScreenProps } from '@react-navigation/native';
import { useAutoVideoOrientation } from '@clinicez/comms-sdk/react';
import {
  Calendar,
  Clock,
  Mic,
  MicOff,
  RectangleHorizontal,
  RectangleVertical,
  // lucide-react-native v1.52+ maps FlipVertical2 to triangles-centerline-dashed-vertical
  // (left/right triangles across a vertical mirror axis), matching horizontal video mirroring.
  FlipVertical2,
  ShieldCheck,
  Video as VideoIcon,
  VideoOff,
} from 'lucide-react-native';
import BackButton from '../../../components/ui/BackButton';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useClinicalEmpathyTheme } from '../../../constants/clinicalEmpathy';
import { useScreenLayout } from '../../../hooks/useScreenLayout';
import { useAuth } from '../../../contexts/AuthContext';
import { useUser } from '@clerk/expo';
import { dialog } from '../../../utils/dialog';
import { teleconsultApi, type PatientTeleconsultCallDto } from '../../../services/api';
import { extractInitials } from '../../../services/home/homeDashboardService';
import {
  NativeWaitingRoomCameraView,
  checkNativeTeleconsultPermissions,
  requestNativeTeleconsultPermissions,
  startNativeMicMeter,
  stopNativeWaitingRoomCameraPreview,
  type NativeTeleconsultPermissionResult,
} from '../../../utils/teleconsult/nativeLiveKit';

const WebWaitingRoomPreview: React.FC<{
  stream: MediaStream | null;
  fitMode?: 'cover' | 'contain';
  mirror?: boolean;
  onIntrinsicDimensions?: (width: number, height: number) => void;
}> = React.memo(({ stream, fitMode = 'cover', mirror = false, onIntrinsicDimensions }) => {
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const onDimsRef = useRef(onIntrinsicDimensions);
  onDimsRef.current = onIntrinsicDimensions;

  useEffect(() => {
    const el = videoElRef.current;
    if (!el || !stream) return;
    el.srcObject = stream;
    const reportDims = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        onDimsRef.current?.(el.videoWidth, el.videoHeight);
      }
    };
    el.addEventListener('loadedmetadata', reportDims);
    el.addEventListener('loadeddata', reportDims);
    reportDims();
    return () => {
      el.removeEventListener('loadedmetadata', reportDims);
      el.removeEventListener('loadeddata', reportDims);
      el.srcObject = null;
    };
  }, [stream]);

  if (Platform.OS !== 'web' || !stream) return null;

  return React.createElement('video', {
    ref: videoElRef,
    autoPlay: true,
    playsInline: true,
    muted: true,
    style: {
      width: '100%',
      height: '100%',
      objectFit: fitMode,
      transform: mirror ? 'scaleX(-1)' : undefined,
    },
  });
});

type Props = StaticScreenProps<{
  appointmentId?: string;
  id?: string;
  callId?: string;
  patientName?: string;
  clinicianName?: string;
  scheduledTime?: string;
  paymentPolicy?: 'Prepaid' | 'Postpaid';
  paymentStatus?: 'Unpaid' | 'Paid' | 'Overridden';
}>;

export default function TeleconsultWaitingRoomScreen({ route }: Props) {
  const { colors, spacing, radii } = useAppTheme();
  const empathy = useClinicalEmpathyTheme();
  const layout = useScreenLayout();
  const { isDesktop } = layout;
  const navigation = useNavigation<any>();
  const { user } = useUser();
  const { getToken } = useAuth();

  const appointmentId = route.params?.appointmentId ?? route.params?.id ?? '';
  const callId = route.params?.callId ?? `call-${appointmentId}`;
  const authenticatedUserName =
    user?.fullName?.trim() ||
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
    '';
  const rawPatientName = route.params?.patientName?.trim();
  const patientName =
    authenticatedUserName ||
    (rawPatientName && rawPatientName.toLowerCase() !== 'me' ? rawPatientName : '') ||
    'Patient';
  const clinicianName = route.params?.clinicianName ?? 'Attending Clinician';
  const scheduledTime = route.params?.scheduledTime ?? 'Today, Scheduled Session';

  const [recordingConsent, setRecordingConsent] = useState<'Pending' | 'Approved' | 'Rejected' | 'Disabled'>('Pending');
  const [isReadyToAdmit, setIsReadyToAdmit] = useState(false);
  const [callSessionData, setCallSessionData] = useState<PatientTeleconsultCallDto | null>(null);
  const [isCameraEnabled, setIsCameraEnabled] = useState(true);
  const [isMicEnabled, setIsMicEnabled] = useState(true);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [micBands, setMicBands] = useState<readonly number[]>([0, 0, 0, 0]);
  const [hardwareNote, setHardwareNote] = useState<string>('Checking camera & mic...');
  const [hasNativeCameraPermission, setHasNativeCameraPermission] = useState<boolean>(false);
  const [hasNativeMicPermission, setHasNativeMicPermission] = useState<boolean>(false);
  const [nativePermissionBlocked, setNativePermissionBlocked] = useState<boolean>(false);
  const [isLeavingToCall, setIsLeavingToCall] = useState<boolean>(false);
  const stopNativeMicMeterRef = useRef<(() => void) | null>(null);
  const isDemo =
    process.env.EXPO_PUBLIC_ENABLE_DEMO_TELECONSULT === 'true' ||
    process.env.EXPO_PUBLIC_DEMO_TELECONSULT === 'true';

  const clinicianInitials = useMemo(() => extractInitials(clinicianName), [clinicianName]);

  const requestWaitingRoomNativePermissions = useCallback(async (): Promise<NativeTeleconsultPermissionResult | null> => {
    if (Platform.OS === 'web') return null;
    const perms = await requestNativeTeleconsultPermissions();
    setHasNativeCameraPermission(perms.camera);
    setHasNativeMicPermission(perms.microphone);
    setNativePermissionBlocked(!perms.canAskAgain && (!perms.camera || !perms.microphone));
    if (perms.camera && perms.microphone) {
      setHardwareNote('Camera & Mic Ready');
    } else if (perms.camera) {
      setHardwareNote('Camera Ready — Microphone permission needed');
    } else if (perms.microphone) {
      setHardwareNote('Mic Ready — Camera permission needed');
    } else {
      setHardwareNote('Camera & Mic permission required');
    }
    return perms;
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' || (hasNativeCameraPermission && hasNativeMicPermission)) {
      return;
    }
    let active = true;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      void checkNativeTeleconsultPermissions().then((perms) => {
        if (!active) return;
        if (!perms.camera && !perms.microphone) return;
        setHasNativeCameraPermission(perms.camera);
        setHasNativeMicPermission(perms.microphone);
        if (perms.camera && perms.microphone) {
          setNativePermissionBlocked(false);
          setHardwareNote('Camera & Mic Ready');
        } else if (perms.camera) {
          setHardwareNote('Camera Ready — Microphone permission needed');
        } else if (perms.microphone) {
          setHardwareNote('Mic Ready — Camera permission needed');
        }
      });
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [hasNativeCameraPermission, hasNativeMicPermission]);

  // Acquire local browser camera/microphone self-preview on web, or request native permissions
  useEffect(() => {
    if (Platform.OS !== 'web') {
      void requestWaitingRoomNativePermissions();
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setHardwareNote('Camera Preview Unavailable');
      return;
    }
    let cancelled = false;
    let acquiredStream: MediaStream | null = null;

    navigator.mediaDevices
      .getUserMedia({ video: true, audio: true })
      .catch(() => navigator.mediaDevices.getUserMedia({ video: true, audio: false }))
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        acquiredStream = stream;
        setLocalStream(stream);
        const hasAudio = stream.getAudioTracks().length > 0;
        setHardwareNote(hasAudio ? 'Camera & Mic Ready' : 'Camera Ready');
      })
      .catch(() => {
        if (!cancelled) {
          setHardwareNote('Camera Preview Ready');
        }
      });

    return () => {
      cancelled = true;
      acquiredStream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Responsive ~30fps time-domain RMS + 4 vocal-band audio sampler for Patient Waiting Room
  useEffect(() => {
    if (Platform.OS !== 'web' || !localStream || localStream.getAudioTracks().length === 0) {
      setMicLevel(0);
      setMicBands([0, 0, 0, 0]);
      return;
    }
    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;

    let cancelled = false;
    let rafId: number | null = null;
    const ctx = new AudioCtx() as AudioContext;
    const tryResume = () => {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    };
    tryResume();
    window.addEventListener('pointerdown', tryResume, { passive: true });
    window.addEventListener('keydown', tryResume, { passive: true });

    const source = ctx.createMediaStreamSource(localStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.35;
    source.connect(analyser);

    const timeData = new Uint8Array(analyser.fftSize);
    const freqData = new Uint8Array(analyser.frequencyBinCount);
    let smoothLevel = 0;
    const smoothBands = [0, 0, 0, 0];
    let lastEmit = 0;

    const sample = (now: number) => {
      if (cancelled) return;
      rafId = requestAnimationFrame(sample);
      if (now - lastEmit < 33) return;
      lastEmit = now;

      const audioTrack = localStream.getAudioTracks()[0];
      if (!audioTrack || !audioTrack.enabled) {
        if (smoothLevel > 0) {
          smoothLevel = 0;
          smoothBands.fill(0);
          setMicLevel(0);
          setMicBands([0, 0, 0, 0]);
        }
        return;
      }

      analyser.getByteTimeDomainData(timeData);
      let sqSum = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        const centered = (timeData[i] - 128) / 128;
        sqSum += centered * centered;
      }
      const rms = Math.sqrt(sqSum / timeData.length);
      const rawLevel = rms < 0.003 ? 0 : Math.min(100, Math.round(Math.pow(rms * 8.5, 0.58) * 100));
      smoothLevel = rawLevel > smoothLevel ? rawLevel : Math.round(smoothLevel * 0.72 + rawLevel * 0.28);

      analyser.getByteFrequencyData(freqData);
      const bandRanges: Array<[number, number]> = [
        [1, 3],
        [3, 7],
        [7, 14],
        [14, 24],
      ];
      const nextBands = bandRanges.map(([start, end], idx) => {
        let peak = 0;
        for (let b = start; b < Math.min(end, freqData.length); b += 1) {
          if (freqData[b] > peak) peak = freqData[b];
        }
        const freqBoost = Math.min(100, Math.round(Math.pow((peak / 255) * 1.45, 0.7) * 100));
        const combined = rawLevel === 0 ? 0 : Math.max(Math.round(rawLevel * (idx === 1 || idx === 2 ? 1.05 : 0.82)), freqBoost);
        const prev = smoothBands[idx];
        const next = combined > prev ? combined : Math.round(prev * 0.7 + combined * 0.3);
        smoothBands[idx] = next;
        return next;
      });

      setMicLevel(smoothLevel);
      setMicBands(nextBands);
    };

    rafId = requestAnimationFrame(sample);

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('pointerdown', tryResume);
      window.removeEventListener('keydown', tryResume);
      ctx.close().catch(() => {});
    };
  }, [localStream]);

  // Native audio waveform sampler via LiveKit volume processors
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!hasNativeMicPermission || !isMicEnabled || isLeavingToCall) {
      stopNativeMicMeterRef.current?.();
      stopNativeMicMeterRef.current = null;
      setMicLevel(0);
      setMicBands([0, 0, 0, 0]);
      return;
    }

    const stop = startNativeMicMeter(({ level, bands }) => {
      setMicLevel(level);
      setMicBands(bands);
    });
    stopNativeMicMeterRef.current = stop;

    return () => {
      stop();
      if (stopNativeMicMeterRef.current === stop) {
        stopNativeMicMeterRef.current = null;
      }
      setMicLevel(0);
      setMicBands([0, 0, 0, 0]);
    };
  }, [hasNativeMicPermission, isMicEnabled, isLeavingToCall]);

  const handleToggleCamera = useCallback(() => {
    setIsCameraEnabled((prev) => {
      const next = !prev;
      localStream?.getVideoTracks().forEach((t) => {
        t.enabled = next;
      });
      return next;
    });
  }, [localStream]);

  const handleToggleMic = useCallback(() => {
    setIsMicEnabled((prev) => {
      const next = !prev;
      localStream?.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
      return next;
    });
  }, [localStream]);

  // Doctor admission and call polling (non-gated by payment status)
  useEffect(() => {
    if (isDemo) {
      // Simulate doctor ready to admit after 2.5 seconds for demo/preview mode
      const timer = setTimeout(() => {
        setIsReadyToAdmit(true);
      }, 2500);

      return () => clearTimeout(timer);
    } else {
      setIsReadyToAdmit(false);

      const targetGuid = callId.replace(/^call-/, '') || appointmentId;
      const isGuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetGuid);

      let isMounted = true;

      const pollCallStatus = async () => {
        if (!isGuid) return;
        try {
          const callData = await teleconsultApi.getCall(getToken, targetGuid);
          if (!isMounted || !callData) return;

          setCallSessionData(callData);

          const status = callData.status?.toLowerCase();
          const isAdmittedStatus =
            (status === 'admitted' ||
              status === 'active' ||
              status === 'incall' ||
              status === 'connected') &&
            Boolean(callData.joinToken);

          setIsReadyToAdmit(isAdmittedStatus);
        } catch {
          // Silent polling retry on transient network error
        }
      };

      pollCallStatus();
      const interval = setInterval(pollCallStatus, 3000);

      return () => {
        isMounted = false;
        clearInterval(interval);
      };
    }
  }, [appointmentId, callId, getToken, isDemo]);

  const handleSubmitConsent = useCallback(async (approved: boolean, _reason?: string) => {
    setRecordingConsent(approved ? 'Approved' : 'Rejected');
    if (approved) {
      dialog.alert('Consent Saved', 'Your consent for recording this consultation has been saved. Your clinician will be notified.');
    } else {
      dialog.alert('Consultation Without Recording', "You've chosen not to record this visit. Your consultation will proceed normally without recording.");
    }
  }, []);

  const windowDimensions = useWindowDimensions();
  const { videoOrientation, toggleOrientation, reportVideoDimensions } = useAutoVideoOrientation({
    defaultOrientation: 'portrait',
    externalDimensions: windowDimensions,
  });
  const [fitMode, setFitMode] = useState<'cover' | 'contain'>('cover');
  const [isVideoMirrored, setIsVideoMirrored] = useState<boolean>(false);

  const handleToggleFrameFit = useCallback(() => {
    toggleOrientation();
    setFitMode((prev) => (prev === 'cover' ? 'contain' : 'cover'));
  }, [toggleOrientation]);

  const handleToggleMirror = useCallback(() => {
    setIsVideoMirrored((prev) => !prev);
  }, []);

  const proceedToCall = useCallback(() => {
    stopNativeMicMeterRef.current?.();
    stopNativeMicMeterRef.current = null;
    stopNativeWaitingRoomCameraPreview();
    setIsLeavingToCall(true);
    navigation.replace('Main', {
      screen: 'TeleconsultCallScreen',
      params: {
        callId,
        appointmentId,
        clinicianName,
        patientName,
        isRecorded: recordingConsent === 'Approved',
        isVideoMirrored,
        roomName: callSessionData?.roomName ?? `room-${callId}`,
        relayUrl: callSessionData?.relayUrl ?? undefined,
        joinToken: callSessionData?.joinToken ?? undefined,
      },
    });
  }, [appointmentId, callId, clinicianName, isVideoMirrored, navigation, patientName, recordingConsent, callSessionData]);

  const handleEnterCall = useCallback(() => {
    if (Platform.OS !== 'web' && (!hasNativeCameraPermission || !hasNativeMicPermission)) {
      const missingBoth = !hasNativeCameraPermission && !hasNativeMicPermission;
      const missingMicOnly = hasNativeCameraPermission && !hasNativeMicPermission;
      const title = missingBoth
        ? 'Camera & Microphone Needed'
        : missingMicOnly
          ? 'Microphone Access Needed'
          : 'Camera Access Needed';
      const message = missingBoth
        ? 'Camera and microphone access are not enabled. Your clinician will not be able to see or hear you until you allow them. You can still join to listen and use in-call chat.'
        : missingMicOnly
          ? 'Microphone access is not enabled, so your clinician will not be able to hear you. You can enable it now or join in listen-and-chat mode.'
          : 'Camera access is not enabled, so your clinician will not be able to see you. You can enable it now or join with audio only.';

      dialog.alert(
        title,
        message,
        [
          {
            text: !hasNativeMicPermission ? 'Join Listen & Chat Only' : 'Join Audio Only',
            style: 'cancel',
            onPress: () => {
              proceedToCall();
            },
          },
          nativePermissionBlocked
            ? {
                text: 'Open Settings',
                style: 'default',
                onPress: () => {
                  void Linking.openSettings();
                },
              }
            : {
                text: 'Enable Permissions',
                style: 'default',
                onPress: async () => {
                  const perms = await requestWaitingRoomNativePermissions();
                  if (perms?.camera && perms?.microphone) {
                    proceedToCall();
                  }
                },
              },
        ],
        { type: 'warning', cancelable: true },
      );
      return;
    }

    if (
      Platform.OS === 'web' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function' &&
      (!localStream || localStream.getAudioTracks().length === 0)
    ) {
      dialog.alert(
        !localStream ? 'Camera & Microphone Needed' : 'Microphone Access Needed',
        'Browser camera or microphone access is not enabled. Your clinician may not be able to see or hear you. You can allow access in your browser settings or join in listen-and-chat mode.',
        [
          {
            text: 'Join Anyway',
            style: 'cancel',
            onPress: () => {
              proceedToCall();
            },
          },
          {
            text: 'Stay in Waiting Room',
            style: 'default',
          },
        ],
        { type: 'warning', cancelable: true },
      );
      return;
    }

    proceedToCall();
  }, [
    hasNativeCameraPermission,
    hasNativeMicPermission,
    localStream,
    nativePermissionBlocked,
    proceedToCall,
    requestWaitingRoomNativePermissions,
  ]);

  const handleNavigateBack = useCallback(() => {
    if (typeof navigation.canGoBack === 'function' && navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    const routeNames: string[] = navigation.getState?.()?.routeNames ?? [];
    if (appointmentId) {
      if (routeNames.includes('AppointmentDetailScreen')) {
        navigation.navigate('AppointmentDetailScreen', {
          id: appointmentId,
          appointmentId,
        });
        return;
      }
      if (routeNames.includes('Main')) {
        navigation.navigate('Main', {
          screen: 'AppointmentDetailScreen',
          params: { id: appointmentId, appointmentId },
        });
        return;
      }
    }
    if (routeNames.includes('BottomTabs')) {
      navigation.navigate('BottomTabs', { screen: 'AppointmentsScreen' });
      return;
    }
    if (routeNames.includes('Main')) {
      navigation.navigate('Main', {
        screen: 'BottomTabs',
        params: { screen: 'AppointmentsScreen' },
      });
    }
  }, [appointmentId, navigation]);

  const handleCancelCall = useCallback(async () => {
    const ok = await dialog.confirm({
      title: 'Leave Waiting Room',
      message: 'Are you sure you want to exit the virtual waiting room?',
      confirmLabel: 'Leave',
      destructive: true,
    });
    if (ok) {
      if (typeof navigation.canGoBack === 'function' && navigation.canGoBack()) {
        navigation.goBack();
      } else {
        handleNavigateBack();
      }
    }
  }, [handleNavigateBack, navigation]);

  const ce = empathy.colors;
  const typ = empathy.typography;
  const isCompactWidth = windowDimensions.width < 560;
  const glassBackdropWebStyle = Platform.OS === 'web'
    ? ({ backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' } as any)
    : null;

  const isVoiceAudible = isMicEnabled && micLevel >= 6;
  const waveformBarHeights = !isMicEnabled
    ? [4, 4, 4, 4]
    : micBands.slice(0, 4).map((band, idx) => {
        const pct = Math.max(0, Math.min(100, band));
        if (pct < 4) return 4;
        const maxH = idx === 1 || idx === 2 ? 18 : 14;
        return Math.max(5, Math.min(maxH, Math.round(4 + (pct / 100) * (maxH - 4))));
      });

  const mediaDockElement = (
    <View
      style={[
        styles.mediaDock,
        glassBackdropWebStyle,
        {
          backgroundColor: ce.backdropScrim,
          borderColor: ce.glassPillBorder,
          borderRadius: radii.full,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
        onPress={handleToggleMic}
        style={({ pressed }) => [
          styles.mediaCircleBtn,
          {
            backgroundColor: isMicEnabled ? ce.surface : ce.roseAccent,
            borderRadius: radii.full,
            opacity: pressed ? 0.86 : 1,
          },
        ]}
      >
        {isMicEnabled ? (
          <Mic size={18} color={ce.navyText} />
        ) : (
          <MicOff size={18} color={ce.onPrimary} />
        )}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
        onPress={handleToggleCamera}
        style={({ pressed }) => [
          styles.mediaCircleBtn,
          {
            backgroundColor: isCameraEnabled ? ce.surface : ce.roseAccent,
            borderRadius: radii.full,
            opacity: pressed ? 0.86 : 1,
          },
        ]}
      >
        {isCameraEnabled ? (
          <VideoIcon size={18} color={ce.navyText} />
        ) : (
          <VideoOff size={18} color={ce.onPrimary} />
        )}
      </Pressable>

      <Pressable
        testID="btn-toggle-orientation"
        accessibilityRole="button"
        accessibilityLabel={
          videoOrientation === 'landscape'
            ? 'Switch to portrait view'
            : 'Switch to landscape view'
        }
        onPress={handleToggleFrameFit}
        style={({ pressed }) => [
          styles.mediaCircleBtn,
          {
            backgroundColor: ce.surface,
            borderRadius: radii.full,
            opacity: pressed ? 0.86 : 1,
          },
        ]}
      >
        {videoOrientation === 'landscape' ? (
          <RectangleVertical size={18} color={ce.navyText} />
        ) : (
          <RectangleHorizontal size={18} color={ce.navyText} />
        )}
      </Pressable>

      <Pressable
        testID="btn-toggle-mirror"
        accessibilityRole="button"
        accessibilityLabel={isVideoMirrored ? 'Unmirror preview video' : 'Mirror preview video'}
        onPress={handleToggleMirror}
        style={({ pressed }) => [
          styles.mediaCircleBtn,
          {
            backgroundColor: isVideoMirrored ? ce.primary : ce.surface,
            borderRadius: radii.full,
            opacity: pressed ? 0.86 : 1,
          },
        ]}
      >
        <FlipVertical2 size={18} color={isVideoMirrored ? ce.onPrimary : ce.navyText} />
      </Pressable>
    </View>
  );

  return (
    <View
      testID="waiting-room-fullscreen-stage"
      style={[styles.fullscreenRoot, { backgroundColor: ce.inverseSurface }]}
    >
      {/* Full-Bleed Edge-to-Edge Live Camera Preview Canvas */}
      <View style={styles.videoBackdrop}>
        {Platform.OS === 'web' && isCameraEnabled && localStream ? (
          <WebWaitingRoomPreview
            stream={localStream}
            fitMode={fitMode}
            mirror={isVideoMirrored}
            onIntrinsicDimensions={reportVideoDimensions}
          />
        ) : Platform.OS !== 'web' && isCameraEnabled && hasNativeCameraPermission && !isLeavingToCall ? (
          <NativeWaitingRoomCameraView
            facing="front"
            mirror={isVideoMirrored}
            fitMode={fitMode}
          />
        ) : (
          <View style={styles.previewPlaceholder}>
            <View
              style={[
                styles.placeholderAvatarCircle,
                {
                  backgroundColor: ce.glassPillBg,
                  borderColor: ce.glassPillBorder,
                  borderRadius: radii.full,
                },
              ]}
            >
              {isCameraEnabled ? (
                <VideoIcon size={32} color={ce.inverseText} />
              ) : (
                <VideoOff size={32} color={ce.inverseText} />
              )}
            </View>
            <Text style={[typ.labelLg, { color: ce.inverseText }]}>
              {isCameraEnabled ? hardwareNote : 'Camera Paused'}
            </Text>
            <Text style={[typ.bodySm, { color: ce.healthPassMuted, textAlign: 'center', maxWidth: 320 }]}>
              {isCameraEnabled
                ? 'Your camera and audio stay private until you enter the consultation room.'
                : 'Tap the camera button below to turn your video back on.'}
            </Text>
            {Platform.OS !== 'web' &&
            isCameraEnabled &&
            (!hasNativeCameraPermission || !hasNativeMicPermission) ? (
              <Pressable
                testID="btn-waiting-room-request-permissions"
                accessibilityRole="button"
                accessibilityLabel={
                  nativePermissionBlocked ? 'Open device settings' : 'Enable camera and microphone'
                }
                onPress={() => {
                  if (nativePermissionBlocked) {
                    void Linking.openSettings();
                  } else {
                    void requestWaitingRoomNativePermissions();
                  }
                }}
                style={({ pressed }) => [
                  styles.glassPill,
                  {
                    backgroundColor: ce.primary,
                    borderColor: ce.glassPillBorder,
                    borderRadius: radii.full,
                    opacity: pressed ? 0.85 : 1,
                    marginTop: spacing.xs,
                  },
                ]}
              >
                <Text style={[typ.labelBold, { color: ce.onPrimary }]}>
                  {nativePermissionBlocked ? 'Open Settings' : 'Enable Camera & Mic'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>

      {/* Top Floating Overlay: Back + Attending Clinician Pill (Left) | Live Mic & Encryption Pills (Right) */}
      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
        style={[
          styles.topOverlayWrap,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: isDesktop ? spacing.lg : spacing.sm,
          },
        ]}
      >
        <View style={styles.topOverlayRow} pointerEvents="box-none">
          <View style={styles.topLeftCluster}>
            <BackButton
              variant="overlay"
              accessibilityLabel="Back to Appointment"
              onPress={handleNavigateBack}
            />

            <View
              testID="waiting-room-clinician-pill"
              style={[
                styles.clinicianGlassPill,
                glassBackdropWebStyle,
                {
                  backgroundColor: ce.backdropScrim,
                  borderColor: ce.glassPillBorder,
                  borderRadius: radii.full,
                },
              ]}
            >
              <View
                style={[
                  styles.clinicianAvatarSm,
                  {
                    backgroundColor: ce.primary,
                    borderRadius: radii.full,
                  },
                ]}
              >
                <Text style={[typ.labelSm, { color: ce.onPrimary, fontWeight: '700' }]}>
                  {clinicianInitials}
                </Text>
              </View>
              <View style={styles.clinicianPillCopy}>
                <Text style={[typ.labelMd, { color: ce.inverseText }]} numberOfLines={1}>
                  {clinicianName}
                </Text>
                <View style={styles.clinicianScheduleRow}>
                  <Calendar size={11} color={ce.healthPassMuted} />
                  <Text
                    style={[typ.labelSm, { color: ce.healthPassMuted, flexShrink: 1 }]}
                    numberOfLines={1}
                  >
                    {scheduledTime}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          <View style={styles.topRightCluster}>
            <View
              testID="audio-waveform-meter"
              accessibilityLabel={
                !isMicEnabled
                  ? 'Microphone muted'
                  : isVoiceAudible
                    ? 'Microphone detecting sound'
                    : 'Microphone active'
              }
              style={[
                styles.waveformPill,
                glassBackdropWebStyle,
                {
                  backgroundColor: isVoiceAudible ? ce.primary : ce.backdropScrim,
                  borderColor: isVoiceAudible ? ce.onPrimary : ce.glassPillBorder,
                  borderRadius: radii.full,
                },
                Platform.OS === 'web'
                  ? ({
                      transition: 'background-color 160ms ease, border-color 160ms ease',
                    } as any)
                  : null,
              ]}
            >
              {isMicEnabled ? (
                <Mic size={13} color={ce.inverseText} />
              ) : (
                <MicOff size={13} color={ce.inverseText} />
              )}
              <View style={styles.waveformBars}>
                {waveformBarHeights.map((barHeight, idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.waveformBar,
                      {
                        height: barHeight,
                        borderRadius: radii.full,
                        backgroundColor: ce.inverseText,
                        opacity: !isMicEnabled ? 0.35 : isVoiceAudible ? 1 : 0.48,
                      },
                      Platform.OS === 'web'
                        ? ({ transition: 'height 75ms ease-out, opacity 140ms ease' } as any)
                        : null,
                    ]}
                  />
                ))}
              </View>
            </View>

            {!isCompactWidth ? (
              <View
                style={[
                  styles.securityGlassPill,
                  glassBackdropWebStyle,
                  {
                    backgroundColor: ce.backdropScrim,
                    borderColor: ce.glassPillBorder,
                    borderRadius: radii.full,
                  },
                ]}
              >
                <ShieldCheck size={14} color={ce.inverseAccent} />
                <Text style={[typ.labelSm, { color: ce.inverseText }]}>
                  Encrypted Video
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </SafeAreaView>

      {/* Bottom Floating Overlay: Media Controls + Inline Actions */}
      <SafeAreaView
        edges={['bottom']}
        pointerEvents="box-none"
        style={[
          styles.bottomOverlayWrap,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingBottom: isDesktop ? spacing.lg : spacing.md,
            gap: spacing.md,
          },
        ]}
      >
        {!isDesktop ? (
          <View style={styles.mobileMediaDockCenter} pointerEvents="box-none">
            {mediaDockElement}
          </View>
        ) : null}

        <View
          testID="waiting-room-bottom-actions"
          style={[
            styles.bottomActionRow,
            isDesktop ? styles.bottomActionRowDesktop : styles.bottomActionRowMobile,
            { gap: spacing.sm },
          ]}
        >
          <View style={isDesktop ? styles.bottomSideSlotLeft : styles.actionBtnCompactSecondary}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Leave Waiting Room"
              onPress={() => void handleCancelCall()}
              style={({ pressed }) => [
                styles.secondaryActionBtn,
                isCompactWidth && styles.actionBtnCompactPad,
                glassBackdropWebStyle,
                {
                  backgroundColor: ce.dangerGlassBg,
                  borderColor: ce.dangerGlassBorder,
                  borderRadius: radii.full,
                  opacity: pressed ? 0.82 : 1,
                },
              ]}
            >
              <Text style={[typ.labelMd, { color: ce.inverseText }]} numberOfLines={1}>
                {isCompactWidth ? 'Leave' : 'Leave Waiting Room'}
              </Text>
            </Pressable>
          </View>

          {isDesktop ? (
            <View style={styles.bottomCenterSlot}>{mediaDockElement}</View>
          ) : null}

          <View style={isDesktop ? styles.bottomSideSlotRight : styles.actionBtnFlexPrimary}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isReadyToAdmit
                  ? 'Enter Consultation Room'
                  : 'Waiting for the clinician to start'
              }
              disabled={!isReadyToAdmit}
              onPress={handleEnterCall}
              style={({ pressed }) => [
                styles.primaryActionBtn,
                isCompactWidth && styles.actionBtnCompactPad,
                !isReadyToAdmit ? glassBackdropWebStyle : null,
                {
                  backgroundColor:
                    isReadyToAdmit ? ce.primary : ce.backdropScrim,
                  borderColor:
                    isReadyToAdmit ? colors.transparent : ce.glassPillBorder,
                  borderWidth: isReadyToAdmit ? 0 : 1,
                  borderRadius: radii.full,
                  opacity: !isReadyToAdmit ? 0.82 : pressed ? 0.9 : 1,
                },
              ]}
            >
              {isReadyToAdmit ? (
                <VideoIcon size={17} color={ce.onPrimary} />
              ) : (
                <Clock size={17} color={ce.inverseText} />
              )}
              <Text
                style={[
                  typ.labelBold,
                  { color: isReadyToAdmit ? ce.onPrimary : ce.inverseText },
                ]}
                numberOfLines={1}
              >
                {isReadyToAdmit
                  ? isCompactWidth
                    ? 'Enter Room'
                    : 'Enter Consultation Room'
                  : isCompactWidth
                    ? 'Waiting for clinician...'
                    : 'Waiting for the clinician to start...'}
              </Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  fullscreenRoot: {
    flex: 1,
    width: '100%',
    height: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  videoBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  previewPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 28,
  },
  placeholderAvatarCircle: {
    width: 72,
    height: 72,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topOverlayWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
  },
  topOverlayRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  topLeftCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
    minWidth: 0,
  },
  topRightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  clinicianGlassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 6,
    paddingRight: 14,
    paddingVertical: 5,
    borderWidth: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  clinicianAvatarSm: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  clinicianPillCopy: {
    flexShrink: 1,
    minWidth: 0,
    gap: 1,
  },
  clinicianScheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  waveformPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
  },
  waveformBars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 18,
  },
  waveformBar: {
    width: 3,
  },
  securityGlassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
  },
  glassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
  },
  liveDotSm: {
    width: 7,
    height: 7,
  },
  bottomOverlayWrap: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    alignItems: 'center',
  },
  mobileMediaDockCenter: {
    width: '100%',
    alignItems: 'center',
  },
  mediaDock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
  },
  mediaCircleBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomActionRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  bottomActionRowDesktop: {
    justifyContent: 'space-between',
  },
  bottomActionRowMobile: {
    justifyContent: 'space-between',
  },
  bottomSideSlotLeft: {
    flex: 1,
    alignItems: 'flex-start',
  },
  bottomCenterSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomSideSlotRight: {
    flex: 1,
    alignItems: 'flex-end',
  },
  actionBtnCompactSecondary: {
    flexShrink: 0,
  },
  actionBtnFlexPrimary: {
    flex: 1,
    minWidth: 0,
  },
  actionBtnCompactPad: {
    paddingHorizontal: 16,
  },
  primaryActionBtn: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 22,
    paddingVertical: 11,
  },
  secondaryActionBtn: {
    minHeight: 46,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 11,
  },
});
