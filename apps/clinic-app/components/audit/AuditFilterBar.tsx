import React, { useMemo } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { theme } from '../../constants/theme';
import {
  ThemedText,
  SearchBar,
  Chip,
  Button,
  ActionMenu,
  IconSlot,
  type IconName,
  type ChipTone,
  type ActionMenuItem,
} from '../ui';
import { useBreakpoint } from '../../utils/useBreakpoint';
import type { AuditDatePreset } from '../../services/clinicService';

export type AuditCategoryFilter =
  | 'All'
  | 'Security'
  | 'Operations'
  | 'Billing'
  | 'Clinical Access'
  | 'PhilHealth Yakap';

export interface CategoryPillItem {
  key: string;
  label: string;
  icon: IconName;
  description: string;
}

export const CATEGORY_PILLS: CategoryPillItem[] = [
  { key: 'All', label: 'All', icon: 'clipboard', description: 'Complete clinic-wide audit trail' },
  { key: 'Security', label: 'Security', icon: 'lock', description: 'Authentication, credentials, role changes' },
  { key: 'Operations', label: 'Operations', icon: 'settings', description: 'Schedules, rooms, custom fields, settings' },
  { key: 'Billing', label: 'Billing', icon: 'billing', description: 'Invoices, payments, receipts, voids, refunds' },
  { key: 'Clinical Access', label: 'Clinical Access', icon: 'consultations', description: 'Consultations, vitals, problems, chart views' },
  { key: 'PhilHealth Yakap', label: 'PhilHealth Yakap', icon: 'yakap', description: 'PIN checks, eligibility, annual checkups, clinic submissions' },
];

export const DATE_PRESETS: Array<{ key: AuditDatePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 Days' },
  { key: '30d', label: 'This Month' },
  { key: 'all', label: 'All Time' },
  { key: 'custom', label: 'Custom' },
];

export const SEVERITY_OPTIONS = [
  { key: 'All', label: 'All Severities' },
  { key: 'Emergency', label: 'Emergency (STAT)' },
  { key: 'Urgent', label: 'Urgent' },
  { key: 'Routine', label: 'Routine' },
];

export const OUTCOME_OPTIONS = [
  { key: 'All', label: 'All Outcomes' },
  { key: 'Success', label: 'Success' },
  { key: 'Failure', label: 'Failure' },
  { key: 'Warning', label: 'Warning' },
];

export function getSeverityChipTone(severityKey: string): ChipTone {
  switch (severityKey) {
    case 'Emergency':
      return 'danger';
    case 'Urgent':
      return 'warning';
    case 'Routine':
      return 'primary';
    default:
      return 'neutral';
  }
}

export interface AuditFilterBarProps {
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  search: string;
  onSearchChange: (search: string) => void;
  startDate: string;
  onStartDateChange: (date: string) => void;
  endDate: string;
  onEndDateChange: (date: string) => void;
  severityFilter: string;
  onSeverityFilterChange: (sev: string) => void;
  outcomeFilter?: string;
  onOutcomeFilterChange?: (outcome: string) => void;
  datePreset?: AuditDatePreset;
  onDatePresetChange?: (preset: AuditDatePreset) => void;
  dateRangeError?: string | null;
  onResetFilters: () => void;
  onOpenExport?: () => void;
  isExporting?: boolean;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onOpenDateRangePicker?: () => void;
  onOpenMoreFilters?: () => void;
}

