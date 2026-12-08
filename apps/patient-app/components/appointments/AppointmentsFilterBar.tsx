import React, { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { FilterChipBar, type FilterChipItem } from '../ui/FilterChipBar';
import IconButton from '../ui/IconButton';
import SearchBar from '../ui/SearchBar';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';

export type AppointmentFilterTab = 'all' | 'upcoming' | 'past' | 'drafts';

export interface AppointmentsFilterBarProps {
  searchQuery: string;
  onSearchChange: (text: string) => void;
  activeTab?: AppointmentFilterTab;
  onSelectTab?: (tab: AppointmentFilterTab) => void;
  counts?: {
    all: number;
    upcoming: number;
    past: number;
    drafts?: number;
  };
  onFilterSlidersPress?: () => void;
  hideTabs?: boolean;
}

function AppointmentsFilterBarComponent({
  searchQuery,
  onSearchChange,
  activeTab = 'all',
  onSelectTab,
  counts,
  onFilterSlidersPress,
  hideTabs = false,
}: AppointmentsFilterBarProps) {
  const { spacing, sizes } = useAppTheme();
  const { isCompact } = useBreakpoint();

  const tabItems = useMemo<FilterChipItem<AppointmentFilterTab>[]>(
    () =>
      counts
        ? [
            { key: 'all', label: 'All', count: counts.all },
            { key: 'upcoming', label: 'Upcoming', count: counts.upcoming },
            { key: 'past', label: 'Past', count: counts.past },
            { key: 'drafts', label: 'Drafts', count: counts.drafts },
          ]
        : [],
    [counts],
  );

  return (
    <View style={[styles.container, { gap: spacing.md }]}>
      <SearchBar
        variant="pill"
        size="lg"
        value={searchQuery}
        onChangeText={onSearchChange}
        onClear={() => onSearchChange('')}
        placeholder="Search clinics, doctors, appointments..."
        accessibilityLabel="Search clinics, doctors, appointments"
        rightSlot={
          onFilterSlidersPress ? (
            <IconButton
              icon="sliders"
              tone="tinted"
              hitSize={sizes.controlSm + spacing.xs}
              accessibilityLabel="Filter appointments"
              onPress={onFilterSlidersPress}
            />
          ) : undefined
        }
      />

      {!hideTabs && tabItems.length > 0 && onSelectTab ? (
        <FilterChipBar<AppointmentFilterTab>
          showZeroCount
          items={tabItems}
          selectedKey={activeTab}
          onSelect={onSelectTab}
          style={isCompact ? { marginHorizontal: -spacing.lg } : undefined}
          contentContainerStyle={
            isCompact
              ? { gap: spacing.sm, paddingHorizontal: spacing.lg }
              : undefined
          }
        />
      ) : null}
    </View>
  );
}

export const AppointmentsFilterBar = memo(AppointmentsFilterBarComponent);
export default AppointmentsFilterBar;

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
});
