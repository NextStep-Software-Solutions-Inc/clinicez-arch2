import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Pressable,
  StyleSheet,
  ScrollView,
  RefreshControl,
} from 'react-native';
import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { notify } from '@utils/feedback';
import {
  ThemedText,
  Badge,
  Button,
  Chip,
  Input,
  Card,
  Icon,
  Modal,
  EmptyState,
  ErrorState,
  SkeletonList,
  ValidatedDateInput,
  validateDateString,
  TimeInput,
  validateTimeString,
  ServiceSelect,
} from '@ui';
import type { BadgeVariant } from '@ui';
import { ResponsiveLayout } from '@layout';
import { TourTarget } from '@clinicez/guided-tour';
import { theme } from '@constants/theme';
import { motionDurations, motionEasings, webTransition } from '../../constants/motion';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { normalizeTeleconsultPaymentPolicy } from '../../utils/teleconsultPolicy';
import { useClinic } from '../../context/ClinicContext';
import { useClinicComms } from '../../context/ClinicCommsContext';
import PatientSearchResultRow, {
  parseConfiguredSearchFields,
} from '../../components/patient/PatientSearchResultRow';
import { useStaff, formatStaffName } from '../../context/StaffContext';
import QueueRoutingSelector from '../../components/queue/QueueRoutingSelector';
import { isSeniorOrPwdEligible, resolveTicketPrefix, type VisitType } from '../../components/patient/ServiceCheckInModal';
import {
  clinicService,
  AppointmentItem,
  AppointmentStatus,
  ClinicPatient,
  ClinicCustomFieldDefinition,
  GetAppointmentsOptions,
  type TeleconsultPaymentPolicy,
  formatClinicDate,
  formatClinicTime,
} from '../../services/clinicService';
import { SlotPicker } from '../../components/roster/SlotPicker';
import { DoctorRosterCalendarModal } from '../../components/roster/DoctorRosterCalendarModal';
import { DoctorChipAvatar, DOCTOR_AVATAR_CHIP_STYLE } from '../../components/calendar/DoctorChipAvatar';
import QueueConflictModal from '../../components/queue/QueueConflictModal';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import {
  CalendarHeader,
  CalendarSkeleton,
  MonthView,
  WeekView,
  DayView,
  AgendaView,
  AppointmentInspectionModal,
  AppointmentRescheduleModal,
  AppointmentAssignConfirmModal,
  getManilaTodayStr,
  getManilaTimeParts,
  getAppointmentLocalDateTime,
  isAppointmentOverdue,
  isAppointmentScheduledInPast,
  toDateString,
  parseDateOnly,
  getAgendaFetchWindow,
  stepCalendarDate,
  validateFutureManilaDateTime,
  extractAppointmentScheduleError,
  type CalendarViewMode,
  type ExtendedAppointmentItem,
  type DoctorShiftOverlay,
} from '../../components/calendar';

export type AppointmentsRouteParams = {
  patientId?: string;
  patientName?: string;
  patientCode?: string;
  date?: string;
  view?: CalendarViewMode;
  tab?: string;
  status?: string;
  appointmentId?: string;
  doctorId?: string;
};

export type AppointmentsScreenProps = StaticScreenProps<AppointmentsRouteParams | undefined>;

export function buildPreselectedPatientFromRoute(
  params?: AppointmentsRouteParams | null
): ClinicPatient | null {
  const id = params?.patientId?.trim();
  const fullName = params?.patientName?.trim();
  if (!id || !fullName) return null;
  return {
    id,
    tenantId: '',
    clinicId: '',
    patientCode: params?.patientCode?.trim() ?? '',
    firstName: '',
    lastName: '',
    fullName,
    dateOfBirth: '',
    age: 0,
    sex: '',
    contactNumber: '',
    verificationStatus: 'Verified',
    createdAt: '',
  };
}

export function formatTime(isoString?: string): string {
  if (!isoString) return '--';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '--';
  return formatClinicTime(d, { fallback: '--' });
}

