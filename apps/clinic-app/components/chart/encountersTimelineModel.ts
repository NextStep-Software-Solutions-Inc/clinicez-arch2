import type { ConsultationRecord, HealthScreeningRecord } from '../../services/clinicService';

export type EncounterStatusFilter = 'SIGNED' | 'DRAFTS' | 'ALL';
export type EncounterTypeFilter = 'ALL' | 'YAKAP' | 'STANDARD';

export interface ConsultationTimelineFilterInput {
  signedConsultations: ReadonlyArray<ConsultationRecord>;
  draftConsultations: ReadonlyArray<ConsultationRecord>;
  statusFilter: EncounterStatusFilter;
  encounterTypeFilter: EncounterTypeFilter;
  selectedDoctorFilter: string;
  searchQuery: string;
  stripText?: (value: string) => string;
}

/**
 * Combines signed and draft consultations without duplicating ids and
 * splits them cleanly into signed vs unsigned/in-progress collections.
 */
export function partitionConsultationsByStatus(
  consultations: ReadonlyArray<ConsultationRecord>,
  draftConsultations: ReadonlyArray<ConsultationRecord> = [],
): {
  signed: ConsultationRecord[];
  drafts: ConsultationRecord[];
} {
  const signedById = new Map<string, ConsultationRecord>();
  const draftsById = new Map<string, ConsultationRecord>();

  for (const c of consultations) {
    if (c.isSigned === false) {
      if (!draftsById.has(c.id)) draftsById.set(c.id, c);
    } else {
      signedById.set(c.id, c);
    }
  }

  for (const d of draftConsultations) {
    if (d.isSigned === true) {
      if (!signedById.has(d.id)) signedById.set(d.id, d);
    } else if (!signedById.has(d.id) && !draftsById.has(d.id)) {
      draftsById.set(d.id, d);
    }
  }

  const byDateDesc = (a: ConsultationRecord, b: ConsultationRecord) =>
    (new Date(b.encounterDate).getTime() || 0) - (new Date(a.encounterDate).getTime() || 0);

  return {
    signed: Array.from(signedById.values()).sort(byDateDesc),
    drafts: Array.from(draftsById.values()).sort(byDateDesc),
  };
}

/**
 * Filters consultations by Option A status scope (SIGNED default | DRAFTS | ALL),
 * encounter track (ALL | YAKAP | STANDARD), attending physician, and search term
 * (including diagnosis, notes, doctor, PhilHealth case #, and prescription serial #).
 */
export function filterConsultationsForTimeline({
  signedConsultations,
  draftConsultations,
  statusFilter,
  encounterTypeFilter,
  selectedDoctorFilter,
  searchQuery,
  stripText,
}: ConsultationTimelineFilterInput): ConsultationRecord[] {
  const pool: ReadonlyArray<ConsultationRecord> =
    statusFilter === 'SIGNED'
      ? signedConsultations
      : statusFilter === 'DRAFTS'
        ? draftConsultations
        : [...signedConsultations, ...draftConsultations];

  const q = searchQuery.trim().toLowerCase();
  const matchesField = (value?: string | null): boolean => {
    if (!value) return false;
    if (value.toLowerCase().includes(q)) return true;
    return stripText ? stripText(value).toLowerCase().includes(q) : false;
  };

  return pool.filter((c) => {
    if (selectedDoctorFilter !== 'ALL' && c.doctorId !== selectedDoctorFilter) return false;
    if (encounterTypeFilter === 'YAKAP' && !c.isYakapEligible) return false;
    if (encounterTypeFilter === 'STANDARD' && c.isYakapEligible) return false;

    if (q) {
      const matchesDiag = (c.diagnoses || []).some(
        (d) => d.icd10Code?.toLowerCase().includes(q) || d.description?.toLowerCase().includes(q),
      );
      const matchesDoctor = c.doctorName?.toLowerCase().includes(q);
      const matchesNotes =
        matchesField(c.subjective) ||
        matchesField(c.objective) ||
        matchesField(c.assessment) ||
        matchesField(c.plan) ||
        matchesField(c.homeInstructions);
      const matchesCase =
        c.hciCaseNo?.toLowerCase().includes(q) ||
        c.hciTransNo?.toLowerCase().includes(q) ||
        c.soapTransNo?.toLowerCase().includes(q) ||
        c.prescriptionNumber?.toLowerCase().includes(q);
      const matchesRx = (c.prescriptions || []).some(
        (rx) =>
          rx.genericName?.toLowerCase().includes(q) ||
          rx.brandName?.toLowerCase().includes(q) ||
          rx.uniquePrescriptionSecurityCode?.toLowerCase().includes(q),
      );
      if (!matchesDiag && !matchesDoctor && !matchesNotes && !matchesCase && !matchesRx) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Extracts unique doctors across signed consultations, draft consultations, and screenings.
 */
export function collectTimelineDoctors(
  signedConsultations: ReadonlyArray<ConsultationRecord>,
  draftConsultations: ReadonlyArray<ConsultationRecord>,
  activeScreenings: ReadonlyArray<HealthScreeningRecord>,
): Array<{ id: string; name: string }> {
  const map = new Map<string, string>();
  for (const c of [...signedConsultations, ...draftConsultations]) {
    if (c.doctorId && c.doctorName && !map.has(c.doctorId)) {
      map.set(c.doctorId, c.doctorName);
    }
  }
  for (const hs of activeScreenings) {
    if (hs.examinedByDoctorId && hs.examinedByDoctorName && !map.has(hs.examinedByDoctorId)) {
      map.set(hs.examinedByDoctorId, hs.examinedByDoctorName);
    }
  }
  return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
}

/**
 * Filters clinic-wide unsigned consultations down to historical past-date drafts
 * (strictly prior to todayManilaDate YYYY-MM-DD), optionally scoped by doctor or search query,
 * capped to maxItems for responsive rendering.
 */
export function filterPastDraftConsultations(
  unsignedConsultations: ReadonlyArray<ConsultationRecord>,
  options: {
    todayDateStr: string;
    formatDateYmd: (iso: string) => string;
    onlyDoctorId?: string | null;
    searchQuery?: string;
    maxItems?: number;
  },
): ConsultationRecord[] {
  const {
    todayDateStr,
    formatDateYmd,
    onlyDoctorId,
    searchQuery = '',
    maxItems = 50,
  } = options;
  const q = searchQuery.trim().toLowerCase();

  return unsignedConsultations
    .filter((c) => {
      if (c.isSigned) return false;
      const encounterYmd = formatDateYmd(c.encounterDate);
      if (!encounterYmd || encounterYmd >= todayDateStr) return false;
      if (onlyDoctorId && c.doctorId !== onlyDoctorId) return false;
      if (q) {
        const haystacks = [
          c.patientName,
          c.doctorName,
          c.subjective,
          c.assessment,
          c.prescriptionNumber,
          ...(c.diagnoses || []).map((d) => `${d.icd10Code || ''} ${d.description || ''}`),
          ...(c.prescriptions || []).map(
            (rx) => `${rx.genericName || ''} ${rx.uniquePrescriptionSecurityCode || ''}`,
          ),
        ];
        if (!haystacks.some((h) => h && h.toLowerCase().includes(q))) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => (new Date(b.encounterDate).getTime() || 0) - (new Date(a.encounterDate).getTime() || 0))
    .slice(0, maxItems);
}
