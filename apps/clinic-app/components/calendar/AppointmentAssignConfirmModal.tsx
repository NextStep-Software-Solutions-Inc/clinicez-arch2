import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { useStaff, formatStaffName } from '../../context/StaffContext';
import { clinicService, type AvailableSlotItem } from '../../services/clinicService';
import { notify } from '../../utils/feedback';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { SlotPicker } from '../roster/SlotPicker';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Icon from '../ui/Icon';
import CustomModal from '../ui/Modal';
import ThemedText from '../ui/ThemedText';
import TimeInput, { validateTimeString } from '../ui/TimeInput';
import ValidatedDateInput, { validateDateString } from '../ui/ValidatedDateInput';
import {
  extractAppointmentScheduleError,
  formatHumanDate,
  getAppointmentLocalDateTime,
  getManilaTodayStr,
  validateFutureManilaDateTime,
} from './calendarUtils';
import { DoctorChipAvatar, DOCTOR_AVATAR_CHIP_STYLE } from './DoctorChipAvatar';
import type { ExtendedAppointmentItem } from './types';

export interface AppointmentAssignConfirmModalProps {
  visible: boolean;
  appointment: ExtendedAppointmentItem | null;
  doctors?: Array<{ id: string; name: string; avatarUrl?: string | null }>;
  onClose: () => void;
  onSuccess?: (updatedAppointment: ExtendedAppointmentItem) => void;
}

function addCalendarDays(dateStr: string, offsetDays: number): string {
  const parts = dateStr.split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return dateStr;
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + offsetDays));
  return dt.toISOString().slice(0, 10);
}

function toSlotHHMM(startTime: string): string {
  const parts = startTime.split(':');
  return parts.length >= 2 ? `${parts[0].padStart(2, '0')}:${parts[1].slice(0, 2)}` : startTime;
}

