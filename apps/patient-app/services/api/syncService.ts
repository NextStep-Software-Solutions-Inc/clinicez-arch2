import { db, originalDb, flushDatabaseSnapshot } from '@db/index';
import { syncQueue } from '@db/schema/syncQueue';
import {
  patients,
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
} from '@db/schema/index';
import { getPatientFullRecord, pushSyncPayload, type SyncItemRequest } from './patientApi';
import { hydrateFullRecord } from '@db/hydrate';
import { pullDocumentChanges } from '../sync/documentsSyncService';
import { and, eq, inArray, or } from 'drizzle-orm';
import { randomUUID } from 'expo-crypto';
import { DeviceEventEmitter } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

const ENTITY_TYPE_TO_TABLE: Record<string, any> = {
  patient: patients,
  patient_government_ids: patientGovernmentIds,
  patient_addresses: patientAddresses,
  emergency_contacts: emergencyContacts,
  patient_healthcare_providers: patientHealthcareProviders,
  patient_allergies: patientAllergies,
  patient_medications: patientMedications,
  patient_surgical_history: patientSurgicalHistory,
  patient_past_illnesses: patientPastIllnesses,
  patient_chronic_conditions: patientChronicConditions,
  patient_disabilities: patientDisabilities,
  patient_immunizations_self: patientImmunizationsSelf,
  patient_social_history: patientSocialHistory,
  patient_family_history: patientFamilyHistory,
  patient_occupation: patientOccupation,
  patient_travel_history: patientTravelHistory,
  patient_obstetric_profile: patientObstetricProfile,
  patient_pregnancies: patientPregnancies,
  patient_contraceptive_history: patientContraceptiveHistory,
  patient_male_reproductive: patientMaleReproductive,
  patient_dental_vision: patientDentalVision,
  patient_mental_health_profile: patientMentalHealthProfile,
  patient_ncd_questionnaire: patientNcdQuestionnaire,
};

const SINGLETON_ENTITY_TYPES = new Set([
  'patient_social_history',
  'patient_occupation',
  'patient_dental_vision',
  'patient_mental_health_profile',
  'patient_male_reproductive',
  'patient_obstetric_profile',
  'patient_ncd_questionnaire',
]);

let activeSyncPromise: Promise<ProfileSyncResult> | null = null;
let queuedFollowUpPromise: Promise<ProfileSyncResult> | null = null;
let queuedFollowUpTarget: { patientId: string; getToken: () => Promise<string | null> } | null = null;
let cancelDebouncedSyncCallback: (() => void) | null = null;
let isPushInFlight = false;

/**
 * Recovers orphaned `syncing` rows left in `sync_queue` after an interrupted push
 * (e.g. browser reload or tab close mid-request) back to `pending` so they are
 * retried on the next sync cycle and do not permanently block server hydration.
 */
export async function recoverOrphanedSyncingQueueItems(): Promise<number> {
  if (isPushInFlight) {
    return 0;
  }

  const orphaned = await originalDb
    .select({ id: syncQueue.id })
    .from(syncQueue)
    .where(eq(syncQueue.status, 'syncing'));

  if (orphaned.length === 0) {
    return 0;
  }

  await originalDb
    .update(syncQueue)
    .set({ status: 'pending' })
    .where(eq(syncQueue.status, 'syncing'));

  await flushDatabaseSnapshot();
  return orphaned.length;
}

/**
 * Registers a callback (from SyncManager) to cancel any pending write-debounced
 * background sync whenever an explicit sync cycle begins.
 */
export function registerCancelDebouncedSync(cancel: (() => void) | null): void {
  cancelDebouncedSyncCallback = cancel;
}

/**
 * Adds an entity write operation to the local sync queue.
 */
export async function addToSyncQueue(
  entityType: typeof syncQueue.$inferInsert.entityType,
  entityId: string,
  operation: 'create' | 'update' | 'delete',
  payload: any
) {
  const now = new Date();
  
  // Construct a payload object with required properties for Last-Write-Wins on backend
  const syncPayload = {
    ...payload,
    clientId: entityId,
    updatedAt: now.toISOString(),
  };

  const syncItem = {
    id: randomUUID(),
    entityType,
    entityId,
    operation,
    payloadJson: JSON.stringify(syncPayload),
    status: 'pending' as const,
    retryCount: 0,
    createdAt: now,
  };

  await originalDb.insert(syncQueue).values(syncItem);
}

