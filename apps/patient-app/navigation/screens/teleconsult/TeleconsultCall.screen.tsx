import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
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
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { darkColors, fontSizeScale, radiusScale } from '@clinicez/design-tokens';
import { useNavigation } from '@react-navigation/native';
import type { StaticScreenProps } from '@react-navigation/native';
import { CallStage } from '@clinicez/comms-sdk/native-ui';
import type { CommsCallIconName, ThreadMessage } from '@clinicez/comms-sdk/native-ui';
import {
  PatientInCallChatDrawer,
  PatientParticipantsSidebar,
} from './TeleconsultInCallDrawers';
import { useCallSession } from '@clinicez/comms-sdk';
import {
  LiveKitMediaAdapter,
  LocalPreviewMediaAdapter,
  hasMultipleVideoInputs,
  isWebRtcSupported,
  type IMediaRoomAdapter,
  type RemoteMediaParticipant,
} from '@clinicez/comms-sdk/core';
import { useAutoVideoOrientation } from '@clinicez/comms-sdk/react';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import ThemedText from '../../../components/ui/ThemedText';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useUser } from '@clerk/expo';
import { teleconsultApi } from '../../../services/api';
import { dialog } from '../../../utils/dialog';
import {
  NativeVideoTrackView,
  checkNativeTeleconsultPermissions,
  registerNativeWebRtcGlobals,
  requestNativeTeleconsultPermissions,
  startNativeAudioSession,
  stopNativeAudioSession,
} from '../../../utils/teleconsult/nativeLiveKit';
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  SwitchCamera,
  MessageSquare,
  PhoneOff,
  RectangleHorizontal,
  RectangleVertical,
  // lucide-react-native v1.52+ maps FlipVertical2 to triangles-centerline-dashed-vertical
  // (left/right triangles across a vertical mirror axis), matching horizontal video mirroring.
  FlipVertical2,
  Copy,
  Maximize2,
  Lock,
  ShieldCheck,
  Circle,
  Users,
} from 'lucide-react-native';

type Props = StaticScreenProps<{
  callId?: string;
  appointmentId?: string;
  clinicianName?: string;
  patientName?: string;
  isRecorded?: boolean;
  isVideoMirrored?: boolean;
  roomName?: string;
  relayUrl?: string;
  joinToken?: string;
}>;

interface WebVideoTrackViewProps {
  track: unknown;
  muted?: boolean;
  mirror?: boolean;
  objectFit?: 'cover' | 'contain';
  onIntrinsicDimensions?: (width: number, height: number) => void;
}

const WebVideoTrackView: React.FC<WebVideoTrackViewProps> = React.memo(
  ({ track, muted = false, mirror = false, objectFit = 'cover', onIntrinsicDimensions }) => {
    const videoElRef = useRef<HTMLVideoElement | null>(null);
    const onDimsRef = useRef(onIntrinsicDimensions);
    onDimsRef.current = onIntrinsicDimensions;

    useEffect(() => {
      const el = videoElRef.current;
      if (!el || !track) return;
      const reportIntrinsicDims = () => {
        if (el.videoWidth > 0 && el.videoHeight > 0) {
          onDimsRef.current?.(el.videoWidth, el.videoHeight);
        }
      };
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        reportIntrinsicDims();
      }
      el.addEventListener('loadedmetadata', reportIntrinsicDims);
      el.addEventListener('loadeddata', reportIntrinsicDims);
      el.addEventListener('resize', reportIntrinsicDims);
      return () => {
        el.removeEventListener('loadedmetadata', reportIntrinsicDims);
        el.removeEventListener('loadeddata', reportIntrinsicDims);
        el.removeEventListener('resize', reportIntrinsicDims);
      };
    }, [track]);

    useEffect(() => {
      const el = videoElRef.current;
      if (!el || !track) return;
      const attachable = track as {
        attach?: (element: HTMLMediaElement) => void;
        detach?: (element?: HTMLMediaElement) => void;
      };
      if (typeof attachable.attach === 'function') {
        attachable.attach(el);
        return () => {
          attachable.detach?.(el);
        };
      }
      if (typeof MediaStream !== 'undefined' && track instanceof MediaStreamTrack) {
        el.srcObject = new MediaStream([track]);
        return () => {
          if (el.srcObject) {
            el.srcObject = null;
          }
        };
      }
      return undefined;
    }, [track]);

    if (Platform.OS !== 'web' || !track) return null;

    return React.createElement('video', {
      ref: videoElRef,
      autoPlay: true,
      playsInline: true,
      muted,
      style: {
        width: '100%',
        height: '100%',
        objectFit,
        transform: mirror ? 'scaleX(-1)' : undefined,
      },
    });
  }
);

const WebAudioTrackView: React.FC<{ track: unknown }> = ({ track }) => {
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioElRef.current;
    if (!el || !track) return;
    const attachable = track as {
      attach?: (element: HTMLMediaElement) => void;
      detach?: (element?: HTMLMediaElement) => void;
    };
    if (typeof attachable.attach === 'function') {
      attachable.attach(el);
      return () => {
        attachable.detach?.(el);
      };
    }
    if (typeof MediaStream !== 'undefined' && track instanceof MediaStreamTrack) {
      el.srcObject = new MediaStream([track]);
      return () => {
        if (el.srcObject) {
          el.srcObject = null;
        }
      };
    }
    return undefined;
  }, [track]);

  if (Platform.OS !== 'web' || !track) return null;
  return React.createElement('audio', {
    ref: audioElRef,
    autoPlay: true,
    playsInline: true,
  });
};

function formatCallDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function extractStageInitials(name?: string | null): string {
  if (!name) return '??';
  const cleaned = name
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(dr|dra|prof|mr|mrs|ms|mx)\.\s+/i, '')
    .trim();
  const parts = cleaned.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default function TeleconsultCallScreen({ route }: Props) {
  const { colors, spacing } = useAppTheme();
  const isDarkTheme = colors.background === darkColors.background;
  const insets = useSafeAreaInsets();
  const { getToken } = useAuth();
  const { user: clerkUser } = useUser();
  const navigation = useNavigation<any>();

  const appointmentId = route.params?.appointmentId;
  const callId = route.params?.callId ?? 'call-session';
  const clinicianName = route.params?.clinicianName ?? 'Attending Clinician';
  const authenticatedPatientName =
    clerkUser?.fullName?.trim() ||
    [clerkUser?.firstName, clerkUser?.lastName].filter(Boolean).join(' ').trim() ||
    '';
  const rawRoutePatientName = route.params?.patientName?.trim();
  const patientName =
    authenticatedPatientName ||
    (rawRoutePatientName && rawRoutePatientName.toLowerCase() !== 'me' ? rawRoutePatientName : '') ||
    'You';
  const isRecorded =
    route.params?.isRecorded === true ||
    String(route.params?.isRecorded).toLowerCase() === 'true';
  const roomName = route.params?.roomName ?? (callId ? `call-${callId.replace(/-/g, '')}` : 'teleconsult-room');
  const [activeRelayUrl, setActiveRelayUrl] = useState<string>(route.params?.relayUrl ?? '');
  const [activeJoinToken, setActiveJoinToken] = useState<string>(route.params?.joinToken ?? '');
  const relayUrl = activeRelayUrl;
  const joinToken = activeJoinToken;

  useEffect(() => {
    if (route.params?.relayUrl) {
      setActiveRelayUrl(route.params.relayUrl);
    }
    if (route.params?.joinToken) {
      setActiveJoinToken(route.params.joinToken);
    }
  }, [route.params?.joinToken, route.params?.relayUrl]);

  const isDemo =
    process.env.EXPO_PUBLIC_ENABLE_DEMO_TELECONSULT === 'true' ||
    process.env.EXPO_PUBLIC_DEMO_TELECONSULT === 'true';

  // Patients may only enter an active call once the clinician has started and issued live media credentials
  const hasActiveJoinCredentials = Boolean(isDemo || (joinToken.trim() && relayUrl.trim()));

  const [, setIsFrontCamera] = useState(true);
  const [canSwitchCamera, setCanSwitchCamera] = useState<boolean>(Platform.OS !== 'web');
  const [isVideoMirrored, setIsVideoMirrored] = useState<boolean>(
    route.params?.isVideoMirrored === true ||
      String(route.params?.isVideoMirrored).toLowerCase() === 'true'
  );
  const handleToggleMirror = useCallback(() => {
    setIsVideoMirrored((prev) => !prev);
  }, []);
  const [localVideoTrack, setLocalVideoTrack] = useState<unknown | null>(null);
  const [remoteVideoTrack, setRemoteVideoTrack] = useState<unknown | null>(null);
  const [remoteAudioTrack, setRemoteAudioTrack] = useState<unknown | null>(null);
  const [remoteParticipants, setRemoteParticipants] = useState<RemoteMediaParticipant[]>([]);
  const [isRoomConnected, setIsRoomConnected] = useState<boolean>(false);
  const isRoomConnectedRef = useRef<boolean>(false);
  isRoomConnectedRef.current = isRoomConnected;
  const hasExitedCallRef = useRef<boolean>(false);
  const didNavigateExitRef = useRef<boolean>(false);

  const navigateBackToHome = useCallback(() => {
    hasExitedCallRef.current = true;
    if (didNavigateExitRef.current) return;
    didNavigateExitRef.current = true;
    const navState = navigation.getState?.();
    const routeNames: string[] = Array.isArray(navState?.routeNames) ? navState.routeNames : [];
    if (routeNames.includes('BottomTabs')) {
      if (typeof navigation.reset === 'function') {
        navigation.reset({
          index: 0,
          routes: [{ name: 'BottomTabs', params: { screen: 'HomeScreen' } }],
        });
        return;
      }
      navigation.navigate('BottomTabs', { screen: 'HomeScreen' });
      return;
    }
    if (routeNames.includes('Main')) {
      navigation.navigate('Main', { screen: 'BottomTabs', params: { screen: 'HomeScreen' } });
      return;
    }
    if (typeof navigation.canGoBack === 'function' && navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.navigate('HomeScreen');
  }, [navigation]);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [permissionDeniedInfo, setPermissionDeniedInfo] = useState<{
    camera: boolean;
    microphone: boolean;
    canAskAgain: boolean;
  } | null>(null);
  const [permissionRetryCount, setPermissionRetryCount] = useState(0);
  const [networkQuality, setNetworkQuality] = useState<'excellent' | 'good' | 'poor' | 'reconnecting'>('good');

  const mediaAdapter = useMemo<IMediaRoomAdapter | undefined>(() => {
    if (Platform.OS !== 'web') {
      registerNativeWebRtcGlobals();
    }
    if (isWebRtcSupported()) {
      return new LiveKitMediaAdapter();
    }
    if (Platform.OS === 'web' || isDemo) {
      return new LocalPreviewMediaAdapter();
    }
    return undefined;
  }, [isDemo]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      setCanSwitchCamera(true);
      return;
    }
    let mounted = true;
    void hasMultipleVideoInputs().then((multi) => {
      if (mounted) {
        setCanSwitchCamera(multi);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const session = useCallSession(callId, {
    isDoctor: false,
    participantName: patientName,
    participantRole: 'Patient',
    announcePresence: true,
    isVideoMirrored,
    participantIdentity: `patient:${callId}`,
    remoteParticipantDisplayName: clinicianName,
    clinicianDisplayName: clinicianName,
    patientDisplayName: patientName,
    roomName,
    mediaAdapter,
    onJoinCall: async () => {
      if (joinToken && relayUrl) {
        return {
          liveKitToken: joinToken,
          roomName,
          wsUrl: relayUrl,
          participantIdentity: `patient:${callId}`,
        };
      }
    },
  });

  const joinCallRef = useRef(session.joinCall);
  joinCallRef.current = session.joinCall;

  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isParticipantsOpen, setIsParticipantsOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [pendingConsentSessionId, setPendingConsentSessionId] = useState<string | null>(null);
  const [recordingNotice, setRecordingNotice] = useState<string | null>(null);
  const [isRemoteRecordingActive, setIsRemoteRecordingActive] = useState(false);
  const [remoteRecordingStartedAtUtc, setRemoteRecordingStartedAtUtc] = useState<string | null>(null);
  const [remoteRecordingDurationSeconds, setRemoteRecordingDurationSeconds] = useState(0);
  const [privacyBlurEnabled, setPrivacyBlurEnabled] = useState(false);
  const recordingNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isAnyRemoteRecording =
    isRemoteRecordingActive || Boolean(session.recordingState.isRemoteRecording);
  const isAnyRemoteRecordingRef = useRef<boolean>(isAnyRemoteRecording);
  isAnyRemoteRecordingRef.current = isAnyRemoteRecording;
  const syncedRemoteRecordingStartedAtUtc =
    session.recordingState.remoteRecordingStartedAtUtc || remoteRecordingStartedAtUtc;
  const prevSdkRemoteRecordingRef = useRef<boolean>(false);

  const showTransientRecordingNotice = useCallback((message: string) => {
    if (recordingNoticeTimerRef.current) {
      clearTimeout(recordingNoticeTimerRef.current);
    }
    setRecordingNotice(message);
    recordingNoticeTimerRef.current = setTimeout(() => {
      setRecordingNotice(null);
      recordingNoticeTimerRef.current = null;
    }, 6500);
  }, []);

  useEffect(() => {
    return () => {
      if (recordingNoticeTimerRef.current) {
        clearTimeout(recordingNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const cur = Boolean(session.recordingState.isRemoteRecording);
    if (prevSdkRemoteRecordingRef.current && !cur) {
      setIsRemoteRecordingActive(false);
      setRemoteRecordingStartedAtUtc(null);
    }
    prevSdkRemoteRecordingRef.current = cur;
  }, [session.recordingState.isRemoteRecording]);

  useEffect(() => {
    if (!isAnyRemoteRecording) {
      setRemoteRecordingDurationSeconds(0);
      return;
    }
    const computeElapsed = () => {
      if (syncedRemoteRecordingStartedAtUtc) {
        const parsedMs = Date.parse(syncedRemoteRecordingStartedAtUtc);
        if (!Number.isNaN(parsedMs)) {
          return Math.max(0, Math.floor((Date.now() - parsedMs) / 1000));
        }
      }
      return null;
    };
    const initialElapsed = computeElapsed();
    if (initialElapsed !== null) {
      setRemoteRecordingDurationSeconds(initialElapsed);
    }
    const timer = setInterval(() => {
      const elapsed = computeElapsed();
      setRemoteRecordingDurationSeconds((prev) => (elapsed !== null ? elapsed : prev + 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [isAnyRemoteRecording, syncedRemoteRecordingStartedAtUtc]);
  const [chatMessages, setChatMessages] = useState<ThreadMessage[]>([]);
  const isChatOpenRef = useRef(isChatOpen);
  isChatOpenRef.current = isChatOpen;

  const handleRespondRecordingConsent = useCallback(
    async (approved: boolean) => {
      const consentSessionId = pendingConsentSessionId;
      setPendingConsentSessionId(null);
      setIsRemoteRecordingActive(approved);
      if (mediaAdapter?.sendDataMessage) {
        try {
          await mediaAdapter.sendDataMessage(
            JSON.stringify({
              type: 'recording_consent_response',
              recordingSessionId: consentSessionId,
              approved,
            }),
          );
        } catch {
          // Best-effort DataChannel signal
        }
      }
    },
    [mediaAdapter, pendingConsentSessionId],
  );

  const handleToggleChat = useCallback(() => {
    setIsChatOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsParticipantsOpen(false);
        setUnreadChatCount(0);
      }
      return next;
    });
  }, []);

  const handleToggleParticipants = useCallback(() => {
    setIsParticipantsOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsChatOpen(false);
      }
      return next;
    });
  }, []);

  const handleSendChatMessage = useCallback(
    async (text: string) => {
      const newId = `pat-msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const sentAtUtc = new Date().toISOString();
      const outgoing: ThreadMessage = {
        id: newId,
        seq: Date.now(),
        conversationId: callId || 'teleconsult-chat',
        senderType: 'Patient',
        senderId: `patient:${callId}`,
        senderDisplayName: patientName,
        contentText: text,
        visibility: 'Public',
        state: 'Sending',
        clientSentAtUtc: sentAtUtc,
      };
      setChatMessages((prev) => [...prev, outgoing]);
      if (mediaAdapter?.sendDataMessage) {
        try {
          await mediaAdapter.sendDataMessage(
            JSON.stringify({
              type: 'chat',
              id: newId,
              senderId: `patient:${callId}`,
              senderName: patientName,
              senderRole: 'Patient',
              text,
              sentAtUtc,
            })
          );
          setChatMessages((prev) =>
            prev.map((m) => (m.id === newId ? { ...m, state: 'Received' } : m))
          );
          return;
        } catch {
          // Fall back to Waiting status if DataChannel send fails transiently
        }
      }
      setChatMessages((prev) =>
        prev.map((m) => (m.id === newId ? { ...m, state: 'Waiting' } : m))
      );
    },
    [callId, mediaAdapter, patientName]
  );

  // Bind LiveKit/media adapter events for real-time tracks, participants, chat, and clinician call-end signals
  useEffect(() => {
    if (!mediaAdapter) return;
    const syncTracks = () => {
      setLocalVideoTrack(mediaAdapter.getLocalVideoTrack());
      setRemoteVideoTrack(mediaAdapter.getRemoteVideoTrack());
      setRemoteAudioTrack(mediaAdapter.getRemoteAudioTrack());
      setRemoteParticipants(mediaAdapter.getRemoteParticipants ? mediaAdapter.getRemoteParticipants() : []);
      setIsRoomConnected(mediaAdapter.isConnected());
      if (mediaAdapter.getNetworkQuality) {
        setNetworkQuality(mediaAdapter.getNetworkQuality());
      }
    };

    syncTracks();
    const unsubs = [
      mediaAdapter.on('trackSubscribed', syncTracks),
      mediaAdapter.on('trackUnsubscribed', syncTracks),
      mediaAdapter.on('participantJoined', syncTracks),
      mediaAdapter.on('participantLeft', syncTracks),
      mediaAdapter.on('localTrackChanged', syncTracks),
      mediaAdapter.on('activeSpeakersChanged', syncTracks),
      mediaAdapter.on('connected', () => {
        setConnectionError(null);
        syncTracks();
      }),
      mediaAdapter.on('disconnected', syncTracks),
      mediaAdapter.on('networkQualityChanged', (quality) => {
        if (quality === 'excellent' || quality === 'good' || quality === 'poor' || quality === 'reconnecting') {
          setNetworkQuality(quality);
        }
      }),
      mediaAdapter.on('dataMessageReceived', (rawPayload) => {
        if (typeof rawPayload !== 'string') return;
        try {
          const parsed = JSON.parse(rawPayload) as {
            type?: string;
            id?: string;
            senderId?: string;
            senderName?: string;
            senderRole?: string;
            text?: string;
            sentAtUtc?: string;
            recordingSessionId?: string;
            approved?: boolean;
          };
          if (parsed.type === 'call_ended_by_clinician') {
            mediaAdapter.disconnect().catch(() => {});
            navigateBackToHome();
          } else if (parsed.type === 'recording_consent_requested') {
            setRecordingNotice(null);
            setPendingConsentSessionId(parsed.recordingSessionId || 'pending');
          } else if (parsed.type === 'recording_consent_cancelled') {
            setPendingConsentSessionId(null);
          } else if (parsed.type === 'recording_started') {
            setRecordingNotice(null);
            setPendingConsentSessionId(null);
            setIsRemoteRecordingActive(true);
            const startedAt = (parsed as { recordingStartedAtUtc?: string | null }).recordingStartedAtUtc;
            setRemoteRecordingStartedAtUtc(
              typeof startedAt === 'string' && startedAt.trim() ? startedAt : new Date().toISOString()
            );
          } else if (parsed.type === 'recording_stopped') {
            const wasRecording = isAnyRemoteRecordingRef.current;
            setPendingConsentSessionId(null);
            setIsRemoteRecordingActive(false);
            setRemoteRecordingStartedAtUtc(null);
            if (wasRecording) {
              showTransientRecordingNotice(
                "Recording stopped — saved securely to your clinic's consultation record.",
              );
            }
          } else if (parsed.type === 'recording_consent_response') {
            setPendingConsentSessionId(null);
            const approved = Boolean(parsed.approved);
            setIsRemoteRecordingActive(approved);
            setRemoteRecordingStartedAtUtc(approved ? new Date().toISOString() : null);
          } else if (parsed.type === 'presence') {
            const presenceRec = parsed as { isRecording?: boolean; recordingStartedAtUtc?: string | null };
            if (presenceRec.isRecording === true) {
              setPendingConsentSessionId(null);
              setRemoteRecordingStartedAtUtc(
                typeof presenceRec.recordingStartedAtUtc === 'string' && presenceRec.recordingStartedAtUtc.trim()
                  ? presenceRec.recordingStartedAtUtc
                  : (prev) => prev ?? new Date().toISOString()
              );
            }
          } else if (parsed.type === 'chat' && parsed.text) {
            const isStaffSender =
              parsed.senderRole === 'Clinician' || parsed.senderRole === 'Staff';
            const incoming: ThreadMessage = {
              id: parsed.id || `dc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              seq: Date.now(),
              conversationId: callId || 'teleconsult-chat',
              senderType: isStaffSender ? 'Staff' : 'Patient',
              senderId:
                parsed.senderId ||
                (isStaffSender ? 'staff-remote' : 'guest-remote'),
              senderDisplayName: parsed.senderName || clinicianName,
              contentText: parsed.text,
              visibility: 'Public',
              state: 'Received',
              clientSentAtUtc: parsed.sentAtUtc || new Date().toISOString(),
            };
            setChatMessages((prev) =>
              prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
            );
            if (!isChatOpenRef.current) {
              setUnreadChatCount((c) => c + 1);
            }
          }
        } catch {
          // Ignore non-JSON packets
        }
      }),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [callId, clinicianName, mediaAdapter, navigation, showTransientRecordingNotice]);

  // Redirect back to the Waiting Room immediately if opened directly before clinician admission
  useEffect(() => {
    if (hasActiveJoinCredentials) return;
    if (typeof navigation.replace === 'function') {
      navigation.replace('TeleconsultWaitingRoomScreen', {
        appointmentId,
        callId,
        clinicianName,
        patientName,
      });
    } else {
      navigation.navigate('TeleconsultWaitingRoomScreen', {
        appointmentId,
        callId,
        clinicianName,
        patientName,
      });
    }
  }, [hasActiveJoinCredentials, navigation, appointmentId, callId, clinicianName, patientName]);

  // Connect automatically to LiveKit when valid token & relayUrl are provided
  useEffect(() => {
    if (!hasActiveJoinCredentials || !joinToken || !relayUrl) return;
    if (!mediaAdapter) {
      if (Platform.OS !== 'web') {
        setConnectionError(
          'Live video and audio require a native Clinic EZ build with WebRTC enabled.',
        );
      }
      return;
    }
    let cancelled = false;
    setConnectionError(null);

    const connectSession = async () => {
      if (Platform.OS !== 'web') {
        registerNativeWebRtcGlobals();
        const perms = await requestNativeTeleconsultPermissions();
        if (cancelled) return;
        if (!perms.camera || !perms.microphone) {
          setPermissionDeniedInfo(perms);
        } else {
          setPermissionDeniedInfo(null);
        }
        await startNativeAudioSession();
        if (cancelled) return;
      }
      try {
        await joinCallRef.current?.();
      } catch (err: any) {
        if (!cancelled) {
          setConnectionError(err?.message || 'Unable to connect to the live video room.');
        }
      }
    };

    void connectSession();

    return () => {
      cancelled = true;
      mediaAdapter.disconnect().catch(() => {});
      if (Platform.OS !== 'web') {
        void stopNativeAudioSession();
      }
    };
  }, [hasActiveJoinCredentials, joinToken, relayUrl, roomName, mediaAdapter, permissionRetryCount]);

  const handleRetryNativePermissions = useCallback(async () => {
    if (Platform.OS === 'web') return;
    const perms = await requestNativeTeleconsultPermissions();
    if (perms.camera && perms.microphone) {
      setPermissionDeniedInfo(null);
      setConnectionError(null);
      if (isRoomConnectedRef.current && mediaAdapter) {
        await startNativeAudioSession();
        await mediaAdapter.setMicrophoneEnabled(true).catch(() => {});
        await mediaAdapter.setCameraEnabled(true).catch(() => {});
      } else {
        setPermissionRetryCount((c) => c + 1);
      }
    } else {
      setPermissionDeniedInfo(perms);
    }
  }, [mediaAdapter]);

  useEffect(() => {
    if (Platform.OS === 'web' || !permissionDeniedInfo) return;
    let active = true;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      void checkNativeTeleconsultPermissions().then(async (perms) => {
        if (!active) return;
        if (perms.camera && perms.microphone) {
          setPermissionDeniedInfo(null);
          setConnectionError(null);
          if (isRoomConnectedRef.current && mediaAdapter) {
            await startNativeAudioSession();
            await mediaAdapter.setMicrophoneEnabled(true).catch(() => {});
            await mediaAdapter.setCameraEnabled(true).catch(() => {});
          } else {
            setPermissionRetryCount((c) => c + 1);
          }
        } else if (
          perms.camera !== permissionDeniedInfo.camera ||
          perms.microphone !== permissionDeniedInfo.microphone
        ) {
          setPermissionDeniedInfo(perms);
        }
      });
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [mediaAdapter, permissionDeniedInfo]);

  // Verify on mount and poll patient-api so unstarted calls bounce back to Waiting Room and ended calls exit cleanly
  useEffect(() => {
    if (isDemo || !hasActiveJoinCredentials) return;
    const targetGuid = callId.replace(/^call-/, '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetGuid)) {
      return;
    }
    let mounted = true;
    const checkStatus = async () => {
      if (hasExitedCallRef.current) return;
      try {
        const callData = await teleconsultApi.getCall(getToken, targetGuid);
        if (!mounted) return;
        if (!callData) {
          await mediaAdapter?.disconnect().catch(() => {});
          if (mounted) {
            if (typeof navigation.replace === 'function') {
              navigation.replace('TeleconsultWaitingRoomScreen', {
                appointmentId,
                callId,
                clinicianName,
                patientName,
              });
            } else {
              navigation.navigate('TeleconsultWaitingRoomScreen', {
                appointmentId,
                callId,
                clinicianName,
                patientName,
              });
            }
          }
          return;
        }
        if (callData.status === 'Ended') {
          await mediaAdapter?.disconnect().catch(() => {});
          if (mounted) {
            navigateBackToHome();
          }
          return;
        }
        if (
          !isRoomConnectedRef.current &&
          callData.joinToken &&
          callData.joinToken !== activeJoinToken
        ) {
          setActiveJoinToken(callData.joinToken);
          if (callData.relayUrl) {
            setActiveRelayUrl(callData.relayUrl);
          }
        }
        if (
          callData.status !== 'Admitted' &&
          callData.status !== 'Active' &&
          callData.status !== 'InCall'
        ) {
          await mediaAdapter?.disconnect().catch(() => {});
          if (mounted) {
            if (typeof navigation.replace === 'function') {
              navigation.replace('TeleconsultWaitingRoomScreen', {
                appointmentId,
                callId,
                clinicianName,
                patientName,
              });
            } else {
              navigation.navigate('TeleconsultWaitingRoomScreen', {
                appointmentId,
                callId,
                clinicianName,
                patientName,
              });
            }
          }
        }
      } catch {
        // Ignore transient poll errors during active call
      }
    };
    void checkStatus();
    const interval = setInterval(() => {
      void checkStatus();
    }, 4000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [activeJoinToken, appointmentId, callId, clinicianName, getToken, hasActiveJoinCredentials, isDemo, mediaAdapter, navigation, patientName]);

  const hasRemoteParticipant = Boolean(
    remoteParticipants.length > 0 ||
      remoteVideoTrack ||
      remoteAudioTrack ||
      session.participants?.some((p) => !p.isLocal)
  );

  const windowDimensions = useWindowDimensions();
  const {
    videoOrientation,
    setVideoOrientation,
    reportVideoDimensions,
  } = useAutoVideoOrientation({
    defaultOrientation: 'portrait',
    externalDimensions: windowDimensions,
    isScreenSharing: session.mediaTracks.isScreenSharing,
  });

  const handleEndCall = useCallback(async () => {
    const ok = await dialog.confirm({
      title: 'End Consultation',
      message: 'Are you sure you want to end this consultation visit?',
      confirmLabel: 'End Visit',
      destructive: true,
    });
    if (ok) {
      hasExitedCallRef.current = true;
      const teardown = session.endCall
        ? session.endCall().catch(() => {})
        : mediaAdapter?.disconnect().catch(() => {}) ?? Promise.resolve();
      await Promise.race([
        teardown,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
      navigateBackToHome();
    }
  }, [mediaAdapter, navigateBackToHome, session]);

  const handleSoloAutoLeave = useCallback(async () => {
    hasExitedCallRef.current = true;
    const teardown = session.endCall
      ? session.endCall().catch(() => {})
      : mediaAdapter?.disconnect().catch(() => {}) ?? Promise.resolve();
    await Promise.race([
      teardown,
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
    navigateBackToHome();
  }, [mediaAdapter, navigateBackToHome, session]);

  const renderCommsIcon = useCallback(
    (name: CommsCallIconName, props?: { color?: string; size?: number }): React.ReactNode => {
      const size = props?.size ?? 18;
      const color = props?.color ?? colors.text;

      switch (name) {
        case 'mic':
          return <Mic size={size} color={color} />;
        case 'micOff':
          return <MicOff size={size} color={color} />;
        case 'video':
          return <VideoIcon size={size} color={color} />;
        case 'videoOff':
        case 'cameraOff':
          return <VideoOff size={size} color={color} />;
        case 'switchCamera':
          return <SwitchCamera size={size} color={color} />;
        case 'rotate':
          return videoOrientation === 'landscape' ? (
            <RectangleVertical size={size} color={color} />
          ) : (
            <RectangleHorizontal size={size} color={color} />
          );
        case 'chat':
          return <MessageSquare size={size} color={color} />;
        case 'phoneOff':
          return <PhoneOff size={size} color={color} />;
        case 'dock':
        case 'share':
          return <Copy size={size} color={color} />;
        case 'pip':
          return <Maximize2 size={size} color={color} />;
        case 'lock':
          return <Lock size={size} color={color} />;
        case 'shieldCheck':
          return <ShieldCheck size={size} color={color} />;
        case 'recordDot':
          return <Circle size={size} color={color} fill={color} />;
        default:
          return null;
      }
    },
    [colors.text, videoOrientation]
  );

  const isCompactStage = windowDimensions.width < 640;
  const isCompactDrawerOpen = isCompactStage && (isChatOpen || isParticipantsOpen);

  const isLocalSpeaking = Boolean(
    session.participants.find((p) => p.isLocal)?.isSpeaking ||
      mediaAdapter?.isLocalSpeaking?.(),
  );

  const resolvedRemoteEntries = useMemo(() => {
    const sessionRemotesById = new Map(
      session.participants.filter((p) => !p.isLocal).map((p) => [p.identity, p]),
    );
    return remoteParticipants.map((rp) => {
      const sp = sessionRemotesById.get(rp.identity);
      const name = sp?.name || rp.name || clinicianName;
      const role = sp?.role;
      const videoTrack = rp.videoTrack ?? mediaAdapter?.getRemoteVideoTrack(rp.identity) ?? null;
      const screenShareTrack = rp.screenShareTrack ?? null;
      const audioTrack = rp.audioTrack ?? mediaAdapter?.getRemoteAudioTrack(rp.identity) ?? null;
      return {
        identity: rp.identity,
        name,
        role,
        isSpeaking: Boolean(rp.isSpeaking || sp?.isSpeaking),
        isMicActive: Boolean(rp.isAudioEnabled),
        isCameraActive: Boolean(rp.isVideoEnabled),
        isScreenSharing: Boolean(rp.isScreenSharing || screenShareTrack),
        isVideoMirrored: Boolean(sp?.isVideoMirrored),
        videoTrack,
        screenShareTrack,
        audioTrack,
      };
    });
  }, [clinicianName, mediaAdapter, remoteParticipants, session.participants]);

  const remoteAudioEntries = useMemo(() => {
    const entries = resolvedRemoteEntries
      .filter((e) => Boolean(e.audioTrack))
      .map((e) => ({ identity: e.identity, track: e.audioTrack }));
    if (entries.length === 0 && remoteAudioTrack) {
      entries.push({ identity: 'remote-audio-fallback', track: remoteAudioTrack });
    }
    return entries;
  }, [remoteAudioTrack, resolvedRemoteEntries]);

  const renderVideoSurface = useCallback(
    (trackType: 'remote' | 'local') => {
      // On compact native screens, prevent Android SurfaceView/RTCView from punching through open full-screen drawers
      if (Platform.OS !== 'web' && isCompactDrawerOpen) {
        return undefined;
      }

      const renderTrackSurface = (params: {
        track: unknown;
        mirror?: boolean;
        objectFit?: 'cover' | 'contain';
        zOrder?: number;
        onIntrinsicDimensions?: (width: number, height: number) => void;
      }) => {
        if (Platform.OS === 'web') {
          return (
            <WebVideoTrackView
              track={params.track}
              muted={true}
              mirror={params.mirror}
              objectFit={params.objectFit}
              onIntrinsicDimensions={params.onIntrinsicDimensions}
            />
          );
        }
        return (
          <NativeVideoTrackView
            track={params.track}
            mirror={params.mirror}
            objectFit={params.objectFit}
            zOrder={params.zOrder ?? 0}
          />
        );
      };

      if (trackType === 'local') {
        if (!session.mediaTracks.isCameraEnabled && !session.mediaTracks.isScreenSharing) {
          return undefined;
        }
        const track = localVideoTrack ?? session.mediaAdapter?.getLocalVideoTrack();
        if (!track) return undefined;
        return renderTrackSurface({
          track,
          mirror: isVideoMirrored && !session.mediaTracks.isScreenSharing,
          objectFit: session.mediaTracks.isScreenSharing ? 'contain' : 'cover',
          zOrder: 1,
          onIntrinsicDimensions:
            !session.mediaTracks.isScreenSharing ? reportVideoDimensions : undefined,
        });
      }

      // Multi-participant responsive video grid (2+ remote participants)
      if (resolvedRemoteEntries.length >= 2) {
        const screenSharer = resolvedRemoteEntries.find(
          (entry) => entry.isScreenSharing && entry.screenShareTrack,
        );
        const renderTile = (
          entry: (typeof resolvedRemoteEntries)[number],
          tileStyle: any,
          forceCameraOnly = false,
        ) => {
          const trackToRender = forceCameraOnly
            ? entry.videoTrack
            : entry.screenShareTrack || entry.videoTrack;
          const isScreen = !forceCameraOnly && Boolean(entry.screenShareTrack);
          return (
            <View
              key={`${entry.identity}${forceCameraOnly ? '-cam' : ''}`}
              testID={`remote-participant-tile-${entry.identity}`}
              {...(Platform.OS === 'web'
                ? ({ 'data-speaking': entry.isSpeaking ? 'true' : 'false' } as any)
                : {})}
              style={[
                styles.remoteGridTile,
                tileStyle,
                entry.isSpeaking && styles.remoteGridTileSpeaking,
              ]}
            >
              {trackToRender ? (
                renderTrackSurface({
                  track: trackToRender,
                  mirror: entry.isVideoMirrored && !isScreen,
                  objectFit: isScreen ? 'contain' : 'cover',
                  zOrder: 0,
                })
              ) : (
                <View style={styles.remoteTileAvatarFallback}>
                  <View style={styles.remoteTileAvatarCircle}>
                    <Text style={styles.remoteTileAvatarText}>
                      {extractStageInitials(entry.name)}
                    </Text>
                  </View>
                  <Text style={styles.remoteTileCamOffText}>Camera is turned off</Text>
                </View>
              )}

              <View
                style={styles.remoteTileNameplate}
                pointerEvents="none"
              >
                {!entry.isMicActive ? (
                  <MicOff size={12} color={darkColors.emergency} />
                ) : null}
                <Text style={styles.remoteTileNameText} numberOfLines={1}>
                  {entry.name}
                </Text>
              </View>
            </View>
          );
        };

        if (screenSharer) {
          return (
            <View
              testID="multi-participant-video-grid"
              style={[
                styles.remoteGridStage,
                isCompactStage && styles.remoteGridStageCompact,
                { paddingTop: 56 + insets.top, paddingBottom: 88 + insets.bottom },
              ]}
            >
              <View style={styles.remoteSpotlightMain}>
                {renderTile(screenSharer, styles.remoteTileFlexFull, false)}
              </View>
              <View
                style={[
                  styles.remoteSpotlightStrip,
                  isCompactStage && styles.remoteSpotlightStripCompact,
                ]}
              >
                {resolvedRemoteEntries.map((entry) =>
                  renderTile(entry, styles.remoteTileFlexFull, true),
                )}
              </View>
            </View>
          );
        }

        const isTwoRemotes = resolvedRemoteEntries.length === 2;
        const isGridFour = resolvedRemoteEntries.length <= 4;
        return (
          <View
            testID="multi-participant-video-grid"
            style={[
              styles.remoteGridStage,
              isTwoRemotes
                ? isCompactStage
                  ? styles.remoteGridTwoCompact
                  : styles.remoteGridTwoRow
                : styles.remoteGridMultiWrap,
              { paddingTop: 56 + insets.top, paddingBottom: 88 + insets.bottom },
            ]}
          >
            {resolvedRemoteEntries.map((entry) =>
              renderTile(
                entry,
                isTwoRemotes
                  ? styles.remoteTileFlexFull
                  : isGridFour
                    ? styles.remoteTileQuarter
                    : styles.remoteTileSixth,
              ),
            )}
          </View>
        );
      }

      // Single remote participant (full-bleed)
      const singleEntry = resolvedRemoteEntries[0];
      const track =
        singleEntry?.screenShareTrack ||
        singleEntry?.videoTrack ||
        remoteVideoTrack ||
        session.mediaAdapter?.getRemoteVideoTrack();
      if (!track) return undefined;
      return (
        <View
          style={[
            styles.remoteGridStage,
            { paddingTop: 56 + insets.top, paddingBottom: 88 + insets.bottom },
          ]}
        >
          <View
            {...(Platform.OS === 'web'
              ? ({ 'data-speaking': singleEntry?.isSpeaking ? 'true' : 'false' } as any)
              : {})}
            style={[
              styles.remoteGridTile,
              styles.remoteTileFlexFull,
              singleEntry?.isSpeaking && styles.remoteGridTileSpeaking,
            ]}
          >
            {renderTrackSurface({
              track,
              mirror: Boolean(singleEntry?.isVideoMirrored) && !singleEntry?.screenShareTrack,
              objectFit: singleEntry?.screenShareTrack ? 'contain' : 'cover',
              zOrder: 0,
            })}
            {singleEntry ? (
              <View
                style={styles.remoteTileNameplate}
                pointerEvents="none"
              >
                {!singleEntry.isMicActive ? (
                  <MicOff size={12} color={darkColors.emergency} />
                ) : null}
                <Text style={styles.remoteTileNameText} numberOfLines={1}>
                  {singleEntry.name}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      );
    },
    [
      insets.bottom,
      insets.top,
      isCompactDrawerOpen,
      isCompactStage,
      isVideoMirrored,
      localVideoTrack,
      remoteVideoTrack,
      resolvedRemoteEntries,
      session.mediaAdapter,
      session.mediaTracks.isCameraEnabled,
      session.mediaTracks.isScreenSharing,
      reportVideoDimensions,
    ],
  );

  const [callDurationSeconds, setCallDurationSeconds] = useState(0);

  useEffect(() => {
    if (!hasActiveJoinCredentials) return;
    setCallDurationSeconds(0);
    const interval = setInterval(() => {
      setCallDurationSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [callId, hasActiveJoinCredentials]);

  const statusBadgeLabel = isDemo || (isRoomConnected && hasRemoteParticipant)
    ? 'Connected'
    : connectionError
      ? 'Connection Issue'
      : networkQuality === 'reconnecting'
        ? 'Reconnecting...'
        : isRoomConnected
          ? 'Connected'
          : 'Connecting...';

  const statusBadgeTone = isDemo || isRoomConnected
    ? 'success'
    : connectionError
      ? 'danger'
      : 'warning';

  const resolvedRemoteStatusLabel = isDemo
    ? 'Connected • Live Video Ready'
    : connectionError
      ? connectionError
      : hasRemoteParticipant
        ? 'Camera is turned off'
        : isRoomConnected
          ? `Connected — waiting for ${clinicianName}'s video...`
          : 'Connecting to live consultation room...';

  if (!hasActiveJoinCredentials) {
    return null;
  }

  const liveRemoteDisplayName =
    session.participants.find((p) => !p.isLocal && p.name && p.name !== 'Participant')?.name ||
    clinicianName;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar style={isCompactDrawerOpen ? (isDarkTheme ? 'light' : 'dark') : 'light'} />
      {remoteAudioEntries.map((entry) => (
        <WebAudioTrackView key={entry.identity} track={entry.track} />
      ))}

      {/* Main Video Call Stage with Overlaid Connection Status */}
      <View style={styles.stageContainer}>
        <CallStage
          callId={callId}
          roomName={session.roomName || roomName}
          userRole="Patient"
          participantName={liveRemoteDisplayName}
          selfName={patientName}
          participants={session.participants}
          hasRemoteParticipant={hasRemoteParticipant}
          networkQuality={networkQuality}
          isMicEnabled={session.mediaTracks.isMicEnabled}
          isCameraEnabled={session.mediaTracks.isCameraEnabled}
          isScreenSharing={session.mediaTracks.isScreenSharing}
          isLocalSpeaking={isLocalSpeaking}
          onToggleMic={session.mediaTracks.toggleMic}
          onToggleCamera={session.mediaTracks.toggleCamera}
          isSwitchCameraSupported={canSwitchCamera}
          onSwitchCamera={() => {
            session.mediaTracks.switchCamera().catch(() => {});
            setIsFrontCamera((prev) => !prev);
          }}
          videoOrientation={videoOrientation}
          onToggleOrientation={() =>
            setVideoOrientation((prev) => (prev === 'portrait' ? 'landscape' : 'portrait'))
          }
          isVideoMirrored={isVideoMirrored}
          onToggleMirror={handleToggleMirror}
          isRecording={isRecorded || isAnyRemoteRecording || session.recordingState.isRecording}
          recordingDurationSeconds={
            session.recordingState.recordingDurationSeconds || remoteRecordingDurationSeconds
          }
          recordingConsentStatus={
            isRecorded || isAnyRemoteRecording
              ? 'approved'
              : session.recordingState.consentStatus
          }
          canStopRecording={false}
          groupSecondaryControls={true}
          safeAreaInsets={insets}
          remoteStatusLabel={resolvedRemoteStatusLabel}
          renderIcon={renderCommsIcon}
          renderParticipantsIcon={(props) => (
            <Users size={props?.size ?? 18} color={props?.color ?? colors.textInverted} />
          )}
          renderOrientationIcon={(props) =>
            (props?.orientation ?? videoOrientation) === 'landscape' ? (
              <RectangleVertical size={props?.size ?? 18} color={props?.color ?? colors.textInverted} />
            ) : (
              <RectangleHorizontal size={props?.size ?? 18} color={props?.color ?? colors.textInverted} />
            )
          }
          renderMirrorIcon={(props) => (
            <FlipVertical2 size={props?.size ?? 18} color={props?.color ?? colors.textInverted} />
          )}
          renderCustomVideoSurface={renderVideoSurface}
          isChatOpen={isChatOpen}
          unreadChatCount={unreadChatCount}
          onToggleChat={handleToggleChat}
          renderChatDrawer={() => (
            <PatientInCallChatDrawer
              clinicianName={liveRemoteDisplayName}
              messages={chatMessages}
              currentUserId={`patient:${callId}`}
              privacyBlurEnabled={privacyBlurEnabled}
              onTogglePrivacyBlur={() => setPrivacyBlurEnabled((prev) => !prev)}
              onSendMessage={handleSendChatMessage}
              topInset={isCompactStage ? insets.top : 0}
              bottomInset={isCompactStage ? insets.bottom : 0}
              onClose={handleToggleChat}
            />
          )}
          isParticipantsOpen={isParticipantsOpen}
          onToggleParticipants={handleToggleParticipants}
          renderParticipantsDrawer={() => (
            <PatientParticipantsSidebar
              selfName={patientName}
              clinicianName={clinicianName}
              participants={session.participants}
              hasRemoteParticipant={hasRemoteParticipant}
              isMicEnabled={session.mediaTracks.isMicEnabled}
              isCameraEnabled={session.mediaTracks.isCameraEnabled}
              isScreenSharing={session.mediaTracks.isScreenSharing}
              isLocalSpeaking={isLocalSpeaking}
              topInset={isCompactStage ? insets.top : 0}
              bottomInset={isCompactStage ? insets.bottom : 0}
              onClose={handleToggleParticipants}
            />
          )}
          onEndCall={handleEndCall}
          onSoloLeave={handleSoloAutoLeave}
          hideHeader
          showCallDuration={false}
          style={styles.callStageFill}
        />

        {!isCompactDrawerOpen ? (
          <View
            pointerEvents="none"
            testID="teleconsult-call-status-overlay"
            style={[
              styles.statusOverlay,
              {
                top: insets.top + spacing.md,
                left: insets.left + spacing.md,
                gap: spacing.xs,
              },
            ]}
          >
            <Badge
              label={statusBadgeLabel}
              tone={statusBadgeTone}
              size="sm"
            />
            <View
              testID="call-duration-timer"
              accessibilityLabel={`Call duration ${formatCallDuration(callDurationSeconds)}`}
              style={[
                styles.durationPill,
                Platform.OS === 'web'
                  ? ({ backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' } as any)
                  : null,
              ]}
            >
              <View
                style={[
                  styles.durationDot,
                  { backgroundColor: hasRemoteParticipant || isRoomConnected ? darkColors.success : darkColors.warning },
                ]}
              />
              <Text style={styles.durationText}>
                {formatCallDuration(callDurationSeconds)}
              </Text>
            </View>
          </View>
        ) : null}

        {Platform.OS !== 'web' && permissionDeniedInfo && !isCompactDrawerOpen ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.consentBannerHost,
              {
                top: insets.top + spacing.md + 38,
                paddingHorizontal: spacing.md,
              },
            ]}
          >
            <View testID="banner-teleconsult-permissions" style={styles.consentBannerCard}>
              <View style={styles.consentBannerLead}>
                <Badge label="Permissions" tone="warning" size="sm" />
                <ThemedText
                  variant="smallBold"
                  color={darkColors.text}
                  style={styles.consentBannerCopy}
                >
                  {!permissionDeniedInfo.camera && !permissionDeniedInfo.microphone
                    ? 'Camera and microphone access are required for this video visit.'
                    : !permissionDeniedInfo.camera
                      ? 'Camera permission is needed to share your video.'
                      : 'Microphone permission is needed so your clinician can hear you.'}
                </ThemedText>
              </View>
              <View style={styles.consentBannerActions}>
                <Button
                  testID="btn-retry-teleconsult-permissions"
                  label="Retry"
                  variant="primary"
                  size="sm"
                  onPress={() => void handleRetryNativePermissions()}
                />
                <Button
                  testID="btn-open-teleconsult-settings"
                  label="Open Settings"
                  variant="secondary"
                  size="sm"
                  onPress={() => void Linking.openSettings()}
                />
              </View>
            </View>
          </View>
        ) : null}

        {pendingConsentSessionId ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.consentBannerHost,
              {
                top: insets.top + spacing.md + 38,
                paddingHorizontal: spacing.md,
              },
            ]}
          >
            <View
              testID="banner-patient-recording-consent"
              accessibilityRole="alert"
              style={[
                styles.consentBannerCard,
                Platform.OS === 'web'
                  ? ({ backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' } as any)
                  : null,
              ]}
            >
              <View style={styles.consentBannerLead}>
                <Badge label="REC" tone="danger" size="sm" />
                <ThemedText
                  variant="smallBold"
                  color={darkColors.text}
                  style={styles.consentBannerCopy}
                >
                  Your doctor would like to record this visit. Is that okay?
                </ThemedText>
              </View>
              <View style={styles.consentBannerActions}>
                <Button
                  testID="btn-decline-recording-consent"
                  label="No Thanks"
                  variant="secondary"
                  size="sm"
                  onPress={() => void handleRespondRecordingConsent(false)}
                />
                <Button
                  testID="btn-allow-recording-consent"
                  label="Allow"
                  variant="primary"
                  size="sm"
                  onPress={() => void handleRespondRecordingConsent(true)}
                />
              </View>
            </View>
          </View>
        ) : null}

        {!pendingConsentSessionId && recordingNotice && !isCompactDrawerOpen ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.consentBannerHost,
              {
                top: insets.top + spacing.md + 38,
                paddingHorizontal: spacing.md,
              },
            ]}
          >
            <View
              testID="banner-recording-saved-notice"
              accessibilityRole="alert"
              style={[
                styles.consentBannerCard,
                Platform.OS === 'web'
                  ? ({ backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' } as any)
                  : null,
              ]}
            >
              <View style={styles.consentBannerLead}>
                <Badge label="Saved" tone="success" size="sm" />
                <ThemedText
                  variant="smallBold"
                  color={darkColors.text}
                  style={styles.consentBannerCopy}
                >
                  {recordingNotice}
                </ThemedText>
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  stageContainer: {
    flex: 1,
    position: 'relative',
    minWidth: 0,
    overflow: 'hidden',
  },
  statusOverlay: {
    position: 'absolute',
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
  },
  durationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: darkColors.overlay,
    borderColor: darkColors.borderDark,
    borderWidth: 1,
    borderRadius: radiusScale.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  durationDot: {
    width: 6,
    height: 6,
    borderRadius: radiusScale.full,
  },
  durationText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.text,
    fontVariant: ['tabular-nums'],
  },
  consentBannerHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 25,
    alignItems: 'center',
  },
  consentBannerCard: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radiusScale.lg,
    backgroundColor: darkColors.overlay,
    borderWidth: 1,
    borderColor: darkColors.borderDark,
  },
  consentBannerLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
    minWidth: 200,
  },
  consentBannerCopy: {
    flexShrink: 1,
  },
  consentBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 'auto',
  },
  callStageFill: {
    flex: 1,
  },
  singleRemoteWrapper: {
    width: '100%',
    height: '100%',
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: darkColors.transparent,
    ...(Platform.OS === 'web'
      ? ({ transition: 'border-color 220ms ease, box-shadow 220ms ease' } as any)
      : {}),
  },
  singleRemoteSpeaking: {
    borderColor: darkColors.primary,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: `inset 0 0 0 1px ${darkColors.primary}, inset 0 0 24px ${darkColors.primaryBorder}`,
        } as any)
      : {}),
  },
  singleRemoteNameplate: {
    position: 'absolute',
    left: 16,
    bottom: 16,
    maxWidth: '72%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.overlay,
    borderWidth: 1,
    borderColor: darkColors.borderDark,
  },
  singleRemoteNameplateCompact: {
    bottom: 76,
  },
  remoteGridStage: {
    width: '100%',
    height: '100%',
    paddingTop: 56,
    paddingBottom: 88,
    paddingHorizontal: 16,
    gap: 12,
    backgroundColor: darkColors.background,
  },
  remoteGridStageCompact: {
    flexDirection: 'column',
  },
  remoteGridTwoRow: {
    flexDirection: 'row',
  },
  remoteGridTwoCompact: {
    flexDirection: 'column',
  },
  remoteGridMultiWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'stretch',
    justifyContent: 'center',
  },
  remoteSpotlightMain: {
    flex: 3,
    minHeight: 0,
  },
  remoteSpotlightStrip: {
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: 0,
  },
  remoteSpotlightStripCompact: {
    maxHeight: 140,
  },
  remoteGridTile: {
    position: 'relative',
    borderRadius: radiusScale.lg,
    overflow: 'hidden',
    backgroundColor: darkColors.surface,
    borderWidth: 2,
    borderColor: darkColors.borderDark,
    ...(Platform.OS === 'web'
      ? ({ transition: 'border-color 220ms ease, box-shadow 220ms ease' } as any)
      : {}),
  },
  remoteGridTileSpeaking: {
    borderColor: darkColors.primary,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: `0 0 0 1px ${darkColors.primary}, 0 0 18px ${darkColors.primaryBorder}`,
        } as any)
      : {}),
  },
  remoteTileFlexFull: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  remoteTileQuarter: {
    width: '48.8%',
    height: '48.5%',
  },
  remoteTileSixth: {
    width: '32%',
    height: '48.5%',
  },
  remoteTileAvatarFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: darkColors.surface,
    padding: 16,
  },
  remoteTileAvatarCircle: {
    width: 64,
    height: 64,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  remoteTileAvatarText: {
    fontSize: fontSizeScale.lg,
    fontWeight: '700',
    color: darkColors.onPrimary,
  },
  remoteTileCamOffText: {
    fontSize: fontSizeScale.xs,
    color: darkColors.textLight,
  },
  remoteTileNameplate: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    maxWidth: '88%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.overlay,
    borderWidth: 1,
    borderColor: darkColors.borderDark,
  },
  remoteTileNameText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.text,
    flexShrink: 1,
  },
});
