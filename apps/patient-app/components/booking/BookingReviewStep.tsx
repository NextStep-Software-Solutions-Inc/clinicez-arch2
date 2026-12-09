import React, { memo } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type {
  ClinicBookingCapabilitiesDto,
  DirectoryClinicDto,
  DirectoryDoctorDto,
  DirectoryServiceDto,
} from '../../services/api/homeApi';
import type { AvailableSlot } from '../../services/appointments/types';
import Card from '../ui/Card';
import Chip from '../ui/Chip';
import { AppIcon } from '../ui/Icon';
import Input from '../ui/Input';
import { MotionCollapsible } from '../ui/Motion';
import { Skeleton } from '../ui/Skeleton';
import ThemedText from '../ui/ThemedText';
import BookingCostBreakdownCard from './BookingCostBreakdownCard';
import BookingReviewSummaryCard from './BookingReviewSummaryCard';
import {
  BOOKING_VISIT_REASON_OPTIONS,
  resolveMembershipRestriction,
  type ConsultationMode,
} from './bookingUtils';

export interface BookingReviewStepProps {
  doctor: DirectoryDoctorDto | null;
  clinic?: DirectoryClinicDto | null;
  isClinicAssigned?: boolean;
  capabilities?: ClinicBookingCapabilitiesDto | null;
  isLoadingCapabilities?: boolean;
  service?: DirectoryServiceDto | null;
  isBookingPaused?: boolean;
  quotaReason?: string | null;
  privacyPolicyUrl?: string | null;
  termsAndConditionsUrl?: string | null;
  selectedDate: Date;
  selectedSlot: AvailableSlot | null;
  consultationMode: ConsultationMode;
  reasonForVisit: string;
  onChangeReasonForVisit: (value: string) => void;
  chiefComplaint: string;
  onChangeChiefComplaint: (value: string) => void;
  termsAccepted: boolean;
  onToggleTermsAccepted: () => void;
  sendReminders: boolean;
  onToggleSendReminders: () => void;
  onChangeTimeOrMode: () => void;
  onViewAppointments?: () => void;
}