export interface ProfileSyncResult {
  success: boolean;
  synced: number;
  failed: number;
  skipped: boolean;
  isOffline?: boolean;
  reason?: string;
}

/**
 * Pushes pending or failed items from local syncQueue to the server.
 * Internal helper used by the two-way sync cycle.
 */
async function executePushSync(
  patientId: string,
  getToken: () => Promise<string | null>,
): Promise<ProfileSyncResult> {
  const token = await getToken();
  if (!token) {
    return {
      success: false,
      synced: 0,
      failed: 0,
      skipped: true,
      reason: 'Session expired — sign in required to sync.',
    };
  }
  const resolvedGetToken = () => Promise.resolve(token);

  await recoverOrphanedSyncingQueueItems();

  const pendingItems = await originalDb
    .select()
    .from(syncQueue)
    .where(or(eq(syncQueue.status, 'pending'), eq(syncQueue.status, 'failed')));

  if (pendingItems.length === 0) {
    return { success: true, synced: 0, failed: 0, skipped: false };
  }

  const ids = pendingItems.map((item) => item.id);

  isPushInFlight = true;
  try {
    // 1. Mark items as syncing in SQLite
    await originalDb
      .update(syncQueue)
      .set({ status: 'syncing' })
      .where(inArray(syncQueue.id, ids));

    // 2. Map to backend SyncItemRequest payload format
    const syncRequests: SyncItemRequest[] = pendingItems.map((item) => ({
      idempotencyKey: item.id,   // unique per sync-queue entry — used for server-side idempotency
      entityType: item.entityType,
      operation: item.operation,
      clientTimestamp: item.createdAt.toISOString(),
      payloadJson: item.operation === 'delete' ? null : item.payloadJson,
      entityId: item.operation === 'create' ? undefined : (item.entityId ?? undefined),
    }));

    // 3. Send the batch to backend
    const ack = await pushSyncPayload(resolvedGetToken, patientId, syncRequests);

    // 4. Build server outcome map first so only truly accepted/applied items update local rows
    const syncTs = new Date();
    const resultMap = new Map<string, any>();
    if (ack.items && Array.isArray(ack.items)) {
      for (const res of ack.items) {
        if (res.idempotencyKey) {
          resultMap.set(res.idempotencyKey, res);
        }
      }
    }

    const acceptedIds: string[] = [];
    const appliedItems: typeof pendingItems = [];
    let firstFailureReason: string | undefined;

    for (const item of pendingItems) {
      const serverResult = resultMap.get(item.id);
      if (serverResult && serverResult.status === 'Rejected') {
        const errorMsg = serverResult.conflictDetail || 'Rejected by server';
        firstFailureReason ??= errorMsg;
        await originalDb
          .update(syncQueue)
          .set({
            status: 'rejected',
            errorMessage: errorMsg,
          })
          .where(eq(syncQueue.id, item.id));
      } else if (serverResult && serverResult.status === 'ConflictResolved') {
        const conflictMsg = serverResult.conflictDetail || 'Sync conflict resolved on server';
        firstFailureReason ??= conflictMsg;
        await originalDb
          .update(syncQueue)
          .set({
            status: 'conflict',
            errorMessage: conflictMsg,
          })
          .where(eq(syncQueue.id, item.id));
      } else {
        acceptedIds.push(item.id);
        appliedItems.push(item);
      }
    }

    // 5. Remap client IDs to server IDs & stamp syncedAt only for accepted/applied items
    for (const item of appliedItems) {
      const res = resultMap.get(item.id);

      if (
        res &&
        res.entityType !== 'patient_government_ids' &&
        res.entityType !== 'patient' &&
        !SINGLETON_ENTITY_TYPES.has(res.entityType) &&
        res.clientId &&
        res.serverId &&
        res.clientId !== res.serverId
      ) {
        try {
          const table = ENTITY_TYPE_TO_TABLE[res.entityType];
          if (table && table.id) {
            const existingServerRow = await originalDb
              .select({ id: table.id })
              .from(table)
              .where(eq(table.id, res.serverId));

            if (existingServerRow.length > 0) {
              await originalDb.delete(table).where(eq(table.id, res.clientId));
            } else {
              const updateFields: any = {
                id: res.serverId,
                syncedAt: syncTs,
              };
              if (table.serverId) {
                updateFields.serverId = res.serverId;
              }
              await originalDb
                .update(table)
                .set(updateFields)
                .where(eq(table.id, res.clientId));
            }
          }
        } catch (remapErr) {
          console.warn(`[SyncService] Failed to remap clientId ${res.clientId} to serverId ${res.serverId} for ${res.entityType}:`, remapErr);
        }
      }

      if (item.operation !== 'delete') {
        try {
          const table = ENTITY_TYPE_TO_TABLE[item.entityType];
          if (table) {
            if (SINGLETON_ENTITY_TYPES.has(item.entityType)) {
              const singletonUpdate: Record<string, any> = { syncedAt: syncTs };
              if (res?.serverId && table.serverId) {
                singletonUpdate.serverId = res.serverId;
              }
              await originalDb
                .update(table)
                .set(singletonUpdate)
                .where(eq(table.patientId, patientId));
            } else if (item.entityType === 'patient') {
              await originalDb
                .update(patients)
                .set({ syncedAt: syncTs })
                .where(eq(patients.id, patientId));
            } else if (item.entityType === 'patient_government_ids') {
              await originalDb
                .update(patientGovernmentIds)
                .set({ syncedAt: syncTs })
                .where(eq(patientGovernmentIds.patientId, patientId));
            } else {
              const payload = item.payloadJson ? JSON.parse(item.payloadJson) : null;
              const rowId = res?.serverId || item.entityId || payload?.id || payload?.clientId;
              if (rowId && table.id) {
                const listUpdate: Record<string, any> = { syncedAt: syncTs };
                if (res?.serverId && table.serverId) {
                  listUpdate.serverId = res.serverId;
                }
                await originalDb
                  .update(table)
                  .set(listUpdate)
                  .where(eq(table.id, rowId));
              }
            }
          }
        } catch (updateErr) {
          console.warn(`[SyncService] Failed to update syncedAt for ${item.entityType}:`, updateErr);
        }
      }

      // Clear any earlier conflict entry for the same entity now that a newer write succeeded
      try {
        if (
          SINGLETON_ENTITY_TYPES.has(item.entityType) ||
          item.entityType === 'patient' ||
          item.entityType === 'patient_government_ids'
        ) {
          await originalDb
            .delete(syncQueue)
            .where(and(eq(syncQueue.entityType, item.entityType), eq(syncQueue.status, 'conflict')));
        } else if (item.entityId) {
          await originalDb
            .delete(syncQueue)
            .where(
              and(
                eq(syncQueue.entityType, item.entityType),
                eq(syncQueue.entityId, item.entityId),
                eq(syncQueue.status, 'conflict'),
              ),
            );
        }
      } catch {
        // non-fatal cleanup
      }
    }

    // Delete only accepted items from SQLite
    if (acceptedIds.length > 0) {
      await originalDb.delete(syncQueue).where(inArray(syncQueue.id, acceptedIds));
    }
    await flushDatabaseSnapshot();

    const failedCount = pendingItems.length - acceptedIds.length;
    return {
      success: failedCount === 0,
      synced: acceptedIds.length,
      failed: failedCount,
      skipped: false,
      ...(firstFailureReason ? { reason: firstFailureReason } : {}),
    };
  } catch (apiError: any) {
    console.error('[SyncService] API push failed:', apiError);

    // Mark items back to failed for retry
    for (const item of pendingItems) {
      await originalDb
        .update(syncQueue)
        .set({
          status: 'failed',
          retryCount: item.retryCount + 1,
        })
        .where(eq(syncQueue.id, item.id));
    }
    await flushDatabaseSnapshot();

    return {
      success: false,
      synced: 0,
      failed: pendingItems.length,
      skipped: false,
      reason: apiError?.message || 'API call failed',
    };
  } finally {
    isPushInFlight = false;
  }
}

