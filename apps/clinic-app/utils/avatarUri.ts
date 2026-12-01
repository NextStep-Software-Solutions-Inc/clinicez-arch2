import { useEffect, useState } from 'react';
import { clinicApiClient } from '../services/apiClient';
import { getApiBaseUrl } from '../services/runtimeConfig';

const MAX_CACHE_SIZE = 150;
const avatarBlobCache = new Map<string, string>();
const inFlightFetches = new Map<string, Promise<string | null>>();
const cacheListeners = new Set<() => void>();
let invalidationEpoch = 0;

function stripQueryAndHash(url: string): string {
  const withoutHash = url.split('#')[0] ?? url;
  const withoutQuery = withoutHash.split('?')[0] ?? withoutHash;
  const trimmed = withoutQuery.trim();
  if (trimmed.length > 1) {
    return trimmed.replace(/\/+$/, '');
  }
  return trimmed;
}

function revokeBlobUrl(uri?: string | null): void {
  if (
    uri &&
    uri.startsWith('blob:') &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    try {
      URL.revokeObjectURL(uri);
    } catch {
      // Ignore revoke errors
    }
  }
}

function notifyCacheListeners(): void {
  for (const listener of Array.from(cacheListeners)) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function isProtectedClinicAvatarUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('/')) return true;
  const base = (getApiBaseUrl() ?? '').trim().replace(/\/+$/, '');
  if (!base) return false;
  const baseWithoutApiPrefix = base.endsWith('/api/v1')
    ? base.slice(0, -'/api/v1'.length)
    : base;
  return (
    (rawUrl.startsWith(`${base}/`) || rawUrl.startsWith(`${baseWithoutApiPrefix}/api/v1/`)) &&
    /\/(?:staff|patients)\/[^/]+\/avatar(?:\?|$|#)/i.test(rawUrl)
  );
}

function resolveClinicAvatarEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const base = (getApiBaseUrl() ?? '').replace(/\/+$/, '');
  if (!base) return trimmed;
  if (base.endsWith('/api/v1') && trimmed.startsWith('/api/v1/')) {
    return `${base}${trimmed.slice('/api/v1'.length)}`;
  }
  return `${base}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

function readBlobAsDataUrl(blob: Blob): Promise<string | null> {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return Promise.resolve(URL.createObjectURL(blob));
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }
  return Promise.resolve(null);
}

function getCachedAvatarUri(rawUrl: string): string | null {
  const cached = avatarBlobCache.get(rawUrl);
  if (!cached) return null;
  // Refresh recency for true LRU eviction ordering
  avatarBlobCache.delete(rawUrl);
  avatarBlobCache.set(rawUrl, cached);
  return cached;
}

async function fetchAuthenticatedAvatarUri(rawUrl: string): Promise<string | null> {
  const cached = getCachedAvatarUri(rawUrl);
  if (cached) return cached;

  const existing = inFlightFetches.get(rawUrl);
  if (existing) return existing;

  const requestEpoch = invalidationEpoch;
  let promise: Promise<string | null> | null = null;
  promise = (async () => {
    try {
      const requestUrl = resolveClinicAvatarEndpointUrl(rawUrl);
      const [blob, error] = await clinicApiClient.getBlob(requestUrl);
      if (!blob || error || blob.size === 0) return null;
      const uri = await readBlobAsDataUrl(blob);
      if (!uri) return null;

      // Drop stale response if cache was invalidated while this fetch was in flight
      if (requestEpoch !== invalidationEpoch) {
        revokeBlobUrl(uri);
        return null;
      }

      if (avatarBlobCache.size >= MAX_CACHE_SIZE) {
        const oldestKey = avatarBlobCache.keys().next().value;
        if (oldestKey) {
          const oldestVal = avatarBlobCache.get(oldestKey);
          avatarBlobCache.delete(oldestKey);
          revokeBlobUrl(oldestVal);
        }
      }
      avatarBlobCache.set(rawUrl, uri);
      return uri;
    } catch {
      return null;
    } finally {
      if (promise && inFlightFetches.get(rawUrl) === promise) {
        inFlightFetches.delete(rawUrl);
      }
    }
  })();

  inFlightFetches.set(rawUrl, promise);
  return promise;
}

/**
 * Revokes and removes exact or base-path-matching cached blob URLs (for example
 * `/api/v1/staff/{id}/avatar` and `/api/v1/staff/{id}/avatar?v=...`) when an
 * avatar is uploaded or deleted.
 */
export function invalidateAuthenticatedAvatarCache(avatarUrl?: string | null): void {
  const target = avatarUrl?.trim();
  if (!target) return;

  const targetBase = stripQueryAndHash(target);
  const targetResolvedBase = stripQueryAndHash(resolveClinicAvatarEndpointUrl(target));
  let removedAny = false;

  for (const [key, val] of Array.from(avatarBlobCache.entries())) {
    const keyBase = stripQueryAndHash(key);
    const keyResolvedBase = stripQueryAndHash(resolveClinicAvatarEndpointUrl(key));
    if (
      key === target ||
      keyBase === targetBase ||
      keyResolvedBase === targetResolvedBase
    ) {
      avatarBlobCache.delete(key);
      revokeBlobUrl(val);
      removedAny = true;
    }
  }

  for (const key of Array.from(inFlightFetches.keys())) {
    const keyBase = stripQueryAndHash(key);
    const keyResolvedBase = stripQueryAndHash(resolveClinicAvatarEndpointUrl(key));
    if (
      key === target ||
      keyBase === targetBase ||
      keyResolvedBase === targetResolvedBase
    ) {
      inFlightFetches.delete(key);
      removedAny = true;
    }
  }

  invalidationEpoch += 1;
  if (removedAny) {
    notifyCacheListeners();
  }
}

/** Revokes all cached authenticated avatar blob URLs and clears the LRU cache. */
export function clearAuthenticatedAvatarCache(): void {
  for (const val of Array.from(avatarBlobCache.values())) {
    revokeBlobUrl(val);
  }
  avatarBlobCache.clear();
  inFlightFetches.clear();
  invalidationEpoch += 1;
  notifyCacheListeners();
}

/**
 * Resolves a protected clinic avatar path (e.g. `/api/v1/staff/{id}/avatar?v=...`
 * or `/api/v1/patients/{id}/avatar`) through `clinicApiClient.getBlob` with an
 * in-memory LRU blob cache (`MAX_CACHE_SIZE = 150`). Public / data / blob URLs
 * are passed through directly.
 */
export function useAuthenticatedAvatarUri(avatarUrl?: string | null): string | null {
  const trimmed = avatarUrl?.trim() || null;
  const isProtectedPath = Boolean(trimmed && isProtectedClinicAvatarUrl(trimmed));
  const [cacheVersion, setCacheVersion] = useState(0);

  const [resolvedUri, setResolvedUri] = useState<string | null>(() => {
    if (!trimmed) return null;
    if (!isProtectedPath) return trimmed;
    return avatarBlobCache.get(trimmed) ?? null;
  });

  useEffect(() => {
    if (!isProtectedPath) return undefined;
    const onInvalidate = () => {
      setCacheVersion((prev) => prev + 1);
    };
    cacheListeners.add(onInvalidate);
    return () => {
      cacheListeners.delete(onInvalidate);
    };
  }, [isProtectedPath]);

  useEffect(() => {
    if (!trimmed) {
      setResolvedUri(null);
      return;
    }
    if (!isProtectedPath) {
      setResolvedUri(trimmed);
      return;
    }
    const cached = getCachedAvatarUri(trimmed);
    if (cached) {
      setResolvedUri(cached);
      return;
    }

    let active = true;
    void fetchAuthenticatedAvatarUri(trimmed).then((uri) => {
      if (active) setResolvedUri(uri);
    });
    return () => {
      active = false;
    };
  }, [trimmed, isProtectedPath, cacheVersion]);

  return resolvedUri;
}