/** Step 3: 2-column desktop review (details left, cost, consent & reminders right); stacked on mobile. */
function BookingReviewStepComponent({
  doctor,
  clinic,
  isClinicAssigned = false,
  capabilities,
  isLoadingCapabilities = false,
  service,
  isBookingPaused = false,
  quotaReason: _quotaReason,
  privacyPolicyUrl,
  termsAndConditionsUrl,
  selectedDate,
  selectedSlot,
  consultationMode,
  reasonForVisit,
  onChangeReasonForVisit,
  chiefComplaint,
  onChangeChiefComplaint,
  termsAccepted,
  onToggleTermsAccepted,
  sendReminders,
  onToggleSendReminders,
  onChangeTimeOrMode,
  onViewAppointments: _onViewAppointments,
}: BookingReviewStepProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const facilityName = clinic?.name || doctor?.clinicName || 'Selected Clinic';
  const activeClinicId = clinic?.id ?? doctor?.clinicId;
  const bookingPaused = Boolean(
    isBookingPaused || (clinic ? !clinic.supportsAppointments : doctor ? !doctor.clinicSupportsAppointments : false),
  );
  const restriction = resolveMembershipRestriction(clinic, capabilities, activeClinicId);
  const isClinicOffline =
    capabilities && activeClinicId && capabilities.clinicId === activeClinicId
      ? !capabilities.isClinicOnline
      : clinic?.isClinicOnline === false;
  const durationMinutes =
    capabilities && capabilities.defaultSlotDurationMinutes > 0
      ? capabilities.defaultSlotDurationMinutes
      : service?.durationMinutes && service.durationMinutes > 0
        ? service.durationMinutes
        : 30;

  const openPolicyUrl = (url?: string | null) => {
    if (!url) return;
    void Linking.openURL(url).catch(() => {});
  };

  const highestPriorityBanner = restriction.isRestricted
    ? null
    : isClinicOffline
      ? 'offline'
      : bookingPaused
        ? 'paused'
        : null;

  const statusBanners = (
    <MotionCollapsible expanded={Boolean(highestPriorityBanner) && !isLoadingCapabilities}>
      <View style={{ paddingBottom: highestPriorityBanner ? spacing.lg : 0 }}>
        {highestPriorityBanner === 'offline' ? (
          <View
            style={[
              styles.pausedBanner,
              {
                backgroundColor: colors.warningBg,
                borderColor: colors.warningBorder,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.xl,
                padding: spacing.lg,
                gap: spacing.sm,
              },
            ]}
          >
            <AppIcon name="cloudOff" size={18} color="warningText" />
            <View style={styles.flexOne}>
              <ThemedText variant="bodyBold" color="warningText">
                Clinic Currently Offline
              </ThemedText>
              <ThemedText variant="small" color="warningText" style={{ marginTop: spacing.xxs }}>
                {capabilities?.unavailableReason ||
                  `${facilityName} is offline right now and cannot receive online bookings.`}
              </ThemedText>
            </View>
          </View>
        ) : highestPriorityBanner === 'paused' ? (
          <View
            style={[
              styles.pausedBanner,
              {
                backgroundColor: colors.warningBg,
                borderColor: colors.warningBorder,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.xl,
                padding: spacing.lg,
                gap: spacing.sm,
              },
            ]}
          >
            <AppIcon name="alert" size={18} color="warningText" />
            <View style={styles.flexOne}>
              <ThemedText variant="bodyBold" color="warningText">
                Booking Paused
              </ThemedText>
              <ThemedText variant="small" color="warningText" style={{ marginTop: spacing.xxs }}>
                Online booking is currently paused for {facilityName}. Choose another clinic or check
                back later.
              </ThemedText>
            </View>
          </View>
        ) : null}
      </View>
    </MotionCollapsible>
  );

  const summaryCard = (
    <BookingReviewSummaryCard
      doctor={doctor}
      clinic={clinic}
      isClinicAssigned={isClinicAssigned}
      isLoadingCapabilities={isLoadingCapabilities}
      selectedDate={selectedDate}
      selectedSlot={selectedSlot}
      consultationMode={consultationMode}
      durationMinutes={durationMinutes}
      onChangeTimeOrMode={onChangeTimeOrMode}
    />
  );

  const reasonSection = (
    <View
      testID="booking-visit-purpose-section"
      style={{
        borderTopWidth: sizes.borderWidth,
        borderTopColor: colors.borderLight,
        paddingTop: spacing.xl,
        gap: spacing.md,
      }}
    >
      <View>
        <ThemedText variant="h3" color="text">
          Visit Purpose &amp; Symptoms
        </ThemedText>
        <ThemedText variant="caption" color="textSecondary" style={{ marginTop: spacing.xxs }}>
          Planned visits only — for urgent emergencies, visit the nearest ER.
        </ThemedText>
      </View>

      <View>
        <ThemedText variant="captionMedium" color="textSecondary" style={{ marginBottom: spacing.xs }}>
          Quick Reason Options
        </ThemedText>
        <View style={[styles.chipWrap, { gap: spacing.xs }]}>
          {BOOKING_VISIT_REASON_OPTIONS.map((opt) => {
            const active = reasonForVisit.trim().toLowerCase() === opt.label.toLowerCase();
            return (
              <Chip
                key={opt.key}
                label={opt.label}
                icon={opt.icon}
                size={isCompact ? 'xs' : 'sm'}
                selected={active}
                onPress={() => onChangeReasonForVisit(opt.label)}
              />
            );
          })}
        </View>
      </View>

      <Input
        label="Reason for Visit"
        size="sm"
        value={reasonForVisit}
        onChangeText={onChangeReasonForVisit}
        placeholder="Select an option above or enter your visit purpose..."
        variant="filled"
        accessibilityLabel="Reason for visit"
      />

      <Input
        label="Chief Complaint / Symptoms (Optional)"
        size="sm"
        value={chiefComplaint}
        onChangeText={onChangeChiefComplaint}
        placeholder="Optional: describe symptoms, duration, or questions to help your doctor prepare..."
        multiline
        maxLength={1000}
        variant="filled"
        accessibilityLabel="Chief complaint or symptoms"
      />
      <ThemedText variant="caption" color="textSecondary">
        Shared securely only with this clinic for your upcoming consultation.
      </ThemedText>
    </View>
  );

  const costCard = (
    <BookingCostBreakdownCard
      doctor={doctor}
      service={service}
      selectedDate={selectedDate}
      consultationMode={consultationMode}
    />
  );

  const consentAndRemindersCard = (
    <Card
      padding="md"
      testID="booking-consent-reminders-card"
      style={{
        borderColor: termsAccepted ? colors.primaryBorder : colors.border,
        backgroundColor: termsAccepted ? colors.surface : colors.card,
      }}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: termsAccepted }}
        accessibilityLabel="Accept clinic booking terms and conditions"
        {...(Platform.OS === 'web'
          ? ({ 'aria-checked': termsAccepted } as Record<string, unknown>)
          : {})}
        onPress={onToggleTermsAccepted}
        style={(state) => {
          const s = state as { pressed: boolean; focused?: boolean };
          return [
            styles.remindersRow,
            {
              borderRadius: radii.md,
              padding: spacing.xs,
              gap: spacing.sm,
              opacity: s.pressed ? 0.85 : 1,
            },
            Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
            Platform.OS === 'web' && s.focused
              ? ({
                  outlineColor: colors.focusRing,
                  outlineWidth: 2,
                  outlineOffset: 2,
                  outlineStyle: 'solid',
                } as unknown as ViewStyle)
              : null,
          ];
        }}
      >
        <View
          style={[
            styles.optionIconBox,
            {
              backgroundColor: termsAccepted ? colors.primaryLight : colors.surfaceSubtle,
              borderRadius: radii.md,
            },
          ]}
        >
          <AppIcon name="shieldCheck" size={18} color={termsAccepted ? 'primary' : 'textSecondary'} />
        </View>
        <View style={styles.flexOne}>
          <ThemedText variant="smallMedium" color="text">
            Accept Clinic Booking Terms &amp; Conditions *
          </ThemedText>
          <ThemedText variant="caption" color="textSecondary" style={{ marginTop: spacing.xxs }}>
            I confirm these appointment details are accurate and agree to {facilityName}&apos;s booking &amp; privacy policies.
          </ThemedText>
        </View>

        <View
          style={[
            styles.checkbox,
            {
              borderRadius: radii.xs,
              backgroundColor: termsAccepted ? colors.primary : colors.card,
              borderColor: termsAccepted ? colors.primary : colors.borderDark,
              borderWidth: sizes.borderWidth,
            },
          ]}
        >
          {termsAccepted ? (
            <AppIcon name="check" size={12} color="onPrimary" strokeWidth={2.5} />
          ) : null}
        </View>
      </Pressable>

      {isLoadingCapabilities && !privacyPolicyUrl && !termsAndConditionsUrl ? (
        <Skeleton
          width={160}
          height={12}
          style={{ marginTop: spacing.xs, marginHorizontal: spacing.xs }}
        />
      ) : privacyPolicyUrl || termsAndConditionsUrl ? (
        <View style={[styles.policyLinksRow, { marginTop: spacing.xs, paddingHorizontal: spacing.xs, gap: spacing.md }]}>
          {termsAndConditionsUrl ? (
            <Pressable accessibilityRole="link" onPress={() => openPolicyUrl(termsAndConditionsUrl)}>
              <ThemedText variant="captionBold" color="primaryText">
                Terms &amp; Conditions
              </ThemedText>
            </Pressable>
          ) : null}
          {privacyPolicyUrl ? (
            <Pressable accessibilityRole="link" onPress={() => openPolicyUrl(privacyPolicyUrl)}>
              <ThemedText variant="captionBold" color="primaryText">
                Privacy Policy
              </ThemedText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View
        style={{
          borderTopWidth: sizes.borderWidth,
          borderTopColor: colors.borderLight,
          marginTop: spacing.sm,
          paddingTop: spacing.sm,
        }}
      >
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: sendReminders }}
          accessibilityLabel="Appointment reminders"
          {...(Platform.OS === 'web'
            ? ({ 'aria-checked': sendReminders } as Record<string, unknown>)
            : {})}
          onPress={onToggleSendReminders}
          style={(state) => {
            const s = state as { pressed: boolean; focused?: boolean };
            return [
              styles.remindersRow,
              {
                borderRadius: radii.md,
                padding: spacing.xs,
                gap: spacing.sm,
                opacity: s.pressed ? 0.85 : 1,
              },
              Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
              Platform.OS === 'web' && s.focused
                ? ({
                    outlineColor: colors.focusRing,
                    outlineWidth: 2,
                    outlineOffset: 2,
                    outlineStyle: 'solid',
                  } as unknown as ViewStyle)
                : null,
            ];
          }}
        >
          <View
            style={[
              styles.optionIconBox,
              {
                backgroundColor: sendReminders ? colors.primaryLight : colors.surfaceSubtle,
                borderRadius: radii.md,
              },
            ]}
          >
            <AppIcon
              name="notifications"
              size={18}
              color={sendReminders ? 'primary' : 'textSecondary'}
            />
          </View>
          <View style={styles.flexOne}>
            <ThemedText variant="smallMedium" color="text">
              Appointment reminders
            </ThemedText>
            <ThemedText variant="caption" color="textSecondary" style={{ marginTop: spacing.xxs }}>
              Sends in-app &amp; push updates 24h &amp; 2h before consultation
            </ThemedText>
          </View>

          <View
            style={[
              styles.checkbox,
              {
                borderRadius: radii.xs,
                backgroundColor: sendReminders ? colors.primary : colors.card,
                borderColor: sendReminders ? colors.primary : colors.borderDark,
                borderWidth: sizes.borderWidth,
              },
            ]}
          >
            {sendReminders ? (
              <AppIcon name="check" size={12} color="onPrimary" strokeWidth={2.5} />
            ) : null}
          </View>
        </Pressable>
      </View>
    </Card>
  );

  if (isDesktop) {
    return (
      <View style={styles.container}>
        {statusBanners}
        <View style={[styles.desktopGrid, { gap: spacing.xl }]}>
          <View style={[styles.primaryCol, { gap: spacing.xl }]}>
            {summaryCard}
            {reasonSection}
          </View>
          <View
            style={[
              styles.secondaryCol,
              { gap: spacing.xl },
              Platform.OS === 'web'
                ? ({ position: 'sticky', top: spacing.md } as unknown as ViewStyle)
                : null,
            ]}
          >
            {costCard}
            {consentAndRemindersCard}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { gap: spacing.xl }]}>
      {statusBanners}
      {summaryCard}
      {reasonSection}
      <View
        style={{
          borderTopWidth: sizes.borderWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
        }}
      >
        {costCard}
      </View>
      {consentAndRemindersCard}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  pausedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  desktopGrid: {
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
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  remindersRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  optionIconBox: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  checkbox: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  policyLinksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});

export const BookingReviewStep = memo(BookingReviewStepComponent);
export default BookingReviewStep;
