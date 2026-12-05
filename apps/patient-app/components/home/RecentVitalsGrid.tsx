import React, { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Polyline, Rect } from 'react-native-svg';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { AppIcon } from '../ui/Icon';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';
import type { HomeRecentVitalsDto, VitalSparklinePointDto } from '../../services/api/homeApi';
import type { VitalTrendMetricKey } from '@shared/safe';

export type HomeRecentVitalMetricKey = Extract<
  VitalTrendMetricKey,
  'heartRateBpm' | 'bloodPressure' | 'bloodGlucoseMgDl' | 'sleepDurationMinutes'
>;

export interface RecentVitalsGridProps {
  vitals: HomeRecentVitalsDto;
  onHistoryPress: () => void;
  onConnectOrLogPress: () => void;
  onMetricPress?: (metric: HomeRecentVitalMetricKey) => void;
}

function buildPolylinePoints(series: VitalSparklinePointDto[], width = 56, height = 20): string {
  const values = series.map((s) => Number(s.value)).filter((n) => Number.isFinite(n));
  if (values.length === 0) return '';
  if (values.length === 1) {
    const midY = (height / 2).toFixed(1);
    return `2,${midY} ${width - 2},${midY}`;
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

function formatDurationParts(totalMinutes: number | null): { hours: string; mins: string } | null {
  if (totalMinutes == null || totalMinutes <= 0) return null;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return { hours: String(h), mins: String(m).padStart(2, '0') };
}

function MiniLineSparkline({
  series,
  strokeColor,
}: {
  series: VitalSparklinePointDto[];
  strokeColor: string;
}) {
  const points = useMemo(() => buildPolylinePoints(series, 56, 20), [series]);
  if (!points) return null;
  return (
    <Svg width={56} height={20} viewBox="0 0 56 20">
      <Polyline
        points={points}
        fill="none"
        stroke={strokeColor}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function MiniSleepBars({
  series,
  mutedColor,
  activeColor,
}: {
  series: VitalSparklinePointDto[];
  mutedColor: string;
  activeColor: string;
}) {
  const bars = useMemo(() => {
    const raw = series.slice(-4).map((p) => Number(p.value));
    if (raw.length === 0) return [];
    const max = Math.max(...raw, 480);
    return raw.map((v) => Math.max(6, Math.round((v / max) * 18)));
  }, [series]);

  if (bars.length === 0) return null;

  return (
    <Svg width={44} height={20} viewBox="0 0 44 20">
      {bars.map((barHeight, idx) => {
        const isRecent = idx >= bars.length - 2;
        return (
          <Rect
            key={idx}
            x={idx * 11 + 2}
            y={20 - barHeight}
            width={7}
            height={barHeight}
            rx={2.5}
            fill={isRecent ? activeColor : mutedColor}
          />
        );
      })}
    </Svg>
  );
}

function RecentVitalsGridComponent({
  vitals,
  onHistoryPress,
  onConnectOrLogPress,
  onMetricPress,
}: RecentVitalsGridProps) {
  const { colors, typography, radii, spacing } = useClinicalEmpathyTheme();

  const handleTilePress = (metric: HomeRecentVitalMetricKey) => {
    if (!vitals.hasAnyReadings) {
      onConnectOrLogPress();
      return;
    }
    if (onMetricPress) {
      onMetricPress(metric);
      return;
    }
    onHistoryPress();
  };

  const updatedSubtitle = useMemo(() => {
    if (!vitals.hasAnyReadings) return 'No readings yet';
    const rawSrc = vitals.lastSource ?? 'Manual Log';
    const src = rawSrc === 'Clinical' ? 'Clinic Visit' : rawSrc;
    if (!vitals.lastRecordedAt) return `${src} • Updated recently`;
    try {
      const rel = formatDistanceToNow(parseISO(vitals.lastRecordedAt), { addSuffix: true });
      return `${src} • Updated ${rel}`;
    } catch {
      return `${src} • Updated recently`;
    }
  }, [vitals.hasAnyReadings, vitals.lastRecordedAt, vitals.lastSource]);

  const sleepParts = useMemo(
    () => formatDurationParts(vitals.sleepDurationMinutes),
    [vitals.sleepDurationMinutes],
  );

  const hasHr = vitals.heartRateBpm != null;
  const hasBp = vitals.systolicBp != null && vitals.diastolicBp != null;
  const hasGlucose = vitals.fastingBloodGlucoseMgDl != null;
  const hasSleep = sleepParts != null;

  const isBpElevated = vitals.bloodPressureStatus === 'Elevated';
  const bpPillBg = isBpElevated ? colors.amberSoftBg : colors.emeraldSoftBg;
  const bpPillText = isBpElevated ? colors.amberText : colors.emeraldText;
  const hrDelta = vitals.heartRateDeltaBpm;

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.headerWrap}>
        <View style={styles.headerTopRow}>
          <Text style={[typography.headlineSm, { color: colors.navyText }]}>Recent Vitals</Text>

          <View style={[styles.headerActionsRow, { gap: spacing.md }]}>
            {vitals.hasAnyReadings ? (
              <Pressable
                onPress={onHistoryPress}
                accessibilityRole="button"
                accessibilityLabel="View Vitals History"
                hitSlop={8}
                style={({ pressed }) => [
                  styles.headerAction,
                  { gap: spacing.xxs, opacity: pressed ? 0.72 : 1 },
                ]}
              >
                <Text style={[typography.labelMd, { color: colors.primary }]}>History</Text>
                <AppIcon name="forward" size={14} color={colors.primary} />
              </Pressable>
            ) : null}

            <Pressable
              onPress={onConnectOrLogPress}
              accessibilityRole="button"
              accessibilityLabel="Log Health Readings"
              hitSlop={8}
              style={({ pressed }) => [
                styles.logChipBtn,
                {
                  backgroundColor: colors.mintSoftBg,
                  borderRadius: radii.full,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.xs,
                  gap: spacing.xxs,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <AppIcon name="plus" size={13} color={colors.primary} />
              <Text style={[typography.labelSm, { color: colors.primary }]}>Log</Text>
            </Pressable>
          </View>
        </View>

        <Text style={[typography.bodySm, { color: colors.mutedText, marginTop: spacing.xxs }]}>
          {updatedSubtitle}
        </Text>
      </View>

      <View style={[styles.bentoGrid, { gap: spacing.sm }]}>
        <View style={[styles.bentoRow, { gap: spacing.sm }]}>
          {/* 1. Heart Rate */}
          <Pressable
            onPress={() => handleTilePress('heartRateBpm')}
            accessibilityRole="button"
            accessibilityLabel="Heart Rate readings"
            style={({ pressed }) => [
              styles.tile,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderSubtle,
                borderRadius: radii.xl,
                padding: spacing.base,
                gap: spacing.sm,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            <View style={styles.tileHeader}>
              <View
                style={[
                  styles.iconSquare,
                  {
                    backgroundColor: hasHr ? colors.roseSoftBg : colors.skySoftBg,
                    borderRadius: radii.md,
                  },
                ]}
              >
                <AppIcon
                  name="heart"
                  size={17}
                  color={hasHr ? colors.roseAccent : colors.primary}
                  fill={hasHr ? colors.roseAccent : 'none'}
                />
              </View>
              {hasHr ? (
                <View
                  style={[
                    styles.chipPill,
                    {
                      backgroundColor: colors.slatePillBg,
                      borderRadius: radii.full,
                      paddingHorizontal: spacing.sm,
                      paddingVertical: spacing.xxs,
                    },
                  ]}
                >
                  <Text style={[typography.labelSm, { color: colors.slatePillText }]}>Resting</Text>
                </View>
              ) : null}
            </View>

            <Text style={[typography.bodySmMedium, { color: colors.bodyText }]}>Heart Rate</Text>

            <View style={[styles.metricBaseline, { gap: spacing.xs }]}>
              <Text style={[typography.numericMetricCompact, { color: colors.navyText }]}>
                {hasHr ? String(vitals.heartRateBpm) : '--'}
              </Text>
              <Text style={[typography.bodySmMedium, { color: colors.mutedText }]}>bpm</Text>
            </View>

            <View style={styles.tileFooter}>
              {hasHr ? (
                <>
                  <View style={[styles.deltaRow, { gap: spacing.xxs }]}>
                    {hrDelta != null && hrDelta > 0 ? (
                      <AppIcon name="trendingUp" size={12} color={colors.mutedText} />
                    ) : null}
                    <Text style={[typography.labelSm, { color: colors.mutedText }]}>
                      {hrDelta != null ? `${hrDelta > 0 ? '+' : ''}${hrDelta} bpm` : 'Latest'}
                    </Text>
                  </View>
                  <MiniLineSparkline
                    series={vitals.heartRateSeries}
                    strokeColor={colors.roseAccent}
                  />
                </>
              ) : (
                <Text style={[typography.bodySm, { color: colors.mutedText }]}>Not recorded</Text>
              )}
            </View>
          </Pressable>

          {/* 2. Blood Pressure */}
          <Pressable
            onPress={() => handleTilePress('bloodPressure')}
            accessibilityRole="button"
            accessibilityLabel="Blood Pressure readings"
            style={({ pressed }) => [
              styles.tile,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderSubtle,
                borderRadius: radii.xl,
                padding: spacing.base,
                gap: spacing.sm,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            <View style={styles.tileHeader}>
              <View
                style={[
                  styles.iconSquare,
                  {
                    backgroundColor: colors.skySoftBg,
                    borderRadius: radii.md,
                  },
                ]}
              >
                <AppIcon name="gauge" size={17} color={colors.primary} />
              </View>
              {hasBp ? (
                <View
                  style={[
                    styles.chipPill,
                    {
                      backgroundColor: bpPillBg,
                      borderRadius: radii.full,
                      paddingHorizontal: spacing.sm,
                      paddingVertical: spacing.xxs,
                    },
                  ]}
                >
                  <Text style={[typography.labelSm, { color: bpPillText }]}>
                    {vitals.bloodPressureStatus ?? 'Recorded'}
                  </Text>
                </View>
              ) : null}
            </View>

            <Text style={[typography.bodySmMedium, { color: colors.bodyText }]}>
              Blood Pressure
            </Text>

            <View style={[styles.metricBaseline, { gap: spacing.xs }]}>
              <Text style={[typography.numericMetricCompact, { color: colors.navyText }]}>
                {hasBp ? `${vitals.systolicBp}/${vitals.diastolicBp}` : '--/--'}
              </Text>
              <Text style={[typography.bodySmMedium, { color: colors.mutedText }]}>mmHg</Text>
            </View>

            <View style={styles.tileFooter}>
              {hasBp ? (
                <>
                  <View style={[styles.deltaRow, { gap: spacing.xxs }]}>
                    <AppIcon
                      name={isBpElevated ? 'alert' : 'checkCircle'}
                      size={13}
                      color={bpPillText}
                    />
                    <Text style={[typography.labelSm, { color: bpPillText }]}>
                      {isBpElevated ? 'Above normal' : 'Normal range'}
                    </Text>
                  </View>
                  <Text style={[typography.bodySm, { color: colors.mutedText }]}>
                    Systolic / Diastolic
                  </Text>
                </>
              ) : (
                <Text style={[typography.bodySm, { color: colors.mutedText }]}>
                  Systolic / Diastolic
                </Text>
              )}
            </View>
          </Pressable>
        </View>

        <View style={[styles.bentoRow, { gap: spacing.sm }]}>
          {/* 3. Blood Glucose */}
          <Pressable
            onPress={() => handleTilePress('bloodGlucoseMgDl')}
            accessibilityRole="button"
            accessibilityLabel="Blood Glucose readings"
            style={({ pressed }) => [
              styles.tile,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderSubtle,
                borderRadius: radii.xl,
                padding: spacing.base,
                gap: spacing.sm,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            <View style={styles.tileHeader}>
              <View
                style={[
                  styles.iconSquare,
                  {
                    backgroundColor: colors.mintSoftBg,
                    borderRadius: radii.md,
                  },
                ]}
              >
                <AppIcon name="droplet" size={17} color={colors.primary} />
              </View>
              {hasGlucose ? (
                <View
                  style={[
                    styles.chipPill,
                    {
                      backgroundColor: colors.slatePillBg,
                      borderRadius: radii.full,
                      paddingHorizontal: spacing.sm,
                      paddingVertical: spacing.xxs,
                    },
                  ]}
                >
                  <Text style={[typography.labelSm, { color: colors.slatePillText }]}>Fasting</Text>
                </View>
              ) : null}
            </View>

            <Text style={[typography.bodySmMedium, { color: colors.bodyText }]}>Blood Glucose</Text>

            <View style={[styles.metricBaseline, { gap: spacing.xs }]}>
              <Text style={[typography.numericMetricCompact, { color: colors.navyText }]}>
                {hasGlucose ? String(vitals.fastingBloodGlucoseMgDl) : '--'}
              </Text>
              <Text style={[typography.bodySmMedium, { color: colors.mutedText }]}>mg/dL</Text>
            </View>

            <View style={styles.tileFooter}>
              {hasGlucose ? (
                <>
                  <Text style={[typography.bodySm, { color: colors.bodyText }]}>
                    {vitals.bloodGlucoseStatus ?? 'Normal 70–99'}
                  </Text>
                  <MiniLineSparkline
                    series={vitals.bloodGlucoseSeries}
                    strokeColor={colors.primary}
                  />
                </>
              ) : (
                <Text style={[typography.bodySm, { color: colors.mutedText }]}>
                  Healthy 70–99
                </Text>
              )}
            </View>
          </Pressable>

          {/* 4. Sleep */}
          <Pressable
            onPress={() => handleTilePress('sleepDurationMinutes')}
            accessibilityRole="button"
            accessibilityLabel="Sleep readings"
            style={({ pressed }) => [
              styles.tile,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderSubtle,
                borderRadius: radii.xl,
                padding: spacing.base,
                gap: spacing.sm,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            <View style={styles.tileHeader}>
              <View
                style={[
                  styles.iconSquare,
                  {
                    backgroundColor: colors.lavenderSoftBg,
                    borderRadius: radii.md,
                  },
                ]}
              >
                <AppIcon name="moon" size={17} color={colors.lavenderIcon} />
              </View>
              {hasSleep && vitals.sleepDeltaPercent != null ? (
                <View
                  style={[
                    styles.chipPill,
                    {
                      backgroundColor: colors.emeraldSoftBg,
                      borderRadius: radii.full,
                      paddingHorizontal: spacing.sm,
                      paddingVertical: spacing.xxs,
                    },
                  ]}
                >
                  <Text style={[typography.labelSm, { color: colors.emeraldText }]}>
                    {vitals.sleepDeltaPercent >= 0 ? '+' : ''}
                    {vitals.sleepDeltaPercent}%
                  </Text>
                </View>
              ) : null}
            </View>

            <Text style={[typography.bodySmMedium, { color: colors.bodyText }]}>Sleep</Text>

            <View style={[styles.metricBaseline, { gap: spacing.xxs }]}>
              {hasSleep && sleepParts ? (
                <>
                  <Text style={[typography.numericMetricCompact, { color: colors.navyText }]}>
                    {sleepParts.hours}
                  </Text>
                  <Text style={[typography.labelMd, { color: colors.mutedText }]}>h </Text>
                  <Text style={[typography.numericMetricCompact, { color: colors.navyText }]}>
                    {sleepParts.mins}
                  </Text>
                  <Text style={[typography.labelMd, { color: colors.mutedText }]}>m</Text>
                </>
              ) : (
                <>
                  <Text style={[typography.numericMetricCompact, { color: colors.navyText }]}>
                    --
                  </Text>
                  <Text style={[typography.labelMd, { color: colors.mutedText }]}>h </Text>
                  <Text style={[typography.numericMetricCompact, { color: colors.navyText }]}>
                    --
                  </Text>
                  <Text style={[typography.labelMd, { color: colors.mutedText }]}>m</Text>
                </>
              )}
            </View>

            <View style={styles.tileFooter}>
              {hasSleep ? (
                <>
                  <Text style={[typography.bodySm, { color: colors.mutedText }]}>Nightly total</Text>
                  <MiniSleepBars
                    series={vitals.sleepSeries}
                    mutedColor={colors.sleepBarMuted}
                    activeColor={colors.sleepBarActive}
                  />
                </>
              ) : (
                <Text style={[typography.bodySm, { color: colors.mutedText }]}>Not recorded</Text>
              )}
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerWrap: {
    width: '100%',
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerAction: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logChipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bentoGrid: {
    width: '100%',
    minWidth: 0,
  },
  bentoRow: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  tile: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: 'hidden',
    borderWidth: 1,
    justifyContent: 'space-between',
  },
  tileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  iconSquare: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipPill: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricBaseline: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
  },
  tileFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 20,
  },
  deltaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});

export const RecentVitalsGrid = memo(RecentVitalsGridComponent);
export default RecentVitalsGrid;
