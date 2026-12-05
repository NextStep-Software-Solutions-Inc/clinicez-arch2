import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { format } from 'date-fns';
import { useAppTheme } from '../../contexts/ThemeContext';
import { prefersReducedMotion } from '../../constants/motion';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import {
  resolveAvailableDaysOfWeek,
  resolveDoctorAffiliations,
} from '../../services/search/directorySearchService';
import {
  isManilaToday,
  isPastManilaSlot,
  selectRecommendedSlot,
} from '../../services/appointments/slotUtils';
import type { ClinicBookingCapabilitiesDto, DirectoryClinicDto, DirectoryDoctorDto } from '../../services/api/homeApi';
import type { AvailableSlot } from '../../services/appointments/types';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import { MotionCollapsible } from '../ui/Motion';
import ThemedText from '../ui/ThemedText';
import BookingDateStrip from './BookingDateStrip';
import BookingSelectedDoctorCard from './BookingSelectedDoctorCard';
import BookingSlotGrid from './BookingSlotGrid';
import {
  classifySlotPeriod,
  doctorHasTelehealthTag,
  resolveMembershipRestriction,
  type ConsultationMode,
  type TimeOfDayPeriod,
} from './bookingUtils';

export type { ConsultationMode, TimeOfDayPeriod };

export interface BookingSlotStepProps {
  doctor: DirectoryDoctorDto | null;
  clinic?: DirectoryClinicDto | null;
  isClinicAssigned?: boolean;
  capabilities?: ClinicBookingCapabilitiesDto | null;
  selectedClinicId?: string;
  onSelectClinic?: (clinicId: string) => void;
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  selectedSlot: AvailableSlot | null;
  onSelectSlot: (slot: AvailableSlot) => void;
  availableSlots: AvailableSlot[];
  isLoadingSlots?: boolean;
  checkedSlotCountsByDate?: ReadonlyMap<string, number>;
  consultationMode: ConsultationMode;
  onChangeConsultationMode: (mode: ConsultationMode) => void;
  serviceDurationMinutes?: number;
  quotaReason?: string | null;
  activeGlobalBookings?: number | null;
  maxGlobalBookings?: number | null;
  activeClinicBookings?: number | null;
  maxClinicBookings?: number | null;
  onRetryCapabilities?: () => void;
  onViewClinicInfo?: (clinicId: string) => void;
  onViewAppointments?: () => void;
  onChangeDoctor: () => void;
}

