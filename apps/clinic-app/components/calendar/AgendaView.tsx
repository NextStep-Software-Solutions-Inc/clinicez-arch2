import React, { useState, useMemo, useEffect } from 'react';
import { ScrollView, View, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import ThemedText from '../ui/ThemedText';
import Chip from '../ui/Chip';
import Badge from '../ui/Badge';
import Icon from '../ui/Icon';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import { CalendarSkeleton } from './CalendarSkeleton';
import { AppointmentCard } from './AppointmentCard';
import type { CalendarViewProps, ExtendedAppointmentItem } from './types';
import {
  formatHumanDate,
  getAppointmentLocalDateTime,
  getManilaTodayStr,
  parseAppointmentTimestampMs,
  partitionAgendaAppointments,
  toDateString,
} from './calendarUtils';

const STATUS_FILTERS: { label: string; value: string }[] = [
  { label: 'All', value: 'ALL' },
  { label: 'Confirmed', value: 'Confirmed' },
  { label: 'Checked In', value: 'CheckedIn' },
  { label: 'Pending', value: 'Pending' },
];

export function AgendaView({
  currentDate,
  appointments,
  isLoading,
  error,
  onRetry,
  onSelectSlot,
  onSelectAppointment,
  onCheckIn,
  onReschedule,
  onCancel,
}: CalendarViewProps) {
  const [selectedFilter, setSelectedFilter] = useState<string>('ALL');
  const [showEarlierInMonth, setShowEarlierInMonth] = useState<boolean>(false);

  const currentDateStr = toDateString(currentDate);
  const todayStr = getManilaTodayStr();

  // Reset the earlier-in-month toggle whenever the selected date/month changes (Today, <, >)
  useEffect(() => {
    setShowEarlierInMonth(false);
  }, [currentDateStr]);

  const { upcoming: upcomingAppointments, earlier: earlierAppointments } = useMemo(
    () => partitionAgendaAppointments(appointments, currentDateStr),
    [appointments, currentDateStr]
  );

  const dateScopedAppointments = useMemo(
    () =>
      showEarlierInMonth
        ? [...earlierAppointments, ...upcomingAppointments]
        : upcomingAppointments,
    [showEarlierInMonth, earlierAppointments, upcomingAppointments]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {
      ALL: dateScopedAppointments.length,
      Confirmed: 0,
      CheckedIn: 0,
      Pending: 0,
    };
    for (const appt of dateScopedAppointments) {
      if (appt.status in counts) {
        counts[appt.status] += 1;
      }
    }
    return counts;
  }, [dateScopedAppointments]);

  const filteredAppointments = useMemo(() => {
    if (selectedFilter === 'ALL') return dateScopedAppointments;
    return dateScopedAppointments.filter((a) => a.status === selectedFilter);
  }, [dateScopedAppointments, selectedFilter]);

  // Group chronologically by clinic-local date
  const grouped = useMemo(() => {
    const map: Record<string, ExtendedAppointmentItem[]> = {};
    const sorted = [...filteredAppointments].sort((a, b) => {
      const msA = parseAppointmentTimestampMs(a.scheduledAt);
      const msB = parseAppointmentTimestampMs(b.scheduledAt);
      if (Number.isFinite(msA) && Number.isFinite(msB) && msA !== msB) {
        return msA - msB;
      }
      return a.scheduledAt.localeCompare(b.scheduledAt);
    });

    for (const a of sorted) {
      const d = getAppointmentLocalDateTime(a.scheduledAt).dateStr;
      if (!map[d]) map[d] = [];
      map[d].push(a);
    }
    return map;
  }, [filteredAppointments]);

  if (isLoading) {
    return <CalendarSkeleton viewMode="agenda" />;
  }

  if (error) {
    return (
      <View data-testid="calendar-error-state" testID="calendar-error-state">
        <ErrorState
          title="Failed to load clinic calendar"
          message={error.message || 'Please check your connection and try again.'}
          onRetry={onRetry}
        />
      </View>
    );
  }

  const groupKeys = Object.keys(grouped);
  const emptyDescription =
    earlierAppointments.length > 0 && !showEarlierInMonth
      ? `No appointments from ${formatHumanDate(currentDateStr)} onward in this month. ${earlierAppointments.length} earlier ${earlierAppointments.length === 1 ? 'appointment is' : 'appointments are'} available via "Earlier in month".`
      : 'There are no scheduled appointments matching your criteria.';

  return (
    <View
      data-testid="calendar-agenda-view"
      testID="calendar-agenda-view"
      style={styles.container}
    >
      {/* Status & Period Scope Filter Bar */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterBarScroll}
        contentContainerStyle={styles.filterBar}
        data-testid="agenda-status-filter-bar"
        testID="agenda-status-filter-bar"
      >
        {STATUS_FILTERS.map((f) => {
          const active = selectedFilter === f.value;
          return (
            <Chip
              key={f.value}
              label={f.label}
              count={statusCounts[f.value] ?? 0}
              active={active}
              size="sm"
              accessibilityLabel={`Filter by ${f.label}`}
              onPress={() => setSelectedFilter(f.value)}
            />
          );
        })}

        {earlierAppointments.length > 0 ? (
          <Chip
            label="Earlier in month"
            icon="clock"
            count={earlierAppointments.length}
            active={showEarlierInMonth}
            tone="neutral"
            size="sm"
            testID="agenda-toggle-earlier"
            accessibilityLabel={
              showEarlierInMonth
                ? 'Hide earlier appointments in this month'
                : 'Include earlier appointments in this month'
            }
            onPress={() => setShowEarlierInMonth((prev) => !prev)}
          />
        ) : null}
      </ScrollView>

      {/* Empty State */}
      {groupKeys.length === 0 ? (
        <View data-testid="agenda-empty" testID="agenda-empty" style={styles.emptyWrapper}>
          <EmptyState
            icon="calendar"
            title="No appointments scheduled"
            description={emptyDescription}
            actionTitle="New appointment"
            onAction={() => {
              if (onSelectSlot) {
                onSelectSlot(currentDate, '09:00');
              }
            }}
          />
        </View>
      ) : (
        /* Grouped list of appointments */
        groupKeys.map((dateStr) => {
          const list = grouped[dateStr];
          const isTodayGroup = dateStr === todayStr;
          return (
            <View
              key={dateStr}
              data-testid={`agenda-group-${dateStr}`}
              testID={`agenda-group-${dateStr}`}
              style={styles.groupSection}
            >
              <View
                data-testid="agenda-group-header"
                testID="agenda-group-header"
                style={styles.groupHeader}
              >
                <View style={styles.groupDateRow}>
                  <Icon
                    name="calendar"
                    size={theme.sizes.iconSm}
                    color={theme.colors.primary}
                  />
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {formatHumanDate(dateStr)}
                  </ThemedText>
                  {isTodayGroup ? (
                    <Badge variant="primary" size="xs" label="Today" />
                  ) : null}
                </View>
                <Badge
                  variant="neutral"
                  size="xs"
                  label={`${list.length} ${list.length === 1 ? 'appointment' : 'appointments'}`}
                />
              </View>

              {list.map((appt) => (
                <AppointmentCard
                  key={appt.id}
                  appointment={appt}
                  variant="standard"
                  onSelect={onSelectAppointment}
                  onCheckIn={onCheckIn}
                  onReschedule={onReschedule}
                  onCancel={onCancel}
                />
              ))}
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.md,
  },
  filterBarScroll: {
    width: '100%',
    maxWidth: '100%',
    flexGrow: 0,
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: theme.spacing.xs,
    paddingRight: theme.spacing.xs,
  },
  emptyWrapper: {
    paddingVertical: theme.spacing['2xl'],
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  groupSection: {
    gap: theme.spacing.sm,
  },
  groupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  groupDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
});

export default AgendaView;
