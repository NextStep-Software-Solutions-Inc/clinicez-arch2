import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import ProfileReadOnlyField from 'components/profile/ProfileReadOnlyField';
import { useAppTheme } from 'contexts/ThemeContext';
import {
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluateSleepDuration,
  evaluateTemperature,
  type NormalizedVitalReading,
} from '@shared/safe';
import {
  formatDateTime,
  formatShortDate,
  formatSleepMinutes,
  mapUrgencyToBadgeTone,
} from './vitalMetricMeta';

export interface PatientVitalsTimelineProps {
  readings: NormalizedVitalReading[];
  onLogVitals: () => void;
}

function humanizeLabel(input: string): string {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function formatLimbMeasurements(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const entries = Object.entries(parsed);

    if (!entries.length) {
      return null;
    }

    return entries
      .map(([key, value]) => {
        if (value === null || value === undefined || value === '') {
          return `${humanizeLabel(key)}: —`;
        }

        return typeof value === 'number'
          ? `${humanizeLabel(key)}: ${value} cm`
          : `${humanizeLabel(key)}: ${String(value)}`;
      })
      .join('\n');
  } catch {
    return raw;
  }
}

function getReadingSummaryBadges(reading: NormalizedVitalReading) {
  const chips: Array<{ label: string; tone: 'success' | 'warning' | 'urgent' | 'danger' | 'neutral' }> = [];

  if (reading.systolicBp !== undefined && reading.diastolicBp !== undefined) {
    const ev = evaluateBloodPressure(reading.systolicBp, reading.diastolicBp);
    chips.push({
      label: `BP ${reading.systolicBp}/${reading.diastolicBp}`,
      tone: ev.isAbnormal ? (mapUrgencyToBadgeTone(ev.level) as 'warning' | 'urgent' | 'danger') : 'success',
    });
  }
  if (reading.heartRateBpm !== undefined) {
    const ev = evaluateHeartRate(reading.heartRateBpm);
    chips.push({
      label: `HR ${reading.heartRateBpm} bpm`,
      tone: ev.isAbnormal ? (mapUrgencyToBadgeTone(ev.level) as 'warning' | 'urgent' | 'danger') : 'neutral',
    });
  }
  if (reading.bloodGlucoseMgDl !== undefined) {
    const ev = evaluateBloodGlucose(
      reading.bloodGlucoseMgDl,
      reading.bloodGlucoseContext ?? 'fasting',
    );
    chips.push({
      label: `Glucose ${reading.bloodGlucoseMgDl} mg/dL`,
      tone: ev.isAbnormal ? (mapUrgencyToBadgeTone(ev.level) as 'warning' | 'urgent' | 'danger') : 'neutral',
    });
  }
  if (reading.sleepDurationMinutes !== undefined) {
    const ev = evaluateSleepDuration(reading.sleepDurationMinutes);
    chips.push({
      label: `Sleep ${formatSleepMinutes(reading.sleepDurationMinutes)}`,
      tone: ev.isAbnormal ? 'warning' : 'neutral',
    });
  }
  if (reading.temperatureCelsius !== undefined) {
    const ev = evaluateTemperature(reading.temperatureCelsius);
    chips.push({
      label: `${reading.temperatureCelsius} °C`,
      tone: ev.isAbnormal ? (mapUrgencyToBadgeTone(ev.level) as 'warning' | 'urgent' | 'danger') : 'neutral',
    });
  }
  if (reading.oxygenSaturationPercent !== undefined) {
    const ev = evaluateOxygenSat(reading.oxygenSaturationPercent);
    chips.push({
      label: `SpO2 ${reading.oxygenSaturationPercent}%`,
      tone: ev.isAbnormal ? (mapUrgencyToBadgeTone(ev.level) as 'warning' | 'urgent' | 'danger') : 'neutral',
    });
  }
  if (reading.weightKg !== undefined) {
    chips.push({
      label: `${reading.weightKg} kg`,
      tone: 'neutral',
    });
  }

  return chips;
}

