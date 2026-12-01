import axios from 'axios';
import type { PsgcLocationDto } from '@shared/safe';
import { getApiBaseUrl } from './runtimeConfig';
import { ensureApiPrefix, joinApiUrl, resolveTenantContext } from '@shared/safe';
import { ensureFreshToken, getAccessToken } from './authSession';
import { deleteSecureItem, getSecureItem, setSecureItem } from './secureStorage';

export interface PsgcRequestOptions {
  /**
   * When true, network/server failures throw an Error instead of returning [].
   * Defaults to `false` on cached hierarchy lookups (for backwards compatibility with
   * passive selectors like `usePsgcLocations`) and `true` on `searchLocations`.
   */
  throwOnError?: boolean;
}

const memoryCache = new Map<string, PsgcLocationDto[]>();
const LOCATION_STORAGE_PREFIX = 'clinicez.psgc.';
const KNOWN_ROOT_KEYS = ['regions'] as const;
const persistedKeys = new Set<string>(KNOWN_ROOT_KEYS);

function collectStorageKeysToClear(): string[] {
  const fullKeys = new Set<string>();
  for (const key of KNOWN_ROOT_KEYS) {
    fullKeys.add(`${LOCATION_STORAGE_PREFIX}${key}`);
  }
  for (const key of persistedKeys) {
    fullKeys.add(`${LOCATION_STORAGE_PREFIX}${key}`);
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(LOCATION_STORAGE_PREFIX)) {
          fullKeys.add(k);
        }
      }
    }
  } catch {
    // Ignore storage enumeration errors in sandboxed environments
  }
  return Array.from(fullKeys);
}

function extractLocationErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { message?: string; error?: string } | undefined;
    if (typeof data?.message === 'string' && data.message.trim()) {
      return data.message.trim();
    }
    if (typeof data?.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
    if (error.code === 'ECONNABORTED') {
      return 'Location lookup timed out. Check your connection and try again.';
    }
    if (typeof error.message === 'string' && error.message.trim()) {
      return error.message.trim();
    }
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
}

async function buildPsgcHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  try {
    const tenant = resolveTenantContext();
    if (tenant.tenantSlug) headers['X-Tenant-Id'] = tenant.tenantSlug;
    if (tenant.facilitySlug) headers['X-Facility-Slug'] = tenant.facilitySlug;
    if (tenant.clinicId) headers['X-Clinic-Id'] = tenant.clinicId;
  } catch {
    // Tenant headers are optional for anonymous PSGC lookup endpoints.
  }
  try {
    await ensureFreshToken();
    const token = getAccessToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  } catch {
    // PSGC endpoints allow anonymous access; proceed without auth header on refresh failure.
  }
  return headers;
}

function normalizePsgcList(data: unknown): PsgcLocationDto[] {
  if (!Array.isArray(data)) return [];
  return data.map((item: any) => ({
    psgcCode: item.psgcCode || item.code || '',
    code: item.code || item.psgcCode || '',
    name: item.name || '',
    level: item.level || '',
    parentPsgcCode: item.parentPsgcCode ?? null,
    regionPsgc: item.regionPsgc ?? null,
    provincePsgc: item.provincePsgc ?? null,
    cityMunicipalityPsgc: item.cityMunicipalityPsgc ?? null,
    zipCode: item.zipCode ?? null,
  }));
}

