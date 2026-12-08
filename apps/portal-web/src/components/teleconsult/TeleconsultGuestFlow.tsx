"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  GuestJoinPage,
  CallWaitingRoom,
  CallStage,
  resolveWebShadows,
  type GuestVerificationResult,
  type ThreadMessage,
  type CommsCallIconName,
} from "@clinicez/comms-sdk/web-ui";
import {
  PortalInCallChatDrawer,
  PortalParticipantsSidebar,
} from "./TeleconsultInCallDrawers";
import { useCallSession, useAutoVideoOrientation } from "@clinicez/comms-sdk/react";
import {
  LiveKitMediaAdapter,
  LocalPreviewMediaAdapter,
  isBrowserPipSupported,
  isScreenShareSupported,
  isWebRtcSupported,
  type IMediaRoomAdapter,
  type RemoteMediaParticipant,
} from "@clinicez/comms-sdk/core";
import {
  Check,
  Clock,
  Lock,
  MessageSquare,
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  CameraOff,
  MonitorUp,
  MonitorOff,
  SwitchCamera,
  CircleDot,
  ShieldCheck,
  PanelRight,
  PictureInPicture2,
  RectangleHorizontal,
  RectangleVertical,
  FlipHorizontal2,
  Share2,
  Users,
  Eye,
  EyeOff,
  ShieldAlert,
  X,
} from "lucide-react";
import { ClinicEzMark } from "@/components/ClinicEzLogo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { getPortalApiUrl, MissingEnvironmentVariableError } from "@/utils/domain";
import {
  MISSING_INVITE_RESULT,
  parsePreflightStatusResponse,
  type PreflightInviteResult,
} from "./preflightInvite";

export interface TeleconsultGuestFlowProps {
  inviteToken?: string;
  clinicName?: string;
  clinicLogoUrl?: string;
  clinicSupportPhone?: string;
  mockVerificationHandler?: (dob: string, otp: string) => Promise<GuestVerificationResult>;
  initialStage?: "verify" | "waiting_room" | "in_call" | "ended";
  initialActiveSession?: GuestVerificationResult;
  initialPreflight?: PreflightInviteResult;
  paymentPolicy?: "Prepaid" | "Postpaid";
  paymentStatus?: "Unpaid" | "Paid" | "Overridden";
  userRole?: "Clinician" | "Patient" | "Staff";
  authenticatedUserName?: string;
  className?: string;
}

interface WebVideoTrackViewProps {
  track: unknown;
  muted?: boolean;
  mirror?: boolean;
  className?: string;
  onVideoElement?: (el: HTMLVideoElement | null) => void;
  onIntrinsicDimensions?: (width: number, height: number) => void;
}

const WebVideoTrackView: React.FC<WebVideoTrackViewProps> = React.memo(
  function WebVideoTrackView({
    track,
    muted = false,
    mirror = false,
    className,
    onVideoElement,
    onIntrinsicDimensions,
  }) {
    const videoElRef = useRef<HTMLVideoElement | null>(null);
    const onDimsRef = useRef(onIntrinsicDimensions);
    onDimsRef.current = onIntrinsicDimensions;
    const onVideoElementRef = useRef(onVideoElement);
    onVideoElementRef.current = onVideoElement;

    useEffect(() => {
      onVideoElementRef.current?.(videoElRef.current);
      return () => {
        onVideoElementRef.current?.(null);
      };
    }, []);

    useEffect(() => {
      const el = videoElRef.current;
      if (!el || !track) return;

      const reportDims = () => {
        if (el.videoWidth > 0 && el.videoHeight > 0) {
          onDimsRef.current?.(el.videoWidth, el.videoHeight);
        }
      };

      const handleLoadedMetadata = () => reportDims();
      const handleLoadedData = () => reportDims();
      const handleResize = () => reportDims();

      el.addEventListener("loadedmetadata", handleLoadedMetadata);
      el.addEventListener("loadeddata", handleLoadedData);
      el.addEventListener("resize", handleResize);

      const attachable = track as {
        attach?: (element: HTMLMediaElement) => void;
        detach?: (element?: HTMLMediaElement) => void;
      };

      if (typeof attachable.attach === "function") {
        attachable.attach(el);
        reportDims();
        return () => {
          el.removeEventListener("loadedmetadata", handleLoadedMetadata);
          el.removeEventListener("loadeddata", handleLoadedData);
          el.removeEventListener("resize", handleResize);
          attachable.detach?.(el);
        };
      }

      if (typeof MediaStream !== "undefined" && track instanceof MediaStreamTrack) {
        el.srcObject = new MediaStream([track]);
        reportDims();
        return () => {
          el.removeEventListener("loadedmetadata", handleLoadedMetadata);
          el.removeEventListener("loadeddata", handleLoadedData);
          el.removeEventListener("resize", handleResize);
          if (el.srcObject) el.srcObject = null;
        };
      }

      if (typeof MediaStream !== "undefined" && track instanceof MediaStream) {
        el.srcObject = track;
        reportDims();
        return () => {
          el.removeEventListener("loadedmetadata", handleLoadedMetadata);
          el.removeEventListener("loadeddata", handleLoadedData);
          el.removeEventListener("resize", handleResize);
          if (el.srcObject) el.srcObject = null;
        };
      }

      return () => {
        el.removeEventListener("loadedmetadata", handleLoadedMetadata);
        el.removeEventListener("loadeddata", handleLoadedData);
        el.removeEventListener("resize", handleResize);
      };
    }, [track]);

    if (typeof window === "undefined" || !track) return null;

    return (
      <video
        ref={videoElRef}
        autoPlay
        playsInline
        muted={muted}
        className={className || "w-full h-full object-cover"}
        style={{ transform: mirror ? "scaleX(-1)" : undefined }}
      />
    );
  }
);

const WebAudioTrackView: React.FC<{ track: unknown }> = React.memo(function WebAudioTrackView({
  track,
}) {
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioElRef.current;
    if (!el || !track) return;

    const attachable = track as {
      attach?: (element: HTMLMediaElement) => void;
      detach?: (element?: HTMLMediaElement) => void;
    };

    if (typeof attachable.attach === "function") {
      attachable.attach(el);
      return () => {
        attachable.detach?.(el);
      };
    }

    if (typeof MediaStream !== "undefined" && track instanceof MediaStreamTrack) {
      el.srcObject = new MediaStream([track]);
      return () => {
        if (el.srcObject) el.srcObject = null;
      };
    }
    return undefined;
  }, [track]);

  if (typeof window === "undefined" || !track) return null;

  return <audio ref={audioElRef} autoPlay playsInline />;
});

