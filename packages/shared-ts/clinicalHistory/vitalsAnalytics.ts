export type VitalUrgencyLevel = 'routine' | 'warning' | 'urgent' | 'emergency';

export interface VitalEvaluationResult {
  level: VitalUrgencyLevel;
  label: string;
  isAbnormal: boolean;
}

export type VitalTrendMetricKey =
  | 'bloodPressure'
  | 'systolicBp'
  | 'diastolicBp'
  | 'meanArterialPressure'
  | 'pulsePressure'
  | 'heartRateBpm'
  | 'respiratoryRate'
  | 'temperatureCelsius'
  | 'oxygenSaturationPercent'
  | 'weightKg'
  | 'bmi'
  | 'bloodGlucoseMgDl'
  | 'sleepDurationMinutes'
  | 'zScoreWeightForAge'
  | 'zScoreLengthForAge'
  | 'zScoreWeightForLength'
  | 'waistCircumferenceCm'
  | 'waistToHipRatio'
  | 'headCircumferenceCm'
  | 'midUpperArmCircumferenceCm';

/**
 * Tier 3 metrics (`painScore`, `visualAcuity`) are supported in Flowsheet, Timeline,
 * and Detail Inspection structures, and explicitly excluded from standalone trend charts.
 */
export type VitalMetricKey = VitalTrendMetricKey | 'painScore' | 'visualAcuity';

export const PLOTTABLE_VITAL_METRICS: ReadonlyArray<VitalTrendMetricKey> = [
  'bloodPressure',
  'systolicBp',
  'diastolicBp',
  'meanArterialPressure',
  'pulsePressure',
  'heartRateBpm',
  'respiratoryRate',
  'temperatureCelsius',
  'oxygenSaturationPercent',
  'weightKg',
  'bmi',
  'bloodGlucoseMgDl',
  'sleepDurationMinutes',
  'zScoreWeightForAge',
  'zScoreLengthForAge',
  'zScoreWeightForLength',
  'waistCircumferenceCm',
  'waistToHipRatio',
  'headCircumferenceCm',
  'midUpperArmCircumferenceCm',
];

const NON_PLOTTABLE_METRICS = new Set<VitalMetricKey>(['painScore', 'visualAcuity']);

export function isPlottableVitalMetric(metric: VitalMetricKey): metric is VitalTrendMetricKey {
  return !NON_PLOTTABLE_METRICS.has(metric);
}

export type VitalSourceKind =
  | 'triage'
  | 'clinic_vitals'
  | 'bp_log'
  | 'pre_procedure'
  | 'post_procedure'
  | 'self_logged'
  | 'wearable';

export type VitalTimeRange = '7d' | '30d' | '90d' | '1y' | 'all';

export interface VitalReferenceZone {
  label: string;
  min: number;
  max: number;
  level: VitalUrgencyLevel;
}

export interface NormalizedVitalReading {
  id: string;
  recordedAt: string;
  timestampMs: number;
  sourceKind: VitalSourceKind;
  sourceLabel: string;
  isPeriProcedural: boolean;
  isClinicVerified: boolean;
  recordedBy?: string | null;
  facilityName?: string | null;
  chiefComplaint?: string | null;
  location?: string | null;
  arm?: string | null;
  procedureName?: string | null;
  consultationEncounterId?: string | null;
  notes?: string | null;
  preAssessmentNotes?: string | null;
  preAssessmentRemarks?: string | null;
  triageAcuityReason?: string | null;
  homeInstructions?: string | null;
  rosCategory?: string | null;
  rosCategoryLabel?: string | null;
  dispensedItems?: ReadonlyArray<unknown> | null;
  systolicBp?: number;
  diastolicBp?: number;
  meanArterialPressure?: number;
  pulsePressure?: number;
  heartRateBpm?: number;
  respiratoryRateBreathsPerMin?: number;
  temperatureCelsius?: number;
  oxygenSaturationPercent?: number;
  bloodGlucoseMgDl?: number;
  bloodGlucoseContext?: 'fasting' | 'random';
  /** Tier 3: Flowsheet/Timeline/Detail only — NOT a standalone trend line chart metric */
  painScore?: number;
  sleepDurationMinutes?: number;
  deepSleepMinutes?: number;
  heightCm?: number;
  weightKg?: number;
  bmi?: number;
  waistCircumferenceCm?: number;
  hipCircumferenceCm?: number;
  waistToHipRatio?: number;
  skinfoldThicknessMm?: number;
  limbsCircumferenceCm?: number;
  headCircumferenceCm?: number;
  midUpperArmCircumferenceCm?: number;
  bodyLengthCm?: number;
  isMeasuredRecumbent?: boolean;
  zScoreWeightForAge?: number;
  zScoreLengthForAge?: number;
  zScoreWeightForLength?: number;
  growthZScoreCategory?: string;
  growthZScoreCode?: string;
  hasSamFormAccomplished?: boolean;
  samFormCode?: string;
  /** Tier 3: Flowsheet/Timeline/Detail only — NOT a standalone trend line chart metric */
  visionChartTypeCode?: string;
  visualAcuityLeft?: string;
  visualAcuityRight?: string;
  visionBothEyes?: string;
  visionCorrectedLeft?: string;
  visionCorrectedRight?: string;
  visionCorrectedBoth?: string;
  nearVisionLeft?: string;
  nearVisionRight?: string;
  nearVisionBoth?: string;
  visualAcuityRemarks?: string;
  rawRef?: unknown;
}

export interface MetricSummaryStats {
  metric: VitalMetricKey;
  count: number;
  latest: number | null;
  previous: number | null;
  min: number | null;
  max: number | null;
  mean: number | null;
  delta: number | null;
  inRangeCount: number;
  inRangePercent: number | null;
  trendDirection: 'up' | 'down' | 'stable' | 'insufficient';
  latestRecordedAt: string | null;
  excludedPeriProceduralCount: number;
}

export interface VitalComparisonRow {
  metric: string;
  label: string;
  unit: string;
  baselineDisplay: string;
  latestDisplay: string;
  baselineValue: number | null;
  latestValue: number | null;
  delta: number | null;
  deltaDisplay: string;
  baselineEvaluation?: VitalEvaluationResult;
  latestEvaluation?: VitalEvaluationResult;
}

export interface VitalClinicalInsight {
  id: string;
  severity: VitalUrgencyLevel | 'info';
  category:
    | 'bp'
    | 'hr'
    | 'temp'
    | 'spo2'
    | 'rr'
    | 'glucose'
    | 'bmi'
    | 'growth'
    | 'sleep'
    | 'general';
  title: string;
  description: string;
  metric?: VitalTrendMetricKey;
}

// ---------------------------------------------------------------------------
// Structural Input Interfaces (compatible with clinic-api DTOs & Drizzle rows)
// ---------------------------------------------------------------------------

export interface ClinicVitalsInput {
  id: string;
  clinicId?: string;
  queueItemId?: string | null;
  consultationEncounterId?: string | null;
  recordedByNurseName?: string | null;
  recordedAt: string;
  systolicBp?: number | null;
  diastolicBp?: number | null;
  heartRateBpm?: number | null;
  temperatureCelsius?: number | null;
  respiratoryRateBreathsPerMin?: number | null;
  oxygenSaturationPercent?: number | null;
  heightCm?: number | null;
  weightKg?: number | null;
  bmi?: number | null;
  painScore?: number | null;
  bloodGlucoseRandomMgDl?: number | null;
  notes?: string | null;
  visionChartTypeCode?: string | null;
  visualAcuityLeft?: string | null;
  visualAcuityRight?: string | null;
  visionBothEyes?: string | null;
  visionCorrectedLeft?: string | null;
  visionCorrectedRight?: string | null;
  visionCorrectedBoth?: string | null;
  nearVisionLeft?: string | null;
  nearVisionRight?: string | null;
  nearVisionBoth?: string | null;
  visualAcuityRemarks?: string | null;
  hasSamFormAccomplished?: boolean | null;
  samFormCode?: string | null;
  headCircumferenceCm?: number | null;
  midUpperArmCircumferenceCm?: number | null;
  isMeasuredRecumbent?: boolean | null;
  zScoreWeightForAge?: number | null;
  zScoreLengthForAge?: number | null;
  zScoreWeightForLength?: number | null;
  philHealthZScoreCategory?: string | null;
  philHealthZScoreCode?: string | null;
  growthZScoreCategory?: string | null;
  growthZScoreCode?: string | null;
  waistCircumferenceCm?: number | null;
  hipCircumferenceCm?: number | null;
  bodyLengthCm?: number | null;
  skinfoldThicknessMm?: number | null;
  limbsCircumferenceCm?: number | null;
  preAssessmentNotes?: string | null;
  preAssessmentRemarks?: string | null;
  triageAcuityReason?: string | null;
  homeInstructions?: string | null;
  rosCategory?: string | null;
  rosCategoryLabel?: string | null;
  chiefComplaint?: string | null;
  dispensedItems?: ReadonlyArray<unknown> | null;
}

export interface ClinicBpMonitoringLogInput {
  id?: string | null;
  recordedAt: string;
  systolic: number;
  diastolic: number;
  pulseBpm?: number | null;
  location?: string | null;
  arm?: string | null;
  remarks?: string | null;
}

