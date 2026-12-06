import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { StaticScreenProps } from '@react-navigation/native';
import { format, isSameDay, parseISO } from 'date-fns';
import { safeAwait } from '@shared/safe';
import AppointmentStatusBadge from '../../../components/appointments/AppointmentStatusBadge';
import {
  isTelehealthAppointment,
  resolveDisplayProviderName,
} from '../../../components/appointments/prepGuideModel';
import BookingDateStrip from '../../../components/booking/BookingDateStrip';
import BookingSlotGrid from '../../../components/booking/BookingSlotGrid';
import {
  classifySlotPeriod,
  formatLocalDateKey,
  type TimeOfDayPeriod,
} from '../../../components/booking/bookingUtils';
import {
  DETAIL_HEADER_OFFSET,
  DetailAmbientBackdrop,
  SquircleThumb,
} from '../../../components/discovery/DetailUiParts';
import HomeOfflinePillBanner from '../../../components/home/HomeOfflinePillBanner';
import Button from '../../../components/ui/Button';
import Chip from '../../../components/ui/Chip';
import CollapsibleHeader from '../../../components/ui/CollapsibleHeader';
import EmptyState from '../../../components/ui/EmptyState';
import { AppIcon } from '../../../components/ui/Icon';
import Input from '../../../components/ui/Input';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import ThemedText from '../../../components/ui/ThemedText';
import { useAuth } from '../../../contexts/AuthContext';
import { useOfflineAlert } from '../../../contexts/OfflineAlertContext';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { db } from '../../../db/index';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { useNetworkOnline } from '../../../hooks/useNetworkOnline';
import {
  getClinicBookingCapabilities,
  searchDirectoryCatalog,
} from '../../../services/api/homeApi';
import {
  fetchAppointments,
  fetchAvailableSlots,
  getAppointmentDetail,
  rescheduleAppointment,
} from '../../../services/appointments/appointmentsService';
import {
  getManilaTimeParts,
  getManilaTodayDate,
  isPastManilaSlot,
  markPastSlotsUnavailable,
} from '../../../services/appointments/slotUtils';
import type { AppointmentItem, AvailableSlot } from '../../../services/appointments/types';
import { resolveAvailableDaysOfWeek } from '../../../services/search/directorySearchService';
import { dialog } from '../../../utils/dialog';

type Props = StaticScreenProps<{
  appointmentId?: string;
  id?: string;
  clinicId?: string;
  currentScheduledAt?: string;
}>;

const RESCHEDULE_REASON_PRESETS = [
  'Schedule conflict',
  'Work or travel',
  'Feeling unwell',
  'Prefer another time',
] as const;

function resolveInitialManilaDate(scheduledIso: string | null | undefined, today: Date): Date {
  if (!scheduledIso) return today;
  try {
    const parsed = parseISO(scheduledIso);
    if (Number.isNaN(parsed.getTime())) return today;
    const manilaParts = getManilaTimeParts(parsed);
    const [y, m, d] = manilaParts.dateStr.split('-').map((n) => parseInt(n, 10));
    const candidate = new Date(y, m - 1, d);
    return candidate.getTime() >= today.getTime() ? candidate : today;
  } catch {
    return today;
  }
}