/**
 * Pulls the latest full record from the server and reconciles local SQLite.
 * Emits 'profile-synced' when new data is reconciled into local storage.
 */
export async function pullAndHydrateProfile(
  patientId: string,
  getToken?: () => Promise<string | null>,
): Promise<ProfileSyncResult> {
  if (!getToken) {
    return { success: false, synced: 0, failed: 0, skipped: true, reason: 'Auth token retriever not available.' };
  }

  const network = await NetInfo.fetch();
  if (!network.isConnected) {
    return { success: true, synced: 0, failed: 0, skipped: true, isOffline: true, reason: 'Device is offline.' };
  }

  const token = await getToken();
  if (!token) {
    return { success: false, synced: 0, failed: 0, skipped: true, reason: 'Session expired — sign in required to sync.' };
  }
  const resolvedGetToken = () => Promise.resolve(token);

  try {
    await recoverOrphanedSyncingQueueItems();
    const fullRecord = await getPatientFullRecord(resolvedGetToken, patientId);
    if (fullRecord) {
      await hydrateFullRecord(fullRecord);
      await flushDatabaseSnapshot();
      DeviceEventEmitter.emit('profile-synced', { patientId, timestamp: Date.now() });
      return { success: true, synced: 1, failed: 0, skipped: false };
    }
    return { success: true, synced: 0, failed: 0, skipped: false };
  } catch (err: any) {
    console.warn('[SyncService] Pull and hydrate failed:', err);
    return { success: false, synced: 0, failed: 1, skipped: false, reason: err?.message || 'Failed to pull profile' };
  }
}

