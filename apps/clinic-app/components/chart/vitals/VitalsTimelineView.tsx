import React, { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluatePainScore,
  evaluateRespiratoryRate,
  evaluateTemperature,
  type NormalizedVitalReading,
  type VitalUrgencyLevel,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { formatClinicDateTime } from '../../../services/clinicService';
import { Badge, Button, EmptyState, ThemedText, type BadgeVariant } from '../../ui';

export interface VitalsTimelineViewProps {
  readings: ReadonlyArray<NormalizedVitalReading>;
  ageYears?: number;
  onSelectReading: (reading: NormalizedVitalReading) => void;
}

function highestUrgency(r: NormalizedVitalReading, ageYears?: number): VitalUrgencyLevel {
  const levels: VitalUrgencyLevel[] = [];
  if (r.systolicBp != null && r.diastolicBp != null) {
    levels.push(evaluateBloodPressure(r.systolicBp, r.diastolicBp).level);
  }
  if (r.heartRateBpm != null) levels.push(evaluateHeartRate(r.heartRateBpm).level);
  if (r.respiratoryRateBreathsPerMin != null) {
    levels.push(evaluateRespiratoryRate(r.respiratoryRateBreathsPerMin, ageYears).level);
  }
  if (r.temperatureCelsius != null) levels.push(evaluateTemperature(r.temperatureCelsius).level);
  if (r.oxygenSaturationPercent != null) levels.push(evaluateOxygenSat(r.oxygenSaturationPercent).level);
  if (r.bloodGlucoseMgDl != null) {
    levels.push(evaluateBloodGlucose(r.bloodGlucoseMgDl, r.bloodGlucoseContext ?? 'random').level);
  }
  if (r.painScore != null) levels.push(evaluatePainScore(r.painScore).level);

  if (levels.includes('emergency')) return 'emergency';
  if (levels.includes('urgent')) return 'urgent';
  if (levels.includes('warning')) return 'warning';
  return 'routine';
}

function urgencyToBadgeVariant(level: VitalUrgencyLevel): BadgeVariant {
  switch (level) {
    case 'emergency':
      return 'emergency';
    case 'urgent':
      return 'urgent';
    case 'warning':
      return 'warning';
    default:
      return 'routine';
  }
}

export default function VitalsTimelineView({
  readings,
  ageYears,
  onSelectReading,
}: VitalsTimelineViewProps) {
  const sorted = useMemo(
    () => [...readings].sort((a, b) => b.timestampMs - a.timestampMs),
    [readings]
  );

  if (sorted.length === 0) {
    return (
      <EmptyState
        icon="clock"
        title="No Chronological Vitals"
        description="No vital sign entries match the selected time window and source filters."
      />
    );
  }

  return (
    <View style={styles.container}>
      {sorted.map((r, idx) => {
        const urgency = highestUrgency(r, ageYears);
        const isLast = idx === sorted.length - 1;
        const bpEval =
          r.systolicBp != null && r.diastolicBp != null
            ? evaluateBloodPressure(r.systolicBp, r.diastolicBp)
            : null;
        const hrEval = r.heartRateBpm != null ? evaluateHeartRate(r.heartRateBpm) : null;
        const tempEval =
          r.temperatureCelsius != null ? evaluateTemperature(r.temperatureCelsius) : null;
        const spo2Eval =
          r.oxygenSaturationPercent != null ? evaluateOxygenSat(r.oxygenSaturationPercent) : null;

        return (
          <View key={r.id} style={styles.railRow}>
            <View style={styles.railColumn}>
              <View
                style={[
                  styles.nodeDot,
                  urgency === 'emergency' && styles.dotEmergency,
                  urgency === 'urgent' && styles.dotUrgent,
                  urgency === 'warning' && styles.dotWarning,
                ]}
              />
              {!isLast ? <View style={styles.railLine} /> : null}
            </View>

            <Pressable
              onPress={() => onSelectReading(r)}
              accessibilityRole="button"
              accessibilityLabel={`Inspect vitals from ${formatClinicDateTime(r.recordedAt)}`}
              style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
            >
              <View style={styles.cardHeader}>
                <View style={styles.headerMeta}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {formatClinicDateTime(r.recordedAt)}
                  </ThemedText>
                  <Badge
                    label={r.sourceLabel}
                    variant={r.isPeriProcedural ? 'warning' : 'primary'}
                    size="xs"
                  />
                  <Badge
                    label={
                      urgency === 'emergency'
                        ? 'STAT'
                        : urgency === 'urgent'
                          ? 'Urgent'
                          : urgency === 'warning'
                            ? 'Attention'
                            : 'Normal'
                    }
                    variant={urgencyToBadgeVariant(urgency)}
                    size="xs"
                  />
                  {r.procedureName ? (
                    <Badge label={r.procedureName} variant="neutral" size="xs" />
                  ) : null}
                </View>

                <Button
                  title="Details"
                  variant="ghost"
                  size="xs"
                  icon="eye"
                  onPress={() => onSelectReading(r)}
                />
              </View>

              <View style={styles.metricsWrap}>
                {r.systolicBp != null && r.diastolicBp != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      BP
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.systolicBp}/{r.diastolicBp} mmHg
                    </ThemedText>
                    {bpEval?.isAbnormal ? (
                      <Badge
                        label={bpEval.label}
                        variant={urgencyToBadgeVariant(bpEval.level)}
                        size="xs"
                      />
                    ) : null}
                  </View>
                ) : null}
                {r.heartRateBpm != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      HR
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.heartRateBpm} bpm
                    </ThemedText>
                    {hrEval?.isAbnormal ? (
                      <Badge
                        label={hrEval.label}
                        variant={urgencyToBadgeVariant(hrEval.level)}
                        size="xs"
                      />
                    ) : null}
                  </View>
                ) : null}
                {r.temperatureCelsius != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      Temp
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.temperatureCelsius.toFixed(1)} °C
                    </ThemedText>
                    {tempEval?.isAbnormal ? (
                      <Badge
                        label={tempEval.label}
                        variant={urgencyToBadgeVariant(tempEval.level)}
                        size="xs"
                      />
                    ) : null}
                  </View>
                ) : null}
                {r.oxygenSaturationPercent != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      SpO2
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.oxygenSaturationPercent}%
                    </ThemedText>
                    {spo2Eval?.isAbnormal ? (
                      <Badge
                        label={spo2Eval.label}
                        variant={urgencyToBadgeVariant(spo2Eval.level)}
                        size="xs"
                      />
                    ) : null}
                  </View>
                ) : null}
                {r.respiratoryRateBreathsPerMin != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      RR
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.respiratoryRateBreathsPerMin} cpm
                    </ThemedText>
                  </View>
                ) : null}
                {r.bloodGlucoseMgDl != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      Glucose
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.bloodGlucoseMgDl} mg/dL
                    </ThemedText>
                  </View>
                ) : null}
                {r.weightKg != null || r.bmi != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      Wt / BMI
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.weightKg != null ? `${r.weightKg} kg` : '—'}
                      {r.bmi != null ? ` (${r.bmi})` : ''}
                    </ThemedText>
                  </View>
                ) : null}
                {r.painScore != null ? (
                  <View style={styles.metricPill}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      Pain
                    </ThemedText>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {r.painScore}/10
                    </ThemedText>
                  </View>
                ) : null}
              </View>

              {(r.recordedBy || r.chiefComplaint || r.notes) ? (
                <View style={styles.footerMeta}>
                  {r.recordedBy ? (
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      By: {r.recordedBy}
                    </ThemedText>
                  ) : null}
                  {r.chiefComplaint ? (
                    <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
                      CC: {r.chiefComplaint}
                    </ThemedText>
                  ) : null}
                  {r.notes ? (
                    <ThemedText variant="caption" color={theme.colors.textMuted} truncate>
                      {r.notes}
                    </ThemedText>
                  ) : null}
                </View>
              ) : null}
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 0,
  },
  railRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  railColumn: {
    width: 20,
    alignItems: 'center',
    paddingTop: theme.spacing.md,
  },
  nodeDot: {
    width: 12,
    height: 12,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    borderWidth: 2,
    borderColor: theme.colors.primaryLight,
  },
  dotEmergency: {
    backgroundColor: theme.colors.emergency,
    borderColor: theme.colors.emergencyBg,
  },
  dotUrgent: {
    backgroundColor: theme.colors.urgent,
    borderColor: theme.colors.urgentBg,
  },
  dotWarning: {
    backgroundColor: theme.colors.warning,
    borderColor: theme.colors.warningBg,
  },
  railLine: {
    width: 2,
    flex: 1,
    backgroundColor: theme.colors.border,
    marginTop: theme.spacing.xs,
  },
  card: {
    flex: 1,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    gap: theme.spacing.sm,
    ...theme.shadows.sm,
  },
  cardPressed: {
    opacity: 0.88,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  headerMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    flex: 1,
  },
  metricsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  metricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  footerMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.xs,
  },
});
