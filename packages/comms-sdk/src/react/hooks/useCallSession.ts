import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CommsContext } from '../CommsContext';
import {
  CallConsentState,
  CallParticipant,
  CallSessionStatus,
  EmergencyOverrideInput,
  TeleconsultPaymentPolicy,
  TeleconsultPaymentState,
  UseCallSessionOptions,
  UseCallSessionResult
} from '../types';
import type {
  CallPaymentClearedPayload,
  CallStateChangedPayload,
  RecordingConsentLoggedPayload
} from '../../core/events/CommsEventEmitter';
import { SegmentRecorder } from '../../core/media/SegmentRecorder';
import { RecordingUploadBuffer } from '../../core/media/RecordingUploadBuffer';

export function useCallSession(
  sessionId: string,
  options?: UseCallSessionOptions
): UseCallSessionResult {
  // Graceful fallback: returns null safely when unprovided outside <CommsProvider>
  const commsContext = useContext(CommsContext);

  const [status, setStatus] = useState<CallSessionStatus>('in_waiting_room');
  const [isAdmitted, setIsAdmitted] = useState<boolean>(false);
  const [isDoctor, setIsDoctor] = useState<boolean>(options?.isDoctor ?? true);
  const [error, setError] = useState<Error | null>(null);

  const [paymentState, setPaymentState] = useState<TeleconsultPaymentState>({
    policy: options?.initialPaymentState?.policy ?? 'Exempt',
    status: options?.initialPaymentState?.status ?? 'Exempt',
    canAdmit: options?.initialPaymentState?.canAdmit ?? true,
    isYakapExempt: options?.initialPaymentState?.isYakapExempt ?? false,
    hasActiveYakapEnlistment: options?.initialPaymentState?.hasActiveYakapEnlistment ?? false,
    isEmergencyOverride: options?.initialPaymentState?.isEmergencyOverride ?? false,
    overrideReason: options?.initialPaymentState?.overrideReason
  });

  const [consentState, setConsentState] = useState<CallConsentState>({
    recordingSessionId: null,
    consentRequired: true,
    status: 'none',
    requestedAt: null,
    decidedAt: null
  });

  const [isCameraEnabled, setIsCameraEnabled] = useState<boolean>(
    options?.initialCameraEnabled ?? true
  );
  const [isMicEnabled, setIsMicEnabled] = useState<boolean>(
    options?.initialMicEnabled ?? true
  );
  const [isScreenSharing, setIsScreenSharing] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingDurationSeconds, setRecordingDurationSeconds] = useState<number>(0);

  const segmentRecorderRef = useRef<SegmentRecorder | null>(null);
  const uploadBufferRef = useRef<RecordingUploadBuffer | null>(null);
  const recordingSessionIdRef = useRef<string | null>(null);
  const nextSegmentIndexRef = useRef<number>(0);
  const recordingStartedAtUtcRef = useRef<string | null>(null);
  const isRecordingRef = useRef<boolean>(isRecording);
  if (isRecording && !recordingStartedAtUtcRef.current) {
    recordingStartedAtUtcRef.current = new Date().toISOString();
  } else if (!isRecording) {
    recordingStartedAtUtcRef.current = null;
  }
  isRecordingRef.current = isRecording;
  const announcedParticipantsRef = useRef<
    Map<
      string,
      {
        name: string;
        role?: 'Clinician' | 'Patient' | 'Staff' | 'Guest';
        isVideoMirrored?: boolean;
        isRecording?: boolean;
        recordingStartedAtUtc?: string | null;
      }
    >
  >(new Map());
  const isCameraEnabledRef = useRef<boolean>(isCameraEnabled);
  const isMicEnabledRef = useRef<boolean>(isMicEnabled);
  const isScreenSharingRef = useRef<boolean>(isScreenSharing);
  const prevSessionIdRef = useRef<string>(sessionId);
  const optionsRef = useRef<UseCallSessionOptions | undefined>(options);
  optionsRef.current = options;

  useEffect(() => {
    isCameraEnabledRef.current = isCameraEnabled;
  }, [isCameraEnabled]);

  useEffect(() => {
    isMicEnabledRef.current = isMicEnabled;
  }, [isMicEnabled]);

  useEffect(() => {
    isScreenSharingRef.current = isScreenSharing;
  }, [isScreenSharing]);

  useEffect(() => {
    if (status !== 'in_waiting_room') return;
    if (options?.initialCameraEnabled !== undefined) {
      isCameraEnabledRef.current = options.initialCameraEnabled;
      setIsCameraEnabled(options.initialCameraEnabled);
    }
  }, [status, options?.initialCameraEnabled]);

  useEffect(() => {
    if (status !== 'in_waiting_room') return;
    if (options?.initialMicEnabled !== undefined) {
      isMicEnabledRef.current = options.initialMicEnabled;
      setIsMicEnabled(options.initialMicEnabled);
    }
  }, [status, options?.initialMicEnabled]);

  useEffect(() => {
    if (prevSessionIdRef.current === sessionId) return;
    prevSessionIdRef.current = sessionId;
    announcedParticipantsRef.current.clear();
    setStatus('in_waiting_room');
    setIsAdmitted(false);
    setError(null);
    setIsRecording(false);
    setRecordingDurationSeconds(0);
    isCameraEnabledRef.current = options?.initialCameraEnabled ?? true;
    isMicEnabledRef.current = options?.initialMicEnabled ?? true;
    isScreenSharingRef.current = false;
    setIsCameraEnabled(options?.initialCameraEnabled ?? true);
    setIsMicEnabled(options?.initialMicEnabled ?? true);
    setIsScreenSharing(false);
  }, [sessionId]);

  const [participants, setParticipants] = useState<CallParticipant[]>([
    {
      identity: options?.participantIdentity ?? 'staff-current',
      name: options?.participantName ?? (options?.isDoctor === false ? 'Participant' : 'Dr. Clinician'),
      role:
        options?.participantRole ??
        ((options?.isDoctor ?? true)
          ? 'Clinician'
          : (options?.participantIdentity ?? '').toLowerCase().startsWith('guest')
            ? 'Guest'
            : 'Patient'),
      isDoctor: options?.isDoctor ?? true,
      isCameraEnabled: options?.initialCameraEnabled ?? true,
      isMicEnabled: options?.initialMicEnabled ?? true,
      isCameraActive: options?.initialCameraEnabled ?? true,
      isMicActive: options?.initialMicEnabled ?? true,
      isSpeaking: false,
      isScreenSharing: false,
      status: 'In call',
      joinedAt: new Date(),
      isLocal: true
    }
  ]);

  // Recording duration timer
  useEffect(() => {
    if (!isRecording) {
      setRecordingDurationSeconds(0);
      return;
    }
    const timer = setInterval(() => {
      setRecordingDurationSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

  // Segment recorder lifecycle (uses optionsRef so inline onSegmentUploaded callbacks never restart SegmentRecorder on re-render)
  useEffect(() => {
    const adapter = options?.mediaAdapter;
    if (isRecording) {
      const stream = adapter?.getRecordingStream();
      if (stream || optionsRef.current?.onSegmentUploaded) {
        if (!uploadBufferRef.current) {
          uploadBufferRef.current = new RecordingUploadBuffer({
            uploadSegment: async (seg) => {
              const uploader = optionsRef.current?.onSegmentUploaded;
              if (uploader) {
                await uploader({
                  segmentIndex: seg.segmentIndex,
                  durationMs: seg.durationMs,
                  bytes: seg.bytes
                });
              }
            }
          });
        }

        const recorder = new SegmentRecorder({
          timesliceMs: 10000,
          startSegmentIndex: nextSegmentIndexRef.current,
          onSegmentReady: async (segment) => {
            nextSegmentIndexRef.current = Math.max(
              nextSegmentIndexRef.current,
              segment.segmentIndex + 1
            );
            const activeRecId = recordingSessionIdRef.current;
            if (activeRecId && uploadBufferRef.current) {
              await uploadBufferRef.current.enqueue({
                sessionId: activeRecId,
                segmentIndex: segment.segmentIndex,
                durationMs: segment.durationMs,
                bytes: segment.data
              });
              return;
            }
            const uploader = optionsRef.current?.onSegmentUploaded;
            if (uploader) {
              await uploader({
                segmentIndex: segment.segmentIndex,
                durationMs: segment.durationMs,
                bytes: segment.data
              });
            }
          }
        });
        segmentRecorderRef.current = recorder;
        if (stream) {
          recorder.start(stream);
        }
      }
    } else {
      if (segmentRecorderRef.current) {
        segmentRecorderRef.current.stop().catch(() => {});
        segmentRecorderRef.current = null;
      }
      adapter?.releaseRecordingStream?.();
    }
    return () => {
      if (segmentRecorderRef.current) {
        segmentRecorderRef.current.stop().catch(() => {});
        segmentRecorderRef.current = null;
      }
      adapter?.releaseRecordingStream?.();
    };
  }, [isRecording, options?.mediaAdapter]);

  useEffect(() => {
    return () => {
      uploadBufferRef.current?.dispose();
      uploadBufferRef.current = null;
    };
  }, []);

  // Wire up MediaAdapter tracks & remote participants if provided
  useEffect(() => {
    const adapter = options?.mediaAdapter;
    if (!adapter) return;

    const resolveRemoteRole = (
      identity: string
    ): 'Clinician' | 'Patient' | 'Staff' | 'Guest' | undefined => {
      const lower = (identity || '').toLowerCase();
      if (
        lower.startsWith('staff:') ||
        lower.startsWith('staff-') ||
        lower.startsWith('clinician:') ||
        lower.startsWith('clinician-')
      ) {
        return 'Clinician';
      }
      if (lower.startsWith('guest:') || lower.startsWith('guest-')) {
        return 'Guest';
      }
      if (lower.startsWith('patient:') || lower.startsWith('patient-')) {
        return 'Patient';
      }
      return undefined;
    };

    const presenceTimers = new Set<ReturnType<typeof setTimeout>>();

    const broadcastLocalPresence = (withRetry = false) => {
      const opts = optionsRef.current;
      if (!opts?.announcePresence || !adapter.sendDataMessage || !adapter.isConnected?.()) {
        return;
      }
      const displayName = opts.participantName?.trim();
      if (!displayName) return;
      const localIdentity = opts.participantIdentity ?? 'staff-current';
      const localIsDoctor = opts.isDoctor ?? true;
      const localIdLower = localIdentity.toLowerCase();
      const localIsGuest = localIdLower.startsWith('guest:') || localIdLower.startsWith('guest-');
      const role: 'Clinician' | 'Patient' | 'Staff' | 'Guest' =
        opts.participantRole ?? (localIsDoctor ? 'Clinician' : localIsGuest ? 'Guest' : 'Patient');

      const sendOnce = () => {
        if (!adapter.isConnected?.() || !adapter.sendDataMessage) return;
        void adapter
          .sendDataMessage(
            JSON.stringify({
              type: 'presence',
              identity: localIdentity,
              displayName,
              role,
              isVideoMirrored: Boolean(opts.isVideoMirrored),
              isRecording: isRecordingRef.current,
              recordingStartedAtUtc: recordingStartedAtUtcRef.current
            })
          )
          .catch(() => {});
      };

      sendOnce();
      if (withRetry) {
        const timer = setTimeout(() => {
          presenceTimers.delete(timer);
          sendOnce();
        }, 500);
        presenceTimers.add(timer);
      }
    };

    const syncParticipants = () => {
      const opts = optionsRef.current;
      const fallbackRemoteName =
        opts?.remoteParticipantDisplayName ?? options?.remoteParticipantDisplayName;
      const localIdentity = opts?.participantIdentity ?? 'staff-current';
      const localIsDoctor = opts?.isDoctor ?? true;
      const localIdLower = localIdentity.toLowerCase();
      const localIsGuest = localIdLower.startsWith('guest:') || localIdLower.startsWith('guest-');
      const localRole: 'Clinician' | 'Patient' | 'Staff' | 'Guest' =
        opts?.participantRole ?? (localIsDoctor ? 'Clinician' : localIsGuest ? 'Guest' : 'Patient');
      const localIsPatient = localRole === 'Patient';
      const localSelfName =
        opts?.participantName ?? (localIsDoctor === false ? 'Participant' : 'Dr. Clinician');
      const normalizedSelfName = localSelfName.trim().toLowerCase();

      const allRemoteSnapshots = adapter.getRemoteParticipants?.() || [];
      const rawRemotes = allRemoteSnapshots.filter((rp) => rp.identity !== localIdentity);

      const hasRemotePatient = rawRemotes.some((rp) => {
        const lower = (rp.identity || '').toLowerCase();
        return lower.startsWith('patient:') || lower.startsWith('patient-');
      });

      const clinicianBase =
        opts?.clinicianDisplayName ||
        (!localIsDoctor ? fallbackRemoteName : undefined) ||
        'Clinician';
      const patientBase =
        opts?.patientDisplayName ||
        (localIsDoctor ? fallbackRemoteName : undefined) ||
        'Patient';

      // First pass: resolve each remote's authentic name (LiveKit metadata -> E2EE presence -> prefix fallback)
      const resolvedBases = rawRemotes.map((rp) => {
        const announced = announcedParticipantsRef.current.get(rp.identity);
        const role = announced?.role ?? resolveRemoteRole(rp.identity);
        let baseName = rp.name?.trim();
        let isExplicitName = Boolean(baseName && baseName !== 'Participant');
        if (!isExplicitName) {
          if (announced?.name) {
            baseName = announced.name;
            isExplicitName = true;
          } else if (role === 'Clinician' || role === 'Staff') {
            baseName = clinicianBase;
          } else if (role === 'Guest') {
            baseName =
              hasRemotePatient || localIsPatient
                ? `${patientBase} (Guest)`
                : patientBase;
          } else if (role === 'Patient') {
            baseName = localIsGuest ? `${patientBase} (Patient App)` : patientBase;
          } else {
            baseName = fallbackRemoteName || 'Participant';
          }
        }
        return { rp, role, baseName: baseName!, isExplicitName };
      });

      // Count name collisions across the entire room (including local self) so multi-role participants
      // sharing the same real person's name (e.g. Wave Ambray as Staff + Patient + Guest) stay distinct
      // and never collide with CallStage's self-name deduplication guard.
      const roomNameCounts = new Map<string, number>();
      if (normalizedSelfName) {
        roomNameCounts.set(normalizedSelfName, 1);
      }
      for (const item of resolvedBases) {
        const norm = item.baseName.trim().toLowerCase();
        roomNameCounts.set(norm, (roomNameCounts.get(norm) ?? 0) + 1);
      }

      const usedNameCounts = new Map<string, number>();
      const remotes: CallParticipant[] = resolvedBases.map(({ rp, role, baseName }) => {
        const norm = baseName.trim().toLowerCase();
        const collidesWithSelfOrPeer =
          (Boolean(normalizedSelfName) && norm === normalizedSelfName) ||
          (roomNameCounts.get(norm) ?? 0) > 1;

        let displayName = baseName;
        if (
          collidesWithSelfOrPeer &&
          role &&
          !norm.endsWith(`(${role.toLowerCase()})`)
        ) {
          displayName = `${baseName} (${role})`;
        }

        const count = (usedNameCounts.get(displayName) ?? 0) + 1;
        usedNameCounts.set(displayName, count);
        const uniqueDisplayName = count > 1 ? `${displayName} (${count})` : displayName;

        const isVideoEnabled = Boolean(rp.isVideoEnabled);
        const isAudioEnabled = Boolean(rp.isAudioEnabled);

        const announced = announcedParticipantsRef.current.get(rp.identity);
        return {
          identity: rp.identity,
          name: uniqueDisplayName,
          role,
          isDoctor: role === 'Clinician',
          isCameraEnabled: isVideoEnabled,
          isMicEnabled: isAudioEnabled,
          isCameraActive: isVideoEnabled,
          isMicActive: isAudioEnabled,
          isSpeaking: Boolean(rp.isSpeaking),
          audioLevel: rp.audioLevel,
          isScreenSharing: Boolean(rp.isScreenSharing),
          isVideoMirrored: Boolean(announced?.isVideoMirrored),
          isRecording: Boolean(announced?.isRecording),
          recordingStartedAtUtc: announced?.recordingStartedAtUtc ?? null,
          videoTrack: rp.videoTrack ?? null,
          audioTrack: rp.audioTrack ?? null,
          screenShareTrack: rp.screenShareTrack ?? null,
          status: 'In call',
          joinedAt: rp.joinedAt || new Date(),
          isLocal: false
        };
      });

      const localSpeaking = Boolean(adapter.isLocalSpeaking?.());
      setParticipants((prev) => {
        const localSelf: CallParticipant = {
          identity: localIdentity,
          name: localSelfName,
          role: localRole,
          isDoctor: localIsDoctor,
          isCameraEnabled: isCameraEnabledRef.current,
          isMicEnabled: isMicEnabledRef.current,
          isCameraActive: isCameraEnabledRef.current,
          isMicActive: isMicEnabledRef.current,
          isSpeaking: localSpeaking,
          isScreenSharing: isScreenSharingRef.current,
          isVideoMirrored: Boolean(opts?.isVideoMirrored),
          isRecording: isRecordingRef.current,
          recordingStartedAtUtc: recordingStartedAtUtcRef.current,
          status: 'In call',
          joinedAt: prev[0]?.joinedAt || new Date(),
          isLocal: true
        };
        return [localSelf, ...remotes];
      });
    };

    const unsubJoined = adapter.on('participantJoined', (...args: unknown[]) => {
      broadcastLocalPresence(true);
      const remotes = adapter.getRemoteParticipants?.() || [];
      if (remotes.length > 0) {
        syncParticipants();
        return;
      }
      const p = args[0] as {
        identity?: string;
        name?: string;
        isVideoEnabled?: boolean;
        isAudioEnabled?: boolean;
        isScreenSharing?: boolean;
        isSpeaking?: boolean;
        joinedAt?: Date;
      };
      if (!p || !p.identity) return;
      const opts = optionsRef.current;
      const announced = announcedParticipantsRef.current.get(p.identity);
      const role = announced?.role ?? resolveRemoteRole(p.identity);
      const isVideoEnabled = p.isVideoEnabled ?? true;
      const isAudioEnabled = p.isAudioEnabled ?? true;
      setParticipants((prev) => {
        if (prev.some((existing) => existing.identity === p.identity)) return prev;
        return [
          ...prev,
          {
            identity: p.identity!,
            name: p.name || announced?.name || opts?.remoteParticipantDisplayName || 'Participant',
            role,
            isDoctor: role === 'Clinician',
            isCameraEnabled: isVideoEnabled,
            isMicEnabled: isAudioEnabled,
            isCameraActive: isVideoEnabled,
            isMicActive: isAudioEnabled,
            isSpeaking: Boolean(p.isSpeaking),
            isScreenSharing: p.isScreenSharing ?? false,
            isVideoMirrored: Boolean(announced?.isVideoMirrored),
            isRecording: Boolean(announced?.isRecording),
            recordingStartedAtUtc: announced?.recordingStartedAtUtc ?? null,
            status: 'In call',
            joinedAt: p.joinedAt || new Date(),
            isLocal: false
          }
        ];
      });
    });

    const unsubLeft = adapter.on('participantLeft', (...args: unknown[]) => {
      const identity = args[0] as string;
      if (identity) {
        announcedParticipantsRef.current.delete(identity);
      }
      if ((adapter.getRemoteParticipants?.() || []).length > 0) {
        syncParticipants();
        return;
      }
      if (!identity) return;
      setParticipants((prev) => prev.filter((p) => p.identity !== identity));
    });

    const unsubTrack = adapter.on('localTrackChanged', (...args: unknown[]) => {
      const kind = args[0] as string;
      const enabled = Boolean(args[1]);
      if (kind === 'audio') {
        isMicEnabledRef.current = enabled;
        setIsMicEnabled((prev) => (prev === enabled ? prev : enabled));
      }
      if (kind === 'video') {
        isCameraEnabledRef.current = enabled;
        setIsCameraEnabled((prev) => (prev === enabled ? prev : enabled));
      }
      if (kind === 'screen') {
        isScreenSharingRef.current = enabled;
        setIsScreenSharing((prev) => (prev === enabled ? prev : enabled));
      }
      syncParticipants();
    });

    const unsubData = adapter.on('dataMessageReceived', (...args: unknown[]) => {
      const rawPayload = args[0];
      const senderIdentity = typeof args[1] === 'string' ? args[1].trim() : '';
      if (typeof rawPayload !== 'string') return;
      try {
        const parsed = JSON.parse(rawPayload) as {
          type?: string;
          identity?: string;
          displayName?: string;
          role?: string;
          isVideoMirrored?: boolean;
          isRecording?: boolean;
          recordingStartedAtUtc?: string | null;
        };
        if (parsed?.type === 'presence' && typeof parsed.displayName === 'string') {
          const cleanName = parsed.displayName.trim();
          const key = senderIdentity || (typeof parsed.identity === 'string' ? parsed.identity.trim() : '');
          if (!cleanName || !key) return;
          const validRole =
            parsed.role === 'Clinician' ||
            parsed.role === 'Patient' ||
            parsed.role === 'Staff' ||
            parsed.role === 'Guest'
              ? parsed.role
              : undefined;
          const existing = announcedParticipantsRef.current.get(key);
          const nextMirrored =
            typeof parsed.isVideoMirrored === 'boolean'
              ? parsed.isVideoMirrored
              : existing?.isVideoMirrored;
          const nextRecording =
            typeof parsed.isRecording === 'boolean'
              ? parsed.isRecording
              : existing?.isRecording;
          const nextRecordingStartedAt = nextRecording
            ? (typeof parsed.recordingStartedAtUtc === 'string' && parsed.recordingStartedAtUtc.trim()
                ? parsed.recordingStartedAtUtc
                : existing?.recordingStartedAtUtc ?? new Date().toISOString())
            : null;
          if (
            existing?.name === cleanName &&
            existing?.role === validRole &&
            existing?.isVideoMirrored === nextMirrored &&
            existing?.isRecording === nextRecording &&
            existing?.recordingStartedAtUtc === nextRecordingStartedAt
          ) {
            return;
          }
          announcedParticipantsRef.current.set(key, {
            name: cleanName,
            role: validRole,
            isVideoMirrored: nextMirrored,
            isRecording: nextRecording,
            recordingStartedAtUtc: nextRecordingStartedAt
          });
          syncParticipants();
        } else if (parsed?.type === 'recording_started' || parsed?.type === 'recording_stopped') {
          const key = senderIdentity || (typeof parsed.identity === 'string' ? parsed.identity.trim() : '');
          if (!key) return;
          const existing = announcedParticipantsRef.current.get(key);
          const nextRecording = parsed.type === 'recording_started';
          const nextRecordingStartedAt = nextRecording
            ? (typeof parsed.recordingStartedAtUtc === 'string' && parsed.recordingStartedAtUtc.trim()
                ? parsed.recordingStartedAtUtc
                : existing?.recordingStartedAtUtc ?? new Date().toISOString())
            : null;
          announcedParticipantsRef.current.set(key, {
            name: existing?.name || '',
            role: existing?.role,
            isVideoMirrored: existing?.isVideoMirrored,
            isRecording: nextRecording,
            recordingStartedAtUtc: nextRecordingStartedAt
          });
          syncParticipants();
        }
      } catch {
        // Ignore non-JSON data channel packets
      }
    });

    const unsubConn = adapter.on('connected', () => {
      syncParticipants();
      broadcastLocalPresence(true);
    });
    const unsubSub = adapter.on('trackSubscribed', syncParticipants);
    const unsubUnsub = adapter.on('trackUnsubscribed', syncParticipants);
    const unsubSpeakers = adapter.on('activeSpeakersChanged', syncParticipants);

    if (adapter.isConnected?.() || (adapter.getRemoteParticipants?.() || []).length > 0) {
      syncParticipants();
      broadcastLocalPresence(isRecordingRef.current);
    }

    return () => {
      for (const timer of presenceTimers) {
        clearTimeout(timer);
      }
      presenceTimers.clear();
      unsubJoined();
      unsubLeft();
      unsubTrack();
      unsubData();
      unsubConn();
      unsubSub();
      unsubUnsub();
      unsubSpeakers();
    };
  }, [
    options?.mediaAdapter,
    options?.participantIdentity,
    options?.participantName,
    options?.participantRole,
    options?.announcePresence,
    options?.isVideoMirrored,
    options?.isDoctor,
    isRecording
  ]);

  // SignalR CommsContext event subscriptions (only when mounted inside <CommsProvider>)
  useEffect(() => {
    if (!commsContext?.client?.events) return;
    const events = commsContext.client.events;

    const matchesCall = (id?: string | null) => {
      if (!id) return true;
      return id === sessionId || sessionId.includes(id) || id.includes(sessionId);
    };

    const handleCallState = (payload: CallStateChangedPayload) => {
      if (!matchesCall(payload.callId)) return;
      if (payload.status) {
        const lower = payload.status.toLowerCase();
        if (lower === 'connected' || lower === 'active') {
          setIsAdmitted(true);
          setStatus('connected');
        } else if (lower === 'admitted') {
          setIsAdmitted(true);
          setStatus('admitted');
        } else if (lower === 'ended' || lower === 'completed') {
          setStatus('ended');
          setIsRecording(false);
        } else if (lower === 'denied') {
          setStatus('denied');
        }
      }
    };

    const handlePaymentCleared = (payload: CallPaymentClearedPayload) => {
      if (!matchesCall(payload.callId)) return;
      setPaymentState((prev) => ({
        ...prev,
        status: payload.isEmergencyOverride ? 'Overridden' : 'Paid',
        canAdmit: true,
        isEmergencyOverride: payload.isEmergencyOverride ?? prev.isEmergencyOverride,
        overrideReason: payload.overrideReason ?? prev.overrideReason
      }));
    };

    const handleConsentLogged = (payload: RecordingConsentLoggedPayload) => {
      if (!matchesCall(payload.callId)) return;
      const decision = payload.decision?.toLowerCase();
      if (decision === 'approved') {
        setConsentState((prev) => ({
          ...prev,
          status: 'approved',
          decidedAt: new Date(payload.loggedAtUtc || Date.now())
        }));
        setIsRecording(true);
      } else if (decision === 'declined') {
        setConsentState((prev) => ({
          ...prev,
          status: 'declined',
          decidedAt: new Date(payload.loggedAtUtc || Date.now())
        }));
        setIsRecording(false);
      } else if (decision === 'revoked') {
        setConsentState((prev) => ({
          ...prev,
          status: 'revoked',
          decidedAt: new Date(payload.loggedAtUtc || Date.now())
        }));
        setIsRecording(false);
      }
    };

    const unsubState = events.on('callStateChanged', handleCallState);
    const unsubPayment = events.on('callPaymentCleared', handlePaymentCleared);
    const unsubConsent = events.on('recordingConsentLogged', handleConsentLogged);

    return () => {
      unsubState();
      unsubPayment();
      unsubConsent();
    };
  }, [commsContext, sessionId]);

  const toggleCamera = useCallback(async (): Promise<void> => {
    const next = !isCameraEnabledRef.current;
    isCameraEnabledRef.current = next;
    setIsCameraEnabled(next);
    if (options?.mediaAdapter) {
      await options.mediaAdapter.setCameraEnabled(next).catch(() => {});
    }
  }, [options?.mediaAdapter]);

  const toggleMic = useCallback(async (): Promise<void> => {
    const next = !isMicEnabledRef.current;
    isMicEnabledRef.current = next;
    setIsMicEnabled(next);
    if (options?.mediaAdapter) {
      await options.mediaAdapter.setMicrophoneEnabled(next).catch(() => {});
    }
  }, [options?.mediaAdapter]);

  const toggleScreenShare = useCallback(async (): Promise<void> => {
    const next = !isScreenSharingRef.current;
    if (options?.mediaAdapter) {
      try {
        await options.mediaAdapter.setScreenShareEnabled(next);
        const active =
          next && typeof options.mediaAdapter.getLocalScreenShareTrack === 'function'
            ? Boolean(options.mediaAdapter.getLocalScreenShareTrack())
            : next;
        isScreenSharingRef.current = active;
        setIsScreenSharing(active);
      } catch (err) {
        isScreenSharingRef.current = false;
        setIsScreenSharing(false);
        throw err;
      }
      return;
    }
    isScreenSharingRef.current = next;
    setIsScreenSharing(next);
  }, [options?.mediaAdapter]);

  const switchCamera = useCallback(async (): Promise<void> => {
    if (options?.mediaAdapter) {
      await options.mediaAdapter.switchCamera();
    }
  }, [options?.mediaAdapter]);

  const updatePaymentPolicy = useCallback(
    async (policy: TeleconsultPaymentPolicy): Promise<void> => {
      if (options?.onUpdatePaymentPolicy) {
        await options.onUpdatePaymentPolicy(policy);
      }
      setPaymentState((prev) => {
        const canAdmit =
          policy === 'Exempt' ||
          policy === 'Postpaid' ||
          prev.status === 'Paid' ||
          prev.status === 'Overridden';
        const nextStatus =
          policy === 'Exempt'
            ? 'Exempt'
            : prev.status === 'Exempt'
            ? 'Unpaid'
            : prev.status;
        return {
          ...prev,
          policy,
          status: nextStatus,
          canAdmit
        };
      });
    },
    [options?.onUpdatePaymentPolicy]
  );

  const connectMediaIfConfigured = useCallback(
    async (
      joinRes?: {
        liveKitToken?: string;
        roomName?: string;
        wsUrl?: string;
        participantIdentity?: string;
      } | void
    ): Promise<void> => {
      const adapter = options?.mediaAdapter;
      if (!adapter || adapter.isConnected()) return;

      const resolvedRoomName =
        (joinRes && typeof joinRes === 'object' && joinRes.roomName) ||
        options?.roomName ||
        (sessionId.startsWith('call-') ? sessionId : `call-${sessionId}`);
      const resolvedIdentity =
        (joinRes && typeof joinRes === 'object' && joinRes.participantIdentity) ||
        options?.participantIdentity;

      await adapter.connect({
        url: joinRes && typeof joinRes === 'object' ? joinRes.wsUrl ?? '' : '',
        token: joinRes && typeof joinRes === 'object' ? joinRes.liveKitToken ?? '' : '',
        roomName: resolvedRoomName,
        participantIdentity: resolvedIdentity,
        audioEnabled: isMicEnabledRef.current,
        videoEnabled: isCameraEnabledRef.current
      });
    },
    [
      options?.mediaAdapter,
      options?.roomName,
      options?.participantIdentity,
      sessionId
    ]
  );

  const admitPatient = useCallback(
    async (emergencyOverride?: EmergencyOverrideInput): Promise<void> => {
      // Guard against DOM/React Native SyntheticEvent mistakenly forwarded by click handlers
      const validOverride: EmergencyOverrideInput | undefined =
        emergencyOverride &&
        typeof emergencyOverride === 'object' &&
        !('nativeEvent' in emergencyOverride) &&
        !('currentTarget' in emergencyOverride) &&
        !('target' in emergencyOverride) &&
        'reasonNote' in emergencyOverride
          ? emergencyOverride
          : undefined;

      if (!paymentState.canAdmit && !validOverride) {
        throw new Error('Cannot admit patient: Prepaid consultation is unpaid.');
      }

      if (validOverride) {
        if (!validOverride.reasonNote || validOverride.reasonNote.trim().length < 5) {
          throw new Error('Override reason note must be at least 5 characters.');
        }
        setPaymentState((prev) => ({
          ...prev,
          status: 'Overridden',
          canAdmit: true,
          isEmergencyOverride: true,
          overrideReason: validOverride.reasonNote
        }));
      }

      if (options?.onAdmitPatient) {
        await options.onAdmitPatient(validOverride);
      }

      const joinRes = options?.onJoinCall ? await options.onJoinCall() : undefined;
      await connectMediaIfConfigured(joinRes);

      setIsAdmitted(true);
      setStatus('connected');
    },
    [
      paymentState.canAdmit,
      options?.onAdmitPatient,
      options?.onJoinCall,
      connectMediaIfConfigured
    ]
  );

  const joinCall = useCallback(async (): Promise<void> => {
    const joinRes = options?.onJoinCall ? await options.onJoinCall() : undefined;
    await connectMediaIfConfigured(joinRes);
    setIsAdmitted(true);
    setStatus('connected');
  }, [options?.onJoinCall, connectMediaIfConfigured]);

  const requestRecordingConsent = useCallback(async (): Promise<void> => {
    const res = options?.onRequestRecordingConsent
      ? await options.onRequestRecordingConsent()
      : undefined;
    const sessionIdFromRes =
      typeof res === 'string'
        ? res
        : res && typeof res === 'object'
        ? res.recordingSessionId ?? null
        : null;
    const nextStatus =
      res && typeof res === 'object' && res.status ? res.status : 'requested';
    const initialSegmentIndex =
      res && typeof res === 'object' && typeof res.initialSegmentIndex === 'number'
        ? Math.max(0, res.initialSegmentIndex)
        : undefined;

    if (sessionIdFromRes) {
      if (recordingSessionIdRef.current && recordingSessionIdRef.current !== sessionIdFromRes) {
        nextSegmentIndexRef.current = initialSegmentIndex ?? 0;
      } else if (initialSegmentIndex !== undefined) {
        nextSegmentIndexRef.current = initialSegmentIndex;
      }
      recordingSessionIdRef.current = sessionIdFromRes;
    } else if (initialSegmentIndex !== undefined) {
      nextSegmentIndexRef.current = initialSegmentIndex;
    }

    setConsentState((prev) => ({
      ...prev,
      recordingSessionId: sessionIdFromRes ?? prev.recordingSessionId,
      status: nextStatus,
      requestedAt: new Date()
    }));
    if (nextStatus === 'approved') {
      setIsRecording(true);
    }
  }, [options?.onRequestRecordingConsent]);

  const respondToRecordingConsent = useCallback(
    async (approved: boolean, reason?: string): Promise<void> => {
      if (options?.onRespondRecordingConsent) {
        await options.onRespondRecordingConsent(approved, reason);
      }
      setConsentState((prev) => ({
        ...prev,
        status: approved ? 'approved' : 'declined',
        decidedAt: new Date(),
        rejectionReason: reason
      }));
      if (approved) {
        setIsRecording(true);
      } else {
        setIsRecording(false);
      }
    },
    [options?.onRespondRecordingConsent]
  );

  const cancelRecordingConsent = useCallback(
    async (reason?: string): Promise<void> => {
      if (options?.onCancelRecordingConsent) {
        await options.onCancelRecordingConsent(reason);
      }
      recordingSessionIdRef.current = null;
      setConsentState((prev) => ({
        ...prev,
        recordingSessionId: null,
        status: 'none',
        requestedAt: null,
        decidedAt: null,
        rejectionReason: undefined
      }));
      setIsRecording(false);
    },
    [options?.onCancelRecordingConsent]
  );

  const finalizeActiveRecording = useCallback(async (): Promise<void> => {
    if (segmentRecorderRef.current?.isRecording()) {
      try {
        await segmentRecorderRef.current.stop();
      } catch {
        // Best-effort segment flush before finalization
      }
      segmentRecorderRef.current = null;
    }
    if (uploadBufferRef.current) {
      try {
        await uploadBufferRef.current.waitUntilDrained(15000);
      } catch {
        // Best-effort offline buffer drain before finalization
      }
    }
    optionsRef.current?.mediaAdapter?.releaseRecordingStream?.();
    const activeSessionId = recordingSessionIdRef.current ?? consentState.recordingSessionId;
    if (activeSessionId && options?.onFinalizeRecording) {
      try {
        await options.onFinalizeRecording(activeSessionId);
      } catch {
        // Best-effort recording session finalization
      }
    }
  }, [consentState.recordingSessionId, options?.onFinalizeRecording]);

  const revokeRecordingConsent = useCallback(
    async (reason?: string): Promise<void> => {
      await finalizeActiveRecording();
      if (options?.onRevokeRecordingConsent) {
        await options.onRevokeRecordingConsent(reason);
      }
      setConsentState((prev) => ({
        ...prev,
        status: 'revoked',
        decidedAt: new Date(),
        rejectionReason: reason
      }));
      setIsRecording(false);
    },
    [finalizeActiveRecording, options?.onRevokeRecordingConsent]
  );

  const leaveCall = useCallback(async (): Promise<void> => {
    setStatus('ended');
  }, []);

  const endCall = useCallback(async (): Promise<void> => {
    if (isRecording) {
      await finalizeActiveRecording();
      if (options?.onRevokeRecordingConsent) {
        try {
          await options.onRevokeRecordingConsent('Call ended');
        } catch {}
      }
    }
    if (options?.mediaAdapter) {
      try {
        await options.mediaAdapter.disconnect();
      } catch {}
    }
    if (options?.onEndCall) {
      await options.onEndCall();
    }
    setStatus('ended');
    setIsRecording(false);
  }, [
    isRecording,
    finalizeActiveRecording,
    options?.mediaAdapter,
    options?.onEndCall,
    options?.onRevokeRecordingConsent
  ]);

  const remoteRecordingParticipant = participants.find((p) => !p.isLocal && p.isRecording);
  const isRemoteRecording = Boolean(remoteRecordingParticipant);
  const remoteRecordingStartedAtUtc = remoteRecordingParticipant?.recordingStartedAtUtc ?? null;

  return {
    callId: sessionId,
    roomName: options?.roomName ?? `call-${sessionId}`,
    status,
    isWaitingRoom: !isAdmitted,
    isAdmitted,
    isDoctor,
    paymentState,
    consentState,
    isE2eeEnabled: true,
    mediaTracks: {
      isCameraEnabled,
      isMicEnabled,
      isScreenSharing,
      toggleCamera,
      toggleMic,
      toggleScreenShare,
      switchCamera,
      selectedCameraId: null,
      selectedMicId: null
    },
    participants,
    recordingState: {
      isRecording,
      isRemoteRecording,
      remoteRecordingStartedAtUtc,
      recordingSessionId: consentState.recordingSessionId,
      consentStatus: consentState.status,
      requestRecordingConsent,
      respondToRecordingConsent,
      cancelRecordingConsent,
      revokeRecordingConsent,
      recordingDurationSeconds
    },
    updatePaymentPolicy,
    admitPatient,
    joinCall,
    leaveCall,
    endCall,
    mediaAdapter: options?.mediaAdapter,
    error
  };
}
