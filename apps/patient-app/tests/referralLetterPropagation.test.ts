import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  referralLetterSchema,
  syncChangesPageSchema,
} from '../services/api/documentsSchemas';
import {
  buildClinicDocumentFilename,
  buildClinicDocumentPdfUrl,
} from '../services/documents/documentPdfService';
import { documentRouteForKind } from '../services/documents/presentation';
import { resolveNotificationNavTarget } from '../services/notifications/notificationRouting';
import { toReferralLetterRow } from '../services/sync/documentMappers';
import { pageHasDocumentChanges } from '../services/sync/pullChanges';

const readPatientFile = (relPath: string) =>
  fs.readFileSync(path.resolve(import.meta.dir, '..', relPath), 'utf8');

describe('Referral letter propagation and PDF viewing', () => {
  const sampleDto = {
    id: '11111111-1111-4111-8111-111111111111',
    referralNumber: 'REF-2026-0009',
    issuerName: 'ClinicEZ Metro Medical',
    referringDoctorName: 'Dr. Ana Cruz',
    referringDoctorPrcLicense: '0123456',
    referredToDoctor: 'Dr. Ramon Santos',
    referredToFacility: 'St. Luke Heart Institute',
    referredDepartment: 'Cardiology',
    urgency: 'Urgent',
    reasonForReferral: 'Persistent chest tightness on exertion',
    provisionalDiagnosis: 'Suspected stable angina',
    clinicalSummary: '48M with exertional chest discomfort and borderline ECG ST changes.',
    currentMedications: 'Atorvastatin 20mg OD',
    attachedDiagnostics: '12-lead ECG (2026-12-07)',
    verificationUrl: 'https://portal.clinicez.ph/verify?type=referral&ref=REF-2026-0009',
    referralDate: '2026-12-08T00:00:00Z',
    issuedAt: '2026-12-08T06:00:00Z',
    updatedAt: '2026-12-08T06:05:00Z',
  };

  it('parses referralLetters in sync changes payload and flags page as having changes', () => {
    const parsed = syncChangesPageSchema.parse({
      cursor: '2026-12-08T06:05:00Z|1',
      hasMore: false,
      labRequests: [],
      prescriptions: [],
      labResults: [],
      medicalCertificates: [],
      referralLetters: [sampleDto],
      grants: [],
      notifications: [],
    });

    expect(parsed.referralLetters).toHaveLength(1);
    expect(parsed.referralLetters[0].referralNumber).toBe('REF-2026-0009');
    expect(pageHasDocumentChanges(parsed)).toBe(true);

    const parsedWithoutField = syncChangesPageSchema.parse({
      cursor: '2026-12-08T06:05:00Z|0',
      hasMore: false,
      labRequests: [],
      prescriptions: [],
      labResults: [],
      medicalCertificates: [],
      grants: [],
      notifications: [],
    });
    expect(parsedWithoutField.referralLetters).toEqual([]);
  });

  it('maps referral letter DTO into inbox_referral_letters row', () => {
    const dto = referralLetterSchema.parse(sampleDto);
    const row = toReferralLetterRow('patient-123', dto);

    expect(row.id).toBe(sampleDto.id);
    expect(row.patientId).toBe('patient-123');
    expect(row.referralNumber).toBe('REF-2026-0009');
    expect(row.referredToFacility).toBe('St. Luke Heart Institute');
    expect(row.referredDepartment).toBe('Cardiology');
    expect(row.urgency).toBe('Urgent');
    expect(row.referralDate).toBeInstanceOf(Date);
    expect(row.issuedAt).toBeInstanceOf(Date);
    expect(row.updatedAt).toBeInstanceOf(Date);
  });

  it('builds authenticated PDF URL and descriptive filename for referral-letters', () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://patient-api.dev.clinicez.net/api/v1';
    const url = buildClinicDocumentPdfUrl('pat-1', 'referral-letters', sampleDto.id);
    const fileName = buildClinicDocumentFilename('referral-letters', sampleDto.referralNumber);

    expect(url).toBe(
      `https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/referral-letters/${sampleDto.id}/pdf`,
    );
    expect(fileName).toBe('ReferralLetter-REF-2026-0009.pdf');
  });

  it('routes referral notifications to ReferralLetterDetailScreen and DocumentsScreen referrals tab', () => {
    expect(documentRouteForKind('referralLetter')).toEqual({
      screen: 'ReferralLetterDetailScreen',
      label: 'View referral',
      icon: 'document',
    });

    expect(
      resolveNotificationNavTarget({
        kind: 'referralLetter',
        referralId: sampleDto.id,
      }),
    ).toEqual({
      screen: 'ReferralLetterDetailScreen',
      params: { id: sampleDto.id },
    });

    expect(
      resolveNotificationNavTarget({
        category: 'referral_letter',
      }),
    ).toEqual({
      screen: 'DocumentsScreen',
      params: { initialTab: 'referrals' },
    });
  });

  it('wires ReferralLetterDetailScreen with PDF view/download actions', () => {
    const detailSrc = readPatientFile('navigation/screens/documents/ReferralLetterDetail.screen.tsx');
    expect(detailSrc).toContain("buildClinicDocumentPdfUrl(patientId, 'referral-letters', referral.id)");
    expect(detailSrc).toContain("buildClinicDocumentFilename('referral-letters', referral?.referralNumber)");
    expect(detailSrc).toContain('View PDF');
    expect(detailSrc).toContain('Download PDF');
    expect(detailSrc).toContain('DocumentPdfPreviewModal');
  });
});
