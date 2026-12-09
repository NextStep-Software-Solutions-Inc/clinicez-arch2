import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildClinicDocumentFilename,
  buildClinicDocumentPdfUrl,
  downloadAuthenticatedDocumentToNativeCache,
  fetchAuthenticatedDocumentBlob,
  resolveAuthenticatedDocumentUrl,
} from '../services/documents/documentPdfService';
import {
  shouldShowLabDownstreamFields,
  shouldShowPrescriptionPharmacyFields,
} from '../services/documents/presentation';

const originalFetch = globalThis.fetch;
const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalApiUrl === undefined) {
    delete process.env.EXPO_PUBLIC_API_URL;
  } else {
    process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
  }
});

describe('Issue #377: Authenticated Clinic Document PDFs & Record Details Cleanup', () => {
  test('URL builders and filenames format clinic document endpoints and descriptive PDF names cleanly', () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://patient-api.dev.clinicez.net/api/v1';

    expect(buildClinicDocumentPdfUrl('pat-1', 'prescriptions', 'rx-1')).toBe(
      'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/prescriptions/rx-1/pdf',
    );
    expect(buildClinicDocumentPdfUrl('pat-1', 'lab-requests', 'lab-1')).toBe(
      'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/lab-requests/lab-1/pdf',
    );
    expect(buildClinicDocumentPdfUrl('pat-1', 'medical-certificates', 'mc-1')).toBe(
      'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/medical-certificates/mc-1/pdf',
    );
    expect(buildClinicDocumentPdfUrl('pat-1', 'lab-results', 'rep-1')).toBe(
      'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/lab-results/rep-1/pdf',
    );

    expect(
      resolveAuthenticatedDocumentUrl('/api/v1/patients/pat-1/documents/lab-results/rep-1/stream'),
    ).toBe('https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/lab-results/rep-1/stream');

    expect(buildClinicDocumentFilename('prescriptions', 'RX-2026-0042')).toBe(
      'Prescription-RX-2026-0042.pdf',
    );
    expect(buildClinicDocumentFilename('lab-requests', 'ACC 2026/991')).toBe(
      'LabRequest-ACC-2026-991.pdf',
    );
    expect(buildClinicDocumentFilename('medical-certificates', 'MC-2026-0077')).toBe(
      'MedicalCertificate-MC-2026-0077.pdf',
    );
  });

  test('fetchAuthenticatedDocumentBlob sends Bearer token and retries once with skipCache on 401 or null initial token', async () => {
    const authHeadersSeen: Array<string | null> = [];
    const tokenCalls: Array<{ skipCache?: boolean } | undefined> = [];

    let attempt = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempt += 1;
      const headers = new Headers(init?.headers);
      authHeadersSeen.push(headers.get('Authorization'));
      if (attempt === 1) {
        return new Response(null, { status: 401 });
      }
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
    }) as unknown as typeof fetch;

    const { contentType } = await fetchAuthenticatedDocumentBlob(
      'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/prescriptions/rx-1/pdf',
      async (opts) => {
        tokenCalls.push(opts);
        return opts?.skipCache ? 'fresh-jwt' : 'stale-jwt';
      },
    );

    expect(contentType).toBe('application/pdf');
    expect(authHeadersSeen).toEqual(['Bearer stale-jwt', 'Bearer fresh-jwt']);
    expect(tokenCalls).toEqual([undefined, { skipCache: true }]);

    // Also retries skipCache when initial getToken() returns null transiently
    const nullTokenCalls: Array<{ skipCache?: boolean } | undefined> = [];
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      })) as unknown as typeof fetch;

    await fetchAuthenticatedDocumentBlob(
      'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/lab-results/rep-1/pdf',
      async (opts) => {
        nullTokenCalls.push(opts);
        return opts?.skipCache ? 'recovered-jwt' : null;
      },
    );
    expect(nullTokenCalls).toEqual([undefined, { skipCache: true }]);
  });

  test('downloadAuthenticatedDocumentToNativeCache downloads without Blob/ArrayBuffer, retries once on 401, and cleans up failed files', async () => {
    const authHeadersSeen: Array<string | undefined> = [];
    const deletedUris: string[] = [];

    let attempt = 0;
    const res = await downloadAuthenticatedDocumentToNativeCache(
      'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/prescriptions/rx-1/pdf',
      'Prescription-RX-1.pdf',
      async (opts) => (opts?.skipCache ? 'fresh-native-jwt' : 'stale-native-jwt'),
      {
        cacheDirectory: 'file:///cache/',
        nativeDownloader: async (_url, localUri, opts) => {
          attempt += 1;
          authHeadersSeen.push(opts?.headers?.Authorization);
          if (attempt === 1) {
            return { uri: localUri, status: 401, headers: {} };
          }
          return {
            uri: localUri,
            status: 200,
            headers: { 'Content-Type': 'application/pdf' },
          };
        },
        nativeDeleter: async (uri) => {
          deletedUris.push(uri);
        },
      },
    );

    expect(res.contentType).toBe('application/pdf');
    expect(res.uri).toContain('file:///cache/doc_');
    expect(res.uri).toContain('Prescription-RX-1.pdf');
    expect(authHeadersSeen).toEqual(['Bearer stale-native-jwt', 'Bearer fresh-native-jwt']);
    expect(deletedUris).toHaveLength(1);

    // Non-2xx status deletes partial file and throws contextual error
    const failedDeletes: string[] = [];
    await expect(
      downloadAuthenticatedDocumentToNativeCache(
        'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/documents/prescriptions/rx-1/pdf',
        'Prescription-RX-1.pdf',
        async () => 'valid-jwt',
        {
          cacheDirectory: 'file:///cache/',
          nativeDownloader: async (_url, localUri) => ({ uri: localUri, status: 500 }),
          nativeDeleter: async (uri) => {
            failedDeletes.push(uri);
          },
        },
      ),
    ).rejects.toThrow('Unable to load document (HTTP 500).');
    expect(failedDeletes).toHaveLength(1);

    // Ensure native path does not invoke blob.arrayBuffer()
    const svcSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../services/documents/documentPdfService.ts'),
      'utf8',
    );
    expect(svcSrc).toContain("import('expo-file-system/legacy')");
    expect(svcSrc).not.toContain('blob.arrayBuffer');
  });

  test('downstream field visibility helpers hide pending blanks during Issued stage and show populated fields', () => {
    expect(
      shouldShowPrescriptionPharmacyFields('Issued', {
        pharmacy: null,
        amount: null,
        receiptNumber: null,
        dispensedAt: null,
      }),
    ).toEqual({
      showPharmacy: false,
      showQuotedAmount: false,
      showReceiptNumber: false,
      showDispensedAt: false,
    });

    expect(
      shouldShowPrescriptionPharmacyFields('Dispensed', {
        pharmacy: 'Mercury Drug',
        amount: 'PHP 450.00',
        receiptNumber: 'OR-8891',
        dispensedAt: new Date('2026-12-08T00:00:00Z'),
      }),
    ).toEqual({
      showPharmacy: true,
      showQuotedAmount: true,
      showReceiptNumber: true,
      showDispensedAt: true,
    });

    expect(
      shouldShowLabDownstreamFields('Issued', {
        laboratoryName: null,
        amount: null,
      }),
    ).toEqual({
      showLaboratory: false,
      showQuotedAmount: false,
    });

    expect(
      shouldShowLabDownstreamFields('Paid', {
        laboratoryName: 'Hi-Precision',
        amount: 'PHP 1200.00',
      }),
    ).toEqual({
      showLaboratory: true,
      showQuotedAmount: true,
    });
  });

  test('all 4 document detail screens wire View/Download PDF with Bearer auth and contain no Send Copy via Email action', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const screens = [
      'navigation/screens/documents/PrescriptionDetail.screen.tsx',
      'navigation/screens/documents/LabRequestDetail.screen.tsx',
      'navigation/screens/documents/MedicalCertificateDetail.screen.tsx',
      'navigation/screens/documents/LabResultDetail.screen.tsx',
    ];

    for (const rel of screens) {
      const src = fs.readFileSync(path.join(appRoot, rel), 'utf8');
      expect(src).toContain('useDocumentPdfActions');
      expect(src).toContain('DocumentPdfPreviewModal');
      expect(src).toContain('getToken');
      expect(src).not.toMatch(/Send Copy via Email/i);
    }

    // LabResultDetail must not call unauthenticated Linking.openURL on fileUrl
    const labResultSrc = fs.readFileSync(
      path.join(appRoot, 'navigation/screens/documents/LabResultDetail.screen.tsx'),
      'utf8',
    );
    expect(labResultSrc).not.toContain('Linking.openURL');
  });
});
