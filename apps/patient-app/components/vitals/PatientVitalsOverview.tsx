import React, { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Polyline, Rect } from 'react-native-svg';
import Badge from '@ui/Badge';
import Button from '@ui/Button';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import { useAppTheme } from 'contexts/ThemeContext';
import { useClinicalEmpathyTheme } from 'constants/clinicalEmpathy';
import { useBreakpoint } from 'hooks/useBreakpoint';
import {
  computeMetricSummaryStats,
  getReadingMetricValue,
  type NormalizedVitalReading,
  type VitalClinicalInsight,
  type VitalTrendMetricKey,
} from '@shared/safe';
import {
  evaluateReadingForMetric,
  formatMetricValue,
  formatShortDate,
  mapUrgencyToBadgeTone,
  mapUrgencyToStatusLabel,
  PATIENT_METRIC_META,
} from './vitalMetricMeta';

export interface PatientVitalsOverviewProps {
  readings: NormalizedVitalReading[];
  insights: VitalClinicalInsight[];
  hasPediatricGrowth: boolean;
  hasVisionAcuity: boolean;
  onSelectMetric: (metric: VitalTrendMetricKey) => void;
  onLogVitals: () => void;
}

const OVERVIEW_CARD_METRICS: ReadonlyArray<VitalTrendMetricKey> = [
  'bloodPressure',
  'heartRateBpm',
  'bloodGlucoseMgDl',
  'sleepDurationMinutes',
  'weightKg',
  'bmi',
  'temperatureCelsius',
  'oxygenSaturationPercent',
  'respiratoryRate',
];