export function AppointmentAssignConfirmModal({
  visible,
  appointment,
  doctors,
  onClose,
  onSuccess,
}: AppointmentAssignConfirmModalProps) {
  const { isCompact } = useBreakpoint();
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(null);
  const [assignedDate, setAssignedDate] = useState<string>('');
  const [assignedTime, setAssignedTime] = useState<string>('09:00');
  const [loading, setLoading] = useState<boolean>(false);
  const [searchingClosest, setSearchingClosest] = useState<boolean>(false);
  const [closestSearchMessage, setClosestSearchMessage] = useState<string | null>(null);
  const [slotProbeStatus, setSlotProbeStatus] = useState<{
    date: string;
    doctorId: string;
    availableCount: number;
  } | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [serverTimeError, setServerTimeError] = useState<string | null>(null);

  let staffDoctors: Array<{ id: string; name: string; avatarUrl?: string | null }> = [];
  try {
    const staffCtx = useStaff();
    if (staffCtx?.staff && Array.isArray(staffCtx.staff)) {
      staffDoctors = staffCtx.staff
        .filter((s) => s.role === 'Doctor' && s.isActive)
        .map((d) => ({ id: d.id, name: formatStaffName(d), avatarUrl: d.avatarUrl }));
    }
  } catch {
    // Handled when rendered outside StaffProvider
  }

  const doctorsList = useMemo(() => {
    if (doctors && doctors.length > 0) return doctors;
    if (staffDoctors.length > 0) return staffDoctors;
    if (appointment?.doctorId && appointment?.doctorName) {
      return [{ id: appointment.doctorId, name: appointment.doctorName }];
    }
    return [];
  }, [doctors, staffDoctors, appointment?.doctorId, appointment?.doctorName]);

  const preferredDateStr = useMemo(() => {
    if (!appointment?.scheduledAt) return '';
    return (
      getAppointmentLocalDateTime(appointment.scheduledAt).dateStr ||
      appointment.scheduledAt.split('T')[0] ||
      ''
    );
  }, [appointment?.scheduledAt]);

  useEffect(() => {
    if (!visible || !appointment) return;

    const todayStr = getManilaTodayStr();
    const initDate =
      preferredDateStr && preferredDateStr >= todayStr ? preferredDateStr : todayStr;
    const localSlot = appointment.scheduledAt
      ? getAppointmentLocalDateTime(appointment.scheduledAt)
      : null;
    const initTime =
      !appointment.isTimeSlotUnassigned && localSlot?.timeStr ? localSlot.timeStr : '09:00';
    const initDoctorId = appointment.doctorId || doctorsList[0]?.id || null;

    setSelectedDoctorId(initDoctorId);
    setAssignedDate(initDate);
    setAssignedTime(initTime);
    setConflictError(null);
    setServerTimeError(null);
    setClosestSearchMessage(null);
    setSlotProbeStatus(null);
  }, [visible, appointment?.id]);

  const dateCheck = useMemo(
    () => validateDateString(assignedDate, { boundaryMode: 'futureOrToday' }),
    [assignedDate],
  );
  const timeSyntax = useMemo(() => validateTimeString(assignedTime), [assignedTime]);
  const clientTimeError = useMemo(() => {
    if (!dateCheck.isValid || assignedTime.trim().length !== 5 || !timeSyntax.isValid) {
      return undefined;
    }
    const check = validateFutureManilaDateTime(assignedDate, assignedTime, { mode: 'create' });
    return check.isValid ? undefined : check.errorMessage;
  }, [dateCheck.isValid, assignedDate, assignedTime, timeSyntax.isValid]);

  const timeError = clientTimeError || serverTimeError || undefined;
  const isFormInvalid =
    !selectedDoctorId ||
    !dateCheck.isValid ||
    !assignedTime ||
    assignedTime.trim().length !== 5 ||
    !timeSyntax.isValid ||
    Boolean(timeError);

  if (!visible || !appointment) {
    return null;
  }

  const isTeleconsult =
    appointment.appointmentType === 'Teleconsult' ||
    appointment.isTeleconsult === true ||
    /^teleconsult(ation)?$/i.test((appointment.serviceType || '').trim());

  const selectedDoctorName =
    doctorsList.find((d) => d.id === selectedDoctorId)?.name || 'Selected Physician';
  const dateWasMoved = Boolean(
    preferredDateStr && assignedDate && assignedDate !== preferredDateStr,
  );
  const hasNoOpenSlotsOnDate = Boolean(
    slotProbeStatus &&
      slotProbeStatus.doctorId === selectedDoctorId &&
      slotProbeStatus.date === assignedDate &&
      slotProbeStatus.availableCount === 0,
  );

  const handleFindClosestAvailableDate = async () => {
    if (!selectedDoctorId || searchingClosest) return;
    setSearchingClosest(true);
    setClosestSearchMessage(null);
    setConflictError(null);
    setServerTimeError(null);

    try {
      const todayStr = getManilaTodayStr();
      const baseDateStr =
        dateCheck.isValid && assignedDate >= todayStr ? assignedDate : todayStr;
      const interval = appointment.durationMinutes > 0 ? appointment.durationMinutes : 30;

      for (let offset = 0; offset < 14; offset++) {
        const candidateDate = addCalendarDays(baseDateStr, offset);
        const [availability, err] = await clinicService.getDoctorAvailableSlots(
          selectedDoctorId,
          candidateDate,
          interval,
        );
        if (err || !availability || availability.isOnDuty === false) {
          continue;
        }
        const openSlot = (availability.slots || []).find((s) => s.isAvailable);
        if (openSlot) {
          const hhmm = toSlotHHMM(openSlot.startTime);
          setAssignedDate(candidateDate);
          setAssignedTime(hhmm);
          setSlotProbeStatus({
            date: candidateDate,
            doctorId: selectedDoctorId,
            availableCount: (availability.slots || []).filter((s) => s.isAvailable).length,
          });
          setClosestSearchMessage(
            `Closest opening found for ${selectedDoctorName}: ${formatHumanDate(candidateDate)} at ${hhmm}.`,
          );
          return;
        }
      }

      setClosestSearchMessage(
        `No open slots found for ${selectedDoctorName} in the next 14 days. Try choosing another physician.`,
      );
    } finally {
      setSearchingClosest(false);
    }
  };

  const handleSubmit = async () => {
    if (!selectedDoctorId) {
      setConflictError('Please select an attending physician before confirming.');
      return;
    }

    const currentDateCheck = validateDateString(assignedDate, { boundaryMode: 'futureOrToday' });
    if (!currentDateCheck.isValid) {
      setConflictError(
        currentDateCheck.errorMessage || 'Enter a valid appointment date (today or future).',
      );
      return;
    }

    const scheduleCheck = validateFutureManilaDateTime(assignedDate, assignedTime, {
      mode: 'create',
    });
    if (!scheduleCheck.isValid || !scheduleCheck.utcIso) {
      const msg =
        scheduleCheck.errorMessage || 'Cannot assign an appointment time that has already passed.';
      setConflictError(msg);
      setServerTimeError(msg);
      return;
    }

    setLoading(true);
    setConflictError(null);
    setServerTimeError(null);

    const assignmentNote = dateWasMoved
      ? `Clinic assigned ${selectedDoctorName} and moved date from preferred ${formatHumanDate(preferredDateStr)} to ${formatHumanDate(assignedDate)}.`
      : `Clinic assigned ${selectedDoctorName}.`;

    const [updated, err] = await clinicService.assignAndConfirmAppointment(appointment.id, {
      doctorId: selectedDoctorId,
      scheduledAt: scheduleCheck.utcIso,
      durationMinutes: appointment.durationMinutes || 30,
      assignmentNote,
    });

    setLoading(false);

    if (err) {
      if (
        err.status === 409 ||
        err.message?.toLowerCase().includes('conflict') ||
        err.message?.toLowerCase().includes('already') ||
        err.errorCode === 'APPOINTMENT_COLLISION'
      ) {
        setConflictError(
          err.message ||
            'The selected physician already has an appointment in this time window. Pick another slot or doctor.',
        );
      } else if (err.status === 400 || err.errorCode === 'VALIDATION_ERROR') {
        const validationMsg =
          extractAppointmentScheduleError(err, ['ScheduledAt']) ||
          err.message ||
          'Cannot assign an appointment time that has already passed.';
        setConflictError(validationMsg);
        setServerTimeError(validationMsg);
      } else {
        notify.error(err.message || 'Failed to assign and confirm appointment.');
      }
      return;
    }

    if (updated) {
      notify.success(`Assigned ${selectedDoctorName} and confirmed appointment for ${appointment.patientName}.`);
      onSuccess?.({
        ...appointment,
        ...updated,
        status: updated.status ?? 'Confirmed',
        isTimeSlotUnassigned: false,
      });
      onClose();
    }
  };

  return (
    <CustomModal
      visible={visible}
      onClose={() => !loading && onClose()}
      title="Assign Doctor & Time Slot"
      subtitle={`Confirm booking request for ${appointment.patientName}`}
      dialogTestID="appointment-assign-confirm-modal"
      closeButtonTestID="btn-close-assign-confirm"
      maxWidth={560}
      footer={
        <View style={styles.footerActions}>
          <Button
            title="Cancel"
            variant="secondary"
            size="sm"
            testID="btn-cancel-assign-confirm"
            onPress={onClose}
            disabled={loading}
          />
          <Button
            title={loading ? 'Confirming...' : 'Assign & Confirm'}
            variant="primary"
            size="sm"
            icon="check"
            testID="btn-submit-assign-confirm"
            {...({ 'data-testid': 'btn-submit-assign-confirm' } as Record<string, unknown>)}
            onPress={handleSubmit}
            loading={loading}
            disabled={loading || isFormInvalid}
          />
        </View>
      }
    >
      {/* Request Summary */}
      <View style={styles.requestSummaryCard}>
        <View style={styles.summaryTopRow}>
          <View style={styles.summaryMetaCol}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted}>
              REQUESTED PREFERRED DATE
            </ThemedText>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              {preferredDateStr ? formatHumanDate(preferredDateStr) : 'Flexible date'} · Time TBD
            </ThemedText>
          </View>
          <Badge
            variant={isTeleconsult ? 'info' : 'neutral'}
            size="xs"
            icon={isTeleconsult ? 'video' : 'clinic'}
            label={isTeleconsult ? 'Teleconsult' : 'In-Person'}
          />
        </View>
        {appointment.reason ? (
          <ThemedText variant="caption" color={theme.colors.textSecondary} numberOfLines={2}>
            Reason: {appointment.reason}
          </ThemedText>
        ) : null}
      </View>

      {/* Error / Conflict Alert */}
      {conflictError ? (
        <View
          data-testid="assign-confirm-error-alert"
          testID="assign-confirm-error-alert"
          role="alert"
          style={styles.conflictAlert}
        >
          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
          <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flexFill}>
            {conflictError}
          </ThemedText>
        </View>
      ) : null}

      {/* Physician Selection */}
      <View style={styles.fieldGroup}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
          Attending Physician *
        </ThemedText>
        {doctorsList.length > 0 ? (
          <View style={styles.doctorChipsContainer}>
            {doctorsList.map((d) => {
              const isSelected = selectedDoctorId === d.id;
              return (
                <Chip
                  key={d.id}
                  label={d.name}
                  leftElement={
                    <DoctorChipAvatar
                      name={d.name}
                      avatarUrl={d.avatarUrl}
                      active={isSelected}
                    />
                  }
                  size="sm"
                  active={isSelected}
                  style={DOCTOR_AVATAR_CHIP_STYLE}
                  onPress={() => {
                    setSelectedDoctorId(d.id);
                    setClosestSearchMessage(null);
                    setConflictError(null);
                  }}
                />
              );
            })}
          </View>
        ) : (
          <ThemedText variant="small" color={theme.colors.warningText}>
            No active physicians found in staff directory.
          </ThemedText>
        )}
      </View>

      {/* Date & Time Inputs + Closest Available Date Helper */}
      <View style={[styles.dateTimeGrid, isCompact && styles.dateTimeGridCompact]}>
        <View style={styles.dateTimeCol}>
          <ValidatedDateInput
            label="Assigned Date"
            value={assignedDate}
            onChangeText={(val) => {
              setAssignedDate(val);
              setClosestSearchMessage(null);
              if (serverTimeError) setServerTimeError(null);
              if (conflictError) setConflictError(null);
            }}
            placeholder="YYYY-MM-DD"
            boundaryMode="futureOrToday"
            testID="assign-confirm-date-container"
            inputTestID="assign-confirm-date-input"
          />
        </View>
        <View style={styles.dateTimeCol}>
          <TimeInput
            label="Assigned Time"
            value={assignedTime}
            onChangeText={(val) => {
              setAssignedTime(val);
              if (serverTimeError) setServerTimeError(null);
              if (conflictError) setConflictError(null);
            }}
            error={timeError}
            placeholder="HH:MM"
            testID="assign-confirm-time-container"
            inputTestID="assign-confirm-time-input"
          />
        </View>
      </View>

      <View style={styles.closestDateRow}>
        <Button
          title={searchingClosest ? 'Searching open dates...' : 'Find Closest Available Date'}
          variant={hasNoOpenSlotsOnDate ? 'primarySubtle' : 'outline'}
          size="xs"
          icon="calendar"
          testID="btn-find-closest-date"
          {...({ 'data-testid': 'btn-find-closest-date' } as Record<string, unknown>)}
          disabled={!selectedDoctorId || searchingClosest}
          loading={searchingClosest}
          onPress={handleFindClosestAvailableDate}
        />
      </View>

      {dateWasMoved ? (
        <View style={styles.infoBanner}>
          <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
          <ThemedText variant="caption" color={theme.colors.primaryDark} style={styles.flexFill}>
            Date adjusted from preferred {formatHumanDate(preferredDateStr)} to{' '}
            {formatHumanDate(assignedDate)}.
          </ThemedText>
        </View>
      ) : null}

      {closestSearchMessage ? (
        <View style={styles.infoBanner}>
          <Icon name="clock" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
          <ThemedText variant="caption" color={theme.colors.primaryDark} style={styles.flexFill}>
            {closestSearchMessage}
          </ThemedText>
        </View>
      ) : null}

      {hasNoOpenSlotsOnDate ? (
        <View style={styles.warningBanner}>
          <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flexFill}>
            No open slots for {selectedDoctorName} on {formatHumanDate(assignedDate)}. Select another physician or use Find Closest Available Date above.
          </ThemedText>
        </View>
      ) : null}

      {/* Physician Slot Picker */}
      {selectedDoctorId ? (
        <View style={styles.slotPickerSection}>
          <SlotPicker
            doctorId={selectedDoctorId}
            date={assignedDate}
            selectedSlot={assignedTime}
            headerTitle={`Open Time Slots (${selectedDoctorName})`}
            onSlotsLoaded={(loadedSlots: AvailableSlotItem[]) => {
              const available = loadedSlots.filter((s) => s.isAvailable);
              setSlotProbeStatus({
                date: assignedDate,
                doctorId: selectedDoctorId,
                availableCount: available.length,
              });
              if (available.length === 0) return;
              const matchesCurrent = available.some((s) => {
                const hhmm = toSlotHHMM(s.startTime);
                return hhmm === assignedTime || s.startTime === assignedTime;
              });
              if (!matchesCurrent) {
                setAssignedTime(toSlotHHMM(available[0].startTime));
                if (serverTimeError) setServerTimeError(null);
                if (conflictError) setConflictError(null);
              }
            }}
            onSelectSlot={(slot) => {
              setAssignedTime(toSlotHHMM(slot.startTime));
              if (serverTimeError) setServerTimeError(null);
              if (conflictError) setConflictError(null);
            }}
          />
        </View>
      ) : null}
    </CustomModal>
  );
}

const styles = StyleSheet.create({
  requestSummaryCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  summaryMetaCol: {
    flex: 1,
    gap: 2,
  },
  conflictAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.emergencyBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
  },
  flexFill: {
    flex: 1,
  },
  fieldGroup: {
    gap: theme.spacing.xs,
  },
  doctorChipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  dateTimeGrid: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    alignItems: 'flex-start',
  },
  dateTimeGridCompact: {
    flexDirection: 'column',
    gap: theme.spacing.sm,
  },
  dateTimeCol: {
    flex: 1,
    minWidth: 0,
    width: '100%',
  },
  closestDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  slotPickerSection: {
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  footerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
});

export default AppointmentAssignConfirmModal;
