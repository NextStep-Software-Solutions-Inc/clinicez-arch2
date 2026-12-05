import React, { memo } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type {
  DirectoryClinicDto,
  DirectoryDoctorAffiliationDto,
  DirectoryDoctorDto,
} from '../../services/api/homeApi';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';
import { formatDoctorDisplayName } from './bookingUtils';

export interface BookingSelectedDoctorCardProps {
  doctor: DirectoryDoctorDto | null;
  clinic?: DirectoryClinicDto | null;
  isClinicAssigned?: boolean;
  affiliations: DirectoryDoctorAffiliationDto[];
  activeClinicId: string;
  isBookingPaused: boolean;
  isClinicOffline?: boolean;
  onSelectClinic?: (clinicId: string) => void;
  onChangeDoctor: () => void;
}

/** Step 2 selected doctor header card with clinic switcher and status pills. */
function BookingSelectedDoctorCardComponent({
  doctor,
  clinic,
  isClinicAssigned = false,
  affiliations,
  activeClinicId,
  isBookingPaused,
  isClinicOffline = false,
  onSelectClinic,
  onChangeDoctor,
}: BookingSelectedDoctorCardProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const displayName = doctor ? formatDoctorDisplayName(doctor.name) : 'Any Available Provider';
  const clinicTitle = doctor?.clinicName || clinic?.name || 'Selected Clinic';
  const clinicAddress = doctor?.clinicAddress ?? clinic?.address;
  const locationLabel = clinicAddress ? `${clinicTitle} · ${clinicAddress}` : clinicTitle;

  return (
    <Card padding="lg">
      <View style={[styles.headerRow, { gap: spacing.md }]}>
        <SquircleThumb
          name={isClinicAssigned ? clinicTitle : displayName}
          logoUrl={isClinicAssigned ? clinic?.logoUrl : doctor?.avatarUrl}
          size={48}
        />

        <View style={styles.infoCol}>
          <ThemedText variant="h3" color="text" numberOfLines={2}>
            {displayName}
          </ThemedText>
          <ThemedText
            variant="smallBold"
            color="primaryText"
            numberOfLines={2}
            style={{ marginTop: spacing.xxs }}
          >
            {isClinicAssigned ? 'Clinic assigns doctor & time' : doctor?.specialty || 'Consultation'}
          </ThemedText>
        </View>

        <Button
          label="Change"
          variant="secondary"
          size="sm"
          shape="pill"
          iconRight="arrowLeftRight"
          accessibilityLabel="Change provider selection"
          onPress={onChangeDoctor}
        />
      </View>

      <View
        style={[
          styles.metaBottomRow,
          {
            marginTop: spacing.md,
            paddingTop: spacing.sm,
            borderTopColor: colors.borderLight,
            borderTopWidth: sizes.borderWidth,
            gap: spacing.xs,
          },
        ]}
      >
        <View style={[styles.flexRowStart, { gap: spacing.xs, flex: 1, minWidth: 160 }]}>
          <View style={{ marginTop: 2 }}>
            <AppIcon name="building" size={14} color="textMuted" />
          </View>
          <ThemedText variant="small" color="textSecondary" numberOfLines={2} style={styles.flexOne}>
            {locationLabel}
          </ThemedText>
        </View>
        {isClinicOffline ? (
          <Badge label="Clinic Offline" icon="cloudOff" tone="warning" size="sm" />
        ) : isClinicAssigned ? (
          <Badge label="Flexible" icon="users" tone="primary" size="sm" />
        ) : doctor?.isVerified ? (
          <Badge label="Verified" icon="badgeCheck" tone="primary" size="sm" />
        ) : null}
      </View>

      {affiliations.length > 1 && onSelectClinic ? (
        <View style={{ marginTop: spacing.md, gap: spacing.xs }}>
          <ThemedText variant="captionBold" color="textSecondary">
            Clinic location ({affiliations.length})
          </ThemedText>
          <View style={[styles.clinicWrap, { gap: spacing.xs }]}>
            {affiliations.map((aff) => {
              const isChecked = aff.clinicId === activeClinicId;
              return (
                <Pressable
                  key={`${aff.clinicId}-${aff.providerId ?? 'primary'}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isChecked }}
                  onPress={() => onSelectClinic(aff.clinicId)}
                  style={(state) => {
                    const s = state as { pressed: boolean; focused?: boolean };
                    return [
                      styles.clinicChip,
                      {
                        backgroundColor: isChecked ? colors.primaryLight : colors.surfaceSubtle,
                        borderColor: isChecked ? colors.primary : colors.border,
                        borderWidth: sizes.borderWidth,
                        borderRadius: radii.md,
                        paddingHorizontal: spacing.sm,
                        paddingVertical: spacing.xs,
                        opacity: s.pressed ? 0.85 : 1,
                      },
                      Platform.OS === 'web'
                        ? ({ cursor: 'pointer' } as unknown as ViewStyle)
                        : null,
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
                  <ThemedText
                    variant="captionBold"
                    color={isChecked ? 'primaryText' : 'text'}
                    truncate
                  >
                    {aff.clinicName}
                  </ThemedText>
                  {!aff.supportsAppointments ? (
                    <ThemedText
                      variant="captionBold"
                      color="warningText"
                      style={{ marginLeft: spacing.xs }}
                    >
                      Booking Paused
                    </ThemedText>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {isBookingPaused ? (
        <View
          style={[
            styles.pausedBanner,
            {
              backgroundColor: colors.warningBg,
              borderColor: colors.warningBorder,
              borderWidth: sizes.borderWidth,
              borderRadius: radii.lg,
              padding: spacing.md,
              marginTop: spacing.md,
              gap: spacing.sm,
            },
          ]}
        >
          <AppIcon name="alert" size={16} color="warningText" />
          <ThemedText variant="small" color="warningText" style={styles.flexOne}>
            Booking Paused: Online booking is currently paused for this clinic.
          </ThemedText>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
  },
  metaBottomRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  flexRowStart: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  flexOne: {
    flex: 1,
  },
  clinicWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  clinicChip: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
  },
  pausedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});

export const BookingSelectedDoctorCard = memo(BookingSelectedDoctorCardComponent);
export default BookingSelectedDoctorCard;
