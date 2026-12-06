import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { DirectoryDoctorDto } from '../../services/api/homeApi';
import Button from '../ui/Button';
import { AppIcon } from '../ui/Icon';
import { Skeleton } from '../ui/Skeleton';
import ThemedText from '../ui/ThemedText';
import {
  formatDoctorDisplayName,
  type BookingStep,
  type ConsultationMode,
} from './bookingUtils';

export interface BookingStickyFooterProps {
  currentStep: BookingStep;
  selectedDoctor: DirectoryDoctorDto | null;
  hasSelectedClinic?: boolean;
  isClinicAssigned?: boolean;
  selectedClinicName?: string | null;
  clinicSupportsAppointments?: boolean;
  isBookingPaused?: boolean;
  isClinicOffline?: boolean;
  isMembershipRestricted?: boolean;
  membershipStatus?: string | null;
  isQuotaBlocked?: boolean;
  activeClinicBookings?: number | null;
  maxClinicBookings?: number | null;
  quotaReason?: string | null;
  isLoadingCapabilities?: boolean;
  isLoadingSlots?: boolean;
  termsAccepted?: boolean;
  selectedSlotSummary: string | null;
  formattedCopay: string;
  consultationMode?: ConsultationMode;
  isSubmitting: boolean;
  maxContentWidth?: number;
  horizontalPadding?: number;
  onProceedStep1: () => void;
  onProceedStep2: () => void;
  onProceedStep3?: () => void;
  onConfirmAndBook: () => void;
  onRequestJoinClinic?: () => void;
}