/**
 * Standardized Two-Way Synchronization Cycle:
 * 1. Push Phase: sends queued local modifications to backend.
 * 2. Pull Phase: fetches canonical server full-record, reconciles server IDs with local client IDs,
 *    updates remote changes from other signed-in devices, and removes server-deleted records.
 * 3. Notification: emits 'profile-synced' so active screens update reactively.
 */
export async function syncFullProfile(
  patientId: string,
  getToken?: () => Promise<string | null>,
): Promise<ProfileSyncResult> {
  if (!getToken) {
    return { success: false, synced: 0, failed: 0, skipped: true, reason: 'Auth token retriever not available.' };
  }

  const network = await NetInfo.fetch();
  if (!network.isConnected) {
    return { success: true, synced: 0, failed: 0, skipped: true, isOffline: true, reason: 'Device is offline.' };
  }

  const token = await getToken();
  if (!token) {
    return { success: false, synced: 0, failed: 0, skipped: true, reason: 'Session expired — sign in required to sync.' };
  }
  const resolvedGetToken = () => Promise.resolve(token);

  // Cancel any pending debounced background sync since we are executing/scheduling a cycle now.
  cancelDebouncedSyncCallback?.();

  if (activeSyncPromise) {
    // Coalesce concurrent callers into a single follow-up sync cycle that awaits the in-flight
    // cycle and then pushes any newly queued writes before returning the real result.
    queuedFollowUpTarget = { patientId, getToken };
    if (!queuedFollowUpPromise) {
      const inFlight = activeSyncPromise;
      queuedFollowUpPromise = (async () => {
        try {
          await inFlight;
        } catch {
          // Proceed with follow-up sync even if the prior cycle threw
        }
        const target = queuedFollowUpTarget ?? { patientId, getToken };
        queuedFollowUpPromise = null;
        queuedFollowUpTarget = null;
        return syncFullProfile(target.patientId, target.getToken);
      })();
    }
    return queuedFollowUpPromise;
  }

  const runCycle = async (): Promise<ProfileSyncResult> => {
    try {
      // 1. Push Phase
      const pushResult = await executePushSync(patientId, resolvedGetToken);

      // 2. Pull Phase
      let pullResult: ProfileSyncResult | null = null;
      try {
        const fullRecord = await getPatientFullRecord(resolvedGetToken, patientId);
        if (fullRecord) {
          await hydrateFullRecord(fullRecord);
          await flushDatabaseSnapshot();
          DeviceEventEmitter.emit('profile-synced', { patientId, timestamp: Date.now() });
          pullResult = { success: true, synced: 1, failed: 0, skipped: false };
        }
      } catch (pullErr: any) {
        console.warn('[SyncService] Pull phase failed during full sync:', pullErr);
        pullResult = { success: false, synced: 0, failed: 1, skipped: false, reason: pullErr?.message };
      }

      // 3. Documents: incremental pull of facility-written records (cursor-based, failures are non-fatal)
      try {
        await pullDocumentChanges(patientId, resolvedGetToken);
      } catch (documentsErr) {
        console.warn('[SyncService] Document pull failed during full sync:', documentsErr);
      }

      return {
        success: pushResult.success && (pullResult?.success ?? true),
        synced: pushResult.synced + (pullResult?.synced ?? 0),
        failed: pushResult.failed + (pullResult?.failed ?? 0),
        skipped: false,
        reason: pushResult.reason || pullResult?.reason,
      };
    } finally {
      activeSyncPromise = null;
    }
  };

  activeSyncPromise = runCycle();
  return activeSyncPromise;
}

