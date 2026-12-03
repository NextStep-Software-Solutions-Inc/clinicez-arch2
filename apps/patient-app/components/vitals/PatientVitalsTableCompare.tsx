import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import { AppIcon } from '@ui/Icon';
import { ProgressBar } from '@ui/Primitives';
import ThemedText from '@ui/ThemedText';
import { useAppTheme } from 'contexts/ThemeContext';
import {
  compareVitalReadings,
  computeMetricSummaryStats,
  type NormalizedVitalReading,
  type VitalTrendMetricKey,
} from '@shared/safe';
import {
  formatShortDate,
  formatSleepMinutes,
  mapUrgencyToBadgeTone,
  PATIENT_METRIC_META,
} from './vitalMetricMeta';

export interface PatientVitalsTableCompareProps {
  readings: NormalizedVitalReading[];
}

const COMPLIANCE_METRICS: ReadonlyArray<VitalTrendMetricKey> = [
  'bloodPressure',
  'heartRateBpm',
  'bloodGlucoseMgDl',
  'sleepDurationMinutes',
  'oxygenSaturationPercent',
  'temperatureCelsius',
  'bmi',
];

export default function PatientVitalsTableCompare({ readings }: PatientVitalsTableCompareProps) {
  const { colors, radii, spacing } = useAppTheme();

  // readings are sorted newest-first
  const [recentIdx, setRecentIdx] = useState(0);
  const [baselineIdx, setBaselineIdx] = useState(() =>
    Math.max(0, readings.length - 1),
  );
  const hasUserAdjustedBaselineRef = useRef(false);
  const prevReadingsLengthRef = useRef(readings.length);

  useEffect(() => {
    const prevLen = prevReadingsLengthRef.current;
    prevReadingsLengthRef.current = readings.length;

    if (!hasUserAdjustedBaselineRef.current && prevLen <= 1 && readings.length > 1) {
      setBaselineIdx(readings.length - 1);
    } else if (readings.length > 0 && baselineIdx >= readings.length) {
      setBaselineIdx(readings.length - 1);
    }

    if (readings.length > 0 && recentIdx >= readings.length) {
      setRecentIdx(readings.length - 1);
    }
  }, [readings.length, baselineIdx, recentIdx]);

  const safeRecentIdx = Math.min(recentIdx, Math.max(0, readings.length - 1));
  const safeBaselineIdx = Math.min(baselineIdx, Math.max(0, readings.length - 1));

  const recentReading = readings[safeRecentIdx] ?? null;
  const baselineReading = readings[safeBaselineIdx] ?? null;

  const complianceItems = useMemo(() => {
    return COMPLIANCE_METRICS.map((metric) => {
      const stats = computeMetricSummaryStats(readings, metric);
      return {
        metric,
        meta: PATIENT_METRIC_META[metric],
        stats,
      };
    }).filter((item) => item.stats.count > 0 && item.stats.inRangePercent !== null);
  }, [readings]);

  const comparisonRows = useMemo(() => {
    if (!baselineReading || !recentReading) return [];
    return compareVitalReadings(baselineReading, recentReading);
  }, [baselineReading, recentReading]);

  if (readings.length === 0) {
    return (
      <EmptyState
        icon="clipboard"
        title="No Readings to Compare"
        message="Log or sync vital sign readings to view your target-range summary and history table."
      />
    );
  }

  return (
    <View style={{ gap: spacing.lg }}>
      {/* 1. Target-Range Compliance Bars */}
      {complianceItems.length > 0 ? (
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderRadius: radii.xl,
              padding: spacing.md,
              gap: spacing.md,
            },
          ]}
        >
          <View style={{ gap: spacing.xxs }}>
            <ThemedText variant="h3" color="text">
              Target-Range Summary
            </ThemedText>
            <ThemedText variant="caption" color="textMuted">
              Share of readings within your healthy target window
            </ThemedText>
          </View>

          <View style={{ gap: spacing.sm }}>
            {complianceItems.map(({ metric, meta, stats }) => {
              const pct = stats.inRangePercent ?? 0;
              const tone = pct >= 80 ? 'success' : pct >= 50 ? 'warning' : 'danger';
              return (
                <View key={metric} style={{ gap: spacing.xs }}>
                  <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                    <ThemedText variant="smallBold" color="text">
                      {meta.label}
                    </ThemedText>
                    <ThemedText variant="captionBold" color="textSecondary">
                      {pct}% ({stats.inRangeCount}/{stats.count})
                    </ThemedText>
                  </View>
                  <ProgressBar
                    value={pct / 100}
                    tone={tone}
                    label={`${meta.label}: ${pct}% in healthy range`}
                  />
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* 2. Side-by-Side Reading Comparator */}
      {readings.length >= 2 && baselineReading && recentReading ? (
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderRadius: radii.xl,
              padding: spacing.md,
              gap: spacing.md,
            },
          ]}
        >
          <View style={{ gap: spacing.xxs }}>
            <ThemedText variant="h3" color="text">
              Compare Two Readings
            </ThemedText>
            <ThemedText variant="caption" color="textMuted">
              See how your numbers changed between two dates
            </ThemedText>
          </View>

          <View style={[styles.comparePickers, { gap: spacing.sm }]}>
            <View
              style={[
                styles.pickerBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderLight,
                  borderRadius: radii.md,
                  padding: spacing.sm,
                },
              ]}
            >
              <ThemedText variant="caption" color="textMuted">
                Earlier Date
              </ThemedText>
              <View style={[styles.rowBetween, { marginTop: spacing.xs }]}>
                <Pressable
                  onPress={() => {
                    hasUserAdjustedBaselineRef.current = true;
                    setBaselineIdx((i) => Math.min(readings.length - 1, i + 1));
                  }}
                  disabled={safeBaselineIdx >= readings.length - 1}
                  accessibilityRole="button"
                  accessibilityLabel="Older baseline reading"
                  style={{ opacity: safeBaselineIdx >= readings.length - 1 ? 0.35 : 1 }}
                >
                  <AppIcon name="chevronLeft" size={16} color={colors.text} />
                </Pressable>
                <ThemedText variant="smallBold" color="text" numberOfLines={1}>
                  {formatShortDate(baselineReading.recordedAt)}
                </ThemedText>
                <Pressable
                  onPress={() => {
                    hasUserAdjustedBaselineRef.current = true;
                    setBaselineIdx((i) => Math.max(0, i - 1));
                  }}
                  disabled={safeBaselineIdx <= 0}
                  accessibilityRole="button"
                  accessibilityLabel="Newer baseline reading"
                  style={{ opacity: safeBaselineIdx <= 0 ? 0.35 : 1 }}
                >
                  <AppIcon name="forward" size={16} color={colors.text} />
                </Pressable>
              </View>
            </View>

            <View
              style={[
                styles.pickerBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderLight,
                  borderRadius: radii.md,
                  padding: spacing.sm,
                },
              ]}
            >
              <ThemedText variant="caption" color="textMuted">
                Recent Date
              </ThemedText>
              <View style={[styles.rowBetween, { marginTop: spacing.xs }]}>
                <Pressable
                  onPress={() =>
                    setRecentIdx((i) => Math.min(readings.length - 1, i + 1))
                  }
                  disabled={safeRecentIdx >= readings.length - 1}
                  accessibilityRole="button"
                  accessibilityLabel="Older comparison reading"
                  style={{ opacity: safeRecentIdx >= readings.length - 1 ? 0.35 : 1 }}
                >
                  <AppIcon name="chevronLeft" size={16} color={colors.text} />
                </Pressable>
                <ThemedText variant="smallBold" color="text" numberOfLines={1}>
                  {formatShortDate(recentReading.recordedAt)}
                </ThemedText>
                <Pressable
                  onPress={() => setRecentIdx((i) => Math.max(0, i - 1))}
                  disabled={safeRecentIdx <= 0}
                  accessibilityRole="button"
                  accessibilityLabel="Newer comparison reading"
                  style={{ opacity: safeRecentIdx <= 0 ? 0.35 : 1 }}
                >
                  <AppIcon name="forward" size={16} color={colors.text} />
                </Pressable>
              </View>
            </View>
          </View>

          {comparisonRows.length === 0 ? (
            <ThemedText variant="small" color="textMuted">
              Select two dates that share recorded measurements to compare them side by side.
            </ThemedText>
          ) : (
            <View style={{ gap: spacing.xs }}>
              {comparisonRows.map((row) => (
                <View
                  key={row.metric}
                  style={[
                    styles.compareRow,
                    {
                      borderBottomColor: colors.borderLight,
                      paddingVertical: spacing.xs,
                      gap: spacing.sm,
                    },
                  ]}
                >
                  <View style={{ flex: 1.3 }}>
                    <ThemedText variant="smallBold" color="text">
                      {row.label}
                    </ThemedText>
                    <ThemedText variant="caption" color="textMuted">
                      {row.unit}
                    </ThemedText>
                  </View>
                  <ThemedText
                    variant="small"
                    color="textSecondary"
                    style={{ flex: 0.9, textAlign: 'right' }}
                  >
                    {row.baselineDisplay}
                  </ThemedText>
                  <ThemedText
                    variant="smallBold"
                    color="text"
                    style={{ flex: 0.9, textAlign: 'right' }}
                  >
                    {row.latestDisplay}
                  </ThemedText>
                  <View style={{ flex: 1.1, alignItems: 'flex-end' }}>
                    {row.latestEvaluation ? (
                      <Badge
                        label={row.deltaDisplay}
                        tone={mapUrgencyToBadgeTone(row.latestEvaluation.level)}
                        size="sm"
                      />
                    ) : (
                      <ThemedText variant="captionBold" color="textSecondary">
                        {row.deltaDisplay}
                      </ThemedText>
                    )}
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      ) : null}

      {/* 3. Historical Table */}
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            borderRadius: radii.xl,
            padding: spacing.md,
            gap: spacing.sm,
          },
        ]}
      >
        <ThemedText variant="h3" color="text">
          All Readings Table
        </ThemedText>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View>
            <View
              style={[
                styles.tableHeader,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderBottomColor: colors.border,
                  borderRadius: radii.sm,
                  paddingVertical: spacing.xs,
                  paddingHorizontal: spacing.sm,
                },
              ]}
            >
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colDate}>
                Date
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colSource}>
                Source
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colNum}>
                BP
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colNum}>
                HR
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colNum}>
                Glucose
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colNum}>
                Sleep
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colNum}>
                Temp
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colNum}>
                SpO2
              </ThemedText>
              <ThemedText variant="captionBold" color="textSecondary" style={styles.colNum}>
                Weight
              </ThemedText>
            </View>

            {readings.map((r) => (
              <View
                key={r.id}
                style={[
                  styles.tableRow,
                  {
                    borderBottomColor: colors.borderLight,
                    paddingVertical: spacing.sm,
                    paddingHorizontal: spacing.sm,
                  },
                ]}
              >
                <ThemedText variant="captionBold" color="text" style={styles.colDate}>
                  {formatShortDate(r.recordedAt)}
                </ThemedText>
                <View style={styles.colSource}>
                  <Badge
                    label={r.isClinicVerified ? 'Clinic' : 'Self'}
                    tone={r.isClinicVerified ? 'primary' : 'neutral'}
                    size="sm"
                  />
                </View>
                <ThemedText variant="caption" color="text" style={styles.colNum}>
                  {r.systolicBp !== undefined && r.diastolicBp !== undefined
                    ? `${r.systolicBp}/${r.diastolicBp}`
                    : '—'}
                </ThemedText>
                <ThemedText variant="caption" color="text" style={styles.colNum}>
                  {r.heartRateBpm !== undefined ? `${r.heartRateBpm}` : '—'}
                </ThemedText>
                <ThemedText variant="caption" color="text" style={styles.colNum}>
                  {r.bloodGlucoseMgDl !== undefined ? `${r.bloodGlucoseMgDl}` : '—'}
                </ThemedText>
                <ThemedText variant="caption" color="text" style={styles.colNum}>
                  {r.sleepDurationMinutes !== undefined
                    ? formatSleepMinutes(r.sleepDurationMinutes)
                    : '—'}
                </ThemedText>
                <ThemedText variant="caption" color="text" style={styles.colNum}>
                  {r.temperatureCelsius !== undefined ? `${r.temperatureCelsius}°C` : '—'}
                </ThemedText>
                <ThemedText variant="caption" color="text" style={styles.colNum}>
                  {r.oxygenSaturationPercent !== undefined
                    ? `${r.oxygenSaturationPercent}%`
                    : '—'}
                </ThemedText>
                <ThemedText variant="caption" color="text" style={styles.colNum}>
                  {r.weightKg !== undefined ? `${r.weightKg}kg` : '—'}
                </ThemedText>
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  comparePickers: {
    flexDirection: 'row',
  },
  pickerBox: {
    flex: 1,
    borderWidth: 1,
  },
  compareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  colDate: {
    width: 78,
  },
  colSource: {
    width: 72,
  },
  colNum: {
    width: 68,
    textAlign: 'right',
  },
});
