import type { TriageVitals } from '../../services/clinicService';

export interface ResolvedVitalMetrics {
  systolicBp?: number;
  diastolicBp?: number;
  heartRateBpm?: number;
  respiratoryRateBreathsPerMin?: number;
  temperatureCelsius?: number;
  oxygenSaturationPercent?: number;
  weightKg?: number;
  heightCm?: number;
  bmi?: number;
}

type LegacyVitalsAliases = TriageVitals & {
  heartRate?: number;
  respiratoryRate?: number;
  temperature?: number;
  oxygenSaturation?: number;
  weight?: number;
  height?: number;
};

function toFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Resolves canonical physiological and anthropometric vitals from a TriageVitals record,
 * supporting legacy field aliases and computing BMI from weight/height when omitted.
 */
export function resolveVitalMetrics(vitals?: TriageVitals | null): ResolvedVitalMetrics {
  if (!vitals) return {};
  const raw = vitals as LegacyVitalsAliases;
  const systolicBp = toFiniteNumber(vitals.systolicBp);
  const diastolicBp = toFiniteNumber(vitals.diastolicBp);
  const heartRateBpm = toFiniteNumber(vitals.heartRateBpm ?? raw.heartRate);
  const respiratoryRateBreathsPerMin = toFiniteNumber(
    vitals.respiratoryRateBreathsPerMin ?? raw.respiratoryRate,
  );
  const temperatureCelsius = toFiniteNumber(vitals.temperatureCelsius ?? raw.temperature);
  const oxygenSaturationPercent = toFiniteNumber(
    vitals.oxygenSaturationPercent ?? raw.oxygenSaturation,
  );
  const weightKg = toFiniteNumber(vitals.weightKg ?? raw.weight);
  const heightCm = toFiniteNumber(vitals.heightCm ?? raw.height);
  const rawBmi = toFiniteNumber(vitals.bmi);

  let bmi: number | undefined;
  if (rawBmi != null && rawBmi > 0) {
    bmi = Number(rawBmi.toFixed(2));
  } else if (weightKg != null && heightCm != null && weightKg > 0 && heightCm > 0) {
    const heightM = heightCm / 100;
    bmi = Number((weightKg / (heightM * heightM)).toFixed(2));
  }

  return {
    systolicBp,
    diastolicBp,
    heartRateBpm,
    respiratoryRateBreathsPerMin,
    temperatureCelsius,
    oxygenSaturationPercent,
    weightKg,
    heightCm,
    bmi,
  };
}

/**
 * Returns true when a triage/vitals record contains at least one numeric
 * physiological or anthropometric reading (as opposed to a note-only
 * PreAssessmentNote stub migrated from v1).
 */
export function hasMeasuredVitals(vitals?: TriageVitals | null): boolean {
  if (!vitals) return false;
  const resolved = resolveVitalMetrics(vitals);
  return (
    resolved.systolicBp != null ||
    resolved.diastolicBp != null ||
    resolved.heartRateBpm != null ||
    resolved.temperatureCelsius != null ||
    resolved.respiratoryRateBreathsPerMin != null ||
    resolved.oxygenSaturationPercent != null ||
    resolved.heightCm != null ||
    resolved.weightKg != null ||
    resolved.bmi != null
  );
}

/**
 * Selects the latest vitals entry with real physiological/anthropometric measurements,
 * falling back to the first entry only when no entry contains numeric readings.
 */
export function selectLatestMeasuredVitals(
  vitalsHistory?: ReadonlyArray<TriageVitals> | null,
): TriageVitals | null {
  if (!vitalsHistory || vitalsHistory.length === 0) return null;
  const measured = vitalsHistory.find((entry) => hasMeasuredVitals(entry));
  return measured ?? vitalsHistory[0] ?? null;
}
