import React, { memo } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type {
  DirectoryClinicDto,
  DirectoryDoctorAffiliationDto,
  DirectoryDoctorDto,
} from '../../services/api/homeApi';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import { AppIcon } from '../ui/Icon';
import { Skeleton } from '../ui/Skeleton';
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
  showBottomDivider?: boolean;
  isLoadingCapabilities?: boolean;
  onSelectClinic?: (clinicId: string) => void;
  onChangeDoctor: () => void;
}

/** Step 3 selected doctor header section with clinic switcher and status pills. */
function BookingSelectedDoctorCardComponent({
  doctor,
  clinic,
  isClinicAssigned = false,
  affiliations,
  activeClinicId,
  isBookingPaused,
  isClinicOffline = false,
  showBottomDivider = false,
  isLoadingCapabilities = false,
  onSelectClinic,
  onChangeDoctor,
}: BookingSelectedDoctorCardProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const avatarSize = isCompact ? 40 : 44;
  const displayName = doctor ? formatDoctorDisplayName(doctor.name) : 'Any Available Provider';
  const clinicTitle = doctor?.clinicName || clinic?.name || 'Selected Clinic';
  const clinicAddress = doctor?.clinicAddress ?? clinic?.address;
  const locationLabel = clinicAddress ? `${clinicTitle} · ${clinicAddress}` : clinicTitle;

  return (
    <View
      testID="booking-selected-doctor-section"
      style={
        showBottomDivider
          ? {
              borderBottomWidth: sizes.borderWidth,
              borderBottomColor: colors.borderLight,
              paddingBottom: spacing.lg,
              marginBottom: spacing.md,
            }
          : undefined
      }
    >
      <View style={[styles.headerRow, { gap: isCompact ? spacing.sm + spacing.xxs : spacing.md }]}>
        {isClinicAssigned && !clinic?.logoUrl ? (
          <View
            testID="booking-any-provider-avatar"
            style={[
              styles.anyProviderAvatar,
              {
                width: avatarSize,
                height: avatarSize,
                borderRadius: isCompact ? radii.md : radii.lg,
                backgroundColor: colors.primaryLight,
                borderColor: colors.primaryBorder,
                borderWidth: sizes.borderWidth,
              },
            ]}
          >
            <AppIcon name="users" size={18} strokeWidth={1.5} color="primary" />
          </View>
        ) : (
          <SquircleThumb
            name={isClinicAssigned ? clinicTitle : displayName}
            logoUrl={isClinicAssigned ? clinic?.logoUrl : doctor?.avatarUrl}
            size={avatarSize}
          />
        )}

        <View style={styles.infoCol}>
          <ThemedText variant="bodyMedium" compact={isCompact} color="text" numberOfLines={2}>
            {displayName}
          </ThemedText>
          <ThemedText
            variant="small"
            compact={isCompact}
            color="primaryText"
            numberOfLines={2}
            style={{ marginTop: spacing.xxs }}
          >
            {isClinicAssigned ? 'Clinic assigns doctor & time' : doctor?.specialty || 'Consultation'}
          </ThemedText>
        </View>

        <Button
          label="Change"
          variant="ghost"
          size={isCompact ? 'xs' : 'sm'}
          shape="pill"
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
          <ThemedText variant="small" compact={isCompact} color="textSecondary" numberOfLines={2} style={styles.flexOne}>
            {locationLabel}
          </ThemedText>
        </View>
        {isLoadingCapabilities ? (
          <Skeleton width={76} height={22} radius={radii.full} />
        ) : isClinicOffline ? (
          <Badge label="Clinic Offline" icon="cloudOff" tone="warning" size="sm" />
        ) : !isClinicAssigned && doctor?.isVerified ? (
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

      {!isLoadingCapabilities && isBookingPaused ? (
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
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  anyProviderAvatar: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
