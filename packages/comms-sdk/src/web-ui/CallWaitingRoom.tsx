import React, { useEffect, useMemo, useRef, useState } from 'react';
import { lightColors } from '@clinicez/design-tokens';
import { WebCallWaitingRoomProps } from './types';
import { OverlayTooltip } from './OverlayTooltip';
import { resolveWebTheme } from './shadows';
import {
  VideoIcon,
  VideoOffIcon,
  MicIcon,
  MicOffIcon,
  RotateCwIcon,
  FlipHorizontalIcon,
  ShareIcon,
  CopyIcon,
  CheckIcon,
  LockIcon,
  ShieldCheckIcon,
  AlertCircleIcon,
  LoaderIcon
} from './icons';

const HONORIFIC_PREFIX_RE = /^(dr|dra|prof|atty|mr|mrs|ms|mx)\.?$/i;

function computePersonInitials(rawName?: string): string {
  const cleaned = (rawName ?? '').trim();
  if (!cleaned) return 'DR';
  let normalized = cleaned;
  if (cleaned.includes(',')) {
    const [leftPart, rightPart] = cleaned.split(',', 2);
    const leftTrim = leftPart.trim();
    const rightTrim = rightPart.trim();
    const rightTokens = rightTrim.split(/\s+/).filter(Boolean);
    const looksLikeCredential =
      rightTokens.length === 1 &&
      /^(md|do|rn|np|pa|phd|dmd|dds|rmt|ptrp|fpps|fpoa|dpps|jr|sr|ii|iii|iv)\.?$/i.test(rightTokens[0]);
    normalized = looksLikeCredential ? leftTrim : `${rightTrim} ${leftTrim}`.trim();
  }
  const parts = normalized
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => !HONORIFIC_PREFIX_RE.test(token));
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return (parts[0] ?? cleaned).slice(0, 2).toUpperCase();
}

