import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import * as path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import { drizzle } from 'drizzle-orm/sql-js';
import { eq } from 'drizzle-orm';

(globalThis as any).__DEV__ = false;

let activeTestDb: any = null;
let interceptedTestDb: any = null;

const originalDbProxy = new Proxy(
  {},
  {
    get(_target, prop) {
      if (!activeTestDb) throw new Error('activeTestDb has not been initialized');
      return activeTestDb[prop];
    },
  },
);

const interceptedDbProxy = new Proxy(
  {},
  {
    get(_target, prop) {
      if (!interceptedTestDb) throw new Error('interceptedTestDb has not been initialized');
      return interceptedTestDb[prop];
    },
  },
);

const dbIndexMock = () => ({
  originalDb: originalDbProxy,
  db: interceptedDbProxy,
  registerSyncTrigger: () => {},
  flushDatabaseSnapshot: async () => {},
  clearWebDatabaseSnapshot: async () => {},
  ensureDatabaseReady: async () => {},
});

mock.module('expo-notifications', () => ({
  PermissionStatus: { UNDETERMINED: 'undetermined', GRANTED: 'granted', DENIED: 'denied' },
  getPermissionsAsync: async () => ({ status: 'undetermined' }),
  requestPermissionsAsync: async () => ({ status: 'undetermined' }),
  setNotificationHandler: () => {},
}));

let uuidSeq = 1;
mock.module('expo-crypto', () => ({
  getRandomBytes: (n: number) => {
    const bytes = new Uint8Array(n);
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  },
  digestStringAsync: async (_algo: string, s: string) => {
    const h = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(h))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  },
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  randomUUID: () => {
    const hex = (uuidSeq++).toString(16).padStart(12, '0');
    return `30400000-0000-4000-8000-${hex}`;
  },
}));

mock.module('../db/index', dbIndexMock);
mock.module(path.resolve(import.meta.dir, '../db/index.ts'), dbIndexMock);
mock.module('@db/index', dbIndexMock);

const schema = await import('../db/schema/index');
const { patchSqlJsSession } = await import('../db/sqlJsPatch');
const { createDbWithInterceptor } = await import('../db/interceptor');
const { hydrateFullRecord } = await import('../db/hydrate');
const { api } = await import('../services/api/apiClient');
const {
  syncFullProfile,
  flushAndSyncProfile,
  registerCancelDebouncedSync,
} = await import('../services/api/syncService');

const SQL = await initSqlJs();

