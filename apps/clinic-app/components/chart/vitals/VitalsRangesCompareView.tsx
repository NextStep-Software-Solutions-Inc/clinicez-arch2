import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Rect } from 'react-native-svg';
import {
  compareVitalReadings,
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateBmi,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluateRespiratoryRate,
  evaluateTemperature,
  getMetricReferenceZones,
  getTrendEligibleReadings,
  type NormalizedVitalReading,
  type VitalEvaluationResult,
  type VitalTrendMetricKey,
  type VitalUrgencyLevel,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { useResolvedThemeColors } from '../../../hooks/useResolvedThemeColors';
import { formatClinicDateTime } from '../../../services/clinicService';
import { Badge, EmptyState, Select, ThemedText, type BadgeVariant } from '../../ui';

export interface VitalsRangesCompareViewProps {
  readings: ReadonlyArray<NormalizedVitalReading>;
  includePeriProcedural: boolean;
  ageYears?: number;
  onSelectReading?: (reading: NormalizedVitalReading) => void;
}

function urgencyToBadgeVariant(level?: VitalUrgencyLevel): BadgeVariant {
  switch (level) {
    case 'emergency':
      return 'emergency';
    case 'urgent':
      return 'urgent';
    case 'warning':
      return 'warning';
    default:
      return 'routine';
  }
}

interface ComplianceMetricSpec {
  metric: VitalTrendMetricKey;
  label: string;
  unit: string;
  decimals: number;
  getValue: (r: NormalizedVitalReading) => number | undefined;
  evaluate: (r: NormalizedVitalReading) => VitalEvaluationResult | null;
}

interface WhiskerBarProps {
  min: number;
  mean: number;
  max: number;
  targetMin: number;
  targetMax: number;
  unit: string;
  decimals: number;
}

function WhiskerStrip({
  min,
  mean,
  max,
  targetMin,
  targetMax,
  unit,
  decimals,
}: WhiskerBarProps) {
  const resolved = useResolvedThemeColors();
  const width = 220;
  const height = 28;
  const padX = 10;

  const domainMin = Math.min(min, targetMin);
  const domainMax = Math.max(max, targetMax);
  const span = Math.max(1, domainMax - domainMin);
  const toX = (val: number) => padX + ((val - domainMin) / span) * (width - padX * 2);

  const tStart = toX(targetMin);
  const tEnd = toX(targetMax);
  const xMin = toX(min);
  const xMean = toX(mean);
  const xMax = toX(max);

  const fmt = (v: number) => (decimals > 0 ? v.toFixed(decimals) : String(Math.round(v)));

  return (
    <View style={styles.whiskerBox}>
      <Svg width={width} height={height}>
        <Line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          stroke={resolved.borderDark}
          strokeWidth={2}
        />
        <Rect
          x={tStart}
          y={6}
          width={Math.max(4, tEnd - tStart)}
          height={16}
          rx={3}
          fill={resolved.routineBg}
          stroke={resolved.routineBorder}
          strokeWidth={1}
        />
        <Line
          x1={xMin}
          y1={height / 2}
          x2={xMax}
          y2={height / 2}
          stroke={resolved.primary}
          strokeWidth={3}
        />
        <Circle cx={xMin} cy={height / 2} r={3.5} fill={resolved.surface} stroke={resolved.primary} strokeWidth={1.5} />
        <Circle cx={xMax} cy={height / 2} r={3.5} fill={resolved.surface} stroke={resolved.primary} strokeWidth={1.5} />
        <Circle cx={xMean} cy={height / 2} r={4.5} fill={resolved.primaryDark} />
      </Svg>
      <ThemedText variant="caption" color={theme.colors.textMuted}>
        Min {fmt(min)} • Avg {fmt(mean)} • Max {fmt(max)} {unit} (Target {fmt(targetMin)}–{fmt(targetMax)})
      </ThemedText>
    </View>
  );
}

export default function VitalsRangesCompareView({
  readings,
  includePeriProcedural,
  ageYears,
}: VitalsRangesCompareViewProps) {
  const isPediatric = ageYears !== undefined && ageYears < 18;

  const eligibleReadings = useMemo(
    () =>
      getTrendEligibleReadings(readings, { includePeriProcedural }).sort(
        (a, b) => b.timestampMs - a.timestampMs
      ),
    [readings, includePeriProcedural]
  );

  // Reading selector pool for side-by-side comparison (ordered newest-first)
  const sortedAll = useMemo(
    () => [...readings].sort((a, b) => b.timestampMs - a.timestampMs),
    [readings]
  );

  const [baselineId, setBaselineId] = useState<string>('');
  const [targetId, setTargetId] = useState<string>('');

  useEffect(() => {
    if (sortedAll.length === 0) {
      setBaselineId('');
      setTargetId('');
      return;
    }
    const defaultTarget = sortedAll[0].id;
    const defaultBaseline = sortedAll[sortedAll.length - 1].id;
    setTargetId((prev) =>
      prev && sortedAll.some((r) => r.id === prev) ? prev : defaultTarget
    );
    setBaselineId((prev) =>
      prev && sortedAll.some((r) => r.id === prev) ? prev : defaultBaseline
    );
  }, [sortedAll]);

  const complianceSpecs: ComplianceMetricSpec[] = useMemo(
    () => [
      {
        metric: 'systolicBp',
        label: 'Systolic BP',
        unit: 'mmHg',
        decimals: 0,
        getValue: (r) => r.systolicBp,
        evaluate: (r) =>
          r.systolicBp != null && r.diastolicBp != null
            ? evaluateBloodPressure(r.systolicBp, r.diastolicBp)
            : null,
      },
      {
        metric: 'heartRateBpm',
        label: 'Heart Rate',
        unit: 'bpm',
        decimals: 0,
        getValue: (r) => r.heartRateBpm,
        evaluate: (r) => (r.heartRateBpm != null ? evaluateHeartRate(r.heartRateBpm) : null),
      },
      {
        metric: 'respiratoryRate',
        label: 'Respiratory Rate',
        unit: 'cpm',
        decimals: 0,
        getValue: (r) => r.respiratoryRateBreathsPerMin,
        evaluate: (r) =>
          r.respiratoryRateBreathsPerMin != null
            ? evaluateRespiratoryRate(r.respiratoryRateBreathsPerMin, ageYears)
            : null,
      },
      {
        metric: 'temperatureCelsius',
        label: 'Temperature',
        unit: '°C',
        decimals: 1,
        getValue: (r) => r.temperatureCelsius,
        evaluate: (r) =>
          r.temperatureCelsius != null ? evaluateTemperature(r.temperatureCelsius) : null,
      },
      {
        metric: 'oxygenSaturationPercent',
        label: 'SpO2',
        unit: '%',
        decimals: 0,
        getValue: (r) => r.oxygenSaturationPercent,
        evaluate: (r) =>
          r.oxygenSaturationPercent != null
            ? evaluateOxygenSat(r.oxygenSaturationPercent)
            : null,
      },
      {
        metric: 'bloodGlucoseMgDl',
        label: 'Blood Glucose',
        unit: 'mg/dL',
        decimals: 0,
        getValue: (r) => r.bloodGlucoseMgDl,
        evaluate: (r) =>
          r.bloodGlucoseMgDl != null
            ? evaluateBloodGlucose(r.bloodGlucoseMgDl, r.bloodGlucoseContext ?? 'random')
            : null,
      },
      {
        metric: 'bmi',
        label: 'BMI',
        unit: 'kg/m²',
        decimals: 1,
        getValue: (r) => r.bmi,
        evaluate: (r) => (r.bmi != null ? evaluateBmi(r.bmi, { isPediatric }) : null),
      },
    ],
    [ageYears, isPediatric]
  );

  const complianceRows = useMemo(() => {
    return complianceSpecs
      .map((spec) => {
        const values: number[] = [];
        const counts = { routine: 0, warning: 0, urgent: 0, emergency: 0 };
        for (const r of eligibleReadings) {
          const val = spec.getValue(r);
          const ev = spec.evaluate(r);
          if (val === undefined || !ev) continue;
          values.push(val);
          counts[ev.level] += 1;
        }
        if (values.length === 0) return null;
        const total = values.length;
        const min = Math.min(...values);
        const max = Math.max(...values);
        const mean =
          Math.round((values.reduce((acc, v) => acc + v, 0) / total) * 10) / 10;
        const zones = getMetricReferenceZones(spec.metric, {
          ageYears,
          glucoseContext: 'random',
        });
        const normalZone = zones.find((z) => z.level === 'routine');

        return {
          spec,
          total,
          counts,
          pct: {
            routine: Math.round((counts.routine / total) * 100),
            warning: Math.round((counts.warning / total) * 100),
            urgent: Math.round((counts.urgent / total) * 100),
            emergency: Math.round((counts.emergency / total) * 100),
          },
          min,
          mean,
          max,
          targetMin: normalZone?.min ?? min,
          targetMax: normalZone?.max ?? max,
        };
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
  }, [complianceSpecs, eligibleReadings, ageYears]);

  const readingOptions = useMemo(
    () =>
      sortedAll.map((r) => ({
        value: r.id,
        label: `${formatClinicDateTime(r.recordedAt)} (${r.sourceLabel})`,
        description:
          r.systolicBp != null && r.diastolicBp != null
            ? `BP ${r.systolicBp}/${r.diastolicBp} • HR ${r.heartRateBpm ?? '—'}`
            : r.chiefComplaint || r.recordedBy || undefined,
      })),
    [sortedAll]
  );

  const baselineReading = sortedAll.find((r) => r.id === baselineId) ?? null;
  const targetReading = sortedAll.find((r) => r.id === targetId) ?? null;

  const comparisonRows = useMemo(
    () =>
      compareVitalReadings(baselineReading, targetReading, {
        ageYears,
        isPediatric,
      }),
    [baselineReading, targetReading, ageYears, isPediatric]
  );

  if (readings.length === 0) {
    return (
      <EmptyState
        icon="sliders"
        title="No Readings for Range Comparison"
        description="Record vital signs to evaluate target-range compliance and reading deltas."
      />
    );
  }

  return (
    <View style={styles.container}>
      {/* Target-Range Compliance & Whisker Strips */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <ThemedText variant="h3" color={theme.colors.text}>
            Target-Range Compliance &amp; Distribution
          </ThemedText>
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            {includePeriProcedural
              ? 'Includes peri-procedural readings'
              : 'Resting baseline readings only (peri-procedural excluded)'}
          </ThemedText>
        </View>

        {complianceRows.length === 0 ? (
          <ThemedText variant="small" color={theme.colors.textMuted}>
            No baseline readings available under the current source filters.
          </ThemedText>
        ) : (
          <View style={styles.complianceList}>
            {complianceRows.map((row) => (
              <View key={row.spec.metric} style={styles.complianceRow}>
                <View style={styles.complianceLeft}>
                  <View style={styles.complianceLabelLine}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {row.spec.label}
                    </ThemedText>
                    <Badge label={`${row.pct.routine}% Normal (${row.counts.routine}/${row.total})`} variant="routine" size="xs" />
                  </View>

                  {/* Stacked Horizontal Compliance Bar */}
                  <View style={styles.stackedTrack}>
                    {row.counts.routine > 0 ? (
                      <View style={[styles.barRoutine, { flex: row.counts.routine }]} />
                    ) : null}
                    {row.counts.warning > 0 ? (
                      <View style={[styles.barWarning, { flex: row.counts.warning }]} />
                    ) : null}
                    {row.counts.urgent > 0 ? (
                      <View style={[styles.barUrgent, { flex: row.counts.urgent }]} />
                    ) : null}
                    {row.counts.emergency > 0 ? (
                      <View style={[styles.barEmergency, { flex: row.counts.emergency }]} />
                    ) : null}
                  </View>

                  <View style={styles.legendLine}>
                    <ThemedText variant="caption" color={theme.colors.routineText}>
                      Normal: {row.pct.routine}%
                    </ThemedText>
                    {row.counts.warning > 0 ? (
                      <ThemedText variant="caption" color={theme.colors.warningText}>
                        Warning: {row.pct.warning}%
                      </ThemedText>
                    ) : null}
                    {row.counts.urgent > 0 ? (
                      <ThemedText variant="caption" color={theme.colors.urgentText}>
                        Urgent: {row.pct.urgent}%
                      </ThemedText>
                    ) : null}
                    {row.counts.emergency > 0 ? (
                      <ThemedText variant="caption" color={theme.colors.emergencyText}>
                        Emergency: {row.pct.emergency}%
                      </ThemedText>
                    ) : null}
                  </View>
                </View>

                <WhiskerStrip
                  min={row.min}
                  mean={row.mean}
                  max={row.max}
                  targetMin={row.targetMin}
                  targetMax={row.targetMax}
                  unit={row.spec.unit}
                  decimals={row.spec.decimals}
                />
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Side-by-Side Reading Comparator */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <ThemedText variant="h3" color={theme.colors.text}>
            Side-by-Side Reading Comparator
          </ThemedText>
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Compare any two recorded readings across cardiopulmonary, metabolic, and anthropometric parameters
          </ThemedText>
        </View>

        <View style={styles.pickersRow}>
          <View style={styles.pickerCol}>
            <Select
              label="Baseline Reading"
              value={baselineId}
              options={readingOptions}
              onSelect={setBaselineId}
              allowCustom={false}
              modalTitle="Select Baseline Reading"
            />
          </View>
          <View style={styles.pickerCol}>
            <Select
              label="Comparison Reading"
              value={targetId}
              options={readingOptions}
              onSelect={setTargetId}
              allowCustom={false}
              modalTitle="Select Comparison Reading"
            />
          </View>
        </View>

        {comparisonRows.length === 0 ? (
          <ThemedText variant="small" color={theme.colors.textMuted}>
            Select two readings to compare parameter values.
          </ThemedText>
        ) : (
          <View style={styles.compareTable}>
            <View style={[styles.compareRow, styles.compareHeadRow]}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.colParam}>
                Parameter
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.colVal}>
                Baseline
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.colVal}>
                Comparison
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.colDelta}>
                Delta
              </ThemedText>
            </View>
            {comparisonRows.map((row) => (
              <View key={row.metric} style={styles.compareRow}>
                <View style={styles.colParam}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {row.label}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {row.unit}
                  </ThemedText>
                </View>
                <View style={styles.colVal}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {row.baselineDisplay}
                  </ThemedText>
                  {row.baselineEvaluation && row.baselineEvaluation.label !== '—' ? (
                    <Badge
                      label={row.baselineEvaluation.label}
                      variant={urgencyToBadgeVariant(row.baselineEvaluation.level)}
                      size="xs"
                    />
                  ) : null}
                </View>
                <View style={styles.colVal}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {row.latestDisplay}
                  </ThemedText>
                  {row.latestEvaluation && row.latestEvaluation.label !== '—' ? (
                    <Badge
                      label={row.latestEvaluation.label}
                      variant={urgencyToBadgeVariant(row.latestEvaluation.level)}
                      size="xs"
                    />
                  ) : null}
                </View>
                <View style={styles.colDelta}>
                  <ThemedText
                    variant="smallBold"
                    color={
                      row.delta === null || row.delta === 0
                        ? theme.colors.textSecondary
                        : theme.colors.primaryDark
                    }
                  >
                    {row.deltaDisplay}
                  </ThemedText>
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  sectionCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
    ...theme.shadows.sm,
  },
  sectionHeader: {
    gap: 2,
  },
  complianceList: {
    gap: theme.spacing.md,
  },
  complianceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  complianceLeft: {
    flex: 1,
    minWidth: 240,
    gap: theme.spacing.xs,
  },
  complianceLabelLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  stackedTrack: {
    flexDirection: 'row',
    height: 10,
    borderRadius: theme.radii.full,
    overflow: 'hidden',
    backgroundColor: theme.colors.surfaceSubtle,
  },
  barRoutine: {
    backgroundColor: theme.colors.routine,
  },
  barWarning: {
    backgroundColor: theme.colors.warning,
  },
  barUrgent: {
    backgroundColor: theme.colors.urgent,
  },
  barEmergency: {
    backgroundColor: theme.colors.emergency,
  },
  legendLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  whiskerBox: {
    alignItems: 'flex-end',
    gap: 2,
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
  compareTable: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.sm,
    overflow: 'hidden',
  },
  compareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
  },
  compareHeadRow: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  colParam: {
    flex: 1.4,
    gap: 2,
  },
  colVal: {
    flex: 1.1,
    gap: theme.spacing.xs,
    alignItems: 'flex-start',
  },
  colDelta: {
    flex: 1,
    alignItems: 'flex-end',
  },
});
