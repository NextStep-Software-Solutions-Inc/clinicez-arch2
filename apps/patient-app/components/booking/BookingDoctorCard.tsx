import React, { memo } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import {
  formatAvailabilitySummary,
  resolveDefaultAffiliation,
  resolveDoctorAffiliations,
} from '../../services/search/directorySearchService';
import type { DirectoryClinicDto, DirectoryDoctorDto } from '../../services/api/homeApi';
import { AppIcon } from '../ui/Icon';
import Badge from '../ui/Badge';
import { MotionCardEnter } from '../ui/Motion';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';
import { formatDoctorDisplayName, resolveMembershipRestriction } from './bookingUtils';

export interface BookingDoctorCardProps {
  doctor: DirectoryDoctorDto;
  index: number;
  isSelected: boolean;
  selectedClinicId?: string;
  clinic?: DirectoryClinicDto | null;
  showOfflinePill?: boolean;
  isClinicOfflineOverride?: boolean;
  onSelectDoctor: (doctor: DirectoryDoctorDto) => void;
  onSelectClinic?: (clinicId: string, doctor: DirectoryDoctorDto) => void;
}

/** Selectable provider card with squircle thumbnail, clinic affiliation chips, and `@ui` badges. */
function BookingDoctorCardComponent({
  doctor,
  index,
  isSelected,
  selectedClinicId,
  clinic,
  showOfflinePill = true,
  isClinicOfflineOverride,
  onSelectDoctor,
  onSelectClinic,
}: BookingDoctorCardProps) {
  const { colors, radii, shadows, sizes, spacing } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const affiliations = resolveDoctorAffiliations(doctor);
  const activeAffiliation = isSelected
    ? resolveDefaultAffiliation(doctor, selectedClinicId)
    : resolveDefaultAffiliation(doctor);

  const displayName = formatDoctorDisplayName(doctor.name);
  const clinicName = activeAffiliation?.clinicName ?? doctor.clinicName;
  const clinicAddress = activeAffiliation?.clinicAddress ?? doctor.clinicAddress;
  const specialty = activeAffiliation?.localSpecialty || doctor.specialty;
  const supportsBooking = activeAffiliation
    ? activeAffiliation.supportsAppointments
    : doctor.clinicSupportsAppointments;
  const nextLabel = activeAffiliation?.nextAvailableLabel || doctor.nextAvailableLabel;
  const nextAt = activeAffiliation ? activeAffiliation.nextAvailableAt : doctor.nextAvailableAt;
  const scheduleSummary = formatAvailabilitySummary(activeAffiliation?.availabilities);
  const restriction = resolveMembershipRestriction(clinic, null, activeAffiliation?.clinicId ?? doctor.clinicId);
  const isMembersOnlyLocked = restriction.isRestricted || nextLabel === 'Members Only';
  const isClinicOffline =
    isClinicOfflineOverride ?? (clinic?.isClinicOnline === false || nextLabel === 'Clinic Offline');
  const locationLabel = clinicAddress ? `${clinicName} · ${clinicAddress}` : clinicName;

  return (
    <MotionCardEnter index={index}>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: isSelected }}
        accessibilityLabel={`Select doctor ${displayName}`}
        onPress={() => onSelectDoctor(doctor)}
        style={(state) => {
          const s = state as { pressed: boolean; hovered?: boolean; focused?: boolean };
          return [
            styles.card,
            {
              backgroundColor: isSelected ? colors.primarySubtle : colors.card,
              borderColor: isSelected
                ? colors.primary
                : s.hovered
                  ? colors.borderDark
                  : colors.border,
              borderWidth: isSelected ? 1.5 : sizes.borderWidth,
              borderRadius: isCompact ? radii.lg : radii.xl,
              padding: isCompact ? spacing.md : spacing.md + spacing.xxs,
              opacity: s.pressed ? 0.92 : 1,
            },
            shadows.sm,
            Platform.OS === 'web'
              ? ({
                  cursor: 'pointer',
                  outlineStyle: 'none',
                  transition: 'border-color 140ms ease, background-color 140ms ease',
                } as unknown as ViewStyle)
              : null,
          ];
        }}
      >
        <View style={[styles.headerRow, { gap: isCompact ? spacing.sm + spacing.xxs : spacing.md }]}>
          <SquircleThumb
            name={displayName}
            logoUrl={doctor.avatarUrl}
            size={isCompact ? 40 : 44}
            iconStrokeWidth={1.5}
            textVariant="smallMedium"
          />

          <View style={styles.infoCol}>
            <View style={[styles.nameRow, { gap: spacing.xs }]}>
              <ThemedText
                variant="bodyMedium"
                compact={isCompact}
                color="text"
                truncate
                style={styles.flexShrink}
              >
                {displayName}
              </ThemedText>
              {doctor.isVerified ? (
                <AppIcon name="badgeCheck" size={14} strokeWidth={1.6} color="primary" />
              ) : null}
            </View>

            <ThemedText
              variant="small"
              compact={isCompact}
              color={isSelected ? 'primaryText' : 'textSecondary'}
              truncate
              style={{ marginTop: spacing.xxs }}
            >
              {specialty}
            </ThemedText>

            {doctor.professionalLicenseNo ? (
              <ThemedText variant="caption" color="textMuted" truncate style={{ marginTop: spacing.xxs }}>
                License #{doctor.professionalLicenseNo}
              </ThemedText>
            ) : null}
          </View>

          <View
            style={[
              styles.radioCircle,
              {
                borderRadius: radii.full,
                backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle,
                borderColor: isSelected ? colors.primary : colors.borderDark,
                borderWidth: sizes.borderWidth,
              },
            ]}
          >
            {isSelected ? (
              <AppIcon name="check" size={12} color="onPrimary" strokeWidth={2} />
            ) : null}
          </View>
        </View>

        <View style={[styles.metaRow, { marginTop: spacing.sm, gap: spacing.xs }]}>
          <AppIcon
            name="building"
            size={12}
            strokeWidth={1.5}
            color="textMuted"
          />
          <ThemedText variant="caption" color="textSecondary" truncate style={styles.flexOne}>
            {locationLabel}
          </ThemedText>
        </View>

        {scheduleSummary ? (
          <ThemedText variant="caption" color="textMuted" truncate style={{ marginTop: spacing.xs }}>
            Schedule: {scheduleSummary}
          </ThemedText>
        ) : null}

        {affiliations.length > 1 ? (
          <View style={{ marginTop: spacing.sm, gap: spacing.xs }}>
            <ThemedText variant="captionMedium" color="textSecondary">
              Clinic locations ({affiliations.length})
            </ThemedText>
            <View style={[styles.wrapRow, { gap: spacing.xs }]}>
              {affiliations.map((aff) => {
                const isChecked = activeAffiliation?.clinicId === aff.clinicId;
                return (
                  <Pressable
                    key={`${aff.clinicId}-${aff.providerId ?? 'primary'}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isChecked }}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      if (onSelectClinic) onSelectClinic(aff.clinicId, doctor);
                      else onSelectDoctor(doctor);
                    }}
                    style={[
                      styles.clinicChip,
                      {
                        backgroundColor: isChecked ? colors.primaryLight : colors.surfaceSubtle,
                        borderColor: isChecked ? colors.primary : colors.border,
                        borderWidth: sizes.borderWidth,
                        borderRadius: radii.md,
                        paddingHorizontal: spacing.sm,
                        paddingVertical: spacing.xs,
                      },
                    ]}
                  >
                    <ThemedText
                      variant="captionMedium"
                      color={isChecked ? 'primaryText' : 'text'}
                      truncate
                    >
                      {aff.clinicName}
                    </ThemedText>
                    {!aff.supportsAppointments ? (
                      <ThemedText
                        variant="captionMedium"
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

        <View style={[styles.wrapRow, { marginTop: spacing.sm + spacing.xxs, gap: spacing.xs }]}>
          {isMembersOnlyLocked ? (
            <Badge
              label={restriction.membershipStatus === 'Pending' ? 'Membership Pending' : 'Members Only'}
              icon={restriction.membershipStatus === 'Pending' ? 'clock' : undefined}
              tone="warning"
              size="sm"
            />
          ) : isClinicOffline ? (
            showOfflinePill ? (
              <Badge label="Clinic Offline" icon="cloudOff" tone="warning" size="sm" />
            ) : null
          ) : (
            <Badge
              label={!supportsBooking ? 'Booking Paused' : nextLabel || 'Schedule online'}
              icon={!supportsBooking ? 'alert' : nextAt ? 'zap' : 'calendar'}
              tone={!supportsBooking ? 'warning' : nextAt ? 'success' : 'neutral'}
              size="sm"
            />
          )}
        </View>
      </Pressable>
    </MotionCardEnter>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexShrink: {
    flexShrink: 1,
  },
  flexOne: {
    flex: 1,
  },
  radioCircle: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  clinicChip: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
  },
});

export const BookingDoctorCard = memo(BookingDoctorCardComponent);
export default BookingDoctorCard;
