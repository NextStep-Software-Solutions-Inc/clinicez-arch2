import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { api } from '../services/api/apiClient';
import { getPatientRecordStreamUrl } from '../services/api/filesApi';
import { appendFilePart } from '../services/api/multipart';
import {
  DOCUMENT_TYPE_IDS,
  inferCategoryFromDocumentType,
  inferDocumentTypeFromFileName,
  resolveDocumentTypeId,
} from '../services/files/documentTypeMapping';
import {
  getActiveDocumentTypes,
  getCachedDocumentTypes,
  refreshDocumentTypes,
} from '../services/files/filesShared';
import {
  cleanupPreviewCache,
  hasCachedPreviewBlob,
  preparePreviewFile,
  revokePreviewUri,
} from '../services/files/filesService.web';
import type { DocumentTypeResponse } from '../services/files/types';
import {
  BlobFetchError,
  blobStorage,
  downloadBlobWithAuthRetry,
} from '../services/storage';
import { webBlobStorage } from '../services/storage/blobStorage.web';
import { resetAndRetryFailedUploads } from '../services/sync/uploadQueueService';
import { filesMetadata } from '../db/schema/filesMetadata';
import { localHealthRecords } from '../db/schema/localHealthRecords';
import { uploadQueue } from '../db/schema/uploadQueue';

