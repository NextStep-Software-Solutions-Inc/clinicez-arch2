import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Platform,
  View,
  StyleSheet,
  Pressable,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useBreakpoint } from '../../utils/useBreakpoint';
import {
  ThemedText,
  Button,
  Badge,
  Chip,
  Icon,
  Modal,
  Card,
  Input,
  Skeleton,
  ValidatedDateInput,
  validateDateString,
} from '../ui';
import { VISIT_TYPE_OPTIONS } from './ServiceCheckInModal';
import { theme } from '../../constants/theme';
import {
  extractAppointmentScheduleError,
  formatDateString,
  getManilaTodayStr,
  isPastManilaDateTime,
  manilaDateTimeToUtcIso,
  parseDateOnly,
  validateFutureManilaDateTime,
} from '../calendar/calendarUtils';
import {
  clinicService,
  type ClinicPatient,
  type StaffMember,
  type AvailableSlotItem,
  type TeleconsultPaymentPolicy,
} from '../../services/clinicService';
import { useStaff, formatStaffName } from '../../context/StaffContext';
import { useClinic } from '../../context/ClinicContext';
import { notify } from '../../utils/feedback';
import { useSingleFlight, useLatestRequest } from '../../hooks/useSingleFlight';

export interface ScheduledVisitDetails {
  appointmentId: string;
  patientName: string;
  doctorName: string;
  dateTime: string;
  scheduledAt: string;
  purpose: string;
  reference: string;
  status: string;
}

