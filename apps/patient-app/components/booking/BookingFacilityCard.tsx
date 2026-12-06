import React, { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { DirectoryClinicDto } from '../../services/api/homeApi';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import { Skeleton } from '../ui/Skeleton';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';

export interface BookingFacilityCardProps {
  clinic: DirectoryClinicDto;
  isClinicOffline?: boolean;
  showOfflineBadge?: boolean;
  isLoadingCapabilities?: boolean;
  variant?: 'card' | 'section';
  unavailableReason?: string | null;
  distanceLabel?: string | null;
  onViewClinicInfo?: (clinicId: string) => void;
}

/** Selected clinic block showing logo squircle, full clinic title, status badge, hours, and info CTA. */
function BookingFacilityCardComponent({
  clinic,
  isClinicOffline,
  showOfflineBadge = true,
  isLoadingCapabilities = false,
  variant = 'card',
  unavailableReason,
  distanceLabel,
  onViewClinicInfo,
}: BookingFacilityCardProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const effectiveOffline = isClinicOffline ?? clinic.isClinicOnline === false;
  const showOpenStatusBadge = !effectiveOffline && clinic.supportsAppointments;
  const showMembersOnlyBadge = Boolean(clinic.isGated && !clinic.isUnlocked);
  const showOfflineStatusBadge = effectiveOffline && showOfflineBadge;
  const showPausedBadge = !showMembersOnlyBadge && !clinic.supportsAppointments;
  const hasAnyBadge =
    showOpenStatusBadge || showMembersOnlyBadge || showOfflineStatusBadge || showPausedBadge;

  const content = (
    <View style={{ gap: spacing.md }}>
      <View style={[styles.headerRow, { gap: spacing.md }]}>
        <SquircleThumb
          name={clinic.name}
          logoUrl={clinic.logoUrl}
          size={48}
          fallbackIcon="building"
        />

        <View style={styles.titleCol}>
          <ThemedText
            variant="bodyMedium"
            compact={isCompact}
            color="text"
            numberOfLines={2}
            accessibilityLabel={clinic.name}
          >
            {clinic.name}
          </ThemedText>

          {isLoadingCapabilities ? (
            <Skeleton
              testID="booking-facility-status-skeleton"
              width={92}
              height={22}
              radius={radii.full}
              style={{ marginTop: spacing.xs }}
            />
          ) : hasAnyBadge ? (
            <View style={[styles.badgeRow, { marginTop: spacing.xs, gap: spacing.xs }]}>
              {showOpenStatusBadge ? (
                <Badge
                  label={clinic.openStatusLabel}
                  tone={clinic.isOpenNow ? 'success' : 'neutral'}
                  size="sm"
                />
              ) : null}
              {showMembersOnlyBadge ? (
                <Badge label="Members Only" tone="warning" size="sm" />
              ) : null}
              {showOfflineStatusBadge ? (
                <Badge label="Clinic Offline" icon="cloudOff" tone="warning" size="sm" />
              ) : null}
              {showPausedBadge ? (
                <Badge label="Booking Paused" icon="alert" tone="warning" size="sm" />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>

      {!isLoadingCapabilities && effectiveOffline ? (
        <ThemedText variant="caption" color="warningText">
          {unavailableReason || 'Offline — online booking is unavailable right now.'}
        </ThemedText>
      ) : null}

      {clinic.address || clinic.operatingHours || distanceLabel ? (
        <View style={{ gap: spacing.xs }}>
          {clinic.address ? (
            <View style={[styles.metaRow, { gap: spacing.xs }]}>
              <AppIcon name="building" size={14} strokeWidth={1.5} color="textMuted" />
              <ThemedText variant="small" color="textSecondary" style={styles.flexOne}>
                {clinic.address}
              </ThemedText>
            </View>
          ) : null}

          {distanceLabel ? (
            <View style={[styles.metaRow, { gap: spacing.xs }]}>
              <AppIcon name="navigation" size={14} strokeWidth={1.5} color="info" />
              <ThemedText variant="smallMedium" color="infoText" style={styles.flexOne}>
                {distanceLabel}
              </ThemedText>
            </View>
          ) : null}

          {clinic.operatingHours ? (
            <View style={[styles.metaRow, { gap: spacing.xs }]}>
              <AppIcon name="clock" size={14} strokeWidth={1.5} color="textMuted" />
              <ThemedText variant="small" color="textSecondary" style={styles.flexOne}>
                Hours: {clinic.operatingHours}
              </ThemedText>
            </View>
          ) : null}
        </View>
      ) : null}

      {onViewClinicInfo ? (
        <View
          style={[
            styles.footerRow,
            {
              borderTopColor: colors.borderLight,
              borderTopWidth: sizes.borderWidth,
              paddingTop: spacing.md,
            },
          ]}
        >
          <Button
            label="View Info"
            variant="secondary"
            size="sm"
            shape="pill"
            iconRight="arrowRight"
            accessibilityLabel="View facility information"
            onPress={() => onViewClinicInfo(clinic.id)}
          />
        </View>
      ) : null}
    </View>
  );

  if (variant === 'section') {
    return content;
  }

  return <Card padding="lg">{content}</Card>;
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  titleCol: {
    flex: 1,
    minWidth: 0,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  flexOne: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});

export const BookingFacilityCard = memo(BookingFacilityCardComponent);
export default BookingFacilityCard;
