import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Text as SvgText } from 'react-native-svg';
import Badge from '@ui/Badge';
import ThemedText from '@ui/ThemedText';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { useBreakpoint } from 'hooks/useBreakpoint';
import type { PatientMentalHealthTrendSeries } from '@shared/safe';

export interface PatientAssessmentMiniTrendProps {
  seriesList: PatientMentalHealthTrendSeries[];
}

const CHART_WIDTH = 320;
const CHART_HEIGHT = 120;
const PAD_LEFT = 32;
const PAD_RIGHT = 14;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;
const SVG_TEXT_SIZE = 10;

function formatShortAssessmentDate(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function getSeverityTone(severityLabel: string): 'success' | 'warning' | 'urgent' | 'danger' {
  const lower = severityLabel.toLowerCase();
  if (lower.includes('severe') || lower.includes('high')) return 'danger';
  if (lower.includes('moderate')) return 'urgent';
  if (lower.includes('mild') || lower.includes('low')) return 'warning';
  return 'success';
}

export default function PatientAssessmentMiniTrend({
  seriesList,
}: PatientAssessmentMiniTrendProps) {
  const { colors, radii, spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();

  if (seriesList.length === 0) {
    return null;
  }

  return (
    <View style={{ gap: spacing.md }}>
      <ThemedText variant="h3" color="text" style={editorialType.sectionTitle}>
        Wellbeing Score Progress
      </ThemedText>

      <View style={[isDesktop && seriesList.length > 1 ? styles.desktopGrid : undefined, { gap: spacing.md }]}>
        {seriesList.map((series) => {
          const pts = series.points;
          const plotW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
          const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
          const maxScore = Math.max(series.maxScore, ...pts.map((p) => p.score), 1);

          const toX = (idx: number) =>
            pts.length === 1 ? PAD_LEFT + plotW / 2 : PAD_LEFT + (idx / (pts.length - 1)) * plotW;
          const toY = (score: number) =>
            PAD_TOP + plotH - (score / maxScore) * plotH;

          const coords = pts.map((p, idx) => ({
            point: p,
            x: toX(idx),
            y: toY(p.score),
          }));

          const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
          const latestPt = pts[pts.length - 1];
          const deltaText =
            series.delta === 0
              ? 'No change'
              : `${series.delta > 0 ? '+' : ''}${series.delta} pts`;

          return (
            <View
              key={series.assessmentType}
              style={[
                styles.card,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderRadius: radii.xl,
                  padding: spacing.lg,
                  gap: spacing.sm,
                  ...(isDesktop && seriesList.length > 1 ? { width: '48.8%' } : {}),
                },
              ]}
            >
              <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
                    {series.label}
                  </ThemedText>
                  <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                    Latest: {series.latestScore}/{series.maxScore} · {deltaText} vs prior
                  </ThemedText>
                </View>
                {latestPt ? (
                  <Badge
                    label={latestPt.severityLabel}
                    tone={getSeverityTone(latestPt.severityLabel)}
                    size="sm"
                  />
                ) : null}
              </View>

              <Svg
                width="100%"
                height={CHART_HEIGHT}
                viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              >
                {[0, Math.round(maxScore / 2), maxScore].map((tick, i) => {
                  const y = toY(tick);
                  return (
                    <G key={i}>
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
                  points={polyline}
                  fill="none"
                  stroke={colors.purple}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {coords.map((c) => (
                  <Circle
                    key={c.point.id}
                    cx={c.x}
                    cy={c.y}
                    r={4.5}
                    fill={colors.purple}
                    stroke={colors.card}
                    strokeWidth="2"
                  />
                ))}

                <SvgText
                  x={PAD_LEFT}
                  y={CHART_HEIGHT - 4}
                  fontSize={SVG_TEXT_SIZE}
                  fill={colors.textMuted}
                  textAnchor="start"
                >
                  {formatShortAssessmentDate(pts[0].date)}
                </SvgText>
                <SvgText
                  x={CHART_WIDTH - PAD_RIGHT}
                  y={CHART_HEIGHT - 4}
                  fontSize={SVG_TEXT_SIZE}
                  fill={colors.textMuted}
                  textAnchor="end"
                >
                  {formatShortAssessmentDate(pts[pts.length - 1].date)}
                </SvgText>
              </Svg>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  desktopGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  card: {},
});
