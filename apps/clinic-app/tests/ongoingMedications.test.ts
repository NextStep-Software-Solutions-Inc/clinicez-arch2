import { describe, expect, test } from 'bun:test';
import { collectOngoingMedications, formatOngoingMedicationLabel } from '../components/chart/ongoingMedications';
import type { PatientChart } from '../services/clinicService';

function baseChart(overrides: Partial<PatientChart> = {}): PatientChart {
  return {
    patientId: 'pat-1',
    patientName: 'Villanueva, Ana',
    totalVisits: 0,
    consultations: [],
    vitalsHistory: [],
    proceduresHistory: [],
    labOrdersHistory: [],
    invoicesHistory: [],
    ...overrides,
  };
}

describe('collectOngoingMedications', () => {
  test('surfaces active patient-reported home medications when there are zero consultations', () => {
    const chart = baseChart({
      homeMedications: [
        {
          id: 'hm-1',
          genericDrugName: 'Paracetamol',
          doseStrength: '500 mg',
          frequency: 'Every 6 hours PRN',
          route: 'Oral',
          prescribingPhysicianName: 'Dr. Lim',
          isActive: true,
          source: 'PatientShare',
          recordedAtUtc: '2026-11-30T00:00:00Z',
        },
        {
          id: 'hm-2',
          genericDrugName: 'OldStoppedDrug',
          doseStrength: '100 mg',
          isActive: false,
          source: 'PatientShare',
          recordedAtUtc: '2025-01-01T00:00:00Z',
        },
      ],
    });

    const meds = collectOngoingMedications(chart);
    expect(meds).toHaveLength(1);
    expect(meds[0].genericName).toBe('Paracetamol');
    expect(meds[0].dosage).toBe('500 mg');
    expect(meds[0].source).toBe('home');
    expect(meds[0].sourceLabel).toBe('Patient-reported');
    expect(formatOngoingMedicationLabel(meds[0])).toBe('Paracetamol 500 mg (Every 6 hours PRN • Oral)');
  });

  test('deduplicates home medications and shared prescriptions against consultation prescriptions', () => {
    const chart = baseChart({
      consultations: [
        {
          id: 'c-1',
          encounterDate: '2026-11-29T09:00:00Z',
          doctorName: 'Dr. Santos',
          prescriptions: [
            {
              id: 'rx-1',
              genericName: 'Paracetamol',
              dosage: '500 mg',
              sig: '1 tab q6h PRN',
            },
          ],
        } as any,
      ],
      homeMedications: [
        {
          id: 'hm-1',
          genericDrugName: 'paracetamol',
          doseStrength: '500 mg',
          isActive: true,
          source: 'PatientShare',
          recordedAtUtc: '2026-11-30T00:00:00Z',
        },
        {
          id: 'hm-2',
          genericDrugName: 'Losartan',
          doseStrength: '50 mg',
          frequency: 'OD',
          isActive: true,
          source: 'ClinicIntake',
          recordedAtUtc: '2026-11-30T00:00:00Z',
        },
      ],
      sharedPrescriptions: [
        {
          prescriptionNumber: 'RX-2026-0099',
          orderingFacilityName: "St. Luke's Clinic",
          prescriberName: 'Dr. Tan',
          lines: [
            {
              medicationName: 'Amoxicillin',
              genericName: 'Amoxicillin',
              dosage: '500 mg',
              frequency: 'TID',
              duration: '7 days',
              isDispensed: false,
            },
          ],
        },
      ],
    });

    const meds = collectOngoingMedications(chart);
    expect(meds.map((m) => `${m.genericName}|${m.source}`)).toEqual([
      'Paracetamol|prescription',
      'Losartan|home',
      'Amoxicillin|shared_rx',
    ]);
    expect(meds[1].sourceLabel).toBe('Home Med');
    expect(meds[2].sourceLabel).toBe("External Rx • St. Luke's Clinic");
  });
});
