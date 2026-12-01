import React from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText, Skeleton } from '../ui';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { AUDIT_TABLE_COLUMNS, AUDIT_TABLE_MIN_WIDTH } from './AuditTableRow';

export interface AuditTableSkeletonProps {
  rows?: number;
  compact?: boolean;
}

export function AuditTableSkeleton({ rows = 8, compact }: AuditTableSkeletonProps) {
  const { width } = useBreakpoint();
  const isCompactMode = compact ?? width < theme.breakpoints.desktop;

  if (isCompactMode) {
    const cardCount = Math.min(rows, 5);
    return (
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Loading audit trail"
        style={styles.container}
      >
        <View style={styles.headerRow}>
          <ThemedText style={styles.headerPlaceholderText}>Loading audit entries...</ThemedText>
        </View>

        <View style={styles.cardList}>
          {Array.from({ length: cardCount }).map((_, index) => (
            <View key={index} style={styles.cardSkeleton}>
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardHeaderLeft}>
                  <Skeleton width={56} height={theme.spacing.lg} radius={theme.radii.full} />
                  <Skeleton width={76} height={theme.spacing.lg} radius={theme.radii.sm} />
                </View>
                <Skeleton width={68} height={theme.spacing.lg} radius={theme.radii.full} />
              </View>

              <View style={styles.stackTight}>
                <Skeleton width="72%" height={theme.spacing.md} radius={theme.radii.sm} />
                <Skeleton width="48%" height={theme.fontSizes.xs} radius={theme.radii.sm} />
              </View>

              <View style={styles.actorRow}>
                <Skeleton width={28} height={28} radius={theme.radii.full} />
                <View style={styles.actorLines}>
                  <Skeleton width="44%" height={theme.spacing.md} radius={theme.radii.sm} />
                  <Skeleton width="28%" height={theme.fontSizes.xs} radius={theme.radii.sm} />
                </View>
              </View>

              <View style={styles.cardFooterRow}>
                <Skeleton width={132} height={theme.fontSizes.xs} radius={theme.radii.sm} />
                <Skeleton width={82} height={theme.sizes.controlSm} radius={theme.radii.sm} />
              </View>
            </View>
          ))}
        </View>
      </View>
    );
  }

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading audit trail"
      style={styles.container}
    >
      {/* Header Placeholder */}
      <View style={styles.headerRow}>
        <ThemedText style={styles.headerPlaceholderText}>Loading audit entries...</ThemedText>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <View style={styles.tableWrapper}>
          {Array.from({ length: rows }).map((_, index) => (
            <View key={index} style={[styles.row, index % 2 === 1 && styles.rowEven]}>
              {/* Timestamp */}
              <View style={[styles.cell, styles.colTimestamp]}>
                <Skeleton width="86%" height={theme.spacing.md} radius={theme.radii.sm} />
              </View>
              {/* Category */}
              <View style={[styles.cell, styles.colCategory]}>
                <Skeleton width={78} height={theme.spacing.lg} radius={theme.radii.sm} />
              </View>
              {/* Severity */}
              <View style={[styles.cell, styles.colSeverity, styles.cellCenter]}>
                <Skeleton width={58} height={theme.spacing.lg} radius={theme.radii.full} />
              </View>
              {/* Action */}
              <View style={[styles.cell, styles.colAction]}>
                <Skeleton width="78%" height={theme.spacing.md} radius={theme.radii.sm} />
                <Skeleton width="56%" height={theme.fontSizes.xs} radius={theme.radii.sm} />
              </View>
              {/* Actor */}
              <View style={[styles.cell, styles.colActor]}>
                <View style={styles.actorRow}>
                  <Skeleton width={28} height={28} radius={theme.radii.full} />
                  <View style={styles.actorLines}>
                    <Skeleton width="80%" height={theme.spacing.md} radius={theme.radii.sm} />
                    <Skeleton width="50%" height={theme.fontSizes.xs} radius={theme.radii.sm} />
                  </View>
                </View>
              </View>
              {/* Target */}
              <View style={[styles.cell, styles.colTarget]}>
                <Skeleton width="70%" height={theme.spacing.md} radius={theme.radii.sm} />
                <Skeleton width="52%" height={theme.fontSizes.xs} radius={theme.radii.sm} />
              </View>
              {/* Patient */}
              <View style={[styles.cell, styles.colPatient]}>
                <Skeleton width="76%" height={theme.spacing.md} radius={theme.radii.sm} />
                <Skeleton width="60%" height={theme.fontSizes.xs} radius={theme.radii.sm} />
              </View>
              {/* Outcome */}
              <View style={[styles.cell, styles.colOutcome, styles.cellCenter]}>
                <Skeleton width={68} height={theme.spacing.lg} radius={theme.radii.full} />
              </View>
              {/* Inspect */}
              <View style={[styles.cell, styles.colInspect, styles.cellCenter]}>
                <Skeleton width={76} height={theme.sizes.controlSm} radius={theme.radii.sm} />
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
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
  headerRow: {
    backgroundColor: theme.colors.surfaceMuted,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    width: '100%',
  },
  headerPlaceholderText: {
    color: theme.colors.textMuted,
    ...theme.typography.captionBold,
  },
  scrollContent: {
    flexGrow: 1,
    minWidth: '100%',
  },
  tableWrapper: {
    minWidth: AUDIT_TABLE_MIN_WIDTH,
    width: '100%',
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    minHeight: 64,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.transparent,
  },
  rowEven: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  cell: {
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  cellCenter: {
    alignItems: 'center',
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
  },
  colActor: {
    flex: 1.4,
    minWidth: AUDIT_TABLE_COLUMNS.actor,
  },
  colTarget: {
    flex: 1.4,
    minWidth: AUDIT_TABLE_COLUMNS.target,
  },
  colPatient: {
    flex: 1.1,
    minWidth: AUDIT_TABLE_COLUMNS.patient,
  },
  colOutcome: {
    width: AUDIT_TABLE_COLUMNS.outcome,
    flexShrink: 0,
  },
  colInspect: {
    width: AUDIT_TABLE_COLUMNS.inspect,
    flexShrink: 0,
  },
  actorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  actorLines: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  cardList: {
    padding: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  cardSkeleton: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  stackTight: {
    gap: theme.spacing.xs,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
});

export default AuditTableSkeleton;