async function requestPsgc(
  path: string,
  cacheKey: string,
  options?: PsgcRequestOptions,
): Promise<PsgcLocationDto[]> {
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.length > 0) return cached;

  const storageKey = `${LOCATION_STORAGE_PREFIX}${cacheKey}`;
  persistedKeys.add(cacheKey);
  try {
    const stored = await getSecureItem(storageKey);
    if (stored) {
      const parsed = JSON.parse(stored) as PsgcLocationDto[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        memoryCache.set(cacheKey, parsed);
        return parsed;
      }
    }
  } catch {
    // Proceed to network
  }

  const base = getApiBaseUrl();
  if (!base) {
    if (options?.throwOnError) {
      throw new Error('Clinic API endpoint is not configured.');
    }
    return [];
  }

  const url = joinApiUrl(ensureApiPrefix(base), path);
  const headers = await buildPsgcHeaders();

  try {
    const response = await axios.get(url, { headers, timeout: 10_000 });
    const envelope = response.data;
    const raw =
      envelope && typeof envelope === 'object' && 'data' in envelope && envelope.data
        ? envelope.data
        : envelope;
    const list = normalizePsgcList(raw);

    if (list.length > 0) {
      memoryCache.set(cacheKey, list);
      try {
        await setSecureItem(storageKey, JSON.stringify(list));
      } catch {
        // Safe to ignore storage write error
      }
    }
    return list;
  } catch (error) {
    if (options?.throwOnError) {
      throw new Error(
        extractLocationErrorMessage(
          error,
          'Unable to load Philippine location data. Check your connection and try again.',
        ),
      );
    }
    return [];
  }
}

export const locationService = {
  async getRegions(options?: PsgcRequestOptions): Promise<PsgcLocationDto[]> {
    return requestPsgc('/locations/psgc/regions', 'regions', options);
  },

  async getProvinces(regionPsgc: string, options?: PsgcRequestOptions): Promise<PsgcLocationDto[]> {
    if (!regionPsgc) return [];
    return requestPsgc(
      `/locations/psgc/provinces?regionPsgc=${encodeURIComponent(regionPsgc)}`,
      `provinces.${regionPsgc}`,
      options,
    );
  },

  async getCities(
    provincePsgc?: string | null,
    regionPsgc?: string | null,
    options?: PsgcRequestOptions,
  ): Promise<PsgcLocationDto[]> {
    const params = new URLSearchParams();
    if (provincePsgc) params.set('provincePsgc', provincePsgc);
    if (regionPsgc) params.set('regionPsgc', regionPsgc);
    const qs = params.toString();
    const cacheKey = `cities.${provincePsgc || ''}_${regionPsgc || ''}`;
    return requestPsgc(`/locations/psgc/cities${qs ? `?${qs}` : ''}`, cacheKey, options);
  },

  async getBarangays(
    cityMunicipalityPsgc: string,
    options?: PsgcRequestOptions,
  ): Promise<PsgcLocationDto[]> {
    if (!cityMunicipalityPsgc) return [];
    return requestPsgc(
      `/locations/psgc/barangays?cityMunicipalityPsgc=${encodeURIComponent(cityMunicipalityPsgc)}`,
      `barangays.${cityMunicipalityPsgc}`,
      options,
    );
  },

  async searchLocations(
    query: string,
    limit = 50,
    options?: PsgcRequestOptions,
  ): Promise<PsgcLocationDto[]> {
    if (!query || query.trim().length < 2) return [];
    const throwOnError = options?.throwOnError ?? true;
    const base = getApiBaseUrl();
    if (!base) {
      if (throwOnError) {
        throw new Error('Clinic API endpoint is not configured.');
      }
      return [];
    }

    const url = joinApiUrl(
      ensureApiPrefix(base),
      `/locations/psgc/search?q=${encodeURIComponent(query.trim())}&limit=${limit}`,
    );
    const headers = await buildPsgcHeaders();
    try {
      const response = await axios.get(url, { headers, timeout: 10_000 });
      const raw = response.data?.data ?? response.data;
      return normalizePsgcList(raw);
    } catch (error) {
      if (throwOnError) {
        throw new Error(
          extractLocationErrorMessage(
            error,
            'Unable to search Philippine locations. Check your connection and try again.',
          ),
        );
      }
      return [];
    }
  },

  clearCache(): void {
    memoryCache.clear();
    const keysToClear = collectStorageKeysToClear();
    persistedKeys.clear();
    for (const key of KNOWN_ROOT_KEYS) {
      persistedKeys.add(key);
    }
    for (const storageKey of keysToClear) {
      try {
        if (typeof deleteSecureItem === 'function') {
          void deleteSecureItem(storageKey).catch(() => {});
        } else {
          void setSecureItem(storageKey, '').catch(() => {});
        }
      } catch {
        // Safe to ignore storage delete error
      }
    }
  },
};
