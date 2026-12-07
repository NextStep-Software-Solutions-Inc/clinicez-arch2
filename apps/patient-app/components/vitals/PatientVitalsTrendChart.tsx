import React, { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { useBreakpoint } from 'hooks/useBreakpoint';
import {
  getMetricReferenceZones,
  getReadingMetricValue,
  type MetricSummaryStats,
  type NormalizedVitalReading,
  type VitalTrendMetricKey,
} from '@shared/safe';
import {
  evaluateReadingForMetric,
  formatDateTime,
  formatMetricValue,
  formatShortDate,
  mapUrgencyToBadgeTone,
  PATIENT_METRIC_META,
} from './vitalMetricMeta';

export interface PatientVitalsTrendChartProps {
  readings: NormalizedVitalReading[];
  selectedMetric: VitalTrendMetricKey;
  onSelectMetric: (metric: VitalTrendMetricKey) => void;
  availableMetrics: VitalTrendMetricKey[];
  stats: MetricSummaryStats;
}

const CHART_WIDTH = 340;
const CHART_HEIGHT = 200;
const PAD_LEFT = 40;
const PAD_RIGHT = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 30;
const SVG_TEXT_SIZE = 10;
const SLEEP_BAR_RADIUS = 3;

export default function PatientVitalsTrendChart({
  readings,
  selectedMetric,
  onSelectMetric,
  availableMetrics,
  stats,
}: PatientVitalsTrendChartProps) {
  const { colors, radii, spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();
  const safeMetric: VitalTrendMetricKey = Object.hasOwn(PATIENT_METRIC_META, selectedMetric)
    ? selectedMetric
    : 'bloodPressure';
  const meta = PATIENT_METRIC_META[safeMetric];
  const isBp = safeMetric === 'bloodPressure';
  const isSleep = safeMetric === 'sleepDurationMinutes';

  const seriesPoints = useMemo(() => {
    return readings
      .filter((r) => {
        if (isBp) {
          return typeof r.systolicBp === 'number' && Number.isFinite(r.systolicBp);
        }
        return getReadingMetricValue(r, safeMetric) !== null;
      })
      .sort((a, b) => a.timestampMs - b.timestampMs);
  }, [readings, safeMetric, isBp]);

  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  useEffect(() => {
    setSelectedIndex(Math.max(0, seriesPoints.length - 1));
  }, [seriesPoints.length, safeMetric]);

  const activeIndex = Math.min(selectedIndex, Math.max(0, seriesPoints.length - 1));
  const activeReading = seriesPoints[activeIndex] ?? null;

  const routineZone = useMemo(() => {
    const zones = getMetricReferenceZones(safeMetric);
    return zones.find((z) => z.level === 'routine') ?? null;
  }, [safeMetric]);

  const chartGeometry = useMemo(() => {
    if (seriesPoints.length === 0) return null;

    const plotW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
    const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const allNumericVals: number[] = [];
    for (const r of seriesPoints) {
      if (isBp) {
        if (typeof r.systolicBp === 'number' && Number.isFinite(r.systolicBp)) {
          allNumericVals.push(r.systolicBp);
        }
        if (typeof r.diastolicBp === 'number' && Number.isFinite(r.diastolicBp)) {
          allNumericVals.push(r.diastolicBp);
        }
      } else {
        const val = getReadingMetricValue(r, safeMetric);
        if (val !== null && Number.isFinite(val)) allNumericVals.push(val);
      }
    }
    if (routineZone) {
      allNumericVals.push(routineZone.min, routineZone.max);
    }

    const rawMin = Math.min(...allNumericVals);
    const rawMax = Math.max(...allNumericVals);
    const pad = Math.max((rawMax - rawMin) * 0.15, isSleep ? 60 : 5);
    const yMin = isSleep ? 0 : Math.floor(rawMin - pad);
    const yMax = Math.ceil(rawMax + pad);
    const ySpan = yMax - yMin || 1;

    const toX = (idx: number): number => {
      if (seriesPoints.length === 1) return PAD_LEFT + plotW / 2;
      return PAD_LEFT + (idx / (seriesPoints.length - 1)) * plotW;
    };
    const toY = (val: number): number =>
      PAD_TOP + plotH - ((val - yMin) / ySpan) * plotH;

    const yTicks = [yMin, Math.round((yMin + yMax) / 2), yMax];

    const coords = seriesPoints.map((r, idx) => {
      const x = toX(idx);
      const primary = isBp
        ? r.systolicBp!
        : (getReadingMetricValue(r, safeMetric) ?? 0);
      const hasDiastolic =
        isBp && typeof r.diastolicBp === 'number' && Number.isFinite(r.diastolicBp);
      const secondary = hasDiastolic ? r.diastolicBp! : null;
      return {
        idx,
        reading: r,
        x,
        yPrimary: toY(primary),
        ySecondary: secondary !== null ? toY(secondary) : null,
        primaryVal: primary,
        secondaryVal: secondary,
      };
    });

    const primaryPolyline = coords.map((c) => `${c.x.toFixed(1)},${c.yPrimary.toFixed(1)}`).join(' ');
    const secondaryPolylineSegments: string[] = [];
    if (isBp) {
      let currentRun: string[] = [];
      for (const c of coords) {
        if (c.ySecondary !== null) {
          currentRun.push(`${c.x.toFixed(1)},${c.ySecondary.toFixed(1)}`);
        } else {
          if (currentRun.length > 1) {
            secondaryPolylineSegments.push(currentRun.join(' '));
          }
          currentRun = [];
        }
      }
      if (currentRun.length > 1) {
        secondaryPolylineSegments.push(currentRun.join(' '));
      }
    }

    let bandTop: number | null = null;
    let bandHeight: number | null = null;
    if (routineZone) {
      const topY = toY(Math.min(yMax, routineZone.max));
      const botY = toY(Math.max(yMin, routineZone.min));
      if (botY > topY) {
        bandTop = topY;
        bandHeight = botY - topY;
      }
    }

    return {
      plotW,
      plotH,
      yMin,
      yMax,
      yTicks,
      coords,
      primaryPolyline,
      secondaryPolylineSegments,
      bandTop,
      bandHeight,
      toY,
    };
  }, [seriesPoints, safeMetric, isBp, isSleep, routineZone]);

  const activeEvaluation = activeReading
    ? evaluateReadingForMetric(safeMetric, activeReading)
    : null;

  const latestReadingForStat =
    (stats.latestRecordedAt
      ? seriesPoints.find((r) => r.recordedAt === stats.latestRecordedAt)
      : null) ?? seriesPoints[seriesPoints.length - 1];

  const statsStripNode = (
    <View style={[styles.statsStrip, { gap: spacing.sm }]}>
      {[
        {
          label: 'Latest',
          value:
            stats.latest !== null
              ? formatMetricValue(safeMetric, stats.latest, latestReadingForStat)
              : '—',
        },
        {
          label: isBp ? 'Avg (Sys)' : 'Average',
          value:
            stats.mean !== null
              ? isSleep
                ? formatMetricValue(safeMetric, stats.mean)
                : meta.decimals > 0
                  ? stats.mean.toFixed(meta.decimals)
                  : String(Math.round(stats.mean))
              : '—',
        },
        {
          label: isBp ? 'Range (Sys)' : 'Range',
          value:
            stats.min !== null && stats.max !== null
              ? isSleep
                ? `${(stats.min / 60).toFixed(1)}–${(stats.max / 60).toFixed(1)}h`
                : `${stats.min}–${stats.max}`
              : '—',
        },
        {
          label: 'In Target',
          value: stats.inRangePercent !== null ? `${stats.inRangePercent}%` : `${stats.count} pts`,
        },
      ].map((stat) => (
        <View
          key={stat.label}
          style={[
            styles.statPill,
            {
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.xl,
              padding: spacing.md,
              width: isDesktop ? '47%' : undefined,
              flex: isDesktop ? undefined : 1,
            },
          ]}
        >
          <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
            {stat.label}
          </ThemedText>
          <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
            {stat.value}
          </ThemedText>
        </View>
      ))}
    </View>
  );

  const inspectorNode =
    activeReading ? (
      <View
        style={[
          styles.inspectorBox,
          {
            backgroundColor: isDesktop ? colors.surfaceSubtle : colors.card,
            borderRadius: radii.xl,
            padding: spacing.lg,
            gap: spacing.sm,
          },
        ]}
      >
        <View style={[styles.rowBetween, { gap: spacing.sm }]}>
          <View style={[styles.rowCenter, { gap: spacing.xs, flex: 1 }]}>
            <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
              {formatMetricValue(
                safeMetric,
                getReadingMetricValue(activeReading, safeMetric),
                activeReading,
              )}
              {meta.unit && !isSleep ? ` ${meta.unit}` : ''}
            </ThemedText>
            {activeEvaluation ? (
              <Badge
                label={activeEvaluation.label}
                tone={mapUrgencyToBadgeTone(activeEvaluation.level)}
                size="sm"
              />
            ) : null}
          </View>

          <View style={[styles.rowCenter, { gap: spacing.xs }]}>
            <Pressable
              onPress={() => setSelectedIndex((i) => Math.max(0, i - 1))}
              disabled={activeIndex <= 0}
              accessibilityRole="button"
              accessibilityLabel="Previous reading point"
              style={[
                styles.stepBtn,
                {
                  backgroundColor: isDesktop ? colors.card : colors.surfaceSubtle,
                  borderRadius: radii.md,
                  opacity: activeIndex <= 0 ? 0.35 : 1,
                },
              ]}
            >
              <AppIcon name="chevronLeft" size={14} color={colors.text} />
            </Pressable>
            <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
              {activeIndex + 1}/{seriesPoints.length}
            </ThemedText>
            <Pressable
              onPress={() =>
                setSelectedIndex((i) => Math.min(seriesPoints.length - 1, i + 1))
              }
              disabled={activeIndex >= seriesPoints.length - 1}
              accessibilityRole="button"
              accessibilityLabel="Next reading point"
              style={[
                styles.stepBtn,
                {
                  backgroundColor: isDesktop ? colors.card : colors.surfaceSubtle,
                  borderRadius: radii.md,
                  opacity: activeIndex >= seriesPoints.length - 1 ? 0.35 : 1,
                },
              ]}
            >
              <AppIcon name="forward" size={14} color={colors.text} />
            </Pressable>
          </View>
        </View>

        <View style={[styles.rowBetween, { gap: spacing.sm }]}>
          <ThemedText variant="caption" color="textSecondary" style={editorialType.subtitle}>
            {formatDateTime(activeReading.recordedAt)}
            {activeReading.facilityName ? ` · ${activeReading.facilityName}` : ''}
          </ThemedText>
          <Badge
            label={activeReading.isClinicVerified ? 'Clinic Verified' : activeReading.sourceLabel}
            tone={activeReading.isClinicVerified ? 'primary' : 'neutral'}
            size="sm"
          />
        </View>
      </View>
    ) : null;

  return (
    <View style={{ gap: spacing.lg }}>
      {/* Metric Picker Pills */}
      {availableMetrics.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.chipStrip, { gap: spacing.xs }]}
        >
          {availableMetrics.map((mKey) => {
            const mMeta = Object.hasOwn(PATIENT_METRIC_META, mKey)
              ? PATIENT_METRIC_META[mKey]
              : null;
            if (!mMeta) return null;
            const isSelected = mKey === safeMetric;
            return (
              <Pressable
                key={mKey}
                onPress={() => onSelectMetric(mKey)}
                accessibilityRole="tab"
                accessibilityState={{ selected: isSelected }}
                style={[
                  styles.metricChip,
                  {
                    backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle,
                    borderRadius: radii.full,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs,
                  },
                ]}
              >
                <ThemedText
                  variant="small"
                  color={isSelected ? 'onPrimary' : 'textSecondary'}
                  style={editorialType.actionLabel}
                >
                  {mMeta.shortLabel}
                </ThemedText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <View style={[isDesktop ? styles.desktopSplit : undefined, { gap: spacing.lg }]}>
        {/* Chart Container */}
        <View
          style={[
            styles.chartCard,
            {
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.xl,
              padding: spacing.lg,
              gap: spacing.md,
              ...(isDesktop ? { flex: 1.5 } : {}),
            },
          ]}
        >
          <View style={[styles.rowBetween, { gap: spacing.sm }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <ThemedText variant="h3" color="text" style={editorialType.sectionTitle}>
                {meta.label} Trend
              </ThemedText>
              <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                {meta.targetHint}
              </ThemedText>
            </View>
            {routineZone ? (
              <Badge label={routineZone.label} tone="success" size="sm" />
            ) : null}
          </View>

          {!chartGeometry || seriesPoints.length === 0 ? (
            <EmptyState
              icon={meta.icon}
              title={`No ${meta.label} Readings`}
              message="No readings match this time window or source filter yet."
            />
          ) : (
            <>
              <Svg
                width="100%"
                height={CHART_HEIGHT}
                viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              >
                {/* Target Zone Band */}
                {chartGeometry.bandTop !== null && chartGeometry.bandHeight !== null ? (
                  <Rect
                    x={PAD_LEFT}
                    y={chartGeometry.bandTop}
                    width={chartGeometry.plotW}
                    height={chartGeometry.bandHeight}
                    fill={colors.successBg}
                    fillOpacity={0.55}
                  />
                ) : null}

                {/* Horizontal Grid Lines & Y Labels */}
                {chartGeometry.yTicks.map((tickVal, idx) => {
                  const y = chartGeometry.toY(tickVal);
                  const labelText = isSleep
                    ? `${(tickVal / 60).toFixed(0)}h`
                    : String(tickVal);
                  return (
                    <G key={idx}>
                      <Line
                        x1={PAD_LEFT}
                        y1={y}
                        x2={CHART_WIDTH - PAD_RIGHT}
                        y2={y}
                        stroke={colors.borderLight}
                        strokeWidth="1"
                        strokeDasharray="3,3"
                      />
                      <SvgText
                        x={PAD_LEFT - 6}
                        y={y + 3}
                        fontSize={SVG_TEXT_SIZE}
                        fill={colors.textMuted}
                        textAnchor="end"
                      >
                        {labelText}
                      </SvgText>
                    </G>
                  );
                })}

                {/* Sleep Bars OR Line Curves */}
                {isSleep ? (
                  chartGeometry.coords.map((pt) => {
                    const barW = Math.min(
                      22,
                      Math.max(8, chartGeometry.plotW / Math.max(seriesPoints.length * 1.6, 4)),
                    );
                    const baseY = PAD_TOP + chartGeometry.plotH;
                    const barH = Math.max(4, baseY - pt.yPrimary);
                    const isSel = pt.idx === activeIndex;
                    return (
                      <Rect
                        key={pt.reading.id}
                        x={pt.x - barW / 2}
                        y={pt.yPrimary}
                        width={barW}
                        height={barH}
                        rx={SLEEP_BAR_RADIUS}
                        fill={isSel ? colors.primary : colors.primaryBorder}
                        {...(Platform.OS === 'web'
                          ? ({ onClick: () => setSelectedIndex(pt.idx) } as Record<string, unknown>)
                          : { onPress: () => setSelectedIndex(pt.idx) })}
                      />
                    );
                  })
                ) : (
                  <>
                    {/* Pulse pressure vertical connectors for BP */}
                    {isBp
                      ? chartGeometry.coords.map((pt) =>
                          pt.ySecondary !== null ? (
                            <Line
                              key={`pp-${pt.reading.id}`}
                              x1={pt.x}
                              y1={pt.yPrimary}
                              x2={pt.x}
                              y2={pt.ySecondary}
                              stroke={colors.border}
                              strokeWidth="1.5"
                            />
                          ) : null,
                        )
                      : null}

                    {seriesPoints.length > 1 ? (
                      <Polyline
                        points={chartGeometry.primaryPolyline}
                        fill="none"
                        stroke={colors.primary}
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ) : null}

                    {isBp
                      ? chartGeometry.secondaryPolylineSegments.map((pts, segIdx) => (
                          <Polyline
                            key={`dia-seg-${segIdx}`}
                            points={pts}
                            fill="none"
                            stroke={colors.info}
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        ))
                      : null}

                    {chartGeometry.coords.map((pt) => {
                      const isSel = pt.idx === activeIndex;
                      const ev = evaluateReadingForMetric(safeMetric, pt.reading);
                      const dotColor = ev?.isAbnormal ? colors.warning : colors.primary;
                      return (
                        <G
                          key={pt.reading.id}
                          {...(Platform.OS === 'web'
                            ? ({ onClick: () => setSelectedIndex(pt.idx) } as Record<string, unknown>)
                            : { onPress: () => setSelectedIndex(pt.idx) })}
                        >
                          {isSel ? (
                            <Line
                              x1={pt.x}
                              y1={PAD_TOP}
                              x2={pt.x}
                              y2={PAD_TOP + chartGeometry.plotH}
                              stroke={colors.borderDark}
                              strokeWidth="1"
                              strokeDasharray="2,2"
                            />
                          ) : null}
                          <Circle
                            cx={pt.x}
                            cy={pt.yPrimary}
                            r={isSel ? 6 : 4}
                            fill={dotColor}
                            stroke={colors.card}
                            strokeWidth="2"
                          />
                          {isBp && pt.ySecondary !== null ? (
                            <Circle
                              cx={pt.x}
                              cy={pt.ySecondary}
                              r={isSel ? 5.5 : 3.5}
                              fill={colors.info}
                              stroke={colors.card}
                              strokeWidth="2"
                            />
                          ) : null}
                        </G>
                      );
                    })}
                  </>
                )}

                {/* X-axis First & Latest Dates */}
                <SvgText
                  x={PAD_LEFT}
                  y={CHART_HEIGHT - 8}
                  fontSize={SVG_TEXT_SIZE}
                  fill={colors.textMuted}
                  textAnchor="start"
                >
                  {formatShortDate(seriesPoints[0].recordedAt)}
                </SvgText>
                {seriesPoints.length > 1 ? (
                  <SvgText
                    x={CHART_WIDTH - PAD_RIGHT}
                    y={CHART_HEIGHT - 8}
                    fontSize={SVG_TEXT_SIZE}
                    fill={colors.textMuted}
                    textAnchor="end"
                  >
                    {formatShortDate(seriesPoints[seriesPoints.length - 1].recordedAt)}
                  </SvgText>
                ) : null}
              </Svg>

              {/* BP Legend */}
              {isBp ? (
                <View style={[styles.rowCenter, { gap: spacing.md }]}>
                  <View style={[styles.rowCenter, { gap: spacing.xs }]}>
                    <View style={[styles.legendDot, { backgroundColor: colors.primary, borderRadius: radii.full }]} />
                    <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
                      Systolic (upper)
                    </ThemedText>
                  </View>
                  <View style={[styles.rowCenter, { gap: spacing.xs }]}>
                    <View style={[styles.legendDot, { backgroundColor: colors.info, borderRadius: radii.full }]} />
                    <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
                      Diastolic (lower)
                    </ThemedText>
                  </View>
                </View>
              ) : null}

              {!isDesktop ? inspectorNode : null}
            </>
          )}
        </View>

        {isDesktop ? (
          <View style={[styles.desktopRightCol, { gap: spacing.md }]}>
            {statsStripNode}
            {inspectorNode}
          </View>
        ) : (
          statsStripNode
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chipStrip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metricChip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  desktopSplit: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  desktopRightCol: {
    flex: 1,
  },
  chartCard: {},
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  legendDot: {
    width: 10,
    height: 10,
  },
  inspectorBox: {},
  stepBtn: {
    padding: 6,
  },
  statsStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  statPill: {
    minWidth: 74,
    alignItems: 'center',
    gap: 4,
  },
});
