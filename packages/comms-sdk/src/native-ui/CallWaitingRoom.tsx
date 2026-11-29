import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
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
import { CallWaitingRoomProps } from './types';
import { OverlayTooltip } from './OverlayTooltip';

const HONORIFIC_PREFIX_RE = /^(dr|dra|prof|atty|mr|mrs|ms|mx)\.?$/i;
const CREDENTIAL_SUFFIX_RE = /^(md|do|rn|rmt|phd|fpcp|fpogs|fpa|fpps|jr|sr|ii|iii|iv)\.?$/i;

function computePersonInitials(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'PT';

  // Distinguish "Last, First" (e.g. "Ambray, Wave" -> "WA") from "Name, MD"
  let normalized = trimmed;
  if (trimmed.includes(',')) {
    const [left = '', right = ''] = trimmed.split(',').map((s) => s.trim());
    const rightParts = right.split(/\s+/).filter(Boolean);
    const isCredentialSuffix =
      rightParts.length > 0 && rightParts.every((p) => CREDENTIAL_SUFFIX_RE.test(p));
    normalized = isCredentialSuffix ? left : [right, left].filter(Boolean).join(' ');
  }

  const rawParts = normalized.split(/\s+/).filter(Boolean);
  const parts = rawParts.filter((p, idx) => !(idx === 0 && HONORIFIC_PREFIX_RE.test(p)));
  const active = parts.length > 0 ? parts : rawParts;
  if (active.length === 0) return 'PT';
  if (active.length === 1) return active[0].slice(0, 2).toUpperCase();
  return `${active[0][0] ?? ''}${active[active.length - 1][0] ?? ''}`.toUpperCase();
}

function resolveOnDarkSurface(c: Record<keyof typeof lightColors, string>): string {
  return c.textInverted === darkColors.textInverted ? lightColors.textInverted : c.textInverted;
}

