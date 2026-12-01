import React, { useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import Modal from '../ui/Modal';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Icon from '../ui/Icon';
import Input from '../ui/Input';
import { getActiveThemeSnapshot, subscribeActiveTheme, theme } from '../../constants/theme';
import {
  clinicService,
  type PlaybackTicketDto,
  type RecordingSessionDto,
} from '../../services/clinicService';
import { notify } from '../../utils/feedback';

export interface ClinicRecordingPlayerModalProps {
  visible: boolean;
  ticket?: PlaybackTicketDto | null;
  session?: RecordingSessionDto | null;
  sessionId?: string;
  onToggleLegalHold?: (reason: string) => void;
  onClose: () => void;
  onHoldChanged?: (session: RecordingSessionDto) => void;
}

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

function formatDuration(totalSeconds?: number): string {
  if (!totalSeconds || !Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatExpiryLabel(expiresAtUtc?: string): string {
  if (!expiresAtUtc) return '15-min private link';
  const parsed = new Date(expiresAtUtc);
  if (Number.isNaN(parsed.getTime())) return '15-min private link';
  try {
    const formatted = parsed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `Link active until ${formatted}`;
  } catch {
    return '15-min private link';
  }
}

export default function ClinicRecordingPlayerModal({
  visible,
  ticket: propTicket,
  session: propSession,
  sessionId: propSessionId,
  onToggleLegalHold,
  onClose,
  onHoldChanged,
}: ClinicRecordingPlayerModalProps) {
  const activeThemeSnapshot = useSyncExternalStore(
    subscribeActiveTheme,
    getActiveThemeSnapshot,
    getActiveThemeSnapshot,
  );
  const styles = useMemo(() => createStyles(), [activeThemeSnapshot]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerContainerRef = useRef<any>(null);
  const lastNonZeroVolumeRef = useRef<number>(1);
  const nativeFullscreenEnteredRef = useRef<boolean>(false);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInteractingSliderRef = useRef<boolean>(false);

  const [ticket, setTicket] = useState<PlaybackTicketDto | null>(propTicket || null);
  const [session, setSession] = useState<RecordingSessionDto | null>(propSession || null);
  const [loading, setLoading] = useState<boolean>(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [seekFeedback, setSeekFeedback] = useState<{ direction: 'left' | 'right'; seconds: number } | null>(null);
  const [volumeHovered, setVolumeHovered] = useState<boolean>(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [volume, setVolume] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);
  const [showHoldPrompt, setShowHoldPrompt] = useState<boolean>(false);
  const [holdReason, setHoldReason] = useState<string>('');
  const [isHolding, setIsHolding] = useState<boolean>(false);
  const [retryCounter, setRetryCounter] = useState<number>(0);

  const targetSessionId = propSessionId || propSession?.id || null;

  useEffect(() => {
    if (!visible) {
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      if (seekFeedbackTimerRef.current) {
        clearTimeout(seekFeedbackTimerRef.current);
        seekFeedbackTimerRef.current = null;
      }
      isInteractingSliderRef.current = false;
      setPlaybackError(null);
      setIsPlaying(false);
      setControlsVisible(true);
      setSeekFeedback(null);
      setVolumeHovered(false);
      setSpeedMenuOpen(false);
      setIsMuted(false);
      setVolume(1);
      lastNonZeroVolumeRef.current = 1;
      setIsFullscreen(false);
      setPlaybackRate(1);
      setCurrentTimeSec(0);
      setVideoDurationSec(null);
      setShowHoldPrompt(false);
      setHoldReason('');
      if (!propTicket) setTicket(null);
      if (!propSession) setSession(null);
      return;
    }
    if (propTicket) setTicket(propTicket);
    if (propSession) setSession(propSession);
  }, [visible, propTicket, propSession]);

  useEffect(() => {
    return () => {
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      if (seekFeedbackTimerRef.current) clearTimeout(seekFeedbackTimerRef.current);
    };
  }, []);

  const clearHideControlsTimer = useCallback(() => {
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
  }, []);

  const revealControlsAndScheduleHide = useCallback(
    (delayMs = 2400) => {
      setControlsVisible(true);
      clearHideControlsTimer();
      if (!isPlaying || isInteractingSliderRef.current || speedMenuOpen) return;
      hideControlsTimerRef.current = setTimeout(() => {
        hideControlsTimerRef.current = null;
        if (!isInteractingSliderRef.current && !speedMenuOpen) {
          setControlsVisible(false);
        }
      }, delayMs);
    },
    [clearHideControlsTimer, isPlaying, speedMenuOpen],
  );

  // Always show controls when paused/ended/loading/errored/menu-open; auto-hide after inactivity while playing
  useEffect(() => {
    clearHideControlsTimer();
    if (!isPlaying || loading || Boolean(playbackError) || speedMenuOpen) {
      setControlsVisible(true);
      return;
    }
    if (!isInteractingSliderRef.current) {
      hideControlsTimerRef.current = setTimeout(() => {
        hideControlsTimerRef.current = null;
        if (!isInteractingSliderRef.current) {
          setControlsVisible(false);
        }
      }, 2400);
    }
    return () => {
      clearHideControlsTimer();
    };
  }, [isPlaying, loading, playbackError, speedMenuOpen, clearHideControlsTimer]);

  // Keep fullscreen state synchronized with native browser fullscreen and Escape key (works in desktop browsers AND webviews)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement;
      if (fsEl) {
        nativeFullscreenEnteredRef.current = true;
        setIsFullscreen(true);
      } else if (nativeFullscreenEnteredRef.current) {
        nativeFullscreenEnteredRef.current = false;
        setIsFullscreen(false);
      }
    };
    const handleEscFullscreen = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && speedMenuOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        setSpeedMenuOpen(false);
        return;
      }
      if (ev.key === 'Escape' && isFullscreen) {
        ev.preventDefault();
        ev.stopPropagation();
        nativeFullscreenEnteredRef.current = false;
        setIsFullscreen(false);
        const doc = document as Document & {
          webkitFullscreenElement?: Element | null;
          webkitExitFullscreen?: () => Promise<void> | void;
        };
        if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
          void doc.exitFullscreen().catch(() => {});
        } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
          try {
            void doc.webkitExitFullscreen();
          } catch {}
        }
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange as EventListener);
    window.addEventListener('keydown', handleEscFullscreen, true);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange as EventListener);
      window.removeEventListener('keydown', handleEscFullscreen, true);
    };
  }, [isFullscreen, speedMenuOpen]);

  // Mint a fresh 15-minute playback link & hydrate recording details whenever opened
  useEffect(() => {
    if (!visible || !targetSessionId) return;
    const needsTicket = !propTicket || retryCounter > 0;
    const needsSession = !propSession || propSession.id !== targetSessionId;
    if (!needsTicket && !needsSession) return;

    let active = true;
    setLoading(true);
    setPlaybackError(null);
    setIsPlaying(false);
    setCurrentTimeSec(0);
    setVideoDurationSec(null);

    Promise.all([
      needsTicket
        ? clinicService.createRecordingPlaybackTicket(targetSessionId)
        : Promise.resolve([propTicket, null] as const),
      needsSession
        ? clinicService.getRecordingSession(targetSessionId)
        : Promise.resolve([propSession, null] as const),
    ])
      .then(([ticketRes, sessionRes]) => {
        if (!active) return;
        const [ticketData, ticketErr] = ticketRes;
        const [sessionData, sessionErr] = sessionRes;
        if (ticketData) {
          setTicket(ticketData);
        } else if (ticketErr) {
          setPlaybackError(ticketErr.message || 'Unable to prepare recording playback right now.');
        }
        if (sessionData) {
          setSession(sessionData);
        } else if (sessionErr && !propSession) {
          setPlaybackError(sessionErr.message || 'Unable to load recording details.');
        }
      })
      .catch(() => {
        if (!active) return;
        setPlaybackError('Unable to prepare recording playback right now.');
        notify.error('Could not load consultation recording.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [visible, targetSessionId, propTicket, propSession, retryCounter]);

  const hasHold = Boolean(session?.isLegalHold ?? session?.hasLegalHold ?? ticket?.hasLegalHold);
  const holdReasonText = session?.legalHoldReason || ticket?.legalHoldReason || '';

  const totalDurationSec =
    videoDurationSec ??
    session?.totalDurationSeconds ??
    session?.durationSeconds ??
    ticket?.durationSeconds ??
    0;
  const elapsedStr = formatDuration(currentTimeSec);
  const durationStr = formatDuration(totalDurationSec);
  const progressPercent =
    totalDurationSec > 0
      ? Math.min(100, Math.max(0, (currentTimeSec / totalDurationSec) * 100))
      : 0;
  const effectiveVolume = isMuted ? 0 : volume;
  const fileSizeLabel = formatBytes(session?.totalSizeBytes ?? session?.sizeBytes ?? ticket?.sizeBytes);

  const resolvedSessionId = session?.id || propSessionId || '';
  const streamUrl =
    ticket?.streamUrl ||
    (resolvedSessionId && ticket?.ticket
      ? clinicService.buildRecordingPlaybackUrl(resolvedSessionId, ticket.ticket)
      : '');

  const handleTogglePlayPause = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, []);

  const handleSeekRelative = useCallback(
    (deltaSeconds: number) => {
      const el = videoRef.current;
      if (!el) return;
      const maxTime = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : totalDurationSec;
      const next = Math.max(0, Math.min(maxTime || Number.MAX_SAFE_INTEGER, (el.currentTime || 0) + deltaSeconds));
      el.currentTime = next;
      setCurrentTimeSec(next);
    },
    [totalDurationSec],
  );

  const triggerSeekWithFeedback = useCallback(
    (deltaSeconds: number) => {
      handleSeekRelative(deltaSeconds);
      const direction: 'left' | 'right' = deltaSeconds < 0 ? 'left' : 'right';
      const step = Math.abs(deltaSeconds);
      setSeekFeedback((prev) =>
        prev && prev.direction === direction
          ? { direction, seconds: prev.seconds + step }
          : { direction, seconds: step },
      );
      if (seekFeedbackTimerRef.current) {
        clearTimeout(seekFeedbackTimerRef.current);
      }
      seekFeedbackTimerRef.current = setTimeout(() => {
        seekFeedbackTimerRef.current = null;
        setSeekFeedback(null);
      }, 750);
      revealControlsAndScheduleHide();
    },
    [handleSeekRelative, revealControlsAndScheduleHide],
  );

  const handleVideoClick = useCallback(() => {
    if (speedMenuOpen) {
      setSpeedMenuOpen(false);
      revealControlsAndScheduleHide();
      return;
    }
    if (clickTimerRef.current) return;
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      handleTogglePlayPause();
      revealControlsAndScheduleHide();
    }, 220);
  }, [speedMenuOpen, handleTogglePlayPause, revealControlsAndScheduleHide]);

  const handleToggleMute = useCallback(() => {
    const el = videoRef.current;
    if (isMuted || volume <= 0) {
      const restored = lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 1;
      setIsMuted(false);
      setVolume(restored);
      if (el) {
        el.muted = false;
        el.volume = restored;
      }
      return;
    }
    lastNonZeroVolumeRef.current = volume;
    setIsMuted(true);
    if (el) {
      el.muted = true;
    }
  }, [isMuted, volume]);

  const handleVolumeChange = useCallback((nextVolume: number) => {
    const clamped = Math.max(0, Math.min(1, nextVolume));
    setVolume(clamped);
    if (clamped > 0) {
      lastNonZeroVolumeRef.current = clamped;
      setIsMuted(false);
    } else {
      setIsMuted(true);
    }
    if (videoRef.current) {
      videoRef.current.volume = clamped;
      videoRef.current.muted = clamped === 0;
    }
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (isFullscreen || fsEl) {
      nativeFullscreenEnteredRef.current = false;
      setIsFullscreen(false);
      if (fsEl) {
        try {
          if (typeof doc.exitFullscreen === 'function') {
            await doc.exitFullscreen();
          } else if (typeof doc.webkitExitFullscreen === 'function') {
            await doc.webkitExitFullscreen();
          }
        } catch {}
      }
      return;
    }

    // Activate viewport-fill fullscreen immediately (works reliably in webviews & browsers),
    // and upgrade to native OS fullscreen when the browser permits it.
    setIsFullscreen(true);
    const host = (playerContainerRef.current || videoRef.current) as
      | (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    if (!host) return;
    try {
      if (typeof host.requestFullscreen === 'function') {
        await host.requestFullscreen();
        nativeFullscreenEnteredRef.current = true;
      } else if (typeof host.webkitRequestFullscreen === 'function') {
        await host.webkitRequestFullscreen();
        nativeFullscreenEnteredRef.current = true;
      }
    } catch {
      // Native OS fullscreen blocked (e.g., embedded webview); keep viewport-fill fullscreen active cleanly.
      nativeFullscreenEnteredRef.current = false;
    }
  }, [isFullscreen]);

  const handleVideoDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLVideoElement>) => {
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      if (ratio < 0.34) {
        triggerSeekWithFeedback(-10);
      } else if (ratio > 0.66) {
        triggerSeekWithFeedback(10);
      } else {
        void handleToggleFullscreen();
        revealControlsAndScheduleHide();
      }
    },
    [triggerSeekWithFeedback, handleToggleFullscreen, revealControlsAndScheduleHide],
  );

  // Keyboard ArrowLeft / ArrowRight seek shortcuts when modal is open and focus is not in a text field
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
      if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        triggerSeekWithFeedback(-10);
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        triggerSeekWithFeedback(10);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, triggerSeekWithFeedback]);

  const handleSelectPlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  }, []);

  const handleScrubPress = useCallback(
    (e: any) => {
      const el = videoRef.current;
      if (!el || totalDurationSec <= 0) return;
      const nativeEv = e?.nativeEvent;
      const rect = e?.currentTarget?.getBoundingClientRect?.();
      if (!rect || rect.width <= 0) return;
      const clientX = nativeEv?.pageX ?? nativeEv?.clientX;
      if (typeof clientX !== 'number') return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const maxTime = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : totalDurationSec;
      const targetTime = ratio * maxTime;
      el.currentTime = targetTime;
      setCurrentTimeSec(targetTime);
    },
    [totalDurationSec],
  );

  const handleToggleHoldAction = useCallback(async () => {
    if (onToggleLegalHold) {
      onToggleLegalHold(holdReason || 'Administrative Review 2026');
      return;
    }

    const holdSessionId = session?.id || propSessionId;
    if (!holdSessionId) return;

    if (hasHold) {
      setIsHolding(true);
      try {
        const [updated, err] = await clinicService.releaseRecordingLegalHold(
          holdSessionId,
          'Hold released by authorized clinic personnel',
        );
        if (err || !updated) {
          notify.error(err?.message || 'Could not release legal hold.');
          return;
        }
        setSession(updated);
        onHoldChanged?.(updated);
        notify.success('Legal hold released. Standard retention schedule resumed.');
      } catch {
        notify.error('Could not release legal hold.');
      } finally {
        setIsHolding(false);
      }
    } else {
      setShowHoldPrompt(true);
    }
  }, [onToggleLegalHold, holdReason, session?.id, propSessionId, hasHold, onHoldChanged]);

  const handleConfirmPlaceHold = useCallback(async () => {
    const trimmed = holdReason.trim();
    if (trimmed.length < 5) {
      notify.warning('Please enter at least 5 characters for the hold reason.');
      return;
    }

    const holdSessionId = session?.id || propSessionId;
    if (!holdSessionId) return;

    setIsHolding(true);
    try {
      const [updated, err] = await clinicService.placeRecordingLegalHold(holdSessionId, trimmed);
      if (err || !updated) {
        notify.error(err?.message || 'Could not place legal hold.');
        return;
      }
      setSession(updated);
      onHoldChanged?.(updated);
      setShowHoldPrompt(false);
      setHoldReason('');
      notify.success('Legal hold placed. Automatic deletion is paused for this recording.');
    } catch {
      notify.error('Could not place legal hold.');
    } finally {
      setIsHolding(false);
    }
  }, [holdReason, session?.id, propSessionId, onHoldChanged]);

  if (!visible) return null;

  const subtitleParts: string[] = [];
  const trimmedPatient = session?.patientName?.trim() || '';
  const trimmedDoctor = session?.doctorName?.trim() || '';
  if (trimmedPatient) subtitleParts.push(`Patient: ${trimmedPatient}`);
  if (trimmedDoctor && trimmedDoctor.toLowerCase() !== trimmedPatient.toLowerCase()) {
    subtitleParts.push(trimmedDoctor);
  }
  if (fileSizeLabel) subtitleParts.push(fileSizeLabel);
  const subtitleText = subtitleParts.length > 0 ? subtitleParts.join(' • ') : 'Private consultation playback';

  const preservationTooltip = hasHold
    ? holdReasonText
      ? `Protected from automatic deletion — ${holdReasonText}`
      : 'Protected from automatic deletion until released.'
    : 'Follows your clinic’s standard retention period unless placed on hold.';

  const nativeTouchButtonStyle = Platform.OS !== 'web' ? styles.touchableMinSize : undefined;

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      maxWidth={780}
      fullscreen={isFullscreen}
      dialogTestID="clinic-recording-player-modal"
      closeButtonTestID="btn-close-player-modal"
      closeAccessibilityLabel="Close Player"
      ariaLabel="Consultation Recording"
      contentStyle={styles.modalSurface}
      bodyStyle={isFullscreen ? undefined : styles.modalBody}
      headerContent={
        <View style={styles.headerTitleRow}>
          <View style={styles.headerIconPill}>
            <Icon name="video" size={theme.sizes.iconMd} color={theme.colors.primary} />
          </View>
          <View style={styles.headerTextCol}>
            <View style={styles.headerTitleLine}>
              <ThemedText variant="title" color={theme.colors.text}>
                Consultation Recording
              </ThemedText>
              <View testID="legal-hold-status">
                <Badge
                  label={hasHold ? 'Active Hold' : 'No Hold'}
                  variant={hasHold ? 'emergency' : 'neutral'}
                  size="sm"
                  icon={hasHold ? 'lock' : 'shield'}
                  tooltip={preservationTooltip}
                />
              </View>
              <View testID="badge-ticket-expiry">
                <Badge label={formatExpiryLabel(ticket?.expiresAtUtc)} variant="info" size="sm" icon="clock" />
              </View>
            </View>
            <ThemedText variant="caption" color={theme.colors.textSecondary} numberOfLines={1}>
              {subtitleText}
            </ThemedText>
          </View>
        </View>
      }
      footer={
        <View style={styles.footerRow}>
          <View testID="medico-legal-hold-section" style={styles.footerHoldGroup}>
            {showHoldPrompt ? (
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Enter a hold reason above to pause automatic deletion
              </ThemedText>
            ) : (
              <Button
                testID="btn-toggle-legal-hold"
                variant={hasHold ? 'secondary' : 'dangerGhost'}
                size="sm"
                icon={hasHold ? 'check' : 'lock'}
                title={hasHold ? 'Release Hold' : 'Place Legal Hold'}
                accessibilityLabel={hasHold ? 'Release Legal Hold' : 'Place Legal Hold'}
                tooltip={
                  hasHold
                    ? 'Resume standard clinic retention schedule'
                    : 'Pause automatic deletion for clinical or legal review'
                }
                onPress={handleToggleHoldAction}
                loading={isHolding}
                style={nativeTouchButtonStyle}
              />
            )}
          </View>
          <Button
            testID="btn-close-player-footer"
            variant="secondary"
            size="sm"
            title="Close"
            onPress={onClose}
            style={nativeTouchButtonStyle}
          />
        </View>
      }
    >
      {/* Unified Video Stage + Custom Controls (real DOM host on web so Fullscreen stays rock-solid) */}
      {(() => {
        const playerInner = (
          <>
            {/* Video Player Surface (no native browser controls) */}
            <View
              style={[styles.videoSurfaceContainer, isFullscreen && styles.videoSurfaceFullscreen]}
              testID="video-player-surface"
            >
              {playbackError ? (
                <View style={styles.videoStateBox}>
                  <Icon name="alert" size={theme.sizes.iconLg} color={theme.colors.emergencyText} />
                  <ThemedText variant="bodyBold" color={theme.colors.textInverted}>
                    Recording Unavailable
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textLight}>
                    {playbackError}
                  </ThemedText>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="refresh"
                    title="Try Again"
                    onPress={() => setRetryCounter((c) => c + 1)}
                    style={nativeTouchButtonStyle}
                  />
                </View>
              ) : Platform.OS === 'web' && streamUrl ? (
                <video
                  ref={videoRef}
                  key={streamUrl}
                  src={streamUrl}
                  playsInline
                  preload="metadata"
                  onClick={handleVideoClick}
                  onDoubleClick={handleVideoDoubleClick}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    el.playbackRate = playbackRate;
                    el.volume = volume;
                    el.muted = isMuted;
                    if (Number.isFinite(el.duration) && el.duration > 0) {
                      setVideoDurationSec(el.duration);
                    }
                    setPlaybackError(null);
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onVolumeChange={(e) => {
                    const el = e.currentTarget;
                    setIsMuted(el.muted || el.volume === 0);
                    if (!el.muted && el.volume > 0) {
                      setVolume(el.volume);
                      lastNonZeroVolumeRef.current = el.volume;
                    }
                  }}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    setCurrentTimeSec(el.currentTime || 0);
                    if (Number.isFinite(el.duration) && el.duration > 0) {
                      setVideoDurationSec(el.duration);
                    }
                  }}
                  onError={() => {
                    setIsPlaying(false);
                    setPlaybackError('Unable to play this recording right now.');
                  }}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    backgroundColor: 'transparent',
                    cursor: 'pointer',
                  }}
                />
              ) : (
                <View style={styles.videoStateBox}>
                  <Icon name="video" size={theme.sizes.iconLg} color={theme.colors.primary} />
                  <ThemedText variant="bodyBold" color={theme.colors.textInverted}>
                    {loading ? 'Loading recording…' : 'Ready to play'}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textLight}>
                    Private encrypted video stream
                  </ThemedText>
                </View>
              )}
            </View>

            {/* Translucent Smoked Center Play/Pause Overlay Button (auto-hides with controls while playing) */}
            {streamUrl && !playbackError && !loading ? (
              <View
                pointerEvents={controlsVisible ? 'box-none' : 'none'}
                style={[
                  styles.centerPlayOverlay,
                  controlsVisible ? styles.controlsOverlayVisible : styles.centerPlayHidden,
                ]}
              >
                <Pressable
                  testID="btn-player-play-pause"
                  accessibilityRole="button"
                  accessibilityLabel={isPlaying ? 'Pause recording' : 'Play recording'}
                  onPress={() => {
                    handleTogglePlayPause();
                    revealControlsAndScheduleHide();
                  }}
                  style={({ hovered, pressed }: any) => [
                    styles.centerPlayButton,
                    hovered && styles.centerPlayButtonHover,
                    pressed && styles.centerPlayButtonPressed,
                  ]}
                >
                  <Icon
                    name={isPlaying ? 'pause' : 'play'}
                    size={theme.sizes.iconLg}
                    color={theme.colors.tooltipText}
                  />
                </Pressable>
              </View>
            ) : null}

            {/* Translucent Smoked Double-Click Seek HUD (Left Rewind / Right Forward) */}
            {seekFeedback ? (
              <View
                testID="video-seek-feedback"
                pointerEvents="none"
                {...(Platform.OS === 'web'
                  ? ({ 'data-seek-direction': seekFeedback.direction } as any)
                  : {})}
                style={[
                  styles.seekFeedbackZone,
                  seekFeedback.direction === 'left' ? styles.seekFeedbackLeft : styles.seekFeedbackRight,
                ]}
              >
                <View style={styles.seekFeedbackPill}>
                  <Icon
                    name={seekFeedback.direction === 'left' ? 'rotateCcw' : 'rotateCw'}
                    size={theme.sizes.iconMd}
                    color={theme.colors.tooltipText}
                  />
                  <ThemedText variant="smallBold" color={theme.colors.tooltipText}>
                    {seekFeedback.direction === 'left'
                      ? `-${seekFeedback.seconds}s`
                      : `+${seekFeedback.seconds}s`}
                  </ThemedText>
                </View>
              </View>
            ) : null}

            {/* Single-Line Smoked Transparent Gradient Overlay Controls (windowed & fullscreen, auto-hides on inactivity) */}
            <View
              testID="playback-timeline-scrubber"
              {...(Platform.OS === 'web'
                ? ({
                    'data-controls-visible': controlsVisible ? 'true' : 'false',
                  } as any)
                : {})}
              pointerEvents={controlsVisible ? 'auto' : 'none'}
              style={[
                styles.controlsOverlayWrap,
                controlsVisible ? styles.controlsOverlayVisible : styles.controlsOverlayHidden,
              ]}
            >
              <View style={styles.controlsInlineRow}>
                <ThemedText variant="captionBold" color={theme.colors.tooltipText} style={styles.timeReadoutLeft}>
                  {elapsedStr}
                </ThemedText>

                <Pressable
                  onPress={(ev) => {
                    handleScrubPress(ev);
                    revealControlsAndScheduleHide();
                  }}
                  accessibilityRole="adjustable"
                  accessibilityLabel="Recording timeline"
                  style={styles.scrubberHitArea}
                >
                  <View style={styles.scrubberTrack}>
                    <View pointerEvents="none" style={styles.scrubberTrackBg} />
                    <View style={[styles.scrubberProgress, { width: `${progressPercent}%` }]} />
                  </View>
                </Pressable>

                <ThemedText variant="caption" color={theme.colors.tooltipText} style={styles.timeReadoutRight}>
                  {durationStr}
                </ThemedText>

                {/* Inline Speaker Button + Hover-Revealed Volume Slider */}
                <View
                  testID="volume-control-group"
                  {...(Platform.OS === 'web'
                    ? ({
                        'data-slider-expanded': volumeHovered ? 'true' : 'false',
                        onMouseEnter: () => {
                          setVolumeHovered(true);
                          revealControlsAndScheduleHide();
                        },
                        onMouseLeave: () => {
                          if (!isInteractingSliderRef.current) {
                            setVolumeHovered(false);
                          }
                        },
                      } as any)
                    : {})}
                  style={styles.volumeGroup}
                >
                  <Button
                    testID="btn-player-mute"
                    variant="overlayGhost"
                    size="xs"
                    icon={isMuted || volume === 0 ? 'volumeX' : 'volume2'}
                    iconOnly
                    tooltip={false}
                    accessibilityLabel={isMuted || volume === 0 ? 'Unmute audio' : 'Mute audio'}
                    onPress={() => {
                      handleToggleMute();
                      revealControlsAndScheduleHide();
                    }}
                    disabled={!streamUrl || Boolean(playbackError)}
                  />
                  {Platform.OS === 'web' ? (
                    <div
                      data-testid="volume-slider-drawer"
                      data-expanded={volumeHovered ? 'true' : 'false'}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        overflow: 'hidden',
                        width: volumeHovered ? 76 : 0,
                        opacity: volumeHovered ? 1 : 0,
                        marginLeft: volumeHovered ? theme.spacing.xs : 0,
                        transition:
                          'width 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease, margin-left 200ms ease',
                        pointerEvents: volumeHovered ? 'auto' : 'none',
                      }}
                    >
                      <input
                        data-testid="slider-player-volume"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={effectiveVolume}
                        aria-label="Volume"
                        disabled={!streamUrl || Boolean(playbackError)}
                        onPointerDown={() => {
                          isInteractingSliderRef.current = true;
                          setVolumeHovered(true);
                          clearHideControlsTimer();
                          setControlsVisible(true);
                        }}
                        onPointerUp={() => {
                          isInteractingSliderRef.current = false;
                          revealControlsAndScheduleHide();
                        }}
                        onBlur={() => {
                          isInteractingSliderRef.current = false;
                          setVolumeHovered(false);
                          if (isPlaying) revealControlsAndScheduleHide();
                        }}
                        onChange={(e) => {
                          handleVolumeChange(Number(e.target.value));
                          revealControlsAndScheduleHide();
                        }}
                        style={{
                          width: 72,
                          accentColor: theme.colors.primary,
                          cursor: !streamUrl || playbackError ? 'not-allowed' : 'pointer',
                        }}
                      />
                    </div>
                  ) : null}
                </View>

                {/* Inline Playback Speed Toggle + Upward Frosted Popover (works windowed & fullscreen) */}
                <View style={styles.speedControlAnchor}>
                  {speedMenuOpen ? (
                    <View
                      testID="player-speed-menu"
                      accessibilityLabel="Playback speed menu"
                      style={styles.speedMenuPopover}
                    >
                      {PLAYBACK_RATES.map((rate) => {
                        const selected = playbackRate === rate;
                        return (
                          <Pressable
                            key={rate}
                            testID={`btn-speed-${rate}`}
                            accessibilityRole="button"
                            accessibilityLabel={`Playback speed ${rate}x`}
                            onPress={() => {
                              handleSelectPlaybackRate(rate);
                              setSpeedMenuOpen(false);
                              revealControlsAndScheduleHide();
                            }}
                            style={({ hovered }: any) => [
                              styles.speedMenuItem,
                              selected && styles.speedMenuItemSelected,
                              hovered && !selected && styles.speedMenuItemHover,
                            ]}
                          >
                            <ThemedText
                              variant={selected ? 'captionBold' : 'caption'}
                              color={theme.colors.tooltipText}
                            >
                              {`${rate}x`}
                            </ThemedText>
                            {selected ? (
                              <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.primary} />
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                  <Button
                    testID="btn-player-speed-trigger"
                    variant="overlayGhost"
                    size="xs"
                    title={`${playbackRate}x`}
                    tooltip={false}
                    accessibilityLabel={`Playback speed ${playbackRate}x`}
                    onPress={() => {
                      setSpeedMenuOpen((open) => !open);
                      revealControlsAndScheduleHide();
                    }}
                    disabled={!streamUrl || Boolean(playbackError)}
                  />
                </View>

                {/* Fullscreen Toggle */}
                {Platform.OS === 'web' ? (
                  <Button
                    testID="btn-player-fullscreen"
                    variant="overlayGhost"
                    size="xs"
                    icon={isFullscreen ? 'minimize' : 'maximize'}
                    iconOnly
                    tooltip={false}
                    accessibilityLabel={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                    onPress={() => {
                      void handleToggleFullscreen();
                      revealControlsAndScheduleHide();
                    }}
                    disabled={!streamUrl || Boolean(playbackError)}
                  />
                ) : null}
              </View>
            </View>
          </>
        );

        if (Platform.OS === 'web') {
          return (
            <div
              ref={playerContainerRef}
              data-testid="recording-player-stage"
              data-fullscreen={isFullscreen ? 'true' : 'false'}
              onMouseMove={() => revealControlsAndScheduleHide()}
              onMouseEnter={() => revealControlsAndScheduleHide()}
              onMouseLeave={() => {
                isInteractingSliderRef.current = false;
                if (isPlaying) {
                  revealControlsAndScheduleHide(350);
                }
              }}
              style={{
                display: 'flex',
                flexDirection: 'column',
                position: isFullscreen ? 'fixed' : 'relative',
                top: isFullscreen ? 0 : undefined,
                left: isFullscreen ? 0 : undefined,
                right: isFullscreen ? 0 : undefined,
                bottom: isFullscreen ? 0 : undefined,
                zIndex: isFullscreen ? 2147483635 : undefined,
                width: isFullscreen ? '100vw' : '100%',
                height: isFullscreen ? '100vh' : 400,
                backgroundColor: theme.colors.surfaceInverse,
                borderRadius: isFullscreen ? 0 : theme.radii.md,
                borderWidth: isFullscreen ? 0 : theme.sizes.borderWidth,
                borderStyle: 'solid',
                borderColor: theme.colors.border,
                overflow: 'hidden',
                cursor: isPlaying && !controlsVisible ? 'none' : 'default',
              }}
            >
              {playerInner}
            </div>
          );
        }

        return (
          <View
            ref={playerContainerRef}
            style={[
              styles.playerStage,
              !isFullscreen && styles.playerStageWindowed,
              isFullscreen && styles.playerStageFullscreen,
            ]}
          >
            {playerInner}
          </View>
        );
      })()}

      {/* Contextual Hold Slot — ZERO footprint in routine No Hold state; appears only for active hold reason or hold form */}
      {!isFullscreen && showHoldPrompt ? (
        <View style={styles.holdPromptCard} testID="legal-hold-reason-form">
          <Input
            label="Reason for holding this recording"
            placeholder="e.g., Clinical review or patient record request"
            helperText="Minimum 5 characters. Pauses automatic deletion until released."
            value={holdReason}
            onChangeText={setHoldReason}
            multiline
            required
          />
          <View style={styles.holdPromptActions}>
            <Button
              testID="btn-cancel-legal-hold"
              variant="secondary"
              size="sm"
              title="Cancel"
              onPress={() => {
                setShowHoldPrompt(false);
                setHoldReason('');
              }}
              style={nativeTouchButtonStyle}
            />
            <Button
              testID="btn-confirm-legal-hold"
              variant="danger"
              size="sm"
              icon="lock"
              title="Confirm Hold"
              onPress={handleConfirmPlaceHold}
              disabled={holdReason.trim().length < 5}
              loading={isHolding}
              style={nativeTouchButtonStyle}
            />
          </View>
        </View>
      ) : !isFullscreen && hasHold && holdReasonText ? (
        <View style={styles.activeHoldNote} testID="active-legal-hold-note">
          <Icon name="lock" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
          <ThemedText variant="caption" color={theme.colors.emergencyText} style={styles.activeHoldNoteText} numberOfLines={2}>
            Legal Hold: {holdReasonText}
          </ThemedText>
        </View>
      ) : null}
    </Modal>
  );
}

const createStyles = () =>
  StyleSheet.create({
    modalSurface: {
      ...theme.shadows.lg,
    },
    modalBody: {
      padding: theme.spacing.xl,
      gap: theme.spacing.md,
    },
    headerTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
    },
    headerTitleLine: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: theme.spacing.sm,
    },
    headerIconPill: {
      width: theme.sizes.controlMd,
      height: theme.sizes.controlMd,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.primarySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      ...theme.shadows.sm,
    },
    headerTextCol: {
      flex: 1,
      minWidth: 0,
      gap: theme.spacing.xs,
    },
    playerStage: {
      backgroundColor: theme.colors.surface,
      overflow: 'hidden',
    },
    playerStageWindowed: {
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
    },
    playerStageFullscreen: {
      flex: 1,
      backgroundColor: theme.colors.surfaceInverse,
      justifyContent: 'space-between',
    },
    videoSurfaceContainer: {
      flex: 1,
      width: '100%',
      height: '100%',
      backgroundColor: theme.colors.surfaceInverse,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
    },
    videoSurfaceFullscreen: {
      flex: 1,
      width: '100%',
      height: '100%',
    },
    videoStateBox: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.spacing.sm,
      padding: theme.spacing.lg,
    },
    centerPlayOverlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 2,
      alignItems: 'center',
      justifyContent: 'center',
      ...(Platform.OS === 'web'
        ? ({
            transition: 'opacity 280ms cubic-bezier(0.22, 1, 0.36, 1), transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
          } as any)
        : {}),
    },
    centerPlayHidden: {
      opacity: 0,
      transform: [{ scale: 0.92 }],
    },
    centerPlayButton: {
      width: 56,
      height: 56,
      borderRadius: theme.radii.full,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.tooltipBorder,
      backgroundColor: theme.colors.overlay,
      ...(Platform.OS === 'web'
        ? ({
            backdropFilter: 'blur(10px)',
            cursor: 'pointer',
            transition: 'background-color 160ms ease, transform 140ms ease',
          } as any)
        : {}),
    },
    centerPlayButtonHover: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
      transform: [{ scale: 1.06 }],
    },
    centerPlayButtonPressed: {
      transform: [{ scale: 0.96 }],
    },
    seekFeedbackZone: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: '34%',
      zIndex: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    seekFeedbackLeft: {
      left: 0,
    },
    seekFeedbackRight: {
      right: 0,
    },
    seekFeedbackPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      borderRadius: theme.radii.full,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.tooltipBorder,
      backgroundColor: theme.colors.overlay,
      ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(10px)' } as any) : {}),
    },
    controlsOverlayWrap: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 3,
      paddingTop: theme.spacing['3xl'],
      paddingHorizontal: theme.spacing.md,
      paddingBottom: theme.spacing.sm,
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: `linear-gradient(to top, color-mix(in srgb, ${theme.colors.shadow} 86%, ${theme.colors.transparent}) 0%, color-mix(in srgb, ${theme.colors.shadow} 56%, ${theme.colors.transparent}) 52%, color-mix(in srgb, ${theme.colors.shadow} 16%, ${theme.colors.transparent}) 82%, ${theme.colors.transparent} 100%)`,
            transition: 'opacity 320ms cubic-bezier(0.22, 1, 0.36, 1), transform 320ms cubic-bezier(0.22, 1, 0.36, 1)',
          } as any)
        : {
            backgroundColor: theme.colors.overlay,
          }),
    },
    controlsOverlayVisible: {
      opacity: 1,
      transform: [{ translateY: 0 }],
    },
    controlsOverlayHidden: {
      opacity: 0,
      transform: [{ translateY: 6 }],
    },
    controlsInlineRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
      backgroundColor: theme.colors.transparent,
    },
    scrubberHitArea: {
      flex: 1,
      paddingVertical: theme.spacing.sm,
      justifyContent: 'center',
    },
    scrubberTrack: {
      position: 'relative',
      height: 5,
      borderRadius: theme.radii.full,
      overflow: 'hidden',
    },
    scrubberTrackBg: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: theme.colors.tooltipText,
      opacity: 0.32,
    },
    scrubberProgress: {
      height: '100%',
      backgroundColor: theme.colors.primary,
      borderRadius: theme.radii.full,
    },
    timeReadoutLeft: {
      minWidth: 38,
    },
    timeReadoutRight: {
      minWidth: 38,
      textAlign: 'right',
      opacity: 0.8,
    },
    volumeGroup: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    speedControlAnchor: {
      position: 'relative',
      alignItems: 'center',
      justifyContent: 'center',
    },
    speedMenuPopover: {
      position: 'absolute',
      bottom: theme.sizes.controlSm + theme.spacing.xs,
      right: 0,
      zIndex: 10,
      minWidth: 92,
      backgroundColor: theme.colors.tooltipBg,
      borderColor: theme.colors.tooltipBorder,
      borderWidth: theme.sizes.borderWidth,
      borderRadius: theme.radii.md,
      padding: theme.spacing.xs,
      gap: 2,
      ...theme.shadows.md,
      ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(12px)' } as any) : {}),
    },
    speedMenuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: theme.spacing.sm,
      paddingVertical: theme.spacing.xs,
      borderRadius: theme.radii.sm,
      ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
    },
    speedMenuItemSelected: {
      backgroundColor: theme.colors.tooltipBorder,
    },
    speedMenuItemHover: {
      backgroundColor: theme.colors.overlay,
    },
    activeHoldNote: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      backgroundColor: theme.colors.emergencyBg,
      borderColor: theme.colors.emergencyBorder,
      borderWidth: theme.sizes.borderWidth,
      borderRadius: theme.radii.sm,
      paddingHorizontal: theme.spacing.sm,
      paddingVertical: theme.spacing.xs,
    },
    activeHoldNoteText: {
      flex: 1,
    },
    holdPromptCard: {
      backgroundColor: theme.colors.emergencyBg,
      borderColor: theme.colors.emergencyBorder,
      borderWidth: theme.sizes.borderWidth,
      borderRadius: theme.radii.md,
      padding: theme.spacing.md,
      gap: theme.spacing.sm,
      ...theme.shadows.md,
    },
    holdPromptActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: theme.spacing.sm,
    },
    footerRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      width: '100%',
      gap: theme.spacing.md,
    },
    footerHoldGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 1,
    },
    touchableMinSize: {
      minHeight: theme.sizes.touchTarget,
      minWidth: theme.sizes.touchTarget,
    },
  });
