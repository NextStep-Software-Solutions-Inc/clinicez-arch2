import { describe, expect, test, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import { drizzle } from 'drizzle-orm/sql-js';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema/index';
import type { AppointmentItem } from '../services/appointments/types';
import type { ClinicAppointmentsResult } from '../services/api/appointmentsApi';

let mockLiveAppointmentsResponse: ClinicAppointmentsResult = { items: [], totalCount: 0 };
let mockRescheduleCalls: Array<{ appointmentId: string; scheduledAt: string; reason: string }> = [];

mock.module('../services/api/appointmentsApi', () => ({
  fetchAppointmentsLive: async () => mockLiveAppointmentsResponse,
  fetchAvailableSlotsLive: async () => ({ date: '2026-12-06', slots: [] }),
  rescheduleAppointmentLive: async (
    _getToken: () => Promise<string | null>,
    _patientId: string,
    appointmentId: string,
    scheduledAt: string,
    reason: string,
  ) => {
    mockRescheduleCalls.push({ appointmentId, scheduledAt, reason });
    return {
      id: appointmentId,
      clinicId: 'clinic-1',
      clinicName: 'Nextstep OPD',
      provider: { id: 'doc-1', name: 'Dr. Lovely Jean Maureal', specialty: 'General Medicine', avatarUrl: null },
      serviceType: 'General Consultation',
      scheduledAt,
      durationMinutes: 30,
      status: 'Pending',
      notes: reason,
      draftId: appointmentId,
    };
  },
  cancelAppointmentLive: async () => ({}),
  checkInAppointmentLive: async () => ({ appointmentId: '', checkedInAt: new Date().toISOString(), status: 'CheckedIn' }),
}));

const {
  parseManilaDraftScheduledAt,
  extractProviderNameFromDraftNotes,
  localBookingToAppointmentItem,
  findMatchedLocalBookingIds,
  mergeWithLocalBookings,
  fetchAppointments,
  getAppointmentDetail,
  rescheduleAppointment,
} = await import('../services/appointments/appointmentsService');

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

function makeAppointment(overrides: Partial<AppointmentItem> = {}): AppointmentItem {
  return {
    id: 'appt-1',
    draftId: null,
    patientId: 'pat-1',
    clinic: {
      id: 'clinic-1',
      name: 'Nextstep OPD',
      address: '123 Health Ave',
      logoUrl: null,
      coverImageUrl: null,
      phoneNumber: null,
    },
    provider: {
      id: 'doc-1',
      name: 'Dr. Lovely Jean Maureal',
      specialty: 'Internal Medicine',
      avatarUrl: null,
      bio: '',
      credentials: [],
      affiliatedClinics: [],
      rating: 0,
    },
    serviceType: 'General Consultation',
    scheduledAt: '2026-12-05T03:00:00.000Z', // 11:00 AM PHT
    durationMinutes: 30,
    status: 'confirmed',
    notes: null,
    attachedDocuments: [],
    cachedAt: '2026-12-04T08:00:00.000Z',
    ...overrides,
  };
}

async function createInMemoryTestDb() {
  const SQL = await initSqlJs();
  const sqlite = new SQL.Database();

  sqlite.run(`
    CREATE TABLE clinics (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT,
      description TEXT,
      logo_url TEXT,
      cover_image_url TEXT,
      is_public INTEGER NOT NULL DEFAULT 1,
      supports_appointments INTEGER NOT NULL DEFAULT 1,
      invite_code TEXT,
      privacy_policy_url TEXT,
      terms_and_conditions_url TEXT,
      specialties_json TEXT NOT NULL DEFAULT '[]',
      required_share_fields_json TEXT NOT NULL DEFAULT '[]',
      active_member_count INTEGER NOT NULL DEFAULT 0,
      joined_at INTEGER NOT NULL,
      synced_at INTEGER
    );
  `);

  sqlite.run(`
    CREATE TABLE appointments (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      clinic_id TEXT NOT NULL,
      clinic_name TEXT NOT NULL,
      clinic_address TEXT,
      clinic_logo_url TEXT,
      clinic_cover_image_url TEXT,
      clinic_phone_number TEXT,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      provider_specialty TEXT,
      provider_avatar_url TEXT,
      provider_bio TEXT,
      provider_credentials_json TEXT NOT NULL DEFAULT '[]',
      provider_affiliated_clinics_json TEXT NOT NULL DEFAULT '[]',
      service_type TEXT,
      scheduled_at TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'pending',
      notes TEXT,
      attached_documents_json TEXT NOT NULL DEFAULT '[]',
      cached_at TEXT NOT NULL,
      raw_json TEXT NOT NULL
    );
  `);

  sqlite.run(`
    CREATE TABLE booking_drafts (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      clinic_id TEXT NOT NULL,
      organization_id TEXT,
      provider_id TEXT,
      provider_name TEXT,
      preferred_date TEXT,
      preferred_time TEXT,
      reason TEXT,
      notes TEXT,
      share_fields_json TEXT NOT NULL DEFAULT '[]',
      share_sections_json TEXT NOT NULL DEFAULT '[]',
      attached_file_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER
    );
  `);

  const db = drizzle(sqlite, { schema });
  await db.insert(schema.clinics).values({
    id: 'clinic-1',
    name: 'Nextstep OPD',
    address: '123 Clinic Way',
    joinedAt: new Date('2026-12-04T00:00:00.000Z'),
  });

  return { sqlite, db };
}

describe('Issue #365: Booking Timezone Alignment & Local-vs-Remote Deduplication', () => {
  test('parseManilaDraftScheduledAt converts Asia/Manila wall-clock slots to exact UTC ISO instants', () => {
    expect(parseManilaDraftScheduledAt('2026-12-05', '10:00')).toBe('2026-12-05T02:00:00.000Z');
    expect(parseManilaDraftScheduledAt('2026-12-05', '11:00')).toBe('2026-12-05T03:00:00.000Z');
    expect(parseManilaDraftScheduledAt('2026-12-05', '11:00 AM')).toBe('2026-12-05T03:00:00.000Z');
    expect(parseManilaDraftScheduledAt('2026-12-05', '2:30 PM')).toBe('2026-12-05T06:30:00.000Z');
    expect(parseManilaDraftScheduledAt('2026-12-05', '07:30')).toBe('2026-12-04T23:30:00.000Z');
    expect(parseManilaDraftScheduledAt('2026-12-05', null)).toBe('2026-12-05T01:00:00.000Z');
  });

  test('localBookingToAppointmentItem preserves selected provider from columns, falls back to Provider note, and uses To be assigned only when absent', () => {
    const baseDraft = {
      id: 'draft-1',
      patientId: 'pat-1',
      clinicId: 'clinic-1',
      organizationId: null,
      providerId: 'doc-1',
      providerName: 'Dr. Lovely Jean Maureal',
      preferredDate: '2026-12-05',
      preferredTime: '11:00',
      reason: 'General Consultation',
      notes: '[[service:id=svc-1;name=General Consultation]]\nProvider: Dr. Lovely Jean Maureal\nMode: In-Person Visit',
      shareFieldsJson: '[]',
      shareSectionsJson: '[]',
      attachedFileIdsJson: '[]',
      status: 'ready' as const,
      createdAt: new Date('2026-12-04T00:00:00.000Z'),
      updatedAt: new Date('2026-12-04T00:00:00.000Z'),
      syncedAt: new Date('2026-12-04T00:00:00.000Z'),
    };

    const withColumn = localBookingToAppointmentItem(baseDraft, undefined);
    expect(withColumn.provider.id).toBe('doc-1');
    expect(withColumn.provider.name).toBe('Dr. Lovely Jean Maureal');
    expect(withColumn.scheduledAt).toBe('2026-12-05T03:00:00.000Z');
    expect(withColumn.draftId).toBe('draft-1');

    // Pre-migration SQLite row with null provider columns recovers selected doctor from notes
    const fromNotesOnly = localBookingToAppointmentItem(
      { ...baseDraft, providerId: null, providerName: null },
      undefined,
    );
    expect(extractProviderNameFromDraftNotes(baseDraft.notes)).toBe('Dr. Lovely Jean Maureal');
    expect(fromNotesOnly.provider.name).toBe('Dr. Lovely Jean Maureal');
    expect(fromNotesOnly.provider.id).toBe('local-pending');

    // Truly unassigned draft falls back to "To be assigned"
    const unassigned = localBookingToAppointmentItem(
      { ...baseDraft, providerId: null, providerName: null, notes: 'Walk-in checkup' },
      undefined,
    );
    expect(unassigned.provider.name).toBe('To be assigned');
  });

  test('mergeWithLocalBookings deduplicates by draftId (including pre-existing +8h stuck drafts) and keeps remote precedence', () => {
    const local1 = makeAppointment({
      id: 'draft-uuid-1',
      draftId: 'draft-uuid-1',
      status: 'pending',
      scheduledAt: '2026-12-05T02:00:00.000Z', // 10:00 AM PHT
      provider: { ...makeAppointment().provider, id: 'local-pending', name: 'To be assigned' },
    });
    const local2 = makeAppointment({
      id: 'draft-uuid-2',
      draftId: 'draft-uuid-2',
      status: 'pending',
      scheduledAt: '2026-12-05T03:00:00.000Z', // 11:00 AM PHT
    });
    const localUnsynced = makeAppointment({
      id: 'draft-uuid-3',
      draftId: 'draft-uuid-3',
      status: 'pending',
      scheduledAt: '2026-12-05T06:00:00.000Z', // 2:00 PM PHT
    });

    const remote1LegacyOffset = makeAppointment({
      id: 'server-appt-1',
      draftId: 'DRAFT-UUID-1', // Case-insensitive match even with old +8h offset
      status: 'confirmed',
      scheduledAt: '2026-12-05T10:00:00.000Z',
    });
    const remote2 = makeAppointment({
      id: 'server-appt-2',
      draftId: 'draft-uuid-2',
      status: 'confirmed',
      scheduledAt: '2026-12-05T03:00:00.000Z',
    });

    const matched = findMatchedLocalBookingIds([local1, local2, localUnsynced], [remote1LegacyOffset, remote2]);
    expect(matched.has('draft-uuid-1')).toBe(true);
    expect(matched.has('draft-uuid-2')).toBe(true);
    expect(matched.has('draft-uuid-3')).toBe(false);

    const merged = mergeWithLocalBookings([local1, local2, localUnsynced], [remote1LegacyOffset, remote2]);
    expect(merged).toHaveLength(3);
    expect(merged.map((m) => m.id)).toContain('server-appt-1');
    expect(merged.map((m) => m.id)).toContain('server-appt-2');
    expect(merged.map((m) => m.id)).toContain('draft-uuid-3');
    expect(merged.some((m) => m.provider.name === 'To be assigned')).toBe(false);
  });

  test('findMatchedLocalBookingIds legacy fallback matches 1-to-1 only when remote lacks draftId and never collapses distinct slots', () => {
    const local10am = makeAppointment({
      id: 'booking-draft-pat-1-clinic-1',
      status: 'pending',
      scheduledAt: '2026-12-05T02:00:00.000Z',
    });
    const local11am = makeAppointment({
      id: 'booking-draft-pat-1-clinic-1-second',
      status: 'pending',
      scheduledAt: '2026-12-05T03:00:00.000Z',
    });
    const remoteLegacy10am = makeAppointment({
      id: 'server-legacy-1',
      draftId: null,
      status: 'confirmed',
      scheduledAt: '2026-12-05T02:00:00.000Z',
    });

    const matched = findMatchedLocalBookingIds([local10am, local11am], [remoteLegacy10am]);
    expect(matched.has(local10am.id)).toBe(true);
    expect(matched.has(local11am.id)).toBe(false);
  });

  test('fetchAppointments prunes matched SQLite booking_drafts rows, keeps unsynced/draft rows, and getAppointmentDetail resolves pruned draftId', async () => {
    const { db } = await createInMemoryTestDb();
    const now = new Date('2026-12-04T02:00:00.000Z');

    await db.insert(schema.bookingDrafts).values([
      {
        id: 'draft-synced-1',
        patientId: 'pat-1',
        clinicId: 'clinic-1',
        providerId: 'doc-1',
        providerName: 'Dr. Lovely Jean Maureal',
        preferredDate: '2026-12-05',
        preferredTime: '10:00',
        reason: 'General Consultation',
        notes: 'Provider: Dr. Lovely Jean Maureal',
        status: 'ready',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'draft-synced-2',
        patientId: 'pat-1',
        clinicId: 'clinic-1',
        providerId: 'doc-1',
        providerName: 'Dr. Lovely Jean Maureal',
        preferredDate: '2026-12-05',
        preferredTime: '11:00',
        reason: 'Follow-up',
        notes: 'Provider: Dr. Lovely Jean Maureal',
        status: 'ready',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'draft-still-pending',
        patientId: 'pat-1',
        clinicId: 'clinic-1',
        providerId: 'doc-1',
        providerName: 'Dr. Lovely Jean Maureal',
        preferredDate: '2026-12-06',
        preferredTime: '14:00',
        reason: 'Checkup',
        notes: 'Provider: Dr. Lovely Jean Maureal',
        status: 'ready',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'draft-unfinished',
        patientId: 'pat-1',
        clinicId: 'clinic-1',
        preferredDate: '2026-12-07',
        preferredTime: null,
        reason: 'Incomplete draft',
        status: 'draft',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    mockLiveAppointmentsResponse = {
      totalCount: 2,
      items: [
        {
          id: 'srv-appt-1',
          draftId: 'draft-synced-1',
          clinicId: 'clinic-1',
          clinicName: 'Nextstep OPD',
          provider: { id: 'doc-1', name: 'Dr. Lovely Jean Maureal', specialty: 'Internal Medicine', avatarUrl: null },
          serviceType: 'General Consultation',
          scheduledAt: '2026-12-05T02:00:00.000Z',
          durationMinutes: 30,
          status: 'Confirmed',
          notes: null,
        },
        {
          id: 'srv-appt-2',
          draftId: 'draft-synced-2',
          clinicId: 'clinic-1',
          clinicName: 'Nextstep OPD',
          provider: { id: 'doc-1', name: 'Dr. Lovely Jean Maureal', specialty: 'Internal Medicine', avatarUrl: null },
          serviceType: 'Follow-up',
          scheduledAt: '2026-12-05T03:00:00.000Z',
          durationMinutes: 30,
          status: 'Confirmed',
          notes: null,
        },
      ],
    };

    const result = await fetchAppointments('pat-1', db as any, async () => 'token');

    // 2 confirmed remote + 1 genuinely unsynced pending = 3 (zero duplicates!)
    expect(result.isFromCache).toBe(false);
    expect(result.items).toHaveLength(3);
    expect(result.items.filter((i) => i.status === 'confirmed')).toHaveLength(2);
    const pendingItem = result.items.find((i) => i.status === 'pending');
    expect(pendingItem?.id).toBe('draft-still-pending');
    expect(pendingItem?.provider.name).toBe('Dr. Lovely Jean Maureal');

    // Synced ready drafts are pruned from SQLite; unsynced ready & unfinished drafts remain
    const remainingDraftRows = await db
      .select()
      .from(schema.bookingDrafts)
      .where(eq(schema.bookingDrafts.patientId, 'pat-1'));
    expect(remainingDraftRows.map((r) => r.id).sort()).toEqual([
      'draft-still-pending',
      'draft-unfinished',
    ]);

    // Deep-link / card lookup using the pruned draftId resolves to the synced server appointment
    const resolvedByDraftId = await getAppointmentDetail('draft-synced-1', db as any);
    expect(resolvedByDraftId?.id).toBe('srv-appt-1');
    expect(resolvedByDraftId?.status).toBe('confirmed');
  });

  test('rescheduleAppointment persists Asia/Manila wall-clock date/time into local bookingDrafts instead of UTC slice', async () => {
    const { db } = await createInMemoryTestDb();
    mockRescheduleCalls = [];
    const now = new Date('2026-12-04T02:00:00.000Z');

    await db.insert(schema.bookingDrafts).values({
      id: 'draft-resched-1',
      patientId: 'pat-1',
      clinicId: 'clinic-1',
      providerId: 'doc-1',
      providerName: 'Dr. Lovely Jean Maureal',
      preferredDate: '2026-12-05',
      preferredTime: '10:00',
      reason: 'General Consultation',
      notes: 'Provider: Dr. Lovely Jean Maureal',
      status: 'ready',
      createdAt: now,
      updatedAt: now,
    });

    // 07:30 AM PHT on 2026-12-06 == 2026-12-05T23:30:00.000Z (UTC day differs from Manila day!)
    const updated = await rescheduleAppointment(
      'draft-resched-1',
      '2026-12-05T23:30:00.000Z',
      'Prefer early morning',
      db as any,
      async () => 'token',
      'pat-1',
    );

    expect(updated).not.toBeNull();
    expect(mockRescheduleCalls).toHaveLength(1);

    const rows = await db
      .select()
      .from(schema.bookingDrafts)
      .where(eq(schema.bookingDrafts.id, 'draft-resched-1'));
    expect(rows).toHaveLength(1);
    expect(rows[0].preferredDate).toBe('2026-12-06');
    expect(rows[0].preferredTime).toBe('07:30');
  });

  test('BookingDraft web/native screens delegate to useBookingFlow which passes providerId and providerName to saveBookingDraft', () => {
    const flowSrc = readAppFile('components/booking/useBookingFlow.ts');
    const saveSection = flowSrc.slice(flowSrc.indexOf('saveBookingDraft('));
    expect(saveSection.includes('providerId: isClinicAssigned ? undefined : selectedDoctor!.id')).toBe(true);
    expect(saveSection.includes('providerName: isClinicAssigned ? undefined : selectedDoctor!.name')).toBe(true);

    for (const file of [
      'navigation/screens/BookingDraft.screen.tsx',
      'navigation/screens/BookingDraft.screen.web.tsx',
    ]) {
      const src = readAppFile(file);
      expect(src.includes('useBookingFlow(')).toBe(true);
    }

    const migrationsJs = readAppFile('drizzle/migrations.js');
    expect(migrationsJs.includes("0019_booking_draft_provider.sql")).toBe(true);
    const webDb = readAppFile('db/index.web.ts');
    expect(webDb.includes("booking_drafts:")).toBe(true);
    expect(webDb.includes("'provider_name'")).toBe(true);
  });
});