function createSqlJsProfileDb() {
  const raw = new SQL.Database();

  raw.run(`
    CREATE TABLE sync_queue (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE sync_cursors (
      patient_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      cursor TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (patient_id, entity_type)
    );
    CREATE TABLE patients (
      id TEXT PRIMARY KEY,
      clerk_user_id TEXT UNIQUE,
      first_name TEXT NOT NULL,
      middle_name TEXT,
      last_name TEXT NOT NULL,
      suffix TEXT,
      sex TEXT,
      dob TEXT,
      place_of_birth TEXT,
      civil_status TEXT,
      blood_type TEXT,
      nationality TEXT DEFAULT 'Filipino',
      ethnicity TEXT,
      religion TEXT,
      primary_language TEXT,
      education_level TEXT,
      avatar_url TEXT,
      mobile TEXT,
      alt_phone TEXT,
      email TEXT,
      messenger_handle TEXT,
      consent_to_share_info INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_home_cache (
      patient_id TEXT PRIMARY KEY,
      clinic_ez_id TEXT,
      welcome_visited_steps_json TEXT NOT NULL DEFAULT '[]',
      checked_in_appointments_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE patient_government_ids (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      philhealth_id TEXT,
      philhealth_category TEXT,
      sponsor_pin TEXT,
      sponsor_last_name TEXT,
      sponsor_first_name TEXT,
      sponsor_middle_name TEXT,
      sponsor_suffix TEXT,
      sponsor_dob TEXT,
      sponsor_relationship TEXT,
      sss_number TEXT,
      gsis_number TEXT,
      pagibig_id TEXT,
      tin TEXT,
      senior_citizen_id TEXT,
      is_pwd INTEGER DEFAULT 0,
      pwd_id_number TEXT,
      disability_type TEXT,
      hmo_provider TEXT,
      hmo_policy_number TEXT,
      hmo_plan_type TEXT,
      hmo_coverage_start TEXT,
      hmo_coverage_end TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_social_history (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      tobacco_status TEXT,
      cigs_per_day INTEGER,
      pack_years REAL,
      quit_date TEXT,
      other_tobacco_products TEXT,
      alcohol_use_level TEXT,
      alcohol_type TEXT,
      alcohol_frequency_days_per_week INTEGER,
      alcohol_quantity_per_occasion INTEGER,
      substance_use INTEGER DEFAULT 0,
      substance_name TEXT,
      substance_route TEXT,
      substance_frequency TEXT,
      activity_level TEXT,
      exercise_type TEXT,
      exercise_frequency_days_per_week INTEGER,
      diet_pattern TEXT,
      food_restrictions TEXT,
      sleep_avg_hours REAL,
      sleep_quality TEXT,
      is_sexually_active INTEGER,
      water_intake TEXT,
      caffeine_use TEXT,
      daily_screen_time TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_obstetric_profile (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      age_at_menarche INTEGER,
      cycle_length INTEGER,
      cycle_duration INTEGER,
      regularity TEXT,
      dysmenorrhea_severity TEXT,
      menopausal_status TEXT,
      age_at_menopause INTEGER,
      pads_per_day INTEGER,
      age_at_onset_sexual_activity INTEGER,
      current_contraceptive_method TEXT,
      menstruation_applicable INTEGER DEFAULT 1,
      gravida INTEGER,
      para INTEGER,
      abortion INTEGER,
      living_children INTEGER,
      lmp TEXT,
      delivery_cnt INTEGER,
      delivery_type TEXT,
      full_term_deliveries INTEGER,
      premature_deliveries INTEGER,
      pregnancy_induced_hypertension INTEGER,
      on_family_planning INTEGER,
      pregnancy_applicable INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_dental_vision (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      dentist_name TEXT,
      dentist_clinic TEXT,
      orthodontic_device TEXT,
      eye_doctor_name TEXT,
      corrective_lenses TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_mental_health_profile (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      has_prior_diagnosis INTEGER DEFAULT 0,
      provider_name TEXT,
      provider_specialty TEXT,
      provider_clinic TEXT,
      psychotherapy_status TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
  `);

  for (const tbl of [
    'patient_addresses',
    'emergency_contacts',
    'patient_healthcare_providers',
    'patient_allergies',
    'patient_medications',
    'patient_surgical_history',
    'patient_past_illnesses',
    'patient_chronic_conditions',
    'patient_family_history',
    'patient_immunizations_self',
    'patient_disabilities',
    'patient_travel_history',
    'patient_pregnancies',
    'patient_contraceptive_history',
  ]) {
    raw.run(`
      CREATE TABLE ${tbl} (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL,
        server_id TEXT,
        deleted_at INTEGER
      );
    `);
  }

  const drizzleDb = patchSqlJsSession(drizzle(raw, { schema }));
  activeTestDb = drizzleDb;
  interceptedTestDb = createDbWithInterceptor(drizzleDb);
  return { raw, drizzleDb, interceptedDb: interceptedTestDb };
}

function makeFullRecord(patientId: string, overrides: Record<string, any> = {}) {
  return {
    demographics: {
      id: patientId,
      firstName: 'Maria',
      middleName: null,
      lastName: 'Santos',
      suffix: null,
      sex: 'Female',
      dateOfBirth: '1992-03-14',
      placeOfBirth: 'Manila',
      bloodType: 'OPositive',
      civilStatus: 'Single',
      nationality: 'Filipino',
      ethnicity: null,
      religion: null,
      primaryLanguage: 'Filipino',
      educationLevel: null,
      mobile: '+639171234567',
      altPhone: null,
      email: 'maria@example.com',
      messengerHandle: null,
      avatarUrl: null,
      consentToShareInfo: true,
    },
    governmentIds: [],
    addresses: [],
    emergencyContacts: [],
    healthcareProviders: [],
    allergies: [],
    medications: [],
    surgicalHistories: [],
    pastIllnesses: [],
    chronicConditions: [],
    familyHistories: [],
    immunizationsSelf: [],
    disabilities: [],
    travelHistories: [],
    contraceptiveHistories: [],
    pregnancies: [],
    socialHistory: null,
    occupation: null,
    obstetricProfile: null,
    maleReproductive: null,
    dentalVision: null,
    mentalHealthProfile: null,
    ncdQuestionnaire: null,
    ...overrides,
  };
}

