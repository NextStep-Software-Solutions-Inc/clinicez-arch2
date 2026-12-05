import type { DirectoryClinicDto } from '../../services/api/homeApi';

export interface CoordinatesPair {
  lat: number;
  lng: number;
}

export interface SearchRadiusOption {
  value: number | null;
  label: string;
}

export const DEFAULT_SEARCH_RADIUS_KM = 50;
export const MIN_SEARCH_RADIUS_KM = 5;
export const MAX_SEARCH_RADIUS_KM = 100;
export const SEARCH_RADIUS_STEP_KM = 5;
export const SEARCH_RADIUS_ANY_SLIDER_VALUE = 105;

export const SEARCH_RADIUS_OPTIONS: ReadonlyArray<SearchRadiusOption> = [
  { value: 5, label: '5 km' },
  { value: 10, label: '10 km' },
  { value: 25, label: '25 km' },
  { value: 50, label: '50 km' },
  { value: 100, label: '100 km' },
  { value: null, label: 'Any' },
];

function snapClampedRadiusKm(value: number): number {
  const snapped = Math.round(value / SEARCH_RADIUS_STEP_KM) * SEARCH_RADIUS_STEP_KM;
  return Math.max(MIN_SEARCH_RADIUS_KM, Math.min(MAX_SEARCH_RADIUS_KM, snapped));
}

/** Maps a stored radius (`5..100` km or `null` for Any) onto the slider scale (`5..105`). */
export function radiusKmToSliderValue(radiusKm: number | null): number {
  if (radiusKm === null || !Number.isFinite(radiusKm)) {
    return SEARCH_RADIUS_ANY_SLIDER_VALUE;
  }
  return snapClampedRadiusKm(radiusKm);
}

/** Maps a slider stop (`5..105` in steps of 5) back to a clinic radius (`5..100` or `null`). */
export function sliderValueToRadiusKm(value: number): number | null {
  if (!Number.isFinite(value) || value >= SEARCH_RADIUS_ANY_SLIDER_VALUE) {
    return null;
  }
  return snapClampedRadiusKm(value);
}

export type LocationFilterState =
  | { mode: 'all' }
  | {
      mode: 'gps' | 'coords' | 'place';
      label: string;
      shortLabel: string;
      coords: CoordinatesPair;
      radiusKm: number | null;
    };

export type LocationDistanceSortMode = 'nearest' | 'farthest';

export type GpsPositionResult =
  | { ok: true; lat: number; lng: number }
  | {
      ok: false;
      code: 'UNSUPPORTED' | 'PERMISSION_DENIED' | 'UNAVAILABLE';
      message: string;
    };

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Resolves a clinic's numeric latitude/longitude coordinates when present. */
export function resolveClinicCoordinates(
  clinic: Pick<DirectoryClinicDto, 'latitude' | 'longitude'>,
): CoordinatesPair | null {
  const { latitude, longitude } = clinic;
  if (
    typeof latitude === 'number' &&
    Number.isFinite(latitude) &&
    typeof longitude === 'number' &&
    Number.isFinite(longitude)
  ) {
    return { lat: latitude, lng: longitude };
  }
  return null;
}

/** Computes great-circle distance in meters using the Haversine formula. */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);
  const a =
    sinHalfLat * sinHalfLat +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * sinHalfLng * sinHalfLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_METERS * c;
}

/** Computes great-circle distance in kilometers using the Haversine formula. */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  return haversineDistanceMeters(lat1, lng1, lat2, lng2) / 1000;
}

/** Resolves distance in meters from `referenceCoords` to the given clinic, or `null` when unavailable. */
export function resolveClinicDistanceMeters(
  clinic: Pick<DirectoryClinicDto, 'latitude' | 'longitude'>,
  referenceCoords: CoordinatesPair | null | undefined,
): number | null {
  if (!referenceCoords) return null;
  const clinicCoords = resolveClinicCoordinates(clinic);
  if (!clinicCoords) return null;
  return haversineDistanceMeters(
    referenceCoords.lat,
    referenceCoords.lng,
    clinicCoords.lat,
    clinicCoords.lng,
  );
}

/** Resolves distance in kilometers from `referenceCoords` to the given clinic, or `null` when unavailable. */
export function resolveClinicDistanceKm(
  clinic: Pick<DirectoryClinicDto, 'latitude' | 'longitude'>,
  referenceCoords: CoordinatesPair | null | undefined,
): number | null {
  const meters = resolveClinicDistanceMeters(clinic, referenceCoords);
  return meters === null ? null : meters / 1000;
}

