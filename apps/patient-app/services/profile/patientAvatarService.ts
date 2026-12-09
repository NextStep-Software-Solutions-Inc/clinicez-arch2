import { DeviceEventEmitter } from 'react-native';
import { eq } from 'drizzle-orm';
import { ensureDatabaseReady, flushDatabaseSnapshot, originalDb } from '@db/index';
import { upsertPatientSummary } from '@db/hydrate';
import { patients } from '@db/schema/patients';
import { uploadPatientAvatar, type PatientSummary } from '../api/patientApi';
import type { UploadFile } from '../api/multipart';
export {
  clearScopedWebAvatarCaches,
  getScopedNativeAvatarFilename,
  getScopedWebAvatarCacheKey,
  readScopedWebAvatarCache,
  writeScopedWebAvatarCache,
} from './avatarCache';

export interface ClerkAvatarUserLike {
  id?: string | null;
  setProfileImage?: (params: { file: Blob | File | string | null }) => Promise<unknown>;
  reload?: () => Promise<unknown>;
}

export interface PickedImageAssetLike {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export function inferAvatarUploadFile(asset: PickedImageAssetLike): UploadFile {
  const rawMime = asset.mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  let mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

  const rawName = asset.fileName?.trim() ?? '';
  const nameExtMatch = rawName.toLowerCase().match(/\.(jpg|jpeg|png|webp)$/);
  const uriExtMatch = asset.uri.split('?')[0]?.toLowerCase().match(/\.(jpg|jpeg|png|webp)$/);
  const inferredExt = nameExtMatch?.[0] ?? uriExtMatch?.[0] ?? null;

  if (!mimeType || !MIME_TO_EXT[mimeType]) {
    if (asset.uri.startsWith('data:image/png')) {
      mimeType = 'image/png';
    } else if (asset.uri.startsWith('data:image/webp')) {
      mimeType = 'image/webp';
    } else if (inferredExt && EXT_TO_MIME[inferredExt]) {
      mimeType = EXT_TO_MIME[inferredExt];
    } else {
      mimeType = 'image/jpeg';
    }
  }

  const ext = MIME_TO_EXT[mimeType] ?? '.jpg';
  const name = rawName && /\.[a-z0-9]+$/i.test(rawName) ? rawName : `avatar${ext}`;

  return {
    uri: asset.uri,
    name,
    mimeType,
  };
}

/**
 * Persists the authoritative server-returned `avatarUrl` directly to local SQLite
 * via `originalDb` (bypassing the syncQueue interceptor) and notifies all mounted
 * avatar consumers via `'profile-synced'`.
 */
export async function persistPatientAvatarLocal(
  patientId: string,
  avatarUrl: string | null | undefined,
  updatedSummary?: PatientSummary | null,
  clerkUserId?: string | null,
): Promise<void> {
  await ensureDatabaseReady();
  const normalizedUrl = avatarUrl?.trim() || null;
  const existing = await originalDb
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);

  if (existing.length > 0) {
    await originalDb
      .update(patients)
      .set({
        avatarUrl: normalizedUrl,
        updatedAt: new Date(),
      })
      .where(eq(patients.id, patientId));
    await flushDatabaseSnapshot();
  } else if (updatedSummary) {
    await upsertPatientSummary(updatedSummary, clerkUserId);
  }

  DeviceEventEmitter.emit('profile-synced', {
    patientId,
    timestamp: Date.now(),
  });
}

/**
 * Best-effort secondary mirror of the patient avatar to Clerk so Clerk metadata
 * stays aligned without ever failing or reverting an authoritative `patient-api` write.
 */
export async function mirrorAvatarToClerk(
  user: ClerkAvatarUserLike | null | undefined,
  fileOrDataUri: Blob | File | string | null | undefined,
): Promise<boolean> {
  if (!user?.setProfileImage || fileOrDataUri == null) {
    return false;
  }

  try {
    await user.setProfileImage({ file: fileOrDataUri });
    if (typeof user.reload === 'function') {
      await user.reload();
    }
    return true;
  } catch (err) {
    console.warn('[patientAvatarService] Best-effort Clerk avatar mirror failed:', err);
    return false;
  }
}

export interface UploadAndPersistAvatarParams {
  getToken: () => Promise<string | null>;
  patientId: string;
  uploadFile: UploadFile;
  clerkUser?: ClerkAvatarUserLike | null;
  resolveClerkFile?: () => Promise<Blob | File | string | null>;
  onAfterPersist?: (updated: PatientSummary) => Promise<void> | void;
}

/**
 * Authoritative avatar upload flow shared by Native and Web `ProfileCard`:
 * 1. Uploads and encrypts the image on `patient-api` (`POST /patients/{id}/avatar`).
 * 2. Persists the returned versioned `avatarUrl` into local SQLite (`originalDb`)
 *    and emits `'profile-synced'`.
 * 3. Runs `onAfterPersist` (local file/web cache + component state refresh) so
 *    callers only clear `previewUri` after `patientRecord.avatarUrl` is updated.
 * 4. Best-effort mirrors the photo to Clerk (`setProfileImage` + `reload`).
 */
export async function uploadAndPersistPatientAvatar({
  getToken,
  patientId,
  uploadFile,
  clerkUser,
  resolveClerkFile,
  onAfterPersist,
}: UploadAndPersistAvatarParams): Promise<PatientSummary> {
  const updated = await uploadPatientAvatar(getToken, patientId, uploadFile);
  await persistPatientAvatarLocal(patientId, updated.avatarUrl, updated, clerkUser?.id);
  await onAfterPersist?.(updated);

  if (clerkUser?.setProfileImage && resolveClerkFile) {
    try {
      const clerkFile = await resolveClerkFile();
      await mirrorAvatarToClerk(clerkUser, clerkFile);
    } catch (err) {
      console.warn('[patientAvatarService] Failed to prepare Clerk avatar payload:', err);
    }
  }

  return updated;
}
