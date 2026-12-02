import type { TriageVitals } from '../../services/clinicService';

/**
 * Returns true when a triage/vitals record contains at least one numeric
 * physiological or anthropometric reading (as opposed to a note-only
 * PreAssessmentNote stub migrated from v1).
 */
export function hasMeasuredVitals(vitals?: TriageVitals | null): boolean {
  if (!vitals) return false;
  return (
    vitals.systolicBp != null ||
    vitals.diastolicBp != null ||
    vitals.heartRateBpm != null ||
    vitals.temperatureCelsius != null ||
    vitals.respiratoryRateBreathsPerMin != null ||
    vitals.oxygenSaturationPercent != null ||
    vitals.heightCm != null ||
    vitals.weightKg != null ||
    vitals.bmi != null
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
