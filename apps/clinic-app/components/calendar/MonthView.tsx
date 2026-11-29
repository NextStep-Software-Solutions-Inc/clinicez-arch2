import React, { useMemo } from 'react';
import { View, StyleSheet, Pressable, ScrollView } from 'react-native';
import { theme } from '../../constants/theme';
import ThemedText from '../ui/ThemedText';
import ErrorState from '../ui/ErrorState';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { CalendarSkeleton } from './CalendarSkeleton';
import type { CalendarViewProps, ExtendedAppointmentItem } from './types';
import {
  generateMonthGrid,
  resolveUrgencyTokens,
  getManilaTodayStr,
} from './calendarUtils';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function MonthView({
  currentDate,
  appointments,
  isLoading,
  error,
  onRetry,
  onSelectDate,
  onSelectAppointment,
}: CalendarViewProps) {
  const { isDesktop } = useBreakpoint();

  if (isLoading) {
    return <CalendarSkeleton viewMode="month" />;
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

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1; // 1-12
  const todayStr = getManilaTodayStr();

  const cells = useMemo(
    () => generateMonthGrid(year, month, appointments, todayStr),
    [year, month, appointments, todayStr]
  );

  const gridContent = (
    <View style={[styles.gridWrapper, isDesktop && styles.desktopGridWrapper]}>
      {/* Day-of-week header */}
      <View style={styles.headerRow}>
        {DAY_LABELS.map((day) => (
          <View key={day} style={styles.headerCell}>
            <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
              {day}
            </ThemedText>
          </View>
        ))}
      </View>

      {/* 7-column 42-cell matrix */}
      <View
        data-testid="calendar-month-grid"
        testID="calendar-month-grid"
        style={styles.grid}
      >
        {cells.map((cell, index) => {
          const isToday = cell.isToday;
          const isCurrentMonth = cell.isCurrentMonth;
          const isLastColumn = (index + 1) % 7 === 0;
          const count = cell.appointments.length;
          const visibleAppts = cell.appointments.slice(0, 3);
          const remaining = count - visibleAppts.length;

          return (
            <View
              key={cell.dateString}
              data-testid={`month-cell-${cell.dateString}`}
              testID={`month-cell-${cell.dateString}`}
              data-is-current-month={String(isCurrentMonth)}
              data-is-today={String(isToday)}
              style={[
                styles.cell,
                isLastColumn && styles.lastColumnCell,
                !isCurrentMonth && styles.outsideMonthCell,
                isToday && styles.todayCell,
              ]}
            >
              {/* Cell Header: Day Number and Count Badge (clickable without nesting chips) */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${cell.dateString}, ${count} appointments`}
                onPress={() => onSelectDate(cell.date)}
                style={({ pressed }) => [styles.cellHeader, pressed && styles.pressed]}
              >
                <View style={[styles.dayNumberWrapper, isToday && styles.todayNumberWrapper]}>
                  <ThemedText
                    data-testid="cell-day-number"
                    variant="smallBold"
                    color={
                      isToday
                        ? theme.colors.onPrimary
                        : isCurrentMonth
                        ? theme.colors.text
                        : theme.colors.textLight
                    }
                  >
                    {cell.dayNumber}
                  </ThemedText>
                </View>

                {count > 0 ? (
                  <View
                    data-testid="cell-count-badge"
                    style={styles.countBadge}
                  >
                    <ThemedText
                      variant="caption"
                      color={theme.colors.primary}
                      style={{ fontWeight: '700' }}
                    >
                      {count}
                    </ThemedText>
                  </View>
                ) : null}
              </Pressable>

              {/* Appointment Chips */}
              <View style={styles.chipContainer}>
                {visibleAppts.map((appt) => {
                  const urgency = appt.urgency || 'Routine';
                  const urgencyTokens = resolveUrgencyTokens(urgency);
                  return (
                    <Pressable
                      key={appt.id}
                      data-testid={`cell-chip-${appt.id}`}
                      testID={`cell-chip-${appt.id}`}
                      data-urgency={urgency}
                      accessibilityRole="button"
                      onPress={(e) => {
                        e.stopPropagation();
                        onSelectAppointment(appt);
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: urgencyTokens.badgeBg,
                          borderColor: urgencyTokens.borderColor,
                        },
                      ]}
                    >
                      <ThemedText
                        variant="caption"
                        style={[
                          styles.chipText,
                          { color: urgencyTokens.badgeText },
                        ]}
                        numberOfLines={1}
                      >
                        {appt.patientName}
                      </ThemedText>
                    </Pressable>
                  );
                })}

                {remaining > 0 ? (
                  <ThemedText
                    variant="caption"
                    color={theme.colors.textMuted}
                    style={styles.moreText}
                  >
                    +{remaining} more
                  </ThemedText>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );

  if (isDesktop) {
    return <View style={styles.desktopContainer}>{gridContent}</View>;
  }

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator
      style={styles.horizontalScroll}
      contentContainerStyle={styles.scrollContent}
    >
      {gridContent}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  desktopContainer: {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    overflow: 'hidden',
  },
  horizontalScroll: {
    width: '100%',
    maxWidth: '100%',
  },
  scrollContent: {
    flexGrow: 1,
  },
  gridWrapper: {
    minWidth: 680,
    flex: 1,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  desktopGridWrapper: {
    width: '100%',
    minWidth: 0,
    maxWidth: '100%',
    flex: undefined,
  },
  headerRow: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceSubtle,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
  },
  headerCell: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    maxWidth: '14.285714%',
    overflow: 'hidden',
    paddingVertical: theme.spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  cell: {
    width: '14.285714%', // 100% / 7 columns
    flexBasis: '14.285714%',
    flexGrow: 0,
    flexShrink: 0,
    maxWidth: '14.285714%',
    minWidth: 0,
    minHeight: 90,
    borderRightWidth: theme.sizes.borderWidth,
    borderBottomWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.xs,
    backgroundColor: theme.colors.surface,
    overflow: 'hidden',
  },
  lastColumnCell: {
    borderRightWidth: 0,
  },
  outsideMonthCell: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  todayCell: {
    backgroundColor: theme.colors.primarySubtle,
  },
  cellHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  dayNumberWrapper: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.full,
  },
  todayNumberWrapper: {
    backgroundColor: theme.colors.primary,
  },
  countBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
  },
  chipContainer: {
    width: '100%',
    minWidth: 0,
    overflow: 'hidden',
    gap: 2,
  },
  chip: {
    width: '100%',
    minWidth: 0,
    overflow: 'hidden',
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 1,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
  },
  chipText: {
    fontWeight: '600',
    flexShrink: 1,
    minWidth: 0,
  },
  moreText: {
    marginTop: 2,
    fontWeight: '500',
  },
  pressed: {
    opacity: 0.8,
  },
});

export default MonthView;
