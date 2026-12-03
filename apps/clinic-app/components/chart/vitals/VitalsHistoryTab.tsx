import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  buildNcdRiskTrajectory,
  extractAdolescentHeadsssHistory,
  extractObGyneAntenatalSeries,
  extractPediatricMilestonesHistory,
  filterVitalsByTimeRange,
  generateVitalsInsights,
  groupLabAnalyteTrends,
  normalizeClinicPhysicalExams,
  normalizeClinicVitalsTimeline,
  type NormalizedVitalReading,
  type VitalTimeRange,
  type VitalTrendMetricKey,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { useIsolatedActionState } from '../../../hooks/useIsolatedActionState';
import { clinicService, type ClinicPatient, type PatientChart } from '../../../services/clinicService';
import { openDocument } from '../../../services/documentOpener';
import { calculateChronologicalAge } from '../../../utils/age';
import { notify } from '../../../utils/feedback';
import type { PrintLetterhead } from '../../../utils/printHelper';
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
  Skeleton,
  SkeletonList,
  Tabs,
  ThemedText,
  type TabOption,
} from '../../ui';
import type { VitalsHistorySection } from '../types';
import LabAndNcdTrendsView from './LabAndNcdTrendsView';
import PhysicalExamHistoryView from './PhysicalExamHistoryView';
import RosHistoryView from './RosHistoryView';
import SpecialtyHistoryView from './SpecialtyHistoryView';
import VitalReadingDetailDrawer from './VitalReadingDetailDrawer';
import VitalsFlowsheetView from './VitalsFlowsheetView';
import VitalsInsightsGrid from './VitalsInsightsGrid';
import VitalsRangesCompareView from './VitalsRangesCompareView';
import VitalsTimelineView from './VitalsTimelineView';
import VitalsTrendChart from './VitalsTrendChart';

export type VitalsPresentationView = 'overview' | 'trends' | 'flowsheet' | 'ranges' | 'timeline';

export interface VitalsHistoryTabProps {
  patient?: ClinicPatient | null;
  patientId?: string;
  patientChart?: PatientChart | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  initialSection?: VitalsHistorySection;
  onSectionChange?: (section: VitalsHistorySection) => void;
  onPressRecordVitals?: () => void;
  letterhead?: PrintLetterhead;
  ageYears?: number;
  sex?: string;
}

const TIME_RANGE_OPTIONS: ReadonlyArray<{ value: VitalTimeRange; label: string }> = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' },
];

