import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';

let activeTestDb: any = null;

const dbProxy = new Proxy(
  {},
  {
    get(_target, prop) {
      if (!activeTestDb) throw new Error('activeTestDb has not been initialized');
      return activeTestDb[prop];
    },
  },
);

const dbIndexMock = () => ({
  originalDb: dbProxy,
  db: dbProxy,
  registerSyncTrigger: () => {},
  flushDatabaseSnapshot: async () => {},
  clearWebDatabaseSnapshot: async () => {},
  ensureDatabaseReady: async () => {},
});

mock.module('../db/index', dbIndexMock);
mock.module(path.resolve(import.meta.dir, '../db/index.ts'), dbIndexMock);
mock.module('@db/index', dbIndexMock);

const { Database } = await import('bun:sqlite');
const { drizzle } = await import('drizzle-orm/bun-sqlite');
const { eq } = await import('drizzle-orm');
const schema = await import('../db/schema/index');
const { createDbWithInterceptor } = await import('../db/interceptor');
const { hydrateFullRecord } = await import('../db/hydrate');
const { resolveSyncHubUrl } = await import('../services/sync/syncHubClient');

function buildFullProfileTestDb() {
  const sqlite = new Database(':memory:');

  sqlite.run(`CREATE TABLE sync_queue (id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, operation TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', error_message TEXT, retry_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);`);
  sqlite.run(`CREATE TABLE patients (id TEXT PRIMARY KEY, clerk_user_id TEXT UNIQUE, first_name TEXT NOT NULL, middle_name TEXT, last_name TEXT NOT NULL, suffix TEXT, sex TEXT, dob TEXT, place_of_birth TEXT, civil_status TEXT, blood_type TEXT, nationality TEXT DEFAULT 'Filipino', ethnicity TEXT, religion TEXT, primary_language TEXT, education_level TEXT, avatar_url TEXT, mobile TEXT, alt_phone TEXT, email TEXT, messenger_handle TEXT, consent_to_share_info INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_home_cache (patient_id TEXT PRIMARY KEY, clinic_ez_id TEXT, welcome_visited_steps_json TEXT NOT NULL DEFAULT '[]', checked_in_appointments_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL);`);
  sqlite.run(`CREATE TABLE patient_government_ids (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL UNIQUE, philhealth_id TEXT, philhealth_category TEXT, sponsor_pin TEXT, sponsor_last_name TEXT, sponsor_first_name TEXT, sponsor_middle_name TEXT, sponsor_suffix TEXT, sponsor_dob TEXT, sponsor_relationship TEXT, sss_number TEXT, gsis_number TEXT, pagibig_id TEXT, tin TEXT, senior_citizen_id TEXT, is_pwd INTEGER DEFAULT 0, pwd_id_number TEXT, disability_type TEXT, hmo_provider TEXT, hmo_policy_number TEXT, hmo_plan_type TEXT, hmo_coverage_start TEXT, hmo_coverage_end TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_addresses (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, type TEXT NOT NULL, house_street TEXT, barangay TEXT, city_municipality TEXT, province TEXT, region TEXT, zip_code TEXT, country TEXT DEFAULT 'Philippines', region_psgc TEXT, province_psgc TEXT, city_municipality_psgc TEXT, barangay_psgc TEXT, region_name TEXT, province_name TEXT, city_municipality_name TEXT, barangay_name TEXT, is_same_as_permanent INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE emergency_contacts (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, relationship TEXT, phone TEXT NOT NULL, alt_phone TEXT, email TEXT, address TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_healthcare_providers (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, provider_type TEXT NOT NULL, name TEXT, specialty TEXT, clinic_hospital TEXT, phone TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_allergies (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, allergen TEXT NOT NULL, reaction_type TEXT, severity TEXT, management TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_medications (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, drug_name TEXT NOT NULL, dosage TEXT, dosage_form TEXT, frequency TEXT, prescribing_physician TEXT, start_date TEXT, indication TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_surgical_history (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, procedure TEXT NOT NULL, surgeon TEXT, facility TEXT, date TEXT, anesthesia_type TEXT, complications TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_past_illnesses (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, diagnosis TEXT NOT NULL, duration TEXT, complications TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_chronic_conditions (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, diagnosis TEXT NOT NULL, control_status TEXT, monitoring_frequency TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_disabilities (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, body_part TEXT, classification TEXT, is_pwd_certified INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_immunizations_self (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, immunization_category TEXT, vaccine_name TEXT NOT NULL, dose_number TEXT, lot_number TEXT, date TEXT, administered_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_social_history (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL UNIQUE, tobacco_status TEXT, cigs_per_day INTEGER, pack_years REAL, quit_date TEXT, other_tobacco_products TEXT, alcohol_use_level TEXT, alcohol_type TEXT, alcohol_frequency_days_per_week INTEGER, alcohol_quantity_per_occasion INTEGER, substance_use INTEGER DEFAULT 0, substance_name TEXT, substance_route TEXT, substance_frequency TEXT, activity_level TEXT, exercise_type TEXT, exercise_frequency_days_per_week INTEGER, diet_pattern TEXT, food_restrictions TEXT, sleep_avg_hours REAL, sleep_quality TEXT, is_sexually_active INTEGER, water_intake TEXT, caffeine_use TEXT, daily_screen_time TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_family_history (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, condition TEXT NOT NULL, affected_relative TEXT, side TEXT, age_of_onset INTEGER, is_deceased INTEGER NOT NULL DEFAULT 0, age_at_death INTEGER, cause_of_death TEXT, notes TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_occupation (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL UNIQUE, occupation TEXT, employer TEXT, industry TEXT, work_environment TEXT, years_in_occupation INTEGER, hazard_exposure TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_travel_history (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, destination TEXT NOT NULL, city_province TEXT, departure_date TEXT, return_date TEXT, purpose TEXT, illness_during_after_travel TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_obstetric_profile (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL UNIQUE, gravida INTEGER, para INTEGER, abortion INTEGER, living_children INTEGER, lmp TEXT, age_at_menarche INTEGER, cycle_length INTEGER, cycle_duration INTEGER, regularity TEXT, dysmenorrhea_severity TEXT, menopausal_status TEXT, age_at_menopause INTEGER, pads_per_day INTEGER, age_at_onset_sexual_activity INTEGER, current_contraceptive_method TEXT, menstruation_applicable INTEGER DEFAULT 1, delivery_cnt INTEGER, delivery_type TEXT, full_term_deliveries INTEGER, premature_deliveries INTEGER, pregnancy_induced_hypertension INTEGER, on_family_planning INTEGER, pregnancy_applicable INTEGER DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_pregnancies (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, year INTEGER, outcome TEXT, gestational_age_weeks INTEGER, delivery_type TEXT, birth_weight_kg REAL, complications TEXT, facility TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_contraceptive_history (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, method TEXT NOT NULL, is_current INTEGER NOT NULL DEFAULT 0, date_started TEXT, reason_for_stopping TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT, deleted_at INTEGER);`);
  sqlite.run(`CREATE TABLE patient_male_reproductive (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL UNIQUE, has_vasectomy INTEGER NOT NULL DEFAULT 0, vasectomy_date TEXT, conditions TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_dental_vision (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL UNIQUE, dentist_name TEXT, dentist_clinic TEXT, orthodontic_device TEXT, eye_doctor_name TEXT, corrective_lenses TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_mental_health_profile (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL UNIQUE, has_prior_diagnosis INTEGER NOT NULL DEFAULT 0, provider_name TEXT, provider_specialty TEXT, provider_clinic TEXT, psychotherapy_status TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, synced_at INTEGER, server_id TEXT);`);
  sqlite.run(`CREATE TABLE patient_vital_telemetry (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, recorded_at TEXT NOT NULL, heart_rate_bpm INTEGER, bp_systolic INTEGER, bp_diastolic INTEGER, fasting_blood_glucose REAL, sleep_duration_minutes INTEGER, deep_sleep_minutes INTEGER, source TEXT, synced_at INTEGER, server_id TEXT);`);

  const rawDb = drizzle(sqlite, { schema });
  activeTestDb = rawDb;
  return { sqlite, rawDb };
}

