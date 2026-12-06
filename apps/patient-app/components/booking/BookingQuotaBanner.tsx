import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';

export interface BookingQuotaBannerProps {
  clinicName: string;
  activeClinicBookings?: number | null;
  maxClinicBookings?: number | null;
  activeGlobalBookings?: number | null;
  maxGlobalBookings?: number | null;
  fullWidthAction?: boolean;
  onViewAppointments?: () => void;
}

/** Compact elevated warning banner displaying consistent booking limit copy across steps. */
function BookingQuotaBannerComponent({
  clinicName,
  activeClinicBookings,
  maxClinicBookings,
  fullWidthAction = false,
  onViewAppointments,
}: BookingQuotaBannerProps) {
  const { radii, spacing } = useAppTheme();
  const isClinicLimitReached =
    typeof activeClinicBookings === 'number' &&
    typeof maxClinicBookings === 'number' &&
    activeClinicBookings >= maxClinicBookings;
  const compactQuotaSummary = isClinicLimitReached
    ? `Cancel or complete an existing visit at ${clinicName} to book another. You can still browse slots.`
    : 'Cancel or complete an existing appointment to book another. You can still browse slots.';

  return (
    <Card
      padding="sm"
      elevation="md"
      background="warningBg"
      borderColor="warningBorder"
      testID="booking-limit-banner"
      style={{ borderRadius: radii.xl }}
    >
      <View style={[styles.bannerRow, { gap: spacing.sm }]}>
        <View style={[styles.messageRow, { gap: spacing.sm }]}>
          <View style={{ marginTop: spacing.xxs }}>
            <AppIcon name="alert" size={16} color="warningText" />
          </View>
          <View style={styles.flexOne}>
            <ThemedText variant="bodyBold" color="warningText">
              Booking Limit Reached
            </ThemedText>
            <ThemedText
              variant="small"
              color="warningText"
              style={{ marginTop: spacing.xxs }}
            >
              {compactQuotaSummary}
            </ThemedText>
          </View>
        </View>

        {onViewAppointments ? (
          <View style={fullWidthAction ? styles.fullWidthWrap : styles.actionCompact}>
            <Button
              label="Manage My Appointments"
              variant="secondary"
              size="sm"
              shape="pill"
              fullWidth={fullWidthAction}
              onPress={onViewAppointments}
            />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  bannerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 240,
    minWidth: 0,
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  actionCompact: {
    flexShrink: 0,
  },
  fullWidthWrap: {
    width: '100%',
  },
});

export const BookingQuotaBanner = memo(BookingQuotaBannerComponent);
export default BookingQuotaBanner;