export function formatDay(isoString?: string): string {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  return formatClinicDate(d, { fallback: '' });
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function buildAppointmentsFetchOptions(params: {
  viewMode: CalendarViewMode;
  currentDate: string;
  calendarDoctorId?: string;
  statusFilter?: string;
}): GetAppointmentsOptions {
  const { viewMode, currentDate, calendarDoctorId, statusFilter } = params;
  const options: GetAppointmentsOptions = {};

  if (calendarDoctorId && calendarDoctorId !== 'ALL') {
    options.doctorId = calendarDoctorId;
  }

  const { year, month, day } = parseDateOnly(currentDate);

  if (viewMode === 'month') {
    const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
    const firstDayOfWeek = firstOfMonth.getUTCDay(); // 0 = Sun
    const gridStart = new Date(Date.UTC(year, month - 1, 1 - firstDayOfWeek));
    const gridEnd = new Date(gridStart.getTime() + 41 * 86400000);
    options.startDate = `${gridStart.getUTCFullYear()}-${pad(gridStart.getUTCMonth() + 1)}-${pad(gridStart.getUTCDate())}`;
    options.endDate = `${gridEnd.getUTCFullYear()}-${pad(gridEnd.getUTCMonth() + 1)}-${pad(gridEnd.getUTCDate())}`;
  } else if (viewMode === 'week') {
    const current = new Date(year, month - 1, day, 12, 0, 0);
    const dayOfWeek = current.getDay();
    const startOfWeek = new Date(current.getTime() - dayOfWeek * 86400000);
    const endOfWeek = new Date(startOfWeek.getTime() + 6 * 86400000);
    options.startDate = toDateString(startOfWeek);
    options.endDate = toDateString(endOfWeek);
  } else if (viewMode === 'day') {
    options.date = currentDate;
  } else if (viewMode === 'agenda') {
    const agendaWindow = getAgendaFetchWindow(currentDate);
    options.startDate = agendaWindow.startDate;
    options.endDate = agendaWindow.endDate;
    if (statusFilter && statusFilter !== 'ALL') {
      options.status = statusFilter as AppointmentStatus;
    }
  }

  return options;
}

/** Two hours from now in Asia/Manila, as editable form values. */
export function defaultSlot(now: Date = new Date()): { date: string; time: string } {
  const d = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const { dateStr, hour } = getManilaTimeParts(d);
  return {
    date: dateStr,
    time: `${pad(hour)}:00`,
  };
}

function getStatusBadge(status: AppointmentStatus): { variant: BadgeVariant; label: string } {
  switch (status) {
    case 'CheckedIn':
      return { variant: 'success', label: 'Checked in' };
    case 'InConsultation':
      return { variant: 'purple', label: 'In consultation' };
    case 'Completed':
      return { variant: 'neutral', label: 'Completed' };
    case 'Pending':
      return { variant: 'warning', label: 'Pending' };
    case 'Cancelled':
      return { variant: 'emergency', label: 'Cancelled' };
    case 'NoShow':
      return { variant: 'neutral', label: 'No Show' };
    case 'Confirmed':
    default:
      return { variant: 'primary', label: 'Confirmed' };
  }
}

export interface AppointmentBookedSuccessViewProps {
  appointment: AppointmentItem;
}

export function AppointmentBookedSuccessView({ appointment }: AppointmentBookedSuccessViewProps) {
  return (
    <View style={styles.successContainer} testID="appointment-booked-success-view">
      <View style={styles.successBanner}>
        <Icon name="checkCircle" size={theme.sizes.iconLg} color={theme.colors.successText} />
        <View style={styles.flexFill}>
          <ThemedText variant="bodyBold" color={theme.colors.successText}>
            Appointment confirmed for {appointment.patientName}
          </ThemedText>
          <ThemedText variant="small" color={theme.colors.successText}>
            The appointment has been added to the clinic schedule.
          </ThemedText>
        </View>
      </View>

      <View style={styles.successSummaryCard}>
        <View style={styles.successSummaryRow}>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Patient
          </ThemedText>
          <ThemedText variant="bodyBold">{appointment.patientName}</ThemedText>
        </View>
        <View style={styles.successSummaryRow}>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Date & Time
          </ThemedText>
          <ThemedText variant="bodyBold" color={theme.colors.primary}>
            {[formatDay(appointment.scheduledAt), formatTime(appointment.scheduledAt)]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
        </View>
        <View style={styles.successSummaryRow}>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Visit modality
          </ThemedText>
          <ThemedText variant="bodyBold">
            {appointment.appointmentType === 'Teleconsult' ||
            appointment.isTeleconsult ||
            /^teleconsult(ation)?$/i.test((appointment.serviceType || '').trim())
              ? `Teleconsultation${appointment.paymentPolicy ? ` (${appointment.paymentPolicy})` : ''}`
              : 'In-Person'}
          </ThemedText>
        </View>
        <View style={styles.successSummaryRow}>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Attending physician
          </ThemedText>
          <ThemedText variant="body">
            {appointment.doctorName || 'Any available provider'}
          </ThemedText>
        </View>
        {appointment.serviceType ? (
          <View style={styles.successSummaryRow}>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Service type
            </ThemedText>
            <ThemedText variant="body">{appointment.serviceType}</ThemedText>
          </View>
        ) : null}
        {appointment.reason ? (
          <View style={styles.successSummaryRow}>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Reason for visit
            </ThemedText>
            <ThemedText variant="body">{appointment.reason}</ThemedText>
          </View>
        ) : null}
      </View>

      <ThemedText variant="small" color={theme.colors.textSecondary}>
        Would you like to schedule a new appointment or close this dialog?
      </ThemedText>
    </View>
  );
}

export default function AppointmentsScreen({ route }: Partial<AppointmentsScreenProps> = {}) {
  const navigation = useNavigation<any>();
  const { isCompact } = useBreakpoint();
  const incomingPatientId = route?.params?.patientId;
  const incomingPatientName = route?.params?.patientName;
  const incomingPatientCode = route?.params?.patientCode;
  const initialPreselected = useMemo(
    () =>
      buildPreselectedPatientFromRoute({
        patientId: incomingPatientId,
        patientName: incomingPatientName,
        patientCode: incomingPatientCode,
      }),
    // Only evaluate initial preselected state on first render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const isCheckingInRef = useRef(false);
  const isBookingRef = useRef(false);
  const [conflictModal, setConflictModal] = useState<{
    visible: boolean;
    error?: any;
    patientName?: string;
  } | null>(null);
  const { staff, reload: reloadStaff } = useStaff();
  const { settings, rooms, refresh: refreshClinic } = useClinic();
  const { lastTeleconsultEndedAt = 0 } = useClinicComms() ?? {};
  const doctors = staff.filter((s) => s.role === 'Doctor');
  const activeDoctors = useMemo(() => staff.filter((s) => s.role === 'Doctor' && s.isActive), [staff]);
  const activeRooms = useMemo(() => (rooms || []).filter((r) => r.isActive), [rooms]);
  const [customFieldDefs, setCustomFieldDefs] = useState<ClinicCustomFieldDefinition[]>([]);

  useEffect(() => {
    clinicService.getCustomFields('ClinicPatient').then(([defs]) => {
      if (defs) setCustomFieldDefs(defs);
    });
  }, []);

  const configuredSearchFields = useMemo(
    () => parseConfiguredSearchFields(settings?.patientSearchDisplayFieldsJson),
    [settings?.patientSearchDisplayFieldsJson]
  );

  const [appointments, setAppointments] = useState<AppointmentItem[]>(
    () => (route?.params as any)?.initialAppointments ?? []
  );
  const [loading, setLoading] = useState(
    () => (route?.params as any)?.initialLoading ?? true
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [checkInAppointment, setCheckInAppointment] = useState<AppointmentItem | null>(null);
  const [checkInDoctorId, setCheckInDoctorId] = useState<string>('');
  const [checkInRoomId, setCheckInRoomId] = useState<string>('');
  const [statusFilter] = usePersistedTab<string>({
    storageKey: 'clinicez_appointments_status_filter',
    allowedValues: [
      'ALL',
      'Pending',
      'Confirmed',
      'CheckedIn',
      'InConsultation',
      'Completed',
      'Cancelled',
      'NoShow',
    ],
    defaultValue: 'ALL',
    routeParam: route?.params?.status,
    queryParam: 'status',
    omitDefaultFromUrl: true,
    navigation,
    pathnameMatcher: (p) => (p || '').includes('appointments'),
  });

  // Calendar View & Navigation State
  const [viewMode, setViewMode] = usePersistedTab<CalendarViewMode>({
    storageKey: 'clinicez_appointments_view_mode',
    allowedValues: ['month', 'week', 'day', 'agenda'],
    defaultValue: 'month',
    routeParam: (route?.params?.view as CalendarViewMode) || null,
    queryParam: 'view',
    queryParamAliases: ['viewMode'],
    navigation,
    pathnameMatcher: (p) => (p || '').includes('appointments'),
  });
  const hasExplicitInitialDateRef = useRef<boolean>(
    Boolean(
      route?.params?.date ||
        (typeof window !== 'undefined' &&
          new URLSearchParams(window.location?.search ?? '').has('date'))
    )
  );
  const [currentDate, setCurrentDate] = usePersistedTab<string>({
    storageKey: 'clinicez_appointments_selected_date',
    defaultValue: getManilaTodayStr(),
    routeParam: route?.params?.date,
    queryParam: 'date',
    navigation,
    pathnameMatcher: (p) => (p || '').includes('appointments'),
  });

  // Prevent stale past-month localStorage dates from trapping sidebar navigation in old months
  useEffect(() => {
    if (hasExplicitInitialDateRef.current) return;
    const todayStr = getManilaTodayStr();
    const isMalformed = !/^\d{4}-\d{2}-\d{2}$/.test(currentDate);
    const isStalePastMonth = !isMalformed && currentDate.slice(0, 7) < todayStr.slice(0, 7);
    if (isMalformed || isStalePastMonth) {
      setCurrentDate(todayStr);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [calendarDoctorId, setCalendarDoctorId] = usePersistedTab<string>({
    storageKey: 'clinicez_appointments_doctor_id',
    defaultValue: 'ALL',
    routeParam: route?.params?.doctorId,
    queryParam: 'doctorId',
    queryParamAliases: ['doctor'],
    omitDefaultFromUrl: true,
    navigation,
    pathnameMatcher: (p) => (p || '').includes('appointments'),
  });
  const [inspectedAppointment, setInspectedAppointment] = useState<ExtendedAppointmentItem | null>(
    () => {
      const apt = (route?.params as any)?.appointment;
      if (apt) return apt;
      const initialApts: AppointmentItem[] = (route?.params as any)?.initialAppointments ?? [];
      const aptId = route?.params?.appointmentId;
      if (aptId) {
        return initialApts.find((a) => a.id === aptId) || null;
      }
      return null;
    }
  );
  const [rescheduleAppointment, setRescheduleAppointment] = useState<ExtendedAppointmentItem | null>(
    () => (route?.params as any)?.rescheduleAppointment || null
  );
  const [assignConfirmAppointment, setAssignConfirmAppointment] = useState<AppointmentItem | null>(null);

  const currentDateObj = useMemo(() => {
    const { year, month, day } = parseDateOnly(currentDate);
    return new Date(year, month - 1, day, 12, 0, 0);
  }, [currentDate]);

  const doctorOverlays: DoctorShiftOverlay[] = useMemo(() => {
    return activeDoctors.map((doc) => {
      const room = doc.assignedRoomIds?.[0]
        ? activeRooms.find((r) => r.id === doc.assignedRoomIds?.[0])
        : activeRooms.find((r) => r.id === (doc as any).assignedRoomId);
      return {
        doctorId: doc.id,
        doctorName: formatStaffName(doc),
        isOnDuty: true,
        shiftStart: '08:00',
        shiftEnd: '17:00',
        breaks: [{ start: '12:00', end: '13:00', description: 'Lunch Break' }],
        roomName: room?.name,
      };
    });
  }, [activeDoctors, activeRooms]);

  // Booking Modal State
  const [bookModalVisible, setBookModalVisible] = useState<boolean>(() => Boolean(initialPreselected));
  const [bookedAppointment, setBookedAppointment] = useState<AppointmentItem | null>(null);
  const [rosterModalVisible, setRosterModalVisible] = useState(
    () => route?.params?.tab === 'roster'
  );
  const [booking, setBooking] = useState(false);
  const [patientSearch, setPatientSearch] = useState('');
  const [patientResults, setPatientResults] = useState<ClinicPatient[]>([]);
  const [searchingPatients, setSearchingPatients] = useState(false);
  const [formPatient, setFormPatient] = useState<ClinicPatient | null>(() => initialPreselected);
  const [formDoctorId, setFormDoctorId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState<string>(() => (initialPreselected ? defaultSlot().date : ''));
  const [formTime, setFormTime] = useState<string>(() => (initialPreselected ? defaultSlot().time : ''));
  const [formServiceTypes, setFormServiceTypes] = useState<string[]>(['Consultation']);
  const [formModality, setFormModality] = useState<'InPerson' | 'Teleconsult'>('InPerson');
  const [modalityLayouts, setModalityLayouts] = useState<
    Partial<Record<'InPerson' | 'Teleconsult', { x: number; width: number }>>
  >({});
  const defaultTeleconsultPaymentPolicy: TeleconsultPaymentPolicy =
    normalizeTeleconsultPaymentPolicy(settings?.teleconsultPaymentPolicy);

  const [formPaymentPolicy, setFormPaymentPolicy] = useState<TeleconsultPaymentPolicy>(
    () => defaultTeleconsultPaymentPolicy
  );
  const [formReason, setFormReason] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [bookingError, setBookingError] = useState<string | null>(null);

  useEffect(() => {
    if (!bookModalVisible) {
      setFormPaymentPolicy(defaultTeleconsultPaymentPolicy);
    }
  }, [bookModalVisible, defaultTeleconsultPaymentPolicy]);

  const bookDateValidation = useMemo(
    () => validateDateString(formDate, { boundaryMode: 'futureOrToday' }),
    [formDate]
  );
  const bookTimeSyntax = useMemo(() => validateTimeString(formTime), [formTime]);
  const bookingTimeError = useMemo(() => {
    if (!bookDateValidation.isValid || formTime.trim().length !== 5 || !bookTimeSyntax.isValid) {
      return undefined;
    }
    const res = validateFutureManilaDateTime(formDate, formTime, { mode: 'create' });
    return res.isValid ? undefined : res.errorMessage;
  }, [bookDateValidation.isValid, formDate, formTime, bookTimeSyntax.isValid]);

  const isEffectiveTeleconsultEnabled = Boolean(
    settings?.isWorkspaceTeleconsultEntitled && settings?.enableTeleconsultation
  );

  useEffect(() => {
    if (!isEffectiveTeleconsultEnabled && formModality === 'Teleconsult') {
      setFormModality('InPerson');
    }
  }, [isEffectiveTeleconsultEnabled, formModality]);

  const fetchAppointments = useCallback(async () => {
    const options = buildAppointmentsFetchOptions({
      viewMode,
      currentDate,
      calendarDoctorId,
      statusFilter,
    });

    const [data, err] = await clinicService.getAppointments(options);
    if (err) {
      setLoadError(err.message || 'Unable to load appointments.');
      return;
    }
    const nextAppointments = data ?? [];
    setAppointments(nextAppointments);
    setInspectedAppointment((prev) => {
      if (!prev) return prev;
      const updated = nextAppointments.find((a) => a.id === prev.id);
      return updated ? { ...prev, ...updated } : prev;
    });
    setLoadError(null);
  }, [viewMode, currentDate, calendarDoctorId, statusFilter]);

  useEffect(() => {
    setLoading(true);
    fetchAppointments().finally(() => setLoading(false));
  }, [fetchAppointments]);

  const prevTeleconsultEndedAtRef = useRef<number>(lastTeleconsultEndedAt);
  useEffect(() => {
    if (lastTeleconsultEndedAt && lastTeleconsultEndedAt !== prevTeleconsultEndedAtRef.current) {
      prevTeleconsultEndedAtRef.current = lastTeleconsultEndedAt;
      void fetchAppointments();
    }
  }, [lastTeleconsultEndedAt, fetchAppointments]);

  // Debounced patient lookup for the booking form.
  useEffect(() => {
    const term = patientSearch.trim();
    if (formPatient || term.length < 2) {
      setPatientResults([]);
      return;
    }
    const handle = setTimeout(async () => {
      setSearchingPatients(true);
      const [data, err] = await clinicService.getPatients(term);
      setSearchingPatients(false);
      if (err) {
        notify.error(err.message || 'Unable to search patients.');
        setPatientResults([]);
        return;
      }
      setPatientResults((data ?? []).slice(0, 5));
    }, 300);
    return () => clearTimeout(handle);
  }, [patientSearch, formPatient]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchAppointments();
    setRefreshing(false);
  }, [fetchAppointments]);

  const retryLoad = useCallback(() => {
    setLoading(true);
    fetchAppointments().finally(() => setLoading(false));
  }, [fetchAppointments]);

  const resetForm = useCallback(() => {
    setPatientSearch('');
    setPatientResults([]);
    setFormPatient(null);
    setFormDoctorId(null);
    setFormServiceTypes(['Consultation']);
    setFormModality('InPerson');
    setFormPaymentPolicy(defaultTeleconsultPaymentPolicy);
    setFormReason('');
    setFormNotes('');
    setBookingError(null);
  }, [defaultTeleconsultPaymentPolicy]);

  const openBookModal = useCallback((preselectedPatient?: ClinicPatient | null) => {
    const slot = defaultSlot();
    const validPatient =
      preselectedPatient &&
      typeof preselectedPatient === 'object' &&
      typeof preselectedPatient.id === 'string' &&
      typeof preselectedPatient.fullName === 'string'
        ? preselectedPatient
        : null;

    setBookedAppointment(null);
    setBookingError(null);
    setPatientSearch('');
    setPatientResults([]);
    setFormPatient(validPatient);
    setFormDoctorId(null);
    setFormDate(slot.date);
    setFormTime(slot.time);
    setFormServiceTypes(['Consultation']);
    setFormModality('InPerson');
    setFormPaymentPolicy(defaultTeleconsultPaymentPolicy);
    setFormReason('');
    setFormNotes('');
    setBookModalVisible(true);
  }, [defaultTeleconsultPaymentPolicy]);

  const closeBookModal = useCallback(() => {
    setBookModalVisible(false);
    setBookedAppointment(null);
    resetForm();
  }, [resetForm]);

  // Arriving from "Book appointment" on the Patient Directory: preselect the patient and open the modal.
  useEffect(() => {
    if (!incomingPatientId) return;

    const preselected = buildPreselectedPatientFromRoute({
      patientId: incomingPatientId,
      patientName: incomingPatientName,
      patientCode: incomingPatientCode,
    });

    if (preselected) {
      openBookModal(preselected);
      navigation.setParams?.({
        patientId: undefined,
        patientName: undefined,
        patientCode: undefined,
      });
      return;
    }

    let cancelled = false;
    (async () => {
      const [patient, err] = await clinicService.getPatientById(incomingPatientId);
      if (cancelled) return;
      navigation.setParams?.({
        patientId: undefined,
        patientName: undefined,
        patientCode: undefined,
      });
      if (patient) {
        openBookModal(patient);
      } else {
        notify.error(err?.message || 'Could not load the selected patient for booking.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [incomingPatientId, incomingPatientName, incomingPatientCode, navigation, openBookModal]);

  // Deep-link from Global Search Quick Action: quick-action-roster
  useEffect(() => {
    if (route?.params?.tab === 'roster') {
      setRosterModalVisible(true);
      navigation.setParams?.({ tab: undefined });
    }
  }, [route?.params?.tab, navigation]);

  // Deep-link from Global Search Provider or Staff Notification Center: appointmentId
  useEffect(() => {
    const aptId = route?.params?.appointmentId;
    if (!aptId) return;
    let cancelled = false;
    const tzId = settings?.timeZoneId ?? 'Asia/Manila';

    const openResolvedAppointment = (found: AppointmentItem) => {
      if (cancelled) return;
      if (!route?.params?.date) {
        const { dateStr } = getAppointmentLocalDateTime(found.scheduledAt, tzId);
        if (dateStr) {
          setCurrentDate(dateStr);
        }
      }
      setInspectedAppointment(found);
      navigation.setParams?.({ appointmentId: undefined });
    };

    const match = appointments.find((a) => a.id === aptId);
    if (match) {
      openResolvedAppointment(match);
      return () => {
        cancelled = true;
      };
    }

    if (typeof clinicService?.getAppointment === 'function') {
      clinicService
        .getAppointment(aptId)
        .then(([found]) => {
          if (found) {
            openResolvedAppointment(found);
          } else if (!loading && typeof clinicService?.getAppointments === 'function') {
            clinicService.getAppointments().then(([allApts]) => {
              const fallback = allApts?.find((a) => a.id === aptId);
              if (fallback) openResolvedAppointment(fallback);
            });
          }
        })
        .catch(() => {});
    } else if (!loading) {
      clinicService.getAppointments().then(([allApts]) => {
        const found = allApts?.find((a) => a.id === aptId);
        if (found) openResolvedAppointment(found);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [route?.params?.appointmentId, route?.params?.date, appointments, loading, navigation, settings?.timeZoneId, setCurrentDate]);



  const handlePrev = useCallback(() => {
    setCurrentDate(stepCalendarDate(currentDate, viewMode, -1));
  }, [currentDate, viewMode, setCurrentDate]);

  const handleNext = useCallback(() => {
    setCurrentDate(stepCalendarDate(currentDate, viewMode, 1));
  }, [currentDate, viewMode, setCurrentDate]);

  const handleToday = useCallback(() => {
    setCurrentDate(getManilaTodayStr());
  }, [setCurrentDate]);

  const handleSelectDate = useCallback((d: Date) => {
    setCurrentDate(toDateString(d));
    if (viewMode === 'month') {
      setViewMode('day');
    }
  }, [viewMode]);

  const handleSelectSlot = useCallback(
    (date: Date, timeStr: string, doctorId?: string) => {
      const dateStr = toDateString(date);
      setBookedAppointment(null);
      setBookingError(null);
      setPatientSearch('');
      setPatientResults([]);
      setFormPatient(null);
      setFormDoctorId(!doctorId || doctorId === 'unassigned' ? null : doctorId);
      setFormDate(dateStr);
      setFormTime(timeStr);
      setFormServiceTypes(['Consultation']);
      setFormModality('InPerson');
      setFormPaymentPolicy(defaultTeleconsultPaymentPolicy);
      setFormReason('');
      setFormNotes('');
      setBookModalVisible(true);
    },
    [defaultTeleconsultPaymentPolicy]
  );

  const handleBookAppointment = async () => {
    if (isBookingRef.current || booking || bookedAppointment) return;

    setBookingError(null);

    if (!formPatient) {
      const msg = 'Select a patient for this appointment.';
      setBookingError(msg);
      notify.error(msg);
      return;
    }
    const dateCheck = validateDateString(formDate, { boundaryMode: 'futureOrToday' });
    if (!dateCheck.isValid) {
      const msg = dateCheck.errorMessage || 'Enter a valid appointment date (today or in the future).';
      setBookingError(msg);
      notify.error(msg);
      return;
    }
    const timeCheck = validateFutureManilaDateTime(formDate, formTime, { mode: 'create' });
    if (!timeCheck.isValid || !timeCheck.utcIso) {
      const msg = timeCheck.errorMessage || 'Enter a valid date (YYYY-MM-DD) and time (HH:MM).';
      setBookingError(msg);
      notify.error(msg);
      return;
    }
    const scheduledAt = timeCheck.utcIso;
    if (formModality === 'Teleconsult' && !isEffectiveTeleconsultEnabled) {
      notify.error('Teleconsultation is not enabled for this clinic.');
      return;
    }
    const doctor = doctors.find((d) => d.id === formDoctorId);
    const selectedServices = formServiceTypes.join(', ').trim();

    try {
      isBookingRef.current = true;
      setBooking(true);
      const [newApt, err] = await clinicService.createAppointment({
        patientId: formPatient.id,
        patientName: formPatient.fullName,
        doctorId: doctor?.id,
        doctorName: doctor ? formatStaffName(doctor) : undefined,
        scheduledAt,
        serviceType: selectedServices || (formModality === 'Teleconsult' ? 'Teleconsult' : undefined),
        reason: formReason.trim() || selectedServices || 'General Consultation',
        notes: formNotes.trim() || undefined,
        appointmentType: formModality === 'Teleconsult' ? 'Teleconsult' : 'InPerson',
        paymentPolicy: formModality === 'Teleconsult' ? formPaymentPolicy : undefined,
      });

      if (err || !newApt) {
        const msg =
          err?.status === 400 || err?.errorCode === 'VALIDATION_ERROR'
            ? extractAppointmentScheduleError(err, ['ScheduledAt', 'NewScheduledAt']) ||
              err?.message ||
              'The appointment could not be booked. Please try again.'
            : err?.message || 'The appointment could not be booked. Please try again.';
        setBookingError(msg);
        notify.error(msg);
        return;
      }

      const createdApt: AppointmentItem =
        formModality === 'Teleconsult'
          ? {
              ...newApt,
              appointmentType: newApt.appointmentType ?? 'Teleconsult',
              isTeleconsult: true,
              paymentPolicy:
                (newApt.paymentPolicy as TeleconsultPaymentPolicy | undefined) ?? formPaymentPolicy,
              paymentStatus: newApt.paymentStatus ?? 'Pending',
            }
          : newApt;

      setAppointments((prev) => [createdApt, ...prev]);
      setBookedAppointment(createdApt);
      notify.success(`Appointment scheduled for ${formPatient.fullName}.`);
    } finally {
      setBooking(false);
      isBookingRef.current = false;
    }
  };

  const [cancelingAppointment, setCancelingAppointment] = useState<AppointmentItem | null>(null);
  const [cancelingInProgress, setCancelingInProgress] = useState<boolean>(false);

  const executeCancelAppointment = async (item: AppointmentItem) => {
    const [, err] = await clinicService.cancelAppointment(item.id, 'Cancelled by clinic desk');
    if (err) {
      notify.error(err.message || 'The appointment could not be cancelled.');
      return;
    }
    setAppointments((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, status: 'Cancelled' as AppointmentStatus } : a))
    );
    notify.success(`Appointment for ${item.patientName} was cancelled.`);
  };

  const executeMarkNoShow = async (item: AppointmentItem, reason?: string): Promise<boolean> => {
    const [updated, err] = await clinicService.markAppointmentNoShow(item.id, reason);
    if (err) {
      notify.error(err.message || 'The appointment could not be marked as no-show.');
      return false;
    }
    const nextItem: AppointmentItem = {
      ...item,
      ...(updated ?? {}),
      status: (updated?.status ?? 'NoShow') as AppointmentStatus,
    };
    setAppointments((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, ...nextItem } : a))
    );
    setInspectedAppointment((prev) =>
      prev && prev.id === item.id ? { ...prev, ...nextItem } : prev
    );
    notify.success(`Appointment for ${item.patientName} was marked as No-Show.`);
    return true;
  };

  const executeConfirmAppointment = async (item: AppointmentItem): Promise<boolean> => {
    if (!item.doctorId || item.isTimeSlotUnassigned) {
      setInspectedAppointment(null);
      setAssignConfirmAppointment(item);
      return false;
    }
    const [updated, err] = await clinicService.confirmAppointment(item.id);
    if (err) {
      notify.error(err.message || 'The appointment could not be confirmed.');
      return false;
    }
    const nextItem: AppointmentItem = {
      ...item,
      ...(updated ?? {}),
      status: (updated?.status ?? 'Confirmed') as AppointmentStatus,
    };
    setAppointments((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, ...nextItem } : a))
    );
    setInspectedAppointment((prev) =>
      prev && prev.id === item.id ? { ...prev, ...nextItem } : prev
    );
    notify.success(`Appointment for ${item.patientName} is now confirmed.`);
    return true;
  };

  const handleBookFollowUp = useCallback(
    async (item: AppointmentItem) => {
      setInspectedAppointment(null);
      const preselected = buildPreselectedPatientFromRoute({
        patientId: item.patientId,
        patientName: item.patientName,
      });
      if (preselected) {
        openBookModal(preselected);
        return;
      }
      const [patient] = await clinicService.getPatientById(item.patientId);
      openBookModal(patient ?? null);
    },
    [openBookModal],
  );

  const handleCancelAppointment = (item: AppointmentItem) => {
    setCancelingAppointment(item);
  };

  const handleConfirmCancelAppointment = async () => {
    if (!cancelingAppointment) return;
    setCancelingInProgress(true);
    await executeCancelAppointment(cancelingAppointment);
    setCancelingInProgress(false);
    setCancelingAppointment(null);
  };

  const handleOpenCheckInModal = (item: AppointmentItem) => {
    setCheckInAppointment(item);
    const docId = item.doctorId ?? '';
    setCheckInDoctorId(docId);
    if (docId) {
      const doc = activeDoctors.find((d) => d.id === docId);
      const docRooms = doc?.assignedRoomIds ?? (doc?.assignedRoomId ? [doc.assignedRoomId] : []);
      setCheckInRoomId(docRooms[0] ?? '');
    } else {
      setCheckInRoomId('');
    }
  };

  const handleConfirmAppointmentCheckIn = async () => {
    if (!checkInAppointment || isCheckingInRef.current || checkingInId) return;
    const item = checkInAppointment;
    isCheckingInRef.current = true;
    setCheckingInId(item.id);

    const chosenDoctor = checkInDoctorId ? activeDoctors.find((d) => d.id === checkInDoctorId) : undefined;
    const chosenRoom = checkInRoomId ? activeRooms.find((r) => r.id === checkInRoomId) : undefined;

    try {
      let seriesPrefix: string | undefined = undefined;
      const [patient] = await clinicService.getPatientById(item.patientId);
      if (patient) {
        const isPriority = isSeniorOrPwdEligible(patient);
        const visitType = (item.serviceType as VisitType) || 'RoutineCheckup';
        seriesPrefix = resolveTicketPrefix(visitType, isPriority);
      }

      const isUrgent = item.reason?.toLowerCase().includes('chest') || item.reason?.toLowerCase().includes('pain');
      const [queueItem, err] = await clinicService.checkInPatient({
        patientId: item.patientId,
        patientName: item.patientName,
        appointmentId: item.id,
        doctorId: chosenDoctor?.id,
        doctorName: chosenDoctor ? formatStaffName(chosenDoctor) : undefined,
        roomId: chosenRoom?.id,
        roomOrStation: chosenRoom?.name,
        priority: isUrgent ? 'Urgent' : 'Routine',
        chiefComplaint: item.reason ?? 'General Consultation',
        queueDate: getManilaTodayStr(),
        seriesPrefix,
      });

      if (err) {
        if (
          err.status === 409 ||
          err.errorCode === 'CONFLICT' ||
          err.errorCode === 'active_queue_ticket_exists'
        ) {
          setCheckInAppointment(null);
          setConflictModal({
            visible: true,
            error: err,
            patientName: item.patientName,
          });
          return;
        }
        notify.error(err.message || `Could not check in ${item.patientName}. Please try again.`);
        return;
      }

      setCheckInAppointment(null);
      setAppointments((prev) =>
        prev.map((a) => (a.id === item.id ? { ...a, status: 'CheckedIn' as AppointmentStatus } : a))
      );
      notify.success(
        queueItem?.queueNumber
          ? `${item.patientName} checked in. Queue number ${queueItem.queueNumber}.`
          : `${item.patientName} checked in.`
      );
    } finally {
      isCheckingInRef.current = false;
      setCheckingInId(null);
    }
  };

  const renderCalendarView = () => {
    if (loading && !refreshing) {
      return <CalendarSkeleton viewMode={viewMode} />;
    }
    if (loadError) {
      return (
        <ErrorState
          title="Unable to load clinic calendar"
          message={loadError}
          onRetry={retryLoad}
        />
      );
    }

    switch (viewMode) {
      case 'month':
        return (
          <MonthView
            currentDate={currentDateObj}
            appointments={appointments}
            isLoading={false}
            error={null}
            onRetry={retryLoad}
            onSelectDate={handleSelectDate}
            onSelectAppointment={(appt) => setInspectedAppointment(appt)}
          />
        );
      case 'week':
        return (
          <WeekView
            currentDate={currentDateObj}
            appointments={appointments}
            isLoading={false}
            error={null}
            onRetry={retryLoad}
            onSelectDate={handleSelectDate}
            onSelectSlot={handleSelectSlot}
            onSelectAppointment={(appt) => setInspectedAppointment(appt)}
          />
        );
      case 'day':
        return (
          <DayView
            currentDate={currentDateObj}
            appointments={appointments}
            isLoading={false}
            error={null}
            onRetry={retryLoad}
            onSelectDate={handleSelectDate}
            onSelectSlot={handleSelectSlot}
            onSelectAppointment={(appt) => setInspectedAppointment(appt)}
            activeDoctorId={calendarDoctorId === 'ALL' ? undefined : calendarDoctorId}
            doctorOverlays={doctorOverlays}
          />
        );
      case 'agenda':
      default:
        return (
          <AgendaView
            currentDate={currentDateObj}
            appointments={appointments}
            isLoading={false}
            error={null}
            onRetry={retryLoad}
            onSelectDate={handleSelectDate}
            onSelectSlot={handleSelectSlot}
            onSelectAppointment={(appt) => setInspectedAppointment(appt)}
            onCheckIn={handleOpenCheckInModal}
            onReschedule={(appt) => setRescheduleAppointment(appt)}
            onCancel={handleCancelAppointment}
          />
        );
    }
  };

  return (
    <ResponsiveLayout
      headerTitle="Appointments"
      actions={[
        {
          id: 'book',
          label: 'New appointment',
          shortLabel: 'New',
          icon: 'plus' as const,
          variant: 'primary' as const,
          size: isCompact ? ('xs' as const) : ('sm' as const),
          primary: true,
          onPress: () => openBookModal(null),
        },
      ]}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, isCompact && styles.contentCompact]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.primary]} />}
      >
        <TourTarget id="clinic.appointments.workspace">
          <CalendarHeader
            viewMode={viewMode}
            currentDate={currentDateObj}
            onViewModeChange={setViewMode}
            onPrev={handlePrev}
            onNext={handleNext}
            onToday={handleToday}
            onSelectDate={handleSelectDate}
            activeDoctorId={calendarDoctorId === 'ALL' ? undefined : calendarDoctorId}
            onDoctorChange={(docId) => setCalendarDoctorId(docId || 'ALL')}
            doctors={activeDoctors.map((d) => ({
              id: d.id,
              name: formatStaffName(d),
              avatarUrl: d.avatarUrl,
            }))}
            onOpenRosters={() => setRosterModalVisible(true)}
          />
        </TourTarget>

        {renderCalendarView()}
      </ScrollView>

      {/* New Appointment Modal */}
      <Modal
        visible={bookModalVisible}
        onClose={closeBookModal}
        title={bookedAppointment ? 'Appointment scheduled' : 'New appointment'}
        subtitle={
          bookedAppointment
            ? bookedAppointment.patientName
            : formPatient
              ? formPatient.patientCode
                ? `${formPatient.fullName} · ${formPatient.patientCode}`
                : formPatient.fullName
              : 'Schedule a patient visit on the clinic calendar'
        }
        testID="book-appointment-modal"
        footer={
          bookedAppointment ? (
            <View style={styles.modalFooter}>
              <Button title="Close" variant="secondary" onPress={closeBookModal} />
              <Button
                title="New appointment"
                variant="primary"
                icon="plus"
                onPress={() => openBookModal(null)}
              />
            </View>
          ) : (
            <View style={styles.modalFooter}>
              <Button title="Cancel" variant="secondary" disabled={booking} onPress={closeBookModal} />
              <Button
                title="Confirm and schedule"
                loading={booking}
                disabled={
                  booking ||
                  Boolean(bookingTimeError) ||
                  (bookDateValidation.isComplete && !bookDateValidation.isValid)
                }
                onPress={handleBookAppointment}
              />
            </View>
          )
        }
      >
        {bookedAppointment ? (
          <AppointmentBookedSuccessView appointment={bookedAppointment} />
        ) : (
          <>
            {bookingError ? (
              <View
                testID="book-appointment-error-alert"
                role="alert"
                style={styles.bookingErrorAlert}
              >
                <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
                <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flexFill}>
                  {bookingError}
                </ThemedText>
              </View>
            ) : null}

            {formPatient ? (
              <View style={styles.selectedPatient} testID="selected-patient-summary">
                <View style={styles.flexFill}>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    Patient
                  </ThemedText>
                  <ThemedText variant="bodyBold">{formPatient.fullName}</ThemedText>
                  {formPatient.patientCode ? (
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {formPatient.patientCode}
                    </ThemedText>
                  ) : null}
                </View>
                <Button
                  size="sm"
                  variant="secondary"
                  title="Change"
                  onPress={() => {
                    setFormPatient(null);
                    setPatientSearch('');
                  }}
                />
              </View>
            ) : (
              <View style={styles.patientSearch}>
                <Input
                  label="Patient"
                  required
                  leftIcon="search"
                  placeholder="Search by name or patient code"
                  value={patientSearch}
                  onChangeText={setPatientSearch}
                />
                {searchingPatients ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Searching...
                  </ThemedText>
                ) : null}
                {patientResults.map((p) => (
                  <PatientSearchResultRow
                    key={p.id}
                    patient={p}
                    configuredFieldKeys={configuredSearchFields}
                    customFieldDefs={customFieldDefs}
                    onPress={() => {
                      setFormPatient(p);
                      setPatientResults([]);
                    }}
                  />
                ))}
                {!searchingPatients && patientSearch.trim().length >= 2 && patientResults.length === 0 ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    No matching patients.
                  </ThemedText>
                ) : null}
              </View>
            )}

            <View style={styles.fieldGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Visit modality
              </ThemedText>
              <View style={styles.modalityToggleGroup} testID="book-modality-toggle-group">
                {modalityLayouts[formModality] ? (
                  <View
                    pointerEvents="none"
                    testID="book-modality-sliding-indicator"
                    style={[
                      styles.modalitySlidingPill,
                      {
                        width: modalityLayouts[formModality]!.width,
                        transform: [{ translateX: modalityLayouts[formModality]!.x }],
                      },
                    ]}
                  />
                ) : null}
                <Pressable
                  testID="book-modality-in-person"
                  accessibilityRole="button"
                  accessibilityLabel="In-Person Consultation"
                  onLayout={(e) => {
                    const { x, width } = e.nativeEvent.layout;
                    setModalityLayouts((prev) =>
                      prev.InPerson &&
                      Math.abs(prev.InPerson.x - x) < 0.5 &&
                      Math.abs(prev.InPerson.width - width) < 0.5
                        ? prev
                        : { ...prev, InPerson: { x, width } }
                    );
                  }}
                  onPress={() => setFormModality('InPerson')}
                  style={[
                    styles.modalityOptionBtn,
                    !modalityLayouts[formModality] && formModality === 'InPerson'
                      ? styles.modalityChipSelected
                      : styles.modalityChipUnselected,
                  ]}
                >
                  <Icon
                    name="clinic"
                    size={theme.sizes.iconSm}
                    color={
                      formModality === 'InPerson'
                        ? theme.colors.primaryDark
                        : theme.colors.textSecondary
                    }
                  />
                  <ThemedText
                    variant="smallBold"
                    color={
                      formModality === 'InPerson'
                        ? theme.colors.primaryDark
                        : theme.colors.textSecondary
                    }
                    numberOfLines={1}
                  >
                    In-Person
                  </ThemedText>
                </Pressable>

                <Pressable
                  testID="book-modality-teleconsult"
                  accessibilityRole="button"
                  accessibilityLabel="Virtual Teleconsultation"
                  accessibilityState={{ disabled: !isEffectiveTeleconsultEnabled }}
                  disabled={!isEffectiveTeleconsultEnabled}
                  onLayout={(e) => {
                    const { x, width } = e.nativeEvent.layout;
                    setModalityLayouts((prev) =>
                      prev.Teleconsult &&
                      Math.abs(prev.Teleconsult.x - x) < 0.5 &&
                      Math.abs(prev.Teleconsult.width - width) < 0.5
                        ? prev
                        : { ...prev, Teleconsult: { x, width } }
                    );
                  }}
                  onPress={() => {
                    if (isEffectiveTeleconsultEnabled) {
                      setFormModality('Teleconsult');
                    } else {
                      notify.warning('Teleconsultation is disabled for this clinic.');
                    }
                  }}
                  style={[
                    styles.modalityOptionBtn,
                    !modalityLayouts[formModality] && formModality === 'Teleconsult'
                      ? styles.modalityChipSelected
                      : styles.modalityChipUnselected,
                    !isEffectiveTeleconsultEnabled && styles.modalityChipDisabled,
                  ]}
                >
                  <Icon
                    name={!isEffectiveTeleconsultEnabled ? 'lock' : 'video'}
                    size={theme.sizes.iconSm}
                    color={
                      !isEffectiveTeleconsultEnabled
                        ? theme.colors.textMuted
                        : formModality === 'Teleconsult'
                        ? theme.colors.primaryDark
                        : theme.colors.textSecondary
                    }
                  />
                  <ThemedText
                    variant="smallBold"
                    color={
                      !isEffectiveTeleconsultEnabled
                        ? theme.colors.textMuted
                        : formModality === 'Teleconsult'
                        ? theme.colors.primaryDark
                        : theme.colors.textSecondary
                    }
                    numberOfLines={1}
                  >
                    Teleconsult
                  </ThemedText>
                  {!isEffectiveTeleconsultEnabled ? (
                    <Badge variant="neutral" size="xs" label="Disabled" />
                  ) : null}
                </Pressable>
              </View>
            </View>

            {formModality === 'Teleconsult' ? (
              <View style={styles.fieldGroup}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Payment policy
                </ThemedText>
                <View style={styles.chipRow} testID="book-teleconsult-policy-picker">
                  {(['Prepaid', 'Postpaid'] as const).map((pol) => {
                    const isSelected = formPaymentPolicy === pol;
                    return (
                      <Chip
                        key={pol}
                        label={pol}
                        size="md"
                        active={isSelected}
                        testID={`book-policy-option-${pol.toLowerCase()}`}
                        accessibilityLabel={`${pol} Policy`}
                        onPress={() => setFormPaymentPolicy(pol)}
                      />
                    );
                  })}
                </View>
              </View>
            ) : null}

            {doctors.length > 0 ? (
              <View style={styles.fieldGroup}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Attending physician
                </ThemedText>
                <View style={styles.chipRow}>
                  <Chip
                    label="Any"
                    icon="staff"
                    size="sm"
                    active={formDoctorId === null}
                    onPress={() => setFormDoctorId(null)}
                  />
                  {doctors.map((d) => {
                    const docName = formatStaffName(d);
                    const isSelected = formDoctorId === d.id;
                    return (
                      <Chip
                        key={d.id}
                        label={docName}
                        leftElement={
                          <DoctorChipAvatar
                            name={docName}
                            avatarUrl={d.avatarUrl}
                            active={isSelected}
                          />
                        }
                        size="sm"
                        active={isSelected}
                        style={DOCTOR_AVATAR_CHIP_STYLE}
                        onPress={() => setFormDoctorId(d.id)}
                      />
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={[styles.fieldRow, isCompact && styles.fieldRowCompact]}>
              <View style={styles.flexFill}>
                <ValidatedDateInput
                  label="Appointment Date"
                  placeholder="YYYY-MM-DD"
                  value={formDate}
                  onChangeText={(val) => {
                    setFormDate(val);
                    if (bookingError) setBookingError(null);
                  }}
                  boundaryMode="futureOrToday"
                />
              </View>
              <View style={styles.flexFill}>
                <TimeInput
                  label="Selected Time"
                  placeholder="HH:MM"
                  value={formTime}
                  onChangeText={(val) => {
                    setFormTime(val);
                    if (bookingError) setBookingError(null);
                  }}
                  error={bookingTimeError}
                />
              </View>
            </View>

            {formDoctorId ? (
              <SlotPicker
                doctorId={formDoctorId}
                date={formDate}
                selectedSlot={formTime}
                onSlotsLoaded={(loadedSlots) => {
                  const available = loadedSlots.filter((s) => s.isAvailable);
                  if (available.length === 0) return;
                  const matchesAvailable = available.some((s) => {
                    const hhmm = s.startTime.slice(0, 5);
                    return hhmm === formTime || s.startTime === formTime;
                  });
                  if (!matchesAvailable) {
                    const first = available[0];
                    const parts = first.startTime.split(':');
                    const hhmm = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : first.startTime;
                    setFormTime(hhmm);
                    if (bookingError) setBookingError(null);
                  }
                }}
                onSelectSlot={(slot) => {
                  const parts = slot.startTime.split(':');
                  const hhmm = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : slot.startTime;
                  setFormTime(hhmm);
                  if (bookingError) setBookingError(null);
                }}
              />
            ) : null}

            <ServiceSelect
              label="Service type"
              selectedServices={formServiceTypes}
              onChangeServices={setFormServiceTypes}
            />

            <Input
              label="Reason for visit"
              placeholder="Reason or chief complaint"
              value={formReason}
              onChangeText={setFormReason}
            />

            <Input
              label="Notes"
              placeholder="Optional"
              value={formNotes}
              onChangeText={setFormNotes}
              multiline
            />
          </>
        )}
      </Modal>

      {/* Doctor Roster & Schedule Modal */}
      <DoctorRosterCalendarModal
        visible={rosterModalVisible}
        onClose={() => setRosterModalVisible(false)}
        doctors={doctors}
        initialDoctorId={formDoctorId || doctors[0]?.id}
        platformVerificationStatus={settings?.platformVerificationStatus}
        onRefreshVerificationState={async () => {
          await Promise.all([reloadStaff?.(), refreshClinic?.()]);
        }}
        onAddStaff={() => {
          setRosterModalVisible(false);
          navigation.navigate('Settings', { tab: 'staff', openAddStaff: true });
        }}
      />

      {/* Active Queue Ticket Conflict Modal */}
      <QueueConflictModal
        visible={!!conflictModal?.visible}
        onDismiss={() => setConflictModal(null)}
        onViewInQueue={() => {
          setConflictModal(null);
          navigation.navigate('Dashboard');
        }}
        error={conflictModal?.error}
        patientName={conflictModal?.patientName}
      />

      {/* Appointment Arrival & Check-In Routing Modal */}
      <Modal
        visible={!!checkInAppointment}
        onClose={() => !checkingInId && setCheckInAppointment(null)}
        title="Check In Appointment"
        subtitle={
          checkInAppointment
            ? `Arrival check-in for ${checkInAppointment.patientName} - confirm attending doctor and room assignment`
            : ''
        }
        maxWidth={540}
        footer={
          <>
            <Button
              title="Cancel"
              variant="ghost"
              onPress={() => setCheckInAppointment(null)}
              disabled={!!checkingInId}
            />
            <Button
              title="Confirm Check-In"
              icon="check"
              onPress={handleConfirmAppointmentCheckIn}
              loading={!!checkingInId}
            />
          </>
        }
      >
        <View style={{ gap: theme.spacing.md }}>
          <QueueRoutingSelector
            selectedDoctorId={checkInDoctorId}
            onSelectDoctor={setCheckInDoctorId}
            selectedRoomId={checkInRoomId}
            onSelectRoom={setCheckInRoomId}
            activeDoctors={activeDoctors}
            activeRooms={activeRooms}
            formatStaffName={formatStaffName}
          />
        </View>
      </Modal>

      {/* Appointment Inspection Modal */}
      <AppointmentInspectionModal
        visible={!!inspectedAppointment}
        appointment={inspectedAppointment}
        onClose={() => setInspectedAppointment(null)}
        onReminderSent={(updated) => {
          setAppointments((prev) =>
            prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a))
          );
          setInspectedAppointment((prev) =>
            prev && prev.id === updated.id ? { ...prev, ...updated } : prev
          );
        }}
        onAppointmentSynced={(updated) => {
          setAppointments((prev) =>
            prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a))
          );
          setInspectedAppointment((prev) =>
            prev && prev.id === updated.id ? { ...prev, ...updated } : prev
          );
        }}
        onCheckIn={(appt) => {
          setInspectedAppointment(null);
          handleOpenCheckInModal(appt);
        }}
        onConfirm={executeConfirmAppointment}
        onReschedule={(appt) => {
          setInspectedAppointment(null);
          setRescheduleAppointment(appt);
        }}
        onCancel={(appt) => {
          setInspectedAppointment(null);
          executeCancelAppointment(appt);
        }}
        onMarkNoShow={executeMarkNoShow}
        onBookFollowUp={handleBookFollowUp}
      />

      {/* Appointment Reschedule Modal */}
      <AppointmentRescheduleModal
        visible={!!rescheduleAppointment}
        appointment={rescheduleAppointment}
        defaultToToday={Boolean(
          rescheduleAppointment &&
            (isAppointmentOverdue(rescheduleAppointment) ||
              isAppointmentScheduledInPast(rescheduleAppointment))
        )}
        doctors={activeDoctors.map((d) => ({
          id: d.id,
          name: formatStaffName(d),
          avatarUrl: d.avatarUrl,
        }))}
        onClose={() => setRescheduleAppointment(null)}
        onSuccess={(updated) => {
          setAppointments((prev) =>
            prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a))
          );
          setRescheduleAppointment(null);
          fetchAppointments();
        }}
      />

      {/* Assign Doctor & Time Slot Confirmation Modal */}
      <AppointmentAssignConfirmModal
        visible={!!assignConfirmAppointment}
        appointment={assignConfirmAppointment}
        doctors={activeDoctors.map((d) => ({
          id: d.id,
          name: formatStaffName(d),
          avatarUrl: d.avatarUrl,
        }))}
        onClose={() => setAssignConfirmAppointment(null)}
        onSuccess={(updated) => {
          setAppointments((prev) =>
            prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a))
          );
          setAssignConfirmAppointment(null);
          fetchAppointments();
        }}
      />

      {/* Cancel Appointment Confirmation Modal */}
      <Modal
        visible={!!cancelingAppointment}
        onClose={() => !cancelingInProgress && setCancelingAppointment(null)}
        title="Cancel Appointment?"
        maxWidth={440}
        testID="appointments-cancel-confirmation-modal"
        footer={
          <>
            <Button
              title="Keep Appointment"
              variant="ghost"
              testID="btn-abort-cancel-modal"
              onPress={() => setCancelingAppointment(null)}
              disabled={cancelingInProgress}
            />
            <Button
              title="Yes, Cancel Appointment"
              variant="danger"
              testID="btn-confirm-cancel-modal"
              onPress={handleConfirmCancelAppointment}
              loading={cancelingInProgress}
            />
          </>
        }
      >
        <View style={{ gap: theme.spacing.sm }}>
          <ThemedText variant="body" color={theme.colors.text}>
            Are you sure you want to cancel the appointment for{' '}
            <ThemedText variant="bodyBold">{cancelingAppointment?.patientName}</ThemedText>?
          </ThemedText>
          <ThemedText variant="small" color={theme.colors.textMuted}>
            This action cannot be undone. The appointment will be marked as Cancelled.
          </ThemedText>
        </View>
      </Modal>
    </ResponsiveLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    maxWidth: '100%',
    backgroundColor: theme.colors.surfaceMuted,
  },
  headerActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  content: {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    padding: theme.spacing.xl,
    gap: theme.spacing.lg,
  },
  contentCompact: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  flexFill: {
    flex: 1,
    minWidth: 0,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  list: {
    gap: theme.spacing.md,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.lg,
  },
  timeColumn: {
    width: theme.sizes.sidebarCollapsedWidth + theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  infoColumn: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  actionColumn: {
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  selectedPatient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
  },
  patientSearch: {
    gap: theme.spacing.sm,
  },
  resultRow: {
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
  },
  fieldGroup: {
    gap: theme.spacing.sm,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  fieldRowCompact: {
    flexDirection: 'column',
    gap: theme.spacing.sm,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  modalityToggleGroup: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: 3,
    gap: 2,
  },
  modalitySlidingPill: {
    position: 'absolute',
    left: 0,
    top: 3,
    bottom: 3,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    zIndex: 0,
    ...theme.shadows.brandSubtle,
    ...(webTransition(['transform', 'width'], motionDurations.drawer, motionEasings.out) as any),
  },
  modalityOptionBtn: {
    flex: 1,
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    minHeight: theme.sizes.controlSm,
    minWidth: 0,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: 'transparent',
  },
  modalityChipSelected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    ...theme.shadows.brandSubtle,
  },
  modalityChipUnselected: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
  },
  modalityChipDisabled: {
    opacity: 0.55,
  },
  successContainer: {
    gap: theme.spacing.md,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    borderRadius: theme.radii.md,
  },
  successSummaryCard: {
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
  },
  successSummaryRow: {
    gap: theme.spacing.xs,
  },
  bookingErrorAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.emergencyBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
});
