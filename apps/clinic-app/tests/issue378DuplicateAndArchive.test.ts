import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  HIGH_CONFIDENCE_THRESHOLD,
  canSubmitLinkApproval,
  getArchivableEmptyDuplicateIds,
  getDefaultLinkSelection,
  hasMultipleHighConfidenceDuplicates,
  isMergedTombstone,
  parsePotentialDuplicateMatches,
  requiresCreateNewConfirmation,
} from '../components/patient/patientLinkReviewHelpers';
import type { ClinicPatient, PatientLinkCandidateDto } from '../services/clinicService';

const makeCandidate = (
  overrides: Partial<PatientLinkCandidateDto> = {}
): PatientLinkCandidateDto => ({
  patientId: 'cand-1',
  patientCode: 'PAT-2026-00001',
  fullName: 'Dela Cruz, Juan',
  dateOfBirth: '1990-01-15',
  email: 'juan@example.com',
  contactNumber: '09171234567',
  score: 70,
  matchedSignals: ['Full Name + DOB'],
  consultationCount: 3,
  lastVisitAt: '2026-10-01T08:00:00Z',
  hasClinicalRecords: true,
  isEmptyDuplicate: false,
  ...overrides,
});

describe('Issue #378 — Duplicate Patient Review & Chart Lifecycle Helpers', () => {
  it('preselects the single high-confidence candidate and never defaults to auto-create', () => {
    const candidates = [makeCandidate({ patientId: 'p1', score: HIGH_CONFIDENCE_THRESHOLD })];
    expect(getDefaultLinkSelection(candidates)).toBe('p1');
    expect(hasMultipleHighConfidenceDuplicates(candidates)).toBe(false);
    expect(canSubmitLinkApproval(candidates, 'p1', false)).toBe(true);
  });

  it('forces explicit staff decision (UNDECIDED) when 2+ high-confidence duplicate charts exist', () => {
    const candidates = [
      makeCandidate({ patientId: 'p1', patientCode: 'PAT-1', score: 85, consultationCount: 4 }),
      makeCandidate({
        patientId: 'p2',
        patientCode: 'PAT-2',
        score: 70,
        consultationCount: 0,
        hasClinicalRecords: false,
        isEmptyDuplicate: true,
      }),
    ];

    const defaultSel = getDefaultLinkSelection(candidates);
    expect(defaultSel).toBe('UNDECIDED');
    expect(hasMultipleHighConfidenceDuplicates(candidates)).toBe(true);
    expect(canSubmitLinkApproval(candidates, defaultSel, false)).toBe(false);
  });

  it('allows CREATE_NEW default only when no high-confidence candidate exists, and gates CREATE_NEW when high-confidence matches exist', () => {
    const lowConfidence = [makeCandidate({ patientId: 'low-1', score: 35 })];
    expect(getDefaultLinkSelection(lowConfidence)).toBe('CREATE_NEW');
    expect(requiresCreateNewConfirmation(lowConfidence, 'CREATE_NEW')).toBe(false);
    expect(canSubmitLinkApproval(lowConfidence, 'CREATE_NEW', false)).toBe(true);

    const highConfidence = [makeCandidate({ patientId: 'hi-1', score: 80 })];
    expect(requiresCreateNewConfirmation(highConfidence, 'CREATE_NEW')).toBe(true);
    expect(canSubmitLinkApproval(highConfidence, 'CREATE_NEW', false)).toBe(false);
    expect(canSubmitLinkApproval(highConfidence, 'CREATE_NEW', true)).toBe(true);
  });

  it('identifies strictly empty unselected duplicate candidates for quick archiving', () => {
    const candidates = [
      makeCandidate({ patientId: 'primary', score: 85, consultationCount: 2, hasClinicalRecords: true, isEmptyDuplicate: false }),
      makeCandidate({ patientId: 'empty-dup', score: 70, consultationCount: 0, hasClinicalRecords: false, isEmptyDuplicate: true }),
      makeCandidate({ patientId: 'clinical-dup', score: 70, consultationCount: 1, hasClinicalRecords: true, isEmptyDuplicate: false }),
    ];

    expect(getArchivableEmptyDuplicateIds(candidates, 'primary')).toEqual(['empty-dup']);
  });

  it('detects merged duplicate tombstones vs regular archived charts', () => {
    expect(
      isMergedTombstone({
        archiveReason: 'DuplicateMerged',
        mergedIntoPatientId: 'survivor-1',
      } as Pick<ClinicPatient, 'archiveReason' | 'mergedIntoPatientId'>)
    ).toBe(true);

    expect(
      isMergedTombstone({
        archiveReason: 'Patient transferred / inactive',
        mergedIntoPatientId: null,
      } as Pick<ClinicPatient, 'archiveReason' | 'mergedIntoPatientId'>)
    ).toBe(false);
  });

  it('parses potential_duplicate_matches stored on quarantined PendingVerification charts', () => {
    const matches = parsePotentialDuplicateMatches({
      potential_duplicate_matches: [
        {
          patientId: 'existing-1',
          patientCode: 'PAT-2026-00010',
          fullName: 'Santos, Maria',
          dateOfBirth: '1988-05-12',
          score: 60,
          matchedSignals: ['Full Name + DOB'],
          consultationCount: 2,
        },
      ],
    });

    expect(matches).toHaveLength(1);
    expect(matches[0].patientId).toBe('existing-1');
    expect(matches[0].patientCode).toBe('PAT-2026-00010');
    expect(matches[0].consultationCount).toBe(2);
    expect(matches[0].matchedSignals).toEqual(['Full Name + DOB']);
  });

  it('exposes archive, unarchive, merge, and attachToExistingPatientId in clinicService & Patients.screen', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const clinicServiceSrc = fs.readFileSync(path.join(appRoot, 'services/clinicService.ts'), 'utf8');
    const patientsScreenSrc = fs.readFileSync(path.join(appRoot, 'navigation/screens/Patients.screen.tsx'), 'utf8');

    expect(clinicServiceSrc).toContain('/patients/${id}/archive');
    expect(clinicServiceSrc).toContain('/patients/${id}/unarchive');
    expect(clinicServiceSrc).toContain('/patients/${survivorId}/merge');
    expect(clinicServiceSrc).toContain('attachToExistingPatientId');
    expect(clinicServiceSrc).toContain('archiveEmptyDuplicateIds');

    expect(patientsScreenSrc).toContain("value: 'ARCHIVED'");
    expect(patientsScreenSrc).toContain('ArchivePatientModal');
    expect(patientsScreenSrc).toContain('MergeDuplicatePatientsModal');
    expect(patientsScreenSrc).toContain('VerifyPendingPatientModal');
  });
});