export default function VitalsHistoryTab({
  patient,
  patientId,
  patientChart,
  loading = false,
  error = null,
  onRetry,
  initialSection = 'vitals',
  onSectionChange,
  onPressRecordVitals,
  letterhead: _letterhead,
  ageYears: ageYearsProp,
  sex: sexProp,
}: VitalsHistoryTabProps) {
  const { isBusy, runAction } = useIsolatedActionState();

  const [activeSection, setActiveSection] = useState<VitalsHistorySection>(initialSection);
  const [presentationView, setPresentationView] = useState<VitalsPresentationView>('overview');
  const [timeRange, setTimeRange] = useState<VitalTimeRange>('all');
  const [showTriageClinic, setShowTriageClinic] = useState(true);
  const [showBpLogs, setShowBpLogs] = useState(true);
  // Peri-procedural readings excluded from baseline Trends/Ranges averages by default (Tier 3 rule)
  const [includePeriProcedural, setIncludePeriProcedural] = useState(false);
  const [selectedMetric, setSelectedMetric] = useState<VitalTrendMetricKey>('bloodPressure');
  const [inspectedReading, setInspectedReading] = useState<NormalizedVitalReading | null>(null);

  const resolvedAgeYears = useMemo(() => {
    if (ageYearsProp !== undefined) return ageYearsProp;
    if (patient?.age !== undefined && Number.isFinite(patient.age)) return patient.age;
    if (patientChart?.demographics?.age !== undefined) return patientChart.demographics.age;
    const dob = patient?.dateOfBirth || patientChart?.demographics?.dateOfBirth || patientChart?.demographics?.dob;
    return calculateChronologicalAge(dob)?.years;
  }, [ageYearsProp, patient, patientChart]);

  const resolvedSex =
    sexProp ?? patient?.sex ?? patientChart?.demographics?.sex ?? undefined;

  const consultations = patientChart?.consultations ?? [];

  // Normalize full clinic vitals timeline (Triage/Clinic + BP Logs + Peri-Procedural)
  const allVitalsReadings = useMemo(
    () =>
      normalizeClinicVitalsTimeline(
        patientChart?.vitalsHistory ?? [],
        consultations,
        patientChart?.proceduresHistory ?? [],
        { includePeriProcedural: true }
      ),
    [patientChart?.vitalsHistory, consultations, patientChart?.proceduresHistory]
  );

  // Normalized physical exams (for conditional counts & comprehensive PDF export)
  const normalizedExams = useMemo(
    () =>
      normalizeClinicPhysicalExams(
        patientChart?.physicalExams ??
          (patientChart?.latestPhysicalExam ? [patientChart.latestPhysicalExam] : []),
        consultations,
        patientChart?.physicalExamProfile ?? null
      ),
    [
      patientChart?.physicalExams,
      patientChart?.latestPhysicalExam,
      consultations,
      patientChart?.physicalExamProfile,
    ]
  );

  const hasRosData = useMemo(
    () => consultations.some((c) => (c.reviewOfSystemsItems?.length ?? 0) > 0),
    [consultations]
  );

  const hasLabsOrNcdData = useMemo(() => {
    const labSeries = groupLabAnalyteTrends(
      { clinicLabOrders: patientChart?.labOrdersHistory ?? [] },
      { minPoints: 1 }
    );
    if (labSeries.length > 0) return true;
    const ncdList = [
      ...(patientChart?.ncdAssessmentsHistory ?? []),
      ...(patientChart?.latestNcdAssessment ? [patientChart.latestNcdAssessment] : []),
    ].map((a) => ({ ...a, riskBand: a.riskBand ?? 'BandA' }));
    return buildNcdRiskTrajectory(ncdList).points.length > 0;
  }, [
    patientChart?.labOrdersHistory,
    patientChart?.ncdAssessmentsHistory,
    patientChart?.latestNcdAssessment,
  ]);

  const hasSpecialtyData = useMemo(() => {
    return (
      extractObGyneAntenatalSeries(consultations).length > 0 ||
      extractPediatricMilestonesHistory(consultations).length > 0 ||
      extractAdolescentHeadsssHistory(consultations).length > 0
    );
  }, [consultations]);

  const sectionOptions: TabOption<VitalsHistorySection>[] = useMemo(() => {
    const opts: TabOption<VitalsHistorySection>[] = [
      { value: 'vitals', label: 'Vitals', icon: 'heartPulse', count: allVitalsReadings.length },
      { value: 'physical_exam', label: 'Physical Exam', icon: 'stethoscope', count: normalizedExams.length },
    ];
    if (hasRosData) {
      opts.push({ value: 'ros', label: 'ROS & Symptoms', icon: 'listTodo' });
    }
    if (hasLabsOrNcdData) {
      opts.push({ value: 'labs_ncd', label: 'Labs & NCD', icon: 'lab' });
    }
    if (hasSpecialtyData) {
      opts.push({ value: 'specialty', label: 'Specialty', icon: 'baby' });
    }
    return opts;
  }, [allVitalsReadings.length, normalizedExams.length, hasRosData, hasLabsOrNcdData, hasSpecialtyData]);

  // 1. Sync activeSection only when the initialSection prop explicitly changes
  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  // 2. Fall back to 'vitals' only if the currently active conditional section disappears after load
  useEffect(() => {
    if (loading) return;
    const allowed = new Set(sectionOptions.map((o) => o.value));
    setActiveSection((prev) => (allowed.has(prev) ? prev : 'vitals'));
  }, [loading, sectionOptions]);

  const effectiveSection: VitalsHistorySection = sectionOptions.some(
    (o) => o.value === activeSection
  )
    ? activeSection
    : 'vitals';

  const handleSectionChange = (next: VitalsHistorySection) => {
    setActiveSection(next);
    onSectionChange?.(next);
  };

  // Apply Time Range + Source toggles (note: peri-procedural rows remain visible in Flowsheet & Timeline!)
  const timeFilteredReadings = useMemo(
    () => filterVitalsByTimeRange(allVitalsReadings, timeRange),
    [allVitalsReadings, timeRange]
  );

  const sourceFilteredReadings = useMemo(
    () =>
      timeFilteredReadings.filter((r) => {
        if (r.isPeriProcedural) return true;
        if (r.sourceKind === 'bp_log') return showBpLogs;
        if (r.sourceKind === 'triage' || r.sourceKind === 'clinic_vitals') {
          return showTriageClinic;
        }
        return true;
      }),
    [timeFilteredReadings, showBpLogs, showTriageClinic]
  );

  const vitalsInsights = useMemo(
    () =>
      generateVitalsInsights(sourceFilteredReadings, {
        audience: 'clinician',
        ageYears: resolvedAgeYears,
        sex: resolvedSex,
        includePeriProcedural,
      }),
    [sourceFilteredReadings, resolvedAgeYears, resolvedSex, includePeriProcedural]
  );

  const resolvedPatientId = patientId || patient?.id || patientChart?.patientId;

  const handlePrintPdf = async (mode: 'vitals_flowsheet' | 'comprehensive_summary') => {
    if (!resolvedPatientId) {
      notify.error('Unable to generate PDF', {
        description: 'Patient record ID is missing.',
      });
      return;
    }
    const actionKey =
      mode === 'comprehensive_summary' ? 'print-comprehensive-pdf' : 'print-vitals-pdf';
    await runAction(actionKey, async () => {
      const url = clinicService.getPatientVitalsPdfUrl(resolvedPatientId, {
        mode,
        range: timeRange,
        includeTriageClinic: showTriageClinic,
        includeBpLogs: showBpLogs,
        includePeriProcedural,
      });
      const safeCode = (
        patient?.patientCode ||
        patientChart?.demographics?.patientCode ||
        resolvedPatientId
      ).replace(/[^a-zA-Z0-9_-]/g, '');
      const fileName =
        mode === 'comprehensive_summary'
          ? `VitalsSummary-${safeCode}.pdf`
          : `VitalsFlowsheet-${safeCode}.pdf`;
      const opened = await openDocument(url, 'application/pdf', fileName);
      if (!opened) {
        notify.error('Could not generate PDF', {
          description: 'The server could not generate or open the vitals PDF file. Please try again.',
        });
      }
    });
  };

  // State 1: Loading
  if (loading) {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        nestedScrollEnabled
        showsVerticalScrollIndicator
      >
        <Skeleton width="65%" height={theme.sizes.controlMd} radius={theme.radii.md} />
        <View style={styles.skeletonGrid}>
          <Skeleton width="31%" height={120} radius={theme.radii.md} />
          <Skeleton width="31%" height={120} radius={theme.radii.md} />
          <Skeleton width="31%" height={120} radius={theme.radii.md} />
        </View>
        <SkeletonList rows={4} rowHeight={64} />
      </ScrollView>
    );
  }

  // State 2: Error
  if (error) {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        nestedScrollEnabled
        showsVerticalScrollIndicator
      >
        <ErrorState
          title="Unable to Load Vitals & Exams"
          message={error}
          onRetry={onRetry}
          retryLabel="Retry"
        />
      </ScrollView>
    );
  }

  // State 3/4: Active
  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        nestedScrollEnabled
        showsVerticalScrollIndicator
        testID="vitals-history-scroll-view"
      >
        {/* Domain Sub-Section Navigation */}
        <View style={styles.domainHeader}>
          <Tabs<VitalsHistorySection>
            variant="underline"
            size="md"
            value={effectiveSection}
            onChange={handleSectionChange}
            options={sectionOptions}
            accessibilityLabel="Vitals and clinical history domains"
          />
        </View>

        {effectiveSection === 'vitals' ? (
          <View style={styles.sectionBody}>
            {/* Vitals Toolbar */}
            <View style={styles.toolbarCard}>
              <View style={styles.toolbarRow}>
                <Tabs<VitalsPresentationView>
                  variant="segmented"
                  size="sm"
                  value={presentationView}
                  onChange={setPresentationView}
                  options={[
                    { value: 'overview', label: 'Overview', icon: 'grid' },
                    { value: 'trends', label: 'Trends', icon: 'chart' },
                    { value: 'flowsheet', label: 'Flowsheet', icon: 'table' },
                    { value: 'ranges', label: 'Ranges', icon: 'sliders' },
                    { value: 'timeline', label: 'Timeline', icon: 'clock' },
                  ]}
                />

                <View style={styles.actionsRow}>
                  {onPressRecordVitals ? (
                    <Button
                      title="Record Vitals"
                      variant="primary"
                      size="sm"
                      icon="plus"
                      onPress={onPressRecordVitals}
                    />
                  ) : null}
                  <Button
                    title={isBusy('print-vitals-pdf') ? 'Preparing...' : 'Print PDF'}
                    variant="secondary"
                    size="sm"
                    icon="printer"
                    testID="vitals-print-pdf-btn"
                    loading={isBusy('print-vitals-pdf')}
                    disabled={
                      isBusy('print-vitals-pdf') ||
                      !resolvedPatientId ||
                      sourceFilteredReadings.length === 0
                    }
                    onPress={() => handlePrintPdf('vitals_flowsheet')}
                  />
                  {normalizedExams.length > 0 ? (
                    <Button
                      title={isBusy('print-comprehensive-pdf') ? 'Preparing...' : 'Summary PDF'}
                      variant="ghost"
                      size="sm"
                      icon="fileOutput"
                      testID="vitals-summary-pdf-btn"
                      loading={isBusy('print-comprehensive-pdf')}
                      disabled={isBusy('print-comprehensive-pdf') || !resolvedPatientId}
                      onPress={() => handlePrintPdf('comprehensive_summary')}
                    />
                  ) : null}
                </View>
              </View>

            <View style={styles.filtersRow}>
              <View style={styles.filterGroup}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Range:
                </ThemedText>
                {TIME_RANGE_OPTIONS.map((opt) => (
                  <Chip
                    key={opt.value}
                    label={opt.label}
                    active={timeRange === opt.value}
                    size="xs"
                    onPress={() => setTimeRange(opt.value)}
                  />
                ))}
              </View>

              <View style={styles.filterGroup}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Sources:
                </ThemedText>
                <Chip
                  label="Triage & Clinic"
                  active={showTriageClinic}
                  size="xs"
                  icon={showTriageClinic ? 'check' : undefined}
                  onPress={() => setShowTriageClinic((v) => !v)}
                />
                <Chip
                  label="BP Logs"
                  active={showBpLogs}
                  size="xs"
                  icon={showBpLogs ? 'check' : undefined}
                  onPress={() => setShowBpLogs((v) => !v)}
                />
                <Chip
                  label="Procedures (Pre/Post)"
                  active={includePeriProcedural}
                  tone="warning"
                  size="xs"
                  icon={includePeriProcedural ? 'check' : undefined}
                  tooltip="Off by default in Trends/Ranges baseline averages; always shown badged in Flowsheet & Timeline"
                  onPress={() => setIncludePeriProcedural((v) => !v)}
                />
              </View>
            </View>
          </View>

          {allVitalsReadings.length === 0 ? (
            <EmptyState
              icon="heartPulse"
              title="No Vitals Recorded Yet"
              description="Triage vitals, standalone clinic vitals, BP monitoring logs, and peri-procedural measurements will appear here."
              actionTitle={onPressRecordVitals ? 'Record Vitals' : undefined}
              onAction={onPressRecordVitals}
            />
          ) : (
            <>
              {presentationView === 'overview' ? (
                <VitalsInsightsGrid
                  readings={sourceFilteredReadings}
                  allReadings={allVitalsReadings}
                  insights={vitalsInsights}
                  ageYears={resolvedAgeYears}
                  includePeriProcedural={includePeriProcedural}
                  onSelectMetricTrend={(metric) => {
                    setSelectedMetric(metric);
                    setPresentationView('trends');
                  }}
                  onSelectReading={setInspectedReading}
                />
              ) : null}

              {presentationView === 'trends' ? (
                <VitalsTrendChart
                  readings={sourceFilteredReadings}
                  selectedMetric={selectedMetric}
                  onSelectMetric={setSelectedMetric}
                  includePeriProcedural={includePeriProcedural}
                  ageYears={resolvedAgeYears}
                  onSelectReading={setInspectedReading}
                />
              ) : null}

              {presentationView === 'flowsheet' ? (
                <VitalsFlowsheetView
                  readings={sourceFilteredReadings}
                  ageYears={resolvedAgeYears}
                  onSelectReading={setInspectedReading}
                />
              ) : null}

              {presentationView === 'ranges' ? (
                <VitalsRangesCompareView
                  readings={sourceFilteredReadings}
                  includePeriProcedural={includePeriProcedural}
                  ageYears={resolvedAgeYears}
                  onSelectReading={setInspectedReading}
                />
              ) : null}

              {presentationView === 'timeline' ? (
                <VitalsTimelineView
                  readings={sourceFilteredReadings}
                  ageYears={resolvedAgeYears}
                  onSelectReading={setInspectedReading}
                />
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {effectiveSection === 'physical_exam' ? (
        <PhysicalExamHistoryView
          physicalExams={
            patientChart?.physicalExams ??
            (patientChart?.latestPhysicalExam ? [patientChart.latestPhysicalExam] : [])
          }
          consultations={consultations}
          profile={patientChart?.physicalExamProfile ?? null}
        />
      ) : null}

      {effectiveSection === 'ros' ? (
        <RosHistoryView consultations={consultations} />
      ) : null}

      {effectiveSection === 'labs_ncd' ? (
        <LabAndNcdTrendsView
          labOrders={patientChart?.labOrdersHistory ?? []}
          ncdAssessments={patientChart?.ncdAssessmentsHistory ?? []}
          latestNcdAssessment={patientChart?.latestNcdAssessment ?? null}
        />
      ) : null}

      {effectiveSection === 'specialty' ? (
        <SpecialtyHistoryView consultations={consultations} />
      ) : null}
      </ScrollView>

      <VitalReadingDetailDrawer
        visible={Boolean(inspectedReading)}
        reading={inspectedReading}
        ageYears={resolvedAgeYears}
        onClose={() => setInspectedReading(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
  },
  contentContainer: {
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.lg,
  },
  skeletonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  domainHeader: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing.md,
  },
  sectionBody: {
    gap: theme.spacing.md,
  },
  toolbarCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  filtersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.sm,
  },
  filterGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
