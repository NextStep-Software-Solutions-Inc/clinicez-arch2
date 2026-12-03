import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateBmi,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluatePainScore,
  evaluateRespiratoryRate,
  evaluateTemperature,
  type NormalizedVitalReading,
  type VitalEvaluationResult,
  type VitalUrgencyLevel,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { formatClinicDate, formatClinicTime } from '../../../services/clinicService';
import { Badge, Chip, EmptyState, Tabs, ThemedText } from '../../ui';

export interface VitalsFlowsheetViewProps {
  readings: ReadonlyArray<NormalizedVitalReading>;
  ageYears?: number;
  onSelectReading: (reading: NormalizedVitalReading) => void;
}

type SortOrder = 'newest' | 'oldest';

interface FlowsheetCellResult {
  text: string;
  evaluation?: VitalEvaluationResult;
  numericValue?: number;
  subText?: string;
}

interface FlowsheetRowDef {
  key: string;
  label: string;
  unit?: string;
  getCell: (r: NormalizedVitalReading) => FlowsheetCellResult;
}

interface FlowsheetGroupDef {
  id: string;
  title: string;
  rows: FlowsheetRowDef[];
}

function cellBgStyle(level?: VitalUrgencyLevel, isAbnormal?: boolean) {
  if (!isAbnormal) return null;
  switch (level) {
    case 'emergency':
      return styles.cellEmergency;
    case 'urgent':
      return styles.cellUrgent;
    case 'warning':
      return styles.cellWarning;
    default:
      return null;
  }
}

