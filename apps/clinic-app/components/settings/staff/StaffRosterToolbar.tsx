import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, SearchBar, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { StaffRole } from '../../../services/clinicService';
import type { StaffStatusFilter } from '../../../utils/staffManagement';
import { Chip } from '../common';

export interface StaffRosterToolbarProps {
  isCompact: boolean;
  totalStaffCount: number;
  filteredStaffCount: number;
  searchQuery: string;
  onChangeSearchQuery: (value: string) => void;
  statusFilter: StaffStatusFilter;
  onChangeStatusFilter: (value: StaffStatusFilter) => void;
  statusCounts: {
    all: number;
    active: number;
    invited: number;
    inactive: number;
  };
  roleFilter: StaffRole | 'all';
  onChangeRoleFilter: (value: StaffRole | 'all') => void;
  roleFilterOptions: Array<{ role: StaffRole; count: number }>;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
}

export default function StaffRosterToolbar({
  isCompact,
  totalStaffCount,
  filteredStaffCount,
  searchQuery,
  onChangeSearchQuery,
  statusFilter,
  onChangeStatusFilter,
  statusCounts,
  roleFilter,
  onChangeRoleFilter,
  roleFilterOptions,
  hasActiveFilters,
  onClearFilters,
}: StaffRosterToolbarProps) {
  return (
    <View style={styles.filterToolbar} testID="staff-filter-toolbar">
      <View style={styles.filterTopRow}>
        <SearchBar
          containerStyle={isCompact ? styles.filterSearchInputMobile : styles.filterSearchInput}
          value={searchQuery}
          onChangeText={onChangeSearchQuery}
          onClear={() => onChangeSearchQuery('')}
          placeholder="Search name, email, or PRC..."
          accessibilityLabel="Search staff members"
          inputTestID="staff-search-input"
          testID="staff-search-bar"
          autoCapitalize="none"
          autoCorrect={false}
          size="md"
        />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={isCompact ? styles.filterChipScrollMobile : styles.filterChipScroll}
          contentContainerStyle={styles.filterChipGroup}
          testID="staff-status-filter-scroll"
        >
          <Chip
            label={`All (${statusCounts.all})`}
            active={statusFilter === 'all'}
            onPress={() => onChangeStatusFilter('all')}
            size="sm"
          />
          <Chip
            label={`Active (${statusCounts.active})`}
            active={statusFilter === 'active'}
            onPress={() => onChangeStatusFilter('active')}
            size="sm"
          />
          <Chip
            label={`Invited (${statusCounts.invited})`}
            active={statusFilter === 'invited'}
            onPress={() => onChangeStatusFilter('invited')}
            size="sm"
          />
          {statusCounts.inactive > 0 ? (
            <Chip
              label={`Inactive (${statusCounts.inactive})`}
              active={statusFilter === 'inactive'}
              onPress={() => onChangeStatusFilter('inactive')}
              size="sm"
            />
          ) : null}
        </ScrollView>
      </View>

      {roleFilterOptions.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.roleFilterScroll}
          contentContainerStyle={styles.filterChipGroup}
          testID="staff-role-filter-scroll"
        >
          <Chip
            label="All Roles"
            active={roleFilter === 'all'}
            onPress={() => onChangeRoleFilter('all')}
            size="sm"
          />
          {roleFilterOptions.map(({ role: r, count }) => (
            <Chip
              key={r}
              label={`${r} (${count})`}
              active={roleFilter === r}
              onPress={() => onChangeRoleFilter(r)}
              size="sm"
            />
          ))}
        </ScrollView>
      ) : null}

      {hasActiveFilters ? (
        <View style={styles.filterSummaryRow} testID="staff-filter-summary">
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Showing {filteredStaffCount} of {totalStaffCount} staff members
          </ThemedText>
          <Button
            title="Clear filters"
            variant="ghost"
            size="xs"
            onPress={onClearFilters}
            testID="btn-clear-staff-filters"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  filterToolbar: {
    width: '100%',
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  filterTopRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  filterSearchInput: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 220,
  },
  filterSearchInputMobile: {
    width: '100%',
  },
  filterChipScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  filterChipScrollMobile: {
    flexGrow: 0,
    flexShrink: 1,
    width: '100%',
    maxWidth: '100%',
  },
  roleFilterScroll: {
    flexGrow: 0,
    flexShrink: 1,
    width: '100%',
    maxWidth: '100%',
  },
  filterChipGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexGrow: 0,
  },
  filterSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
});
