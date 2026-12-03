import React from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText, Button, Chip, IconSlot, Modal } from '../ui';
import {
  CATEGORY_PILLS,
  SEVERITY_OPTIONS,
  getSeverityChipTone,
} from './AuditFilterBar';
import type { AuditDatePreset } from '../../services/clinicService';

const QUICK_DATE_PRESETS: Array<{ key: AuditDatePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 Days' },
  { key: '30d', label: 'Last 30 Days' },
  { key: 'all', label: 'All Time' },
];

export interface AuditFilterMoreSheetProps {
  visible: boolean;
  onClose: () => void;
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  severityFilter: string;
  onSeverityFilterChange: (sev: string) => void;
  datePreset?: AuditDatePreset;
  onDatePresetChange?: (preset: AuditDatePreset) => void;
  startDate: string;
  endDate: string;
  onOpenDateRangePicker: () => void;
  onResetFilters: () => void;
  activeFiltersCount?: number;
  testID?: string;
}

export default function AuditFilterMoreSheet({
  visible,
  onClose,
  selectedCategory,
  onSelectCategory,
  severityFilter,
  onSeverityFilterChange,
  datePreset = '7d',
  onDatePresetChange,
  startDate,
  endDate,
  onOpenDateRangePicker,
  onResetFilters,
  activeFiltersCount = 0,
  testID = 'audit-filter-more-sheet',
}: AuditFilterMoreSheetProps) {
  const dateSummary =
    startDate && endDate
      ? startDate === endDate
        ? startDate
        : `${startDate} → ${endDate}`
      : startDate
        ? `From ${startDate}`
        : endDate
          ? `Until ${endDate}`
          : 'All Time (No date restrictions)';

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Filter Audit Trail"
      subtitle={
        activeFiltersCount > 0
          ? `${activeFiltersCount} active filter ${activeFiltersCount === 1 ? 'criterion' : 'criteria'}`
          : 'Configure forensic search criteria'
      }
      maxWidth={460}
      testID={testID}
      footer={
        <View style={styles.footerContainer}>
          <Button
            title="Reset All"
            variant="ghost"
            size="sm"
            icon="rotateCcw"
            onPress={onResetFilters}
          />
          <Button
            title="Done"
            variant="primary"
            size="sm"
            onPress={onClose}
          />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        {/* Severity / Clinical Urgency Section */}
        <View style={styles.section}>
          <ThemedText style={styles.sectionTitle}>CLINICAL SEVERITY</ThemedText>
          <View style={styles.chipGrid}>
            {SEVERITY_OPTIONS.map((opt) => {
              const isSelected = severityFilter.toLowerCase() === opt.key.toLowerCase();
              return (
                <Chip
                  key={opt.key}
                  label={opt.label}
                  size="md"
                  dot={opt.key !== 'All'}
                  tone={getSeverityChipTone(opt.key)}
                  selected={isSelected}
                  accessibilityLabel={`Filter by severity ${opt.label}`}
                  onPress={() => onSeverityFilterChange(opt.key)}
                />
              );
            })}
          </View>
        </View>

        {/* Date Span Section */}
        <View style={styles.section}>
          <ThemedText style={styles.sectionTitle}>DATE SPAN</ThemedText>

          {onDatePresetChange && (
            <View style={styles.chipGrid}>
              {QUICK_DATE_PRESETS.map((preset) => (
                <Chip
                  key={preset.key}
                  label={preset.label}
                  size="sm"
                  tone="primary"
                  selected={datePreset === preset.key}
                  accessibilityLabel={`Date preset ${preset.label}`}
                  onPress={() => onDatePresetChange(preset.key)}
                />
              ))}
            </View>
          )}

          <View style={styles.dateRangeBox}>
            <View style={styles.dateSummaryRow}>
              <IconSlot value="calendar" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText style={styles.dateSummaryText}>{dateSummary}</ThemedText>
            </View>
            <Button
              title="Change Date Range"
              variant="secondary"
              size="sm"
              icon="calendar"
              onPress={() => {
                onClose();
                onOpenDateRangePicker();
              }}
            />
          </View>
        </View>

        {/* Category Section */}
        <View style={styles.section}>
          <ThemedText style={styles.sectionTitle}>CATEGORY &amp; SYSTEM DOMAIN</ThemedText>
          <View style={styles.categoryList}>
            {CATEGORY_PILLS.map((cat) => {
              const isSelected = selectedCategory.toLowerCase() === cat.key.toLowerCase();
              return (
                <Pressable
                  key={cat.key}
                  accessibilityRole="button"
                  accessibilityLabel={`Category ${cat.label}`}
                  onPress={() => onSelectCategory(cat.key)}
                  style={({ hovered, pressed }: any) => [
                    styles.categoryRow,
                    isSelected ? styles.categoryRowSelected : styles.categoryRowUnselected,
                    !isSelected && hovered && styles.categoryRowHovered,
                    pressed && styles.categoryRowPressed,
                  ]}
                >
                  <View
                    style={[
                      styles.categoryIconWrap,
                      isSelected ? styles.categoryIconWrapSelected : styles.categoryIconWrapIdle,
                    ]}
                  >
                    <IconSlot
                      value={cat.icon}
                      size={theme.sizes.iconSm}
                      color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                    />
                  </View>
                  <View style={styles.categoryTextWrap}>
                    <ThemedText
                      style={[
                        styles.categoryTitle,
                        isSelected ? styles.categoryTitleSelected : styles.categoryTitleUnselected,
                      ]}
                    >
                      {cat.label}
                    </ThemedText>
                    <ThemedText style={styles.categoryDesc}>{cat.description}</ThemedText>
                  </View>
                  {isSelected && (
                    <IconSlot value="check" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheetBody: {
    gap: theme.spacing.lg,
  },
  section: {
    gap: theme.spacing.sm,
  },
  sectionTitle: {
    ...theme.typography.captionBold,
    color: theme.colors.textMuted,
    letterSpacing: 0.5,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  dateRangeBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  dateSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 1,
  },
  dateSummaryText: {
    ...theme.typography.smallBold,
    color: theme.colors.text,
  },
  categoryList: {
    gap: theme.spacing.xs,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    gap: theme.spacing.sm,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 120ms ease, border-color 120ms ease',
        } as any)
      : {}),
  },
  categoryRowSelected: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
  },
  categoryRowUnselected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderLight,
  },
  categoryRowHovered: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderDark,
  },
  categoryRowPressed: {
    opacity: 0.88,
  },
  categoryIconWrap: {
    width: 32,
    height: 32,
    borderRadius: theme.radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  categoryIconWrapSelected: {
    backgroundColor: theme.colors.surface,
  },
  categoryIconWrapIdle: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  categoryTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  categoryTitle: {
    ...theme.typography.smallBold,
  },
  categoryTitleSelected: {
    color: theme.colors.primaryDark,
  },
  categoryTitleUnselected: {
    color: theme.colors.text,
  },
  categoryDesc: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  footerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
});
