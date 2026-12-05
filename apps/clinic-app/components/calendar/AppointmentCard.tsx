import React from 'react';
import { View, StyleSheet, Pressable, Platform, ViewStyle } from 'react-native';
import { theme } from '../../constants/theme';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import Badge, { type BadgeVariant } from '../ui/Badge';
import Button from '../ui/Button';
import type { ExtendedAppointmentItem, ClinicalUrgency } from './types';
import type { AppointmentStatus } from '../../services/clinicService';
import {
  resolveAppointmentUrgency,
  resolveUrgencyTokens,
  resolveStatusTokens,
  getAppointmentLocalDateTime,
  isAppointmentOverdue,
  isAppointmentTerminal,
} from './calendarUtils';

function mapUrgencyToDotColor(urgency: ClinicalUrgency): string {
  if (urgency === 'STAT') return theme.colors.emergency;
  if (urgency === 'Urgent') return theme.colors.urgent;
  return theme.colors.primary;
}

function mapUrgencyToBadgeVariant(urgency: ClinicalUrgency): BadgeVariant {
  if (urgency === 'STAT') return 'emergency';
  if (urgency === 'Urgent') return 'urgent';
  return 'primary';
}

function mapStatusToBadgeVariant(status: AppointmentStatus): BadgeVariant {
  switch (status) {
    case 'CheckedIn':
      return 'success';
    case 'InConsultation':
      return 'purple';
    case 'Pending':
      return 'warning';
    case 'Cancelled':
      return 'emergency';
    case 'Completed':
    case 'NoShow':
      return 'neutral';
    case 'Confirmed':
    default:
      return 'primary';
  }
}

export interface AppointmentCardProps {
  appointment: ExtendedAppointmentItem;
  variant?: 'compact' | 'timeline' | 'standard';
  onSelect: (appointment: ExtendedAppointmentItem) => void;
  onCheckIn?: (appointment: ExtendedAppointmentItem) => void;
  onReschedule?: (appointment: ExtendedAppointmentItem) => void;
  onCancel?: (appointment: ExtendedAppointmentItem) => void;
  style?: ViewStyle;
}

