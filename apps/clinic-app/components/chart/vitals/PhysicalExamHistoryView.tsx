import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  buildOrganSystemMatrix,
  comparePhysicalExams,
  derivePhysicalExamInsights,
  normalizeClinicPhysicalExams,
  type NormalizedPhysicalExam,
  type OrganCellChangeMarker,
  type PhysicalExamChangeKind,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import {
  formatClinicDate,
  type ConsultationRecord,
  type PatientPhysicalExamDto,
  type PatientPhysicalExamProfile,
} from '../../../services/clinicService';
import {
  Badge,
  Button,
  Chip,
  EmptyState,
  Icon,
  Modal,
  Select,
  Tabs,
  ThemedText,
  type BadgeVariant,
} from '../../ui';

export interface PhysicalExamHistoryViewProps {
  physicalExams?: PatientPhysicalExamDto[] | null;
  consultations?: ConsultationRecord[] | null;
  profile?: PatientPhysicalExamProfile | null;
}

type PeSubView = 'matrix' | 'compare' | 'timeline';

function markerVariant(marker?: OrganCellChangeMarker): BadgeVariant {
  switch (marker) {
    case 'New':
      return 'warning';
    case 'Persistent':
      return 'urgent';
    case 'Resolved':
      return 'success';
    default:
      return 'routine';
  }
}

function diffChangeBadge(change: PhysicalExamChangeKind): { label: string; variant: BadgeVariant } {
  switch (change) {
    case 'new_abnormal':
      return { label: 'New Abnormal', variant: 'warning' };
    case 'persistent_abnormal':
      return { label: 'Persistent Abnormal', variant: 'urgent' };
    case 'resolved':
      return { label: 'Resolved', variant: 'success' };
    case 'changed':
      return { label: 'Changed', variant: 'info' };
    default:
      return { label: 'Unchanged Normal', variant: 'routine' };
  }
}

