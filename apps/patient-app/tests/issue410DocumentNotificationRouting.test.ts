import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { and, eq, or } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { notifications } from '../db/schema/notifications';
import { inboxLabRequests } from '../db/schema/inboxLabRequests';
import { resolveNotificationNavTarget } from '../services/notifications/notificationRouting';

const APP_ROOT = path.resolve(import.meta.dir, '..');
const readAppFile = (rel: string) =>
  fs.readFileSync(path.join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

function createTestDb() {
  const sqlite = new Database(':memory:');
  sqlite.run(`
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      data TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      read_at INTEGER,
      expires_at INTEGER,
      source_id TEXT,
      deleted_at INTEGER
    );
    CREATE TABLE inbox_lab_requests (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      requisition_id TEXT NOT NULL,
      ordering_tenant_id TEXT NOT NULL,
      ordering_facility_id TEXT NOT NULL,
      ordering_facility_name TEXT,
      accession_number TEXT,
      title TEXT NOT NULL,
      urgency TEXT,
      items_json TEXT NOT NULL DEFAULT '[]',
      stage TEXT NOT NULL,
      quoted_amount REAL,
      currency TEXT,
      payment_required INTEGER NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'None',
      laboratory_name TEXT,
      claim_token TEXT,
      reason TEXT,
      issued_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  return drizzle(sqlite);
}

let activeDb = createTestDb();

mock.module('react-native', () => ({
  Platform: {
    OS: 'web',
    select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default,
  },
  DeviceEventEmitter: {
    emit: () => {},
    addListener: () => ({ remove: () => {} }),
  },
}));

mock.module('expo-notifications', () => ({
  PermissionStatus: { UNDETERMINED: 'undetermined', GRANTED: 'granted', DENIED: 'denied' },
  AndroidImportance: { MAX: 5, HIGH: 4 },
  getPermissionsAsync: async () => ({ status: 'undetermined' }),
  requestPermissionsAsync: async () => ({ status: 'undetermined' }),
  getExpoPushTokenAsync: async () => ({ data: 'mock' }),
  setNotificationChannelAsync: async () => {},
  addNotificationReceivedListener: () => ({ remove: () => {} }),
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  scheduleNotificationAsync: async () => 'mock-id',
}));

mock.module('@db/index', () => ({
  db: new Proxy(
    {},
    {
      get(_target, prop) {
        const value = (activeDb as any)[prop];
        return typeof value === 'function' ? value.bind(activeDb) : value;
      },
    },
  ),
}));

const { upsertRemoteNotifications } = await import(
  '../services/notifications/notificationService'
);

describe('Issue #410 document notification routing and defense-in-depth', () => {
  beforeEach(() => {
    activeDb = createTestDb();
  });

  it('resolveNotificationNavTarget routes all 5 document kinds via { kind, documentId } even when type is lab_result', () => {
    const docId = 'acb7df03-8764-4351-abce-378c823dda07';

    expect(
      resolveNotificationNavTarget(
        { kind: 'labRequest', documentId: docId },
        { type: 'lab_result', category: 'clinic', sourceId: docId },
      ),
    ).toEqual({ screen: 'LabRequestDetailScreen', params: { id: docId } });

    expect(
      resolveNotificationNavTarget({ kind: 'labResult', documentId: docId }),
    ).toEqual({ screen: 'LabResultDetailScreen', params: { id: docId } });

    expect(
      resolveNotificationNavTarget({ kind: 'prescription', documentId: docId }),
    ).toEqual({ screen: 'PrescriptionDetailScreen', params: { id: docId } });

    expect(
      resolveNotificationNavTarget({ kind: 'medicalCertificate', documentId: docId }),
    ).toEqual({ screen: 'MedicalCertificateDetailScreen', params: { id: docId } });

    expect(
      resolveNotificationNavTarget({ kind: 'referralLetter', documentId: docId }),
    ).toEqual({ screen: 'ReferralLetterDetailScreen', params: { id: docId } });
  });

  it('upsertRemoteNotifications refreshes data and sourceId on conflict without resetting deletedAt', async () => {
    const patientId = 'pat-410';
    const deletedAt = new Date('2026-12-08T10:00:00.000Z');
    const oldPayload = JSON.stringify({ kind: 'prescription', documentId: 'old-source-id' });
    const fixedPayload = JSON.stringify({ kind: 'prescription', documentId: 'local-rx-id' });

    await activeDb.insert(notifications).values({
      id: 'notif-1',
      patientId,
      type: 'system',
      category: 'clinic',
      title: 'New prescription',
      body: 'Old body',
      data: oldPayload,
      isRead: false,
      createdAt: new Date('2026-12-09T01:00:00.000Z'),
      readAt: null,
      expiresAt: null,
      sourceId: 'old-source-id',
      deletedAt,
    });

    await upsertRemoteNotifications(patientId, [
      {
        id: 'notif-1',
        type: 'System',
        category: 'Clinic',
        title: 'New prescription',
        body: 'Updated body',
        isRead: false,
        sourceId: 'local-rx-id',
        payload: fixedPayload,
        createdAt: '2026-12-09T01:00:00.000Z',
      },
    ]);

    const [row] = await activeDb
      .select()
      .from(notifications)
      .where(eq(notifications.id, 'notif-1'));

    expect(row.data).toBe(fixedPayload);
    expect(row.sourceId).toBe('local-rx-id');
    expect(row.deletedAt?.getTime()).toBe(deletedAt.getTime());
  });

  it('LabRequestDetail fallback query resolves both local id and legacy requisitionId scoped by patientId', async () => {
    const localId = 'local-slip-id';
    const reqId = 'legacy-req-id';

    await activeDb.insert(inboxLabRequests).values({
      id: localId,
      patientId: 'pat-1',
      requisitionId: reqId,
      orderingTenantId: 'tenant-1',
      orderingFacilityId: 'fac-1',
      title: 'CBC',
      itemsJson: '[]',
      stage: 'Issued',
      paymentRequired: false,
      paymentStatus: 'None',
      issuedAt: new Date('2026-12-09T01:00:00.000Z'),
      updatedAt: new Date('2026-12-09T01:00:00.000Z'),
    });

    const queryFor = (patientId: string, lookupId: string) =>
      activeDb
        .select()
        .from(inboxLabRequests)
        .where(
          and(
            eq(inboxLabRequests.patientId, patientId),
            or(eq(inboxLabRequests.id, lookupId), eq(inboxLabRequests.requisitionId, lookupId)),
          ),
        )
        .limit(1);

    expect((await queryFor('pat-1', localId))[0]?.id).toBe(localId);
    expect((await queryFor('pat-1', reqId))[0]?.id).toBe(localId);
    expect(await queryFor('pat-other', reqId)).toHaveLength(0);
  });

  it('all 5 document detail screens wire useSyncIfMissing and ReferralLetterDetail enforces patientId scoping', () => {
    const screens = [
      'navigation/screens/documents/PrescriptionDetail.screen.tsx',
      'navigation/screens/documents/LabRequestDetail.screen.tsx',
      'navigation/screens/documents/LabResultDetail.screen.tsx',
      'navigation/screens/documents/MedicalCertificateDetail.screen.tsx',
      'navigation/screens/documents/ReferralLetterDetail.screen.tsx',
    ];

    for (const rel of screens) {
      const src = readAppFile(rel);
      expect(src).toContain('useSyncIfMissing');
    }

    const referralSrc = readAppFile('navigation/screens/documents/ReferralLetterDetail.screen.tsx');
    expect(referralSrc).toContain('row.patientId === patientId');

    const labRequestSrc = readAppFile('navigation/screens/documents/LabRequestDetail.screen.tsx');
    expect(labRequestSrc).toContain('inboxLabRequests.requisitionId');
  });
});
