import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { desc, eq } from 'drizzle-orm';
import { db } from '@db/index';
import { vitalSigns, patientVitalTelemetry } from '@db/schema/index';
import { useClinicNameMap } from 'hooks/useClinicNameMap';
import { usePatientId } from 'hooks/usePatientId';
import { useProfileSync } from 'hooks/useProfileSync';
import {
  compareVitalReadings,
  computeMetricSummaryStats,
  filterVitalsByTimeRange,
  generateVitalsInsights,
  getReadingMetricValue,
  normalizePatientVitalsTimeline,
  type MetricSummaryStats,
  type NormalizedVitalReading,
  type PatientVitalSignRowInput,
  type PatientVitalTelemetryRowInput,
  type VitalClinicalInsight,
  type VitalComparisonRow,
  type VitalTimeRange,
  type VitalTrendMetricKey,
} from '@shared/safe';

export type PatientVitalsSourceFilter = 'all' | 'clinic' | 'self';
export type PatientVitalsStudioView = 'overview' | 'trends' | 'table' | 'timeline';

const CORE_PLOTTABLE_METRICS: ReadonlyArray<VitalTrendMetricKey> = [
  'bloodPressure',
  'heartRateBpm',
  'bloodGlucoseMgDl',
  'sleepDurationMinutes',
  'weightKg',
  'bmi',
  'temperatureCelsius',
  'oxygenSaturationPercent',
  'respiratoryRate',
];

const PEDIATRIC_GROWTH_METRICS: ReadonlyArray<VitalTrendMetricKey> = [
  'zScoreWeightForAge',
  'zScoreLengthForAge',
  'zScoreWeightForLength',
  'headCircumferenceCm',
  'midUpperArmCircumferenceCm',
];

export interface MergedPatientVitalsSlice {
  allReadings: NormalizedVitalReading[];
  filteredReadings: NormalizedVitalReading[];
  hasPediatricGrowth: boolean;
  hasVisionAcuity: boolean;
  availableMetrics: VitalTrendMetricKey[];
  insights: VitalClinicalInsight[];
}

export function buildMergedPatientVitalsSlice(
  vitalSignRows: ReadonlyArray<PatientVitalSignRowInput>,
  telemetryRows: ReadonlyArray<PatientVitalTelemetryRowInput>,
  options: {
    resolveClinicName?: (clinicId?: string | null) => string | undefined | null;
    timeRange?: VitalTimeRange;
    sourceFilter?: PatientVitalsSourceFilter;
    referenceDate?: Date | number;
  } = {},
): MergedPatientVitalsSlice {
  const {
    resolveClinicName,
    timeRange = 'all',
    sourceFilter = 'all',
    referenceDate = Date.now(),
  } = options;

  const allReadings = normalizePatientVitalsTimeline(
    vitalSignRows,
    telemetryRows,
    resolveClinicName,
  );

  const sourceScoped =
    sourceFilter === 'clinic'
      ? allReadings.filter((r) => r.isClinicVerified)
      : sourceFilter === 'self'
        ? allReadings.filter((r) => !r.isClinicVerified)
        : allReadings;

  const filteredReadings = filterVitalsByTimeRange(sourceScoped, timeRange, referenceDate);

  const hasPediatricGrowth = allReadings.some(
    (r) =>
      r.zScoreWeightForAge !== undefined ||
      r.zScoreLengthForAge !== undefined ||
      r.zScoreWeightForLength !== undefined ||
      r.headCircumferenceCm !== undefined ||
      r.midUpperArmCircumferenceCm !== undefined ||
      r.bodyLengthCm !== undefined,
  );

  const hasVisionAcuity = allReadings.some(
    (r) =>
      Boolean(r.visualAcuityLeft) ||
      Boolean(r.visualAcuityRight) ||
      Boolean(r.visionBothEyes) ||
      Boolean(r.visionCorrectedLeft) ||
      Boolean(r.visionCorrectedRight),
  );

  const candidateMetrics = hasPediatricGrowth
    ? [...CORE_PLOTTABLE_METRICS, ...PEDIATRIC_GROWTH_METRICS]
    : [...CORE_PLOTTABLE_METRICS];

  const availableMetrics = candidateMetrics.filter((metric) =>
    allReadings.some((r) => getReadingMetricValue(r, metric) !== null),
  );

  const insights = generateVitalsInsights(filteredReadings, { audience: 'patient' });

  return {
    allReadings,
    filteredReadings,
    hasPediatricGrowth,
    hasVisionAcuity,
    availableMetrics,
    insights,
  };
}