export interface ClinicConsultationVitalsInput {
  id: string;
  encounterDate: string;
  doctorName?: string | null;
  bpMonitoringLogs?: ReadonlyArray<ClinicBpMonitoringLogInput> | null;
}

export interface ClinicProcedureVitalsInput {
  id: string;
  procedureName: string;
  category?: string | null;
  performedByStaffName?: string | null;
  performedAt?: string | null;
  scheduledAt: string;
  status?: string | null;
  preProcedureVitalsJson?: string | null;
  postProcedureVitalsJson?: string | null;
  consultationId?: string | null;
}

export interface PatientVitalSignRowInput {
  id: string;
  patientId?: string;
  clinicId?: string | null;
  measuredAt: string;
  heightCm?: number | null;
  weightKg?: number | null;
  bmi?: number | null;
  temperatureCelsius?: number | null;
  bpSystolic?: number | null;
  bpDiastolic?: number | null;
  heartRateBpm?: number | null;
  respiratoryRate?: number | null;
  spO2Percent?: number | null;
  fastingBloodGlucose?: number | null;
  waistCm?: number | null;
  hipCm?: number | null;
  headCircumferenceCm?: number | null;
  zScore?: number | null;
  leftVisionAcuity?: string | null;
  rightVisionAcuity?: string | null;
  bodyLengthCm?: number | null;
  skinfoldThicknessMm?: number | null;
  midUpperArmCircCm?: number | null;
  takenBy?: string | null;
  facility?: string | null;
  serverId?: string | null;
}

export interface PatientVitalTelemetryRowInput {
  id: string;
  patientId?: string;
  recordedAt: string;
  heartRateBpm?: number | null;
  bpSystolic?: number | null;
  bpDiastolic?: number | null;
  fastingBloodGlucose?: number | null;
  sleepDurationMinutes?: number | null;
  deepSleepMinutes?: number | null;
  source?: string | null;
  serverId?: string | null;
}

// ---------------------------------------------------------------------------
// Internal Utilities
// ---------------------------------------------------------------------------

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function toTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function computeBmiIfPossible(
  explicitBmi: number | undefined,
  weightKg: number | undefined,
  heightCm: number | undefined,
  bodyLengthCm: number | undefined
): number | undefined {
  if (explicitBmi !== undefined && explicitBmi > 0) return round1(explicitBmi);
  const effectiveHeight = heightCm && heightCm > 0 ? heightCm : bodyLengthCm;
  if (weightKg && weightKg > 0 && effectiveHeight && effectiveHeight > 0) {
    const hM = effectiveHeight / 100;
    return round1(weightKg / (hM * hM));
  }
  return undefined;
}

function parseProcedureVitalsJson(jsonStr?: string | null): {
  systolicBp?: number;
  diastolicBp?: number;
  heartRateBpm?: number;
  respiratoryRateBreathsPerMin?: number;
  temperatureCelsius?: number;
  oxygenSaturationPercent?: number;
} | null {
  if (!jsonStr || !jsonStr.trim()) return null;
  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;

    const systolicBp = toFiniteNumber(
      obj.systolicBp ?? obj.bpSystolic ?? obj.systolic ?? obj.SBP ?? obj.sbp
    );
    const diastolicBp = toFiniteNumber(
      obj.diastolicBp ?? obj.bpDiastolic ?? obj.diastolic ?? obj.DBP ?? obj.dbp
    );
    const heartRateBpm = toFiniteNumber(
      obj.heartRateBpm ?? obj.heartRate ?? obj.hr ?? obj.HR ?? obj.pulse ?? obj.pulseBpm
    );
    const respiratoryRateBreathsPerMin = toFiniteNumber(
      obj.respiratoryRateBreathsPerMin ??
        obj.respiratoryRate ??
        obj.rr ??
        obj.RR
    );
    const temperatureCelsius = toFiniteNumber(
      obj.temperatureCelsius ?? obj.temperature ?? obj.temp ?? obj.Temp
    );
    const oxygenSaturationPercent = toFiniteNumber(
      obj.oxygenSaturationPercent ??
        obj.oxygenSaturation ??
        obj.spO2Percent ??
        obj.SpO2 ??
        obj.spo2 ??
        obj.SPO2
    );

    if (
      systolicBp === undefined &&
      diastolicBp === undefined &&
      heartRateBpm === undefined &&
      respiratoryRateBreathsPerMin === undefined &&
      temperatureCelsius === undefined &&
      oxygenSaturationPercent === undefined
    ) {
      return null;
    }

    return {
      systolicBp,
      diastolicBp,
      heartRateBpm,
      respiratoryRateBreathsPerMin,
      temperatureCelsius,
      oxygenSaturationPercent,
    };
  } catch {
    return null;
  }
}

function isSyntheticLatestCacheId(id?: string | null): boolean {
  if (!id) return false;
  return /_latest_/i.test(id);
}

// ---------------------------------------------------------------------------
// Clinical Threshold Evaluators (1:1 Parity with PatientSummarySpine.tsx)
// ---------------------------------------------------------------------------

