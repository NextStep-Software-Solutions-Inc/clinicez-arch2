import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Pressable,
  Platform,
  type LayoutChangeEvent,
} from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText, Badge, Icon, EmptyState, Button, StatCard, type BadgeVariant } from '../ui';
import { ensureChartMotionStyles } from './chartMotion';
import { collectOngoingMedications } from './ongoingMedications';
import { selectLatestMeasuredVitals, resolveVitalMetrics } from './vitalsSelector';
import PatientOtcDispensingCard from './PatientOtcDispensingCard';
import { stripMarkdownSingleLine } from '../../utils/markdown';
import type { VitalsHistorySection } from './types';

export const SUMMARY_VITALS_FOUR_COL_MIN_WIDTH = 348;
export const QUADRANT_FOUR_COL_MIN_WIDTH = 1076;
export const QUADRANT_TWO_COL_MIN_WIDTH = 560;

export interface SummaryVitalTile {
  key: 'bp' | 'hr' | 'temp' | 'spo2' | 'rr' | 'bmi' | 'weight' | 'height';
  label: string;
  value: string;
}

/**
 * Selects an even column count for the 8-vital summary grid (4x2 or 2x4)
 * so there is never an orphan wrapped tile at any card width.
 */
export function resolveSummaryVitalsColumns(containerWidth: number): 2 | 4 {
  return containerWidth >= SUMMARY_VITALS_FOUR_COL_MIN_WIDTH ? 4 : 2;
}

/**
 * Selects an even column count for the 4 summary quadrant cards (4x1, 2x2, or 1x4)
 * so all cards remain aligned and equal-height per row without an orphan 3+1 wrap.
 */
export function resolveQuadrantColumns(containerWidth: number): 1 | 2 | 4 {
  if (containerWidth >= QUADRANT_FOUR_COL_MIN_WIDTH) return 4;
  if (containerWidth >= QUADRANT_TWO_COL_MIN_WIDTH) return 2;
  return 1;
}

export function chunkIntoRows<T>(items: readonly T[], columns: number): T[][] {
  const size = Math.max(1, Math.floor(columns));
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

export function buildSummaryVitalTiles(latestVitals?: TriageVitals | null): SummaryVitalTile[] {
  const metrics = resolveVitalMetrics(latestVitals);
  return [
    {
      key: 'bp',
      label: 'BP (mmHg)',
      value:
        metrics.systolicBp != null &&
        metrics.diastolicBp != null &&
        metrics.systolicBp > 0 &&
        metrics.diastolicBp > 0
          ? `${metrics.systolicBp}/${metrics.diastolicBp}`
          : '—',
    },
    {
      key: 'hr',
      label: 'HR (bpm)',
      value: metrics.heartRateBpm != null ? String(metrics.heartRateBpm) : '—',
    },
    {
      key: 'temp',
      label: 'Temp (°C)',
      value: metrics.temperatureCelsius != null ? `${metrics.temperatureCelsius}°C` : '—',
    },
    {
      key: 'spo2',
      label: 'SpO2 (%)',
      value:
        metrics.oxygenSaturationPercent != null ? `${metrics.oxygenSaturationPercent}%` : '—',
    },
    {
      key: 'rr',
      label: 'RR (cpm)',
      value:
        metrics.respiratoryRateBreathsPerMin != null
          ? String(metrics.respiratoryRateBreathsPerMin)
          : '—',
    },
    {
      key: 'bmi',
      label: 'BMI (kg/m²)',
      value: metrics.bmi != null ? String(metrics.bmi) : '—',
    },
    {
      key: 'weight',
      label: 'Weight',
      value: metrics.weightKg != null ? `${metrics.weightKg} kg` : '—',
    },
    {
      key: 'height',
      label: 'Height',
      value: metrics.heightCm != null ? `${metrics.heightCm} cm` : '—',
    },
  ];
}

export function formatLabOrderStatusBadge(status?: string | null): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case 'Completed':
      return { label: 'Completed', variant: 'success' };
    case 'CompletedWithExternalReport':
      return { label: 'Completed (External)', variant: 'success' };
    case 'ResultsReceived':
      return { label: 'Results Received', variant: 'info' };
    case 'SpecimenCollected':
      return { label: 'Specimen Collected', variant: 'info' };
    case 'InTesting':
      return { label: 'In Testing', variant: 'info' };
    case 'SentToLab':
      return { label: 'Sent to Lab', variant: 'info' };
    case 'AwaitingCollection':
      return { label: 'Awaiting Collection', variant: 'warning' };
    case 'PendingPayment':
      return { label: 'Pending Payment', variant: 'warning' };
    case 'Cancelled':
      return { label: 'Cancelled', variant: 'neutral' };
    default: {
      const cleaned = (status || 'Ordered')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .trim();
      return { label: cleaned || 'Ordered', variant: 'info' };
    }
  }
}
import {
  ORGAN_SYSTEMS,
  type OrganSystemDef,
} from './OrganSystemsExamSection';
import { usePhilHealthCatalog } from '../../utils/usePhilHealthCatalog';
import { useClinic } from '../../context/ClinicContext';
import {
  clinicService,
  formatClinicDate,
  type ClinicPatient,
  type PatientChart,
  type PatientProblemRecord,
  type PatientAllergyRecord,
  type ConsultationRecord,
  type ClinicLabOrderRecord,
  type TriageVitals,
  type PhilHealthPatientProfile,
} from '../../services/clinicService';