export default function RescheduleScreen({ route }: Props) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { isDesktop } = useBreakpoint();
  const { isOnline } = useNetworkOnline();
  const { showOfflineAlert } = useOfflineAlert();
  const { getToken, internalPatientId } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  const horizontalPadding = isDesktop ? spacing.xl : spacing.lg;
  const chromeMaxWidth = isDesktop ? 1120 : undefined;

  const rawParams = (route.params ?? {}) as any;
  const appointmentId = rawParams.appointmentId ?? rawParams.id ?? '';
  const [clinicId, setClinicId] = useState<string>(rawParams.clinicId ?? '');
  const [currentScheduledAt, setCurrentScheduledAt] = useState<string>(
    rawParams.currentScheduledAt ?? '',
  );

  const scrollY = useRef(new Animated.Value(0)).current;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const todayManila = useMemo(() => getManilaTodayDate(now), [now]);

  const [appointment, setAppointment] = useState<AppointmentItem | null>(null);
  const [isLoadingAppointment, setIsLoadingAppointment] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [selectedDate, setSelectedDate] = useState<Date>(() =>
    resolveInitialManilaDate(rawParams.currentScheduledAt, getManilaTodayDate()),
  );
  const [selectedPeriod, setSelectedPeriod] = useState<TimeOfDayPeriod>('morning');
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [slotRetryTick, setSlotRetryTick] = useState(0);
  const [availableDaysOfWeek, setAvailableDaysOfWeek] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [checkedSlotCountsByDate, setCheckedSlotCountsByDate] = useState<Map<string, number>>(
    () => new Map(),
  );
  const [capabilityState, setCapabilityState] = useState<{
    isClinicOnline: boolean;
    isOnlineBookingEnabled: boolean;
    unavailableReason: string | null;
    doctorIsOnDuty: boolean;
    nonAvailabilityReason: string | null;
    maxAdvanceBookingDays: number;
    durationMinutes: number;
  }>({
    isClinicOnline: true,
    isOnlineBookingEnabled: true,
    unavailableReason: null,
    doctorIsOnDuty: true,
    nonAvailabilityReason: null,
    maxAdvanceBookingDays: 30,
    durationMinutes: 30,
  });

  const [reason, setReason] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const handleBack = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.navigate('Main', {
      screen: 'BottomTabs',
      params: { screen: 'AppointmentsScreen' },
    });
  }, [navigation]);

  const loadAppointment = useCallback(async () => {
    if (!appointmentId) {
      setNotFound(true);
      setIsLoadingAppointment(false);
      return;
    }

    try {
      let item = await getAppointmentDetail(appointmentId, db);
      if (!item && isOnline && internalPatientId) {
        await fetchAppointments(internalPatientId, db, () => getTokenRef.current());
        item = await getAppointmentDetail(appointmentId, db);
      }

      if (!item) {
        setAppointment(null);
        setNotFound(true);
        return;
      }

      setAppointment(item);
      setNotFound(false);
      setClinicId((prev) => prev || item.clinic.id);
      if (item.scheduledAt) {
        setCurrentScheduledAt((prev) => prev || item.scheduledAt);
        if (!rawParams.currentScheduledAt) {
          setSelectedDate(resolveInitialManilaDate(item.scheduledAt, getManilaTodayDate()));
        }
      }
    } catch {
      setNotFound(true);
    } finally {
      setIsLoadingAppointment(false);
    }
  }, [appointmentId, internalPatientId, isOnline, rawParams.currentScheduledAt]);

  useFocusEffect(
    useCallback(() => {
      void loadAppointment();
    }, [loadAppointment]),
  );

  const hasAssignedProvider = Boolean(
    appointment?.provider.id &&
      appointment.provider.id !== 'local-pending' &&
      appointment.provider.id !== '00000000-0000-0000-0000-000000000000',
  );
  const isClinicAssigned = Boolean(appointment && (appointment.isTimeSlotUnassigned || !hasAssignedProvider));
  const isVirtualAppointment = Boolean(appointment && isTelehealthAppointment(appointment));

  const currentManilaParts = useMemo(() => {
    if (!currentScheduledAt) return null;
    try {
      const parsed = parseISO(currentScheduledAt);
      if (Number.isNaN(parsed.getTime())) return null;
      return getManilaTimeParts(parsed);
    } catch {
      return null;
    }
  }, [currentScheduledAt]);

  const currentDateLabel = (() => {
    try {
      if (!currentScheduledAt) return '';
      const parsed = parseISO(currentScheduledAt);
      if (appointment?.isTimeSlotUnassigned) {
        return `${format(parsed, 'EEEE, MMMM d, yyyy')} · Time TBD by clinic`;
      }
      return format(parsed, 'EEEE, MMMM d, yyyy · h:mm a');
    } catch {
      return '';
    }
  })();

  const currentShortLabel = (() => {
    try {
      if (!currentScheduledAt) return '';
      const parsed = parseISO(currentScheduledAt);
      if (appointment?.isTimeSlotUnassigned) {
        return `${format(parsed, 'EEE, MMM d')} · Time TBD`;
      }
      return format(parsed, 'EEE, MMM d · h:mm a');
    } catch {
      return '';
    }
  })();

  const selectedDateKey = useMemo(() => formatLocalDateKey(selectedDate), [selectedDate]);

  // Hydrate provider weekly availability so BookingDateStrip shows green dots across shift days upfront
  useEffect(() => {
    if (!appointment || isClinicAssigned || !isOnline || !clinicId) {
      setAvailableDaysOfWeek(new Set());
      return;
    }

    let cancelled = false;
    searchDirectoryCatalog(() => getTokenRef.current(), {
      q: appointment.provider.name,
      category: 'doctors',
      take: 20,
      forPatientId: internalPatientId ?? undefined,
    })
      .then((res) => {
        if (cancelled) return;
        const providerId = appointment.provider.id;
        const normalizedName = appointment.provider.name.trim().toLowerCase();
        const match =
          res.doctors.find(
            (doc) =>
              doc.id === providerId ||
              doc.affiliations?.some((a) => a.providerId === providerId),
          ) ??
          res.doctors.find(
            (doc) =>
              doc.name.trim().toLowerCase() === normalizedName &&
              (doc.clinicId === clinicId || doc.affiliations?.some((a) => a.clinicId === clinicId)),
          );
        if (!match) return;
        const affiliation =
          match.affiliations?.find((a) => a.clinicId === clinicId) ??
          match.affiliations?.[0];
        setAvailableDaysOfWeek(resolveAvailableDaysOfWeek(affiliation?.availabilities));
      })
      .catch(() => {
        // Non-blocking enrichment — checked dates still populate dots
      });

    return () => {
      cancelled = true;
    };
  }, [appointment, clinicId, internalPatientId, isClinicAssigned, isOnline]);

  // Fetch available slots (or live clinic capabilities for clinic-assigned visits) cleanly with AbortController
  useEffect(() => {
    if (!clinicId || !selectedDateKey || !appointment) {
      setSlots([]);
      setSelectedSlotId(null);
      setSlotError(null);
      return;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let active = true;

    if (isClinicAssigned) {
      setSlots([]);
      setSelectedSlotId(null);
      setSlotError(null);
      setIsLoadingSlots(false);

      if (isOnline) {
        getClinicBookingCapabilities(() => getTokenRef.current(), clinicId, {
          date: selectedDateKey,
          forPatientId: internalPatientId ?? undefined,
        })
          .then((caps) => {
            if (!active || controller?.signal.aborted) return;
            setCapabilityState((prev) => ({
              ...prev,
              isClinicOnline: caps.isClinicOnline !== false,
              isOnlineBookingEnabled: caps.isOnlineBookingEnabled !== false,
              unavailableReason: caps.unavailableReason ?? null,
              maxAdvanceBookingDays:
                typeof caps.maxAdvanceBookingDays === 'number' &&
                caps.maxAdvanceBookingDays >= 1 &&
                caps.maxAdvanceBookingDays <= 365
                  ? Math.floor(caps.maxAdvanceBookingDays)
                  : prev.maxAdvanceBookingDays,
              durationMinutes:
                typeof caps.defaultSlotDurationMinutes === 'number' &&
                caps.defaultSlotDurationMinutes > 0
                  ? caps.defaultSlotDurationMinutes
                  : prev.durationMinutes,
            }));
          })
          .catch(() => {
            // Keep existing capability state on transient error
          });
      }

      return () => {
        active = false;
        controller?.abort();
      };
    }

    setIsLoadingSlots(true);
    setSlotError(null);
    setSlots([]);
    setSelectedSlotId(null);

    fetchAvailableSlots(
      clinicId,
      appointment.provider.id,
      selectedDateKey,
      () => getTokenRef.current(),
      internalPatientId ?? undefined,
      controller?.signal,
    )
      .then((res) => {
        if (!active || controller?.signal.aborted) return;
        const nextSlots = markPastSlotsUnavailable(res.slots ?? [], selectedDateKey);
        setSlots(nextSlots);

        const openCount = nextSlots.filter(
          (s) =>
            s.available &&
            !isPastManilaSlot(selectedDateKey, s.time) &&
            !(
              currentManilaParts &&
              currentManilaParts.dateStr === selectedDateKey &&
              currentManilaParts.timeStr === s.time
            ),
        ).length;

        setCheckedSlotCountsByDate((prev) => {
          const next = new Map(prev);
          next.set(selectedDateKey, openCount);
          return next;
        });

        setCapabilityState({
          isClinicOnline: res.isClinicOnline !== false,
          isOnlineBookingEnabled: res.isOnlineBookingEnabled !== false,
          unavailableReason: res.unavailableReason ?? null,
          doctorIsOnDuty: res.doctorIsOnDuty !== false,
          nonAvailabilityReason: res.nonAvailabilityReason ?? null,
          maxAdvanceBookingDays:
            typeof res.maxAdvanceBookingDays === 'number' &&
            res.maxAdvanceBookingDays >= 1 &&
            res.maxAdvanceBookingDays <= 365
              ? Math.floor(res.maxAdvanceBookingDays)
              : capabilityState.maxAdvanceBookingDays,
          durationMinutes:
            typeof res.defaultSlotDurationMinutes === 'number' && res.defaultSlotDurationMinutes > 0
              ? res.defaultSlotDurationMinutes
              : appointment.durationMinutes || 30,
        });
      })
      .catch((err) => {
        if (!active || controller?.signal.aborted) return;
        setSlotError(
          err?.message || 'Unable to load available time slots right now. Please try again.',
        );
      })
      .finally(() => {
        if (active && !controller?.signal.aborted) {
          setIsLoadingSlots(false);
        }
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [
    appointment,
    clinicId,
    currentManilaParts,
    internalPatientId,
    isClinicAssigned,
    isOnline,
    selectedDateKey,
    slotRetryTick,
  ]);

  const openSlots = useMemo(
    () =>
      slots
        .filter((s) => {
          if (s.available === false) return false;
          if (isPastManilaSlot(selectedDateKey, s.time, now)) return false;
          if (
            currentManilaParts &&
            currentManilaParts.dateStr === selectedDateKey &&
            currentManilaParts.timeStr === s.time
          ) {
            return false;
          }
          return true;
        })
        .sort((a, b) => a.time.localeCompare(b.time)),
    [currentManilaParts, now, selectedDateKey, slots],
  );

  const periodCounts = useMemo(() => {
    const counts = { morning: 0, afternoon: 0, evening: 0 };
    openSlots.forEach((slot) => {
      counts[classifySlotPeriod(slot)] += 1;
    });
    return counts;
  }, [openSlots]);

  useEffect(() => {
    if (openSlots.length === 0) return;
    setSelectedPeriod((prev) => {
      if (periodCounts[prev] > 0) return prev;
      if (periodCounts.morning > 0) return 'morning';
      if (periodCounts.afternoon > 0) return 'afternoon';
      if (periodCounts.evening > 0) return 'evening';
      return prev;
    });
  }, [openSlots.length, periodCounts]);

  const filteredSlots = useMemo(
    () => openSlots.filter((slot) => classifySlotPeriod(slot) === selectedPeriod),
    [openSlots, selectedPeriod],
  );

  const selectedSlot = useMemo(
    () => openSlots.find((s) => s.id === selectedSlotId) ?? null,
    [openSlots, selectedSlotId],
  );

  const recommendedSlotId = openSlots[0]?.id ?? null;

  const isClinicBlocked =
    !capabilityState.isClinicOnline || !capabilityState.isOnlineBookingEnabled;
  const isFinalStatus = Boolean(
    appointment &&
      (appointment.status === 'canceled' ||
        appointment.status === 'completed' ||
        appointment.status === 'no_show'),
  );
  const isSameDateForClinicAssigned = Boolean(
    isClinicAssigned && currentManilaParts && currentManilaParts.dateStr === selectedDateKey,
  );
  const canSubmit = Boolean(
    appointment &&
      isOnline &&
      !isFinalStatus &&
      !isClinicBlocked &&
      !isSameDateForClinicAssigned &&
      reason.trim() &&
      (isClinicAssigned ? Boolean(selectedDateKey) : Boolean(selectedSlot)),
  );

  const disabledReasonHint = useMemo(() => {
    if (canSubmit || isSaving) return '';
    if (!isOnline) return 'Reconnect to request a reschedule.';
    if (isClinicBlocked) return 'This clinic is not accepting online changes right now.';
    if (isSameDateForClinicAssigned) return 'Choose a different date from your current visit.';
    if (!isClinicAssigned && !selectedSlot) return 'Select an available time slot to continue.';
    if (!reason.trim()) return 'Add a reschedule reason to enable Request Reschedule.';
    return '';
  }, [
    canSubmit,
    isClinicAssigned,
    isClinicBlocked,
    isOnline,
    isSameDateForClinicAssigned,
    isSaving,
    reason,
    selectedSlot,
  ]);

  const handleSubmit = async () => {
    if (!appointment || !canSubmit) return;

    if (!isClinicAssigned && selectedSlot && isPastManilaSlot(selectedDateKey, selectedSlot.time)) {
      setSlots((prev) => markPastSlotsUnavailable(prev, selectedDateKey));
      setSelectedSlotId(null);
      dialog.alert(
        'Time Slot Unavailable',
        'This time slot has already passed. Please select an upcoming time slot.',
      );
      return;
    }

    setIsSaving(true);
    const slotTime = isClinicAssigned ? '09:00' : selectedSlot?.time || '09:00';
    const newScheduledAt = new Date(`${selectedDateKey}T${slotTime}:00+08:00`).toISOString();

    const [updated, error] = await safeAwait(
      rescheduleAppointment(
        appointmentId,
        newScheduledAt,
        reason,
        db,
        getToken,
        internalPatientId ?? undefined,
        isClinicAssigned,
      ),
    );

    if (error) {
      if (error.message === 'OFFLINE_ERROR') {
        showOfflineAlert();
      } else {
        dialog.alert('Error', error.message || 'Unable to update the appointment. Please try again.');
      }
      setIsSaving(false);
      return;
    }

    if (!updated) {
      dialog.alert('Error', 'Appointment not found in local cache. Please refresh and try again.');
      setIsSaving(false);
      return;
    }

    setIsSaving(false);
    const formattedDay = format(selectedDate, 'EEE, MMM d, yyyy');
    const summaryCopy = isClinicAssigned
      ? `Your preferred date has been updated to ${formattedDay} (${appointment.clinic.name} will assign a practitioner and time slot).`
      : `Your appointment has been updated to ${selectedSlot?.displayTime} on ${formattedDay}.`;

    dialog.alert(
      'Reschedule Requested',
      `${summaryCopy} Status reset to Pending — the clinic will re-confirm.`,
      [{ text: 'Done', onPress: () => handleBack() }],
    );
  };

  if (isLoadingAppointment) {
    return (
      <SafeAreaView edges={[]} style={[styles.root, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          alwaysShowTitle
          title="Reschedule Appointment"
          maxContentWidth={chromeMaxWidth}
          horizontalPadding={horizontalPadding}
          backAccessibilityLabel="Back to appointment details"
          onBackPress={handleBack}
        />
        <View
          style={[
            styles.scrollInner,
            {
              maxWidth: chromeMaxWidth,
              paddingHorizontal: horizontalPadding,
              paddingTop: spacing.md,
              gap: spacing.lg,
            },
          ]}
        >
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </View>
      </SafeAreaView>
    );
  }

  if (notFound || !appointment || isFinalStatus) {
    return (
      <SafeAreaView edges={[]} style={[styles.root, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          alwaysShowTitle
          title="Reschedule Appointment"
          maxContentWidth={chromeMaxWidth}
          horizontalPadding={horizontalPadding}
          backAccessibilityLabel="Back to appointment details"
          onBackPress={handleBack}
        />
        <View
          style={[
            styles.scrollInner,
            {
              flex: 1,
              paddingHorizontal: horizontalPadding,
              paddingTop: spacing['2xl'],
              maxWidth: chromeMaxWidth,
            },
          ]}
        >
          <EmptyState
            centered
            icon="calendarX"
            title={
              isFinalStatus
                ? 'Appointment Cannot Be Rescheduled'
                : 'Appointment Not Found'
            }
            message={
              isFinalStatus
                ? `This visit is already ${appointment?.status.replace('_', ' ')} and cannot be moved.`
                : 'Unable to locate this appointment details record on this device.'
            }
            actionLabel="Go Back"
            onActionPress={handleBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  const displayProviderName = resolveDisplayProviderName(
    appointment.provider.name,
    appointment.status,
  );
  const newSelectionLabel = isClinicAssigned
    ? `${format(selectedDate, 'EEE, MMM d')} · Clinic assigns time`
    : selectedSlot
      ? `${format(selectedDate, 'EEE, MMM d')} · ${selectedSlot.displayTime}`
      : `${format(selectedDate, 'EEE, MMM d')} · Pick a slot`;
  const footerSummaryText = currentShortLabel
    ? `Moving from ${currentShortLabel} → ${newSelectionLabel}`
    : newSelectionLabel;

  const sectionDividerStyle = {
    borderTopWidth: sizes.borderWidth,
    borderTopColor: colors.borderLight,
    paddingTop: spacing.lg,
  };

  const currentAppointmentSection = (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.currentHeaderRow}>
        <ThemedText variant="captionBold" color="textMuted">
          CURRENT APPOINTMENT
        </ThemedText>
        <AppointmentStatusBadge status={appointment.status} size="sm" />
      </View>

      <View style={[styles.providerSummaryRow, { gap: spacing.md }]}>
        <SquircleThumb
          name={displayProviderName}
          logoUrl={
            hasAssignedProvider ? appointment.provider.avatarUrl : appointment.clinic.logoUrl
          }
          size={44}
        />
        <View style={styles.flexOne}>
          <ThemedText variant="bodyBold" color="text" truncate>
            {displayProviderName}
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" truncate>
            {isVirtualAppointment
              ? `Telehealth · ${appointment.clinic.name}`
              : appointment.clinic.name}
            {!isVirtualAppointment && appointment.clinic.address
              ? ` · ${appointment.clinic.address}`
              : ''}
          </ThemedText>
          {currentDateLabel ? (
            <ThemedText variant="captionBold" color="primaryText" style={{ marginTop: 2 }}>
              {currentDateLabel}
            </ThemedText>
          ) : null}
        </View>
      </View>
    </View>
  );

  const blockedNoticeCard = isClinicBlocked ? (
    <View
      style={{
        backgroundColor: colors.warningBg,
        borderRadius: radii.lg,
        padding: spacing.md,
        gap: spacing.xs,
      }}
    >
      <View style={[styles.providerSummaryRow, { gap: spacing.sm }]}>
        <AppIcon
          name={!capabilityState.isClinicOnline ? 'cloudOff' : 'alert'}
          size={18}
          color="warningText"
        />
        <View style={styles.flexOne}>
          <ThemedText variant="bodyBold" color="warningText">
            {!capabilityState.isClinicOnline
              ? 'Clinic Currently Offline'
              : 'Online Booking Paused'}
          </ThemedText>
          <ThemedText variant="small" color="warningText" style={{ marginTop: 2 }}>
            {capabilityState.unavailableReason ||
              'Online rescheduling is temporarily unavailable for this clinic.'}
          </ThemedText>
        </View>
      </View>
    </View>
  ) : null;

  const scheduleSelectionSection = (
    <View style={{ gap: spacing.md }}>
      <BookingDateStrip
        now={now}
        selectedDate={selectedDate}
        isAtToday={isSameDay(selectedDate, todayManila)}
        isBookingPaused={isClinicBlocked}
        isLoadingSlots={isLoadingSlots}
        openSlotsCount={openSlots.length}
        availableDaysOfWeek={availableDaysOfWeek}
        checkedSlotCountsByDate={checkedSlotCountsByDate}
        maxAdvanceBookingDays={capabilityState.maxAdvanceBookingDays}
        topMargin={0}
        onSelectDate={(date) => {
          setSelectedDate(date);
          setSelectedSlotId(null);
        }}
      />

      {isClinicAssigned ? (
        <View
          style={{
            backgroundColor: isSameDateForClinicAssigned ? colors.warningBg : colors.primarySubtle,
            borderRadius: radii.lg,
            padding: spacing.md,
            gap: spacing.xs,
          }}
        >
          <View style={[styles.providerSummaryRow, { gap: spacing.sm }]}>
            <AppIcon
              name={isSameDateForClinicAssigned ? 'alert' : 'clock'}
              size={18}
              color={isSameDateForClinicAssigned ? 'warningText' : 'primaryText'}
            />
            <View style={styles.flexOne}>
              <ThemedText
                variant="bodyBold"
                color={isSameDateForClinicAssigned ? 'warningText' : 'primaryText'}
              >
                Clinic Assigns Doctor &amp; Time Slot
              </ThemedText>
              <ThemedText
                variant="small"
                color={isSameDateForClinicAssigned ? 'warningText' : 'textSecondary'}
                style={{ marginTop: 2 }}
              >
                {isSameDateForClinicAssigned
                  ? 'Select a different date from your current appointment to request a reschedule.'
                  : `Preferred date: ${format(selectedDate, 'EEEE, MMM d, yyyy')}. ${appointment.clinic.name} will assign an available practitioner and confirm your updated slot time.`}
              </ThemedText>
            </View>
          </View>
        </View>
      ) : (
        <BookingSlotGrid
          selectedDateKey={selectedDateKey}
          selectedPeriod={selectedPeriod}
          periodCounts={periodCounts}
          onSelectPeriod={setSelectedPeriod}
          filteredSlots={filteredSlots}
          selectedSlot={selectedSlot}
          recommendedSlotId={recommendedSlotId}
          consultationMode={isVirtualAppointment ? 'telehealth' : 'in_person'}
          durationMins={capabilityState.durationMinutes}
          isLoadingSlots={isLoadingSlots}
          isBookingPaused={isClinicBlocked}
          hideFilters={Boolean(slotError) || isClinicBlocked || !capabilityState.doctorIsOnDuty}
          showFastestBadge={false}
          showModeInSubtitle={false}
          unavailableIcon={
            slotError ? 'alert' : !capabilityState.doctorIsOnDuty ? 'calendarX' : 'clock'
          }
          unavailableTitle={
            slotError
              ? 'Unable to load time slots'
              : isClinicBlocked
                ? !capabilityState.isClinicOnline
                  ? 'Clinic offline'
                  : 'Online booking paused'
                : !capabilityState.doctorIsOnDuty
                  ? 'Provider unavailable on this date'
                  : undefined
          }
          unavailableMessage={
            slotError
              ? slotError
              : isClinicBlocked
                ? capabilityState.unavailableReason ||
                  'Please check back later or contact the clinic directly.'
                : !capabilityState.doctorIsOnDuty
                  ? capabilityState.nonAvailabilityReason ||
                    'Select another date on the calendar strip above.'
                  : 'Try selecting another date or time period.'
          }
          unavailableActionLabel={slotError ? 'Retry' : undefined}
          onUnavailableActionPress={
            slotError
              ? () => {
                  setSlotError(null);
                  setSlotRetryTick((n) => n + 1);
                }
              : undefined
          }
          onSelectSlot={(slot) => setSelectedSlotId(slot.id)}
        />
      )}
    </View>
  );

  const reasonSection = (
    <View style={[sectionDividerStyle, { gap: spacing.md }]}>
      <ThemedText variant="bodyMedium" color="text">
        Reason for Reschedule
        <ThemedText variant="bodyMedium" color="emergency"> *</ThemedText>
      </ThemedText>

      <View style={[styles.chipWrap, { gap: spacing.xs }]}>
        {RESCHEDULE_REASON_PRESETS.map((preset) => {
          const selected = reason.trim().toLowerCase() === preset.toLowerCase();
          return (
            <Chip
              key={preset}
              label={preset}
              size="sm"
              selected={selected}
              onPress={() => setReason(preset)}
            />
          );
        })}
      </View>

      <Input
        variant="filled"
        size="sm"
        multiline
        numberOfLines={3}
        maxLength={500}
        value={reason}
        onChangeText={setReason}
        placeholder="Or type another reason..."
        accessibilityLabel="Reason for reschedule"
        containerStyle={{ marginBottom: 0 }}
      />

      <ThemedText variant="caption" color="textMuted">
        Status resets to Pending until the clinic confirms your new schedule.
      </ThemedText>
    </View>
  );

  return (
    <SafeAreaView edges={[]} style={[styles.root, { backgroundColor: colors.background }]}>
      <CollapsibleHeader
        scrollY={scrollY}
        overlay
        alwaysShowTitle
        revealRange={[44, 88]}
        title="Reschedule Appointment"
        maxContentWidth={chromeMaxWidth}
        horizontalPadding={horizontalPadding}
        backAccessibilityLabel="Back to appointment details"
        onBackPress={handleBack}
      />

      <Animated.ScrollView
        style={[
          styles.flex,
          Platform.OS === 'web'
            ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle)
            : null,
        ]}
        overScrollMode="never"
        bounces={false}
        keyboardShouldPersistTaps="handled"
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
          useNativeDriver: Platform.OS !== 'web',
        })}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: horizontalPadding,
            paddingTop: insets.top + DETAIL_HEADER_OFFSET + spacing.xs,
            paddingBottom: spacing['2xl'],
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <DetailAmbientBackdrop height={insets.top + 220} />

        <View style={[styles.scrollInner, { maxWidth: chromeMaxWidth, gap: spacing.lg }]}>
          {isDesktop ? (
            <View style={[styles.desktopGrid, { gap: spacing['2xl'] }]}>
              <View style={[styles.primaryCol, { gap: spacing.md }]}>
                {blockedNoticeCard}
                {scheduleSelectionSection}
              </View>

              <View
                style={[
                  styles.secondaryCol,
                  { gap: spacing.lg },
                  Platform.OS === 'web'
                    ? ({
                        position: 'sticky',
                        top: DETAIL_HEADER_OFFSET + spacing.md,
                      } as unknown as ViewStyle)
                    : null,
                ]}
              >
                {currentAppointmentSection}
                {reasonSection}
              </View>
            </View>
          ) : (
            <View style={{ gap: spacing.xl }}>
              {currentAppointmentSection}
              {blockedNoticeCard}
              <View style={sectionDividerStyle}>{scheduleSelectionSection}</View>
              {reasonSection}
            </View>
          )}
        </View>
      </Animated.ScrollView>

      {/* Sticky Pill Footer Action Bar */}
      <View
        style={[
          styles.stickyFooterOuter,
          {
            backgroundColor: colors.card,
            borderTopColor: colors.borderLight,
            borderTopWidth: sizes.borderWidth,
            paddingHorizontal: horizontalPadding,
            paddingTop: spacing.md,
            paddingBottom: spacing.md + insets.bottom,
          },
        ]}
      >
        <View
          style={[
            styles.stickyFooterInner,
            isDesktop ? [styles.stickyFooterRow, { gap: spacing.xl }] : { gap: spacing.sm },
            { maxWidth: chromeMaxWidth },
          ]}
        >
          <View style={isDesktop ? [styles.flexOne, { gap: spacing.xxs }] : { gap: spacing.xxs }}>
            <ThemedText variant="captionMedium" color="textSecondary" truncate>
              {footerSummaryText}
            </ThemedText>
            {disabledReasonHint ? (
              <ThemedText variant="caption" color="warningText" truncate>
                {disabledReasonHint}
              </ThemedText>
            ) : null}
          </View>
          <Button
            label={isSaving ? 'Sending...' : 'Request Reschedule'}
            variant="primary"
            size="lg"
            shape="pill"
            disabled={!canSubmit || isSaving}
            loading={isSaving}
            fullWidth={!isDesktop}
            style={isDesktop ? styles.submitBtnDesktop : undefined}
            onPress={() => void handleSubmit()}
          />
        </View>
      </View>

      <HomeOfflinePillBanner
        isOnline={isOnline}
        bottomOffset={!isDesktop ? 96 : 88}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  flex: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  scrollContent: {
    position: 'relative',
    width: '100%',
  },
  scrollInner: {
    width: '100%',
    alignSelf: 'center',
  },
  desktopGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  primaryCol: {
    flex: 1,
    minWidth: 0,
  },
  secondaryCol: {
    width: 360,
    flexShrink: 0,
  },
  currentHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  providerSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  stickyFooterOuter: {
    width: '100%',
  },
  stickyFooterInner: {
    width: '100%',
    alignSelf: 'center',
  },
  stickyFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  submitBtnDesktop: {
    minWidth: 220,
    flexShrink: 0,
  },
});