function createFullSyncTestDb() {
  const sqlite = new Database(':memory:');

  sqlite.run(`
    CREATE TABLE document_types (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      label TEXT NOT NULL,
      description TEXT,
      supported_extensions_json TEXT NOT NULL DEFAULT '[]',
      supported_mime_types_json TEXT NOT NULL DEFAULT '[]',
      native_preview_kind TEXT NOT NULL DEFAULT 'external',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      fetched_at INTEGER NOT NULL,
      server_updated_at INTEGER
    );
  `);

  sqlite.run(`
    CREATE TABLE upload_queue (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      record_id TEXT NOT NULL,
      file_uri TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      title TEXT NOT NULL,
      document_type_id TEXT NOT NULL,
      document_date TEXT,
      facility_name TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at INTEGER,
      error_message TEXT,
      fatal_error INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  sqlite.run(`
    CREATE TABLE local_health_records (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      category TEXT NOT NULL,
      document_type_id TEXT NOT NULL,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      document_date TEXT,
      facility_name TEXT,
      notes TEXT,
      provenance TEXT NOT NULL DEFAULT 'patient_uploaded',
      urgency TEXT NOT NULL DEFAULT 'routine',
      local_blob_path TEXT,
      is_cached INTEGER NOT NULL DEFAULT 0,
      sync_status TEXT NOT NULL DEFAULT 'queued',
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_sync_error TEXT,
      server_id TEXT,
      storage_key TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      synced_at INTEGER
    );
  `);

  sqlite.run(`
    CREATE TABLE files_metadata (
      id TEXT PRIMARY KEY,
      patient_id TEXT,
      clinic_id TEXT,
      document_type_id TEXT NOT NULL,
      name TEXT NOT NULL,
      title TEXT,
      type TEXT,
      mime_type TEXT,
      extension TEXT,
      size_bytes INTEGER,
      document_date TEXT,
      facility_name TEXT,
      notes TEXT,
      server_url TEXT,
      local_path TEXT,
      is_cached INTEGER NOT NULL DEFAULT 0,
      cloud_object_key TEXT,
      sync_status TEXT NOT NULL DEFAULT 'local',
      sync_operation TEXT NOT NULL DEFAULT 'insert',
      sync_error TEXT,
      last_sync_error TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      synced_at INTEGER,
      server_id TEXT,
      server_created_at INTEGER,
      server_updated_at INTEGER
    );
  `);

  return { sqlite, db: drizzle(sqlite) };
}

const fakeToken = async () => 'test-jwt-token';

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalFetch = globalThis.fetch;
const originalPostForm = api.postForm;
const originalEnvApiUrl = process.env.EXPO_PUBLIC_API_URL;

afterEach(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  globalThis.fetch = originalFetch;
  api.postForm = originalPostForm;
  if (originalEnvApiUrl === undefined) {
    delete process.env.EXPO_PUBLIC_API_URL;
  } else {
    process.env.EXPO_PUBLIC_API_URL = originalEnvApiUrl;
  }
});

describe('File Sync, Backend Document Types Reconciliation, and Reopen Preview Regressions', () => {
  test('downloads backend document types into local SQLite and reconciles backend edits, deactivations, additions, and deletions', async () => {
    const { db } = createFullSyncTestDb();

    const initialBackendCatalog: DocumentTypeResponse[] = [
      {
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        code: 'lab-result',
        label: 'Lab Result',
        description: 'Blood chemistry and urinalysis reports',
        supportedExtensions: ['pdf', 'jpg'],
        supportedMimeTypes: ['application/pdf', 'image/jpeg'],
        nativePreviewKind: 'pdf',
        isActive: true,
        sortOrder: 10,
        serverUpdatedAt: '2026-10-20T08:00:00Z',
      },
      {
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        code: 'medical-certificate',
        label: 'Medical Certificate',
        description: 'Fit-to-work and clearance certificates',
        supportedExtensions: ['pdf', 'png'],
        supportedMimeTypes: ['application/pdf', 'image/png'],
        nativePreviewKind: 'pdf',
        isActive: true,
        sortOrder: 20,
        serverUpdatedAt: '2026-10-20T08:00:00Z',
      },
      {
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        code: 'temporary-form',
        label: 'Temporary Intake Form',
        supportedExtensions: ['pdf'],
        supportedMimeTypes: ['application/pdf'],
        nativePreviewKind: 'pdf',
        isActive: true,
        sortOrder: 30,
        serverUpdatedAt: '2026-10-20T08:00:00Z',
      },
      {
        id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        code: 'other',
        label: 'Other Health Document',
        supportedExtensions: ['pdf', 'jpg', 'png'],
        supportedMimeTypes: ['*/*'],
        nativePreviewKind: 'external',
        isActive: true,
        sortOrder: 100,
        serverUpdatedAt: '2026-10-20T08:00:00Z',
      },
    ];

    // 1. Initial sync from backend into local SQLite
    const initialSynced = await refreshDocumentTypes('patient-1', fakeToken, {
      db,
      fetchFn: async () => initialBackendCatalog,
    });

    expect(initialSynced.map((t) => t.id)).toEqual([
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'cccccccc-cccc-cccc-cccc-cccccccccccc',
      'dddddddd-dddd-dddd-dddd-dddddddddddd',
    ]);

    // 2. Backend changes:
    //    - lab-result renamed + extensions expanded
    //    - medical-certificate deactivated (isActive: false)
    //    - ultrasound added as a brand-new type
    //    - temporary-form deleted on backend (omitted)
    const updatedBackendCatalog: DocumentTypeResponse[] = [
      {
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        code: 'lab-result',
        label: 'Clinical Laboratory Report',
        description: 'Updated description from backend',
        supportedExtensions: ['pdf', 'jpg', 'png', 'webp'],
        supportedMimeTypes: ['application/pdf', 'image/*'],
        nativePreviewKind: 'pdf',
        isActive: true,
        sortOrder: 5,
        serverUpdatedAt: '2026-10-24T09:30:00Z',
      },
      {
        id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
        code: 'ultrasound',
        label: 'Ultrasound Scan',
        description: 'Diagnostic ultrasound imaging',
        supportedExtensions: ['jpg', 'png', 'pdf'],
        supportedMimeTypes: ['image/*', 'application/pdf'],
        nativePreviewKind: 'image',
        isActive: true,
        sortOrder: 15,
        serverUpdatedAt: '2026-10-24T09:30:00Z',
      },
      {
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        code: 'medical-certificate',
        label: 'Medical Certificate (Archived)',
        supportedExtensions: ['pdf'],
        supportedMimeTypes: ['application/pdf'],
        nativePreviewKind: 'pdf',
        isActive: false,
        sortOrder: 25,
        serverUpdatedAt: '2026-10-24T09:30:00Z',
      },
      {
        id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        code: 'other',
        label: 'Other Health Document',
        supportedExtensions: ['pdf', 'jpg', 'png'],
        supportedMimeTypes: ['*/*'],
        nativePreviewKind: 'external',
        isActive: true,
        sortOrder: 100,
        serverUpdatedAt: '2026-10-24T09:30:00Z',
      },
    ];

    await refreshDocumentTypes('patient-1', fakeToken, {
      db,
      fetchFn: async () => updatedBackendCatalog,
    });

    const allCached = await getCachedDocumentTypes(db);
    // Deleted 'temporary-form' row is pruned from SQLite
    expect(allCached.some((t) => t.id === 'cccccccc-cccc-cccc-cccc-cccccccccccc')).toBe(false);
    // Renamed label and expanded extensions are persisted
    const updatedLab = allCached.find((t) => t.id === 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    expect(updatedLab?.label).toBe('Clinical Laboratory Report');
    expect(JSON.parse(updatedLab?.supportedExtensionsJson ?? '[]')).toEqual(['pdf', 'jpg', 'png', 'webp']);

    // Active-only selector excludes deactivated 'medical-certificate' and includes new 'ultrasound'
    const activeOnly = await getActiveDocumentTypes(db);
    expect(activeOnly.map((t) => t.code)).toEqual(['lab-result', 'ultrasound', 'other']);

    // Filename & category inference works seamlessly with newly added backend types
    const inferredUltrasound = inferDocumentTypeFromFileName('pelvic-ultrasound-2026.jpg', activeOnly);
    expect(inferCategoryFromDocumentType(activeOnly[1])).toBe('imaging');
    expect(inferredUltrasound).toBeNull(); // 'xray' code absent in activeOnly, so no false positive

    // 3. Offline fallback: if backend is unreachable, local SQLite preserves synced backend types
    const offlineCached = await refreshDocumentTypes('patient-1', fakeToken, {
      db,
      fetchFn: async () => {
        throw new Error('Offline network error');
      },
    });
    expect(offlineCached.map((t) => t.id)).toEqual([
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'dddddddd-dddd-dddd-dddd-dddddddddddd',
    ]);
  });

  test('preview object URL lifecycle creates a fresh unrevoked blob URL on 2nd and 3rd opens without page refresh', async () => {
    let urlCounter = 0;
    const createdUrls = new Map<string, Blob>();
    const revokedUrls = new Set<string>();

    URL.createObjectURL = ((blob: Blob) => {
      const nextUrl = `blob:https://my.dev.clinicez.net/mock-preview-${++urlCounter}`;
      createdUrls.set(nextUrl, blob);
      return nextUrl;
    }) as typeof URL.createObjectURL;

    URL.revokeObjectURL = ((url: string) => {
      revokedUrls.add(url);
    }) as typeof URL.revokeObjectURL;

    const blobKey = 'patient-preview-test/records/rec-img-1.jpg';
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    await webBlobStorage.saveBlob(blobKey, jpegBytes, 'image/jpeg');

    // 1st open -> valid unrevoked blob URL with image/jpeg MIME
    const uri1 = await webBlobStorage.getBlobUri(blobKey, 'image/jpeg');
    expect(uri1).toBe('blob:https://my.dev.clinicez.net/mock-preview-1');
    expect(revokedUrls.has(uri1!)).toBe(false);
    expect(createdUrls.get(uri1!)?.type).toContain('image/jpeg');

    // Close / unmount 1st preview
    revokePreviewUri('rec-img-1', uri1!);
    expect(revokedUrls.has(uri1!)).toBe(true);

    // 2nd open -> MUST mint a fresh unrevoked blob URL instead of returning revoked uri1
    const uri2 = await webBlobStorage.getBlobUri(blobKey, 'image/jpeg');
    expect(uri2).toBe('blob:https://my.dev.clinicez.net/mock-preview-2');
    expect(uri2).not.toBe(uri1);
    expect(revokedUrls.has(uri2!)).toBe(false);

    // Cleanup preview cache & open 3rd time
    webBlobStorage.revokeBlobUri?.(uri2!);
    await cleanupPreviewCache('patient-preview-test', 'rec-img-1');
    expect(revokedUrls.has(uri2!)).toBe(true);

    const uri3 = await webBlobStorage.getBlobUri(blobKey, 'image/jpeg');
    expect(uri3).toBe('blob:https://my.dev.clinicez.net/mock-preview-3');
    expect(revokedUrls.has(uri3!)).toBe(false);

    await webBlobStorage.deleteBlob(blobKey);
    expect(revokedUrls.has(uri3!)).toBe(true);
  });

  test('appendFilePart reads web IndexedDB blobStorage keys directly instead of fetching SPA index.html', async () => {
    const blobKey = 'patient-web-upload/records/rec-scan-99.jpg';
    const expectedBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x11, 0x22, 0x33, 0x44]);
    await blobStorage.saveBlob(blobKey, expectedBytes, 'image/jpeg');

    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      throw new Error('fetch() must NOT be called for relative IndexedDB blobStorage keys');
    }) as unknown as typeof fetch;

    const form = new FormData();
    await appendFilePart(form, 'file', {
      uri: blobKey,
      name: 'medical-cert-scan.jpg',
      mimeType: 'image/jpeg',
    });

    expect(fetchCalled).toBe(false);
    const attached = form.get('file') as File;
    expect(attached).toBeTruthy();
    expect(attached.name).toBe('medical-cert-scan.jpg');
    expect(attached.type).toContain('image/jpeg');
    expect(new Uint8Array(await attached.arrayBuffer())).toEqual(expectedBytes);

    await blobStorage.deleteBlob(blobKey);
  });

  test('Retry Now heals legacy failed uploads with non-UUID category slugs using synced backend document_types', async () => {
    const { db } = createFullSyncTestDb();
    const patientId = 'patient-heal-1';
    const recordId = 'aaaaaaaa-1111-2222-3333-444444444444';
    const queueId = 'bbbbbbbb-1111-2222-3333-444444444444';
    const blobKey = `${patientId}/records/${recordId}.jpg`;
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

    await blobStorage.saveBlob(blobKey, imageBytes, 'image/jpeg');

    // Sync backend document types where medical-certificate has a backend-assigned UUID
    const backendCertTypeId = '99999999-8888-7777-6666-555555555555';
    await refreshDocumentTypes(patientId, fakeToken, {
      db,
      fetchFn: async () => [
        {
          id: backendCertTypeId,
          code: 'medical-certificate',
          label: 'Medical Certificate',
          supportedExtensions: ['pdf', 'jpg'],
          supportedMimeTypes: ['application/pdf', 'image/jpeg'],
          nativePreviewKind: 'image',
          isActive: true,
          sortOrder: 10,
        },
        {
          id: DOCUMENT_TYPE_IDS.other,
          code: 'other',
          label: 'Other Medical File',
          supportedExtensions: ['pdf', 'jpg'],
          supportedMimeTypes: ['*/*'],
          nativePreviewKind: 'external',
          isActive: true,
          sortOrder: 100,
        },
      ],
    });

    const createdAt = new Date(Date.now() - 60_000);

    // Seed a previously failed upload that had legacy slug 'certificate' and fatalError/500 error
    await db.insert(localHealthRecords).values({
      id: recordId,
      patientId,
      category: 'certificate',
      documentTypeId: 'certificate',
      title: 'Fit to Work Certificate',
      fileName: 'fit-to-work.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: imageBytes.byteLength,
      provenance: 'patient_uploaded',
      urgency: 'routine',
      localBlobPath: blobKey,
      isCached: true,
      syncStatus: 'failed',
      retryCount: 3,
      lastSyncError: 'An unexpected server error occurred. Support Reference: 00-abc',
      createdAt,
      updatedAt: createdAt,
    });

    await db.insert(filesMetadata).values({
      id: recordId,
      patientId,
      documentTypeId: 'certificate',
      name: 'fit-to-work.jpg',
      title: 'Fit to Work Certificate',
      type: 'certificate',
      mimeType: 'image/jpeg',
      extension: 'jpg',
      sizeBytes: imageBytes.byteLength,
      localPath: blobKey,
      isCached: true,
      syncStatus: 'failed',
      syncOperation: 'insert',
      syncError: 'An unexpected server error occurred.',
      lastSyncError: 'An unexpected server error occurred.',
      retryCount: 3,
      createdAt,
      updatedAt: createdAt,
    });

    await db.insert(uploadQueue).values({
      id: queueId,
      patientId,
      recordId,
      fileUri: blobKey,
      fileName: 'fit-to-work.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: imageBytes.byteLength,
      title: 'Fit to Work Certificate',
      documentTypeId: 'certificate',
      status: 'failed',
      attempts: 3,
      lastAttemptAt: createdAt,
      errorMessage: 'An unexpected server error occurred.',
      fatalError: 0,
      createdAt,
      updatedAt: createdAt,
    });

    let postedPath = '';
    let postedDocTypeId = '';
    let postedClientFileId = '';
    let postedFileBytes: Uint8Array | null = null;

    api.postForm = (async (_getToken: unknown, path: string, form: FormData) => {
      postedPath = path;
      postedDocTypeId = String(form.get('documentTypeId') ?? '');
      postedClientFileId = String(form.get('clientFileId') ?? '');
      const filePart = form.get('file') as File;
      postedFileBytes = new Uint8Array(await filePart.arrayBuffer());
      return {
        id: recordId,
        storageKey: `patients/${patientId}/records/${recordId}.cez`,
      } as any;
    }) as typeof api.postForm;

    const drainRes = await resetAndRetryFailedUploads(patientId, fakeToken, {
      db,
      isOnline: async () => true,
    });

    expect(drainRes.drained).toBe(1);
    expect(drainRes.failed).toBe(0);
    expect(postedPath).toBe(`/patients/${patientId}/records`);
    expect(postedDocTypeId).toBe(backendCertTypeId);
    expect(postedClientFileId).toBe(recordId);
    expect(postedFileBytes).toEqual(imageBytes);

    const [updatedRecord] = await db
      .select()
      .from(localHealthRecords)
      .where(eq(localHealthRecords.id, recordId));
    expect(updatedRecord.syncStatus).toBe('synced');
    expect(updatedRecord.documentTypeId).toBe(backendCertTypeId);
    expect(updatedRecord.lastSyncError).toBeNull();

    const [updatedMeta] = await db
      .select()
      .from(filesMetadata)
      .where(eq(filesMetadata.id, recordId));
    expect(updatedMeta.syncStatus).toBe('synced');
    expect(updatedMeta.documentTypeId).toBe(backendCertTypeId);

    await blobStorage.deleteBlob(blobKey);
  });

  test('resolveDocumentTypeId and getPatientRecordStreamUrl normalize slugs and base URLs cleanly', () => {
    expect(resolveDocumentTypeId('certificate')).toBe(DOCUMENT_TYPE_IDS.medicalCertificate);
    expect(resolveDocumentTypeId('lab_result')).toBe(DOCUMENT_TYPE_IDS.labResult);
    expect(resolveDocumentTypeId('imaging')).toBe(DOCUMENT_TYPE_IDS.xray);
    expect(resolveDocumentTypeId('prescription')).toBe(DOCUMENT_TYPE_IDS.prescription);
    expect(resolveDocumentTypeId('vaccine_card')).toBe(DOCUMENT_TYPE_IDS.other);

    for (const base of [
      'https://patient-api.dev.clinicez.net',
      'https://patient-api.dev.clinicez.net/api/v1',
      'https://patient-api.dev.clinicez.net/api/v1/',
    ]) {
      process.env.EXPO_PUBLIC_API_URL = base;
      expect(getPatientRecordStreamUrl('pat-1', 'file-2')).toBe(
        'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/records/file-2/stream'
      );
    }
  });

  test('preparePreviewFile rejects null or blank token without calling /stream fetch', async () => {
    const { db } = createFullSyncTestDb();
    process.env.EXPO_PUBLIC_API_URL = 'https://patient-api.dev.clinicez.net/api/v1';

    const patientId = 'patient-null-token';
    const fileId = 'file-null-token-1';
    const now = new Date();

    await db.insert(filesMetadata).values({
      id: fileId,
      patientId,
      documentTypeId: DOCUMENT_TYPE_IDS.labResult,
      name: 'lab-report.pdf',
      title: 'Lab Report',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 1024,
      localPath: null,
      isCached: false,
      syncStatus: 'synced',
      syncOperation: 'update',
      serverId: 'srv-null-token-1',
      createdAt: now,
      updatedAt: now,
    });

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('fetch() must NOT be invoked when token is null or blank');
    }) as unknown as typeof fetch;

    await expect(
      preparePreviewFile(patientId, fileId, async () => null, {
        db,
        blobStorage: webBlobStorage,
      })
    ).rejects.toThrow(/session|sign in/i);

    await expect(
      preparePreviewFile(patientId, fileId, async () => '   ', {
        db,
        blobStorage: webBlobStorage,
      })
    ).rejects.toThrow(/session|sign in/i);

    expect(fetchCalls).toBe(0);
    expect(await hasCachedPreviewBlob(patientId, fileId, { db, blobStorage: webBlobStorage })).toBe(false);
  });

  test('preparePreviewFile retries once with getToken({ skipCache: true }) on HTTP 401 and caches blob', async () => {
    const { db } = createFullSyncTestDb();
    process.env.EXPO_PUBLIC_API_URL = 'https://patient-api.dev.clinicez.net/api/v1';

    let urlCounter = 0;
    URL.createObjectURL = (() => `blob:https://my.dev.clinicez.net/retry-ok-${++urlCounter}`) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;

    const patientId = 'patient-retry-ok';
    const fileId = 'file-retry-ok-1';
    const serverId = 'srv-retry-ok-1';
    const blobKey = `${patientId}/records/${fileId}.jpg`;
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const now = new Date();

    await db.insert(filesMetadata).values({
      id: fileId,
      patientId,
      documentTypeId: DOCUMENT_TYPE_IDS.xray,
      name: 'chest-xray.jpg',
      title: 'Chest X-Ray',
      mimeType: 'image/jpeg',
      extension: 'jpg',
      sizeBytes: jpegBytes.byteLength,
      localPath: null,
      isCached: false,
      syncStatus: 'synced',
      syncOperation: 'update',
      serverId,
      createdAt: now,
      updatedAt: now,
    });

    const tokenCalls: Array<{ skipCache?: boolean } | undefined> = [];
    const fetchAuthHeaders: Array<string | null> = [];

    const getToken = async (options?: { skipCache?: boolean }) => {
      tokenCalls.push(options);
      return options?.skipCache ? 'fresh-jwt' : 'stale-jwt';
    };

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');
      fetchAuthHeaders.push(auth);
      if (auth === 'Bearer stale-jwt') {
        return new Response(null, { status: 401 });
      }
      if (auth === 'Bearer fresh-jwt') {
        return new Response(jpegBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response(null, { status: 500 });
    }) as unknown as typeof fetch;

    const prepared = await preparePreviewFile(patientId, fileId, getToken, {
      db,
      blobStorage: webBlobStorage,
    });

    expect(tokenCalls).toEqual([undefined, { skipCache: true }]);
    expect(fetchAuthHeaders).toEqual(['Bearer stale-jwt', 'Bearer fresh-jwt']);
    expect(prepared.uri).toBe('blob:https://my.dev.clinicez.net/retry-ok-1');
    expect(prepared.previewKind).toBe('image');

    const [updated] = await db.select().from(filesMetadata).where(eq(filesMetadata.id, fileId));
    expect(updated.isCached).toBe(true);
    expect(updated.localPath).toBe(blobKey);
    expect(await hasCachedPreviewBlob(patientId, fileId, { db, blobStorage: webBlobStorage })).toBe(true);

    await cleanupPreviewCache(patientId, fileId);
    await webBlobStorage.deleteBlob(blobKey);
  });

  test('preparePreviewFile stops after one HTTP 401 retry when fresh token is also rejected or null', async () => {
    const { db } = createFullSyncTestDb();
    process.env.EXPO_PUBLIC_API_URL = 'https://patient-api.dev.clinicez.net/api/v1';

    const patientId = 'patient-retry-fail';
    const fileId = 'file-retry-fail-1';
    const now = new Date();

    await db.insert(filesMetadata).values({
      id: fileId,
      patientId,
      documentTypeId: DOCUMENT_TYPE_IDS.other,
      name: 'scan.pdf',
      title: 'Scan',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 512,
      localPath: null,
      isCached: false,
      syncStatus: 'synced',
      syncOperation: 'update',
      serverId: 'srv-retry-fail-1',
      createdAt: now,
      updatedAt: now,
    });

    let persistentFetchCount = 0;
    globalThis.fetch = (async () => {
      persistentFetchCount += 1;
      return new Response(null, { status: 401 });
    }) as unknown as typeof fetch;

    await expect(
      preparePreviewFile(
        patientId,
        fileId,
        async (options) => (options?.skipCache ? 'still-rejected-jwt' : 'stale-jwt'),
        { db, blobStorage: webBlobStorage }
      )
    ).rejects.toThrow(/401|authorize|sign/i);
    expect(persistentFetchCount).toBe(2);

    let nullRefreshFetchCount = 0;
    globalThis.fetch = (async () => {
      nullRefreshFetchCount += 1;
      return new Response(null, { status: 401 });
    }) as unknown as typeof fetch;

    await expect(
      preparePreviewFile(
        patientId,
        fileId,
        async (options) => (options?.skipCache ? null : 'stale-jwt'),
        { db, blobStorage: webBlobStorage }
      )
    ).rejects.toThrow(/expired|sign in/i);
    expect(nullRefreshFetchCount).toBe(1);
  });

  test('downloadBlobWithAuthRetry handles native BlobFetchError 401 retry and does not retry non-401 errors', async () => {
    const tokensSeen: Array<string | null> = [];
    const mockStorage = {
      async downloadAndSaveBlob(blobKey: string, _url: string, token: string | null) {
        tokensSeen.push(token);
        if (token === 'stale-native-jwt') {
          throw new BlobFetchError('Failed to download blob: HTTP 401', 401);
        }
        return `file:///sandbox/${blobKey}`;
      },
    };

    const uri = await downloadBlobWithAuthRetry({
      blobKey: 'pat-1/records/rec-1.pdf',
      remoteUrl: 'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/records/rec-1/stream',
      getToken: async (options) => (options?.skipCache ? 'fresh-native-jwt' : 'stale-native-jwt'),
      storage: mockStorage,
    });

    expect(uri).toBe('file:///sandbox/pat-1/records/rec-1.pdf');
    expect(tokensSeen).toEqual(['stale-native-jwt', 'fresh-native-jwt']);

    let tokenCallsOn404 = 0;
    await expect(
      downloadBlobWithAuthRetry({
        blobKey: 'pat-1/records/missing.pdf',
        remoteUrl: 'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/records/missing/stream',
        getToken: async () => {
          tokenCallsOn404 += 1;
          return 'valid-jwt';
        },
        storage: {
          async downloadAndSaveBlob() {
            throw new BlobFetchError('Failed to download blob: HTTP 404', 404);
          },
        },
      })
    ).rejects.toThrow('Failed to download blob: HTTP 404');
    expect(tokenCallsOn404).toBe(1);
  });

  test('FileViewer web & native wait for Clerk isLoaded and load metadata independently from preparePreviewFile', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const webViewer = fs.readFileSync(path.join(appRoot, 'navigation/screens/files/FileViewer.screen.web.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const nativeViewer = fs.readFileSync(path.join(appRoot, 'navigation/screens/files/FileViewer.screen.tsx'), 'utf8').replace(/\r\n/g, '\n');

    for (const source of [webViewer, nativeViewer]) {
      expect(source).toContain('isLoaded');
      expect(source).toContain('hasCachedPreviewBlob');
      expect(source).not.toMatch(/Promise\.all\s*\(\s*\[[^\]]*preparePreviewFile[^\]]*getFileById/s);
      expect(source).not.toMatch(/Promise\.all\s*\(\s*\[[^\]]*getFileById[^\]]*preparePreviewFile/s);
    }
  });

  test('storage modules avoid Metro .native/.web shadowing of blobStorage helpers and export downloadBlobWithAuthRetry cleanly', async () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const storageFiles = [
      'services/storage/index.native.ts',
      'services/storage/index.web.ts',
      'services/storage/blobStorage.native.ts',
      'services/storage/blobStorage.web.ts',
      'services/files/blobStorage.ts',
      'services/files/types.ts',
    ];

    for (const relPath of storageFiles) {
      const content = fs.readFileSync(path.join(appRoot, relPath), 'utf8');
      expect(content).toContain('blobStorageShared');
      expect(content).not.toMatch(/from ['"]\.\/blobStorage['"]/);
      expect(content).not.toMatch(/from ['"]\.\.\/storage\/blobStorage['"]/);
    }

    const webIndex = await import('../services/storage/index.web');
    const sharedMod = await import('../services/storage/blobStorageShared');
    expect(typeof webIndex.downloadBlobWithAuthRetry).toBe('function');
    expect(typeof webIndex.BlobFetchError).toBe('function');
    expect(typeof sharedMod.downloadBlobWithAuthRetry).toBe('function');
    expect(typeof sharedMod.BlobFetchError).toBe('function');
  });

  test('MainBottomTabs, WebNavBar, FilesUpload, and ExternalOpenConsent hide bottom tab bar on modal form routes', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const tabsSrc = fs.readFileSync(path.join(appRoot, 'navigation/navigators/MainBottomTabs.tsx'), 'utf8');
    const webNavBarSrc = fs.readFileSync(path.join(appRoot, 'components/ui/WebNavBar.web.tsx'), 'utf8');
    const uploadSrc = fs.readFileSync(path.join(appRoot, 'navigation/screens/files/FilesUpload.screen.tsx'), 'utf8');
    const consentSrc = fs.readFileSync(path.join(appRoot, 'navigation/screens/files/ExternalOpenConsent.screen.tsx'), 'utf8');

    expect(tabsSrc).toContain('FilesUploadScreen');
    expect(tabsSrc).toContain('ExternalOpenConsentScreen');
    expect(webNavBarSrc).toContain('FilesUploadScreen');
    expect(webNavBarSrc).toContain('ExternalOpenConsentScreen');
    expect(uploadSrc).toContain("tabBarStyle: { display: 'none' }");
    expect(consentSrc).toContain("tabBarStyle: { display: 'none' }");
  });

  test('Issue #376: downloadBlobWithAuthRetry retries once with skipCache when initial getToken() returns null or blank', async () => {
    const tokenCalls: Array<{ skipCache?: boolean } | undefined> = [];
    const tokensUsed: Array<string | null> = [];
    const uri = await downloadBlobWithAuthRetry({
      blobKey: 'pat-1/records/transient.pdf',
      remoteUrl: 'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/records/transient/stream',
      getToken: async (options) => {
        tokenCalls.push(options);
        return options?.skipCache ? 'fresh-after-null-jwt' : null;
      },
      storage: {
        async downloadAndSaveBlob(blobKey: string, _url: string, token: string | null) {
          tokensUsed.push(token);
          return `file:///sandbox/${blobKey}`;
        },
      },
    });

    expect(uri).toBe('file:///sandbox/pat-1/records/transient.pdf');
    expect(tokenCalls).toEqual([undefined, { skipCache: true }]);
    expect(tokensUsed).toEqual(['fresh-after-null-jwt']);

    let doubleNullCalls = 0;
    let downloadCalled = false;
    await expect(
      downloadBlobWithAuthRetry({
        blobKey: 'pat-1/records/still-null.pdf',
        remoteUrl: 'https://patient-api.dev.clinicez.net/api/v1/patients/pat-1/records/still-null/stream',
        getToken: async (options) => {
          doubleNullCalls += 1;
          return options?.skipCache ? '   ' : null;
        },
        storage: {
          async downloadAndSaveBlob(blobKey: string) {
            downloadCalled = true;
            return blobKey;
          },
        },
      })
    ).rejects.toThrow(/expired|sign in/i);
    expect(doubleNullCalls).toBe(2);
    expect(downloadCalled).toBe(false);
  });

  test('Issue #376: preparePreviewFile flushes SQLite snapshot on cache miss and skips flush on cache hit', async () => {
    const { db, sqlite } = createFullSyncTestDb();
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    let urlCounter = 0;
    URL.createObjectURL = (() => `blob:https://my.dev.clinicez.net/flush-ok-${++urlCounter}`) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    try {
      const patientId = 'pat-376-flush';
      const fileId = 'rec-376-flush';
      const now = new Date();
      await db.insert(filesMetadata).values({
        id: fileId,
        patientId,
        documentTypeId: DOCUMENT_TYPE_IDS.labResult,
        name: 'cbc-result.pdf',
        type: 'pdf',
        mimeType: 'application/pdf',
        extension: 'pdf',
        sizeBytes: 256,
        isCached: false,
        syncStatus: 'synced',
        serverId: fileId,
        createdAt: now,
        updatedAt: now,
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        })) as unknown as typeof fetch;

      let flushCount = 0;
      try {
        const prepared = await preparePreviewFile(
          patientId,
          fileId,
          async () => 'jwt-valid',
          {
            db,
            blobStorage: webBlobStorage,
            flushSnapshot: async () => {
              flushCount += 1;
            },
          }
        );
        expect(prepared.uri).toBeTruthy();
        expect(flushCount).toBe(1);

        const row = await db.select().from(filesMetadata).where(eq(filesMetadata.id, fileId));
        expect(row[0]?.isCached).toBe(true);
        expect(row[0]?.localPath).toBe(`${patientId}/records/${fileId}.pdf`);

        const cachedPrepared = await preparePreviewFile(
          patientId,
          fileId,
          async () => 'jwt-valid',
          {
            db,
            blobStorage: webBlobStorage,
            flushSnapshot: async () => {
              flushCount += 1;
            },
          }
        );
        expect(cachedPrepared.uri).toBeTruthy();
        expect(flushCount).toBe(1);
        revokePreviewUri(fileId, prepared.uri);
        revokePreviewUri(fileId, cachedPrepared.uri);
      } finally {
        globalThis.fetch = originalFetch;
        await cleanupPreviewCache(patientId, { blobStorage: webBlobStorage });
      }
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
      sqlite.close();
    }
  });

  test('Issue #376: FileViewerScreenWeb includes isSignedIn in loadPreview deps and offers Sign in CTA on expired session', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const webViewer = fs.readFileSync(path.join(appRoot, 'navigation/screens/files/FileViewer.screen.web.tsx'), 'utf8').replace(/\r\n/g, '\n');

    expect(webViewer).toMatch(/useClerkAuth\(\)[\s\S]*isSignedIn/);
    expect(webViewer).toMatch(/useAuth\(\)/);
    expect(webViewer).toMatch(/loadPreview\s*=\s*useCallback[\s\S]*\[fileId,\s*isLoaded,\s*isSignedIn,\s*patientId\]/);
    expect(webViewer).toContain('isSessionExpired');
    expect(webViewer).toContain('startReauth');
    expect(webViewer).toContain('label="Sign in"');
  });
});