export interface UsePatientVitalsHistoryResult {
  isLoading: boolean;
  error: string | null;
  allReadings: NormalizedVitalReading[];
  filteredReadings: NormalizedVitalReading[];
  hasPediatricGrowth: boolean;
  hasVisionAcuity: boolean;
  availableMetrics: VitalTrendMetricKey[];
  insights: VitalClinicalInsight[];
  timeRange: VitalTimeRange;
  setTimeRange: (range: VitalTimeRange) => void;
  sourceFilter: PatientVitalsSourceFilter;
  setSourceFilter: (filter: PatientVitalsSourceFilter) => void;
  clinicCount: number;
  selfCount: number;
  getSummaryStats: (metric: VitalTrendMetricKey) => MetricSummaryStats;
  compareReadings: (
    baseline: NormalizedVitalReading | null | undefined,
    latest: NormalizedVitalReading | null | undefined,
  ) => VitalComparisonRow[];
  reload: () => Promise<void>;
}

export function usePatientVitalsHistory(): UsePatientVitalsHistoryResult {
  const patientId = usePatientId();
  const { clinicNameMap } = useClinicNameMap();

  const [vitalSignRows, setVitalSignRows] = useState<PatientVitalSignRowInput[]>([]);
  const [telemetryRows, setTelemetryRows] = useState<PatientVitalTelemetryRowInput[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [timeRange, setTimeRange] = useState<VitalTimeRange>('all');
  const [sourceFilter, setSourceFilter] = useState<PatientVitalsSourceFilter>('all');

  const seqRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    if (!hasLoadedOnceRef.current) {
      setIsLoading(true);
    }
    setError(null);

    try {
      const [vsRows, telRows] = await Promise.all([
        db
          .select()
          .from(vitalSigns)
          .where(eq(vitalSigns.patientId, patientId))
          .orderBy(desc(vitalSigns.measuredAt)),
        db
          .select()
          .from(patientVitalTelemetry)
          .where(eq(patientVitalTelemetry.patientId, patientId))
          .orderBy(desc(patientVitalTelemetry.recordedAt)),
      ]);

      if (seq !== seqRef.current) return;
      setVitalSignRows((vsRows ?? []) as PatientVitalSignRowInput[]);
      setTelemetryRows((telRows ?? []) as PatientVitalTelemetryRowInput[]);
      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (seq !== seqRef.current) return;
      console.error('Failed to load patient vitals history', err);
      setError('Unable to load your vital signs right now. Please try again.');
    } finally {
      if (seq === seqRef.current) {
        setIsLoading(false);
      }
    }
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  useProfileSync(load);

  const resolveClinicName = useCallback(
    (clinicId?: string | null) => (clinicId ? clinicNameMap[clinicId] : undefined),
    [clinicNameMap],
  );

  const slice = useMemo(
    () =>
      buildMergedPatientVitalsSlice(vitalSignRows, telemetryRows, {
        resolveClinicName,
        timeRange,
        sourceFilter,
      }),
    [vitalSignRows, telemetryRows, resolveClinicName, timeRange, sourceFilter],
  );

  const clinicCount = useMemo(
    () => slice.allReadings.filter((r) => r.isClinicVerified).length,
    [slice.allReadings],
  );

  const selfCount = useMemo(
    () => slice.allReadings.filter((r) => !r.isClinicVerified).length,
    [slice.allReadings],
  );

  const getSummaryStats = useCallback(
    (metric: VitalTrendMetricKey) => computeMetricSummaryStats(slice.filteredReadings, metric),
    [slice.filteredReadings],
  );

  const compareReadings = useCallback(
    (
      baseline: NormalizedVitalReading | null | undefined,
      latest: NormalizedVitalReading | null | undefined,
    ) => compareVitalReadings(baseline, latest),
    [],
  );

  return {
    isLoading,
    error,
    allReadings: slice.allReadings,
    filteredReadings: slice.filteredReadings,
    hasPediatricGrowth: slice.hasPediatricGrowth,
    hasVisionAcuity: slice.hasVisionAcuity,
    availableMetrics: slice.availableMetrics,
    insights: slice.insights,
    timeRange,
    setTimeRange,
    sourceFilter,
    setSourceFilter,
    clinicCount,
    selfCount,
    getSummaryStats,
    compareReadings,
    reload: load,
  };
}
