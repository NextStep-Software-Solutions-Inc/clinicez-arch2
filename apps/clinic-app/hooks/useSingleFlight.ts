import { useCallback, useMemo, useRef, useState } from 'react';

export interface SingleFlightController {
  isLocked: () => boolean;
  run: <T>(fn: () => Promise<T>, onStateChange?: (busy: boolean) => void) => Promise<T | undefined>;
}

export function createSingleFlightController(): SingleFlightController {
  let locked = false;

  return {
    isLocked: () => locked,
    run: async <T>(fn: () => Promise<T>, onStateChange?: (busy: boolean) => void): Promise<T | undefined> => {
      if (locked) {
        return undefined;
      }
      locked = true;
      onStateChange?.(true);
      try {
        return await fn();
      } finally {
        locked = false;
        onStateChange?.(false);
      }
    },
  };
}

export interface LatestRequestController {
  nextToken: () => number;
  isLatest: (token: number) => boolean;
  invalidate: () => void;
}

export function createLatestRequestController(): LatestRequestController {
  let seq = 0;

  return {
    nextToken: () => {
      seq += 1;
      return seq;
    },
    isLatest: (token: number) => token === seq,
    invalidate: () => {
      seq += 1;
    },
  };
}

/**
 * Synchronous single-flight execution guard for submit/mutation actions.
 * Prevents double-click and rapid Enter-key race conditions even across
 * pre-flight async checks that happen before React state re-renders.
 */
export function useSingleFlight() {
  const controllerRef = useRef<SingleFlightController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createSingleFlightController();
  }
  const [busy, setBusy] = useState(false);

  const run = useCallback(async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    return controllerRef.current!.run(fn, setBusy);
  }, []);

  return useMemo(
    () => ({
      busy,
      isLocked: controllerRef.current!.isLocked,
      run,
    }),
    [busy, run]
  );
}

/**
 * Monotonic request sequence guard to discard stale out-of-order async responses.
 */
export function useLatestRequest() {
  const controllerRef = useRef<LatestRequestController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createLatestRequestController();
  }

  const nextToken = useCallback(() => controllerRef.current!.nextToken(), []);
  const isLatest = useCallback((token: number) => controllerRef.current!.isLatest(token), []);
  const invalidate = useCallback(() => controllerRef.current!.invalidate(), []);

  return useMemo(
    () => ({ nextToken, isLatest, invalidate }),
    [nextToken, isLatest, invalidate]
  );
}