function buildSparklinePoints(values: number[], width = 76, height = 24): string {
  if (values.length === 0) return '';
  if (values.length === 1) {
    const mid = (height / 2).toFixed(1);
    return `2,${mid} ${width - 2},${mid}`;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return values
    .map((val, idx) => {
      const x = 2 + (idx / (values.length - 1)) * (width - 4);
      const y = height - 3 - ((val - min) / span) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function OverviewSparkline({
  values,
  isSleepBars,
  primaryColor,
  mutedColor,
}: {
  values: number[];
  isSleepBars?: boolean;
  primaryColor: string;
  mutedColor: string;
}) {
  const recent = values.slice(-8);
  if (recent.length === 0) return null;

  if (isSleepBars) {
    const slice = recent.slice(-6);
    const max = Math.max(...slice, 540);
    return (
      <Svg width={60} height={24} viewBox="0 0 60 24">
        {slice.map((val, idx) => {
          const barHeight = Math.max(4, Math.round((val / max) * 20));
          const isRecent = idx >= slice.length - 2;
          return (
            <Rect
              key={idx}
              x={idx * 10 + 2}
              y={22 - barHeight}
              width={6}
              height={barHeight}
              rx={2}
              fill={isRecent ? primaryColor : mutedColor}
            />
          );
        })}
      </Svg>
    );
  }

  const pts = buildSparklinePoints(recent, 76, 24);
  if (!pts) return null;
  return (
    <Svg width={76} height={24} viewBox="0 0 76 24">
      <Polyline
        points={pts}
        fill="none"
        stroke={primaryColor}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export default function PatientVitalsOverview({
  readings,
  insights,
  hasPediatricGrowth,
  hasVisionAcuity,
  onSelectMetric,
  onLogVitals,
}: PatientVitalsOverviewProps) {
  const { colors, radii, spacing, sizes } = useAppTheme();
  const ce = useClinicalEmpathyTheme();
  const { isDesktop } = useBreakpoint();

  const cardData = useMemo(() => {
    const alwaysPrimary = new Set<VitalTrendMetricKey>([
      'bloodPressure',
      'heartRateBpm',
      'bloodGlucoseMgDl',
      'sleepDurationMinutes',
    ]);

    return OVERVIEW_CARD_METRICS.map((metricKey) => {
      const meta = PATIENT_METRIC_META[metricKey];
      const metricReadings = readings
        .filter((r) => getReadingMetricValue(r, metricKey) !== null)
        .sort((a, b) => a.timestampMs - b.timestampMs);
      const stats = computeMetricSummaryStats(readings, metricKey);
      const latestReading = metricReadings.length > 0 ? metricReadings[metricReadings.length - 1] : null;
      const evaluation = latestReading ? evaluateReadingForMetric(metricKey, latestReading) : null;
      const seriesValues = metricReadings
        .map((r) => getReadingMetricValue(r, metricKey))
        .filter((v): v is number => v !== null);

      return {
        meta,
        stats,
        latestReading,
        evaluation,
        seriesValues,
        alwaysShow: alwaysPrimary.has(metricKey),
      };
    }).filter((item) => item.stats.count > 0 || item.alwaysShow);
  }, [readings]);

  const latestGrowth = useMemo(
    () =>
      readings.find(
        (r) =>
          r.zScoreWeightForAge !== undefined ||
          r.zScoreLengthForAge !== undefined ||
          r.zScoreWeightForLength !== undefined ||
          r.headCircumferenceCm !== undefined ||
          r.midUpperArmCircumferenceCm !== undefined ||
          r.bodyLengthCm !== undefined,
      ) ?? null,
    [readings],
  );

  const latestVision = useMemo(
    () =>
      readings.find(
        (r) =>
          Boolean(r.visualAcuityLeft) ||
          Boolean(r.visualAcuityRight) ||
          Boolean(r.visionBothEyes) ||
          Boolean(r.visionCorrectedLeft) ||
          Boolean(r.visionCorrectedRight),
      ) ?? null,
    [readings],
  );

  return (
    <View style={{ gap: spacing.lg }}>
      {/* Plain-Language Health Insights Banner */}
      {insights.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <ThemedText variant="h3" color="text">
            Health Takeaways
          </ThemedText>
          {insights.slice(0, 3).map((insight) => {
            const tone = mapUrgencyToBadgeTone(insight.severity);
            const statusText = mapUrgencyToStatusLabel(insight.severity);
            const isRoutine = insight.severity === 'routine';
            const isWarning = insight.severity === 'warning';
            const isUrgent = insight.severity === 'urgent' || insight.severity === 'emergency';

            const bg = isRoutine
              ? colors.successBg
              : isWarning
                ? colors.warningBg
                : isUrgent
                  ? colors.urgentBg
                  : colors.infoBg;
            const border = isRoutine
              ? colors.successBorder
              : isWarning
                ? colors.warningBorder
                : isUrgent
                  ? colors.urgentBorder
                  : colors.infoBorder;
            const fg = isRoutine
              ? colors.successText
              : isWarning
                ? colors.warningText
                : isUrgent
                  ? colors.urgentText
                  : colors.infoText;

            return (
              <Pressable
                key={insight.id}
                onPress={insight.metric ? () => onSelectMetric(insight.metric!) : undefined}
                disabled={!insight.metric}
                accessibilityRole={insight.metric ? 'button' : 'text'}
                style={({ pressed }) => [
                  styles.insightCard,
                  {
                    backgroundColor: bg,
                    borderColor: border,
                    borderRadius: radii.lg,
                    padding: spacing.md,
                    gap: spacing.xs,
                    opacity: pressed && insight.metric ? 0.86 : 1,
                  },
                ]}
              >
                <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                  <View style={[styles.rowCenter, { gap: spacing.xs, flex: 1 }]}>
                    <AppIcon
                      name={isRoutine ? 'checkCircle' : isUrgent ? 'alert' : 'info'}
                      size={sizes.iconSm}
                      color={fg}
                    />
                    <ThemedText variant="bodyBold" style={{ color: fg, flex: 1 }}>
                      {insight.title}
                    </ThemedText>
                  </View>
                  <Badge label={statusText} tone={tone} size="sm" />
                </View>
                <ThemedText variant="small" color="textSecondary" style={styles.lineHeightBody}>
                  {insight.description}
                </ThemedText>
                {insight.metric ? (
                  <View style={[styles.rowCenter, { gap: spacing.xs, marginTop: spacing.xxs }]}>
                    <ThemedText variant="captionBold" color="primaryText">
                      View {PATIENT_METRIC_META[insight.metric]?.shortLabel ?? 'Metric'} Trend
                    </ThemedText>
                    <AppIcon name="forward" size={14} color={colors.primaryText} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* KPI Sparkline Bento Grid */}
      <View style={{ gap: spacing.sm }}>
        <View style={[styles.rowBetween, { gap: spacing.sm }]}>
          <ThemedText variant="h3" color="text">
            Your Vital Snapshots
          </ThemedText>
          <ThemedText variant="caption" color="textMuted">
            Tap any card for trends
          </ThemedText>
        </View>

        <View style={[styles.bentoGrid, { gap: spacing.md }]}>
          {cardData.map((card) => {
            const { meta, stats, latestReading, evaluation, seriesValues } = card;
            const hasData = stats.count > 0 && latestReading !== null;
            const displayVal = hasData
              ? formatMetricValue(meta.key, stats.latest, latestReading)
              : '—';

            const badgeTone: 'success' | 'warning' | 'urgent' | 'danger' | 'neutral' = evaluation
              ? mapUrgencyToBadgeTone(evaluation.level) === 'info'
                ? 'neutral'
                : (mapUrgencyToBadgeTone(evaluation.level) as
                    | 'success'
                    | 'warning'
                    | 'urgent'
                    | 'danger')
              : 'neutral';

            return (
              <Pressable
                key={meta.key}
                onPress={() => (hasData ? onSelectMetric(meta.key) : onLogVitals())}
                accessibilityRole="button"
                accessibilityLabel={`${meta.label} snapshot`}
                style={({ pressed }) => [
                  styles.bentoCard,
                  ce.elevation.card,
                  {
                    width: isDesktop ? '48.8%' : '100%',
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: radii.xl,
                    padding: spacing.md,
                    gap: spacing.sm,
                    opacity: pressed ? 0.88 : 1,
                  },
                ]}
              >
                <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                  <View style={[styles.rowCenter, { gap: spacing.xs, flex: 1 }]}>
                    <View
                      style={[
                        styles.iconCircle,
                        {
                          backgroundColor: hasData ? colors.primaryLight : colors.surfaceSubtle,
                          borderRadius: radii.md,
                        },
                      ]}
                    >
                      <AppIcon
                        name={meta.icon}
                        size={sizes.iconSm}
                        color={hasData ? colors.primaryText : colors.textMuted}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <ThemedText variant="bodyBold" color="text" numberOfLines={1}>
                        {meta.label}
                      </ThemedText>
                      <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
                        {latestReading ? formatShortDate(latestReading.recordedAt) : meta.targetHint}
                      </ThemedText>
                    </View>
                  </View>

                  {evaluation ? (
                    <Badge label={evaluation.label} tone={badgeTone} size="sm" />
                  ) : hasData ? (
                    <Badge label={`${stats.count} logged`} tone="neutral" size="sm" />
                  ) : (
                    <Badge label="No data" tone="neutral" size="sm" />
                  )}
                </View>

                <View style={[styles.rowBetween, { alignItems: 'flex-end', gap: spacing.sm }]}>
                  <View style={[styles.rowBaseline, { gap: spacing.xs }]}>
                    <ThemedText variant="h1" color="text">
                      {displayVal}
                    </ThemedText>
                    {hasData && meta.unit && meta.key !== 'sleepDurationMinutes' ? (
                      <ThemedText variant="small" color="textSecondary">
                        {meta.unit}
                      </ThemedText>
                    ) : null}
                  </View>

                  <OverviewSparkline
                    values={seriesValues}
                    isSleepBars={meta.isSleepBars}
                    primaryColor={
                      evaluation?.isAbnormal ? colors.warning : colors.primary
                    }
                    mutedColor={ce.colors.sleepBarMuted}
                  />
                </View>

                <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                  <ThemedText variant="caption" color="textSecondary">
                    {hasData
                      ? stats.inRangePercent !== null
                        ? `${stats.inRangePercent}% in target (${stats.count} ${stats.count === 1 ? 'entry' : 'entries'})`
                        : `${stats.count} ${stats.count === 1 ? 'entry' : 'entries'} recorded`
                      : 'Tap to log a reading'}
                  </ThemedText>
                  <View style={[styles.rowCenter, { gap: spacing.xxs }]}>
                    <ThemedText variant="captionBold" color="primaryText">
                      {hasData ? 'Trends' : 'Log'}
                    </ThemedText>
                    <AppIcon name="forward" size={13} color={colors.primaryText} />
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Conditional Pediatric Growth & Vision Summary Card */}
      {(hasPediatricGrowth && latestGrowth) || (hasVisionAcuity && latestVision) ? (
        <View
          style={[
            styles.specialCard,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderRadius: radii.xl,
              padding: spacing.md,
              gap: spacing.md,
            },
          ]}
        >
          <View style={[styles.rowBetween, { gap: spacing.sm }]}>
            <View style={[styles.rowCenter, { gap: spacing.xs }]}>
              <AppIcon name="trendingUp" size={sizes.iconMd} color={colors.primaryText} />
              <ThemedText variant="h3" color="text">
                Growth & Vision Checks
              </ThemedText>
            </View>
            <Badge label="Clinic Checkup" tone="info" size="sm" />
          </View>

          {hasPediatricGrowth && latestGrowth ? (
            <View style={{ gap: spacing.xs }}>
              <ThemedText variant="smallBold" color="textSecondary">
                Child Growth Measurements ({formatShortDate(latestGrowth.recordedAt)})
              </ThemedText>
              <View style={[styles.chipRow, { gap: spacing.sm }]}>
                {latestGrowth.growthZScoreCategory ? (
                  <Badge
                    label={latestGrowth.growthZScoreCategory}
                    tone={/\bnormal\b/i.test(latestGrowth.growthZScoreCategory) ? 'success' : 'warning'}
                    size="sm"
                  />
                ) : null}
                {latestGrowth.zScoreWeightForAge !== undefined ? (
                  <ThemedText variant="small" color="text">
                    Weight Z: {latestGrowth.zScoreWeightForAge.toFixed(2)}
                  </ThemedText>
                ) : null}
                {latestGrowth.headCircumferenceCm !== undefined ? (
                  <ThemedText variant="small" color="text">
                    Head: {latestGrowth.headCircumferenceCm} cm
                  </ThemedText>
                ) : null}
                {latestGrowth.midUpperArmCircumferenceCm !== undefined ? (
                  <ThemedText variant="small" color="text">
                    Arm (MUAC): {latestGrowth.midUpperArmCircumferenceCm} cm
                  </ThemedText>
                ) : null}
                {latestGrowth.bodyLengthCm !== undefined ? (
                  <ThemedText variant="small" color="text">
                    Length: {latestGrowth.bodyLengthCm} cm
                  </ThemedText>
                ) : null}
              </View>
              {latestGrowth.zScoreWeightForAge !== undefined ? (
                <Button
                  label="View Growth Curve"
                  variant="secondary"
                  size="sm"
                  icon="trendingUp"
                  onPress={() => onSelectMetric('zScoreWeightForAge')}
                />
              ) : null}
            </View>
          ) : null}

          {hasVisionAcuity && latestVision ? (
            <View style={{ gap: spacing.xs }}>
              <ThemedText variant="smallBold" color="textSecondary">
                Latest Vision Screening ({formatShortDate(latestVision.recordedAt)})
              </ThemedText>
              <View style={[styles.chipRow, { gap: spacing.md }]}>
                {latestVision.visualAcuityLeft ? (
                  <ThemedText variant="small" color="text">
                    Left Eye: {latestVision.visualAcuityLeft}
                  </ThemedText>
                ) : null}
                {latestVision.visualAcuityRight ? (
                  <ThemedText variant="small" color="text">
                    Right Eye: {latestVision.visualAcuityRight}
                  </ThemedText>
                ) : null}
                {latestVision.visionBothEyes ? (
                  <ThemedText variant="small" color="text">
                    Both Eyes: {latestVision.visionBothEyes}
                  </ThemedText>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  insightCard: {
    borderWidth: 1,
  },
  bentoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  bentoCard: {
    borderWidth: 1,
  },
  iconCircle: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  specialCard: {
    borderWidth: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowBaseline: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  lineHeightBody: {
    lineHeight: 19,
  },
});