export const CallWaitingRoom: React.FC<WebCallWaitingRoomProps> = ({
  callId,
  appointmentId,
  userRole,
  patientName,
  clinicianName,
  clinicName,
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
  renderVideoPreview,
  renderIcon,
  renderMirrorIcon,
  renderHeader,
  renderPatientVisitCard,
  hideHeader = false,
  mediaModeLabel,
  isLoading = false,
  error = null,
  className = '',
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
  colors,
  shadows
}) => {
  const webTheme = useMemo(() => resolveWebTheme(colors, shadows), [colors, shadows]);
  const webShadows = webTheme.shadows;
  const webColors = webTheme.colors;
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

  useEffect(() => {
    return () => {
      if (copiedLinkTimerRef.current) clearTimeout(copiedLinkTimerRef.current);
      if (copiedPinTimerRef.current) clearTimeout(copiedPinTimerRef.current);
    };
  }, []);

  const handleCopyLinkCardClick = async () => {
    if (!onSharePatientLink) return;
    await onSharePatientLink();
    setCopiedLink(true);
    if (copiedLinkTimerRef.current) clearTimeout(copiedLinkTimerRef.current);
    copiedLinkTimerRef.current = setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyPinCardClick = async () => {
    if (!onCopyPatientPin) return;
    await onCopyPatientPin();
    setCopiedPin(true);
    if (copiedPinTimerRef.current) clearTimeout(copiedPinTimerRef.current);
    copiedPinTimerRef.current = setTimeout(() => setCopiedPin(false), 2000);
  };

  const isCameraActive = isCameraEnabled ?? localCameraActive;
  const isMicActive = isMicEnabled ?? localMicActive;

  const isPrepaidBlocked = paymentPolicy === 'Prepaid' && paymentStatus === 'Unpaid';
  const isAdmitBlocked = isPrepaidBlocked || videoServerUnavailable;
  const isStaffOrDoctor = userRole === 'Clinician' || userRole === 'Staff';
  const isDoctor = userRole === 'Clinician';
  const isPatientView = userRole === 'Patient';
  const showRecordingConsent = recordingConsentStatus !== 'Disabled' && userRole !== 'Patient';

  const isRecordingEnabled = recordingConsentStatus === 'Approved';
  const recordingSubtitle =
    recordingToggleHint ??
    (isRecordingEnabled
      ? 'Recording is on for this consultation.'
      : recordingConsentStatus === 'Rejected'
        ? 'Recording is off for this consultation.'
        : 'Turn on to record this consultation for the medical chart.');
  const trimmedReason = overrideReason.trim();
  const isReasonValid = trimmedReason.length >= 5;
  const canSubmitOverride =
    isReasonValid &&
    !isSubmittingOverride &&
    (Boolean(onStaffPaymentOverride) || Boolean(onEmergencyPaymentOverride));

  const clearedBannerCopy =
    paymentPolicy === 'Exempt'
      ? isPatientView
        ? {
            title: isReadyToAdmit ? 'Ready to Join' : 'No Payment Needed',
            subtitle: isReadyToAdmit
              ? 'Your video room is ready. Tap Join Video Call below.'
              : 'Everything is set. Please wait while your doctor opens the room.',
          }
        : {
            title: 'Exempt — Admission Cleared',
            subtitle: 'This consultation is exempt from payment and ready to start.',
          }
      : paymentPolicy === 'Postpaid'
        ? isPatientView
          ? {
              title: isReadyToAdmit ? 'Ready to Join' : 'Pay After Your Visit',
              subtitle: isReadyToAdmit
                ? 'Your video room is ready. Tap Join Video Call below.'
                : 'No payment is needed now. Please wait while your doctor opens the room.',
            }
          : {
              title: 'Postpaid — Admission Cleared',
              subtitle: 'Charges will be settled after the visit. Ready to start.',
            }
        : isPatientView
          ? {
              title: 'Ready to Join',
              subtitle: isReadyToAdmit
                ? 'Payment confirmed. Tap Join Video Call below.'
                : 'Payment confirmed. Please wait while your doctor opens the room.',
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

  const handleOverrideSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
    <div className={`flex flex-col ${renderHeader ? 'min-h-0 flex-1' : 'min-h-dvh'} w-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 ${className}`}>
      {/* Header */}
      {!hideHeader && (
        renderHeader ? (
          renderHeader()
        ) : (
        <header className="w-full bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  {isPatientView && clinicName ? (
                    <>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {clinicName}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">/</span>
                    </>
                  ) : null}
                  <h1 className={isPatientView ? 'text-sm font-medium text-slate-600 dark:text-slate-400 truncate' : 'text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100'}>
                    {isPatientView ? 'Waiting Room' : 'Teleconsultation Waiting Room'}
                    <span className="sr-only"> (Teleconsultation Staging &amp; Waiting Room)</span>
                  </h1>
                </div>
                {!isPatientView ? (
                  <p className="text-xs text-slate-500">
                    {`Appointment: ${scheduledTime} • ID: ${appointmentId || callId}`}
                  </p>
                ) : null}
              </div>
            </div>
            {isPatientView ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
                <ShieldCheckIcon size={13} />
                <span>Encrypted Video</span>
              </span>
            ) : null}
          </div>
        </header>
        )
      )}

      {/* Content States */}
      {isLoading ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-slate-400" role="status">
          <LoaderIcon size={32} className="animate-spin mb-2" />
          <p className="text-sm">
            Checking camera and microphone...
            <span className="sr-only"> Staging teleconsultation hardware</span>
          </p>
        </div>
      ) : error ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center" role="alert">
          <AlertCircleIcon size={32} className="mb-2 text-red-600" />
          <p className="text-sm font-semibold text-red-600 dark:text-red-400 mb-1">
            Hardware or Media Connection Error
          </p>
          <p className="text-xs text-slate-500">{error}</p>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center overflow-y-auto px-4 sm:px-6 py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
          <div className="max-w-2xl md:max-w-5xl mx-auto w-full">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            <div className="md:col-span-7 space-y-3">
              {/* Dynamic Video Preview */}
              <div
                className={`relative ${
                  videoOrientation === 'landscape'
                    ? 'aspect-video w-full'
                    : 'aspect-[3/4] max-w-[240px] sm:max-w-xs md:max-w-sm mx-auto w-full'
                } rounded-xl bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center overflow-hidden shadow-xs`}
              >
                {renderVideoPreview ? (
                  renderVideoPreview()
                ) : (
                  <div className="text-center text-slate-400 px-3">
                    <div className="text-4xl mb-2 font-bold flex items-center justify-center">
                      {renderIcon ? (
                        renderIcon(isCameraActive ? 'video' : 'videoOff', { size: 32 })
                      ) : (
                        <>
                          <span className="sr-only">{isCameraActive ? 'CAM' : 'OFF'}</span>
                          {isCameraActive ? <VideoIcon size={32} /> : <VideoOffIcon size={32} />}
                        </>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm font-medium">
                      {isCameraActive
                        ? isPatientView
                          ? 'Camera is on'
                          : 'Camera Self-Preview Active'
                        : isPatientView
                          ? 'Camera is off'
                          : 'Camera Disabled'}
                    </p>
                  </div>
                )}

                {/* Compact Live Audio Waveform Pill + Optional Media Mode Pill */}
                <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
                  <div
                    data-testid="audio-waveform-meter"
                    aria-label={
                      !isMicActive
                        ? 'Microphone muted'
                        : isVoiceAudible
                          ? 'Microphone detecting sound'
                          : 'Microphone active'
                    }
                    className="inline-flex items-center gap-1.5 backdrop-blur-md px-2.5 py-1.5 rounded-full border text-white transition-[background-color,border-color,box-shadow] duration-150"
                    style={{
                      backgroundColor: isVoiceAudible ? webColors.primary : 'rgba(15, 23, 42, 0.68)',
                      borderColor: isVoiceAudible ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.14)',
                    }}
                  >
                    {renderIcon ? (
                      renderIcon(isMicActive ? 'mic' : 'micOff', {
                        size: 13,
                        color: '#FFFFFF',
                      })
                    ) : isMicActive ? (
                      <MicIcon size={13} />
                    ) : (
                      <MicOffIcon size={13} />
                    )}
                    <div className="flex items-center gap-[2.5px] h-4" aria-hidden="true">
                      {waveformHeights.map((barHeight, idx) => (
                        <span
                          key={idx}
                          className="w-[3px] rounded-full transition-[height,opacity] duration-75"
                          style={{
                            height: `${barHeight}px`,
                            backgroundColor: '#FFFFFF',
                            opacity: !isMicActive ? 0.35 : isVoiceAudible ? 1 : 0.48,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  {mediaModeLabel && (
                    <span className="bg-black/55 backdrop-blur-md px-2.5 py-1 rounded-md border border-white/10 text-xs font-medium text-white">
                      {mediaModeLabel}
                    </span>
                  )}
                </div>

                {/* Frosted Media Control Dock */}
                <div className="absolute bottom-3.5 flex items-center gap-2 bg-black/50 backdrop-blur-md px-2.5 py-1.5 rounded-full border border-white/15">
              <OverlayTooltip label={isMicActive ? 'Mute microphone' : 'Unmute microphone'}>
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-xs font-bold transition-colors cursor-pointer ${
                    isMicActive
                      ? 'bg-white text-slate-900 hover:bg-slate-100'
                      : 'bg-red-600 text-white hover:bg-red-700'
                  }`}
                  style={{
                    boxShadow: isMicActive ? webShadows.sm : webShadows.dangerSm,
                  }}
                  aria-label={isMicActive ? 'Mute microphone' : 'Unmute microphone'}
                  title={isMicActive ? 'Mute microphone' : 'Unmute microphone'}
                >
                  {renderIcon ? (
                    renderIcon(isMicActive ? 'mic' : 'micOff', { size: 17 })
                  ) : (
                    <>
                      <span className="sr-only">{isMicActive ? 'MIC' : 'MUTE'}</span>
                      {isMicActive ? <MicIcon size={17} /> : <MicOffIcon size={17} />}
                    </>
                  )}
                </button>
              </OverlayTooltip>

              <OverlayTooltip label={isCameraActive ? 'Turn off camera' : 'Turn on camera'}>
                <button
                  type="button"
                  onClick={handleToggleCamera}
                  className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-xs font-bold transition-colors cursor-pointer ${
                    isCameraActive
                      ? 'bg-white text-slate-900 hover:bg-slate-100'
                      : 'bg-red-600 text-white hover:bg-red-700'
                  }`}
                  style={{
                    boxShadow: isCameraActive ? webShadows.sm : webShadows.dangerSm,
                  }}
                  aria-label={isCameraActive ? 'Stop video' : 'Start video'}
                  title={isCameraActive ? 'Turn off camera' : 'Turn on camera'}
                >
                  {renderIcon ? (
                    renderIcon(isCameraActive ? 'video' : 'videoOff', { size: 17 })
                  ) : (
                    <>
                      <span className="sr-only">{isCameraActive ? 'CAM' : 'OFF'}</span>
                      {isCameraActive ? <VideoIcon size={17} /> : <VideoOffIcon size={17} />}
                    </>
                  )}
                </button>
              </OverlayTooltip>

              {onToggleOrientation && (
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
                    onClick={onToggleOrientation}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-xs font-bold transition-colors bg-white text-slate-900 hover:bg-slate-100 cursor-pointer"
                    style={{ boxShadow: webShadows.sm }}
                    aria-label="Toggle camera orientation"
                    title="Toggle camera orientation"
                  >
                    {renderIcon ? (
                      renderIcon('rotate', { size: 17 })
                    ) : (
                      <>
                        <span className="sr-only">{videoOrientation === 'landscape' ? 'PORTRAIT' : 'LANDSCAPE'}</span>
                        <RotateCwIcon size={17} />
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              )}

              {onToggleMirror && (
                <OverlayTooltip label={isVideoMirrored ? 'Unmirror preview video' : 'Mirror preview video'}>
                  <button
                    type="button"
                    id="btn-toggle-mirror"
                    data-testid="btn-toggle-mirror"
                    onClick={onToggleMirror}
                    className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-xs font-bold transition-colors cursor-pointer ${
                      isVideoMirrored
                        ? 'bg-teal-600 text-white hover:bg-teal-700'
                        : 'bg-white text-slate-900 hover:bg-slate-100'
                    }`}
                    style={
                      isVideoMirrored
                        ? {
                            backgroundColor: webColors.primary,
                            color: webColors.onPrimary,
                            boxShadow: webShadows.brandSm,
                          }
                        : { boxShadow: webShadows.sm }
                    }
                    aria-pressed={isVideoMirrored}
                    aria-label={isVideoMirrored ? 'Unmirror preview video' : 'Mirror preview video'}
                    title={isVideoMirrored ? 'Unmirror preview video' : 'Mirror preview video'}
                  >
                    {renderMirrorIcon ? (
                      renderMirrorIcon({ size: 17 })
                    ) : (
                      <>
                        <span className="sr-only">{isVideoMirrored ? 'UNMIRROR' : 'MIRROR'}</span>
                        <FlipHorizontalIcon size={17} />
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              )}

              {(!patientLink && onSharePatientLink) && (
                <OverlayTooltip label="Copy patient invite link">
                  <button
                    type="button"
                    id="btn-share-patient-link"
                    data-testid="btn-share-patient-link"
                    onClick={() => void onSharePatientLink?.()}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-xs font-bold transition-colors bg-white text-slate-900 hover:bg-slate-100 cursor-pointer"
                    style={{ boxShadow: webShadows.sm }}
                    aria-label="Share patient invite link"
                    title="Copy patient invite link"
                  >
                    {renderIcon ? (
                      renderIcon('share', { size: 17 })
                    ) : (
                      <>
                        <span className="sr-only">SHARE</span>
                        <ShareIcon size={17} />
                      </>
                    )}
                  </button>
                </OverlayTooltip>
              )}
                </div>
              </div>
            </div>

          <div className="md:col-span-5">
            {isPatientView ? (
              renderPatientVisitCard ? (
                renderPatientVisitCard({
                  clinicianName,
                  scheduledTime,
                  isPrepaidBlocked,
                  isReadyToAdmit,
                  videoServerUnavailable,
                  isRetryingVideoServer,
                  onEnterCall,
                  onCancelCall,
                  onRetryVideoServer: () => void handleRetryPress(),
                })
              ) : (
              /* Fallback Guest Patient Waiting Room Card (flat neutral surface, zero glow) */
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden divide-y divide-slate-200/80 dark:divide-slate-800">
                {/* Section 1: Clinician & Appointment */}
                <div className="p-5 space-y-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-10 w-10 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100">
                      {computePersonInitials(clinicianName)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Your Doctor
                      </p>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {clinicianName}
                      </p>
                    </div>
                  </div>

                  {scheduledTime ? (
                    <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Scheduled</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 text-right">
                        {scheduledTime}
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Section 2: Readiness / Payment Status */}
                <div className="p-5">
                  {isPrepaidBlocked ? (
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-amber-500 bg-slate-50 dark:bg-slate-900/60 flex items-start gap-2.5">
                      <span className="mt-0.5 text-amber-600 dark:text-amber-400 shrink-0">
                        {renderIcon ? (
                          renderIcon('lock', { size: 15 })
                        ) : (
                          <>
                            <span className="sr-only">LOCK</span>
                            <LockIcon size={15} />
                          </>
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Payment Needed Before Joining
                          <span className="sr-only"> (Prepayment Gate: Settlement Required)</span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                          Please complete payment with the clinic so your visit can begin.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-start gap-2.5">
                      <span className="mt-0.5 shrink-0" style={{ color: webColors.primaryDark }}>
                        {renderIcon ? (
                          renderIcon('shieldCheck', { size: 15 })
                        ) : (
                          <>
                            <span className="sr-only">OK</span>
                            <ShieldCheckIcon size={15} />
                          </>
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {clearedBannerCopy.title}
                        </p>
                        <p className="text-xs mt-0.5 leading-relaxed text-slate-500 dark:text-slate-400">
                          {clearedBannerCopy.subtitle}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Section 3: Standard Rectangular Action Footer */}
                <div className="px-5 py-4 bg-slate-50/70 dark:bg-slate-900/40 flex flex-col-reverse sm:flex-row items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onCancelCall}
                    className="w-full sm:flex-1 h-9 px-4 rounded-md text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Leave
                  </button>

                  {videoServerUnavailable ? (
                    <OverlayTooltip
                      label={
                        videoServerBannerMessage ||
                        'Live video server could not be reached. Click to retry.'
                      }
                      placement="top"
                      className="w-full sm:flex-[2] min-w-0"
                    >
                      <button
                        type="button"
                        data-testid="btn-retry-video-server"
                        onClick={() => void handleRetryPress()}
                        disabled={isRetryingVideoServer}
                        className="w-full h-9 px-4 rounded-md text-sm font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-60 transition-colors truncate cursor-pointer"
                        aria-label="Video Server Unavailable — Retry"
                      >
                        {isRetryingVideoServer ? 'Reconnecting...' : 'Connection Issue — Tap to Retry'}
                      </button>
                    </OverlayTooltip>
                  ) : (
                    <button
                      type="button"
                      onClick={onEnterCall}
                      disabled={!isReadyToAdmit}
                      className="w-full sm:flex-[2] h-9 px-4 rounded-md text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 transition-colors cursor-pointer"
                      style={{
                        backgroundColor: webColors.primary,
                        color: webColors.onPrimary,
                      }}
                    >
                      {isReadyToAdmit ? 'Join Video Call' : 'Waiting for Your Doctor...'}
                    </button>
                  )}
                </div>
              </div>
              )
            ) : (
              /* Staff / Clinician Web Waiting Room Cards */
              <div className="space-y-4">
                {(patientLink || patientPin) && (
                  <div className="flex flex-col gap-2 p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs shadow-xs">
                    {patientLink && (
                      <div className="flex items-center justify-between">
                        <div className="flex flex-col min-w-0 pr-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            Patient Consultation Link
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 font-mono text-[11px] truncate">
                            {patientLink}
                          </span>
                        </div>
                        {onSharePatientLink && (
                          <OverlayTooltip label={copiedLink ? 'Copied!' : 'Copy patient invite link'} placement="bottom">
                            <button
                              type="button"
                              id="btn-share-patient-link-card"
                              data-testid="btn-share-patient-link-card"
                              onClick={() => void handleCopyLinkCardClick()}
                              className="min-h-[36px] min-w-[36px] p-1.5 rounded-md bg-transparent hover:opacity-75 transition-opacity flex items-center justify-center shrink-0 border-0 cursor-pointer"
                              style={{
                                color: copiedLink ? lightColors.successText : webColors.primary,
                              }}
                              aria-label={copiedLink ? 'Copied!' : 'Copy patient consultation link'}
                              title={copiedLink ? 'Copied!' : 'Copy patient invite link'}
                            >
                              {copiedLink ? (
                                <CheckIcon size={16} />
                              ) : renderIcon ? (
                                renderIcon('share', { size: 16, color: webColors.primary })
                              ) : (
                                <CopyIcon size={16} />
                              )}
                            </button>
                          </OverlayTooltip>
                        )}
                      </div>
                    )}
                    {patientPin && (
                      <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            Access PIN:
                          </span>
                          <span
                            data-testid="text-waiting-room-pin"
                            className="font-mono font-bold tracking-wider text-slate-900 dark:text-slate-100"
                          >
                            {patientPin}
                          </span>
                        </div>
                        {onCopyPatientPin && (
                          <OverlayTooltip label={copiedPin ? 'Copied!' : 'Copy access PIN'} placement="bottom">
                            <button
                              type="button"
                              id="btn-copy-patient-pin"
                              data-testid="btn-copy-patient-pin"
                              onClick={() => void handleCopyPinCardClick()}
                              className="min-h-[36px] min-w-[36px] p-1.5 rounded-md bg-transparent hover:opacity-75 transition-opacity flex items-center justify-center shrink-0 border-0 cursor-pointer"
                              style={{
                                color: copiedPin ? lightColors.successText : webColors.primary,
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
                          </OverlayTooltip>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div
                  className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs sm:text-sm"
                  style={{ boxShadow: webShadows.sm }}
                >
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Patient:</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">{patientName}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Doctor / Clinician:</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">{clinicianName}</span>
                  </div>
                </div>

                {isStaffOrDoctor && onChangePaymentPolicy && (
                  <div
                    className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                    style={{ boxShadow: webShadows.sm }}
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Facility Payment Policy
                      </span>
                      {isUpdatingPolicy && <span className="text-xs text-slate-400">Updating...</span>}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(['Prepaid', 'Postpaid', 'Exempt'] as const).map((policy) => {
                        const isSelected = paymentPolicy === policy;
                        return (
                          <button
                            key={policy}
                            type="button"
                            onClick={() => handlePolicyChange(policy)}
                            disabled={isUpdatingPolicy || isSelected}
                            className={`min-h-[44px] px-3 py-2 rounded-md text-xs font-bold transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-teal-700 text-white shadow-xs'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-200'
                            }`}
                            style={
                              isSelected
                                ? {
                                    backgroundColor: webColors.primary,
                                    borderColor: webColors.primaryDark,
                                    color: webColors.onPrimary,
                                    boxShadow: webShadows.brandSm,
                                  }
                                : { boxShadow: webShadows.none }
                            }
                          >
                            {policy}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isPrepaidBlocked ? (
                  <div
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-amber-500 bg-slate-50 dark:bg-slate-900/60 flex items-start gap-3"
                    style={{ boxShadow: webShadows.sm }}
                  >
                    <span className="mt-0.5 text-amber-600 dark:text-amber-400 shrink-0">
                      {renderIcon ? (
                        renderIcon('lock', { size: 16 })
                      ) : (
                        <>
                          <span className="sr-only">LOCK</span>
                          <LockIcon size={16} />
                        </>
                      )}
                    </span>
                    <div className="flex-1">
                      <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Prepaid — Payment Required Before Consultation
                        <span className="sr-only"> (Prepayment Gate: Settlement Required)</span>
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        This visit requires prepayment. Admission unlocks immediately after payment.
                      </p>
                      {isStaffOrDoctor && (onStaffPaymentOverride || onEmergencyPaymentOverride) && (
                        <button
                          type="button"
                          onClick={() => setOverrideModalVisible(true)}
                          className="mt-2.5 h-8 px-3 rounded-md text-xs font-medium bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          Staff Admission Override
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    className="p-4 rounded-xl border flex items-start gap-3"
                    style={{
                      backgroundColor: webColors.primarySubtle,
                      borderColor: webColors.primaryBorder,
                      color: webColors.primaryDark,
                      boxShadow: webShadows.brandSubtle,
                    }}
                  >
                    <span className="mt-0.5 shrink-0" style={{ color: webColors.primaryDark }}>
                      {renderIcon ? (
                        renderIcon('shieldCheck', { size: 16 })
                      ) : (
                        <>
                          <span className="sr-only">OK</span>
                          <ShieldCheckIcon size={16} />
                        </>
                      )}
                    </span>
                    <div>
                      <p className="text-xs sm:text-sm font-semibold" style={{ color: webColors.primaryDark }}>
                        {clearedBannerCopy.title}
                      </p>
                      <p className="text-xs mt-0.5 leading-relaxed" style={{ color: webColors.primaryDark }}>
                        {clearedBannerCopy.subtitle}
                      </p>
                    </div>
                  </div>
                )}

                {showRecordingConsent && (
                  <div
                    className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4"
                    style={{ boxShadow: webShadows.sm }}
                  >
                    <div className="flex-1">
                      <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-0.5">
                        Call Recording
                        <span className="sr-only"> (Informed Recording Disclosure)</span>
                      </h2>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        {recordingSubtitle}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={isRecordingEnabled}
                      aria-label={isRecordingEnabled ? 'Turn off call recording' : 'Turn on call recording'}
                      data-testid="switch-call-recording"
                      onClick={() =>
                        onSubmitConsent &&
                        onSubmitConsent(
                          !isRecordingEnabled,
                          isRecordingEnabled ? 'Patient declined recording' : undefined,
                        )
                      }
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center shrink-0 focus:outline-hidden cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-7 w-12 items-center rounded-full p-0.5 transition-colors ${
                          isRecordingEnabled
                            ? 'bg-teal-700'
                            : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                        style={{
                          backgroundColor: isRecordingEnabled ? webColors.primary : undefined,
                          boxShadow: isRecordingEnabled ? webShadows.brandSubtle : webShadows.none,
                        }}
                      >
                        <span
                          className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                            isRecordingEnabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                          style={{ boxShadow: webShadows.sm }}
                        />
                      </span>
                    </button>
                  </div>
                )}

                <div className="flex flex-col-reverse sm:flex-row gap-3 pt-1">
                  <button
                    type="button"
                    onClick={onCancelCall}
                    className="w-full sm:flex-1 h-10 px-4 rounded-md text-sm font-medium border transition-all cursor-pointer"
                    style={{
                      backgroundColor: webColors.primarySubtle,
                      borderColor: webColors.primaryBorder,
                      color: webColors.primaryDark,
                      boxShadow: webShadows.brandSubtle,
                    }}
                  >
                    Cancel / Leave
                  </button>

                  {videoServerUnavailable ? (
                    <OverlayTooltip
                      label={
                        videoServerBannerMessage ||
                        'Live video server could not be reached. Click to retry.'
                      }
                      placement="top"
                      className="w-full sm:flex-[2] min-w-0"
                    >
                      <button
                        type="button"
                        data-testid="btn-retry-video-server"
                        onClick={() => void handleRetryPress()}
                        disabled={isRetryingVideoServer}
                        className="w-full h-10 px-4 rounded-md text-sm font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-60 transition-all truncate cursor-pointer"
                        style={{
                          boxShadow: isRetryingVideoServer ? webShadows.none : webShadows.dangerSm,
                        }}
                        aria-label="Video Server Unavailable — Retry"
                      >
                        {isRetryingVideoServer
                          ? 'Retrying Video Server...'
                          : 'Video Server Unavailable • Retry'}
                      </button>
                    </OverlayTooltip>
                  ) : (
                    <>
                      {isDoctor && onAdmitPatient && (
                        <button
                          type="button"
                          onClick={handleAdmitPress}
                          disabled={isAdmitBlocked || isAdmitting}
                          className="w-full sm:flex-[2] h-10 px-4 rounded-md text-sm font-medium bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 transition-all cursor-pointer"
                          style={{
                            backgroundColor: webColors.primary,
                            color: webColors.onPrimary,
                            boxShadow: isAdmitBlocked || isAdmitting ? webShadows.none : webShadows.brandSm,
                          }}
                        >
                          {isAdmitting ? 'Admitting Patient...' : 'Admit Patient to Video Consultation'}
                        </button>
                      )}

                      {!isDoctor && (
                        <button
                          type="button"
                          onClick={onEnterCall}
                          disabled={!isReadyToAdmit}
                          className="w-full sm:flex-[2] h-10 px-4 rounded-md text-sm font-medium bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 transition-all cursor-pointer"
                          style={{
                            backgroundColor: webColors.primary,
                            color: webColors.onPrimary,
                            boxShadow: !isReadyToAdmit ? webShadows.none : webShadows.brandSm,
                          }}
                        >
                          {isReadyToAdmit ? 'Enter Consultation Room' : 'Waiting for Clinician...'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
          </div>
          </div>
        </div>
      )}

      {/* Staff Plain-Note Override Modal */}
      {overrideModalVisible && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleOverrideSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 shadow-xl space-y-4"
            style={{ boxShadow: webShadows.lg }}
          >
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Staff Admission Override
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Facility staff or attending clinicians may bypass the prepayment gate by submitting a plain reason note. This administrative action is permanently recorded in the facility audit log.
              </p>
            </div>

            <div>
              <textarea
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Enter reason for admission override (min 5 characters)..."
                rows={3}
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-teal-500"
              />
              <p className={`text-[11px] mt-1 ${isReasonValid ? 'text-slate-500' : 'text-amber-600 font-semibold'}`}>
                {trimmedReason.length < 5
                  ? `Minimum 5 characters required (${trimmedReason.length}/5)`
                  : `Valid reason note (${trimmedReason.length} characters)`}
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOverrideModalVisible(false)}
                disabled={isSubmittingOverride}
                className="min-h-[44px] px-4 rounded text-xs font-semibold border transition-all"
                style={{
                  backgroundColor: webColors.primarySubtle,
                  borderColor: webColors.primaryBorder,
                  color: webColors.primaryDark,
                  boxShadow: isSubmittingOverride ? webShadows.none : webShadows.brandSubtle,
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmitOverride}
                className="min-h-[44px] px-4 rounded text-xs font-bold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                style={{ boxShadow: canSubmitOverride ? webShadows.dangerSm : webShadows.none }}
              >
                {isSubmittingOverride ? 'Overriding...' : 'Audit & Admit Patient'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