/** Formats a meter distance into a concise patient-facing label (e.g. `< 50 m away`, `450 m away`, `4.6 km away`). */
export function formatDistanceLabel(distanceMeters: number | null | undefined): string | null {
  if (distanceMeters === null || distanceMeters === undefined || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return null;
  }
  if (distanceMeters < 50) {
    return '< 50 m away';
  }
  if (distanceMeters < 1000) {
    const meters = Math.round(distanceMeters / 10) * 10;
    if (meters < 1000) {
      return `${meters} m away`;
    }
  }
  const km = distanceMeters / 1000;
  if (km < 10) {
    return `${km.toFixed(1)} km away`;
  }
  return `${Math.round(km)} km away`;
}

/** Returns whether a clinic falls within the active origin and radar coverage radius. */
export function clinicMatchesLocationFilter(
  clinic: Pick<DirectoryClinicDto, 'latitude' | 'longitude'>,
  filter: LocationFilterState,
): boolean {
  if (filter.mode === 'all' || filter.radiusKm === null) {
    return true;
  }
  const distMeters = resolveClinicDistanceMeters(clinic, filter.coords);
  return distMeters !== null && distMeters <= filter.radiusKm * 1000;
}

/** Sorts clinics nearest-first or farthest-first relative to `referenceCoords`, keeping unpinned clinics last. */
export function sortClinicsByDistance(
  clinics: ReadonlyArray<DirectoryClinicDto>,
  sortMode: LocationDistanceSortMode,
  referenceCoords: CoordinatesPair | null | undefined,
  doctorCountByClinic?: ReadonlyMap<string, number>,
): DirectoryClinicDto[] {
  if (!referenceCoords) {
    return [...clinics];
  }

  const direction = sortMode === 'nearest' ? 1 : -1;
  return [...clinics].sort((a, b) => {
    const distA = resolveClinicDistanceMeters(a, referenceCoords);
    const distB = resolveClinicDistanceMeters(b, referenceCoords);

    if (distA === null && distB !== null) return 1;
    if (distA !== null && distB === null) return -1;

    if (distA !== null && distB !== null && Math.abs(distA - distB) > 1) {
      return (distA - distB) * direction;
    }

    const docsA = doctorCountByClinic?.get(a.id) ?? 0;
    const docsB = doctorCountByClinic?.get(b.id) ?? 0;
    if (docsA !== docsB) {
      return docsB - docsA;
    }

    return a.name.localeCompare(b.name);
  });
}

/** Parses direct decimal coordinate pairs such as `14.5547, 121.0244` or `8.36783 124.86631`. */
export function parseCoordinatesInput(raw: string): CoordinatesPair | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = /^(-?\d+(?:\.\d+)?)\s*(?:,|\s)\s*(-?\d+(?:\.\d+)?)$/.exec(trimmed);
  if (!match) return null;

  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  return { lat, lng };
}

/** Formats coordinates cleanly for UI display. */
export function formatCoordinatesLabel(lat: number, lng: number, precision = 4): string {
  const latHemisphere = lat >= 0 ? 'N' : 'S';
  const lngHemisphere = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(precision)}° ${latHemisphere}, ${Math.abs(lng).toFixed(precision)}° ${lngHemisphere}`;
}

/** Silently reads the device GPS position only when browser permission is already granted. */
export async function tryGetGrantedGpsPosition(timeoutMs = 5000): Promise<CoordinatesPair | null> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const permissions = nav?.permissions;
  if (!permissions || typeof permissions.query !== 'function') {
    return null;
  }

  try {
    const status = await permissions.query({ name: 'geolocation' as PermissionName });
    if (status.state !== 'granted') {
      return null;
    }
    const result = await requestCurrentGpsPosition(timeoutMs);
    return result.ok ? { lat: result.lat, lng: result.lng } : null;
  } catch {
    return null;
  }
}

/** Safely queries browser/device geolocation when supported without throwing. */
export async function requestCurrentGpsPosition(timeoutMs = 8000): Promise<GpsPositionResult> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const geo = nav?.geolocation;
  if (!geo || typeof geo.getCurrentPosition !== 'function') {
    return {
      ok: false,
      code: 'UNSUPPORTED',
      message: 'GPS location is not available on this device. Search a place or enter coordinates below.',
    };
  }

  return new Promise<GpsPositionResult>((resolve) => {
    geo.getCurrentPosition(
      (pos) => {
        resolve({
          ok: true,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      (err) => {
        if (err?.code === 1) {
          resolve({
            ok: false,
            code: 'PERMISSION_DENIED',
            message: 'Location permission was declined. Search a place or enter coordinates below.',
          });
          return;
        }
        resolve({
          ok: false,
          code: 'UNAVAILABLE',
          message: 'Unable to determine your GPS position right now. Search a place or enter coordinates below.',
        });
      },
      {
        enableHighAccuracy: false,
        timeout: timeoutMs,
        maximumAge: 120_000,
      },
    );
  });
}
