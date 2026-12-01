import React, { useState } from 'react';
import { View, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText, Button, Tabs, AnimatedNumber, AnimatedChartPanel } from '../ui';
import AuditTableRow, { AUDIT_TABLE_COLUMNS, AUDIT_TABLE_MIN_WIDTH } from './AuditTableRow';
import AuditTableSkeleton from './AuditTableSkeleton';
import AuditEmptyState from './AuditEmptyState';
import { useVirtualList } from '../../utils/useVirtualList';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { useClinic } from '../../context/ClinicContext';
import type { ClinicAuditEntryDto } from '../../services/clinicService';

export { AUDIT_TABLE_COLUMNS } from './AuditTableRow';

export interface AuditTableProps {
  items: ClinicAuditEntryDto[];
  loading: boolean;
  loadingEarlier?: boolean;
  hasMore?: boolean;
  hasPreviousPage?: boolean;
  hasNextPage?: boolean;
  pageNumber?: number;
  totalCount?: number;
  selectedEntryId?: string | null;
  onInspect: (entry: ClinicAuditEntryDto) => void;
  onNextPage?: () => void;
  onPreviousPage?: () => void;
  onLoadEarlier?: () => void;
  onResetFilters: () => void;
  filterSummary?: string;
  scrollY?: number;
  viewportHeight?: number;
  listTopOffset?: number;
  viewMode?: 'cards' | 'table';
  onViewModeChange?: (mode: 'cards' | 'table') => void;
  dateFormat?: string;
  timeFormat?: string;
  timeZoneId?: string;
}

const VIEW_MODE_OPTIONS = [
  { value: 'cards' as const, label: 'Cards', icon: 'grid' as const },
  { value: 'table' as const, label: 'Table', icon: 'table' as const },
];

