import { useCallback, useRef, useState } from 'react';

/**
 * Tracks independent loading/busy state per button or action key so clicking one
 * action (e.g. Export PDF) never triggers loading/disabled state on sibling buttons
 * (e.g. Print, Export Excel, or other rows).
 */
export function useIsolatedActionState() {
  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const busyRef = useRef<Record<string, boolean>>({});

  const isBusy = useCallback((key: string): boolean => Boolean(busyMap[key]), [busyMap]);

  const runAction = useCallback(
    async <T,>(key: string, action: () => Promise<T>): Promise<T | undefined> => {
      if (busyRef.current[key]) return undefined;
      busyRef.current[key] = true;
      setBusyMap((prev) => ({ ...prev, [key]: true }));
      try {
        return await action();
      } finally {
        delete busyRef.current[key];
        setBusyMap((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [],
  );

  return { isBusy, runAction, busyMap };
}
