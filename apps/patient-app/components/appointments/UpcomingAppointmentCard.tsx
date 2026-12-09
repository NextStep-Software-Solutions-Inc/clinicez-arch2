import React, { memo } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { format, isToday, parseISO } from 'date-fns';
import { AppIcon } from '../ui/Icon';
import Button from '../ui/Button';
import ThemedText from '../ui/ThemedText';
import AppointmentStatusBadge from './AppointmentStatusBadge';
import { SquircleThumb } from '../discovery/DetailUiParts';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { AppointmentItem } from '../../services/appointments/types';
import { resolveDisplayProviderName } from './prepGuideModel';

export interface UpcomingAppointmentCardProps {
  appointment: AppointmentItem;
  onPressCard: () => void;
  onCheckInPassPress: () => void;
  onGetDirectionsPress: () => void;
  onReschedulePress: () => void;
}

function UpcomingAppointmentCardComponent({
  appointment,
  onPressCard,
  onCheckInPassPress,
  onGetDirectionsPress,
  onReschedulePress,
}: UpcomingAppointmentCardProps) {
  const { colors, radii, sizes, spacing, shadows } = useAppTheme();
  const { width } = useBreakpoint();
  const stackActions = width < 360;

  const scheduledDate = (() => {
    try {
      return parseISO(appointment.scheduledAt);
    } catch {
      return new Date();
    }
  })();

  const isTodayAppt = isToday(scheduledDate);
  const dateFormatted = (() => {
    try {
      if (appointment.isTimeSlotUnassigned) {
        return isTodayAppt
          ? 'Today • Time TBD by clinic'
          : `${format(scheduledDate, 'EEEE, MMM d')} • Time TBD by clinic`;
      }
      if (isTodayAppt) {
        return `Today, ${format(scheduledDate, 'h:mm a')}`;
      }
      return format(scheduledDate, 'EEEE, MMM d • h:mm a');
    } catch {
      return appointment.scheduledAt;
    }
  })();

  const providerName = resolveDisplayProviderName(appointment.provider.name, appointment.status);
  const serviceTitle = appointment.serviceType || 'Consultation';
  const clinicName = appointment.clinic.name || 'Clinic';

  return (
    <Pressable
      accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
      accessibilityLabel={`Upcoming appointment with ${providerName}`}
      onPress={onPressCard}
      style={(s) => {
        const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
        return [
          styles.card,
          shadows.sm,
          {
            backgroundColor: state.hovered ? colors.surface : colors.card,
            borderColor: state.hovered ? colors.primaryBorder : colors.border,
            borderWidth: sizes.borderWidth,
            borderRadius: radii.xl,
            padding: spacing.lg,
            opacity: state.pressed ? 0.94 : 1,
          },
          Platform.OS === 'web'
            ? ({
                cursor: 'pointer',
                transition: 'border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease',
              } as unknown as ViewStyle)
            : null,
          Platform.OS === 'web' && state.focused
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
      {/* Top Header: Apple Squircle Avatar + Provider Info + Status Badge */}
      <View style={styles.headerRow}>
        <View style={[styles.avatarContainer, { marginRight: spacing.md }]}>
          <SquircleThumb
            name={providerName}
            logoUrl={appointment.provider.avatarUrl}
            size={52}
          />
        </View>

        <View style={styles.providerInfoColumn}>
          <View style={[styles.nameBadgeRow, { gap: spacing.sm }]}>
            <ThemedText variant="bodyBold" numberOfLines={1} style={styles.providerTitle}>
              {providerName}
            </ThemedText>
            <AppointmentStatusBadge status={appointment.status} size="sm" />
          </View>

          <ThemedText variant="small" color="textSecondary" numberOfLines={1}>
            {serviceTitle}
          </ThemedText>

          <View style={[styles.clinicRow, { marginTop: spacing.xs, gap: spacing.xs + spacing.xxs }]}>
            <View style={styles.iconLineWrap}>
              <AppIcon name="building" size={14} color="primaryText" />
            </View>
            <ThemedText
              variant="small"
              color="textSecondary"
              numberOfLines={2}
              style={styles.flexText}
            >
              {clinicName}
            </ThemedText>
          </View>
        </View>
      </View>

      {/* Schedule Info Tray */}
      <View
        style={[
          styles.scheduleBox,
          {
            backgroundColor: colors.surfaceSubtle,
            borderRadius: radii.md,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm + spacing.xxs,
            marginTop: spacing.md,
            rowGap: spacing.xs,
            columnGap: spacing.sm,
          },
        ]}
      >
        <View style={[styles.timeRow, { gap: spacing.sm }]}>
          <AppIcon
            name={isTodayAppt ? 'calendar' : 'clock'}
            size={15}
            color="primaryText"
          />
          <ThemedText variant="smallBold" numberOfLines={1}>
            {dateFormatted}
          </ThemedText>
        </View>

        {appointment.subject ? (
          <ThemedText
            variant="small"
            color="textSecondary"
            numberOfLines={2}
            style={styles.subjectText}
          >
            {appointment.subject}
          </ThemedText>
        ) : null}
      </View>

      {/* Canonical @ui Action Buttons */}
      <View
        style={[
          stackActions ? styles.actionsStacked : styles.actionsRow,
          { marginTop: spacing.md, gap: spacing.sm },
        ]}
      >
        {isTodayAppt ? (
          <>
            <View style={stackActions ? styles.fullSlot : styles.equalSlot}>
              <Button
                label="View Details"
                variant="primary"
                size="sm"
                shape="pill"
                icon="calendar"
                fullWidth
                accessibilityLabel="View Appointment Details"
                onPress={(e) => {
                  e?.stopPropagation?.();
                  onCheckInPassPress();
                }}
              />
            </View>

            <View style={stackActions ? styles.fullSlot : styles.equalSlot}>
              <Button
                label="Get Directions"
                variant="outline"
                size="sm"
                shape="pill"
                icon="navigation"
                fullWidth
                accessibilityLabel="Get Directions"
                onPress={(e) => {
                  e?.stopPropagation?.();
                  onGetDirectionsPress();
                }}
              />
            </View>
          </>
        ) : (
          <>
            <View style={stackActions ? styles.fullSlot : styles.equalSlot}>
              <Button
                label="View Details"
                variant="secondary"
                size="sm"
                shape="pill"
                icon="calendar"
                fullWidth
                accessibilityLabel="View Appointment Details"
                onPress={(e) => {
                  e?.stopPropagation?.();
                  onPressCard();
                }}
              />
            </View>

            <View style={stackActions ? styles.fullSlot : styles.equalSlot}>
              <Button
                label="Reschedule"
                variant="outline"
                size="sm"
                shape="pill"
                icon="clipboardPen"
                fullWidth
                accessibilityLabel="Reschedule Appointment"
                onPress={(e) => {
                  e?.stopPropagation?.();
                  onReschedulePress();
                }}
              />
            </View>
          </>
        )}
      </View>
    </Pressable>
  );
}

export const UpcomingAppointmentCard = memo(UpcomingAppointmentCardComponent);
export default UpcomingAppointmentCard;

const styles = StyleSheet.create({
  card: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarContainer: {
    flexShrink: 0,
  },
  iconLineWrap: {
    height: 18,
    justifyContent: 'center',
    flexShrink: 0,
  },
  providerInfoColumn: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  providerTitle: {
    flex: 1,
    minWidth: 0,
  },
  nameBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clinicRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  flexText: {
    flex: 1,
    minWidth: 0,
  },
  scheduleBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  subjectText: {
    flexShrink: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionsStacked: {
    flexDirection: 'column',
  },
  equalSlot: {
    flex: 1,
    minWidth: 0,
  },
  fullSlot: {
    width: '100%',
  },
});
