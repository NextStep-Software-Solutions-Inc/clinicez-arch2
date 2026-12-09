import React, { memo } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { format, parseISO } from 'date-fns';
import { AppIcon } from '../ui/Icon';
import Button from '../ui/Button';
import ThemedText from '../ui/ThemedText';
import AppointmentStatusBadge from './AppointmentStatusBadge';
import { SquircleThumb } from '../discovery/DetailUiParts';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { AppointmentItem } from '../../services/appointments/types';
import { resolveDisplayProviderName } from './prepGuideModel';

export interface PastAppointmentCardProps {
  appointment: AppointmentItem;
  onPressCard: () => void;
  onViewSummaryPress: () => void;
  onBookAgainPress: () => void;
}

function PastAppointmentCardComponent({
  appointment,
  onPressCard,
  onViewSummaryPress,
  onBookAgainPress,
}: PastAppointmentCardProps) {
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

  const dateFormatted = (() => {
    try {
      return format(scheduledDate, 'MMM d, yyyy');
    } catch {
      return appointment.scheduledAt;
    }
  })();

  const providerName = resolveDisplayProviderName(appointment.provider.name, appointment.status);
  const serviceTitle = appointment.serviceType || 'Consultation';
  const isCanceled = appointment.status === 'canceled';
  const hasPublishedNotes =
    !isCanceled &&
    Boolean(
      appointment.clinicalAssessment ||
        appointment.doctorPlan ||
        appointment.prescriptionsSummary ||
        appointment.attachedDocuments.length > 0,
    );

  return (
    <Pressable
      accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
      accessibilityLabel={`Past appointment with ${providerName}`}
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
            size={48}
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
            {serviceTitle} • {dateFormatted}
          </ThemedText>

          {hasPublishedNotes ? (
            <View style={[styles.notesRow, { marginTop: spacing.xs, gap: spacing.xs }]}>
              <View style={styles.iconLineWrap}>
                <AppIcon name="badgeCheck" size={14} color="primaryText" />
              </View>
              <ThemedText variant="smallBold" color="primaryText" style={styles.flexText}>
                Notes & Rx Published
              </ThemedText>
            </View>
          ) : null}
        </View>
      </View>

      {/* Canonical @ui Action Buttons */}
      <View
        style={[
          stackActions ? styles.actionsStacked : styles.actionsRow,
          { marginTop: spacing.md, gap: spacing.sm },
        ]}
      >
        <View style={stackActions ? styles.fullSlot : styles.equalSlot}>
          <Button
            label="View Summary"
            variant="outline"
            size="sm"
            shape="pill"
            icon="document"
            fullWidth
            accessibilityLabel="View Visit Summary"
            onPress={(e) => {
              e?.stopPropagation?.();
              onViewSummaryPress();
            }}
          />
        </View>

        <View style={stackActions ? styles.fullSlot : styles.equalSlot}>
          <Button
            label="Book Again"
            variant="secondary"
            size="sm"
            shape="pill"
            icon="rotateCcw"
            fullWidth
            accessibilityLabel="Book Again"
            onPress={(e) => {
              e?.stopPropagation?.();
              onBookAgainPress();
            }}
          />
        </View>
      </View>
    </Pressable>
  );
}

export const PastAppointmentCard = memo(PastAppointmentCardComponent);
export default PastAppointmentCard;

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
  notesRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  flexText: {
    flex: 1,
    minWidth: 0,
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