export function TeleconsultGuestFlow({
  inviteToken = "",
  clinicName = "ClinicEZ Healthcare",
  clinicLogoUrl,
  clinicSupportPhone = "(02) 8123-4567",
  mockVerificationHandler,
  initialStage = "verify",
  initialActiveSession,
  initialPreflight,
  paymentPolicy = "Postpaid",
  paymentStatus = "Paid",
  userRole = "Patient",
  authenticatedUserName,
  className = "",
}: TeleconsultGuestFlowProps) {
  const rawPaymentPolicy = paymentPolicy as string | undefined;
  const resolvedPaymentPolicy: "Prepaid" | "Postpaid" =
    rawPaymentPolicy === "Prepaid" ? "Prepaid" : "Postpaid";
  const resolvedPaymentStatus: "Unpaid" | "Paid" | "Overridden" =
    paymentStatus === "Paid"
      ? "Paid"
      : paymentStatus === "Overridden"
        ? "Overridden"
        : "Unpaid";
  const missingInviteOnInit =
    initialStage === "verify" &&
    !mockVerificationHandler &&
    !inviteToken.trim();

  const resolvedInitialStage: "verify" | "invalid_link" | "waiting_room" | "in_call" | "ended" =
    initialStage !== "verify"
      ? initialStage
      : missingInviteOnInit || initialPreflight?.outcome === "invalid_link"
        ? "invalid_link"
        : initialPreflight?.outcome === "ended"
          ? "ended"
          : "verify";

  const [stage, setStage] = useState<"verify" | "invalid_link" | "waiting_room" | "in_call" | "ended">(
    resolvedInitialStage
  );
  const [endedReason, setEndedReason] = useState<string | null>(
    initialPreflight?.outcome === "ended" ? initialPreflight.reason : null
  );
  const [invalidLinkTitle, setInvalidLinkTitle] = useState<string>(
    missingInviteOnInit && MISSING_INVITE_RESULT.outcome === "invalid_link"
      ? MISSING_INVITE_RESULT.title
      : initialPreflight?.outcome === "invalid_link"
        ? initialPreflight.title
        : "Invalid Visit Link"
  );
  const [invalidLinkReason, setInvalidLinkReason] = useState<string>(
    missingInviteOnInit && MISSING_INVITE_RESULT.outcome === "invalid_link"
      ? MISSING_INVITE_RESULT.reason
      : initialPreflight?.outcome === "invalid_link"
        ? initialPreflight.reason
        : "This video visit link is not valid. Please check the link from your clinic."
  );
  const [session, setSession] = useState<GuestVerificationResult | null>(initialActiveSession ?? null);
  const [recordingConsent, setRecordingConsent] = useState<"Pending" | "Approved" | "Rejected" | "Disabled">("Pending");
  const [isReadyToAdmit, setIsReadyToAdmit] = useState<boolean>(() => {
    if (typeof initialActiveSession?.isClinicianAdmitted === "boolean") {
      return initialActiveSession.isClinicianAdmitted;
    }
    if (
      initialPreflight?.outcome === "valid" &&
      typeof initialPreflight.isClinicianAdmitted === "boolean"
    ) {
      return initialPreflight.isClinicianAdmitted;
    }
    return !inviteToken.trim() && initialStage === "waiting_room";
  });
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isParticipantsOpen, setIsParticipantsOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [pendingConsentSessionId, setPendingConsentSessionId] = useState<string | null>(null);
  const [recordingNotice, setRecordingNotice] = useState<string | null>(null);
  const [isRemoteRecordingActive, setIsRemoteRecordingActive] = useState(false);
  const [remoteRecordingStartedAtUtc, setRemoteRecordingStartedAtUtc] = useState<string | null>(null);
  const [remoteRecordingDurationSeconds, setRemoteRecordingDurationSeconds] = useState(0);
  const [privacyBlurEnabled, setPrivacyBlurEnabled] = useState(true);
  const [callConnectionError, setCallConnectionError] = useState<string | null>(null);
  const [isRetryingConnection, setIsRetryingConnection] = useState(false);
  const guestShadows = useMemo(() => resolveWebShadows(), []);
  const isChatOpenRef = useRef(isChatOpen);
  const callSessionRef = useRef<any>(null);
  const isAnyRemoteRecordingRef = useRef<boolean>(false);
  const recordingNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // Metadata Hydration State
  const [portalApiConfigError, setPortalApiConfigError] = useState<string | null>(null);
  const [metaClinicName, setMetaClinicName] = useState<string | null>(null);
  const [metaClinicSupportPhone, setMetaClinicSupportPhone] = useState<string | null>(null);
  const [metaClinicianName, setMetaClinicianName] = useState<string | null>(null);
  const [metaGuestDisplayName, setMetaGuestDisplayName] = useState<string | null>(null);
  const normalizedAuthenticatedName = authenticatedUserName?.trim() || "";
  const isAuthenticatedNameLocked = Boolean(normalizedAuthenticatedName);
  const [guestNickname, setGuestNickname] = useState<string>(() => normalizedAuthenticatedName);
  const [metaScheduledAtUtc, setMetaScheduledAtUtc] = useState<string | null>(null);

  // Hardware getUserMedia Preview State in Waiting Room
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [previewMicLevel, setPreviewMicLevel] = useState<number>(0);
  const [previewMicBands, setPreviewMicBands] = useState<readonly number[]>([0, 0, 0, 0]);
  const [isCameraEnabled, setIsCameraEnabled] = useState<boolean>(true);
  const [isMicEnabled, setIsMicEnabled] = useState<boolean>(true);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (initialActiveSession) {
      if (initialActiveSession.clinicName) setMetaClinicName(initialActiveSession.clinicName);
      if (initialActiveSession.clinicSupportPhone) setMetaClinicSupportPhone(initialActiveSession.clinicSupportPhone);
      if (initialActiveSession.clinicianName) setMetaClinicianName(initialActiveSession.clinicianName);
      if (initialActiveSession.guestDisplayName) setMetaGuestDisplayName(initialActiveSession.guestDisplayName);
      if (initialActiveSession.scheduledAtUtc) setMetaScheduledAtUtc(initialActiveSession.scheduledAtUtc);
    }
  }, [initialActiveSession]);

  const preflightMeta = initialPreflight?.outcome === "valid" ? initialPreflight : null;
  const effectiveClinicName = metaClinicName || preflightMeta?.clinicName || clinicName || "ClinicEZ Healthcare";
  const effectiveSupportPhone = metaClinicSupportPhone || preflightMeta?.clinicSupportPhone || clinicSupportPhone || "(02) 8123-4567";
  const effectiveClinicianName = metaClinicianName || preflightMeta?.clinicianName || "Your Doctor";
  const effectivePatientName = isAuthenticatedNameLocked
    ? normalizedAuthenticatedName
    : guestNickname.trim() || metaGuestDisplayName || "You";
  const resolvedScheduledAtUtc = metaScheduledAtUtc || preflightMeta?.scheduledAtUtc || null;
  const effectiveScheduledTime = resolvedScheduledAtUtc
    ? new Date(resolvedScheduledAtUtc).toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Today";

  const handleToggleChat = useCallback(() => {
    setIsChatOpen((prev) => {
      const next = !prev;
      if (next) setIsParticipantsOpen(false);
      return next;
    });
  }, []);

  const handleToggleParticipants = useCallback(() => {
    setIsParticipantsOpen((prev) => {
      const next = !prev;
      if (next) setIsChatOpen(false);
      return next;
    });
  }, []);

  // Preflight check for invalid, expired, locked, or ended consultation links
  useEffect(() => {
    let isMounted = true;
    if (mockVerificationHandler) return;

    if (!inviteToken.trim()) {
      if (stage === "verify" && MISSING_INVITE_RESULT.outcome === "invalid_link") {
        setInvalidLinkTitle(MISSING_INVITE_RESULT.title);
        setInvalidLinkReason(MISSING_INVITE_RESULT.reason);
        setStage("invalid_link");
      }
      return;
    }

    const checkPreflight = async () => {
      try {
        const portalApiUrl = getPortalApiUrl();
        const url = `${portalApiUrl}/portal/guest/teleconsult/status?token=${encodeURIComponent(inviteToken)}&inviteToken=${encodeURIComponent(inviteToken)}`;
        const res = await fetch(url);
        if (!isMounted) return;
        const parsed = await parsePreflightStatusResponse(res);
        if (!isMounted) return;

        if (parsed.outcome === "ended") {
          setEndedReason("This teleconsultation has ended");
          setStage("ended");
        } else if (parsed.outcome === "invalid_link") {
          setInvalidLinkTitle(parsed.title);
          setInvalidLinkReason(parsed.reason);
          setStage("invalid_link");
        } else if (parsed.outcome === "valid") {
          if (parsed.clinicName) setMetaClinicName(parsed.clinicName);
          if (parsed.clinicSupportPhone) setMetaClinicSupportPhone(parsed.clinicSupportPhone);
          if (parsed.clinicianName) setMetaClinicianName(parsed.clinicianName);
          if (parsed.scheduledAtUtc) setMetaScheduledAtUtc(parsed.scheduledAtUtc);
          if (typeof parsed.isClinicianAdmitted === "boolean") {
            setIsReadyToAdmit(parsed.isClinicianAdmitted);
          }
        }
      } catch (err: unknown) {
        if (err instanceof MissingEnvironmentVariableError) {
          console.error("[TeleconsultGuestFlow] Configuration error:", err.message);
          if (isMounted) setPortalApiConfigError(err.message);
        }
        // Preflight network failure fallback
      }
    };

    void checkPreflight();
    const pollId =
      stage === "waiting_room"
        ? window.setInterval(() => {
            void checkPreflight();
          }, 3000)
        : null;
    return () => {
      isMounted = false;
      if (pollId !== null) window.clearInterval(pollId);
    };
  }, [inviteToken, mockVerificationHandler, stage]);

  useEffect(() => {
    isChatOpenRef.current = isChatOpen;
    if (isChatOpen) {
      setUnreadChatCount(0);
    }
  }, [isChatOpen]);

  // In-call messages thread state
  const [messages, setMessages] = useState<ThreadMessage[]>([
    {
      id: "msg-init-1",
      seq: 1,
      conversationId: session?.callId || "teleconsult-conv",
      senderType: "Staff",
      senderId: "system-care-team",
      senderDisplayName: effectiveClinicName,
      contentText: "You can send messages to your doctor here during your visit.",
      clientSentAtUtc: new Date().toISOString(),
      state: "Received",
      visibility: "Public",
      requiresAcknowledgement: false,
    },
  ]);

  // Media Adapter (browser WebRTC vs preview fallback)
  const mediaAdapter = useMemo<IMediaRoomAdapter | undefined>(() => {
    if (typeof window === "undefined") return undefined;
    if (isWebRtcSupported()) {
      return new LiveKitMediaAdapter();
    }
    return new LocalPreviewMediaAdapter();
  }, []);

  // Track & network state synchronization
  const [localVideoTrack, setLocalVideoTrack] = useState<unknown | null>(null);
  const [remoteVideoTrack, setRemoteVideoTrack] = useState<unknown | null>(null);
  const [remoteAudioTrack, setRemoteAudioTrack] = useState<unknown | null>(null);
  const [remoteParticipants, setRemoteParticipants] = useState<RemoteMediaParticipant[]>([]);
  const [networkQuality, setNetworkQuality] = useState<"excellent" | "good" | "poor" | "reconnecting">("good");

  useEffect(() => {
    if (!mediaAdapter) return;
    const updateTracks = () => {
      setLocalVideoTrack(mediaAdapter.getLocalVideoTrack());
      setRemoteVideoTrack(mediaAdapter.getRemoteVideoTrack());
      setRemoteAudioTrack(mediaAdapter.getRemoteAudioTrack());
      setRemoteParticipants(mediaAdapter.getRemoteParticipants ? mediaAdapter.getRemoteParticipants() : []);
      if (mediaAdapter.getNetworkQuality) {
        setNetworkQuality(mediaAdapter.getNetworkQuality());
      }
    };

    updateTracks();
    const unsubSub = mediaAdapter.on("trackSubscribed", updateTracks);
    const unsubUnsub = mediaAdapter.on("trackUnsubscribed", updateTracks);
    const unsubPartJoin = mediaAdapter.on("participantJoined", updateTracks);
    const unsubPartLeft = mediaAdapter.on("participantLeft", updateTracks);
    const unsubLocal = mediaAdapter.on("localTrackChanged", updateTracks);
    const unsubConn = mediaAdapter.on("connected", updateTracks);
    const unsubDisc = mediaAdapter.on("disconnected", updateTracks);
    const unsubSpeakers = mediaAdapter.on("activeSpeakersChanged", updateTracks);
    const unsubQuality = mediaAdapter.on("networkQualityChanged", (quality) => {
      if (
        quality === "excellent" ||
        quality === "good" ||
        quality === "poor" ||
        quality === "reconnecting"
      ) {
        setNetworkQuality(quality);
      }
    });
    const unsubData = mediaAdapter.on("dataMessageReceived", (rawPayload) => {
      if (typeof rawPayload !== "string") return;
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
        };
        if (parsed.type === "chat" && parsed.text) {
          const isStaffSender =
            parsed.senderRole === "Clinician" || parsed.senderRole === "Staff";
          const incoming: ThreadMessage = {
            id: parsed.id || `dc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            seq: Date.now(),
            conversationId: session?.callId || "teleconsult-conv",
            senderType: isStaffSender ? "Staff" : "Patient",
            senderId:
              parsed.senderId ||
              (isStaffSender ? "clinician-remote" : "patient-remote"),
            senderDisplayName: parsed.senderName || effectiveClinicianName,
            contentText: parsed.text,
            clientSentAtUtc: parsed.sentAtUtc || new Date().toISOString(),
            state: "Received",
            visibility: "Public",
            requiresAcknowledgement: false,
          };
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
          );
          if (!isChatOpenRef.current) {
            setUnreadChatCount((c) => c + 1);
          }
        } else if (parsed.type === "recording_consent_requested") {
          setRecordingNotice(null);
          setPendingConsentSessionId(parsed.recordingSessionId || "pending");
          setRecordingConsent("Pending");
        } else if (parsed.type === "recording_consent_cancelled") {
          setPendingConsentSessionId(null);
          setRecordingConsent("Pending");
        } else if (parsed.type === "recording_started") {
          setRecordingNotice(null);
          setPendingConsentSessionId(null);
          setIsRemoteRecordingActive(true);
          const startedAt = (parsed as { recordingStartedAtUtc?: string | null }).recordingStartedAtUtc;
          setRemoteRecordingStartedAtUtc(
            typeof startedAt === "string" && startedAt.trim() ? startedAt : new Date().toISOString()
          );
          setRecordingConsent("Approved");
        } else if (parsed.type === "recording_stopped") {
          const wasRecording = isAnyRemoteRecordingRef.current;
          setPendingConsentSessionId(null);
          setIsRemoteRecordingActive(false);
          setRemoteRecordingStartedAtUtc(null);
          if (wasRecording) {
            showTransientRecordingNotice(
              "Recording stopped — saved securely to your clinic's consultation record."
            );
          }
        } else if (parsed.type === "recording_consent_response") {
          setPendingConsentSessionId(null);
          const approved = Boolean((parsed as { approved?: boolean }).approved);
          setIsRemoteRecordingActive(approved);
          setRemoteRecordingStartedAtUtc(approved ? new Date().toISOString() : null);
          setRecordingConsent(approved ? "Approved" : "Rejected");
        } else if (parsed.type === "presence") {
          const presenceRec = parsed as { isRecording?: boolean; recordingStartedAtUtc?: string | null };
          if (presenceRec.isRecording === true) {
            setPendingConsentSessionId(null);
            setRemoteRecordingStartedAtUtc(
              typeof presenceRec.recordingStartedAtUtc === "string" && presenceRec.recordingStartedAtUtc.trim()
                ? presenceRec.recordingStartedAtUtc
                : (prev) => prev ?? new Date().toISOString()
            );
          }
        } else if (parsed.type === "call_ended_by_clinician") {
          callSessionRef.current?.endCall?.().catch(() => {});
          mediaAdapter.disconnect().catch(() => {});
          setEndedReason("Your doctor ended the video visit.");
          setStage("ended");
        }
      } catch {
        // Ignore non-JSON data channel packets
      }
    });

    return () => {
      unsubSub();
      unsubUnsub();
      unsubPartJoin();
      unsubPartLeft();
      unsubLocal();
      unsubConn();
      unsubDisc();
      unsubSpeakers();
      unsubQuality();
      unsubData();
    };
  }, [mediaAdapter, session?.callId, effectiveClinicianName, showTransientRecordingNotice]);

  // Picture-in-Picture, Browser Capabilities & Video Element references
  const [isScreenShareAvailable, setIsScreenShareAvailable] = useState(false);
  const [isPipSupported, setIsPipSupported] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);
  const [isVideoMirrored, setIsVideoMirrored] = useState(false);
  const handleToggleMirror = useCallback(() => {
    setIsVideoMirrored((prev) => !prev);
  }, []);
  const remoteVideoElRef = useRef<HTMLVideoElement | null>(null);
  const localVideoElRef = useRef<HTMLVideoElement | null>(null);
  const handleRemoteVideoElement = useCallback((el: HTMLVideoElement | null) => {
    remoteVideoElRef.current = el;
  }, []);
  const handleLocalVideoElement = useCallback((el: HTMLVideoElement | null) => {
    localVideoElRef.current = el;
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsPipSupported(isBrowserPipSupported());
      setIsScreenShareAvailable(isScreenShareSupported());
    }
  }, []);

  useEffect(() => {
    const videoEl = remoteVideoElRef.current || localVideoElRef.current;
    if (!videoEl) return;

    const handleEnterPip = () => setIsPipActive(true);
    const handleLeavePip = () => setIsPipActive(false);

    videoEl.addEventListener("enterpictureinpicture", handleEnterPip);
    videoEl.addEventListener("leavepictureinpicture", handleLeavePip);

    return () => {
      videoEl.removeEventListener("enterpictureinpicture", handleEnterPip);
      videoEl.removeEventListener("leavepictureinpicture", handleLeavePip);
    };
  }, [remoteVideoTrack, localVideoTrack]);

  const handleTogglePip = useCallback(async () => {
    if (typeof document === "undefined") return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setIsPipActive(false);
      } else {
        const targetVideo = remoteVideoElRef.current;
        if (
          targetVideo &&
          !targetVideo.disablePictureInPicture &&
          targetVideo.readyState >= 1 &&
          typeof targetVideo.requestPictureInPicture === "function"
        ) {
          await targetVideo.requestPictureInPicture();
          setIsPipActive(true);
        }
      }
    } catch (err) {
      console.warn("Failed to toggle Picture-in-Picture:", err);
    }
  }, []);

  // useCallSession integration
  const callSession = useCallSession(session?.callId || "call-guest", {
    participantName: userRole === "Clinician" ? effectiveClinicianName : effectivePatientName,
    participantRole: userRole === "Clinician" ? "Clinician" : "Guest",
    announcePresence: true,
    isVideoMirrored,
    participantIdentity: session?.guestToken ? `guest-${session.callId}` : "guest-patient",
    remoteParticipantDisplayName: userRole === "Clinician" ? effectivePatientName : effectiveClinicianName,
    clinicianDisplayName: effectiveClinicianName,
    patientDisplayName: effectivePatientName,
    isDoctor: userRole === "Clinician",
    roomName: session?.roomName,
    mediaAdapter,
    initialMicEnabled: isMicEnabled,
    initialCameraEnabled: isCameraEnabled,
    initialPaymentState: {
      policy: resolvedPaymentPolicy,
      status: resolvedPaymentStatus,
      canAdmit: true,
    },
    onJoinCall: async () => {
      if (session) {
        return {
          liveKitToken: session.guestToken,
          roomName: session.roomName,
          wsUrl: session.relayUrl,
          participantIdentity: `guest-${session.callId}`,
        };
      }
    },
    onEndCall: async () => {
      setStage("ended");
    },
  });
  callSessionRef.current = callSession;

  const isAnyRemoteRecording =
    isRemoteRecordingActive || Boolean(callSession.recordingState.isRemoteRecording);
  isAnyRemoteRecordingRef.current = isAnyRemoteRecording;
  const syncedRemoteRecordingStartedAtUtc =
    callSession.recordingState.remoteRecordingStartedAtUtc || remoteRecordingStartedAtUtc;
  const prevSdkRemoteRecordingRef = useRef<boolean>(false);

  useEffect(() => {
    const cur = Boolean(callSession.recordingState.isRemoteRecording);
    if (prevSdkRemoteRecordingRef.current && !cur) {
      setIsRemoteRecordingActive(false);
      setRemoteRecordingStartedAtUtc(null);
    }
    prevSdkRemoteRecordingRef.current = cur;
  }, [callSession.recordingState.isRemoteRecording]);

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
    const timer = window.setInterval(() => {
      const elapsed = computeElapsed();
      setRemoteRecordingDurationSeconds((prev) => (elapsed !== null ? elapsed : prev + 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isAnyRemoteRecording, syncedRemoteRecordingStartedAtUtc]);

  const {
    videoOrientation,
    toggleOrientation: handleToggleOrientation,
    reportVideoDimensions,
  } = useAutoVideoOrientation({
    defaultOrientation: "portrait",
    localVideoTrack: stage === "in_call" ? localVideoTrack : previewStream,
    isScreenSharing: callSession.mediaTracks.isScreenSharing,
  });

  const handleToggleScreenShare = useCallback(async () => {
    try {
      await callSession.mediaTracks.toggleScreenShare();
    } catch {
      // Cancelled screen picker or permission denial should not crash UI
    }
  }, [callSession.mediaTracks]);

  const connectToCallMedia = useCallback(async () => {
    setIsRetryingConnection(true);
    try {
      await callSessionRef.current?.joinCall?.();
      setCallConnectionError(null);
    } catch (err: any) {
      const rawMessage = typeof err?.message === "string" ? err.message.trim() : "";
      const friendlyMessage =
        rawMessage && !/fetch|signal|ERR_NAME_NOT_RESOLVED/i.test(rawMessage)
          ? rawMessage
          : "Unable to connect to the live video server right now. Please retry or contact your clinic.";
      setCallConnectionError(friendlyMessage);
    } finally {
      setIsRetryingConnection(false);
    }
  }, []);

  // Automatically initiate call media connection upon entering in_call stage
  useEffect(() => {
    if (stage === "in_call" && session?.guestToken) {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }
      setCallConnectionError(null);
      void connectToCallMedia();
    } else if (stage !== "in_call") {
      setCallConnectionError(null);
    }
  }, [stage, session?.guestToken, connectToCallMedia]);

  const handleMockVerification = async (dob: string, otp: string): Promise<GuestVerificationResult> => {
    if (mockVerificationHandler) {
      const res = await mockVerificationHandler(dob, otp);
      setSession(res);
      setStage("waiting_room");
      return res;
    }

    const payload: GuestVerificationResult = {
      callId: `call-${Date.now()}`,
      roomName: `room-${inviteToken || "guest"}`,
      relayUrl: "wss://media.clinicez.com",
      guestToken: "jwt-token-guest",
    };
    setSession(payload);
    setStage("waiting_room");
    return payload;
  };

  const handleSendMessage = async (text: string, isInternal: boolean): Promise<void> => {
    const newId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const sentAtUtc = new Date().toISOString();
    const senderName = userRole === "Clinician" ? effectiveClinicianName : effectivePatientName;
    const newMsg: ThreadMessage = {
      id: newId,
      seq: messages.length + 1,
      conversationId: session?.callId || "teleconsult-conv",
      senderType: userRole === "Clinician" ? "Staff" : "Patient",
      senderId: "patient-guest-id",
      senderDisplayName: userRole === "Clinician" ? effectiveClinicianName : "You",
      contentText: text,
      clientSentAtUtc: sentAtUtc,
      state: "Sending",
      visibility: isInternal ? "Internal" : "Public",
      requiresAcknowledgement: false,
    };

    setMessages((prev) => [...prev, newMsg]);

    if (!isInternal && mediaAdapter?.sendDataMessage) {
      try {
        await mediaAdapter.sendDataMessage(
          JSON.stringify({
            type: "chat",
            id: newId,
            senderId: "patient-guest-id",
            senderName,
            senderRole: userRole === "Clinician" ? "Clinician" : "Guest",
            text,
            sentAtUtc,
          })
        );
        setMessages((prev) =>
          prev.map((m) => (m.id === newId ? { ...m, state: "Received" } : m))
        );
        return;
      } catch {
        // Fall through to status transition if DataChannel is temporarily offline
      }
    }

    setTimeout(() => {
      setMessages((prev) =>
        prev.map((m) => (m.id === newId ? { ...m, state: "Waiting" } : m))
      );
    }, 400);

    setTimeout(() => {
      setMessages((prev) =>
        prev.map((m) => (m.id === newId ? { ...m, state: "Received" } : m))
      );
    }, 900);
  };

  const handleRespondRecordingConsent = async (approved: boolean): Promise<void> => {
    const consentSessionId = pendingConsentSessionId;
    setRecordingConsent(approved ? "Approved" : "Rejected");
    setIsRemoteRecordingActive(approved);
    setPendingConsentSessionId(null);
    if (mediaAdapter?.sendDataMessage) {
      try {
        await mediaAdapter.sendDataMessage(
          JSON.stringify({
            type: "recording_consent_response",
            recordingSessionId: consentSessionId,
            approved,
          })
        );
      } catch {
        // Best-effort DataChannel signal
      }
    }
  };

  const handleResendMessage = async (messageId: string): Promise<void> => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, state: "Sending" } : m))
    );
    setTimeout(() => {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, state: "Received" } : m))
      );
    }, 600);
  };

  // Hardware getUserMedia Preview Lifecycle during stage === "waiting_room"
  useEffect(() => {
    if (stage !== "waiting_room") {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      setPreviewStream(null);
      setPreviewMicLevel(0);
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return;
    }

    let isCancelled = false;
    let localStream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let animId: number | null = null;
    let unlockListenersCleanup: (() => void) | null = null;

    async function initPreview() {
      try {
        localStream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });

        if (isCancelled) {
          localStream.getTracks().forEach((t) => t.stop());
          return;
        }

        previewStreamRef.current = localStream;
        setPreviewStream(localStream);

        localStream.getVideoTracks().forEach((t) => {
          t.enabled = isCameraEnabled;
        });
        localStream.getAudioTracks().forEach((t) => {
          t.enabled = isMicEnabled;
        });

        if (typeof AudioContext !== "undefined" || typeof (window as any).webkitAudioContext !== "undefined") {
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          audioCtx = new AudioContextClass();
          audioCtxRef.current = audioCtx;

          const tryResume = () => {
            if (audioCtx && audioCtx.state === "suspended") {
              void audioCtx.resume().catch(() => {});
            }
          };
          tryResume();
          window.addEventListener("pointerdown", tryResume, { passive: true });
          window.addEventListener("keydown", tryResume, { passive: true });
          unlockListenersCleanup = () => {
            window.removeEventListener("pointerdown", tryResume);
            window.removeEventListener("keydown", tryResume);
          };

          const sourceNode = audioCtx.createMediaStreamSource(localStream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.35;
          sourceNode.connect(analyser);

          const timeData = new Uint8Array(analyser.fftSize);
          const freqData = new Uint8Array(analyser.frequencyBinCount);
          let smoothLevel = 0;
          const smoothBands = [0, 0, 0, 0];
          let lastEmit = 0;

          const updateVolume = (now: number) => {
            if (isCancelled) return;
            animId = requestAnimationFrame(updateVolume);
            if (now - lastEmit < 33) return;
            lastEmit = now;

            const audioTrack = localStream?.getAudioTracks()[0];
            if (!audioTrack || !audioTrack.enabled) {
              if (smoothLevel > 0) {
                smoothLevel = 0;
                smoothBands.fill(0);
                setPreviewMicLevel(0);
                setPreviewMicBands([0, 0, 0, 0]);
              }
              return;
            }

            analyser.getByteTimeDomainData(timeData);
            let sqSum = 0;
            for (let i = 0; i < timeData.length; i++) {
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
              for (let b = start; b < Math.min(end, freqData.length); b++) {
                if (freqData[b] > peak) peak = freqData[b];
              }
              const freqBoost = Math.min(100, Math.round(Math.pow((peak / 255) * 1.45, 0.7) * 100));
              const combined = rawLevel === 0 ? 0 : Math.max(Math.round(rawLevel * (idx === 1 || idx === 2 ? 1.05 : 0.82)), freqBoost);
              const prev = smoothBands[idx];
              const next = combined > prev ? combined : Math.round(prev * 0.7 + combined * 0.3);
              smoothBands[idx] = next;
              return next;
            });

            setPreviewMicLevel(smoothLevel);
            setPreviewMicBands(nextBands);
          };
          animId = requestAnimationFrame(updateVolume);
        }
      } catch (err) {
        console.warn("Hardware getUserMedia preview unavailable:", err);
      }
    }

    void initPreview();

    return () => {
      isCancelled = true;
      if (animId) cancelAnimationFrame(animId);
      unlockListenersCleanup?.();
      if (audioCtx && audioCtx.state !== "closed") {
        audioCtx.close().catch(() => {});
      }
      audioCtxRef.current = null;
      if (localStream) {
        localStream.getTracks().forEach((t) => t.stop());
      }
      previewStreamRef.current = null;
      setPreviewStream(null);
      setPreviewMicLevel(0);
      setPreviewMicBands([0, 0, 0, 0]);
    };
  }, [stage]);

  const handleToggleCamera = useCallback(() => {
    setIsCameraEnabled((prev) => {
      const next = !prev;
      if (previewStreamRef.current) {
        previewStreamRef.current.getVideoTracks().forEach((t) => {
          t.enabled = next;
        });
      }
      return next;
    });
  }, []);

  const handleToggleMic = useCallback(() => {
    setIsMicEnabled((prev) => {
      const next = !prev;
      if (previewStreamRef.current) {
        previewStreamRef.current.getAudioTracks().forEach((t) => {
          t.enabled = next;
        });
      }
      return next;
    });
  }, []);

  const handleEnterCall = useCallback(() => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setPreviewStream(null);
    setPreviewMicLevel(0);
    setStage("in_call");
  }, []);

  const handleCancelCall = useCallback(() => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setPreviewStream(null);
    setPreviewMicLevel(0);
    setStage("ended");
  }, []);

  const renderCommsIcon = useCallback(
    (name: CommsCallIconName, props?: { color?: string; size?: number }) => {
      const iconSize = props?.size ?? 18;
      const color = props?.color ?? "currentColor";
      switch (name) {
        case "mic":
          return <Mic size={iconSize} color={color} />;
        case "micOff":
          return <MicOff size={iconSize} color={color} />;
        case "video":
          return <Video size={iconSize} color={color} />;
        case "videoOff":
          return <VideoOff size={iconSize} color={color} />;
        case "cameraOff":
          return <CameraOff size={iconSize} color={color} />;
        case "screenShare":
          return <MonitorUp size={iconSize} color={color} />;
        case "screenShareOff":
          return <MonitorOff size={iconSize} color={color} />;
        case "switchCamera":
          return <SwitchCamera size={iconSize} color={color} />;
        case "chat":
          return <MessageSquare size={iconSize} color={color} />;
        case "recordDot":
          return <CircleDot size={iconSize} color={color} />;
        case "phoneOff":
          return <PhoneOff size={iconSize} color={color} />;
        case "shieldCheck":
          return <ShieldCheck size={iconSize} color={color} />;
        case "lock":
          return <Lock size={iconSize} color={color} />;
        case "dock":
          return <PanelRight size={iconSize} color={color} />;
        case "pip":
          return <PictureInPicture2 size={iconSize} color={color} />;
        case "rotate":
          return <RectangleHorizontal size={iconSize} color={color} />;
        case "share":
          return <Share2 size={iconSize} color={color} />;
        default:
          return null;
      }
    },
    []
  );

  const renderParticipantsIcon = useCallback(
    (props?: { color?: string; size?: number }) => {
      return <Users size={props?.size ?? 18} color={props?.color ?? "currentColor"} />;
    },
    []
  );

  const renderOrientationIcon = useCallback(
    (props?: { color?: string; size?: number; orientation?: "portrait" | "landscape" }) =>
      props?.orientation === "landscape" ? (
        <RectangleVertical size={props?.size ?? 18} color={props?.color ?? "currentColor"} />
      ) : (
        <RectangleHorizontal size={props?.size ?? 18} color={props?.color ?? "currentColor"} />
      ),
    []
  );

  const renderPrivacyIcon = useCallback(
    (enabled: boolean) => {
      return enabled ? <EyeOff size={16} /> : <Eye size={16} />;
    },
    []
  );

  // State 0: Missing, Expired, Locked, or Invalid Invite Link
  if (stage === "invalid_link") {
    return (
      <main className={`min-h-dvh w-full flex items-center justify-center px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-background text-foreground ${className}`}>
        <Card
          role="alert"
          aria-live="polite"
          data-testid="teleconsult-invalid-link-card"
          className="w-full max-w-md p-6 sm:p-8 text-center shadow-xs gap-5"
        >
          <div className="w-14 h-14 mx-auto rounded-xl bg-destructive/10 text-destructive border border-destructive/20 flex items-center justify-center">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              {invalidLinkTitle}
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {invalidLinkReason}
            </p>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground pt-3 border-t border-border">
            Need help? Contact {effectiveClinicName} at {effectiveSupportPhone}.
          </p>
        </Card>
      </main>
    );
  }

  // State 1: Verification Form (GuestJoinPage directly targeting portal-api)
  if (stage === "verify") {
    let resolvedPortalApiUrl = "";
    let activeConfigError = portalApiConfigError;
    if (!mockVerificationHandler && !activeConfigError) {
      try {
        resolvedPortalApiUrl = getPortalApiUrl();
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : "Missing required environment variable NEXT_PUBLIC_PORTAL_API_URL.";
        console.error("[TeleconsultGuestFlow] Configuration error:", message);
        activeConfigError = message;
      }
    }

    if (!mockVerificationHandler && activeConfigError) {
      return (
        <main className={`min-h-dvh w-full flex items-center justify-center px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-background text-foreground ${className}`}>
          <Card
            role="alert"
            aria-live="polite"
            data-testid="portal-api-config-error"
            className="w-full max-w-md p-6 sm:p-8 text-center shadow-xs gap-5"
          >
            <div className="w-14 h-14 mx-auto rounded-xl bg-destructive/10 text-destructive border border-destructive/20 flex items-center justify-center">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                Required Action: Portal API Not Configured
              </h1>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {activeConfigError}
              </p>
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground pt-3 border-t border-border">
              Need help? Contact {effectiveClinicName} at {effectiveSupportPhone}.
            </p>
          </Card>
        </main>
      );
    }

    return (
      <GuestJoinPage
        inviteToken={inviteToken}
        apiBaseUrl={resolvedPortalApiUrl}
        clinicName={effectiveClinicName}
        clinicLogoUrl={clinicLogoUrl}
        clinicSupportPhone={effectiveSupportPhone}
        mockVerificationHandler={mockVerificationHandler ? handleMockVerification : undefined}
        onSessionVerified={(verified) => {
          setSession(verified);
          if (verified.clinicName) setMetaClinicName(verified.clinicName);
          if (verified.clinicSupportPhone) setMetaClinicSupportPhone(verified.clinicSupportPhone);
          if (verified.clinicianName) setMetaClinicianName(verified.clinicianName);
          if (verified.guestDisplayName) setMetaGuestDisplayName(verified.guestDisplayName);
          if (verified.scheduledAtUtc) setMetaScheduledAtUtc(verified.scheduledAtUtc);
          if (typeof verified.isClinicianAdmitted === "boolean") {
            setIsReadyToAdmit(verified.isClinicianAdmitted);
          } else if (mockVerificationHandler) {
            setIsReadyToAdmit(true);
          } else {
            setIsReadyToAdmit(false);
          }
          setStage("waiting_room");
        }}
        onSessionEnded={() => setStage("ended")}
        className={className}
      />
    );
  }

  // State 2: Virtual Waiting Room (CallWaitingRoom using canonical Portal Web UI primitives)
  if (stage === "waiting_room") {
    const clinicianInitials = (() => {
      const cleaned = effectiveClinicianName.trim();
      if (!cleaned) return "DR";
      const parts = cleaned
        .split(/\s+/)
        .filter((token) => Boolean(token) && !/^(dr|dra|prof|atty|mr|mrs|ms|mx)\.?$/i.test(token));
      if (parts.length >= 2) {
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
      }
      return (parts[0] || cleaned).slice(0, 2).toUpperCase();
    })();

    return (
      <div className={`min-h-dvh w-full bg-background text-foreground flex flex-col ${className}`}>
        <CallWaitingRoom
          callId={session?.callId || "call-guest"}
          appointmentId={session?.callId || "apt-guest"}
          userRole={userRole}
          patientName={effectivePatientName}
          clinicianName={effectiveClinicianName}
          clinicName={effectiveClinicName}
          scheduledTime={effectiveScheduledTime}
          paymentPolicy={resolvedPaymentPolicy}
          paymentStatus={resolvedPaymentStatus}
          isReadyToAdmit={isReadyToAdmit}
          recordingConsentStatus={recordingConsent}
          onSubmitConsent={async (approved: boolean) => {
            setRecordingConsent(approved ? "Approved" : "Rejected");
          }}
          onEnterCall={handleEnterCall}
          onCancelCall={handleCancelCall}
          isCameraEnabled={isCameraEnabled}
          isMicEnabled={isMicEnabled}
          onToggleCamera={handleToggleCamera}
          onToggleMic={handleToggleMic}
          micLevel={previewMicLevel}
          micBands={previewMicBands}
          videoOrientation={videoOrientation}
          onToggleOrientation={handleToggleOrientation}
          isVideoMirrored={isVideoMirrored}
          onToggleMirror={handleToggleMirror}
          renderHeader={() => (
            <header className="w-full border-b border-border bg-background">
              <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 min-w-0">
                  {clinicLogoUrl ? (
                    <img
                      src={clinicLogoUrl}
                      alt={effectiveClinicName}
                      className="h-8 w-8 rounded-md object-contain shrink-0"
                    />
                  ) : (
                    <ClinicEzMark variant="bare" className="h-7 w-8 shrink-0" />
                  )}
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold text-foreground truncate">
                      {effectiveClinicName}
                    </span>
                    <span className="text-muted-foreground/50" aria-hidden="true">/</span>
                    <h1 className="text-sm font-medium text-muted-foreground truncate">
                      Waiting Room
                      <span className="sr-only"> (Teleconsultation Staging &amp; Waiting Room)</span>
                    </h1>
                  </div>
                </div>
                <Badge variant="outline" className="gap-1.5 text-muted-foreground font-medium shrink-0">
                  <ShieldCheck className="size-3.5" />
                  <span>Encrypted Video</span>
                </Badge>
              </div>
            </header>
          )}
          renderPatientVisitCard={({
            clinicianName: doctorName,
            scheduledTime: visitTime,
            isReadyToAdmit: readyToJoin,
            videoServerUnavailable: serverDown,
            isRetryingVideoServer: retrying,
            onEnterCall: joinCall,
            onCancelCall: leaveWaitingRoom,
            onRetryVideoServer: retryVideo,
          }) => (
            <Card className="gap-0 py-0 overflow-hidden shadow-xs">
              <CardHeader className="p-5 pb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar className="size-10 rounded-lg border border-border">
                    <AvatarFallback className="rounded-lg bg-muted text-xs font-semibold text-foreground">
                      {clinicianInitials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 space-y-0.5">
                    <CardDescription className="text-xs">Your Doctor</CardDescription>
                    <CardTitle className="text-sm truncate">{doctorName}</CardTitle>
                  </div>
                </div>
              </CardHeader>

              <Separator />

              <CardContent className="p-5 space-y-4">
                {visitTime ? (
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="text-muted-foreground">Scheduled</span>
                    <span className="font-medium text-foreground text-right">{visitTime}</span>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="guest-display-name"
                      className="text-xs font-medium text-foreground"
                    >
                      {isAuthenticatedNameLocked ? "Joining As" : "Your Display Name / Nickname"}
                    </Label>
                    {isAuthenticatedNameLocked ? (
                      <Badge
                        variant="secondary"
                        data-testid="badge-verified-identity-locked"
                        className="gap-1 text-[10px] font-medium px-2 py-0.5"
                      >
                        <Lock className="size-3" />
                        <span>Verified</span>
                      </Badge>
                    ) : null}
                  </div>
                  <Input
                    id="guest-display-name"
                    data-testid="input-guest-display-name"
                    type="text"
                    value={isAuthenticatedNameLocked ? normalizedAuthenticatedName : guestNickname}
                    readOnly={isAuthenticatedNameLocked}
                    aria-readonly={isAuthenticatedNameLocked ? "true" : undefined}
                    onChange={(e) => {
                      if (!isAuthenticatedNameLocked) {
                        setGuestNickname(e.target.value);
                      }
                    }}
                    placeholder={
                      metaGuestDisplayName
                        ? `${metaGuestDisplayName} (or enter your name)`
                        : "Enter your name or nickname"
                    }
                    maxLength={80}
                    autoComplete="name"
                    className={
                      isAuthenticatedNameLocked
                        ? "h-9 text-sm bg-muted/60 text-muted-foreground cursor-not-allowed"
                        : "h-9 text-sm"
                    }
                  />
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    {isAuthenticatedNameLocked
                      ? "Verified from your signed-in account and locked for clinical record accuracy."
                      : "Shown to other participants in the video room."}
                  </p>
                </div>

                {readyToJoin ? (
                  <Alert className="border-border bg-muted/40">
                    <ShieldCheck className="text-primary" />
                    <AlertTitle className="text-xs font-semibold text-foreground">
                      Ready to Join
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                      Your doctor has opened the video room. Select Join Video Call below.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <Alert className="border-border bg-muted/40">
                    <Clock className="text-muted-foreground" />
                    <AlertTitle className="text-xs font-semibold text-foreground">
                      Waiting for Your Doctor
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                      Your camera and microphone are set. Joining will unlock once {doctorName} starts the visit.
                    </AlertDescription>
                  </Alert>
                )}
              </CardContent>

              <Separator />

              <CardFooter className="px-5 py-4 bg-muted/30 flex-col-reverse sm:flex-row gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={leaveWaitingRoom}
                  className="w-full sm:flex-1 cursor-pointer"
                >
                  Leave
                </Button>
                {serverDown ? (
                  <Button
                    type="button"
                    variant="destructive"
                    data-testid="btn-retry-video-server"
                    disabled={retrying}
                    onClick={retryVideo}
                    className="w-full sm:flex-[2] cursor-pointer"
                    aria-label="Video Server Unavailable — Retry"
                  >
                    {retrying ? "Reconnecting..." : "Connection Issue — Tap to Retry"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    onClick={joinCall}
                    disabled={!readyToJoin}
                    className="w-full sm:flex-[2] cursor-pointer"
                  >
                    {readyToJoin ? "Join Video Call" : "Waiting for Your Doctor..."}
                  </Button>
                )}
              </CardFooter>
            </Card>
          )}
          renderVideoPreview={() =>
            previewStream ? (
              <WebVideoTrackView
                track={previewStream}
                mirror={isVideoMirrored}
                onIntrinsicDimensions={reportVideoDimensions}
                className="w-full h-full object-cover rounded-xl"
              />
            ) : null
          }
          renderIcon={renderCommsIcon}
          renderOrientationIcon={(props) =>
            renderOrientationIcon({ ...props, size: props?.size ?? 17 })
          }
          renderMirrorIcon={(props) => (
            <FlipHorizontal2 size={props?.size ?? 17} color={props?.color ?? "currentColor"} />
          )}
          className="bg-background text-foreground"
        />
        <footer className="border-t border-border bg-background py-3.5 px-4 text-center text-xs text-muted-foreground">
          <p>© {new Date().getFullYear()} Nextstep Software Corporation. Clinic EZ is a product of Nextstep Software Corporation.</p>
        </footer>
      </div>
    );
  }

  // State 3: Active Consultation Room with Video & MessageThread
  if (stage === "in_call") {
    const liveRemoteName =
      remoteParticipants.find((p) => p.name && p.name !== "Participant" && p.name.trim() !== "")?.name ||
      callSession.participants?.find((p) => !p.isLocal && p.name && p.name !== "Participant" && p.name.trim() !== "")?.name ||
      null;
    const activeRemoteDisplayName =
      liveRemoteName ||
      metaClinicianName ||
      session?.clinicianName ||
      preflightMeta?.clinicianName ||
      "Your Doctor";
    const hasRemoteParticipant = Boolean(
      remoteParticipants.length > 0 ||
      remoteVideoTrack ||
      remoteAudioTrack ||
      callSession.participants?.some((p) => !p.isLocal)
    );

    const hasHeaderBanner = Boolean(pendingConsentSessionId || callConnectionError || recordingNotice);
    const isLocalSpeaking = Boolean(
      callSession.participants?.find((p) => p.isLocal)?.isSpeaking ||
        mediaAdapter?.isLocalSpeaking?.()
    );

    const sessionRemotesById = new Map(
      (callSession.participants || []).filter((p) => !p.isLocal).map((p) => [p.identity, p])
    );
    const resolvedRemoteEntries = remoteParticipants.map((rp) => {
      const sp = sessionRemotesById.get(rp.identity);
      const name = sp?.name || rp.name || activeRemoteDisplayName;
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

    const remoteAudioEntries = (() => {
      const entries = resolvedRemoteEntries
        .filter((e) => Boolean(e.audioTrack))
        .map((e) => ({ identity: e.identity, track: e.audioTrack }));
      if (entries.length === 0 && remoteAudioTrack) {
        entries.push({ identity: "remote-audio-fallback", track: remoteAudioTrack });
      }
      return entries;
    })();

    const extractInitials = (rawName: string) => {
      const cleaned = rawName
        .replace(/\s*\([^)]*\)\s*/g, " ")
        .replace(/^(dr|dra|prof|mr|mrs|ms|mx)\.\s+/i, "")
        .trim();
      const parts = cleaned.split(/[\s,]+/).filter(Boolean);
      if (parts.length === 0) return "??";
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    };

    return (
      <div className={`h-dvh min-h-0 flex flex-col overflow-hidden bg-slate-950 text-foreground ${className}`}>
        <span className="sr-only">
          {effectiveClinicName} — Room: {session?.roomName || "Consultation Room"} — Private Visit — Private Consultation Room — Private Video Consultation — End-to-End Encrypted
        </span>
        {/* Invisible remote audio track players for ALL connected remote participants */}
        {remoteAudioEntries.map((entry) => (
          <WebAudioTrackView key={entry.identity} track={entry.track} />
        ))}

        {/* Call Workspace Grid */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Main Video View Area Rendering Comms SDK CallStage */}
          <div className="flex-1 min-h-0 relative flex flex-col">
            <CallStage
              callId={session?.callId || "call-guest"}
              roomName={session?.roomName || "Consultation Room"}
              userRole={userRole === "Clinician" ? "Clinician" : "Guest"}
              participantName={activeRemoteDisplayName}
              selfName={userRole === "Clinician" ? effectiveClinicianName : effectivePatientName}
              hideHeader={true}
              headerOverlay={
                hasHeaderBanner ? (
                  <div className="pointer-events-none flex flex-col gap-2 pt-[max(0.75rem,env(safe-area-inset-top))] px-3 sm:px-5">
                    {callConnectionError && (
                      <div
                        data-testid="banner-guest-media-connection-error"
                        role="alert"
                        className="pointer-events-auto mx-auto w-full max-w-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 px-4 py-2.5 rounded-2xl bg-slate-950/90 backdrop-blur-xl border border-red-500/40 text-slate-100 text-xs sm:text-sm"
                        style={{ boxShadow: guestShadows.md }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Badge
                            variant="outline"
                            className="rounded-full bg-red-500/15 border-red-400/40 text-red-200 px-2 py-0.5 text-[11px] font-semibold gap-1 shrink-0"
                          >
                            <ShieldAlert className="size-3 text-red-300" />
                            <span>Connection</span>
                          </Badge>
                          <span className="font-medium leading-snug text-slate-100">{callConnectionError}</span>
                        </div>
                        <div className="flex items-center gap-2 justify-end shrink-0">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="btn-guest-back-to-waiting-room"
                            onClick={() => {
                              setCallConnectionError(null);
                              setStage("waiting_room");
                            }}
                            className="rounded-full bg-white/10 border-white/20 text-white hover:bg-white/20 hover:text-white cursor-pointer"
                          >
                            Waiting Room
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            data-testid="btn-guest-retry-media"
                            disabled={isRetryingConnection}
                            onClick={() => void connectToCallMedia()}
                            className="rounded-full cursor-pointer"
                          >
                            {isRetryingConnection ? "Retrying..." : "Retry"}
                          </Button>
                        </div>
                      </div>
                    )}
                    {pendingConsentSessionId && (
                      <div
                        data-testid="banner-patient-recording-consent"
                        role="alert"
                        className="pointer-events-auto mx-auto w-full max-w-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 px-4 py-2.5 rounded-2xl bg-slate-950/90 backdrop-blur-xl border border-white/15 text-white text-xs sm:text-sm"
                        style={{ boxShadow: guestShadows.md }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Badge
                            variant="outline"
                            className="rounded-full bg-red-500/15 border-red-400/40 text-red-200 px-2.5 py-0.5 text-[11px] font-bold tracking-wider gap-1.5 shrink-0"
                          >
                            <CircleDot className="size-3 text-red-400 animate-pulse" />
                            <span>REC</span>
                          </Badge>
                          <span className="font-medium text-slate-100 leading-snug">
                            Your doctor would like to record this visit. Is that okay?
                          </span>
                        </div>
                        <div className="flex items-center gap-2 justify-end shrink-0">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="btn-decline-recording-consent"
                            onClick={() => void handleRespondRecordingConsent(false)}
                            className="rounded-full bg-white/10 border-white/20 text-white hover:bg-white/20 hover:text-white cursor-pointer"
                          >
                            No Thanks
                          </Button>
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            data-testid="btn-allow-recording-consent"
                            onClick={() => void handleRespondRecordingConsent(true)}
                            className="rounded-full cursor-pointer"
                            style={{ boxShadow: guestShadows.brandSm }}
                          >
                            Allow
                          </Button>
                        </div>
                      </div>
                    )}
                    {!pendingConsentSessionId && recordingNotice && (
                      <div
                        data-testid="banner-recording-saved-notice"
                        role="status"
                        className="pointer-events-auto mx-auto w-full max-w-xl flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-slate-950/90 backdrop-blur-xl border border-white/15 text-white text-xs sm:text-sm"
                        style={{ boxShadow: guestShadows.md }}
                      >
                        <Badge
                          variant="outline"
                          className="rounded-full bg-teal-500/15 border-teal-400/40 text-teal-200 px-2.5 py-0.5 text-[11px] font-semibold gap-1 shrink-0"
                        >
                          <Check className="size-3 text-teal-300" />
                          <span>Saved</span>
                        </Badge>
                        <span className="font-medium text-slate-100 leading-snug">
                          {recordingNotice}
                        </span>
                      </div>
                    )}
                  </div>
                ) : undefined
              }
              remoteStatusLabel={
                callConnectionError
                  ? "Video server unavailable — click Retry above"
                  : networkQuality === "reconnecting"
                    ? "Connection interrupted — reconnecting video..."
                    : hasRemoteParticipant
                      ? "Camera is turned off"
                      : `Waiting for ${activeRemoteDisplayName} to join...`
              }
              networkQuality={networkQuality}
              isMicEnabled={callSession.mediaTracks.isMicEnabled}
              isCameraEnabled={callSession.mediaTracks.isCameraEnabled}
              isScreenSharing={callSession.mediaTracks.isScreenSharing}
              isLocalSpeaking={isLocalSpeaking}
              isRecording={isAnyRemoteRecording || callSession.recordingState.isRecording}
              recordingDurationSeconds={
                callSession.recordingState.recordingDurationSeconds || remoteRecordingDurationSeconds
              }
              canStopRecording={false}
              groupSecondaryControls={true}
              isScreenShareSupported={isScreenShareAvailable}
              onToggleMic={callSession.mediaTracks.toggleMic}
              onToggleCamera={callSession.mediaTracks.toggleCamera}
              onToggleScreenShare={isScreenShareAvailable ? handleToggleScreenShare : undefined}
              isChatOpen={isChatOpen}
              unreadChatCount={unreadChatCount}
              onToggleChat={handleToggleChat}
              isParticipantsOpen={isParticipantsOpen}
              onToggleParticipants={handleToggleParticipants}
              renderParticipantsDrawer={() => (
                <PortalParticipantsSidebar
                  selfName={effectivePatientName}
                  participantName={activeRemoteDisplayName}
                  participants={callSession.participants}
                  hasRemoteParticipant={hasRemoteParticipant}
                  isMicEnabled={callSession.mediaTracks.isMicEnabled}
                  isCameraEnabled={callSession.mediaTracks.isCameraEnabled}
                  isScreenSharing={callSession.mediaTracks.isScreenSharing}
                  isLocalSpeaking={isLocalSpeaking}
                  onClose={handleToggleParticipants}
                />
              )}
              participants={callSession.participants}
              hasRemoteParticipant={hasRemoteParticipant}
              soloWarningThresholdMs={300_000}
              soloAutoLeaveGraceMs={120_000}
              onSoloLeave={async () => {
                await callSession.endCall?.();
                setStage("ended");
              }}
              onEndCall={async () => {
                await callSession.endCall?.();
                setStage("ended");
              }}
              videoOrientation={videoOrientation}
              onToggleOrientation={handleToggleOrientation}
              isVideoMirrored={isVideoMirrored}
              onToggleMirror={handleToggleMirror}
              isPipSupported={isPipSupported && (Boolean(remoteVideoTrack) || isPipActive)}
              isPipActive={isPipActive}
              onTogglePip={isPipSupported && (Boolean(remoteVideoTrack) || isPipActive) ? handleTogglePip : undefined}
              renderIcon={renderCommsIcon}
              renderParticipantsIcon={renderParticipantsIcon}
              renderOrientationIcon={renderOrientationIcon}
              renderMirrorIcon={(props) => (
                <FlipHorizontal2 size={props?.size ?? 18} color={props?.color ?? "currentColor"} />
              )}
              renderCustomVideoSurface={(type) => {
                if (type === "remote") {
                  // Multi-participant responsive grid (2+ remote participants)
                  if (resolvedRemoteEntries.length >= 2) {
                    const screenSharer = resolvedRemoteEntries.find(
                      (entry) => entry.isScreenSharing && entry.screenShareTrack
                    );
                    const renderTile = (
                      entry: (typeof resolvedRemoteEntries)[number],
                      forceCameraOnly = false,
                      isFirstVideo = false
                    ) => {
                      const trackToRender = forceCameraOnly
                        ? entry.videoTrack
                        : entry.screenShareTrack || entry.videoTrack;
                      const isScreen = !forceCameraOnly && Boolean(entry.screenShareTrack);
                      return (
                        <div
                          key={`${entry.identity}${forceCameraOnly ? "-cam" : ""}`}
                          data-testid={`remote-participant-tile-${entry.identity}`}
                          data-speaking={entry.isSpeaking ? "true" : "false"}
                          className={`relative rounded-2xl overflow-hidden bg-slate-900 flex items-center justify-center min-h-0 min-w-0 border-2 transition-[border-color,box-shadow] duration-200 ${
                            entry.isSpeaking
                              ? "border-teal-400 ring-2 ring-teal-400/45 shadow-lg shadow-teal-500/20"
                              : "border-white/15"
                          }`}
                        >
                          {trackToRender ? (
                            <WebVideoTrackView
                              track={trackToRender}
                              mirror={entry.isVideoMirrored && !isScreen}
                              className={isScreen ? "w-full h-full object-contain" : "w-full h-full object-cover"}
                              onVideoElement={isFirstVideo ? handleRemoteVideoElement : undefined}
                            />
                          ) : (
                            <div className="flex flex-col items-center justify-center gap-2.5 p-4 text-center">
                              <Avatar className="size-16 border border-white/15">
                                <AvatarFallback className="bg-primary text-primary-foreground text-lg font-bold">
                                  {extractInitials(entry.name)}
                                </AvatarFallback>
                              </Avatar>
                              <span className="text-xs text-slate-300 flex items-center gap-1.5">
                                <VideoOff className="size-3.5 text-slate-400" />
                                Camera is turned off
                              </span>
                            </div>
                          )}

                          {/* Bottom-left frosted nameplate — steady typography & size; speaking indicated by tile border glow */}
                          <div className="pointer-events-none absolute left-3 bottom-3 max-w-[88%] inline-flex items-center gap-1.5 rounded-full bg-slate-950/80 backdrop-blur-md px-3 py-1 text-xs font-semibold text-white border border-white/15">
                            {!entry.isMicActive && (
                              <MicOff className="size-3.5 text-red-400 shrink-0" aria-label="Muted" />
                            )}
                            <span className="truncate">{entry.name}</span>
                          </div>
                        </div>
                      );
                    };

                    if (screenSharer) {
                      return (
                        <div
                          data-testid="multi-participant-video-grid"
                          className="w-full h-full pt-14 pb-24 px-4 flex flex-col gap-3 bg-slate-950"
                        >
                          <span className="sr-only">Clinician Video Feed Active</span>
                          <div className="flex-[3] min-h-0 grid grid-cols-1">
                            {renderTile(screenSharer, false, true)}
                          </div>
                          <div className="flex-1 min-h-0 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                            {resolvedRemoteEntries.map((entry) => renderTile(entry, true, false))}
                          </div>
                        </div>
                      );
                    }

                    const gridColsClass =
                      resolvedRemoteEntries.length === 2
                        ? "grid-cols-1 sm:grid-cols-2"
                        : resolvedRemoteEntries.length <= 4
                          ? "grid-cols-1 sm:grid-cols-2"
                          : "grid-cols-2 lg:grid-cols-3";

                    return (
                      <div
                        data-testid="multi-participant-video-grid"
                        className={`w-full h-full pt-14 pb-24 px-4 grid ${gridColsClass} auto-rows-fr gap-3 bg-slate-950`}
                      >
                        <span className="sr-only">Clinician Video Feed Active</span>
                        {resolvedRemoteEntries.map((entry, idx) => renderTile(entry, false, idx === 0))}
                      </div>
                    );
                  }

                  // Single remote participant (full-bleed)
                  const singleEntry = resolvedRemoteEntries[0];
                  const effectiveRemoteTrack =
                    singleEntry?.screenShareTrack || singleEntry?.videoTrack || remoteVideoTrack;
                  const isRemoteScreenShare = Boolean(
                    singleEntry?.screenShareTrack ||
                      (effectiveRemoteTrack as { source?: string } | null)?.source === "screen_share" ||
                      remoteParticipants.some((participant) => participant.isScreenSharing)
                  );
                  return effectiveRemoteTrack ? (
                    <div className="w-full h-full pt-14 pb-24 px-4 flex bg-slate-950">
                      <div
                        data-speaking={singleEntry?.isSpeaking ? "true" : "false"}
                        className={`relative flex-1 min-h-0 min-w-0 rounded-2xl overflow-hidden bg-slate-900 border-2 transition-[border-color,box-shadow] duration-200 ${
                          singleEntry?.isSpeaking
                            ? "border-teal-400 ring-2 ring-teal-400/45 shadow-lg shadow-teal-500/20"
                            : "border-white/15"
                        }`}
                      >
                        <span className="sr-only">Clinician Video Feed Active</span>
                        <WebVideoTrackView
                          track={effectiveRemoteTrack}
                          mirror={Boolean(singleEntry?.isVideoMirrored) && !isRemoteScreenShare}
                          className={isRemoteScreenShare ? "w-full h-full object-contain" : "w-full h-full object-cover"}
                          onVideoElement={handleRemoteVideoElement}
                        />
                        {singleEntry && (
                          <div className="pointer-events-none absolute left-3 bottom-3 max-w-[88%] inline-flex items-center gap-1.5 rounded-full bg-slate-950/80 backdrop-blur-md px-3 py-1 text-xs font-semibold text-white border border-white/15">
                            {!singleEntry.isMicActive && (
                              <MicOff className="size-3.5 text-red-400 shrink-0" aria-label="Muted" />
                            )}
                            <span className="truncate">{singleEntry.name}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null;
                }
                if (type === "local") {
                  const isLocalScreen = callSession.mediaTracks.isScreenSharing;
                  return localVideoTrack ? (
                    <WebVideoTrackView
                      track={localVideoTrack}
                      muted
                      mirror={isVideoMirrored && !isLocalScreen}
                      onIntrinsicDimensions={!isLocalScreen ? reportVideoDimensions : undefined}
                      className={isLocalScreen ? "w-full h-full object-contain" : "w-full h-full object-cover"}
                      onVideoElement={handleLocalVideoElement}
                    />
                  ) : null;
                }
                return null;
              }}
              className="flex-1"
            />
          </div>

          {/* In-Call Chat Drawer (Portal shadcn primitives) */}
          {isChatOpen && (
            <aside
              data-testid="panel-in-call-chat"
              className="fixed inset-0 z-40 sm:static sm:z-auto w-full sm:w-80 lg:w-96 sm:border-l border-border bg-card text-card-foreground flex flex-col h-full pb-[env(safe-area-inset-bottom)] sm:pb-0"
            >
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-sm font-semibold text-foreground truncate">Messages</h2>
                  <Badge variant="secondary" className="text-xs font-medium">
                    In-Call
                  </Badge>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    type="button"
                    variant={privacyBlurEnabled ? "secondary" : "ghost"}
                    size="icon-sm"
                    data-testid="btn-toggle-privacy-blur"
                    onClick={() => setPrivacyBlurEnabled((prev) => !prev)}
                    aria-pressed={privacyBlurEnabled}
                    aria-label={privacyBlurEnabled ? "Turn off privacy blur" : "Turn on privacy blur"}
                    title={privacyBlurEnabled ? "Show messages" : "Blur messages"}
                    className="cursor-pointer"
                  >
                    {renderPrivacyIcon(privacyBlurEnabled)}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={handleToggleChat}
                    aria-label="Close messages"
                    title="Close messages"
                    className="cursor-pointer"
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              </div>
              <PortalInCallChatDrawer
                conversationId={session?.callId || "teleconsult-chat"}
                conversationTitle="Messages"
                conversationScope="Teleconsultation"
                showHeader={false}
                messages={messages}
                currentUserId="patient-guest-id"
                privacyBlurEnabled={privacyBlurEnabled}
                onTogglePrivacyBlur={() => setPrivacyBlurEnabled((prev) => !prev)}
                onSendMessage={handleSendMessage}
                onResendMessage={handleResendMessage}
                onClose={handleToggleChat}
                canWriteInternalNotes={userRole === "Clinician"}
              />
            </aside>
          )}
        </div>
      </div>
    );
  }

  // State 4: Session Ended
  return (
    <main className={`min-h-dvh w-full flex items-center justify-center px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-background text-foreground ${className}`}>
      <Card className="w-full max-w-md p-6 sm:p-8 text-center shadow-xs gap-4">
        <div className="w-14 h-14 mx-auto rounded-full bg-muted text-primary border border-border flex items-center justify-center">
          <Check className="w-7 h-7" />
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-foreground">
          {endedReason || "Visit Ended"}
        </h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          {endedReason
            ? `${endedReason} Any prescriptions, lab requests, or notes from your doctor will be sent to you directly.`
            : `Your video visit with ${effectiveClinicName} has ended. Any prescriptions, lab requests, or notes from your doctor will be sent to you directly.`}
        </p>
        <div className="pt-2">
          <Button
            type="button"
            variant="default"
            size="lg"
            onClick={() => {
              setEndedReason(null);
              setStage("verify");
            }}
            className="w-full cursor-pointer"
          >
            Back to Check-In
          </Button>
        </div>
      </Card>
    </main>
  );
}
