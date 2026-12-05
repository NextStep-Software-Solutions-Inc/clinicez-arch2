import React, { memo, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { format } from 'date-fns';
import * as Clipboard from 'expo-clipboard';
import { useAppTheme } from '../../contexts/ThemeContext';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';
import { formatDoctorDisplayName, type ConsultationMode } from './bookingUtils';
import { maskPatientEmail } from './emailMask';

export { maskPatientEmail };

export interface BookingConfirmationStepProps {
  bookingReference: string;
  patientEmail?: string | null;
  doctorName?: string | null;
  doctorAvatarUrl?: string | null;
  facilityName?: string | null;
  appointmentDate?: Date;
  slotLabel?: string;
  consultationMode?: ConsultationMode;
  isPendingClinicAssignment?: boolean;
  onViewAppointments: () => void;
  onBackToHome: () => void;
}

/** Step 4: clean booking confirmation summary, copyable reference, and post-booking actions. */
function BookingConfirmationStepComponent({
  bookingReference,
  patientEmail,
  doctorName,
  doctorAvatarUrl,
  facilityName,
  appointmentDate,
  slotLabel,
  consultationMode = 'in_person',
  isPendingClinicAssignment = false,
  onViewAppointments,
  onBackToHome,
}: BookingConfirmationStepProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const [hasCopied, setHasCopied] = useState(false);

  const displayDoctorName = isPendingClinicAssignment || !doctorName
    ? 'Any Available Provider'
    : formatDoctorDisplayName(doctorName);
  const maskedEmail = useMemo(() => maskPatientEmail(patientEmail), [patientEmail]);

  const handleCopyReference = async () => {
    try {
      await Clipboard.setStringAsync(bookingReference);
      setHasCopied(true);
      setTimeout(() => setHasCopied(false), 2500);
    } catch {
      // Clipboard may be restricted in some environments
    }
  };

  return (
    <View style={styles.container}>
      <View style={[styles.heroSection, { marginTop: spacing.lg }]}>
        <View
          style={[
            styles.iconCircle,
            {
              backgroundColor: colors.primaryLight,
              borderRadius: radii.full,
            },
          ]}
        >
          <AppIcon
            name={isPendingClinicAssignment ? 'clock' : 'check'}
            size={32}
            color="primary"
            strokeWidth={2.75}
          />
        </View>

        <View style={{ marginTop: spacing.md }}>
          <Badge
            label={isPendingClinicAssignment ? 'Pending Clinic Assignment' : 'Booking Confirmed'}
            tone={isPendingClinicAssignment ? 'warning' : 'success'}
            size="md"
          />
        </View>

        <ThemedText
          variant="h2"
          color="text"
          style={[styles.centerText, { marginTop: spacing.md }]}
        >
          {isPendingClinicAssignment ? 'Appointment Request Sent!' : 'Appointment Confirmed!'}
        </ThemedText>

        <ThemedText
          variant="body"
          color="textSecondary"
          style={[styles.centerText, { marginTop: spacing.xs, paddingHorizontal: spacing.md }]}
        >
          {isPendingClinicAssignment
            ? maskedEmail
              ? `The clinic will assign an available doctor and confirm your appointment time. We've sent your request summary to ${maskedEmail}.`
              : 'The clinic will assign an available doctor and confirm your appointment time. Track updates anytime in My Appointments.'
            : maskedEmail
              ? `Your consultation is officially scheduled. We've sent a summary to ${maskedEmail}.`
              : 'Your consultation is officially scheduled. You can review your booking details anytime in My Appointments.'}
        </ThemedText>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Booking Ref ${bookingReference}, tap to copy`}
          onPress={handleCopyReference}
          style={(state) => {
            const s = state as { pressed: boolean; focused?: boolean };
            return [
              styles.refPill,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.border,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.full,
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.sm,
                marginTop: spacing.lg,
                gap: spacing.xs,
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
          <ThemedText variant="small" color="textSecondary">
            Booking Ref
          </ThemedText>
          <ThemedText variant="smallBold" color="primaryText">
            #{bookingReference}
          </ThemedText>
          <AppIcon name={hasCopied ? 'check' : 'copy'} size={14} color="primary" />
          {hasCopied ? (
            <ThemedText variant="captionBold" color="successText">
              Copied
            </ThemedText>
          ) : null}
        </Pressable>
      </View>

      <Card padding="lg" style={{ marginTop: spacing['2xl'] }}>
        <View style={[styles.summaryRow, { gap: spacing.md }]}>
          <SquircleThumb name={displayDoctorName} logoUrl={doctorAvatarUrl} size={44} />
          <View style={styles.flexOne}>
            <ThemedText variant="bodyBold" color="text" truncate>
              {displayDoctorName}
            </ThemedText>
            {appointmentDate ? (
              <ThemedText variant="small" color="textSecondary" style={{ marginTop: spacing.xxs }}>
                {format(appointmentDate, 'EEE, MMM d, yyyy')}
                {slotLabel ? ` · ${slotLabel}` : ''}
              </ThemedText>
            ) : null}
            {facilityName ? (
              <View style={[styles.metaLine, { marginTop: spacing.xxs, gap: spacing.xs }]}>
                <AppIcon
                  name={consultationMode === 'telehealth' ? 'video' : 'building'}
                  size={13}
                  color="textMuted"
                />
                <ThemedText variant="caption" color="textSecondary" truncate>
                  {consultationMode === 'telehealth'
                    ? `Telehealth · ${facilityName}`
                    : facilityName}
                </ThemedText>
              </View>
            ) : null}
          </View>
        </View>
      </Card>

      <View style={{ marginTop: spacing['2xl'], gap: spacing.md }}>
        <Button
          label="View in My Appointments"
          variant="primary"
          size="lg"
          shape="pill"
          fullWidth
          iconRight="arrowRight"
          accessibilityLabel="View in My Appointments"
          onPress={onViewAppointments}
        />

        <Button
          label="Back to Home"
          variant="outline"
          size="lg"
          shape="pill"
          fullWidth
          accessibilityLabel="Back to Home"
          onPress={onBackToHome}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  heroSection: {
    alignItems: 'center',
  },
  iconCircle: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerText: {
    textAlign: 'center',
  },
  refPill: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
});

export const BookingConfirmationStep = memo(BookingConfirmationStepComponent);
export default BookingConfirmationStep;
