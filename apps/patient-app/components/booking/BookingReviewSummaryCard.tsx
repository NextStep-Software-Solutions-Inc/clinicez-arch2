import React, { memo, useMemo } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { format } from 'date-fns';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { DirectoryClinicDto, DirectoryDoctorDto } from '../../services/api/homeApi';
import type { AvailableSlot } from '../../services/appointments/types';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';
import {
  formatDoctorDisplayName,
  shiftSlotTime,
  type ConsultationMode,
} from './bookingUtils';

export interface BookingReviewSummaryCardProps {
  doctor: DirectoryDoctorDto | null;
  clinic?: DirectoryClinicDto | null;
  isClinicAssigned?: boolean;
  selectedDate: Date;
  selectedSlot: AvailableSlot | null;
  consultationMode: ConsultationMode;
  durationMinutes: number;
  onChangeTimeOrMode: () => void;
}

/** Step 3 visit schedule, provider, and clinic summary card with Directions CTA. */
function BookingReviewSummaryCardComponent({
  doctor,
  clinic,
  isClinicAssigned = false,
  selectedDate,
  selectedSlot,
  consultationMode,
  durationMinutes,
  onChangeTimeOrMode,
}: BookingReviewSummaryCardProps) {
  const { colors, radii, spacing } = useAppTheme();
  const displayDoctorName = doctor ? formatDoctorDisplayName(doctor.name) : 'Any Available Provider';
  const facilityName = clinic?.name || doctor?.clinicName || 'Selected Clinic';
  const facilityAddress = clinic?.address || doctor?.clinicAddress || '';
  const hasMapTarget = Boolean(facilityAddress || facilityName);

  const endTime = useMemo(
    () => (selectedSlot ? shiftSlotTime(selectedSlot.time, durationMinutes) : ''),
    [durationMinutes, selectedSlot],
  );

  const handleGetDirections = () => {
    if (!hasMapTarget) return;
    const hasCoords =
      typeof clinic?.latitude === 'number' &&
      Number.isFinite(clinic.latitude) &&
      typeof clinic?.longitude === 'number' &&
      Number.isFinite(clinic.longitude);
    const queryTarget = hasCoords
      ? `${clinic.latitude},${clinic.longitude}`
      : [facilityName, facilityAddress].filter(Boolean).join(', ');
    const encoded = encodeURIComponent(queryTarget);
    const url = Platform.select({
      ios: `http://maps.apple.com/?q=${encoded}`,
      android: `geo:0,0?q=${encoded}`,
      default: `https://www.google.com/maps/search/?api=1&query=${encoded}`,
    });
    if (url) void Linking.openURL(url).catch(() => {});
  };

  return (
    <Card padding="lg">
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <ThemedText variant="h3" color="text" truncate style={styles.flexShrink}>
            Schedule &amp; Mode
          </ThemedText>
        </View>

        <Button
          label="Change"
          variant="secondary"
          size="sm"
          shape="pill"
          accessibilityLabel="Change date or consultation mode"
          onPress={onChangeTimeOrMode}
        />
      </View>

      <View style={[styles.row, { marginTop: spacing.md, gap: spacing.sm }]}>
        <View
          style={[
            styles.subIconBox,
            { backgroundColor: colors.surfaceSubtle, borderRadius: radii.md },
          ]}
        >
          <AppIcon name="calendar" size={16} color="primary" />
        </View>
        <View style={styles.flexOne}>
          <ThemedText variant="bodyBold" color="text">
            {format(selectedDate, 'EEEE, MMM d, yyyy')}
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" style={{ marginTop: spacing.xxs }}>
            {isClinicAssigned || !selectedSlot
              ? 'Time to be assigned by clinic (closest available date if needed)'
              : `${selectedSlot.displayTime || selectedSlot.time} – ${endTime} (${durationMinutes} min)`}
          </ThemedText>
        </View>
      </View>

      <View style={[styles.row, { marginTop: spacing.md, gap: spacing.sm }]}>
        <SquircleThumb
          name={isClinicAssigned || !doctor ? facilityName : displayDoctorName}
          logoUrl={isClinicAssigned || !doctor ? clinic?.logoUrl : doctor.avatarUrl}
          size={36}
        />
        <View style={styles.flexOne}>
          <ThemedText variant="bodyBold" color="text" numberOfLines={2}>
            {displayDoctorName}
          </ThemedText>
          <ThemedText variant="caption" color="textSecondary" numberOfLines={2}>
            {isClinicAssigned || !doctor
              ? `Assigned by ${facilityName} on confirmation`
              : doctor.specialty}
          </ThemedText>
        </View>
      </View>

      <View style={[styles.locationRow, { marginTop: spacing.md, gap: spacing.sm }]}>
        <View
          style={[
            styles.subIconBox,
            { backgroundColor: colors.surfaceSubtle, borderRadius: radii.md },
          ]}
        >
          <AppIcon
            name={consultationMode === 'telehealth' ? 'video' : 'building'}
            size={16}
            color="primary"
          />
        </View>
        <View style={styles.flexOne}>
          <ThemedText variant="smallBold" color="text" numberOfLines={2}>
            {consultationMode === 'telehealth'
              ? 'Telehealth Video Consultation'
              : facilityAddress || facilityName}
          </ThemedText>
          <ThemedText variant="caption" color="textSecondary" numberOfLines={2}>
            {consultationMode === 'telehealth'
              ? facilityName
              : facilityAddress
                ? facilityName
                : 'In-Person Clinic Visit'}
          </ThemedText>
        </View>

        {consultationMode === 'in_person' && hasMapTarget ? (
          <Button
            label="Directions"
            variant="ghost"
            size="xs"
            iconRight="cornerUpRight"
            accessibilityLabel="Get directions in Google Maps"
            onPress={handleGetDirections}
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  flexShrink: {
    flexShrink: 1,
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  subIconBox: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});

export const BookingReviewSummaryCard = memo(BookingReviewSummaryCardComponent);
export default BookingReviewSummaryCard;