export default function VitalsFlowsheetView({
  readings,
  ageYears,
  onSelectReading,
}: VitalsFlowsheetViewProps) {
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [abnormalOnly, setAbnormalOnly] = useState(false);

  const isPediatric = ageYears !== undefined && ageYears < 18;

  const orderedReadings = useMemo(() => {
    const copy = [...readings];
    copy.sort((a, b) =>
      sortOrder === 'newest' ? b.timestampMs - a.timestampMs : a.timestampMs - b.timestampMs
    );
    return copy;
  }, [readings, sortOrder]);

  // Chronological lookup for directional delta (current vs chronologically preceding reading)
  const priorById = useMemo(() => {
    const chrono = [...readings].sort((a, b) => a.timestampMs - b.timestampMs);
    const map = new Map<string, NormalizedVitalReading | null>();
    for (let i = 0; i < chrono.length; i++) {
      map.set(chrono[i].id, i > 0 ? chrono[i - 1] : null);
    }
    return map;
  }, [readings]);

  const groups: FlowsheetGroupDef[] = useMemo(() => {
    const hasPediatricData = readings.some(
      (r) =>
        r.headCircumferenceCm != null ||
        r.midUpperArmCircumferenceCm != null ||
        r.bodyLengthCm != null ||
        r.zScoreWeightForAge != null ||
        r.zScoreLengthForAge != null ||
        r.zScoreWeightForLength != null ||
        r.hasSamFormAccomplished != null
    );

    const hasVisionData = readings.some(
      (r) =>
        r.visualAcuityLeft ||
        r.visualAcuityRight ||
        r.visionBothEyes ||
        r.visionCorrectedLeft ||
        r.visionCorrectedRight ||
        r.nearVisionLeft ||
        r.nearVisionRight
    );

    const defs: FlowsheetGroupDef[] = [
      {
        id: 'cardiopulmonary',
        title: 'Cardiopulmonary',
        rows: [
          {
            key: 'bp',
            label: 'Blood Pressure',
            unit: 'mmHg',
            getCell: (r) => {
              const has = r.systolicBp != null && r.diastolicBp != null;
              return {
                text: has ? `${r.systolicBp}/${r.diastolicBp}` : '—',
                numericValue: r.systolicBp,
                evaluation: has ? evaluateBloodPressure(r.systolicBp, r.diastolicBp) : undefined,
              };
            },
          },
          {
            key: 'map',
            label: 'MAP',
            unit: 'mmHg',
            getCell: (r) => ({
              text: r.meanArterialPressure != null ? String(r.meanArterialPressure) : '—',
              numericValue: r.meanArterialPressure,
              evaluation:
                r.meanArterialPressure != null &&
                (r.meanArterialPressure < 70 || r.meanArterialPressure > 100)
                  ? {
                      level: r.meanArterialPressure < 70 ? 'urgent' : 'warning',
                      label: r.meanArterialPressure < 70 ? 'Low MAP' : 'Elevated',
                      isAbnormal: true,
                    }
                  : undefined,
            }),
          },
          {
            key: 'pp',
            label: 'Pulse Pressure',
            unit: 'mmHg',
            getCell: (r) => ({
              text: r.pulsePressure != null ? String(r.pulsePressure) : '—',
              numericValue: r.pulsePressure,
              evaluation:
                r.pulsePressure != null && (r.pulsePressure < 25 || r.pulsePressure > 60)
                  ? {
                      level: 'warning',
                      label: r.pulsePressure < 25 ? 'Narrow' : 'Wide',
                      isAbnormal: true,
                    }
                  : undefined,
            }),
          },
          {
            key: 'hr',
            label: 'Heart Rate',
            unit: 'bpm',
            getCell: (r) => ({
              text: r.heartRateBpm != null ? String(r.heartRateBpm) : '—',
              numericValue: r.heartRateBpm,
              evaluation: r.heartRateBpm != null ? evaluateHeartRate(r.heartRateBpm) : undefined,
            }),
          },
          {
            key: 'rr',
            label: 'Respiratory Rate',
            unit: 'cpm',
            getCell: (r) => ({
              text:
                r.respiratoryRateBreathsPerMin != null
                  ? String(r.respiratoryRateBreathsPerMin)
                  : '—',
              numericValue: r.respiratoryRateBreathsPerMin,
              evaluation:
                r.respiratoryRateBreathsPerMin != null
                  ? evaluateRespiratoryRate(r.respiratoryRateBreathsPerMin, ageYears)
                  : undefined,
            }),
          },
          {
            key: 'spo2',
            label: 'SpO2',
            unit: '%',
            getCell: (r) => ({
              text: r.oxygenSaturationPercent != null ? `${r.oxygenSaturationPercent}%` : '—',
              numericValue: r.oxygenSaturationPercent,
              evaluation:
                r.oxygenSaturationPercent != null
                  ? evaluateOxygenSat(r.oxygenSaturationPercent)
                  : undefined,
            }),
          },
          {
            key: 'temp',
            label: 'Temperature',
            unit: '°C',
            getCell: (r) => ({
              text: r.temperatureCelsius != null ? r.temperatureCelsius.toFixed(1) : '—',
              numericValue: r.temperatureCelsius,
              evaluation:
                r.temperatureCelsius != null
                  ? evaluateTemperature(r.temperatureCelsius)
                  : undefined,
            }),
          },
        ],
      },
      {
        id: 'metabolic',
        title: 'Metabolic & Symptom',
        rows: [
          {
            key: 'glucose',
            label: 'Blood Glucose',
            unit: 'mg/dL',
            getCell: (r) => ({
              text: r.bloodGlucoseMgDl != null ? String(r.bloodGlucoseMgDl) : '—',
              numericValue: r.bloodGlucoseMgDl,
              evaluation:
                r.bloodGlucoseMgDl != null
                  ? evaluateBloodGlucose(r.bloodGlucoseMgDl, r.bloodGlucoseContext ?? 'random')
                  : undefined,
            }),
          },
          {
            key: 'pain',
            label: 'Pain Score',
            unit: '/10',
            getCell: (r) => ({
              text: r.painScore != null ? `${r.painScore}/10` : '—',
              numericValue: r.painScore,
              evaluation: r.painScore != null ? evaluatePainScore(r.painScore) : undefined,
            }),
          },
        ],
      },
      {
        id: 'anthropometrics',
        title: 'Anthropometrics',
        rows: [
          {
            key: 'weight',
            label: 'Weight',
            unit: 'kg',
            getCell: (r) => ({
              text: r.weightKg != null ? String(r.weightKg) : '—',
              numericValue: r.weightKg,
            }),
          },
          {
            key: 'height',
            label: 'Height',
            unit: 'cm',
            getCell: (r) => ({
              text: r.heightCm != null ? String(r.heightCm) : '—',
              numericValue: r.heightCm,
            }),
          },
          {
            key: 'bmi',
            label: 'BMI',
            unit: 'kg/m²',
            getCell: (r) => ({
              text: r.bmi != null ? r.bmi.toFixed(1) : '—',
              numericValue: r.bmi,
              evaluation:
                r.bmi != null ? evaluateBmi(r.bmi, { isPediatric }) : undefined,
            }),
          },
          {
            key: 'waist',
            label: 'Waist',
            unit: 'cm',
            getCell: (r) => ({
              text: r.waistCircumferenceCm != null ? String(r.waistCircumferenceCm) : '—',
              numericValue: r.waistCircumferenceCm,
            }),
          },
          {
            key: 'hip',
            label: 'Hip',
            unit: 'cm',
            getCell: (r) => ({
              text: r.hipCircumferenceCm != null ? String(r.hipCircumferenceCm) : '—',
              numericValue: r.hipCircumferenceCm,
            }),
          },
          {
            key: 'whr',
            label: 'WHR',
            getCell: (r) => ({
              text: r.waistToHipRatio != null ? r.waistToHipRatio.toFixed(2) : '—',
              numericValue: r.waistToHipRatio,
            }),
          },
        ],
      },
    ];

    if (hasPediatricData) {
      defs.push({
        id: 'pediatric',
        title: 'Pediatric Growth',
        rows: [
          {
            key: 'hc',
            label: 'Head Circ',
            unit: 'cm',
            getCell: (r) => ({
              text: r.headCircumferenceCm != null ? String(r.headCircumferenceCm) : '—',
              numericValue: r.headCircumferenceCm,
            }),
          },
          {
            key: 'muac',
            label: 'MUAC',
            unit: 'cm',
            getCell: (r) => ({
              text:
                r.midUpperArmCircumferenceCm != null
                  ? String(r.midUpperArmCircumferenceCm)
                  : '—',
              numericValue: r.midUpperArmCircumferenceCm,
            }),
          },
          {
            key: 'bodyLength',
            label: 'Body Length',
            unit: 'cm',
            getCell: (r) => ({
              text: r.bodyLengthCm != null ? String(r.bodyLengthCm) : '—',
              numericValue: r.bodyLengthCm,
            }),
          },
          {
            key: 'zScores',
            label: 'WHO Z-Scores',
            getCell: (r) => {
              const parts: string[] = [];
              if (r.zScoreWeightForAge != null) parts.push(`WFA ${r.zScoreWeightForAge.toFixed(1)}`);
              if (r.zScoreLengthForAge != null) parts.push(`LFA ${r.zScoreLengthForAge.toFixed(1)}`);
              if (r.zScoreWeightForLength != null)
                parts.push(`WFL ${r.zScoreWeightForLength.toFixed(1)}`);
              return {
                text: parts.length > 0 ? parts.join(' / ') : '—',
                subText: r.growthZScoreCategory || undefined,
              };
            },
          },
        ],
      });
    }

    if (hasVisionData) {
      defs.push({
        id: 'vision',
        title: 'Visual Acuity',
        rows: [
          {
            key: 'vaUncorr',
            label: 'Uncorrected (OD/OS/OU)',
            getCell: (r) => {
              if (!r.visualAcuityRight && !r.visualAcuityLeft && !r.visionBothEyes) {
                return { text: '—' };
              }
              return {
                text: `${r.visualAcuityRight || '—'} / ${r.visualAcuityLeft || '—'}${
                  r.visionBothEyes ? ` (${r.visionBothEyes})` : ''
                }`,
              };
            },
          },
          {
            key: 'vaCorr',
            label: 'Corrected (OD/OS/OU)',
            getCell: (r) => {
              if (!r.visionCorrectedRight && !r.visionCorrectedLeft && !r.visionCorrectedBoth) {
                return { text: '—' };
              }
              return {
                text: `${r.visionCorrectedRight || '—'} / ${r.visionCorrectedLeft || '—'}${
                  r.visionCorrectedBoth ? ` (${r.visionCorrectedBoth})` : ''
                }`,
              };
            },
          },
          {
            key: 'vaNear',
            label: 'Near Vision',
            getCell: (r) => {
              if (!r.nearVisionRight && !r.nearVisionLeft && !r.nearVisionBoth) {
                return { text: '—' };
              }
              return {
                text: `${r.nearVisionRight || '—'} / ${r.nearVisionLeft || '—'}${
                  r.nearVisionBoth ? ` (${r.nearVisionBoth})` : ''
                }`,
              };
            },
          },
        ],
      });
    }

    defs.push({
      id: 'attribution',
      title: 'Attribution',
      rows: [
        {
          key: 'source',
          label: 'Source',
          getCell: (r) => ({
            text: r.sourceLabel,
            subText: r.procedureName || undefined,
          }),
        },
        {
          key: 'recordedBy',
          label: 'Recorded By',
          getCell: (r) => ({ text: r.recordedBy || '—' }),
        },
        {
          key: 'chiefComplaint',
          label: 'Chief Complaint',
          getCell: (r) => ({ text: r.chiefComplaint || '—' }),
        },
      ],
    });

    return defs;
  }, [readings, ageYears, isPediatric]);

  const filteredGroups = useMemo(() => {
    if (!abnormalOnly) return groups;
    return groups
      .map((g) => ({
        ...g,
        rows: g.rows.filter((row) => {
          if (g.id === 'attribution') return true;
          return orderedReadings.some((r) => row.getCell(r).evaluation?.isAbnormal);
        }),
      }))
      .filter((g) => g.rows.length > 0);
  }, [groups, abnormalOnly, orderedReadings]);

  if (orderedReadings.length === 0) {
    return (
      <EmptyState
        icon="table"
        title="No Flowsheet Readings"
        description="No vital sign entries match the active filters."
      />
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.toolbar}>
        <View style={styles.toolbarLeft}>
          <Tabs<SortOrder>
            variant="segmented"
            size="sm"
            value={sortOrder}
            onChange={setSortOrder}
            options={[
              { value: 'newest', label: 'Newest First' },
              { value: 'oldest', label: 'Oldest First' },
            ]}
          />
          <Chip
            label="Abnormal Only"
            active={abnormalOnly}
            tone="warning"
            size="sm"
            icon="filter"
            onPress={() => setAbnormalOnly((v) => !v)}
          />
        </View>
        <Badge
          label={`${orderedReadings.length} column${orderedReadings.length === 1 ? '' : 's'}`}
          variant="neutral"
          size="sm"
        />
      </View>

      <View style={styles.matrixShell}>
        {/* Sticky Left Parameter Column */}
        <View style={styles.stickyCol}>
          <View style={[styles.headerCell, styles.stickyHeaderCell]}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Parameter
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Tap date header to inspect
            </ThemedText>
          </View>

          {filteredGroups.map((group) => (
            <React.Fragment key={`sticky-${group.id}`}>
              <View style={styles.groupHeaderSticky}>
                <ThemedText variant="captionBold" color={theme.colors.primaryDark} truncate>
                  {group.title}
                </ThemedText>
              </View>
              {group.rows.map((row) => (
                <View key={`sticky-row-${row.key}`} style={styles.stickyParamCell}>
                  <ThemedText variant="smallBold" color={theme.colors.text} truncate>
                    {row.label}
                  </ThemedText>
                  {row.unit ? (
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {row.unit}
                    </ThemedText>
                  ) : null}
                </View>
              ))}
            </React.Fragment>
          ))}
        </View>

        {/* Scrollable Chronological Date Columns */}
        <ScrollView horizontal showsHorizontalScrollIndicator style={styles.horizontalScroll}>
          <View>
            <View style={styles.dateHeadersRow}>
              {orderedReadings.map((r) => (
                <Pressable
                  key={`col-head-${r.id}`}
                  onPress={() => onSelectReading(r)}
                  accessibilityRole="button"
                  accessibilityLabel={`Inspect reading from ${formatClinicDate(r.recordedAt)}`}
                  style={({ pressed }) => [styles.headerCell, styles.dateHeaderCell, pressed && styles.pressed]}
                >
                  <ThemedText variant="captionBold" color={theme.colors.primaryDark} truncate>
                    {formatClinicDate(r.recordedAt)}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} truncate>
                    {formatClinicTime(r.recordedAt)}
                  </ThemedText>
                  <Badge
                    label={r.sourceLabel}
                    variant={r.isPeriProcedural ? 'warning' : 'routine'}
                    size="xs"
                  />
                </Pressable>
              ))}
            </View>

            {filteredGroups.map((group) => (
              <React.Fragment key={`scroll-${group.id}`}>
                <View style={styles.groupHeaderSpacer}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {' '}
                  </ThemedText>
                </View>
                {group.rows.map((row) => (
                  <View key={`scroll-row-${row.key}`} style={styles.dataRow}>
                    {orderedReadings.map((r) => {
                      const cell = row.getCell(r);
                      const prior = priorById.get(r.id);
                      const priorCell = prior ? row.getCell(prior) : null;
                      const deltaArrow =
                        cell.numericValue !== undefined &&
                        priorCell?.numericValue !== undefined &&
                        cell.numericValue !== priorCell.numericValue
                          ? cell.numericValue > priorCell.numericValue
                            ? '↑'
                            : '↓'
                          : '';

                      return (
                        <Pressable
                          key={`cell-${row.key}-${r.id}`}
                          onPress={() => onSelectReading(r)}
                          style={[
                            styles.dataCell,
                            cellBgStyle(cell.evaluation?.level, cell.evaluation?.isAbnormal),
                          ]}
                        >
                          <View style={styles.cellTopRow}>
                            <ThemedText
                              variant={cell.evaluation?.isAbnormal ? 'smallBold' : 'small'}
                              color={
                                cell.evaluation?.isAbnormal
                                  ? cell.evaluation.level === 'emergency'
                                    ? theme.colors.emergencyText
                                    : cell.evaluation.level === 'urgent'
                                      ? theme.colors.urgentText
                                      : theme.colors.warningText
                                  : theme.colors.text
                              }
                              truncate
                            >
                              {cell.text}
                              {deltaArrow ? ` ${deltaArrow}` : ''}
                            </ThemedText>
                          </View>
                          {cell.evaluation?.isAbnormal ? (
                            <ThemedText variant="captionBold" color={theme.colors.textSecondary} truncate>
                              {cell.evaluation.label}
                            </ThemedText>
                          ) : cell.subText ? (
                            <ThemedText variant="caption" color={theme.colors.textMuted} truncate>
                              {cell.subText}
                            </ThemedText>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </React.Fragment>
            ))}
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

const STICKY_COL_WIDTH = 178;
const DATA_COL_WIDTH = 136;
const HEADER_HEIGHT = 68;
const GROUP_HEIGHT = 28;
const ROW_HEIGHT = 50;

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  toolbarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  matrixShell: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  stickyCol: {
    width: STICKY_COL_WIDTH,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderDark,
    backgroundColor: theme.colors.surfaceMuted,
  },
  horizontalScroll: {
    flex: 1,
  },
  headerCell: {
    height: HEADER_HEIGHT,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    justifyContent: 'center',
    gap: 2,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderDark,
  },
  stickyHeaderCell: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  dateHeadersRow: {
    flexDirection: 'row',
  },
  dateHeaderCell: {
    width: DATA_COL_WIDTH,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  pressed: {
    opacity: 0.8,
  },
  groupHeaderSticky: {
    height: GROUP_HEIGHT,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    backgroundColor: theme.colors.primarySubtle,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.primaryBorder,
  },
  groupHeaderSpacer: {
    height: GROUP_HEIGHT,
    backgroundColor: theme.colors.primarySubtle,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.primaryBorder,
  },
  stickyParamCell: {
    height: ROW_HEIGHT,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  dataRow: {
    flexDirection: 'row',
  },
  dataCell: {
    width: DATA_COL_WIDTH,
    height: ROW_HEIGHT,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: 'center',
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderLight,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  cellTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cellEmergency: {
    backgroundColor: theme.colors.emergencyBg,
  },
  cellUrgent: {
    backgroundColor: theme.colors.urgentBg,
  },
  cellWarning: {
    backgroundColor: theme.colors.warningBg,
  },
});
