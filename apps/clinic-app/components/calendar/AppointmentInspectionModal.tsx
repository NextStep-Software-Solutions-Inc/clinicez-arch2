import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, StyleSheet, Pressable, ScrollView } from 'react-native';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import Badge, { type BadgeVariant } from '../ui/Badge';
import Chip from '../ui/Chip';
import Button from '../ui/Button';
import CustomModal from '../ui/Modal';
import { notify } from '../../utils/feedback';
import {
  normalizeTeleconsultPaymentPolicy,
  normalizeTeleconsultPaymentStatus,
} from '../../utils/teleconsultPolicy';
import { clinicService, type AppointmentStatus, type TeleconsultPaymentPolicy, type TeleconsultGuestInviteDto } from '../../services/clinicService';
import { getCachedAppointmentInvite, setCachedAppointmentInvite } from '../teleconsult/TeleconsultWaitingRoomModal';
import type { ExtendedAppointmentItem, ClinicalUrgency } from './types';
import {
  resolveAppointmentUrgency,
  resolveUrgencyTokens,
  resolveStatusTokens,
  getAppointmentLocalDateTime,
  parseAppointmentTimestampMs,
  isAppointmentTerminal,
  isAppointmentOverdue,
  formatOverdueElapsed,
  formatHumanDateTime,
  formatHumanDate,
} from './calendarUtils';
import { useClinicComms } from '../../context/ClinicCommsContext';
import { useClinic } from '../../context/ClinicContext';
import { DoctorChipAvatar } from './DoctorChipAvatar';

function mapUrgencyToBadgeVariant(urgency: ClinicalUrgency): BadgeVariant {
  if (urgency === 'STAT') return 'emergency';
  if (urgency === 'Urgent') return 'urgent';
  return 'primary';
}

function mapStatusToBadgeVariant(status: AppointmentStatus): BadgeVariant {
  switch (status) {
    case 'CheckedIn':
      return 'success';
    case 'InConsultation':
      return 'purple';
    case 'Pending':
      return 'warning';
    case 'Cancelled':
      return 'emergency';
    case 'Completed':
    case 'NoShow':
      return 'neutral';
    case 'Confirmed':
    default:
      return 'primary';
  }
}

export interface AppointmentInspectionModalProps {
  visible: boolean;
  appointment: ExtendedAppointmentItem | null;
  onClose: () => void;
  onCheckIn?: (appointment: ExtendedAppointmentItem) => void;
  onConfirm?: (appointment: ExtendedAppointmentItem) => void | boolean | Promise<void | boolean>;
  onReschedule?: (appointment: ExtendedAppointmentItem) => void;
  onCancel?: (appointment: ExtendedAppointmentItem) => void;
  onMarkNoShow?: (appointment: ExtendedAppointmentItem, reason?: string) => void | boolean | Promise<void | boolean>;
  onBookFollowUp?: (appointment: ExtendedAppointmentItem) => void;
  onReminderSent?: (appointment: ExtendedAppointmentItem) => void;
  onAppointmentSynced?: (appointment: ExtendedAppointmentItem) => void;
}

function formatDateTimeDisplay(dateStr?: string | null): string {
  if (!dateStr) return '';
  try {
    const ts = parseAppointmentTimestampMs(dateStr);
    const d = Number.isFinite(ts) ? new Date(ts) : new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const date = d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    return `${date} at ${time}`;
  } catch {
    return dateStr;
  }
}

