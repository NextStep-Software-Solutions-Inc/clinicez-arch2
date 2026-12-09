import type { ClinicPatient, PatientLinkCandidateDto } from '../../services/clinicService';

export const HIGH_CONFIDENCE_THRESHOLD = 50;

export type LinkTargetSelection = string | 'CREATE_NEW' | 'UNDECIDED';

export interface PotentialDuplicateMatch {
  patientId: string;
  patientCode: string;
  fullName: string;
  dateOfBirth?: string | null;
  contactNumber?: string | null;
  philHealthNumber?: string | null;
  score: number;
  matchedSignals: string[];
  consultationCount: number;
  lastVisitAt?: string | null;
}

export function getHighConfidenceCandidates(
  candidates: readonly PatientLinkCandidateDto[] | undefined | null
): PatientLinkCandidateDto[] {
  if (!candidates || candidates.length === 0) return [];
  return candidates.filter((c) => c.score >= HIGH_CONFIDENCE_THRESHOLD);
}

/**
 * Prevents unsafe default auto-creation when high-confidence matching charts exist:
 * - Exactly 1 high-confidence candidate -> preselect that candidate
 * - 2+ high-confidence candidates -> 'UNDECIDED' (forces explicit staff choice)
 * - 0 high-confidence candidates -> 'CREATE_NEW'
 */
export function getDefaultLinkSelection(
  candidates: readonly PatientLinkCandidateDto[] | undefined | null
): LinkTargetSelection {
  const highConfidence = getHighConfidenceCandidates(candidates);
  if (highConfidence.length === 1) {
    return highConfidence[0].patientId;
  }
  if (highConfidence.length >= 2) {
    return 'UNDECIDED';
  }
  return 'CREATE_NEW';
}

export function hasMultipleHighConfidenceDuplicates(
  candidates: readonly PatientLinkCandidateDto[] | undefined | null
): boolean {
  return getHighConfidenceCandidates(candidates).length >= 2;
}

export function requiresCreateNewConfirmation(
  candidates: readonly PatientLinkCandidateDto[] | undefined | null,
  selection: LinkTargetSelection
): boolean {
  return selection === 'CREATE_NEW' && getHighConfidenceCandidates(candidates).length > 0;
}

export function canSubmitLinkApproval(
  candidates: readonly PatientLinkCandidateDto[] | undefined | null,
  selection: LinkTargetSelection,
  confirmedCreateNew: boolean
): boolean {
  if (selection === 'UNDECIDED') return false;
  if (requiresCreateNewConfirmation(candidates, selection) && !confirmedCreateNew) {
    return false;
  }
  return true;
}

/**
 * Only strictly empty unselected duplicate charts (0 consultations, 0 clinical/billing records)
 * can be quick-archived during link approval. Charts with clinical records must be merged.
 */
export function getArchivableEmptyDuplicateIds(
  candidates: readonly PatientLinkCandidateDto[] | undefined | null,
  selectedId: LinkTargetSelection
): string[] {
  if (!candidates || candidates.length === 0) return [];
  return candidates
    .filter(
      (c) =>
        c.patientId !== selectedId &&
        Boolean(c.isEmptyDuplicate) &&
        !c.hasClinicalRecords &&
        (c.consultationCount ?? 0) === 0
    )
    .map((c) => c.patientId);
}

export function isMergedTombstone(
  patient: Pick<ClinicPatient, 'mergedIntoPatientId' | 'archiveReason'> | null | undefined
): boolean {
  if (!patient) return false;
  return (
    Boolean(patient.mergedIntoPatientId) ||
    (patient.archiveReason || '').trim().toLowerCase() === 'duplicatemerged'
  );
}

export function parsePotentialDuplicateMatches(
  customFields?: Record<string, any> | null
): PotentialDuplicateMatch[] {
  const raw = customFields?.potential_duplicate_matches;
  if (!Array.isArray(raw)) return [];
  const results: PotentialDuplicateMatch[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const patientId = String(item.patientId ?? item.PatientId ?? '').trim();
    if (!patientId) continue;
    const signals = Array.isArray(item.matchedSignals ?? item.MatchedSignals)
      ? (item.matchedSignals ?? item.MatchedSignals).map((s: any) => String(s))
      : [];
    results.push({
      patientId,
      patientCode: String(item.patientCode ?? item.PatientCode ?? ''),
      fullName: String(item.fullName ?? item.FullName ?? 'Existing Patient'),
      dateOfBirth: item.dateOfBirth ?? item.DateOfBirth ?? null,
      contactNumber: item.contactNumber ?? item.ContactNumber ?? null,
      philHealthNumber: item.philHealthNumber ?? item.PhilHealthNumber ?? null,
      score: Number(item.score ?? item.Score ?? 0) || 0,
      matchedSignals: signals,
      consultationCount: Number(item.consultationCount ?? item.ConsultationCount ?? 0) || 0,
      lastVisitAt: item.lastVisitAt ?? item.LastVisitAt ?? null,
    });
  }
  return results;
}
