import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lightColors } from '@clinicez/design-tokens';
import { WebCallStageProps } from './types';
import { OverlayTooltip } from './OverlayTooltip';
import { resolveWebTheme } from './shadows';
import {
  MicIcon,
  MicOffIcon,
  VideoIcon,
  VideoOffIcon,
  ScreenShareIcon,
  UsersIcon,
  MessageSquareIcon,
  CircleDotIcon,
  PhoneOffIcon,
  DockIcon,
  PipIcon,
  PortraitIcon,
  LandscapeIcon,
  FlipHorizontalIcon,
  CopyIcon,
  CheckIcon,
  CloseIcon,
  MoreHorizontalIcon
} from './icons';

function formatDuration(totalSeconds: number = 0): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Resolves top clearance classes for stage banners and the self-preview PiP so overlaid headers never collide with them. */
function resolveTopStageOffsets(
  hasHeaderOverlay: boolean,
  isScreenSharing: boolean
): { bannerTopClass: string; pipTopClass: string } {
  if (hasHeaderOverlay) {
    const pipTop = isScreenSharing
      ? 'top-36 sm:top-32'
      : 'top-20 sm:top-20';
    return {
      bannerTopClass: 'top-20 mt-[env(safe-area-inset-top)] sm:top-20',
      pipTopClass: `mt-[env(safe-area-inset-top)] ${pipTop}`,
    };
  }
  const pipTop = isScreenSharing
    ? 'top-16 sm:top-16'
    : 'top-3 sm:top-4';
  return {
    bannerTopClass: 'top-3 sm:top-4',
    pipTopClass: pipTop,
  };
}

