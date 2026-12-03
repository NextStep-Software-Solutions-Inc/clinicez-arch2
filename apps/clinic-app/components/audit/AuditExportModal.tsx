import React, { useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableStateCallbackType,
  type ViewStyle,
} from 'react-native';
import { theme } from '../../constants/theme';
import { motionDurations, motionEasings, webTransition } from '../../constants/motion';
import ThemedText from '../ui/ThemedText';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import { IconSlot } from '../ui/Icon';
import Badge, { type BadgeVariant } from '../ui/Badge';

type PressableInteractionState = PressableStateCallbackType & { hovered?: boolean };

export interface AuditExportActiveFilters {
  category?: string;
  severity?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}

export interface AuditExportModalProps {
  visible: boolean;
  onClose: () => void;
  onExport: (
    format: 'csv' | 'json',
    limit: number
  ) => Promise<{ success: boolean; error?: string } | void>;
  isExporting: boolean;
  activeCategory?: string;
  activeSeverity?: string;
  activeSearch?: string;
  startDate?: string;
  endDate?: string;
  activeFilters?: AuditExportActiveFilters;
}

const ROW_LIMIT_OPTIONS = [1000, 5000, 10000] as const;

function resolveSeverityBadgeVariant(severity: string): BadgeVariant {
  if (severity === 'Emergency') return 'emergency';
  if (severity === 'Urgent') return 'urgent';
  if (severity === 'Routine') return 'routine';
  return 'neutral';
}

