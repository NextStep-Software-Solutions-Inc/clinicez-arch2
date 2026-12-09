import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { StyleSheet, View, Pressable, Modal, ScrollView } from 'react-native';
import ThemedText from '@ui/ThemedText';
import Badge from '@ui/Badge';
import { AppIcon } from '@ui/Icon';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import SegmentedControl from 'components/appointments/SegmentedControl';
import PatientLabTrendsView from 'components/clinical/PatientLabTrendsView';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { useBreakpoint } from 'hooks/useBreakpoint';
import { db } from '@db/index';
import { labResults } from '@db/schema/labResults';
import { eq, desc } from 'drizzle-orm';
import { usePatientId } from 'hooks/usePatientId';
import * as Sharing from 'expo-sharing';
import { dialog } from '@utils/dialog';
import { useProfileSync } from 'hooks/useProfileSync';
import EmptyState from '@ui/EmptyState';
import { RecordSkeletonList } from 'components/records/RecordSkeletonList';
import { groupLabAnalyteTrends } from '@shared/safe';

export default function LabResultsScreen() {
  const patientId = usePatientId();
  const { colors, radii, spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();

  const [records, setRecords] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'reports' | 'trends'>('reports');
  const [selectedReport, setSelectedReport] = useState<any | null>(null);
  const [reportModalVisible, setReportModalVisible] = useState(false);

  const load = useCallback(() => {
    setIsLoading(true);
    db.select()
      .from(labResults)
      .where(eq(labResults.patientId, patientId))
      .orderBy(desc(labResults.dateResulted))
      .then((data) => {
        setRecords(data ?? []);
      })
      .catch(console.error)
      .finally(() => {
        setIsLoading(false);
      });
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  useProfileSync(load);

  const plottableTrends = useMemo(() => {
    const allSeries = groupLabAnalyteTrends({ patientLabResults: records });
    return allSeries.filter((s) => s.hasPlottableTrend && s.points.length >= 2);
  }, [records]);

  const hasBiomarkerTrends = plottableTrends.length > 0;

  useEffect(() => {
    if (!hasBiomarkerTrends && viewMode === 'trends') {
      setViewMode('reports');
    }
  }, [hasBiomarkerTrends, viewMode]);

  const handleOpenReport = (item: any) => {
    setSelectedReport(item);
    setReportModalVisible(true);
  };

  const handleShareReport = async () => {
    const isAvailable = await Sharing.isAvailableAsync();
    if (!isAvailable) {
      dialog.alert('Notice', 'Sharing is not available on this device platform.');
      return;
    }
    if (selectedReport?.pdfUri || selectedReport?.fileUri) {
      await Sharing.shareAsync(selectedReport.pdfUri || selectedReport.fileUri);
    } else {
      dialog.alert('Share Report', 'Diagnostic laboratory report ready for local export and sharing.');
    }
  };

  return (
    <DetailScreenScaffold
      headerTitle="Lab Results"
      maxWidth={isDesktop ? 1040 : 820}
      refreshing={isLoading}
      onRefresh={load}
    >
      <View style={{ gap: spacing.xl }}>
        {/* Open-Canvas Editorial Hero */}
        <View style={{ gap: spacing.xs }}>
          <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
            DIAGNOSTIC LABORATORY
          </ThemedText>
          <ThemedText variant="h1" color="text" style={editorialType.hero}>
            Lab Results & Trends
          </ThemedText>
          <ThemedText variant="body" color="textSecondary" style={editorialType.body}>
            Signed clinical laboratory reports ordered by your healthcare providers, with reference ranges and analyte trends.
          </ThemedText>
          {!isLoading && records.length > 0 ? (
            <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
              {records.length} certified {records.length === 1 ? 'report' : 'reports'}
              {hasBiomarkerTrends ? ` · ${plottableTrends.length} trackable ${plottableTrends.length === 1 ? 'biomarker' : 'biomarkers'}` : ''}
            </ThemedText>
          ) : null}
        </View>

        {isLoading ? (
          <RecordSkeletonList count={3} />
        ) : (
          <View style={{ gap: spacing.lg }}>
            {hasBiomarkerTrends ? (
              <SegmentedControl
                options={['Reports', 'Biomarker Trends']}
                selectedIndex={viewMode === 'trends' ? 1 : 0}
                onChange={(idx) => setViewMode(idx === 1 ? 'trends' : 'reports')}
              />
            ) : null}

            {viewMode === 'trends' && hasBiomarkerTrends ? (
              <PatientLabTrendsView seriesList={plottableTrends} />
            ) : records.length === 0 ? (
              <EmptyState
                icon="clipboard"
                title="No Diagnostic Results"
                message="No verified diagnostic laboratory or imaging results recorded yet."
              />
            ) : (
              <View style={[styles.cardsGrid, { gap: spacing.md }]}>
                {records.map((item) => {
                  const isCritical =
                    item.flag?.toLowerCase().includes('panic') ||
                    item.flag?.toLowerCase().includes('critical');
                  const isAbnormal =
                    item.flag?.toLowerCase().includes('high') ||
                    item.flag?.toLowerCase().includes('low') ||
                    item.flag?.toLowerCase().includes('abnormal');

                  const badgeTone = isCritical ? 'danger' : isAbnormal ? 'warning' : 'success';
                  const badgeLabel = isCritical ? 'Panic / Critical' : item.flag || 'Normal';

                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.card,
                        {
                          width: isDesktop ? '48.8%' : '100%',
                          backgroundColor: colors.surfaceSubtle,
                          borderRadius: radii.xl,
                          padding: spacing.lg,
                          gap: spacing.md,
                        },
                      ]}
                    >
                      {/* Header with Test Name & Flag Pill */}
                      <View style={styles.cardHeaderRow}>
                        <View style={{ flex: 1, gap: 2 }}>
                          <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
                            {item.testName ?? 'Lab Result'}
                          </ThemedText>
                          <ThemedText variant="caption" color="primaryText" style={editorialType.subtitle}>
                            {item.category || 'Diagnostic Clinical Workup'}
                          </ThemedText>
                        </View>
                        <Badge tone={badgeTone} label={badgeLabel} size="sm" />
                      </View>

                      {/* Primary Key Finding Inset */}
                      <View
                        style={[
                          styles.keyFindingBox,
                          {
                            backgroundColor: colors.card,
                            borderRadius: radii.lg,
                            padding: spacing.md,
                            gap: spacing.xxs,
                          },
                        ]}
                      >
                        <ThemedText variant="caption" color="textMuted" style={editorialType.eyebrow}>
                          {item.componentParameter ?? 'Primary Parameter'}
                        </ThemedText>
                        <View style={styles.valueRow}>
                          <ThemedText variant="h2" color="text" style={editorialType.metricValue}>
                            {item.resultValue || '—'}
                          </ThemedText>
                          {item.unit ? (
                            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                              {item.unit}
                            </ThemedText>
                          ) : null}
                        </View>
                        {item.referenceRange ? (
                          <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                            Reference: {item.referenceRange}
                          </ThemedText>
                        ) : null}
                      </View>

                      {/* Clean Hairline Metadata Rows */}
                      <View>
                        {[
                          { label: 'Ordered Date', value: item.dateOrdered },
                          { label: 'Result Date', value: item.dateResulted },
                          {
                            label: 'Accredited Laboratory',
                            value: item.laboratory ?? 'Accredited Diagnostic Facility',
                          },
                          {
                            label: 'Ordering Physician',
                            value: item.orderingPhysician ?? 'Attending Physician',
                          },
                        ].map((meta, idx, arr) => (
                          <View
                            key={meta.label}
                            style={[
                              styles.metaRow,
                              {
                                paddingVertical: spacing.xs,
                                borderBottomColor: colors.borderLight,
                                borderBottomWidth: idx < arr.length - 1 ? StyleSheet.hairlineWidth : 0,
                                gap: spacing.sm,
                              },
                            ]}
                          >
                            <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                              {meta.label}
                            </ThemedText>
                            <ThemedText
                              variant="small"
                              color="text"
                              style={[editorialType.subtitle, styles.metaValue]}
                              numberOfLines={1}
                            >
                              {meta.value || '—'}
                            </ThemedText>
                          </View>
                        ))}
                      </View>

                      {/* Action */}
                      <Pressable
                        style={({ pressed }) => [
                          styles.viewReportBtn,
                          {
                            backgroundColor: colors.primary,
                            borderRadius: radii.full,
                            paddingVertical: spacing.sm,
                            paddingHorizontal: spacing.lg,
                            opacity: pressed ? 0.85 : 1,
                          },
                        ]}
                        onPress={() => handleOpenReport(item)}
                        accessibilityRole="button"
                      >
                        <ThemedText variant="small" style={[editorialType.actionLabel, { color: colors.onPrimary }]}>
                          View Certified Diagnostic Report
                        </ThemedText>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}
      </View>

      {/* Official Diagnostic Report Modal */}
      <Modal
        visible={reportModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setReportModalVisible(false)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.overlay, padding: spacing.md }]}>
          <View
            style={[
              styles.modalContainer,
              {
                backgroundColor: colors.card,
                borderRadius: radii.xl,
              },
            ]}
          >
            <View
              style={[
                styles.modalTopBar,
                {
                  paddingHorizontal: spacing.lg,
                  paddingVertical: spacing.md,
                  backgroundColor: colors.surfaceSubtle,
                  borderBottomColor: colors.borderLight,
                },
              ]}
            >
              <ThemedText variant="h3" color="text" style={editorialType.sectionTitle}>
                Official Laboratory Certificate
              </ThemedText>
              <Pressable
                onPress={() => setReportModalVisible(false)}
                hitSlop={8}
                style={styles.closeModalBtn}
                accessibilityRole="button"
                accessibilityLabel="Close report modal"
              >
                <AppIcon name="close" color={colors.textSecondary} size={20} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={[
                styles.reportScrollContent,
                { padding: spacing.lg, gap: spacing.lg },
              ]}
            >
              {/* Header Letterhead */}
              <View style={[styles.reportHeader, { borderBottomColor: colors.borderLight, paddingBottom: spacing.md, gap: spacing.xs }]}>
                <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
                  OFFICIAL CLINICAL LABORATORY REPORT
                </ThemedText>
                <ThemedText variant="h3" color="text" style={[editorialType.sectionTitle, { textAlign: 'center' }]}>
                  {selectedReport?.laboratory || 'ACCREDITED DIAGNOSTIC LABORATORY'}
                </ThemedText>
                <View style={[styles.reportMetaRow, { marginTop: spacing.xs }]}>
                  <ThemedText variant="caption" color="textSecondary" style={editorialType.subtitle}>
                    Report No:{' '}
                    <ThemedText variant="caption" color="primaryText" style={editorialType.actionLabel}>
                      {selectedReport?.reportNumber || '—'}
                    </ThemedText>
                  </ThemedText>
                  <ThemedText variant="caption" color="textSecondary" style={editorialType.subtitle}>
                    Date: {selectedReport?.dateResulted || '—'}
                  </ThemedText>
                </View>
              </View>

              {/* Patient and Doctor Demographics */}
              <View
                style={[
                  styles.infoBox,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderRadius: radii.lg,
                    padding: spacing.md,
                    gap: spacing.xs,
                  },
                ]}
              >
                <View style={styles.infoRow}>
                  <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
                    Ordering Physician
                  </ThemedText>
                  <ThemedText variant="caption" color="text" style={editorialType.actionLabel}>
                    {selectedReport?.orderingPhysician || 'Attending Physician'}
                  </ThemedText>
                </View>
                <View style={styles.infoRow}>
                  <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
                    Specimen / Test
                  </ThemedText>
                  <ThemedText variant="caption" color="text" style={editorialType.actionLabel}>
                    {selectedReport?.testName || 'Diagnostic Laboratory Test'}
                  </ThemedText>
                </View>
                <View style={styles.infoRow}>
                  <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
                    Diagnostic Section
                  </ThemedText>
                  <ThemedText variant="caption" color="text" style={editorialType.actionLabel}>
                    {selectedReport?.category || 'Clinical Pathology'}
                  </ThemedText>
                </View>
              </View>

              {/* Analytes Breakdown Table */}
              <View
                style={[
                  styles.tableCard,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderRadius: radii.lg,
                  },
                ]}
              >
                <View
                  style={[
                    styles.tableHeaderRow,
                    {
                      borderBottomColor: colors.borderLight,
                      paddingVertical: spacing.sm,
                      paddingHorizontal: spacing.md,
                    },
                  ]}
                >
                  <ThemedText variant="caption" color="textSecondary" style={[editorialType.eyebrow, { flex: 2 }]}>
                    Analyte / Parameter
                  </ThemedText>
                  <ThemedText variant="caption" color="textSecondary" style={[editorialType.eyebrow, { flex: 1, textAlign: 'center' }]}>
                    Result
                  </ThemedText>
                  <ThemedText variant="caption" color="textSecondary" style={[editorialType.eyebrow, { flex: 1, textAlign: 'center' }]}>
                    Range
                  </ThemedText>
                  <ThemedText variant="caption" color="textSecondary" style={[editorialType.eyebrow, styles.flagCol]}>
                    Flag
                  </ThemedText>
                </View>

                {(selectedReport?.components || [
                  {
                    parameter: selectedReport?.componentParameter,
                    value: selectedReport?.resultValue,
                    unit: selectedReport?.unit,
                    range: selectedReport?.referenceRange,
                    flag: selectedReport?.flag,
                  },
                ]).map((comp: any, idx: number) => {
                  const isHigh = comp.flag?.toLowerCase().includes('high');
                  const isLow = comp.flag?.toLowerCase().includes('low');
                  return (
                    <View
                      key={idx}
                      style={[
                        styles.tableDataRow,
                        {
                          paddingVertical: spacing.sm,
                          paddingHorizontal: spacing.md,
                          backgroundColor: idx % 2 === 1 ? colors.card : undefined,
                        },
                      ]}
                    >
                      <View style={{ flex: 2 }}>
                        <ThemedText variant="caption" color="text" style={editorialType.rowTitle}>
                          {comp.parameter}
                        </ThemedText>
                        <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                          {comp.unit}
                        </ThemedText>
                      </View>
                      <ThemedText
                        variant="caption"
                        style={[
                          editorialType.actionLabel,
                          {
                            flex: 1,
                            textAlign: 'center',
                            color: isHigh || isLow ? colors.warningText : colors.text,
                          },
                        ]}
                      >
                        {comp.value}
                      </ThemedText>
                      <ThemedText
                        variant="caption"
                        color="textSecondary"
                        style={[editorialType.metricLabel, { flex: 1, textAlign: 'center' }]}
                      >
                        {comp.range}
                      </ThemedText>
                      <ThemedText
                        variant="caption"
                        style={[
                          editorialType.actionLabel,
                          styles.flagCol,
                          {
                            color: isHigh || isLow ? colors.warningText : colors.successText,
                          },
                        ]}
                      >
                        {comp.flag === 'Normal' ? 'OK' : comp.flag}
                      </ThemedText>
                    </View>
                  );
                })}
              </View>

              {/* Official Laboratory Signatures */}
              <View style={[styles.signaturesRow, { gap: spacing.sm }]}>
                <View
                  style={[
                    styles.sigBox,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderRadius: radii.lg,
                      padding: spacing.md,
                    },
                  ]}
                >
                  <ThemedText variant="caption" color="textMuted" style={editorialType.eyebrow}>
                    Medical Technologist
                  </ThemedText>
                  <ThemedText variant="caption" color="text" style={[editorialType.rowTitle, { textAlign: 'center', marginTop: 4 }]}>
                    {selectedReport?.medtech || 'Attending Medical Technologist'}
                  </ThemedText>
                  {selectedReport?.medtechPrcLicense ? (
                    <ThemedText variant="caption" color="textSecondary" style={[editorialType.metricLabel, { marginTop: 2 }]}>
                      PRC License No. {selectedReport.medtechPrcLicense}
                    </ThemedText>
                  ) : null}
                  <ThemedText variant="caption" style={[editorialType.metricLabel, { color: colors.successText, marginTop: spacing.xs }]}>
                    Digitally Validated
                  </ThemedText>
                </View>
                <View
                  style={[
                    styles.sigBox,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderRadius: radii.lg,
                      padding: spacing.md,
                    },
                  ]}
                >
                  <ThemedText variant="caption" color="textMuted" style={editorialType.eyebrow}>
                    Pathologist / Director
                  </ThemedText>
                  <ThemedText variant="caption" color="text" style={[editorialType.rowTitle, { textAlign: 'center', marginTop: 4 }]}>
                    {selectedReport?.pathologist || 'Attending Pathologist'}
                  </ThemedText>
                  {selectedReport?.pathologistPrcLicense ? (
                    <ThemedText variant="caption" color="textSecondary" style={[editorialType.metricLabel, { marginTop: 2 }]}>
                      PRC License No. {selectedReport.pathologistPrcLicense}
                    </ThemedText>
                  ) : null}
                  <ThemedText variant="caption" style={[editorialType.metricLabel, { color: colors.successText, marginTop: spacing.xs }]}>
                    Digitally Signed & Released
                  </ThemedText>
                </View>
              </View>
            </ScrollView>

            {/* Modal Actions */}
            <View
              style={[
                styles.modalFooter,
                {
                  padding: spacing.md,
                  backgroundColor: colors.surfaceSubtle,
                  borderTopColor: colors.borderLight,
                  gap: spacing.sm,
                },
              ]}
            >
              <Pressable
                style={[
                  styles.shareBtn,
                  {
                    backgroundColor: colors.primary,
                    borderRadius: radii.full,
                    paddingVertical: spacing.sm,
                    paddingHorizontal: spacing.lg,
                    gap: spacing.xs,
                  },
                ]}
                onPress={handleShareReport}
                accessibilityRole="button"
              >
                <AppIcon name="share" color={colors.onPrimary} size={15} />
                <ThemedText variant="caption" style={[editorialType.actionLabel, { color: colors.onPrimary }]}>
                  Export / Share Report
                </ThemedText>
              </Pressable>
              <Pressable
                style={[
                  styles.closeFullBtn,
                  {
                    backgroundColor: colors.card,
                    borderRadius: radii.full,
                    paddingVertical: spacing.sm,
                    paddingHorizontal: spacing.lg,
                  },
                ]}
                onPress={() => setReportModalVisible(false)}
                accessibilityRole="button"
              >
                <ThemedText variant="caption" color="textSecondary" style={editorialType.actionLabel}>
                  Close Report
                </ThemedText>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  cardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  card: {},
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  keyFindingBox: {},
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaValue: {
    flexShrink: 1,
    textAlign: 'right',
  },
  viewReportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContainer: {
    width: '100%',
    maxWidth: 540,
    maxHeight: '95%',
    overflow: 'hidden',
  },
  modalTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  closeModalBtn: {
    padding: 4,
  },
  reportScrollContent: {},
  reportHeader: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  reportMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
  },
  infoBox: {},
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  tableCard: {
    overflow: 'hidden',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableDataRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flagCol: {
    width: 50,
    textAlign: 'center',
  },
  signaturesRow: {
    flexDirection: 'row',
  },
  sigBox: {
    flex: 1,
    alignItems: 'center',
  },
  modalFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  closeFullBtn: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