export function AuditFilterBar({
  selectedCategory,
  onSelectCategory,
  search,
  onSearchChange,
  startDate,
  onStartDateChange,
  endDate,
  onEndDateChange,
  severityFilter,
  onSeverityFilterChange,
  datePreset = '7d',
  onDatePresetChange,
  dateRangeError,
  onResetFilters,
  onOpenExport,
  isExporting = false,
  onRefresh,
  isRefreshing = false,
  onOpenDateRangePicker,
  onOpenMoreFilters,
}: AuditFilterBarProps) {
  const { isCompact } = useBreakpoint();
  const isDateInvalid = Boolean(dateRangeError || (startDate && endDate && startDate > endDate));

  const isCategoryFiltered = selectedCategory.toLowerCase() !== 'all';
  const isSeverityFiltered = severityFilter.toLowerCase() !== 'all';
  const isSearchFiltered = search.trim().length > 0;
  const isDateFiltered =
    datePreset === 'custom'
      ? Boolean(startDate || endDate)
      : Boolean(datePreset && datePreset !== '7d');

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (isCategoryFiltered) count++;
    if (isSeverityFiltered) count++;
    if (isDateFiltered) count++;
    if (isSearchFiltered) count++;
    return count;
  }, [isCategoryFiltered, isSeverityFiltered, isDateFiltered, isSearchFiltered]);

  const customRangeLabel = useMemo(() => {
    if (startDate && endDate) {
      return startDate === endDate ? startDate : `${startDate} → ${endDate}`;
    }
    if (startDate) return `From ${startDate}`;
    if (endDate) return `Until ${endDate}`;
    return '';
  }, [startDate, endDate]);

  const dateLabel = useMemo(() => {
    if (datePreset === 'custom' && customRangeLabel) {
      return customRangeLabel;
    }
    const preset = DATE_PRESETS.find((p) => p.key === datePreset);
    if (preset && preset.key !== 'custom') return preset.label;
    if (customRangeLabel) return customRangeLabel;
    return 'Date Range';
  }, [datePreset, customRangeLabel]);

  const mobileMenuItems = useMemo<ActionMenuItem[]>(() => {
    const menuItems: ActionMenuItem[] = [];
    if (onRefresh) {
      menuItems.push({
        id: 'refresh',
        label: isRefreshing ? 'Refreshing...' : 'Refresh Log',
        icon: 'refresh',
        disabled: isRefreshing,
        onPress: onRefresh,
      });
    }
    if (onOpenExport) {
      menuItems.push({
        id: 'export',
        label: isExporting ? 'Exporting...' : 'Export Log',
        icon: 'download',
        disabled: isExporting,
        onPress: onOpenExport,
      });
    }
    if (activeFiltersCount > 0) {
      menuItems.push({
        id: 'reset',
        label: 'Reset Filters',
        icon: 'rotateCcw',
        destructive: true,
        dividerBefore: menuItems.length > 0,
        onPress: onResetFilters,
      });
    }
    return menuItems;
  }, [onRefresh, isRefreshing, onOpenExport, isExporting, activeFiltersCount, onResetFilters]);

  const handleClearDateFilter = () => {
    if (onDatePresetChange) {
      onDatePresetChange('7d');
    } else {
      onStartDateChange('');
      onEndDateChange('');
    }
  };

  return (
    <View style={styles.container}>
      {/* Row 1: Canonical SearchBar + Severity Chips (Desktop) OR Filter + ActionMenu (Mobile) */}
      <View style={styles.searchRow}>
        <SearchBar
          value={search}
          onChangeText={onSearchChange}
          placeholder="Search action, actor name, patient, entity ID or description..."
          accessibilityLabel="Search audit trail"
          clearAccessibilityLabel="Clear search"
          containerStyle={styles.searchBar}
        />

        {/* Mobile "Filters" Trigger + ActionMenu (Refresh / Export / Reset) */}
        {isCompact && (
          <View style={styles.mobileTriggerGroup}>
            {onOpenMoreFilters && (
              <Button
                title={activeFiltersCount > 0 ? `Filters (${activeFiltersCount})` : 'Filters'}
                variant={activeFiltersCount > 0 ? 'primarySubtle' : 'secondary'}
                size="md"
                icon="filter"
                onPress={onOpenMoreFilters}
                accessibilityLabel={`Filter options, ${activeFiltersCount} active`}
              />
            )}
            {mobileMenuItems.length > 0 && (
              <ActionMenu
                align="right"
                triggerAriaLabel="Audit log actions"
                items={mobileMenuItems}
                customTrigger={({ open }) => (
                  <Button
                    variant="secondary"
                    size="md"
                    icon="kebab"
                    iconOnly
                    accessibilityLabel="Audit log actions"
                    onPress={open}
                  />
                )}
              />
            )}
          </View>
        )}

        {/* Desktop & Tablet Severities Picker (Canonical Chips with semantic tone + dot) */}
        {!isCompact && (
          <View style={styles.severityContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.severityScroll}
            >
              {SEVERITY_OPTIONS.map((opt) => {
                const isSelected = severityFilter.toLowerCase() === opt.key.toLowerCase();
                return (
                  <Chip
                    key={opt.key}
                    label={opt.label}
                    size="sm"
                    tone={getSeverityChipTone(opt.key)}
                    dot={opt.key !== 'All'}
                    selected={isSelected}
                    accessibilityLabel={`Filter by severity ${opt.label}`}
                    onPress={() => onSeverityFilterChange(opt.key)}
                  />
                );
              })}
            </ScrollView>
          </View>
        )}
      </View>

      {/* Row 2: Category Pills & Compact Date Quick Trigger */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.pillsScrollContainer}
      >
        {/* On Mobile: Date Range Trigger Quick Chip */}
        {isCompact && onOpenDateRangePicker && (
          <Chip
            label={dateLabel}
            icon="calendar"
            rightIcon="chevronDown"
            size="md"
            tone="primary"
            selected={isDateFiltered}
            accessibilityLabel={`Date range: ${dateLabel}`}
            onPress={onOpenDateRangePicker}
          />
        )}

        {/* Category Filter Pills (Canonical Chips with hover descriptions) */}
        {CATEGORY_PILLS.map((pill) => {
          const isSelected = selectedCategory.toLowerCase() === pill.key.toLowerCase();
          return (
            <Chip
              key={pill.key}
              label={pill.label}
              icon={pill.icon}
              size="md"
              tone="primary"
              selected={isSelected}
              tooltip={pill.description}
              accessibilityLabel={`Filter by ${pill.label}`}
              onPress={() => onSelectCategory(pill.key)}
            />
          );
        })}
      </ScrollView>

      {/* Row 3 (Desktop & Tablet): Date Presets & Cohesive Toolbar Actions */}
      {!isCompact && (
        <View style={styles.controlsRow}>
          <View style={styles.datePresetsGroup}>
            {DATE_PRESETS.map((preset) => {
              const isSelected = datePreset === preset.key;
              return (
                <Chip
                  key={preset.key}
                  label={preset.label}
                  icon={preset.key === 'custom' ? 'calendar' : undefined}
                  size="sm"
                  tone="primary"
                  selected={isSelected}
                  accessibilityLabel={`Date preset ${preset.label}`}
                  onPress={() => {
                    if (preset.key === 'custom') {
                      if (onOpenDateRangePicker) {
                        onOpenDateRangePicker();
                      } else {
                        onDatePresetChange?.('custom');
                      }
                    } else {
                      onDatePresetChange?.(preset.key);
                    }
                  }}
                />
              );
            })}

            {/* When Custom is active with a concrete range: interactive date range badge */}
            {datePreset === 'custom' && Boolean(customRangeLabel) && (
              <Chip
                label={customRangeLabel}
                icon="calendar"
                rightIcon="chevronDown"
                size="sm"
                tone="primary"
                selected
                accessibilityLabel={`Selected date range: ${customRangeLabel}. Tap to change.`}
                onPress={onOpenDateRangePicker}
              />
            )}
          </View>

          <View style={styles.actionsGroup}>
            <Button
              title="Reset Filters"
              variant="ghost"
              size="sm"
              icon="rotateCcw"
              onPress={onResetFilters}
            />
            {onOpenExport && (
              <Button
                title="Export Log"
                variant="secondary"
                size="sm"
                icon="download"
                loading={isExporting}
                onPress={onOpenExport}
              />
            )}
            {onRefresh && (
              <Button
                title="Refresh"
                variant="ghost"
                size="sm"
                icon="refresh"
                loading={isRefreshing}
                onPress={onRefresh}
              />
            )}
          </View>
        </View>
      )}

      {/* Row 4: 1-Click Removable Active Filters Strip (Always visible across all viewports) */}
      {activeFiltersCount > 0 && (
        <View style={styles.activeFiltersRow}>
          <ThemedText style={styles.activeFiltersLabel}>Active:</ThemedText>

          {isCategoryFiltered && (
            <Chip
              label={selectedCategory}
              size="sm"
              tone="primary"
              selected
              rightIcon="close"
              accessibilityLabel={`Remove category filter ${selectedCategory}`}
              onPress={() => onSelectCategory('All')}
            />
          )}

          {isSeverityFiltered && (
            <Chip
              label={severityFilter === 'Emergency' ? 'STAT' : severityFilter}
              size="sm"
              tone={getSeverityChipTone(severityFilter)}
              dot
              selected
              rightIcon="close"
              accessibilityLabel={`Remove severity filter ${severityFilter}`}
              onPress={() => onSeverityFilterChange('All')}
            />
          )}

          {isDateFiltered && (
            <Chip
              label={dateLabel}
              icon="calendar"
              size="sm"
              tone="info"
              selected
              rightIcon="close"
              accessibilityLabel={`Remove date filter ${dateLabel}`}
              onPress={handleClearDateFilter}
            />
          )}

          {isSearchFiltered && (
            <Chip
              label={`"${search.trim()}"`}
              icon="search"
              size="sm"
              tone="neutral"
              selected
              rightIcon="close"
              accessibilityLabel={`Remove search filter ${search.trim()}`}
              onPress={() => onSearchChange('')}
            />
          )}

          {(isCompact || activeFiltersCount > 1) && (
            <Button
              title="Clear all"
              variant="ghost"
              size="xs"
              icon="rotateCcw"
              onPress={onResetFilters}
              accessibilityLabel="Reset all filters"
            />
          )}
        </View>
      )}

      {/* Inline Date Validation Alert */}
      {isDateInvalid && (
        <View style={styles.dateErrorAlert} accessibilityRole="alert">
          <IconSlot value="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
          <ThemedText style={styles.dateErrorText}>
            {dateRangeError || 'Start date cannot exceed end date.'}
          </ThemedText>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minWidth: 0,
  },
  searchBar: {
    flex: 1,
    minWidth: 0,
  },
  mobileTriggerGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  severityContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  severityScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  pillsScrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: 2,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  datePresetsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  actionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  activeFiltersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  activeFiltersLabel: {
    ...theme.typography.captionBold,
    color: theme.colors.textMuted,
    marginRight: 2,
  },
  dateErrorAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.emergencyBg,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  dateErrorText: {
    color: theme.colors.emergencyText,
    ...theme.typography.captionBold,
  },
});

export default AuditFilterBar;