export interface ExecutiveSummaryTabProps {
  patient?: ClinicPatient | null;
  chart?: PatientChart | null;
  patientChart?: PatientChart | null;
  profile?: PhilHealthPatientProfile | null;
  onNavigateTab: (tab: any) => void;
  onNavigateToVitalsSection?: (section: VitalsHistorySection) => void;
  onRefreshChart?: () => void;
  onOpenAddProblemModal?: () => void;
  onOpenAddAllergyModal?: () => void;
}

interface OrganSystemSummaryCardProps {
  system: OrganSystemDef;
  code?: string;
  remarks?: string;
  onPress?: () => void;
}

function OrganSystemSummaryCard({ system, code, remarks, onPress }: OrganSystemSummaryCardProps) {
  const { items } = usePhilHealthCatalog(system.library);
  const selectedItem = items.find((i) => i.code === code);
  const isNormal = code ? code === system.defaultNormalCode : true;
  const rawLabel = selectedItem?.description || (isNormal ? 'Essentially normal' : `Code: ${code}`);
  const displayLabel = /^essentially\s+normal$/i.test(rawLabel.trim())
    ? 'Essentially normal'
    : rawLabel;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${system.label}: ${displayLabel}`}
      {...(Platform.OS === 'web'
        ? ({ dataSet: { chartOrganCard: 'true' } } as Record<string, unknown>)
        : null)}
      style={({ hovered }: any) => [
        styles.organSummaryCard,
        !isNormal && styles.organSummaryCard_abnormal,
        hovered && styles.organSummaryCardHovered,
      ]}
    >
      <View style={styles.organSummaryCardTop}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary} numberOfLines={1}>
          {system.label}
        </ThemedText>
        <Badge
          label={isNormal ? 'Normal' : 'Abnormal'}
          variant={isNormal ? 'routine' : 'warning'}
          size="sm"
        />
      </View>
      <ThemedText
        variant="bodyBold"
        color={isNormal ? theme.colors.text : theme.colors.warningText}
        numberOfLines={1}
        style={{ marginTop: 2 }}
      >
        {displayLabel}
      </ThemedText>
      {remarks ? (
        <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1} style={{ marginTop: 2 }}>
          {stripMarkdownSingleLine(remarks)}
        </ThemedText>
      ) : null}
    </Pressable>
  );
}

export default function ExecutiveSummaryTab({
  patient,
  chart: chartProp,
  patientChart,
  profile: profileProp,
  onNavigateTab,
  onNavigateToVitalsSection,
  onRefreshChart,
  onOpenAddProblemModal,
  onOpenAddAllergyModal,
}: ExecutiveSummaryTabProps) {
  const { dateFormat, timeZoneId } = useClinic();
  const chart = chartProp || patientChart;
  const historicalExamCount = chart?.physicalExams?.length ?? 0;

  const navigateToVitalsSection = (section: VitalsHistorySection) => {
    if (onNavigateToVitalsSection) {
      onNavigateToVitalsSection(section);
    } else {
      onNavigateTab('vitals');
    }
  };

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  // PhilHealth Patient Profile & Organ Systems Examination findings
  const [organProfile, setOrganProfile] = useState<PhilHealthPatientProfile | null>(profileProp || null);

  useEffect(() => {
    if (profileProp) {
      setOrganProfile(profileProp);
      return;
    }
    const pid = patient?.id || chart?.patientId;
    if (!pid) return;

    let isMounted = true;
    clinicService
      .getPhilHealthPatientProfile(pid)
      .then(([data]) => {
        if (isMounted && data) {
          setOrganProfile(data);
        }
      })
      .catch(() => {
        // Fallback gracefully without breaking view
      });

    return () => {
      isMounted = false;
    };
  }, [patient?.id, chart?.patientId, profileProp]);

  const abnormalOrganCount = useMemo(() => {
    if (!organProfile) return 0;
    return ORGAN_SYSTEMS.filter((sys) => {
      const val = organProfile[sys.key as keyof PhilHealthPatientProfile] as string | undefined;
      return val && val !== sys.defaultNormalCode;
    }).length;
  }, [organProfile]);

  const activeProblems: PatientProblemRecord[] = useMemo(() => {
    if (chart?.problems && chart.problems.length > 0) {
      return chart.problems.filter((p) => p.status === 'Active');
    }
    if (patient?.chronicConditions) {
      return patient.chronicConditions.split(',').map((c, i) => ({
        id: `c-${i}`,
        clinicId: '',
        patientId: patient.id,
        icd10Code: 'CHRONIC',
        problemTitle: c.trim(),
        status: 'Active' as const,
        severity: 'Moderate' as const,
        isChronicNcd: true,
        recordedByDoctorId: '',
        recordedByDoctorName: '',
        createdAt: '',
      }));
    }
    return [];
  }, [chart?.problems, patient?.chronicConditions, patient?.id]);

  const allergies: PatientAllergyRecord[] = useMemo(() => {
    if (chart?.allergies && chart.allergies.length > 0) {
      return chart.allergies;
    }
    if (patient?.allergies) {
      return [
        {
          id: 'alg-legacy',
          clinicId: '',
          patientId: patient.id,
          category: 'Other' as const,
          allergen: patient.allergies,
          severity: /anaphylax|severe|penicillin/i.test(patient.allergies) ? ('LifeThreatening' as const) : ('Moderate' as const),
          isAnaphylactic: /anaphylax|severe|penicillin/i.test(patient.allergies),
          status: 'Active' as const,
          createdAt: '',
        },
      ];
    }
    return [];
  }, [chart?.allergies, patient?.allergies, patient?.id]);

  const hasAnaphylaxis = useMemo(() => {
    return allergies.some((a) => a.isAnaphylactic || a.severity === 'LifeThreatening');
  }, [allergies]);

  // Active medications reconciled across recent consultations, home/patient-reported meds, and shared external Rx
  const activePrescriptions = useMemo(() => collectOngoingMedications(chart), [chart]);

  // Latest vitals and recent labs
  const latestVitals: TriageVitals | null = selectLatestMeasuredVitals(chart?.vitalsHistory);
  const [gridWidth, setGridWidth] = useState(0);
  const [vitalsGridWidth, setVitalsGridWidth] = useState(0);

  const handleGridLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured > 0) {
      setGridWidth((prev) => (prev === measured ? prev : measured));
    }
  }, []);

  const handleVitalsGridLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured > 0) {
      setVitalsGridWidth((prev) => (prev === measured ? prev : measured));
    }
  }, []);

  const vitalTiles = useMemo(
    () => (latestVitals ? buildSummaryVitalTiles(latestVitals) : []),
    [latestVitals]
  );
  const vitalColumns = resolveSummaryVitalsColumns(vitalsGridWidth);
  const vitalRows = useMemo(
    () => chunkIntoRows(vitalTiles, vitalColumns),
    [vitalTiles, vitalColumns]
  );

  const recentLabs: ClinicLabOrderRecord[] = useMemo(() => {
    return (chart?.labOrdersHistory || []).slice(0, 3);
  }, [chart?.labOrdersHistory]);

  const hasCriticalPanicAlert = useMemo(() => {
    return (chart?.labOrdersHistory || []).some(
      (order: any) => order.hasCriticalPanicAlert && !order.isPanicAcknowledged
    );
  }, [chart?.labOrdersHistory]);

  const isRowChunkedGrid = gridWidth > 0;
  const quadrantCardLayoutStyle = isRowChunkedGrid ? styles.quadrantCardInRow : undefined;

  const quadrantCards: React.ReactElement[] = [
    /* QUADRANT 1: ACTIVE PROBLEMS & CHRONIC NCDs */
    <View key="problems" style={[styles.quadrantCard, quadrantCardLayoutStyle]}>
      <View style={styles.quadrantHeader}>
        <View style={styles.headerTitleGroup}>
          <Icon name="clipboard" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
          <ThemedText variant="h3" color={theme.colors.text}>Active Problems</ThemedText>
          <Badge label={String(activeProblems.length)} variant="routine" size="sm" />
        </View>
        {onOpenAddProblemModal ? (
          <Button
            variant="secondary"
            size="xs"
            icon="plus"
            title="Add"
            onPress={onOpenAddProblemModal}
          />
        ) : null}
      </View>

      <View style={styles.quadrantBody}>
        {activeProblems.length > 0 ? (
          activeProblems.map((prob) => (
            <View key={prob.id} style={styles.problemItem}>
              <View style={styles.problemItemTop}>
                {prob.isChronicNcd ? (
                  <Badge label="Chronic NCD" variant="info" size="sm" />
                ) : null}
                {prob.severity ? (
                  <Badge
                    label={prob.severity}
                    variant={
                      prob.severity === 'Severe'
                        ? 'emergency'
                        : prob.severity === 'Moderate'
                        ? 'warning'
                        : 'success'
                    }
                    size="sm"
                  />
                ) : null}
                {!prob.isChronicNcd && !prob.severity ? (
                  <Badge label="Active" variant="routine" size="sm" />
                ) : null}
              </View>
              <ThemedText variant="bodyBold" color={theme.colors.text} style={{ marginTop: 4 }}>
                {prob.problemTitle}
              </ThemedText>
              {prob.onsetDate ? (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Onset: {formatClinicDate(prob.onsetDate, { dateFormat, timeZoneId, fallback: prob.onsetDate })}
                </ThemedText>
              ) : null}
            </View>
          ))
        ) : (
          <EmptyState
            icon="clipboard"
            title="No active problems recorded"
            description="Patient has zero documented active problems or NCDs."
          />
        )}
      </View>
    </View>,

    /* QUADRANT 2: VERIFIED ALLERGIES & ANAPHYLAXIS */
    <View
      key="allergies"
      style={[
        styles.quadrantCard,
        quadrantCardLayoutStyle,
        hasAnaphylaxis && styles.quadrantCard_emergency,
      ]}
    >
      <View style={styles.quadrantHeader}>
        <View style={styles.headerTitleGroup}>
          <Icon
            name="shieldAlert"
            size={theme.sizes.iconSm}
            color={hasAnaphylaxis ? theme.colors.emergencyText : theme.colors.warningText}
          />
          <ThemedText variant="h3" color={hasAnaphylaxis ? theme.colors.emergencyText : theme.colors.text}>
            Verified Allergies
          </ThemedText>
          <Badge
            label={String(allergies.length)}
            variant={hasAnaphylaxis ? 'emergency' : allergies.length > 0 ? 'warning' : 'neutral'}
            size="sm"
          />
        </View>
        {onOpenAddAllergyModal ? (
          <Button
            variant="secondary"
            size="xs"
            icon="plus"
            title="Add"
            onPress={onOpenAddAllergyModal}
          />
        ) : null}
      </View>

      {hasAnaphylaxis ? (
        <View style={styles.anaphylaxisWarningBanner}>
          <Icon name="emergency" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
          <ThemedText variant="smallBold" color={theme.colors.emergencyText} style={{ flex: 1 }}>
            CRITICAL SAFETY WARNING: Patient has confirmed life-threatening / anaphylactic allergies!
          </ThemedText>
        </View>
      ) : null}

      <View style={styles.quadrantBody}>
        {allergies.length > 0 ? (
          allergies.map((alg) => (
            <View key={alg.id} style={[styles.allergyItem, alg.isAnaphylactic && styles.allergyItem_emergency]}>
              <View style={styles.allergyItemTop}>
                <Badge label={alg.category} variant="neutral" size="sm" />
                <Badge
                  label={alg.severity}
                  variant={
                    alg.severity === 'LifeThreatening' || alg.isAnaphylactic
                      ? 'emergency'
                      : alg.severity === 'Severe'
                      ? 'urgent'
                      : 'warning'
                  }
                  size="sm"
                />
              </View>
              <ThemedText
                variant="bodyBold"
                color={alg.isAnaphylactic ? theme.colors.emergencyText : theme.colors.text}
                style={{ marginTop: 4 }}
              >
                {alg.allergen}
              </ThemedText>
              {alg.reactionManifestation ? (
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  Reaction: {alg.reactionManifestation}
                </ThemedText>
              ) : null}
            </View>
          ))
        ) : (
          <EmptyState
            icon="shieldCheck"
            title="No known allergies recorded"
            description="Zero documented drug, food, or environmental allergies."
          />
        )}
      </View>
    </View>,

    /* QUADRANT 3: ONGOING MEDICATIONS & REGIMENS */
    <View key="medications" style={[styles.quadrantCard, quadrantCardLayoutStyle]}>
      <View style={styles.quadrantHeader}>
        <View style={styles.headerTitleGroup}>
          <Icon name="pill" size={theme.sizes.iconSm} color={theme.colors.routineText} />
          <ThemedText variant="h3" color={theme.colors.text}>Ongoing Medications</ThemedText>
          <Badge label={String(activePrescriptions.length)} variant="routine" size="sm" />
        </View>
        <Button
          variant="ghost"
          size="xs"
          title="View E-Rx"
          rightIcon="arrowRight"
          onPress={() => onNavigateTab('encounters')}
        />
      </View>

      <View style={styles.quadrantBody}>
        {activePrescriptions.length > 0 ? (
          activePrescriptions.slice(0, 5).map((rx) => (
            <View key={rx.id} style={styles.medItem}>
              <View style={styles.medItemTop}>
                <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1} style={{ flex: 1 }}>
                  {rx.genericName}
                </ThemedText>
                {rx.dosage ? (
                  <Badge label={rx.dosage} variant="routine" size="sm" />
                ) : null}
                {rx.sourceLabel ? (
                  <Badge label={rx.sourceLabel} variant="info" size="sm" />
                ) : null}
              </View>
              {rx.sig ? (
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  Sig: {rx.sig}
                </ThemedText>
              ) : null}
              {rx.doctorName ? (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Prescribed by {rx.doctorName}
                </ThemedText>
              ) : null}
            </View>
          ))
        ) : (
          <EmptyState
            icon="pill"
            title="No active medications"
            description="No active prescriptions or patient-reported home medications found."
          />
        )}
      </View>
    </View>,

    /* QUADRANT 4: LONGITUDINAL VITALS & LAB TIMELINE */
    <View key="vitals-labs" style={[styles.quadrantCard, quadrantCardLayoutStyle]}>
      <View style={styles.quadrantHeader}>
        <View style={styles.headerTitleGroup}>
          <Icon name="heartPulse" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
          <ThemedText variant="h3" color={theme.colors.text}>Vitals & Lab Status</ThemedText>
        </View>
        <View style={styles.headerActionsGroup}>
          <Button
            variant="ghost"
            size="xs"
            title="Full Vitals"
            rightIcon="arrowRight"
            accessibilityLabel="View full vitals history and trends"
            onPress={() => navigateToVitalsSection('vitals')}
          />
          <Button
            variant="ghost"
            size="xs"
            title="Full Labs"
            rightIcon="arrowRight"
            onPress={() => onNavigateTab('diagnostics')}
          />
        </View>
      </View>

      {hasCriticalPanicAlert ? (
        <View style={styles.panicWarningBanner}>
          <Icon name="emergency" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
          <ThemedText variant="smallBold" color={theme.colors.emergencyText} style={{ flex: 1 }}>
            CRITICAL LAB PANIC: Critical value reported requiring verbal readback!
          </ThemedText>
        </View>
      ) : null}

      <View style={styles.quadrantBody}>
        {latestVitals ? (
          <Pressable
            onPress={() => navigateToVitalsSection('vitals')}
            accessibilityRole="button"
            accessibilityLabel="Open full vitals history"
            onLayout={handleVitalsGridLayout}
            testID="summary-vitals-mini-grid"
            style={({ pressed, hovered }: any) => [
              styles.vitalsMiniGrid,
              hovered && styles.vitalsMiniGridHovered,
              pressed && styles.vitalsMiniGridPressed,
            ]}
          >
            {vitalRows.map((row, rowIndex) => (
              <View key={`vitals-row-${rowIndex}`} style={styles.vitalsMiniRow}>
                {row.map((metric) => (
                  <View key={metric.key} style={styles.vitalMiniItem}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
                      {metric.label}
                    </ThemedText>
                    <ThemedText variant="bodyBold" color={theme.colors.text} truncate>
                      {metric.value}
                    </ThemedText>
                  </View>
                ))}
              </View>
            ))}
          </Pressable>
        ) : (
          <ThemedText variant="caption" color={theme.colors.textMuted} style={{ fontStyle: 'italic', marginBottom: 8 }}>
            No vitals recorded for today.
          </ThemedText>
        )}

        <ThemedText variant="smallBold" color={theme.colors.textSecondary} style={{ marginTop: 8, marginBottom: 4 }}>
          Recent Diagnostic Lab Orders
        </ThemedText>
        {recentLabs.length > 0 ? (
          recentLabs.map((lab) => {
            const statusBadge = formatLabOrderStatusBadge(lab.status);
            return (
              <View key={lab.id} style={styles.labMiniItem}>
                <View style={styles.labMiniLeft}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {lab.orderNumber}
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.textMuted}>
                    {(lab.items || []).map((i) => i.testName).join(', ') || 'Diagnostic tests'}
                  </ThemedText>
                </View>
                <Badge label={statusBadge.label} variant={statusBadge.variant} size="sm" />
              </View>
            );
          })
        ) : (
          <ThemedText variant="small" color={theme.colors.textMuted} style={{ fontStyle: 'italic' }}>
            No recent laboratory orders.
          </ThemedText>
        )}
      </View>
    </View>,
  ];

  const quadrantRows = isRowChunkedGrid
    ? chunkIntoRows(quadrantCards, resolveQuadrantColumns(gridWidth))
    : [];

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* ========================================================================= */}
      {/* QUICK STATS METRIC BAR (CANONICAL ANIMATED STATCARD PRIMITIVES)           */}
      {/* ========================================================================= */}
      <View style={styles.statsBar}>
        <StatCard
          label="Total Visits"
          value={chart?.totalVisits ?? 0}
          icon="calendarCheck"
          valueColor={theme.colors.primaryDark}
          compact
          style={styles.statCardItem}
        />
        <StatCard
          label="Active Problems"
          value={activeProblems.length}
          icon="clipboard"
          valueColor={activeProblems.length > 0 ? theme.colors.text : theme.colors.textMuted}
          compact
          style={styles.statCardItem}
        />
        <StatCard
          label="Allergies"
          value={allergies.length}
          icon="shieldAlert"
          valueColor={
            hasAnaphylaxis
              ? theme.colors.emergencyText
              : allergies.length > 0
              ? theme.colors.text
              : theme.colors.textMuted
          }
          compact
          style={[styles.statCardItem, hasAnaphylaxis && styles.statCardEmergency]}
        />
        <StatCard
          label="Active Regimens"
          value={activePrescriptions.length}
          icon="pill"
          valueColor={activePrescriptions.length > 0 ? theme.colors.routineText : theme.colors.textMuted}
          compact
          style={styles.statCardItem}
        />
      </View>

      {/* ========================================================================= */}
      {/* NURSE OTC & SUPPLY DISPENSING (ONLY SHOWN WHEN PATIENT HAS OTC LOGS)      */}
      {/* ========================================================================= */}
      <PatientOtcDispensingCard
        vitalsHistory={chart?.vitalsHistory}
        onRefreshChart={onRefreshChart}
      />

      {/* ========================================================================= */}
      {/* 4-QUADRANT GRID                                                           */}
      {/* ========================================================================= */}
      <View style={styles.gridWrapper} onLayout={handleGridLayout}>
        {isRowChunkedGrid ? (
          <View style={styles.quadrantGridRows}>
            {quadrantRows.map((row, rowIndex) => (
              <View key={`quadrant-row-${rowIndex}`} style={styles.quadrantRow}>
                {row}
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.grid}>{quadrantCards}</View>
        )}
      </View>

      {/* ========================================================================= */}
      {/* ORGAN SYSTEMS EXAMINATION (PHILHEALTH PHYSICAL EXAM)                       */}
      {/* ========================================================================= */}
      <View style={styles.organExamSectionCard}>
        <View style={styles.quadrantHeader}>
          <View style={styles.headerTitleGroup}>
            <Icon name="stethoscope" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
            <ThemedText variant="h3" color={theme.colors.text}>
              Organ Systems Examination
            </ThemedText>
            <Badge
              label={
                abnormalOrganCount > 0
                  ? `${abnormalOrganCount} Abnormal Finding${abnormalOrganCount > 1 ? 's' : ''}`
                  : 'All Essentially Normal'
              }
              variant={abnormalOrganCount > 0 ? 'warning' : 'routine'}
              size="sm"
            />
          </View>
          <View style={styles.headerActionsGroup}>
            <View style={styles.examHistoryActionWrap}>
              <Button
                variant="ghost"
                size="xs"
                title="Exam History"
                rightIcon="arrowRight"
                accessibilityLabel="View physical examination history"
                onPress={() => navigateToVitalsSection('physical_exam')}
              />
              {historicalExamCount > 0 ? (
                <Badge label={String(historicalExamCount)} variant="neutral" size="xs" />
              ) : null}
            </View>
            <Button
              variant="ghost"
              size="xs"
              title="Review & Edit"
              rightIcon="arrowRight"
              accessibilityLabel="Review and edit organ systems examination in health profiles"
              onPress={() => onNavigateTab('profiles')}
            />
          </View>
        </View>

        <ThemedText variant="small" color={theme.colors.textSecondary} style={{ marginBottom: theme.spacing.sm }}>
          PhilHealth statutory physical examination findings across 8 organ systems. Scroll horizontally to inspect each system.
        </ThemedText>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.organScroll}
          contentContainerStyle={styles.organScrollContent}
        >
          {ORGAN_SYSTEMS.map((sys) => {
            const code =
              (organProfile?.[sys.key as keyof PhilHealthPatientProfile] as string) ||
              sys.defaultNormalCode;
            const remarks = organProfile?.[sys.remarksKey as keyof PhilHealthPatientProfile] as
              | string
              | undefined;
            return (
              <OrganSystemSummaryCard
                key={sys.key}
                system={sys}
                code={code}
                remarks={remarks}
                onPress={() => onNavigateTab('profiles')}
              />
            );
          })}
        </ScrollView>
      </View>

      {chart?.sharedRecords && chart.sharedRecords.length > 0 ? (
        <View style={styles.organExamSectionCard}>
          <View style={styles.quadrantHeader}>
            <View style={styles.headerTitleGroup}>
              <Icon name="shield" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
              <ThemedText variant="h3" color={theme.colors.text}>
                Shared via Patient Health Pass
              </ThemedText>
              <Badge label={`${chart.sharedRecords.length}`} variant="info" size="sm" />
            </View>
          </View>
          <ThemedText variant="small" color={theme.colors.textSecondary} style={{ marginBottom: theme.spacing.sm }}>
            Additional health record sections explicitly shared by the patient during check-in.
          </ThemedText>
          <View style={{ gap: theme.spacing.xs }}>
            {chart.sharedRecords.map((item, idx) => (
              <View key={`${item.kind}-${idx}-${item.name}`} style={styles.sharedRecordRow}>
                <View style={styles.sharedRecordTop}>
                  <View style={styles.sharedRecordTitleRow}>
                    <Badge label={item.categoryLabel} variant="neutral" size="xs" />
                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                      {item.name}
                    </ThemedText>
                  </View>
                  {item.recordedAtUtc ? (
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {formatClinicDate(item.recordedAtUtc)}
                    </ThemedText>
                  ) : null}
                </View>
                {item.detail ? (
                  <ThemedText variant="small" color={theme.colors.textSecondary}>
                    {item.detail}
                  </ThemedText>
                ) : null}
                {item.notes ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {item.notes}
                  </ThemedText>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: theme.spacing.lg,
  },
  statsBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  statCardItem: {
    flex: 1,
    minWidth: 140,
  },
  statCardEmergency: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
  },
  gridWrapper: {
    width: '100%',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  quadrantGridRows: {
    width: '100%',
    gap: theme.spacing.md,
  },
  quadrantRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing.md,
    width: '100%',
  },
  quadrantCard: {
    flex: 1,
    minWidth: 260,
    maxWidth: '100%',
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    ...theme.shadows.sm,
  },
  quadrantCardInRow: {
    minWidth: 0,
  },
  quadrantCard_emergency: {
    borderColor: theme.colors.emergencyBorder,
  },
  quadrantHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
    paddingBottom: theme.spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.borderLight,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
    gap: theme.spacing.xs,
  },
  headerActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  examHistoryActionWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  vitalsMiniGridHovered: {
    opacity: 0.9,
  },
  vitalsMiniGridPressed: {
    opacity: 0.8,
  },
  anaphylaxisWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
  },
  panicWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
  },
  quadrantBody: {
    gap: theme.spacing.xs,
  },
  problemItem: {
    padding: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
  },
  problemItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  allergyItem: {
    padding: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
  },
  allergyItem_emergency: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
  },
  allergyItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  medItem: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  medItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  vitalsMiniGrid: {
    width: '100%',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  vitalsMiniRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing.xs,
    width: '100%',
  },
  vitalMiniItem: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    paddingVertical: theme.spacing.xs + 2,
    paddingHorizontal: theme.spacing.xs + 2,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  labMiniItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingVertical: 6,
    paddingHorizontal: 8,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    marginTop: 2,
  },
  labMiniLeft: {
    flex: 1,
    minWidth: 160,
    maxWidth: '100%',
  },
  organExamSectionCard: {
    marginTop: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    ...theme.shadows.sm,
  },
  organScroll: {
    marginHorizontal: -theme.spacing.xs,
  },
  organScrollContent: {
    paddingHorizontal: theme.spacing.xs,
    gap: theme.spacing.sm,
  },
  organSummaryCard: {
    minWidth: 175,
    maxWidth: 220,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    gap: 2,
  },
  organSummaryCard_abnormal: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  organSummaryCardHovered: {
    borderColor: theme.colors.primaryBorder,
    ...theme.shadows.sm,
  },
  organSummaryCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    marginBottom: 2,
  },
  sharedRecordRow: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: 2,
  },
  sharedRecordTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  sharedRecordTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
