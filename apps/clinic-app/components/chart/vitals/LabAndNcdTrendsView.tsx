import React, { useEffect, useId, useMemo, useState } from 'react';
import { LayoutChangeEvent, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import {
  buildNcdRiskTrajectory,
  groupLabAnalyteTrends,
  type AnalyteTrendSeries,
  type NcdRiskBand,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { buildCleanNumericTicks, useResolvedThemeColors } from '../../../hooks/useResolvedThemeColors';
import {
  formatClinicDate,
  type ClinicLabOrderRecord,
  type NcdRiskAssessment,
} from '../../../services/clinicService';
import { useBreakpoint } from '../../../utils/useBreakpoint';
import { Badge, Chip, EmptyState, Icon, ThemedText, type BadgeVariant } from '../../ui';

export interface LabAndNcdTrendsViewProps {
  labOrders?: ClinicLabOrderRecord[] | null;
  ncdAssessments?: NcdRiskAssessment[] | null;
  latestNcdAssessment?: NcdRiskAssessment | null;
}

function bandBadgeVariant(band: NcdRiskBand): BadgeVariant {
  switch (band) {
    case 'BandE':
    case 'BandD':
      return 'emergency';
    case 'BandC':
      return 'urgent';
    case 'BandB':
      return 'warning';
    default:
      return 'routine';
  }
}

interface AnalyteChartProps {
  series: AnalyteTrendSeries;
}

function AnalyteSvgChart({ series }: AnalyteChartProps) {
  const { isCompact } = useBreakpoint();
  const resolved = useResolvedThemeColors();
  const gradientId = useId().replace(/:/g, '_') + '_labGrad';
  const [width, setWidth] = useState(600);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const height = isCompact ? 220 : 250;
  const padL = 52;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const chartW = Math.max(260, width);
  const plotW = Math.max(20, chartW - padL - padR);
  const plotH = Math.max(20, height - padT - padB);
  const bottomY = padT + plotH;

  if (series.points.length === 0) return null;

  const vals = series.points.map((p) => p.value);
  const bounds = [
    ...vals,
    ...(series.referenceLow !== null ? [series.referenceLow] : []),
    ...(series.referenceHigh !== null ? [series.referenceHigh] : []),
  ];
  const rawMin = Math.min(...bounds);
  const rawMax = Math.max(...bounds);
  const span = Math.max(1, rawMax - rawMin);
  const yMin = Math.max(0, rawMin - span * 0.12);
  const yMax = rawMax + span * 0.12;
  const yRange = Math.max(0.1, yMax - yMin);

  const toY = (v: number) => padT + plotH - ((v - yMin) / yRange) * plotH;

  const pts = series.points.map((p, idx) => ({
    idx,
    x:
      series.points.length > 1
        ? padL + (idx / (series.points.length - 1)) * plotW
        : padL + plotW / 2,
    y: toY(p.value),
    point: p,
  }));

  const linePath =
    pts.length === 1
      ? `M ${padL} ${pts[0].y} L ${padL + plotW} ${pts[0].y}`
      : pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

  const areaPath =
    pts.length > 1
      ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${bottomY} L ${pts[0].x.toFixed(1)} ${bottomY} Z`
      : '';

  const ticks = buildCleanNumericTicks(yMax, { tickCount: 4, minValue: yMin }).map((t) => ({
    ...t,
    y: padT + plotH - t.ratio * plotH,
  }));

  const refBandTop =
    series.referenceHigh !== null ? Math.max(padT, Math.min(bottomY, toY(series.referenceHigh))) : null;
  const refBandBottom =
    series.referenceLow !== null ? Math.max(padT, Math.min(bottomY, toY(series.referenceLow))) : null;

  const activePt = activeIdx !== null && pts[activeIdx] ? pts[activeIdx] : null;
  const step = pts.length > 8 ? Math.ceil(pts.length / 5) : 1;

  return (
    <View
      onLayout={(e: LayoutChangeEvent) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && Math.abs(w - width) > 2) setWidth(w);
      }}
      style={[styles.svgBox, { height }]}
    >
      <Svg width={chartW} height={height}>
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={resolved.primaryLight} stopOpacity="0.6" />
            <Stop offset="100%" stopColor={resolved.primaryLight} stopOpacity="0.05" />
          </LinearGradient>
        </Defs>

        {refBandTop !== null && refBandBottom !== null && refBandBottom > refBandTop ? (
          <Rect
            x={padL}
            y={refBandTop}
            width={plotW}
            height={refBandBottom - refBandTop}
            fill={resolved.routineBg}
            opacity={0.5}
          />
        ) : null}

        {ticks.map((t, i) => (
          <G key={`lab-grid-${i}`}>
            <Line
              x1={padL}
              y1={t.y}
              x2={padL + plotW}
              y2={t.y}
              stroke={resolved.borderLight}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
            <SvgText
              x={padL - 8}
              y={t.y + 4}
              textAnchor="end"
              fill={resolved.textMuted}
              fontSize={theme.fontSizes.xs}
            >
              {t.label}
            </SvgText>
          </G>
        ))}

        {areaPath ? <Path d={areaPath} fill={`url(#${gradientId})`} /> : null}
        <Path
          d={linePath}
          fill="none"
          stroke={resolved.primary}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {pts.map((p) => {
          const fill = p.point.isCriticalPanic
            ? resolved.emergency
            : p.point.isAbnormal
              ? resolved.warning
              : resolved.surface;
          const stroke = p.point.isCriticalPanic
            ? resolved.emergency
            : p.point.isAbnormal
              ? resolved.warning
              : resolved.primary;
          return (
            <Circle
              key={`lab-pt-${p.idx}`}
              cx={p.x}
              cy={p.y}
              r={activeIdx === p.idx ? 6.5 : 4.5}
              fill={fill}
              stroke={stroke}
              strokeWidth={2}
            />
          );
        })}

        {pts.map((p, i) => {
          if (i % step !== 0 && i !== pts.length - 1) return null;
          return (
            <SvgText
              key={`lab-x-${p.idx}`}
              x={p.x}
              y={height - padB + 18}
              textAnchor="middle"
              fill={resolved.textMuted}
              fontSize={theme.fontSizes.xs}
            >
              {formatClinicDate(p.point.recordedAt)}
            </SvgText>
          );
        })}
      </Svg>

      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        {pts.map((p) => {
          const hitW = pts.length > 1 ? plotW / (pts.length - 1) : plotW;
          return (
            <Pressable
              key={`lab-hit-${p.idx}`}
              style={[
                styles.hitBox,
                {
                  left: Math.max(padL, p.x - hitW / 2),
                  top: padT,
                  width: Math.max(20, hitW),
                  height: plotH + padB,
                },
              ]}
              onPress={() => setActiveIdx(p.idx)}
              onHoverIn={() => setActiveIdx(p.idx)}
              onHoverOut={() => setActiveIdx(null)}
            />
          );
        })}
      </View>

      {activePt ? (
        <View
          pointerEvents="none"
          style={[
            styles.tooltip,
            {
              left: Math.min(chartW - 180, Math.max(padL, activePt.x - 75)),
              top: 4,
            },
          ]}
        >
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            {formatClinicDate(activePt.point.recordedAt)}
          </ThemedText>
          <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
            {activePt.point.valueText} {activePt.point.unit || ''}
          </ThemedText>
          {activePt.point.abnormalFlag ? (
            <Badge
              label={activePt.point.isCriticalPanic ? 'CRITICAL PANIC' : activePt.point.abnormalFlag}
              variant={
                activePt.point.isCriticalPanic
                  ? 'emergency'
                  : activePt.point.isAbnormal
                    ? 'warning'
                    : 'routine'
              }
              size="xs"
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export default function LabAndNcdTrendsView({
  labOrders,
  ncdAssessments,
  latestNcdAssessment,
}: LabAndNcdTrendsViewProps) {
  const resolved = useResolvedThemeColors();
  const [multiPointOnly, setMultiPointOnly] = useState(false);
  const [selectedAnalyteKey, setSelectedAnalyteKey] = useState<string>('');
  const [ncdChartWidth, setNcdChartWidth] = useState(600);

  const allLabSeries = useMemo(
    () =>
      groupLabAnalyteTrends(
        { clinicLabOrders: labOrders ?? [] },
        { minPoints: 1 }
      ),
    [labOrders]
  );

  const visibleSeries = useMemo(
    () => (multiPointOnly ? allLabSeries.filter((s) => s.hasPlottableTrend) : allLabSeries),
    [allLabSeries, multiPointOnly]
  );

  useEffect(() => {
    if (visibleSeries.length === 0) {
      setSelectedAnalyteKey('');
      return;
    }
    setSelectedAnalyteKey((curr) =>
      curr && visibleSeries.some((s) => s.analyteKey === curr)
        ? curr
        : visibleSeries[0].analyteKey
    );
  }, [visibleSeries]);

  const activeSeries =
    visibleSeries.find((s) => s.analyteKey === selectedAnalyteKey) ?? visibleSeries[0] ?? null;

  const ncdTrajectory = useMemo(() => {
    const merged: NcdRiskAssessment[] = [...(ncdAssessments ?? [])];
    if (latestNcdAssessment && !merged.some((a) => a.id === latestNcdAssessment.id)) {
      merged.push(latestNcdAssessment);
    }
    const normalizedInputs = merged.map((a) => ({
      ...a,
      riskBand: a.riskBand ?? 'BandA',
    }));
    return buildNcdRiskTrajectory(normalizedInputs);
  }, [ncdAssessments, latestNcdAssessment]);

  const hasLabData = allLabSeries.length > 0;
  const hasNcdData = ncdTrajectory.points.length > 0;

  if (!hasLabData && !hasNcdData) {
    return (
      <EmptyState
        icon="lab"
        title="No Lab Biomarkers or NCD Assessments"
        description="Quantitative lab observations and PhilPEN NCD risk assessments will appear here once recorded."
      />
    );
  }

  return (
    <View style={styles.container}>
      {/* Section 1: Quantitative Lab Biomarker Trends */}
      {hasLabData ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.headerTitleGroup}>
              <Icon name="lab" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="h3" color={theme.colors.text}>
                Quantitative Lab Biomarker Trends
              </ThemedText>
            </View>
            <Chip
              label="Multi-Point Trends Only (>=2)"
              active={multiPointOnly}
              size="sm"
              icon="filter"
              onPress={() => setMultiPointOnly((v) => !v)}
            />
          </View>

          {visibleSeries.length === 0 ? (
            <EmptyState
              icon="lab"
              title="No Multi-Point Analytes Yet"
              description="Toggle off the multi-point filter to view single-reading lab parameters."
              actionTitle="Show All Analytes"
              onAction={() => setMultiPointOnly(false)}
            />
          ) : (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.analyteChips}
              >
                {visibleSeries.map((s) => (
                  <Chip
                    key={s.analyteKey}
                    label={`${s.analyteName}: ${s.latestValue}${s.unit ? ` ${s.unit}` : ''}`}
                    active={activeSeries?.analyteKey === s.analyteKey}
                    tone={
                      s.isLatestCriticalPanic
                        ? 'danger'
                        : s.isLatestAbnormal
                          ? 'warning'
                          : 'primary'
                    }
                    count={s.points.length}
                    size="sm"
                    onPress={() => setSelectedAnalyteKey(s.analyteKey)}
                  />
                ))}
              </ScrollView>

              {activeSeries ? (
                <View style={styles.analyteDetailBox}>
                  <View style={styles.analyteMetaHeader}>
                    <View>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        {activeSeries.analyteName}
                        {activeSeries.analyteCode ? ` (${activeSeries.analyteCode})` : ''}
                      </ThemedText>
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        {activeSeries.referenceRangeText
                          ? `Reference: ${activeSeries.referenceRangeText}`
                          : activeSeries.referenceLow !== null && activeSeries.referenceHigh !== null
                            ? `Reference: ${activeSeries.referenceLow}–${activeSeries.referenceHigh} ${activeSeries.unit || ''}`
                            : 'No reference range specified'}
                      </ThemedText>
                    </View>
                    <View style={styles.analyteBadges}>
                      <Badge
                        label={`Latest: ${activeSeries.latestValue}${activeSeries.unit ? ` ${activeSeries.unit}` : ''}`}
                        variant={
                          activeSeries.isLatestCriticalPanic
                            ? 'emergency'
                            : activeSeries.isLatestAbnormal
                              ? 'warning'
                              : 'routine'
                        }
                        size="sm"
                      />
                      {activeSeries.delta !== null ? (
                        <Badge
                          label={`Delta: ${activeSeries.delta > 0 ? '+' : ''}${activeSeries.delta}${
                            activeSeries.deltaPercent !== null
                              ? ` (${activeSeries.deltaPercent > 0 ? '+' : ''}${activeSeries.deltaPercent}%)`
                              : ''
                          }`}
                          variant="info"
                          size="sm"
                        />
                      ) : null}
                    </View>
                  </View>

                  <AnalyteSvgChart series={activeSeries} />

                  <View style={styles.historyList}>
                    {[...activeSeries.points].reverse().map((pt) => (
                      <View key={pt.id} style={styles.historyRow}>
                        <ThemedText variant="small" color={theme.colors.textSecondary}>
                          {formatClinicDate(pt.recordedAt)}
                          {pt.sourceLabel ? ` • ${pt.sourceLabel}` : ''}
                        </ThemedText>
                        <View style={styles.historyRight}>
                          <ThemedText variant="smallBold" color={theme.colors.text}>
                            {pt.valueText} {pt.unit || ''}
                          </ThemedText>
                          <Badge
                            label={
                              pt.isCriticalPanic
                                ? 'CRITICAL'
                                : pt.abnormalFlag || (pt.isAbnormal ? 'Abnormal' : 'Normal')
                            }
                            variant={
                              pt.isCriticalPanic
                                ? 'emergency'
                                : pt.isAbnormal
                                  ? 'warning'
                                  : 'routine'
                            }
                            size="xs"
                          />
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {/* Section 2: Cardiometabolic / PhilPEN NCD Risk Trajectory */}
      {hasNcdData ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.headerTitleGroup}>
              <Icon name="heartHandshake" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="h3" color={theme.colors.text}>
                PhilPEN Cardiometabolic &amp; NCD Risk Trajectory
              </ThemedText>
            </View>
            {ncdTrajectory.latest ? (
              <View style={styles.analyteBadges}>
                <Badge
                  label={`${ncdTrajectory.latest.riskBandLabel} (${ncdTrajectory.latest.riskScorePercent}%)`}
                  variant={bandBadgeVariant(ncdTrajectory.latest.riskBand)}
                  size="sm"
                />
                {ncdTrajectory.bandTransition ? (
                  <Badge label={ncdTrajectory.bandTransition} variant="info" size="sm" />
                ) : null}
                {ncdTrajectory.riskScoreDelta !== null ? (
                  <Badge
                    label={`Score ${ncdTrajectory.riskScoreDelta > 0 ? '+' : ''}${ncdTrajectory.riskScoreDelta}%`}
                    variant={ncdTrajectory.riskScoreDelta > 0 ? 'warning' : 'success'}
                    size="sm"
                  />
                ) : null}
              </View>
            ) : null}
          </View>

          {/* Risk Score SVG Trajectory */}
          {(() => {
            const pts = ncdTrajectory.points;
            const chartH = 190;
            const padL = 44;
            const padR = 20;
            const padT = 18;
            const padB = 32;
            const w = Math.max(260, ncdChartWidth);
            const plotW = Math.max(20, w - padL - padR);
            const plotH = Math.max(20, chartH - padT - padB);
            const maxPct = Math.max(50, ...pts.map((p) => p.riskScorePercent));
            const toY = (pct: number) => padT + plotH - (pct / maxPct) * plotH;

            const coords = pts.map((p, idx) => ({
              idx,
              x: pts.length > 1 ? padL + (idx / (pts.length - 1)) * plotW : padL + plotW / 2,
              y: toY(p.riskScorePercent),
              point: p,
            }));

            const pathStr =
              coords.length === 1
                ? `M ${padL} ${coords[0].y} L ${padL + plotW} ${coords[0].y}`
                : coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
            const ncdStep = coords.length > 6 ? Math.ceil(coords.length / 5) : 1;

            return (
              <View
                onLayout={(e: LayoutChangeEvent) => {
                  const nextW = e.nativeEvent.layout.width;
                  if (nextW > 0 && Math.abs(nextW - ncdChartWidth) > 2) setNcdChartWidth(nextW);
                }}
                style={[styles.svgBox, { height: chartH }]}
              >
                <Svg width={w} height={chartH}>
                  {[0, 10, 20, 30, 40].map((val) => {
                    const y = toY(val);
                    return (
                      <G key={`ncd-grid-${val}`}>
                        <Line
                          x1={padL}
                          y1={y}
                          x2={padL + plotW}
                          y2={y}
                          stroke={resolved.borderLight}
                          strokeDasharray="4 4"
                          strokeWidth={1}
                        />
                        <SvgText
                          x={padL - 8}
                          y={y + 4}
                          textAnchor="end"
                          fill={resolved.textMuted}
                          fontSize={theme.fontSizes.xs}
                        >
                          {val}%
                        </SvgText>
                      </G>
                    );
                  })}

                  <Path
                    d={pathStr}
                    fill="none"
                    stroke={resolved.primary}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />

                  {coords.map((c, i) => {
                    const dotColor =
                      c.point.riskBand === 'BandD' || c.point.riskBand === 'BandE'
                        ? resolved.emergency
                        : c.point.riskBand === 'BandC'
                          ? resolved.urgent
                          : c.point.riskBand === 'BandB'
                            ? resolved.warning
                            : resolved.routine;
                    return (
                      <G key={`ncd-pt-${c.point.id}`}>
                        <Circle
                          cx={c.x}
                          cy={c.y}
                          r={5.5}
                          fill={dotColor}
                          stroke={resolved.surface}
                          strokeWidth={1.5}
                        />
                        {i % ncdStep === 0 || i === coords.length - 1 ? (
                          <SvgText
                            x={c.x}
                            y={chartH - padB + 18}
                            textAnchor="middle"
                            fill={resolved.textMuted}
                            fontSize={theme.fontSizes.xs}
                          >
                            {formatClinicDate(c.point.recordedAt)}
                          </SvgText>
                        ) : null}
                      </G>
                    );
                  })}
                </Svg>
              </View>
            );
          })()}

          {/* Serial FBS & Total Cholesterol Curves */}
          {(() => {
            const fbsPts = ncdTrajectory.points.filter(
              (p): p is typeof p & { fastingBloodSugarMgDl: number } =>
                p.fastingBloodSugarMgDl !== null
            );
            const cholPts = ncdTrajectory.points.filter(
              (p): p is typeof p & { totalCholesterolMgDl: number } =>
                p.totalCholesterolMgDl !== null
            );
            if (fbsPts.length === 0 && cholPts.length === 0) return null;

            const renderMiniCurve = (
              title: string,
              unit: string,
              items: Array<{ id: string; recordedAt: string; val: number }>,
              thresholdVal: number,
              color: string
            ) => {
              if (items.length === 0) return null;
              const h = 120;
              const padL = 40;
              const padR = 16;
              const padT = 14;
              const padB = 26;
              const w = Math.max(220, Math.floor((ncdChartWidth - theme.spacing.md) / 2));
              const plotW = Math.max(20, w - padL - padR);
              const plotH = Math.max(20, h - padT - padB);
              const vals = items.map((i) => i.val);
              const minV = Math.max(0, Math.min(...vals, thresholdVal) * 0.85);
              const maxV = Math.max(...vals, thresholdVal) * 1.15;
              const toY = (v: number) =>
                padT + plotH - ((v - minV) / Math.max(1, maxV - minV)) * plotH;
              const pts = items.map((item, idx) => ({
                ...item,
                x: items.length > 1 ? padL + (idx / (items.length - 1)) * plotW : padL + plotW / 2,
                y: toY(item.val),
              }));
              const pathStr =
                pts.length === 1
                  ? `M ${padL} ${pts[0].y} L ${padL + plotW} ${pts[0].y}`
                  : pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
              const miniStep = pts.length > 4 ? Math.ceil(pts.length / 4) : 1;
              const latest = items[items.length - 1];

              return (
                <View style={styles.ncdMiniChartCard}>
                  <View style={styles.ncdPointTop}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {title}
                    </ThemedText>
                    <Badge
                      label={`${latest.val} ${unit}`}
                      variant={latest.val >= thresholdVal ? 'warning' : 'routine'}
                      size="xs"
                    />
                  </View>
                  <Svg width={w} height={h}>
                    <Line
                      x1={padL}
                      y1={toY(thresholdVal)}
                      x2={padL + plotW}
                      y2={toY(thresholdVal)}
                      stroke={resolved.warning}
                      strokeDasharray="4 4"
                      strokeWidth={1.25}
                    />
                    <SvgText
                      x={padL - 6}
                      y={toY(thresholdVal) + 4}
                      textAnchor="end"
                      fill={resolved.textMuted}
                      fontSize={theme.fontSizes.xs}
                    >
                      {thresholdVal}
                    </SvgText>
                    <Path d={pathStr} fill="none" stroke={color} strokeWidth={2.25} strokeLinecap="round" />
                    {pts.map((p, i) => (
                      <G key={`${title}-${p.id}`}>
                        <Circle
                          cx={p.x}
                          cy={p.y}
                          r={4}
                          fill={p.val >= thresholdVal ? resolved.warning : color}
                          stroke={resolved.surface}
                          strokeWidth={1.5}
                        />
                        {i % miniStep === 0 || i === pts.length - 1 ? (
                          <SvgText
                            x={p.x}
                            y={h - padB + 14}
                            textAnchor="middle"
                            fill={resolved.textMuted}
                            fontSize={theme.fontSizes.xs}
                          >
                            {formatClinicDate(p.recordedAt)}
                          </SvgText>
                        ) : null}
                      </G>
                    ))}
                  </Svg>
                </View>
              );
            };

            return (
              <View style={styles.ncdMiniChartsRow}>
                {fbsPts.length > 0
                  ? renderMiniCurve(
                      'Serial FBS Trajectory',
                      'mg/dL',
                      fbsPts.map((p) => ({
                        id: p.id,
                        recordedAt: p.recordedAt,
                        val: p.fastingBloodSugarMgDl,
                      })),
                      126,
                      resolved.primary
                    )
                  : null}
                {cholPts.length > 0
                  ? renderMiniCurve(
                      'Serial Total Cholesterol',
                      'mg/dL',
                      cholPts.map((p) => ({
                        id: p.id,
                        recordedAt: p.recordedAt,
                        val: p.totalCholesterolMgDl,
                      })),
                      200,
                      resolved.info
                    )
                  : null}
              </View>
            );
          })()}

          {/* Serial FBS & Cholesterol Summary */}
          <View style={styles.ncdHistoryGrid}>
            {ncdTrajectory.points.map((pt) => (
              <View key={`ncd-card-${pt.id}`} style={styles.ncdPointCard}>
                <View style={styles.ncdPointTop}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {formatClinicDate(pt.recordedAt)}
                  </ThemedText>
                  <Badge
                    label={`${pt.riskScorePercent}% (${pt.riskBand})`}
                    variant={bandBadgeVariant(pt.riskBand)}
                    size="xs"
                  />
                </View>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  FBS: {pt.fastingBloodSugarMgDl != null ? `${pt.fastingBloodSugarMgDl} mg/dL` : '—'} • Total Chol:{' '}
                  {pt.totalCholesterolMgDl != null ? `${pt.totalCholesterolMgDl} mg/dL` : '—'}
                </ThemedText>
              </View>
            ))}
          </View>

          {/* Modifiable Risk-Factor Delta Checklist */}
          {ncdTrajectory.factorDeltas.length > 0 ? (
            <View style={styles.factorsBox}>
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Modifiable Risk-Factor Changes (Earliest vs Latest)
              </ThemedText>
              {ncdTrajectory.factorDeltas.map((fd) => (
                <View key={fd.key} style={styles.factorRow}>
                  <ThemedText variant="small" color={theme.colors.text} style={styles.flexOne}>
                    {fd.label}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {fd.earliestValue} → {fd.latestValue}
                  </ThemedText>
                  <Badge
                    label={
                      fd.status === 'improved'
                        ? 'Improved'
                        : fd.status === 'worsened'
                          ? 'Worsened'
                          : 'Unchanged'
                    }
                    variant={
                      fd.status === 'improved'
                        ? 'success'
                        : fd.status === 'worsened'
                          ? 'warning'
                          : 'neutral'
                    }
                    size="xs"
                  />
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  analyteChips: {
    gap: theme.spacing.xs,
  },
  analyteDetailBox: {
    gap: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  analyteMetaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  analyteBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  svgBox: {
    position: 'relative',
    width: '100%',
  },
  hitBox: {
    position: 'absolute',
    backgroundColor: theme.colors.transparent,
  },
  tooltip: {
    position: 'absolute',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    padding: theme.spacing.sm,
    gap: 2,
    minWidth: 150,
    ...theme.shadows.md,
  },
  historyList: {
    gap: theme.spacing.xs,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  historyRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  ncdHistoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  ncdMiniChartsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  ncdMiniChartCard: {
    flexGrow: 1,
    flexBasis: '48%',
    minWidth: 240,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  ncdPointCard: {
    flexGrow: 1,
    flexBasis: '48%',
    minWidth: 230,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.sm,
    gap: 2,
  },
  ncdPointTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  factorsBox: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  factorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
});
