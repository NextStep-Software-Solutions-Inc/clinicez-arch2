import React, { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';
import {
  computeMetricSummaryStats,
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateBmi,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluateRespiratoryRate,
  evaluateTemperature,
  getTrendEligibleReadings,
  type NormalizedVitalReading,
  type VitalClinicalInsight,
  type VitalEvaluationResult,
  type VitalTrendMetricKey,
  type VitalUrgencyLevel,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { useResolvedThemeColors } from '../../../hooks/useResolvedThemeColors';
import { formatClinicDate } from '../../../services/clinicService';
import { Badge, Icon, ThemedText, type BadgeVariant, type IconName } from '../../ui';

export interface VitalsInsightsGridProps {
  readings: ReadonlyArray<NormalizedVitalReading>;
  allReadings?: ReadonlyArray<NormalizedVitalReading>;
  insights: ReadonlyArray<VitalClinicalInsight>;
  ageYears?: number;
  includePeriProcedural: boolean;
  onSelectMetricTrend: (metric: VitalTrendMetricKey) => void;
  onSelectReading?: (reading: NormalizedVitalReading) => void;
}

function urgencyBadgeVariant(level: VitalUrgencyLevel | 'info'): BadgeVariant {
  switch (level) {
    case 'emergency':
      return 'emergency';
    case 'urgent':
      return 'urgent';
    case 'warning':
      return 'warning';
    case 'routine':
      return 'routine';
    default:
      return 'info';
  }
}

interface SparklineProps {
  values: number[];
  secondaryValues?: number[];
  color: string;
  secondaryColor?: string;
}

function MiniSparkline({ values, secondaryValues, color, secondaryColor }: SparklineProps) {
  const resolved = useResolvedThemeColors();
  const width = 128;
  const height = 36;
  const pad = 4;

  const cleanPrimary = values.filter(Number.isFinite);
  const cleanSecondary = (secondaryValues ?? []).filter(Number.isFinite);

  if (cleanPrimary.length < 2) {
    return (
      <Svg width={width} height={height}>
        <Line
          x1={pad}
          y1={height / 2}
          x2={width - pad}
          y2={height / 2}
          stroke={resolved.borderDark}
          strokeDasharray="3 3"
          strokeWidth={1.5}
        />
      </Svg>
    );
  }

  const combined = [...cleanPrimary, ...cleanSecondary];
  const min = Math.min(...combined);
  const max = Math.max(...combined);
  const range = Math.max(1, max - min);

  const buildPath = (series: number[]) => {
    if (series.length === 0) return '';
    return series
      .map((v, i) => {
        const x =
          series.length > 1
            ? pad + (i / (series.length - 1)) * (width - pad * 2)
            : width / 2;
        const y = pad + (height - pad * 2) - ((v - min) / range) * (height - pad * 2);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <Svg width={width} height={height}>
      <Path
        d={buildPath(cleanPrimary)}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {cleanSecondary.length >= 2 && secondaryColor ? (
        <Path
          d={buildPath(cleanSecondary)}
          fill="none"
          stroke={secondaryColor}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  );
}

interface KpiCardSpec {
  key: string;
  metric: VitalTrendMetricKey;
  title: string;
  icon: IconName;
  unit: string;
  decimals?: number;
  displayLatest: (latestReading: NormalizedVitalReading | undefined, latestVal: number | null) => string;
  evaluate: (latestReading: NormalizedVitalReading | undefined, latestVal: number | null) => VitalEvaluationResult | null;
}

export default function VitalsInsightsGrid({
  readings,
  allReadings,
  insights,
  ageYears,
  includePeriProcedural,
  onSelectMetricTrend,
  onSelectReading,
}: VitalsInsightsGridProps) {
  const resolved = useResolvedThemeColors();
  const isPediatric = ageYears !== undefined && ageYears < 18;

  const eligibleReadings = useMemo(
    () =>
      getTrendEligibleReadings(readings, { includePeriProcedural }).sort(
        (a, b) => a.timestampMs - b.timestampMs
      ),
    [readings, includePeriProcedural]
  );

  const acuityReadings = useMemo(
    () =>
      (allReadings ?? readings).filter((r) =>
        Boolean(
          r.visualAcuityRight ||
            r.visualAcuityLeft ||
            r.visionBothEyes ||
            r.visionCorrectedRight ||
            r.visionCorrectedLeft ||
            r.nearVisionRight ||
            r.nearVisionLeft
        )
      ),
    [allReadings, readings]
  );

  const hasPediatricGrowth = useMemo(
    () =>
      (allReadings ?? readings).some(
        (r) =>
          r.zScoreWeightForAge != null ||
          r.zScoreLengthForAge != null ||
          r.zScoreWeightForLength != null ||
          r.headCircumferenceCm != null ||
          r.midUpperArmCircumferenceCm != null
      ),
    [allReadings, readings]
  );

  const specs: KpiCardSpec[] = useMemo(
    () => [
      {
        key: 'bp',
        metric: 'bloodPressure',
        title: 'Blood Pressure',
        icon: 'heartPulse',
        unit: 'mmHg',
        displayLatest: (r) =>
          r?.systolicBp != null && r?.diastolicBp != null ? `${r.systolicBp}/${r.diastolicBp}` : '—',
        evaluate: (r) =>
          r?.systolicBp != null && r?.diastolicBp != null
            ? evaluateBloodPressure(r.systolicBp, r.diastolicBp)
            : null,
      },
      {
        key: 'hr',
        metric: 'heartRateBpm',
        title: 'Heart Rate',
        icon: 'activity',
        unit: 'bpm',
        displayLatest: (_r, val) => (val != null ? `${Math.round(val)}` : '—'),
        evaluate: (_r, val) => (val != null ? evaluateHeartRate(val) : null),
      },
      {
        key: 'temp',
        metric: 'temperatureCelsius',
        title: 'Temperature',
        icon: 'thermometer',
        unit: '°C',
        decimals: 1,
        displayLatest: (_r, val) => (val != null ? val.toFixed(1) : '—'),
        evaluate: (_r, val) => (val != null ? evaluateTemperature(val) : null),
      },
      {
        key: 'spo2',
        metric: 'oxygenSaturationPercent',
        title: 'Oxygen Sat (SpO2)',
        icon: 'droplet',
        unit: '%',
        displayLatest: (_r, val) => (val != null ? `${Math.round(val)}` : '—'),
        evaluate: (_r, val) => (val != null ? evaluateOxygenSat(val) : null),
      },
      {
        key: 'rr',
        metric: 'respiratoryRate',
        title: 'Respiratory Rate',
        icon: 'stethoscope',
        unit: 'cpm',
        displayLatest: (_r, val) => (val != null ? `${Math.round(val)}` : '—'),
        evaluate: (_r, val) => (val != null ? evaluateRespiratoryRate(val, ageYears) : null),
      },
      {
        key: 'bmi',
        metric: 'bmi',
        title: 'Weight & BMI',
        icon: 'scale',
        unit: 'kg/m²',
        decimals: 1,
        displayLatest: (r, val) =>
          val != null
            ? `${val.toFixed(1)}${r?.weightKg != null ? ` (${r.weightKg} kg)` : ''}`
            : r?.weightKg != null
              ? `${r.weightKg} kg`
              : '—',
        evaluate: (_r, val) => (val != null ? evaluateBmi(val, { isPediatric }) : null),
      },
      {
        key: 'glucose',
        metric: 'bloodGlucoseMgDl',
        title: 'Blood Glucose',
        icon: 'gauge',
        unit: 'mg/dL',
        displayLatest: (_r, val) => (val != null ? `${Math.round(val)}` : '—'),
        evaluate: (r, val) =>
          val != null
            ? evaluateBloodGlucose(val, r?.bloodGlucoseContext ?? 'random')
            : null,
      },
    ],
    [ageYears, isPediatric]
  );

  const latestAcuity = acuityReadings[0] ?? null;
  const priorAcuity = acuityReadings.length >= 2 ? acuityReadings[1] : null;

  return (
    <View style={styles.container}>
      {/* Automated Clinical Insights Strip */}
      {insights.length > 0 ? (
        <View style={styles.insightsSection}>
          <View style={styles.sectionHeadingRow}>
            <Icon name="lightbulb" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Clinical Insights
            </ThemedText>
          </View>
          <View style={styles.insightsGrid}>
            {insights.map((ins) => {
              const interactive = Boolean(ins.metric);
              return (
                <Pressable
                  key={ins.id}
                  disabled={!interactive}
                  onPress={() => {
                    if (ins.metric) onSelectMetricTrend(ins.metric);
                  }}
                  style={({ pressed }) => [
                    styles.insightCard,
                    ins.severity === 'emergency' && styles.insightCardEmergency,
                    ins.severity === 'urgent' && styles.insightCardUrgent,
                    ins.severity === 'warning' && styles.insightCardWarning,
                    interactive && pressed && styles.cardPressed,
                  ]}
                >
                  <View style={styles.insightHeader}>
                    <Badge
                      label={ins.severity === 'info' ? 'Insight' : ins.severity.toUpperCase()}
                      variant={urgencyBadgeVariant(ins.severity)}
                      size="xs"
                    />
                    <ThemedText variant="smallBold" color={theme.colors.text} truncate style={styles.flexOne}>
                      {ins.title}
                    </ThemedText>
                    {interactive ? (
                      <Icon
                        name="arrowUpRight"
                        size={theme.sizes.iconSm}
                        color={theme.colors.primary}
                      />
                    ) : null}
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {ins.description}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* KPI Sparkline Bento Cards */}
      <View style={styles.bentoGrid}>
        {specs.map((spec) => {
          const stats = computeMetricSummaryStats(readings, spec.metric, {
            includePeriProcedural,
            ageYears,
            glucoseContext: 'random',
            isPediatric,
          });

          const matchingReadings = eligibleReadings.filter((r) => {
            if (spec.metric === 'bloodPressure') {
              return r.systolicBp != null && r.diastolicBp != null;
            }
            if (spec.metric === 'heartRateBpm') return r.heartRateBpm != null;
            if (spec.metric === 'temperatureCelsius') return r.temperatureCelsius != null;
            if (spec.metric === 'oxygenSaturationPercent') return r.oxygenSaturationPercent != null;
            if (spec.metric === 'respiratoryRate') return r.respiratoryRateBreathsPerMin != null;
            if (spec.metric === 'bmi') return r.bmi != null || r.weightKg != null;
            if (spec.metric === 'bloodGlucoseMgDl') return r.bloodGlucoseMgDl != null;
            return false;
          });

          const latestReading =
            matchingReadings.length > 0
              ? matchingReadings[matchingReadings.length - 1]
              : undefined;

          const primaryValues = matchingReadings
            .map((r) => {
              if (spec.metric === 'bloodPressure') return r.systolicBp ?? null;
              if (spec.metric === 'heartRateBpm') return r.heartRateBpm ?? null;
              if (spec.metric === 'temperatureCelsius') return r.temperatureCelsius ?? null;
              if (spec.metric === 'oxygenSaturationPercent') return r.oxygenSaturationPercent ?? null;
              if (spec.metric === 'respiratoryRate') return r.respiratoryRateBreathsPerMin ?? null;
              if (spec.metric === 'bmi') return r.bmi ?? r.weightKg ?? null;
              if (spec.metric === 'bloodGlucoseMgDl') return r.bloodGlucoseMgDl ?? null;
              return null;
            })
            .filter((v): v is number => v !== null);

          const secondaryValues =
            spec.metric === 'bloodPressure'
              ? matchingReadings
                  .map((r) => r.diastolicBp ?? null)
                  .filter((v): v is number => v !== null)
              : undefined;

          const evaluation = spec.evaluate(latestReading, stats.latest);
          const strokeColor =
            evaluation?.level === 'emergency'
              ? resolved.emergency
              : evaluation?.level === 'urgent'
                ? resolved.urgent
                : evaluation?.level === 'warning'
                  ? resolved.warning
                  : resolved.primary;

          const deltaLabel =
            stats.delta !== null
              ? `${stats.delta > 0 ? '+' : ''}${
                  spec.decimals ? stats.delta.toFixed(spec.decimals) : stats.delta
                } vs prior`
              : stats.count === 1
                ? '1 baseline reading'
                : 'No baseline readings';

          return (
            <Pressable
              key={spec.key}
              onPress={() => onSelectMetricTrend(spec.metric)}
              accessibilityRole="button"
              accessibilityLabel={`View ${spec.title} trends`}
              style={({ pressed }) => [styles.kpiCard, pressed && styles.cardPressed]}
            >
              <View style={styles.kpiTop}>
                <View style={styles.kpiLabelRow}>
                  <Icon name={spec.icon} size={theme.sizes.iconSm} color={theme.colors.primary} />
                  <ThemedText variant="smallBold" color={theme.colors.textSecondary} truncate>
                    {spec.title}
                  </ThemedText>
                </View>
                {evaluation && evaluation.label !== '—' ? (
                  <Badge
                    label={evaluation.label}
                    variant={urgencyBadgeVariant(evaluation.level)}
                    size="xs"
                  />
                ) : (
                  <Badge label="Empty" variant="neutral" size="xs" />
                )}
              </View>

              <View style={styles.kpiMiddle}>
                <View style={styles.kpiValueCol}>
                  <ThemedText variant="h2" color={theme.colors.text}>
                    {spec.displayLatest(latestReading, stats.latest)}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {spec.unit}
                    {stats.latestRecordedAt ? ` • ${formatClinicDate(stats.latestRecordedAt)}` : ''}
                  </ThemedText>
                </View>
                <MiniSparkline
                  values={primaryValues}
                  secondaryValues={secondaryValues}
                  color={strokeColor}
                  secondaryColor={resolved.info}
                />
              </View>

              <View style={styles.kpiFooter}>
                <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
                  {deltaLabel}
                </ThemedText>
                <ThemedText variant="captionBold" color={theme.colors.primary}>
                  {stats.inRangePercent !== null ? `${stats.inRangePercent}% in range` : 'View Trend'}
                </ThemedText>
              </View>
            </Pressable>
          );
        })}

        {/* Conditional Pediatric Growth Z-Scores Card */}
        {hasPediatricGrowth ? (
          <Pressable
            onPress={() => onSelectMetricTrend('zScoreWeightForAge')}
            accessibilityRole="button"
            accessibilityLabel="View Pediatric Growth Z-Score trends"
            style={({ pressed }) => [styles.kpiCard, pressed && styles.cardPressed]}
          >
            {(() => {
              const wfa = computeMetricSummaryStats(readings, 'zScoreWeightForAge', {
                includePeriProcedural,
              });
              const lfa = computeMetricSummaryStats(readings, 'zScoreLengthForAge', {
                includePeriProcedural,
              });
              const wfl = computeMetricSummaryStats(readings, 'zScoreWeightForLength', {
                includePeriProcedural,
              });
              const latestGrowthReading = (allReadings ?? readings).find(
                (r) =>
                  r.growthZScoreCategory ||
                  r.zScoreWeightForAge != null ||
                  r.headCircumferenceCm != null
              );
              const zValues = eligibleReadings
                .map((r) => r.zScoreWeightForAge ?? null)
                .filter((v): v is number => v !== null);
              return (
                <>
                  <View style={styles.kpiTop}>
                    <View style={styles.kpiLabelRow}>
                      <Icon name="baby" size={theme.sizes.iconSm} color={theme.colors.primary} />
                      <ThemedText variant="smallBold" color={theme.colors.textSecondary} truncate>
                        Pediatric Growth (WHO)
                      </ThemedText>
                    </View>
                    <Badge
                      label={latestGrowthReading?.growthZScoreCategory || 'Tracked'}
                      variant={
                        latestGrowthReading?.hasSamFormAccomplished ? 'warning' : 'routine'
                      }
                      size="xs"
                    />
                  </View>
                  <View style={styles.kpiMiddle}>
                    <View style={styles.kpiValueCol}>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        {wfa.latest !== null ? `WFA ${wfa.latest.toFixed(2)} SD` : 'Growth Recorded'}
                      </ThemedText>
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        {lfa.latest !== null ? `LFA ${lfa.latest.toFixed(2)}` : ''}
                        {wfl.latest !== null ? ` • WFL ${wfl.latest.toFixed(2)}` : ''}
                      </ThemedText>
                    </View>
                    <MiniSparkline values={zValues} color={resolved.primary} />
                  </View>
                  <View style={styles.kpiFooter}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {latestGrowthReading?.headCircumferenceCm != null
                        ? `HC ${latestGrowthReading.headCircumferenceCm} cm`
                        : 'WHO Z-Scores'}
                    </ThemedText>
                    <ThemedText variant="captionBold" color={theme.colors.primary}>
                      View Z-Score Trend
                    </ThemedText>
                  </View>
                </>
              );
            })()}
          </Pressable>
        ) : null}

        {/* Conditional Latest-vs-Prior Visual Acuity Card (Non-Trend) */}
        {latestAcuity ? (
          <Pressable
            disabled={!onSelectReading}
            onPress={() => onSelectReading?.(latestAcuity)}
            accessibilityRole={onSelectReading ? 'button' : undefined}
            style={({ pressed }) => [styles.kpiCard, onSelectReading && pressed && styles.cardPressed]}
          >
            <View style={styles.kpiTop}>
              <View style={styles.kpiLabelRow}>
                <Icon name="eye" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.textSecondary} truncate>
                  Visual Acuity (Latest vs Prior)
                </ThemedText>
              </View>
              <Badge
                label={latestAcuity.visionChartTypeCode || 'Snellen'}
                variant="info"
                size="xs"
              />
            </View>
            <View style={styles.acuityCompareBody}>
              <View style={styles.acuityRow}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Latest ({formatClinicDate(latestAcuity.recordedAt)}):
                </ThemedText>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  OD {latestAcuity.visualAcuityRight || '—'} / OS{' '}
                  {latestAcuity.visualAcuityLeft || '—'}
                  {latestAcuity.visionBothEyes ? ` / OU ${latestAcuity.visionBothEyes}` : ''}
                </ThemedText>
              </View>
              {priorAcuity ? (
                <View style={styles.acuityRow}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Prior ({formatClinicDate(priorAcuity.recordedAt)}):
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    OD {priorAcuity.visualAcuityRight || '—'} / OS{' '}
                    {priorAcuity.visualAcuityLeft || '—'}
                  </ThemedText>
                </View>
              ) : null}
              {latestAcuity.visualAcuityRemarks ? (
                <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
                  {latestAcuity.visualAcuityRemarks}
                </ThemedText>
              ) : null}
            </View>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  flexOne: {
    flex: 1,
  },
  insightsSection: {
    gap: theme.spacing.sm,
  },
  sectionHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  insightsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  insightCard: {
    flexGrow: 1,
    flexBasis: '48%',
    minWidth: 260,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  insightCardEmergency: {
    borderColor: theme.colors.emergencyBorder,
    backgroundColor: theme.colors.emergencySubtle,
  },
  insightCardUrgent: {
    borderColor: theme.colors.urgentBorder,
    backgroundColor: theme.colors.urgentBg,
  },
  insightCardWarning: {
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  insightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  bentoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  kpiCard: {
    flexGrow: 1,
    flexBasis: '31%',
    minWidth: 260,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    ...theme.shadows.sm,
  },
  cardPressed: {
    opacity: 0.85,
  },
  kpiTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  kpiLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flex: 1,
  },
  kpiMiddle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  kpiValueCol: {
    flex: 1,
    gap: 2,
  },
  kpiFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.xs,
  },
  acuityCompareBody: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
  },
  acuityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
});