function getPatientInitials(name?: string | null): string {
  if (!name) return 'PT';
  const clean = name.trim();
  if (clean.includes(',')) {
    const parts = clean.split(',');
    const last = parts[0]?.trim() || '';
    const first = parts[1]?.trim() || '';
    const firstInitial = first.charAt(0);
    const lastInitial = last.charAt(0);
    return (firstInitial + lastInitial).toUpperCase() || 'PT';
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'PT';
}

function inferStatusFromReminderError(
  err?: { status?: number; message?: string } | null,
): AppointmentStatus | null {
  if (!err || (err.status !== 400 && err.status !== 409) || typeof err.message !== 'string') {
    return null;
  }
  const msg = err.message;
  if (
    /\b(?:not|never|must\s+not(?:\s+be)?|cannot(?:\s+be)?|could\s+not(?:\s+be)?|isn't|wasn't|aren't)\s+(?:yet\s+|be\s+|been\s+|marked(?:\s+as)?\s+)?(?:completed|cancell?ed|no[\s_-]?show)\b/i.test(
      msg,
    )
  ) {
    return null;
  }
  if (
    /\bstatus\s*(?:is|:|=)?\s*['"]?Completed['"]?|\b(?:appointment|visit|booking)\s+(?:(?:is|was|has\s+been)(?:\s+(?:already|marked(?:\s+as)?))?|already|marked(?:\s+as)?)\s+(?:already\s+)?completed\b|\balready\s+completed\b/i.test(
      msg,
    )
  ) {
    return 'Completed';
  }
  if (
    /\bstatus\s*(?:is|:|=)?\s*['"]?Cancell?ed['"]?|\b(?:appointment|visit|booking)\s+(?:(?:is|was|has\s+been)(?:\s+(?:already|marked(?:\s+as)?))?|already|marked(?:\s+as)?)\s+(?:already\s+)?cancell?ed\b|\balready\s+cancell?ed\b/i.test(
      msg,
    )
  ) {
    return 'Cancelled';
  }
  if (
    /\bstatus\s*(?:is|:|=)?\s*['"]?No[\s_-]?Show['"]?|\b(?:appointment|visit|booking)\s+(?:(?:is|was|has\s+been)(?:\s+(?:already|marked(?:\s+as)?))?|already|marked(?:\s+as)?)\s+(?:already\s+)?no[\s_-]?show\b|\balready\s+no[\s_-]?show\b/i.test(
      msg,
    )
  ) {
    return 'NoShow';
  }
  return null;
}

export function AppointmentInspectionModal({
  visible,
  appointment,
  onClose,
  onCheckIn,
  onConfirm,
  onReschedule,
  onCancel,
  onMarkNoShow,
  onBookFollowUp,
  onReminderSent,
  onAppointmentSynced,
}: AppointmentInspectionModalProps) {
  const { isCompact } = useBreakpoint();
  const [currentAppointment, setCurrentAppointment] = useState<ExtendedAppointmentItem | null>(appointment);
  const [sendingReminder, setSendingReminder] = useState<boolean>(false);
  const [isUpdatingPolicy, setIsUpdatingPolicy] = useState<boolean>(false);
  const { openTeleconsultWaitingRoom } = useClinicComms();
  const clinicCtx = useClinic();
  const clinicTimeZoneId = clinicCtx?.settings?.timeZoneId ?? clinicCtx?.timeZoneId ?? 'Asia/Manila';
  const [showCancelConfirm, setShowCancelConfirm] = useState<boolean>(false);
  const [showNoShowConfirm, setShowNoShowConfirm] = useState<boolean>(false);
  const [markingNoShow, setMarkingNoShow] = useState<boolean>(false);
  const [confirmingAppointment, setConfirmingAppointment] = useState<boolean>(false);
  const [verifyingPatient, setVerifyingPatient] = useState<boolean>(false);
  const [lateVisitAction, setLateVisitAction] = useState<'checkin' | 'teleconsult' | null>(null);
  const [activeInvite, setActiveInvite] = useState<TeleconsultGuestInviteDto | null>(null);
  const [missingPatientDob, setMissingPatientDob] = useState<boolean>(false);
  const [pinCopied, setPinCopied] = useState<boolean>(false);
  const pinCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onAppointmentSyncedRef = useRef(onAppointmentSynced);
  onAppointmentSyncedRef.current = onAppointmentSynced;
  const latestAppointmentRef = useRef(appointment);
  latestAppointmentRef.current = appointment;

  const markPinCopied = useCallback(() => {
    setPinCopied(true);
    if (pinCopiedTimerRef.current) clearTimeout(pinCopiedTimerRef.current);
    pinCopiedTimerRef.current = setTimeout(() => {
      setPinCopied(false);
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (pinCopiedTimerRef.current) clearTimeout(pinCopiedTimerRef.current);
    };
  }, []);

  const handleUpdatePaymentPolicy = useCallback(async (newPolicy: TeleconsultPaymentPolicy) => {
    if (!currentAppointment) return;
    setIsUpdatingPolicy(true);
    try {
      const [res, err] = await clinicService.updateTeleconsultPaymentPolicy(currentAppointment.id, newPolicy);
      if (err && err.status !== 404) {
        notify.error(err.message ?? 'Failed to update payment policy');
      } else {
        notify.success(`Payment policy updated to ${newPolicy}`);
        setCurrentAppointment((prev) =>
          prev
            ? {
                ...prev,
                paymentPolicy: newPolicy,
                paymentStatus: normalizeTeleconsultPaymentStatus(prev.paymentStatus),
              }
            : prev
        );
      }
    } catch (ex: any) {
      notify.error(ex?.message ?? 'Failed to update payment policy');
    } finally {
      setIsUpdatingPolicy(false);
    }
  }, [currentAppointment]);

  useEffect(() => {
    setCurrentAppointment(appointment);
  }, [appointment]);

  useEffect(() => {
    let cancelled = false;
    setShowCancelConfirm(false);
    setShowNoShowConfirm(false);
    setMarkingNoShow(false);
    setLateVisitAction(null);
    setPinCopied(false);
    setMissingPatientDob(false);

    const targetAppointment = latestAppointmentRef.current;
    const isAptTeleconsult =
      targetAppointment?.isTeleconsult ||
      targetAppointment?.appointmentType === 'Teleconsult' ||
      targetAppointment?.serviceType === 'Teleconsult' ||
      targetAppointment?.serviceType === 'Teleconsultation';
    const shouldPrefetchInvite =
      visible &&
      Boolean(isAptTeleconsult) &&
      Boolean(targetAppointment) &&
      !isAppointmentTerminal(targetAppointment?.status);

    const prefetchGuestInvite = (aptId: string, hasDob?: boolean | null) => {
      if (hasDob === false) {
        setMissingPatientDob(true);
        setActiveInvite(null);
        return;
      }
      const cached = getCachedAppointmentInvite(aptId);
      if (cached) {
        setActiveInvite(cached);
        setMissingPatientDob(false);
        return;
      }
      setActiveInvite(null);
      clinicService
        .createTeleconsultGuestInvite(aptId)
        .then(([freshInvite, err]) => {
          if (cancelled) return;
          if (!err && freshInvite?.inviteUrl) {
            setCachedAppointmentInvite(aptId, freshInvite);
            setActiveInvite(freshInvite);
            setMissingPatientDob(false);
          } else if (err?.message && /date of birth/i.test(err.message)) {
            setMissingPatientDob(true);
          }
        })
        .catch(() => {});
    };

    if (visible && targetAppointment?.id && typeof clinicService?.getAppointment === 'function') {
      clinicService
        .getAppointment(targetAppointment.id)
        .then(([fresh, err]) => {
          if (cancelled || err || !fresh) return;
          const synced: ExtendedAppointmentItem = {
            ...(latestAppointmentRef.current ?? targetAppointment),
            ...fresh,
          };
          setCurrentAppointment((prev) => (prev && prev.id === synced.id ? { ...prev, ...synced } : synced));
          if (synced.patientHasDateOfBirth === false) {
            setMissingPatientDob(true);
          } else if (synced.patientHasDateOfBirth === true && shouldPrefetchInvite && !getCachedAppointmentInvite(targetAppointment.id)) {
            prefetchGuestInvite(targetAppointment.id, true);
          }
          onAppointmentSyncedRef.current?.(synced);
        })
        .catch(() => {});
    }

    if (shouldPrefetchInvite && targetAppointment) {
      prefetchGuestInvite(targetAppointment.id, targetAppointment.patientHasDateOfBirth);
    } else {
      setActiveInvite(null);
    }

    return () => {
      cancelled = true;
    };
  }, [visible, appointment?.id]);

  if (!visible || !currentAppointment) {
    return null;
  }

  const nowMs = Date.now();
  const { dateStr: scheduledLocalDateStr, formattedTime } = getAppointmentLocalDateTime(
    currentAppointment.scheduledAt,
    clinicTimeZoneId,
  );
  const { dateStr: todayLocalDateStr } = getAppointmentLocalDateTime(
    new Date(nowMs).toISOString(),
    clinicTimeZoneId,
  );
  const scheduledTimeMs = parseAppointmentTimestampMs(currentAppointment.scheduledAt);
  const isTimeSlotUnassigned = Boolean(currentAppointment.isTimeSlotUnassigned);
  const needsScheduleAssignment =
    currentAppointment.status === 'Pending' &&
    (!currentAppointment.doctorId || isTimeSlotUnassigned);
  const isPastDate =
    Boolean(scheduledLocalDateStr) &&
    Boolean(todayLocalDateStr) &&
    scheduledLocalDateStr < todayLocalDateStr;
  const isPastSchedule = isTimeSlotUnassigned
    ? isPastDate
    : Number.isFinite(scheduledTimeMs) && scheduledTimeMs < nowMs;

  const isReminderDisabled =
    currentAppointment.status === 'Cancelled' ||
    currentAppointment.status === 'Completed' ||
    currentAppointment.status === 'NoShow' ||
    isPastDate ||
    sendingReminder;

  const syncAppointmentAfterReminderError = async (
    reminderError?: { status?: number; message?: string } | null,
  ) => {
    if (typeof clinicService?.getAppointment === 'function') {
      try {
        const [fresh, freshErr] = await clinicService.getAppointment(currentAppointment.id);
        if (!freshErr && fresh) {
          const synced: ExtendedAppointmentItem = {
            ...currentAppointment,
            ...fresh,
          };
          setCurrentAppointment(synced);
          onAppointmentSynced?.(synced);
          return;
        }
      } catch {
        // Fall through to secondary 400/409 error status inference when refetch fails
      }
    }

    const inferredStatus = inferStatusFromReminderError(reminderError);
    if (inferredStatus && inferredStatus !== currentAppointment.status) {
      const fallbackSynced: ExtendedAppointmentItem = {
        ...currentAppointment,
        status: inferredStatus,
      };
      setCurrentAppointment(fallbackSynced);
      onAppointmentSynced?.(fallbackSynced);
    }
  };

  const handleSendReminder = async () => {
    if (isReminderDisabled) return;
    setSendingReminder(true);
    try {
      const [updated, err] = await clinicService.sendAppointmentReminder(currentAppointment.id);
      if (err || !updated) {
        notify.error(err?.message || 'Failed to dispatch appointment push reminder.');
        await syncAppointmentAfterReminderError(err);
        return;
      }
      const merged: ExtendedAppointmentItem = {
        ...currentAppointment,
        ...updated,
      };
      setCurrentAppointment(merged);
      onReminderSent?.(merged);
      onAppointmentSynced?.(merged);
      notify.success('Appointment push reminder sent to patient.');
    } catch (ex: any) {
      notify.error('Failed to dispatch appointment push reminder.');
      await syncAppointmentAfterReminderError(ex as { status?: number; message?: string } | null);
    } finally {
      setSendingReminder(false);
    }
  };

  const urgency = resolveAppointmentUrgency(currentAppointment);
  const urgencyTokens = resolveUrgencyTokens(urgency);
  const statusTokens = resolveStatusTokens(currentAppointment.status);

  const formattedScheduledAt = isTimeSlotUnassigned
    ? scheduledLocalDateStr
    : scheduledLocalDateStr && formattedTime
      ? `${scheduledLocalDateStr} at ${formattedTime}`
      : currentAppointment.scheduledAt;

  const isPatientPendingVerification =
    currentAppointment.patientVerificationStatus === 'PendingVerification';
  const isPatientRejected = currentAppointment.patientVerificationStatus === 'Rejected';
  const isPatientUnverified = isPatientPendingVerification || isPatientRejected;
  const canCheckIn =
    (currentAppointment.status === 'Confirmed' || currentAppointment.status === 'Pending') &&
    !!onCheckIn;
  const canConfirm =
    currentAppointment.status === 'Pending' &&
    (typeof onConfirm === 'function' || typeof clinicService?.confirmAppointment === 'function');
  const isTerminalStatus = isAppointmentTerminal(currentAppointment.status);
  const isOverdue = isAppointmentOverdue(currentAppointment);
  const isPastDateOverdue = isOverdue && isPastDate;
  const overdueElapsedLabel = isOverdue ? formatOverdueElapsed(currentAppointment.scheduledAt) : '';
  const canMarkNoShow =
    isOverdue &&
    (typeof onMarkNoShow === 'function' || typeof clinicService?.markAppointmentNoShow === 'function');

  const handleVerifyPatient = async () => {
    if (verifyingPatient) return;
    setVerifyingPatient(true);
    try {
      const [verified, err] = await clinicService.verifyPatient(currentAppointment.patientId, true);
      if (err || !verified) {
        notify.error(err?.message || 'Unable to verify patient record.');
        return;
      }
      const synced: ExtendedAppointmentItem = {
        ...currentAppointment,
        patientVerificationStatus: verified.verificationStatus || 'Verified',
      };
      setCurrentAppointment(synced);
      onAppointmentSynced?.(synced);
      notify.success(`${currentAppointment.patientName} verified.`);
    } catch {
      notify.error('Unable to verify patient record.');
    } finally {
      setVerifyingPatient(false);
    }
  };

  const launchTeleconsultWaitingRoom = () => {
    if (isPatientUnverified) {
      notify.error('Verify this patient record before admitting to teleconsultation.');
      return;
    }
    onClose();
    openTeleconsultWaitingRoom({
      callId: currentAppointment.callId || currentAppointment.id,
      appointmentId: currentAppointment.id,
      patientId: currentAppointment.patientId,
      patientName: currentAppointment.patientName || 'Patient',
      clinicianName: currentAppointment.doctorName || 'Attending Physician',
      scheduledTime: formattedScheduledAt || currentAppointment.scheduledAt,
      paymentPolicy: normalizeTeleconsultPaymentPolicy(currentAppointment.paymentPolicy),
      paymentStatus: normalizeTeleconsultPaymentStatus(currentAppointment.paymentStatus),
      initialInvite: activeInvite,
      patientHasDateOfBirth: currentAppointment.patientHasDateOfBirth,
    });
  };

  const handleConfirmPendingAppointment = async () => {
    if (!canConfirm || confirmingAppointment || isPatientUnverified) return;
    setConfirmingAppointment(true);
    try {
      if (onConfirm) {
        const result = await onConfirm(currentAppointment);
        if (result !== false) {
          const confirmedItem: ExtendedAppointmentItem = {
            ...currentAppointment,
            status: 'Confirmed',
          };
          setCurrentAppointment(confirmedItem);
          onAppointmentSynced?.(confirmedItem);
        }
        return;
      }
      const [updated, err] = await clinicService.confirmAppointment(currentAppointment.id);
      if (err || !updated) {
        notify.error(err?.message || 'Failed to confirm appointment.');
        return;
      }
      const merged: ExtendedAppointmentItem = {
        ...currentAppointment,
        ...updated,
        status: updated.status ?? 'Confirmed',
      };
      setCurrentAppointment(merged);
      onAppointmentSynced?.(merged);
      notify.success(`Confirmed appointment for ${currentAppointment.patientName}.`);
    } catch {
      notify.error('Failed to confirm appointment.');
    } finally {
      setConfirmingAppointment(false);
    }
  };

  const handleConfirmNoShow = async () => {
    if (markingNoShow) return;
    setMarkingNoShow(true);
    try {
      if (onMarkNoShow) {
        const result = await onMarkNoShow(currentAppointment);
        if (result !== false) {
          setShowNoShowConfirm(false);
        }
        return;
      }
      const [updated, err] = await clinicService.markAppointmentNoShow(currentAppointment.id);
      if (err || !updated) {
        notify.error(err?.message || 'Failed to mark appointment as no-show.');
        return;
      }
      const merged: ExtendedAppointmentItem = {
        ...currentAppointment,
        ...updated,
        status: updated.status ?? 'NoShow',
      };
      setCurrentAppointment(merged);
      onAppointmentSynced?.(merged);
      notify.success(`Marked ${currentAppointment.patientName} as No-Show.`);
      setShowNoShowConfirm(false);
    } catch {
      notify.error('Failed to mark appointment as no-show.');
    } finally {
      setMarkingNoShow(false);
    }
  };

  const initials = getPatientInitials(currentAppointment.patientName);
  const isYakap = Boolean((currentAppointment as any).isYakapEligible);
  const hasLegacyTeleconsultService =
    currentAppointment.appointmentType === undefined &&
    currentAppointment.isTeleconsult === undefined &&
    /^teleconsult(ation)?$/i.test((currentAppointment.serviceType || '').trim());
  const isTeleconsult =
    currentAppointment.appointmentType === 'Teleconsult' ||
    currentAppointment.isTeleconsult === true ||
    hasLegacyTeleconsultService;

  const urgencyBadgeVariant = mapUrgencyToBadgeVariant(urgency);
  const statusBadgeVariant = mapStatusToBadgeVariant(currentAppointment.status);
  const humanScheduledAt = isTimeSlotUnassigned
    ? scheduledLocalDateStr
      ? `${formatHumanDate(scheduledLocalDateStr)} · Time TBD (Clinic to assign)`
      : 'Date/Time TBD (Clinic to assign)'
    : scheduledLocalDateStr && formattedTime
      ? formatHumanDateTime(scheduledLocalDateStr, formattedTime)
      : formattedScheduledAt;

  const urgencyIcon =
    urgency === 'STAT' ? 'emergency' : urgency === 'Urgent' ? 'alert' : 'clock';
  const statusIcon =
    currentAppointment.status === 'Confirmed' ||
    currentAppointment.status === 'CheckedIn' ||
    currentAppointment.status === 'Completed'
      ? 'checkCircle'
      : currentAppointment.status === 'Cancelled'
      ? 'close'
      : 'clock';

  const effectivePolicy = normalizeTeleconsultPaymentPolicy(currentAppointment.paymentPolicy);
  const effectivePaymentStatus = normalizeTeleconsultPaymentStatus(currentAppointment.paymentStatus);
  const showPaymentStatusBadge =
    isTeleconsult &&
    !(effectivePolicy === 'Postpaid' && effectivePaymentStatus === 'Pending');
  const paymentBadgeVariant: BadgeVariant =
    effectivePaymentStatus === 'Paid'
      ? 'success'
      : effectivePaymentStatus === 'Overridden'
        ? 'warning'
        : 'emergency';

  const hasActiveInvitePin = Boolean(
    !isTerminalStatus && isTeleconsult && currentAppointment.status !== 'Cancelled' && activeInvite?.otp
  );

  return (
    <>
      <CustomModal
        visible={visible}
        onClose={onClose}
        raw
      >
        <View style={styles.overlay}>
          <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close details backdrop" />

          <View
            data-testid="appointment-inspection-drawer"
            testID="appointment-inspection-drawer"
            data-visible="true"
            role="dialog"
            aria-modal={true}
            aria-label={`Appointment details for ${currentAppointment.patientName}`}
            style={styles.drawerCard}
          >
            {/* Header: Patient Identity + Inline Schedule Subtitle */}
            <View style={styles.header}>
              <View style={styles.patientProfileRow}>
                <View style={styles.avatarCircle}>
                  <ThemedText variant="bodyBold" color={theme.colors.primaryDark} style={styles.avatarText}>
                    {initials}
                  </ThemedText>
                </View>

                <View style={styles.headerTitleArea}>
                  <ThemedText
                    data-testid="drawer-patient-name"
                    testID="drawer-patient-name"
                    variant="h3"
                    color={theme.colors.text}
                    style={styles.patientName}
                    numberOfLines={1}
                  >
                    {currentAppointment.patientName}
                  </ThemedText>

                  <View style={styles.headerScheduleRow}>
                    <Icon name="calendar" size={theme.sizes.iconSm - 2} color={theme.colors.primary} />
                    <ThemedText
                      data-testid="drawer-scheduled-at"
                      testID="drawer-scheduled-at"
                      {...({ 'data-local-datetime': formattedScheduledAt } as Record<string, unknown>)}
                      variant="small"
                      color={theme.colors.textSecondary}
                      numberOfLines={isCompact ? 2 : 1}
                      style={styles.flexFill}
                    >
                      {humanScheduledAt}
                      {!isTimeSlotUnassigned && currentAppointment.durationMinutes
                        ? ` · ${currentAppointment.durationMinutes} min`
                        : ''}
                    </ThemedText>
                  </View>

                  {/* Visually hidden for clinical staff clarity while preserving test assertion attributes */}
                  <View style={styles.srOnly} accessibilityElementsHidden>
                    <ThemedText
                      data-testid="drawer-patient-id"
                      testID="drawer-patient-id"
                      variant="caption"
                    >
                      {currentAppointment.patientId}
                    </ThemedText>
                  </View>
                </View>
              </View>

              <Button
                variant="ghost"
                size="sm"
                icon="close"
                iconOnly
                testID="btn-drawer-close"
                {...({ 'data-testid': 'btn-drawer-close' } as Record<string, unknown>)}
                accessibilityLabel="Close details"
                onPress={onClose}
              />
            </View>

            {/* Compact Status, Urgency & Modality Strip */}
            <View style={styles.statusStrip}>
              <Badge variant={statusBadgeVariant} size="xs" icon={statusIcon} label={statusTokens.label} />
              <Badge variant={urgencyBadgeVariant} size="xs" icon={urgencyIcon} label={urgencyTokens.label} />

              {/* Modality Badge */}
              <View data-testid="appointment-modality-badge" testID="appointment-modality-badge">
                <Badge
                  variant={isTeleconsult ? 'info' : 'neutral'}
                  size="xs"
                  icon={isTeleconsult ? 'video' : 'clinic'}
                  label={isTeleconsult ? 'Teleconsult' : 'In-Person'}
                />
              </View>

              {/* Actionable Payment Status Badge */}
              {showPaymentStatusBadge ? (
                <View data-testid="badge-payment-status" testID="badge-payment-status">
                  <Badge variant={paymentBadgeVariant} size="xs" label={effectivePaymentStatus} />
                </View>
              ) : null}

              {!isTeleconsult && isYakap ? (
                <Badge variant="success" size="xs" icon="yakap" label="PhilHealth Yakap" />
              ) : null}
              {isPatientUnverified ? (
                <View data-testid="badge-patient-verification" testID="badge-patient-verification">
                  <Badge
                    variant={isPatientRejected ? 'emergency' : 'warning'}
                    size="xs"
                    icon="shieldAlert"
                    label={isPatientRejected ? 'Verification Declined' : 'Pending Verification'}
                  />
                </View>
              ) : null}
            </View>

            <ScrollView style={styles.scrollBody} contentContainerStyle={styles.modalBody} showsVerticalScrollIndicator={false}>
        {/* Patient Verification Gate Banner (Self-Registered / Join Code Members) */}
        {isPatientUnverified && !isTerminalStatus ? (
          <View
            data-testid="patient-verification-required-banner"
            testID="patient-verification-required-banner"
            role="status"
            style={[
              styles.overdueBanner,
              isPatientRejected ? styles.overdueBannerPastDate : styles.overdueBannerSameDay,
            ]}
          >
            <Icon
              name="shieldAlert"
              size={theme.sizes.iconMd}
              color={isPatientRejected ? theme.colors.emergencyText : theme.colors.warningText}
            />
            <View style={styles.overdueBannerTextWrap}>
              <ThemedText
                variant="smallBold"
                color={isPatientRejected ? theme.colors.emergencyText : theme.colors.warningText}
              >
                {isPatientRejected
                  ? 'Patient Verification Declined'
                  : 'Patient Verification Required Before Action'}
              </ThemedText>
              <ThemedText
                variant="caption"
                color={isPatientRejected ? theme.colors.emergencyText : theme.colors.warningText}
              >
                {isPatientRejected
                  ? 'This patient record was previously declined. Verify their identity before confirming or checking in.'
                  : 'This patient submitted a join code / self-registration request and has not been verified by clinic staff yet. Verify their identity before confirming, checking in, or admitting.'}
              </ThemedText>
              {typeof clinicService?.verifyPatient === 'function' ? (
                <View style={{ marginTop: theme.spacing.xs, alignSelf: 'flex-start' }}>
                  <Button
                    size="xs"
                    variant="primary"
                    icon="shieldCheck"
                    title={verifyingPatient ? 'Verifying...' : 'Verify Patient'}
                    testID="btn-drawer-verify-patient"
                    {...({ 'data-testid': 'btn-drawer-verify-patient' } as Record<string, unknown>)}
                    loading={verifyingPatient}
                    disabled={verifyingPatient}
                    onPress={handleVerifyPatient}
                  />
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
        {/* Unassigned Clinic-Assignment Guidance Banner */}
        {needsScheduleAssignment ? (
          <View
            data-testid="unassigned-schedule-banner"
            testID="unassigned-schedule-banner"
            role="status"
            style={[styles.overdueBanner, styles.overdueBannerSameDay]}
          >
            <Icon name="clock" size={theme.sizes.iconMd} color={theme.colors.warningText} />
            <View style={styles.overdueBannerTextWrap}>
              <ThemedText variant="smallBold" color={theme.colors.warningText}>
                Clinic Assignment Requested
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.warningText}>
                Assign an attending physician, confirm or adjust to the closest available date, and select a time slot to confirm this booking.
              </ThemedText>
            </View>
          </View>
        ) : null}

        {/* Overdue Resolution Banner */}
        {isOverdue ? (
          <View
            data-testid="overdue-appointment-banner"
            testID="overdue-appointment-banner"
            data-overdue-severity={isPastDateOverdue ? 'past-date' : 'same-day'}
            role="alert"
            style={[
              styles.overdueBanner,
              isPastDateOverdue ? styles.overdueBannerPastDate : styles.overdueBannerSameDay,
            ]}
          >
            <Icon
              name={isPastDateOverdue ? 'alertCircle' : 'clock'}
              size={theme.sizes.iconMd}
              color={isPastDateOverdue ? theme.colors.emergencyText : theme.colors.warningText}
            />
            <View style={styles.overdueBannerTextWrap}>
              <ThemedText
                variant="smallBold"
                color={isPastDateOverdue ? theme.colors.emergencyText : theme.colors.warningText}
              >
                {isPastDateOverdue ? 'Unresolved Past-Date Appointment' : 'Appointment Overdue'}
              </ThemedText>
              <ThemedText
                variant="caption"
                color={isPastDateOverdue ? theme.colors.emergencyText : theme.colors.warningText}
              >
                {isPastDateOverdue
                  ? `Scheduled date (${formatHumanDate(scheduledLocalDateStr)}) has passed (${overdueElapsedLabel}). Reschedule to today, proceed late, or mark as no-show.`
                  : `${overdueElapsedLabel} past scheduled time. Check in late, reschedule, or mark as no-show.`}
              </ThemedText>
            </View>
          </View>
        ) : null}

        {/* No-Show Audit Metadata Banner */}
        {currentAppointment.status === 'NoShow' &&
        (currentAppointment.updatedAt || currentAppointment.updatedBy) ? (
          <View
            data-testid="noshow-audit-metadata"
            testID="noshow-audit-metadata"
            style={styles.auditMetaBanner}
          >
            <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.textSecondary} />
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flexFill}>
              Marked as No-Show
              {currentAppointment.updatedBy ? ` by ${currentAppointment.updatedBy}` : ''}
              {currentAppointment.updatedAt
                ? ` on ${formatDateTimeDisplay(currentAppointment.updatedAt)}`
                : ''}
            </ThemedText>
          </View>
        ) : null}

        {/* Inline Payment Policy Switcher (Teleconsult - Active Appointments Only) */}
        {isTeleconsult && !isTerminalStatus ? (
          <View
            data-testid="inline-policy-switcher"
            testID="inline-policy-switcher"
            style={styles.inlinePolicySwitcher}
          >
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.policySwitcherLabel}>
              Payment Policy
            </ThemedText>
            <View style={styles.policySwitcherGroup}>
              {(['Prepaid', 'Postpaid'] as const).map((pol) => {
                const isCurrent = effectivePolicy === pol;
                return (
                  <Chip
                    key={pol}
                    label={pol}
                    size="sm"
                    active={isCurrent}
                    disabled={isUpdatingPolicy}
                    testID={`btn-switch-policy-${pol.toLowerCase()}`}
                    accessibilityLabel={`Switch payment policy to ${pol}`}
                    style={isCompact ? styles.touchTargetControl : undefined}
                    onPress={() => handleUpdatePaymentPolicy(pol)}
                  />
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Guest Access Card (Teleconsult): Inline 6-Digit PIN + Copy Patient Link */}
        {!isTerminalStatus && isTeleconsult && currentAppointment.status !== 'Cancelled' ? (
          <View style={styles.invitePinContainer}>
            <View style={styles.invitePinTopRow}>
              <View style={styles.invitePinHeader}>
                <Icon name="lock" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
                <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.fieldLabel}>
                  {activeInvite?.otp ? 'GUEST 6-DIGIT ACCESS PIN' : 'GUEST VIDEO ACCESS'}
                </ThemedText>
              </View>
              <Button
                size="xs"
                variant="secondary"
                icon="copy"
                title="Copy Patient Link"
                testID="btn-copy-patient-link"
                {...({ 'data-testid': 'btn-copy-patient-link' } as Record<string, unknown>)}
                accessibilityLabel="Copy patient consultation link"
                onPress={async () => {
                  try {
                    let invite = activeInvite;
                    const isExpired = !invite || (invite.expiresAtUtc && new Date(invite.expiresAtUtc).getTime() <= Date.now());
                    if (isExpired) {
                      const [freshInvite, err] = await clinicService.createTeleconsultGuestInvite(
                        currentAppointment.id,
                      );
                      invite = freshInvite;
                      if (err || !invite?.inviteUrl) {
                        if (err?.message && /date of birth/i.test(err.message)) {
                          setMissingPatientDob(true);
                        }
                        notify.error(err?.message || 'Could not generate patient consultation link.');
                        return;
                      }
                      setMissingPatientDob(false);
                      setCachedAppointmentInvite(currentAppointment.id, invite);
                      setActiveInvite(invite);
                    }
                    if (!invite) return;
                    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                      await navigator.clipboard.writeText(invite.inviteUrl);
                    }
                    notify.success('Patient consultation link copied to clipboard.');
                  } catch {
                    notify.error('Could not generate patient consultation link.');
                  }
                }}
              />
            </View>
            {hasActiveInvitePin && activeInvite ? (
              <View
                data-testid="teleconsult-invite-pin-container"
                testID="teleconsult-invite-pin-container"
                style={styles.invitePinRow}
              >
                <ThemedText
                  data-testid="text-inspection-invite-pin"
                  testID="text-inspection-invite-pin"
                  variant="h3"
                  color={theme.colors.primaryDark}
                  style={styles.pinText}
                >
                  {activeInvite.otp}
                </ThemedText>
                <Pressable
                  testID="btn-inspection-copy-pin"
                  {...({ 'data-testid': 'btn-inspection-copy-pin' } as Record<string, unknown>)}
                  accessibilityRole="button"
                  accessibilityLabel={pinCopied ? 'Copied!' : 'Copy 6-digit guest access PIN'}
                  hitSlop={6}
                  style={styles.copyPinButton}
                  onPress={async () => {
                    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                      await navigator.clipboard.writeText(activeInvite.otp);
                    }
                    notify.success('Guest 6-digit PIN copied to clipboard.');
                    markPinCopied();
                  }}
                >
                  <Icon
                    name={pinCopied ? 'check' : 'copy'}
                    size={theme.sizes.iconSm}
                    color={pinCopied ? theme.colors.successText : theme.colors.primaryDark}
                  />
                </Pressable>
              </View>
            ) : (
              <ThemedText
                data-testid="text-guest-access-hint"
                testID="text-guest-access-hint"
                variant="caption"
                color={missingPatientDob || currentAppointment.patientHasDateOfBirth === false ? theme.colors.warningText : theme.colors.textMuted}
              >
                {missingPatientDob || currentAppointment.patientHasDateOfBirth === false
                  ? "Add this patient's Date of Birth in Patients to generate a Guest Join Link & 6-digit PIN."
                  : 'Copy Patient Link to generate a secure browser join link and 6-digit PIN.'}
              </ThemedText>
            )}
          </View>
        ) : null}

        {/* Flat Clinical Details Summary (Zero Nested Cards) */}
        <View style={styles.detailsSection}>
          <View style={[styles.metaGrid, isCompact && styles.metaGridCompact]}>
            <View style={styles.metaCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Attending Physician
              </ThemedText>
              <View style={styles.physicianValueRow}>
                {currentAppointment.doctorName ? (
                  <DoctorChipAvatar name={currentAppointment.doctorName} active={false} />
                ) : (
                  <Icon name="staff" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                )}
                <ThemedText
                  data-testid="drawer-doctor-name"
                  testID="drawer-doctor-name"
                  variant="smallBold"
                  color={theme.colors.text}
                  numberOfLines={1}
                  style={styles.flexFill}
                >
                  {currentAppointment.doctorName || 'To be assigned'}
                </ThemedText>
              </View>
            </View>

            <View style={styles.metaCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Service Type
              </ThemedText>
              <ThemedText variant="smallBold" color={theme.colors.text} numberOfLines={1}>
                {currentAppointment.serviceType || 'General Consultation'}
              </ThemedText>
            </View>

            {currentAppointment.roomName ? (
              <View style={styles.metaCell}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Assigned Room
                </ThemedText>
                <ThemedText
                  data-testid="drawer-room-name"
                  testID="drawer-room-name"
                  variant="smallBold"
                  color={theme.colors.text}
                  numberOfLines={1}
                >
                  {currentAppointment.roomName}
                </ThemedText>
              </View>
            ) : null}
          </View>

          <View style={styles.sectionDivider} />

          <View style={styles.contextBlock}>
            <View style={styles.fieldItem}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Reason for Visit
              </ThemedText>
              <ThemedText
                data-testid="drawer-reason"
                testID="drawer-reason"
                variant="bodyBold"
                color={theme.colors.text}
              >
                {currentAppointment.reason || 'General Consultation'}
              </ThemedText>
            </View>

            {currentAppointment.chiefComplaint?.trim() &&
            currentAppointment.chiefComplaint.trim() !== (currentAppointment.reason || '').trim() ? (
              <View style={styles.fieldItem}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Chief Complaint / Symptoms
                </ThemedText>
                <View style={styles.noteCallout}>
                  <Icon name="file" size={theme.sizes.iconSm - 1} color={theme.colors.textMuted} />
                  <ThemedText
                    data-testid="drawer-chief-complaint"
                    testID="drawer-chief-complaint"
                    variant="small"
                    color={theme.colors.textSecondary}
                    style={styles.noteText}
                  >
                    {currentAppointment.chiefComplaint.trim()}
                  </ThemedText>
                </View>
              </View>
            ) : null}

            <View style={styles.fieldItem}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Notes
              </ThemedText>
              <View style={styles.noteCallout}>
                <Icon name="file" size={theme.sizes.iconSm - 1} color={theme.colors.textMuted} />
                <ThemedText
                  data-testid="drawer-notes"
                  testID="drawer-notes"
                  variant="small"
                  color={currentAppointment.notes ? theme.colors.textSecondary : theme.colors.textMuted}
                  style={styles.noteText}
                >
                  {currentAppointment.notes || 'None'}
                </ThemedText>
              </View>
            </View>
          </View>
        </View>

        {/* Streamlined Reminders List with Inline Action */}
        <View
          data-testid="reminder-status-section"
          testID="reminder-status-section"
          style={styles.reminderSection}
        >
          <View style={styles.reminderHeader}>
            <View style={styles.reminderTitleRow}>
              <Icon name="bell" size={theme.sizes.iconSm} color={theme.colors.textSecondary} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Push Notification & Reminder Status
              </ThemedText>
            </View>
            <Button
              size="xs"
              variant="secondary"
              icon={sendingReminder ? 'clock' : 'bell'}
              title={sendingReminder ? 'Sending Reminder...' : 'Send Push Reminder'}
              testID="btn-send-push-reminder"
              {...({ 'data-testid': 'btn-send-push-reminder' } as Record<string, unknown>)}
              accessibilityLabel="Send push reminder to patient"
              disabled={isReminderDisabled}
              loading={sendingReminder}
              onPress={handleSendReminder}
            />
          </View>

          <View style={styles.reminderList}>
            <View style={styles.reminderRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.reminderRowLabel}>
                24h Advance
              </ThemedText>
              <View style={styles.statusRow}>
                <Icon
                  name={currentAppointment.reminder24hSent ? 'checkCircle' : 'clock'}
                  size={theme.sizes.iconSm - 2}
                  color={currentAppointment.reminder24hSent ? theme.colors.success : theme.colors.textMuted}
                />
                <ThemedText
                  data-testid="status-reminder-24h"
                  testID="status-reminder-24h"
                  variant="small"
                  color={
                    currentAppointment.reminder24hSent
                      ? theme.colors.successText
                      : isPastSchedule
                        ? theme.colors.textMuted
                        : theme.colors.text
                  }
                >
                  {currentAppointment.reminder24hSent
                    ? `Sent at ${formatDateTimeDisplay(currentAppointment.reminder24hSentAt)}`
                    : isPastSchedule
                      ? 'Not sent (Past schedule)'
                      : 'Scheduled (24h advance)'}
                </ThemedText>
              </View>
            </View>

            <View style={styles.reminderDivider} />

            <View style={styles.reminderRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.reminderRowLabel}>
                2h Advance
              </ThemedText>
              <View style={styles.statusRow}>
                <Icon
                  name={currentAppointment.reminder2hSent ? 'checkCircle' : 'clock'}
                  size={theme.sizes.iconSm - 2}
                  color={currentAppointment.reminder2hSent ? theme.colors.success : theme.colors.textMuted}
                />
                <ThemedText
                  data-testid="status-reminder-2h"
                  testID="status-reminder-2h"
                  variant="small"
                  color={
                    currentAppointment.reminder2hSent
                      ? theme.colors.successText
                      : isPastSchedule
                        ? theme.colors.textMuted
                        : theme.colors.text
                  }
                >
                  {currentAppointment.reminder2hSent
                    ? `Sent at ${formatDateTimeDisplay(currentAppointment.reminder2hSentAt)}`
                    : isPastSchedule
                      ? 'Not sent (Past schedule)'
                      : 'Scheduled (2h advance)'}
                </ThemedText>
              </View>
            </View>

            <View style={styles.reminderDivider} />

            <View style={styles.reminderRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.reminderRowLabel}>
                Last Sent
              </ThemedText>
              <ThemedText
                data-testid="status-last-reminder"
                testID="status-last-reminder"
                variant="small"
                color={currentAppointment.lastReminderSentAt ? theme.colors.text : theme.colors.textMuted}
              >
                {currentAppointment.lastReminderSentAt
                  ? `${formatDateTimeDisplay(currentAppointment.lastReminderSentAt)} (${currentAppointment.lastReminderType || 'manual'})`
                  : 'None sent yet'}
              </ThemedText>
            </View>
          </View>
        </View>
            </ScrollView>

            {/* Footer CTAs: Destructive Left, Clinical Forward Actions Right */}
            <View style={styles.footerBar}>
              <View
                data-testid="drawer-actions"
                testID="drawer-actions"
                style={[
                  styles.footerActionsBar,
                  !(onCancel && !isTerminalStatus) && styles.footerActionsRightOnly,
                ]}
              >
                {onCancel && !isTerminalStatus ? (
                  <Button
                    size="sm"
                    variant="dangerOutline"
                    title="Cancel"
                    testID="btn-drawer-cancel"
                    {...({ 'data-testid': 'btn-drawer-cancel' } as Record<string, unknown>)}
                    accessibilityLabel="Cancel appointment"
                    style={isCompact ? styles.touchTargetControl : undefined}
                    onPress={() => setShowCancelConfirm(true)}
                  />
                ) : null}

                <View style={[styles.forwardActionsCluster, isCompact && styles.forwardActionsClusterCompact]}>
                  {!isTerminalStatus ? (
                    isTeleconsult && currentAppointment.status !== 'Cancelled' ? (
                      <Button
                        size="sm"
                        variant="primarySubtle"
                        icon="video"
                        title="Teleconsult"
                        testID="btn-drawer-teleconsult"
                        {...({ 'data-testid': 'btn-drawer-teleconsult' } as Record<string, unknown>)}
                        accessibilityLabel="Enter teleconsultation waiting room"
                        disabled={isPatientUnverified}
                        style={isCompact ? styles.touchTargetControl : undefined}
                        onPress={() => {
                          if (isPastDateOverdue) {
                            setLateVisitAction('teleconsult');
                            return;
                          }
                          launchTeleconsultWaitingRoom();
                        }}
                      />
                    ) : null
                  ) : null}

                  {onReschedule && !isTerminalStatus ? (
                    <Button
                      size="sm"
                      variant={isPastDateOverdue ? 'primarySubtle' : 'secondary'}
                      icon="calendar"
                      title="Reschedule"
                      testID="btn-drawer-reschedule"
                      {...({ 'data-testid': 'btn-drawer-reschedule' } as Record<string, unknown>)}
                      disabled={isPatientUnverified}
                      style={isCompact ? styles.touchTargetControl : undefined}
                      onPress={() => onReschedule(currentAppointment)}
                    />
                  ) : null}

                  {isTerminalStatus && onBookFollowUp ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="calendar"
                      title="Book Follow-Up"
                      testID="btn-drawer-followup"
                      {...({ 'data-testid': 'btn-drawer-followup' } as Record<string, unknown>)}
                      accessibilityLabel="Book follow-up appointment"
                      onPress={() => onBookFollowUp(currentAppointment)}
                    />
                  ) : null}

                  {canMarkNoShow ? (
                    <Button
                      size="sm"
                      variant="outline"
                      icon="clock"
                      title="Mark No-Show"
                      testID="btn-drawer-noshow"
                      {...({ 'data-testid': 'btn-drawer-noshow' } as Record<string, unknown>)}
                      accessibilityLabel="Mark appointment as no-show"
                      onPress={() => setShowNoShowConfirm(true)}
                    />
                  ) : null}

                  {canConfirm ? (
                    <Button
                      size="sm"
                      variant="primary"
                      icon="check"
                      title={
                        confirmingAppointment
                          ? 'Confirming...'
                          : needsScheduleAssignment
                            ? 'Assign & Confirm'
                            : 'Confirm'
                      }
                      testID="btn-drawer-confirm"
                      {...({ 'data-testid': 'btn-drawer-confirm' } as Record<string, unknown>)}
                      accessibilityLabel="Confirm pending appointment"
                      loading={confirmingAppointment}
                      disabled={confirmingAppointment || isPatientUnverified}
                      style={isCompact ? styles.touchTargetControl : undefined}
                      onPress={handleConfirmPendingAppointment}
                    />
                  ) : null}

                  {canCheckIn ? (
                    <Button
                      size="sm"
                      variant={canConfirm ? 'secondary' : 'primary'}
                      icon="check"
                      title="Check In"
                      testID="btn-drawer-checkin"
                      {...({ 'data-testid': 'btn-drawer-checkin' } as Record<string, unknown>)}
                      disabled={isPatientUnverified}
                      onPress={() => {
                        if (isPastDateOverdue) {
                          setLateVisitAction('checkin');
                          return;
                        }
                        onCheckIn(currentAppointment);
                      }}
                    />
                  ) : null}
                </View>
              </View>
            </View>
          </View>
        </View>
      </CustomModal>

      {/* Cancel Confirmation Alert Dialog */}
      {showCancelConfirm ? (
        <CustomModal
          visible={showCancelConfirm}
          onClose={() => setShowCancelConfirm(false)}
          title="Cancel Appointment?"
          maxWidth={440}
          testID="cancel-appointment-confirm-modal"
          footer={
            <View style={styles.rightActionsRow}>
              <Button
                title="Keep Appointment"
                variant="ghost"
                testID="btn-abort-cancel-appointment"
                onPress={() => setShowCancelConfirm(false)}
              />
              <Button
                title="Yes, Cancel Appointment"
                variant="danger"
                testID="btn-confirm-cancel-appointment"
                onPress={() => {
                  setShowCancelConfirm(false);
                  onCancel?.(currentAppointment);
                }}
              />
            </View>
          }
        >
          <View style={styles.confirmBody}>
            <ThemedText variant="body" color={theme.colors.text}>
              Are you sure you want to cancel the appointment for{' '}
              <ThemedText variant="bodyBold">{currentAppointment.patientName}</ThemedText>?
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textMuted}>
              This action cannot be undone. The appointment will be marked as Cancelled.
            </ThemedText>
          </View>
        </CustomModal>
      ) : null}

      {/* Mark No-Show Confirmation Alert Dialog */}
      {showNoShowConfirm ? (
        <CustomModal
          visible={showNoShowConfirm}
          onClose={() => !markingNoShow && setShowNoShowConfirm(false)}
          title="Mark Appointment as No-Show?"
          maxWidth={440}
          testID="noshow-appointment-confirm-modal"
          footer={
            <View style={styles.rightActionsRow}>
              <Button
                title="Keep Open"
                variant="ghost"
                testID="btn-abort-noshow-appointment"
                disabled={markingNoShow}
                onPress={() => setShowNoShowConfirm(false)}
              />
              <Button
                title="Confirm No-Show"
                variant="danger"
                testID="btn-confirm-noshow-appointment"
                loading={markingNoShow}
                disabled={markingNoShow}
                onPress={handleConfirmNoShow}
              />
            </View>
          }
        >
          <View style={styles.confirmBody}>
            <ThemedText variant="body" color={theme.colors.text}>
              Mark the overdue appointment for{' '}
              <ThemedText variant="bodyBold">{currentAppointment.patientName}</ThemedText> as a No-Show?
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textMuted}>
              The appointment will be closed as No-Show and any active guest consultation access will be revoked.
            </ThemedText>
          </View>
        </CustomModal>
      ) : null}

      {/* Past-Date Overdue Late Visit Confirmation Dialog */}
      {lateVisitAction ? (
        <CustomModal
          visible={!!lateVisitAction}
          onClose={() => setLateVisitAction(null)}
          title="Past-Date Appointment"
          maxWidth={460}
          testID="late-visit-confirm-modal"
          footer={
            <View style={styles.rightActionsRow}>
              <Button
                title="Cancel"
                variant="ghost"
                testID="btn-late-visit-cancel"
                onPress={() => setLateVisitAction(null)}
              />
              <Button
                title="Proceed Late"
                variant="secondary"
                testID="btn-late-visit-proceed"
                onPress={() => {
                  const action = lateVisitAction;
                  setLateVisitAction(null);
                  if (action === 'checkin') {
                    onCheckIn?.(currentAppointment);
                  } else if (action === 'teleconsult') {
                    launchTeleconsultWaitingRoom();
                  }
                }}
              />
              {onReschedule ? (
                <Button
                  title="Reschedule to Today"
                  variant="primary"
                  testID="btn-late-visit-reschedule"
                  onPress={() => {
                    setLateVisitAction(null);
                    onReschedule(currentAppointment);
                  }}
                />
              ) : null}
            </View>
          }
        >
          <View style={styles.confirmBody}>
            <ThemedText variant="body" color={theme.colors.text}>
              This appointment was scheduled for{' '}
              <ThemedText variant="bodyBold">{formatHumanDate(scheduledLocalDateStr)}</ThemedText>. Proceed with late visit or reschedule to today?
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textMuted}>
              Rescheduling moves the visit onto today&apos;s active schedule; proceeding late initiates care immediately under today&apos;s clinic workflow.
            </ThemedText>
          </View>
        </CustomModal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.spacing.lg,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  drawerCard: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '92%',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...theme.shadows.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    backgroundColor: theme.colors.surface,
  },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  scrollBody: {
    flexShrink: 1,
  },
  modalBody: {
    padding: theme.spacing.lg,
    gap: theme.spacing.lg,
  },
  footerBar: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
  },
  patientProfileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    flex: 1,
    minWidth: 0,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: {
    fontWeight: '700',
  },
  headerTitleArea: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerScheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  patientName: {
    letterSpacing: -0.2,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    overflow: 'hidden',
  },
  detailsSection: {
    gap: theme.spacing.md,
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  metaGridCompact: {
    flexDirection: 'column',
    gap: theme.spacing.sm,
  },
  metaCell: {
    flex: 1,
    minWidth: 150,
    gap: theme.spacing.xs,
  },
  physicianValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    minWidth: 0,
  },
  sectionDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
  },
  contextBlock: {
    gap: theme.spacing.md,
  },
  fieldItem: {
    gap: theme.spacing.xs,
  },
  fieldLabel: {
    textTransform: 'uppercase',
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  noteCallout: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  noteText: {
    flex: 1,
  },
  reminderSection: {
    gap: theme.spacing.sm,
  },
  reminderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  reminderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  reminderList: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    overflow: 'hidden',
  },
  reminderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  reminderDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
  },
  reminderRowLabel: {
    fontWeight: '500',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  footerActionsBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  footerActionsRightOnly: {
    justifyContent: 'flex-end',
  },
  forwardActionsCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    flexShrink: 1,
    maxWidth: '100%',
  },
  forwardActionsClusterCompact: {
    width: '100%',
    justifyContent: 'flex-end',
  },
  rightActionsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  overdueBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
  },
  overdueBannerSameDay: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  overdueBannerPastDate: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
  },
  overdueBannerTextWrap: {
    flex: 1,
    gap: 2,
  },
  auditMetaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  flexFill: {
    flex: 1,
  },
  inlinePolicySwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
  },
  policySwitcherLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  policySwitcherGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  touchTargetControl: {
    minHeight: theme.sizes.touchTarget,
    minWidth: theme.sizes.touchTarget,
  },
  invitePinContainer: {
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  invitePinTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  invitePinHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  invitePinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  pinText: {
    letterSpacing: 4,
    fontFamily: theme.fonts.mono['700'],
  },
  copyPinButton: {
    padding: theme.spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBody: {
    gap: theme.spacing.sm,
  },
});

export default AppointmentInspectionModal;