export function AuditTable({
  items,
  loading,
  loadingEarlier = false,
  hasMore = false,
  hasPreviousPage = false,
  hasNextPage = false,
  pageNumber = 1,
  totalCount = 0,
  selectedEntryId,
  onInspect,
  onNextPage,
  onPreviousPage,
  onLoadEarlier,
  onResetFilters,
  filterSummary,
  scrollY = 0,
  viewportHeight = 800,
  listTopOffset = 0,
  viewMode: controlledViewMode,
  onViewModeChange,
  dateFormat: propDateFormat,
  timeFormat: propTimeFormat,
  timeZoneId: propTimeZoneId,
}: AuditTableProps) {
  const clinic = useClinic();
  const effectiveDateFormat = propDateFormat || clinic?.dateFormat;
  const effectiveTimeFormat = propTimeFormat || clinic?.timeFormat;
  const effectiveTimeZoneId = propTimeZoneId || clinic?.timeZoneId;

  const { width } = useBreakpoint();
  // Auto-switch to Cards below 1024px (phones & tablets) and track viewport resizes
  // automatically unless the user explicitly clicked the Cards/Table switcher.
  const isCompactViewport = width < theme.breakpoints.desktop;
  const [userPreferredViewMode, setUserPreferredViewMode] = useState<'cards' | 'table' | null>(null);

  const effectiveViewMode: 'cards' | 'table' =
    controlledViewMode ?? userPreferredViewMode ?? (isCompactViewport ? 'cards' : 'table');
  const isTable = effectiveViewMode === 'table';

  const handleViewModeToggle = (mode: 'cards' | 'table') => {
    if (onViewModeChange) {
      onViewModeChange(mode);
    } else {
      setUserPreferredViewMode(mode);
    }
  };

  const itemHeight = isTable ? 68 : 210;
  const virtualWindow = useVirtualList({
    items,
    itemHeight,
    viewportHeight: viewportHeight || 800,
    scrollY: scrollY || 0,
    listTopOffset: listTopOffset || 0,
    itemsPerRow: 1,
    overscan: isTable ? 8 : 4,
  });

  if (loading && items.length === 0) {
    return <AuditTableSkeleton rows={8} compact={isCompactViewport} />;
  }

  if (!loading && items.length === 0) {
    return <AuditEmptyState onResetFilters={onResetFilters} filterSummary={filterSummary} />;
  }

  const displayCount = totalCount > 0 ? totalCount : items.length;
  const footerSummary =
    totalCount > 0
      ? `Showing ${items.length} of ${totalCount} entries · Page ${pageNumber}`
      : `Showing ${items.length} entries · Page ${pageNumber}`;

  return (
    <View style={styles.container}>
      {/* Top Bar with Animated Record Counter & Canonical Segmented View Mode Toggle */}
      <View style={styles.tableTopBar}>
        <View style={styles.recordCountGroup}>
          <AnimatedNumber
            value={displayCount.toLocaleString('en-US')}
            variant="captionBold"
            color={theme.colors.text}
          />
          <ThemedText style={styles.recordCountLabel}>
            {displayCount === 1 ? 'record' : 'records'}
          </ThemedText>
        </View>

        <Tabs<'cards' | 'table'>
          variant="segmented"
          size="sm"
          value={effectiveViewMode}
          onChange={handleViewModeToggle}
          options={VIEW_MODE_OPTIONS}
          accessibilityLabel="Audit list view mode"
        />
      </View>

      {/* Animated Transition Wrapper Between Table and Card Views */}
      <AnimatedChartPanel key={effectiveViewMode}>
        {isTable ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={styles.tableScrollContent}
          >
            <View style={styles.tableWrapper}>
              {/* 9-Column Table Header */}
              <View style={styles.headerRow}>
                <View style={[styles.headerCell, styles.colTimestamp]}>
                  <ThemedText style={styles.headerText}>Timestamp</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colCategory]}>
                  <ThemedText style={styles.headerText}>Category</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colSeverity, styles.cellCenter]}>
                  <ThemedText style={styles.headerText}>Severity</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colAction]}>
                  <ThemedText style={styles.headerText}>Action</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colActor]}>
                  <ThemedText style={styles.headerText}>Actor</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colTarget]}>
                  <ThemedText style={styles.headerText}>Target</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colPatient]}>
                  <ThemedText style={styles.headerText}>Patient (Masked)</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colOutcome, styles.cellCenter]}>
                  <ThemedText style={styles.headerText}>Outcome</ThemedText>
                </View>
                <View style={[styles.headerCell, styles.colInspect, styles.cellCenter]}>
                  <ThemedText style={styles.headerText}>Inspect</ThemedText>
                </View>
              </View>

              {/* Table Body with Top & Bottom Virtual Spacers */}
              <View style={styles.body}>
                {virtualWindow.paddingTop > 0 && (
                  <View style={{ height: virtualWindow.paddingTop, width: '100%' }} />
                )}
                {virtualWindow.visibleItems.map((entry, index) => {
                  const globalIndex = virtualWindow.startIndex + index;
                  return (
                    <AuditTableRow
                      key={entry.id}
                      entry={entry}
                      onInspect={onInspect}
                      isEven={globalIndex % 2 === 1}
                      isSelected={Boolean(selectedEntryId && selectedEntryId === entry.id)}
                      mode="table"
                      dateFormat={effectiveDateFormat}
                      timeFormat={effectiveTimeFormat}
                      timeZoneId={effectiveTimeZoneId}
                    />
                  );
                })}
                {virtualWindow.paddingBottom > 0 && (
                  <View style={{ height: virtualWindow.paddingBottom, width: '100%' }} />
                )}
              </View>
            </View>
          </ScrollView>
        ) : (
          /* Responsive Card Mode (Mobile & Tablet) */
          <View style={styles.cardListWrapper}>
            {virtualWindow.paddingTop > 0 && (
              <View style={{ height: virtualWindow.paddingTop, width: '100%' }} />
            )}
            {virtualWindow.visibleItems.map((entry, index) => {
              const globalIndex = virtualWindow.startIndex + index;
              return (
                <AuditTableRow
                  key={entry.id}
                  entry={entry}
                  onInspect={onInspect}
                  isEven={globalIndex % 2 === 1}
                  isSelected={Boolean(selectedEntryId && selectedEntryId === entry.id)}
                  mode="card"
                  dateFormat={effectiveDateFormat}
                  timeFormat={effectiveTimeFormat}
                  timeZoneId={effectiveTimeZoneId}
                />
              );
            })}
            {virtualWindow.paddingBottom > 0 && (
              <View style={{ height: virtualWindow.paddingBottom, width: '100%' }} />
            )}
          </View>
        )}
      </AnimatedChartPanel>

      {/* Stream & Infinite Scroll Status */}
      {loadingEarlier && (
        <View style={styles.loadingEarlierBanner}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <ThemedText style={styles.loadingEarlierText}>
            Loading earlier audit records...
          </ThemedText>
        </View>
      )}

      {/* Pagination & Stream Footer */}
      <View style={styles.footer}>
        <View style={styles.metaContainer}>
          <ThemedText style={styles.metaText}>{footerSummary}</ThemedText>
          {!hasMore && items.length > 0 && (
            <ThemedText style={styles.allLoadedText}>
              All {items.length} audit records loaded
            </ThemedText>
          )}
        </View>

        <View style={styles.paginationControls}>
          {hasPreviousPage && onPreviousPage && (
            <Button
              title="Previous Page"
              variant="secondary"
              size="sm"
              icon="chevronLeft"
              onPress={onPreviousPage}
            />
          )}

          {hasNextPage && onNextPage && (
            <Button
              title="Next Page"
              variant="secondary"
              size="sm"
              rightIcon="chevronRight"
              onPress={onNextPage}
            />
          )}

          {hasMore && onLoadEarlier && (
            <Button
              title="Load Earlier Activity"
              variant="secondary"
              size="sm"
              icon="clock"
              loading={loadingEarlier}
              onPress={onLoadEarlier}
            />
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  tableScrollContent: {
    minWidth: '100%',
    flexGrow: 1,
  },
  tableWrapper: {
    minWidth: AUDIT_TABLE_MIN_WIDTH,
    width: '100%',
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    backgroundColor: theme.colors.surfaceMuted,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.transparent,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  headerCell: {
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xs,
  },
  cellCenter: {
    alignItems: 'center',
  },
  headerText: {
    color: theme.colors.textMuted,
    ...theme.typography.captionBold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  colTimestamp: {
    width: AUDIT_TABLE_COLUMNS.timestamp,
    flexShrink: 0,
  },
  colCategory: {
    width: AUDIT_TABLE_COLUMNS.category,
    flexShrink: 0,
  },
  colSeverity: {
    width: AUDIT_TABLE_COLUMNS.severity,
    flexShrink: 0,
  },
  colAction: {
    flex: 2.0,
    minWidth: AUDIT_TABLE_COLUMNS.action,
    overflow: 'hidden',
  },
  colActor: {
    flex: 1.4,
    minWidth: AUDIT_TABLE_COLUMNS.actor,
    overflow: 'hidden',
  },
  colTarget: {
    flex: 1.4,
    minWidth: AUDIT_TABLE_COLUMNS.target,
    overflow: 'hidden',
  },
  colPatient: {
    flex: 1.1,
    minWidth: AUDIT_TABLE_COLUMNS.patient,
    overflow: 'hidden',
  },
  colOutcome: {
    width: AUDIT_TABLE_COLUMNS.outcome,
    flexShrink: 0,
  },
  colInspect: {
    width: AUDIT_TABLE_COLUMNS.inspect,
    flexShrink: 0,
  },
  body: {
    backgroundColor: theme.colors.surface,
    width: '100%',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  metaContainer: {
    justifyContent: 'center',
    gap: 2,
  },
  metaText: {
    color: theme.colors.textSecondary,
    ...theme.typography.small,
    fontVariant: ['tabular-nums'],
  },
  allLoadedText: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  paginationControls: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  tableTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
  },
  recordCountGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  recordCountLabel: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  cardListWrapper: {
    paddingVertical: theme.spacing.xs,
    backgroundColor: theme.colors.surface,
  },
  loadingEarlierBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  loadingEarlierText: {
    color: theme.colors.textSecondary,
    ...theme.typography.caption,
  },
});

export default AuditTable;