export const CallWaitingRoom: React.FC<CallWaitingRoomProps> = ({
  callId,
  appointmentId,
  userRole,
  patientName,
  clinicianName,
  scheduledTime,
  paymentPolicy,
  paymentStatus,
  hasActiveYakapEnlistment,
  isYakapExempt,
  onChangePaymentPolicy,
  onStaffPaymentOverride,
  onEmergencyPaymentOverride,
  isReadyToAdmit,
  recordingConsentStatus,
  onAdmitPatient,
  onSubmitConsent,
  onEnterCall,
  onCancelCall,
  isCameraEnabled,
  isMicEnabled,
  onToggleCamera,
  onToggleMic,
  micLevel,
  micBands,
  renderPaymentPolicyControl,
  renderFooterActions,
  renderOverrideAction,
  renderVideoPreview,
  renderIcon,
  renderMirrorIcon,
  hideHeader = false,
  mediaModeLabel,
  isLoading = false,
  error = null,
  style,
  videoOrientation = 'portrait',
  onToggleOrientation,
  isVideoMirrored = false,
  onToggleMirror,
  patientLink,
  onSharePatientLink,
  videoServerUnavailable = false,
  videoServerBannerMessage,
  onRetryVideoServer,
  recordingToggleHint,
  patientPin,
  onCopyPatientPin,
  colors: colorsProp,
  shadows: shadowsProp
}) => {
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

  const [localCameraActive, setLocalCameraActive] = useState(true);
  const [localMicActive, setLocalMicActive] = useState(true);
  const [overrideModalVisible, setOverrideModalVisible] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [isSubmittingOverride, setIsSubmittingOverride] = useState(false);
  const [isUpdatingPolicy, setIsUpdatingPolicy] = useState(false);
  const [isAdmitting, setIsAdmitting] = useState(false);
  const [isRetryingVideoServer, setIsRetryingVideoServer] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPin, setCopiedPin] = useState(false);
  const copiedLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedPinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [roomWidth, setRoomWidth] = useState<number | null>(() =>
    isLiveWebDom && typeof window !== 'undefined' && typeof window.innerWidth === 'number'
      ? window.innerWidth
      : null
  );

  useEffect(() => {
    if (!isLiveWebDom || typeof window === 'undefined') return;
    const handleResize = () => {
      if (typeof window.innerWidth === 'number') {
        setRoomWidth(window.innerWidth);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isCompactWaitingRoom = roomWidth !== null && roomWidth < 640;

  useEffect(() => {
    return () => {
      if (copiedLinkTimerRef.current) clearTimeout(copiedLinkTimerRef.current);
      if (copiedPinTimerRef.current) clearTimeout(copiedPinTimerRef.current);
    };
  }, []);

  const handleCopyLinkCardPress = async () => {
    if (!onSharePatientLink) return;
    await onSharePatientLink();
    setCopiedLink(true);
    if (copiedLinkTimerRef.current) clearTimeout(copiedLinkTimerRef.current);
    copiedLinkTimerRef.current = setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyPinCardPress = async () => {
    if (!onCopyPatientPin) return;
    await onCopyPatientPin();
    setCopiedPin(true);
    if (copiedPinTimerRef.current) clearTimeout(copiedPinTimerRef.current);
    copiedPinTimerRef.current = setTimeout(() => setCopiedPin(false), 2000);
  };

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
            backgroundColor: resolvedColors.surface
          }}
        />
      </View>
    );
  };

  const isCameraActive = isCameraEnabled ?? localCameraActive;
  const isMicActive = isMicEnabled ?? localMicActive;

  const isPrepaidBlocked = paymentPolicy === 'Prepaid' && paymentStatus === 'Unpaid';
  const isAdmitBlocked = isPrepaidBlocked || videoServerUnavailable;
  const isRecordingEnabled = recordingConsentStatus === 'Approved';
  const recordingSubtitle =
    recordingToggleHint ??
    (isRecordingEnabled
      ? 'Recording is on for this consultation.'
      : recordingConsentStatus === 'Rejected'
        ? 'Recording is off for this consultation.'
        : 'Turn on to record this consultation for the medical chart.');
  const isStaffOrDoctor = userRole === 'Clinician' || userRole === 'Staff';
  const isDoctor = userRole === 'Clinician';

  const clearedBannerCopy =
    paymentPolicy === 'Exempt'
      ? {
          title: 'Exempt — Admission Cleared',
          subtitle: 'This consultation is exempt from payment and ready to start.',
        }
      : paymentPolicy === 'Postpaid'
        ? {
            title: 'Postpaid — Admission Cleared',
            subtitle: 'Charges will be settled after the visit. Ready to start.',
          }
        : {
            title:
              paymentStatus === 'Overridden'
                ? 'Prepaid — Override Approved'
                : 'Prepaid — Payment Cleared',
            subtitle:
              paymentStatus === 'Overridden'
                ? 'Staff admission override approved. Ready to start.'
                : 'Prepayment confirmed and ready to start.',
          };

  // Override note validation: reasonNote >= 5 chars
  const trimmedReason = overrideReason.trim();
  const isReasonValid = trimmedReason.length >= 5;
  const canSubmitOverride =
    isReasonValid &&
    !isSubmittingOverride &&
    (Boolean(onStaffPaymentOverride) || Boolean(onEmergencyPaymentOverride));

  const handlePolicyChange = async (newPolicy: 'Prepaid' | 'Postpaid' | 'Exempt') => {
    if (!onChangePaymentPolicy || isUpdatingPolicy || newPolicy === paymentPolicy) return;
    setIsUpdatingPolicy(true);
    try {
      await onChangePaymentPolicy(newPolicy);
    } finally {
      setIsUpdatingPolicy(false);
    }
  };

  const handleToggleMic = () => {
    if (onToggleMic) {
      void onToggleMic();
    } else {
      setLocalMicActive((prev) => !prev);
    }
  };

  const handleToggleCamera = () => {
    if (onToggleCamera) {
      void onToggleCamera();
    } else {
      setLocalCameraActive((prev) => !prev);
    }
  };

  const handleAdmitPress = async () => {
    if (!onAdmitPatient || isAdmitBlocked || isAdmitting) return;
    setIsAdmitting(true);
    try {
      await onAdmitPatient();
    } finally {
      setIsAdmitting(false);
    }
  };

  const handleRetryPress = async () => {
    if (isRetryingVideoServer) return;
    setIsRetryingVideoServer(true);
    try {
      if (onRetryVideoServer) {
        await onRetryVideoServer();
      } else if (isDoctor && onAdmitPatient) {
        await onAdmitPatient();
      } else {
        onEnterCall();
      }
    } finally {
      setIsRetryingVideoServer(false);
    }
  };

  const handleOverrideSubmit = async () => {
    if (!canSubmitOverride) return;
    setIsSubmittingOverride(true);
    try {
      if (onStaffPaymentOverride) {
        await onStaffPaymentOverride(trimmedReason);
      } else if (onEmergencyPaymentOverride) {
        await onEmergencyPaymentOverride(trimmedReason);
      }
      setOverrideModalVisible(false);
      setOverrideReason('');
    } finally {
      setIsSubmittingOverride(false);
    }
  };

  const computedMicPercent = !isMicActive
    ? 0
    : typeof micLevel === 'number'
      ? Math.max(0, Math.min(100, Math.round(micLevel)))
      : 65;

  const isVoiceAudible = isMicActive && computedMicPercent >= 6;

  const waveformHeights = useMemo(() => {
    if (!isMicActive) return [4, 4, 4, 4];
    if (Array.isArray(micBands) && micBands.length >= 4) {
      return micBands.slice(0, 4).map((band, idx) => {
        const pct = Math.max(0, Math.min(100, band));
        if (pct < 4) return 4;
        const maxH = idx === 1 || idx === 2 ? 18 : 14;
        return Math.max(5, Math.min(maxH, Math.round(4 + (pct / 100) * (maxH - 4))));
      });
    }
    if (computedMicPercent < 6) return [4, 4, 4, 4];
    const ratio = computedMicPercent / 100;
    return [
      Math.max(5, Math.round(4 + ratio * 10)),
      Math.max(6, Math.round(4 + ratio * 14)),
      Math.max(6, Math.round(4 + ratio * 13)),
      Math.max(5, Math.round(4 + ratio * 9)),
    ];
  }, [isMicActive, micBands, computedMicPercent]);

  return (
    <View
      style={[styles.container, style]}
      onLayout={(event) => {
        const nextWidth = event?.nativeEvent?.layout?.width;
        if (typeof nextWidth === 'number' && nextWidth > 0) {
          setRoomWidth(nextWidth);
        }
      }}
    >
      {/* Header (can be suppressed when hosted inside a workstation modal header) */}
      {!hideHeader && (
        <View style={[styles.header, isCompactWaitingRoom && styles.headerCompact]}>
          <Text style={styles.headerTitle}>Teleconsultation Waiting Room</Text>
          <Text style={styles.headerSubtitle}>
            {userRole === 'Patient'
              ? `Appointment: ${scheduledTime}`
              : `Appointment: ${scheduledTime} • ID: ${appointmentId || callId}`}
          </Text>
        </View>
      )}

      {/* Content States */}
      {isLoading ? (
        <View style={styles.stateContainer}>
          <ActivityIndicator size="small" color={resolvedColors.primary} />
          <Text style={styles.stateText}>Preparing consultation...</Text>
        </View>
      ) : error ? (
        <View style={styles.stateContainer}>
          <Text style={styles.errorIcon}>!</Text>
          <Text style={styles.errorTitle}>Hardware or Connection Error</Text>
          <Text style={styles.errorSubtitle}>{error}</Text>
        </View>
      ) : (
        <View style={styles.bodyWrapper}>
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={[
              styles.bodyContent,
              isCompactWaitingRoom && styles.bodyContentCompact
            ]}
          >
            {/* Left / Top Column: Live Video Staging Box */}
            <View
              style={[
                styles.previewColumn,
                isCompactWaitingRoom && styles.previewColumnCompact
              ]}
            >
              <View
                style={[
                  styles.previewBox,
                  videoOrientation === 'landscape'
                    ? styles.previewBoxLandscape
                    : styles.previewBoxPortrait,
                  isCompactWaitingRoom &&
                    videoOrientation !== 'landscape' &&
                    styles.previewBoxPortraitCompact
                ]}
              >
                {renderVideoPreview ? (
                  renderVideoPreview()
                ) : (
                  <View style={styles.videoPlaceholder}>
                    {renderIcon ? (
                      renderIcon(isCameraActive ? 'video' : 'videoOff', {
                        size: 32,
                        color: isCameraActive ? resolvedColors.onPrimary : resolvedColors.textLight
                      })
                    ) : (
                      <Text style={styles.videoPlaceholderIcon}>
                        {isCameraActive ? 'CAM' : 'OFF'}
                      </Text>
                    )}
                    <Text style={styles.videoPlaceholderText}>
                      {isCameraActive ? 'Camera Self-Preview Active' : 'Camera Disabled'}
                    </Text>
                  </View>
                )}

                {/* Compact Live Audio Waveform Pill + Optional Media Mode Pill */}
                <View style={styles.topOverlayRow}>
                  <View
                    testID="audio-waveform-meter"
                    accessibilityLabel={
                      !isMicActive
                        ? 'Microphone muted'
                        : isVoiceAudible
                          ? 'Microphone detecting sound'
                          : 'Microphone active'
                    }
                    style={[
                      styles.audioMeterContainer,
                      isVoiceAudible && styles.audioMeterContainerActive,
                    ]}
                  >
                    {renderIcon ? (
                      renderIcon(isMicActive ? 'mic' : 'micOff', {
                        size: 13,
                        color: onDarkSurface
                      })
                    ) : (
                      <Text style={styles.audioMeterIconFallback}>
                        {isMicActive ? 'MIC' : 'OFF'}
                      </Text>
                    )}
                    <View style={styles.waveformBars}>
                      {waveformHeights.map((barHeight, idx) => (
                        <View
                          key={idx}
                          style={[
                            styles.waveformBar,
                            { height: barHeight },
                            isVoiceAudible && styles.waveformBarSpeaking,
                            !isMicActive && styles.waveformBarMuted,
                          ]}
                        />
                      ))}
                    </View>
                  </View>
                  {mediaModeLabel ? (
                    <View style={styles.mediaModeBadge}>
                      <Text style={styles.mediaModeBadgeText}>{mediaModeLabel}</Text>
                    </View>
                  ) : null}
                </View>

                {/* Floating Controls Bar */}
                <View style={styles.mediaBar}>
                  <OverlayTooltip
                    label={isMicActive ? 'Mute microphone' : 'Unmute microphone'}
                    colors={resolvedColors}
                    shadows={resolvedShadows}
                  >
                    <TouchableOpacity
                      style={[styles.mediaButton, !isMicActive && styles.mediaButtonOff]}
                      onPress={handleToggleMic}
                      accessibilityRole="button"
                      accessibilityLabel={isMicActive ? 'Mute microphone' : 'Unmute microphone'}
                    >
                      {renderIcon ? (
                        renderIcon(isMicActive ? 'mic' : 'micOff', {
                          size: 18,
                          color: isMicActive ? resolvedColors.text : onDarkSurface
                        })
                      ) : (
                        <Text style={[styles.mediaButtonText, !isMicActive && styles.mediaButtonTextOff]}>
                          {isMicActive ? 'MIC' : 'MUTE'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </OverlayTooltip>

                  <OverlayTooltip
                    label={isCameraActive ? 'Turn off camera' : 'Turn on camera'}
                    colors={resolvedColors}
                    shadows={resolvedShadows}
                  >
                    <TouchableOpacity
                      style={[styles.mediaButton, !isCameraActive && styles.mediaButtonOff]}
                      onPress={handleToggleCamera}
                      accessibilityRole="button"
                      accessibilityLabel={isCameraActive ? 'Stop video' : 'Start video'}
                    >
                      {renderIcon ? (
                        renderIcon(isCameraActive ? 'video' : 'videoOff', {
                          size: 18,
                          color: isCameraActive ? resolvedColors.text : onDarkSurface
                        })
                      ) : (
                        <Text style={[styles.mediaButtonText, !isCameraActive && styles.mediaButtonTextOff]}>
                          {isCameraActive ? 'CAM' : 'OFF'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </OverlayTooltip>

                  {onToggleOrientation && (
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
                        style={styles.mediaButton}
                        onPress={onToggleOrientation}
                        accessibilityRole="button"
                        accessibilityLabel="Toggle video orientation"
                      >
                        {renderIcon ? (
                          renderIcon('rotate', { size: 18, color: resolvedColors.text })
                        ) : (
                          <Text style={styles.mediaButtonText}>ROTATE</Text>
                        )}
                      </TouchableOpacity>
                    </OverlayTooltip>
                  )}

                  {onToggleMirror && (
                    <OverlayTooltip
                      label={isVideoMirrored ? 'Unmirror preview video' : 'Mirror preview video'}
                      colors={resolvedColors}
                      shadows={resolvedShadows}
                    >
                      <TouchableOpacity
                        testID="btn-toggle-mirror"
                        style={styles.mediaButton}
                        onPress={onToggleMirror}
                        accessibilityRole="button"
                        accessibilityLabel={isVideoMirrored ? 'Unmirror preview video' : 'Mirror preview video'}
                      >
                        {renderMirrorIcon ? (
                          renderMirrorIcon({
                            size: 18,
                            color: isVideoMirrored ? resolvedColors.primary : resolvedColors.text
                          })
                        ) : (
                          <Text style={styles.mediaButtonText}>MIRROR</Text>
                        )}
                      </TouchableOpacity>
                    </OverlayTooltip>
                  )}

                  {(!patientLink && onSharePatientLink) && (
                    <OverlayTooltip
                      label="Copy patient invite link"
                      colors={resolvedColors}
                      shadows={resolvedShadows}
                    >
                      <TouchableOpacity
                        testID="btn-share-patient-link"
                        style={styles.mediaButton}
                        onPress={() => onSharePatientLink?.()}
                        accessibilityRole="button"
                        accessibilityLabel="Share patient invite link"
                      >
                        {renderIcon ? (
                          renderIcon('share', { size: 18, color: resolvedColors.text })
                        ) : (
                          renderFallbackCopyGlyph(false, resolvedColors.text)
                        )}
                      </TouchableOpacity>
                    </OverlayTooltip>
                  )}
                </View>
              </View>
            </View>

            {/* Right / Bottom Column: Unified Clinical Inspector Panel */}
            <View
              style={[
                styles.cardsColumn,
                isCompactWaitingRoom && styles.cardsColumnCompact
              ]}
            >
              <View style={styles.inspectorPanel}>
                {/* Section 1: Participant & Schedule */}
                <View style={styles.inspectorSection}>
                  <View style={styles.participantHeroRow}>
                    <View style={styles.participantAvatar}>
                      <Text style={styles.participantAvatarText}>
                        {computePersonInitials(userRole === 'Patient' ? clinicianName : patientName)}
                      </Text>
                    </View>
                    <View style={styles.participantHeroText}>
                      <Text style={styles.participantNameHero} numberOfLines={1}>
                        {userRole === 'Patient' ? clinicianName : patientName}
                      </Text>
                      <Text style={styles.participantSubline} numberOfLines={1}>
                        {scheduledTime}
                      </Text>
                    </View>
                  </View>
                  {userRole === 'Patient' ? (
                    <View style={styles.metaList}>
                      <View style={styles.detailsRowLast}>
                        <Text style={styles.detailsLabel}>Doctor / Clinician:</Text>
                        <Text style={styles.detailsValue} numberOfLines={1}>{clinicianName}</Text>
                      </View>
                    </View>
                  ) : null}
                </View>

                {/* Section 2: Payment Policy & Prepayment Gate (cleared states stay quiet; only surface warning when blocked) */}
                {(isStaffOrDoctor && onChangePaymentPolicy) || isPrepaidBlocked || !isStaffOrDoctor ? (
                  <>
                    <View style={styles.sectionDivider} />
                    <View style={styles.inspectorSection}>
                      {isStaffOrDoctor && onChangePaymentPolicy && (
                        <View style={isPrepaidBlocked ? styles.policyGroupSpaced : styles.policyGroup}>
                          <Text style={styles.policyCardTitle}>Facility Payment Policy</Text>
                          {renderPaymentPolicyControl ? (
                            renderPaymentPolicyControl({
                              value: paymentPolicy,
                              disabled: isUpdatingPolicy,
                              onChange: (policy) => {
                                void handlePolicyChange(policy);
                              },
                            })
                          ) : (
                            <View style={styles.policySelectorRow}>
                              {(['Prepaid', 'Postpaid', 'Exempt'] as const).map((policy) => {
                                const isSelected = paymentPolicy === policy;
                                return (
                                  <TouchableOpacity
                                    key={policy}
                                    style={[styles.policyOptionButton, isSelected && styles.policyOptionButtonSelected]}
                                    onPress={() => handlePolicyChange(policy)}
                                    disabled={isUpdatingPolicy || isSelected}
                                    accessibilityRole="button"
                                    accessibilityLabel={`Set payment policy to ${policy}`}
                                  >
                                    <Text style={[styles.policyOptionText, isSelected && styles.policyOptionTextSelected]}>
                                      {policy}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          )}
                        </View>
                      )}

                      {isPrepaidBlocked ? (
                        <View style={styles.blockedCard}>
                          <View style={styles.blockedHeaderRow}>
                            {renderIcon ? (
                              renderIcon('lock', { size: 14, color: resolvedColors.warning })
                            ) : (
                              <Text style={styles.blockedIcon}>LOCK</Text>
                            )}
                            <Text style={styles.blockedTitle}>Payment Required Before Consultation</Text>
                          </View>
                          <Text style={styles.blockedSubtitle}>
                            Prepayment Gate: Settlement Required. Admission unlocks once payment is confirmed.
                          </Text>
                          {isStaffOrDoctor && (onStaffPaymentOverride || onEmergencyPaymentOverride) && (
                            renderOverrideAction ? (
                              <View style={styles.overrideActionSlot}>
                                {renderOverrideAction({ onPress: () => setOverrideModalVisible(true) })}
                              </View>
                            ) : (
                              <TouchableOpacity
                                style={styles.overrideButton}
                                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                onPress={() => setOverrideModalVisible(true)}
                                accessibilityRole="button"
                                accessibilityLabel="Staff Plain-Note Override"
                              >
                                <Text style={styles.overrideButtonText}>Staff Admission Override</Text>
                              </TouchableOpacity>
                            )
                          )}
                        </View>
                      ) : !isStaffOrDoctor ? (
                        <View style={styles.clearedCard}>
                          <View style={styles.bannerIconContainer}>
                            {renderIcon ? (
                              renderIcon('shieldCheck', { size: 17, color: resolvedColors.primaryDark })
                            ) : (
                              <Text style={styles.clearedIcon}>OK</Text>
                            )}
                          </View>
                          <View style={styles.gateTextContainer}>
                            <Text style={styles.clearedTitle}>{clearedBannerCopy.title}</Text>
                            <Text style={styles.clearedSubtitle}>{clearedBannerCopy.subtitle}</Text>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  </>
                ) : null}

                {/* Section 3: Call Recording Consent */}
                {recordingConsentStatus !== 'Disabled' && userRole !== 'Patient' && (
                  <>
                    <View style={styles.sectionDivider} />
                    <View style={styles.inspectorSection}>
                      <View style={styles.consentCardRow}>
                        <View style={styles.consentTextColumn}>
                          <Text style={styles.consentTitle}>Call Recording</Text>
                          <Text style={styles.consentSubtitle}>{recordingSubtitle}</Text>
                        </View>
                        <TouchableOpacity
                          testID="switch-call-recording"
                          style={styles.recordingSwitchHitArea}
                          onPress={() =>
                            onSubmitConsent &&
                            onSubmitConsent(
                              !isRecordingEnabled,
                              isRecordingEnabled ? 'Patient declined recording' : undefined,
                            )
                          }
                          accessibilityRole="switch"
                          accessibilityState={{ checked: isRecordingEnabled }}
                          accessibilityLabel={isRecordingEnabled ? 'Turn off call recording' : 'Turn on call recording'}
                        >
                          <View
                            style={[
                              styles.recordingSwitchTrack,
                              isRecordingEnabled && styles.recordingSwitchTrackOn,
                            ]}
                          >
                            <View
                              style={[
                                styles.recordingSwitchThumb,
                                isRecordingEnabled && styles.recordingSwitchThumbOn,
                              ]}
                            />
                          </View>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </>
                )}

                {/* Section 4: Clean Inline Guest PIN & Invite Link Row */}
                {(patientLink || patientPin) && (
                  <>
                    <View style={styles.sectionDivider} />
                    <View style={styles.guestAccessFooterRow}>
                      {patientPin ? (
                        <View style={styles.guestPinGroup}>
                          <Text style={styles.guestAccessMetaLabel}>Guest PIN</Text>
                          <Text testID="text-waiting-room-pin" style={styles.patientPinReadout}>
                            {patientPin}
                          </Text>
                          {onCopyPatientPin && (
                            <OverlayTooltip
                              label={copiedPin ? 'Copied!' : 'Copy access PIN'}
                              placement="top"
                              colors={resolvedColors}
                              shadows={resolvedShadows}
                            >
                              <TouchableOpacity
                                testID="btn-copy-patient-pin"
                                style={styles.shareLinkBadge}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                onPress={() => void handleCopyPinCardPress()}
                                accessibilityRole="button"
                                accessibilityLabel={copiedPin ? 'Copied!' : 'Copy access PIN'}
                              >
                                {copiedPin ? (
                                  renderFallbackCopyGlyph(true, resolvedColors.successText)
                                ) : renderIcon ? (
                                  renderIcon('share', { size: 15, color: resolvedColors.textSecondary })
                                ) : (
                                  renderFallbackCopyGlyph(false, resolvedColors.textSecondary)
                                )}
                              </TouchableOpacity>
                            </OverlayTooltip>
                          )}
                        </View>
                      ) : <View />}

                      {patientPin && patientLink && onSharePatientLink ? (
                        <View style={styles.guestAccessVerticalDivider} />
                      ) : null}

                      {patientLink && onSharePatientLink ? (
                        <View style={styles.inviteCopyActionGroup}>
                          <Text style={styles.guestAccessMetaLabel}>
                            {copiedLink ? 'Link copied' : 'Invite link'}
                          </Text>
                          <OverlayTooltip
                            label={copiedLink ? 'Copied!' : 'Copy patient invite link'}
                            placement="top"
                            colors={resolvedColors}
                            shadows={resolvedShadows}
                          >
                            <TouchableOpacity
                              testID="btn-share-patient-link-card"
                              style={styles.shareLinkBadge}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              onPress={() => void handleCopyLinkCardPress()}
                              accessibilityRole="button"
                              accessibilityLabel={copiedLink ? 'Copied!' : 'Copy patient invite link'}
                            >
                              {copiedLink ? (
                                renderFallbackCopyGlyph(true, resolvedColors.successText)
                              ) : renderIcon ? (
                                renderIcon('share', { size: 16, color: resolvedColors.textSecondary })
                              ) : (
                                renderFallbackCopyGlyph(false, resolvedColors.textSecondary)
                              )}
                            </TouchableOpacity>
                          </OverlayTooltip>
                        </View>
                      ) : null}
                    </View>
                  </>
                )}
              </View>
            </View>
          </ScrollView>

          {/* Pinned Workstation Footer Bar */}
          <View style={[styles.bottomBar, isCompactWaitingRoom && styles.bottomBarCompact]}>
            {!isCompactWaitingRoom ? (
              <Text style={styles.footerHintText} numberOfLines={1}>
                End-to-end encrypted · Check camera and mic before admitting.
              </Text>
            ) : null}

            <View style={[styles.footerActionsGroup, isCompactWaitingRoom && styles.footerActionsGroupCompact]}>
              {renderFooterActions ? (
                renderFooterActions({
                  isCompact: isCompactWaitingRoom,
                  isDoctor,
                  isAdmitBlocked,
                  isAdmitting,
                  isReadyToAdmit,
                  videoServerUnavailable,
                  videoServerBannerMessage,
                  isRetryingVideoServer,
                  onCancel: onCancelCall,
                  onAdmit: () => {
                    void handleAdmitPress();
                  },
                  onEnterCall,
                  onRetryVideoServer: () => {
                    void handleRetryPress();
                  },
                })
              ) : (
                <>
                  <TouchableOpacity
                    style={isCompactWaitingRoom ? styles.cancelButtonCompact : styles.cancelButton}
                    onPress={onCancelCall}
                    accessibilityRole="button"
                  >
                    <Text style={styles.cancelButtonText}>Cancel / Leave</Text>
                  </TouchableOpacity>

                  {videoServerUnavailable ? (
                    <OverlayTooltip
                      label={
                        videoServerBannerMessage ||
                        'Live video server could not be reached. Click to retry.'
                      }
                      placement="top"
                      colors={resolvedColors}
                      shadows={resolvedShadows}
                      style={isCompactWaitingRoom ? styles.admitSlotCompact : styles.admitSlot}
                    >
                      <TouchableOpacity
                        testID="btn-retry-video-server"
                        style={[
                          styles.retryErrorButton,
                          isRetryingVideoServer && styles.admitButtonDisabled
                        ]}
                        onPress={() => void handleRetryPress()}
                        disabled={isRetryingVideoServer}
                        accessibilityRole="button"
                        accessibilityLabel="Video Server Unavailable — Retry"
                      >
                        <Text style={styles.retryErrorButtonText} numberOfLines={1}>
                          {isRetryingVideoServer
                            ? 'Retrying Video Server...'
                            : 'Video Server Unavailable • Retry'}
                        </Text>
                      </TouchableOpacity>
                    </OverlayTooltip>
                  ) : (
                    <>
                      {isDoctor && onAdmitPatient && (
                        <TouchableOpacity
                          style={[
                            styles.admitButton,
                            isCompactWaitingRoom && styles.admitButtonCompact,
                            (isAdmitBlocked || isAdmitting) && styles.admitButtonDisabled,
                          ]}
                          onPress={handleAdmitPress}
                          disabled={isAdmitBlocked || isAdmitting}
                          accessibilityRole="button"
                        >
                          <Text style={styles.admitButtonText}>
                            {isAdmitting ? 'Admitting Patient...' : 'Admit Patient to Call'}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {!isDoctor && (
                        <TouchableOpacity
                          style={[
                            styles.admitButton,
                            isCompactWaitingRoom && styles.admitButtonCompact,
                            !isReadyToAdmit && styles.admitButtonDisabled,
                          ]}
                          onPress={onEnterCall}
                          disabled={!isReadyToAdmit}
                          accessibilityRole="button"
                        >
                          <Text style={styles.admitButtonText}>
                            {isReadyToAdmit ? 'Enter Consultation Room' : 'Waiting for Clinician...'}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </>
                  )}
                </>
              )}
            </View>
          </View>
        </View>
      )}

      {/* Staff Plain-Note Override Modal (only mounted when open to avoid dormant FocusTrap interference) */}
      {overrideModalVisible ? (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setOverrideModalVisible(false)}
        >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Staff Admission Override</Text>
            <Text style={styles.modalDescription}>
              Facility staff or attending clinicians may bypass the prepayment gate by submitting a plain reason note. This administrative action is permanently recorded in the facility audit log.
            </Text>

            <TextInput
              style={styles.modalInput}
              value={overrideReason}
              onChangeText={setOverrideReason}
              placeholder="Enter reason for admission override (min 5 characters)..."
              placeholderTextColor={resolvedColors.textMuted}
              multiline
              numberOfLines={3}
              accessibilityLabel="Override reason input"
            />

            <Text style={[styles.charCountText, !isReasonValid && trimmedReason.length > 0 && styles.charCountWarning]}>
              {trimmedReason.length < 5
                ? `Minimum 5 characters required (${trimmedReason.length}/5)`
                : `Valid reason note (${trimmedReason.length} characters)`}
            </Text>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelButton}
                onPress={() => setOverrideModalVisible(false)}
                disabled={isSubmittingOverride}
                accessibilityRole="button"
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSubmitButton, !canSubmitOverride && styles.modalSubmitButtonDisabled]}
                onPress={handleOverrideSubmit}
                disabled={!canSubmitOverride}
                accessibilityRole="button"
              >
                <Text style={styles.modalSubmitText}>
                  {isSubmittingOverride ? 'Overriding...' : 'Audit & Admit Patient'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
        </Modal>
      ) : null}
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
    backgroundColor: c.background
  },
  header: {
    padding: spaceScale.md,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    ...s.sm
  },
  headerCompact: {
    paddingHorizontal: spaceScale.md,
    paddingVertical: spaceScale.sm
  },
  headerTitle: {
    fontSize: fontSizeScale.xl,
    fontWeight: '700',
    color: c.text
  },
  headerSubtitle: {
    fontSize: fontSizeScale.xs,
    color: c.textSecondary,
    marginTop: spaceScale.xxs
  },
  stateContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spaceScale['2xl']
  },
  stateText: {
    fontSize: fontSizeScale.sm,
    color: c.textSecondary,
    marginTop: spaceScale.sm
  },
  errorIcon: {
    fontSize: fontSizeScale['3xl'],
    color: c.emergency,
    fontWeight: '700',
    marginBottom: spaceScale.xs
  },
  errorTitle: {
    fontSize: fontSizeScale.md,
    fontWeight: '700',
    color: c.emergencyText,
    marginBottom: spaceScale.xxs
  },
  errorSubtitle: {
    fontSize: fontSizeScale.xs,
    color: c.textMuted,
    textAlign: 'center'
  },
  bodyWrapper: {
    flex: 1
  },
  scrollArea: {
    flex: 1
  },
  bodyContent: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    padding: spaceScale.lg,
    paddingBottom: spaceScale.lg,
    gap: spaceScale.lg
  },
  bodyContentCompact: {
    padding: spaceScale.sm,
    paddingBottom: spaceScale.md,
    gap: spaceScale.sm
  },
  previewColumn: {
    flexGrow: 1.5,
    flexBasis: 470,
    minWidth: 280
  },
  previewColumnCompact: {
    minWidth: 0,
    flexBasis: '100%'
  },
  cardsColumn: {
    flexGrow: 1,
    flexBasis: 320,
    minWidth: 280
  },
  cardsColumnCompact: {
    minWidth: 0,
    flexBasis: '100%'
  },
  previewBox: {
    width: '100%',
    backgroundColor: c.surfaceInverse,
    borderRadius: radiusScale.xl,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
    ...s.md
  },
  previewBoxPortrait: {
    aspectRatio: 3 / 4
  },
  previewBoxPortraitCompact: {
    maxHeight: 280
  },
  previewBoxLandscape: {
    aspectRatio: 16 / 9
  },
  videoPlaceholder: {
    alignItems: 'center',
    gap: spaceScale.xs
  },
  videoPlaceholderIcon: {
    fontSize: fontSizeScale['2xl'],
    fontWeight: '700',
    color: c.textLight,
    marginBottom: spaceScale.xxs
  },
  videoPlaceholderText: {
    fontSize: fontSizeScale.sm,
    color: c.textLight
  },
  topOverlayRow: {
    position: 'absolute',
    top: spaceScale.sm + 2,
    left: spaceScale.sm + 2,
    right: spaceScale.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spaceScale.xs
  },
  audioMeterContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: c.overlay,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radiusScale.full,
    borderWidth: 1,
    borderColor: c.transparent,
    ...(isLiveWebDom
      ? ({
          transition: 'background-color 160ms ease, border-color 160ms ease, box-shadow 160ms ease',
        } as any)
      : {})
  },
  audioMeterContainerActive: {
    backgroundColor: c.primary,
    borderColor: onDark,
    ...s.brandSm
  },
  audioMeterIconFallback: {
    fontSize: 10,
    fontWeight: '700',
    color: onDark
  },
  waveformBars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 18
  },
  waveformBar: {
    width: 3,
    borderRadius: radiusScale.full,
    backgroundColor: onDark,
    opacity: 0.45,
    ...(isLiveWebDom
      ? ({
          transition: 'height 75ms ease-out, opacity 140ms ease',
        } as any)
      : {})
  },
  waveformBarSpeaking: {
    backgroundColor: onDark,
    opacity: 1
  },
  waveformBarMuted: {
    backgroundColor: c.textLight,
    opacity: 0.35
  },
  mediaModeBadge: {
    backgroundColor: c.overlay,
    paddingHorizontal: spaceScale.sm,
    paddingVertical: spaceScale.xs,
    borderRadius: radiusScale.full
  },
  mediaModeBadgeText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: onDark
  },
  mediaBar: {
    position: 'absolute',
    bottom: spaceScale.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm,
    backgroundColor: c.overlay,
    paddingHorizontal: spaceScale.sm,
    paddingVertical: spaceScale.xs,
    borderRadius: radiusScale.full,
    zIndex: 25,
    overflow: 'visible'
  },
  mediaButton: {
    minWidth: sizes.touchTarget,
    minHeight: sizes.touchTarget,
    backgroundColor: c.surface,
    borderRadius: radiusScale.full,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.sm
  },
  mediaButtonOff: {
    backgroundColor: c.emergency,
    ...s.dangerSm
  },
  mediaButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: c.text
  },
  mediaButtonTextOff: {
    color: onDark
  },
  guestAccessFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spaceScale.sm,
    paddingHorizontal: spaceScale.md,
    paddingVertical: spaceScale.xs + 2,
    zIndex: 25,
    overflow: 'visible'
  },
  guestPinGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    zIndex: 25,
    overflow: 'visible'
  },
  guestAccessMetaLabel: {
    fontSize: fontSizeScale.xs,
    fontWeight: '500',
    color: c.textMuted
  },
  patientPinReadout: {
    fontSize: fontSizeScale.md,
    fontWeight: '700',
    letterSpacing: 2.2,
    color: c.text,
    fontVariant: ['tabular-nums']
  },
  guestAccessVerticalDivider: {
    width: 1,
    height: 20,
    backgroundColor: c.borderLight
  },
  inviteCopyActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    zIndex: 25,
    overflow: 'visible'
  },
  shareLinkBadge: {
    minWidth: 36,
    minHeight: 36,
    padding: spaceScale.xs,
    backgroundColor: c.transparent,
    borderWidth: 0,
    borderRadius: radiusScale.xs,
    justifyContent: 'center',
    alignItems: 'center'
  },
  inspectorPanel: {
    backgroundColor: c.surface,
    borderColor: c.borderLight,
    borderWidth: 1,
    borderRadius: radiusScale.lg,
    overflow: 'visible'
  },
  inspectorSection: {
    padding: spaceScale.md
  },
  sectionDivider: {
    height: 1,
    backgroundColor: c.borderLight
  },
  participantHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm
  },
  participantAvatar: {
    width: 38,
    height: 38,
    borderRadius: radiusScale.full,
    backgroundColor: c.surfaceSubtle,
    borderWidth: 1,
    borderColor: c.borderLight,
    alignItems: 'center',
    justifyContent: 'center'
  },
  participantAvatarText: {
    fontSize: fontSizeScale.sm,
    fontWeight: '700',
    color: c.text
  },
  participantHeroText: {
    flex: 1,
    minWidth: 0
  },
  participantNameHero: {
    fontSize: fontSizeScale.md,
    fontWeight: '700',
    color: c.text
  },
  participantSubline: {
    fontSize: fontSizeScale.xs,
    color: c.textMuted,
    marginTop: 1
  },
  metaList: {
    backgroundColor: c.surfaceSubtle,
    borderRadius: radiusScale.sm,
    paddingHorizontal: spaceScale.sm,
    paddingVertical: spaceScale.xs + 2,
    gap: spaceScale.xs
  },
  detailsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spaceScale.sm
  },
  detailsRowLast: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spaceScale.sm
  },
  detailsLabel: {
    fontSize: fontSizeScale.xs,
    color: c.textMuted
  },
  detailsValue: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: c.text,
    flexShrink: 1,
    textAlign: 'right'
  },
  policyGroup: {
    marginBottom: 0
  },
  policyGroupSpaced: {
    marginBottom: spaceScale.sm
  },
  policyCardTitle: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: c.textSecondary,
    marginBottom: spaceScale.xs + 2
  },
  policySelectorRow: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: c.surfaceSubtle,
    borderRadius: radiusScale.md,
    borderWidth: 1,
    borderColor: c.borderLight,
    padding: 3
  },
  policyOptionButton: {
    flex: 1,
    minHeight: 36,
    borderRadius: radiusScale.sm,
    backgroundColor: c.transparent,
    borderColor: c.transparent,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.none
  },
  policyOptionButtonSelected: {
    backgroundColor: c.primary,
    borderColor: c.primaryDark,
    ...s.brandSm
  },
  policyOptionText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: c.textSecondary
  },
  policyOptionTextSelected: {
    color: c.onPrimary,
    fontWeight: '700'
  },
  blockedCard: {
    backgroundColor: c.surfaceSubtle,
    borderColor: c.borderLight,
    borderWidth: 1,
    borderLeftWidth: 3,
    borderLeftColor: c.warning,
    borderRadius: radiusScale.md,
    paddingHorizontal: spaceScale.sm + 4,
    paddingVertical: spaceScale.sm + 2,
    gap: 4
  },
  blockedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  bannerIconContainer: {
    width: 30,
    height: 30,
    borderRadius: radiusScale.full,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center'
  },
  blockedIcon: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: c.warningText
  },
  gateTextContainer: {
    flex: 1
  },
  blockedTitle: {
    fontSize: fontSizeScale.xs,
    fontWeight: '600',
    color: c.text
  },
  blockedSubtitle: {
    fontSize: 11,
    lineHeight: 16,
    color: c.textMuted
  },
  overrideActionSlot: {
    marginTop: 6,
    alignSelf: 'flex-start'
  },
  overrideButton: {
    marginTop: 6,
    alignSelf: 'flex-start',
    backgroundColor: c.surface,
    borderColor: c.border,
    borderWidth: 1,
    paddingHorizontal: spaceScale.sm + 2,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radiusScale.sm
  },
  overrideButtonText: {
    fontSize: 11,
    fontWeight: '600',
    color: c.textSecondary
  },
  clearedCard: {
    backgroundColor: c.primarySubtle,
    borderColor: c.primaryBorder,
    borderWidth: 1,
    borderRadius: radiusScale.md,
    padding: spaceScale.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm,
    ...s.brandSubtle
  },
  clearedIcon: {
    fontSize: fontSizeScale.md,
    fontWeight: '700',
    color: c.primaryDark
  },
  clearedTitle: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: c.primaryDark
  },
  clearedSubtitle: {
    fontSize: fontSizeScale.xs,
    color: c.primaryDark,
    marginTop: 2
  },
  consentCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spaceScale.md
  },
  consentTextColumn: {
    flex: 1
  },
  consentTitle: {
    fontSize: fontSizeScale.sm,
    fontWeight: '600',
    color: c.text,
    marginBottom: 2
  },
  consentSubtitle: {
    fontSize: fontSizeScale.xs,
    color: c.textMuted,
    lineHeight: 16
  },
  recordingSwitchHitArea: {
    minWidth: sizes.touchTarget,
    minHeight: sizes.touchTarget,
    alignItems: 'center',
    justifyContent: 'center'
  },
  recordingSwitchTrack: {
    width: 44,
    height: 24,
    borderRadius: radiusScale.full,
    backgroundColor: c.border,
    padding: 2,
    justifyContent: 'center'
  },
  recordingSwitchTrackOn: {
    backgroundColor: c.primary,
    ...s.brandSubtle
  },
  recordingSwitchThumb: {
    width: 20,
    height: 20,
    borderRadius: radiusScale.full,
    backgroundColor: onDark,
    alignSelf: 'flex-start',
    ...s.sm
  },
  recordingSwitchThumbOn: {
    alignSelf: 'flex-end'
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spaceScale.md,
    paddingHorizontal: spaceScale.lg,
    paddingVertical: spaceScale.md,
    borderTopWidth: 1,
    borderTopColor: c.borderLight,
    backgroundColor: c.surface
  },
  bottomBarCompact: {
    gap: spaceScale.xs,
    paddingHorizontal: spaceScale.sm,
    paddingVertical: spaceScale.sm
  },
  footerHintText: {
    fontSize: fontSizeScale.xs,
    color: c.textMuted,
    flexShrink: 1
  },
  footerActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm
  },
  footerActionsGroupCompact: {
    flex: 1
  },
  cancelButton: {
    minWidth: 132,
    minHeight: 42,
    paddingHorizontal: spaceScale.md,
    borderRadius: radiusScale.md,
    backgroundColor: c.primarySubtle,
    borderWidth: 1,
    borderColor: c.primaryBorder,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.brandSubtle
  },
  cancelButtonCompact: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: spaceScale.sm,
    borderRadius: radiusScale.md,
    backgroundColor: c.primarySubtle,
    borderWidth: 1,
    borderColor: c.primaryBorder,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.brandSubtle
  },
  cancelButtonText: {
    fontSize: fontSizeScale.sm,
    fontWeight: '600',
    color: c.primaryDark
  },
  admitButton: {
    minWidth: 204,
    minHeight: 42,
    paddingHorizontal: spaceScale.lg,
    borderRadius: radiusScale.md,
    backgroundColor: c.primary,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.brandSm
  },
  admitButtonCompact: {
    flex: 2,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: spaceScale.md
  },
  admitSlot: {
    minWidth: 220
  },
  admitSlotCompact: {
    flex: 2
  },
  retryErrorButton: {
    width: '100%',
    minHeight: 42,
    paddingHorizontal: spaceScale.md,
    borderRadius: radiusScale.md,
    backgroundColor: c.emergency,
    justifyContent: 'center',
    alignItems: 'center',
    ...s.dangerSm
  },
  retryErrorButtonText: {
    fontSize: fontSizeScale.xs,
    fontWeight: '700',
    color: onDark
  },
  admitButtonDisabled: {
    opacity: 0.5,
    ...s.none
  },
  admitButtonText: {
    fontSize: fontSizeScale.sm,
    fontWeight: '700',
    color: c.onPrimary
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: c.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spaceScale.md
  },
  modalContent: {
    width: '100%',
    maxWidth: 480,
    backgroundColor: c.surface,
    borderRadius: radiusScale.md,
    padding: spaceScale.lg,
    borderWidth: 1,
    borderColor: c.border,
    ...s.lg
  },
  modalTitle: {
    fontSize: fontSizeScale.lg,
    fontWeight: '700',
    color: c.text,
    marginBottom: spaceScale.xs
  },
  modalDescription: {
    fontSize: fontSizeScale.xs,
    color: c.textSecondary,
    marginBottom: spaceScale.md,
    lineHeight: 18
  },
  modalInput: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radiusScale.sm,
    padding: spaceScale.sm,
    fontSize: fontSizeScale.xs,
    color: c.text,
    minHeight: sizes.touchTarget * 1.8,
    textAlignVertical: 'top'
  },
  charCountText: {
    fontSize: fontSizeScale.xs,
    color: c.textMuted,
    marginTop: spaceScale.xs,
    marginBottom: spaceScale.md
  },
  charCountWarning: {
    color: c.warningText,
    fontWeight: '600'
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spaceScale.sm
  },
  modalCancelButton: {
    minHeight: sizes.touchTarget,
    paddingHorizontal: spaceScale.md,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radiusScale.sm,
    backgroundColor: c.primarySubtle,
    borderWidth: 1,
    borderColor: c.primaryBorder,
    ...s.brandSubtle
  },
  modalCancelText: {
    fontSize: fontSizeScale.xs,
    color: c.primaryDark,
    fontWeight: '600'
  },
  modalSubmitButton: {
    minHeight: sizes.touchTarget,
    paddingHorizontal: spaceScale.md,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radiusScale.sm,
    backgroundColor: c.emergency,
    ...s.dangerSm
  },
  modalSubmitButtonDisabled: {
    opacity: 0.5,
    ...s.none
  },
  modalSubmitText: {
    fontSize: fontSizeScale.xs,
    color: onDark,
    fontWeight: '700'
  }
  });
}
