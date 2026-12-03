import { describe, expect, test } from 'bun:test';
import {
  hasMeasuredVitals,
  resolveVitalMetrics,
  selectLatestMeasuredVitals,
} from '../components/chart/vitalsSelector';
import type { TriageVitals } from '../services/clinicService';

function makeVitals(overrides: Partial<TriageVitals> = {}): TriageVitals {
  return {
    id: overrides.id ?? 'v-1',
    queueItemId: overrides.queueItemId ?? 'q-1',
    patientId: overrides.patientId ?? 'pat-1',
    recordedAt: overrides.recordedAt ?? '2026-02-02T09:00:00Z',
    ...overrides,
  };
}

describe('vitalsSelector (Issue 344 standalone vitals protection)', () => {
  test('returns null when vitalsHistory is empty or nullish', () => {
    expect(selectLatestMeasuredVitals(null)).toBeNull();
    expect(selectLatestMeasuredVitals(undefined)).toBeNull();
    expect(selectLatestMeasuredVitals([])).toBeNull();
  });

  test('hasMeasuredVitals detects note-only PreAssessmentNote stubs as unmeasured', () => {
    const noteOnly = makeVitals({
      id: 'preassess-1',
      recordedAt: '2026-09-09T08:00:00Z',
      preAssessmentNotes: 'Intake note only',
    });
    expect(hasMeasuredVitals(noteOnly)).toBe(false);
  });

  test('selects standalone measured VitalSign even when shadowed by a newer PreAssessmentNote stub', () => {
    const newerStub = makeVitals({
      id: 'preassess-newer',
      recordedAt: '2026-09-09T08:00:00Z',
      preAssessmentNotes: 'Routine follow-up',
    });
    const standaloneVitals = makeVitals({
      id: 'vital-standalone',
      recordedAt: '2026-02-02T09:00:00Z',
      systolicBp: 120,
      diastolicBp: 80,
      heartRateBpm: 72,
      temperatureCelsius: 36,
      respiratoryRateBreathsPerMin: 16,
      oxygenSaturationPercent: 99,
      heightCm: 160,
      weightKg: 50,
      bmi: 19.53,
    });

    const selected = selectLatestMeasuredVitals([newerStub, standaloneVitals]);
    expect(selected?.id).toBe('vital-standalone');
    expect(selected?.systolicBp).toBe(120);
    expect(selected?.diastolicBp).toBe(80);
    expect(selected?.respiratoryRateBreathsPerMin).toBe(16);
    expect(selected?.bmi).toBe(19.53);
  });

  test('falls back to first entry when all entries are note-only stubs', () => {
    const firstStub = makeVitals({ id: 'stub-1', preAssessmentNotes: 'Note A' });
    const secondStub = makeVitals({ id: 'stub-2', preAssessmentNotes: 'Note B' });
    expect(selectLatestMeasuredVitals([firstStub, secondStub])?.id).toBe('stub-1');
  });

  test('preserves normal ordering when multiple measured vitals exist', () => {
    const latestMeasured = makeVitals({ id: 'v-latest', systolicBp: 118, diastolicBp: 76 });
    const olderMeasured = makeVitals({ id: 'v-older', systolicBp: 130, diastolicBp: 85 });
    expect(selectLatestMeasuredVitals([latestMeasured, olderMeasured])?.id).toBe('v-latest');
  });

  test('resolveVitalMetrics extracts all 8 vitals, supports legacy aliases, and calculates BMI fallback', () => {
    const complete = makeVitals({
      systolicBp: 120,
      diastolicBp: 80,
      heartRateBpm: 72,
      temperatureCelsius: 37,
      oxygenSaturationPercent: 98,
      respiratoryRateBreathsPerMin: 16,
      weightKg: 70,
      heightCm: 175,
    });
    expect(resolveVitalMetrics(complete)).toEqual({
      systolicBp: 120,
      diastolicBp: 80,
      heartRateBpm: 72,
      respiratoryRateBreathsPerMin: 16,
      temperatureCelsius: 37,
      oxygenSaturationPercent: 98,
      weightKg: 70,
      heightCm: 175,
      bmi: 22.86,
    });

    const legacyAliases = {
      id: 'legacy-1',
      queueItemId: 'q-1',
      patientId: 'pat-1',
      recordedAt: '2026-02-02T09:00:00Z',
      systolicBp: 118,
      diastolicBp: 76,
      heartRate: 68,
      respiratoryRate: 18,
      temperature: 36.6,
      oxygenSaturation: 99,
      weight: 60,
      height: 160,
      bmi: 23.4375,
    } as unknown as TriageVitals;

    expect(resolveVitalMetrics(legacyAliases)).toEqual({
      systolicBp: 118,
      diastolicBp: 76,
      heartRateBpm: 68,
      respiratoryRateBreathsPerMin: 18,
      temperatureCelsius: 36.6,
      oxygenSaturationPercent: 99,
      weightKg: 60,
      heightCm: 160,
      bmi: 23.44,
    });

    expect(resolveVitalMetrics(null)).toEqual({});
    expect(resolveVitalMetrics(undefined)).toEqual({});
  });
});
