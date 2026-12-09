import React, { memo, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { AvailableSlot } from '../../services/appointments/types';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import FilterChipBar, { type FilterChipItem } from '../ui/FilterChipBar';
import { AppIcon, type IconName } from '../ui/Icon';
import { MotionTransitionStage } from '../ui/Motion';
import { Skeleton } from '../ui/Skeleton';
import ThemedText from '../ui/ThemedText';
import type { ConsultationMode, TimeOfDayPeriod } from './bookingUtils';

export interface BookingSlotGridProps {
  selectedDateKey: string;
  selectedPeriod: TimeOfDayPeriod;
  periodCounts: Record<TimeOfDayPeriod, number>;
  onSelectPeriod: (period: TimeOfDayPeriod) => void;
  filteredSlots: AvailableSlot[];
  selectedSlot: AvailableSlot | null;
  recommendedSlotId: string | null;
  consultationMode: ConsultationMode;
  durationMins: number;
  isLoadingSlots: boolean;
  isBookingPaused: boolean;
  hideFilters?: boolean;
  showFastestBadge?: boolean;
  showModeInSubtitle?: boolean;
  unavailableIcon?: IconName;
  unavailableTitle?: string | null;
  unavailableMessage?: string | null;
  unavailableActionLabel?: string;
  onUnavailableActionPress?: () => void;
  onSelectSlot: (slot: AvailableSlot) => void;
}

const PERIOD_ORDER: TimeOfDayPeriod[] = ['morning', 'afternoon', 'evening'];

/** Time-of-day filter chips (`@ui/FilterChipBar`) with animated 2-column slot grid transitions. */
function BookingSlotGridComponent({
  selectedDateKey,
  selectedPeriod,
  periodCounts,
  onSelectPeriod,
  filteredSlots,
  selectedSlot,
  recommendedSlotId,
  consultationMode,
  durationMins,
  isLoadingSlots,
  isBookingPaused,
  hideFilters = false,
  showFastestBadge = true,
  showModeInSubtitle = true,
  unavailableIcon = 'clock',
  unavailableTitle,
  unavailableMessage,
  unavailableActionLabel,
  onUnavailableActionPress,
  onSelectSlot,
}: BookingSlotGridProps) {
  const { colors, radii, shadows, sizes, spacing } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const [periodDirection, setPeriodDirection] = useState<-1 | 0 | 1>(0);

  const periodItems = useMemo<FilterChipItem<TimeOfDayPeriod>[]>(
    () => [
      {
        key: 'morning',
        label: 'Morning',
        count: periodCounts.morning,
        disabled: periodCounts.morning === 0,
      },
      {
        key: 'afternoon',
        label: 'Afternoon',
        count: periodCounts.afternoon,
        disabled: periodCounts.afternoon === 0,
      },
      {
        key: 'evening',
        label: 'Evening',
        count: periodCounts.evening,
        disabled: periodCounts.evening === 0,
      },
    ],
    [periodCounts.afternoon, periodCounts.evening, periodCounts.morning],
  );

  const visiblePeriodItems = useMemo(
    () => periodItems.filter((item) => (item.count ?? 0) > 0),
    [periodItems],
  );
  const showPeriodTabs = visiblePeriodItems.length > 1;

  const handleSelectPeriod = (nextPeriod: TimeOfDayPeriod) => {
    const prevIdx = PERIOD_ORDER.indexOf(selectedPeriod);
    const nextIdx = PERIOD_ORDER.indexOf(nextPeriod);
    if (prevIdx !== nextIdx) {
      setPeriodDirection(nextIdx > prevIdx ? 1 : -1);
    }
    onSelectPeriod(nextPeriod);
  };

  const hasRecommended = filteredSlots.some((s) => s.id === recommendedSlotId);
  const gridCardSizing: ViewStyle = {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: isCompact ? '44%' : '30%',
    minWidth: 132,
  };
  const gridGap = isCompact ? spacing.sm : spacing.md;

  return (
    <View style={{ marginTop: spacing.lg }}>
      {!hideFilters ? (
        <>
          {showPeriodTabs ? (
            <FilterChipBar<TimeOfDayPeriod>
              items={visiblePeriodItems}
              selectedKey={selectedPeriod}
              onSelect={handleSelectPeriod}
              variant="solid"
              size={isCompact ? 'compact' : 'sm'}
              style={isCompact ? { marginHorizontal: -spacing.lg } : undefined}
              contentContainerStyle={{
                gap: spacing.sm,
                paddingHorizontal: isCompact ? spacing.lg : spacing.xs + spacing.xxs,
              }}
            />
          ) : null}

          <View
            style={[
              styles.sectionHeaderRow,
              { marginTop: showPeriodTabs ? spacing.lg : 0, marginBottom: spacing.md },
            ]}
          >
            <ThemedText variant="bodyMedium" color="text">
              Available Slots
            </ThemedText>

            {showFastestBadge && hasRecommended ? (
              <Badge label="Fastest Option" icon="zap" tone="success" size="sm" />
            ) : null}
          </View>
        </>
      ) : null}

      <MotionTransitionStage
        stageKey={`slots-${selectedDateKey}-${selectedPeriod}-${hideFilters ? 'blocked' : 'open'}`}
        direction={periodDirection}
        dimmed={false}
      >
        {isLoadingSlots ? (
          <View testID="booking-slots-skeleton" style={[styles.grid, { gap: gridGap }]}>
            {Array.from({ length: 6 }, (_, idx) => (
              <View
                key={`slot-skel-${idx}`}
                style={[
                  styles.slotCard,
                  gridCardSizing,
                  {
                    borderRadius: radii.lg,
                    backgroundColor: colors.card,
                    borderColor: colors.borderLight,
                    borderWidth: sizes.borderWidth,
                    padding: spacing.md,
                    gap: spacing.sm,
                  },
                ]}
              >
                <View style={styles.slotTopRow}>
                  <Skeleton width="56%" height={18} />
                  <Skeleton width={20} height={20} radius={radii.full} />
                </View>
                <Skeleton width="76%" height={12} />
              </View>
            ))}
          </View>
        ) : filteredSlots.length === 0 || hideFilters ? (
          <EmptyState
            centered
            icon={unavailableIcon}
            title={unavailableTitle || 'No slots available'}
            message={unavailableMessage || 'Try selecting another date or time of day.'}
            actionLabel={unavailableActionLabel}
            onActionPress={onUnavailableActionPress}
          />
        ) : (
          <View style={[styles.grid, { gap: gridGap }]}>
            {filteredSlots.map((slot) => {
              const isSelected = selectedSlot?.id === slot.id;
              const isRecommended = slot.id === recommendedSlotId;
              const slotSubtitle = isRecommended
                ? `Earliest · ${durationMins} mins`
                : showModeInSubtitle
                  ? `${consultationMode === 'telehealth' ? 'Telehealth' : 'In-Person'} · ${durationMins} mins`
                  : `${durationMins} mins`;

              return (
                <Pressable
                  key={slot.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: isSelected, disabled: isBookingPaused }}
                  {...(Platform.OS === 'web'
                    ? ({ 'aria-checked': isSelected } as Record<string, unknown>)
                    : {})}
                  accessibilityLabel={`Slot at ${slot.displayTime || slot.time}`}
                  disabled={isBookingPaused}
                  onPress={() => {
                    if (!isBookingPaused) onSelectSlot(slot);
                  }}
                  style={(state) => {
                    const s = state as { pressed: boolean; hovered?: boolean; focused?: boolean };
                    return [
                      styles.slotCard,
                      gridCardSizing,
                      {
                        borderRadius: radii.lg,
                        backgroundColor: isSelected ? colors.primary : colors.card,
                        borderColor: isSelected
                          ? colors.primary
                          : s.hovered
                            ? colors.borderDark
                            : colors.border,
                        borderWidth: sizes.borderWidth,
                        padding: spacing.md,
                        opacity: isBookingPaused ? 0.5 : s.pressed ? 0.88 : 1,
                      },
                      shadows.sm,
                      Platform.OS === 'web'
                        ? ({
                            cursor: isBookingPaused ? 'default' : 'pointer',
                            outlineStyle: 'none',
                            transition: 'background-color 140ms ease, border-color 140ms ease',
                          } as unknown as ViewStyle)
                        : null,
                    ];
                  }}
                >
                  <View style={styles.slotTopRow}>
                    <ThemedText
                      variant={isSelected ? 'bodyMedium' : 'body'}
                      color={isSelected ? 'onPrimary' : 'text'}
                      truncate
                    >
                      {slot.displayTime || slot.time}
                    </ThemedText>

                    <View
                      style={[
                        styles.radioCircle,
                        {
                          borderRadius: radii.full,
                          backgroundColor: isSelected ? colors.onPrimary : colors.card,
                          borderColor: isSelected ? colors.onPrimary : colors.borderDark,
                          borderWidth: sizes.borderWidth,
                        },
                      ]}
                    >
                      {isSelected ? (
                        <AppIcon name="check" size={11} color="primaryDark" strokeWidth={3} />
                      ) : null}
                    </View>
                  </View>

                  <View style={[styles.slotBottomRow, { marginTop: spacing.xs, gap: spacing.xs }]}>
                    <ThemedText
                      variant="caption"
                      color={isSelected ? 'onPrimary' : 'textMuted'}
                      truncate
                      style={styles.flexOne}
                    >
                      {slotSubtitle}
                    </ThemedText>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </MotionTransitionStage>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: '100%',
  },
  slotCard: {
    maxWidth: '100%',
  },
  slotTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  radioCircle: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  flexOne: {
    flex: 1,
  },
});

export const BookingSlotGrid = memo(BookingSlotGridComponent);
export default BookingSlotGrid;
