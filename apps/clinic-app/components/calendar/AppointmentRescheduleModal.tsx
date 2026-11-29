import React, { useState, useEffect, useRef, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Input from '../ui/Input';
import CustomModal from '../ui/Modal';
import ValidatedDateInput, { validateDateString } from '../ui/ValidatedDateInput';
import TimeInput, { validateTimeString } from '../ui/TimeInput';
import { SlotPicker } from '../roster/SlotPicker';
import { DoctorChipAvatar, DOCTOR_AVATAR_CHIP_STYLE } from './DoctorChipAvatar';
import { notify } from '../../utils/feedback';
import { clinicService } from '../../services/clinicService';
import { useStaff, formatStaffName } from '../../context/StaffContext';
import type { ExtendedAppointmentItem } from './types';
import {
  extractAppointmentScheduleError,
  formatHumanDateTime,
  getAppointmentLocalDateTime,
  getNextAvailableSlotForToday,
  isAppointmentOverdue,
  isAppointmentScheduledInPast,
  validateFutureManilaDateTime,
} from './calendarUtils';

export interface AppointmentRescheduleModalProps {
  visible: boolean;
  appointment: ExtendedAppointmentItem | null;
  onClose: () => void;
  onSuccess?: (updatedAppointment: ExtendedAppointmentItem) => void;
  onSubmitReschedule?: (newDate: string, newTime: string, reason: string, doctorId?: string) => void;
  conflictError?: string | null;
  doctors?: Array<{ id: string; name: string; avatarUrl?: string | null }>;
  defaultToToday?: boolean;
}

const RESCHEDULE_REASON_PRESETS = [
  'Patient Request',
  'Doctor Conflict',
  'Emergency',
  'Clinic Schedule Change',
] as const;

function resolveInitialRescheduleSlot(
  appointment: ExtendedAppointmentItem | null,
  defaultToToday: boolean
): { date: string; time: string } {
  if (
    defaultToToday &&
    appointment &&
    (isAppointmentOverdue(appointment) || isAppointmentScheduledInPast(appointment))
  ) {
    return getNextAvailableSlotForToday();
  }
  if (!appointment?.scheduledAt) {
    return { date: '', time: '09:00' };
  }
  const { dateStr, timeStr } = getAppointmentLocalDateTime(appointment.scheduledAt);
  return {
    date: dateStr || appointment.scheduledAt.split('T')[0] || '',
    time: timeStr || '09:00',
  };
}

export function AppointmentRescheduleModal({
  visible,
  appointment,
  onClose,
  onSuccess,
  onSubmitReschedule,
  conflictError: externalConflictError,
  doctors,
  defaultToToday = false,
}: AppointmentRescheduleModalProps) {
  const { isCompact } = useBreakpoint();
  const [newDate, setNewDate] = useState<string>(
    () => resolveInitialRescheduleSlot(appointment, defaultToToday).date
  );
  const [newTime, setNewTime] = useState<string>(
    () => resolveInitialRescheduleSlot(appointment, defaultToToday).time
  );
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(
    () => appointment?.doctorId || null
  );
  const [reason, setReason] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [internalConflictError, setInternalConflictError] = useState<string | null>(null);
  const [serverTimeError, setServerTimeError] = useState<string | null>(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState<boolean>(false);

  const initialRef = useRef<{ date: string; time: string; doctorId: string | null; reason: string }>({
    date: '',
    time: '09:00',
    doctorId: null,
    reason: '',
  });

  useEffect(() => {
    if (appointment) {
      const { date: initDate, time: initTime } = resolveInitialRescheduleSlot(appointment, defaultToToday);
      const initDocId = appointment.doctorId || null;

      setNewDate(initDate);
      setNewTime(initTime);
      setSelectedDoctorId(initDocId);
      setReason('');
      setInternalConflictError(null);
      setServerTimeError(null);
      setShowDiscardConfirm(false);

      initialRef.current = {
        date: initDate,
        time: initTime,
        doctorId: initDocId,
        reason: '',
      };
    }
  }, [appointment, visible, defaultToToday]);

  let staffDoctors: Array<{ id: string; name: string; avatarUrl?: string | null }> = [];
  try {
    const staffCtx = useStaff();
    if (staffCtx?.staff && Array.isArray(staffCtx.staff)) {
      staffDoctors = staffCtx.staff
        .filter((s) => s.role === 'Doctor' && s.isActive)
        .map((d) => ({ id: d.id, name: formatStaffName(d), avatarUrl: d.avatarUrl }));
    }
  } catch {
    // Handled when outside StaffProvider
  }

  const doctorsList = useMemo(() => {
    if (doctors && doctors.length > 0) return doctors;
    if (staffDoctors.length > 0) return staffDoctors;
    if (appointment?.doctorId && appointment?.doctorName) {
      return [{ id: appointment.doctorId, name: appointment.doctorName }];
    }
    return [];
  }, [doctors, staffDoctors, appointment?.doctorId, appointment?.doctorName]);

  const dateCheck = useMemo(
    () => validateDateString(newDate, { boundaryMode: 'futureOrToday' }),
    [newDate]
  );
  const timeSyntax = useMemo(() => validateTimeString(newTime), [newTime]);
  const clientTimeError = useMemo(() => {
    if (!dateCheck.isValid || newTime.trim().length !== 5 || !timeSyntax.isValid) {
      return undefined;
    }
    const check = validateFutureManilaDateTime(newDate, newTime, { mode: 'reschedule' });
    return check.isValid ? undefined : check.errorMessage;
  }, [dateCheck.isValid, newDate, newTime, timeSyntax.isValid]);
  const timeError = clientTimeError || serverTimeError || undefined;
  const isScheduleInvalid =
    !dateCheck.isValid ||
    !newTime ||
    newTime.trim().length !== 5 ||
    !timeSyntax.isValid ||
    Boolean(timeError);

  if (!visible || !appointment) {
    return null;
  }

  const activeConflict = externalConflictError || internalConflictError;

  const isDirty =
    newDate !== initialRef.current.date ||
    newTime !== initialRef.current.time ||
    selectedDoctorId !== initialRef.current.doctorId ||
    reason.trim() !== '';

  const handleRequestClose = () => {
    if (isDirty) {
      setShowDiscardConfirm(true);
    } else {
      onClose();
    }
  };

  const currentScheduledInfo = appointment.scheduledAt
    ? getAppointmentLocalDateTime(appointment.scheduledAt)
    : null;

  const handleSubmit = async () => {
    if (!newDate || !newTime) {
      setInternalConflictError('Please enter a new appointment date and time.');
      return;
    }

    const currentDateCheck = validateDateString(newDate, { boundaryMode: 'futureOrToday' });
    if (!currentDateCheck.isValid) {
      setInternalConflictError(
        currentDateCheck.errorMessage || 'Enter a valid appointment date (today or in the future).'
      );
      return;
    }

    const scheduleCheck = validateFutureManilaDateTime(newDate, newTime, { mode: 'reschedule' });
    if (!scheduleCheck.isValid || !scheduleCheck.utcIso) {
      const msg =
        scheduleCheck.errorMessage || 'Cannot reschedule an appointment to a time that has already passed.';
      setInternalConflictError(msg);
      setServerTimeError(msg);
      return;
    }

    if (onSubmitReschedule) {
      onSubmitReschedule(newDate, newTime, reason, selectedDoctorId || undefined);
      return;
    }

    setLoading(true);
    setInternalConflictError(null);
    setServerTimeError(null);

    const newScheduledAt = scheduleCheck.utcIso;
    const [result, err] = await clinicService.rescheduleAppointment(
      appointment.id,
      {
        newScheduledAt,
        durationMinutes: appointment.durationMinutes || 30,
        reason: reason.trim() || undefined,
      }
    );

    setLoading(false);

    if (err) {
      if (
        err.status === 409 ||
        err.message?.toLowerCase().includes('conflict') ||
        err.message?.toLowerCase().includes('already booked') ||
        err.errorCode === 'APPOINTMENT_COLLISION'
      ) {
        setInternalConflictError(
          'This time slot is already booked or conflicts with a physician break. Please choose another time.'
        );
      } else if (err.status === 400 || err.errorCode === 'VALIDATION_ERROR') {
        const validationMsg =
          extractAppointmentScheduleError(err, ['NewScheduledAt', 'ScheduledAt']) ||
          err.message ||
          'Cannot reschedule an appointment to a time that has already passed.';
        setInternalConflictError(validationMsg);
        setServerTimeError(validationMsg);
      } else {
        notify.error(err.message || 'Failed to reschedule appointment.');
      }
      return;
    }

    if (result) {
      notify.success('Appointment rescheduled.');
      if (onSuccess) {
        onSuccess({
          ...appointment,
          ...result,
          scheduledAt: newScheduledAt,
          doctorId: selectedDoctorId || appointment.doctorId,
          doctorName:
            doctorsList.find((d) => d.id === selectedDoctorId)?.name ||
            appointment.doctorName,
        });
      }
      onClose();
    }
  };

  const patientCode = (appointment as ExtendedAppointmentItem & { patientCode?: string }).patientCode;
  const selectedDoctorName =
    doctorsList.find((d) => d.id === selectedDoctorId)?.name || 'Selected Doctor';

  return (
    <>
      <CustomModal
        visible={visible}
        onClose={handleRequestClose}
        title="Reschedule appointment"
        subtitle={
          patientCode
            ? `${appointment.patientName} · ${patientCode}`
            : appointment.patientName
        }
        titleTestID="reschedule-title"
        subtitleTestID="reschedule-subtitle"
        closeButtonTestID="btn-cancel-reschedule"
        closeAccessibilityLabel="Cancel"
        dialogTestID="appointment-reschedule-modal"
        ariaLabel={`Reschedule appointment for ${appointment.patientName}`}
        maxWidth={560}
        footer={
          <View style={styles.footerActions}>
            <Button
              title="Close"
              variant="secondary"
              size="sm"
              testID="btn-close-reschedule"
              {...({ 'data-testid': 'btn-close-reschedule' } as Record<string, unknown>)}
              accessibilityLabel="Close"
              onPress={handleRequestClose}
              disabled={loading}
            />
            <Button
              title="Save Reschedule"
              variant="primary"
              size="sm"
              testID="btn-confirm-reschedule"
              {...({ 'data-testid': 'btn-confirm-reschedule' } as Record<string, unknown>)}
              accessibilityLabel="Save Reschedule"
              onPress={handleSubmit}
              loading={loading}
              disabled={loading || isScheduleInvalid}
            />
          </View>
        }
      >
        {/* Current Appointment Snapshot */}
        {currentScheduledInfo ? (
          <View style={styles.currentSnapshot}>
            <View style={styles.snapshotRow}>
              <Icon name="clock" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Currently scheduled:{' '}
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  {formatHumanDateTime(currentScheduledInfo.dateStr, currentScheduledInfo.formattedTime)}
                </ThemedText>
              </ThemedText>
            </View>
            {appointment.doctorName ? (
              <View style={styles.snapshotRow}>
                <Icon name="physician" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  Physician:{' '}
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {appointment.doctorName}
                  </ThemedText>
                </ThemedText>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Conflict Alert Banner */}
        {activeConflict ? (
          <View
            data-testid="conflict-alert"
            testID="conflict-alert"
            role="alert"
            style={styles.conflictAlert}
          >
            <Icon
              name="alertCircle"
              size={theme.sizes.iconSm}
              color={theme.colors.emergency}
            />
            <ThemedText
              variant="small"
              color={theme.colors.emergencyText}
              style={styles.conflictText}
            >
              {activeConflict}
            </ThemedText>
          </View>
        ) : null}

        {/* Doctor Selection Chips (if doctors available) */}
        {doctorsList.length > 0 ? (
          <View style={styles.fieldGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Attending Physician
            </ThemedText>
            <View style={styles.doctorChipsContainer}>
              <Chip
                label="Unassigned / Any"
                icon="staff"
                size="sm"
                active={selectedDoctorId === null}
                onPress={() => setSelectedDoctorId(null)}
              />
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
                    onPress={() => setSelectedDoctorId(d.id)}
                  />
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Date & Time Picker Grid */}
        <View style={[styles.dateTimeGrid, isCompact && styles.dateTimeGridCompact]}>
          <View style={styles.dateTimeCol}>
            <ValidatedDateInput
              label="New Date"
              value={newDate}
              onChangeText={(val) => {
                setNewDate(val);
                if (serverTimeError) setServerTimeError(null);
                if (internalConflictError) setInternalConflictError(null);
              }}
              placeholder="YYYY-MM-DD"
              boundaryMode="futureOrToday"
              testID="reschedule-date-container"
              inputTestID="reschedule-date-input"
            />
          </View>
          <View style={styles.dateTimeCol}>
            <TimeInput
              label="New Time"
              value={newTime}
              onChangeText={(val) => {
                setNewTime(val);
                if (serverTimeError) setServerTimeError(null);
                if (internalConflictError) setInternalConflictError(null);
              }}
              error={timeError}
              placeholder="HH:MM"
              testID="reschedule-time-container"
              inputTestID="reschedule-time-input"
            />
          </View>
        </View>

        {/* Doctor Schedule Time Slots */}
        {selectedDoctorId ? (
          <View style={styles.slotPickerSection}>
            <SlotPicker
              doctorId={selectedDoctorId}
              date={newDate}
              selectedSlot={newTime}
              headerTitle={`Doctor Schedule Time Slots (${selectedDoctorName})`}
              onSelectSlot={(slot) => {
                const parts = slot.startTime.split(':');
                const hhmm = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : slot.startTime;
                setNewTime(hhmm);
                if (serverTimeError) setServerTimeError(null);
                if (internalConflictError) setInternalConflictError(null);
              }}
            />
          </View>
        ) : (
          <View style={styles.noDoctorNotice}>
            <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.noticeText}>
              Select an attending physician above to view their available schedule slots, or set a custom time directly.
            </ThemedText>
          </View>
        )}

        {/* Reason Input with quick presets */}
        <View style={styles.fieldGroup}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            Reason for Rescheduling
          </ThemedText>
          <View style={styles.presetChipsRow}>
            {RESCHEDULE_REASON_PRESETS.map((preset) => (
              <Chip
                key={preset}
                label={preset}
                size="sm"
                active={reason === preset}
                onPress={() => setReason(preset)}
              />
            ))}
          </View>
          <Input
            testID="reschedule-reason-input"
            {...({ 'data-testid': 'reschedule-reason-input' } as Record<string, unknown>)}
            value={reason}
            onChangeText={setReason}
            placeholder="Patient request, doctor conflict, emergency..."
            multiline
            numberOfLines={3}
          />
        </View>
      </CustomModal>

      {/* Discard Confirmation Alert Dialog */}
      {showDiscardConfirm ? (
        <CustomModal
          visible={showDiscardConfirm}
          onClose={() => setShowDiscardConfirm(false)}
          title="Discard Changes?"
          maxWidth={440}
          testID="discard-reschedule-confirm-modal"
          footer={
            <View style={styles.footerActions}>
              <Button
                title="Keep Editing"
                variant="ghost"
                testID="btn-abort-discard-reschedule"
                onPress={() => setShowDiscardConfirm(false)}
              />
              <Button
                title="Discard & Close"
                variant="danger"
                testID="btn-confirm-discard-reschedule"
                onPress={() => {
                  setShowDiscardConfirm(false);
                  onClose();
                }}
              />
            </View>
          }
        >
          <View style={styles.confirmBody}>
            <ThemedText variant="body" color={theme.colors.text}>
              You have unsaved changes to this appointment reschedule. Are you sure you want to discard your changes and close?
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textMuted}>
              Any changes made to the new appointment date, time, and reason will not be saved.
            </ThemedText>
          </View>
        </CustomModal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  currentSnapshot: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  snapshotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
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
  conflictText: {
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
  slotPickerSection: {
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  noDoctorNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  noticeText: {
    flex: 1,
  },
  presetChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  footerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  confirmBody: {
    gap: theme.spacing.sm,
  },
});

export default AppointmentRescheduleModal;