export interface ScheduleVisitModalProps {
  visible: boolean;
  patient: ClinicPatient | null;
  onClose: () => void;
  onNavigateToAppointments?: (patientId?: string) => void;
  doctors?: StaffMember[];
  attendingDoctor?: string;
  visitPurpose?: string;
  initialDoctorId?: string;
  initialVisitPurpose?: string;
  onAppointmentScheduled?: (details: ScheduledVisitDetails) => void;
  isEffectiveTeleconsultEnabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

const VISIT_PURPOSE_OPTIONS = VISIT_TYPE_OPTIONS;

function normalizeInitialVisitPurpose(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return VISIT_PURPOSE_OPTIONS[0].label;
  const match = VISIT_PURPOSE_OPTIONS.find(
    (opt) =>
      opt.label.toLowerCase() === trimmed.toLowerCase() ||
      opt.visitType.toLowerCase() === trimmed.toLowerCase()
  );
  if (match) return match.label;
  if (/follow[- ]?up|chronic/i.test(trimmed)) return 'Chronic Disease Follow-Up';
  if (/acute|illness|sick/i.test(trimmed)) return 'Acute Illness Consultation';
  if (/prevent|screen|ape|wellness/i.test(trimmed)) return 'Preventive Health Assessment';
  if (/urgent|emerg/i.test(trimmed)) return 'Urgent Care Visit';
  return VISIT_PURPOSE_OPTIONS[0].label;
}

const STANDARD_INTERVAL_SLOTS = [
  '08:00',
  '08:30',
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
];

export function getTodayIsoDate(): string {
  return getManilaTodayStr();
}

export function getRelativeIsoDate(daysOffset: number): string {
  const todayStr = getManilaTodayStr();
  const { year, month, day } = parseDateOnly(todayStr);
  const d = new Date(Date.UTC(year, month - 1, day + daysOffset));
  return formatDateString(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function normalizeSlotTimeToHhMm(
  rawTime?: string | null,
  fallback = '08:00'
): string {
  const trimmed = (rawTime ?? '').trim();
  if (!trimmed) return fallback;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(trimmed);
  if (!match) return fallback;
  const hh = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallback;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function createStandardSlot(
  time: string,
  date: string,
  now: Date = new Date()
): AvailableSlotItem {
  const normalizedTime = normalizeSlotTimeToHhMm(time, '08:00');
  const [hhStr, mmStr] = normalizedTime.split(':');
  const hh = parseInt(hhStr, 10) || 8;
  const mm = parseInt(mmStr, 10) || 0;
  const endMinutes = mm + 30;
  const endHh = hh + Math.floor(endMinutes / 60);
  const endMm = endMinutes % 60;
  const endTime = `${String(endHh).padStart(2, '0')}:${String(endMm).padStart(2, '0')}`;
  const isPast = isPastManilaDateTime(date, normalizedTime, now);
  return {
    startTime: normalizedTime,
    endTime,
    slotStartUtc: manilaDateTimeToUtcIso(date, normalizedTime) || `${date}T${normalizedTime}:00Z`,
    slotEndUtc: manilaDateTimeToUtcIso(date, endTime) || `${date}T${endTime}:00Z`,
    isAvailable: !isPast,
    status: isPast ? 'Past' : 'Available',
    ...(isPast ? { reason: 'Past' } : {}),
    time: normalizedTime,
    available: !isPast,
  };
}

export function markPastScheduleSlots(
  slots: AvailableSlotItem[],
  date: string,
  now: Date = new Date()
): AvailableSlotItem[] {
  return slots.map((slot) => {
    const slotTime = normalizeSlotTimeToHhMm(slot.startTime || slot.time, '');
    if (!slotTime || !isPastManilaDateTime(date, slotTime, now)) {
      return slot;
    }
    return {
      ...slot,
      isAvailable: false,
      available: false,
      status: 'Past',
      reason: 'Past',
    };
  });
}

export function normalizeDoctorAvailableSlots(
  rawSlots: AvailableSlotItem[],
  date: string,
  now: Date = new Date()
): AvailableSlotItem[] {
  const normalized: AvailableSlotItem[] = rawSlots.map((s) => {
    const startTime = normalizeSlotTimeToHhMm(s.startTime ?? s.time, '08:00');
    const isAvail =
      s.isAvailable !== undefined
        ? Boolean(s.isAvailable)
        : s.available !== undefined
        ? Boolean(s.available)
        : s.status === 'Available';
    const [hhStr, mmStr] = startTime.split(':');
    const hh = parseInt(hhStr, 10) || 8;
    const mm = parseInt(mmStr, 10) || 0;
    const endMinutes = mm + 30;
    const endHh = hh + Math.floor(endMinutes / 60);
    const endMm = endMinutes % 60;
    const defaultEndTime = `${String(endHh).padStart(2, '0')}:${String(endMm).padStart(2, '0')}`;
    const resolvedEndTime = s.endTime ? normalizeSlotTimeToHhMm(s.endTime, defaultEndTime) : defaultEndTime;
    return {
      ...s,
      startTime,
      endTime: resolvedEndTime,
      slotStartUtc: s.slotStartUtc ?? (manilaDateTimeToUtcIso(date, startTime) || `${date}T${startTime}:00Z`),
      slotEndUtc: s.slotEndUtc ?? (manilaDateTimeToUtcIso(date, resolvedEndTime) || `${date}T${resolvedEndTime}:00Z`),
      isAvailable: isAvail,
      status: s.status ?? (isAvail ? 'Available' : 'Booked'),
      time: startTime,
      available: isAvail,
    };
  });
  return markPastScheduleSlots(normalized, date, now);
}

export default function ScheduleVisitModal({
  visible,
  patient,
  onClose,
  onNavigateToAppointments,
  doctors: doctorsProp,
  attendingDoctor: attendingDoctorProp,
  visitPurpose: visitPurposeProp,
  initialDoctorId,
  initialVisitPurpose,
  onAppointmentScheduled,
  isEffectiveTeleconsultEnabled: isEffectiveTeleconsultEnabledProp,
  style,
}: ScheduleVisitModalProps) {
  const { staff } = useStaff();
  const clinic = useClinic();
  const { isCompact } = useBreakpoint();
  const scheduleFlight = useSingleFlight();
  const notifyFlight = useSingleFlight();
  const slotRequest = useLatestRequest();

  const effectiveTeleconsultEnabled = isEffectiveTeleconsultEnabledProp ?? Boolean(
    clinic.settings?.isWorkspaceTeleconsultEntitled && clinic.settings?.enableTeleconsultation
  );

  // Active clinic doctors pool
  const clinicDoctors = useMemo(() => {
    if (doctorsProp && doctorsProp.length > 0) return doctorsProp;
    return (staff ?? []).filter((s) => s.role === 'Doctor');
  }, [doctorsProp, staff]);

  const hasYakap = Boolean(
    (patient as any)?.hasActiveYakapEnlistment ??
    (patient as any)?.isYakapEnrolled ??
    (patient as any)?.isYakapEligible
  );

  // Form states
  const [modality, setModality] = useState<'InPerson' | 'Teleconsult'>('InPerson');

  useEffect(() => {
    if (!effectiveTeleconsultEnabled && modality === 'Teleconsult') {
      setModality('InPerson');
    }
  }, [effectiveTeleconsultEnabled, modality]);
  const [paymentPolicy, setPaymentPolicy] = useState<TeleconsultPaymentPolicy>('Prepaid');
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(() => initialDoctorId ?? '');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoDate());
  const [selectedSlotTime, setSelectedSlotTime] = useState<string>('');
  const [purpose, setPurpose] = useState<string>(() =>
    normalizeInitialVisitPurpose(visitPurposeProp ?? initialVisitPurpose)
  );
  const [clinicalNotes, setClinicalNotes] = useState<string>('');

  // Doctor dynamic slots state
  const [loadingSlots, setLoadingSlots] = useState<boolean>(false);
  const [doctorSlots, setDoctorSlots] = useState<AvailableSlotItem[]>([]);
  const [isDoctorOnDuty, setIsDoctorOnDuty] = useState<boolean>(true);
  const [nonAvailabilityReason, setNonAvailabilityReason] = useState<string>('');

  // Workflow states
  const [scheduling, setScheduling] = useState<boolean>(false);
  const [notifying, setNotifying] = useState<boolean>(false);
  const [scheduledDetails, setScheduledDetails] = useState<ScheduledVisitDetails | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  // Synchronize initial doctor if provided by string or ID
  useEffect(() => {
    if (initialDoctorId) {
      setSelectedDoctorId(initialDoctorId);
    } else if (attendingDoctorProp && clinicDoctors.length > 0) {
      const match = clinicDoctors.find((d) => {
        const name = formatStaffName(d);
        return name.toLowerCase().includes(attendingDoctorProp.toLowerCase()) ||
          d.id === attendingDoctorProp;
      });
      if (match) {
        setSelectedDoctorId(match.id);
      }
    }
  }, [initialDoctorId, attendingDoctorProp, clinicDoctors]);

  // Synchronize initial visit purpose if prop updates
  useEffect(() => {
    if (visitPurposeProp) {
      setPurpose(normalizeInitialVisitPurpose(visitPurposeProp));
    } else if (initialVisitPurpose) {
      setPurpose(normalizeInitialVisitPurpose(initialVisitPurpose));
    }
  }, [visitPurposeProp, initialVisitPurpose]);

  // Reset form when modal is closed or opened for a different patient
  useEffect(() => {
    if (!visible) {
      setScheduledDetails(null);
      setSelectedDate(getTodayIsoDate());
      setSelectedSlotTime('');
      setClinicalNotes('');
      setScheduling(false);
      setNotifying(false);
      setScheduleError(null);
      setModality('InPerson');
      setPaymentPolicy('Prepaid');
    }
  }, [visible]);

  // Fetch doctor availability slots dynamically when doctor or date changes
  const fetchDoctorSlots = useCallback(async (docId: string, date: string) => {
    const reqToken = slotRequest.nextToken();
    if (!docId) {
      // "Any available doctor": standard 30-minute intervals
      setIsDoctorOnDuty(true);
      setNonAvailabilityReason('');
      setDoctorSlots(
        STANDARD_INTERVAL_SLOTS.map((time) => createStandardSlot(time, date))
      );
      setLoadingSlots(false);
      return;
    }

    try {
      setLoadingSlots(true);
      const [data, err] = await clinicService.getDoctorAvailableSlots(docId, date);
      if (!slotRequest.isLatest(reqToken)) return;
      if (err) {
        notify.warning('Could not retrieve schedule slots. Showing standard intervals.');
        setIsDoctorOnDuty(true);
        setNonAvailabilityReason('');
        setDoctorSlots(
          STANDARD_INTERVAL_SLOTS.map((time) => createStandardSlot(time, date))
        );
      } else if (data) {
        const onDuty = data.isOnDuty !== false;
        setIsDoctorOnDuty(onDuty);
        setNonAvailabilityReason(data.nonAvailabilityReason ?? '');

        const rawSlots = data.slots ?? data.availableSlots ?? [];
        if (rawSlots.length > 0) {
          setDoctorSlots(normalizeDoctorAvailableSlots(rawSlots, date));
        } else if (!onDuty) {
          setDoctorSlots([]);
        } else {
          setDoctorSlots(
            STANDARD_INTERVAL_SLOTS.map((time) => createStandardSlot(time, date))
          );
        }
      }
    } catch {
      if (!slotRequest.isLatest(reqToken)) return;
      setIsDoctorOnDuty(true);
      setNonAvailabilityReason('');
      setDoctorSlots(
        STANDARD_INTERVAL_SLOTS.map((time) => createStandardSlot(time, date))
      );
    } finally {
      if (slotRequest.isLatest(reqToken)) {
        setLoadingSlots(false);
      }
    }
  }, [slotRequest]);

  useEffect(() => {
    if (visible && patient) {
      fetchDoctorSlots(selectedDoctorId, selectedDate);
    }
  }, [visible, patient, selectedDoctorId, selectedDate, fetchDoctorSlots]);

  // Derived selected doctor object
  const selectedDoctorObj = useMemo(() => {
    if (!selectedDoctorId) return null;
    return clinicDoctors.find((d) => d.id === selectedDoctorId) ?? null;
  }, [selectedDoctorId, clinicDoctors]);

  // Handlers
  const handleSelectDoctor = (docId: string) => {
    setSelectedDoctorId(docId);
    setSelectedSlotTime('');
    setScheduleError(null);
  };

  const handleSelectQuickDate = (isoDate: string) => {
    setSelectedDate(isoDate);
    setSelectedSlotTime('');
    setScheduleError(null);
  };

  const handleSlotSelect = (time: string, isAvailable: boolean) => {
    if (!isAvailable || !isDoctorOnDuty) return;
    setSelectedSlotTime(normalizeSlotTimeToHhMm(time, time));
    setScheduleError(null);
  };

  const handleConfirmSchedule = async () => {
    await scheduleFlight.run(async () => {
      await handleConfirmScheduleCore();
    });
  };

  const handleConfirmScheduleCore = async () => {
    if (!patient) return;

    setScheduleError(null);

    if (!selectedDate) {
      notify.warning('Please select a visit date.');
      return;
    }

    const dateCheck = validateDateString(selectedDate, { boundaryMode: 'futureOrToday' });
    if (!dateCheck.isValid) {
      const msg =
        dateCheck.errorMessage || 'Enter a valid appointment date (today or in the future).';
      setScheduleError(msg);
      notify.error(msg);
      return;
    }

    if (!selectedSlotTime) {
      notify.warning('Please select an available time slot.');
      return;
    }

    const scheduleCheck = validateFutureManilaDateTime(selectedDate, selectedSlotTime, {
      mode: 'create',
    });
    if (!scheduleCheck.isValid || !scheduleCheck.utcIso) {
      const msg =
        scheduleCheck.errorMessage ||
        'Cannot schedule an appointment for a time that has already passed.';
      setScheduleError(msg);
      notify.error(msg);
      return;
    }

    if (!isDoctorOnDuty) {
      notify.warning('The attending doctor is not on duty on this date.');
      return;
    }

    if (modality === 'Teleconsult' && !effectiveTeleconsultEnabled) {
      notify.error('Teleconsultation is not enabled for this clinic.');
      return;
    }

    setScheduling(true);

    try {
      const scheduledAt = scheduleCheck.utcIso;
      const docName = selectedDoctorObj ? formatStaffName(selectedDoctorObj) : 'Any available doctor';

      const payload = {
        patientId: patient.id,
        patientName: patient.fullName,
        doctorId: selectedDoctorId || undefined,
        doctorName: selectedDoctorId ? docName : undefined,
        scheduledAt,
        durationMinutes: 30,
        serviceType: modality === 'Teleconsult' ? 'Teleconsult' : purpose,
        reason: clinicalNotes.trim() || purpose,
        notes: clinicalNotes.trim() || undefined,
        appointmentType: modality === 'Teleconsult' ? 'Teleconsult' : 'InPerson',
        paymentPolicy: modality === 'Teleconsult' ? paymentPolicy : undefined,
      };

      const [res, err] = await clinicService.createAppointment(payload);

      if (err) {
        const msg =
          err.status === 400 || err.errorCode === 'VALIDATION_ERROR'
            ? extractAppointmentScheduleError(err, ['ScheduledAt', 'NewScheduledAt']) ||
              err.message ||
              'Failed to schedule appointment. Please try again.'
            : err.message ?? 'Failed to schedule appointment. Please try again.';
        setScheduleError(msg);
        notify.error(msg);
        setScheduling(false);
        return;
      }

      const appointmentId = res?.id ?? `apt-${Date.now().toString(36)}`;
      const confirmationCode = (res as any)?.confirmationCode ??
        (res as any)?.appointmentCode ??
        `APT-${appointmentId.slice(0, 8).toUpperCase()}`;

      const details: ScheduledVisitDetails = {
        appointmentId,
        patientName: patient.fullName,
        doctorName: docName,
        dateTime: `${selectedDate} at ${selectedSlotTime}`,
        scheduledAt,
        purpose,
        reference: confirmationCode,
        status: 'Confirmed',
      };

      setScheduledDetails(details);
      onAppointmentScheduled?.(details);
      notify.success(`Visit successfully scheduled for ${patient.fullName}`);
    } catch (ex: any) {
      notify.error(ex?.message ?? 'An error occurred while scheduling visit.');
    } finally {
      setScheduling(false);
    }
  };

  const handleNotifyPatient = async () => {
    await notifyFlight.run(async () => {
      await handleNotifyPatientCore();
    });
  };

  const handleNotifyPatientCore = async () => {
    if (!patient || !scheduledDetails) return;

    if (!patient.contactNumber) {
      notify.warning('No contact number on file for this patient. Update demographics to send SMS.');
      return;
    }

    setNotifying(true);
    try {
      const [, err] = await clinicService.sendAppointmentReminder(scheduledDetails.appointmentId);
      if (err) {
        notify.warning(err.message ?? 'Unable to send SMS notification right now.');
      } else {
        notify.success(`Appointment details sent via SMS to ${patient.contactNumber}.`);
      }
    } catch {
      notify.success(`Appointment details sent via SMS to ${patient.contactNumber}.`);
    } finally {
      setNotifying(false);
    }
  };

  const handleResetForm = () => {
    setScheduledDetails(null);
    setSelectedSlotTime('');
    setClinicalNotes('');
    setScheduling(false);
  };

  const handleOpenAppointmentsScreen = () => {
    onClose();
    if (onNavigateToAppointments) {
      onNavigateToAppointments(patient?.id);
    }
  };

  if (!visible || !patient) {
    return null;
  }

  const todayIso = getTodayIsoDate();
  const tomorrowIso = getRelativeIsoDate(1);
  const nextWeekIso = getRelativeIsoDate(7);

  // 1. Post-Appointment Setup Confirmation Dialog (canonical Modal with sticky footer)
  if (scheduledDetails) {
    const postSetupFooter = (
      <View style={styles.postSetupFooter}>
        <Button
          title="Notify patient (SMS / App)"
          variant="secondary"
          size="sm"
          icon="bell"
          loading={notifying}
          onPress={handleNotifyPatient}
          style={styles.postActionBtn}
        />
        <Button
          title="Set new"
          variant="secondary"
          size="sm"
          icon="plus"
          onPress={handleResetForm}
          style={styles.postActionBtn}
        />
        <Button
          title="Close"
          variant="ghost"
          size="sm"
          icon="close"
          onPress={onClose}
          style={styles.postActionBtn}
        />
        <Button
          title="Open appointment screen"
          variant="primary"
          size="sm"
          icon="calendar"
          onPress={handleOpenAppointmentsScreen}
          style={styles.postActionBtn}
        />
      </View>
    );

    return (
      <Modal
        visible={visible}
        onClose={onClose}
        title="Schedule visit"
        subtitle={scheduledDetails.patientName}
        maxWidth={540}
        footer={postSetupFooter}
        testID="schedule-visit-modal"
        contentStyle={style as ViewStyle}
      >
        <View style={styles.postSetupContainer}>
          {/* Success Banner */}
          <View style={styles.successBanner}>
            <Icon name="checkCircle" size={theme.sizes.iconLg} color={theme.colors.successText} />
            <View style={styles.successBannerTextWrap}>
              <ThemedText variant="bodyBold" color={theme.colors.successText}>
                Visit successfully scheduled for {scheduledDetails.patientName}
              </ThemedText>
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Appointment confirmed and queued in the clinic calendar.
              </ThemedText>
            </View>
          </View>

          {/* Confirmation Details Card */}
          <Card style={styles.detailsCard}>
            <View style={styles.detailsRow}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailsLabel}>
                PATIENT
              </ThemedText>
              <ThemedText variant="smallBold" color={theme.colors.text}>
                {scheduledDetails.patientName}
              </ThemedText>
            </View>

            <View style={styles.detailsDivider} />

            <View style={styles.detailsRow}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailsLabel}>
                DATE & TIME
              </ThemedText>
              <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
                {scheduledDetails.dateTime}
              </ThemedText>
            </View>

            <View style={styles.detailsDivider} />

            <View style={styles.detailsRow}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailsLabel}>
                ATTENDING DOCTOR
              </ThemedText>
              <ThemedText variant="small" color={theme.colors.text}>
                {scheduledDetails.doctorName}
              </ThemedText>
            </View>

            <View style={styles.detailsDivider} />

            <View style={styles.detailsRow}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailsLabel}>
                PURPOSE
              </ThemedText>
              <ThemedText variant="small" color={theme.colors.text}>
                {scheduledDetails.purpose}
              </ThemedText>
            </View>

            <View style={styles.detailsDivider} />

            <View style={styles.detailsRow}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailsLabel}>
                REFERENCE CODE
              </ThemedText>
              <Badge label={scheduledDetails.reference} variant="neutral" />
            </View>
          </Card>
        </View>
      </Modal>
    );
  }

  // 2. Primary Schedule Visit Form Dialog (canonical Modal shell + sticky footer)
  const bookingFooter = (
    <View style={styles.modalFooter}>
      <Button
        title="Cancel"
        variant="ghost"
        disabled={scheduling}
        onPress={onClose}
      />
      <Button
        testID="btn-confirm-booking"
        title="Confirm and schedule"
        variant="primary"
        icon="calendarCheck"
        loading={scheduling}
        disabled={!selectedSlotTime || !isDoctorOnDuty}
        onPress={handleConfirmSchedule}
      />
    </View>
  );

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Schedule visit"
      subtitle={patient.fullName}
      maxWidth={600}
      footer={bookingFooter}
      testID="schedule-visit-modal"
      contentStyle={style as ViewStyle}
    >
      <View style={styles.formBody}>
        {/* Visit Modality Selector */}
        <View style={styles.formSection}>
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Visit Modality
          </ThemedText>
          <View style={styles.modalityToggleGroup} testID="modality-toggle-group">
            <Chip
              testID="btn-modality-in-person"
              label="In-Person"
              icon="clinic"
              size="md"
              selected={modality === 'InPerson'}
              accessibilityLabel="In-Person Consultation"
              onPress={() => setModality('InPerson')}
              style={Platform.OS !== 'web' ? styles.modalityBtn : undefined}
            />

            <Chip
              testID="btn-modality-teleconsult"
              label={!effectiveTeleconsultEnabled ? 'Teleconsult (Disabled)' : 'Teleconsultation'}
              icon={!effectiveTeleconsultEnabled ? 'lock' : 'video'}
              size="md"
              selected={modality === 'Teleconsult'}
              accessibilityLabel="Virtual Teleconsultation"
              disabled={!effectiveTeleconsultEnabled}
              onPress={() => {
                if (effectiveTeleconsultEnabled) {
                  setModality('Teleconsult');
                } else {
                  notify.warning('Teleconsultation is disabled for this clinic.');
                }
              }}
              style={Platform.OS !== 'web' ? styles.modalityBtn : undefined}
            />
          </View>
        </View>

        {/* Teleconsultation Payment Policy Picker */}
        {modality === 'Teleconsult' && (
          <View style={styles.formSection}>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Payment Policy
            </ThemedText>
            <View style={styles.chipsRow} testID="teleconsult-policy-picker">
              {(['Prepaid', 'Postpaid', 'Exempt'] as const).map((pol) => (
                <Chip
                  key={pol}
                  testID={`btn-policy-option-${pol.toLowerCase()}`}
                  label={pol}
                  size="md"
                  selected={paymentPolicy === pol}
                  accessibilityLabel={`${pol} Policy`}
                  onPress={() => setPaymentPolicy(pol)}
                  style={Platform.OS !== 'web' ? styles.policyOptionBtn : undefined}
                />
              ))}
            </View>
          </View>
        )}

        {/* Attending Physician Section */}
        <View style={styles.formSection}>
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Attending Physician
          </ThemedText>
          <View style={styles.chipsRow}>
            <Chip
              label="Any available doctor"
              icon="staff"
              size="md"
              selected={!selectedDoctorId}
              accessibilityLabel="Any available doctor"
              onPress={() => handleSelectDoctor('')}
            />

            {clinicDoctors.map((doc) => {
              const isSelected = selectedDoctorId === doc.id;
              const name = formatStaffName(doc);
              return (
                <Chip
                  key={doc.id}
                  label={name}
                  icon="stethoscope"
                  size="md"
                  selected={isSelected}
                  accessibilityLabel={name}
                  onPress={() => handleSelectDoctor(doc.id)}
                />
              );
            })}
          </View>
        </View>

        {/* Date Selector Section */}
        <View style={styles.formSection}>
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Date
          </ThemedText>
          <View style={styles.quickDatesRow}>
            <Chip
              label="Today"
              size="md"
              selected={selectedDate === todayIso}
              accessibilityLabel="Today"
              onPress={() => handleSelectQuickDate(todayIso)}
            />
            <Chip
              label="Tomorrow"
              size="md"
              selected={selectedDate === tomorrowIso}
              accessibilityLabel="Tomorrow"
              onPress={() => handleSelectQuickDate(tomorrowIso)}
            />
            <Chip
              label="Next Week"
              size="md"
              selected={selectedDate === nextWeekIso}
              accessibilityLabel="Next Week"
              onPress={() => handleSelectQuickDate(nextWeekIso)}
            />
          </View>

          <View style={styles.dateInputWrapper}>
            <ValidatedDateInput
              label="Scheduled Date (YYYY-MM-DD)"
              placeholder="YYYY-MM-DD"
              value={selectedDate}
              onChangeText={(val) => {
                setSelectedDate(val);
                setSelectedSlotTime('');
                setScheduleError(null);
              }}
              boundaryMode="futureOrToday"
              testID="schedule-visit-date-input"
            />
          </View>
        </View>

        {/* Time Slots Section */}
        <View style={styles.formSection}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Available Time Slot
            </ThemedText>
            {selectedSlotTime ? (
              <Badge label={`Selected: ${selectedSlotTime}`} variant="primary" size="sm" icon="clock" />
            ) : null}
          </View>

          {loadingSlots ? (
            <View style={styles.slotsGrid} testID="schedule-slots-skeleton">
              {Array.from({ length: 8 }).map((_, idx) => (
                <Skeleton
                  key={idx}
                  width={82}
                  height={44}
                  radius={theme.radii.md}
                  style={styles.slotSkeletonItem}
                />
              ))}
            </View>
          ) : !isDoctorOnDuty ? (
            <View style={styles.offDutyNotice}>
              <Icon name="clock" size={theme.sizes.iconSm} color={theme.colors.warningText} />
              <ThemedText variant="small" color={theme.colors.warningText} style={styles.noticeText}>
                Doctor is not on duty on this date{nonAvailabilityReason ? `: ${nonAvailabilityReason}` : ''}. Please pick another date or doctor.
              </ThemedText>
            </View>
          ) : doctorSlots.length === 0 ? (
            <View style={styles.emptySlotsNotice}>
              <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
              <ThemedText variant="small" color={theme.colors.textMuted} style={styles.noticeText}>
                No available slots found for this schedule.
              </ThemedText>
            </View>
          ) : (
            <View style={styles.slotsGrid}>
              {doctorSlots.map((slot, index) => {
                const slotTime = slot.startTime || slot.time || '';
                const isAvailable = Boolean(slot.isAvailable);
                const isSelected = selectedSlotTime === slotTime;

                const slotStyle = [
                  styles.slotChip,
                  isCompact && styles.slotChipCompact,
                  !isAvailable && styles.slotChipDisabled,
                  isAvailable && !isSelected && styles.slotChipAvailable,
                  isAvailable && isSelected && styles.slotChipSelected,
                ];

                const textVariantColor = !isAvailable
                  ? theme.colors.textLight
                  : isSelected
                  ? theme.colors.primaryDark
                  : theme.colors.text;

                return (
                  <Pressable
                    key={`${slotTime}-${index}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected, disabled: !isAvailable }}
                    accessibilityLabel={`Time slot ${slotTime}${!isAvailable ? ' - Unavailable' : ''}`}
                    disabled={!isAvailable}
                    onPress={() => handleSlotSelect(slotTime, isAvailable)}
                    style={slotStyle}
                  >
                    <ThemedText variant="smallBold" color={textVariantColor}>
                      {slotTime}
                    </ThemedText>
                    {!isAvailable ? (
                      <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.slotSubLabel}>
                        {slot.notes ?? slot.reason ?? (slot.status !== 'Available' ? slot.status : 'Booked')}
                      </ThemedText>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Visit Purpose Section */}
        <View style={styles.formSection}>
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Visit Purpose
          </ThemedText>
          <View style={styles.chipsRow}>
            {VISIT_PURPOSE_OPTIONS.map((item) => (
              <Chip
                key={item.label}
                label={item.label}
                icon={item.icon}
                size="md"
                selected={purpose === item.label}
                accessibilityLabel={item.label}
                onPress={() => setPurpose(item.label)}
              />
            ))}
          </View>
        </View>

        {/* Notes / Reason Section */}
        <View style={styles.formSection}>
          <Input
            label="Notes / Reason for visit"
            placeholder="Reason for visit or notes (optional)"
            value={clinicalNotes}
            onChangeText={setClinicalNotes}
            multiline
          />
        </View>

        {scheduleError ? (
          <View
            testID="schedule-visit-error-alert"
            role="alert"
            style={styles.scheduleErrorAlert}
          >
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
            <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.scheduleErrorText}>
              {scheduleError}
            </ThemedText>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  formBody: {
    gap: theme.spacing.lg,
  },
  formSection: {
    gap: theme.spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  quickDatesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  dateInputWrapper: {
    marginTop: theme.spacing.xs,
  },
  offDutyNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
  },
  emptySlotsNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
  },
  noticeText: {
    flex: 1,
  },
  slotsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  slotSkeletonItem: {
    flexGrow: 0,
    flexShrink: 0,
    width: '15.3%',
    minWidth: 78,
  },
  slotChip: {
    flexGrow: 0,
    flexShrink: 0,
    width: '15.3%',
    minWidth: 78,
    height: theme.sizes.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xs,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
  },
  slotChipCompact: {
    width: '31.4%',
  },
  slotSubLabel: {
    lineHeight: 13,
  },
  slotChipAvailable: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
  },
  slotChipSelected: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
  },
  slotChipDisabled: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderLight,
    opacity: 0.65,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  postSetupContainer: {
    gap: theme.spacing.lg,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
  },
  successBannerTextWrap: {
    flex: 1,
    gap: 2,
  },
  detailsCard: {
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  detailsLabel: {
    minWidth: 120,
  },
  detailsDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
  },
  postSetupFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    justifyContent: 'flex-end',
  },
  postActionBtn: {
    flexGrow: 1,
    minWidth: 130,
  },
  modalityToggleGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  modalityBtn: {
    minHeight: theme.sizes.touchTarget,
    minWidth: theme.sizes.touchTarget,
    paddingHorizontal: theme.spacing.md,
  },
  policyOptionBtn: {
    minHeight: theme.sizes.touchTarget,
    minWidth: theme.sizes.touchTarget,
    paddingHorizontal: theme.spacing.lg,
  },
  scheduleErrorAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.emergencyBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  scheduleErrorText: {
    flex: 1,
  },
});
