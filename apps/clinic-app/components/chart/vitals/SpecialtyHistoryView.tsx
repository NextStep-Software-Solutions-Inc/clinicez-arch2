import React, { useMemo, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import {
  extractAdolescentHeadsssHistory,
  extractObGyneAntenatalSeries,
  extractPediatricMilestonesHistory,
  hasDelayedMilestoneText,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { useResolvedThemeColors } from '../../../hooks/useResolvedThemeColors';
import { formatClinicDate, type ConsultationRecord } from '../../../services/clinicService';
import { Badge, EmptyState, Icon, ThemedText } from '../../ui';

export interface SpecialtyHistoryViewProps {
  consultations?: ConsultationRecord[] | null;
}

export default function SpecialtyHistoryView({ consultations }: SpecialtyHistoryViewProps) {
  const resolved = useResolvedThemeColors();
  const [obChartWidth, setObChartWidth] = useState(560);

  const obGyneSeries = useMemo(
    () => extractObGyneAntenatalSeries(consultations),
    [consultations]
  );
  const pediaMilestones = useMemo(
    () => extractPediatricMilestonesHistory(consultations),
    [consultations]
  );
  const headsssHistory = useMemo(
    () => extractAdolescentHeadsssHistory(consultations),
    [consultations]
  );

  if (
    obGyneSeries.length === 0 &&
    pediaMilestones.length === 0 &&
    headsssHistory.length === 0
  ) {
    return (
      <EmptyState
        icon="baby"
        title="No Specialty Exam History"
        description="OB/GYN antenatal exams, pediatric developmental milestones, and adolescent HEADSSS assessments will appear here when recorded."
      />
    );
  }

  return (
    <View style={styles.container}>
      {/* Panel 1: OB/GYN Antenatal Curve */}
      {obGyneSeries.length > 0 ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.titleRow}>
              <Icon name="heartPulse" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="h3" color={theme.colors.text}>
                OB/GYN Antenatal Trajectory
              </ThemedText>
            </View>
            <Badge
              label={`${obGyneSeries.length} prenatal visit${obGyneSeries.length === 1 ? '' : 's'}`}
              variant="primary"
              size="sm"
            />
          </View>

          {/* Fundic Height vs GA + McDonald's Rule SVG */}
          {(() => {
            const fhPts = obGyneSeries.filter(
              (p) => p.gestationalAgeWeeks !== null && p.fundicHeightCm !== null
            );
            const fhtPts = obGyneSeries.filter((p) => p.fetalHeartToneBpm !== null);
            const chartH = 200;
            const padL = 44;
            const padR = 20;
            const padT = 18;
            const padB = 30;
            const w = Math.max(260, obChartWidth);
            const plotW = Math.max(20, w - padL - padR);
            const plotH = Math.max(20, chartH - padT - padB);

            return (
              <View
                onLayout={(e: LayoutChangeEvent) => {
                  const nextW = e.nativeEvent.layout.width;
                  if (nextW > 0 && Math.abs(nextW - obChartWidth) > 2) setObChartWidth(nextW);
                }}
                style={styles.chartsStack}
              >
                {fhPts.length > 0 ? (
                  <View style={styles.subChartBox}>
                    <View style={styles.legendRow}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Fundic Height (cm) vs. Gestational Age (wks)
                      </ThemedText>
                      <Badge label="Dashed = McDonald's Rule (GA = cm)" variant="info" size="xs" />
                    </View>
                    {(() => {
                      const gaMin = Math.min(16, ...fhPts.map((p) => p.gestationalAgeWeeks!));
                      const gaMax = Math.max(40, ...fhPts.map((p) => p.gestationalAgeWeeks!));
                      const fhMin = 10;
                      const fhMax = Math.max(42, ...fhPts.map((p) => p.fundicHeightCm!));
                      const toX = (ga: number) =>
                        padL + ((ga - gaMin) / Math.max(1, gaMax - gaMin)) * plotW;
                      const toY = (fh: number) =>
                        padT + plotH - ((fh - fhMin) / Math.max(1, fhMax - fhMin)) * plotH;

                      const actualPath = fhPts
                        .map(
                          (p, i) =>
                            `${i === 0 ? 'M' : 'L'} ${toX(p.gestationalAgeWeeks!).toFixed(1)} ${toY(p.fundicHeightCm!).toFixed(1)}`
                        )
                        .join(' ');
                      const mcPath = `M ${toX(20).toFixed(1)} ${toY(20).toFixed(1)} L ${toX(36).toFixed(1)} ${toY(36).toFixed(1)}`;

                      return (
                        <Svg width={w} height={chartH}>
                          {[15, 25, 35].map((cm) => (
                            <G key={`fh-grid-${cm}`}>
                              <Line
                                x1={padL}
                                y1={toY(cm)}
                                x2={padL + plotW}
                                y2={toY(cm)}
                                stroke={resolved.borderLight}
                                strokeDasharray="4 4"
                                strokeWidth={1}
                              />
                              <SvgText
                                x={padL - 8}
                                y={toY(cm) + 4}
                                textAnchor="end"
                                fill={resolved.textMuted}
                                fontSize={theme.fontSizes.xs}
                              >
                                {cm}
                              </SvgText>
                            </G>
                          ))}
                          <Path
                            d={mcPath}
                            fill="none"
                            stroke={resolved.info}
                            strokeDasharray="5 4"
                            strokeWidth={2}
                          />
                          {fhPts.length > 1 ? (
                            <Path
                              d={actualPath}
                              fill="none"
                              stroke={resolved.primary}
                              strokeWidth={2.5}
                            />
                          ) : null}
                          {fhPts.map((p) => (
                            <Circle
                              key={`fh-pt-${p.consultationId}`}
                              cx={toX(p.gestationalAgeWeeks!)}
                              cy={toY(p.fundicHeightCm!)}
                              r={5}
                              fill={p.isFundicHeightAbnormal ? resolved.warning : resolved.primary}
                              stroke={resolved.surface}
                              strokeWidth={1.5}
                            />
                          ))}
                          {[20, 28, 36, 40].map((wk) => (
                            <SvgText
                              key={`ga-lbl-${wk}`}
                              x={toX(wk)}
                              y={chartH - padB + 18}
                              textAnchor="middle"
                              fill={resolved.textMuted}
                              fontSize={theme.fontSizes.xs}
                            >
                              {wk}w
                            </SvgText>
                          ))}
                        </Svg>
                      );
                    })()}
                  </View>
                ) : null}

                {fhtPts.length > 0 ? (
                  <View style={styles.subChartBox}>
                    <View style={styles.legendRow}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Fetal Heart Tone (bpm)
                      </ThemedText>
                      <Badge label="Normal Band: 110–160 bpm" variant="routine" size="xs" />
                    </View>
                    {(() => {
                      const fhtH = 160;
                      const fhtPlotH = fhtH - padT - padB;
                      const minFht = 90;
                      const maxFht = 190;
                      const toY = (v: number) =>
                        padT + fhtPlotH - ((v - minFht) / (maxFht - minFht)) * fhtPlotH;
                      const bandTop = toY(160);
                      const bandBot = toY(110);
                      const fhtStep = fhtPts.length > 6 ? Math.ceil(fhtPts.length / 5) : 1;
                      const pathStr = fhtPts
                        .map((p, i) => {
                          const x =
                            fhtPts.length > 1
                              ? padL + (i / (fhtPts.length - 1)) * plotW
                              : padL + plotW / 2;
                          return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${toY(p.fetalHeartToneBpm!).toFixed(1)}`;
                        })
                        .join(' ');
                      return (
                        <Svg width={w} height={fhtH}>
                          <Rect
                            x={padL}
                            y={bandTop}
                            width={plotW}
                            height={Math.max(4, bandBot - bandTop)}
                            fill={resolved.routineBg}
                            opacity={0.55}
                          />
                          {fhtPts.length > 1 ? (
                            <Path d={pathStr} fill="none" stroke={resolved.primary} strokeWidth={2.5} />
                          ) : null}
                          {fhtPts.map((p, i) => {
                            const x =
                              fhtPts.length > 1
                                ? padL + (i / (fhtPts.length - 1)) * plotW
                                : padL + plotW / 2;
                            return (
                              <G key={`fht-${p.consultationId}`}>
                                <Circle
                                  cx={x}
                                  cy={toY(p.fetalHeartToneBpm!)}
                                  r={5}
                                  fill={p.isFetalHeartToneAbnormal ? resolved.emergency : resolved.primary}
                                  stroke={resolved.surface}
                                  strokeWidth={1.5}
                                />
                                {i % fhtStep === 0 || i === fhtPts.length - 1 ? (
                                  <SvgText
                                    x={x}
                                    y={fhtH - padB + 16}
                                    textAnchor="middle"
                                    fill={resolved.textMuted}
                                    fontSize={theme.fontSizes.xs}
                                  >
                                    {formatClinicDate(p.encounterDate)}
                                  </SvgText>
                                ) : null}
                              </G>
                            );
                          })}
                        </Svg>
                      );
                    })()}
                  </View>
                ) : null}
              </View>
            );
          })()}

          {/* Prenatal Flowsheet Table */}
          <View style={styles.tableWrap}>
            {obGyneSeries.map((pt) => (
              <View key={`ob-row-${pt.consultationId}`} style={styles.specialtyRowCard}>
                <View style={styles.rowTop}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {formatClinicDate(pt.encounterDate)}
                  </ThemedText>
                  <View style={styles.badgesWrap}>
                    {pt.gestationalAgeWeeks != null ? (
                      <Badge label={`GA ${pt.gestationalAgeWeeks} wks`} variant="info" size="xs" />
                    ) : null}
                    {pt.gravidity != null || pt.parity != null ? (
                      <Badge label={`G${pt.gravidity ?? '—'}P${pt.parity ?? '—'}`} variant="neutral" size="xs" />
                    ) : null}
                    {pt.isFundicHeightAbnormal ? (
                      <Badge label={`FH Variance ${pt.fundicHeightVarianceCm} cm`} variant="warning" size="xs" />
                    ) : null}
                    {pt.isFetalHeartToneAbnormal ? (
                      <Badge label="FHT Out of Range" variant="emergency" size="xs" />
                    ) : null}
                  </View>
                </View>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  FH: {pt.fundicHeightCm != null ? `${pt.fundicHeightCm} cm` : '—'} • FHT:{' '}
                  {pt.fetalHeartToneBpm != null ? `${pt.fetalHeartToneBpm} bpm` : '—'} • Presentation:{' '}
                  {pt.fetalPresentation || '—'}
                </ThemedText>
                {(pt.lmp || pt.edd || pt.remarks) ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {[
                      pt.lmp ? `LMP: ${formatClinicDate(pt.lmp)}` : null,
                      pt.edd ? `EDD: ${formatClinicDate(pt.edd)}` : null,
                      pt.remarks,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </ThemedText>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Panel 2: Pediatric Developmental Milestones Matrix */}
      {pediaMilestones.length > 0 ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.titleRow}>
              <Icon name="baby" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="h3" color={theme.colors.text}>
                Pediatric Developmental Milestones Matrix
              </ThemedText>
            </View>
            <Badge
              label={`${pediaMilestones.length} visit${pediaMilestones.length === 1 ? '' : 's'}`}
              variant="primary"
              size="sm"
            />
          </View>

          {pediaMilestones.some((m) => m.dangerSigns.length > 0 || m.hasDelayedDomain) ? (
            <View style={styles.dangerCallout}>
              <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
              <ThemedText variant="smallBold" color={theme.colors.emergencyText} style={styles.flexOne}>
                Developmental delay or danger signs flagged across pediatric milestone visits.
              </ThemedText>
            </View>
          ) : null}

          <View style={styles.tableWrap}>
            {pediaMilestones.map((m) => {
              const domains = [
                { label: 'Gross Motor', val: m.grossMotorStatus },
                { label: 'Fine Motor', val: m.fineMotorStatus },
                { label: 'Language', val: m.languageStatus },
                { label: 'Cognitive', val: m.cognitiveStatus },
                { label: 'Social-Emotional', val: m.socialEmotionalStatus },
              ];
              return (
                <View key={m.id} style={styles.specialtyRowCard}>
                  <View style={styles.rowTop}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {m.milestoneVisitAge} ({formatClinicDate(m.encounterDate)})
                    </ThemedText>
                    <Badge
                      label={m.hasDelayedDomain ? 'Delay Flagged' : 'Age Appropriate'}
                      variant={m.hasDelayedDomain ? 'warning' : 'routine'}
                      size="xs"
                    />
                  </View>
                  <View style={styles.domainGrid}>
                    {domains.map((d) => {
                      const delayed = hasDelayedMilestoneText(d.val);
                      return (
                        <View
                          key={d.label}
                          style={[styles.domainCell, delayed && styles.domainCellFlagged]}
                        >
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            {d.label}
                          </ThemedText>
                          <ThemedText
                            variant="caption"
                            color={delayed ? theme.colors.warningText : theme.colors.text}
                          >
                            {d.val || 'Not recorded'}
                          </ThemedText>
                        </View>
                      );
                    })}
                  </View>
                  {m.dangerSigns.length > 0 ? (
                    <View style={styles.dangerSignsRow}>
                      <Badge label="Danger Signs" variant="emergency" size="xs" />
                      <ThemedText variant="captionBold" color={theme.colors.emergencyText} style={styles.flexOne}>
                        {m.dangerSigns.join(', ')}
                      </ThemedText>
                    </View>
                  ) : null}
                  {m.remarks ? (
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {m.remarks}
                    </ThemedText>
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* Panel 3: Confidential Adolescent / HEADSSS Matrix */}
      {headsssHistory.length > 0 ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.titleRow}>
              <Icon name="graduation" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="h3" color={theme.colors.text}>
                Adolescent SMR &amp; HEADSSS Assessment Matrix
              </ThemedText>
            </View>
            <Badge label="Confidential Clinic-Only" variant="purple" size="sm" icon="lock" />
          </View>

          <View style={styles.tableWrap}>
            {headsssHistory.map((entry) => (
              <View key={entry.consultationId} style={styles.specialtyRowCard}>
                <View style={styles.rowTop}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {formatClinicDate(entry.encounterDate)}
                  </ThemedText>
                  <View style={styles.badgesWrap}>
                    {entry.tannerStage != null ? (
                      <Badge label={`Tanner Stage ${entry.tannerStage}`} variant="info" size="xs" />
                    ) : null}
                    {entry.depressionScreenPositive ? (
                      <Badge label="Depression Screen +" variant="emergency" size="xs" />
                    ) : null}
                    {entry.substanceUseNoted ? (
                      <Badge label="Substance Use Noted" variant="urgent" size="xs" />
                    ) : null}
                    <Badge
                      label={
                        entry.totalRedFlags > 0
                          ? `${entry.totalRedFlags} Red Flag(s)`
                          : 'No Red Flags'
                      }
                      variant={entry.totalRedFlags > 0 ? 'emergency' : 'routine'}
                      size="xs"
                    />
                  </View>
                </View>

                {(entry.smrBreastRating ||
                  entry.smrGenitalRating ||
                  entry.smrPubicHairRating ||
                  entry.menarcheAgeYears != null) ? (
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {[
                      entry.smrBreastRating ? `Breast SMR: ${entry.smrBreastRating}` : null,
                      entry.smrGenitalRating ? `Genital SMR: ${entry.smrGenitalRating}` : null,
                      entry.smrPubicHairRating ? `Pubic Hair SMR: ${entry.smrPubicHairRating}` : null,
                      entry.menarcheAgeYears != null ? `Menarche: ${entry.menarcheAgeYears} yrs` : null,
                      entry.isSexuallyActive != null
                        ? `Sexually Active: ${entry.isSexuallyActive ? 'Yes' : 'No'}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </ThemedText>
                ) : null}

                {entry.domains.length > 0 ? (
                  <View style={styles.domainGrid}>
                    {entry.domains.map((dom, idx) => (
                      <View
                        key={`${dom.domain}-${idx}`}
                        style={[styles.domainCell, dom.hasRedFlags && styles.domainCellEmergency]}
                      >
                        <View style={styles.rowTop}>
                          <ThemedText variant="captionBold" color={theme.colors.text}>
                            {dom.domain}
                          </ThemedText>
                          {dom.hasRedFlags ? (
                            <Badge label="Red Flag" variant="emergency" size="xs" />
                          ) : null}
                        </View>
                        <ThemedText variant="caption" color={theme.colors.textSecondary}>
                          {dom.assessmentText || 'Documented'}
                        </ThemedText>
                        {dom.redFlags.length > 0 ? (
                          <ThemedText variant="captionBold" color={theme.colors.emergencyText}>
                            {dom.redFlags.join(', ')}
                          </ThemedText>
                        ) : null}
                      </View>
                    ))}
                  </View>
                ) : null}

                {entry.adolescentRemarks ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {entry.adolescentRemarks}
                  </ThemedText>
                ) : null}
              </View>
            ))}
          </View>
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  chartsStack: {
    gap: theme.spacing.md,
  },
  subChartBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  tableWrap: {
    gap: theme.spacing.sm,
  },
  specialtyRowCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  badgesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  dangerCallout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
  },
  domainGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  domainCell: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 160,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.sm,
    gap: 2,
  },
  domainCellFlagged: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  domainCellEmergency: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
  },
  dangerSignsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
});
