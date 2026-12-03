import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  ArrowLeft,
  Calendar,
  Clock,
  Lock,
  Mic,
  MicOff,
  RotateCw,
  // lucide-react-native v1.52+ maps FlipVertical2 to triangles-centerline-dashed-vertical
  // (left/right triangles across a vertical mirror axis), matching horizontal video mirroring.
  FlipVertical2,
  ShieldCheck,
  Video as VideoIcon,
  VideoOff,
} from 'lucide-react-native';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useClinicalEmpathyTheme } from '../../../constants/clinicalEmpathy';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { useAuth } from '../../../contexts/AuthContext';
import { useUser } from '@clerk/expo';
import { dialog } from '../../../utils/dialog';
import { teleconsultApi, type PatientTeleconsultCallDto } from '../../../services/api';
import { extractInitials } from '../../../services/home/homeDashboardService';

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
  callId?: string;
  patientName?: string;
  clinicianName?: string;
  scheduledTime?: string;
  paymentPolicy?: 'Prepaid' | 'Postpaid' | 'Exempt';
  paymentStatus?: 'Unpaid' | 'Paid' | 'Exempt' | 'Overridden';
  isYakapExempt?: boolean;
}>;

export default function TeleconsultWaitingRoomScreen({ route }: Props) {
  const { colors, spacing, radii } = useAppTheme();
  const empathy = useClinicalEmpathyTheme();
  const { isDesktop } = useBreakpoint();
  const navigation = useNavigation<any>();
  const { user } = useUser();
  const { getToken } = useAuth();

  const appointmentId = route.params?.appointmentId ?? '';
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
  const paymentPolicy = route.params?.paymentPolicy ?? 'Exempt';
  const paymentStatus = route.params?.paymentStatus ?? 'Paid';
  const isYakapExempt = route.params?.isYakapExempt ?? true;

  const [recordingConsent, setRecordingConsent] = useState<'Pending' | 'Approved' | 'Rejected' | 'Disabled'>('Pending');
  const [isReadyToAdmit, setIsReadyToAdmit] = useState(false);
  const [callSessionData, setCallSessionData] = useState<PatientTeleconsultCallDto | null>(null);
  const [isCameraEnabled, setIsCameraEnabled] = useState(true);
  const [isMicEnabled, setIsMicEnabled] = useState(true);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [micBands, setMicBands] = useState<readonly number[]>([0, 0, 0, 0]);
  const [hardwareNote, setHardwareNote] = useState<string>('Checking camera & mic...');
  const isDemo =
    process.env.EXPO_PUBLIC_ENABLE_DEMO_TELECONSULT === 'true' ||
    process.env.EXPO_PUBLIC_DEMO_TELECONSULT === 'true';

  const isPrepaidBlocked = paymentPolicy === 'Prepaid' && paymentStatus === 'Unpaid' && !isYakapExempt;
  const clinicianInitials = useMemo(() => extractInitials(clinicianName), [clinicianName]);

  // Acquire local browser camera/microphone self-preview on web
  useEffect(() => {
    if (Platform.OS !== 'web') {
      setHardwareNote('Camera Preview Ready');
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

  // Doctor admission gating and call polling
  useEffect(() => {
    // If prepaid blocked and not yakap exempt, cannot admit
    const isBlocked = paymentPolicy === 'Prepaid' && paymentStatus === 'Unpaid' && !isYakapExempt;
    if (isBlocked) return;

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
  }, [appointmentId, callId, getToken, isDemo, isYakapExempt, paymentPolicy, paymentStatus]);

  const handleSubmitConsent = useCallback(async (approved: boolean, _reason?: string) => {
    setRecordingConsent(approved ? 'Approved' : 'Rejected');
    if (approved) {
      dialog.alert('Consent Saved', 'Your consent for recording this consultation has been saved. Your clinician will be notified.');
    } else {
      dialog.alert('Consultation Without Recording', "You've chosen not to record this visit. Your consultation will proceed normally without recording.");
    }
  }, []);

  const windowDimensions = useWindowDimensions();
  const { toggleOrientation, reportVideoDimensions } = useAutoVideoOrientation({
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

  const handleEnterCall = useCallback(() => {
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

  const handleCancelCall = useCallback(async () => {
    const ok = await dialog.confirm({
      title: 'Leave Waiting Room',
      message: 'Are you sure you want to exit the virtual waiting room?',
      confirmLabel: 'Leave',
      destructive: true,
    });
    if (ok) {
      navigation.goBack();
    }
  }, [navigation]);

  const paymentCopy = useMemo(() => {
    if (isPrepaidBlocked) {
      return {
        title: 'Payment Required Before Visit',
        subtitle: 'Please settle your prepaid teleconsultation fee so your physician can admit you into the video room.',
      };
    }
    if (paymentPolicy === 'Postpaid') {
      return {
        title: isReadyToAdmit ? 'Ready to Join Consultation' : 'Pay After Your Visit',
        subtitle: isReadyToAdmit
          ? 'Your physician has opened the video room. Tap Enter Consultation Room below.'
          : 'No payment is needed right now. Charges will be settled after your visit.',
      };
    }
    if (paymentPolicy === 'Exempt') {
      return {
        title: isReadyToAdmit ? 'Ready to Join Consultation' : 'No Payment Needed',
        subtitle: isReadyToAdmit
          ? 'Your physician has opened the video room. Tap Enter Consultation Room below.'
          : 'This visit is exempt from upfront payment and ready once your clinician joins.',
      };
    }
    return {
      title: isReadyToAdmit ? 'Ready to Join Consultation' : 'Payment Confirmed',
      subtitle: isReadyToAdmit
        ? 'Your physician has opened the video room. Tap Enter Consultation Room below.'
        : 'Your prepayment is cleared. Please stay on this screen while your physician prepares the room.',
    };
  }, [isPrepaidBlocked, isReadyToAdmit, paymentPolicy]);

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
        accessibilityLabel="Toggle video frame fit"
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
        <RotateCw size={18} color={ce.navyText} />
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
            paddingHorizontal: isDesktop ? spacing.xl : spacing.md,
            paddingTop: isDesktop ? spacing.lg : spacing.sm,
          },
        ]}
      >
        <View style={styles.topOverlayRow} pointerEvents="box-none">
          <View style={styles.topLeftCluster}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to Appointment"
              onPress={() => navigation.goBack()}
              style={({ pressed }) => [
                styles.backCircleBtn,
                glassBackdropWebStyle,
                {
                  backgroundColor: ce.backdropScrim,
                  borderColor: ce.glassPillBorder,
                  borderRadius: radii.full,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <ArrowLeft size={18} color={ce.inverseText} />
            </Pressable>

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

            {(!isCameraEnabled || !localStream) && !isCompactWidth ? (
              <View
                style={[
                  styles.glassPill,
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
                    styles.liveDotSm,
                    {
                      backgroundColor: isCameraEnabled ? ce.emeraldDot : ce.amberText,
                      borderRadius: radii.full,
                    },
                  ]}
                />
                <Text style={[typ.labelSm, { color: ce.inverseText }]}>
                  {isCameraEnabled ? hardwareNote : 'Camera Paused'}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </SafeAreaView>

      {/* Bottom Floating Overlay: Optional Payment Gate + Media Controls + Inline Actions */}
      <SafeAreaView
        edges={['bottom']}
        pointerEvents="box-none"
        style={[
          styles.bottomOverlayWrap,
          {
            paddingHorizontal: isDesktop ? spacing.xl : spacing.md,
            paddingBottom: isDesktop ? spacing.lg : spacing.md,
            gap: spacing.md,
          },
        ]}
      >
        {isPrepaidBlocked ? (
          <View
            style={[
              styles.paymentGateCard,
              glassBackdropWebStyle,
              {
                backgroundColor: ce.amberSoftBg,
                borderColor: ce.amberText,
                borderRadius: radii.lg,
                padding: spacing.md,
              },
            ]}
          >
            <View style={styles.readinessHeaderRow}>
              <View
                style={[
                  styles.readinessIconCircle,
                  {
                    backgroundColor: ce.surface,
                    borderRadius: radii.full,
                  },
                ]}
              >
                <Lock size={16} color={ce.amberText} />
              </View>
              <View style={styles.readinessCopyCol}>
                <Text style={[typ.labelLg, { color: ce.amberText }]}>
                  {paymentCopy.title}
                </Text>
                <Text style={[typ.bodySm, { color: ce.bodyText, marginTop: 2 }]}>
                  {paymentCopy.subtitle}
                </Text>
              </View>
            </View>
          </View>
        ) : null}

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
                  backgroundColor: ce.backdropScrim,
                  borderColor: ce.glassPillBorder,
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
                isReadyToAdmit && !isPrepaidBlocked
                  ? 'Enter Consultation Room'
                  : 'Waiting for the clinician to start'
              }
              disabled={!isReadyToAdmit || isPrepaidBlocked}
              onPress={handleEnterCall}
              style={({ pressed }) => [
                styles.primaryActionBtn,
                isCompactWidth && styles.actionBtnCompactPad,
                !isReadyToAdmit || isPrepaidBlocked ? glassBackdropWebStyle : null,
                {
                  backgroundColor:
                    isReadyToAdmit && !isPrepaidBlocked ? ce.primary : ce.backdropScrim,
                  borderColor:
                    isReadyToAdmit && !isPrepaidBlocked ? colors.transparent : ce.glassPillBorder,
                  borderWidth: isReadyToAdmit && !isPrepaidBlocked ? 0 : 1,
                  borderRadius: radii.full,
                  opacity: !isReadyToAdmit || isPrepaidBlocked ? 0.82 : pressed ? 0.9 : 1,
                },
              ]}
            >
              {isReadyToAdmit && !isPrepaidBlocked ? (
                <VideoIcon size={17} color={ce.onPrimary} />
              ) : (
                <Clock size={17} color={ce.inverseText} />
              )}
              <Text
                style={[
                  typ.labelBold,
                  { color: isReadyToAdmit && !isPrepaidBlocked ? ce.onPrimary : ce.inverseText },
                ]}
                numberOfLines={1}
              >
                {isReadyToAdmit && !isPrepaidBlocked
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
    zIndex: 20,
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
  backCircleBtn: {
    width: 42,
    height: 42,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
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
  paymentGateCard: {
    width: '100%',
    maxWidth: 480,
    borderWidth: 1,
  },
  readinessHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  readinessIconCircle: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  readinessCopyCol: {
    flex: 1,
    minWidth: 0,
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
