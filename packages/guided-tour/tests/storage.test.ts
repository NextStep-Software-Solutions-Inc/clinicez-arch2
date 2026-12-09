import { describe, expect, it } from 'bun:test';
import {
  buildTourStorageKey,
  isTourCompleted,
  isTourDismissed,
  isTourPending,
  markTourCompleted,
  markTourDismissed,
  parsePersistedTourState,
  resetTourState,
  serializePersistedTourState,
} from '../src/core/storage';

describe('tour storage helpers', () => {
  const tourV1 = { id: 'clinic-welcome', version: 1 };
  const tourV2 = { id: 'clinic-welcome', version: 2 };

  it('builds user-scoped versioned keys', () => {
    expect(buildTourStorageKey('clinicez.clinicTour', 'staff-123')).toBe(
      'clinicez.clinicTour.v1:staff-123',
    );
    expect(buildTourStorageKey('clinicez.patientTour', null)).toBe(
      'clinicez.patientTour.v1:anonymous',
    );
  });

  it('recovers gracefully from malformed JSON', () => {
    expect(parsePersistedTourState(null)).toEqual({});
    expect(parsePersistedTourState('')).toEqual({});
    expect(parsePersistedTourState('{invalid-json')).toEqual({});
    expect(parsePersistedTourState('[]')).toEqual({});
    expect(parsePersistedTourState('{"bad": 123}')).toEqual({});
  });

  it('tracks pending -> completed -> version bump -> reset transitions', () => {
    let state = parsePersistedTourState(null);
    expect(isTourPending(tourV1, state)).toBe(true);
    expect(isTourCompleted(tourV1, state)).toBe(false);

    state = markTourCompleted(state, tourV1, '2026-12-09T00:00:00.000Z');
    const roundTripped = parsePersistedTourState(serializePersistedTourState(state));

    expect(isTourCompleted(tourV1, roundTripped)).toBe(true);
    expect(isTourPending(tourV1, roundTripped)).toBe(false);

    // Bumping tour version makes it pending again
    expect(isTourPending(tourV2, roundTripped)).toBe(true);
    expect(isTourCompleted(tourV2, roundTripped)).toBe(false);

    // Dismissing marks it dismissed without marking completed
    const dismissed = markTourDismissed(roundTripped, tourV2, '2026-12-09T01:00:00.000Z');
    expect(isTourDismissed(tourV2, dismissed)).toBe(true);
    expect(isTourPending(tourV2, dismissed)).toBe(false);
    expect(isTourCompleted(tourV2, dismissed)).toBe(false);

    // Resetting specific tour clears only that entry
    const withOther = markTourCompleted(dismissed, { id: 'clinic-queue', version: 1 });
    const resetOne = resetTourState(withOther, 'clinic-welcome');
    expect(isTourPending(tourV1, resetOne)).toBe(true);
    expect(isTourCompleted({ id: 'clinic-queue', version: 1 }, resetOne)).toBe(true);

    // Resetting all clears everything
    expect(resetTourState(withOther)).toEqual({});
  });
});
