import axios from 'axios';
import { buildUrlWithParams, joinApiUrl } from '@shared/safe';
import type { PsgcLocationDto } from '@shared/safe';
import { getApiBaseUrl } from '../config/appConfig';
import { storage } from '../../utils/storage';

const API_BASE = getApiBaseUrl();

const memoryCache = new Map<string, PsgcLocationDto[]>();
const geocodeCache = new Map<string, GeocodeLocationDto[]>();

export interface GeocodeLocationDto {
  displayName: string;
  name?: string | null;
  latitude: number;
  longitude: number;
}

async function getCached(key: string): Promise<PsgcLocationDto[] | null> {
  if (memoryCache.has(key)) {
    return memoryCache.get(key)!;
  }
  try {
    const raw = await storage.getItemAsync(`clinicez.patient.psgc.${key}`);
    if (raw) {
      const parsed = JSON.parse(raw) as PsgcLocationDto[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        memoryCache.set(key, parsed);
        return parsed;
      }
    }
  } catch {
    // Ignore storage read error
  }
  return null;
}

async function setCached(key: string, data: PsgcLocationDto[]): Promise<void> {
  memoryCache.set(key, data);
  try {
    await storage.setItemAsync(`clinicez.patient.psgc.${key}`, JSON.stringify(data));
  } catch {
    // Ignore storage write error
  }
}

export const locationService = {
  async getRegions(): Promise<PsgcLocationDto[]> {
    const key = 'regions';
    const cached = await getCached(key);
    if (cached) return cached;

    if (!API_BASE) return [];
    try {
      const res = await axios.get(joinApiUrl(API_BASE, '/locations/psgc/regions'), { timeout: 10_000 });
      const envelope = res.data;
      const data = envelope && typeof envelope === 'object' && 'data' in envelope ? envelope.data : envelope;
      if (Array.isArray(data)) {
        await setCached(key, data);
        return data;
      }
    } catch {
      // Return empty if endpoint unreachable
    }
    return [];
  },

  async getProvinces(regionPsgc?: string): Promise<PsgcLocationDto[]> {
    if (!regionPsgc) return [];
    const key = `provinces.${regionPsgc}`;
    const cached = await getCached(key);
    if (cached) return cached;

    if (!API_BASE) return [];
    try {
      const res = await axios.get(
        buildUrlWithParams(joinApiUrl(API_BASE, '/locations/psgc/provinces'), { regionPsgc }),
        { timeout: 10_000 },
      );
      const envelope = res.data;
      const data = envelope && typeof envelope === 'object' && 'data' in envelope ? envelope.data : envelope;
      if (Array.isArray(data)) {
        await setCached(key, data);
        return data;
      }
    } catch {
      // Fallback
    }
    return [];
  },

  async getCities(provincePsgc?: string, regionPsgc?: string): Promise<PsgcLocationDto[]> {
    const key = `cities.${provincePsgc ?? ''}.${regionPsgc ?? ''}`;
    const cached = await getCached(key);
    if (cached) return cached;

    if (!API_BASE) return [];
    try {
      const res = await axios.get(
        buildUrlWithParams(joinApiUrl(API_BASE, '/locations/psgc/cities'), {
          provincePsgc,
          regionPsgc,
        }),
        { timeout: 10_000 },
      );
      const envelope = res.data;
      const data = envelope && typeof envelope === 'object' && 'data' in envelope ? envelope.data : envelope;
      if (Array.isArray(data)) {
        await setCached(key, data);
        return data;
      }
    } catch {
      // Fallback
    }
    return [];
  },

  async getBarangays(cityMunicipalityPsgc: string): Promise<PsgcLocationDto[]> {
    if (!cityMunicipalityPsgc) return [];
    const key = `barangays.${cityMunicipalityPsgc}`;
    const cached = await getCached(key);
    if (cached) return cached;

    if (!API_BASE) return [];
    try {
      const res = await axios.get(
        buildUrlWithParams(joinApiUrl(API_BASE, '/locations/psgc/barangays'), {
          cityMunicipalityPsgc,
        }),
        { timeout: 10_000 },
      );
      const envelope = res.data;
      const data = envelope && typeof envelope === 'object' && 'data' in envelope ? envelope.data : envelope;
      if (Array.isArray(data)) {
        await setCached(key, data);
        return data;
      }
    } catch {
      // Fallback
    }
    return [];
  },

  async searchLocations(query: string, limit: number = 50): Promise<PsgcLocationDto[]> {
    if (!query || !API_BASE) return [];
    try {
      const res = await axios.get(
        buildUrlWithParams(joinApiUrl(API_BASE, '/locations/psgc/search'), { q: query, limit }),
        { timeout: 10_000 },
      );
      const envelope = res.data;
      const data = envelope && typeof envelope === 'object' && 'data' in envelope ? envelope.data : envelope;
      if (Array.isArray(data)) {
        return data;
      }
    } catch {
      // Fallback
    }
    return [];
  },

  async geocodePlace(query: string, limit: number = 5): Promise<GeocodeLocationDto[]> {
    const trimmed = query.trim();
    if (trimmed.length < 2 || !API_BASE) return [];
    const cacheKey = `${trimmed.toLowerCase()}::${limit}`;
    const cached = geocodeCache.get(cacheKey);
    if (cached) return cached;

    try {
      const res = await axios.get(
        buildUrlWithParams(joinApiUrl(API_BASE, '/locations/geocode'), { q: trimmed, limit }),
        { timeout: 6_000 },
      );
      const envelope = res.data;
      const data = envelope && typeof envelope === 'object' && 'data' in envelope ? envelope.data : envelope;
      if (Array.isArray(data)) {
        geocodeCache.set(cacheKey, data);
        return data;
      }
    } catch {
      // Fallback gracefully when geocode endpoint is unreachable
    }
    return [];
  },

  clearMemoryCache(): void {
    memoryCache.clear();
    geocodeCache.clear();
  },
};