export function evaluateBloodPressure(
  systolic?: number | null,
  diastolic?: number | null
): VitalEvaluationResult {
  if (
    typeof systolic !== 'number' ||
    typeof diastolic !== 'number' ||
    !Number.isFinite(systolic) ||
    !Number.isFinite(diastolic) ||
    systolic <= 0 ||
    diastolic <= 0
  ) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (systolic >= 180 || diastolic >= 120) {
    return { level: 'emergency', label: 'Crisis', isAbnormal: true };
  }
  if (systolic >= 140 || diastolic >= 90) {
    return { level: 'emergency', label: 'Stage 2 HTN', isAbnormal: true };
  }
  if (systolic < 90 || diastolic < 60) {
    return { level: 'urgent', label: 'Hypotension', isAbnormal: true };
  }
  if (systolic >= 130 || diastolic >= 80) {
    return { level: 'urgent', label: 'Stage 1 HTN', isAbnormal: true };
  }
  if (systolic >= 120 && diastolic < 80) {
    return { level: 'warning', label: 'Elevated', isAbnormal: true };
  }
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateHeartRate(hr?: number | null): VitalEvaluationResult {
  if (typeof hr !== 'number' || !Number.isFinite(hr) || hr <= 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (hr > 130) return { level: 'emergency', label: 'Marked Tachycardia', isAbnormal: true };
  if (hr > 100) return { level: 'urgent', label: 'Tachycardia', isAbnormal: true };
  if (hr < 45) return { level: 'emergency', label: 'Severe Bradycardia', isAbnormal: true };
  if (hr < 60) return { level: 'urgent', label: 'Bradycardia', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateRespiratoryRate(
  rr?: number | null,
  ageYears?: number | null
): VitalEvaluationResult {
  if (typeof rr !== 'number' || !Number.isFinite(rr) || rr <= 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }

  // Pediatric cohort evaluation (< 18 years)
  if (
    typeof ageYears === 'number' &&
    Number.isFinite(ageYears) &&
    ageYears >= 0 &&
    ageYears < 18
  ) {
    if (ageYears < 1) {
      // Infant (< 1 year): Normal 30–60
      if (rr > 70) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 60) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 20) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 30) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    if (ageYears < 3) {
      // Toddler (1–2 years): Normal 24–40
      if (rr > 50) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 40) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 15) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 24) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    if (ageYears <= 5) {
      // Preschool (3–5 years): Normal 20–30
      if (rr > 40) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 30) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 12) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 20) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    if (ageYears <= 12) {
      // School-age (6–12 years): Normal 18–25
      if (rr > 35) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 25) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 10) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 18) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    // Adolescent (13–17 years): Normal 12–20
    if (rr > 28) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
    if (rr > 20) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
    if (rr < 8) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
    if (rr < 12) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
    return { level: 'routine', label: 'Normal', isAbnormal: false };
  }

  // Adult thresholds (>= 18 years, or undefined/unspecified age)
  if (rr > 28) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
  if (rr > 20) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
  if (rr < 8) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
  if (rr < 12) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateTemperature(tempC?: number | null): VitalEvaluationResult {
  if (typeof tempC !== 'number' || !Number.isFinite(tempC) || tempC <= 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (tempC >= 38.5) return { level: 'emergency', label: 'High Fever', isAbnormal: true };
  if (tempC >= 37.6) return { level: 'warning', label: 'Pyrexia', isAbnormal: true };
  if (tempC < 35.5) return { level: 'urgent', label: 'Hypothermia', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateOxygenSat(spo2?: number | null): VitalEvaluationResult {
  if (typeof spo2 !== 'number' || !Number.isFinite(spo2) || spo2 <= 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (spo2 <= 90) return { level: 'emergency', label: 'Severe Hypoxia', isAbnormal: true };
  if (spo2 <= 94) return { level: 'warning', label: 'Mild Hypoxia', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateBmi(
  bmi?: number | null,
  options?: { isPediatric?: boolean }
): VitalEvaluationResult {
  if (typeof bmi !== 'number' || !Number.isFinite(bmi) || bmi <= 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (options?.isPediatric) {
    return { level: 'routine', label: 'Pediatric (WHO Z-Score)', isAbnormal: false };
  }
  if (bmi < 18.5) return { level: 'warning', label: 'Underweight', isAbnormal: true };
  if (bmi < 25.0) return { level: 'routine', label: 'Normal weight', isAbnormal: false };
  if (bmi < 30.0) return { level: 'warning', label: 'Overweight', isAbnormal: true };
  return { level: 'emergency', label: 'Obese', isAbnormal: true };
}

export function evaluateBloodGlucose(
  mgDl?: number | null,
  context: 'fasting' | 'random' = 'fasting'
): VitalEvaluationResult {
  if (typeof mgDl !== 'number' || !Number.isFinite(mgDl) || mgDl <= 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (mgDl < 54) return { level: 'emergency', label: 'Severe Hypoglycemia', isAbnormal: true };
  if (mgDl < 70) return { level: 'urgent', label: 'Hypoglycemia', isAbnormal: true };

  if (context === 'random') {
    if (mgDl >= 200) return { level: 'urgent', label: 'Markedly Elevated', isAbnormal: true };
    if (mgDl >= 140) return { level: 'warning', label: 'Elevated', isAbnormal: true };
    return { level: 'routine', label: 'Normal', isAbnormal: false };
  }

  // Fasting
  if (mgDl >= 200) return { level: 'emergency', label: 'Marked Hyperglycemia', isAbnormal: true };
  if (mgDl >= 126) return { level: 'urgent', label: 'Diabetes Range', isAbnormal: true };
  if (mgDl >= 100) return { level: 'warning', label: 'Impaired Fasting', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluatePainScore(score?: number | null): VitalEvaluationResult {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (score === 0) return { level: 'routine', label: 'No Pain', isAbnormal: false };
  if (score <= 3) return { level: 'routine', label: 'Mild Pain', isAbnormal: false };
  if (score <= 6) return { level: 'warning', label: 'Moderate Pain', isAbnormal: true };
  return { level: 'urgent', label: 'Severe Pain', isAbnormal: true };
}

export function evaluateSleepDuration(minutes?: number | null): VitalEvaluationResult {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return { level: 'routine', label: '—', isAbnormal: false };
  }
  if (minutes < 300) return { level: 'urgent', label: 'Very Short Sleep', isAbnormal: true };
  if (minutes < 420) return { level: 'warning', label: 'Short Sleep', isAbnormal: true };
  if (minutes <= 540) return { level: 'routine', label: 'Optimal', isAbnormal: false };
  return { level: 'warning', label: 'Extended Sleep', isAbnormal: true };
}

// ---------------------------------------------------------------------------
// Derived Hemodynamic & Anthropometric Metrics + Reference Zones
// ---------------------------------------------------------------------------

export function computeMeanArterialPressure(
  systolic?: number | null,
  diastolic?: number | null
): number | null {
  if (
    typeof systolic !== 'number' ||
    typeof diastolic !== 'number' ||
    !Number.isFinite(systolic) ||
    !Number.isFinite(diastolic) ||
    systolic <= 0 ||
    diastolic <= 0
  ) {
    return null;
  }
  return Math.round((systolic + 2 * diastolic) / 3);
}

export function computePulsePressure(
  systolic?: number | null,
  diastolic?: number | null
): number | null {
  if (
    typeof systolic !== 'number' ||
    typeof diastolic !== 'number' ||
    !Number.isFinite(systolic) ||
    !Number.isFinite(diastolic) ||
    systolic <= 0 ||
    diastolic <= 0
  ) {
    return null;
  }
  return systolic - diastolic;
}

export function computeWaistToHipRatio(
  waistCm?: number | null,
  hipCm?: number | null
): number | null {
  if (
    typeof waistCm !== 'number' ||
    typeof hipCm !== 'number' ||
    !Number.isFinite(waistCm) ||
    !Number.isFinite(hipCm) ||
    waistCm <= 0 ||
    hipCm <= 0
  ) {
    return null;
  }
  return Math.round((waistCm / hipCm) * 100) / 100;
}

export function getMetricReferenceZones(
  metric: VitalMetricKey,
  options?: { ageYears?: number; glucoseContext?: 'fasting' | 'random' }
): VitalReferenceZone[] {
  switch (metric) {
    case 'bloodPressure':
    case 'systolicBp':
      return [
        { label: 'Hypotension', min: 50, max: 89, level: 'urgent' },
        { label: 'Normal', min: 90, max: 119, level: 'routine' },
        { label: 'Elevated', min: 120, max: 129, level: 'warning' },
        { label: 'Stage 1 HTN', min: 130, max: 139, level: 'urgent' },
        { label: 'Stage 2 / Crisis', min: 140, max: 220, level: 'emergency' },
      ];
    case 'diastolicBp':
      return [
        { label: 'Hypotension', min: 30, max: 59, level: 'urgent' },
        { label: 'Normal', min: 60, max: 79, level: 'routine' },
        { label: 'Stage 1 HTN', min: 80, max: 89, level: 'urgent' },
        { label: 'Stage 2 / Crisis', min: 90, max: 140, level: 'emergency' },
      ];
    case 'meanArterialPressure':
      return [
        { label: 'Low Perfusion', min: 40, max: 69, level: 'urgent' },
        { label: 'Normal MAP', min: 70, max: 100, level: 'routine' },
        { label: 'Elevated MAP', min: 101, max: 160, level: 'warning' },
      ];
    case 'pulsePressure':
      return [
        { label: 'Narrow', min: 10, max: 24, level: 'warning' },
        { label: 'Normal', min: 25, max: 60, level: 'routine' },
        { label: 'Wide', min: 61, max: 120, level: 'warning' },
      ];
    case 'heartRateBpm':
      return [
        { label: 'Severe Bradycardia', min: 20, max: 44, level: 'emergency' },
        { label: 'Bradycardia', min: 45, max: 59, level: 'urgent' },
        { label: 'Normal', min: 60, max: 100, level: 'routine' },
        { label: 'Tachycardia', min: 101, max: 130, level: 'urgent' },
        { label: 'Marked Tachycardia', min: 131, max: 220, level: 'emergency' },
      ];
    case 'respiratoryRate': {
      const age = options?.ageYears;
      let min = 12;
      let max = 20;
      if (age !== undefined && age >= 0 && age < 18) {
        if (age < 1) {
          min = 30;
          max = 60;
        } else if (age < 3) {
          min = 24;
          max = 40;
        } else if (age <= 5) {
          min = 20;
          max = 30;
        } else if (age <= 12) {
          min = 18;
          max = 25;
        }
      }
      return [{ label: 'Normal', min, max, level: 'routine' }];
    }
    case 'temperatureCelsius':
      return [
        { label: 'Hypothermia', min: 32.0, max: 35.4, level: 'urgent' },
        { label: 'Normal', min: 35.5, max: 37.5, level: 'routine' },
        { label: 'Pyrexia', min: 37.6, max: 38.4, level: 'warning' },
        { label: 'High Fever', min: 38.5, max: 42.0, level: 'emergency' },
      ];
    case 'oxygenSaturationPercent':
      return [
        { label: 'Severe Hypoxia', min: 50, max: 90, level: 'emergency' },
        { label: 'Mild Hypoxia', min: 91, max: 94, level: 'warning' },
        { label: 'Normal', min: 95, max: 100, level: 'routine' },
      ];
    case 'bmi':
      return [
        { label: 'Underweight', min: 10, max: 18.4, level: 'warning' },
        { label: 'Normal', min: 18.5, max: 24.9, level: 'routine' },
        { label: 'Overweight', min: 25.0, max: 29.9, level: 'warning' },
        { label: 'Obese', min: 30.0, max: 60.0, level: 'emergency' },
      ];
    case 'bloodGlucoseMgDl':
      return options?.glucoseContext === 'random'
        ? [
            { label: 'Hypoglycemia', min: 20, max: 69, level: 'urgent' },
            { label: 'Normal', min: 70, max: 139, level: 'routine' },
            { label: 'Elevated', min: 140, max: 199, level: 'warning' },
            { label: 'Markedly Elevated', min: 200, max: 500, level: 'urgent' },
          ]
        : [
            { label: 'Hypoglycemia', min: 20, max: 69, level: 'urgent' },
            { label: 'Normal Fasting', min: 70, max: 99, level: 'routine' },
            { label: 'Impaired Fasting', min: 100, max: 125, level: 'warning' },
            { label: 'Diabetes Range', min: 126, max: 500, level: 'urgent' },
          ];
    case 'sleepDurationMinutes':
      return [
        { label: 'Short Sleep', min: 0, max: 419, level: 'warning' },
        { label: 'Optimal (7–9h)', min: 420, max: 540, level: 'routine' },
        { label: 'Extended', min: 541, max: 840, level: 'warning' },
      ];
    case 'zScoreWeightForAge':
    case 'zScoreLengthForAge':
    case 'zScoreWeightForLength':
      return [
        { label: 'Severe (<-3 SD)', min: -5, max: -3.01, level: 'emergency' },
        { label: 'Moderate (-3 to <-2 SD)', min: -3, max: -2.01, level: 'urgent' },
        { label: 'Normal (-2 to +2 SD)', min: -2, max: 2, level: 'routine' },
        { label: 'Above +2 SD', min: 2.01, max: 5, level: 'warning' },
      ];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Normalizers (Clinic App & Patient App)
// ---------------------------------------------------------------------------

export interface NormalizeClinicVitalsOptions {
  /**
   * When `false`, peri-procedural readings are stripped from the returned array.
   * Defaults to `true` so Flowsheet and Timeline retain badged `Pre-Proc` / `Post-Proc`
   * entries, while baseline Trend/Range statistics exclude `isPeriProcedural: true`
   * unless opted in.
   */
  includePeriProcedural?: boolean;
}

export function normalizeClinicVitalsTimeline(
  vitalsHistory?: ReadonlyArray<ClinicVitalsInput> | null,
  consultations?: ReadonlyArray<ClinicConsultationVitalsInput> | null,
  procedures?: ReadonlyArray<ClinicProcedureVitalsInput> | null,
  options?: NormalizeClinicVitalsOptions
): NormalizedVitalReading[] {
  const results: NormalizedVitalReading[] = [];
  const includePeri = options?.includePeriProcedural ?? true;

  for (const v of vitalsHistory ?? []) {
    if (!v || !v.recordedAt) continue;
    const systolicBp = toFiniteNumber(v.systolicBp);
    const diastolicBp = toFiniteNumber(v.diastolicBp);
    const weightKg = toFiniteNumber(v.weightKg);
    const heightCm = toFiniteNumber(v.heightCm);
    const bodyLengthCm = toFiniteNumber(v.bodyLengthCm);
    const waistCircumferenceCm = toFiniteNumber(v.waistCircumferenceCm);
    const hipCircumferenceCm = toFiniteNumber(v.hipCircumferenceCm);
    const bloodGlucoseRandomMgDl = toFiniteNumber(v.bloodGlucoseRandomMgDl);
    const isTriage = Boolean(v.queueItemId);

    results.push({
      id: v.id,
      recordedAt: v.recordedAt,
      timestampMs: toTimestampMs(v.recordedAt),
      sourceKind: isTriage ? 'triage' : 'clinic_vitals',
      sourceLabel: isTriage ? 'Triage' : 'Clinic Vitals',
      isPeriProcedural: false,
      isClinicVerified: true,
      recordedBy: v.recordedByNurseName ?? null,
      chiefComplaint: v.chiefComplaint ?? null,
      consultationEncounterId: v.consultationEncounterId ?? null,
      notes: v.notes ?? null,
      preAssessmentNotes: v.preAssessmentNotes ?? null,
      preAssessmentRemarks: v.preAssessmentRemarks ?? null,
      triageAcuityReason: v.triageAcuityReason ?? null,
      homeInstructions: v.homeInstructions ?? null,
      rosCategory: v.rosCategory ?? null,
      rosCategoryLabel: v.rosCategoryLabel ?? null,
      dispensedItems: v.dispensedItems ?? null,
      systolicBp,
      diastolicBp,
      meanArterialPressure:
        computeMeanArterialPressure(systolicBp, diastolicBp) ?? undefined,
      pulsePressure: computePulsePressure(systolicBp, diastolicBp) ?? undefined,
      heartRateBpm: toFiniteNumber(v.heartRateBpm),
      respiratoryRateBreathsPerMin: toFiniteNumber(v.respiratoryRateBreathsPerMin),
      temperatureCelsius: toFiniteNumber(v.temperatureCelsius),
      oxygenSaturationPercent: toFiniteNumber(v.oxygenSaturationPercent),
      bloodGlucoseMgDl: bloodGlucoseRandomMgDl,
      bloodGlucoseContext: bloodGlucoseRandomMgDl !== undefined ? 'random' : undefined,
      painScore: toFiniteNumber(v.painScore),
      heightCm,
      weightKg,
      bmi: computeBmiIfPossible(toFiniteNumber(v.bmi), weightKg, heightCm, bodyLengthCm),
      waistCircumferenceCm,
      hipCircumferenceCm,
      waistToHipRatio:
        computeWaistToHipRatio(waistCircumferenceCm, hipCircumferenceCm) ?? undefined,
      skinfoldThicknessMm: toFiniteNumber(v.skinfoldThicknessMm),
      limbsCircumferenceCm: toFiniteNumber(v.limbsCircumferenceCm),
      headCircumferenceCm: toFiniteNumber(v.headCircumferenceCm),
      midUpperArmCircumferenceCm: toFiniteNumber(v.midUpperArmCircumferenceCm),
      bodyLengthCm,
      isMeasuredRecumbent: v.isMeasuredRecumbent ?? undefined,
      zScoreWeightForAge: toFiniteNumber(v.zScoreWeightForAge),
      zScoreLengthForAge: toFiniteNumber(v.zScoreLengthForAge),
      zScoreWeightForLength: toFiniteNumber(v.zScoreWeightForLength),
      growthZScoreCategory:
        v.growthZScoreCategory ?? v.philHealthZScoreCategory ?? undefined,
      growthZScoreCode: v.growthZScoreCode ?? v.philHealthZScoreCode ?? undefined,
      hasSamFormAccomplished: v.hasSamFormAccomplished ?? undefined,
      samFormCode: v.samFormCode ?? undefined,
      visionChartTypeCode: v.visionChartTypeCode ?? undefined,
      visualAcuityLeft: v.visualAcuityLeft ?? undefined,
      visualAcuityRight: v.visualAcuityRight ?? undefined,
      visionBothEyes: v.visionBothEyes ?? undefined,
      visionCorrectedLeft: v.visionCorrectedLeft ?? undefined,
      visionCorrectedRight: v.visionCorrectedRight ?? undefined,
      visionCorrectedBoth: v.visionCorrectedBoth ?? undefined,
      nearVisionLeft: v.nearVisionLeft ?? undefined,
      nearVisionRight: v.nearVisionRight ?? undefined,
      nearVisionBoth: v.nearVisionBoth ?? undefined,
      visualAcuityRemarks: v.visualAcuityRemarks ?? undefined,
      rawRef: v,
    });
  }

  for (const c of consultations ?? []) {
    if (!c) continue;
    const logs = c.bpMonitoringLogs ?? [];
    for (let idx = 0; idx < logs.length; idx++) {
      const log = logs[idx];
      if (!log) continue;
      const recordedAt = log.recordedAt || c.encounterDate;
      if (!recordedAt) continue;
      const systolicBp = toFiniteNumber(log.systolic);
      const diastolicBp = toFiniteNumber(log.diastolic);
      results.push({
        id: log.id || `bplog_${c.id}_${idx}`,
        recordedAt,
        timestampMs: toTimestampMs(recordedAt),
        sourceKind: 'bp_log',
        sourceLabel: 'BP Log',
        isPeriProcedural: false,
        isClinicVerified: true,
        recordedBy: c.doctorName ?? null,
        consultationEncounterId: c.id,
        location: log.location ?? null,
        arm: log.arm ?? null,
        notes: log.remarks ?? null,
        systolicBp,
        diastolicBp,
        meanArterialPressure:
          computeMeanArterialPressure(systolicBp, diastolicBp) ?? undefined,
        pulsePressure: computePulsePressure(systolicBp, diastolicBp) ?? undefined,
        heartRateBpm: toFiniteNumber(log.pulseBpm),
        rawRef: log,
      });
    }
  }

  if (includePeri) {
    for (const p of procedures ?? []) {
      if (!p) continue;
      const timestamp = p.performedAt || p.scheduledAt;
      if (!timestamp) continue;
      const baseTs = toTimestampMs(timestamp);

      const pre = parseProcedureVitalsJson(p.preProcedureVitalsJson);
      if (pre) {
        results.push({
          id: `proc_${p.id}_pre`,
          recordedAt: timestamp,
          timestampMs: baseTs,
          sourceKind: 'pre_procedure',
          sourceLabel: 'Pre-Proc',
          isPeriProcedural: true,
          isClinicVerified: true,
          recordedBy: p.performedByStaffName ?? null,
          procedureName: p.procedureName,
          consultationEncounterId: p.consultationId ?? null,
          systolicBp: pre.systolicBp,
          diastolicBp: pre.diastolicBp,
          meanArterialPressure:
            computeMeanArterialPressure(pre.systolicBp, pre.diastolicBp) ?? undefined,
          pulsePressure:
            computePulsePressure(pre.systolicBp, pre.diastolicBp) ?? undefined,
          heartRateBpm: pre.heartRateBpm,
          respiratoryRateBreathsPerMin: pre.respiratoryRateBreathsPerMin,
          temperatureCelsius: pre.temperatureCelsius,
          oxygenSaturationPercent: pre.oxygenSaturationPercent,
          rawRef: p,
        });
      }

      const post = parseProcedureVitalsJson(p.postProcedureVitalsJson);
      if (post) {
        results.push({
          id: `proc_${p.id}_post`,
          recordedAt: timestamp,
          timestampMs: baseTs + 1,
          sourceKind: 'post_procedure',
          sourceLabel: 'Post-Proc',
          isPeriProcedural: true,
          isClinicVerified: true,
          recordedBy: p.performedByStaffName ?? null,
          procedureName: p.procedureName,
          consultationEncounterId: p.consultationId ?? null,
          systolicBp: post.systolicBp,
          diastolicBp: post.diastolicBp,
          meanArterialPressure:
            computeMeanArterialPressure(post.systolicBp, post.diastolicBp) ?? undefined,
          pulsePressure:
            computePulsePressure(post.systolicBp, post.diastolicBp) ?? undefined,
          heartRateBpm: post.heartRateBpm,
          respiratoryRateBreathsPerMin: post.respiratoryRateBreathsPerMin,
          temperatureCelsius: post.temperatureCelsius,
          oxygenSaturationPercent: post.oxygenSaturationPercent,
          rawRef: p,
        });
      }
    }
  }

  return results.sort((a, b) => b.timestampMs - a.timestampMs);
}

export function normalizePatientVitalsTimeline(
  vitalSignsRows?: ReadonlyArray<PatientVitalSignRowInput> | null,
  telemetryRows?: ReadonlyArray<PatientVitalTelemetryRowInput> | null,
  resolveClinicName?: (clinicId?: string | null) => string | undefined | null
): NormalizedVitalReading[] {
  const clinicResults: NormalizedVitalReading[] = [];
  const clinicTimestamps = new Set<string>();
  const clinicTimestampMsList: number[] = [];

  const matchesTimestampEntry = (
    recordedAt: string,
    tsMs: number,
    fallbackStrings: Set<string>,
    msList: number[]
  ): boolean => {
    if (tsMs > 0) {
      return msList.some((m) => Math.abs(m - tsMs) <= 1000);
    }
    const trimmed = recordedAt.trim();
    return trimmed ? fallbackStrings.has(trimmed) : false;
  };

  for (const v of vitalSignsRows ?? []) {
    if (!v || !v.measuredAt) continue;
    const tsMs = toTimestampMs(v.measuredAt);
    if (tsMs > 0) {
      clinicTimestampMsList.push(tsMs);
    } else {
      const trimmed = v.measuredAt.trim();
      if (trimmed) clinicTimestamps.add(trimmed);
    }

    const systolicBp = toFiniteNumber(v.bpSystolic);
    const diastolicBp = toFiniteNumber(v.bpDiastolic);
    const weightKg = toFiniteNumber(v.weightKg);
    const heightCm = toFiniteNumber(v.heightCm);
    const bodyLengthCm = toFiniteNumber(v.bodyLengthCm);
    const waistCircumferenceCm = toFiniteNumber(v.waistCm);
    const hipCircumferenceCm = toFiniteNumber(v.hipCm);
    const glucose = toFiniteNumber(v.fastingBloodGlucose);
    const resolvedFacility =
      v.facility || (v.clinicId && resolveClinicName ? resolveClinicName(v.clinicId) : undefined) || null;

    clinicResults.push({
      id: v.id,
      recordedAt: v.measuredAt,
      timestampMs: tsMs,
      sourceKind: 'clinic_vitals',
      sourceLabel: 'Clinic Verified',
      isPeriProcedural: false,
      isClinicVerified: true,
      recordedBy: v.takenBy ?? null,
      facilityName: resolvedFacility,
      systolicBp,
      diastolicBp,
      meanArterialPressure:
        computeMeanArterialPressure(systolicBp, diastolicBp) ?? undefined,
      pulsePressure: computePulsePressure(systolicBp, diastolicBp) ?? undefined,
      heartRateBpm: toFiniteNumber(v.heartRateBpm),
      respiratoryRateBreathsPerMin: toFiniteNumber(v.respiratoryRate),
      temperatureCelsius: toFiniteNumber(v.temperatureCelsius),
      oxygenSaturationPercent: toFiniteNumber(v.spO2Percent),
      bloodGlucoseMgDl: glucose,
      bloodGlucoseContext: glucose !== undefined ? 'fasting' : undefined,
      heightCm,
      weightKg,
      bmi: computeBmiIfPossible(toFiniteNumber(v.bmi), weightKg, heightCm, bodyLengthCm),
      waistCircumferenceCm,
      hipCircumferenceCm,
      waistToHipRatio:
        computeWaistToHipRatio(waistCircumferenceCm, hipCircumferenceCm) ?? undefined,
      headCircumferenceCm: toFiniteNumber(v.headCircumferenceCm),
      bodyLengthCm,
      skinfoldThicknessMm: toFiniteNumber(v.skinfoldThicknessMm),
      midUpperArmCircumferenceCm: toFiniteNumber(v.midUpperArmCircCm),
      zScoreWeightForAge: toFiniteNumber(v.zScore),
      visualAcuityLeft: v.leftVisionAcuity ?? undefined,
      visualAcuityRight: v.rightVisionAcuity ?? undefined,
      rawRef: v,
    });
  }

  // Track real (non-synthetic) telemetry timestamps so synthetic `${patientId}_latest_*`
  // cache snapshots from homeDashboardService.ts:760 are deduplicated cleanly.
  const realTelemetryTimestamps = new Set<string>();
  const realTelemetryTimestampMsList: number[] = [];
  const realTelemetryRows: PatientVitalTelemetryRowInput[] = [];
  const syntheticCacheRows: PatientVitalTelemetryRowInput[] = [];
  const seenRealTelemetryIds = new Set<string>();
  const seenRealTelemetryServerIds = new Set<string>();

  for (const t of telemetryRows ?? []) {
    if (!t || !t.recordedAt) continue;
    if (isSyntheticLatestCacheId(t.id) || isSyntheticLatestCacheId(t.serverId)) {
      syntheticCacheRows.push(t);
    } else {
      const idKey = t.id?.trim() || null;
      const serverIdKey = t.serverId?.trim() || null;
      if (
        (idKey && (seenRealTelemetryIds.has(idKey) || seenRealTelemetryServerIds.has(idKey))) ||
        (serverIdKey &&
          (seenRealTelemetryServerIds.has(serverIdKey) || seenRealTelemetryIds.has(serverIdKey)))
      ) {
        continue;
      }
      if (idKey) seenRealTelemetryIds.add(idKey);
      if (serverIdKey) seenRealTelemetryServerIds.add(serverIdKey);

      const tsMs = toTimestampMs(t.recordedAt);
      if (tsMs > 0) {
        realTelemetryTimestampMsList.push(tsMs);
      } else {
        const trimmed = t.recordedAt.trim();
        if (trimmed) realTelemetryTimestamps.add(trimmed);
      }
      realTelemetryRows.push(t);
    }
  }

  const mapTelemetryRow = (t: PatientVitalTelemetryRowInput): NormalizedVitalReading => {
    const tsMs = toTimestampMs(t.recordedAt);
    const systolicBp = toFiniteNumber(t.bpSystolic);
    const diastolicBp = toFiniteNumber(t.bpDiastolic);
    const glucose = toFiniteNumber(t.fastingBloodGlucose);
    const srcRaw = (t.source || '').trim();
    const isWearable = /apple|health|fit|garmin|watch|wearable|sync/i.test(srcRaw);

    return {
      id: t.id,
      recordedAt: t.recordedAt,
      timestampMs: tsMs,
      sourceKind: isWearable ? 'wearable' : 'self_logged',
      sourceLabel: srcRaw || 'Self-Logged',
      isPeriProcedural: false,
      isClinicVerified: false,
      facilityName: srcRaw || 'Personal Log',
      systolicBp,
      diastolicBp,
      meanArterialPressure:
        computeMeanArterialPressure(systolicBp, diastolicBp) ?? undefined,
      pulsePressure: computePulsePressure(systolicBp, diastolicBp) ?? undefined,
      heartRateBpm: toFiniteNumber(t.heartRateBpm),
      bloodGlucoseMgDl: glucose,
      bloodGlucoseContext: glucose !== undefined ? 'fasting' : undefined,
      sleepDurationMinutes: toFiniteNumber(t.sleepDurationMinutes),
      deepSleepMinutes: toFiniteNumber(t.deepSleepMinutes),
      rawRef: t,
    };
  };

  const telemetryResults: NormalizedVitalReading[] = [];
  for (const t of realTelemetryRows) {
    telemetryResults.push(mapTelemetryRow(t));
  }

  // Only keep a synthetic `${patientId}_latest_*` cache row if it does NOT duplicate
  // an existing clinic `vitalSigns` row, real `patientVitalTelemetry` row, or earlier synthetic row.
  const seenSyntheticTimestamps = new Set<string>();
  const seenSyntheticTimestampMsList: number[] = [];
  for (const t of syntheticCacheRows) {
    const tsMs = toTimestampMs(t.recordedAt);
    if (
      matchesTimestampEntry(t.recordedAt, tsMs, clinicTimestamps, clinicTimestampMsList) ||
      matchesTimestampEntry(
        t.recordedAt,
        tsMs,
        realTelemetryTimestamps,
        realTelemetryTimestampMsList
      ) ||
      matchesTimestampEntry(
        t.recordedAt,
        tsMs,
        seenSyntheticTimestamps,
        seenSyntheticTimestampMsList
      )
    ) {
      continue;
    }
    if (tsMs > 0) {
      seenSyntheticTimestampMsList.push(tsMs);
    } else {
      const trimmed = t.recordedAt.trim();
      if (trimmed) seenSyntheticTimestamps.add(trimmed);
    }
    telemetryResults.push(mapTelemetryRow(t));
  }

  return [...clinicResults, ...telemetryResults].sort(
    (a, b) => b.timestampMs - a.timestampMs
  );
}

// ---------------------------------------------------------------------------
// Time-Range Filtering, Value Extraction, Statistical Summary & Comparator
// ---------------------------------------------------------------------------

export function filterVitalsByTimeRange(
  readings: ReadonlyArray<NormalizedVitalReading>,
  range: VitalTimeRange,
  referenceDate: Date | number = Date.now()
): NormalizedVitalReading[] {
  if (range === 'all') return [...readings];
  const refMs =
    typeof referenceDate === 'number' ? referenceDate : referenceDate.getTime();
  const days =
    range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : 365;
  const cutoffMs = refMs - days * 24 * 60 * 60 * 1000;
  return readings.filter((r) => r.timestampMs >= cutoffMs);
}

export function getReadingMetricValue(
  reading: NormalizedVitalReading,
  metric: VitalMetricKey
): number | null {
  switch (metric) {
    case 'bloodPressure':
    case 'systolicBp':
      return reading.systolicBp ?? null;
    case 'diastolicBp':
      return reading.diastolicBp ?? null;
    case 'meanArterialPressure':
      return reading.meanArterialPressure ?? null;
    case 'pulsePressure':
      return reading.pulsePressure ?? null;
    case 'heartRateBpm':
      return reading.heartRateBpm ?? null;
    case 'respiratoryRate':
      return reading.respiratoryRateBreathsPerMin ?? null;
    case 'temperatureCelsius':
      return reading.temperatureCelsius ?? null;
    case 'oxygenSaturationPercent':
      return reading.oxygenSaturationPercent ?? null;
    case 'weightKg':
      return reading.weightKg ?? null;
    case 'bmi':
      return reading.bmi ?? null;
    case 'bloodGlucoseMgDl':
      return reading.bloodGlucoseMgDl ?? null;
    case 'sleepDurationMinutes':
      return reading.sleepDurationMinutes ?? null;
    case 'zScoreWeightForAge':
      return reading.zScoreWeightForAge ?? null;
    case 'zScoreLengthForAge':
      return reading.zScoreLengthForAge ?? null;
    case 'zScoreWeightForLength':
      return reading.zScoreWeightForLength ?? null;
    case 'waistCircumferenceCm':
      return reading.waistCircumferenceCm ?? null;
    case 'waistToHipRatio':
      return reading.waistToHipRatio ?? null;
    case 'headCircumferenceCm':
      return reading.headCircumferenceCm ?? null;
    case 'midUpperArmCircumferenceCm':
      return reading.midUpperArmCircumferenceCm ?? null;
    case 'painScore':
      return reading.painScore ?? null;
    case 'visualAcuity':
      return null;
  }
}

function isReadingInRangeForMetric(
  reading: NormalizedVitalReading,
  metric: VitalMetricKey,
  options?: { ageYears?: number; glucoseContext?: 'fasting' | 'random'; isPediatric?: boolean }
): boolean {
  switch (metric) {
    case 'bloodPressure':
    case 'systolicBp':
    case 'diastolicBp':
      return !evaluateBloodPressure(reading.systolicBp, reading.diastolicBp).isAbnormal;
    case 'meanArterialPressure':
      return (
        reading.meanArterialPressure !== undefined &&
        reading.meanArterialPressure >= 70 &&
        reading.meanArterialPressure <= 100
      );
    case 'pulsePressure':
      return (
        reading.pulsePressure !== undefined &&
        reading.pulsePressure >= 25 &&
        reading.pulsePressure <= 60
      );
    case 'heartRateBpm':
      return !evaluateHeartRate(reading.heartRateBpm).isAbnormal;
    case 'respiratoryRate':
      return !evaluateRespiratoryRate(
        reading.respiratoryRateBreathsPerMin,
        options?.ageYears
      ).isAbnormal;
    case 'temperatureCelsius':
      return !evaluateTemperature(reading.temperatureCelsius).isAbnormal;
    case 'oxygenSaturationPercent':
      return !evaluateOxygenSat(reading.oxygenSaturationPercent).isAbnormal;
    case 'bmi':
      return !evaluateBmi(reading.bmi, { isPediatric: options?.isPediatric }).isAbnormal;
    case 'bloodGlucoseMgDl':
      return !evaluateBloodGlucose(
        reading.bloodGlucoseMgDl,
        options?.glucoseContext ?? reading.bloodGlucoseContext ?? 'fasting'
      ).isAbnormal;
    case 'sleepDurationMinutes':
      return !evaluateSleepDuration(reading.sleepDurationMinutes).isAbnormal;
    case 'painScore':
      return !evaluatePainScore(reading.painScore).isAbnormal;
    case 'zScoreWeightForAge':
      return (
        reading.zScoreWeightForAge !== undefined &&
        reading.zScoreWeightForAge >= -2 &&
        reading.zScoreWeightForAge <= 2
      );
    case 'zScoreLengthForAge':
      return (
        reading.zScoreLengthForAge !== undefined &&
        reading.zScoreLengthForAge >= -2 &&
        reading.zScoreLengthForAge <= 2
      );
    case 'zScoreWeightForLength':
      return (
        reading.zScoreWeightForLength !== undefined &&
        reading.zScoreWeightForLength >= -2 &&
        reading.zScoreWeightForLength <= 2
      );
    default:
      return true;
  }
}

export interface ComputeStatsOptions {
  /** Exclude `isPeriProcedural: true` readings by default to protect resting baseline stats */
  includePeriProcedural?: boolean;
  ageYears?: number;
  glucoseContext?: 'fasting' | 'random';
  isPediatric?: boolean;
}

export function getTrendEligibleReadings(
  readings: ReadonlyArray<NormalizedVitalReading>,
  options?: { includePeriProcedural?: boolean }
): NormalizedVitalReading[] {
  if (options?.includePeriProcedural) return [...readings];
  return readings.filter((r) => !r.isPeriProcedural);
}

export function computeMetricSummaryStats(
  readings: ReadonlyArray<NormalizedVitalReading>,
  metric: VitalMetricKey,
  options?: ComputeStatsOptions
): MetricSummaryStats {
  const includePeri = options?.includePeriProcedural === true;
  let excludedPeriProceduralCount = 0;

  const eligible: { reading: NormalizedVitalReading; value: number }[] = [];
  for (const r of readings) {
    const val = getReadingMetricValue(r, metric);
    if (val === null || !Number.isFinite(val)) continue;
    if (r.isPeriProcedural && !includePeri) {
      excludedPeriProceduralCount++;
      continue;
    }
    eligible.push({ reading: r, value: val });
  }

  eligible.sort((a, b) => b.reading.timestampMs - a.reading.timestampMs);

  if (eligible.length === 0) {
    return {
      metric,
      count: 0,
      latest: null,
      previous: null,
      min: null,
      max: null,
      mean: null,
      delta: null,
      inRangeCount: 0,
      inRangePercent: null,
      trendDirection: 'insufficient',
      latestRecordedAt: null,
      excludedPeriProceduralCount,
    };
  }

  const values = eligible.map((e) => e.value);
  const latest = values[0];
  const previous = values.length >= 2 ? values[1] : null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const mean = round1(values.reduce((acc, v) => acc + v, 0) / values.length);
  const delta = previous !== null ? round1(latest - previous) : null;

  let inRangeCount = 0;
  for (const item of eligible) {
    if (isReadingInRangeForMetric(item.reading, metric, options)) {
      inRangeCount++;
    }
  }
  const inRangePercent = Math.round((inRangeCount / eligible.length) * 100);

  let trendDirection: MetricSummaryStats['trendDirection'] = 'insufficient';
  if (delta !== null) {
    const threshold =
      metric === 'zScoreWeightForAge' ||
      metric === 'zScoreLengthForAge' ||
      metric === 'zScoreWeightForLength' ||
      metric === 'waistToHipRatio'
        ? 0.05
        : metric === 'temperatureCelsius' || metric === 'bmi'
          ? 0.2
          : 1;
    if (Math.abs(delta) < threshold) trendDirection = 'stable';
    else trendDirection = delta > 0 ? 'up' : 'down';
  }

  return {
    metric,
    count: eligible.length,
    latest,
    previous,
    min,
    max,
    mean,
    delta,
    inRangeCount,
    inRangePercent,
    trendDirection,
    latestRecordedAt: eligible[0].reading.recordedAt,
    excludedPeriProceduralCount,
  };
}

export function compareVitalReadings(
  baseline: NormalizedVitalReading | null | undefined,
  latest: NormalizedVitalReading | null | undefined,
  options?: { ageYears?: number; isPediatric?: boolean }
): VitalComparisonRow[] {
  if (!baseline && !latest) return [];
  const rows: VitalComparisonRow[] = [];

  const isFiniteNum = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v);

  const fmtVal = (v: number | undefined | null, decimals = 0): string => {
    if (!isFiniteNum(v)) return '—';
    return decimals > 0 ? v.toFixed(decimals) : String(Math.round(v));
  };

  const fmtDelta = (
    b: number | undefined | null,
    l: number | undefined | null,
    unit: string,
    decimals = 0
  ): { delta: number | null; display: string } => {
    if (!isFiniteNum(b) || !isFiniteNum(l)) {
      return { delta: null, display: '—' };
    }
    const diff = Number((l - b).toFixed(decimals));
    if (diff === 0) return { delta: 0, display: 'No change' };
    const sign = diff > 0 ? '+' : '';
    return {
      delta: diff,
      display: `${sign}${decimals > 0 ? diff.toFixed(decimals) : diff}${unit ? ` ${unit}` : ''}`,
    };
  };

  // Blood Pressure
  const hasBaselineBp =
    isFiniteNum(baseline?.systolicBp) && isFiniteNum(baseline?.diastolicBp);
  const hasLatestBp =
    isFiniteNum(latest?.systolicBp) && isFiniteNum(latest?.diastolicBp);
  if (hasBaselineBp || hasLatestBp) {
    const bSys = hasBaselineBp ? baseline!.systolicBp! : undefined;
    const bDia = hasBaselineBp ? baseline!.diastolicBp! : undefined;
    const lSys = hasLatestBp ? latest!.systolicBp! : undefined;
    const lDia = hasLatestBp ? latest!.diastolicBp! : undefined;
    const bStr = hasBaselineBp ? `${bSys}/${bDia}` : '—';
    const lStr = hasLatestBp ? `${lSys}/${lDia}` : '—';
    const dSys = fmtDelta(bSys, lSys, '');
    const dDia = fmtDelta(bDia, lDia, '');
    const deltaDisplay =
      dSys.delta !== null && dDia.delta !== null
        ? `${dSys.delta > 0 ? '+' : ''}${dSys.delta}/${dDia.delta > 0 ? '+' : ''}${dDia.delta} mmHg`
        : '—';
    rows.push({
      metric: 'bloodPressure',
      label: 'Blood Pressure',
      unit: 'mmHg',
      baselineDisplay: bStr,
      latestDisplay: lStr,
      baselineValue: bSys ?? null,
      latestValue: lSys ?? null,
      delta: dSys.delta,
      deltaDisplay,
      baselineEvaluation: evaluateBloodPressure(bSys, bDia),
      latestEvaluation: evaluateBloodPressure(lSys, lDia),
    });
  }

  const numericSpecs: Array<{
    metric: VitalMetricKey;
    label: string;
    unit: string;
    decimals?: number;
    getVal: (r?: NormalizedVitalReading | null) => number | undefined;
    evalFn?: (v: number | undefined, r?: NormalizedVitalReading | null) => VitalEvaluationResult;
  }> = [
    {
      metric: 'meanArterialPressure',
      label: 'Mean Arterial Pressure',
      unit: 'mmHg',
      getVal: (r) => r?.meanArterialPressure,
    },
    {
      metric: 'pulsePressure',
      label: 'Pulse Pressure',
      unit: 'mmHg',
      getVal: (r) => r?.pulsePressure,
    },
    {
      metric: 'heartRateBpm',
      label: 'Heart Rate',
      unit: 'bpm',
      getVal: (r) => r?.heartRateBpm,
      evalFn: (v) => evaluateHeartRate(v),
    },
    {
      metric: 'respiratoryRate',
      label: 'Respiratory Rate',
      unit: 'cpm',
      getVal: (r) => r?.respiratoryRateBreathsPerMin,
      evalFn: (v) => evaluateRespiratoryRate(v, options?.ageYears),
    },
    {
      metric: 'temperatureCelsius',
      label: 'Temperature',
      unit: '°C',
      decimals: 1,
      getVal: (r) => r?.temperatureCelsius,
      evalFn: (v) => evaluateTemperature(v),
    },
    {
      metric: 'oxygenSaturationPercent',
      label: 'SpO2',
      unit: '%',
      getVal: (r) => r?.oxygenSaturationPercent,
      evalFn: (v) => evaluateOxygenSat(v),
    },
    {
      metric: 'bloodGlucoseMgDl',
      label: 'Blood Glucose',
      unit: 'mg/dL',
      getVal: (r) => r?.bloodGlucoseMgDl,
      evalFn: (v, r) => evaluateBloodGlucose(v, r?.bloodGlucoseContext ?? 'fasting'),
    },
    {
      metric: 'weightKg',
      label: 'Weight',
      unit: 'kg',
      decimals: 1,
      getVal: (r) => r?.weightKg,
    },
    {
      metric: 'bmi',
      label: 'BMI',
      unit: 'kg/m²',
      decimals: 1,
      getVal: (r) => r?.bmi,
      evalFn: (v) => evaluateBmi(v, { isPediatric: options?.isPediatric }),
    },
    {
      metric: 'sleepDurationMinutes',
      label: 'Sleep Duration',
      unit: 'min',
      getVal: (r) => r?.sleepDurationMinutes,
      evalFn: (v) => evaluateSleepDuration(v),
    },
    {
      metric: 'painScore',
      label: 'Pain Score',
      unit: '/10',
      getVal: (r) => r?.painScore,
      evalFn: (v) => evaluatePainScore(v),
    },
  ];

  for (const spec of numericSpecs) {
    const rawB = spec.getVal(baseline);
    const rawL = spec.getVal(latest);
    const bVal = isFiniteNum(rawB) ? rawB : undefined;
    const lVal = isFiniteNum(rawL) ? rawL : undefined;
    if (bVal === undefined && lVal === undefined) continue;
    const dec = spec.decimals ?? 0;
    const d = fmtDelta(bVal, lVal, spec.unit, dec);
    rows.push({
      metric: spec.metric,
      label: spec.label,
      unit: spec.unit,
      baselineDisplay: fmtVal(bVal, dec),
      latestDisplay: fmtVal(lVal, dec),
      baselineValue: bVal ?? null,
      latestValue: lVal ?? null,
      delta: d.delta,
      deltaDisplay: d.display,
      baselineEvaluation: spec.evalFn ? spec.evalFn(bVal, baseline) : undefined,
      latestEvaluation: spec.evalFn ? spec.evalFn(lVal, latest) : undefined,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Audience-Aware Automated Clinical Insights
// ---------------------------------------------------------------------------

export interface GenerateInsightsOptions {
  audience: 'clinician' | 'patient';
  ageYears?: number;
  sex?: string;
  includePeriProcedural?: boolean;
}

export function generateVitalsInsights(
  readings: ReadonlyArray<NormalizedVitalReading>,
  options: GenerateInsightsOptions
): VitalClinicalInsight[] {
  const insights: VitalClinicalInsight[] = [];
  const { audience, ageYears, sex, includePeriProcedural = false } = options;
  const isClinician = audience === 'clinician';
  const isPediatric = ageYears !== undefined && ageYears < 18;
  const isFemale = (sex || '').toLowerCase().startsWith('f');

  const isFiniteNum = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v);

  const baselineReadings = getTrendEligibleReadings(readings, {
    includePeriProcedural,
  }).sort(
    (a, b) =>
      (isFiniteNum(b.timestampMs) ? b.timestampMs : 0) -
      (isFiniteNum(a.timestampMs) ? a.timestampMs : 0)
  );

  if (baselineReadings.length === 0) {
    insights.push({
      id: 'no-baseline-vitals',
      severity: 'info',
      category: 'general',
      title: isClinician ? 'No Resting Baseline Vitals' : 'No Readings Yet',
      description: isClinician
        ? 'Only peri-procedural vitals or empty records found in the selected window.'
        : 'Log your first vital sign reading or visit a clinic to start tracking your health trends.',
    });
    return insights;
  }

  // 1. Blood Pressure Trajectory & Target Control
  const bpReadings = baselineReadings.filter(
    (r) => isFiniteNum(r.systolicBp) && isFiniteNum(r.diastolicBp)
  );

  if (bpReadings.length > 0) {
    const latestBp = bpReadings[0];
    const evalLatest = evaluateBloodPressure(latestBp.systolicBp, latestBp.diastolicBp);
    const controlledCount = bpReadings.filter(
      (r) => !evaluateBloodPressure(r.systolicBp, r.diastolicBp).isAbnormal
    ).length;
    const controlPct = Math.round((controlledCount / bpReadings.length) * 100);

    if (evalLatest.isAbnormal) {
      insights.push({
        id: 'bp-latest-status',
        severity: evalLatest.level,
        category: 'bp',
        metric: 'bloodPressure',
        title: isClinician
          ? `Latest BP ${latestBp.systolicBp}/${latestBp.diastolicBp} mmHg (${evalLatest.label})`
          : `Recent Blood Pressure: ${latestBp.systolicBp}/${latestBp.diastolicBp} mmHg`,
        description: isClinician
          ? `${controlPct}% of ${bpReadings.length} resting readings meet AHA <120/80 target.${
              isFiniteNum(latestBp.meanArterialPressure) &&
              isFiniteNum(latestBp.pulsePressure)
                ? ` MAP ${latestBp.meanArterialPressure} mmHg · PP ${latestBp.pulsePressure} mmHg.`
                : ''
            }`
          : `Your most recent reading is above the ideal range (${evalLatest.label}). Discuss this trend with your doctor at your next visit.`,
      });
    } else if (bpReadings.length >= 2) {
      insights.push({
        id: 'bp-controlled',
        severity: 'routine',
        category: 'bp',
        metric: 'bloodPressure',
        title: isClinician
          ? `BP Controlled (${controlPct}% within normal target)`
          : 'Blood Pressure in Healthy Range',
        description: isClinician
          ? `${controlledCount} of ${bpReadings.length} baseline readings <120/80 mmHg. Latest ${latestBp.systolicBp}/${latestBp.diastolicBp} mmHg.`
          : `Your recent blood pressure (${latestBp.systolicBp}/${latestBp.diastolicBp} mmHg) is within a healthy target range.`,
      });
    }

    if (
      isClinician &&
      isFiniteNum(latestBp.pulsePressure) &&
      latestBp.pulsePressure > 60
    ) {
      insights.push({
        id: 'bp-wide-pulse-pressure',
        severity: 'warning',
        category: 'bp',
        metric: 'pulsePressure',
        title: `Widened Pulse Pressure (${latestBp.pulsePressure} mmHg)`,
        description:
          'Pulse pressure >60 mmHg may reflect increased arterial stiffness or high-output physiology.',
      });
    }
  }

  // 2. Fever / Hypothermia / SpO2 / Heart Rate alerts on latest baseline reading
  const latestTemp = baselineReadings.find((r) => isFiniteNum(r.temperatureCelsius));
  if (latestTemp && isFiniteNum(latestTemp.temperatureCelsius)) {
    const tempEval = evaluateTemperature(latestTemp.temperatureCelsius);
    if (tempEval.isAbnormal) {
      const isHypothermia = tempEval.label === 'Hypothermia';
      insights.push({
        id: 'temp-abnormal',
        severity: tempEval.level,
        category: 'temp',
        metric: 'temperatureCelsius',
        title: isClinician
          ? `${tempEval.label} (${latestTemp.temperatureCelsius.toFixed(1)} °C)`
          : isHypothermia
            ? `Low Body Temperature (${latestTemp.temperatureCelsius.toFixed(1)} °C)`
            : `Elevated Temperature (${latestTemp.temperatureCelsius.toFixed(1)} °C)`,
        description: isClinician
          ? `Most recent resting temperature is ${latestTemp.temperatureCelsius.toFixed(1)} °C.`
          : isHypothermia
            ? 'Your latest recorded temperature is below normal (<35.5 °C). Warm up gradually and seek medical care promptly if symptoms persist.'
            : 'Your latest recorded temperature was outside the normal range. Monitor symptoms and seek care if fever persists.',
      });
    }
  }

  const latestSpo2 = baselineReadings.find((r) =>
    isFiniteNum(r.oxygenSaturationPercent)
  );
  if (latestSpo2 && isFiniteNum(latestSpo2.oxygenSaturationPercent)) {
    const spo2Eval = evaluateOxygenSat(latestSpo2.oxygenSaturationPercent);
    if (spo2Eval.isAbnormal) {
      insights.push({
        id: 'spo2-abnormal',
        severity: spo2Eval.level,
        category: 'spo2',
        metric: 'oxygenSaturationPercent',
        title: isClinician
          ? `${spo2Eval.label} (SpO2 ${latestSpo2.oxygenSaturationPercent}%)`
          : `Low Oxygen Level (${latestSpo2.oxygenSaturationPercent}%)`,
        description: isClinician
          ? `Latest resting oxygen saturation is ${latestSpo2.oxygenSaturationPercent}% (target ≥95%).`
          : 'Oxygen saturation is below 95%. Please contact a healthcare provider promptly if you feel short of breath.',
      });
    }
  }

  const latestHr = baselineReadings.find((r) => isFiniteNum(r.heartRateBpm));
  if (latestHr && isFiniteNum(latestHr.heartRateBpm)) {
    const hrEval = evaluateHeartRate(latestHr.heartRateBpm);
    if (hrEval.isAbnormal) {
      insights.push({
        id: 'hr-abnormal',
        severity: hrEval.level,
        category: 'hr',
        metric: 'heartRateBpm',
        title: isClinician
          ? `${hrEval.label} (${latestHr.heartRateBpm} bpm)`
          : `Heart Rate Outside Resting Range (${latestHr.heartRateBpm} bpm)`,
        description: isClinician
          ? `Latest resting pulse is ${latestHr.heartRateBpm} bpm.`
          : 'Your resting heart rate was outside the typical 60–100 bpm window. Share this with your clinician if accompanied by dizziness or palpitations.',
      });
    }
  }

  // 3. Blood Glucose
  const glucoseReadings = baselineReadings.filter((r) =>
    isFiniteNum(r.bloodGlucoseMgDl)
  );
  if (glucoseReadings.length > 0) {
    const latestGluc = glucoseReadings[0];
    const glucEval = evaluateBloodGlucose(
      latestGluc.bloodGlucoseMgDl,
      latestGluc.bloodGlucoseContext ?? 'fasting'
    );
    if (glucEval.isAbnormal) {
      insights.push({
        id: 'glucose-abnormal',
        severity: glucEval.level,
        category: 'glucose',
        metric: 'bloodGlucoseMgDl',
        title: isClinician
          ? `Glucose ${latestGluc.bloodGlucoseMgDl} mg/dL (${glucEval.label})`
          : `Blood Sugar Attention (${latestGluc.bloodGlucoseMgDl} mg/dL)`,
        description: isClinician
          ? `Latest ${latestGluc.bloodGlucoseContext ?? 'fasting'} glucose is ${latestGluc.bloodGlucoseMgDl} mg/dL.`
          : 'Your recent blood glucose reading is outside the usual target range. Discuss diet and follow-up testing with your doctor.',
      });
    }
  }

  // 4. Anthropometrics / Pediatric WHO Z-score or Adult BMI/WHR
  const growthReadings = baselineReadings.filter(
    (r) =>
      isFiniteNum(r.zScoreWeightForAge) ||
      isFiniteNum(r.zScoreLengthForAge) ||
      isFiniteNum(r.zScoreWeightForLength)
  );

  if (growthReadings.length > 0 && (isPediatric || ageYears === undefined)) {
    const latestGrowth = growthReadings[0];
    const cat = latestGrowth.growthZScoreCategory;
    if (cat && !/\bnormal\b/i.test(cat)) {
      insights.push({
        id: 'growth-zscore-flag',
        severity: /severe|sam|obese/i.test(cat) ? 'emergency' : 'urgent',
        category: 'growth',
        metric: 'zScoreWeightForAge',
        title: isClinician
          ? `WHO Growth Alert: ${cat}`
          : 'Child Growth Follow-Up Recommended',
        description: isClinician
          ? `Latest WHO Z-score assessment flagged "${cat}". Review WAZ/HAZ/WHZ trajectory and nutritional intervention.`
          : 'Recent growth measurements suggest reviewing your child’s nutrition and growth chart with your pediatrician.',
      });
    }
  } else if (!isPediatric) {
    const latestAnthro = baselineReadings.find(
      (r) => isFiniteNum(r.bmi) || isFiniteNum(r.waistToHipRatio)
    );
    if (latestAnthro && isFiniteNum(latestAnthro.bmi)) {
      const bmiEval = evaluateBmi(latestAnthro.bmi, { isPediatric: false });
      if (bmiEval.isAbnormal) {
        insights.push({
          id: 'bmi-status',
          severity: bmiEval.level,
          category: 'bmi',
          metric: 'bmi',
          title: isClinician
            ? `BMI ${latestAnthro.bmi} kg/m² (${bmiEval.label})`
            : `Body Mass Index: ${latestAnthro.bmi} (${bmiEval.label})`,
          description: isClinician
            ? `Adult BMI classification: ${bmiEval.label}${
                isFiniteNum(latestAnthro.waistCircumferenceCm)
                  ? ` · Waist ${latestAnthro.waistCircumferenceCm} cm${
                      latestAnthro.waistCircumferenceCm >= (isFemale ? 80 : 90)
                        ? ' (Central obesity risk)'
                        : ''
                    }`
                  : ''
              }.`
            : 'Maintaining balanced nutrition and regular physical activity helps keep your weight and cardiometabolic health on track.',
        });
      }
    }
  }

  // 5. Sleep (Patient App primarily)
  if (!isClinician) {
    const sleepReadings = baselineReadings.filter(
      (r) => isFiniteNum(r.sleepDurationMinutes) && r.sleepDurationMinutes > 0
    );
    if (sleepReadings.length > 0) {
      const avgSleepMin = Math.round(
        sleepReadings.reduce((s, r) => s + (r.sleepDurationMinutes ?? 0), 0) /
          sleepReadings.length
      );
      const sleepEval = evaluateSleepDuration(avgSleepMin);
      const hrs = (avgSleepMin / 60).toFixed(1);
      insights.push({
        id: 'sleep-summary',
        severity: sleepEval.isAbnormal ? sleepEval.level : 'routine',
        category: 'sleep',
        metric: 'sleepDurationMinutes',
        title: `Average Sleep: ${hrs} hrs/night`,
        description: sleepEval.isAbnormal
          ? 'Aiming for 7–9 hours of consistent sleep each night supports blood pressure and recovery.'
          : 'You are averaging a restorative 7–9 hours of sleep across your logged nights.',
      });
    }
  }

  return insights;
}
