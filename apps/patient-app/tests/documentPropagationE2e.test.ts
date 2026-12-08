import { describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import {
  inboxLabRequests,
  inboxLabResults,
  inboxMedicalCertificates,
  inboxPrescriptions,
  inboxReferralLetters,
} from '../db/schema';
import { syncChangesPageSchema } from '../services/api/documentsSchemas';
import {
  buildClinicDocumentFilename,
  buildClinicDocumentPdfUrl,
  downloadAuthenticatedDocumentToNativeCache,
} from '../services/documents/documentPdfService';
import {
  toLabRequestRow,
  toLabResultRow,
  toMedicalCertificateRow,
  toPrescriptionRow,
  toReferralLetterRow,
} from '../services/sync/documentMappers';
import { pageHasDocumentChanges } from '../services/sync/pullChanges';

const DRIZZLE_DIR = path.resolve(import.meta.dir, '..', 'drizzle');

function createMigratedDatabase() {
  const sqlite = new Database(':memory:');
  const journal = JSON.parse(
    fs.readFileSync(path.join(DRIZZLE_DIR, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ idx: number; tag: string }> };

  for (const entry of journal.entries) {
    const sqlPath = path.join(DRIZZLE_DIR, `${entry.tag}.sql`);
    const rawSql = fs.readFileSync(sqlPath, 'utf8');
    const statements = rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      sqlite.run(stmt);
    }
  }

  return { sqlite, testDb: drizzle(sqlite) };
}

describe('Patient App Document Propagation E2E (Migrations -> Sync -> SQLite -> Native PDF)', () => {
  it('applies full Drizzle migration chain (0000..0021), upserts all 5 multi-clinic document types, and preserves clinic attribution across replays', async () => {
    const { sqlite, testDb } = createMigratedDatabase();
    const patientId = '11111111-1111-4111-8111-111111111111';
    const now = '2026-12-08T07:10:00Z';

    const wirePayload = {
      cursor: '2026-12-08T07:10:00Z|5',
      hasMore: false,
      labRequests: [
        {
          id: '20000000-0000-4000-8000-000000000001',
          requisitionId: '30000000-0000-4000-8000-000000000001',
          orderingTenantId: 'tenant-a',
          orderingFacilityId: 'fac-sunrise',
          orderingFacilityName: 'Sunrise Medical Clinic',
          accessionNumber: 'LAB-2026-001',
          title: 'Complete Blood Count',
          urgency: 'Routine',
          items: [{ code: 'CBC', name: 'Complete Blood Count', category: 'Hematology' }],
          stage: 'Issued',
          quotedAmount: null,
          currency: 'PHP',
          paymentRequired: false,
          paymentStatus: 'None',
          laboratoryName: null,
          claimToken: 'LAB-CLAIM-1',
          reason: 'Acute sinusitis',
          issuedAt: now,
          updatedAt: now,
        },
      ],
      prescriptions: [
        {
          id: '20000000-0000-4000-8000-000000000002',
          prescriptionNumber: 'RX-2026-001',
          orderingTenantId: 'tenant-a',
          orderingFacilityId: 'fac-sunrise',
          orderingFacilityName: 'Sunrise Medical Clinic',
          prescriberName: 'Dr. Ana Cruz',
          prescriberPrcLicense: '0123456',
          diagnosis: 'Acute sinusitis',
          instructions: 'Take after meals',
          items: [
            {
              genericName: 'Amoxicillin',
              brandName: null,
              dosage: '500mg',
              form: 'Capsule',
              sig: '1 cap TID x 7d',
              quantity: 21,
              durationDays: 7,
              remarks: null,
            },
          ],
          stage: 'Issued',
          quotedAmount: null,
          pharmacyName: null,
          claimToken: 'RX-CLAIM-1',
          verificationUrl: 'https://portal.clinicez.ph/verify?type=rx&ref=RX-2026-001',
          receiptNumber: null,
          dispensedAt: null,
          externalPharmacyName: null,
          issuedAt: now,
          updatedAt: now,
        },
      ],
      labResults: [
        {
          id: '20000000-0000-4000-8000-000000000003',
          requisitionId: '30000000-0000-4000-8000-000000000001',
          laboratoryName: 'Sunrise Laboratory',
          title: 'CBC Panel',
          source: 'ClinicEzLab',
          verification: 'Verified',
          reviewedByName: 'Dr. Pat Ologist',
          reviewedAt: now,
          remarks: 'Within normal limits',
          impression: 'Normal hematology',
          isCritical: false,
          resultedAt: now,
          fileUrl: null,
          observations: [
            {
              panel: 'Hematology',
              name: 'WBC',
              value: '7.5',
              unit: 'x10^9/L',
              referenceRange: '4.5-11.0',
              flag: 'N',
            },
          ],
          updatedAt: now,
        },
      ],
      medicalCertificates: [
        {
          id: '20000000-0000-4000-8000-000000000004',
          certificateNumber: 'MC-2026-001',
          issuerName: 'Sunrise Medical Clinic',
          doctorName: 'Dr. Ana Cruz',
          doctorPrcLicense: '0123456',
          purpose: 'Sick Leave',
          diagnosis: 'Acute sinusitis',
          remarks: 'Rest 3 days',
          restDays: 3,
          validFrom: '2026-12-08T00:00:00Z',
          validTo: '2026-12-10T00:00:00Z',
          verificationUrl: 'https://portal.clinicez.ph/verify?type=mc&ref=MC-2026-001',
          issuedAt: now,
          updatedAt: now,
        },
      ],
      referralLetters: [
        {
          id: '20000000-0000-4000-8000-000000000005',
          referralNumber: 'REF-2026-001',
          issuerName: 'Harbor Diagnostics Clinic',
          referringDoctorName: 'Dr. Marco Reyes',
          referringDoctorPrcLicense: '0654321',
          referredToDoctor: 'Dr. Elena Lim',
          referredToFacility: 'Metro ENT Specialty Center',
          referredDepartment: 'Otolaryngology',
          urgency: 'Urgent',
          reasonForReferral: 'Endoscopic sinus evaluation',
          provisionalDiagnosis: 'Recurrent sinusitis',
          clinicalSummary: 'Persistent maxillary pressure',
          currentMedications: 'Amoxicillin 500mg TID',
          attachedDiagnostics: 'CBC ordered',
          verificationUrl: 'https://portal.clinicez.ph/verify?type=referral&ref=REF-2026-001',
          referralDate: '2026-12-08T00:00:00Z',
          issuedAt: now,
          updatedAt: now,
        },
      ],
      grants: [],
      notifications: [
        {
          id: '20000000-0000-4000-8000-000000000099',
          type: 'ClinicAnnouncement',
          category: 'Clinic',
          title: 'Referral letter from Harbor Diagnostics Clinic',
          body: 'Dr. Marco Reyes issued referral REF-2026-001.',
          isRead: false,
          readAt: null,
          expiresAt: null,
          sourceId: '20000000-0000-4000-8000-000000000005',
          payload: JSON.stringify({
            kind: 'referralLetter',
            referralId: '20000000-0000-4000-8000-000000000005',
          }),
          createdAt: now,
        },
      ],
    };

    const page = syncChangesPageSchema.parse(wirePayload);
    expect(pageHasDocumentChanges(page)).toBe(true);

    async function upsertPage(p: typeof page) {
      for (const dto of p.labRequests) {
        const row = toLabRequestRow(patientId, dto);
        await testDb.insert(inboxLabRequests).values(row).onConflictDoUpdate({ target: inboxLabRequests.id, set: row });
      }
      for (const dto of p.prescriptions) {
        const row = toPrescriptionRow(patientId, dto);
        await testDb.insert(inboxPrescriptions).values(row).onConflictDoUpdate({ target: inboxPrescriptions.id, set: row });
      }
      for (const dto of p.labResults) {
        const row = toLabResultRow(patientId, dto);
        await testDb.insert(inboxLabResults).values(row).onConflictDoUpdate({ target: inboxLabResults.id, set: row });
      }
      for (const dto of p.medicalCertificates) {
        const row = toMedicalCertificateRow(patientId, dto);
        await testDb.insert(inboxMedicalCertificates).values(row).onConflictDoUpdate({ target: inboxMedicalCertificates.id, set: row });
      }
      for (const dto of p.referralLetters) {
        const row = toReferralLetterRow(patientId, dto);
        await testDb.insert(inboxReferralLetters).values(row).onConflictDoUpdate({ target: inboxReferralLetters.id, set: row });
      }
    }

    await upsertPage(page);

    // Replay updated prescription stage + referral urgency
    const updatedPage = syncChangesPageSchema.parse({
      ...wirePayload,
      prescriptions: [{ ...wirePayload.prescriptions[0], stage: 'Dispensed', dispensedAt: now, updatedAt: '2026-12-08T07:15:00Z' }],
      referralLetters: [{ ...wirePayload.referralLetters[0], urgency: 'Emergent', updatedAt: '2026-12-08T07:15:00Z' }],
    });
    await upsertPage(updatedPage);

    const [labReqs, rxs, results, certs, referrals] = await Promise.all([
      testDb.select().from(inboxLabRequests).where(eq(inboxLabRequests.patientId, patientId)),
      testDb.select().from(inboxPrescriptions).where(eq(inboxPrescriptions.patientId, patientId)),
      testDb.select().from(inboxLabResults).where(eq(inboxLabResults.patientId, patientId)),
      testDb.select().from(inboxMedicalCertificates).where(eq(inboxMedicalCertificates.patientId, patientId)),
      testDb.select().from(inboxReferralLetters).where(eq(inboxReferralLetters.patientId, patientId)),
    ]);

    expect(labReqs).toHaveLength(1);
    expect(labReqs[0].orderingFacilityName).toBe('Sunrise Medical Clinic');

    expect(rxs).toHaveLength(1);
    expect(rxs[0].orderingFacilityName).toBe('Sunrise Medical Clinic');
    expect(rxs[0].stage).toBe('Dispensed');

    expect(results).toHaveLength(1);
    expect(results[0].laboratoryName).toBe('Sunrise Laboratory');

    expect(certs).toHaveLength(1);
    expect(certs[0].issuerName).toBe('Sunrise Medical Clinic');

    expect(referrals).toHaveLength(1);
    expect(referrals[0].issuerName).toBe('Harbor Diagnostics Clinic');
    expect(referrals[0].referredToFacility).toBe('Metro ENT Specialty Center');
    expect(referrals[0].urgency).toBe('Emergent');

    sqlite.close();
  });

  it('downloads authenticated PDFs natively across all 5 document kinds with 401 token refresh and zero Blob usage', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://patient-api.dev.clinicez.net/api/v1';
    const patientId = '11111111-1111-4111-8111-111111111111';

    const kinds = [
      { kind: 'prescriptions' as const, id: 'doc-rx-1', refNo: 'RX-2026-001', expectedPrefix: 'Prescription-RX-2026-001.pdf' },
      { kind: 'lab-requests' as const, id: 'doc-lr-1', refNo: 'LAB-2026-001', expectedPrefix: 'LabRequest-LAB-2026-001.pdf' },
      { kind: 'medical-certificates' as const, id: 'doc-mc-1', refNo: 'MC-2026-001', expectedPrefix: 'MedicalCertificate-MC-2026-001.pdf' },
      { kind: 'lab-results' as const, id: 'doc-res-1', refNo: 'CBC-Panel', expectedPrefix: 'LabResult-CBC-Panel.pdf' },
      { kind: 'referral-letters' as const, id: 'doc-ref-1', refNo: 'REF-2026-001', expectedPrefix: 'ReferralLetter-REF-2026-001.pdf' },
    ];

    for (const item of kinds) {
      const url = buildClinicDocumentPdfUrl(patientId, item.kind, item.id);
      const fileName = buildClinicDocumentFilename(item.kind, item.refNo);
      expect(fileName).toBe(item.expectedPrefix);

      let tokenCalls = 0;
      const deletedFiles: string[] = [];
      const authHeaders: string[] = [];

      const downloaded = await downloadAuthenticatedDocumentToNativeCache(
        url,
        fileName,
        async (opts) => {
          tokenCalls += 1;
          return opts?.skipCache ? 'fresh-jwt' : 'stale-jwt';
        },
        {
          cacheDirectory: 'file:///tmp/cache',
          nativeDownloader: async (remoteUrl, localUri, options) => {
            expect(remoteUrl).toBe(url);
            const auth = options?.headers?.Authorization ?? '';
            authHeaders.push(auth);
            if (auth === 'Bearer stale-jwt') {
              return { uri: localUri, status: 401, headers: {} };
            }
            return { uri: localUri, status: 200, headers: { 'Content-Type': 'application/pdf' } };
          },
          nativeDeleter: async (uri) => {
            deletedFiles.push(uri);
          },
        },
      );

      expect(tokenCalls).toBe(2);
      expect(authHeaders).toEqual(['Bearer stale-jwt', 'Bearer fresh-jwt']);
      expect(deletedFiles).toHaveLength(1);
      expect(downloaded.contentType).toBe('application/pdf');
      expect(downloaded.uri).toContain(fileName);
    }
  });
});