const PATIENT_ID = '33333333-3333-4333-8333-333333333333';

function baseRecord(overrides: Record<string, any> = {}) {
  return {
    demographics: {
      id: PATIENT_ID,
      firstName: 'Clara',
      middleName: null,
      lastName: 'Santos',
      suffix: null,
      sex: 'Female',
      dateOfBirth: '1993-05-10',
      placeOfBirth: null,
      bloodType: null,
      civilStatus: null,
      nationality: 'Filipino',
      ethnicity: null,
      religion: null,
      primaryLanguage: null,
      educationLevel: null,
      mobile: '09171234567',
      altPhone: null,
      email: 'clara@example.com',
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
    vitalSigns: [],
    ...overrides,
  };
}

describe('Issues #375 and #380: Government ID HMO/PWD sync, cleared server fields, obstetric mapping & SignalR wiring', () => {
  let sqlite: InstanceType<typeof Database>;
  let rawDb: ReturnType<typeof drizzle<typeof schema>>;

  beforeEach(() => {
    const built = buildFullProfileTestDb();
    sqlite = built.sqlite;
    rawDb = built.rawDb;
  });

  afterEach(() => {
    activeTestDb = null;
    sqlite?.close();
  });

  test('interceptor queues HMO provider/planType/coverage dates and PWD disabilityType on write', async () => {
    const interceptedDb = createDbWithInterceptor(rawDb);
    const now = new Date();

    await rawDb.insert(schema.patients).values({
      id: PATIENT_ID,
      firstName: 'Clara',
      lastName: 'Santos',
      createdAt: now,
      updatedAt: now,
    });

    await interceptedDb.insert(schema.patientGovernmentIds).values({
      id: 'gov-1',
      patientId: PATIENT_ID,
      isPwd: true,
      pwdIdNumber: 'PWD-12345',
      disabilityType: 'Visual',
      hmoProvider: 'Maxicare',
      hmoPolicyNumber: 'MX-888',
      hmoPlanType: 'Platinum Plus',
      hmoCoverageStart: '2026-01-15',
      hmoCoverageEnd: '2027-01-14',
      createdAt: now,
      updatedAt: now,
    });

    const queue = await rawDb.select().from(schema.syncQueue);
    expect(queue.length).toBe(2);

    const pwdPayload = JSON.parse(queue.find((q) => JSON.parse(q.payloadJson).idType === 'PWD')!.payloadJson);
    expect(pwdPayload.idNumber).toBe('PWD-12345');
    expect(pwdPayload.disabilityType).toBe('Visual');

    const hmoPayload = JSON.parse(queue.find((q) => JSON.parse(q.payloadJson).idType === 'HMO')!.payloadJson);
    expect(hmoPayload.idNumber).toBe('MX-888');
    expect(hmoPayload.hmoProvider).toBe('Maxicare');
    expect(hmoPayload.hmoPlanType).toBe('Platinum Plus');
    expect(hmoPayload.issuedAt).toBe('2026-01-15');
    expect(hmoPayload.expiresAt).toBe('2027-01-14');
    expect(hmoPayload.hmoCoverageStart).toBe('2026-01-15');
    expect(hmoPayload.hmoCoverageEnd).toBe('2027-01-14');
  });

  test('hydrateFullRecord propagates cleared server fields across contacts, allergies, medications, social history, occupation, and obstetric profile', async () => {
    const now = new Date();
    await rawDb.insert(schema.patients).values({
      id: PATIENT_ID,
      firstName: 'Clara',
      lastName: 'Santos',
      createdAt: now,
      updatedAt: now,
    });

    // Seed stale local data across sections
    await rawDb.insert(schema.emergencyContacts).values({
      id: 'ec-1',
      patientId: PATIENT_ID,
      sortOrder: 1,
      name: 'Juan',
      relationship: 'Spouse',
      phone: '09170001111',
      altPhone: '0288889999',
      email: 'local-only@example.com',
      createdAt: now,
      updatedAt: now,
    });
    await rawDb.insert(schema.patientAllergies).values({
      id: 'al-1',
      patientId: PATIENT_ID,
      allergen: 'Dust',
      reactionType: 'Sneezing',
      severity: 'Mild',
      management: 'Antihistamine',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await rawDb.insert(schema.patientMedications).values({
      id: 'med-1',
      patientId: PATIENT_ID,
      drugName: 'Cetirizine',
      dosage: '10mg',
      dosageForm: 'Tablet',
      frequency: 'OD',
      prescribingPhysician: 'Dr. Reyes',
      startDate: '2026-01-01',
      indication: 'Allergy',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await rawDb.insert(schema.patientSocialHistory).values({
      id: 'sh-1',
      patientId: PATIENT_ID,
      tobaccoStatus: 'Former',
      cigsPerDay: 5,
      alcoholUseLevel: 'Occasional',
      caffeineUse: '2 cups/day',
      createdAt: now,
      updatedAt: now,
    });
    await rawDb.insert(schema.patientOccupation).values({
      id: 'occ-1',
      patientId: PATIENT_ID,
      occupation: 'Engineer',
      employer: 'OldCorp',
      industry: 'Tech',
      createdAt: now,
      updatedAt: now,
    });

    // Hydrate with server-cleared optional fields + full obstetric structured notes + vital signs
    await hydrateFullRecord(
      baseRecord({
        emergencyContacts: [
          { id: 'ec-1', clientId: 'ec-1', fullName: 'Juan', relationship: null, mobile: null, altPhone: null, isPrimary: true, updatedAt: now.toISOString() },
        ],
        allergies: [
          { id: 'al-1', clientId: 'al-1', allergenName: 'Dust', allergyType: 'Environmental', severity: 'Mild', reaction: null, onsetDate: null, notes: null, updatedAt: now.toISOString() },
        ],
        medications: [
          { id: 'med-1', clientId: 'med-1', medicationName: 'Cetirizine', genericName: null, dosage: null, frequency: null, route: null, startDate: null, endDate: null, isCurrentlyTaking: false, prescribedBy: null, purpose: null, notes: null, updatedAt: now.toISOString() },
        ],
        socialHistory: {
          id: 'sh-1',
          clientId: 'sh-1',
          smokingStatus: null,
          cigsPerDay: null,
          packYears: null,
          quitDate: null,
          otherTobaccoProducts: null,
          alcoholUse: null,
          alcoholType: null,
          alcoholFrequencyDaysPerWeek: null,
          alcoholQuantityPerOccasion: null,
          usesSubstances: false,
          substanceName: null,
          substanceRoute: null,
          substanceFrequency: null,
          activityLevel: null,
          exerciseType: null,
          exerciseFrequencyDaysPerWeek: null,
          dietPattern: null,
          foodRestrictions: null,
          sleepAvgHours: null,
          sleepQuality: null,
          isSexuallyActive: null,
          waterIntake: null,
          occupationalHazards: null,
          updatedAt: now.toISOString(),
        },
        occupation: {
          id: 'occ-1',
          clientId: 'occ-1',
          occupation: 'Engineer',
          employer: null,
          industry: null,
          workEnvironment: null,
          yearsInOccupation: null,
          hazardExposure: null,
          updatedAt: now.toISOString(),
        },
        obstetricProfile: {
          id: 'op-1',
          clientId: 'op-1',
          gravida: 2,
          para: 1,
          abortusCount: 0,
          livingChildren: 1,
          lastMenstrualPeriod: null,
          menarche: null,
          isPregnant: false,
          menstrualCycleLengthDays: 28,
          hasDysmenorrhea: true,
          notes: 'Age at menarche: 12; Cycle duration: 5; Regularity: Regular; Dysmenorrhea: Moderate; Menopausal: PreMenopausal; Age at menopause: 0; Pads per day: 3; Sexual activity onset: 20; Contraceptive: Pill; Deliveries: 1; Delivery type: NSD; Full term: 1; Premature: 0; PIH: No; Family planning: Yes; Menstruation applicable: Yes; Pregnancy applicable: Yes',
          updatedAt: now.toISOString(),
        },
        vitalSigns: [
          {
            id: 'vs-1',
            recordedAt: '2026-12-08T01:00:00Z',
            systolicBp: 118,
            diastolicBp: 76,
            heartRateBpm: 72,
            source: 'Clinic',
          },
        ],
      }),
    );

    const [ec] = await rawDb.select().from(schema.emergencyContacts).where(eq(schema.emergencyContacts.id, 'ec-1'));
    expect(ec.relationship).toBeNull();
    expect(ec.phone).toBe('');
    expect(ec.altPhone).toBeNull();
    expect(ec.email).toBe('local-only@example.com'); // local-only preserved

    const [al] = await rawDb.select().from(schema.patientAllergies).where(eq(schema.patientAllergies.id, 'al-1'));
    expect(al.reactionType).toBeNull();
    expect(al.management).toBeNull();

    const [med] = await rawDb.select().from(schema.patientMedications).where(eq(schema.patientMedications.id, 'med-1'));
    expect(med.dosage).toBeNull();
    expect(med.dosageForm).toBeNull();
    expect(med.prescribingPhysician).toBeNull();
    expect(med.isActive).toBe(false);

    const [sh] = await rawDb.select().from(schema.patientSocialHistory).where(eq(schema.patientSocialHistory.patientId, PATIENT_ID));
    expect(sh.tobaccoStatus).toBeNull();
    expect(sh.cigsPerDay).toBeNull();
    expect(sh.alcoholUseLevel).toBeNull();
    expect(sh.caffeineUse).toBeNull();

    const [occ] = await rawDb.select().from(schema.patientOccupation).where(eq(schema.patientOccupation.patientId, PATIENT_ID));
    expect(occ.employer).toBeNull();
    expect(occ.industry).toBeNull();

    const [op] = await rawDb.select().from(schema.patientObstetricProfile).where(eq(schema.patientObstetricProfile.patientId, PATIENT_ID));
    expect(op.ageAtMenarche).toBe(12);
    expect(op.cycleDuration).toBe(5);
    expect(op.regularity).toBe('Regular');
    expect(op.dysmenorrheaSeverity).toBe('Moderate');
    expect(op.menopausalStatus).toBe('PreMenopausal');
    expect(op.padsPerDay).toBe(3);
    expect(op.ageAtOnsetSexualActivity).toBe(20);
    expect(op.currentContraceptiveMethod).toBe('Pill');
    expect(op.deliveryCnt).toBe(1);
    expect(op.deliveryType).toBe('NSD');
    expect(op.fullTermDeliveries).toBe(1);
    expect(op.prematureDeliveries).toBe(0);
    expect(op.pregnancyInducedHypertension).toBe(false);
    expect(op.onFamilyPlanning).toBe(true);

    const vitals = await rawDb.select().from(schema.patientVitalTelemetry).where(eq(schema.patientVitalTelemetry.patientId, PATIENT_ID));
    expect(vitals.length).toBe(1);
    expect(vitals[0].bpSystolic).toBe(118);
    expect(vitals[0].bpDiastolic).toBe(76);
  });

  test('resolveSyncHubUrl strips /api/v1 and wires SyncManager + NotificationContext for realtime sync', () => {
    expect(resolveSyncHubUrl('https://patient-api.dev.clinicez.net/api/v1', 'dev-1')).toBe(
      'https://patient-api.dev.clinicez.net/hubs/sync?deviceId=dev-1',
    );
    expect(resolveSyncHubUrl('https://patient-api.dev.clinicez.net/', null)).toBe(
      'https://patient-api.dev.clinicez.net/hubs/sync',
    );
    expect(resolveSyncHubUrl('', 'dev-1')).toBeNull();

    const readApp = (rel: string) =>
      fs.readFileSync(path.resolve(import.meta.dir, '..', rel), 'utf8').replace(/\r\n/g, '\n');

    const syncManager = readApp('components/SyncManager.tsx');
    expect(syncManager).toContain('createSyncHubConnection');
    expect(syncManager).toContain('pullAndHydrateProfile');

    const notifContext = readApp('contexts/NotificationContext.tsx');
    expect(notifContext).toContain("raw.data?.type === 'sync_ready'");
    expect(notifContext).toContain('pullAndHydrateProfile');

    const profileWeb = readApp('navigation/screens/profile/Profile.screen.web.tsx');
    expect(profileWeb).toContain('inboxLabResults');
    expect(profileWeb).toContain('documents-synced');
  });
});