/** Sticky `@ui` footer bar: full-width workstation row on desktop, adaptive stack on mobile. */
function BookingStickyFooterComponent({
  currentStep,
  selectedDoctor,
  hasSelectedClinic,
  isClinicAssigned = false,
  selectedClinicName,
  clinicSupportsAppointments,
  isBookingPaused = false,
  isClinicOffline = false,
  isMembershipRestricted = false,
  membershipStatus = null,
  isQuotaBlocked = false,
  activeClinicBookings,
  maxClinicBookings,
  quotaReason,
  isLoadingCapabilities = false,
  isLoadingSlots = false,
  termsAccepted = false,
  selectedSlotSummary,
  formattedCopay,
  consultationMode = 'in_person',
  isSubmitting,
  maxContentWidth,
  horizontalPadding,
  onProceedStep1,
  onProceedStep2,
  onProceedStep3,
  onConfirmAndBook,
  onRequestJoinClinic,
}: BookingStickyFooterProps) {
  const { colors, sizes, spacing } = useAppTheme();
  const { isDesktop, width } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, spacing.md);
  const isWorkstation = isDesktop || width >= 768;
  const isVeryNarrow = width < 360;

  const clinicChosen = Boolean(hasSelectedClinic ?? selectedClinicName);
  const bookingPaused = Boolean(
    isBookingPaused ||
      (selectedDoctor
        ? !selectedDoctor.clinicSupportsAppointments
        : clinicChosen && clinicSupportsAppointments === false),
  );
  const hasStep1Selection = clinicChosen;
  const hasStep2Selection = Boolean(selectedDoctor || isClinicAssigned);
  const isFooterSummaryLoading = Boolean(
    isLoadingCapabilities || (currentStep === 3 && !isClinicAssigned && isLoadingSlots),
  );
  const step1Blocked = Boolean(
    !hasStep1Selection || bookingPaused || isMembershipRestricted || isClinicOffline || isLoadingCapabilities,
  );
  const step2Blocked = Boolean(
    !hasStep2Selection || bookingPaused || isMembershipRestricted || isClinicOffline || isLoadingCapabilities,
  );
  const step3Blocked = Boolean(
    (!isClinicAssigned && !selectedSlotSummary) || bookingPaused || isMembershipRestricted || isClinicOffline || isFooterSummaryLoading,
  );
  const isMembershipPending = membershipStatus === 'Pending';
  const canJoinFromFooter = Boolean(
    isMembershipRestricted &&
      !isMembershipPending &&
      !isClinicOffline &&
      !isLoadingCapabilities &&
      onRequestJoinClinic &&
      (currentStep === 1 ? hasStep1Selection : true),
  );
  const dueLabel = consultationMode === 'telehealth' ? 'due at session' : 'due at visit';
  const showFooterQuotaContext = Boolean(
    currentStep === 4 &&
      isQuotaBlocked &&
      !isLoadingCapabilities &&
      !isMembershipRestricted &&
      !isClinicOffline,
  );
  const isClinicQuotaLimit =
    typeof activeClinicBookings === 'number' &&
    typeof maxClinicBookings === 'number' &&
    activeClinicBookings >= maxClinicBookings;
  const quotaResolutionText = showFooterQuotaContext
    ? isClinicQuotaLimit && selectedClinicName
      ? `Cancel or complete an existing visit at ${selectedClinicName} to book another.`
      : quotaReason?.trim()
        ? `${quotaReason.trim().replace(/\.$/, '')}. Cancel or complete an existing appointment to book another.`
        : 'Cancel or complete an existing appointment to book another.'
    : null;
  const quotaContextBanner = quotaResolutionText ? (
    <View testID="booking-footer-quota-context" style={[styles.quotaContextRow, { gap: spacing.xs }]}>
      <AppIcon name="alert" size={14} strokeWidth={1.6} color="warningText" />
      <ThemedText variant="caption" color="warningText" style={styles.quotaContextText}>
        {quotaResolutionText}
      </ThemedText>
    </View>
  ) : null;
  const clinicAssignsFooterNote =
    currentStep === 3 &&
    isClinicAssigned &&
    !isMembershipRestricted &&
    !isClinicOffline &&
    !bookingPaused ? (
      <ThemedText
        testID="booking-footer-clinic-assigns-note"
        variant="caption"
        color="textSecondary"
        numberOfLines={2}
        style={{ marginTop: spacing.xxs }}
      >
        {`${selectedClinicName || 'The clinic'} assigns an available doctor and confirms your time.`}
      </ThemedText>
    ) : null;
  const step1LocationLabel = selectedClinicName || 'Select a facility to continue';
  const step2ProviderLabel = isClinicAssigned
    ? `Any Available Provider · ${selectedClinicName || 'Clinic assigns doctor & time'}`
    : selectedDoctor
      ? `${formatDoctorDisplayName(selectedDoctor.name)} · ${selectedClinicName || selectedDoctor.specialty}`
      : 'Select a provider to continue';

  const summaryTitle =
    currentStep === 1
      ? 'Selected Location'
      : currentStep === 2
        ? 'Selected Consultation'
        : currentStep === 3
          ? isClinicAssigned
            ? 'Preferred Date'
            : 'Selected Appointment Slot'
          : 'Estimated Copay';
  const summaryValue =
    currentStep === 1
      ? isMembershipRestricted && hasStep1Selection
        ? isMembershipPending
          ? 'Membership pending clinic approval'
          : 'Join this clinic first to unlock booking'
        : isClinicOffline && hasStep1Selection
          ? 'Clinic currently offline'
          : bookingPaused && hasStep1Selection
            ? 'Online booking paused for this clinic'
            : step1LocationLabel
      : currentStep === 2
        ? isMembershipRestricted
          ? isMembershipPending
            ? 'Membership pending clinic approval'
            : 'Join this clinic first to unlock booking'
          : isClinicOffline
            ? 'Clinic currently offline'
            : step2ProviderLabel
        : currentStep === 3
          ? isMembershipRestricted
            ? isMembershipPending
              ? 'Membership pending clinic approval'
              : 'Join this clinic first to view schedules'
            : isClinicOffline
              ? 'Clinic currently offline'
              : bookingPaused
                ? 'Online booking paused for this clinic'
                : selectedSlotSummary ?? 'Select an available time slot'
          : formattedCopay;

  const joinClinicCtaProps = onRequestJoinClinic
    ? {
        label: 'Join Clinic',
        icon: 'key' as const,
        iconRight: 'arrowRight' as const,
        disabled: currentStep === 4 ? isSubmitting : false,
        loading: false,
        testID: 'booking-footer-join-clinic-btn',
        accessibilityLabel: 'Enter join code or scan reception QR to join this clinic',
        onPress: onRequestJoinClinic,
      }
    : null;

  const ctaProps =
    canJoinFromFooter && joinClinicCtaProps
      ? joinClinicCtaProps
      : currentStep === 1
        ? {
            label: isMembershipRestricted && hasStep1Selection
              ? isMembershipPending
                ? 'Approval Pending'
                : 'Membership Required'
              : isClinicOffline && hasStep1Selection
                ? 'Clinic Offline'
                : bookingPaused && hasStep1Selection
                  ? 'Booking Paused'
                  : 'Proceed to Provider',
            icon: undefined,
            iconRight: (isMembershipRestricted && isMembershipPending && hasStep1Selection
              ? 'clock'
              : (bookingPaused || isMembershipRestricted || isClinicOffline) && hasStep1Selection
                ? 'alert'
                : 'arrowRight') as 'alert' | 'arrowRight' | 'clock',
            disabled: step1Blocked,
            loading: false,
            accessibilityLabel: isMembershipRestricted && hasStep1Selection
              ? isMembershipPending
                ? 'Membership approval pending'
                : 'Membership required before scheduling'
              : isClinicOffline && hasStep1Selection
                ? 'Selected clinic is currently offline'
                : bookingPaused && hasStep1Selection
                  ? 'Booking paused for selected clinic'
                  : 'Proceed to provider selection',
            onPress: onProceedStep1,
          }
        : currentStep === 2
          ? {
              label: isMembershipRestricted
                ? isMembershipPending
                  ? 'Approval Pending'
                  : 'Membership Required'
                : isClinicOffline
                  ? 'Clinic Offline'
                  : bookingPaused && hasStep2Selection
                    ? 'Booking Paused'
                    : isClinicAssigned
                      ? 'Proceed to Choose Date'
                      : 'Proceed to Choose Slot',
              icon: undefined,
              iconRight: (isMembershipRestricted && isMembershipPending
                ? 'clock'
                : (bookingPaused || isMembershipRestricted || isClinicOffline) && hasStep2Selection
                  ? 'alert'
                  : 'arrowRight') as 'alert' | 'arrowRight' | 'clock',
              disabled: step2Blocked,
              loading: false,
              accessibilityLabel: isMembershipRestricted
                ? isMembershipPending
                  ? 'Membership approval pending'
                  : 'Membership required before scheduling'
                : isClinicOffline
                  ? 'Selected clinic is currently offline'
                  : bookingPaused && hasStep2Selection
                    ? 'Booking paused for selected clinic'
                    : isClinicAssigned
                      ? 'Proceed to choose preferred date'
                      : 'Proceed to choose slot',
              onPress: onProceedStep2,
            }
          : currentStep === 3
            ? {
                label: isMembershipRestricted
                  ? isMembershipPending
                    ? 'Approval Pending'
                    : 'Membership Required'
                  : isClinicOffline
                    ? 'Clinic Offline'
                    : bookingPaused
                      ? 'Booking Paused'
                      : 'Continue to Review & Confirm',
                icon: undefined,
                iconRight: (isMembershipRestricted && isMembershipPending
                  ? 'clock'
                  : bookingPaused || isMembershipRestricted || isClinicOffline
                    ? 'alert'
                    : 'arrowRight') as 'alert' | 'arrowRight' | 'clock',
                disabled: step3Blocked,
                loading: false,
                accessibilityLabel: isMembershipRestricted
                  ? isMembershipPending
                    ? 'Membership approval pending'
                    : 'Membership required before continuing'
                  : isClinicOffline
                    ? 'Selected clinic is currently offline'
                    : bookingPaused
                      ? 'Booking paused for selected clinic'
                      : 'Continue to review and confirm',
                onPress: onProceedStep3 ?? onProceedStep2,
              }
            : {
                label: isMembershipRestricted
                  ? isMembershipPending
                    ? 'Approval Pending'
                    : 'Membership Required'
                  : isClinicOffline
                    ? 'Clinic Offline'
                    : isQuotaBlocked
                      ? 'Booking Limit Reached'
                      : bookingPaused
                        ? 'Booking Paused'
                        : isSubmitting
                          ? 'Booking...'
                          : isClinicAssigned
                            ? 'Submit Request'
                            : 'Confirm & Book',
                icon: (isMembershipRestricted && isMembershipPending
                  ? 'clock'
                  : bookingPaused || isMembershipRestricted || isClinicOffline || isQuotaBlocked
                    ? 'alert'
                    : 'lock') as 'alert' | 'clock' | 'lock',
                iconRight: (!isSubmitting && !bookingPaused && !isMembershipRestricted && !isClinicOffline && !isQuotaBlocked && termsAccepted
                  ? 'arrowRight'
                  : undefined) as 'arrowRight' | undefined,
                disabled: isSubmitting || bookingPaused || isMembershipRestricted || isClinicOffline || isQuotaBlocked || isLoadingCapabilities || !termsAccepted,
                loading: isSubmitting,
                accessibilityLabel: bookingPaused
                  ? 'Booking paused for selected clinic'
                  : !termsAccepted
                    ? 'Accept terms and conditions to confirm booking'
                    : 'Confirm and book appointment',
                onPress: onConfirmAndBook,
              };

  return (
    <View
      style={[
        styles.wrapper,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: sizes.borderWidth,
          paddingHorizontal: horizontalPadding ?? spacing.lg,
          paddingTop: spacing.md,
          paddingBottom: bottomPad,
        },
      ]}
    >
      <View
        style={[
          styles.innerContainer,
          maxContentWidth ? { maxWidth: maxContentWidth, alignSelf: 'center' } : null,
        ]}
      >
        {isWorkstation ? (
          <View style={[styles.workstationRow, { gap: spacing.xl }]}>
            <View style={styles.workstationSummary}>
              <ThemedText variant="captionMedium" color="textSecondary">
                {summaryTitle}
              </ThemedText>
              {isFooterSummaryLoading ? (
                <Skeleton
                  testID="booking-footer-summary-skeleton"
                  width={180}
                  height={18}
                  style={{ marginTop: spacing.xs }}
                />
              ) : currentStep === 4 ? (
                <View>
                  <View style={[styles.copayInlineRow, { gap: spacing.xs, marginTop: spacing.xxs }]}>
                    <ThemedText variant="h3" color="text">
                      {formattedCopay}
                    </ThemedText>
                    <ThemedText variant="smallBold" color="primaryText">
                      · {dueLabel}
                    </ThemedText>
                  </View>
                  {quotaContextBanner ? (
                    <View style={{ marginTop: spacing.xs }}>{quotaContextBanner}</View>
                  ) : null}
                </View>
              ) : (
                <View>
                  <ThemedText variant="bodyMedium" color="text" truncate style={{ marginTop: spacing.xxs }}>
                    {summaryValue}
                  </ThemedText>
                  {clinicAssignsFooterNote}
                </View>
              )}
            </View>

            <View style={styles.workstationAction}>
              <Button
                {...ctaProps}
                variant="primary"
                size="lg"
                shape="pill"
                style={{ alignSelf: 'flex-end' }}
              />
            </View>
          </View>
        ) : currentStep === 4 && isVeryNarrow ? (
          <View style={{ gap: spacing.sm }}>
            {quotaContextBanner}
            <View style={styles.narrowCopayRow}>
              <ThemedText variant="small" color="textSecondary">
                {summaryTitle}
              </ThemedText>
              {isFooterSummaryLoading ? (
                <Skeleton
                  testID="booking-footer-summary-skeleton"
                  width={120}
                  height={18}
                />
              ) : (
                <View style={[styles.copayInlineRow, { gap: spacing.xs }]}>
                  <ThemedText variant="h3" color="text">
                    {formattedCopay}
                  </ThemedText>
                  <ThemedText variant="captionBold" color="primaryText">
                    · {dueLabel}
                  </ThemedText>
                </View>
              )}
            </View>
            <Button {...ctaProps} variant="primary" size="lg" shape="pill" fullWidth />
          </View>
        ) : currentStep === 4 ? (
          <View style={{ gap: spacing.sm }}>
            {quotaContextBanner}
            <View style={[styles.workstationRow, { gap: spacing.lg }]}>
              <View style={styles.copayBlock}>
                <ThemedText variant="caption" color="textSecondary">
                  {summaryTitle}
                </ThemedText>
                {isFooterSummaryLoading ? (
                  <Skeleton
                    testID="booking-footer-summary-skeleton"
                    width={140}
                    height={20}
                    style={{ marginTop: spacing.xs }}
                  />
                ) : (
                  <>
                    <ThemedText variant="h3" color="text" style={{ marginTop: spacing.xxs }}>
                      {formattedCopay}
                    </ThemedText>
                    <ThemedText variant="captionBold" color="primaryText">
                      {dueLabel}
                    </ThemedText>
                  </>
                )}
              </View>
              <View style={styles.confirmBtnWrap}>
                <Button {...ctaProps} variant="primary" size="lg" shape="pill" fullWidth />
              </View>
            </View>
          </View>
        ) : (
          <View style={{ gap: spacing.sm }}>
            <View>
              <ThemedText variant="captionMedium" color="textSecondary">
                {summaryTitle}
              </ThemedText>
              {isFooterSummaryLoading ? (
                <Skeleton
                  testID="booking-footer-summary-skeleton"
                  width={180}
                  height={18}
                  style={{ marginTop: spacing.xs }}
                />
              ) : (
                <View>
                  <ThemedText variant="bodyMedium" color="text" truncate style={{ marginTop: spacing.xxs }}>
                    {summaryValue}
                  </ThemedText>
                  {clinicAssignsFooterNote}
                </View>
              )}
            </View>
            <Button {...ctaProps} variant="primary" size="lg" shape="pill" fullWidth />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  innerContainer: {
    width: '100%',
  },
  workstationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  workstationSummary: {
    flex: 1,
    minWidth: 0,
  },
  workstationAction: {
    flexShrink: 0,
    minWidth: 220,
    alignItems: 'flex-end',
  },
  copayBlock: {
    flexShrink: 0,
  },
  confirmBtnWrap: {
    flex: 1,
    minWidth: 0,
  },
  narrowCopayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  copayInlineRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  quotaContextRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  quotaContextText: {
    flex: 1,
    minWidth: 0,
  },
});

export const BookingStickyFooter = memo(BookingStickyFooterComponent);
export default BookingStickyFooter;