export const CallStage: React.FC<WebCallStageProps> = ({
  callId,
  roomName,
  userRole = 'Clinician',
  participantName,
  selfName = 'You',
  isMicEnabled,
  isCameraEnabled,
  isScreenSharing = false,
  isLocalSpeaking = false,
  onToggleMic,
  onToggleCamera,
  onToggleScreenShare,
  isScreenShareSupported = true,
  isRecording = false,
  recordingDurationSeconds = 0,
  onStartRecording,
  canStartRecording = true,
  recordingConsentStatus = 'none',
  onApproveConsentPreview,
  onCancelRecordingRequest,
  onStopRecording,
  canStopRecording = true,
  isChatOpen = false,
  unreadChatCount = 0,
  onToggleChat,
  renderChatDrawer,
  renderParticipantsDrawer,
  renderWorkstationAction,
  renderCustomVideoSurface,
  renderIcon,
  renderParticipantsIcon,
  renderOrientationIcon,
  renderMirrorIcon,
  isParticipantsOpen = false,
  onToggleParticipants,
  patientPin,
  onCopyPatientPin,
  soloWarningThresholdMs = 300_000,
  soloAutoLeaveGraceMs = 120_000,
  onSoloLeave,
  participants,
  hasRemoteParticipant,
  hideHeader = false,
  callDurationSeconds,
  showCallDuration = true,
  headerOverlay,
  remoteStatusLabel,
  onEndCall,
  isE2eeActive = true,
  networkQuality = 'good',
  isLoading = false,
  error = null,
  className = '',
  videoOrientation = 'portrait',
  onToggleOrientation,
  isVideoMirrored = false,
  onToggleMirror,
  patientLink,
  onSharePatientLink,
  onDockCall,
  onTogglePip,
  isPipSupported = true,
  isPipActive = false,
  onMessagePatient: _onMessagePatient,
  isRecordDisabled = false,
  recordButtonTooltip,
  groupSecondaryControls = false,
  colors,
  shadows
}) => {
  const webTheme = useMemo(() => resolveWebTheme(colors, shadows), [colors, shadows]);
  const webShadows = webTheme.shadows;
  const webColors = webTheme.colors;
  const participantInitials = useMemo(() => {
    if (!participantName) return '??';
    const honorifics = /^(dr|dra|prof|atty|mr|mrs|ms|mx)\.?$/i;
    const rawParts = participantName.trim().split(/\s+/).filter(Boolean);
    const parts = rawParts.filter((part) => !honorifics.test(part));
    const effective = parts.length > 0 ? parts : rawParts;
    if (effective.length === 0) return '??';
    if (effective.length === 1) return effective[0].slice(0, 2).toUpperCase();
    return (effective[0][0] + effective[effective.length - 1][0]).toUpperCase();
  }, [participantName]);

  const remoteVideoSurface = renderCustomVideoSurface ? renderCustomVideoSurface('remote') : null;
  const localVideoSurface = renderCustomVideoSurface ? renderCustomVideoSurface('local') : null;
  const canToggleScreenShare = Boolean(
    onToggleScreenShare && (isScreenShareSupported !== false || isScreenSharing)
  );
  const showLocalPip =
    (isCameraEnabled || isScreenSharing) &&
    (!renderCustomVideoSurface || localVideoSurface !== null);

  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedPin, setCopiedPin] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const [showSoloWarning, setShowSoloWarning] = useState(false);
  const [soloCountdown, setSoloCountdown] = useState(Math.round(soloAutoLeaveGraceMs / 1000));
  const [soloDismissedCount, setSoloDismissedCount] = useState(0);
  const [internalCallSeconds, setInternalCallSeconds] = useState(0);
  const [isRecCollapsed, setIsRecCollapsed] = useState(false);
  const [isRecHovered, setIsRecHovered] = useState(false);
  const recLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Draggable local self-preview PiP state (stage-relative left/top; null = default top-right anchor)
  const stageCanvasRef = useRef<HTMLElement | null>(null);
  const localPipRef = useRef<HTMLDivElement | null>(null);
  const pipPositionRef = useRef<{ left: number; top: number } | null>(null);
  const pipLastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const pipDragCleanupRef = useRef<(() => void) | null>(null);
  const [pipPosition, setPipPosition] = useState<{ left: number; top: number } | null>(null);
  const [isDraggingPip, setIsDraggingPip] = useState(false);

  const clampPipPosition = useCallback((rawLeft: number, rawTop: number): { left: number; top: number } => {
    const stageEl = stageCanvasRef.current;
    const pipEl = localPipRef.current;
    if (!stageEl || !pipEl || typeof stageEl.getBoundingClientRect !== 'function') {
      return { left: Math.round(rawLeft), top: Math.round(rawTop) };
    }
    const stageRect = stageEl.getBoundingClientRect();
    const pipRect = pipEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0 || pipRect.width <= 0 || pipRect.height <= 0) {
      return { left: Math.round(rawLeft), top: Math.round(rawTop) };
    }

    const edgeMargin = 12;
    const bottomSafeInset = 84;
    const minLeft = edgeMargin;
    const maxLeft = Math.max(minLeft, stageRect.width - pipRect.width - edgeMargin);
    const minTop = edgeMargin;
    const maxTop = Math.max(
      minTop,
      stageRect.height -
        pipRect.height -
        (stageRect.height > pipRect.height + bottomSafeInset + edgeMargin ? bottomSafeInset : edgeMargin)
    );

    return {
      left: Math.round(Math.min(maxLeft, Math.max(minLeft, rawLeft))),
      top: Math.round(Math.min(maxTop, Math.max(minTop, rawTop)))
    };
  }, []);

  const handleResetPipPosition = useCallback(() => {
    pipDragCleanupRef.current?.();
    pipPositionRef.current = null;
    pipLastTapRef.current = null;
    setPipPosition(null);
  }, []);

  const handlePipPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (typeof window === 'undefined') return;
      if (typeof e.button === 'number' && e.button !== 0) return;

      const stageEl = stageCanvasRef.current;
      const pipEl = localPipRef.current;
      if (!stageEl || !pipEl) return;

      const now = Date.now();
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const prevTap = pipLastTapRef.current;
      if (
        e.detail >= 2 ||
        (prevTap &&
          now - prevTap.time < 350 &&
          Math.hypot(startClientX - prevTap.x, startClientY - prevTap.y) < 16)
      ) {
        e.preventDefault();
        handleResetPipPosition();
        return;
      }

      pipDragCleanupRef.current?.();
      e.preventDefault();

      const captureTarget = e.currentTarget;
      const pointerId = e.pointerId;
      if (typeof pointerId === 'number') {
        try {
          captureTarget?.setPointerCapture?.(pointerId);
        } catch {
          // Ignore synthetic pointer capture rejections
        }
      }

      const stageRect = stageEl.getBoundingClientRect();
      const pipRect = pipEl.getBoundingClientRect();
      const originLeft = pipPositionRef.current?.left ?? (pipRect.left - stageRect.left);
      const originTop = pipPositionRef.current?.top ?? (pipRect.top - stageRect.top);
      let didMove = false;

      const prevUserSelect = typeof document !== 'undefined' ? document.body?.style?.userSelect : '';
      const prevCursor = typeof document !== 'undefined' ? document.body?.style?.cursor : '';
      if (typeof document !== 'undefined' && document.body?.style) {
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
      }
      setIsDraggingPip(true);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startClientX;
        const dy = moveEvent.clientY - startClientY;
        if (!didMove && Math.hypot(dx, dy) < 3) return;
        didMove = true;
        const next = clampPipPosition(originLeft + dx, originTop + dy);
        pipPositionRef.current = next;
        setPipPosition(next);
      };

      const finishDrag = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        window.removeEventListener('blur', finishDrag);
        if (typeof pointerId === 'number') {
          try {
            if (captureTarget?.hasPointerCapture?.(pointerId)) {
              captureTarget.releasePointerCapture?.(pointerId);
            }
          } catch {
            // Ignore release error
          }
        }
        if (typeof document !== 'undefined' && document.body?.style) {
          document.body.style.userSelect = prevUserSelect || '';
          document.body.style.cursor = prevCursor || '';
        }
        if (!didMove) {
          pipLastTapRef.current = { time: Date.now(), x: startClientX, y: startClientY };
        } else {
          pipLastTapRef.current = null;
        }
        setIsDraggingPip(false);
        pipDragCleanupRef.current = null;
      };

      pipDragCleanupRef.current = finishDrag;
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      window.addEventListener('blur', finishDrag);
    },
    [clampPipPosition, handleResetPipPosition]
  );

  useEffect(() => {
    return () => {
      pipDragCleanupRef.current?.();
    };
  }, []);

  // Re-clamp dragged PiP automatically whenever stage dimensions change (window resize, sidebar toggle, orientation change)
  useEffect(() => {
    if (typeof window === 'undefined' || !showLocalPip) return;
    const reclamp = () => {
      const cur = pipPositionRef.current;
      if (!cur) return;
      const next = clampPipPosition(cur.left, cur.top);
      if (next.left !== cur.left || next.top !== cur.top) {
        pipPositionRef.current = next;
        setPipPosition(next);
      }
    };
    window.addEventListener('resize', reclamp, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && stageCanvasRef.current) {
      ro = new ResizeObserver(reclamp);
      ro.observe(stageCanvasRef.current);
    }
    const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(reclamp) : null;
    return () => {
      window.removeEventListener('resize', reclamp);
      ro?.disconnect();
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [clampPipPosition, showLocalPip, isChatOpen, isParticipantsOpen, videoOrientation, isScreenSharing]);

  useEffect(() => {
    if (!isRecording) {
      setIsRecCollapsed(false);
      setIsRecHovered(false);
      if (recLeaveTimerRef.current) {
        clearTimeout(recLeaveTimerRef.current);
        recLeaveTimerRef.current = null;
      }
      return;
    }
    setIsRecCollapsed(false);
    const collapseTimer = setTimeout(() => {
      setIsRecCollapsed(true);
    }, 5000);
    return () => {
      clearTimeout(collapseTimer);
      if (recLeaveTimerRef.current) {
        clearTimeout(recLeaveTimerRef.current);
        recLeaveTimerRef.current = null;
      }
    };
  }, [isRecording]);

  const isRecExpanded = !isRecCollapsed || isRecHovered;

  const handleRecMouseEnter = useCallback(() => {
    if (recLeaveTimerRef.current) {
      clearTimeout(recLeaveTimerRef.current);
      recLeaveTimerRef.current = null;
    }
    setIsRecHovered(true);
  }, []);

  const handleRecMouseLeave = useCallback(() => {
    if (recLeaveTimerRef.current) {
      clearTimeout(recLeaveTimerRef.current);
    }
    recLeaveTimerRef.current = setTimeout(() => {
      setIsRecHovered(false);
      recLeaveTimerRef.current = null;
    }, 600);
  }, []);

  const handleRecToggleClick = useCallback(() => {
    if (recLeaveTimerRef.current) {
      clearTimeout(recLeaveTimerRef.current);
      recLeaveTimerRef.current = null;
    }
    if (isRecCollapsed) {
      setIsRecHovered((prev) => !prev);
    } else {
      setIsRecCollapsed(true);
      setIsRecHovered(false);
    }
  }, [isRecCollapsed]);

  useEffect(() => {
    if (typeof callDurationSeconds === 'number') return;
    setInternalCallSeconds(0);
    const interval = setInterval(() => {
      setInternalCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [callDurationSeconds, callId]);

  const effectiveCallDurationSeconds =
    typeof callDurationSeconds === 'number' ? callDurationSeconds : internalCallSeconds;

  const hasRemote = useMemo(() => {
    if (typeof hasRemoteParticipant === 'boolean') {
      return hasRemoteParticipant;
    }
    if (participants && participants.length > 0) {
      return participants.some((p) => !p.isLocal && p.status === 'In call');
    }
    return Boolean(remoteStatusLabel && remoteStatusLabel.toLowerCase().includes('connected'));
  }, [hasRemoteParticipant, participants, remoteStatusLabel]);

  useEffect(() => {
    if (hasRemote) {
      setShowSoloWarning(false);
      return;
    }

    const timer = setTimeout(() => {
      setShowSoloWarning(true);
      setSoloCountdown(Math.round(soloAutoLeaveGraceMs / 1000));
    }, soloWarningThresholdMs);

    return () => clearTimeout(timer);
  }, [hasRemote, soloWarningThresholdMs, soloAutoLeaveGraceMs, soloDismissedCount]);

  const onSoloLeaveRef = useRef(onSoloLeave);
  onSoloLeaveRef.current = onSoloLeave;
  const onEndCallRef = useRef(onEndCall);
  onEndCallRef.current = onEndCall;

  useEffect(() => {
    if (!showSoloWarning || hasRemote) return;

    const interval = setInterval(() => {
      setSoloCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          if (onSoloLeaveRef.current) {
            void onSoloLeaveRef.current();
          } else {
            void onEndCallRef.current();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [showSoloWarning, hasRemote]);

  const handleStayInCall = useCallback(() => {
    setShowSoloWarning(false);
    setSoloDismissedCount((c) => c + 1);
  }, []);

  const handleLeaveFromSolo = useCallback(() => {
    setShowSoloWarning(false);
    if (onSoloLeave) {
      void onSoloLeave();
    } else {
      void onEndCall();
    }
  }, [onSoloLeave, onEndCall]);

  const handleCopyInviteFromRoster = useCallback(async () => {
    if (onSharePatientLink) {
      await onSharePatientLink();
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    }
  }, [onSharePatientLink]);

  const handleCopyPinFromRoster = useCallback(async () => {
    if (onCopyPatientPin) {
      await onCopyPatientPin();
      setCopiedPin(true);
      setTimeout(() => setCopiedPin(false), 2000);
    }
  }, [onCopyPatientPin]);

  const deduplicatedRemotes = useMemo(() => {
    if (!participants || participants.length === 0) return [];
    const normalizedSelfName = (selfName || '').trim().toLowerCase();
    const seenIdentities = new Set<string>();
    const remotes = [];

    for (const p of participants) {
      if (p.isLocal) continue;
      if (normalizedSelfName && p.name && p.name.trim().toLowerCase() === normalizedSelfName) continue;
      if (p.identity && seenIdentities.has(p.identity)) continue;
      if (p.identity) seenIdentities.add(p.identity);

      const effectiveName = (!p.name || p.name === 'Participant' || p.name.trim() === '')
        ? (participantName || 'Participant')
        : p.name;

      remotes.push({
        ...p,
        name: effectiveName
      });
    }

    return remotes;
  }, [participants, selfName, participantName]);

  const totalParticipantsCount = useMemo(() => {
    if (participants && participants.length > 0) {
      return 1 + deduplicatedRemotes.length;
    }
    return hasRemote ? 2 : 1;
  }, [participants, deduplicatedRemotes.length, hasRemote]);

  const renderRosterMicIcon = (active: boolean) => {
    if (renderIcon) {
      return renderIcon(active ? 'mic' : 'micOff', { size: 14 });
    }
    return active ? (
      <span className="text-teal-400"><MicIcon size={14} /></span>
    ) : (
      <span className="text-slate-500"><MicOffIcon size={14} /></span>
    );
  };

  const renderRosterCamIcon = (active: boolean) => {
    if (renderIcon) {
      return renderIcon(active ? 'video' : 'videoOff', { size: 14 });
    }
    return active ? (
      <span className="text-teal-400"><VideoIcon size={14} /></span>
    ) : (
      <span className="text-slate-500"><VideoOffIcon size={14} /></span>
    );
  };

  const renderRosterScreenIcon = () => {
    if (renderIcon) {
      return renderIcon('screenShare', { size: 14 });
    }
    return <span className="text-teal-400"><ScreenShareIcon size={14} /></span>;
  };

  const { bannerTopClass, pipTopClass } = resolveTopStageOffsets(
    Boolean(headerOverlay),
    isScreenSharing
  );

  const hasStageTopAlerts =
    isRecording ||
    (!isRecording && recordingConsentStatus === 'requested') ||
    networkQuality === 'poor' ||
    networkQuality === 'reconnecting';

  const alertOverlayTopClass = headerOverlay
    ? 'top-20 mt-[env(safe-area-inset-top)] sm:top-20'
    : 'top-14 pt-[env(safe-area-inset-top)] sm:top-4';

  const canOfferRecordControl = Boolean(
    !isRecording &&
      onStartRecording &&
      canStartRecording &&
      recordingConsentStatus !== 'requested'
  );
  const hasGroupedSecondaryOptions = Boolean(
    onDockCall ||
      (onTogglePip && isPipSupported !== false) ||
      onToggleOrientation ||
      onToggleMirror
  );
  const hasCompactOnlyOverflowOptions = Boolean(
    (!isScreenSharing && canToggleScreenShare) || canOfferRecordControl
  );
  const showMoreTrigger = Boolean(
    hasGroupedSecondaryOptions || hasCompactOnlyOverflowOptions
  );
  const moreTriggerVisibilityClass =
    groupSecondaryControls && hasGroupedSecondaryOptions ? 'relative' : 'relative sm:hidden';
  const hasActiveMoreOption = Boolean(
    groupSecondaryControls && (isVideoMirrored || isPipActive)
  );

  useEffect(() => {
    if (!isMoreOpen || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (moreMenuRef.current && event.target instanceof Node && moreMenuRef.current.contains(event.target)) {
        return;
      }
      setIsMoreOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMoreOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMoreOpen]);

  return (
    <div className={`flex flex-col min-h-0 h-full bg-slate-950 text-slate-100 ${className}`}>
      {/* Top Header Bar */}
      {!hideHeader && (
        <header
          className="flex items-center justify-between px-4 py-2.5 bg-slate-900 border-b border-slate-800"
          style={{ boxShadow: webShadows.sm }}
        >
          <div className="flex items-center gap-3">
            <div>
              <h1 className="text-sm font-bold text-slate-100">{participantName}</h1>
              <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-400">
                {isE2eeActive && (
                  <span
                    className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-800 text-teal-100"
                    style={{
                      backgroundColor: webColors.primarySubtle,
                      color: webColors.primaryDark,
                      borderWidth: 1,
                      borderStyle: 'solid',
                      borderColor: webColors.primaryBorder,
                    }}
                  >
                    E2EE Encrypted
                  </span>
                )}
                <span className="font-mono text-[11px]">Room: {roomName || callId}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {renderWorkstationAction && (
              <div className="mr-1">
                {renderWorkstationAction()}
              </div>
            )}

            <button
              type="button"
              onClick={onEndCall}
              className="min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold bg-red-600 text-white hover:bg-red-700 transition-colors"
              style={{ boxShadow: webShadows.dangerSm }}
              aria-label="End consultation call"
            >
              End Call
            </button>
          </div>
        </header>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Video Canvas Stage */}
        <main
          ref={stageCanvasRef}
          className="flex-1 relative flex items-center justify-center bg-slate-900 overflow-hidden"
        >
          {/* Live Call Duration Timer Pill (top-left) */}
          {showCallDuration && (
            <div
              data-testid="call-duration-timer"
              aria-label={`Call duration ${formatDuration(effectiveCallDurationSeconds)}`}
              className={`pointer-events-none absolute top-3 left-3 sm:top-4 sm:left-4 mt-[env(safe-area-inset-top)] z-25 ${
              isChatOpen || isParticipantsOpen ? 'hidden sm:inline-flex' : 'inline-flex'
            } items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/85 backdrop-blur-md px-3 py-1.5 text-xs font-semibold text-slate-100 tabular-nums`}
              style={{ boxShadow: webShadows.sm }}
            >
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  hasRemote ? 'bg-teal-400' : 'bg-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>{formatDuration(effectiveCallDurationSeconds)}</span>
            </div>
          )}

          {remoteVideoSurface ?? (
            <div
              data-testid="call-stage-remote-placeholder"
              className="relative w-full h-full flex items-center justify-center"
            >
              <div className="text-center p-8 space-y-3">
                <div
                  className="w-20 h-20 rounded-full bg-teal-700 text-white mx-auto flex items-center justify-center text-2xl font-bold"
                  style={{
                    backgroundColor: webColors.primary,
                    color: webColors.onPrimary,
                    boxShadow: webShadows.brandSm,
                  }}
                >
                  {participantInitials}
                </div>
                <p className="text-xs sm:text-sm text-slate-300 mt-1 flex items-center justify-center gap-1.5">
                  {hasRemote &&
                    networkQuality !== 'reconnecting' &&
                    (renderIcon ? (
                      renderIcon('videoOff', { size: 15, color: lightColors.textLight })
                    ) : (
                      <VideoOffIcon size={15} className="text-slate-400 shrink-0" />
                    ))}
                  <span>
                    {remoteStatusLabel ??
                      (hasRemote
                        ? 'Camera is turned off'
                        : isCameraEnabled
                          ? `Waiting for ${participantName} to join...`
                          : 'Camera is off')}
                  </span>
                  <span className="sr-only">
                    {' '}
                    {isCameraEnabled ? 'Clinician Video Feed Active' : 'Local Camera Paused'}
                  </span>
                </p>
              </div>
              {participantName && (
                <div
                  data-testid="remote-placeholder-nameplate"
                  className="pointer-events-none absolute left-5 bottom-24 max-w-[75%] inline-flex items-center rounded-full bg-slate-950/80 backdrop-blur-md px-3 py-1 text-xs font-semibold text-white border border-white/15"
                >
                  <span className="truncate">{participantName}</span>
                </div>
              )}
            </div>
          )}

          {/* Optional Overlaid Clinic / Session Header Banner */}
          {headerOverlay && (
            <div
              data-testid="call-stage-header-overlay"
              className="pointer-events-none absolute inset-x-0 top-0 z-25"
            >
              {headerOverlay}
            </div>
          )}

          {/* Overlaid Recording / Consent / Network Quality Alerts (zero video frame shifting) */}
          {hasStageTopAlerts && (
            <div
              data-testid="call-stage-alerts-overlay"
              className={`pointer-events-none absolute inset-x-3 sm:inset-x-4 z-30 flex flex-col items-center gap-2 ${alertOverlayTopClass}`}
            >
              {isRecording && (
                <div
                  data-testid="banner-recording-active"
                  data-collapsed={isRecExpanded ? 'false' : 'true'}
                  onMouseEnter={handleRecMouseEnter}
                  onMouseLeave={handleRecMouseLeave}
                  onFocus={handleRecMouseEnter}
                  onBlur={handleRecMouseLeave}
                  className={`pointer-events-auto inline-flex items-center h-9 rounded-full bg-slate-900/85 backdrop-blur-md border border-white/15 text-xs text-slate-100 overflow-hidden max-w-xl transition-[padding] duration-[480ms] ease-[cubic-bezier(0.4,0,0.2,1)] pl-3 ${
                    isRecExpanded && onStopRecording && canStopRecording ? 'pr-1' : 'pr-3'
                  }`}
                  style={{ boxShadow: webShadows.lg }}
                  role="alert"
                >
                  <button
                    type="button"
                    data-testid="btn-toggle-rec-pill"
                    onClick={handleRecToggleClick}
                    className="inline-flex items-center h-full shrink-0 cursor-pointer bg-transparent border-0 p-0 text-inherit focus:outline-none"
                    aria-label={`Recording ${formatDuration(recordingDurationSeconds)}${isRecExpanded ? ', click to minimize' : ', hover or click to expand'}`}
                  >
                    <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse shrink-0" aria-hidden="true" />
                    <span
                      className={`grid items-center transition-[grid-template-columns,opacity] duration-[480ms] ease-[cubic-bezier(0.4,0,0.2,1)] ${
                        isRecExpanded ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0'
                      }`}
                    >
                      <span className="overflow-hidden min-w-0 whitespace-nowrap">
                        <span className="inline-block pl-2 font-bold tracking-wider text-red-300">REC</span>
                      </span>
                    </span>
                    <span className="pl-2 font-semibold text-slate-100 tabular-nums shrink-0 leading-none">
                      {formatDuration(recordingDurationSeconds)}
                    </span>
                  </button>

                  <div
                    className={`grid items-center h-full transition-[grid-template-columns,opacity] duration-[480ms] ease-[cubic-bezier(0.4,0,0.2,1)] ${
                      isRecExpanded
                        ? 'grid-cols-[1fr] opacity-100'
                        : 'grid-cols-[0fr] opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="overflow-hidden min-w-0 flex items-center whitespace-nowrap h-full">
                      <span className="hidden sm:inline pl-2.5 text-slate-300 font-medium leading-none">
                        Recording in progress
                      </span>
                      {onStopRecording && canStopRecording && (
                        <button
                          type="button"
                          data-testid="btn-stop-recording"
                          onClick={onStopRecording}
                          tabIndex={isRecExpanded ? 0 : -1}
                          className="ml-2.5 h-7 px-3 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold leading-none inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          style={{ boxShadow: webShadows.dangerSm }}
                          aria-label="Stop recording consultation"
                        >
                          Stop Recording
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {!isRecording && recordingConsentStatus === 'requested' && (
                <div
                  data-testid="banner-recording-consent-pending"
                  className="pointer-events-auto inline-flex items-center justify-center gap-2.5 min-h-[36px] rounded-full bg-slate-900/85 backdrop-blur-md border border-amber-500/40 pl-3.5 pr-1.5 py-1 text-xs text-amber-200 max-w-xl"
                  style={{ boxShadow: webShadows.md }}
                >
                  <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse shrink-0" aria-hidden="true" />
                  <span className="font-semibold pr-1">Awaiting patient recording consent</span>
                  {onApproveConsentPreview && (
                    <button
                      type="button"
                      onClick={onApproveConsentPreview}
                      className="h-7 px-3 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                      style={{ boxShadow: webShadows.sm }}
                      aria-label="Approve recording consent in local preview"
                    >
                      Approve Preview
                    </button>
                  )}
                  {onCancelRecordingRequest && (
                    <button
                      type="button"
                      data-testid="btn-cancel-recording-request"
                      onClick={() => void onCancelRecordingRequest()}
                      className="h-7 px-3 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-slate-100 text-xs font-semibold leading-none inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                      aria-label="Cancel recording request"
                      title="Cancel recording request"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              )}

              {(networkQuality === 'poor' || networkQuality === 'reconnecting') && (
                <div
                  data-testid="banner-network-quality"
                  role="alert"
                  className={`pointer-events-auto flex items-center justify-center rounded-2xl backdrop-blur-md border px-4 py-2 text-xs font-semibold text-center max-w-xl ${
                    networkQuality === 'reconnecting'
                      ? 'bg-red-950/85 border-red-800/60 text-red-200'
                      : 'bg-amber-950/85 border-amber-800/60 text-amber-200'
                  }`}
                  style={{ boxShadow: webShadows.md }}
                >
                  {networkQuality === 'reconnecting'
                    ? 'Connection Interrupted — Reconnecting video stream (audio prioritized)...'
                    : 'Weak Network Connection — Video quality reduced to preserve audio.'}
                </div>
              )}
            </div>
          )}

          {/* Solo Participant Safeguard Warning — centered dark-glass toast above media toolbar */}
          {showSoloWarning && (
            <div className="pointer-events-none absolute inset-x-3 sm:inset-x-4 bottom-24 mb-[env(safe-area-inset-bottom)] z-[28] flex justify-center">
              <div
                data-testid="banner-solo-participant-warning"
                className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-slate-700/80 bg-slate-900/90 backdrop-blur-md px-4 py-3 text-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4"
                style={{ boxShadow: webShadows.lg }}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
                    <p className="font-semibold text-sm text-slate-50">Are you still waiting?</p>
                    <span className="inline-flex items-center rounded-full border border-amber-700/70 bg-amber-900/60 px-2.5 py-0.5 text-xs font-semibold text-amber-200 tabular-nums">
                      Auto-leave in {soloCountdown}s
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">
                    No other participants are currently in this room.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 justify-end">
                  <button
                    type="button"
                    data-testid="btn-solo-stay"
                    onClick={handleStayInCall}
                    className="flex-1 sm:flex-none min-h-[44px] min-w-[44px] px-4 py-2 rounded-full bg-slate-50 hover:bg-white text-slate-950 text-xs font-semibold transition-colors"
                  >
                    Stay in Call
                  </button>
                  <button
                    type="button"
                    data-testid="btn-solo-leave"
                    onClick={handleLeaveFromSolo}
                    className="flex-1 sm:flex-none min-h-[44px] min-w-[44px] px-4 py-2 rounded-full border border-red-800/80 bg-red-900/70 hover:bg-red-900 text-red-200 text-xs font-semibold transition-colors"
                  >
                    Leave Room
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Screen Sharing Banner */}
          {isScreenSharing && (
            <div
              data-testid="banner-screen-sharing"
              className={`absolute left-1/2 -translate-x-1/2 z-25 max-w-[calc(100vw-1.5rem)] px-3 sm:px-4 py-1.5 rounded-full flex items-center gap-2 sm:gap-3 ${bannerTopClass}`}
              style={{
                backgroundColor: webColors.primaryDark,
                color: webColors.onPrimary,
                boxShadow: webShadows.md
              }}
            >
              <span className="text-xs font-semibold truncate">You are sharing your screen</span>
              {onToggleScreenShare && (
                <button
                  type="button"
                  onClick={() => void onToggleScreenShare()}
                  className="min-h-[44px] px-3.5 py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors shrink-0"
                >
                  Stop Sharing
                </button>
              )}
            </div>
          )}

          {/* Picture-in-Picture Local Self-Preview Canvas (draggable anywhere on stage; double-click to reset) */}
          {showLocalPip && (
            <div
              ref={localPipRef}
              data-testid="call-stage-local-pip"
              data-speaking={isLocalSpeaking ? 'true' : 'false'}
              data-draggable="true"
              data-dragging={isDraggingPip ? 'true' : 'false'}
              draggable={false}
              onPointerDown={handlePipPointerDown}
              onDoubleClick={handleResetPipPosition}
              title="Drag to move self-preview (double-click to reset)"
              aria-label={`${selfName} self preview${isLocalSpeaking ? ', speaking' : ''}. Drag to move`}
              className={`group absolute right-3 sm:right-5 lg:right-6 ${
                isDraggingPip ? 'z-[26] cursor-grabbing' : 'z-20 cursor-grab'
              } select-none touch-none ${pipTopClass} ${
                isScreenSharing || videoOrientation === 'landscape'
                  ? 'w-28 sm:w-36 lg:w-44 aspect-video'
                  : 'w-20 sm:w-28 lg:w-32 aspect-[3/4]'
              } rounded-xl bg-slate-900 border-2 shadow-xl overflow-hidden flex items-center justify-center transition-[border-color,box-shadow] duration-200 ${
                isLocalSpeaking
                  ? 'border-teal-400 ring-2 ring-teal-400/50'
                  : 'border-white/15'
              }`}
              style={{
                boxShadow: isLocalSpeaking ? webShadows.brandSm : webShadows.lg,
                ...(pipPosition
                  ? {
                      left: pipPosition.left,
                      top: pipPosition.top,
                      right: 'auto',
                      marginTop: 0
                    }
                  : {})
              }}
            >
              {/* Subtle top grip indicator visible on hover or while dragging */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute top-1.5 inset-x-0 mx-auto z-10 h-1 w-7 rounded-full bg-white/55 transition-opacity duration-150 ${
                  isDraggingPip ? 'opacity-95' : 'opacity-0 group-hover:opacity-80'
                }`}
              />
              {localVideoSurface ?? (
                renderIcon ? (
                  renderIcon('videoOff', { size: 20, color: lightColors.textMuted })
                ) : (
                  <VideoOffIcon size={20} className="text-slate-400" />
                )
              )}
              {selfName && (
                <div
                  data-testid="local-pip-nameplate"
                  className="pointer-events-none absolute left-1.5 bottom-1.5 max-w-[88%] inline-flex items-center rounded-full bg-slate-950/80 backdrop-blur-md px-2 py-0.5 text-[11px] font-semibold text-white border border-white/15"
                >
                  <span className="truncate">{selfName}</span>
                </div>
              )}
            </div>
          )}

          {/* Floating Media Controls Toolbar (dedicated bottom band below framed video tiles) */}
          <div
            data-testid="call-stage-media-toolbar"
            className="absolute bottom-4 left-1/2 -translate-x-1/2 mb-[env(safe-area-inset-bottom)] z-30 flex items-center justify-center gap-2 sm:gap-2.5 max-w-[calc(100vw-1rem)]"
          >
            <OverlayTooltip label={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}>
              <button
                type="button"
                onClick={onToggleMic}
                className={`h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 ${
                  isMicEnabled
                    ? 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                    : 'bg-red-600 text-white hover:bg-red-700'
                }`}
                style={{ boxShadow: isMicEnabled ? webShadows.brandSubtle : webShadows.dangerSm }}
                aria-label={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
                title={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
              >
                {renderIcon ? (
                  renderIcon(isMicEnabled ? 'mic' : 'micOff', { size: 18 })
                ) : (
                  <>
                    <span className="sr-only">{isMicEnabled ? 'MIC' : 'MUTE'}</span>
                    {isMicEnabled ? <MicIcon size={18} /> : <MicOffIcon size={18} />}
                  </>
                )}
              </button>
            </OverlayTooltip>

            <OverlayTooltip label={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}>
              <button
                type="button"
                onClick={onToggleCamera}
                className={`h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 ${
                  isCameraEnabled
                    ? 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                    : 'bg-red-600 text-white hover:bg-red-700'
                }`}
                style={{ boxShadow: isCameraEnabled ? webShadows.brandSubtle : webShadows.dangerSm }}
                aria-label={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
                title={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
              >
                {renderIcon ? (
                  renderIcon(isCameraEnabled ? 'video' : 'videoOff', { size: 18 })
                ) : (
                  <>
                    <span className="sr-only">{isCameraEnabled ? 'CAM' : 'OFF'}</span>
                    {isCameraEnabled ? <VideoIcon size={18} /> : <VideoOffIcon size={18} />}
                  </>
                )}
              </button>
            </OverlayTooltip>

            {canToggleScreenShare && (
              <div className={!isScreenSharing ? 'hidden sm:inline-flex' : 'inline-flex'}>
                <OverlayTooltip label={isScreenSharing ? 'Stop screen share' : 'Share screen'}>
                  <button
                    type="button"
                    onClick={onToggleScreenShare}
                    className={`h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 ${
                      isScreenSharing
                        ? 'bg-teal-700 text-white'
                        : 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                    }`}
                    style={
                      isScreenSharing
                        ? {
                            backgroundColor: webColors.primary,
                            color: webColors.onPrimary,
                            boxShadow: webShadows.brandSm,
                          }
                        : { boxShadow: webShadows.brandSubtle }
                    }
                    aria-label={isScreenSharing ? 'Stop screen sharing' : 'Start screen sharing'}
                    title={isScreenSharing ? 'Stop screen share' : 'Share screen'}
                  >
                    {renderIcon ? (
                      renderIcon(isScreenSharing ? 'screenShareOff' : 'screenShare', { size: 18 })
                    ) : (
                      <>
                        <span className="sr-only">{isScreenSharing ? 'SHARING' : 'SHARE'}</span>
                        <ScreenShareIcon size={18} />
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              </div>
            )}

            {!groupSecondaryControls && onDockCall && (
              <div className="hidden sm:inline-flex">
                <OverlayTooltip label="Dock call and open chart">
                  <button
                    type="button"
                    id="btn-dock-call"
                    data-testid="btn-dock-call"
                    onClick={() => void onDockCall()}
                    className="h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20 flex items-center justify-center text-xs font-bold transition-colors shrink-0"
                    style={{ boxShadow: webShadows.brandSubtle }}
                    aria-label="Dock call and open chart"
                    title="Dock call and open chart"
                  >
                    {renderIcon ? (
                      renderIcon('dock', { size: 18 })
                    ) : (
                      <>
                        <span className="sr-only">DOCK</span>
                        <DockIcon size={18} />
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              </div>
            )}

            {!groupSecondaryControls && onTogglePip && isPipSupported !== false && (
              <div className="hidden sm:inline-flex">
                <OverlayTooltip
                  label={
                    isPipActive
                      ? 'Exit picture-in-picture & return'
                      : 'Minimize to picture-in-picture'
                  }
                >
                  <button
                    type="button"
                    id="btn-toggle-pip"
                    data-testid="btn-toggle-pip"
                    onClick={() => void onTogglePip()}
                    className={`h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 ${
                      isPipActive ? 'bg-teal-700 text-white' : 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                    }`}
                    style={
                      isPipActive
                        ? {
                            backgroundColor: webColors.primary,
                            color: webColors.onPrimary,
                            boxShadow: webShadows.brandSm,
                          }
                        : { boxShadow: webShadows.brandSubtle }
                    }
                    aria-label={isPipActive ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                    title={
                      isPipActive
                        ? 'Exit Picture-in-Picture'
                        : 'Picture-in-Picture'
                    }
                  >
                    {renderIcon ? (
                      renderIcon('pip', { size: 18 })
                    ) : (
                      <>
                        <span className="sr-only">PIP</span>
                        <PipIcon size={18} />
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              </div>
            )}

            {!groupSecondaryControls && onToggleOrientation && (
              <div className="hidden sm:inline-flex">
                <OverlayTooltip
                  label={
                    videoOrientation === 'landscape'
                      ? 'Switch to portrait view'
                      : 'Switch to landscape view'
                  }
                >
                  <button
                    type="button"
                    id="btn-toggle-orientation"
                    data-testid="btn-toggle-orientation"
                    onClick={() => void onToggleOrientation()}
                    className="h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20 flex items-center justify-center text-xs font-bold transition-colors shrink-0"
                    style={{ boxShadow: webShadows.brandSubtle }}
                    aria-label="Toggle camera orientation"
                    title="Toggle camera orientation"
                  >
                    {renderOrientationIcon ? (
                      renderOrientationIcon({ size: 18, orientation: videoOrientation })
                    ) : renderIcon ? (
                      renderIcon('rotate', { size: 18 })
                    ) : (
                      <>
                        <span className="sr-only">{videoOrientation === 'landscape' ? 'PORTRAIT' : 'LANDSCAPE'}</span>
                        {videoOrientation === 'landscape' ? (
                          <PortraitIcon size={18} />
                        ) : (
                          <LandscapeIcon size={18} />
                        )}
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              </div>
            )}

            {!groupSecondaryControls && onToggleMirror && (
              <div className="hidden sm:inline-flex">
                <OverlayTooltip label={isVideoMirrored ? 'Unmirror my video' : 'Mirror my video'}>
                  <button
                    type="button"
                    id="btn-toggle-mirror"
                    data-testid="btn-toggle-mirror"
                    onClick={() => void onToggleMirror()}
                    className={`h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 cursor-pointer ${
                      isVideoMirrored
                        ? 'bg-teal-700 text-white'
                        : 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                    }`}
                    style={
                      isVideoMirrored
                        ? {
                            backgroundColor: webColors.primary,
                            color: webColors.onPrimary,
                            boxShadow: webShadows.brandSm,
                          }
                        : { boxShadow: webShadows.brandSubtle }
                    }
                    aria-pressed={isVideoMirrored}
                    aria-label={isVideoMirrored ? 'Unmirror my video' : 'Mirror my video'}
                    title={isVideoMirrored ? 'Unmirror my video' : 'Mirror my video'}
                  >
                    {renderMirrorIcon ? (
                      renderMirrorIcon({ size: 18 })
                    ) : (
                      <>
                        <span className="sr-only">{isVideoMirrored ? 'UNMIRROR' : 'MIRROR'}</span>
                        <FlipHorizontalIcon size={18} />
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              </div>
            )}

            {onToggleChat && (
              <OverlayTooltip label={isChatOpen ? 'Hide in-call chat' : 'Open in-call chat'}>
                <button
                  type="button"
                  data-testid="btn-toggle-chat"
                  onClick={onToggleChat}
                  className={`relative h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 ${
                    isChatOpen
                      ? 'bg-teal-700 text-white'
                      : 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                  }`}
                  style={
                    isChatOpen
                      ? {
                          backgroundColor: webColors.primary,
                          color: webColors.onPrimary,
                          boxShadow: webShadows.brandSm,
                        }
                      : { boxShadow: webShadows.brandSubtle }
                  }
                  aria-label="Toggle in-call chat"
                  title={isChatOpen ? 'Hide in-call chat' : 'Open in-call chat'}
                >
                  {renderIcon ? (
                    <>
                      <span className="sr-only">In-Call Chat</span>
                      {renderIcon('chat', { size: 18 })}
                    </>
                  ) : (
                    <>
                      <span className="sr-only">{unreadChatCount > 0 ? `CHAT (${unreadChatCount})` : 'CHAT'}</span>
                      <MessageSquareIcon size={18} />
                    </>
                  )}
                  {renderIcon && unreadChatCount > 0 && (
                    <span
                      data-testid="badge-unread-chat"
                      className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center"
                    >
                      {unreadChatCount > 99 ? '99+' : unreadChatCount}
                    </span>
                  )}
                </button>
              </OverlayTooltip>
            )}

            {onToggleParticipants && (
              <OverlayTooltip label={isParticipantsOpen ? 'Hide participants' : 'Open participants'}>
                <button
                  type="button"
                  data-testid="btn-toggle-participants"
                  onClick={onToggleParticipants}
                  className={`relative h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 ${
                    isParticipantsOpen
                      ? 'bg-teal-700 text-white'
                      : 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                  }`}
                  style={
                    isParticipantsOpen
                      ? {
                          backgroundColor: webColors.primary,
                          color: webColors.onPrimary,
                          boxShadow: webShadows.brandSm,
                        }
                      : { boxShadow: webShadows.brandSubtle }
                  }
                  aria-label="Toggle participants roster"
                  title={isParticipantsOpen ? 'Hide participants' : 'Open participants'}
                >
                  {renderParticipantsIcon ? (
                    renderParticipantsIcon({
                      size: 18,
                      color: isParticipantsOpen ? webColors.onPrimary : undefined
                    })
                  ) : (
                    <>
                      <span className="sr-only">USERS</span>
                      <UsersIcon size={18} />
                    </>
                  )}
                  <span
                    data-testid="badge-participants-count"
                    className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center"
                    style={{
                      backgroundColor: webColors.primary,
                      color: webColors.onPrimary
                    }}
                  >
                    {totalParticipantsCount}
                  </span>
                </button>
              </OverlayTooltip>
            )}

            {!isRecording &&
              onStartRecording &&
              canStartRecording &&
              recordingConsentStatus !== 'requested' && (
                <div className="hidden sm:inline-flex">
                  <OverlayTooltip
                    label={
                      recordButtonTooltip ||
                      (isRecordDisabled
                        ? 'Waiting for patient to join before recording'
                        : 'Start call recording')
                    }
                  >
                    <button
                      type="button"
                      data-testid="btn-start-recording"
                      onClick={() => {
                        if (!isRecordDisabled) {
                          void onStartRecording();
                        }
                      }}
                      disabled={isRecordDisabled}
                      className={`h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full text-xs font-bold flex items-center justify-center transition-colors shrink-0 ${
                        isRecordDisabled
                          ? 'bg-white/5 text-slate-400 cursor-not-allowed opacity-50'
                          : 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                      }`}
                      style={{
                        boxShadow: isRecordDisabled ? webShadows.none : webShadows.brandSubtle,
                      }}
                      aria-label="Start Recording"
                      title={
                        recordButtonTooltip ||
                        (isRecordDisabled
                          ? 'Waiting for patient to join before recording'
                          : 'Start call recording')
                      }
                    >
                      {renderIcon ? (
                        renderIcon('recordDot', { size: 18 })
                      ) : (
                        <>
                          <span className="sr-only">REC</span>
                          <CircleDotIcon size={18} />
                        </>
                      )}
                    </button>
                  </OverlayTooltip>
                </div>
              )}

            {showMoreTrigger && (
              <div ref={moreMenuRef} className={moreTriggerVisibilityClass}>
                <OverlayTooltip label={isMoreOpen ? 'Close more options' : 'More options'}>
                  <button
                    type="button"
                    data-testid="btn-toggle-more-controls"
                    onClick={() => setIsMoreOpen((prev) => !prev)}
                    className={`relative h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full flex items-center justify-center text-xs font-bold transition-colors shrink-0 cursor-pointer ${
                      isMoreOpen
                        ? 'bg-teal-700 text-white'
                        : 'bg-white/10 text-white backdrop-blur-md border border-white/15 hover:bg-white/20'
                    }`}
                    style={
                      isMoreOpen
                        ? {
                            backgroundColor: webColors.primary,
                            color: webColors.onPrimary,
                            boxShadow: webShadows.brandSm,
                          }
                        : { boxShadow: webShadows.brandSubtle }
                    }
                    aria-label="More call controls"
                    aria-expanded={isMoreOpen}
                    title="More call controls"
                  >
                    <MoreHorizontalIcon size={18} />
                    {hasActiveMoreOption && !isMoreOpen && (
                      <span
                        data-testid="badge-more-active"
                        className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full"
                        style={{ backgroundColor: webColors.primary }}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </OverlayTooltip>
                {isMoreOpen && (
                  <div
                    data-testid="popover-more-controls"
                    className="absolute bottom-14 right-0 min-w-[208px] rounded-xl bg-slate-950/90 backdrop-blur-md border border-white/15 p-1.5 shadow-2xl flex flex-col gap-1 z-40"
                    style={{ boxShadow: webShadows.lg }}
                  >
                    {canToggleScreenShare && !isScreenSharing && (
                      <button
                        type="button"
                        data-testid="more-menu-screen-share"
                        onClick={() => {
                          setIsMoreOpen(false);
                          void onToggleScreenShare?.();
                        }}
                        className={`${groupSecondaryControls ? 'flex sm:hidden' : 'flex'} min-h-[44px] w-full px-3 rounded-lg text-xs font-semibold text-white hover:bg-white/10 items-center gap-2.5 text-left cursor-pointer`}
                      >
                        {renderIcon ? renderIcon('screenShare', { size: 16 }) : <ScreenShareIcon size={16} />}
                        <span>Share screen</span>
                      </button>
                    )}
                    {onToggleOrientation && (
                      <button
                        type="button"
                        data-testid="more-menu-toggle-orientation"
                        onClick={() => {
                          setIsMoreOpen(false);
                          void onToggleOrientation();
                        }}
                        className="min-h-[44px] w-full px-3 rounded-lg text-xs font-semibold text-white hover:bg-white/10 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        {renderOrientationIcon ? (
                          renderOrientationIcon({ size: 16, orientation: videoOrientation })
                        ) : renderIcon ? (
                          renderIcon('rotate', { size: 16 })
                        ) : videoOrientation === 'landscape' ? (
                          <PortraitIcon size={16} />
                        ) : (
                          <LandscapeIcon size={16} />
                        )}
                        <span>{videoOrientation === 'landscape' ? 'Portrait view' : 'Landscape view'}</span>
                      </button>
                    )}
                    {onToggleMirror && (
                      <button
                        type="button"
                        data-testid="more-menu-toggle-mirror"
                        onClick={() => {
                          setIsMoreOpen(false);
                          void onToggleMirror();
                        }}
                        aria-pressed={isVideoMirrored}
                        className={`min-h-[44px] w-full px-3 rounded-lg text-xs font-semibold flex items-center gap-2.5 text-left cursor-pointer ${
                          isVideoMirrored ? 'bg-teal-700 text-white' : 'text-white hover:bg-white/10'
                        }`}
                        style={
                          isVideoMirrored
                            ? { backgroundColor: webColors.primary, color: webColors.onPrimary }
                            : undefined
                        }
                      >
                        {renderMirrorIcon ? renderMirrorIcon({ size: 16 }) : <FlipHorizontalIcon size={16} />}
                        <span>{isVideoMirrored ? 'Unmirror video' : 'Mirror video'}</span>
                      </button>
                    )}
                    {onTogglePip && isPipSupported !== false && (
                      <button
                        type="button"
                        data-testid="more-menu-toggle-pip"
                        onClick={() => {
                          setIsMoreOpen(false);
                          void onTogglePip();
                        }}
                        aria-pressed={isPipActive}
                        className={`min-h-[44px] w-full px-3 rounded-lg text-xs font-semibold flex items-center gap-2.5 text-left cursor-pointer ${
                          isPipActive ? 'bg-teal-700 text-white' : 'text-white hover:bg-white/10'
                        }`}
                        style={
                          isPipActive
                            ? { backgroundColor: webColors.primary, color: webColors.onPrimary }
                            : undefined
                        }
                      >
                        {renderIcon ? renderIcon('pip', { size: 16 }) : <PipIcon size={16} />}
                        <span>{isPipActive ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}</span>
                      </button>
                    )}
                    {onDockCall && (
                      <button
                        type="button"
                        data-testid="more-menu-dock-call"
                        onClick={() => {
                          setIsMoreOpen(false);
                          void onDockCall();
                        }}
                        className="min-h-[44px] w-full px-3 rounded-lg text-xs font-semibold text-white hover:bg-white/10 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        {renderIcon ? renderIcon('dock', { size: 16 }) : <DockIcon size={16} />}
                        <span>Dock call</span>
                      </button>
                    )}
                    {canOfferRecordControl && onStartRecording && (
                      <button
                        type="button"
                        data-testid="more-menu-start-recording"
                        disabled={isRecordDisabled}
                        onClick={() => {
                          if (!isRecordDisabled) {
                            setIsMoreOpen(false);
                            void onStartRecording();
                          }
                        }}
                        className={`${groupSecondaryControls ? 'flex sm:hidden' : 'flex'} min-h-[44px] w-full px-3 rounded-lg text-xs font-semibold items-center gap-2.5 text-left ${
                          isRecordDisabled
                            ? 'text-slate-400 opacity-50 cursor-not-allowed'
                            : 'text-white hover:bg-white/10 cursor-pointer'
                        }`}
                      >
                        {renderIcon ? renderIcon('recordDot', { size: 16 }) : <CircleDotIcon size={16} />}
                        <span>Start recording</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <OverlayTooltip label="End consultation call">
              <button
                type="button"
                onClick={onEndCall}
                className="h-11 w-11 min-h-[44px] min-w-[44px] p-0 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center justify-center transition-colors shrink-0"
                style={{ boxShadow: webShadows.dangerSm }}
                aria-label="Leave or terminate call"
                title="End consultation call"
              >
                {renderIcon ? (
                  <>
                    <span className="sr-only">Leave</span>
                    {renderIcon('phoneOff', { size: 18 })}
                  </>
                ) : (
                  <>
                    <span className="sr-only">END</span>
                    <PhoneOffIcon size={18} />
                  </>
                )}
              </button>
            </OverlayTooltip>
          </div>
        </main>

        {/* In-Call Chat Drawer (Rendered conditionally) */}
        {isChatOpen && renderChatDrawer && (
          <aside
            className="fixed inset-0 z-50 sm:static sm:z-auto w-full sm:w-80 lg:w-96 sm:border-l border-slate-800 bg-slate-900 flex flex-col h-full shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0"
            style={{ boxShadow: webShadows.lg }}
          >
            {renderChatDrawer()}
          </aside>
        )}

        {/* Participants Roster Drawer (Mutually exclusive with In-Call Chat) */}
        {isParticipantsOpen && !isChatOpen && (
          <aside
            data-testid="panel-participants-roster"
            className={
              renderParticipantsDrawer
                ? 'fixed inset-0 z-50 sm:static sm:z-auto w-full sm:w-80 lg:w-96 sm:border-l border-border bg-card text-card-foreground flex flex-col h-full pb-[env(safe-area-inset-bottom)] sm:pb-0'
                : 'fixed inset-0 z-50 sm:static sm:z-auto w-full sm:w-80 lg:w-96 sm:border-l border-slate-800 bg-slate-900 flex flex-col h-full shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0'
            }
            style={renderParticipantsDrawer ? undefined : { boxShadow: webShadows.lg }}
          >
            {renderParticipantsDrawer ? (
              renderParticipantsDrawer()
            ) : (
              <>
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-100">Participants</h2>
                <span
                  className="min-w-[20px] h-5 px-1.5 rounded-full text-xs font-bold flex items-center justify-center"
                  style={{
                    backgroundColor: webColors.primary,
                    color: webColors.onPrimary
                  }}
                >
                  {totalParticipantsCount}
                </span>
              </div>
              {onToggleParticipants && (
                <button
                  type="button"
                  data-testid="btn-close-participants"
                  onClick={onToggleParticipants}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 transition-colors"
                  aria-label="Close participants roster"
                >
                  <CloseIcon size={18} />
                </button>
              )}
            </div>

            {/* Invite Link & PIN Section */}
            {(patientLink || onSharePatientLink || patientPin || onCopyPatientPin) && (
              <div className="p-4 border-b border-slate-800 space-y-3">
                <div className="space-y-1">
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Invite Link
                  </span>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-800/80 border border-slate-700">
                    <span className="text-xs font-mono text-slate-300 truncate">
                      {patientLink || 'Consultation Invite Link'}
                    </span>
                    {onSharePatientLink && (
                      <button
                        type="button"
                        data-testid="btn-roster-copy-invite"
                        onClick={handleCopyInviteFromRoster}
                        className="min-h-[44px] min-w-[44px] p-2 rounded-md bg-transparent hover:bg-slate-700/40 transition-colors flex items-center justify-center shrink-0 border-0"
                        style={{
                          color: copiedInvite ? lightColors.successText : webColors.primary
                        }}
                        aria-label={copiedInvite ? 'Copied!' : 'Copy consultation invite link'}
                        title={copiedInvite ? 'Copied!' : 'Copy consultation invite link'}
                      >
                        {copiedInvite ? (
                          <CheckIcon size={16} />
                        ) : renderIcon ? (
                          renderIcon('share', { size: 16, color: webColors.primary })
                        ) : (
                          <CopyIcon size={16} />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {patientPin && (
                  <div className="space-y-1">
                    <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Access PIN
                    </span>
                    <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-800/80 border border-slate-700">
                      <span
                        data-testid="text-roster-invite-pin"
                        className="text-sm font-mono font-bold tracking-widest text-slate-100"
                      >
                        {patientPin}
                      </span>
                      {onCopyPatientPin && (
                        <button
                          type="button"
                          data-testid="btn-roster-copy-pin"
                          onClick={handleCopyPinFromRoster}
                          className="min-h-[44px] min-w-[44px] p-2 rounded-md bg-transparent hover:bg-slate-700/40 transition-colors flex items-center justify-center shrink-0 border-0"
                          style={{
                            color: copiedPin ? lightColors.successText : webColors.primary
                          }}
                          aria-label={copiedPin ? 'Copied!' : 'Copy access PIN'}
                          title={copiedPin ? 'Copied!' : 'Copy access PIN'}
                        >
                          {copiedPin ? (
                            <CheckIcon size={16} />
                          ) : renderIcon ? (
                            renderIcon('share', { size: 16, color: webColors.primary })
                          ) : (
                            <CopyIcon size={16} />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Participants List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                In Room
              </span>

              {/* Local Participant (You) */}
              <div className="flex items-center justify-between py-2 border-b border-slate-800">
                <div>
                  <p className="text-sm font-medium text-slate-200">{selfName} (You)</p>
                  <span
                    className="inline-block mt-0.5 px-2 py-0.5 rounded text-xs font-bold"
                    style={{
                      backgroundColor: webColors.primarySubtle,
                      color: webColors.primaryDark
                    }}
                  >
                    In call
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-400">
                  <span className={isLocalSpeaking ? 'animate-pulse text-teal-400' : ''}>
                    {renderRosterMicIcon(Boolean(isMicEnabled))}
                  </span>
                  {renderRosterCamIcon(Boolean(isCameraEnabled))}
                  {isScreenSharing && renderRosterScreenIcon()}
                </div>
              </div>

              {/* Remote Participants */}
              {deduplicatedRemotes.length > 0 ? (
                deduplicatedRemotes.map((p) => {
                  const micActive = Boolean(
                    p.isMicActive ?? (p as { isMicEnabled?: boolean }).isMicEnabled
                  );
                  const camActive = Boolean(
                    p.isCameraActive ?? (p as { isCameraEnabled?: boolean }).isCameraEnabled
                  );
                  return (
                    <div key={p.identity} className="flex items-center justify-between py-2 border-b border-slate-800">
                      <div>
                        <p className="text-sm font-medium text-slate-200">{p.name}</p>
                        <span
                          className={`inline-block mt-0.5 px-2 py-0.5 rounded text-xs font-bold ${
                            p.status === 'Waiting to join'
                              ? 'bg-amber-900/60 text-amber-200'
                              : 'bg-teal-900/60 text-teal-200'
                          }`}
                        >
                          {p.status || 'In call'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-slate-400">
                        <span className={p.isSpeaking ? 'animate-pulse text-teal-400' : ''}>
                          {renderRosterMicIcon(micActive)}
                        </span>
                        {renderRosterCamIcon(camActive)}
                        {p.isScreenSharing && renderRosterScreenIcon()}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="flex items-center justify-between py-2 border-b border-slate-800">
                  <div>
                    <p className="text-sm font-medium text-slate-200">{participantName}</p>
                    <span
                      className={`inline-block mt-0.5 px-2 py-0.5 rounded text-xs font-bold ${
                        !hasRemote
                          ? 'bg-amber-900/60 text-amber-200'
                          : 'bg-teal-900/60 text-teal-200'
                      }`}
                    >
                      {hasRemote ? 'In call' : 'Waiting to join'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    {renderRosterMicIcon(Boolean(hasRemote))}
                    {renderRosterCamIcon(Boolean(hasRemote))}
                  </div>
                </div>
              )}
            </div>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