export default function PatientVitalsTimeline({
  readings,
  onLogVitals,
}: PatientVitalsTimelineProps) {
  const { colors, radii, spacing, sizes } = useAppTheme();
  const [selectedReading, setSelectedReading] = useState<NormalizedVitalReading | null>(null);

  if (readings.length === 0) {
    return (
      <EmptyState
        icon="history"
        title="No Reading History"
        message="Your clinic checkup vitals and self-logged readings will appear here in chronological order."
        actionLabel="Log Vitals"
        onActionPress={onLogVitals}
      />
    );
  }

  const rawRef = (selectedReading?.rawRef ?? null) as Record<string, any> | null;

  return (
    <View style={{ gap: spacing.sm }}>
      {readings.map((reading) => {
        const badges = getReadingSummaryBadges(reading);
        return (
          <Pressable
            key={reading.id}
            onPress={() => setSelectedReading(reading)}
            accessibilityRole="button"
            accessibilityLabel={`Inspect vital reading from ${formatShortDate(reading.recordedAt)}`}
            style={({ pressed }) => [
              styles.entryCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.xl,
                padding: spacing.md,
                gap: spacing.sm,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <View style={[styles.rowBetween, { gap: spacing.sm }]}>
              <View style={[styles.rowCenter, { gap: spacing.xs, flex: 1 }]}>
                <AppIcon
                  name={reading.isClinicVerified ? 'building' : 'user'}
                  size={sizes.iconSm}
                  color={reading.isClinicVerified ? colors.primaryText : colors.textSecondary}
                />
                <View style={{ flex: 1 }}>
                  <ThemedText variant="bodyBold" color="text" numberOfLines={1}>
                    {formatDateTime(reading.recordedAt)}
                  </ThemedText>
                  <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
                    {reading.facilityName ?? reading.recordedBy ?? reading.sourceLabel}
                  </ThemedText>
                </View>
              </View>

              <Badge
                label={reading.isClinicVerified ? 'Clinic Verified' : reading.sourceLabel}
                tone={reading.isClinicVerified ? 'primary' : 'neutral'}
                icon={reading.isClinicVerified ? 'badgeCheck' : 'user'}
                size="sm"
              />
            </View>

            <View style={[styles.chipWrap, { gap: spacing.xs }]}>
              {badges.map((b, i) => (
                <Badge key={i} label={b.label} tone={b.tone} size="sm" />
              ))}
            </View>

            <View style={[styles.rowBetween, { borderTopColor: colors.borderLight, paddingTop: spacing.xs }]}>
              <ThemedText variant="caption" color="textMuted">
                Tap for full measurements & details
              </ThemedText>
              <AppIcon name="forward" size={14} color={colors.primaryText} />
            </View>
          </Pressable>
        );
      })}

      {/* Full Reading Detail Sheet */}
      <Modal
        visible={selectedReading !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedReading(null)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.overlay, padding: spacing.md }]}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.xl,
              },
            ]}
          >
            <View
              style={[
                styles.modalHeader,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderBottomColor: colors.borderLight,
                  paddingHorizontal: spacing.lg,
                  paddingVertical: spacing.md,
                },
              ]}
            >
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <ThemedText variant="h3" color="text">
                  Reading Details
                </ThemedText>
                {selectedReading ? (
                  <ThemedText variant="caption" color="textSecondary">
                    {formatDateTime(selectedReading.recordedAt)}
                  </ThemedText>
                ) : null}
              </View>
              <Pressable
                onPress={() => setSelectedReading(null)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close reading details"
              >
                <AppIcon name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            {selectedReading ? (
              <ScrollView
                contentContainerStyle={{ padding: spacing.lg, gap: spacing.xs }}
                showsVerticalScrollIndicator={false}
              >
                <View style={{ marginBottom: spacing.sm }}>
                  <Badge
                    label={
                      selectedReading.isClinicVerified
                        ? 'Clinic Verified'
                        : selectedReading.sourceLabel
                    }
                    tone={selectedReading.isClinicVerified ? 'primary' : 'neutral'}
                    icon={selectedReading.isClinicVerified ? 'badgeCheck' : 'user'}
                  />
                </View>

                <ProfileReadOnlyField
                  label="Blood Pressure"
                  value={
                    selectedReading.systolicBp !== undefined &&
                    selectedReading.diastolicBp !== undefined
                      ? `${selectedReading.systolicBp}/${selectedReading.diastolicBp} mmHg`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Heart Rate"
                  value={
                    selectedReading.heartRateBpm !== undefined
                      ? `${selectedReading.heartRateBpm} bpm`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Breathing Rate"
                  value={
                    selectedReading.respiratoryRateBreathsPerMin !== undefined
                      ? `${selectedReading.respiratoryRateBreathsPerMin} breaths/min`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Temperature"
                  value={
                    selectedReading.temperatureCelsius !== undefined
                      ? `${selectedReading.temperatureCelsius} °C`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Oxygen Saturation (SpO2)"
                  value={
                    selectedReading.oxygenSaturationPercent !== undefined
                      ? `${selectedReading.oxygenSaturationPercent}%`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Blood Glucose"
                  value={
                    selectedReading.bloodGlucoseMgDl !== undefined
                      ? `${selectedReading.bloodGlucoseMgDl} mg/dL (${selectedReading.bloodGlucoseContext === 'random' ? 'Random' : 'Fasting'})`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Sleep Duration"
                  value={
                    selectedReading.sleepDurationMinutes !== undefined
                      ? `${formatSleepMinutes(selectedReading.sleepDurationMinutes)}${
                          selectedReading.deepSleepMinutes !== undefined
                            ? ` (Deep: ${formatSleepMinutes(selectedReading.deepSleepMinutes)})`
                            : ''
                        }`
                      : null
                  }
                />

                {/* Anthropometrics */}
                <ProfileReadOnlyField
                  label="Weight"
                  value={selectedReading.weightKg !== undefined ? `${selectedReading.weightKg} kg` : null}
                />
                <ProfileReadOnlyField
                  label="Height"
                  value={selectedReading.heightCm !== undefined ? `${selectedReading.heightCm} cm` : null}
                />
                <ProfileReadOnlyField
                  label="Body Mass Index (BMI)"
                  value={selectedReading.bmi !== undefined ? `${selectedReading.bmi} kg/m2` : null}
                />
                <ProfileReadOnlyField
                  label="Waist Circumference"
                  value={
                    selectedReading.waistCircumferenceCm !== undefined
                      ? `${selectedReading.waistCircumferenceCm} cm`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Hip Circumference"
                  value={
                    selectedReading.hipCircumferenceCm !== undefined
                      ? `${selectedReading.hipCircumferenceCm} cm`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Skinfold Thickness"
                  value={
                    selectedReading.skinfoldThicknessMm !== undefined
                      ? `${selectedReading.skinfoldThicknessMm} mm`
                      : null
                  }
                />
                <ProfileReadOnlyField
                  label="Limb Measurements"
                  value={formatLimbMeasurements(rawRef?.limbMeasurements)}
                />

                {/* Pediatric Growth (conditional) */}
                {selectedReading.headCircumferenceCm !== undefined ||
                selectedReading.bodyLengthCm !== undefined ||
                selectedReading.midUpperArmCircumferenceCm !== undefined ||
                selectedReading.zScoreWeightForAge !== undefined ? (
                  <>
                    <ProfileReadOnlyField
                      label="Head Circumference"
                      value={
                        selectedReading.headCircumferenceCm !== undefined
                          ? `${selectedReading.headCircumferenceCm} cm`
                          : null
                      }
                    />
                    <ProfileReadOnlyField
                      label="Body Length"
                      value={
                        selectedReading.bodyLengthCm !== undefined
                          ? `${selectedReading.bodyLengthCm} cm`
                          : null
                      }
                    />
                    <ProfileReadOnlyField
                      label="Mid-Upper Arm Circumference"
                      value={
                        selectedReading.midUpperArmCircumferenceCm !== undefined
                          ? `${selectedReading.midUpperArmCircumferenceCm} cm`
                          : null
                      }
                    />
                    <ProfileReadOnlyField
                      label="Growth Z-Score"
                      value={
                        selectedReading.zScoreWeightForAge !== undefined
                          ? `${selectedReading.zScoreWeightForAge}${
                              selectedReading.growthZScoreCategory
                                ? ` (${selectedReading.growthZScoreCategory})`
                                : ''
                            }`
                          : null
                      }
                    />
                  </>
                ) : null}

                {/* Vision Acuity (conditional) */}
                {selectedReading.visualAcuityLeft ||
                selectedReading.visualAcuityRight ||
                selectedReading.visionBothEyes ? (
                  <>
                    <ProfileReadOnlyField
                      label="Left Eye Vision"
                      value={selectedReading.visualAcuityLeft}
                    />
                    <ProfileReadOnlyField
                      label="Right Eye Vision"
                      value={selectedReading.visualAcuityRight}
                    />
                    <ProfileReadOnlyField
                      label="Both Eyes Vision"
                      value={selectedReading.visionBothEyes}
                    />
                  </>
                ) : null}

                {/* Attribution */}
                <ProfileReadOnlyField
                  label="Recorded By"
                  value={selectedReading.recordedBy}
                />
                <ProfileReadOnlyField
                  label="Clinic / Source"
                  value={selectedReading.facilityName ?? selectedReading.sourceLabel}
                />
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  entryCard: {
    borderWidth: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCard: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
  },
});
