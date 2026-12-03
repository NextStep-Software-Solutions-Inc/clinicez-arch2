import React from 'react';
import { View, StyleSheet } from 'react-native';
import {
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateBmi,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluatePainScore,
  evaluateRespiratoryRate,
  evaluateSleepDuration,
  evaluateTemperature,
  type NormalizedVitalReading,
  type VitalEvaluationResult,
  type VitalUrgencyLevel,
} from '@shared/safe';
import { theme } from '../../../constants/theme';
import { formatClinicDateTime } from '../../../services/clinicService';
import { Badge, Button, Icon, Modal, ThemedText, type BadgeVariant } from '../../ui';

export interface VitalReadingDetailDrawerProps {
  visible: boolean;
  reading: NormalizedVitalReading | null;
  ageYears?: number;
  onClose: () => void;
}

function urgencyToBadgeVariant(level?: VitalUrgencyLevel): BadgeVariant {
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

interface MetricCellProps {
  label: string;
  value: string;
  evaluation?: VitalEvaluationResult;
}

function MetricCell({ label, value, evaluation }: MetricCellProps) {
  return (
    <View style={styles.metricCell}>
      <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
        {label}
      </ThemedText>
      <View style={styles.metricValueRow}>
        <ThemedText variant="bodyBold" color={theme.colors.text}>
          {value}
        </ThemedText>
        {evaluation && evaluation.label !== '—' ? (
          <Badge
            label={evaluation.label}
            variant={urgencyToBadgeVariant(evaluation.level)}
            size="xs"
          />
        ) : null}
      </View>
    </View>
  );
}

interface DispensedRecordShape {
  itemName?: string;
  dosageOrSpec?: string;
  formOrUnit?: string;
  quantityDispensed?: number;
  directionsOrInstructions?: string;
  dispensedByStaffName?: string;
  isDoctorReviewed?: boolean;
  reviewedByDoctorName?: string | null;
}

export default function VitalReadingDetailDrawer({
  visible,
  reading,
  ageYears,
  onClose,
}: VitalReadingDetailDrawerProps) {
  if (!reading) {
    return (
      <Modal visible={visible} onClose={onClose} title="Vital Reading Details" maxWidth={720}>
        <View style={styles.emptyBox}>
          <ThemedText variant="body" color={theme.colors.textMuted}>
            Select a vital sign reading to inspect all recorded clinical parameters.
          </ThemedText>
        </View>
      </Modal>
    );
  }

  const isPediatric = ageYears !== undefined && ageYears < 18;
  const bpEval = evaluateBloodPressure(reading.systolicBp, reading.diastolicBp);
  const hrEval = evaluateHeartRate(reading.heartRateBpm);
  const rrEval = evaluateRespiratoryRate(reading.respiratoryRateBreathsPerMin, ageYears);
  const tempEval = evaluateTemperature(reading.temperatureCelsius);
  const spo2Eval = evaluateOxygenSat(reading.oxygenSaturationPercent);
  const bmiEval = evaluateBmi(reading.bmi, { isPediatric });
  const glucoseEval = evaluateBloodGlucose(
    reading.bloodGlucoseMgDl,
    reading.bloodGlucoseContext ?? 'random'
  );
  const painEval = evaluatePainScore(reading.painScore);
  const sleepEval = evaluateSleepDuration(reading.sleepDurationMinutes);

  const hasVision = Boolean(
    reading.visionChartTypeCode ||
      reading.visualAcuityLeft ||
      reading.visualAcuityRight ||
      reading.visionBothEyes ||
      reading.visionCorrectedLeft ||
      reading.visionCorrectedRight ||
      reading.visionCorrectedBoth ||
      reading.nearVisionLeft ||
      reading.nearVisionRight ||
      reading.nearVisionBoth ||
      reading.visualAcuityRemarks
  );

  const hasAnthropometrics = Boolean(
    reading.heightCm != null ||
      reading.weightKg != null ||
      reading.bmi != null ||
      reading.waistCircumferenceCm != null ||
      reading.hipCircumferenceCm != null ||
      reading.waistToHipRatio != null ||
      reading.skinfoldThicknessMm != null ||
      reading.limbsCircumferenceCm != null
  );

  const hasPediatric = Boolean(
    reading.headCircumferenceCm != null ||
      reading.midUpperArmCircumferenceCm != null ||
      reading.bodyLengthCm != null ||
      reading.isMeasuredRecumbent != null ||
      reading.zScoreWeightForAge != null ||
      reading.zScoreLengthForAge != null ||
      reading.zScoreWeightForLength != null ||
      reading.growthZScoreCategory ||
      reading.growthZScoreCode ||
      reading.hasSamFormAccomplished != null ||
      reading.samFormCode
  );

  const hasNursingContext = Boolean(
    reading.chiefComplaint ||
      reading.rosCategoryLabel ||
      reading.rosCategory ||
      reading.triageAcuityReason ||
      reading.preAssessmentNotes ||
      reading.preAssessmentRemarks ||
      reading.homeInstructions ||
      reading.notes
  );

  const dispensedItems: DispensedRecordShape[] = Array.isArray(reading.dispensedItems)
    ? (reading.dispensedItems.filter(
        (item): item is DispensedRecordShape => Boolean(item && typeof item === 'object')
      ))
    : [];

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Clinical Vitals Inspection"
      subtitle={formatClinicDateTime(reading.recordedAt)}
      maxWidth={780}
      footer={
        <View style={styles.footerRow}>
          <Button title="Close" variant="secondary" size="sm" onPress={onClose} />
        </View>
      }
    >
      <View style={styles.container}>
        {/* Attribution & Source Header */}
        <View style={styles.bannerCard}>
          <View style={styles.badgeStrip}>
            <Badge
              label={reading.sourceLabel}
              variant={reading.isPeriProcedural ? 'warning' : 'primary'}
              size="sm"
            />
            {reading.isPeriProcedural ? (
              <Badge label="Excluded from Baseline Averages" variant="info" size="sm" />
            ) : null}
            {reading.procedureName ? (
              <Badge label={reading.procedureName} variant="neutral" size="sm" />
            ) : null}
            {reading.location ? (
              <Badge label={`Site: ${reading.location}`} variant="outline" size="sm" />
            ) : null}
            {reading.arm ? (
              <Badge label={`Arm: ${reading.arm}`} variant="outline" size="sm" />
            ) : null}
          </View>
          <View style={styles.metaLine}>
            <Icon name="patientVerified" size={theme.sizes.iconSm} color={theme.colors.textSecondary} />
            <ThemedText variant="small" color={theme.colors.textSecondary}>
              Recorded by: {reading.recordedBy || 'Clinic Staff'}
              {reading.facilityName ? ` • ${reading.facilityName}` : ''}
            </ThemedText>
          </View>
        </View>

        {/* 1. Hemodynamics */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Icon name="heartPulse" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Hemodynamics &amp; Cardiopulmonary
            </ThemedText>
          </View>
          <View style={styles.grid}>
            <MetricCell
              label="Blood Pressure"
              value={
                reading.systolicBp != null && reading.diastolicBp != null
                  ? `${reading.systolicBp}/${reading.diastolicBp} mmHg`
                  : '—'
              }
              evaluation={bpEval}
            />
            <MetricCell
              label="Mean Arterial Pressure (MAP)"
              value={reading.meanArterialPressure != null ? `${reading.meanArterialPressure} mmHg` : '—'}
            />
            <MetricCell
              label="Pulse Pressure (PP)"
              value={reading.pulsePressure != null ? `${reading.pulsePressure} mmHg` : '—'}
            />
            <MetricCell
              label="Heart Rate"
              value={reading.heartRateBpm != null ? `${reading.heartRateBpm} bpm` : '—'}
              evaluation={hrEval}
            />
            <MetricCell
              label="Respiratory Rate"
              value={
                reading.respiratoryRateBreathsPerMin != null
                  ? `${reading.respiratoryRateBreathsPerMin} cpm`
                  : '—'
              }
              evaluation={rrEval}
            />
            <MetricCell
              label="Oxygen Saturation (SpO2)"
              value={reading.oxygenSaturationPercent != null ? `${reading.oxygenSaturationPercent}%` : '—'}
              evaluation={spo2Eval}
            />
            <MetricCell
              label="Temperature"
              value={
                reading.temperatureCelsius != null
                  ? `${reading.temperatureCelsius.toFixed(1)} °C`
                  : '—'
              }
              evaluation={tempEval}
            />
          </View>
        </View>

        {/* 2. Metabolic & Symptom */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Icon name="activity" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Metabolic &amp; Symptom Metrics
            </ThemedText>
          </View>
          <View style={styles.grid}>
            <MetricCell
              label={`Blood Glucose (${reading.bloodGlucoseContext === 'fasting' ? 'Fasting' : 'Random'})`}
              value={reading.bloodGlucoseMgDl != null ? `${reading.bloodGlucoseMgDl} mg/dL` : '—'}
              evaluation={glucoseEval}
            />
            <MetricCell
              label="Pain Score"
              value={reading.painScore != null ? `${reading.painScore} / 10` : '—'}
              evaluation={painEval}
            />
            {reading.sleepDurationMinutes != null ? (
              <MetricCell
                label="Sleep Duration"
                value={`${Math.floor(reading.sleepDurationMinutes / 60)}h ${reading.sleepDurationMinutes % 60}m`}
                evaluation={sleepEval}
              />
            ) : null}
          </View>
        </View>

        {/* 3. Visual Acuity Matrix */}
        {hasVision ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Icon name="eye" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Visual Acuity Matrix
              </ThemedText>
              {reading.visionChartTypeCode ? (
                <Badge label={`Chart: ${reading.visionChartTypeCode}`} variant="info" size="xs" />
              ) : null}
            </View>
            <View style={styles.grid}>
              <MetricCell label="Uncorrected Right (OD)" value={reading.visualAcuityRight || '—'} />
              <MetricCell label="Uncorrected Left (OS)" value={reading.visualAcuityLeft || '—'} />
              <MetricCell label="Uncorrected Both (OU)" value={reading.visionBothEyes || '—'} />
              <MetricCell label="Corrected Right (OD)" value={reading.visionCorrectedRight || '—'} />
              <MetricCell label="Corrected Left (OS)" value={reading.visionCorrectedLeft || '—'} />
              <MetricCell label="Corrected Both (OU)" value={reading.visionCorrectedBoth || '—'} />
              <MetricCell label="Near Vision Right" value={reading.nearVisionRight || '—'} />
              <MetricCell label="Near Vision Left" value={reading.nearVisionLeft || '—'} />
              <MetricCell label="Near Vision Both" value={reading.nearVisionBoth || '—'} />
            </View>
            {reading.visualAcuityRemarks ? (
              <View style={styles.remarkBox}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Visual Acuity Remarks
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.text}>
                  {reading.visualAcuityRemarks}
                </ThemedText>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* 4. Anthropometrics */}
        {hasAnthropometrics ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Icon name="scale" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Anthropometrics &amp; Body Composition
              </ThemedText>
            </View>
            <View style={styles.grid}>
              <MetricCell
                label="Height"
                value={reading.heightCm != null ? `${reading.heightCm} cm` : '—'}
              />
              <MetricCell
                label="Weight"
                value={reading.weightKg != null ? `${reading.weightKg} kg` : '—'}
              />
              <MetricCell
                label="BMI"
                value={reading.bmi != null ? `${reading.bmi} kg/m²` : '—'}
                evaluation={bmiEval}
              />
              <MetricCell
                label="Waist Circumference"
                value={
                  reading.waistCircumferenceCm != null ? `${reading.waistCircumferenceCm} cm` : '—'
                }
              />
              <MetricCell
                label="Hip Circumference"
                value={
                  reading.hipCircumferenceCm != null ? `${reading.hipCircumferenceCm} cm` : '—'
                }
              />
              <MetricCell
                label="Waist-to-Hip Ratio (WHR)"
                value={reading.waistToHipRatio != null ? reading.waistToHipRatio.toFixed(2) : '—'}
              />
              <MetricCell
                label="Skinfold Thickness"
                value={
                  reading.skinfoldThicknessMm != null ? `${reading.skinfoldThicknessMm} mm` : '—'
                }
              />
              <MetricCell
                label="Limbs Circumference"
                value={
                  reading.limbsCircumferenceCm != null ? `${reading.limbsCircumferenceCm} cm` : '—'
                }
              />
            </View>
          </View>
        ) : null}

        {/* 5. Pediatric & WHO Growth */}
        {hasPediatric ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Icon name="baby" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Pediatric Growth, WHO Z-Scores &amp; SAM Status
              </ThemedText>
              {reading.hasSamFormAccomplished ? (
                <Badge
                  label={`SAM Form${reading.samFormCode ? `: ${reading.samFormCode}` : ' Accomplished'}`}
                  variant="warning"
                  size="xs"
                />
              ) : null}
            </View>
            <View style={styles.grid}>
              <MetricCell
                label="Head Circumference"
                value={
                  reading.headCircumferenceCm != null ? `${reading.headCircumferenceCm} cm` : '—'
                }
              />
              <MetricCell
                label="MUAC"
                value={
                  reading.midUpperArmCircumferenceCm != null
                    ? `${reading.midUpperArmCircumferenceCm} cm`
                    : '—'
                }
              />
              <MetricCell
                label="Body Length"
                value={reading.bodyLengthCm != null ? `${reading.bodyLengthCm} cm` : '—'}
              />
              <MetricCell
                label="Measurement Position"
                value={
                  reading.isMeasuredRecumbent != null
                    ? reading.isMeasuredRecumbent
                      ? 'Recumbent'
                      : 'Standing'
                    : '—'
                }
              />
              <MetricCell
                label="Weight-for-Age Z-Score"
                value={
                  reading.zScoreWeightForAge != null ? reading.zScoreWeightForAge.toFixed(2) : '—'
                }
              />
              <MetricCell
                label="Length-for-Age Z-Score"
                value={
                  reading.zScoreLengthForAge != null ? reading.zScoreLengthForAge.toFixed(2) : '—'
                }
              />
              <MetricCell
                label="Weight-for-Length Z-Score"
                value={
                  reading.zScoreWeightForLength != null
                    ? reading.zScoreWeightForLength.toFixed(2)
                    : '—'
                }
              />
              <MetricCell
                label="Growth Classification"
                value={
                  reading.growthZScoreCategory
                    ? `${reading.growthZScoreCategory}${
                        reading.growthZScoreCode ? ` (${reading.growthZScoreCode})` : ''
                      }`
                    : reading.growthZScoreCode || '—'
                }
              />
            </View>
          </View>
        ) : null}

        {/* 6. Nursing Triage & Context */}
        {hasNursingContext ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Icon name="clipboardPen" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Nursing Triage &amp; Clinical Context
              </ThemedText>
              {reading.rosCategoryLabel || reading.rosCategory ? (
                <Badge
                  label={`ROS: ${reading.rosCategoryLabel || reading.rosCategory}`}
                  variant="info"
                  size="xs"
                />
              ) : null}
            </View>
            <View style={styles.notesStack}>
              {reading.chiefComplaint ? (
                <View style={styles.noteRow}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Chief Complaint
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.text}>
                    {reading.chiefComplaint}
                  </ThemedText>
                </View>
              ) : null}
              {reading.triageAcuityReason ? (
                <View style={styles.noteRow}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Triage Acuity Reason
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.text}>
                    {reading.triageAcuityReason}
                  </ThemedText>
                </View>
              ) : null}
              {reading.preAssessmentNotes ? (
                <View style={styles.noteRow}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Pre-Assessment Notes
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.text}>
                    {reading.preAssessmentNotes}
                  </ThemedText>
                </View>
              ) : null}
              {reading.preAssessmentRemarks ? (
                <View style={styles.noteRow}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Pre-Assessment Remarks
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.text}>
                    {reading.preAssessmentRemarks}
                  </ThemedText>
                </View>
              ) : null}
              {reading.homeInstructions ? (
                <View style={styles.noteRow}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Home Instructions
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.text}>
                    {reading.homeInstructions}
                  </ThemedText>
                </View>
              ) : null}
              {reading.notes ? (
                <View style={styles.noteRow}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Notes / Remarks
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.text}>
                    {reading.notes}
                  </ThemedText>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}

        {/* 7. Linked OTC / Nurse Dispensed Items */}
        {dispensedItems.length > 0 ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Icon name="pill" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Nurse Triage Dispensed Items ({dispensedItems.length})
              </ThemedText>
            </View>
            <View style={styles.notesStack}>
              {dispensedItems.map((item, idx) => (
                <View key={`disp-${idx}`} style={styles.dispenseRow}>
                  <View style={styles.dispenseTitleRow}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {item.itemName || 'Dispensed Item'}
                      {item.dosageOrSpec ? ` • ${item.dosageOrSpec}` : ''}
                    </ThemedText>
                    <Badge
                      label={
                        item.isDoctorReviewed
                          ? `Reviewed${item.reviewedByDoctorName ? ` (${item.reviewedByDoctorName})` : ''}`
                          : 'Pending MD Review'
                      }
                      variant={item.isDoctorReviewed ? 'success' : 'warning'}
                      size="xs"
                    />
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    Qty: {item.quantityDispensed ?? 1} {item.formOrUnit || 'pcs'}
                    {item.directionsOrInstructions ? ` — ${item.directionsOrInstructions}` : ''}
                  </ThemedText>
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  emptyBox: {
    padding: theme.spacing.lg,
    alignItems: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  bannerCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  badgeStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  sectionCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    paddingBottom: theme.spacing.xs,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  metricCell: {
    minWidth: 165,
    flexGrow: 1,
    flexBasis: '30%',
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  remarkBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  notesStack: {
    gap: theme.spacing.sm,
  },
  noteRow: {
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
  },
  dispenseRow: {
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  dispenseTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
});
