import {
  formatClinicDate,
  formatClinicTime,
  getClinicTodayStr,
  type TriageVitals,
} from '../../services/clinicService';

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

export interface FormatVitalsTimestampOptions {
  now?: Date;
  dateFormat?: string;
  timeFormat?: string;
  timeZoneId?: string;
  separator?: string;
}

/**
 * Formats a triage vitals `recordedAt` timestamp for display in Latest Triage Vitals headers.
 * - Same clinic calendar day: time only (e.g. `09:31 AM`).
 * - Previous/other calendar day (> today in clinic timezone): date + time (e.g. `Dec 1, 2026 • 09:31 AM`).
 * - Pure date string (`YYYY-MM-DD`): formatted date without synthesizing a clock time.
 */
export function formatVitalsRecordedTimestamp(
  recordedAt?: string | Date | number | null,
  options?: FormatVitalsTimestampOptions,
): string | null {
  if (recordedAt === null || recordedAt === undefined || recordedAt === '') {
    return null;
  }

  const timeZoneId = options?.timeZoneId;
  const dateFormat = options?.dateFormat;
  const timeFormat = options?.timeFormat;
  const separator = options?.separator ?? ' • ';

  const hasClinicFormatters =
    typeof formatClinicDate === 'function' &&
    typeof formatClinicTime === 'function' &&
    typeof getClinicTodayStr === 'function';

  if (typeof recordedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(recordedAt.trim())) {
    if (hasClinicFormatters) {
      const formatted = formatClinicDate(recordedAt.trim(), {
        dateFormat,
        timeZoneId,
        fallback: '',
      });
      return formatted || null;
    }
    return recordedAt.trim();
  }

  const parsed = recordedAt instanceof Date ? recordedAt : new Date(recordedAt);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  if (hasClinicFormatters) {
    const recordedYmd = formatClinicDate(parsed, {
      dateFormat: 'yyyy-MM-dd',
      timeZoneId,
      fallback: '',
    });
    const todayYmd = getClinicTodayStr(options?.now ?? new Date(), timeZoneId);
    const timeStr = formatClinicTime(parsed, {
      timeFormat,
      timeZoneId,
      fallback: '',
    });

    if (recordedYmd && todayYmd && recordedYmd !== todayYmd) {
      const dateStr = formatClinicDate(parsed, {
        dateFormat,
        timeZoneId,
        fallback: '',
      });
      if (dateStr && timeStr) return `${dateStr}${separator}${timeStr}`;
      return dateStr || timeStr || null;
    }

    return timeStr || null;
  }

  // Fallback only if clinicService date helpers are partially mocked in isolated tests
  const now = options?.now ?? new Date();
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  const timeStr = parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return timeStr;
  const dateStr = parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return `${dateStr}${separator}${timeStr}`;
}
