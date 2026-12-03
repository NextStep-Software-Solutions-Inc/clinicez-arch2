import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  buildRosLongitudinalMatrix,
  deriveRosInsights,
  type RosMatrixCell,
  type RosMatrixRow,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { formatClinicDate, type ConsultationRecord } from '../../../services/clinicService';
import { Badge, Button, Chip, EmptyState, Modal, ThemedText } from '../../ui';

export interface RosHistoryViewProps {
  consultations?: ConsultationRecord[] | null;
}

export default function RosHistoryView({ consultations }: RosHistoryViewProps) {
  const [positivesOnly, setPositivesOnly] = useState(false);
  const [inspectedCell, setInspectedCell] = useState<{
    row: RosMatrixRow;
    cell: RosMatrixCell;
  } | null>(null);

  const matrix = useMemo(() => buildRosLongitudinalMatrix(consultations), [consultations]);
  const insights = useMemo(() => deriveRosInsights(consultations), [consultations]);

  const visibleRows = useMemo(() => {
    if (!positivesOnly) return matrix.rows;
    return matrix.rows.filter((r) => r.positiveCount > 0);
  }, [matrix.rows, positivesOnly]);

  if (matrix.visitColumns.length === 0 || matrix.rows.length === 0) {
    return (
      <EmptyState
        icon="listTodo"
        title="No Review of Systems History"
        description="Pertinent positives and symptom reviews documented across consultations will appear here."
      />
    );
  }

  return (
    <View style={styles.container}>
      {/* Recurrence Insights Strip */}
      {insights.length > 0 ? (
        <View style={styles.insightsGrid}>
          {insights.map((ins) => (
            <View
              key={ins.id}
              style={[
                styles.insightCard,
                ins.kind === 'recurring' && styles.insightWarning,
                ins.kind === 'resolved' && styles.insightSuccess,
              ]}
            >
              <View style={styles.insightHeader}>
                <Badge
                  label={ins.kind === 'recurring' ? 'Recurring' : ins.kind === 'resolved' ? 'Resolved' : 'Normal'}
                  variant={ins.kind === 'recurring' ? 'warning' : ins.kind === 'resolved' ? 'success' : 'routine'}
                  size="xs"
                />
                <ThemedText variant="smallBold" color={theme.colors.text} truncate style={styles.flexOne}>
                  {ins.symptomLabel}
                </ThemedText>
                <Badge label={ins.system} variant="neutral" size="xs" />
              </View>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                {ins.message}
              </ThemedText>
            </View>
          ))}
        </View>
      ) : null}

      {/* Filter Bar */}
      <View style={styles.toolbar}>
        <Chip
          label="Pertinent Positives Only"
          active={positivesOnly}
          tone="warning"
          size="sm"
          icon="filter"
          onPress={() => setPositivesOnly((v) => !v)}
        />
        <Badge
          label={`${visibleRows.length} symptom${visibleRows.length === 1 ? '' : 's'} across ${matrix.visitColumns.length} visits`}
          variant="neutral"
          size="sm"
        />
      </View>

      {/* System x Visit Symptom Heatmap */}
      {visibleRows.length === 0 ? (
        <EmptyState
          icon="checkCircle"
          title="No Pertinent Positives"
          description="All documented Review of Systems entries were normal."
          actionTitle="Show All Symptoms"
          onAction={() => setPositivesOnly(false)}
        />
      ) : (
        <View style={styles.matrixShell}>
          <View style={styles.stickyCol}>
            <View style={[styles.headerCell, styles.stickyHeaderCell]}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                System &amp; Symptom
              </ThemedText>
            </View>
            {visibleRows.map((row) => (
              <View key={`ros-row-${row.symptomKey}`} style={styles.stickyLabelCell}>
                <ThemedText variant="smallBold" color={theme.colors.text} truncate>
                  {row.symptomLabel}
                </ThemedText>
                <View style={styles.rowMetaLine}>
                  <ThemedText variant="caption" color={theme.colors.textMuted} truncate style={styles.flexOne}>
                    {row.system}
                  </ThemedText>
                  <Badge
                    label={`${row.positiveCount}/${row.totalVisitsEvaluated}`}
                    variant={row.positiveCount >= 2 ? 'warning' : row.positiveCount === 1 ? 'info' : 'neutral'}
                    size="xs"
                  />
                </View>
              </View>
            ))}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator style={styles.flexOne}>
            <View>
              <View style={styles.dateHeadRow}>
                {matrix.visitColumns.map((col) => (
                  <View key={`ros-col-${col.consultationId}`} style={[styles.headerCell, styles.dateHeaderCell]}>
                    <ThemedText variant="captionBold" color={theme.colors.primaryDark} truncate>
                      {formatClinicDate(col.encounterDate)}
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted} truncate>
                      {col.doctorName || 'Clinician'}
                    </ThemedText>
                  </View>
                ))}
              </View>

              {visibleRows.map((row) => (
                <View key={`ros-cells-${row.symptomKey}`} style={styles.dataRow}>
                  {row.cells.map((cell) => {
                    const isPositive = cell.status === 'PertinentPositive';
                    const isNormal = cell.status === 'Normal';
                    const hasDetail = Boolean(cell.painSite || cell.remarks);
                    return (
                      <Pressable
                        key={`ros-cell-${row.symptomKey}-${cell.consultationId}`}
                        onPress={() => setInspectedCell({ row, cell })}
                        style={[
                          styles.dataCell,
                          isPositive && styles.cellPositive,
                          isNormal && styles.cellNormal,
                        ]}
                      >
                        <Badge
                          label={isPositive ? 'Positive' : isNormal ? 'Normal' : 'Not Recorded'}
                          variant={isPositive ? 'warning' : isNormal ? 'routine' : 'neutral'}
                          size="xs"
                        />
                        {hasDetail ? (
                          <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
                            {cell.painSite ? `Site: ${cell.painSite}` : cell.remarks}
                          </ThemedText>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      )}

      {/* Symptom Detail Modal */}
      <Modal
        visible={Boolean(inspectedCell)}
        onClose={() => setInspectedCell(null)}
        title={inspectedCell?.row.symptomLabel || 'Symptom Details'}
        subtitle={
          inspectedCell
            ? `${inspectedCell.row.system} • ${formatClinicDate(inspectedCell.cell.encounterDate)}`
            : undefined
        }
        maxWidth={520}
        footer={
          <View style={styles.modalFooter}>
            <Button title="Close" variant="secondary" size="sm" onPress={() => setInspectedCell(null)} />
          </View>
        }
      >
        {inspectedCell ? (
          <View style={styles.modalBody}>
            <View style={styles.modalBadgeRow}>
              <Badge
                label={
                  inspectedCell.cell.status === 'PertinentPositive'
                    ? 'Pertinent Positive'
                    : inspectedCell.cell.status === 'Normal'
                      ? 'Normal / Denied'
                      : 'Not Recorded'
                }
                variant={
                  inspectedCell.cell.status === 'PertinentPositive'
                    ? 'warning'
                    : inspectedCell.cell.status === 'Normal'
                      ? 'routine'
                      : 'neutral'
                }
                size="sm"
              />
            </View>
            {inspectedCell.cell.painSite ? (
              <View style={styles.detailBox}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Pain Site / Location
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.text}>
                  {inspectedCell.cell.painSite}
                </ThemedText>
              </View>
            ) : null}
            {inspectedCell.cell.remarks ? (
              <View style={styles.detailBox}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Clinician Remarks
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.text}>
                  {inspectedCell.cell.remarks}
                </ThemedText>
              </View>
            ) : null}
            {!inspectedCell.cell.painSite && !inspectedCell.cell.remarks ? (
              <ThemedText variant="small" color={theme.colors.textMuted}>
                No additional pain-site or free-text remarks were documented for this visit.
              </ThemedText>
            ) : null}
          </View>
        ) : null}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  flexOne: {
    flex: 1,
  },
  insightsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  insightCard: {
    flexGrow: 1,
    flexBasis: '48%',
    minWidth: 250,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  insightWarning: {
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  insightSuccess: {
    borderColor: theme.colors.successBorder,
    backgroundColor: theme.colors.successBg,
  },
  insightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  matrixShell: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  stickyCol: {
    width: 210,
    backgroundColor: theme.colors.surfaceMuted,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderDark,
  },
  headerCell: {
    height: 58,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    gap: 2,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderDark,
  },
  stickyHeaderCell: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  stickyLabelCell: {
    height: 56,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    gap: 2,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  rowMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  dateHeadRow: {
    flexDirection: 'row',
  },
  dateHeaderCell: {
    width: 140,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderLight,
  },
  dataRow: {
    flexDirection: 'row',
  },
  dataCell: {
    width: 140,
    height: 56,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    gap: 2,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderLight,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  cellPositive: {
    backgroundColor: theme.colors.warningBg,
  },
  cellNormal: {
    backgroundColor: theme.colors.surface,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  modalBody: {
    gap: theme.spacing.md,
  },
  modalBadgeRow: {
    flexDirection: 'row',
  },
  detailBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
});
