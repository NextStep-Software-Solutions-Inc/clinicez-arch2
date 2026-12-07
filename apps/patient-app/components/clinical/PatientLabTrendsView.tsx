import React, { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import ThemedText from '@ui/ThemedText';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { useBreakpoint } from 'hooks/useBreakpoint';
import type { AnalyteTrendSeries } from '@shared/safe';

export interface PatientLabTrendsViewProps {
  seriesList: AnalyteTrendSeries[];
}

const CHART_WIDTH = 340;
const CHART_HEIGHT = 195;
const PAD_LEFT = 44;
const PAD_RIGHT = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;
const SVG_TEXT_SIZE = 10;

function formatShortLabDate(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: '2-digit',
  });
}

export default function PatientLabTrendsView({ seriesList }: PatientLabTrendsViewProps) {
  const { colors, radii, spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();
  const [selectedKey, setSelectedKey] = useState<string>(seriesList[0]?.analyteKey ?? '');
  const [selectedPointIdx, setSelectedPointIdx] = useState<number>(0);

  const activeSeries = useMemo(
    () => seriesList.find((s) => s.analyteKey === selectedKey) ?? seriesList[0] ?? null,
    [seriesList, selectedKey],
  );

  useEffect(() => {
    if (activeSeries) {
      setSelectedPointIdx(Math.max(0, activeSeries.points.length - 1));
    }
  }, [activeSeries]);

  const geometry = useMemo(() => {
    if (!activeSeries || activeSeries.points.length === 0) return null;
    const pts = activeSeries.points;
    const plotW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
    const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const vals = pts.map((p) => p.value);
    if (activeSeries.referenceLow !== null) vals.push(activeSeries.referenceLow);
    if (activeSeries.referenceHigh !== null) vals.push(activeSeries.referenceHigh);

    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const pad = Math.max((rawMax - rawMin) * 0.16, 1);
    const yMin = rawMin - pad;
    const yMax = rawMax + pad;
    const span = yMax - yMin || 1;

    const toX = (i: number) =>
      pts.length === 1 ? PAD_LEFT + plotW / 2 : PAD_LEFT + (i / (pts.length - 1)) * plotW;
    const toY = (v: number) => PAD_TOP + plotH - ((v - yMin) / span) * plotH;

    const coords = pts.map((p, idx) => ({
      idx,
      point: p,
      x: toX(idx),
      y: toY(p.value),
    }));

    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

    let refBandTop: number | null = null;
    let refBandHeight: number | null = null;
    if (activeSeries.referenceLow !== null && activeSeries.referenceHigh !== null) {
      const topY = toY(activeSeries.referenceHigh);
      const botY = toY(activeSeries.referenceLow);
      if (botY > topY) {
        refBandTop = topY;
        refBandHeight = botY - topY;
      }
    }

    const yTicks = [yMin, (yMin + yMax) / 2, yMax].map((v) =>
      Math.abs(v) >= 10 ? Math.round(v) : Number(v.toFixed(1)),
    );

    return {
      plotW,
      plotH,
      coords,
      polyline,
      refBandTop,
      refBandHeight,
      yTicks,
      toY,
    };
  }, [activeSeries]);

  if (!activeSeries || !geometry) {
    return (
      <EmptyState
        icon="lab"
        title="Not Enough Numeric Results Yet"
        message="Biomarker trends appear automatically once at least two numeric results are recorded for the same lab test."
      />
    );
  }

  const safePtIdx = Math.min(selectedPointIdx, Math.max(0, activeSeries.points.length - 1));
  const activePoint = activeSeries.points[safePtIdx] ?? null;

  const latestTone = activeSeries.isLatestCriticalPanic
    ? 'danger'
    : activeSeries.isLatestAbnormal
      ? 'warning'
      : 'success';

  const latestStatusLabel = activeSeries.isLatestCriticalPanic
    ? 'Critical'
    : activeSeries.latestFlag || 'Normal';

  return (
    <View style={{ gap: spacing.lg }}>
      {/* Analyte Selector Pills */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.pillRow, { gap: spacing.xs }]}
      >
        {seriesList.map((series) => {
          const isSelected = series.analyteKey === activeSeries.analyteKey;
          return (
            <Pressable
              key={series.analyteKey}
              onPress={() => setSelectedKey(series.analyteKey)}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              style={[
                styles.pill,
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
                {series.analyteName} ({series.points.length})
              </ThemedText>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[isDesktop ? styles.desktopSplit : undefined, { gap: spacing.lg }]}>
        {/* Biomarker SVG Trend Panel */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.xl,
              padding: spacing.lg,
              gap: spacing.md,
              ...(isDesktop ? { flex: 1.35 } : {}),
            },
          ]}
        >
          <View style={[styles.rowBetween, { gap: spacing.sm }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <ThemedText variant="h3" color="text" style={editorialType.sectionTitle}>
                {activeSeries.analyteName}
              </ThemedText>
              <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                {activeSeries.referenceRangeText
                  ? `Reference Range: ${activeSeries.referenceRangeText}`
                  : `${activeSeries.points.length} results recorded`}
              </ThemedText>
            </View>
            <Badge label={latestStatusLabel} tone={latestTone} size="sm" />
          </View>

          <View style={[styles.rowBetween, { gap: spacing.sm }]}>
            <View style={[styles.rowBaseline, { gap: spacing.xs }]}>
              <ThemedText variant="h1" color="text" style={editorialType.metricValue}>
                {activeSeries.latestValue}
              </ThemedText>
              {activeSeries.unit ? (
                <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                  {activeSeries.unit}
                </ThemedText>
              ) : null}
            </View>

            {activeSeries.delta !== null ? (
              <Badge
                label={`${activeSeries.delta > 0 ? '+' : ''}${activeSeries.delta}${
                  activeSeries.unit ? ` ${activeSeries.unit}` : ''
                } vs prior`}
                tone={activeSeries.delta === 0 ? 'neutral' : 'info'}
                size="sm"
              />
            ) : null}
          </View>

          <Svg
            width="100%"
            height={CHART_HEIGHT}
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          >
            {geometry.refBandTop !== null && geometry.refBandHeight !== null ? (
              <Rect
                x={PAD_LEFT}
                y={geometry.refBandTop}
                width={geometry.plotW}
                height={geometry.refBandHeight}
                fill={colors.successBg}
                fillOpacity={0.55}
              />
            ) : null}

            {geometry.yTicks.map((tick, idx) => {
              const y = geometry.toY(tick);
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
                    {String(tick)}
                  </SvgText>
                </G>
              );
            })}

            <Polyline
              points={geometry.polyline}
              fill="none"
              stroke={colors.primary}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {geometry.coords.map((pt) => {
              const isSel = pt.idx === safePtIdx;
              const dotColor = pt.point.isCriticalPanic
                ? colors.emergency
                : pt.point.isAbnormal
                  ? colors.warning
                  : colors.primary;
              return (
                <Circle
                  key={pt.point.id}
                  cx={pt.x}
                  cy={pt.y}
                  r={isSel ? 6 : 4.5}
                  fill={dotColor}
                  stroke={colors.card}
                  strokeWidth="2"
                  {...(Platform.OS === 'web'
                    ? ({ onClick: () => setSelectedPointIdx(pt.idx) } as Record<string, unknown>)
                    : { onPress: () => setSelectedPointIdx(pt.idx) })}
                />
              );
            })}

            <SvgText
              x={PAD_LEFT}
              y={CHART_HEIGHT - 8}
              fontSize={SVG_TEXT_SIZE}
              fill={colors.textMuted}
              textAnchor="start"
            >
              {formatShortLabDate(activeSeries.points[0].recordedAt)}
            </SvgText>
            <SvgText
              x={CHART_WIDTH - PAD_RIGHT}
              y={CHART_HEIGHT - 8}
              fontSize={SVG_TEXT_SIZE}
              fill={colors.textMuted}
              textAnchor="end"
            >
              {formatShortLabDate(activeSeries.points[activeSeries.points.length - 1].recordedAt)}
            </SvgText>
          </Svg>

          {activePoint ? (
            <View
              style={[
                styles.pointBox,
                {
                  backgroundColor: colors.card,
                  borderRadius: radii.lg,
                  padding: spacing.md,
                },
              ]}
            >
              <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                <ThemedText variant="small" color="text" style={editorialType.rowTitle}>
                  {activePoint.valueText}
                  {activePoint.unit ? ` ${activePoint.unit}` : ''}
                </ThemedText>
                <Badge
                  label={
                    activePoint.isCriticalPanic
                      ? 'Critical'
                      : activePoint.abnormalFlag || 'Normal'
                  }
                  tone={
                    activePoint.isCriticalPanic
                      ? 'danger'
                      : activePoint.isAbnormal
                        ? 'warning'
                        : 'success'
                  }
                  size="sm"
                />
              </View>
              <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
                {formatShortLabDate(activePoint.recordedAt)}
                {activePoint.sourceLabel ? ` · ${activePoint.sourceLabel}` : ''}
              </ThemedText>
            </View>
          ) : null}
        </View>

        {/* Chronological Result History for Selected Biomarker */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.xl,
              padding: spacing.lg,
              gap: spacing.xs,
              ...(isDesktop ? { flex: 1 } : {}),
            },
          ]}
        >
          <ThemedText variant="body" color="text" style={[editorialType.sectionTitle, { marginBottom: spacing.xs }]}>
            Result History
          </ThemedText>
          {[...activeSeries.points].reverse().map((pt, idx, arr) => (
            <View
              key={pt.id}
              style={[
                styles.historyRow,
                {
                  borderBottomColor: colors.borderLight,
                  borderBottomWidth: idx < arr.length - 1 ? StyleSheet.hairlineWidth : 0,
                  paddingVertical: spacing.sm,
                  gap: spacing.sm,
                },
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <ThemedText variant="small" color="text" style={editorialType.rowTitle}>
                  {formatShortLabDate(pt.recordedAt)}
                </ThemedText>
                <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel} numberOfLines={1}>
                  {pt.sourceLabel ?? 'Diagnostic Lab'}
                </ThemedText>
              </View>
              <ThemedText variant="body" color="text" style={editorialType.actionLabel}>
                {pt.valueText}
                {pt.unit ? ` ${pt.unit}` : ''}
              </ThemedText>
              <Badge
                label={pt.isCriticalPanic ? 'Critical' : pt.abnormalFlag || 'Normal'}
                tone={
                  pt.isCriticalPanic ? 'danger' : pt.isAbnormal ? 'warning' : 'success'
                }
                size="sm"
              />
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pill: {},
  desktopSplit: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  card: {},
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowBaseline: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  pointBox: {
    gap: 4,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
