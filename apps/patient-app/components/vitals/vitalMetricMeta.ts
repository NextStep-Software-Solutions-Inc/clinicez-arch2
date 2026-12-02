import type { BadgeTone } from '@ui/Badge';
import type { IconName } from '@ui/Icon';
import {
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateBmi,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluateRespiratoryRate,
  evaluateSleepDuration,
  evaluateTemperature,
  type NormalizedVitalReading,
  type VitalEvaluationResult,
  type VitalTrendMetricKey,
  type VitalUrgencyLevel,
} from '@shared/safe';

export interface PatientVitalMetricMeta {
  key: VitalTrendMetricKey;
  label: string;
  shortLabel: string;
  unit: string;
  icon: IconName;
  decimals: number;
  targetHint: string;
  isSleepBars?: boolean;
  isDualBp?: boolean;
}

export const PATIENT_METRIC_META: Record<VitalTrendMetricKey, PatientVitalMetricMeta> = {
  bloodPressure: {
    key: 'bloodPressure',
    label: 'Blood Pressure',
    shortLabel: 'BP',
    unit: 'mmHg',
    icon: 'gauge',
    decimals: 0,
    targetHint: 'Target <120/80 mmHg',
    isDualBp: true,
  },
  systolicBp: {
    key: 'systolicBp',
    label: 'Systolic BP',
    shortLabel: 'Systolic',
    unit: 'mmHg',
    icon: 'gauge',
    decimals: 0,
    targetHint: 'Target 90–119 mmHg',
  },
  diastolicBp: {
    key: 'diastolicBp',
    label: 'Diastolic BP',
    shortLabel: 'Diastolic',
    unit: 'mmHg',
    icon: 'gauge',
    decimals: 0,
    targetHint: 'Target 60–79 mmHg',
  },
  meanArterialPressure: {
    key: 'meanArterialPressure',
    label: 'Mean Arterial Pressure',
    shortLabel: 'MAP',
    unit: 'mmHg',
    icon: 'gauge',
    decimals: 0,
    targetHint: 'Target 70–100 mmHg',
  },
  pulsePressure: {
    key: 'pulsePressure',
    label: 'Pulse Pressure',
    shortLabel: 'Pulse Press.',
    unit: 'mmHg',
    icon: 'activity',
    decimals: 0,
    targetHint: 'Target 25–60 mmHg',
  },
  heartRateBpm: {
    key: 'heartRateBpm',
    label: 'Heart Rate',
    shortLabel: 'Heart Rate',
    unit: 'bpm',
    icon: 'heart',
    decimals: 0,
    targetHint: 'Resting 60–100 bpm',
  },
  bloodGlucoseMgDl: {
    key: 'bloodGlucoseMgDl',
    label: 'Blood Glucose',
    shortLabel: 'Glucose',
    unit: 'mg/dL',
    icon: 'droplet',
    decimals: 0,
    targetHint: 'Fasting 70–99 mg/dL',
  },
  sleepDurationMinutes: {
    key: 'sleepDurationMinutes',
    label: 'Sleep Duration',
    shortLabel: 'Sleep',
    unit: 'hrs',
    icon: 'moon',
    decimals: 1,
    targetHint: 'Optimal 7–9 hrs/night',
    isSleepBars: true,
  },
  weightKg: {
    key: 'weightKg',
    label: 'Weight',
    shortLabel: 'Weight',
    unit: 'kg',
    icon: 'activity',
    decimals: 1,
    targetHint: 'Track steady progress',
  },
  bmi: {
    key: 'bmi',
    label: 'Body Mass Index',
    shortLabel: 'BMI',
    unit: 'kg/m2',
    icon: 'activity',
    decimals: 1,
    targetHint: 'Healthy 18.5–24.9',
  },
  temperatureCelsius: {
    key: 'temperatureCelsius',
    label: 'Temperature',
    shortLabel: 'Temp',
    unit: '°C',
    icon: 'activity',
    decimals: 1,
    targetHint: 'Normal 35.5–37.5 °C',
  },
  oxygenSaturationPercent: {
    key: 'oxygenSaturationPercent',
    label: 'Oxygen Saturation',
    shortLabel: 'SpO2',
    unit: '%',
    icon: 'heartPulse',
    decimals: 0,
    targetHint: 'Healthy >= 95%',
  },
  respiratoryRate: {
    key: 'respiratoryRate',
    label: 'Breathing Rate',
    shortLabel: 'Resp. Rate',
    unit: 'breaths/min',
    icon: 'activity',
    decimals: 0,
    targetHint: 'Typical 12–20 breaths/min',
  },
  zScoreWeightForAge: {
    key: 'zScoreWeightForAge',
    label: 'Weight-for-Age Z-Score',
    shortLabel: 'Weight Z',
    unit: 'SD',
    icon: 'trendingUp',
    decimals: 2,
    targetHint: 'Healthy -2 to +2 SD',
  },
  zScoreLengthForAge: {
    key: 'zScoreLengthForAge',
    label: 'Height/Length-for-Age Z-Score',
    shortLabel: 'Height Z',
    unit: 'SD',
    icon: 'trendingUp',
    decimals: 2,
    targetHint: 'Healthy -2 to +2 SD',
  },
  zScoreWeightForLength: {
    key: 'zScoreWeightForLength',
    label: 'Weight-for-Length Z-Score',
    shortLabel: 'WFL Z',
    unit: 'SD',
    icon: 'trendingUp',
    decimals: 2,
    targetHint: 'Healthy -2 to +2 SD',
  },
  waistCircumferenceCm: {
    key: 'waistCircumferenceCm',
    label: 'Waist Circumference',
    shortLabel: 'Waist',
    unit: 'cm',
    icon: 'activity',
    decimals: 1,
    targetHint: 'Measured at waist',
  },
  waistToHipRatio: {
    key: 'waistToHipRatio',
    label: 'Waist-to-Hip Ratio',
    shortLabel: 'WHR',
    unit: '',
    icon: 'activity',
    decimals: 2,
    targetHint: 'Proportional ratio',
  },
  headCircumferenceCm: {
    key: 'headCircumferenceCm',
    label: 'Head Circumference',
    shortLabel: 'Head Circ.',
    unit: 'cm',
    icon: 'trendingUp',
    decimals: 1,
    targetHint: 'Pediatric growth measure',
  },
  midUpperArmCircumferenceCm: {
    key: 'midUpperArmCircumferenceCm',
    label: 'Upper Arm Circumference',
    shortLabel: 'MUAC',
    unit: 'cm',
    icon: 'trendingUp',
    decimals: 1,
    targetHint: 'Pediatric nutrition measure',
  },
};

