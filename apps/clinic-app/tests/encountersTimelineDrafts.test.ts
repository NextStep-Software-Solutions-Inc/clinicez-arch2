import { describe, expect, test } from 'bun:test';
import {
  collectTimelineDoctors,
  filterConsultationsForTimeline,
  filterPastDraftConsultations,
  partitionConsultationsByStatus,
} from '../components/chart/encountersTimelineModel';
import type { ConsultationRecord } from '../services/clinicService';

function makeConsultation(overrides: Partial<ConsultationRecord> = {}): ConsultationRecord {
  return {
    id: overrides.id ?? 'c-1',
    tenantId: 't-1',
    clinicId: 'cl-1',
    patientId: 'pat-1',
    patientName: overrides.patientName ?? 'Z, Clinic',
    doctorId: overrides.doctorId ?? 'doc-1',
    doctorName: overrides.doctorName ?? 'Dr. Signed',
    encounterDate: overrides.encounterDate ?? '2026-02-04T08:00:00Z',
    subjective: overrides.subjective ?? 'Routine visit',
    objective: '',
    assessment: '',
    plan: '',
    isSigned: overrides.isSigned ?? true,
    diagnoses: overrides.diagnoses ?? [],
    prescriptions: overrides.prescriptions ?? [],
    ...overrides,
  };
}

describe('encountersTimelineModel (Issue 344 Option A Draft Visibility & Past Drafts)', () => {
  const signedEnc = makeConsultation({
    id: 'enc-signed',
    encounterDate: '2026-02-04T08:00:00Z',
    subjective: 'AI testing, no valid complaint',
    doctorId: 'doc-1',
    doctorName: 'Dr. Alice',
    isSigned: true,
  });

  const draftWithDispensedRx = makeConsultation({
    id: 'enc-draft-53968',
    encounterDate: '2026-02-02T08:00:00Z',
    subjective: 'Checkup',
    doctorId: 'doc-2',
    doctorName: 'Dr. Bob',
    isSigned: false,
    prescriptionNumber: 'EZDN83DH1',
    prescriptions: [
      {
        id: 'rx-1',
        genericName: 'VITAMINS INTRAVENOUS',
        dosage: '1 mL',
        form: 'VIAL',
        sig: '1 mL OD',
        quantity: 1,
        refills: 0,
        isDangerousDrug: false,
        uniquePrescriptionSecurityCode: 'EZDN83DH1',
        isDispensed: true,
      },
      {
        id: 'rx-2',
        genericName: 'PARACETAMOL',
        dosage: '250 mg',
        form: 'SUPPOSITORY',
        sig: '250 mg q6h PRN',
        quantity: 4,
        refills: 0,
        isDangerousDrug: false,
        uniquePrescriptionSecurityCode: 'EZ4E7JDH4',
        isDispensed: true,
      },
    ],
  });

  test('partitionConsultationsByStatus cleanly separates signed vs unsigned drafts without duplicates', () => {
    const result = partitionConsultationsByStatus([signedEnc], [draftWithDispensedRx, signedEnc]);
    expect(result.signed.map((c) => c.id)).toEqual(['enc-signed']);
    expect(result.drafts.map((c) => c.id)).toEqual(['enc-draft-53968']);
  });

  test('filterConsultationsForTimeline defaults to SIGNED and exposes drafts under DRAFTS and ALL', () => {
    const signedOnly = filterConsultationsForTimeline({
      signedConsultations: [signedEnc],
      draftConsultations: [draftWithDispensedRx],
      statusFilter: 'SIGNED',
      encounterTypeFilter: 'ALL',
      selectedDoctorFilter: 'ALL',
      searchQuery: '',
    });
    expect(signedOnly.map((c) => c.id)).toEqual(['enc-signed']);

    const draftsOnly = filterConsultationsForTimeline({
      signedConsultations: [signedEnc],
      draftConsultations: [draftWithDispensedRx],
      statusFilter: 'DRAFTS',
      encounterTypeFilter: 'ALL',
      selectedDoctorFilter: 'ALL',
      searchQuery: '',
    });
    expect(draftsOnly.map((c) => c.id)).toEqual(['enc-draft-53968']);

    const all = filterConsultationsForTimeline({
      signedConsultations: [signedEnc],
      draftConsultations: [draftWithDispensedRx],
      statusFilter: 'ALL',
      encounterTypeFilter: 'ALL',
      selectedDoctorFilter: 'ALL',
      searchQuery: '',
    });
    expect(all.map((c) => c.id)).toEqual(['enc-signed', 'enc-draft-53968']);
  });

  test('filterConsultationsForTimeline matches legacy v1 prescription serial codes (EZ4E7JDH4)', () => {
    const matched = filterConsultationsForTimeline({
      signedConsultations: [signedEnc],
      draftConsultations: [draftWithDispensedRx],
      statusFilter: 'DRAFTS',
      encounterTypeFilter: 'ALL',
      selectedDoctorFilter: 'ALL',
      searchQuery: 'ez4e7jdh4',
    });
    expect(matched.map((c) => c.id)).toEqual(['enc-draft-53968']);
  });

  test('collectTimelineDoctors includes physicians from both signed and draft encounters', () => {
    const doctors = collectTimelineDoctors([signedEnc], [draftWithDispensedRx], []);
    expect(doctors).toEqual([
      { id: 'doc-1', name: 'Dr. Alice' },
      { id: 'doc-2', name: 'Dr. Bob' },
    ]);
  });

  test('filterPastDraftConsultations excludes today drafts and signed encounters, supports search and doctor scope', () => {
    const todayDraft = makeConsultation({
      id: 'enc-draft-today',
      encounterDate: '2026-12-02T03:00:00Z',
      isSigned: false,
      doctorId: 'doc-2',
    });
    const pastDraftOlder = makeConsultation({
      id: 'enc-draft-old',
      encounterDate: '2026-01-15T08:00:00Z',
      patientName: 'Dela Cruz, Juan',
      doctorId: 'doc-1',
      doctorName: 'Dr. Alice',
      isSigned: false,
    });

    const allPast = filterPastDraftConsultations(
      [signedEnc, todayDraft, pastDraftOlder, draftWithDispensedRx],
      {
        todayDateStr: '2026-12-02',
        formatDateYmd: (iso) => iso.slice(0, 10),
      },
    );
    // Ordered newest first; excludes signed and excludes today's draft
    expect(allPast.map((c) => c.id)).toEqual(['enc-draft-53968', 'enc-draft-old']);

    const myPast = filterPastDraftConsultations(
      [signedEnc, todayDraft, pastDraftOlder, draftWithDispensedRx],
      {
        todayDateStr: '2026-12-02',
        formatDateYmd: (iso) => iso.slice(0, 10),
        onlyDoctorId: 'doc-2',
      },
    );
    expect(myPast.map((c) => c.id)).toEqual(['enc-draft-53968']);

    const searched = filterPastDraftConsultations(
      [pastDraftOlder, draftWithDispensedRx],
      {
        todayDateStr: '2026-12-02',
        formatDateYmd: (iso) => iso.slice(0, 10),
        searchQuery: 'dela cruz',
      },
    );
    expect(searched.map((c) => c.id)).toEqual(['enc-draft-old']);
  });
});
