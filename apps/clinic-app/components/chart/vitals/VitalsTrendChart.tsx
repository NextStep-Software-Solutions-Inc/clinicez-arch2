import React, { useId, useMemo, useState } from 'react';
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
  computeMetricSummaryStats,
  getMetricReferenceZones,
  getReadingMetricValue,
  getTrendEligibleReadings,
  PLOTTABLE_VITAL_METRICS,
  type NormalizedVitalReading,
  type VitalTrendMetricKey,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { buildCleanNumericTicks, useResolvedThemeColors } from '../../../hooks/useResolvedThemeColors';
import { formatClinicDate, formatClinicDateTime } from '../../../services/clinicService';
import { useBreakpoint } from '../../../utils/useBreakpoint';
import { Badge, Button, Chip, EmptyState, Select, ThemedText } from '../../ui';

export interface VitalsTrendChartProps {
  readings: ReadonlyArray<NormalizedVitalReading>;
  selectedMetric: VitalTrendMetricKey;
  onSelectMetric: (metric: VitalTrendMetricKey) => void;
  includePeriProcedural: boolean;
  ageYears?: number;
  onSelectReading?: (reading: NormalizedVitalReading) => void;
  initialOverlayMetric?: VitalTrendMetricKey | '';
}

const METRIC_META: Record<
  VitalTrendMetricKey,
  { label: string; shortLabel: string; unit: string; decimals: number }
> = {
  bloodPressure: { label: 'Blood Pressure (SBP / DBP)', shortLabel: 'Blood Pressure', unit: 'mmHg', decimals: 0 },
  systolicBp: { label: 'Systolic BP', shortLabel: 'Systolic BP', unit: 'mmHg', decimals: 0 },
  diastolicBp: { label: 'Diastolic BP', shortLabel: 'Diastolic BP', unit: 'mmHg', decimals: 0 },
  meanArterialPressure: { label: 'Mean Arterial Pressure', shortLabel: 'MAP', unit: 'mmHg', decimals: 0 },
  pulsePressure: { label: 'Pulse Pressure', shortLabel: 'Pulse Press.', unit: 'mmHg', decimals: 0 },
  heartRateBpm: { label: 'Heart Rate', shortLabel: 'Heart Rate', unit: 'bpm', decimals: 0 },
  respiratoryRate: { label: 'Respiratory Rate', shortLabel: 'Resp. Rate', unit: 'cpm', decimals: 0 },
  temperatureCelsius: { label: 'Temperature', shortLabel: 'Temp', unit: '°C', decimals: 1 },
  oxygenSaturationPercent: { label: 'Oxygen Saturation (SpO2)', shortLabel: 'SpO2', unit: '%', decimals: 0 },
  weightKg: { label: 'Weight', shortLabel: 'Weight', unit: 'kg', decimals: 1 },
  bmi: { label: 'Body Mass Index (BMI)', shortLabel: 'BMI', unit: 'kg/m²', decimals: 1 },
  bloodGlucoseMgDl: { label: 'Blood Glucose', shortLabel: 'Glucose', unit: 'mg/dL', decimals: 0 },
  sleepDurationMinutes: { label: 'Sleep Duration', shortLabel: 'Sleep', unit: 'min', decimals: 0 },
  zScoreWeightForAge: { label: 'WHO Weight-for-Age Z', shortLabel: 'WFA Z-Score', unit: 'SD', decimals: 2 },
  zScoreLengthForAge: { label: 'WHO Length-for-Age Z', shortLabel: 'LFA Z-Score', unit: 'SD', decimals: 2 },
  zScoreWeightForLength: { label: 'WHO Weight-for-Length Z', shortLabel: 'WFL Z-Score', unit: 'SD', decimals: 2 },
  waistCircumferenceCm: { label: 'Waist Circumference', shortLabel: 'Waist', unit: 'cm', decimals: 1 },
  waistToHipRatio: { label: 'Waist-to-Hip Ratio', shortLabel: 'WHR', unit: 'ratio', decimals: 2 },
  headCircumferenceCm: { label: 'Head Circumference', shortLabel: 'Head Circ.', unit: 'cm', decimals: 1 },
  midUpperArmCircumferenceCm: { label: 'MUAC', shortLabel: 'MUAC', unit: 'cm', decimals: 1 },
};

