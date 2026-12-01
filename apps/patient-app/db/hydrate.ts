/**
 * db/hydrate.ts
 *
 * Server-to-local hydration helpers.
 *
 * These functions write data that originates from the backend directly into
 * local SQLite using `originalDb` — the raw Drizzle instance that bypasses the
 * write-interceptor proxy.  This avoids creating sync-queue entries for rows
 * that were just fetched from the server and would otherwise be immediately
 * "pending" for re-upload.
 */

import { originalDb, flushDatabaseSnapshot, ensureDatabaseReady } from './index';
import { and, eq, ne, notInArray, or } from 'drizzle-orm';
import {
  patients,
  patientHomeCache,
  patientGovernmentIds,
  patientAddresses,
  emergencyContacts,
  patientHealthcareProviders,
  patientAllergies,
  patientMedications,
  patientSurgicalHistory,
  patientPastIllnesses,
  patientChronicConditions,
  patientDisabilities,
  patientImmunizationsSelf,
  patientSocialHistory,
  patientFamilyHistory,
  patientOccupation,
  patientTravelHistory,
  patientObstetricProfile,
  patientPregnancies,
  patientContraceptiveHistory,
  patientMaleReproductive,
  patientDentalVision,
  patientMentalHealthProfile,
  patientNcdQuestionnaire,
  syncQueue,
} from './schema/index';
import {
  fromBackendBloodType,
  type PatientFullRecord,
  type PatientSummary,
  type PatientNcdQuestionnaireDto,
} from '../services/api/patientApi';
import { normalizeAddressType } from '../utils/addressValidation';

// ── helpers ───────────────────────────────────────────────────────────────────

function toDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function parseStructuredNoteToken(notes: string | null | undefined, prefix: string): string | null {
  if (!notes) return null;
  const segments = notes.split(';');
  const lowerPrefix = prefix.toLowerCase();
  for (const segment of segments) {
    const trimmed = segment.trim();
    if (trimmed.toLowerCase().startsWith(lowerPrefix)) {
      const value = trimmed.slice(prefix.length).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

function parseStructuredNoteInt(notes: string | null | undefined, prefix: string): number | null {
  const raw = parseStructuredNoteToken(notes, prefix);
  if (!raw) return null;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function now(): Date {
  return new Date();
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Upserts just the demographics/contact row for a patient.
 * Called immediately after login to populate the patients table from the
 * `PatientSummary` returned by `getPatientByClerkId()`.
 */
export async function upsertPatientSummary(
  summary: PatientSummary,
  clerkUserId?: string | null,
): Promise<void> {
  await ensureDatabaseReady();
  const ts = now();

  let effectiveClerkId = clerkUserId;
  if (!effectiveClerkId) {
    try {
      const existing = await originalDb.query.patients.findFirst({
        where: eq(patients.id, summary.id),
      });
      if (existing?.clerkUserId) {
        effectiveClerkId = existing.clerkUserId;
      }
    } catch {
      // Ignore query failure if table is empty or being initialized
    }
  }

  if (effectiveClerkId) {
    // Delete any stale/duplicate row for this clerk user that has a different id
    await originalDb
      .delete(patients)
      .where(and(eq(patients.clerkUserId, effectiveClerkId), ne(patients.id, summary.id)));
  }

  const row: typeof patients.$inferInsert = {
    id: summary.id,
    ...(effectiveClerkId ? { clerkUserId: effectiveClerkId } : {}),
    firstName: summary.firstName,
    middleName: summary.middleName ?? null,
    lastName: summary.lastName,
    suffix: summary.suffix ?? null,
    sex: (summary.sex as any) ?? null,
    dob: summary.dateOfBirth ?? null,
    placeOfBirth: summary.placeOfBirth ?? null,
    bloodType: (fromBackendBloodType(summary.bloodType) as any) ?? null,
    civilStatus: (summary.civilStatus as any) ?? null,
    nationality: summary.nationality ?? null,
    ethnicity: summary.ethnicity ?? null,
    religion: summary.religion ?? null,
    primaryLanguage: summary.primaryLanguage ?? null,
    educationLevel: (summary.educationLevel as any) ?? null,
    avatarUrl: summary.avatarUrl ?? null,
    mobile: summary.mobile ?? null,
    altPhone: summary.altPhone ?? null,
    email: summary.email ?? null,
    messengerHandle: summary.messengerHandle ?? null,
    consentToShareInfo: summary.consentToShareInfo ?? false,
    createdAt: ts,
    updatedAt: ts,
    syncedAt: ts,
  };

  await originalDb
    .insert(patients)
    .values(row)
    .onConflictDoUpdate({ target: patients.id, set: row });

  if (summary.clinicEzId !== undefined || summary.welcomeVisitedStepsJson !== undefined) {
    try {
      await originalDb
        .insert(patientHomeCache)
        .values({
          patientId: summary.id,
          clinicEzId: summary.clinicEzId ?? null,
          welcomeVisitedStepsJson: summary.welcomeVisitedStepsJson ?? '[]',
          checkedInAppointmentsJson: '{}',
          updatedAt: ts,
        })
        .onConflictDoUpdate({
          target: patientHomeCache.patientId,
          set: {
            ...(summary.clinicEzId !== undefined ? { clinicEzId: summary.clinicEzId } : {}),
            ...(summary.welcomeVisitedStepsJson !== undefined
              ? { welcomeVisitedStepsJson: summary.welcomeVisitedStepsJson ?? '[]' }
              : {}),
            updatedAt: ts,
          },
        });
    } catch {
      // Optional cache table may not exist in older unit-test in-memory fixtures
    }
  }
  // Web: hydration bypasses the sync interceptor; make sure it is written to IndexedDB now.
  await flushDatabaseSnapshot();
}

/**
 * Generic reconciler for list entities (addresses, emergency contacts, allergies, etc.).
 *
 * Prevents duplicates when client-created items receive a new server GUID on the backend:
 * 1. Checks if a local pending edit/addition exists in syncQueue (if so, leaves it intact).
 * 2. If the server item has a clientId that differs from id, deletes the local draft row with id=clientId.
 * 3. Inserts or updates the canonical server row (with serverId=item.id).
 * 4. Removes any stale local rows for this patient that are not on the server and not pending in syncQueue.
 */
export async function reconcileListEntity<TItem extends { id: string; clientId?: string | null }>(
  table: any,
  patientId: string,
  serverItems: TItem[] | undefined | null,
  pendingEntityIds: Set<string>,
  mapRow: (item: TItem, index: number, existing?: any) => any,
  dbOverride?: any,
): Promise<void> {
  const targetDb = dbOverride || originalDb;
  const items = serverItems || [];
  const serverIds = new Set<string>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    serverIds.add(item.id);

    // If local offline write is pending for this item (by id or clientId), keep local version
    if (pendingEntityIds.has(item.id) || (item.clientId && pendingEntityIds.has(item.clientId))) {
      continue;
    }

    // Query existing local row so we preserve local-only columns
    let existingRow: any = null;
    try {
      const whereConds = [eq(table.id, item.id)];
      if (item.clientId) whereConds.push(eq(table.id, item.clientId));
      if (table.serverId) whereConds.push(eq(table.serverId, item.id));
      const candidates = await targetDb
        .select()
        .from(table)
        .where(whereConds.length > 1 ? or(...whereConds) : whereConds[0])
        .limit(1);
      if (candidates && candidates.length > 0) {
        existingRow = candidates[0];
      }
    } catch {
      // Ignore query errors
    }

    // If there is an existing local row that had the client-generated ID, remove it so it's not orphaned
    if (item.clientId && item.clientId !== '00000000-0000-0000-0000-000000000000' && item.clientId !== item.id) {
      await targetDb.delete(table).where(eq(table.id, item.clientId));
    }

    const row = {
      ...mapRow(item, i, existingRow),
      serverId: item.id,
    };
    await targetDb
      .insert(table)
      .values(row)
      .onConflictDoUpdate({ target: table.id, set: row });
  }

  // Remove stale local rows that are no longer on the server and are not pending in the sync queue
  const localRows = await targetDb
    .select({ id: table.id, serverId: table.serverId })
    .from(table)
    .where(eq(table.patientId, patientId));

  for (const local of localRows) {
    const isServerKnown = serverIds.has(local.id) || (local.serverId && serverIds.has(local.serverId));
    const isPending = pendingEntityIds.has(local.id) || (local.serverId && pendingEntityIds.has(local.serverId));
    if (!isServerKnown && !isPending) {
      await targetDb.delete(table).where(eq(table.id, local.id));
    }
  }
}

const INACTIVE_SYNC_STATUSES = ['synced', 'rejected', 'dead'] as const;
const INACTIVE_SYNC_STATUS_SET = new Set<string>(INACTIVE_SYNC_STATUSES);

export interface SyncQueueScopeRow {
  entityId?: string | null;
  entityType?: string | null;
  status?: string | null;
  payloadJson?: string | null;
}

/**
 * Computes active sync protection sets from `sync_queue` rows:
 * - Ignores terminal/inactive rows (`synced`, `rejected`, `dead`).
 * - Populates `pendingEntityIds` only with record-level IDs (`entityId`, `payload.id`,
 *   `payload.clientId`), never child records' `payload.patientId`.
 * - Tracks active `entityType`s belonging to `patientId` in `pendingEntityTypesForPatient`
 *   so demographics and singleton protection are scoped strictly to matching mutations.
 */
export function computePendingSyncScope(
  rows: SyncQueueScopeRow[],
  patientId: string,
): {
  pendingEntityIds: Set<string>;
  pendingEntityTypesForPatient: Set<string>;
} {
  const pendingEntityIds = new Set<string>();
  const pendingEntityTypesForPatient = new Set<string>();

  for (const q of rows) {
    if (q.status && INACTIVE_SYNC_STATUS_SET.has(q.status)) {
      continue;
    }
    if (q.entityId) {
      pendingEntityIds.add(q.entityId);
    }

    let payload: Record<string, any> | null = null;
    if (q.payloadJson) {
      try {
        payload = JSON.parse(q.payloadJson);
      } catch {
        payload = null;
      }
    }

    if (payload) {
      if (typeof payload.id === 'string' && payload.id) {
        pendingEntityIds.add(payload.id);
      }
      if (typeof payload.clientId === 'string' && payload.clientId) {
        pendingEntityIds.add(payload.clientId);
      }
    }

    if (q.entityType) {
      const matchesPatient =
        q.entityId === patientId ||
        payload?.patientId === patientId ||
        payload?.id === patientId ||
        payload?.clientId === patientId ||
        !payload?.patientId;
      if (matchesPatient) {
        pendingEntityTypesForPatient.add(q.entityType);
      }
    }
  }

  return { pendingEntityIds, pendingEntityTypesForPatient };
}

/**
 * Hydrates all 22 ISyncable entity categories from a full-record API response
 * into local SQLite. Existing rows are reconciled; pending offline writes
 * in the sync queue are preserved.
 */
export async function hydrateFullRecord(record: PatientFullRecord): Promise<void> {
  await ensureDatabaseReady();
  const ts = now();
  const patientId = record.demographics.id;

  const pendingQueue = await originalDb
    .select({
      entityId: syncQueue.entityId,
      entityType: syncQueue.entityType,
      status: syncQueue.status,
      payloadJson: syncQueue.payloadJson,
    })
    .from(syncQueue)
    .where(notInArray(syncQueue.status, [...INACTIVE_SYNC_STATUSES]));
  const { pendingEntityIds, pendingEntityTypesForPatient } = computePendingSyncScope(
    pendingQueue,
    patientId,
  );

  // 1. demographics
  if (!pendingEntityTypesForPatient.has('patient')) {
    await upsertPatientSummary(record.demographics);
  }

  // 2. government IDs: map the list of typed ID items into the singleton row
  if (!pendingEntityTypesForPatient.has('patient_government_ids')) {
    const govIds = record.governmentIds || [];
    const existingRows = await originalDb
      .select()
      .from(patientGovernmentIds)
      .where(eq(patientGovernmentIds.patientId, patientId))
      .limit(1);
    const existingGov = existingRows[0];

    if (govIds.length > 0 || existingGov) {
      const findItem = (type: string) => {
        const matching = govIds.filter((g) => g.idType?.toLowerCase() === type.toLowerCase());
        return matching.length > 0 ? matching[matching.length - 1] : undefined;
      };

      const pickNonEmpty = <T extends string>(
        serverVal: T | null | undefined,
        localVal: T | null | undefined,
      ): T | null => {
        if (typeof serverVal === 'string' && serverVal.trim().length > 0) return serverVal.trim() as T;
        if (typeof localVal === 'string' && localVal.trim().length > 0) return localVal;
        return null;
      };

      const philhealth = findItem('philhealth');
      const sss = findItem('sss');
      const gsis = findItem('gsis');
      const pagibig = findItem('pagibig');
      const tin = findItem('tin');
      const senior = findItem('seniorcitizen');
      const pwd = findItem('pwd');
      const hmo = findItem('hmo');

      const idMap: Record<string, { id: string; clientId: string }> = {};
      if (existingGov?.serverId && existingGov.serverId.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(existingGov.serverId);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            Object.assign(idMap, parsed);
          }
        } catch {
          // Ignore legacy non-JSON serverId markers
        }
      }
      for (const g of govIds) {
        if (g.idType) {
          idMap[g.idType] = { id: g.id, clientId: g.clientId };
          idMap[g.idType.toLowerCase()] = { id: g.id, clientId: g.clientId };
        }
      }

      const pwdIdNumber = pickNonEmpty(pwd?.idNumber, existingGov?.pwdIdNumber);

      const govRow: typeof patientGovernmentIds.$inferInsert = {
        id: existingGov?.id || patientId,
        patientId,
        philhealthId: pickNonEmpty(philhealth?.idNumber, existingGov?.philhealthId),
        philhealthCategory: pickNonEmpty(
          philhealth?.philhealthCategory as 'MM' | 'DD' | null | undefined,
          existingGov?.philhealthCategory,
        ),
        sponsorPin: pickNonEmpty(philhealth?.sponsorPin, existingGov?.sponsorPin),
        sponsorLastName: pickNonEmpty(philhealth?.sponsorLastName, existingGov?.sponsorLastName),
        sponsorFirstName: pickNonEmpty(philhealth?.sponsorFirstName, existingGov?.sponsorFirstName),
        sponsorMiddleName: pickNonEmpty(philhealth?.sponsorMiddleName, existingGov?.sponsorMiddleName),
        sponsorSuffix: pickNonEmpty(philhealth?.sponsorSuffix, existingGov?.sponsorSuffix),
        sponsorDob: pickNonEmpty(philhealth?.sponsorDob, existingGov?.sponsorDob),
        sponsorRelationship: pickNonEmpty(
          philhealth?.sponsorRelationship as 'S' | 'C' | 'P' | 'D' | null | undefined,
          existingGov?.sponsorRelationship,
        ),
        sssNumber: pickNonEmpty(sss?.idNumber, existingGov?.sssNumber),
        gsisNumber: pickNonEmpty(gsis?.idNumber, existingGov?.gsisNumber),
        pagibigId: pickNonEmpty(pagibig?.idNumber, existingGov?.pagibigId),
        tin: pickNonEmpty(tin?.idNumber, existingGov?.tin),
        seniorCitizenId: pickNonEmpty(senior?.idNumber, existingGov?.seniorCitizenId),
        isPwd: Boolean(pwdIdNumber) || (existingGov?.isPwd ?? false),
        pwdIdNumber,
        disabilityType: existingGov?.disabilityType ?? null,
        hmoProvider: existingGov?.hmoProvider ?? null,
        hmoPolicyNumber: pickNonEmpty(hmo?.idNumber, existingGov?.hmoPolicyNumber),
        hmoPlanType: existingGov?.hmoPlanType ?? null,
        hmoCoverageStart: existingGov?.hmoCoverageStart ?? null,
        hmoCoverageEnd: existingGov?.hmoCoverageEnd ?? null,
        createdAt: existingGov?.createdAt ?? ts,
        updatedAt: ts,
        syncedAt: ts,
        serverId: JSON.stringify(idMap),
      };

      await originalDb
        .insert(patientGovernmentIds)
        .values(govRow)
        .onConflictDoUpdate({ target: patientGovernmentIds.patientId, set: govRow });
    }
  }

  // 3. addresses
  await reconcileListEntity(
    patientAddresses,
    patientId,
    record.addresses,
    pendingEntityIds,
    (addr) => ({
      id: addr.id,
      patientId,
      type: normalizeAddressType(addr.type, addr.isPrimary),
      houseStreet: addr.houseStreet ?? addr.street ?? null,
      barangay: addr.barangay ?? null,
      cityMunicipality: addr.cityMunicipality ?? addr.city ?? null,
      province: addr.province ?? null,
      region: addr.region ?? null,
      zipCode: addr.zipCode ?? addr.postalCode ?? null,
      country: addr.country ?? 'Philippines',
      regionPsgc: addr.regionPsgc ?? null,
      provincePsgc: addr.provincePsgc ?? null,
      cityMunicipalityPsgc: addr.cityMunicipalityPsgc ?? null,
      barangayPsgc: addr.barangayPsgc ?? null,
      regionName: addr.regionName ?? addr.region ?? null,
      provinceName: addr.provinceName ?? addr.province ?? null,
      cityMunicipalityName: addr.cityMunicipalityName ?? addr.cityMunicipality ?? addr.city ?? null,
      barangayName: addr.barangayName ?? addr.barangay ?? null,
      isSameAsPermanent: Boolean(addr.isSameAsPermanent),
      createdAt: ts,
      updatedAt: toDate(addr.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 4. emergency contacts
  await reconcileListEntity(
    emergencyContacts,
    patientId,
    record.emergencyContacts,
    pendingEntityIds,
    (ec, i, existing) => ({
      id: ec.id,
      patientId,
      sortOrder: ec.isPrimary ? 1 : i + 2,
      name: ec.fullName,
      relationship: ec.relationship ?? existing?.relationship ?? null,
      phone: ec.mobile ?? existing?.phone ?? '',
      altPhone: ec.altPhone ?? existing?.altPhone ?? null,
      email: existing?.email ?? null,
      address: existing?.address ?? null,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: toDate(ec.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 5. healthcare providers
  const providerTypeMap: Record<string, string> = {
    PrimaryCare: 'primary_care',
    Specialist: 'specialist_1',
    primary_care: 'primary_care',
    specialist_1: 'specialist_1',
    specialist_2: 'specialist_2',
  };
  await reconcileListEntity(
    patientHealthcareProviders,
    patientId,
    record.healthcareProviders,
    pendingEntityIds,
    (hp, i, existing) => {
      const typeKey = i === 0 ? 'primary_care' : i === 1 ? 'specialist_1' : 'specialist_2';
      return {
        id: hp.id,
        patientId,
        providerType: (providerTypeMap[hp.providerType] ?? typeKey) as 'primary_care' | 'specialist_1' | 'specialist_2',
        name: hp.name ?? existing?.name ?? null,
        specialty: hp.specialty ?? existing?.specialty ?? null,
        clinicHospital: hp.clinicHospital ?? existing?.clinicHospital ?? null,
        phone: hp.phone ?? existing?.phone ?? null,
        createdAt: existing?.createdAt ?? ts,
        updatedAt: toDate(hp.updatedAt) ?? ts,
        syncedAt: ts,
        deletedAt: null,
      };
    },
  );

  // 6. allergies
  await reconcileListEntity(
    patientAllergies,
    patientId,
    record.allergies,
    pendingEntityIds,
    (al, _i, existing) => ({
      id: al.id,
      patientId,
      allergen: al.allergenName ?? (al as any).allergen ?? existing?.allergen,
      reactionType: al.reaction ?? (al as any).reactionType ?? existing?.reactionType ?? null,
      severity: (al.severity as any) ?? existing?.severity ?? null,
      management: al.notes ?? (al as any).management ?? existing?.management ?? null,
      isActive: existing?.isActive ?? true,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: toDate(al.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 7. medications  (local: drugName, dosage, dosageForm, frequency, prescribingPhysician, startDate, indication, isActive)
  await reconcileListEntity(
    patientMedications,
    patientId,
    record.medications,
    pendingEntityIds,
    (med, _i, existing) => ({
      id: med.id,
      patientId,
      drugName: med.medicationName ?? (med as any).drugName ?? existing?.drugName,
      dosage: med.dosage ?? existing?.dosage ?? null,
      dosageForm: existing?.dosageForm ?? (med as any).route ?? null,
      frequency: med.frequency ?? existing?.frequency ?? null,
      prescribingPhysician: med.prescribedBy ?? existing?.prescribingPhysician ?? null,
      startDate: med.startDate ?? existing?.startDate ?? null,
      indication: med.purpose ?? existing?.indication ?? null,
      isActive: med.isCurrentlyTaking ?? existing?.isActive ?? true,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: toDate(med.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 8. surgical history  (local: procedure, surgeon, facility, date, anesthesiaType, complications)
  await reconcileListEntity(
    patientSurgicalHistory,
    patientId,
    record.surgicalHistories,
    pendingEntityIds,
    (sh) => ({
      id: sh.id,
      patientId,
      procedure: sh.procedureName,
      surgeon: sh.surgeonName ?? null,
      facility: sh.hospital ?? null,
      date: sh.surgeryDate ?? null,
      anesthesiaType: sh.anesthesiaType ?? null,
      complications: sh.complications ?? null,
      createdAt: ts,
      updatedAt: toDate(sh.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 9. past illnesses  (local: diagnosis, duration, complications)
  await reconcileListEntity(
    patientPastIllnesses,
    patientId,
    record.pastIllnesses,
    pendingEntityIds,
    (pi) => ({
      id: pi.id,
      patientId,
      diagnosis: pi.illnessName,
      duration: pi.diagnosedAt && pi.resolvedAt ? `${pi.diagnosedAt} – ${pi.resolvedAt}` : pi.diagnosedAt ?? null,
      complications: pi.notes ?? null,
      createdAt: ts,
      updatedAt: toDate(pi.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 10. chronic conditions  (local: diagnosis, controlStatus, monitoringFrequency)
  await reconcileListEntity(
    patientChronicConditions,
    patientId,
    record.chronicConditions,
    pendingEntityIds,
    (cc) => ({
      id: cc.id,
      patientId,
      diagnosis: cc.conditionName,
      controlStatus: cc.isControlled ? 'Controlled' : 'Uncontrolled',
      monitoringFrequency: cc.treatmentNotes ?? null,
      createdAt: ts,
      updatedAt: toDate(cc.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 11. disabilities  (local: bodyPart, classification, isPwdCertified)
  await reconcileListEntity(
    patientDisabilities,
    patientId,
    record.disabilities,
    pendingEntityIds,
    (dis) => ({
      id: dis.id,
      patientId,
      bodyPart: dis.bodyPart ?? null,
      classification: dis.classification ?? null,
      isPwdCertified: dis.isPwdCertified,
      createdAt: ts,
      updatedAt: toDate(dis.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 12. immunizations self  (local: immunizationCategory, vaccineName, doseNumber, lotNumber, date, administeredBy)
  await reconcileListEntity(
    patientImmunizationsSelf,
    patientId,
    record.immunizationsSelf,
    pendingEntityIds,
    (imm) => ({
      id: imm.id,
      patientId,
      immunizationCategory: (imm.immunizationCategory as any) ?? null,
      vaccineName: imm.vaccineName,
      doseNumber: imm.doseNumber ?? null,
      lotNumber: imm.lotNumber ?? null,
      date: imm.date ?? null,
      administeredBy: imm.administeredBy ?? null,
      createdAt: ts,
      updatedAt: toDate(imm.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 13. social history (singleton)
  //     Local schema differs significantly — map best-effort
  if (record.socialHistory && !pendingEntityTypesForPatient.has('patient_social_history')) {
    const sh = record.socialHistory;
    let existingSh: any = null;
    try {
      const rows = await originalDb
        .select()
        .from(patientSocialHistory)
        .where(eq(patientSocialHistory.patientId, patientId))
        .limit(1);
      existingSh = rows[0] || null;
    } catch {
      // Ignore query error
    }

    let mappedSmokingStatus: 'Never' | 'Former' | 'Current' | null = null;
    if (sh.smokingStatus) {
      const s = sh.smokingStatus.toLowerCase();
      if (s.includes('never')) mappedSmokingStatus = 'Never';
      else if (s.includes('former')) mappedSmokingStatus = 'Former';
      else if (s.includes('current')) mappedSmokingStatus = 'Current';
    }

    const parsedCaffeineUse = parseStructuredNoteToken(sh.occupationalHazards, 'Caffeine:');
    const parsedDailyScreenTime = parseStructuredNoteToken(sh.occupationalHazards, 'Screen time:');
    const parsedAlcoholLevel = parseStructuredNoteToken(sh.occupationalHazards, 'Alcohol level:');

    const row = {
      id: sh.id,
      patientId,
      tobaccoStatus: mappedSmokingStatus ?? existingSh?.tobaccoStatus ?? null,
      cigsPerDay: sh.cigsPerDay ?? existingSh?.cigsPerDay ?? null,
      packYears: sh.packYears ?? existingSh?.packYears ?? null,
      quitDate: sh.quitDate ?? existingSh?.quitDate ?? null,
      otherTobaccoProducts: sh.otherTobaccoProducts ?? existingSh?.otherTobaccoProducts ?? null,
      alcoholUseLevel: sh.alcoholUse ?? parsedAlcoholLevel ?? existingSh?.alcoholUseLevel ?? null,
      alcoholType: sh.alcoholType ?? existingSh?.alcoholType ?? null,
      alcoholFrequencyDaysPerWeek: sh.alcoholFrequencyDaysPerWeek ?? existingSh?.alcoholFrequencyDaysPerWeek ?? null,
      alcoholQuantityPerOccasion: sh.alcoholQuantityPerOccasion ?? existingSh?.alcoholQuantityPerOccasion ?? null,
      substanceUse: sh.usesSubstances ?? existingSh?.substanceUse ?? false,
      substanceName: sh.substanceName ?? existingSh?.substanceName ?? null,
      substanceRoute: sh.substanceRoute ?? existingSh?.substanceRoute ?? null,
      substanceFrequency: sh.substanceFrequency ?? existingSh?.substanceFrequency ?? null,
      activityLevel: sh.activityLevel ?? existingSh?.activityLevel ?? null,
      exerciseType: sh.exerciseType ?? existingSh?.exerciseType ?? null,
      exerciseFrequencyDaysPerWeek: sh.exerciseFrequencyDaysPerWeek ?? existingSh?.exerciseFrequencyDaysPerWeek ?? null,
      dietPattern: sh.dietPattern ?? existingSh?.dietPattern ?? null,
      foodRestrictions: sh.foodRestrictions ?? existingSh?.foodRestrictions ?? null,
      sleepAvgHours: sh.sleepAvgHours ?? existingSh?.sleepAvgHours ?? null,
      sleepQuality: (sh.sleepQuality as any) ?? existingSh?.sleepQuality ?? null,
      isSexuallyActive: sh.isSexuallyActive ?? existingSh?.isSexuallyActive ?? null,
      waterIntake: sh.waterIntake ?? existingSh?.waterIntake ?? null,
      caffeineUse: parsedCaffeineUse ?? existingSh?.caffeineUse ?? null,
      dailyScreenTime: parsedDailyScreenTime ?? existingSh?.dailyScreenTime ?? null,
      createdAt: existingSh?.createdAt ?? ts,
      updatedAt: toDate(sh.updatedAt) ?? ts,
      syncedAt: ts,
      serverId: sh.id,
    };
    await originalDb
      .insert(patientSocialHistory)
      .values(row)
      .onConflictDoUpdate({ target: patientSocialHistory.patientId, set: row });
  }

  // 14. family history  (local: condition, affectedRelative, side, ageOfOnset, isDeceased, ageAtDeath, causeOfDeath, notes)
  await reconcileListEntity(
    patientFamilyHistory,
    patientId,
    record.familyHistories,
    pendingEntityIds,
    (fh, _i, existing) => ({
      id: fh.id,
      patientId,
      condition: fh.conditionName,
      affectedRelative: fh.relation ?? existing?.affectedRelative ?? null,
      side: (existing?.side as any) ?? null,
      ageOfOnset: fh.ageOfOnset ?? existing?.ageOfOnset ?? null,
      isDeceased: fh.isDeceased ?? existing?.isDeceased ?? false,
      ageAtDeath: existing?.ageAtDeath ?? null,
      causeOfDeath: existing?.causeOfDeath ?? null,
      notes: fh.notes ?? existing?.notes ?? null,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: toDate(fh.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 15. occupation (singleton)  (local: occupation, employer, industry, workEnvironment, yearsInOccupation, hazardExposure)
  if (record.occupation && !pendingEntityTypesForPatient.has('patient_occupation')) {
    const occ = record.occupation;
    let existingOcc: any = null;
    try {
      const rows = await originalDb
        .select()
        .from(patientOccupation)
        .where(eq(patientOccupation.patientId, patientId))
        .limit(1);
      existingOcc = rows[0] || null;
    } catch {
      // Ignore query error
    }

    const row = {
      id: occ.id,
      patientId,
      occupation: occ.occupation ?? existingOcc?.occupation ?? null,
      employer: occ.employer ?? existingOcc?.employer ?? null,
      industry: occ.industry ?? existingOcc?.industry ?? null,
      workEnvironment: (occ.workEnvironment as any) ?? existingOcc?.workEnvironment ?? null,
      yearsInOccupation: occ.yearsInOccupation ?? existingOcc?.yearsInOccupation ?? null,
      hazardExposure: occ.hazardExposure ?? existingOcc?.hazardExposure ?? null,
      createdAt: existingOcc?.createdAt ?? ts,
      updatedAt: toDate(occ.updatedAt) ?? ts,
      syncedAt: ts,
      serverId: occ.id,
    };
    await originalDb
      .insert(patientOccupation)
      .values(row)
      .onConflictDoUpdate({ target: patientOccupation.patientId, set: row });
  }

  // 16. travel history  (local: destination, cityProvince, departureDate, returnDate, purpose, illnessDuringAfterTravel)
  await reconcileListEntity(
    patientTravelHistory,
    patientId,
    record.travelHistories,
    pendingEntityIds,
    (th, _i, existing) => ({
      id: th.id,
      patientId,
      destination: th.destination,
      cityProvince: th.cityProvince ?? existing?.cityProvince ?? null,
      departureDate: th.departureDate ?? existing?.departureDate ?? null,
      returnDate: th.returnDate ?? existing?.returnDate ?? null,
      purpose: (th.purpose as any) ?? existing?.purpose ?? null,
      illnessDuringAfterTravel: th.illnessDuringAfterTravel ?? existing?.illnessDuringAfterTravel ?? null,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: toDate(th.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 17. obstetric profile (singleton)
  //     Local schema uses: gravida, para, abortion, livingChildren, lmp, cycleLength, etc.
  if (record.obstetricProfile && !pendingEntityTypesForPatient.has('patient_obstetric_profile')) {
    const op = record.obstetricProfile;
    let existingOp: any = null;
    try {
      const rows = await originalDb
        .select()
        .from(patientObstetricProfile)
        .where(eq(patientObstetricProfile.patientId, patientId))
        .limit(1);
      existingOp = rows[0] || null;
    } catch {
      // Ignore query error
    }

    let ageAtMenarche: number | null =
      parseStructuredNoteInt(op.notes, 'Age at menarche:')
      ?? parseStructuredNoteInt(op.notes, 'Menarche age:');
    if (ageAtMenarche === null && op.menarche) {
      const parsed = parseInt(op.menarche, 10);
      if (!isNaN(parsed)) {
        if (parsed > 0 && parsed < 100) {
          ageAtMenarche = parsed;
        } else if (parsed >= 1900 && record.demographics?.dateOfBirth) {
          const birthYear = new Date(record.demographics.dateOfBirth).getFullYear();
          if (!isNaN(birthYear) && parsed >= birthYear) {
            ageAtMenarche = parsed - birthYear;
          }
        }
      }
    }
    if (ageAtMenarche === null && existingOp?.ageAtMenarche !== undefined) {
      ageAtMenarche = existingOp.ageAtMenarche;
    }

    const parsedCycleDuration = parseStructuredNoteInt(op.notes, 'Cycle duration:');
    const parsedAgeAtMenopause = parseStructuredNoteInt(op.notes, 'Age at menopause:');
    const parsedDysmenorrhea = parseStructuredNoteToken(op.notes, 'Dysmenorrhea:') as
      | 'None'
      | 'Mild'
      | 'Moderate'
      | 'Severe'
      | null;
    const resolvedDysmenorrhea = parsedDysmenorrhea
      ?? (op.hasDysmenorrhea
        ? ((existingOp?.dysmenorrheaSeverity && existingOp.dysmenorrheaSeverity !== 'None'
            ? existingOp.dysmenorrheaSeverity
            : 'Mild') as 'None' | 'Mild' | 'Moderate' | 'Severe')
        : (existingOp?.dysmenorrheaSeverity ?? null));

    const row = {
      id: op.id,
      patientId,
      gravida: op.gravida ?? existingOp?.gravida ?? null,
      para: op.para ?? existingOp?.para ?? null,
      abortion: op.abortusCount ?? existingOp?.abortion ?? null,
      livingChildren: op.livingChildren ?? existingOp?.livingChildren ?? null,
      lmp: op.lastMenstrualPeriod ?? existingOp?.lmp ?? null,
      ageAtMenarche,
      cycleLength: op.menstrualCycleLengthDays ?? existingOp?.cycleLength ?? null,
      cycleDuration: parsedCycleDuration ?? existingOp?.cycleDuration ?? null,
      regularity: existingOp?.regularity ?? null,
      dysmenorrheaSeverity: resolvedDysmenorrhea,
      menopausalStatus: existingOp?.menopausalStatus ?? null,
      ageAtMenopause: parsedAgeAtMenopause ?? existingOp?.ageAtMenopause ?? null,
      padsPerDay: existingOp?.padsPerDay ?? null,
      ageAtOnsetSexualActivity: existingOp?.ageAtOnsetSexualActivity ?? null,
      currentContraceptiveMethod: existingOp?.currentContraceptiveMethod ?? null,
      menstruationApplicable: existingOp?.menstruationApplicable ?? true,
      deliveryCnt: existingOp?.deliveryCnt ?? null,
      deliveryType: existingOp?.deliveryType ?? null,
      fullTermDeliveries: existingOp?.fullTermDeliveries ?? null,
      prematureDeliveries: existingOp?.prematureDeliveries ?? null,
      pregnancyInducedHypertension: existingOp?.pregnancyInducedHypertension ?? null,
      onFamilyPlanning: existingOp?.onFamilyPlanning ?? null,
      pregnancyApplicable: existingOp?.pregnancyApplicable ?? true,
      createdAt: existingOp?.createdAt ?? ts,
      updatedAt: toDate(op.updatedAt) ?? ts,
      syncedAt: ts,
      serverId: op.id,
    };
    await originalDb
      .insert(patientObstetricProfile)
      .values(row)
      .onConflictDoUpdate({ target: patientObstetricProfile.patientId, set: row });
  }

  // 18. pregnancies  (local: year, outcome, gestationalAgeWeeks, deliveryType, birthWeightKg, complications, facility)
  await reconcileListEntity(
    patientPregnancies,
    patientId,
    record.pregnancies,
    pendingEntityIds,
    (preg) => ({
      id: preg.id,
      patientId,
      year: preg.year ?? null,
      outcome: preg.outcome ?? null,
      gestationalAgeWeeks: preg.gestationalAgeWeeks ?? null,
      deliveryType: preg.deliveryType ?? null,
      birthWeightKg: preg.birthWeightKg ?? null,
      complications: preg.complications ?? null,
      facility: preg.facility ?? null,
      createdAt: ts,
      updatedAt: toDate(preg.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 19. contraceptive history  (local: method, isCurrent, dateStarted, reasonForStopping)
  await reconcileListEntity(
    patientContraceptiveHistory,
    patientId,
    record.contraceptiveHistories,
    pendingEntityIds,
    (ch) => ({
      id: ch.id,
      patientId,
      method: ch.method,
      isCurrent: ch.isCurrent,
      dateStarted: ch.dateStarted ?? null,
      reasonForStopping: ch.reasonForStopping ?? null,
      createdAt: ts,
      updatedAt: toDate(ch.updatedAt) ?? ts,
      syncedAt: ts,
      deletedAt: null,
    }),
  );

  // 20. male reproductive (singleton)  (local: hasVasectomy, vasectomyDate, conditions)
  if (record.maleReproductive && !pendingEntityTypesForPatient.has('patient_male_reproductive')) {
    const mr = record.maleReproductive;
    const row = {
      id: mr.id,
      patientId,
      hasVasectomy: mr.hasVasectomy,
      vasectomyDate: mr.vasectomyDate ?? null,
      conditions: mr.conditions ?? null,
      createdAt: ts,
      updatedAt: toDate(mr.updatedAt) ?? ts,
      syncedAt: ts,
      serverId: mr.id,
    };
    await originalDb
      .insert(patientMaleReproductive)
      .values(row)
      .onConflictDoUpdate({ target: patientMaleReproductive.patientId, set: row });
  }

  // 21. dental & vision (singleton)  (local: dentistName, dentistClinic, orthodonticDevice, eyeDoctorName, correctiveLenses)
  if (record.dentalVision && !pendingEntityTypesForPatient.has('patient_dental_vision')) {
    const dv = record.dentalVision;
    const row = {
      id: dv.id,
      patientId,
      dentistName: dv.dentistName ?? null,
      dentistClinic: dv.dentistClinic ?? null,
      orthodonticDevice: dv.orthodonticDevice ?? null,
      eyeDoctorName: dv.eyeDoctorName ?? null,
      correctiveLenses: (dv.correctiveLenses as any) ?? null,
      createdAt: ts,
      updatedAt: toDate(dv.updatedAt) ?? ts,
      syncedAt: ts,
      serverId: dv.id,
    };
    await originalDb
      .insert(patientDentalVision)
      .values(row)
      .onConflictDoUpdate({ target: patientDentalVision.patientId, set: row });
  }

  // 22. mental health profile (singleton)
  //     Local schema: hasPriorDiagnosis, providerName, providerSpecialty, providerClinic, psychotherapyStatus
  //     API DTO has more fields — map best-effort
  if (record.mentalHealthProfile && !pendingEntityTypesForPatient.has('patient_mental_health_profile')) {
    const mh = record.mentalHealthProfile;
    const statusMap: Record<string, 'Active' | 'Inactive' | 'None'> = {
      active: 'Active',
      inactive: 'Inactive',
      none: 'None',
    };
    const rawSessionFreq = mh.sessionFrequency?.trim() || null;
    const mappedPsychotherapyStatus = rawSessionFreq
      ? (statusMap[rawSessionFreq.toLowerCase()] ?? rawSessionFreq)
      : null;

    const row = {
      id: mh.id,
      patientId,
      hasPriorDiagnosis: mh.hasDiagnosis,
      providerName: mh.therapistName ?? null,
      providerSpecialty: mh.therapyType ?? null,
      providerClinic: mh.notes ?? null,
      psychotherapyStatus: mappedPsychotherapyStatus,
      createdAt: ts,
      updatedAt: toDate(mh.updatedAt) ?? ts,
      syncedAt: ts,
      serverId: mh.id,
    };
    await originalDb
      .insert(patientMentalHealthProfile)
      .values(row)
      .onConflictDoUpdate({ target: patientMentalHealthProfile.patientId, set: row });
  }

  // 23. NCD Questionnaire (PhilHealth Yakap)
  if (record.ncdQuestionnaire && !pendingEntityTypesForPatient.has('patient_ncd_questionnaire')) {
    await hydrateNcdQuestionnaire(patientId, record.ncdQuestionnaire);
  }

  // Web: persist the whole hydrated record before returning so a reload keeps it.
  await flushDatabaseSnapshot();
}

/**
 * Hydrates patient's 24-item PhilHealth NCD Risk Questionnaire from the Yakap API.
 */
export async function hydrateNcdQuestionnaire(
  patientId: string,
  ncd: PatientNcdQuestionnaireDto
): Promise<void> {
  await ensureDatabaseReady();
  const ts = now();
  const existingNcd = await originalDb.query.patientNcdQuestionnaire.findFirst({
    where: (t: any, { eq }: any) => eq(t.patientId, patientId),
  });

  const row: typeof patientNcdQuestionnaire.$inferInsert = {
    id: existingNcd?.id || patientId,
    patientId,
    qid1Yn: ncd.qid1Yn ?? null,
    qid2Yn: ncd.qid2Yn ?? null,
    qid3Yn: ncd.qid3Yn ?? null,
    qid4Yn: ncd.qid4Yn ?? null,
    qid5Ynx: ncd.qid5Ynx ?? null,
    qid6Yn: ncd.qid6Yn ?? null,
    qid7Yn: ncd.qid7Yn ?? null,
    qid8Yn: ncd.qid8Yn ?? null,
    qid9Yn: ncd.qid9Yn ?? null,
    qid10Yn: ncd.qid10Yn ?? null,
    qid11Yn: ncd.qid11Yn ?? null,
    qid12Yn: ncd.qid12Yn ?? null,
    qid13Yn: ncd.qid13Yn ?? null,
    qid14Yn: ncd.qid14Yn ?? null,
    qid15Yn: ncd.qid15Yn ?? null,
    qid16Yn: ncd.qid16Yn ?? null,
    qid17Abcde: ncd.qid17Abcde ?? null,
    qid18Yn: ncd.qid18Yn ?? null,
    qid19Yn: ncd.qid19Yn ?? null,
    qid19FbsMgdl: ncd.qid19FbsMgdl ? Number(ncd.qid19FbsMgdl) : null,
    qid19FbsMmol: ncd.qid19FbsMmol ? Number(ncd.qid19FbsMmol) : null,
    qid19FbsDate: ncd.qid19FbsDate ?? null,
    qid20Yn: ncd.qid20Yn ?? null,
    qid20CholeVal: ncd.qid20CholeVal ? Number(ncd.qid20CholeVal) : null,
    qid20CholeDate: ncd.qid20CholeDate ?? null,
    qid21Yn: ncd.qid21Yn ?? null,
    qid21KetonVal: ncd.qid21KetonVal ? Number(ncd.qid21KetonVal) : null,
    qid21KetonDate: ncd.qid21KetonDate ?? null,
    qid22Yn: ncd.qid22Yn ?? null,
    qid22ProteinVal: ncd.qid22ProteinVal ? Number(ncd.qid22ProteinVal) : null,
    qid22ProteinDate: ncd.qid22ProteinDate ?? null,
    qid23Yn: ncd.qid23Yn ?? null,
    qid24Yn: ncd.qid24Yn ?? null,
    createdAt: existingNcd?.createdAt ?? ts,
    updatedAt: ts,
    syncedAt: ts,
  };

  await originalDb
    .insert(patientNcdQuestionnaire)
    .values(row)
    .onConflictDoUpdate({ target: patientNcdQuestionnaire.patientId, set: row });
  await flushDatabaseSnapshot();
}
