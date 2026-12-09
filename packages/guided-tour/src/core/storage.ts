import type { TourDefinition, TourPersistenceMap, TourPersistenceRecord } from './types';

export function buildTourStorageKey(namespace: string, userScope?: string | null): string {
  const cleanNs = (namespace || 'clinicez.tour').trim().replace(/\.+$/, '');
  const cleanScope = (userScope ?? '').trim() || 'anonymous';
  return `${cleanNs}.v1:${cleanScope}`;
}

export function parsePersistedTourState(raw: string | null | undefined): TourPersistenceMap {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: TourPersistenceMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const rec = value as Record<string, unknown>;
      const next: TourPersistenceRecord = {
        updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date(0).toISOString(),
      };
      if (typeof rec.completedVersion === 'number' && Number.isFinite(rec.completedVersion)) {
        next.completedVersion = rec.completedVersion;
      }
      if (typeof rec.dismissedVersion === 'number' && Number.isFinite(rec.dismissedVersion)) {
        next.dismissedVersion = rec.dismissedVersion;
      }
      clean[key] = next;
    }
    return clean;
  } catch {
    return {};
  }
}

export function serializePersistedTourState(state: TourPersistenceMap): string {
  return JSON.stringify(state);
}

export function isTourCompleted(
  tour: Pick<TourDefinition, 'id' | 'version'>,
  state: TourPersistenceMap,
): boolean {
  const record = state[tour.id];
  return (record?.completedVersion ?? 0) >= tour.version;
}

export function isTourDismissed(
  tour: Pick<TourDefinition, 'id' | 'version'>,
  state: TourPersistenceMap,
): boolean {
  const record = state[tour.id];
  return (record?.dismissedVersion ?? 0) >= tour.version;
}

export function isTourPending(
  tour: Pick<TourDefinition, 'id' | 'version'>,
  state: TourPersistenceMap,
): boolean {
  return !isTourCompleted(tour, state) && !isTourDismissed(tour, state);
}

export function markTourCompleted(
  state: TourPersistenceMap,
  tour: Pick<TourDefinition, 'id' | 'version'>,
  nowIso: string = new Date().toISOString(),
): TourPersistenceMap {
  const prev = state[tour.id];
  return {
    ...state,
    [tour.id]: {
      ...prev,
      completedVersion: Math.max(prev?.completedVersion ?? 0, tour.version),
      updatedAt: nowIso,
    },
  };
}

export function markTourDismissed(
  state: TourPersistenceMap,
  tour: Pick<TourDefinition, 'id' | 'version'>,
  nowIso: string = new Date().toISOString(),
): TourPersistenceMap {
  const prev = state[tour.id];
  return {
    ...state,
    [tour.id]: {
      ...prev,
      dismissedVersion: Math.max(prev?.dismissedVersion ?? 0, tour.version),
      updatedAt: nowIso,
    },
  };
}

export function resetTourState(
  state: TourPersistenceMap,
  tourId?: string,
): TourPersistenceMap {
  if (!tourId) return {};
  if (!(tourId in state)) return state;
  const next = { ...state };
  delete next[tourId];
  return next;
}
