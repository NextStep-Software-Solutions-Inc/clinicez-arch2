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
import Button from '../ui/Button';
import Card from '../ui/Card';
import Chip from '../ui/Chip';
import { AppIcon } from '../ui/Icon';
import Input from '../ui/Input';
import { MotionCollapsible } from '../ui/Motion';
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
  service,
  isBookingPaused = false,
  quotaReason,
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
  onViewAppointments,
}: BookingReviewStepProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();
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
    ? 'membership'
    : isClinicOffline
      ? 'offline'
      : quotaReason
        ? 'quota'
        : bookingPaused
          ? 'paused'
          : null;

  const statusBanners = (
    <MotionCollapsible expanded={Boolean(highestPriorityBanner)}>
      <View style={{ paddingBottom: highestPriorityBanner ? spacing.lg : 0 }}>
        {highestPriorityBanner === 'membership' ? (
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
            <AppIcon name={restriction.membershipStatus === 'Pending' ? 'clock' : 'lock'} size={18} color="warningText" />
            <View style={styles.flexOne}>
              <ThemedText variant="bodyBold" color="warningText">
                Membership Required
              </ThemedText>
              <ThemedText variant="small" color="warningText" style={{ marginTop: spacing.xxs }}>
                {restriction.reason}
              </ThemedText>
            </View>
          </View>
        ) : highestPriorityBanner === 'offline' ? (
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
        ) : highestPriorityBanner === 'quota' ? (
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
                Booking Limit Reached
              </ThemedText>
              <ThemedText variant="small" color="warningText" style={{ marginTop: spacing.xxs }}>
                {quotaReason}
              </ThemedText>
              {onViewAppointments ? (
                <Button
                  label="Manage My Appointments"
                  size="sm"
                  variant="secondary"
                  onPress={onViewAppointments}
                  style={{ marginTop: spacing.xs, alignSelf: 'flex-start' }}
                />
              ) : null}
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
      selectedDate={selectedDate}
      selectedSlot={selectedSlot}
      consultationMode={consultationMode}
      durationMinutes={durationMinutes}
      onChangeTimeOrMode={onChangeTimeOrMode}
    />
  );

  const reasonCard = (
    <Card padding="lg">
      <View style={{ gap: spacing.md }}>
        <View>
          <ThemedText variant="h3" color="text">
            Visit Purpose &amp; Symptoms
          </ThemedText>
          <ThemedText variant="caption" color="textSecondary" style={{ marginTop: spacing.xxs }}>
            Planned visits only — for urgent emergencies, visit the nearest ER.
          </ThemedText>
        </View>

        <View>
          <ThemedText variant="captionBold" color="textSecondary" style={{ marginBottom: spacing.xs }}>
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
                  size="sm"
                  selected={active}
                  onPress={() => onChangeReasonForVisit(opt.label)}
                />
              );
            })}
          </View>
        </View>

        <Input
          label="Reason for Visit"
          value={reasonForVisit}
          onChangeText={onChangeReasonForVisit}
          placeholder="Select an option above or enter your visit purpose..."
          variant="filled"
          accessibilityLabel="Reason for visit"
        />

        <Input
          label="Chief Complaint / Symptoms (Optional)"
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
    </Card>
  );

  const costCard = (
    <BookingCostBreakdownCard
      doctor={doctor}
      service={service}
      selectedDate={selectedDate}
      consultationMode={consultationMode}
    />
  );

  const consentCard = (
    <Card
      padding="md"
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
          <ThemedText variant="smallBold" color="text">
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

      {privacyPolicyUrl || termsAndConditionsUrl ? (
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
    </Card>
  );

  const remindersCard = (
    <Card padding="md">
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
          <ThemedText variant="smallBold" color="text">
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
    </Card>
  );

  if (isDesktop) {
    return (
      <View style={styles.container}>
        {statusBanners}
        <View style={[styles.desktopGrid, { gap: spacing.xl }]}>
          <View style={[styles.primaryCol, { gap: spacing.lg }]}>
            {summaryCard}
            {reasonCard}
          </View>
          <View
            style={[
              styles.secondaryCol,
              { gap: spacing.lg },
              Platform.OS === 'web'
                ? ({ position: 'sticky', top: spacing.md } as unknown as ViewStyle)
                : null,
            ]}
          >
            {costCard}
            {consentCard}
            {remindersCard}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { gap: spacing.lg }]}>
      {statusBanners}
      {summaryCard}
      {reasonCard}
      {costCard}
      {consentCard}
      {remindersCard}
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
