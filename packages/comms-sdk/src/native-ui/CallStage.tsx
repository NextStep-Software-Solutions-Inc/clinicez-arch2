import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as ReactNative from 'react-native';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import {
  createShadows,
  darkColors,
  fontSizeScale,
  isLiveWebDom,
  lightColors,
  radiusScale,
  sizes,
  spaceScale
} from '@clinicez/design-tokens';
import { CallStageParticipant, CallStageProps } from './types';
import { OverlayTooltip } from './OverlayTooltip';

function resolveOnDarkSurface(c: Record<keyof typeof lightColors, string>): string {
  return c.textInverted === darkColors.textInverted ? lightColors.textInverted : c.textInverted;
}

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

export const CallStage: React.FC<CallStageProps> = ({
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
  onSwitchCamera,
  isSwitchCameraSupported = true,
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
  remoteStatusLabel,
  onEndCall,
  isE2eeActive = true,
  networkQuality = 'good',
  isLoading = false,
  error = null,
  style,
  videoOrientation = 'portrait',
  onToggleOrientation,
  isVideoMirrored = false,
  onToggleMirror,
  patientLink,
  onSharePatientLink,
  onDockCall,
  onTogglePip,
  isPipSupported,
  isPipActive = false,
  onMessagePatient,
  isRecordDisabled = false,
  recordButtonTooltip,
  groupSecondaryControls = false,
  safeAreaInsets,
  colors: colorsProp,
  shadows: shadowsProp
}) => {
  const safeTop = Math.max(0, safeAreaInsets?.top ?? 0);
  const safeBottom = Math.max(0, safeAreaInsets?.bottom ?? 0);
  const safeLeft = Math.max(0, safeAreaInsets?.left ?? 0);
  const safeRight = Math.max(0, safeAreaInsets?.right ?? 0);
  const resolvedColors = useMemo(
    () => ({ ...lightColors, ...(colorsProp ?? {}) }),
    [colorsProp]
  );
  const onDarkSurface = resolveOnDarkSurface(resolvedColors);
  const resolvedShadows = useMemo(
    () => ({ ...createShadows(resolvedColors, isLiveWebDom), ...(shadowsProp ?? {}) }),
    [resolvedColors, shadowsProp]
  );
  const styles = useMemo(
    () => createStyles(resolvedColors, resolvedShadows),
    [resolvedColors, resolvedShadows]
  );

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
  const showLocalPip =
    (isCameraEnabled || isScreenSharing) &&
    !(isLiveWebDom && renderCustomVideoSurface && !localVideoSurface);

  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedPin, setCopiedPin] = useState(false);
  const [stageWidth, setStageWidth] = useState<number>(() =>
    isLiveWebDom && typeof window !== 'undefined' && typeof window.innerWidth === 'number'
      ? window.innerWidth
      : 1024
  );
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const moreMenuWrapperRef = useRef<any>(null);
  const [showSoloWarning, setShowSoloWarning] = useState(false);
  const [soloCountdown, setSoloCountdown] = useState(Math.round(soloAutoLeaveGraceMs / 1000));
  const [soloDismissedCount, setSoloDismissedCount] = useState(0);
  const [internalCallSeconds, setInternalCallSeconds] = useState(0);
  const [isRecCollapsed, setIsRecCollapsed] = useState(false);
  const [isRecHovered, setIsRecHovered] = useState(false);
  const recLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Draggable local self-preview PiP (stage-relative left/top; null = default top-right anchor)
  const stageSurfaceRef = useRef<any>(null);
  const pipViewRef = useRef<any>(null);
  const stageLayoutRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const pipLayoutRef = useRef<{ x: number; y: number; width: number; height: number }>({
    x: 0,
    y: 0,
    width: 0,
    height: 0
  });
  const pipPositionRef = useRef<{ left: number; top: number } | null>(null);
  const pipDragStartRef = useRef<{ left: number; top: number }>({ left: 0, top: 0 });
  const pipLastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const pipDragCleanupRef = useRef<(() => void) | null>(null);
  const [pipPosition, setPipPosition] = useState<{ left: number; top: number } | null>(null);
  const [isDraggingPip, setIsDraggingPip] = useState(false);
  const [isPipHovered, setIsPipHovered] = useState(false);

  const resolveDomElement = (rawNode: any): HTMLElement | null => {
    if (!rawNode) return null;
    if (typeof rawNode.getBoundingClientRect === 'function') return rawNode as HTMLElement;
    if (rawNode.node && typeof rawNode.node.getBoundingClientRect === 'function') {
      return rawNode.node as HTMLElement;
    }
    return null;
  };

  const clampPipPosition = useCallback((rawLeft: number, rawTop: number): { left: number; top: number } => {
    const edgeMargin = 12;
    const bottomSafeInset = 84 + safeBottom;

    if (isLiveWebDom) {
      const stageEl = resolveDomElement(stageSurfaceRef.current);
      const pipEl = resolveDomElement(pipViewRef.current);
      if (stageEl && pipEl) {
        const stageRect = stageEl.getBoundingClientRect();
        const pipRect = pipEl.getBoundingClientRect();
        if (stageRect.width > 0 && stageRect.height > 0 && pipRect.width > 0 && pipRect.height > 0) {
          const minLeft = edgeMargin + safeLeft;
          const maxLeft = Math.max(minLeft, stageRect.width - pipRect.width - edgeMargin - safeRight);
          const minTop = edgeMargin + safeTop;
          const maxTop = Math.max(
            minTop,
            stageRect.height -
              pipRect.height -
              (stageRect.height > pipRect.height + bottomSafeInset + edgeMargin
                ? bottomSafeInset
                : edgeMargin)
          );
          return {
            left: Math.round(Math.min(maxLeft, Math.max(minLeft, rawLeft))),
            top: Math.round(Math.min(maxTop, Math.max(minTop, rawTop)))
          };
        }
      }
    }

    const stage = stageLayoutRef.current;
    const pip = pipLayoutRef.current;
    if (stage.width <= 0 || stage.height <= 0 || pip.width <= 0 || pip.height <= 0) {
      return { left: Math.round(rawLeft), top: Math.round(rawTop) };
    }
    const minLeft = edgeMargin + safeLeft;
    const maxLeft = Math.max(minLeft, stage.width - pip.width - edgeMargin - safeRight);
    const minTop = edgeMargin + safeTop;
    const maxTop = Math.max(
      minTop,
      stage.height -
        pip.height -
        (stage.height > pip.height + bottomSafeInset + edgeMargin ? bottomSafeInset : edgeMargin)
    );
    return {
      left: Math.round(Math.min(maxLeft, Math.max(minLeft, rawLeft))),
      top: Math.round(Math.min(maxTop, Math.max(minTop, rawTop)))
    };
  }, [safeTop, safeBottom, safeLeft, safeRight]);

  const reclampPipPosition = useCallback(() => {
    const cur = pipPositionRef.current;
    if (!cur) return;
    const next = clampPipPosition(cur.left, cur.top);
    if (next.left !== cur.left || next.top !== cur.top) {
      pipPositionRef.current = next;
      setPipPosition(next);
    }
  }, [clampPipPosition]);

  const handleResetPipPosition = useCallback(() => {
    pipDragCleanupRef.current?.();
    pipPositionRef.current = null;
    pipLastTapRef.current = null;
    setPipPosition(null);
  }, []);

  const handlePipWebPointerDown = useCallback(
    (e: any) => {
      if (!isLiveWebDom || typeof window === 'undefined') return;
      if (typeof e?.button === 'number' && e.button !== 0) return;

      const startClientX = Number(e?.clientX ?? 0);
      const startClientY = Number(e?.clientY ?? 0);
      const now = Date.now();
      const prevTap = pipLastTapRef.current;
      if (
        (typeof e?.detail === 'number' && e.detail >= 2) ||
        (prevTap &&
          now - prevTap.time < 350 &&
          Math.hypot(startClientX - prevTap.x, startClientY - prevTap.y) < 16)
      ) {
        e?.preventDefault?.();
        handleResetPipPosition();
        return;
      }

      pipDragCleanupRef.current?.();
      e?.preventDefault?.();

      const captureTarget = e?.currentTarget as HTMLElement | null;
      const pointerId = e?.pointerId;
      if (typeof pointerId === 'number') {
        try {
          captureTarget?.setPointerCapture?.(pointerId);
        } catch {
          // Ignore synthetic pointer capture rejection
        }
      }

      const stageEl = resolveDomElement(stageSurfaceRef.current);
      const pipEl = resolveDomElement(pipViewRef.current);
      let originLeft = pipPositionRef.current?.left ?? pipLayoutRef.current.x;
      let originTop = pipPositionRef.current?.top ?? pipLayoutRef.current.y;
      if (pipPositionRef.current === null && stageEl && pipEl) {
        const stageRect = stageEl.getBoundingClientRect();
        const pipRect = pipEl.getBoundingClientRect();
        originLeft = pipRect.left - stageRect.left;
        originTop = pipRect.top - stageRect.top;
      }
      let didMove = false;

      const prevUserSelect = typeof document !== 'undefined' ? document.body?.style?.userSelect : '';
      const prevCursor = typeof document !== 'undefined' ? document.body?.style?.cursor : '';
      if (typeof document !== 'undefined' && document.body?.style) {
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
      }
      setIsDraggingPip(true);

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startClientX;
        const dy = moveEvent.clientY - startClientY;
        if (!didMove && Math.hypot(dx, dy) < 3) return;
        didMove = true;
        const next = clampPipPosition(originLeft + dx, originTop + dy);
        pipPositionRef.current = next;
        setPipPosition(next);
      };

      const finishDrag = () => {
        window.removeEventListener('pointermove', onPointerMove);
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
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      window.addEventListener('blur', finishDrag);
    },
    [clampPipPosition, handleResetPipPosition]
  );

  const pipPanResponder = useMemo(() => {
    if (isLiveWebDom) return null;
    const panResponderApi = (ReactNative as any).PanResponder;
    if (typeof panResponderApi?.create !== 'function') return null;
    return panResponderApi.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_: any, gestureState: any) =>
        Math.abs(gestureState?.dx ?? 0) > 2 || Math.abs(gestureState?.dy ?? 0) > 2,
      onPanResponderGrant: () => {
        pipDragStartRef.current = {
          left: pipPositionRef.current?.left ?? pipLayoutRef.current.x,
          top: pipPositionRef.current?.top ?? pipLayoutRef.current.y
        };
        setIsDraggingPip(true);
      },
      onPanResponderMove: (_: any, gestureState: any) => {
        const dx = gestureState?.dx ?? 0;
        const dy = gestureState?.dy ?? 0;
        if (Math.hypot(dx, dy) < 3) return;
        const next = clampPipPosition(
          pipDragStartRef.current.left + dx,
          pipDragStartRef.current.top + dy
        );
        pipPositionRef.current = next;
        setPipPosition(next);
      },
      onPanResponderRelease: (_: any, gestureState: any) => {
        const dx = gestureState?.dx ?? 0;
        const dy = gestureState?.dy ?? 0;
        if (Math.hypot(dx, dy) < 6) {
          const now = Date.now();
          const prevTap = pipLastTapRef.current;
          if (prevTap && now - prevTap.time < 350) {
            handleResetPipPosition();
          } else {
            pipLastTapRef.current = { time: now, x: 0, y: 0 };
          }
        } else {
          pipLastTapRef.current = null;
        }
        setIsDraggingPip(false);
      },
      onPanResponderTerminate: () => {
        setIsDraggingPip(false);
      }
    });
  }, [clampPipPosition, handleResetPipPosition]);

  useEffect(() => {
    return () => {
      pipDragCleanupRef.current?.();
    };
  }, []);

  // Attach native DOM dblclick directly so React Native Web <View> never strips double-click reset
  useEffect(() => {
    if (!isLiveWebDom || !showLocalPip) return;
    const pipEl = resolveDomElement(pipViewRef.current);
    if (!pipEl || typeof pipEl.addEventListener !== 'function') return;
    const onDblClick = (event: Event) => {
      event.preventDefault();
      handleResetPipPosition();
    };
    pipEl.addEventListener('dblclick', onDblClick);
    return () => {
      pipEl.removeEventListener('dblclick', onDblClick);
    };
  }, [handleResetPipPosition, showLocalPip]);

  useEffect(() => {
    if (!isLiveWebDom || typeof window === 'undefined' || !showLocalPip) return;
    window.addEventListener('resize', reclampPipPosition, { passive: true });
    let ro: ResizeObserver | null = null;
    const stageEl = resolveDomElement(stageSurfaceRef.current);
    if (typeof ResizeObserver !== 'undefined' && stageEl) {
      ro = new ResizeObserver(reclampPipPosition);
      ro.observe(stageEl);
    }
    const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(reclampPipPosition) : null;
    return () => {
      window.removeEventListener('resize', reclampPipPosition);
      ro?.disconnect();
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [reclampPipPosition, showLocalPip, isChatOpen, isParticipantsOpen, videoOrientation, isScreenSharing]);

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

  const handleRecHoverIn = useCallback(() => {
    if (recLeaveTimerRef.current) {
      clearTimeout(recLeaveTimerRef.current);
      recLeaveTimerRef.current = null;
    }
    setIsRecHovered(true);
  }, []);

  const handleRecHoverOut = useCallback(() => {
    if (recLeaveTimerRef.current) {
      clearTimeout(recLeaveTimerRef.current);
    }
    recLeaveTimerRef.current = setTimeout(() => {
      setIsRecHovered(false);
      recLeaveTimerRef.current = null;
    }, 600);
  }, []);

  const handleRecToggleExpand = useCallback(() => {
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

  useEffect(() => {
    if (!isLiveWebDom || typeof window === 'undefined') return;
    const handleResize = () => {
      if (typeof window.innerWidth === 'number') {
        setStageWidth(window.innerWidth);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isCompactStage = stageWidth < 640;
  const collapseSecondary = isCompactStage || groupSecondaryControls;
  const canToggleScreenShare = Boolean(
    onToggleScreenShare && (isScreenShareSupported !== false || isScreenSharing)
  );
  const canSwitchCamera = Boolean(onSwitchCamera && isSwitchCameraSupported !== false);
  const canOfferRecordControl = Boolean(
    !isRecording &&
      onStartRecording &&
      canStartRecording &&
      recordingConsentStatus !== 'requested'
  );
  const hasGroupedSecondaryOptions = Boolean(
    canSwitchCamera ||
      onToggleOrientation ||
      onToggleMirror ||
      onDockCall ||
      (onTogglePip && isPipSupported !== false)
  );
  const hasCompactOverflowOptions = Boolean(
    (!isScreenSharing && canToggleScreenShare) || canOfferRecordControl
  );
  const hasMoreOptions = Boolean(
    (collapseSecondary && hasGroupedSecondaryOptions) ||
      (isCompactStage && hasCompactOverflowOptions)
  );
  const hasActiveMoreOption = Boolean(
    collapseSecondary && (isVideoMirrored || isPipActive)
  );

  useEffect(() => {
    if (!isMoreOpen || !isLiveWebDom || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const containerEl = resolveDomElement(moreMenuWrapperRef.current);
      if (containerEl && event.target instanceof Node && containerEl.contains(event.target)) {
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

  const renderFallbackCopyGlyph = (copied: boolean, color: string) => {
    if (copied) {
      return (
        <View style={{ width: 14, height: 14, justifyContent: 'center', alignItems: 'center' }}>
          <View
            style={{
              width: 10,
              height: 6,
              borderLeftWidth: 2,
              borderBottomWidth: 2,
              borderColor: color,
              backgroundColor: resolvedColors.transparent,
              transform: [{ rotate: '-45deg' }, { translateY: -1 }]
            }}
          />
        </View>
      );
    }
    return (
      <View style={{ width: 16, height: 16, position: 'relative' }}>
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: 10,
            height: 10,
            borderRadius: radiusScale.xs,
            borderWidth: 1.5,
            borderColor: color,
            backgroundColor: resolvedColors.transparent
          }}
        />
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            right: 0,
            width: 10,
            height: 10,
            borderRadius: radiusScale.xs,
            borderWidth: 1.5,
            borderColor: color,
            backgroundColor: resolvedColors.surfaceMuted
          }}
        />
      </View>
    );
  };

  const renderFallbackVideoOffGlyph = (color: string) => (
    <View style={{ width: 20, height: 16, justifyContent: 'center', alignItems: 'center', position: 'relative' }}>
      <View
        style={{
          width: 16,
          height: 12,
          borderRadius: radiusScale.xs,
          borderWidth: 1.5,
          borderColor: color,
          backgroundColor: resolvedColors.transparent
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: 20,
          height: 1.5,
          backgroundColor: color,
          transform: [{ rotate: '-35deg' }]
        }}
      />
    </View>
  );

  const deduplicatedRemotes = useMemo(() => {
    if (!participants || participants.length === 0) return [];
    const normalizedSelfName = (selfName || '').trim().toLowerCase();
    const seenIdentities = new Set<string>();
    const remotes: CallStageParticipant[] = [];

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
      return renderIcon(active ? 'mic' : 'micOff', {
        size: 14,
        color: active ? resolvedColors.primary : resolvedColors.textMuted
      });
    }
    return (
      <View
        accessibilityRole="image"
        accessibilityLabel={active ? 'Microphone active' : 'Microphone muted'}
        style={{
          width: 8,
          height: 12,
          borderRadius: radiusScale.xs,
          backgroundColor: active ? resolvedColors.primary : resolvedColors.textMuted,
          opacity: active ? 1 : 0.6
        }}
      />
    );
  };

  const renderRosterCamIcon = (active: boolean) => {
    if (renderIcon) {
      return renderIcon(active ? 'video' : 'videoOff', {
        size: 14,
        color: active ? resolvedColors.primary : resolvedColors.textMuted
      });
    }
    return (
      <View
        accessibilityRole="image"
        accessibilityLabel={active ? 'Camera active' : 'Camera off'}
        style={{
          width: 11,
          height: 8,
          borderRadius: radiusScale.xs,
          backgroundColor: active ? resolvedColors.primary : resolvedColors.textMuted,
          opacity: active ? 1 : 0.6
        }}
      />
    );
  };

  const renderRosterScreenIcon = () => {
    if (renderIcon) {
      return renderIcon('screenShare', {
        size: 14,
        color: resolvedColors.primary
      });
    }
    return (
      <View
        accessibilityRole="image"
        accessibilityLabel="Screen sharing active"
        style={{
          width: 12,
          height: 9,
          borderWidth: 1.5,
          borderColor: resolvedColors.primary,
          borderRadius: radiusScale.xs
        }}
      />
    );
  };

  const renderFallbackMoreGlyph = (color: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spaceScale.xxs }}>
      <View style={{ width: 4, height: 4, borderRadius: radiusScale.full, backgroundColor: color }} />
      <View style={{ width: 4, height: 4, borderRadius: radiusScale.full, backgroundColor: color }} />
      <View style={{ width: 4, height: 4, borderRadius: radiusScale.full, backgroundColor: color }} />
    </View>
  );

  const hasStageTopAlerts =
    isRecording ||
    (!isRecording && recordingConsentStatus === 'requested') ||
    networkQuality === 'poor' ||
    networkQuality === 'reconnecting';

  const isCompactDrawerOpen =
    isCompactStage &&
    ((isChatOpen && Boolean(renderChatDrawer)) || (isParticipantsOpen && !isChatOpen));

  return (
    <View
      style={[styles.container, style]}
      onLayout={(event) => {
        const nextWidth = event?.nativeEvent?.layout?.width;
        if (typeof nextWidth === 'number' && nextWidth > 0) {
          setStageWidth(nextWidth);
        }
      }}
    >
      {/* Top Header Bar */}
      {!hideHeader && (
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.roomTitle} numberOfLines={1}>
              {participantName}
            </Text>
            <View style={styles.metaRow}>
              {isE2eeActive && (
                <View style={styles.e2eeBadge}>
                  <Text style={styles.e2eeBadgeText}>E2EE Encrypted</Text>
                </View>
              )}
              <Text style={styles.roomSubtitle}>Room: {roomName || callId}</Text>
            </View>
          </View>

          {/* Workstation Action Slot */}
          <View style={styles.headerRight}>
            {renderWorkstationAction && (
              <View style={styles.workstationSlot}>
                {renderWorkstationAction()}
              </View>
            )}

            <TouchableOpacity
              style={styles.endCallHeaderButton}
              onPress={onEndCall}
              accessibilityRole="button"
              accessibilityLabel="End consultation call"
            >
              <Text style={styles.endCallHeaderText}>End Call</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Main Video View Area */}
      <View style={styles.stageBody}>
        <View
          ref={stageSurfaceRef}
          style={styles.primaryVideoSurface}
          onLayout={(event) => {
            const layout = event?.nativeEvent?.layout;
            if (layout && layout.width > 0 && layout.height > 0) {
              stageLayoutRef.current = { width: layout.width, height: layout.height };
              reclampPipPosition();
            }
          }}
        >
          {/* Live Call Duration Timer Pill (top-left) */}
          {showCallDuration && !isCompactDrawerOpen && (
            <View
              testID="call-duration-timer"
              accessibilityLabel={`Call duration ${formatDuration(effectiveCallDurationSeconds)}`}
              style={
                safeTop > 0 || safeLeft > 0
                  ? [
                      styles.callDurationPill,
                      { top: spaceScale.md + safeTop, left: spaceScale.md + safeLeft }
                    ]
                  : styles.callDurationPill
              }
              pointerEvents="none"
            >
              <View
                style={[
                  styles.callDurationDot,
                  { backgroundColor: hasRemote ? darkColors.success : darkColors.warning }
                ]}
              />
              <Text style={styles.callDurationText}>
                {formatDuration(effectiveCallDurationSeconds)}
              </Text>
            </View>
          )}

          {remoteVideoSurface ?? (
            <View testID="call-stage-remote-placeholder" style={styles.remotePlaceholderStage}>
              <View style={styles.remotePlaceholder}>
                <View style={styles.avatarCircle}>
                  <Text style={styles.avatarText}>{participantInitials}</Text>
                </View>
                <View style={styles.remoteStatusRow}>
                  {hasRemote &&
                    networkQuality !== 'reconnecting' &&
                    (renderIcon
                      ? renderIcon('videoOff', { size: 15, color: resolvedColors.textLight })
                      : renderFallbackVideoOffGlyph(resolvedColors.textLight))}
                  <Text style={styles.remoteStatusText}>
                    {remoteStatusLabel ??
                      (hasRemote
                        ? 'Camera is turned off'
                        : isCameraEnabled
                          ? 'Connected • Waiting for Patient Video Stream'
                          : 'Connected • Local Camera Paused')}
                  </Text>
                </View>
              </View>
              {participantName ? (
                <View
                  testID="remote-placeholder-nameplate"
                  pointerEvents="none"
                  style={
                    safeBottom > 0
                      ? [styles.remotePlaceholderNameplate, { bottom: 96 + safeBottom }]
                      : styles.remotePlaceholderNameplate
                  }
                >
                  <Text style={styles.remotePlaceholderNameText} numberOfLines={1}>
                    {participantName}
                  </Text>
                </View>
              ) : null}
            </View>
          )}

          {/* Solo Participant Safeguard Warning — centered dark-glass toast above media toolbar */}
          {showSoloWarning && (
            <View
              style={
                safeBottom > 0
                  ? [
                      styles.soloWarningWrapper,
                      { bottom: sizes.touchTarget + spaceScale.lg + spaceScale.lg + safeBottom }
                    ]
                  : styles.soloWarningWrapper
              }
              pointerEvents="box-none"
            >
              <View
                testID="banner-solo-participant-warning"
                style={[
                  styles.soloWarningBanner,
                  isCompactStage && styles.soloWarningBannerCompact
                ]}
              >
                <View style={styles.soloWarningContent}>
                  <View style={styles.soloWarningHeaderRow}>
                    <View style={styles.soloWarningDot} />
                    <Text style={styles.soloWarningTitle}>Are you still waiting?</Text>
                    <View style={styles.soloWarningCountdownPill}>
                      <Text style={styles.soloWarningCountdownText}>
                        Auto-leave in {soloCountdown}s
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.soloWarningText}>
                    No other participants are currently in this room.
                  </Text>
                </View>
                <View
                  style={[
                    styles.soloWarningActions,
                    isCompactStage && styles.soloWarningActionsCompact
                  ]}
                >
                  <TouchableOpacity
                    testID="btn-solo-stay"
                    style={[
                      styles.soloStayButton,
                      isCompactStage && styles.soloActionButtonCompact
                    ]}
                    onPress={handleStayInCall}
                    accessibilityRole="button"
                    accessibilityLabel="Stay in Call"
                  >
                    <Text style={styles.soloStayButtonText}>Stay in Call</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="btn-solo-leave"
                    style={[
                      styles.soloLeaveButton,
                      isCompactStage && styles.soloActionButtonCompact
                    ]}
                    onPress={handleLeaveFromSolo}
                    accessibilityRole="button"
                    accessibilityLabel="Leave Room"
                  >
                    <Text style={styles.soloLeaveButtonText}>Leave Room</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}

          {/* Screen Sharing Banner */}
          {isScreenSharing && (
            <View
              testID="banner-screen-sharing"
              style={
                safeTop > 0
                  ? [styles.screenSharingBanner, { top: spaceScale.md + safeTop }]
                  : styles.screenSharingBanner
              }
            >
              <Text style={styles.screenSharingBannerText}>You are sharing your screen</Text>
              {onToggleScreenShare && (
                <TouchableOpacity
                  style={styles.screenSharingStopButton}
                  onPress={() => void onToggleScreenShare()}
                  accessibilityRole="button"
                  accessibilityLabel="Stop Sharing"
                >
                  <Text style={styles.screenSharingStopButtonText}>Stop Sharing</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Picture-in-Picture Local Self-Preview Canvas (draggable anywhere on stage; double-click to reset) */}
          {showLocalPip && (
            <View
              ref={pipViewRef}
              testID="call-stage-local-pip"
              accessibilityLabel={`${selfName} self preview${isLocalSpeaking ? ', speaking' : ''}. Drag to move`}
              onLayout={(event) => {
                const layout = event?.nativeEvent?.layout;
                if (layout && layout.width > 0 && layout.height > 0) {
                  pipLayoutRef.current = {
                    x: layout.x,
                    y: layout.y,
                    width: layout.width,
                    height: layout.height
                  };
                }
              }}
              {...(pipPanResponder ? pipPanResponder.panHandlers : {})}
              {...(isLiveWebDom
                ? ({
                    'data-draggable': 'true',
                    'data-dragging': isDraggingPip ? 'true' : 'false',
                    draggable: false,
                    title: 'Drag to move self-preview (double-click to reset)',
                    onPointerDown: handlePipWebPointerDown,
                    onMouseEnter: () => setIsPipHovered(true),
                    onMouseLeave: () => setIsPipHovered(false)
                  } as any)
                : {})}
              style={[
                styles.pipCanvas,
                !pipPosition ? styles.pipCanvasDefaultAnchor : null,
                (isScreenSharing || videoOrientation === 'landscape')
                  ? styles.pipCanvasLandscape
                  : styles.pipCanvasPortrait,
                isCompactStage &&
                  ((isScreenSharing || videoOrientation === 'landscape')
                    ? styles.pipCanvasLandscapeCompact
                    : styles.pipCanvasPortraitCompact),
                !pipPosition && isScreenSharing ? styles.pipCanvasShareOffset : null,
                !pipPosition && (safeTop > 0 || safeRight > 0)
                  ? {
                      top: (isScreenSharing ? 56 : spaceScale.md) + safeTop,
                      right: spaceScale.md + safeRight
                    }
                  : null,
                isLocalSpeaking ? styles.pipCanvasSpeaking : null,
                isDraggingPip ? styles.pipCanvasDragging : null,
                pipPosition
                  ? {
                      left: pipPosition.left,
                      top: pipPosition.top
                    }
                  : null,
                isLiveWebDom
                  ? ({
                      cursor: isDraggingPip ? 'grabbing' : 'grab',
                      touchAction: 'none',
                      userSelect: 'none',
                      WebkitUserSelect: 'none'
                    } as any)
                  : null
              ]}
            >
              {(isPipHovered || isDraggingPip) && (
                <View pointerEvents="none" style={styles.pipDragHandle} />
              )}
              {localVideoSurface ?? (
                <View style={styles.pipPlaceholder}>
                  {renderIcon
                    ? renderIcon('videoOff', { size: 20, color: resolvedColors.textLight })
                    : renderFallbackVideoOffGlyph(resolvedColors.textLight)}
                </View>
              )}
              {selfName ? (
                <View
                  testID="local-pip-nameplate"
                  pointerEvents="none"
                  style={styles.pipNameplate}
                >
                  <Text style={styles.pipNameText} numberOfLines={1}>
                    {selfName}
                  </Text>
                </View>
              ) : null}
            </View>
          )}

          {/* Bottom Floating Media Controls Toolbar (dedicated bottom band below framed video tiles) */}
          <View
            ref={moreMenuWrapperRef}
            style={
              safeBottom > 0
                ? [styles.mediaToolbarWrapper, { bottom: spaceScale.lg + safeBottom }]
                : styles.mediaToolbarWrapper
            }
            pointerEvents="box-none"
          >
            {isMoreOpen && hasMoreOptions && (
              <View testID="popover-more-controls" style={styles.moreControlsPopover}>
                {isCompactStage && canToggleScreenShare && !isScreenSharing && (
                  <TouchableOpacity
                    testID="more-menu-screen-share"
                    style={styles.moreControlRow}
                    onPress={() => {
                      setIsMoreOpen(false);
                      void onToggleScreenShare?.();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Share screen"
                  >
                    {renderIcon
                      ? renderIcon('screenShare', { size: 16, color: onDarkSurface })
                      : null}
                    <Text style={styles.moreControlRowText}>Share screen</Text>
                  </TouchableOpacity>
                )}
                {collapseSecondary && canSwitchCamera && (
                  <TouchableOpacity
                    testID="more-menu-switch-camera"
                    style={styles.moreControlRow}
                    onPress={() => {
                      setIsMoreOpen(false);
                      void onSwitchCamera?.();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Switch camera"
                  >
                    {renderIcon
                      ? renderIcon('switchCamera', { size: 16, color: onDarkSurface })
                      : null}
                    <Text style={styles.moreControlRowText}>Switch camera</Text>
                  </TouchableOpacity>
                )}
                {collapseSecondary && onToggleOrientation && (
                  <TouchableOpacity
                    testID="more-menu-toggle-orientation"
                    style={styles.moreControlRow}
                    onPress={() => {
                      setIsMoreOpen(false);
                      void onToggleOrientation();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Toggle video orientation"
                  >
                    {renderOrientationIcon
                      ? renderOrientationIcon({
                          size: 16,
                          color: onDarkSurface,
                          orientation: videoOrientation
                        })
                      : renderIcon
                        ? renderIcon('rotate', { size: 16, color: onDarkSurface })
                        : null}
                    <Text style={styles.moreControlRowText}>
                      {videoOrientation === 'landscape' ? 'Portrait view' : 'Landscape view'}
                    </Text>
                  </TouchableOpacity>
                )}
                {collapseSecondary && onToggleMirror && (
                  <TouchableOpacity
                    testID="more-menu-toggle-mirror"
                    style={[
                      styles.moreControlRow,
                      isVideoMirrored && styles.moreControlRowActive
                    ]}
                    onPress={() => {
                      setIsMoreOpen(false);
                      void onToggleMirror();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={isVideoMirrored ? 'Unmirror my video' : 'Mirror my video'}
                  >
                    {renderMirrorIcon
                      ? renderMirrorIcon({
                          size: 16,
                          color: isVideoMirrored ? resolvedColors.onPrimary : onDarkSurface
                        })
                      : null}
                    <Text
                      style={[
                        styles.moreControlRowText,
                        isVideoMirrored && styles.moreControlRowTextActive
                      ]}
                    >
                      {isVideoMirrored ? 'Unmirror video' : 'Mirror video'}
                    </Text>
                  </TouchableOpacity>
                )}
                {collapseSecondary && onTogglePip && isPipSupported !== false && (
                  <TouchableOpacity
                    testID="more-menu-toggle-pip"
                    style={[
                      styles.moreControlRow,
                      isPipActive && styles.moreControlRowActive
                    ]}
                    onPress={() => {
                      setIsMoreOpen(false);
                      void onTogglePip();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={isPipActive ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                  >
                    {renderIcon
                      ? renderIcon('pip', {
                          size: 16,
                          color: isPipActive ? resolvedColors.onPrimary : onDarkSurface
                        })
                      : null}
                    <Text
                      style={[
                        styles.moreControlRowText,
                        isPipActive && styles.moreControlRowTextActive
                      ]}
                    >
                      {isPipActive ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                    </Text>
                  </TouchableOpacity>
                )}
                {collapseSecondary && onDockCall && (
                  <TouchableOpacity
                    testID="more-menu-dock-call"
                    style={styles.moreControlRow}
                    onPress={() => {
                      setIsMoreOpen(false);
                      void onDockCall();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Dock call and open chart"
                  >
                    {renderIcon
                      ? renderIcon('dock', { size: 16, color: onDarkSurface })
                      : null}
                    <Text style={styles.moreControlRowText}>Dock call</Text>
                  </TouchableOpacity>
                )}
                {isCompactStage && canOfferRecordControl && onStartRecording && (
                  <TouchableOpacity
                    testID="more-menu-start-recording"
                    disabled={isRecordDisabled}
                    style={[
                      styles.moreControlRow,
                      isRecordDisabled && styles.recStartButtonDisabled
                    ]}
                    onPress={() => {
                      if (!isRecordDisabled) {
                        setIsMoreOpen(false);
                        void onStartRecording();
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Start Recording"
                  >
                    {renderIcon
                      ? renderIcon('recordDot', {
                          size: 16,
                          color: isRecordDisabled ? resolvedColors.textMuted : onDarkSurface
                        })
                      : null}
                    <Text
                      style={[
                        styles.moreControlRowText,
                        isRecordDisabled && styles.recStartButtonTextDisabled
                      ]}
                    >
                      Start recording
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
            <View style={[styles.mediaToolbar, isCompactStage && styles.mediaToolbarCompact]}>
              <OverlayTooltip
                label={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
                colors={resolvedColors}
                shadows={resolvedShadows}
              >
                <TouchableOpacity
                  style={[styles.controlButton, !isMicEnabled && styles.controlButtonEmergency]}
                  onPress={onToggleMic}
                  accessibilityRole="button"
                  accessibilityLabel={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
                >
                  {renderIcon ? (
                    renderIcon(isMicEnabled ? 'mic' : 'micOff', {
                      size: 18,
                      color: onDarkSurface
                    })
                  ) : (
                    <Text
                      style={[
                        styles.controlButtonText,
                        !isMicEnabled && styles.controlButtonTextInverted
                      ]}
                    >
                      {isMicEnabled ? 'MIC' : 'MUTE'}
                    </Text>
                  )}
                </TouchableOpacity>
              </OverlayTooltip>

              <OverlayTooltip
                label={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
                colors={resolvedColors}
                shadows={resolvedShadows}
              >
                <TouchableOpacity
                  style={[styles.controlButton, !isCameraEnabled && styles.controlButtonEmergency]}
                  onPress={onToggleCamera}
                  accessibilityRole="button"
                  accessibilityLabel={isCameraEnabled ? 'Stop video' : 'Start video'}
                >
                  {renderIcon ? (
                    renderIcon(isCameraEnabled ? 'video' : 'videoOff', {
                      size: 18,
                      color: onDarkSurface
                    })
                  ) : (
                    <Text
                      style={[
                        styles.controlButtonText,
                        !isCameraEnabled && styles.controlButtonTextInverted
                      ]}
                    >
                      {isCameraEnabled ? 'CAM' : 'OFF'}
                    </Text>
                  )}
                </TouchableOpacity>
              </OverlayTooltip>

              {!collapseSecondary && canSwitchCamera && (
                <OverlayTooltip label="Switch camera" colors={resolvedColors} shadows={resolvedShadows}>
                  <TouchableOpacity
                    style={styles.controlButton}
                    onPress={() => {
                      void onSwitchCamera?.();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Switch camera"
                  >
                    {renderIcon ? (
                      renderIcon('switchCamera', { size: 18, color: onDarkSurface })
                    ) : (
                      <Text style={styles.controlButtonText}>FLIP</Text>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {!collapseSecondary && onToggleOrientation && (
                <OverlayTooltip
                  label={
                    videoOrientation === 'landscape'
                      ? 'Switch to portrait view'
                      : 'Switch to landscape view'
                  }
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    testID="btn-toggle-orientation"
                    style={styles.controlButton}
                    onPress={onToggleOrientation}
                    accessibilityRole="button"
                    accessibilityLabel="Toggle video orientation"
                  >
                    {renderOrientationIcon ? (
                      renderOrientationIcon({
                        size: 18,
                        color: onDarkSurface,
                        orientation: videoOrientation
                      })
                    ) : renderIcon ? (
                      renderIcon('rotate', { size: 18, color: onDarkSurface })
                    ) : (
                      <Text style={styles.controlButtonText}>
                        {videoOrientation === 'landscape' ? 'PORTRAIT' : 'LANDSCAPE'}
                      </Text>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {!collapseSecondary && onToggleMirror && (
                <OverlayTooltip
                  label={isVideoMirrored ? 'Unmirror my video' : 'Mirror my video'}
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    testID="btn-toggle-mirror"
                    style={[styles.controlButton, isVideoMirrored && styles.controlButtonActive]}
                    onPress={onToggleMirror}
                    accessibilityRole="button"
                    accessibilityLabel={isVideoMirrored ? 'Unmirror my video' : 'Mirror my video'}
                  >
                    {renderMirrorIcon ? (
                      renderMirrorIcon({
                        size: 18,
                        color: isVideoMirrored ? resolvedColors.onPrimary : onDarkSurface
                      })
                    ) : (
                      <Text
                        style={[
                          styles.controlButtonText,
                          isVideoMirrored && styles.controlButtonTextActive
                        ]}
                      >
                        MIRROR
                      </Text>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {canToggleScreenShare && (!isCompactStage || isScreenSharing) && (
                <OverlayTooltip
                  label={isScreenSharing ? 'Stop screen share' : 'Share screen'}
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    style={[styles.controlButton, isScreenSharing && styles.controlButtonActive]}
                    onPress={onToggleScreenShare}
                    accessibilityRole="button"
                    accessibilityLabel={isScreenSharing ? 'Stop screen sharing' : 'Start screen sharing'}
                  >
                    {renderIcon ? (
                      renderIcon(isScreenSharing ? 'screenShareOff' : 'screenShare', {
                        size: 18,
                        color: isScreenSharing ? resolvedColors.onPrimary : onDarkSurface
                      })
                    ) : (
                      <Text
                        style={[
                          styles.controlButtonText,
                          isScreenSharing && styles.controlButtonTextActive
                        ]}
                      >
                        {isScreenSharing ? 'SHARING' : 'SHARE'}
                      </Text>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {!collapseSecondary && onDockCall && (
                <OverlayTooltip label="Dock call and open chart" colors={resolvedColors} shadows={resolvedShadows}>
                  <TouchableOpacity
                    testID="btn-dock-call"
                    style={styles.controlButton}
                    onPress={onDockCall}
                    accessibilityRole="button"
                    accessibilityLabel="Dock call and open chart"
                  >
                    {renderIcon ? (
                      renderIcon('dock', { size: 18, color: onDarkSurface })
                    ) : (
                      <Text style={styles.controlButtonText}>DOCK</Text>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {!collapseSecondary && onTogglePip && isPipSupported !== false && (
                <OverlayTooltip
                  label={
                    isPipActive
                      ? 'Exit picture-in-picture & return'
                      : 'Minimize to picture-in-picture'
                  }
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    testID="btn-toggle-pip"
                    style={[styles.controlButton, isPipActive && styles.controlButtonActive]}
                    onPress={onTogglePip}
                    accessibilityRole="button"
                    accessibilityLabel={isPipActive ? 'Exit picture in picture' : 'Toggle picture in picture'}
                  >
                    {renderIcon ? (
                      renderIcon('pip', {
                        size: 18,
                        color: isPipActive ? resolvedColors.onPrimary : onDarkSurface
                      })
                    ) : (
                      <Text
                        style={[
                          styles.controlButtonText,
                          isPipActive && styles.controlButtonTextActive
                        ]}
                      >
                        PIP
                      </Text>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {onToggleChat && (
                <OverlayTooltip
                  label={isChatOpen ? 'Hide in-call chat' : 'Open in-call chat'}
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    testID="btn-toggle-chat"
                    style={[styles.controlButton, isChatOpen && styles.controlButtonActive]}
                    onPress={onToggleChat}
                    accessibilityRole="button"
                    accessibilityLabel="Toggle in-call chat"
                  >
                    {renderIcon ? (
                      renderIcon('chat', {
                        size: 18,
                        color: isChatOpen ? resolvedColors.onPrimary : onDarkSurface
                      })
                    ) : (
                      <Text
                        style={[
                          styles.controlButtonText,
                          isChatOpen && styles.controlButtonTextActive
                        ]}
                      >
                        {unreadChatCount > 0 ? `CHAT (${unreadChatCount})` : 'CHAT'}
                      </Text>
                    )}
                    {renderIcon && unreadChatCount > 0 && (
                      <View testID="badge-unread-chat" style={styles.chatUnreadBadge}>
                        <Text style={styles.chatUnreadBadgeText}>
                          {unreadChatCount > 99 ? '99+' : String(unreadChatCount)}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {onToggleParticipants && (
                <OverlayTooltip
                  label={isParticipantsOpen ? 'Hide participants' : 'Open participants'}
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    testID="btn-toggle-participants"
                    style={[styles.controlButton, isParticipantsOpen && styles.controlButtonActive]}
                    onPress={onToggleParticipants}
                    accessibilityRole="button"
                    accessibilityLabel="Toggle participants roster"
                  >
                    {renderParticipantsIcon ? (
                      renderParticipantsIcon({
                        size: 18,
                        color: isParticipantsOpen ? resolvedColors.onPrimary : onDarkSurface
                      })
                    ) : (
                      <Text
                        style={[
                          styles.controlButtonText,
                          isParticipantsOpen && styles.controlButtonTextActive
                        ]}
                      >
                        USERS
                      </Text>
                    )}
                    <View testID="badge-participants-count" style={styles.chatUnreadBadge}>
                      <Text style={styles.chatUnreadBadgeText}>
                        {totalParticipantsCount}
                      </Text>
                    </View>
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {!isCompactStage && canOfferRecordControl && onStartRecording && (
                <OverlayTooltip
                  label={
                    recordButtonTooltip ||
                    (isRecordDisabled
                      ? 'Waiting for patient to join before recording'
                      : 'Start call recording')
                  }
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    testID="btn-start-recording"
                    style={[
                      styles.recStartButton,
                      isRecordDisabled && styles.recStartButtonDisabled
                    ]}
                    onPress={() => {
                      if (!isRecordDisabled) {
                        void onStartRecording();
                      }
                    }}
                    disabled={isRecordDisabled}
                    accessibilityRole="button"
                    accessibilityLabel="Start Recording"
                  >
                    {renderIcon ? (
                      renderIcon('recordDot', {
                        size: 18,
                        color: isRecordDisabled ? resolvedColors.textMuted : onDarkSurface
                      })
                    ) : (
                      <Text
                        style={[
                          styles.recStartButtonText,
                          isRecordDisabled && styles.recStartButtonTextDisabled
                        ]}
                      >
                        REC
                      </Text>
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              {hasMoreOptions && (
                <OverlayTooltip
                  label={isMoreOpen ? 'Close more options' : 'More options'}
                  colors={resolvedColors}
                  shadows={resolvedShadows}
                >
                  <TouchableOpacity
                    testID="btn-toggle-more-controls"
                    style={[styles.controlButton, isMoreOpen && styles.controlButtonActive]}
                    onPress={() => setIsMoreOpen((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityLabel="More call controls"
                  >
                    {renderFallbackMoreGlyph(isMoreOpen ? resolvedColors.onPrimary : onDarkSurface)}
                    {hasActiveMoreOption && !isMoreOpen && (
                      <View testID="badge-more-active" style={styles.moreActiveDot} />
                    )}
                  </TouchableOpacity>
                </OverlayTooltip>
              )}

              <OverlayTooltip label="End consultation call" colors={resolvedColors} shadows={resolvedShadows}>
                <TouchableOpacity
                  style={styles.endCallButton}
                  onPress={onEndCall}
                  accessibilityRole="button"
                  accessibilityLabel="Leave or terminate call"
                >
                  {renderIcon ? (
                    renderIcon('phoneOff', { size: 18, color: onDarkSurface })
                  ) : (
                    <Text style={styles.endCallButtonText}>END</Text>
                  )}
                </TouchableOpacity>
              </OverlayTooltip>
            </View>
          </View>

          {/* Overlaid Recording / Consent / Network Quality Alerts (zero frame shifting) */}
          {hasStageTopAlerts && !isCompactDrawerOpen && (
            <View
              testID="call-stage-alerts-overlay"
              pointerEvents="box-none"
              style={[
                styles.stageAlertsOverlay,
                isCompactStage && styles.stageAlertsOverlayCompact,
                (safeTop > 0 || safeLeft > 0 || safeRight > 0)
                  ? {
                      top: (isCompactStage ? 52 : spaceScale.md) + safeTop,
                      left: spaceScale.md + safeLeft,
                      right: spaceScale.md + safeRight
                    }
                  : null
              ]}
            >
              {isRecording && (
                <View
                  testID="banner-recording-active"
                  style={[
                    styles.recBanner,
                    isRecExpanded && onStopRecording && canStopRecording
                      ? styles.recBannerWithAction
                      : styles.recBannerBalanced
                  ]}
                  {...(isLiveWebDom
                    ? ({
                        'data-collapsed': isRecExpanded ? 'false' : 'true',
                        onMouseEnter: handleRecHoverIn,
                        onMouseLeave: handleRecHoverOut
                      } as any)
                    : {})}
                >
                  <TouchableOpacity
                    testID="btn-toggle-rec-pill"
                    activeOpacity={0.85}
                    onPress={handleRecToggleExpand}
                    style={styles.recCoreTrigger}
                    accessibilityRole="button"
                    accessibilityLabel={`Recording ${formatDuration(recordingDurationSeconds)}${isRecExpanded ? ', tap to minimize' : ', tap or hover to expand'}`}
                  >
                    <View style={styles.recDot} />
                    {isLiveWebDom
                      ? React.createElement(
                          'div',
                          {
                            style: {
                              display: 'grid',
                              gridTemplateColumns: isRecExpanded ? '1fr' : '0fr',
                              alignItems: 'center',
                              height: '100%',
                              opacity: isRecExpanded ? 1 : 0,
                              transition:
                                'grid-template-columns 480ms cubic-bezier(0.4, 0, 0.2, 1), opacity 360ms cubic-bezier(0.4, 0, 0.2, 1)'
                            }
                          },
                          React.createElement(
                            'div',
                            {
                              style: {
                                overflow: 'hidden',
                                minWidth: 0,
                                display: 'flex',
                                alignItems: 'center',
                                whiteSpace: 'nowrap',
                                height: '100%'
                              }
                            },
                            <Text style={[styles.recText, styles.recTextPadded]}>REC</Text>
                          )
                        )
                      : isRecExpanded && <Text style={[styles.recText, styles.recTextPadded]}>REC</Text>}
                    <Text style={[styles.recTimer, styles.recTimerPadded]}>
                      {formatDuration(recordingDurationSeconds)}
                    </Text>
                  </TouchableOpacity>

                  {isLiveWebDom
                    ? React.createElement(
                        'div',
                        {
                          style: {
                            display: 'grid',
                            gridTemplateColumns: isRecExpanded ? '1fr' : '0fr',
                            alignItems: 'center',
                            height: '100%',
                            opacity: isRecExpanded ? 1 : 0,
                            pointerEvents: isRecExpanded ? 'auto' : 'none',
                            transition:
                              'grid-template-columns 480ms cubic-bezier(0.4, 0, 0.2, 1), opacity 360ms cubic-bezier(0.4, 0, 0.2, 1)'
                          }
                        },
                        React.createElement(
                          'div',
                          {
                            style: {
                              overflow: 'hidden',
                              minWidth: 0,
                              display: 'flex',
                              flexDirection: 'row',
                              alignItems: 'center',
                              whiteSpace: 'nowrap',
                              height: '100%'
                            }
                          },
                          !isCompactStage && (
                            <Text style={styles.recLabel} numberOfLines={1}>
                              Recording in progress
                            </Text>
                          ),
                          onStopRecording && canStopRecording && (
                            <TouchableOpacity
                              testID="btn-stop-recording"
                              style={styles.stopRecButton}
                              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                              onPress={onStopRecording}
                              accessibilityRole="button"
                              accessibilityLabel="Stop recording consultation"
                            >
                              <Text style={styles.stopRecButtonText} numberOfLines={1}>
                                Stop Recording
                              </Text>
                            </TouchableOpacity>
                          )
                        )
                      )
                    : isRecExpanded && (
                        <View style={styles.recDetailsRow}>
                          {!isCompactStage && (
                            <Text style={styles.recLabel} numberOfLines={1}>
                              Recording in progress
                            </Text>
                          )}
                          {onStopRecording && canStopRecording && (
                            <TouchableOpacity
                              testID="btn-stop-recording"
                              style={styles.stopRecButton}
                              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                              onPress={onStopRecording}
                              accessibilityRole="button"
                              accessibilityLabel="Stop recording consultation"
                            >
                              <Text style={styles.stopRecButtonText} numberOfLines={1}>
                                Stop Recording
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                </View>
              )}

              {!isRecording && recordingConsentStatus === 'requested' && (
                <View testID="banner-recording-consent-pending" style={styles.consentBanner}>
                  <View style={styles.consentPendingDot} />
                  <Text style={styles.consentBannerText}>Awaiting patient recording consent</Text>
                  {onApproveConsentPreview && (
                    <TouchableOpacity
                      style={styles.approvePreviewButton}
                      onPress={onApproveConsentPreview}
                      accessibilityRole="button"
                      accessibilityLabel="Approve recording consent in local preview"
                    >
                      <Text style={styles.approvePreviewButtonText}>Approve Preview</Text>
                    </TouchableOpacity>
                  )}
                  {onCancelRecordingRequest && (
                    <TouchableOpacity
                      testID="btn-cancel-recording-request"
                      style={styles.cancelConsentButton}
                      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                      onPress={() => void onCancelRecordingRequest()}
                      accessibilityRole="button"
                      accessibilityLabel="Cancel recording request"
                    >
                      <Text style={styles.cancelConsentButtonText}>Cancel</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {(networkQuality === 'poor' || networkQuality === 'reconnecting') && (
                <View
                  testID="banner-network-quality"
                  style={[
                    styles.networkBanner,
                    networkQuality === 'reconnecting' && styles.networkBannerCritical
                  ]}
                  accessibilityRole="alert"
                >
                  <Text
                    style={[
                      styles.networkBannerText,
                      networkQuality === 'reconnecting' && styles.networkBannerTextCritical
                    ]}
                  >
                    {networkQuality === 'reconnecting'
                      ? 'Connection Interrupted — Reconnecting video stream (audio prioritized)...'
                      : 'Weak Network Connection — Video quality reduced to preserve audio.'}
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>

        {/* In-Call Chat Drawer (Rendered conditionally) */}
        {isChatOpen && renderChatDrawer && (
          <View
            testID="panel-in-call-chat"
            style={[
              styles.chatDrawerContainer,
              isCompactStage && styles.drawerOverlayCompact
            ]}
          >
            {renderChatDrawer()}
          </View>
        )}

        {/* Participants Roster Drawer (Mutually exclusive with In-Call Chat) */}
        {isParticipantsOpen && !isChatOpen && (
          <View
            testID="panel-participants-roster"
            style={[
              styles.rosterContainer,
              isCompactStage && styles.drawerOverlayCompact
            ]}
          >
            {renderParticipantsDrawer ? (
              renderParticipantsDrawer()
            ) : (
              <>
            <View style={styles.rosterHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spaceScale.xs }}>
                <Text style={styles.rosterTitle}>Participants</Text>
                <View style={styles.chatUnreadBadgeInline}>
                  <Text style={styles.chatUnreadBadgeInlineText}>{totalParticipantsCount}</Text>
                </View>
              </View>
              {onToggleParticipants && (
                <TouchableOpacity
                  testID="btn-close-participants"
                  style={styles.rosterCloseButton}
                  onPress={onToggleParticipants}
                  accessibilityRole="button"
                  accessibilityLabel="Close participants roster"
                >
                  <View style={{ width: 14, height: 14, justifyContent: 'center', alignItems: 'center' }}>
                    <View
                      style={{
                        position: 'absolute',
                        width: 14,
                        height: 2,
                        backgroundColor: resolvedColors.textMuted,
                        borderRadius: radiusScale.xs,
                        transform: [{ rotate: '45deg' }]
                      }}
                    />
                    <View
                      style={{
                        position: 'absolute',
                        width: 14,
                        height: 2,
                        backgroundColor: resolvedColors.textMuted,
                        borderRadius: radiusScale.xs,
                        transform: [{ rotate: '-45deg' }]
                      }}
                    />
                  </View>
                </TouchableOpacity>
              )}
            </View>

            {/* Invite Link & PIN Section */}
            {(patientLink || onSharePatientLink || patientPin || onCopyPatientPin) && (
              <View style={styles.rosterSection}>
                <Text style={styles.rosterSectionTitle}>Invite Link</Text>
                <View style={styles.rosterInviteRow}>
                  <Text style={styles.rosterInviteText} numberOfLines={1} ellipsizeMode="middle">
                    {patientLink || 'Consultation Invite Link'}
                  </Text>
                  {onSharePatientLink && (
                    <TouchableOpacity
                      testID="btn-roster-copy-invite"
                      style={styles.rosterCopyButton}
                      onPress={handleCopyInviteFromRoster}
                      accessibilityRole="button"
                      accessibilityLabel={copiedInvite ? 'Copied!' : 'Copy consultation invite link'}
                    >
                      {copiedInvite ? (
                        renderFallbackCopyGlyph(true, resolvedColors.successText)
                      ) : renderIcon ? (
                        renderIcon('share', { size: 16, color: resolvedColors.primary })
                      ) : (
                        renderFallbackCopyGlyph(false, resolvedColors.primary)
                      )}
                    </TouchableOpacity>
                  )}
                </View>

                {patientPin && (
                  <>
                    <Text style={[styles.rosterSectionTitle, { marginTop: spaceScale.xs }]}>Access PIN</Text>
                    <View style={styles.rosterPinRow}>
                      <Text testID="text-roster-invite-pin" style={styles.rosterPinValue}>
                        {patientPin}
                      </Text>
                      {onCopyPatientPin && (
                        <TouchableOpacity
                          testID="btn-roster-copy-pin"
                          style={styles.rosterCopyButton}
                          onPress={handleCopyPinFromRoster}
                          accessibilityRole="button"
                          accessibilityLabel={copiedPin ? 'Copied!' : 'Copy access PIN'}
                        >
                          {copiedPin ? (
                            renderFallbackCopyGlyph(true, resolvedColors.successText)
                          ) : renderIcon ? (
                            renderIcon('share', { size: 16, color: resolvedColors.primary })
                          ) : (
                            renderFallbackCopyGlyph(false, resolvedColors.primary)
                          )}
                        </TouchableOpacity>
                      )}
                    </View>
                  </>
                )}
              </View>
            )}

            {/* Participants List */}
            <ScrollView style={styles.rosterList}>
              <Text style={styles.rosterSectionTitle}>In Room</Text>

              {/* Local Participant (You) */}
              <View style={styles.rosterParticipantItem}>
                <View>
                  <Text style={styles.rosterParticipantName}>{selfName} (You)</Text>
                  <Text style={styles.rosterParticipantStatusBadge}>In call</Text>
                </View>
                <View style={styles.rosterStatusIcons}>
                  {renderRosterMicIcon(isMicEnabled)}
                  {renderRosterCamIcon(isCameraEnabled)}
                  {isScreenSharing && renderRosterScreenIcon()}
                </View>
              </View>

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
                    <View key={p.identity} style={styles.rosterParticipantItem}>
                      <View>
                        <Text style={styles.rosterParticipantName}>{p.name}</Text>
                        <Text
                          style={[
                            styles.rosterParticipantStatusBadge,
                            p.status === 'Waiting to join' && {
                              backgroundColor: resolvedColors.warningBg,
                              color: resolvedColors.warningText
                            }
                          ]}
                        >
                          {p.status || 'In call'}
                        </Text>
                      </View>
                      <View style={styles.rosterStatusIcons}>
                        {renderRosterMicIcon(micActive)}
                        {renderRosterCamIcon(camActive)}
                        {p.isScreenSharing && renderRosterScreenIcon()}
                      </View>
                    </View>
                  );
                })
              ) : (
                <View style={styles.rosterParticipantItem}>
                  <View>
                    <Text style={styles.rosterParticipantName}>{participantName}</Text>
                    <Text
                      style={[
                        styles.rosterParticipantStatusBadge,
                        !hasRemote && {
                          backgroundColor: resolvedColors.warningBg,
                          color: resolvedColors.warningText
                        }
                      ]}
                    >
                      {hasRemote ? 'In call' : 'Waiting to join'}
                    </Text>
                  </View>
                  <View style={styles.rosterStatusIcons}>
                    {renderRosterMicIcon(hasRemote)}
                    {renderRosterCamIcon(hasRemote)}
                  </View>
                </View>
              )}
            </ScrollView>
              </>
            )}
          </View>
        )}
      </View>
    </View>
  );
};

function createStyles(
  c: Record<keyof typeof lightColors, string>,
  s: ReturnType<typeof createShadows>
) {
  const onDark = resolveOnDarkSurface(c);
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.surfaceInverse
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spaceScale.md,
    paddingVertical: spaceScale.sm,
    backgroundColor: c.surfaceInverse,
    borderBottomWidth: 1,
    borderBottomColor: c.borderDark,
    ...s.sm
  },
  headerLeft: {
    flex: 1,
    marginRight: spaceScale.md
  },
  roomTitle: {
    fontSize: fontSizeScale.md,
    fontWeight: '700',
    color: c.textInverted
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.xs,
    marginTop: spaceScale.xxs
  },
  e2eeBadge: {
    backgroundColor: c.routine,
    paddingHorizontal: spaceScale.xs,
    paddingVertical: spaceScale.xxs,
    borderRadius: radiusScale.xs
  },
  e2eeBadgeText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: c.onPrimary
  },
  roomSubtitle: {
    fontSize: fontSizeScale.xs,
    color: c.textLight
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.xs
  },
  workstationSlot: {
    marginRight: spaceScale.xs
  },
  endCallHeaderButton: {
    minHeight: sizes.touchTarget,
    paddingHorizontal: spaceScale.md,
    backgroundColor: c.emergency,
    borderRadius: radiusScale.sm,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.dangerSm
  },
  endCallHeaderText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: onDark
  },
  stageAlertsOverlay: {
    position: 'absolute',
    top: spaceScale.md,
    left: spaceScale.md,
    right: spaceScale.md,
    zIndex: 30,
    gap: spaceScale.sm,
    ...(isLiveWebDom
      ? {
          paddingTop: 'env(safe-area-inset-top)' as any
        }
      : {})
  },
  stageAlertsOverlayCompact: {
    top: 52
  },
  recBanner: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    height: 36,
    minHeight: 36,
    maxHeight: 36,
    maxWidth: 520,
    overflow: 'hidden',
    backgroundColor: isLiveWebDom ? darkColors.overlay : darkColors.surface,
    borderColor: darkColors.borderDark,
    borderWidth: sizes.borderWidth,
    borderRadius: radiusScale.full,
    paddingLeft: spaceScale.md,
    paddingRight: spaceScale.md,
    paddingVertical: 0,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(16px)' as any,
          WebkitBackdropFilter: 'blur(16px)' as any,
          transition: 'padding-right 480ms cubic-bezier(0.4, 0, 0.2, 1)' as any
        }
      : {}),
    ...s.lg
  },
  recBannerBalanced: {
    paddingRight: spaceScale.md
  },
  recBannerWithAction: {
    paddingRight: spaceScale.xs
  },
  recCoreTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%'
  },
  recDetailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%'
  },
  recDot: {
    width: 8,
    height: 8,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.emergency
  },
  recText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: darkColors.emergencyText
  },
  recTextPadded: {
    paddingLeft: spaceScale.sm
  },
  recTimer: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.text,
    fontVariant: ['tabular-nums']
  },
  recTimerPadded: {
    paddingLeft: spaceScale.sm
  },
  recLabel: {
    paddingLeft: spaceScale.sm + 2,
    fontSize: fontSizeScale.xs,
    fontWeight: '500',
    color: darkColors.textSecondary
  },
  stopRecButton: {
    marginLeft: spaceScale.sm + 2,
    height: 28,
    minHeight: 28,
    paddingHorizontal: spaceScale.md,
    paddingVertical: 0,
    backgroundColor: darkColors.emergency,
    borderRadius: radiusScale.full,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.dangerSm
  },
  stopRecButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: onDark
  },
  consentBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    maxWidth: 520,
    gap: spaceScale.sm,
    backgroundColor: isLiveWebDom ? darkColors.overlay : darkColors.surface,
    borderColor: darkColors.warningBorder,
    borderWidth: sizes.borderWidth,
    borderRadius: radiusScale.full,
    paddingLeft: spaceScale.md,
    paddingRight: spaceScale.xs + 2,
    paddingVertical: spaceScale.xs,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(16px)' as any,
          WebkitBackdropFilter: 'blur(16px)' as any
        }
      : {}),
    ...s.lg
  },
  consentPendingDot: {
    width: 8,
    height: 8,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.warning
  },
  consentBannerText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.warningText,
    paddingRight: spaceScale.xs
  },
  cancelConsentButton: {
    height: 28,
    minHeight: 28,
    paddingHorizontal: spaceScale.md,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.surfaceMuted,
    borderWidth: sizes.borderWidth,
    borderColor: darkColors.borderDark,
    justifyContent: 'center',
    alignItems: 'center'
  },
  cancelConsentButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.text
  },
  networkBanner: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 520,
    backgroundColor: isLiveWebDom ? darkColors.overlay : darkColors.surface,
    borderColor: darkColors.warningBorder,
    borderWidth: sizes.borderWidth,
    borderRadius: radiusScale.full,
    paddingHorizontal: spaceScale.md,
    paddingVertical: 7,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(16px)' as any,
          WebkitBackdropFilter: 'blur(16px)' as any
        }
      : {}),
    ...s.lg
  },
  networkBannerCritical: {
    backgroundColor: isLiveWebDom ? darkColors.overlay : darkColors.surface,
    borderColor: darkColors.emergencyBorder
  },
  networkBannerText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.warningText,
    textAlign: 'center'
  },
  networkBannerTextCritical: {
    color: darkColors.emergencyText
  },
  approvePreviewButton: {
    minHeight: 32,
    paddingHorizontal: spaceScale.md,
    backgroundColor: darkColors.warning,
    borderRadius: radiusScale.full,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.sm
  },
  approvePreviewButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: darkColors.textInverted
  },
  stageBody: {
    flex: 1,
    flexDirection: 'row',
    position: 'relative'
  },
  primaryVideoSurface: {
    flex: 1,
    position: 'relative',
    backgroundColor: c.surfaceInverse,
    justifyContent: 'center',
    alignItems: 'center'
  },
  callDurationPill: {
    position: 'absolute',
    top: spaceScale.md,
    left: spaceScale.md,
    zIndex: 25,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm,
    backgroundColor: isLiveWebDom ? darkColors.overlay : darkColors.surface,
    borderColor: darkColors.borderDark,
    borderWidth: sizes.borderWidth,
    borderRadius: radiusScale.full,
    paddingHorizontal: spaceScale.md,
    paddingVertical: 6,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(12px)' as any,
          WebkitBackdropFilter: 'blur(12px)' as any
        }
      : {}),
    ...s.sm
  },
  callDurationDot: {
    width: 7,
    height: 7,
    borderRadius: radiusScale.full
  },
  callDurationText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.text,
    fontVariant: ['tabular-nums']
  },
  remotePlaceholderStage: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center'
  },
  remotePlaceholder: {
    alignItems: 'center',
    padding: spaceScale.xl
  },
  avatarCircle: {
    width: sizes.avatarLg,
    height: sizes.avatarLg,
    borderRadius: radiusScale.full,
    backgroundColor: c.primary,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spaceScale.md
  },
  avatarText: {
    fontSize: fontSizeScale['2xl'],
    fontWeight: '700',
    color: c.onPrimary
  },
  remotePlaceholderText: {
    fontSize: fontSizeScale.lg,
    fontWeight: '700',
    color: c.textInverted,
    marginBottom: spaceScale.xxs
  },
  remotePlaceholderNameplate: {
    position: 'absolute',
    left: spaceScale.lg,
    bottom: 96,
    maxWidth: '72%',
    paddingHorizontal: spaceScale.sm,
    paddingVertical: spaceScale.xs,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.overlay,
    borderWidth: sizes.borderWidth,
    borderColor: darkColors.borderDark,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(12px)' as any,
          WebkitBackdropFilter: 'blur(12px)' as any
        }
      : {})
  },
  remotePlaceholderNameText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.text
  },
  pipNameplate: {
    position: 'absolute',
    left: spaceScale.xs,
    bottom: spaceScale.xs,
    maxWidth: '88%',
    paddingHorizontal: spaceScale.xs + 2,
    paddingVertical: 2,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.overlay,
    borderWidth: sizes.borderWidth,
    borderColor: darkColors.borderDark,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(10px)' as any,
          WebkitBackdropFilter: 'blur(10px)' as any
        }
      : {})
  },
  pipNameText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.text
  },
  remoteStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spaceScale.xs
  },
  remoteStatusText: {
    fontSize: fontSizeScale.xs,
    color: c.textLight
  },
  placeholderActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spaceScale.sm,
    marginTop: spaceScale.lg
  },
  placeholderPrimaryButton: {
    minHeight: sizes.touchTarget,
    paddingHorizontal: spaceScale.md,
    borderRadius: radiusScale.sm,
    backgroundColor: c.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spaceScale.xs,
    ...s.brandSm
  },
  placeholderSecondaryButton: {
    minHeight: sizes.touchTarget,
    paddingHorizontal: spaceScale.md,
    borderRadius: radiusScale.sm,
    backgroundColor: c.overlay,
    borderColor: c.primaryBorder,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spaceScale.xs,
    ...s.brandSubtle
  },
  placeholderButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: c.onPrimary
  },
  pipCanvas: {
    position: 'absolute',
    zIndex: 20,
    borderRadius: radiusScale.md,
    backgroundColor: c.surfaceHighlight,
    borderWidth: 2,
    borderColor: c.borderDark,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    ...(isLiveWebDom
      ? {
          transition: 'border-color 220ms ease, box-shadow 220ms ease' as any
        }
      : {}),
    ...s.lg
  },
  pipCanvasDefaultAnchor: {
    top: spaceScale.md,
    right: spaceScale.md
  },
  pipCanvasSoloOffset: {
    top: 120
  },
  pipCanvasShareOffset: {
    top: 56
  },
  pipCanvasSpeaking: {
    borderColor: darkColors.primary,
    ...(isLiveWebDom
      ? {
          boxShadow: `0 0 0 2px ${darkColors.primaryBorder}, 0 0 18px ${darkColors.primary}` as any
        }
      : {}),
    ...s.brandSm
  },
  pipCanvasDragging: {
    zIndex: 26
  },
  pipDragHandle: {
    position: 'absolute',
    top: spaceScale.xs,
    alignSelf: 'center',
    zIndex: 10,
    width: 28,
    height: 4,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.text,
    opacity: 0.65
  },
  pipCanvasPortrait: {
    width: 105,
    aspectRatio: 3 / 4
  },
  pipCanvasPortraitCompact: {
    width: 84
  },
  pipCanvasLandscape: {
    width: 140,
    aspectRatio: 16 / 9
  },
  pipCanvasLandscapeCompact: {
    width: 112
  },
  pipPlaceholder: {
    padding: spaceScale.xs,
    alignItems: 'center'
  },
  pipLabel: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: c.text
  },
  mediaToolbarWrapper: {
    position: 'absolute',
    bottom: spaceScale.lg,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    ...(isLiveWebDom
      ? {
          zIndex: 30,
          paddingBottom: 'env(safe-area-inset-bottom)' as any
        }
      : {})
  },
  mediaToolbar: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: '100%',
    gap: spaceScale.sm
  },
  mediaToolbarCompact: {
    gap: spaceScale.xs
  },
  moreControlsPopover: {
    marginBottom: spaceScale.sm,
    minWidth: 212,
    borderRadius: radiusScale.lg,
    backgroundColor: isLiveWebDom ? darkColors.overlay : darkColors.surface,
    borderWidth: sizes.borderWidth,
    borderColor: darkColors.borderDark,
    padding: spaceScale.xs,
    gap: spaceScale.xxs,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(16px)' as any,
          WebkitBackdropFilter: 'blur(16px)' as any
        }
      : {}),
    ...s.lg
  },
  moreControlRow: {
    minHeight: sizes.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm,
    paddingHorizontal: spaceScale.md,
    borderRadius: radiusScale.sm
  },
  moreControlRowActive: {
    backgroundColor: c.primary
  },
  moreControlRowText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: onDark
  },
  moreControlRowTextActive: {
    color: c.onPrimary
  },
  moreActiveDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 8,
    height: 8,
    borderRadius: radiusScale.full,
    backgroundColor: c.primary
  },
  controlButton: {
    width: sizes.touchTarget,
    height: sizes.touchTarget,
    minWidth: sizes.touchTarget,
    minHeight: sizes.touchTarget,
    borderRadius: radiusScale.full,
    backgroundColor: c.overlay,
    borderWidth: sizes.borderWidth,
    borderColor: c.borderDark,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 0,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(10px)' as any,
          WebkitBackdropFilter: 'blur(10px)' as any
        }
      : {}),
    ...s.brandSubtle
  },
  controlButtonActive: {
    backgroundColor: c.primary,
    borderColor: c.transparent,
    ...s.brandSm
  },
  controlButtonEmergency: {
    backgroundColor: c.emergency,
    borderColor: c.transparent,
    ...s.dangerSm
  },
  controlButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: onDark
  },
  controlButtonTextInverted: {
    color: onDark
  },
  controlButtonTextActive: {
    color: c.onPrimary
  },
  endCallButton: {
    width: sizes.touchTarget,
    height: sizes.touchTarget,
    minWidth: sizes.touchTarget,
    minHeight: sizes.touchTarget,
    borderRadius: radiusScale.full,
    backgroundColor: c.emergency,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 0,
    ...s.dangerSm
  },
  endCallButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: onDark
  },
  recStartButton: {
    width: sizes.touchTarget,
    height: sizes.touchTarget,
    minWidth: sizes.touchTarget,
    minHeight: sizes.touchTarget,
    borderRadius: radiusScale.full,
    backgroundColor: c.overlay,
    borderWidth: sizes.borderWidth,
    borderColor: c.borderDark,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 0,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(10px)' as any,
          WebkitBackdropFilter: 'blur(10px)' as any
        }
      : {}),
    ...s.brandSubtle
  },
  recStartButtonDisabled: {
    opacity: 0.45,
    ...s.none
  },
  recStartButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: onDark
  },
  recStartButtonTextDisabled: {
    color: c.textMuted
  },
  chatUnreadBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: radiusScale.full,
    backgroundColor: c.emergency,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4
  },
  chatUnreadBadgeText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: onDark
  },
  chatUnreadBadgeInlineText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: c.onPrimary
  },
  chatDrawerContainer: {
    width: 340,
    borderLeftWidth: 1,
    borderLeftColor: c.border,
    backgroundColor: c.surface,
    ...s.md
  },
  drawerOverlayCompact: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    borderLeftWidth: 0,
    zIndex: 40,
    elevation: 40,
    ...(isLiveWebDom
      ? {
          paddingBottom: 'env(safe-area-inset-bottom)' as any
        }
      : {})
  },
  chatUnreadBadgeInline: {
    minWidth: 18,
    height: 18,
    borderRadius: radiusScale.full,
    backgroundColor: c.primary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4
  },
  rosterContainer: {
    width: 340,
    borderLeftWidth: 1,
    borderLeftColor: c.border,
    backgroundColor: c.surface,
    flexDirection: 'column',
    ...s.md
  },
  rosterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spaceScale.md,
    paddingVertical: spaceScale.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border
  },
  rosterTitle: {
    fontSize: fontSizeScale.sm,
    fontWeight: '700',
    color: c.text
  },
  rosterCloseButton: {
    padding: spaceScale.xs,
    borderRadius: radiusScale.md,
    backgroundColor: c.transparent,
    minWidth: sizes.touchTarget,
    minHeight: sizes.touchTarget,
    justifyContent: 'center',
    alignItems: 'center'
  },
  rosterSection: {
    padding: spaceScale.md,
    borderBottomWidth: 1,
    borderBottomColor: c.borderDark
  },
  rosterSectionTitle: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: c.textMuted,
    marginBottom: spaceScale.xs,
    textTransform: 'uppercase'
  },
  rosterInviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: c.surfaceMuted,
    padding: spaceScale.sm,
    borderRadius: radiusScale.sm,
    marginBottom: spaceScale.xs
  },
  rosterInviteText: {
    flex: 1,
    fontSize: fontSizeScale.xs,
    color: c.text,
    fontFamily: 'monospace',
    marginRight: spaceScale.xs
  },
  rosterCopyButton: {
    backgroundColor: c.transparent,
    borderWidth: 0,
    padding: spaceScale.xs,
    borderRadius: radiusScale.sm,
    minHeight: sizes.touchTarget,
    minWidth: sizes.touchTarget,
    justifyContent: 'center',
    alignItems: 'center'
  },
  rosterCopyButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: c.onPrimary
  },
  rosterPinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: c.surfaceMuted,
    padding: spaceScale.sm,
    borderRadius: radiusScale.sm
  },
  rosterPinValue: {
    fontSize: fontSizeScale.md,
    fontWeight: '700',
    fontFamily: 'monospace',
    letterSpacing: 2,
    color: c.text
  },
  rosterList: {
    flex: 1,
    padding: spaceScale.md
  },
  rosterParticipantItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spaceScale.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.borderLight
  },
  rosterParticipantName: {
    fontSize: fontSizeScale.sm,
    fontWeight: '600',
    color: c.text
  },
  rosterParticipantStatusBadge: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: c.primary,
    backgroundColor: c.primarySubtle,
    paddingHorizontal: spaceScale.xs,
    paddingVertical: 2,
    borderRadius: radiusScale.xs,
    marginTop: 2
  },
  rosterStatusIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.xs
  },
  soloWarningWrapper: {
    position: 'absolute',
    bottom: sizes.touchTarget + spaceScale.lg + spaceScale.lg,
    left: spaceScale.lg,
    right: spaceScale.lg,
    alignItems: 'center',
    zIndex: 28,
    ...(isLiveWebDom
      ? {
          marginBottom: 'env(safe-area-inset-bottom)' as any
        }
      : {})
  },
  soloWarningBanner: {
    width: '100%',
    maxWidth: 640,
    backgroundColor: isLiveWebDom ? darkColors.overlay : darkColors.surface,
    borderColor: darkColors.borderDark,
    borderWidth: sizes.borderWidth,
    borderRadius: radiusScale.xl,
    paddingHorizontal: spaceScale.lg,
    paddingVertical: spaceScale.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spaceScale.md,
    ...(isLiveWebDom
      ? {
          backdropFilter: 'blur(16px)' as any,
          WebkitBackdropFilter: 'blur(16px)' as any
        }
      : {}),
    ...s.lg
  },
  soloWarningBannerCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: spaceScale.sm
  },
  soloWarningContent: {
    flex: 1,
    gap: spaceScale.xs
  },
  soloWarningHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spaceScale.sm
  },
  soloWarningDot: {
    width: 8,
    height: 8,
    borderRadius: radiusScale.full,
    backgroundColor: darkColors.warning
  },
  soloWarningTitle: {
    fontSize: fontSizeScale.sm,
    fontWeight: '600',
    color: darkColors.text
  },
  soloWarningCountdownPill: {
    backgroundColor: darkColors.warningBg,
    borderColor: darkColors.warningBorder,
    borderWidth: sizes.borderWidth,
    borderRadius: radiusScale.full,
    paddingHorizontal: spaceScale.sm,
    paddingVertical: spaceScale.xxs
  },
  soloWarningCountdownText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: darkColors.warningText,
    fontVariant: ['tabular-nums']
  },
  soloWarningText: {
    fontSize: fontSizeScale.xs,
    color: darkColors.textSecondary
  },
  soloWarningActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm
  },
  soloWarningActionsCompact: {
    width: '100%'
  },
  soloActionButtonCompact: {
    flex: 1
  },
  soloStayButton: {
    backgroundColor: darkColors.text,
    paddingHorizontal: spaceScale.lg,
    paddingVertical: spaceScale.xs,
    borderRadius: radiusScale.full,
    minHeight: sizes.touchTarget,
    minWidth: sizes.touchTarget,
    justifyContent: 'center',
    alignItems: 'center'
  },
  soloStayButtonText: {
    color: darkColors.textInverted,
    fontWeight: '600',
    fontSize: fontSizeScale.xs
  },
  soloLeaveButton: {
    backgroundColor: darkColors.emergencyBg,
    borderColor: darkColors.emergencyBorder,
    borderWidth: sizes.borderWidth,
    paddingHorizontal: spaceScale.lg,
    paddingVertical: spaceScale.xs,
    borderRadius: radiusScale.full,
    minHeight: sizes.touchTarget,
    minWidth: sizes.touchTarget,
    justifyContent: 'center',
    alignItems: 'center'
  },
  soloLeaveButtonText: {
    color: darkColors.emergencyText,
    fontWeight: '600',
    fontSize: fontSizeScale.xs
  },
  screenSharingBanner: {
    position: 'absolute',
    top: spaceScale.md,
    alignSelf: 'center',
    backgroundColor: c.primary,
    borderRadius: radiusScale.full,
    paddingHorizontal: spaceScale.md,
    paddingVertical: spaceScale.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm,
    zIndex: 25,
    ...s.md
  },
  screenSharingBannerText: {
    color: c.onPrimary,
    fontSize: fontSizeScale.xs,
    fontWeight: '600'
  },
  screenSharingStopButton: {
    backgroundColor: c.emergency,
    paddingHorizontal: spaceScale.sm,
    paddingVertical: 4,
    borderRadius: radiusScale.full,
    minHeight: 28,
    justifyContent: 'center',
    alignItems: 'center'
  },
  screenSharingStopButtonText: {
    color: onDark,
    fontSize: fontSizeScale.xs,
    fontWeight: '700'
  }
  });
}
