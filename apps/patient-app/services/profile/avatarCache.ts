const WEB_AVATAR_CACHE_KEY_PREFIX = 'patient_avatar_local_';
const LEGACY_WEB_AVATAR_CACHE_KEY = 'patient_avatar_local';

export function getScopedWebAvatarCacheKey(patientId: string | null | undefined): string | null {
  const trimmed = patientId?.trim();
  return trimmed ? `${WEB_AVATAR_CACHE_KEY_PREFIX}${trimmed}` : null;
}

export function getScopedNativeAvatarFilename(patientId: string | null | undefined): string {
  const clean = (patientId?.trim() || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `profile_avatar_${clean}.jpg`;
}

export function readScopedWebAvatarCache(patientId: string | null | undefined): string | null {
  const key = getScopedWebAvatarCacheKey(patientId);
  if (!key || typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    return window.localStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

export function writeScopedWebAvatarCache(
  patientId: string | null | undefined,
  uri: string,
): boolean {
  const key = getScopedWebAvatarCacheKey(patientId);
  if (!key || typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    window.localStorage.setItem(key, uri);
    return true;
  } catch {
    return false;
  }
}

export function clearScopedWebAvatarCaches(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.removeItem(LEGACY_WEB_AVATAR_CACHE_KEY);
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(WEB_AVATAR_CACHE_KEY_PREFIX)) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
}