describe('Issue #304: Web sql.js relational query mapping, hydration round-trips & sync coalescing', () => {
  const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
  let rawSql: SqlJsDatabase;
  let drizzleDb: ReturnType<typeof drizzle<typeof schema>>;
  let interceptedDb: ReturnType<typeof drizzle<typeof schema>>;

  beforeEach(() => {
    uuidSeq = 1;
    registerCancelDebouncedSync(null);
    const built = createSqlJsProfileDb();
    rawSql = built.raw;
    drizzleDb = built.drizzleDb;
    interceptedDb = built.interceptedDb;
  });

  afterEach(() => {
    registerCancelDebouncedSync(null);
    activeTestDb = null;
    interceptedTestDb = null;
    rawSql.close();
  });

  test('patchSqlJsSession returns undefined on empty findFirst() and camelCase mapped rows on populated findFirst()/findMany()', async () => {
    // Empty table must return undefined (not throw TypeError on fields.length)
    const emptySh = await drizzleDb.query.patientSocialHistory.findFirst({
      where: eq(schema.patientSocialHistory.patientId, PATIENT_ID),
    });
    expect(emptySh).toBeUndefined();

    const emptyMany = await drizzleDb.query.patientSocialHistory.findMany({
      where: eq(schema.patientSocialHistory.patientId, PATIENT_ID),
    });
    expect(emptyMany).toEqual([]);

    const now = new Date();
    await drizzleDb.insert(schema.patients).values({
      id: PATIENT_ID,
      firstName: 'Maria',
      lastName: 'Santos',
      createdAt: now,
      updatedAt: now,
    });

    await drizzleDb.insert(schema.patientSocialHistory).values({
      id: '22222222-2222-4222-8222-222222222222',
      patientId: PATIENT_ID,
      dietPattern: 'Vegetarian',
      sleepAvgHours: 7,
      waterIntake: '8',
      substanceUse: false,
      caffeineUse: '2 cups coffee/day',
      dailyScreenTime: '6 hours',
      createdAt: now,
      updatedAt: now,
    });

    const loaded = await drizzleDb.query.patientSocialHistory.findFirst({
      where: eq(schema.patientSocialHistory.patientId, PATIENT_ID),
    });

    expect(loaded).toBeDefined();
    expect(loaded?.patientId).toBe(PATIENT_ID);
    expect(loaded?.dietPattern).toBe('Vegetarian');
    expect(loaded?.sleepAvgHours).toBe(7);
    expect(loaded?.waterIntake).toBe('8');
    expect(loaded?.substanceUse).toBe(false);
    expect(loaded?.caffeineUse).toBe('2 cups coffee/day');
    expect(loaded?.dailyScreenTime).toBe('6 hours');
    expect(loaded?.createdAt).toBeInstanceOf(Date);
    expect((loaded as any)?.diet_pattern).toBeUndefined();

    const loadedMany = await drizzleDb.query.patientSocialHistory.findMany({
      where: eq(schema.patientSocialHistory.patientId, PATIENT_ID),
    });
    expect(loadedMany.length).toBe(1);
    expect(loadedMany[0].dietPattern).toBe('Vegetarian');
  });

  test('hydrateFullRecord preserves all Social History, Obstetric Profile, Dental & Vision, and Mental Health fields across fresh sql.js hydration', async () => {
    const nowIso = new Date().toISOString();
    await hydrateFullRecord(
      makeFullRecord(PATIENT_ID, {
        socialHistory: {
          id: 'srv-sh-1',
          clientId: 'cli-sh-1',
          smokingStatus: 'FormerSmoker',
          cigsPerDay: null,
          packYears: null,
          quitDate: '2022-01-01',
          otherTobaccoProducts: null,
          alcoholUse: null,
          alcoholType: 'Wine',
          alcoholFrequencyDaysPerWeek: 1,
          alcoholQuantityPerOccasion: 1,
          usesSubstances: false,
          substanceName: null,
          substanceRoute: null,
          substanceFrequency: null,
          activityLevel: 'ModeratelyActive',
          exerciseType: 'Walking',
          exerciseFrequencyDaysPerWeek: 4,
          dietPattern: 'Vegetarian',
          foodRestrictions: 'Low sodium',
          sleepAvgHours: 7,
          sleepQuality: 'Good',
          isSexuallyActive: null,
          waterIntake: '8',
          occupationalHazards: 'Caffeine: 2 cups coffee/day; Screen time: 6 hours; Alcohol level: Wine',
          updatedAt: nowIso,
        },
        obstetricProfile: {
          id: 'srv-obs-1',
          clientId: 'cli-obs-1',
          gravida: 2,
          para: 2,
          abortusCount: 0,
          livingChildren: 2,
          lastMenstrualPeriod: '2026-10-01',
          menarche: null,
          isPregnant: false,
          menstrualCycleLengthDays: 28,
          hasDysmenorrhea: true,
          notes: 'Age at menarche: 12; Cycle duration: 5; Age at menopause: 51; Dysmenorrhea: Severe',
          updatedAt: nowIso,
        },
        dentalVision: {
          id: 'srv-dv-1',
          clientId: 'cli-dv-1',
          dentistName: 'Dr. Dela Cruz',
          dentistClinic: 'Manila Dental',
          orthodonticDevice: 'Retainer',
          eyeDoctorName: 'Dr. Reyes',
          correctiveLenses: 'Glasses',
          updatedAt: nowIso,
        },
        mentalHealthProfile: {
          id: 'srv-mh-1',
          clientId: 'cli-mh-1',
          hasDiagnosis: true,
          diagnosisName: null,
          isOnMedication: false,
          medicationName: null,
          therapistName: 'Dr. Santos',
          therapyType: 'Psychiatrist',
          sessionFrequency: 'Persistent Anxiety or Panic',
          notes: 'Wellness Center',
          updatedAt: nowIso,
        },
      }) as any,
    );

    const sh = await drizzleDb.query.patientSocialHistory.findFirst({
      where: eq(schema.patientSocialHistory.patientId, PATIENT_ID),
    });
    expect(sh?.tobaccoStatus).toBe('Former');
    expect(sh?.dietPattern).toBe('Vegetarian');
    expect(sh?.sleepAvgHours).toBe(7);
    expect(sh?.waterIntake).toBe('8');
    expect(sh?.caffeineUse).toBe('2 cups coffee/day');
    expect(sh?.dailyScreenTime).toBe('6 hours');
    expect(sh?.alcoholUseLevel).toBe('Wine');

    const obs = await drizzleDb.query.patientObstetricProfile.findFirst({
      where: eq(schema.patientObstetricProfile.patientId, PATIENT_ID),
    });
    expect(obs?.ageAtMenarche).toBe(12);
    expect(obs?.cycleLength).toBe(28);
    expect(obs?.cycleDuration).toBe(5);
    expect(obs?.ageAtMenopause).toBe(51);
    expect(obs?.dysmenorrheaSeverity).toBe('Severe');
    expect(obs?.gravida).toBe(2);
    expect(obs?.para).toBe(2);
    expect(obs?.livingChildren).toBe(2);

    const dv = await drizzleDb.query.patientDentalVision.findFirst({
      where: eq(schema.patientDentalVision.patientId, PATIENT_ID),
    });
    expect(dv?.dentistName).toBe('Dr. Dela Cruz');
    expect(dv?.dentistClinic).toBe('Manila Dental');
    expect(dv?.orthodonticDevice).toBe('Retainer');
    expect(dv?.eyeDoctorName).toBe('Dr. Reyes');
    expect(dv?.correctiveLenses).toBe('Glasses');

    const mh = await drizzleDb.query.patientMentalHealthProfile.findFirst({
      where: eq(schema.patientMentalHealthProfile.patientId, PATIENT_ID),
    });
    expect(mh?.hasPriorDiagnosis).toBe(true);
    expect(mh?.providerName).toBe('Dr. Santos');
    expect(mh?.providerSpecialty).toBe('Psychiatrist');
    expect(mh?.providerClinic).toBe('Wellness Center');
    expect(mh?.psychotherapyStatus).toBe('Persistent Anxiety or Panic');
  });

  test('flushAndSyncProfile coalesces onto an in-flight sync, cancels debounced sync, and pushes newly queued edits before resolving', async () => {
    const now = new Date();
    await drizzleDb.insert(schema.patients).values({
      id: PATIENT_ID,
      firstName: 'Maria',
      lastName: 'Santos',
      createdAt: now,
      updatedAt: now,
    });

    let cancelCalls = 0;
    registerCancelDebouncedSync(() => {
      cancelCalls += 1;
    });

    let releaseFirstPull!: () => void;
    let getCount = 0;
    const pushedBatches: any[][] = [];
    let latestServerSocial: any = null;

    const postSpy = spyOn(api, 'post').mockImplementation(async (_getToken, _url, body: any) => {
      const items = body?.items ?? [];
      pushedBatches.push(items);
      for (const item of items) {
        if (item.entityType === 'patient_social_history' && item.payloadJson) {
          const parsed = JSON.parse(item.payloadJson);
          latestServerSocial = {
            id: '99999999-9999-4999-8999-999999999999',
            clientId: parsed.clientId,
            smokingStatus: parsed.tobaccoStatus ?? null,
            dietPattern: parsed.dietPattern ?? null,
            sleepAvgHours: parsed.sleepAvgHours ?? null,
            waterIntake: parsed.waterIntake ?? null,
            usesSubstances: false,
            updatedAt: new Date().toISOString(),
          };
        }
      }
      return {
        accepted: items.length,
        alreadyProcessed: 0,
        applied: items.length,
        conflicts: 0,
        rejected: 0,
        acknowledgedAt: new Date().toISOString(),
        items: items.map((i: any) => ({
          idempotencyKey: i.idempotencyKey,
          entityType: i.entityType,
          operation: i.operation,
          clientId: i.entityId ?? null,
          serverId: '99999999-9999-4999-8999-999999999999',
          status: 'Applied',
          conflictDetail: null,
        })),
      };
    });

    const getSpy = spyOn(api, 'get').mockImplementation(async (_getToken, url: string) => {
      if (url.includes('/documents/changes')) {
        return {
          cursor: '0',
          hasMore: false,
          labRequests: [],
          prescriptions: [],
          labResults: [],
          medicalCertificates: [],
          grants: [],
          notifications: [],
        };
      }
      getCount += 1;
      if (getCount === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstPull = resolve;
        });
      }
      return makeFullRecord(PATIENT_ID, { socialHistory: latestServerSocial });
    });

    try {
      // 1. Start a background sync that blocks in its pull phase
      const bgSyncPromise = syncFullProfile(PATIENT_ID, async () => 'tok');
      // Let bgSync reach the GET /full-record call
      await new Promise((r) => setTimeout(r, 15));
      expect(getCount).toBe(1);

      // 2. While background sync is in flight, user saves Social History and calls flushAndSyncProfile
      await interceptedDb.insert(schema.patientSocialHistory).values({
        id: '33333333-3333-4333-8333-333333333333',
        patientId: PATIENT_ID,
        dietPattern: 'Vegetarian',
        sleepAvgHours: 7,
        waterIntake: '8',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      let flushResolved = false;
      const flushPromise = flushAndSyncProfile(PATIENT_ID, async () => 'tok').then((res) => {
        flushResolved = true;
        return res;
      });

      // Must NOT resolve prematurely with skipped: true while background sync is in flight
      await new Promise((r) => setTimeout(r, 15));
      expect(flushResolved).toBe(false);
      expect(cancelCalls).toBeGreaterThanOrEqual(2);

      // 3. Release the first pull -> follow-up cycle automatically pushes Social History & pulls updated state
      releaseFirstPull();
      const [bgRes, flushRes] = await Promise.all([bgSyncPromise, flushPromise]);

      expect(bgRes.success).toBe(true);
      expect(flushRes.skipped).toBe(false);
      expect(flushRes.success).toBe(true);
      expect(pushedBatches.length).toBe(1);
      expect(pushedBatches[0][0].entityType).toBe('patient_social_history');

      const row = await drizzleDb.query.patientSocialHistory.findFirst({
        where: eq(schema.patientSocialHistory.patientId, PATIENT_ID),
      });
      expect(row?.dietPattern).toBe('Vegetarian');
      expect(row?.sleepAvgHours).toBe(7);
      expect(row?.waterIntake).toBe('8');
      expect(row?.serverId).toBe('99999999-9999-4999-8999-999999999999');
    } finally {
      postSpy.mockRestore();
      getSpy.mockRestore();
    }
  });
});