export function AppointmentCard({
  appointment,
  variant = 'standard',
  onSelect,
  onCheckIn,
  onReschedule,
  onCancel,
  style,
}: AppointmentCardProps) {
  const urgency = resolveAppointmentUrgency(appointment);
  const urgencyTokens = resolveUrgencyTokens(urgency);
  const statusTokens = resolveStatusTokens(appointment.status);
  const hasLegacyTeleconsultService =
    appointment.appointmentType === undefined &&
    appointment.isTeleconsult === undefined &&
    /^teleconsult(ation)?$/i.test((appointment.serviceType || '').trim());
  const isTeleconsult =
    appointment.appointmentType === 'Teleconsult' ||
    appointment.isTeleconsult === true ||
    hasLegacyTeleconsultService;

  const { formattedTime } = getAppointmentLocalDateTime(appointment.scheduledAt);
  const isTimeUnassigned = Boolean(appointment.isTimeSlotUnassigned);
  const displayTimeLabel = isTimeUnassigned ? 'Time TBD' : formattedTime;
  const displayDoctorName =
    appointment.doctorName || (appointment.status === 'Pending' && !appointment.doctorId ? 'To be assigned' : undefined);
  const isTerminal = isAppointmentTerminal(appointment.status);
  const isOverdue = isAppointmentOverdue(appointment);
  const canCheckInQuick = Boolean(
    onCheckIn && (appointment.status === 'Confirmed' || appointment.status === 'Pending')
  );
  const canRescheduleQuick = Boolean(onReschedule && !isTerminal);
  const canCancelQuick = Boolean(onCancel && !isTerminal);
  const hasQuickActions = canCheckInQuick || canRescheduleQuick || canCancelQuick;

  // Compact variant: for MonthView day cells
  if (variant === 'compact') {
    return (
      <Pressable
        data-testid={`appointment-card-${appointment.id}`}
        testID={`appointment-card-${appointment.id}`}
        data-appointment-id={appointment.id}
        data-urgency={urgency}
        data-status={appointment.status}
        accessibilityRole="button"
        accessibilityLabel={`${appointment.patientName}, ${formattedTime}, ${urgencyTokens.label}`}
        onPress={() => onSelect(appointment)}
        style={({ pressed }) => [
          styles.compactChip,
          {
            backgroundColor: urgencyTokens.badgeBg,
            borderColor: urgencyTokens.borderColor,
          },
          pressed && styles.pressed,
          style,
        ]}
      >
        <View style={styles.compactRow}>
          <ThemedText
            data-testid="card-patient-name"
            variant="caption"
            style={[
              styles.compactText,
              { color: urgencyTokens.badgeText, flex: 1 },
              statusTokens.isStrikethrough && styles.strikethrough,
            ]}
            numberOfLines={1}
          >
            {displayTimeLabel ? `${displayTimeLabel} ` : ''}
            {appointment.patientName}
          </ThemedText>
          {isOverdue ? (
            <View
              data-testid="card-overdue-badge"
              testID="card-overdue-badge"
              style={styles.compactOverdueBadge}
            >
              <Icon name="clock" size={10} color={theme.colors.warningText} />
            </View>
          ) : null}

          {isTeleconsult ? (
            <View data-testid="card-teleconsult-badge" testID="card-teleconsult-badge">
              <Icon name="video" size={10} color={urgencyTokens.badgeText} />
            </View>
          ) : null}

          {appointment.lastReminderSentAt ? (
            <View data-testid="card-reminder-badge" testID="card-reminder-badge">
              <Icon name="bell" size={10} color={urgencyTokens.badgeText} />
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  }

  // Timeline variant: for WeekView & DayView slotted blocks
  if (variant === 'timeline') {
    const timelineBorderColor =
      urgency === 'STAT' || urgency === 'Urgent'
        ? urgencyTokens.borderColor
        : theme.colors.border;
    return (
      <Pressable
        data-testid={`appointment-card-${appointment.id}`}
        testID={`appointment-card-${appointment.id}`}
        data-appointment-id={appointment.id}
        data-urgency={urgency}
        data-status={appointment.status}
        accessibilityRole="button"
        accessibilityLabel={`${appointment.patientName}, ${appointment.serviceType || 'Consultation'}`}
        onPress={() => onSelect(appointment)}
        style={({ pressed, hovered }: any) => [
          styles.timelineCard,
          {
            borderColor: hovered ? theme.colors.primaryBorder : timelineBorderColor,
            backgroundColor: theme.colors.surface,
          },
          pressed && styles.pressed,
          style,
        ]}
      >
        <View style={styles.topRow}>
          <View style={styles.timelineTitleWrap}>
            <View
              style={[
                styles.urgencyDot,
                { backgroundColor: mapUrgencyToDotColor(urgency) },
              ]}
            />
            <ThemedText
              data-testid="card-patient-name"
              variant="smallBold"
              style={[
                styles.patientName,
                statusTokens.isStrikethrough && styles.strikethrough,
              ]}
              numberOfLines={1}
            >
              {appointment.patientName}
            </ThemedText>
          </View>
          <View
            data-testid="card-urgency-badge"
            style={[
              styles.badge,
              {
                backgroundColor: urgencyTokens.badgeBg,
              },
            ]}
          >
            <ThemedText
              variant="caption"
              style={{ color: urgencyTokens.badgeText, fontWeight: '700' }}
            >
              {urgencyTokens.label}
            </ThemedText>
          </View>
        </View>

        <View style={styles.badgeRow}>
          <View
            data-testid="card-status-badge"
            style={[
              styles.badge,
              {
                backgroundColor: statusTokens.badgeBg,
              },
            ]}
          >
            <ThemedText
              variant="caption"
              style={{ color: statusTokens.badgeText }}
            >
              {statusTokens.label}
            </ThemedText>
          </View>
          {isOverdue ? (
            <View
              data-testid="card-overdue-badge"
              testID="card-overdue-badge"
              style={styles.timelineOverdueBadge}
            >
              <ThemedText
                variant="caption"
                color={theme.colors.warningText}
                style={{ fontWeight: '700' }}
              >
                Overdue
              </ThemedText>
            </View>
          ) : null}
          {isTeleconsult ? (
            <View
              data-testid="card-teleconsult-badge"
              testID="card-teleconsult-badge"
              style={styles.timelineTeleconsultBadge}
            >
              <Icon name="video" size={12} color={theme.colors.infoText} />
            </View>
          ) : null}

          {appointment.lastReminderSentAt ? (
            <View
              data-testid="card-reminder-badge"
              testID="card-reminder-badge"
              style={styles.timelineReminderBadge}
            >
              <Icon name="bell" size={12} color={theme.colors.primaryDark} />
            </View>
          ) : null}
          {displayDoctorName ? (
            <ThemedText
              data-testid="card-doctor-name"
              variant="caption"
              color={theme.colors.textSecondary}
              numberOfLines={1}
            >
              {isTimeUnassigned ? `${displayDoctorName} · Time TBD` : displayDoctorName}
            </ThemedText>
          ) : isTimeUnassigned ? (
            <ThemedText
              data-testid="card-time-tbd"
              variant="caption"
              color={theme.colors.warningText}
              numberOfLines={1}
            >
              Time TBD
            </ThemedText>
          ) : null}
        </View>
      </Pressable>
    );
  }

  // Standard variant: clean structured timetable card with left time block & quick actions for AgendaView
  const urgencyBadgeVariant = mapUrgencyToBadgeVariant(urgency);
  const statusBadgeVariant = mapStatusToBadgeVariant(appointment.status);
  const urgencyDotColor = mapUrgencyToDotColor(urgency);
  const outerBorderColor =
    urgency === 'STAT'
      ? theme.colors.emergencyBorder
      : urgency === 'Urgent'
      ? theme.colors.urgentBorder
      : theme.colors.border;

  return (
    <View
      data-testid={`appointment-card-${appointment.id}`}
      testID={`appointment-card-${appointment.id}`}
      data-appointment-id={appointment.id}
      data-urgency={urgency}
      data-status={appointment.status}
      style={[
        styles.standardCard,
        {
          borderColor: outerBorderColor,
          backgroundColor: theme.colors.surface,
        },
        style,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Appointment for ${appointment.patientName}`}
        onPress={() => onSelect(appointment)}
        style={({ pressed, hovered }: any) => [
          styles.cardContentPressable,
          hovered && styles.cardContentHover,
          pressed && styles.pressed,
        ]}
      >
        {/* Left Time Block */}
        {displayTimeLabel ? (
          <View style={styles.timeBlock}>
            <View style={styles.timeBlockTopRow}>
              <View style={[styles.urgencyDot, { backgroundColor: urgencyDotColor }]} />
              <ThemedText variant="smallBold" color={theme.colors.text} numberOfLines={1}>
                {displayTimeLabel}
              </ThemedText>
            </View>
            <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
              {isTimeUnassigned ? 'Clinic assigns' : `${appointment.durationMinutes || 30} min`}
            </ThemedText>
          </View>
        ) : null}

        {/* Right Details Column */}
        <View style={styles.cardMainColumn}>
          <View style={styles.topRow}>
            <View style={styles.titleInfo}>
              <ThemedText
                data-testid="card-patient-name"
                variant="bodyBold"
                style={[
                  styles.patientName,
                  statusTokens.isStrikethrough && styles.strikethrough,
                ]}
                numberOfLines={1}
              >
                {appointment.patientName}
              </ThemedText>
              {(displayDoctorName || appointment.roomName) ? (
                <View style={styles.providerRow}>
                  {displayDoctorName ? (
                    <View style={styles.providerInline}>
                      <Icon
                        name="physician"
                        size={theme.sizes.iconSm - 2}
                        color={theme.colors.textMuted}
                      />
                      <ThemedText
                        data-testid="card-doctor-name"
                        variant="small"
                        color={theme.colors.textSecondary}
                        numberOfLines={1}
                      >
                        {displayDoctorName}
                      </ThemedText>
                    </View>
                  ) : null}
                  {appointment.roomName ? (
                    <ThemedText variant="small" color={theme.colors.textMuted} numberOfLines={1}>
                      · {appointment.roomName}
                    </ThemedText>
                  ) : null}
                </View>
              ) : null}
            </View>

            <View data-testid="card-urgency-badge" testID="card-urgency-badge">
              <Badge variant={urgencyBadgeVariant} size="sm" label={urgencyTokens.label} />
            </View>
          </View>

          <View style={styles.metaRow}>
            <View data-testid="card-status-badge" testID="card-status-badge">
              <Badge variant={statusBadgeVariant} size="sm" label={statusTokens.label} />
            </View>

            {isOverdue ? (
              <View data-testid="card-overdue-badge" testID="card-overdue-badge">
                <Badge variant="warning" size="sm" icon="clock" label="Overdue" />
              </View>
            ) : null}

            {isTeleconsult ? (
              <View data-testid="card-teleconsult-badge" testID="card-teleconsult-badge">
                <Badge variant="info" size="sm" icon="video" label="Teleconsult" />
              </View>
            ) : null}

            {appointment.lastReminderSentAt ? (
              <View data-testid="card-reminder-badge" testID="card-reminder-badge">
                <Badge variant="primary" size="sm" icon="bell" label="Reminder Sent" />
              </View>
            ) : null}
          </View>

          {appointment.reason ? (
            <ThemedText
              variant="small"
              color={theme.colors.textSecondary}
              style={styles.reasonText}
              numberOfLines={2}
            >
              Reason: {appointment.reason}
            </ThemedText>
          ) : null}
        </View>
      </Pressable>

      {/* Action buttons row (sibling to avoid nested <button> in HTML) */}
      {hasQuickActions ? (
        <View style={styles.actionsRow}>
          {canCheckInQuick ? (
            <Button
              size="xs"
              variant="primary"
              icon="check"
              title="Check In"
              testID={`btn-checkin-${appointment.id}`}
              {...({ 'data-testid': `btn-checkin-${appointment.id}` } as Record<string, unknown>)}
              onPress={(e) => {
                e?.stopPropagation?.();
                onCheckIn!(appointment);
              }}
            />
          ) : null}

          {canRescheduleQuick ? (
            <Button
              size="xs"
              variant="outline"
              icon="calendar"
              title="Reschedule"
              testID={`btn-reschedule-${appointment.id}`}
              {...({ 'data-testid': `btn-reschedule-${appointment.id}` } as Record<string, unknown>)}
              onPress={(e) => {
                e?.stopPropagation?.();
                onReschedule!(appointment);
              }}
            />
          ) : null}

          {canCancelQuick ? (
            <Button
              size="xs"
              variant="dangerGhost"
              title="Cancel"
              testID={`btn-cancel-${appointment.id}`}
              {...({ 'data-testid': `btn-cancel-${appointment.id}` } as Record<string, unknown>)}
              onPress={(e) => {
                e?.stopPropagation?.();
                onCancel!(appointment);
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cardContentPressable: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 120ms cubic-bezier(0.2, 0, 0, 1)',
        } as any)
      : {}),
  },
  cardContentHover: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  timeBlock: {
    minWidth: 92,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    flexShrink: 0,
  },
  timeBlockTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  urgencyDot: {
    width: 7,
    height: 7,
    borderRadius: theme.radii.full,
    flexShrink: 0,
  },
  cardMainColumn: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  providerInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  timelineTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  compactChip: {
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    marginTop: 2,
  },
  compactText: {
    fontWeight: '600',
  },
  timelineCard: {
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.xs,
    ...theme.shadows.sm,
  },
  standardCard: {
    width: '100%',
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    ...theme.shadows.sm,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  titleInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  patientName: {
    color: theme.colors.text,
  },
  badge: {
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
    alignSelf: 'flex-start',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginTop: 2,
  },
  reasonText: {
    marginTop: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
  },
  actionBtnPrimary: {
    backgroundColor: theme.colors.primary,
  },
  actionBtnSecondary: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  actionBtnGhost: {
    paddingHorizontal: theme.spacing.xs,
  },
  strikethrough: {
    textDecorationLine: 'line-through',
  },
  pressed: {
    opacity: 0.75,
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  reminderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.primaryLight,
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
  },
  timelineReminderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.primaryLight,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: theme.radii.xs,
  },
  teleconsultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.infoBg,
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
  },
  timelineTeleconsultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.infoBg,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: theme.radii.xs,
  },
  overdueBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
  },
  timelineOverdueBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: theme.radii.xs,
  },
  compactOverdueBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.warningBg,
    borderRadius: theme.radii.xs,
    paddingHorizontal: 2,
    paddingVertical: 1,
  },
});

export default AppointmentCard;
