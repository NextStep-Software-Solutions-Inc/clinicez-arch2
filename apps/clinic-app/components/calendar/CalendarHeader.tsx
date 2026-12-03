import React from 'react';
import { View, StyleSheet, Pressable, Platform, ScrollView } from 'react-native';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import Chip from '../ui/Chip';
import Button from '../ui/Button';
import Tabs, { type TabOption } from '../ui/Tabs';
import { buildWebTooltipProps } from '../ui/textUtils';
import type { CalendarHeaderProps, CalendarViewMode } from './types';
import { formatDateTitle } from './calendarUtils';
import { DoctorChipAvatar, DOCTOR_AVATAR_CHIP_STYLE } from './DoctorChipAvatar';

const VIEW_MODE_OPTIONS: ReadonlyArray<TabOption<CalendarViewMode>> = [
  { value: 'month', label: 'Month', testID: 'btn-view-month' },
  { value: 'week', label: 'Week', testID: 'btn-view-week' },
  { value: 'day', label: 'Day', testID: 'btn-view-day' },
  { value: 'agenda', label: 'Agenda', testID: 'btn-view-agenda' },
];

export function CalendarHeader({
  viewMode,
  currentDate,
  title,
  onViewModeChange,
  onPrev,
  onNext,
  onToday,
  activeDoctorId,
  onDoctorChange,
  doctors,
  onOpenRosters,
}: CalendarHeaderProps) {
  const { width, isCompact } = useBreakpoint();
  const isVerySmall = width < 520;
  const displayTitle = title || formatDateTitle(viewMode, currentDate);
  const showDoctorChips = Boolean(doctors && doctors.length > 0 && onDoctorChange);
  const showProviderBar = showDoctorChips || Boolean(onOpenRosters);

  return (
    <View
      data-testid="calendar-header"
      testID="calendar-header"
      style={[styles.container, isCompact && styles.containerCompact]}
    >
      {/* Row 1: Navigation controls, Period Title & View Switcher */}
      <View style={[styles.topRow, isCompact && styles.topRowCompact]}>
        {/* Left: Nav controls (Prev, Today, Next) & Title */}
        <View
          data-testid="calendar-nav-controls"
          testID="calendar-nav-controls"
          style={[styles.navControls, isCompact && styles.navControlsCompact]}
        >
          <View style={styles.buttonGroup}>
            <Pressable
              data-testid="btn-prev"
              testID="btn-prev"
              accessibilityRole="button"
              accessibilityLabel="Previous Period"
              onPress={onPrev}
              {...buildWebTooltipProps({
                slot: 'calendar-prev',
                tooltipText: 'Previous period',
                triggerMode: 'always',
              })}
              style={({ pressed, hovered }: any) => [
                styles.iconNavButton,
                hovered && !pressed && styles.navButtonHover,
                pressed && styles.pressed,
              ]}
            >
              <Icon
                name="chevronLeft"
                size={theme.sizes.iconSm}
                color={theme.colors.textSecondary}
              />
            </Pressable>

            <View style={styles.navDivider} />

            <Pressable
              data-testid="btn-today"
              testID="btn-today"
              accessibilityRole="button"
              accessibilityLabel="Today"
              onPress={onToday}
              style={({ pressed, hovered }: any) => [
                styles.todayButton,
                hovered && !pressed && styles.navButtonHover,
                pressed && styles.pressed,
              ]}
            >
              <ThemedText variant="smallBold" style={styles.navButtonText}>
                Today
              </ThemedText>
            </Pressable>

            <View style={styles.navDivider} />

            <Pressable
              data-testid="btn-next"
              testID="btn-next"
              accessibilityRole="button"
              accessibilityLabel="Next Period"
              onPress={onNext}
              {...buildWebTooltipProps({
                slot: 'calendar-next',
                tooltipText: 'Next period',
                triggerMode: 'always',
              })}
              style={({ pressed, hovered }: any) => [
                styles.iconNavButton,
                hovered && !pressed && styles.navButtonHover,
                pressed && styles.pressed,
              ]}
            >
              <Icon
                name="chevronRight"
                size={theme.sizes.iconSm}
                color={theme.colors.textSecondary}
              />
            </Pressable>
          </View>

          <ThemedText
            data-testid="calendar-title"
            testID="calendar-title"
            variant={isCompact ? 'bodyBold' : 'h3'}
            style={styles.titleText}
            numberOfLines={1}
          >
            {displayTitle}
          </ThemedText>
        </View>

        {/* Right: Canonical Sliding View Switcher */}
        <Tabs<CalendarViewMode>
          variant="segmented"
          size={isCompact ? 'sm' : 'md'}
          fullWidth={isCompact}
          options={VIEW_MODE_OPTIONS}
          value={viewMode}
          onChange={onViewModeChange}
          accessibilityLabel="Calendar view mode"
          testID="calendar-view-switcher"
        />
      </View>

      {/* Row 2: Dedicated Horizontally Scrollable Doctor Filter Row + Doctor Rosters Action */}
      {showProviderBar ? (
        <View
          data-testid="calendar-doctor-filter-row"
          testID="calendar-doctor-filter-row"
          style={styles.doctorRow}
        >
          {showDoctorChips ? (
            <>
              {!isCompact ? (
                <View style={styles.doctorRowLabel}>
                  <Icon
                    name="staff"
                    size={theme.sizes.iconSm - 2}
                    color={theme.colors.textMuted}
                  />
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Providers
                  </ThemedText>
                </View>
              ) : null}

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.doctorScroll}
                contentContainerStyle={styles.doctorFilter}
              >
                <Chip
                  label="All Doctors"
                  icon="staff"
                  iconOnly={isVerySmall}
                  tooltip={isVerySmall ? 'All Doctors' : undefined}
                  accessibilityLabel="All Doctors"
                  testID="chip-doctor-all"
                  size="sm"
                  active={!activeDoctorId}
                  onPress={() => onDoctorChange!(undefined)}
                />
                {doctors!.map((d) => {
                  const isActive = activeDoctorId === d.id;
                  return (
                    <Chip
                      key={d.id}
                      label={d.name}
                      iconOnly={isVerySmall}
                      tooltip={isVerySmall ? d.name : undefined}
                      accessibilityLabel={d.name}
                      testID={`chip-doctor-${d.id}`}
                      leftElement={
                        <DoctorChipAvatar
                          name={d.name}
                          avatarUrl={d.avatarUrl}
                          active={isActive}
                        />
                      }
                      size="sm"
                      active={isActive}
                      style={!isVerySmall ? DOCTOR_AVATAR_CHIP_STYLE : undefined}
                      onPress={() => onDoctorChange!(d.id)}
                    />
                  );
                })}
              </ScrollView>
            </>
          ) : (
            <View style={styles.doctorSpacer} />
          )}

          {onOpenRosters ? (
            <View style={styles.rosterActionWrap}>
              <Button
                size="xs"
                variant="ghost"
                icon="calendar"
                title={isCompact ? undefined : 'Doctor Rosters'}
                iconOnly={isCompact}
                tooltip="Doctor Rosters & Shift Schedules"
                accessibilityLabel="Doctor Rosters"
                testID="btn-calendar-rosters"
                onPress={onOpenRosters}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    flexDirection: 'column',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  containerCompact: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  topRow: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  topRowCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: theme.spacing.sm,
  },
  navControls: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    minWidth: 0,
    maxWidth: '100%',
  },
  navControlsCompact: {
    width: '100%',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  buttonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    padding: 2,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexShrink: 0,
  },
  iconNavButton: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm - 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.sm,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  todayButton: {
    height: theme.sizes.controlSm - 4,
    paddingHorizontal: theme.spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.sm,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  navButtonHover: {
    backgroundColor: theme.colors.surface,
  },
  navDivider: {
    width: theme.sizes.borderWidth,
    height: theme.sizes.iconSm,
    backgroundColor: theme.colors.border,
  },
  navButtonText: {
    color: theme.colors.text,
  },
  titleText: {
    color: theme.colors.text,
    flexShrink: 1,
    minWidth: 0,
  },
  doctorRow: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  doctorRowLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  doctorScroll: {
    flex: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  doctorFilter: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: theme.spacing.xs,
    paddingRight: theme.spacing.xs,
  },
  doctorSpacer: {
    flex: 1,
  },
  rosterActionWrap: {
    flexShrink: 0,
    paddingLeft: theme.spacing.xs,
    borderLeftWidth: theme.sizes.borderWidth,
    borderLeftColor: theme.colors.borderLight,
  },
  pressed: {
    opacity: 0.75,
  },
});

export default CalendarHeader;
