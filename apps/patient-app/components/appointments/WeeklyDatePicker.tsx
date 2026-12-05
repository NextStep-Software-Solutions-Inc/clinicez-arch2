import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import ThemedText from '@ui/ThemedText';
import { format, addDays, startOfDay, isToday, parseISO } from 'date-fns';
import { useAppTheme } from '../../contexts/ThemeContext';

const CELL_WIDTH = 52;
const DAYS_BEFORE_TODAY = 14;
const TOTAL_DAYS = 70; // 10 weeks of slots

interface WeeklyDatePickerProps {
  selectedDate: string; // YYYY-MM-DD
  onSelectDate: (date: string) => void;
  /** Dates that have at least one available slot (show a dot indicator) */
  availableDates?: string[];
}

interface DayItem {
  dateStr: string; // YYYY-MM-DD
  date: Date;
}

function buildDays(): DayItem[] {
  const today = startOfDay(new Date());
  return Array.from({ length: TOTAL_DAYS }, (_, i) => {
    const date = addDays(today, i - DAYS_BEFORE_TODAY);
    return {
      dateStr: format(date, 'yyyy-MM-dd'),
      date,
    };
  });
}

export default function WeeklyDatePicker({
  selectedDate,
  onSelectDate,
  availableDates = [],
}: WeeklyDatePickerProps) {
  const { colors, radii } = useAppTheme();
  const listRef = useRef<FlatList<DayItem>>(null);
  const days = useRef(buildDays()).current;
  const availableSet = useMemo(() => new Set(availableDates), [availableDates]);

  const [visibleMonth, setVisibleMonth] = useState(() => {
    try {
      return selectedDate
        ? format(parseISO(selectedDate), 'MMMM yyyy')
        : format(startOfDay(new Date()), 'MMMM yyyy');
    } catch {
      return format(startOfDay(new Date()), 'MMMM yyyy');
    }
  });

  useEffect(() => {
    try {
      if (selectedDate) {
        setVisibleMonth(format(parseISO(selectedDate), 'MMMM yyyy'));
      }
    } catch {
      // Keep current visible month if selectedDate is malformed
    }
  }, [selectedDate]);

  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: Array<{ item: DayItem }> }) => {
      if (viewableItems.length > 0) {
        const focal = viewableItems[Math.floor(viewableItems.length / 2)] ?? viewableItems[0];
        setVisibleMonth(format(focal.item.date, 'MMMM yyyy'));
      }
    },
    []
  );

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;

  // Scroll to selectedDate (or today) on mount
  useEffect(() => {
    const targetIdx = days.findIndex((d) => d.dateStr === selectedDate);
    const todayIndex = targetIdx >= 0 ? targetIdx : days.findIndex((d) => isToday(d.date));
    if (todayIndex >= 0) {
      const timer = setTimeout(() => {
        listRef.current?.scrollToIndex({
          index: todayIndex,
          animated: false,
          viewPosition: 0.3,
        });
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [days, selectedDate]);

  let selectedDate_ = selectedDate;
  try {
    parseISO(selectedDate);
  } catch {
    selectedDate_ = format(new Date(), 'yyyy-MM-dd');
  }

  return (
    <View>
      {/* Month indicator */}
      <View style={styles.monthRow}>
        <ThemedText variant="smallBold" color="textSecondary" style={styles.monthLabel}>
          {visibleMonth}
        </ThemedText>
      </View>

      <FlatList
        ref={listRef}
        data={days}
        keyExtractor={(item) => item.dateStr}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        getItemLayout={(_, index) => ({
          length: CELL_WIDTH,
          offset: CELL_WIDTH * index,
          index,
        })}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        onScrollToIndexFailed={({ index }) => {
          setTimeout(() => {
            listRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.3 });
          }, 150);
        }}
        renderItem={({ item }) => {
          const isSelected = item.dateStr === selectedDate_;
          const isNow = isToday(item.date);
          const isPast = item.date < startOfDay(new Date());
          const hasSlots = availableSet.has(item.dateStr);

          return (
            <Pressable
              onPress={() => {
                if (!isPast) onSelectDate(item.dateStr);
              }}
              accessibilityRole="button"
              accessibilityLabel={format(item.date, 'MMMM d, yyyy')}
              accessibilityState={{ selected: isSelected, disabled: isPast }}
              disabled={isPast}
              style={({ pressed, hovered }: any) => [
                styles.cell,
                hovered && !isPast && !isSelected && { backgroundColor: colors.surfaceSubtle },
                { opacity: isPast && !isSelected ? 0.45 : pressed ? 0.7 : 1 },
              ]}
            >
              <ThemedText
                variant="captionBold"
                style={[styles.dayName, { color: isSelected ? colors.primary : colors.text }]}
              >
                {format(item.date, 'EEE')}
              </ThemedText>

              <View
                style={[
                  styles.numberCircle,
                  { borderRadius: radii.full },
                  isSelected && { backgroundColor: colors.primary },
                ]}
              >
                <ThemedText
                  variant="bodyBold"
                  style={[
                    styles.dayNumber,
                    isSelected && { color: colors.onPrimary, fontWeight: '800' },
                    isNow && !isSelected && { color: colors.primary, fontWeight: '800' },
                  ]}
                >
                  {format(item.date, 'd')}
                </ThemedText>
              </View>

              {/* Availability dot */}
              {hasSlots && !isSelected && (
                <View
                  style={[
                    styles.availDot,
                    { backgroundColor: colors.primary, borderRadius: radii.full },
                  ]}
                />
              )}
              {!hasSlots && <View style={styles.availDotPlaceholder} />}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  monthRow: {
    paddingHorizontal: 12,
    paddingBottom: 4,
    paddingTop: 2,
  },
  monthLabel: {
    letterSpacing: 0.3,
  },
  list: {
    paddingHorizontal: 8,
    gap: 0,
  },
  cell: {
    width: CELL_WIDTH,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 6,
  },
  dayName: {
    textTransform: 'uppercase',
  },
  numberCircle: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumber: {},
  availDot: {
    width: 5,
    height: 5,
  },
  availDotPlaceholder: {
    width: 5,
    height: 5,
  },
});