export default function PhysicalExamHistoryView({
  physicalExams,
  consultations,
  profile,
}: PhysicalExamHistoryViewProps) {
  const [subView, setSubView] = useState<PeSubView>('matrix');
  const [abnormalOnly, setAbnormalOnly] = useState(false);
  const [inspectedExam, setInspectedExam] = useState<NormalizedPhysicalExam | null>(null);

  const normalizedExams = useMemo(
    () => normalizeClinicPhysicalExams(physicalExams, consultations, profile),
    [physicalExams, consultations, profile]
  );

  const matrix = useMemo(() => buildOrganSystemMatrix(normalizedExams), [normalizedExams]);
  const insights = useMemo(() => derivePhysicalExamInsights(normalizedExams), [normalizedExams]);

  const [prevExamId, setPrevExamId] = useState('');
  const [targetExamId, setTargetExamId] = useState('');

  useEffect(() => {
    if (normalizedExams.length === 0) {
      setPrevExamId('');
      setTargetExamId('');
      return;
    }
    const latest = normalizedExams[0].id;
    const prev = normalizedExams.length >= 2 ? normalizedExams[1].id : normalizedExams[0].id;
    setTargetExamId((curr) =>
      curr && normalizedExams.some((e) => e.id === curr) ? curr : latest
    );
    setPrevExamId((curr) =>
      curr && normalizedExams.some((e) => e.id === curr) ? curr : prev
    );
  }, [normalizedExams]);

  const examOptions = useMemo(
    () =>
      normalizedExams.map((ex) => ({
        value: ex.id,
        label: `${formatClinicDate(ex.examDate)}${ex.examinerName ? ` — ${ex.examinerName}` : ''}`,
        description: `${ex.generalSurvey.label} • ${ex.abnormalCount} abnormal system(s)`,
      })),
    [normalizedExams]
  );

  const prevExam = normalizedExams.find((e) => e.id === prevExamId) ?? null;
  const targetExam = normalizedExams.find((e) => e.id === targetExamId) ?? null;
  const diffRows = useMemo(
    () => comparePhysicalExams(prevExam, targetExam),
    [prevExam, targetExam]
  );

  const visibleRows = useMemo(() => {
    if (!abnormalOnly) return matrix.rows;
    return matrix.rows.filter((r) => r.hasAnyAbnormal);
  }, [matrix.rows, abnormalOnly]);

  if (normalizedExams.length === 0) {
    return (
      <EmptyState
        icon="stethoscope"
        title="No Physical Examinations Recorded"
        description="Physical examinations documented during consultations or in the patient's profile will appear here."
      />
    );
  }

  return (
    <View style={styles.container}>
      {/* Exam Change Insights Banner */}
      {insights.length > 0 ? (
        <View style={styles.insightsGrid}>
          {insights.map((ins) => (
            <View
              key={ins.id}
              style={[
                styles.insightCard,
                ins.kind === 'persistent' && styles.insightUrgent,
                ins.kind === 'new' && styles.insightWarning,
                ins.kind === 'resolved' && styles.insightSuccess,
              ]}
            >
              <View style={styles.insightTop}>
                <Badge
                  label={ins.kind.toUpperCase()}
                  variant={
                    ins.kind === 'persistent'
                      ? 'urgent'
                      : ins.kind === 'new'
                        ? 'warning'
                        : ins.kind === 'resolved'
                          ? 'success'
                          : 'routine'
                  }
                  size="xs"
                />
                <ThemedText variant="smallBold" color={theme.colors.text} truncate style={styles.flexOne}>
                  {ins.title}
                </ThemedText>
              </View>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                {ins.description}
              </ThemedText>
            </View>
          ))}
        </View>
      ) : null}

      {/* Sub-view Bar */}
      <View style={styles.toolbar}>
        <Tabs<PeSubView>
          variant="segmented"
          size="sm"
          value={subView}
          onChange={setSubView}
          options={[
            { value: 'matrix', label: 'Organ Matrix', icon: 'table' },
            { value: 'compare', label: 'Compare Exams', icon: 'sliders' },
            { value: 'timeline', label: 'Timeline', icon: 'clock', count: normalizedExams.length },
          ]}
        />
        {subView === 'matrix' ? (
          <Chip
            label="Abnormal Only"
            active={abnormalOnly}
            tone="warning"
            size="sm"
            icon="filter"
            onPress={() => setAbnormalOnly((v) => !v)}
          />
        ) : null}
      </View>

      {/* View 1: Organ Matrix */}
      {subView === 'matrix' ? (
        visibleRows.length === 0 ? (
          <EmptyState
            icon="checkCircle"
            title="No Abnormal Organ Findings"
            description="All documented organ systems were normal across recorded examinations."
            actionTitle="Show All Systems"
            onAction={() => setAbnormalOnly(false)}
          />
        ) : (
          <View style={styles.matrixShell}>
            <View style={styles.stickyCol}>
              <View style={[styles.headerCell, styles.stickyHeaderCell]}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Organ System
                </ThemedText>
              </View>
              {visibleRows.map((row) => (
                <View key={`pe-sys-${row.system}`} style={styles.stickySysCell}>
                  <ThemedText variant="smallBold" color={theme.colors.text} truncate>
                    {row.label}
                  </ThemedText>
                </View>
              ))}
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator style={styles.flexOne}>
              <View>
                <View style={styles.dateHeadRow}>
                  {matrix.examColumns.map((col) => {
                    const fullExam = normalizedExams.find((e) => e.id === col.examId) ?? null;
                    return (
                      <Pressable
                        key={`pe-col-${col.examId}`}
                        onPress={() => fullExam && setInspectedExam(fullExam)}
                        style={({ pressed }) => [styles.headerCell, styles.dateHeaderCell, pressed && styles.pressed]}
                      >
                        <ThemedText variant="captionBold" color={theme.colors.primaryDark} truncate>
                          {formatClinicDate(col.examDate)}
                        </ThemedText>
                        <ThemedText variant="caption" color={theme.colors.textMuted} truncate>
                          {col.examinerName || 'Clinician'}
                        </ThemedText>
                        <Badge
                          label={col.abnormalCount > 0 ? `${col.abnormalCount} Abnormal` : 'All Normal'}
                          variant={col.abnormalCount > 0 ? 'warning' : 'routine'}
                          size="xs"
                        />
                      </Pressable>
                    );
                  })}
                </View>

                {visibleRows.map((row) => (
                  <View key={`pe-row-${row.system}`} style={styles.dataRow}>
                    {row.cells.map((cell) => {
                      const fullExam = normalizedExams.find((e) => e.id === cell.examId) ?? null;
                      return (
                        <Pressable
                          key={`pe-cell-${row.system}-${cell.examId}`}
                          onPress={() => fullExam && setInspectedExam(fullExam)}
                          style={[
                            styles.dataCell,
                            cell.status === 'Abnormal' && styles.cellAbnormal,
                          ]}
                        >
                          <View style={styles.cellBadgeRow}>
                            <Badge
                              label={
                                cell.status === 'NotRecorded'
                                  ? 'Not Recorded'
                                  : cell.changeMarker || cell.status
                              }
                              variant={
                                cell.status === 'NotRecorded'
                                  ? 'neutral'
                                  : markerVariant(cell.changeMarker)
                              }
                              size="xs"
                            />
                          </View>
                          <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
                            {cell.summary}
                          </ThemedText>
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </View>
            </ScrollView>
          </View>
        )
      ) : null}

      {/* View 2: Compare Exams */}
      {subView === 'compare' ? (
        <View style={styles.compareCard}>
          <View style={styles.pickersRow}>
            <View style={styles.pickerCol}>
              <Select
                label="Previous Examination"
                value={prevExamId}
                options={examOptions}
                onSelect={setPrevExamId}
                allowCustom={false}
                modalTitle="Select Previous Exam"
              />
            </View>
            <View style={styles.pickerCol}>
              <Select
                label="Target Examination"
                value={targetExamId}
                options={examOptions}
                onSelect={setTargetExamId}
                allowCustom={false}
                modalTitle="Select Target Exam"
              />
            </View>
          </View>

          <View style={styles.diffTable}>
            {diffRows.map((row) => {
              const badge = diffChangeBadge(row.change);
              return (
                <View key={row.system} style={styles.diffRow}>
                  <View style={styles.diffSysCol}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {row.label}
                    </ThemedText>
                    <Badge label={badge.label} variant={badge.variant} size="xs" />
                  </View>
                  <View style={styles.diffValCol}>
                    <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                      Previous ({row.previousStatus})
                    </ThemedText>
                    <ThemedText variant="small" color={theme.colors.text}>
                      {row.previousSummary}
                    </ThemedText>
                  </View>
                  <View style={styles.diffValCol}>
                    <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                      Target ({row.latestStatus})
                    </ThemedText>
                    <ThemedText variant="small" color={theme.colors.text}>
                      {row.latestSummary}
                    </ThemedText>
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* View 3: Timeline */}
      {subView === 'timeline' ? (
        <View style={styles.timelineList}>
          {normalizedExams.map((ex) => (
            <Pressable
              key={ex.id}
              onPress={() => setInspectedExam(ex)}
              style={({ pressed }) => [styles.timelineCard, pressed && styles.pressed]}
            >
              <View style={styles.timelineHead}>
                <View style={styles.timelineMeta}>
                  <Icon name="stethoscope" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  <ThemedText variant="bodyBold" color={theme.colors.text}>
                    {formatClinicDate(ex.examDate)}
                  </ThemedText>
                  <Badge
                    label={ex.generalSurvey.label}
                    variant={ex.generalSurvey.isNormal ? 'routine' : 'warning'}
                    size="xs"
                  />
                  <Badge
                    label={ex.abnormalCount > 0 ? `${ex.abnormalCount} Abnormal` : 'All Normal'}
                    variant={ex.abnormalCount > 0 ? 'urgent' : 'success'}
                    size="xs"
                  />
                </View>
                <Button
                  title="Inspect Exam"
                  variant="ghost"
                  size="xs"
                  icon="eye"
                  onPress={() => setInspectedExam(ex)}
                />
              </View>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Examiner: {ex.examinerName || 'Clinician'} • {ex.recordedSystemsCount} organ system(s) documented
              </ThemedText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* Full Exam Inspector Modal */}
      <Modal
        visible={Boolean(inspectedExam)}
        onClose={() => setInspectedExam(null)}
        title="Physical Examination Findings"
        subtitle={
          inspectedExam
            ? `${formatClinicDate(inspectedExam.examDate)} • ${inspectedExam.examinerName || 'Clinician'}`
            : undefined
        }
        maxWidth={760}
        footer={
          <View style={styles.modalFooter}>
            <Button title="Close" variant="secondary" size="sm" onPress={() => setInspectedExam(null)} />
          </View>
        }
      >
        {inspectedExam ? (
          <View style={styles.modalBody}>
            <View style={styles.surveyBox}>
              <View style={styles.surveyHeader}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  General Survey
                </ThemedText>
                <Badge
                  label={inspectedExam.generalSurvey.label}
                  variant={inspectedExam.generalSurvey.isNormal ? 'routine' : 'warning'}
                  size="xs"
                />
              </View>
              {inspectedExam.generalSurveyRemarks ? (
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  {inspectedExam.generalSurveyRemarks}
                </ThemedText>
              ) : null}
            </View>

            {Object.values(inspectedExam.systems)
              .filter((s): s is NonNullable<typeof s> => Boolean(s))
              .map((sys) => (
                <View key={sys.system} style={styles.sysDetailCard}>
                  <View style={styles.surveyHeader}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {sys.label}
                    </ThemedText>
                    <Badge
                      label={!sys.isRecorded ? 'Not Recorded' : sys.isNormal ? 'Normal' : 'Abnormal'}
                      variant={!sys.isRecorded ? 'neutral' : sys.isNormal ? 'routine' : 'warning'}
                      size="xs"
                    />
                  </View>
                  <ThemedText variant="small" color={theme.colors.textSecondary}>
                    {sys.summary}
                  </ThemedText>
                  {sys.items.map((item, idx) => (
                    <View key={`item-${idx}`} style={styles.findingLine}>
                      <ThemedText variant="captionBold" color={theme.colors.text}>
                        • {item.title}
                        {item.code ? ` (${item.code})` : ''}
                      </ThemedText>
                      {(item.bodySite || item.laterality || item.remarks) ? (
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          {[
                            item.bodySite ? `Site: ${item.bodySite}` : null,
                            item.laterality ? `Laterality: ${item.laterality}` : null,
                            item.remarks,
                          ]
                            .filter(Boolean)
                            .join(' • ')}
                        </ThemedText>
                      ) : null}
                    </View>
                  ))}
                  {sys.remarks ? (
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      System Remarks: {sys.remarks}
                    </ThemedText>
                  ) : null}
                </View>
              ))}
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
  insightUrgent: {
    borderColor: theme.colors.urgentBorder,
    backgroundColor: theme.colors.urgentBg,
  },
  insightWarning: {
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  insightSuccess: {
    borderColor: theme.colors.successBorder,
    backgroundColor: theme.colors.successBg,
  },
  insightTop: {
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
    width: 170,
    backgroundColor: theme.colors.surfaceMuted,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderDark,
  },
  headerCell: {
    height: 70,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    gap: 2,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderDark,
  },
  stickyHeaderCell: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  dateHeadRow: {
    flexDirection: 'row',
  },
  dateHeaderCell: {
    width: 150,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderLight,
  },
  stickySysCell: {
    height: 60,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  dataRow: {
    flexDirection: 'row',
  },
  dataCell: {
    width: 150,
    height: 60,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    gap: 2,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderLight,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  cellAbnormal: {
    backgroundColor: theme.colors.warningBg,
  },
  cellBadgeRow: {
    flexDirection: 'row',
  },
  pressed: {
    opacity: 0.84,
  },
  compareCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  pickersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  pickerCol: {
    flex: 1,
    minWidth: 240,
  },
  diffTable: {
    gap: theme.spacing.sm,
  },
  diffRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
  },
  diffSysCol: {
    minWidth: 160,
    flex: 1,
    gap: theme.spacing.xs,
    alignItems: 'flex-start',
  },
  diffValCol: {
    minWidth: 180,
    flex: 1.5,
    gap: 2,
  },
  timelineList: {
    gap: theme.spacing.sm,
  },
  timelineCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  timelineHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  timelineMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  modalBody: {
    gap: theme.spacing.sm,
  },
  surveyBox: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  surveyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  sysDetailCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  findingLine: {
    paddingLeft: theme.spacing.sm,
    gap: 2,
  },
});
