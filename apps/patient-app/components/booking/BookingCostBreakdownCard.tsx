import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { format } from 'date-fns';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { DirectoryDoctorDto, DirectoryServiceDto } from '../../services/api/homeApi';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import {
  formatDoctorDisplayName,
  formatPesoAmount,
  type ConsultationMode,
} from './bookingUtils';

export interface BookingCostBreakdownCardProps {
  doctor: DirectoryDoctorDto | null;
  service?: DirectoryServiceDto | null;
  selectedDate: Date;
  consultationMode: ConsultationMode;
}

/** Displays real service pricing and billing timing for the selected consultation. */
function BookingCostBreakdownCardComponent({
  doctor,
  service,
  selectedDate,
  consultationMode,
}: BookingCostBreakdownCardProps) {
  const { colors, radii, spacing } = useAppTheme();
  const displayDoctorName = doctor ? formatDoctorDisplayName(doctor.name) : 'Clinic Assigned';
  const unitPrice = typeof service?.price === 'number' && service.price > 0 ? service.price : 0;
  const formattedPrice = formatPesoAmount(unitPrice);
  const costDescription =
    service?.priceBadgeLabel ||
    (unitPrice === 0
      ? consultationMode === 'telehealth'
        ? 'No upfront booking charge'
        : 'Settled at clinic reception · No online prepayment'
      : consultationMode === 'telehealth'
        ? 'Payable before or during teleconsultation'
        : 'Payable at clinic reception');

  return (
    <Card padding="lg">
      <View style={[styles.headerLeft, { gap: spacing.sm }]}>
        <View
          style={[
            styles.iconBox,
            { backgroundColor: colors.primaryLight, borderRadius: radii.full },
          ]}
        >
          <AppIcon name="badge" size={18} color="primary" />
        </View>
        <ThemedText variant="h3" color="text">
          Estimated Cost Breakdown
        </ThemedText>
      </View>

      <View style={{ marginTop: spacing.md, gap: spacing.md }}>
        <View style={[styles.costRow, { gap: spacing.md }]}>
          <View style={styles.flexOne}>
            <ThemedText variant="bodyBold" color="text">
              {service?.name
                ? `${service.name} (${displayDoctorName})`
                : `Consultation (${displayDoctorName})`}
            </ThemedText>
            <ThemedText variant="caption" color="successText" style={{ marginTop: spacing.xxs }}>
              {costDescription}
            </ThemedText>
          </View>

          <ThemedText
            variant="bodyBold"
            color={unitPrice === 0 ? 'successText' : 'text'}
          >
            {formattedPrice}
          </ThemedText>
        </View>

        <View
          style={[
            styles.totalBox,
            {
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.lg,
              padding: spacing.md,
              gap: spacing.md,
            },
          ]}
        >
          <View style={styles.flexOne}>
            <ThemedText variant="bodyBold" color="text">
              Total Patient Responsibility
            </ThemedText>
            <ThemedText variant="small" color="textSecondary" style={{ marginTop: spacing.xxs }}>
              {consultationMode === 'telehealth'
                ? unitPrice === 0
                  ? `No upfront charge for ${format(selectedDate, 'MMM d')}`
                  : `Due before teleconsultation on ${format(selectedDate, 'MMM d')}`
                : unitPrice === 0
                  ? `Clinic fees settled at check-in on ${format(selectedDate, 'MMM d')}`
                  : `Due at clinic check-in on ${format(selectedDate, 'MMM d')}`}
            </ThemedText>
          </View>

          <ThemedText variant="h3" color="primaryText">
            {formattedPrice}
          </ThemedText>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBox: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  costRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  totalBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
});

export const BookingCostBreakdownCard = memo(BookingCostBreakdownCardComponent);
export default BookingCostBreakdownCard;