/**
 * Standard save-and-sync helper for UI screens.
 * Flushes the in-memory SQLite snapshot to persistent storage and immediately
 * executes a complete two-way sync cycle.
 */
export async function flushAndSyncProfile(
  patientId: string,
  getToken?: () => Promise<string | null>,
): Promise<ProfileSyncResult> {
  await flushDatabaseSnapshot();
  return syncFullProfile(patientId, getToken);
}

/**
 * Alias for syncFullProfile to preserve backwards compatibility.
 */
export async function syncPendingProfileWrites(
  patientId: string,
  getToken?: () => Promise<string | null>,
): Promise<ProfileSyncResult> {
  return syncFullProfile(patientId, getToken);
}

// ── Standardized Delete Helper ───────────────────────────────────────────────

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeleteProfileListItemParams {
  table: any;
  entityType: string;
  patientId: string;
  id: string;
  serverId?: string | null;
  getToken?: () => Promise<string | null>;
  restDeleteFn?: (getToken: () => Promise<string | null>, patientId: string, itemId: string) => Promise<any>;
}

/**
 * Standardized delete helper for list items across all profile sections.
 * 1. Fires a direct REST HTTP DELETE if online and restDeleteFn + getToken are provided.
 * 2. Immediately removes the row from local SQLite by id and serverId.
 * 3. Falls back to offline syncQueue if REST call fails or device is offline.
 * 4. Flushes the local snapshot and notifies listeners.
 */
export async function deleteProfileListItem({
  table,
  entityType,
  patientId,
  id,
  serverId,
  getToken,
  restDeleteFn,
}: DeleteProfileListItemParams): Promise<{ success: boolean; error?: string }> {
  let directRestSucceeded = false;
  const targetServerId = (serverId && UUID_REGEX.test(serverId))
    ? serverId
    : (id && UUID_REGEX.test(id))
      ? id
      : null;

  if (getToken && restDeleteFn && targetServerId) {
    try {
      const net = await NetInfo.fetch();
      if (net.isConnected) {
        await restDeleteFn(getToken, patientId, targetServerId);
        directRestSucceeded = true;
        console.log(`[DeleteProfileListItem] Direct REST delete succeeded for ${entityType} (${targetServerId})`);
      }
    } catch (apiErr: any) {
      console.warn(`[DeleteProfileListItem] Direct REST delete failed for ${entityType}, falling back to sync queue:`, apiErr);
    }
  }

  // Remove locally from SQLite immediately (both by id and serverId)
  try {
    await originalDb.delete(table).where(eq(table.id, id));
    if (serverId && serverId !== id) {
      await originalDb.delete(table).where(eq(table.id, serverId));
    }
  } catch (dbErr) {
    console.warn(`[DeleteProfileListItem] Failed to delete from local table ${entityType}:`, dbErr);
  }

  // If direct REST did NOT succeed, queue for offline sync
  if (!directRestSucceeded) {
    const syncItem = {
      id: randomUUID(),
      entityType: entityType as any,
      entityId: targetServerId || id,
      operation: 'delete' as const,
      payloadJson: '{}',
      status: 'pending' as const,
      retryCount: 0,
      createdAt: new Date(),
    };
    await originalDb.insert(syncQueue).values(syncItem);
  } else {
    // Purge any stale syncQueue entries for this item
    try {
      await originalDb.delete(syncQueue).where(eq(syncQueue.entityId, id));
      if (serverId && serverId !== id) {
        await originalDb.delete(syncQueue).where(eq(syncQueue.entityId, serverId));
      }
    } catch {
      // ignore
    }
  }

  // Persist DB snapshot & notify UI
  await flushDatabaseSnapshot();
  DeviceEventEmitter.emit('profile-synced', { patientId, timestamp: Date.now() });

  if (!directRestSucceeded && getToken) {
    syncFullProfile(patientId, getToken).catch(console.warn);
  }

  return { success: true };
}