const CORE_METRICS: VitalTrendMetricKey[] = [
  'bloodPressure',
  'heartRateBpm',
  'temperatureCelsius',
  'oxygenSaturationPercent',
  'respiratoryRate',
  'weightKg',
  'bmi',
  'bloodGlucoseMgDl',
];

export default function VitalsTrendChart({
  readings,
  selectedMetric,
  onSelectMetric,
  includePeriProcedural,
  ageYears,
  onSelectReading,
  initialOverlayMetric = '',
}: VitalsTrendChartProps) {
  const { isCompact } = useBreakpoint();
  const resolved = useResolvedThemeColors();
  const gradientId = useId().replace(/:/g, '_') + '_vitalArea';
  const [containerWidth, setContainerWidth] = useState(640);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [overlayMetric, setOverlayMetric] = useState<VitalTrendMetricKey | ''>(initialOverlayMetric);

  const isPediatric = ageYears !== undefined && ageYears < 18;
  const chartHeight = isCompact ? 260 : 320;

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - containerWidth) > 2) {
      setContainerWidth(w);
    }
  };

  const eligibleChrono = useMemo(() => {
    return getTrendEligibleReadings(readings, { includePeriProcedural }).sort(
      (a, b) => a.timestampMs - b.timestampMs
    );
  }, [readings, includePeriProcedural]);

  // Show core metrics plus any extra plottable metric from PLOTTABLE_VITAL_METRICS that has >= 1 data point
  const availableMetrics = useMemo(() => {
    const coreSet = new Set<VitalTrendMetricKey>(CORE_METRICS);
    const list: VitalTrendMetricKey[] = [...CORE_METRICS];
    for (const metric of PLOTTABLE_VITAL_METRICS) {
      if (coreSet.has(metric)) continue;
      if (metric === 'systolicBp' || metric === 'diastolicBp') continue;
      if (eligibleChrono.some((r) => getReadingMetricValue(r, metric) !== null)) {
        list.push(metric);
      }
    }
    return list;
  }, [eligibleChrono]);

  const seriesReadings = useMemo(() => {
    return eligibleChrono.filter((r) => {
      if (selectedMetric === 'bloodPressure') {
        return r.systolicBp != null && r.diastolicBp != null;
      }
      return getReadingMetricValue(r, selectedMetric) !== null;
    });
  }, [eligibleChrono, selectedMetric]);

  const stats = useMemo(
    () =>
      computeMetricSummaryStats(readings, selectedMetric, {
        includePeriProcedural,
        ageYears,
        glucoseContext: 'random',
        isPediatric,
      }),
    [readings, selectedMetric, includePeriProcedural, ageYears, isPediatric]
  );

  const overlayOptions = useMemo(() => {
    return [
      { label: 'None (Single Metric)', value: '' },
      ...PLOTTABLE_VITAL_METRICS.filter(
        (m) =>
          m !== selectedMetric &&
          !(selectedMetric === 'bloodPressure' && (m === 'systolicBp' || m === 'diastolicBp')) &&
          eligibleChrono.some((r) => getReadingMetricValue(r, m) !== null)
      ).map((m) => ({
        label: METRIC_META[m].label,
        value: m,
      })),
    ];
  }, [eligibleChrono, selectedMetric]);

  const activeOverlay =
    overlayMetric && overlayMetric !== selectedMetric ? overlayMetric : null;

  const referenceZones = useMemo(
    () =>
      getMetricReferenceZones(selectedMetric, {
        ageYears,
        glucoseContext: 'random',
      }),
    [selectedMetric, ageYears]
  );

  const meta = METRIC_META[selectedMetric];
  const paddingLeft = isCompact ? 46 : 56;
  const paddingRight = activeOverlay ? (isCompact ? 46 : 56) : 20;
  const paddingTop = 24;
  const paddingBottom = 38;
  const chartWidth = Math.max(280, containerWidth);
  const plotWidth = Math.max(20, chartWidth - paddingLeft - paddingRight);
  const plotHeight = Math.max(20, chartHeight - paddingTop - paddingBottom);
  const bottomY = paddingTop + plotHeight;

  const chartGeometry = useMemo(() => {
    if (seriesReadings.length === 0) return null;

    const primaryVals: number[] = [];
    const secondaryVals: number[] = [];
    for (const r of seriesReadings) {
      if (selectedMetric === 'bloodPressure') {
        if (r.systolicBp != null) primaryVals.push(r.systolicBp);
        if (r.diastolicBp != null) secondaryVals.push(r.diastolicBp);
      } else {
        const v = getReadingMetricValue(r, selectedMetric);
        if (v !== null) primaryVals.push(v);
      }
    }

    const normalZone = referenceZones.find((z) => z.level === 'routine');
    const allPrimary = [
      ...primaryVals,
      ...secondaryVals,
      ...(normalZone ? [normalZone.min, normalZone.max] : []),
    ];

    const rawMin = Math.min(...allPrimary);
    const rawMax = Math.max(...allPrimary);
    const padSpan = Math.max(1, (rawMax - rawMin) * 0.14);
    const yMin = selectedMetric.startsWith('zScore') ? Math.min(-3, rawMin - 0.5) : Math.max(0, Math.floor(rawMin - padSpan));
    const yMax = selectedMetric.startsWith('zScore') ? Math.max(3, rawMax + 0.5) : Math.ceil(rawMax + padSpan);
    const yRange = Math.max(1, yMax - yMin);

    const toY = (val: number) =>
      paddingTop + plotHeight - ((val - yMin) / yRange) * plotHeight;

    // Optional correlation overlay scale
    const overlayVals = activeOverlay
      ? seriesReadings
          .map((r) => getReadingMetricValue(r, activeOverlay))
          .filter((v): v is number => v !== null)
      : [];
    const rawOMin = overlayVals.length > 0 ? Math.min(...overlayVals) : 0;
    const rawOMax = overlayVals.length > 0 ? Math.max(...overlayVals) : 100;
    const oSpan = Math.max(0.05, rawOMax - rawOMin);
    const oPad = Math.max(oSpan * 0.12, activeOverlay?.startsWith('zScore') ? 0.5 : 0.05);
    const oMin = rawOMin >= 0 && !activeOverlay?.startsWith('zScore') ? Math.max(0, rawOMin - oPad) : rawOMin - oPad;
    const oMax = rawOMax + oPad;
    const oRange = Math.max(1e-6, oMax - oMin);
    const toOverlayY = (val: number) =>
      paddingTop + plotHeight - ((val - oMin) / oRange) * plotHeight;

    const points = seriesReadings.map((r, idx) => {
      const x =
        seriesReadings.length > 1
          ? paddingLeft + (idx / (seriesReadings.length - 1)) * plotWidth
          : paddingLeft + plotWidth / 2;
      const val =
        selectedMetric === 'bloodPressure'
          ? (r.systolicBp ?? 0)
          : (getReadingMetricValue(r, selectedMetric) ?? 0);
      const diaVal = selectedMetric === 'bloodPressure' ? (r.diastolicBp ?? null) : null;
      const ovVal = activeOverlay ? getReadingMetricValue(r, activeOverlay) : null;
      return {
        idx,
        x,
        y: toY(val),
        diaY: diaVal !== null ? toY(diaVal) : null,
        ovY: ovVal !== null ? toOverlayY(ovVal) : null,
        val,
        diaVal,
        ovVal,
        reading: r,
      };
    });

    const primaryPath =
      points.length === 1
        ? `M ${paddingLeft} ${points[0].y} L ${paddingLeft + plotWidth} ${points[0].y}`
        : points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

    const areaPath =
      selectedMetric !== 'bloodPressure' && points.length > 1
        ? `${primaryPath} L ${points[points.length - 1].x.toFixed(1)} ${bottomY} L ${points[0].x.toFixed(1)} ${bottomY} Z`
        : '';

    const diaPoints = points.filter((p) => p.diaY !== null);
    const diastolicPath =
      diaPoints.length > 1
        ? diaPoints
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.diaY!.toFixed(1)}`)
            .join(' ')
        : '';

    const ovPoints = points.filter((p) => p.ovY !== null);
    const overlayPath =
      ovPoints.length > 1
        ? ovPoints
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.ovY!.toFixed(1)}`)
            .join(' ')
        : '';

    const gridTicks = buildCleanNumericTicks(yMax, {
      tickCount: 5,
      minValue: yMin,
    }).map((t) => ({
      ...t,
      y: paddingTop + plotHeight - t.ratio * plotHeight,
    }));

    return {
      yMin,
      yMax,
      toY,
      normalZone,
      points,
      primaryPath,
      areaPath,
      diastolicPath,
      overlayPath,
      gridTicks,
      oMin,
      oMax,
    };
  }, [seriesReadings, selectedMetric, referenceZones, activeOverlay, paddingLeft, plotWidth, paddingTop, plotHeight, bottomY]);

  const activePoint =
    activeIndex !== null && chartGeometry?.points[activeIndex]
      ? chartGeometry.points[activeIndex]
      : null;

  const step =
    seriesReadings.length > 10 ? Math.ceil(seriesReadings.length / 5) : 1;

  return (
    <View style={styles.container} onLayout={handleLayout}>
      {/* Metric Selector Bar */}
      <View style={styles.controlsCard}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.metricChipsRow}
        >
          {availableMetrics.map((m) => (
            <Chip
              key={m}
              label={METRIC_META[m].shortLabel}
              active={selectedMetric === m}
              size="sm"
              onPress={() => {
                onSelectMetric(m);
                setActiveIndex(null);
              }}
            />
          ))}
        </ScrollView>

        <View style={styles.overlayRow}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            Correlation Overlay:
          </ThemedText>
          <View style={styles.overlaySelectWrap}>
            <Select
              value={overlayMetric}
              options={overlayOptions}
              onSelect={(v) => setOverlayMetric(v as VitalTrendMetricKey | '')}
              allowCustom={false}
              placeholder="Optional secondary metric..."
              modalTitle="Dual-Metric Correlation Overlay"
            />
          </View>
        </View>
      </View>

      {/* Chart Canvas */}
      <View style={styles.chartCard}>
        <View style={styles.chartHeader}>
          <View style={styles.titleBlock}>
            <ThemedText variant="h3" color={theme.colors.text}>
              {meta.label}
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {seriesReadings.length} point{seriesReadings.length === 1 ? '' : 's'}
              {stats.excludedPeriProceduralCount > 0
                ? ` • ${stats.excludedPeriProceduralCount} peri-procedural reading(s) excluded from baseline`
                : ''}
            </ThemedText>
          </View>
          <View style={styles.legendRow}>
            <Badge label={meta.shortLabel} variant="primary" size="xs" />
            {selectedMetric === 'bloodPressure' ? (
              <Badge label="Diastolic (mmHg)" variant="info" size="xs" />
            ) : null}
            {activeOverlay ? (
              <Badge
                label={`Overlay: ${METRIC_META[activeOverlay].shortLabel}`}
                variant="purple"
                size="xs"
              />
            ) : null}
          </View>
        </View>

        {!chartGeometry ? (
          <EmptyState
            icon="chart"
            title={`No ${meta.shortLabel} Data`}
            description="No readings match the selected time range and source filters."
          />
        ) : (
          <View style={[styles.svgWrapper, { height: chartHeight }]}>
            <Svg width={chartWidth} height={chartHeight}>
              <Defs>
                <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor={resolved.primaryLight} stopOpacity="0.65" />
                  <Stop offset="100%" stopColor={resolved.primaryLight} stopOpacity="0.05" />
                </LinearGradient>
              </Defs>

              {/* Shaded Clinical Target Zone */}
              {chartGeometry.normalZone
                ? (() => {
                    const zTop = Math.max(
                      paddingTop,
                      Math.min(bottomY, chartGeometry.toY(chartGeometry.normalZone.max))
                    );
                    const zBot = Math.max(
                      paddingTop,
                      Math.min(bottomY, chartGeometry.toY(chartGeometry.normalZone.min))
                    );
                    const zHeight = Math.max(0, zBot - zTop);
                    return zHeight > 0 ? (
                      <Rect
                        x={paddingLeft}
                        y={zTop}
                        width={plotWidth}
                        height={zHeight}
                        fill={resolved.routineBg}
                        opacity={0.45}
                      />
                    ) : null;
                  })()
                : null}

              {/* Gridlines */}
              {chartGeometry.gridTicks.map((t, i) => (
                <G key={`grid-${i}`}>
                  <Line
                    x1={paddingLeft}
                    y1={t.y}
                    x2={paddingLeft + plotWidth}
                    y2={t.y}
                    stroke={resolved.borderLight}
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                  <SvgText
                    x={paddingLeft - 8}
                    y={t.y + 4}
                    textAnchor="end"
                    fill={resolved.textMuted}
                    fontSize={theme.fontSizes.xs}
                  >
                    {t.label}
                  </SvgText>
                </G>
              ))}

              {/* Secondary Correlation Right Axis Labels */}
              {activeOverlay ? (
                <G>
                  <SvgText
                    x={paddingLeft + plotWidth + 8}
                    y={paddingTop + 8}
                    textAnchor="start"
                    fill={resolved.purple}
                    fontSize={theme.fontSizes.xs}
                  >
                    {METRIC_META[activeOverlay].decimals > 0
                      ? chartGeometry.oMax.toFixed(METRIC_META[activeOverlay].decimals)
                      : Math.round(chartGeometry.oMax)}
                  </SvgText>
                  <SvgText
                    x={paddingLeft + plotWidth + 8}
                    y={bottomY}
                    textAnchor="start"
                    fill={resolved.purple}
                    fontSize={theme.fontSizes.xs}
                  >
                    {METRIC_META[activeOverlay].decimals > 0
                      ? chartGeometry.oMin.toFixed(METRIC_META[activeOverlay].decimals)
                      : Math.round(chartGeometry.oMin)}
                  </SvgText>
                </G>
              ) : null}

              {/* Area Fill (single metric) */}
              {chartGeometry.areaPath ? (
                <Path d={chartGeometry.areaPath} fill={`url(#${gradientId})`} />
              ) : null}

              {/* Pulse Pressure Connectors for BP */}
              {selectedMetric === 'bloodPressure'
                ? chartGeometry.points.map((p) =>
                    p.diaY !== null ? (
                      <Line
                        key={`pp-${p.idx}`}
                        x1={p.x}
                        y1={p.y}
                        x2={p.x}
                        y2={p.diaY}
                        stroke={resolved.primaryBorder}
                        strokeWidth={2}
                      />
                    ) : null
                  )
                : null}

              {/* Diastolic Curve */}
              {chartGeometry.diastolicPath ? (
                <Path
                  d={chartGeometry.diastolicPath}
                  fill="none"
                  stroke={resolved.info}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {/* Primary Curve */}
              <Path
                d={chartGeometry.primaryPath}
                fill="none"
                stroke={resolved.primary}
                strokeWidth={2.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Secondary Correlation Overlay Curve */}
              {chartGeometry.overlayPath ? (
                <Path
                  d={chartGeometry.overlayPath}
                  fill="none"
                  stroke={resolved.purple}
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
              ) : null}

              {/* Crosshair */}
              {activePoint ? (
                <Line
                  x1={activePoint.x}
                  y1={paddingTop}
                  x2={activePoint.x}
                  y2={bottomY}
                  stroke={resolved.primary}
                  strokeDasharray="3 3"
                  strokeWidth={1.25}
                />
              ) : null}

              {/* Points */}
              {chartGeometry.points.map((p) => {
                const isSelected = activeIndex === p.idx;
                return (
                  <G key={`pts-${p.idx}`}>
                    <Circle
                      cx={p.x}
                      cy={p.y}
                      r={isSelected ? 6.5 : 4}
                      fill={isSelected ? resolved.primaryDark : resolved.surface}
                      stroke={resolved.primary}
                      strokeWidth={2}
                    />
                    {p.diaY !== null ? (
                      <Circle
                        cx={p.x}
                        cy={p.diaY}
                        r={isSelected ? 5.5 : 3.5}
                        fill={isSelected ? resolved.info : resolved.surface}
                        stroke={resolved.info}
                        strokeWidth={2}
                      />
                    ) : null}
                    {p.ovY !== null ? (
                      <Circle
                        cx={p.x}
                        cy={p.ovY}
                        r={3.5}
                        fill={resolved.purple}
                      />
                    ) : null}
                  </G>
                );
              })}

              {/* X-Axis Labels */}
              {chartGeometry.points.map((p, i) => {
                if (i % step !== 0 && i !== chartGeometry.points.length - 1) return null;
                return (
                  <SvgText
                    key={`x-${p.idx}`}
                    x={p.x}
                    y={chartHeight - paddingBottom + 18}
                    textAnchor="middle"
                    fill={resolved.textMuted}
                    fontSize={theme.fontSizes.xs}
                  >
                    {formatClinicDate(p.reading.recordedAt)}
                  </SvgText>
                );
              })}
            </Svg>

            {/* Cross-Platform Hit Overlays */}
            <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
              {chartGeometry.points.map((p) => {
                const hitW =
                  chartGeometry.points.length > 1
                    ? plotWidth / (chartGeometry.points.length - 1)
                    : plotWidth;
                return (
                  <Pressable
                    key={`hit-${p.idx}`}
                    style={[
                      styles.hitBox,
                      {
                        left: Math.max(paddingLeft, p.x - hitW / 2),
                        top: paddingTop,
                        width: Math.max(22, hitW),
                        height: plotHeight + paddingBottom,
                      },
                    ]}
                    onPress={() => setActiveIndex(p.idx)}
                    onHoverIn={() => setActiveIndex(p.idx)}
                  />
                );
              })}
            </View>

            {/* Interactive Tooltip */}
            {activePoint ? (
              <View
                style={[
                  styles.tooltip,
                  {
                    left: Math.min(
                      chartWidth - 210,
                      Math.max(paddingLeft, activePoint.x - 95)
                    ),
                    top: 4,
                  },
                ]}
              >
                <View style={styles.tooltipTop}>
                  <ThemedText variant="captionBold" color={theme.colors.text}>
                    {formatClinicDateTime(activePoint.reading.recordedAt)}
                  </ThemedText>
                  <Badge
                    label={activePoint.reading.sourceLabel}
                    variant={activePoint.reading.isPeriProcedural ? 'warning' : 'routine'}
                    size="xs"
                  />
                </View>
                <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
                  {selectedMetric === 'bloodPressure' && activePoint.diaVal !== null
                    ? `${activePoint.val}/${activePoint.diaVal} mmHg`
                    : `${meta.decimals > 0 ? activePoint.val.toFixed(meta.decimals) : activePoint.val} ${meta.unit}`}
                </ThemedText>
                {activeOverlay && activePoint.ovVal !== null ? (
                  <ThemedText variant="caption" color={theme.colors.purpleText}>
                    {METRIC_META[activeOverlay].shortLabel}: {activePoint.ovVal}{' '}
                    {METRIC_META[activeOverlay].unit}
                  </ThemedText>
                ) : null}
                {onSelectReading ? (
                  <Button
                    title="Inspect Reading"
                    variant="ghost"
                    size="xs"
                    icon="eye"
                    onPress={() => onSelectReading(activePoint.reading)}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        )}

        {/* Period Summary Strip */}
        <View style={styles.summaryStrip}>
          <View style={styles.statItem}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Min
            </ThemedText>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              {stats.min !== null ? `${stats.min} ${meta.unit}` : '—'}
            </ThemedText>
          </View>
          <View style={styles.statItem}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Mean
            </ThemedText>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              {stats.mean !== null ? `${stats.mean} ${meta.unit}` : '—'}
            </ThemedText>
          </View>
          <View style={styles.statItem}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Max
            </ThemedText>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              {stats.max !== null ? `${stats.max} ${meta.unit}` : '—'}
            </ThemedText>
          </View>
          <View style={styles.statItem}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              % In Range
            </ThemedText>
            <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
              {stats.inRangePercent !== null ? `${stats.inRangePercent}%` : '—'}
            </ThemedText>
          </View>
          <View style={styles.statItem}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Trend Direction
            </ThemedText>
            <Badge
              label={
                stats.trendDirection === 'up'
                  ? 'Rising'
                  : stats.trendDirection === 'down'
                    ? 'Falling'
                    : stats.trendDirection === 'stable'
                      ? 'Stable'
                      : 'Insufficient'
              }
              variant={stats.trendDirection === 'stable' ? 'routine' : 'info'}
              size="xs"
            />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  controlsCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  metricChipsRow: {
    gap: theme.spacing.xs,
    alignItems: 'center',
  },
  overlayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  overlaySelectWrap: {
    minWidth: 230,
    maxWidth: 320,
    flexGrow: 1,
  },
  chartCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    ...theme.shadows.sm,
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  titleBlock: {
    gap: 2,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  svgWrapper: {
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
    gap: theme.spacing.xs,
    minWidth: 190,
    ...theme.shadows.md,
  },
  tooltipTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  summaryStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  statItem: {
    minWidth: 100,
    flexGrow: 1,
    gap: 2,
  },
});
