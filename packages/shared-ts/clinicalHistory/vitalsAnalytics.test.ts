import { describe, expect, test } from 'bun:test';
import {
  evaluateBloodPressure,
  evaluateHeartRate,
  evaluateRespiratoryRate,
  evaluateTemperature,
  evaluateOxygenSat,
  evaluateBmi,
  evaluateBloodGlucose,
  evaluatePainScore,
  evaluateSleepDuration,
  computeMeanArterialPressure,
  computePulsePressure,
  computeWaistToHipRatio,
  getMetricReferenceZones,
  isPlottableVitalMetric,
  normalizeClinicVitalsTimeline,
  normalizePatientVitalsTimeline,
  filterVitalsByTimeRange,
  computeMetricSummaryStats,
  compareVitalReadings,
  generateVitalsInsights,
} from './vitalsAnalytics';

describe('vitalsAnalytics — Clinical Evaluators (PatientSummarySpine Parity)', () => {
  test('evaluateBloodPressure matches exact AHA & emergency thresholds', () => {
    expect(evaluateBloodPressure(185, 75)).toEqual({
      level: 'emergency',
      label: 'Crisis',
      isAbnormal: true,
    });
    expect(evaluateBloodPressure(120, 125)).toEqual({
      level: 'emergency',
      label: 'Crisis',
      isAbnormal: true,
    });
    expect(evaluateBloodPressure(140, 90)).toEqual({
      level: 'emergency',
      label: 'Stage 2 HTN',
      isAbnormal: true,
    });
    expect(evaluateBloodPressure(88, 70)).toEqual({
      level: 'urgent',
      label: 'Hypotension',
      isAbnormal: true,
    });
    expect(evaluateBloodPressure(130, 80)).toEqual({
      level: 'urgent',
      label: 'Stage 1 HTN',
      isAbnormal: true,
    });
    expect(evaluateBloodPressure(125, 75)).toEqual({
      level: 'warning',
      label: 'Elevated',
      isAbnormal: true,
    });
    expect(evaluateBloodPressure(118, 78)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateBloodPressure(undefined, undefined)).toEqual({
      level: 'routine',
      label: '—',
      isAbnormal: false,
    });
    expect(evaluateBloodPressure(0, 0)).toEqual({
      level: 'routine',
      label: '—',
      isAbnormal: false,
    });
  });

  test('evaluateHeartRate matches exact boundaries', () => {
    expect(evaluateHeartRate(131)).toEqual({
      level: 'emergency',
      label: 'Marked Tachycardia',
      isAbnormal: true,
    });
    expect(evaluateHeartRate(110)).toEqual({
      level: 'urgent',
      label: 'Tachycardia',
      isAbnormal: true,
    });
    expect(evaluateHeartRate(75)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateHeartRate(55)).toEqual({
      level: 'urgent',
      label: 'Bradycardia',
      isAbnormal: true,
    });
    expect(evaluateHeartRate(44)).toEqual({
      level: 'emergency',
      label: 'Severe Bradycardia',
      isAbnormal: true,
    });
    expect(evaluateHeartRate(0)).toEqual({
      level: 'routine',
      label: '—',
      isAbnormal: false,
    });
  });

  test('evaluateRespiratoryRate handles all 5 pediatric brackets + adult', () => {
    // Infant <1y (norm 30-60)
    expect(evaluateRespiratoryRate(45, 0)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateRespiratoryRate(61, 0)).toEqual({
      level: 'urgent',
      label: 'Tachypnea',
      isAbnormal: true,
    });
    expect(evaluateRespiratoryRate(71, 0)).toEqual({
      level: 'emergency',
      label: 'Severe Tachypnea',
      isAbnormal: true,
    });
    expect(evaluateRespiratoryRate(19, 0)).toEqual({
      level: 'emergency',
      label: 'Severe Bradypnea',
      isAbnormal: true,
    });

    // Toddler 1-2y (norm 24-40)
    expect(evaluateRespiratoryRate(32, 2)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateRespiratoryRate(41, 2)).toEqual({
      level: 'urgent',
      label: 'Tachypnea',
      isAbnormal: true,
    });
    expect(evaluateRespiratoryRate(51, 2)).toEqual({
      level: 'emergency',
      label: 'Severe Tachypnea',
      isAbnormal: true,
    });

    // Preschool 3-5y (norm 20-30) — Mateo Santos 5yo RR 22
    expect(evaluateRespiratoryRate(22, 5)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateRespiratoryRate(31, 5)).toEqual({
      level: 'urgent',
      label: 'Tachypnea',
      isAbnormal: true,
    });

    // School-age 6-12y (norm 18-25)
    expect(evaluateRespiratoryRate(22, 8)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateRespiratoryRate(26, 8)).toEqual({
      level: 'urgent',
      label: 'Tachypnea',
      isAbnormal: true,
    });

    // Adolescent 13-17y (norm 12-20)
    expect(evaluateRespiratoryRate(16, 15)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateRespiratoryRate(21, 15)).toEqual({
      level: 'urgent',
      label: 'Tachypnea',
      isAbnormal: true,
    });

    // Adult >=18 or unspecified
    expect(evaluateRespiratoryRate(16)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateRespiratoryRate(21)).toEqual({
      level: 'urgent',
      label: 'Tachypnea',
      isAbnormal: true,
    });
    expect(evaluateRespiratoryRate(29)).toEqual({
      level: 'emergency',
      label: 'Severe Tachypnea',
      isAbnormal: true,
    });
  });

  test('evaluateTemperature & evaluateOxygenSat match exact thresholds', () => {
    expect(evaluateTemperature(38.5)).toEqual({
      level: 'emergency',
      label: 'High Fever',
      isAbnormal: true,
    });
    expect(evaluateTemperature(37.6)).toEqual({
      level: 'warning',
      label: 'Pyrexia',
      isAbnormal: true,
    });
    expect(evaluateTemperature(36.8)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateTemperature(35.4)).toEqual({
      level: 'urgent',
      label: 'Hypothermia',
      isAbnormal: true,
    });

    expect(evaluateOxygenSat(95)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
    expect(evaluateOxygenSat(94)).toEqual({
      level: 'warning',
      label: 'Mild Hypoxia',
      isAbnormal: true,
    });
    expect(evaluateOxygenSat(90)).toEqual({
      level: 'emergency',
      label: 'Severe Hypoxia',
      isAbnormal: true,
    });
  });

  test('evaluateBmi, evaluateBloodGlucose, evaluatePainScore, evaluateSleepDuration', () => {
    expect(evaluateBmi(15.3, { isPediatric: true }).isAbnormal).toBe(false);
    expect(evaluateBmi(17.5)).toEqual({
      level: 'warning',
      label: 'Underweight',
      isAbnormal: true,
    });
    expect(evaluateBmi(22.5)).toEqual({
      level: 'routine',
      label: 'Normal weight',
      isAbnormal: false,
    });
    expect(evaluateBmi(31.2)).toEqual({
      level: 'emergency',
      label: 'Obese',
      isAbnormal: true,
    });

    expect(evaluateBloodGlucose(50, 'fasting').level).toBe('emergency');
    expect(evaluateBloodGlucose(65, 'fasting').level).toBe('urgent');
    expect(evaluateBloodGlucose(92, 'fasting').isAbnormal).toBe(false);
    expect(evaluateBloodGlucose(112, 'fasting').level).toBe('warning');
    expect(evaluateBloodGlucose(135, 'fasting').level).toBe('urgent');
    expect(evaluateBloodGlucose(150, 'random').level).toBe('warning');

    expect(evaluatePainScore(0).isAbnormal).toBe(false);
    expect(evaluatePainScore(5).level).toBe('warning');
    expect(evaluatePainScore(8).level).toBe('urgent');

    expect(evaluateSleepDuration(450).isAbnormal).toBe(false);
    expect(evaluateSleepDuration(280).level).toBe('urgent');
  });

  test('derived metrics and Tier 3 plottable guard', () => {
    expect(computeMeanArterialPressure(120, 80)).toBe(93);
    expect(computePulsePressure(120, 80)).toBe(40);
    expect(computeWaistToHipRatio(88, 100)).toBe(0.88);
    expect(computeMeanArterialPressure(null, 80)).toBeNull();
    expect(getMetricReferenceZones('bloodPressure').length).toBeGreaterThan(0);

    expect(isPlottableVitalMetric('bloodPressure')).toBe(true);
    expect(isPlottableVitalMetric('painScore')).toBe(false);
    expect(isPlottableVitalMetric('visualAcuity')).toBe(false);
  });
});

describe('vitalsAnalytics — Normalizers, Peri-Procedural Exclusion & Dedup', () => {
  test('normalizeClinicVitalsTimeline merges triage, BP logs & procedure JSON safely and excludes peri-procedural from baseline stats by default', () => {
    const timeline = normalizeClinicVitalsTimeline(
      [
        {
          id: 'vit-1',
          queueItemId: 'q-1',
          recordedAt: '2026-11-10T09:00:00Z',
          systolicBp: 120,
          diastolicBp: 80,
          heartRateBpm: 76,
          oxygenSaturationPercent: 98,
          painScore: 2,
          visualAcuityLeft: '20/20',
          visualAcuityRight: '20/20',
          bloodGlucoseRandomMgDl: 118,
          hasSamFormAccomplished: false,
        },
        {
          id: 'vit-2',
          recordedAt: '2026-11-01T09:00:00Z',
          systolicBp: 132,
          diastolicBp: 84,
          heartRateBpm: 80,
          oxygenSaturationPercent: 98,
        },
      ],
      [
        {
          id: 'cons-1',
          encounterDate: '2026-11-05T10:00:00Z',
          doctorName: 'Dr. Santos',
          bpMonitoringLogs: [
            {
              id: 'bplog-1',
              recordedAt: '2026-11-05T10:30:00Z',
              systolic: 126,
              diastolic: 82,
              pulseBpm: 74,
              arm: 'Left',
            },
          ],
        },
      ],
      [
        {
          id: 'proc-1',
          procedureName: 'Nebulization Therapy',
          performedAt: '2026-11-11T11:00:00Z',
          scheduledAt: '2026-11-11T10:45:00Z',
          preProcedureVitalsJson: '{"SpO2": 89, "heartRate": 132}',
          postProcedureVitalsJson:
            '{"oxygenSaturationPercent": 98, "heartRateBpm": 92}',
        },
        {
          id: 'proc-bad-json',
          procedureName: 'Wound Dressing',
          scheduledAt: '2026-11-02T11:00:00Z',
          preProcedureVitalsJson: '{malformed json',
          postProcedureVitalsJson: 'not json at all',
        },
      ]
    );

    // 2 triage/clinic + 1 bp log + 2 valid procedure entries (malformed JSON ignored without throw)
    expect(timeline.length).toBe(5);
    const periEntries = timeline.filter((r) => r.isPeriProcedural);
    expect(periEntries.length).toBe(2);
    expect(periEntries.some((r) => r.oxygenSaturationPercent === 89)).toBe(true);
    expect(periEntries.some((r) => r.sourceKind === 'post_procedure')).toBe(true);

    // Default stats EXCLUDE peri-procedural readings (SpO2 89 and HR 132)
    const spo2Default = computeMetricSummaryStats(
      timeline,
      'oxygenSaturationPercent'
    );
    expect(spo2Default.count).toBe(2);
    expect(spo2Default.min).toBe(98);
    expect(spo2Default.mean).toBe(98);
    expect(spo2Default.excludedPeriProceduralCount).toBe(2);

    // Opt-in includes peri-procedural readings
    const spo2OptIn = computeMetricSummaryStats(
      timeline,
      'oxygenSaturationPercent',
      { includePeriProcedural: true }
    );
    expect(spo2OptIn.count).toBe(4);
    expect(spo2OptIn.min).toBe(89);
    expect(spo2OptIn.excludedPeriProceduralCount).toBe(0);
  });

  test('normalizePatientVitalsTimeline deduplicates synthetic ${patientId}_latest_* cache rows against vitalSigns', () => {
    const merged = normalizePatientVitalsTimeline(
      [
        {
          id: 'vs-1',
          patientId: 'pat-1',
          clinicId: 'clinic-a',
          measuredAt: '2026-11-10T08:00:00Z',
          bpSystolic: 122,
          bpDiastolic: 78,
          heartRateBpm: 72,
          fastingBloodGlucose: 94,
        },
      ],
      [
        // Synthetic homeDashboardService cache row mirroring vs-1
        {
          id: 'pat-1_latest_2026-11-10T08:00:00Z',
          patientId: 'pat-1',
          recordedAt: '2026-11-10T08:00:00Z',
          bpSystolic: 122,
          bpDiastolic: 78,
          heartRateBpm: 72,
          source: 'Clinic Visit',
        },
        // Genuine patient sleep & BP self-log
        {
          id: 'tel-1',
          patientId: 'pat-1',
          recordedAt: '2026-11-11T07:00:00Z',
          bpSystolic: 118,
          bpDiastolic: 76,
          sleepDurationMinutes: 465,
          deepSleepMinutes: 105,
          source: 'Apple Health',
        },
      ],
      (clinicId) => (clinicId === 'clinic-a' ? 'Makati Health Center' : null)
    );

    expect(merged.length).toBe(2);
    expect(merged[0].id).toBe('tel-1');
    expect(merged[0].sourceKind).toBe('wearable');
    expect(merged[1].id).toBe('vs-1');
    expect(merged[1].facilityName).toBe('Makati Health Center');
    expect(merged[1].isClinicVerified).toBe(true);
  });

  test('filterVitalsByTimeRange, compareVitalReadings & audience-aware generateVitalsInsights', () => {
    const timeline = normalizePatientVitalsTimeline(
      [
        {
          id: 'vs-old',
          measuredAt: '2026-08-01T08:00:00Z',
          bpSystolic: 144,
          bpDiastolic: 92,
          heartRateBpm: 88,
        },
        {
          id: 'vs-new',
          measuredAt: '2026-11-12T08:00:00Z',
          bpSystolic: 118,
          bpDiastolic: 76,
          heartRateBpm: 70,
        },
      ],
      [
        {
          id: 'tel-sleep',
          recordedAt: '2026-11-13T07:00:00Z',
          sleepDurationMinutes: 480,
          source: 'Manual',
        },
      ]
    );

    const refNow = Date.parse('2026-11-14T00:00:00Z');
    const last30d = filterVitalsByTimeRange(timeline, '30d', refNow);
    expect(last30d.length).toBe(2);
    expect(filterVitalsByTimeRange(timeline, 'all', refNow).length).toBe(3);

    const diff = compareVitalReadings(timeline[2], timeline[1]);
    const bpRow = diff.find((r) => r.metric === 'bloodPressure');
    expect(bpRow?.baselineDisplay).toBe('144/92');
    expect(bpRow?.latestDisplay).toBe('118/76');
    expect(bpRow?.deltaDisplay).toBe('-26/-16 mmHg');

    const clinicianInsights = generateVitalsInsights(timeline, {
      audience: 'clinician',
      ageYears: 45,
    });
    expect(clinicianInsights.some((i) => i.category === 'bp')).toBe(true);
    expect(clinicianInsights.some((i) => i.category === 'sleep')).toBe(false);

    const patientInsights = generateVitalsInsights(timeline, {
      audience: 'patient',
      ageYears: 45,
    });
    expect(patientInsights.some((i) => i.category === 'sleep')).toBe(true);
  });

  test('Iteration 2 regression: evaluators and derived metrics guard against NaN and Infinity', () => {
    const empty = { level: 'routine', label: '—', isAbnormal: false };
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(evaluateBloodPressure(bad, 80)).toEqual(empty);
      expect(evaluateBloodPressure(120, bad)).toEqual(empty);
      expect(evaluateHeartRate(bad)).toEqual(empty);
      expect(evaluateRespiratoryRate(bad)).toEqual(empty);
      expect(evaluateRespiratoryRate(bad, 4)).toEqual(empty);
      expect(evaluateTemperature(bad)).toEqual(empty);
      expect(evaluateOxygenSat(bad)).toEqual(empty);
      expect(evaluateBmi(bad)).toEqual(empty);
      expect(evaluateBloodGlucose(bad, 'fasting')).toEqual(empty);
      expect(evaluateBloodGlucose(bad, 'random')).toEqual(empty);
      expect(evaluatePainScore(bad)).toEqual(empty);
      expect(evaluateSleepDuration(bad)).toEqual(empty);

      expect(computeMeanArterialPressure(bad, 80)).toBeNull();
      expect(computeMeanArterialPressure(120, bad)).toBeNull();
      expect(computePulsePressure(bad, 80)).toBeNull();
      expect(computePulsePressure(120, bad)).toBeNull();
      expect(computeWaistToHipRatio(bad, 100)).toBeNull();
      expect(computeWaistToHipRatio(88, bad)).toBeNull();
    }
    // Non-finite ageYears falls back safely to adult RR bracket
    expect(evaluateRespiratoryRate(16, Number.NaN)).toEqual({
      level: 'routine',
      label: 'Normal',
      isAbnormal: false,
    });
  });

  test('Iteration 2 regression: normalizePatientVitalsTimeline deduplicates synthetic cache across ISO formats and duplicate real telemetry rows', () => {
    const isoMerged = normalizePatientVitalsTimeline(
      [],
      [
        {
          id: 'tel-real-1',
          recordedAt: '2026-11-05T09:00:00.000Z',
          bpSystolic: 120,
          bpDiastolic: 80,
          source: 'Manual',
        },
        {
          id: 'pat1_latest_z',
          recordedAt: '2026-11-05T09:00:00Z',
          bpSystolic: 120,
          bpDiastolic: 80,
          source: 'Cache',
        },
        {
          id: 'pat1_latest_tz',
          recordedAt: '2026-11-05T17:00:00+08:00',
          bpSystolic: 120,
          bpDiastolic: 80,
          source: 'Cache',
        },
      ]
    );
    expect(isoMerged.length).toBe(1);
    expect(isoMerged[0].id).toBe('tel-real-1');

    // Duplicate synthetic cache rows without real telemetry collapse across ISO offsets
    const syntheticOnly = normalizePatientVitalsTimeline(
      [],
      [
        {
          id: 'pat1_latest_a',
          recordedAt: '2026-11-05T09:00:00Z',
          heartRateBpm: 72,
        },
        {
          id: 'pat1_latest_b',
          recordedAt: '2026-11-05T17:00:00+08:00',
          heartRateBpm: 72,
        },
      ]
    );
    expect(syntheticOnly.length).toBe(1);

    // Duplicate real telemetry rows by id or non-null serverId are deduplicated
    const dupReal = normalizePatientVitalsTimeline(
      [],
      [
        {
          id: 'tel-dup-1',
          serverId: 'srv-100',
          recordedAt: '2026-11-05T09:00:00Z',
          bpSystolic: 120,
          bpDiastolic: 80,
        },
        {
          id: 'tel-dup-1',
          serverId: 'srv-100',
          recordedAt: '2026-11-05T09:00:00Z',
          bpSystolic: 120,
          bpDiastolic: 80,
        },
        {
          id: 'tel-local-copy',
          serverId: 'srv-100',
          recordedAt: '2026-11-05T09:00:00Z',
          bpSystolic: 120,
          bpDiastolic: 80,
        },
      ]
    );
    expect(dupReal.length).toBe(1);
    expect(dupReal[0].id).toBe('tel-dup-1');
  });

  test('Iteration 2 regression: generateVitalsInsights ignores stale abnormal Temp/SpO2/HR/BMI when input is ascending', () => {
    const ascending = normalizeClinicVitalsTimeline([
      {
        id: 'old-sick',
        recordedAt: '2026-10-01T08:00:00Z',
        temperatureCelsius: 39.5,
        oxygenSaturationPercent: 88,
        heartRateBpm: 140,
        bmi: 32.0,
      },
      {
        id: 'new-healthy',
        recordedAt: '2026-11-01T08:00:00Z',
        temperatureCelsius: 36.6,
        oxygenSaturationPercent: 99,
        heartRateBpm: 74,
        bmi: 22.0,
      },
    ]).reverse();

    const insights = generateVitalsInsights(ascending, {
      audience: 'clinician',
      ageYears: 32,
    });
    const ids = insights.map((i) => i.id);
    expect(ids).not.toContain('temp-abnormal');
    expect(ids).not.toContain('spo2-abnormal');
    expect(ids).not.toContain('hr-abnormal');
    expect(ids).not.toContain('bmi-status');
  });

  test('Iteration 2 regression: computeMetricSummaryStats uses 0.05 threshold for zScore metrics and ignores NaN', () => {
    const readings = normalizeClinicVitalsTimeline([
      {
        id: 'z-1',
        recordedAt: '2026-10-01T08:00:00Z',
        zScoreWeightForAge: -1.5,
      },
      {
        id: 'z-2',
        recordedAt: '2026-11-01T08:00:00Z',
        zScoreWeightForAge: -1.2,
      },
    ]);
    const stats = computeMetricSummaryStats(readings, 'zScoreWeightForAge');
    expect(stats.delta).toBe(0.3);
    expect(stats.trendDirection).toBe('up');
  });

  test('Iteration 3 regression: compareVitalReadings & generateVitalsInsights guard NaN/Infinity, emit patient hypothermia copy, and compute waistToHipRatio stats', () => {
    const diff = compareVitalReadings(
      {
        id: 'b',
        recordedAt: '2026-10-01',
        timestampMs: 1,
        sourceKind: 'clinic_vitals',
        sourceLabel: 'Clinic',
        isPeriProcedural: false,
        isClinicVerified: true,
        systolicBp: 120,
        diastolicBp: 80,
        heartRateBpm: 72,
      },
      {
        id: 'l',
        recordedAt: '2026-11-01',
        timestampMs: 2,
        sourceKind: 'clinic_vitals',
        sourceLabel: 'Clinic',
        isPeriProcedural: false,
        isClinicVerified: true,
        systolicBp: Number.NaN,
        diastolicBp: 80,
        heartRateBpm: Number.POSITIVE_INFINITY,
      }
    );
    const bpRow = diff.find((r) => r.metric === 'bloodPressure');
    expect(bpRow?.baselineDisplay).toBe('120/80');
    expect(bpRow?.latestDisplay).toBe('—');
    expect(bpRow?.latestValue).toBeNull();
    expect(bpRow?.deltaDisplay).toBe('—');

    const hrRow = diff.find((r) => r.metric === 'heartRateBpm');
    expect(hrRow?.baselineDisplay).toBe('72');
    expect(hrRow?.latestDisplay).toBe('—');
    expect(hrRow?.latestValue).toBeNull();
    expect(hrRow?.deltaDisplay).toBe('—');

    // No-baseline non-finite reading emits zero NaN/Infinity rows
    const nonFiniteOnly = compareVitalReadings(undefined, {
      id: 'bad',
      recordedAt: '2026-11-01',
      timestampMs: 2,
      sourceKind: 'clinic_vitals',
      sourceLabel: 'Clinic',
      isPeriProcedural: false,
      isClinicVerified: true,
      systolicBp: Number.NaN,
      diastolicBp: 80,
      heartRateBpm: Number.POSITIVE_INFINITY,
    });
    expect(nonFiniteOnly).toEqual([]);

    // generateVitalsInsights: NaN does not shadow valid readings, Infinity sleep is skipped, patient hypothermia has Low Body Temperature title
    const patInsights = generateVitalsInsights(
      [
        {
          id: 'newer-nan',
          recordedAt: '2026-11-02',
          timestampMs: 3,
          sourceKind: 'self_logged',
          sourceLabel: 'Self',
          isPeriProcedural: false,
          isClinicVerified: false,
          temperatureCelsius: Number.NaN,
          sleepDurationMinutes: Number.POSITIVE_INFINITY,
        },
        {
          id: 'hypo',
          recordedAt: '2026-11-01',
          timestampMs: 2,
          sourceKind: 'clinic_vitals',
          sourceLabel: 'Clinic',
          isPeriProcedural: false,
          isClinicVerified: true,
          temperatureCelsius: 34.8,
        },
      ],
      { audience: 'patient' }
    );
    const tempInsight = patInsights.find((i) => i.id === 'temp-abnormal');
    expect(tempInsight?.title).toBe('Low Body Temperature (34.8 °C)');
    expect(tempInsight?.title).not.toContain('Elevated');
    expect(patInsights.some((i) => i.id === 'sleep-summary')).toBe(false);

    // waistToHipRatio metric summary stats + 0.05 threshold
    const whrStats = computeMetricSummaryStats(
      [
        {
          id: 'w1',
          recordedAt: '2026-10-01',
          timestampMs: 1,
          sourceKind: 'clinic_vitals',
          sourceLabel: 'Clinic',
          isPeriProcedural: false,
          isClinicVerified: true,
          waistToHipRatio: 0.8,
        },
        {
          id: 'w2',
          recordedAt: '2026-11-01',
          timestampMs: 2,
          sourceKind: 'clinic_vitals',
          sourceLabel: 'Clinic',
          isPeriProcedural: false,
          isClinicVerified: true,
          waistToHipRatio: 0.9,
        },
      ],
      'waistToHipRatio'
    );
    expect(whrStats.count).toBe(2);
    expect(whrStats.latest).toBe(0.9);
    expect(whrStats.delta).toBe(0.1);
    expect(whrStats.trendDirection).toBe('up');
  });

  test('Iteration 4 regression: generateVitalsInsights flags "Abnormal" growthZScoreCategory and skips "Normal"', () => {
    const abnormalInsights = generateVitalsInsights(
      [
        {
          id: 'g-abn',
          recordedAt: '2026-11-01T08:00:00Z',
          timestampMs: 2,
          sourceKind: 'clinic_vitals',
          sourceLabel: 'Clinic',
          isPeriProcedural: false,
          isClinicVerified: true,
          zScoreWeightForAge: -2.3,
          growthZScoreCategory: 'Abnormal',
        },
      ],
      { audience: 'clinician', ageYears: 3 }
    );
    const growthFlag = abnormalInsights.find((i) => i.id === 'growth-zscore-flag');
    expect(growthFlag).toBeDefined();
    expect(growthFlag?.title).toContain('Abnormal');

    const normalInsights = generateVitalsInsights(
      [
        {
          id: 'g-norm',
          recordedAt: '2026-11-01T08:00:00Z',
          timestampMs: 2,
          sourceKind: 'clinic_vitals',
          sourceLabel: 'Clinic',
          isPeriProcedural: false,
          isClinicVerified: true,
          zScoreWeightForAge: 0.1,
          growthZScoreCategory: 'Normal',
        },
      ],
      { audience: 'clinician', ageYears: 3 }
    );
    expect(normalInsights.some((i) => i.id === 'growth-zscore-flag')).toBe(false);
  });
});