/** Step 2: 2-column desktop layout (calendar & slots left, sticky doctor card right); stacked mobile. */
function BookingSlotStepComponent({
  doctor,
  clinic,
  isClinicAssigned = false,
  capabilities,
  selectedClinicId,
  onSelectClinic,
  selectedDate,
  onSelectDate,
  selectedSlot,
  onSelectSlot,
  availableSlots,
  isLoadingSlots = false,
  checkedSlotCountsByDate,
  consultationMode,
  onChangeConsultationMode,
  serviceDurationMinutes = 30,
  quotaReason,
  activeGlobalBookings,
  maxGlobalBookings,
  activeClinicBookings,
  maxClinicBookings,
  onRetryCapabilities,
  onViewClinicInfo,
  onViewAppointments,
  onChangeDoctor,
}: BookingSlotStepProps) {
  const { colors, radii, shadows, sizes, spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();
  const [selectedPeriod, setSelectedPeriod] = useState<TimeOfDayPeriod>('morning');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [toggleWidth, setToggleWidth] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const selectedDateKey = useMemo(() => format(selectedDate, 'yyyy-MM-dd'), [selectedDate]);
  const affiliations = useMemo(() => (doctor ? resolveDoctorAffiliations(doctor) : []), [doctor]);
  const activeClinicId = selectedClinicId ?? doctor?.clinicId ?? clinic?.id ?? '';
  const activeAffiliation = useMemo(
    () => affiliations.find((a) => a.clinicId === activeClinicId) ?? affiliations[0] ?? null,
    [affiliations, activeClinicId],
  );
  const availableDaysOfWeek = useMemo(
    () =>
      isClinicAssigned
        ? new Set<number>()
        : resolveAvailableDaysOfWeek(activeAffiliation?.availabilities),
    [activeAffiliation?.availabilities, isClinicAssigned],
  );
  const isBookingPaused =
    (doctor ? !doctor.clinicSupportsAppointments : Boolean(clinic && !clinic.supportsAppointments)) ||
    Boolean(capabilities && capabilities.clinicId === activeClinicId && !capabilities.isOnlineBookingEnabled);
  const membershipRestriction = useMemo(
    () => resolveMembershipRestriction(clinic, capabilities, activeClinicId),
    [activeClinicId, capabilities, clinic],
  );
  const isClinicOffline =
    capabilities && capabilities.clinicId === activeClinicId
      ? !capabilities.isClinicOnline
      : clinic?.isClinicOnline === false;
  const supportsTeleconsult = doctor
    ? doctorHasTelehealthTag(doctor, clinic, capabilities)
    : Boolean(
        capabilities && capabilities.clinicId === activeClinicId
          ? capabilities.supportsTeleconsult
          : clinic?.supportsTeleconsult,
      );
  const activeModeIndex = consultationMode === 'telehealth' && supportsTeleconsult ? 1 : 0;
  const slideAnim = useRef(new Animated.Value(activeModeIndex)).current;

  useEffect(() => {
    if (prefersReducedMotion()) {
      slideAnim.setValue(activeModeIndex);
      return;
    }
    Animated.spring(slideAnim, {
      toValue: activeModeIndex,
      useNativeDriver: true,
      stiffness: 320,
      damping: 28,
      mass: 0.85,
    }).start();
  }, [activeModeIndex, slideAnim]);

  const segmentWidth =
    toggleWidth > 0 ? Math.max(0, (toggleWidth - spacing.xs * 3) / 2) : 0;
  const slideTranslateX = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, segmentWidth + spacing.xs],
  });
  const rawAdvanceDays =
    capabilities && capabilities.clinicId === activeClinicId && capabilities.maxAdvanceBookingDays
      ? capabilities.maxAdvanceBookingDays
      : clinic?.maxAdvanceBookingDays ?? 30;
  const maxAdvanceBookingDays =
    typeof rawAdvanceDays === 'number' && rawAdvanceDays >= 1 && rawAdvanceDays <= 365
      ? Math.floor(rawAdvanceDays)
      : 30;
  const effectiveDurationMins =
    capabilities && capabilities.clinicId === activeClinicId && capabilities.defaultSlotDurationMinutes > 0
      ? capabilities.defaultSlotDurationMinutes
      : serviceDurationMinutes > 0
        ? serviceDurationMinutes
        : 30;

  const openSlots = useMemo(
    () =>
      availableSlots
        .filter((s) => s.available !== false && !isPastManilaSlot(selectedDateKey, s.time, now))
        .sort((a, b) => a.time.localeCompare(b.time)),
    [availableSlots, now, selectedDateKey],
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
  const recommendedSlotId = useMemo(
    () => selectRecommendedSlot(openSlots)?.id ?? null,
    [openSlots],
  );

  const modes: Array<{
    key: ConsultationMode;
    label: string;
    icon: 'hospital' | 'video';
    disabled: boolean;
  }> = [
    { key: 'in_person', label: 'In-Person Visit', icon: 'hospital', disabled: false },
    {
      key: 'telehealth',
      label: 'Telehealth Video',
      icon: 'video',
      disabled: !supportsTeleconsult,
    },
  ];

  const isClinicBlocked = isBookingPaused || isClinicOffline || membershipRestriction.isRestricted;

  const doctorCard = (
    <BookingSelectedDoctorCard
      doctor={doctor}
      clinic={clinic}
      isClinicAssigned={isClinicAssigned}
      affiliations={affiliations}
      activeClinicId={activeClinicId}
      isBookingPaused={isBookingPaused}
      isClinicOffline={isClinicOffline}
      onSelectClinic={onSelectClinic}
      onChangeDoctor={onChangeDoctor}
    />
  );

  const highestPriorityNotice = membershipRestriction.isRestricted
    ? 'membership'
    : quotaReason
      ? 'quota'
      : null;

  const activeClinicName =
    activeAffiliation?.clinicName || doctor?.clinicName || clinic?.name || 'Clinic';
  const hasClinicQuota =
    typeof activeClinicBookings === 'number' && typeof maxClinicBookings === 'number';
  const hasGlobalQuota =
    typeof activeGlobalBookings === 'number' && typeof maxGlobalBookings === 'number';
  const isClinicLimitReached =
    hasClinicQuota && activeClinicBookings >= maxClinicBookings;
  const compactQuotaSummary = isClinicLimitReached
    ? `Cancel or complete an existing visit at ${activeClinicName} to book another. You can still browse slots.`
    : 'Cancel or complete an existing appointment to book another. You can still browse slots.';

  const statusBanners = (
    <MotionCollapsible expanded={Boolean(highestPriorityNotice)}>
      <View style={{ paddingTop: isDesktop ? 0 : spacing.md }}>
        {highestPriorityNotice === 'membership' ? (
          <Card
            padding="md"
            style={{
              backgroundColor: colors.warningBg,
              borderColor: colors.warningBorder,
            }}
          >
            <View style={[styles.bannerRow, { gap: spacing.sm }]}>
              <AppIcon
                name={membershipRestriction.membershipStatus === 'Pending' ? 'clock' : 'lock'}
                size={18}
                color="warningText"
              />
              <View style={styles.flexOne}>
                <ThemedText variant="bodyBold" color="warningText">
                  {membershipRestriction.membershipStatus === 'Pending'
                    ? 'Clinic Membership Pending Approval'
                    : 'Clinic Membership Required'}
                </ThemedText>
                <ThemedText variant="small" color="warningText" style={{ marginTop: spacing.xxs }}>
                  {membershipRestriction.reason}
                </ThemedText>
                <View style={[styles.bannerActions, { marginTop: spacing.sm, gap: spacing.xs }]}>
                  {onViewClinicInfo ? (
                    <Button
                      label="View Clinic & Join"
                      variant="secondary"
                      size="sm"
                      shape="pill"
                      iconRight="arrowRight"
                      onPress={() => onViewClinicInfo(activeClinicId)}
                    />
                  ) : null}
                  <Button
                    label="Choose Another Clinic"
                    variant="outline"
                    size="sm"
                    shape="pill"
                    onPress={onChangeDoctor}
                  />
                </View>
              </View>
            </View>
          </Card>
        ) : highestPriorityNotice === 'quota' ? (
          <Card
            padding="md"
            style={{
              backgroundColor: colors.warningBg,
              borderColor: colors.warningBorder,
              gap: spacing.sm,
            }}
          >
            <View style={[styles.bannerRow, { gap: spacing.sm }]}>
              <AppIcon name="alert" size={18} color="warningText" />
              <View style={styles.flexOne}>
                <ThemedText variant="bodyBold" color="warningText">
                  Booking Limit Reached
                </ThemedText>
                <ThemedText variant="small" color="warningText" style={{ marginTop: spacing.xxs }}>
                  {compactQuotaSummary}
                </ThemedText>
              </View>
            </View>

            {hasClinicQuota || hasGlobalQuota ? (
              <View style={[styles.quotaSplitRow, { gap: spacing.xs }]}>
                {hasClinicQuota ? (
                  <View
                    style={[
                      styles.quotaSplitCell,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.warningBorder,
                        borderWidth: sizes.borderWidth,
                        borderRadius: radii.md,
                        paddingVertical: spacing.xs,
                        paddingHorizontal: spacing.sm,
                      },
                    ]}
                  >
                    <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
                      Clinic Limit
                    </ThemedText>
                    <ThemedText variant="bodyBold" color="warningText" numberOfLines={1}>
                      {`${activeClinicBookings} / ${maxClinicBookings}`}
                    </ThemedText>
                  </View>
                ) : null}

                {hasGlobalQuota ? (
                  <View
                    style={[
                      styles.quotaSplitCell,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.warningBorder,
                        borderWidth: sizes.borderWidth,
                        borderRadius: radii.md,
                        paddingVertical: spacing.xs,
                        paddingHorizontal: spacing.sm,
                      },
                    ]}
                  >
                    <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
                      All Clinics
                    </ThemedText>
                    <ThemedText variant="bodyBold" color="warningText" numberOfLines={1}>
                      {`${activeGlobalBookings} / ${maxGlobalBookings}`}
                    </ThemedText>
                  </View>
                ) : null}
              </View>
            ) : null}

            {onViewAppointments ? (
              <Button
                label="Manage My Appointments"
                variant="secondary"
                size="sm"
                shape="pill"
                fullWidth
                onPress={onViewAppointments}
              />
            ) : null}
          </Card>
        ) : null}
      </View>
    </MotionCollapsible>
  );

  const scheduleControls = (
    <View>

      {!isClinicBlocked ? (
        <View
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - toggleWidth) > 0.5) {
              setToggleWidth(w);
            }
          }}
          style={[
            styles.modeToggleContainer,
            {
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.xl,
              padding: spacing.xs,
              marginTop: isDesktop ? 0 : spacing.sm,
              gap: spacing.xs,
            },
          ]}
        >
          {segmentWidth > 0 ? (
            <Animated.View
              testID="booking-mode-sliding-pill"
              pointerEvents="none"
              style={[
                styles.modeSlidingPill,
                {
                  top: spacing.xs,
                  bottom: spacing.xs,
                  left: spacing.xs,
                  width: segmentWidth,
                  backgroundColor: colors.card,
                  borderColor: colors.primary,
                  borderWidth: sizes.borderWidth,
                  borderRadius: radii.lg,
                  transform: [{ translateX: slideTranslateX }],
                },
                shadows.sm,
              ]}
            />
          ) : null}
          {modes.map((m) => {
            const isDisabled = m.disabled;
            const isSelected = !isDisabled && consultationMode === m.key;
            const showFallbackPill = segmentWidth === 0 && isSelected;
            return (
              <Pressable
                key={m.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: isSelected, disabled: isDisabled }}
                accessibilityLabel={
                  isDisabled ? `${m.label} (Unavailable at this clinic)` : m.label
                }
                disabled={isDisabled}
                {...(Platform.OS === 'web'
                  ? ({
                      'aria-selected': isSelected,
                      'aria-disabled': isDisabled,
                      title: isDisabled
                        ? 'Teleconsultation is not enabled at this clinic'
                        : undefined,
                    } as Record<string, unknown>)
                  : {})}
                onPress={() => {
                  if (!isDisabled) onChangeConsultationMode(m.key);
                }}
                style={(state) => {
                  const s = state as { pressed: boolean; focused?: boolean };
                  return [
                    styles.modeTab,
                    {
                      borderRadius: radii.lg,
                      backgroundColor: showFallbackPill ? colors.card : colors.transparent,
                      borderColor: showFallbackPill ? colors.primary : colors.transparent,
                      borderWidth: sizes.borderWidth,
                      opacity: isDisabled ? 0.48 : s.pressed ? 0.85 : 1,
                    },
                    showFallbackPill ? shadows.sm : null,
                    Platform.OS === 'web'
                      ? ({
                          cursor: isDisabled ? 'not-allowed' : 'pointer',
                          outlineStyle: 'none',
                          outlineWidth: 0,
                          transition: 'color 140ms ease, opacity 140ms ease',
                        } as unknown as ViewStyle)
                      : null,
                  ];
                }}
              >
                <AppIcon
                  name={m.icon}
                  size={16}
                  color={isSelected ? 'primary' : isDisabled ? 'textMuted' : 'textSecondary'}
                />
                <ThemedText
                  variant={isSelected ? 'smallBold' : 'small'}
                  color={isSelected ? 'primaryText' : isDisabled ? 'textMuted' : 'textSecondary'}
                  style={{ marginLeft: spacing.xs }}
                  truncate
                >
                  {m.label}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {!isClinicBlocked ? (
        <BookingDateStrip
          now={now}
          selectedDate={selectedDate}
          isAtToday={isManilaToday(selectedDate, now)}
          isBookingPaused={isBookingPaused || isClinicOffline || membershipRestriction.isRestricted}
          isLoadingSlots={isLoadingSlots}
          openSlotsCount={openSlots.length}
          availableDaysOfWeek={availableDaysOfWeek}
          checkedSlotCountsByDate={checkedSlotCountsByDate}
          maxAdvanceBookingDays={maxAdvanceBookingDays}
          onSelectDate={onSelectDate}
        />
      ) : null}

      {!isClinicBlocked && isClinicAssigned ? (
        <Card
          padding="lg"
          testID="booking-clinic-assigns-slot-card"
          style={{
            marginTop: spacing.xl,
            backgroundColor: colors.primarySubtle,
            borderColor: colors.primaryBorder,
          }}
        >
          <View style={[styles.bannerRow, { gap: spacing.md }]}>
            <View
              style={[
                styles.assignSlotIconBox,
                {
                  backgroundColor: colors.card,
                  borderRadius: radii.lg,
                  borderColor: colors.primaryBorder,
                  borderWidth: sizes.borderWidth,
                },
              ]}
            >
              <AppIcon name="clock" size={20} color="primary" />
            </View>
            <View style={styles.flexOne}>
              <ThemedText variant="h3" color="text">
                Clinic Assigns Doctor &amp; Time Slot
              </ThemedText>
              <ThemedText variant="small" color="textSecondary" style={{ marginTop: spacing.xs }}>
                Preferred date: {format(selectedDate, 'EEEE, MMM d, yyyy')}. Because time slots belong to specific doctors, {activeClinicName} will assign an available provider and confirm your exact appointment time—or move it to the closest available date if needed.
              </ThemedText>
            </View>
          </View>
        </Card>
      ) : (
        <BookingSlotGrid
          selectedDateKey={selectedDateKey}
          selectedPeriod={selectedPeriod}
          periodCounts={periodCounts}
          onSelectPeriod={setSelectedPeriod}
          filteredSlots={filteredSlots}
          selectedSlot={selectedSlot}
          recommendedSlotId={recommendedSlotId}
          consultationMode={consultationMode}
          durationMins={effectiveDurationMins}
          isLoadingSlots={isLoadingSlots}
          isBookingPaused={isBookingPaused || isClinicOffline || membershipRestriction.isRestricted}
          hideFilters={isClinicBlocked}
          unavailableIcon={
            membershipRestriction.isRestricted
              ? membershipRestriction.membershipStatus === 'Pending'
                ? 'clock'
                : 'lock'
              : isClinicOffline
                ? 'cloudOff'
                : isBookingPaused
                  ? 'alert'
                  : 'clock'
          }
          unavailableTitle={
            membershipRestriction.isRestricted
              ? 'Membership Required'
              : isClinicOffline
                ? 'Clinic Currently Offline'
                : isBookingPaused
                  ? 'Online Booking Paused'
                  : capabilities?.isDoctorOnDuty === false && openSlots.length === 0
                    ? 'Doctor Not Scheduled'
                    : undefined
          }
          unavailableMessage={
            membershipRestriction.isRestricted
              ? membershipRestriction.reason
              : isClinicOffline
                ? capabilities?.unavailableReason || 'Reconnect or try again once the clinic is back online.'
                : isBookingPaused
                  ? 'This clinic has temporarily paused online booking. Please choose another clinic.'
                  : capabilities?.nonAvailabilityReason || undefined
          }
          unavailableActionLabel={
            !membershipRestriction.isRestricted && isClinicOffline && onRetryCapabilities
              ? 'Retry Connection'
              : undefined
          }
          onUnavailableActionPress={
            !membershipRestriction.isRestricted && isClinicOffline ? onRetryCapabilities : undefined
          }
          onSelectSlot={onSelectSlot}
        />
      )}
    </View>
  );

  if (isDesktop) {
    return (
      <View style={[styles.desktopGrid, { gap: spacing.xl }]}>
        <View style={styles.primaryCol}>{scheduleControls}</View>
        <View
          style={[
            styles.secondaryCol,
            { gap: spacing.md },
            Platform.OS === 'web'
              ? ({ position: 'sticky', top: spacing.md } as unknown as ViewStyle)
              : null,
          ]}
        >
          {doctorCard}
          {statusBanners}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {doctorCard}
      {statusBanners}
      {scheduleControls}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  desktopGrid: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  primaryCol: {
    flex: 1,
    minWidth: 0,
  },
  secondaryCol: {
    width: 340,
    flexShrink: 0,
  },
  modeToggleContainer: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
  },
  modeSlidingPill: {
    position: 'absolute',
    zIndex: 0,
  },
  modeTab: {
    flex: 1,
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  quotaSplitRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  quotaSplitCell: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  bannerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  assignSlotIconBox: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});

export const BookingSlotStep = memo(BookingSlotStepComponent);
export default BookingSlotStep;
