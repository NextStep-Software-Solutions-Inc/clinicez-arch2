import React, { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { DirectoryClinicDto } from '../../services/api/homeApi';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';

export interface BookingFacilityCardProps {
  clinic: DirectoryClinicDto;
  isClinicOffline?: boolean;
  showOfflineBadge?: boolean;
  unavailableReason?: string | null;
  distanceLabel?: string | null;
  onViewClinicInfo?: (clinicId: string) => void;
}

/** Selected clinic card showing logo squircle, full clinic title, status badge, hours, and info CTA. */
function BookingFacilityCardComponent({
  clinic,
  isClinicOffline,
  showOfflineBadge = true,
  unavailableReason,
  distanceLabel,
  onViewClinicInfo,
}: BookingFacilityCardProps) {
  const { colors, sizes, spacing } = useAppTheme();
  const effectiveOffline = isClinicOffline ?? clinic.isClinicOnline === false;
  const showOpenStatusBadge = !effectiveOffline && clinic.supportsAppointments;
  const showMembersOnlyBadge = Boolean(clinic.isGated && !clinic.isUnlocked);
  const showOfflineStatusBadge = effectiveOffline && showOfflineBadge;
  const showPausedBadge = !clinic.supportsAppointments;
  const hasAnyBadge =
    showOpenStatusBadge || showMembersOnlyBadge || showOfflineStatusBadge || showPausedBadge;

  return (
    <Card padding="lg">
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
              variant="h3"
              color="text"
              numberOfLines={2}
              accessibilityLabel={clinic.name}
            >
              {clinic.name}
            </ThemedText>

            {hasAnyBadge ? (
              <View style={[styles.badgeRow, { marginTop: spacing.xs, gap: spacing.xs }]}>
                {showOpenStatusBadge ? (
                  <Badge
                    label={clinic.openStatusLabel}
                    tone={clinic.isOpenNow ? 'success' : 'neutral'}
                    size="sm"
                  />
                ) : null}
                {showMembersOnlyBadge ? (
                  <Badge label="Members Only" icon="lock" tone="warning" size="sm" />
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

        {effectiveOffline ? (
          <ThemedText variant="caption" color="warningText">
            {unavailableReason || 'Offline — online booking is unavailable right now.'}
          </ThemedText>
        ) : null}

        {clinic.address || clinic.operatingHours || distanceLabel ? (
          <View style={{ gap: spacing.xs }}>
            {clinic.address ? (
              <View style={[styles.metaRow, { gap: spacing.xs }]}>
                <AppIcon name="building" size={14} color="textMuted" />
                <ThemedText variant="small" color="textSecondary" style={styles.flexOne}>
                  {clinic.address}
                </ThemedText>
              </View>
            ) : null}

            {distanceLabel ? (
              <View style={[styles.metaRow, { gap: spacing.xs }]}>
                <AppIcon name="navigation" size={14} color="info" />
                <ThemedText variant="smallBold" color="infoText" style={styles.flexOne}>
                  {distanceLabel}
                </ThemedText>
              </View>
            ) : null}

            {clinic.operatingHours ? (
              <View style={[styles.metaRow, { gap: spacing.xs }]}>
                <AppIcon name="clock" size={14} color="textMuted" />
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
    </Card>
  );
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
