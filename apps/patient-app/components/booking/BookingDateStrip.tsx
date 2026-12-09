import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { addDays, differenceInCalendarDays, format, isSameDay, subDays } from 'date-fns';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { hasDateStripAvailability } from '../../services/search/directorySearchService';
import { getManilaTodayDate } from '../../services/appointments/slotUtils';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import ThemedText from '../ui/ThemedText';
import { formatLocalDateKey } from './bookingUtils';

export interface BookingDateStripProps {
  now: Date;
  selectedDate: Date;
  isAtToday: boolean;
  isBookingPaused: boolean;
  isLoadingSlots: boolean;
  openSlotsCount: number;
  availableDaysOfWeek: ReadonlySet<number>;
  checkedSlotCountsByDate?: ReadonlyMap<string, number>;
  maxAdvanceBookingDays?: number;
  topMargin?: number;
  onSelectDate: (date: Date) => void;
}

const DEFAULT_SCROLL_DAYS = 30;
const DAY_CARD_WIDTH = 60;
const DAY_CARD_GAP = 8;
const DAY_STEP_PX = DAY_CARD_WIDTH + DAY_CARD_GAP;

/** Horizontally scrollable clinic booking horizon strip supporting swipe gestures and button controls. */
function BookingDateStripComponent({
  now,
  selectedDate,
  isAtToday,
  isBookingPaused,
  isLoadingSlots,
  openSlotsCount,
  availableDaysOfWeek,
  checkedSlotCountsByDate,
  maxAdvanceBookingDays = DEFAULT_SCROLL_DAYS,
  topMargin,
  onSelectDate,
}: BookingDateStripProps) {
  const { colors, radii, shadows, sizes, spacing } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const scrollRef = useRef<ScrollView>(null);
  const today = useMemo(() => getManilaTodayDate(now), [now]);
  const totalDays = Math.min(365, Math.max(1, Math.floor(maxAdvanceBookingDays ?? DEFAULT_SCROLL_DAYS)));
  const stripDays = useMemo(
    () => Array.from({ length: totalDays }, (_, i) => addDays(today, i)),
    [today, totalDays],
  );
  const [scrolledMonthTitle, setScrolledMonthTitle] = useState<string | null>(null);
  const selectedIndex = useMemo(
    () => Math.max(0, differenceInCalendarDays(selectedDate, today)),
    [selectedDate, today],
  );
  const isAtMaxDate = selectedIndex >= stripDays.length - 1;

  useEffect(() => {
    setScrolledMonthTitle(null);
    const targetX = Math.max(0, (selectedIndex - 1) * DAY_STEP_PX);
    scrollRef.current?.scrollTo?.({ x: targetX, animated: true });
  }, [selectedIndex]);

  const monthTitle = scrolledMonthTitle ?? format(selectedDate, 'MMMM yyyy');
  const ringClearance = spacing.xs + spacing.xxs;

  return (
    <View style={{ marginTop: topMargin ?? spacing.xl }}>
      <View style={styles.monthHeaderRow}>
        <View style={[styles.monthTitleCluster, { gap: spacing.sm }]}>
          <ThemedText variant="bodyMedium" color="text">
            {monthTitle}
          </ThemedText>

          {!isAtToday ? (
            <Button
              label="Today"
              variant="secondary"
              size="xs"
              shape="pill"
              accessibilityLabel="Jump to today"
              onPress={() => onSelectDate(getManilaTodayDate(now))}
            />
          ) : null}
        </View>

        <View style={[styles.monthControlsRow, { gap: spacing.xs }]}>
          <IconButton
            icon="chevronLeft"
            tone="outline"
            accessibilityLabel="Previous day"
            disabled={isAtToday}
            onPress={() => {
              if (!isAtToday) onSelectDate(subDays(selectedDate, 1));
            }}
          />
          <IconButton
            icon="forward"
            tone="outline"
            accessibilityLabel="Next day"
            disabled={isAtMaxDate}
            onPress={() => {
              if (!isAtMaxDate) onSelectDate(addDays(selectedDate, 1));
            }}
          />
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
        bounces={false}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const x = e.nativeEvent.contentOffset.x;
          const approxIdx = Math.min(
            stripDays.length - 1,
            Math.max(0, Math.round(x / DAY_STEP_PX) + 1),
          );
          const focalDay = stripDays[approxIdx];
          if (focalDay) setScrolledMonthTitle(format(focalDay, 'MMMM yyyy'));
        }}
        style={[
          styles.scrollStrip,
          {
            marginTop: spacing.sm,
            marginHorizontal: isCompact ? -spacing.lg : -ringClearance,
          },
          Platform.OS === 'web'
            ? ({ overscrollBehaviorX: 'none' } as unknown as ViewStyle)
            : null,
        ]}
        contentContainerStyle={{
          gap: DAY_CARD_GAP,
          paddingVertical: ringClearance,
          paddingHorizontal: isCompact ? spacing.lg : ringClearance,
        }}
      >
        {stripDays.map((day) => {
          const isSelected = isSameDay(day, selectedDate);
          const dateKey = formatLocalDateKey(day);
          const hasAvailability = hasDateStripAvailability({
            day,
            dateKey,
            isSelected,
            isBookingPaused,
            isLoadingSlots,
            openSlotsCount,
            availableDaysOfWeek,
            checkedSlotCountsByDate,
          });

          return (
            <Pressable
              key={day.toISOString()}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={format(day, 'EEEE, MMMM d')}
              onPress={() => onSelectDate(day)}
              style={(state) => {
                const s = state as { pressed: boolean; hovered?: boolean; focused?: boolean };
                return [
                  styles.dayCard,
                  {
                    width: DAY_CARD_WIDTH,
                    borderRadius: radii.lg,
                    backgroundColor: isSelected ? colors.primary : colors.card,
                    borderColor: isSelected
                      ? colors.primary
                      : s.hovered
                        ? colors.borderDark
                        : colors.border,
                    borderWidth: sizes.borderWidth,
                    paddingVertical: spacing.md,
                    opacity: s.pressed ? 0.85 : 1,
                  },
                  isSelected ? shadows.sm : null,
                  Platform.OS === 'web'
                    ? ({ cursor: 'pointer', transition: 'background-color 140ms ease' } as unknown as ViewStyle)
                    : null,
                  Platform.OS === 'web' && s.focused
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
              <ThemedText
                variant="caption"
                color={isSelected ? 'onPrimary' : 'textMuted'}
                style={styles.centerText}
              >
                {format(day, 'EEE')}
              </ThemedText>

              <ThemedText
                variant={isSelected ? 'bodyMedium' : 'body'}
                color={isSelected ? 'onPrimary' : 'text'}
                style={[styles.centerText, { marginTop: spacing.xxs }]}
              >
                {format(day, 'dd')}
              </ThemedText>

              <View
                style={[
                  styles.dayDot,
                  {
                    borderRadius: radii.full,
                    backgroundColor: hasAvailability
                      ? isSelected
                        ? colors.onPrimary
                        : colors.success
                      : colors.transparent,
                    marginTop: spacing.xs,
                  },
                ]}
              />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  monthHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  monthTitleCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
  },
  monthControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  scrollStrip: {
    flexGrow: 0,
  },
  dayCard: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerText: {
    textAlign: 'center',
  },
  dayDot: {
    width: 6,
    height: 6,
  },
});

export const BookingDateStrip = memo(BookingDateStripComponent);
export default BookingDateStrip;