export function AuditExportModal({
  visible,
  onClose,
  onExport,
  isExporting,
  activeCategory = 'All',
  activeSeverity = 'All',
  activeSearch = '',
  startDate = '',
  endDate = '',
  activeFilters,
}: AuditExportModalProps) {
  const [format, setFormat] = useState<'csv' | 'json'>('csv');
  const [limit, setLimit] = useState<number>(5000);
  const [exportError, setExportError] = useState<string | null>(null);

  // Clear stale error banner whenever the export dialog is reopened
  useEffect(() => {
    if (visible) {
      setExportError(null);
    }
  }, [visible]);

  const effectiveCategory = activeFilters?.category ?? activeCategory;
  const effectiveSeverity = activeFilters?.severity ?? activeSeverity;
  const effectiveSearch = (activeFilters?.search ?? activeSearch ?? '').trim();
  const effectiveStartDate = activeFilters?.startDate ?? startDate;
  const effectiveEndDate = activeFilters?.endDate ?? endDate;

  const dateRangeLabel = `${effectiveStartDate || 'Beginning'} → ${effectiveEndDate || 'Now'}`;

  const handleExport = async () => {
    setExportError(null);
    const result = await onExport(format, limit);
    if (result && !result.success && result.error) {
      setExportError(result.error);
    } else {
      onClose();
    }
  };

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Export Audit Records"
      subtitle="Generate compliant forensic log stream"
      maxWidth={520}
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Cancel"
            variant="ghost"
            onPress={onClose}
            disabled={isExporting}
          />
          <Button
            title={`Export ${format.toUpperCase()}`}
            variant="primary"
            icon="download"
            loading={isExporting}
            onPress={handleExport}
          />
        </View>
      }
    >
      <View style={styles.content}>
        {/* Format Selection */}
        <View style={styles.formGroup}>
          <ThemedText style={styles.formLabel}>Export Format</ThemedText>
          <View style={styles.formatToggleGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Export as CSV"
              accessibilityState={{ selected: format === 'csv' }}
              onPress={() => setFormat('csv')}
              style={(state: PressableInteractionState) => [
                styles.formatButton,
                format === 'csv'
                  ? styles.formatButtonSelected
                  : styles.formatButtonUnselected,
                state.hovered && format !== 'csv' && styles.formatButtonHover,
                state.pressed && styles.interactivePressed,
              ]}
            >
              <View
                style={[
                  styles.formatIconTile,
                  format === 'csv'
                    ? styles.formatIconTileSelected
                    : styles.formatIconTileUnselected,
                ]}
              >
                <IconSlot
                  value="file"
                  size={theme.sizes.iconSm}
                  color={
                    format === 'csv'
                      ? theme.colors.primary
                      : theme.colors.textSecondary
                  }
                />
              </View>
              <View style={styles.formatInfo}>
                <ThemedText
                  style={[
                    styles.formatTitle,
                    format === 'csv'
                      ? styles.formatTitleSelected
                      : styles.formatTitleUnselected,
                  ]}
                >
                  CSV (Spreadsheet)
                </ThemedText>
                <ThemedText style={styles.formatDescription}>
                  RFC 4180 with UTF-8 BOM for Microsoft Excel / Sheets
                </ThemedText>
              </View>
              <View style={styles.selectionIndicator}>
                <IconSlot
                  value={format === 'csv' ? 'checkCircle' : 'dot'}
                  size={theme.sizes.iconMd}
                  color={
                    format === 'csv'
                      ? theme.colors.primary
                      : theme.colors.borderDark
                  }
                />
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Export as JSON"
              accessibilityState={{ selected: format === 'json' }}
              onPress={() => setFormat('json')}
              style={(state: PressableInteractionState) => [
                styles.formatButton,
                format === 'json'
                  ? styles.formatButtonSelected
                  : styles.formatButtonUnselected,
                state.hovered && format !== 'json' && styles.formatButtonHover,
                state.pressed && styles.interactivePressed,
              ]}
            >
              <View
                style={[
                  styles.formatIconTile,
                  format === 'json'
                    ? styles.formatIconTileSelected
                    : styles.formatIconTileUnselected,
                ]}
              >
                <IconSlot
                  value="code"
                  size={theme.sizes.iconSm}
                  color={
                    format === 'json'
                      ? theme.colors.primary
                      : theme.colors.textSecondary
                  }
                />
              </View>
              <View style={styles.formatInfo}>
                <ThemedText
                  style={[
                    styles.formatTitle,
                    format === 'json'
                      ? styles.formatTitleSelected
                      : styles.formatTitleUnselected,
                  ]}
                >
                  JSON (Raw Stream)
                </ThemedText>
                <ThemedText style={styles.formatDescription}>
                  Full forensic metadata and SHA-256 prose digests
                </ThemedText>
              </View>
              <View style={styles.selectionIndicator}>
                <IconSlot
                  value={format === 'json' ? 'checkCircle' : 'dot'}
                  size={theme.sizes.iconMd}
                  color={
                    format === 'json'
                      ? theme.colors.primary
                      : theme.colors.borderDark
                  }
                />
              </View>
            </Pressable>
          </View>
        </View>

        {/* Limit Selection */}
        <View style={styles.formGroup}>
          <ThemedText style={styles.formLabel}>Maximum Rows Limit</ThemedText>
          <View style={styles.limitButtonGroup}>
            {ROW_LIMIT_OPTIONS.map((num) => {
              const isSelected = limit === num;
              return (
                <Pressable
                  key={num}
                  accessibilityRole="button"
                  accessibilityLabel={`Limit to ${num} records`}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => setLimit(num)}
                  style={(state: PressableInteractionState) => [
                    styles.limitButton,
                    isSelected
                      ? styles.limitButtonSelected
                      : styles.limitButtonUnselected,
                    state.hovered && !isSelected && styles.limitButtonHover,
                    state.pressed && styles.interactivePressed,
                  ]}
                >
                  <ThemedText
                    numberOfLines={1}
                    style={[
                      styles.limitButtonText,
                      isSelected
                        ? styles.limitButtonTextSelected
                        : styles.limitButtonTextUnselected,
                    ]}
                  >
                    {num.toLocaleString()} rows
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Active Filter Scope Summary */}
        <View style={styles.filterSummaryCard}>
          <ThemedText style={styles.filterSummaryTitle}>
            Export Scope (Active Filters)
          </ThemedText>
          <View style={styles.scopeRow}>
            <ThemedText style={styles.scopeKey}>Category</ThemedText>
            <Badge
              variant={effectiveCategory === 'All' ? 'neutral' : 'primary'}
              size="sm"
              label={effectiveCategory}
            />
          </View>
          <View style={styles.scopeRow}>
            <ThemedText style={styles.scopeKey}>Severity</ThemedText>
            <Badge
              variant={resolveSeverityBadgeVariant(effectiveSeverity)}
              size="sm"
              label={effectiveSeverity}
            />
          </View>
          {effectiveSearch ? (
            <View style={styles.scopeRow}>
              <ThemedText style={styles.scopeKey}>Search</ThemedText>
              <Badge
                variant="info"
                size="sm"
                icon="search"
                label={effectiveSearch}
              />
            </View>
          ) : null}
          <View style={styles.scopeRow}>
            <ThemedText style={styles.scopeKey}>Date Range</ThemedText>
            <Badge
              variant="outline"
              size="sm"
              icon="calendar"
              label={dateRangeLabel}
            />
          </View>
        </View>

        {/* Forensic Regulatory Notice */}
        <View style={styles.noticeCard}>
          <View style={styles.noticeHeader}>
            <IconSlot
              value="alert"
              size={theme.sizes.iconSm}
              color={theme.colors.urgentText}
            />
            <ThemedText style={styles.noticeTitle}>
              Auditing the Auditor Notice
            </ThemedText>
            <Badge variant="urgent" label="STAT Event" size="xs" />
          </View>
          <ThemedText style={styles.noticeText}>
            Exporting audit logs triggers an immutable audit entry (
            <ThemedText style={styles.inlineCode}>audit.log.exported</ThemedText>
            ) with your administrator identity, IP address, and timestamp in
            compliance with DPA RA 10173.
          </ThemedText>
        </View>

        {/* Error Feedback */}
        {exportError ? (
          <View style={styles.errorAlert} accessibilityRole="alert">
            <IconSlot
              value="alertCircle"
              size={theme.sizes.iconSm}
              color={theme.colors.emergencyText}
            />
            <ThemedText style={styles.errorText}>{exportError}</ThemedText>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: theme.spacing.lg,
    paddingVertical: theme.spacing.xs,
  },
  formGroup: {
    gap: theme.spacing.sm,
  },
  formLabel: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
  },
  formatToggleGroup: {
    gap: theme.spacing.sm,
  },
  formatButton: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    gap: theme.spacing.md,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          ...webTransition(
            ['background-color', 'border-color', 'box-shadow', 'transform'],
            motionDurations.fast,
            motionEasings.standard
          ),
        } as ViewStyle)
      : {}),
  },
  formatButtonSelected: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
    ...theme.shadows.brandSubtle,
  },
  formatButtonUnselected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
  },
  formatButtonHover: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.primaryBorder,
  },
  formatIconTile: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  formatIconTileSelected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.primaryBorder,
  },
  formatIconTileUnselected: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderLight,
  },
  formatInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  formatTitle: {
    ...theme.typography.bodyBold,
  },
  formatTitleSelected: {
    color: theme.colors.primaryDark,
  },
  formatTitleUnselected: {
    color: theme.colors.text,
  },
  formatDescription: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  selectionIndicator: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  limitButtonGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  limitButton: {
    flexGrow: 1,
    flexBasis: 100,
    minWidth: 96,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          ...webTransition(
            ['background-color', 'border-color', 'box-shadow', 'transform'],
            motionDurations.fast,
            motionEasings.standard
          ),
        } as ViewStyle)
      : {}),
  },
  limitButtonSelected: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
    ...theme.shadows.brandSubtle,
  },
  limitButtonUnselected: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.border,
  },
  limitButtonHover: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.primaryBorder,
  },
  limitButtonText: {
    ...theme.typography.smallBold,
  },
  limitButtonTextSelected: {
    color: theme.colors.primaryDark,
  },
  limitButtonTextUnselected: {
    color: theme.colors.textSecondary,
  },
  interactivePressed: {
    opacity: 0.92,
    transform: [{ scale: 0.985 }],
  },
  filterSummaryCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  filterSummaryTitle: {
    color: theme.colors.textSecondary,
    ...theme.typography.captionBold,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    marginBottom: theme.spacing.xs,
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  scopeKey: {
    color: theme.colors.textMuted,
    ...theme.typography.small,
  },
  noticeCard: {
    backgroundColor: theme.colors.urgentBg,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.urgentBorder,
    gap: theme.spacing.xs,
  },
  noticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  noticeTitle: {
    flex: 1,
    color: theme.colors.urgentText,
    ...theme.typography.smallBold,
  },
  noticeText: {
    color: theme.colors.urgentText,
    ...theme.typography.caption,
  },
  inlineCode: {
    color: theme.colors.urgentText,
    ...theme.typography.code,
    backgroundColor: theme.colors.surface,
    paddingHorizontal: theme.spacing.xs,
    borderRadius: theme.radii.xs,
  },
  errorAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.emergencyBg,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  errorText: {
    flex: 1,
    color: theme.colors.emergencyText,
    ...theme.typography.captionBold,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    width: '100%',
  },
});

export default AuditExportModal;