export function mapUrgencyToBadgeTone(level: VitalUrgencyLevel | 'info'): BadgeTone {
  switch (level) {
    case 'routine':
      return 'success';
    case 'warning':
      return 'warning';
    case 'urgent':
      return 'urgent';
    case 'emergency':
      return 'danger';
    case 'info':
    default:
      return 'info';
  }
}

export function mapUrgencyToStatusLabel(level: VitalUrgencyLevel | 'info'): string {
  switch (level) {
    case 'routine':
      return 'Healthy';
    case 'warning':
      return 'Watch';
    case 'urgent':
      return 'Follow Up';
    case 'emergency':
      return 'Urgent';
    case 'info':
    default:
      return 'Note';
  }
}

export function formatSleepMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) {
    return '—';
  }
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatMetricValue(
  metric: VitalTrendMetricKey,
  value: number | null | undefined,
  reading?: NormalizedVitalReading | null,
): string {
  if (metric === 'bloodPressure' && reading) {
    if (reading.systolicBp !== undefined && reading.diastolicBp !== undefined) {
      return `${reading.systolicBp}/${reading.diastolicBp}`;
    }
    if (reading.systolicBp !== undefined) {
      return `${reading.systolicBp}/—`;
    }
    if (reading.diastolicBp !== undefined) {
      return `—/${reading.diastolicBp}`;
    }
    return '—';
  }
  if (metric === 'sleepDurationMinutes') {
    return formatSleepMinutes(value);
  }
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const meta = Object.hasOwn(PATIENT_METRIC_META, metric)
    ? PATIENT_METRIC_META[metric]
    : PATIENT_METRIC_META.bloodPressure;
  const dec = meta.decimals;
  return dec > 0 ? value.toFixed(dec) : String(Math.round(value));
}

export function evaluateReadingForMetric(
  metric: VitalTrendMetricKey,
  reading: NormalizedVitalReading,
): VitalEvaluationResult | null {
  switch (metric) {
    case 'bloodPressure':
    case 'systolicBp':
    case 'diastolicBp':
      if (reading.systolicBp === undefined && reading.diastolicBp === undefined) return null;
      return evaluateBloodPressure(reading.systolicBp, reading.diastolicBp);
    case 'heartRateBpm':
      if (reading.heartRateBpm === undefined) return null;
      return evaluateHeartRate(reading.heartRateBpm);
    case 'bloodGlucoseMgDl':
      if (reading.bloodGlucoseMgDl === undefined) return null;
      return evaluateBloodGlucose(
        reading.bloodGlucoseMgDl,
        reading.bloodGlucoseContext ?? 'fasting',
      );
    case 'sleepDurationMinutes':
      if (reading.sleepDurationMinutes === undefined) return null;
      return evaluateSleepDuration(reading.sleepDurationMinutes);
    case 'temperatureCelsius':
      if (reading.temperatureCelsius === undefined) return null;
      return evaluateTemperature(reading.temperatureCelsius);
    case 'oxygenSaturationPercent':
      if (reading.oxygenSaturationPercent === undefined) return null;
      return evaluateOxygenSat(reading.oxygenSaturationPercent);
    case 'respiratoryRate':
      if (reading.respiratoryRateBreathsPerMin === undefined) return null;
      return evaluateRespiratoryRate(reading.respiratoryRateBreathsPerMin);
    case 'bmi':
      if (reading.bmi === undefined) return null;
      return evaluateBmi(reading.bmi);
    default:
      return null;
  }
}

export function formatShortDate(isoOrDate: string): string {
  const ms = Date.parse(isoOrDate);
  if (!Number.isFinite(ms)) return isoOrDate;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function formatDateTime(isoOrDate: string): string {
  const ms = Date.parse(isoOrDate);
  if (!Number.isFinite(ms)) return isoOrDate;
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
