import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as ReactNative from 'react-native';

const rnUseWindowDimensions: (() => { width: number; height: number }) | undefined =
  (ReactNative as any).useWindowDimensions ??
  (ReactNative as any).default?.useWindowDimensions;

function useSafeWindowDimensions() {
  return typeof rnUseWindowDimensions === 'function'
    ? rnUseWindowDimensions()
    : { width: 1024, height: 768 };
}
import {
  buildTourStorageKey,
  isTourCompleted as checkTourCompleted,
  isTourPending as checkTourPending,
  markTourCompleted,
  markTourDismissed,
  parsePersistedTourState,
  resetTourState,
  serializePersistedTourState,
} from './core/storage';
import type {
  TourDefinition,
  TourPersistenceMap,
  TourStep,
  TourStorageAdapter,
  TourTargetRect,
  TourTheme,
} from './core/types';

export interface TargetRegistration {
  measure: () => Promise<TourTargetRect | null>;
  padding?: number;
  radius?: number;
}

export interface StartTourOptions {
  force?: boolean;
  startIndex?: number;
}

export interface TourContextValue {
  availableTours: TourDefinition[];
  activeTour: TourDefinition | null;
  activeStep: TourStep | null;
  activeStepIndex: number;
  totalSteps: number;
  isActive: boolean;
  isSampleModeActive: boolean;
  sampleBannerLabel: string;
  isHydrated: boolean;
  isMeasuring: boolean;
  targetRect: TourTargetRect | null;
  targetPadding: number | undefined;
  targetRadius: number | undefined;
  themeOverride: Partial<TourTheme> | undefined;
  isDark: boolean;
  startTour: (tourId: string, options?: StartTourOptions) => boolean;
  nextStep: () => void;
  prevStep: () => void;
  skipTour: () => void;
  completeTour: () => void;
  isTourCompleted: (tourId: string) => boolean;
  isTourPending: (tourId: string) => boolean;
  resetTour: (tourId?: string) => Promise<void>;
  resetAllTours: () => Promise<void>;
  registerTarget: (id: string, entry: TargetRegistration) => () => void;
}

const TourContext = createContext<TourContextValue | null>(null);

export interface TourProviderProps {
  tours: TourDefinition[];
  storage: TourStorageAdapter;
  storageNamespace?: string;
  userScope?: string | null;
  theme?: Partial<TourTheme>;
  isDark?: boolean;
  enabled?: boolean;
  onTourComplete?: (tourId: string) => void;
  onTourSkip?: (tourId: string, stepId: string) => void;
  children: React.ReactNode;
}

const MAX_MEASURE_ATTEMPTS = 20;
const MEASURE_RETRY_DELAY_MS = 60;
const DEFAULT_SAMPLE_BANNER_LABEL = 'Sample Preview Data · Not saved to real records';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidRect(rect: TourTargetRect | null | undefined): rect is TourTargetRect {
  return Boolean(
    rect &&
      Number.isFinite(rect.x) &&
      Number.isFinite(rect.y) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0,
  );
}

export function TourProvider({
  tours,
  storage,
  storageNamespace = 'clinicez.tour',
  userScope,
  theme,
  isDark = false,
  enabled = true,
  onTourComplete,
  onTourSkip,
  children,
}: TourProviderProps) {
  const { width: viewportWidth, height: viewportHeight } = useSafeWindowDimensions();
  const targetsRef = useRef<Map<string, TargetRegistration>>(new Map());
  const storageKey = useMemo(
    () => buildTourStorageKey(storageNamespace, userScope),
    [storageNamespace, userScope],
  );

  const [persistenceState, setPersistenceState] = useState<TourPersistenceMap>({});
  const [isHydrated, setIsHydrated] = useState(false);

  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [targetRect, setTargetRect] = useState<TourTargetRect | null>(null);
  const [targetPadding, setTargetPadding] = useState<number | undefined>(undefined);
  const [targetRadius, setTargetRadius] = useState<number | undefined>(undefined);
  const [isMeasuring, setIsMeasuring] = useState(false);
  const resolveRunRef = useRef(0);

  // Hydrate persisted state whenever storageKey changes (e.g. account switch).
  useEffect(() => {
    let active = true;
    setIsHydrated(false);
    setActiveTourId(null);
    setStepIndex(0);
    setTargetRect(null);

    Promise.resolve(storage.getItem(storageKey))
      .then((raw) => {
        if (!active) return;
        setPersistenceState(parsePersistedTourState(raw));
        setIsHydrated(true);
      })
      .catch(() => {
        if (!active) return;
        setPersistenceState({});
        setIsHydrated(true);
      });

    return () => {
      active = false;
    };
  }, [storage, storageKey]);

  const persistState = useCallback(
    async (next: TourPersistenceMap) => {
      setPersistenceState(next);
      try {
        await storage.setItem(storageKey, serializePersistedTourState(next));
      } catch {
        // Ignore storage errors so UI state never crashes
      }
    },
    [storage, storageKey],
  );

  const toursById = useMemo(() => {
    const map = new Map<string, TourDefinition>();
    for (const tour of tours) {
      map.set(tour.id, tour);
    }
    return map;
  }, [tours]);

  const activeTour = useMemo(
    () => (activeTourId ? toursById.get(activeTourId) ?? null : null),
    [activeTourId, toursById],
  );

  const activeStep = useMemo(() => {
    if (!activeTour) return null;
    return activeTour.steps[stepIndex] ?? null;
  }, [activeTour, stepIndex]);

  const completeTour = useCallback(() => {
    const tour = activeTourId ? toursById.get(activeTourId) ?? null : null;
    resolveRunRef.current += 1;
    setActiveTourId(null);
    setStepIndex(0);
    setTargetRect(null);
    setIsMeasuring(false);
    if (tour) {
      const next = markTourCompleted(persistenceState, tour);
      void persistState(next);
      onTourComplete?.(tour.id);
    }
  }, [activeTourId, toursById, persistenceState, persistState, onTourComplete]);

  const skipTour = useCallback(() => {
    const tour = activeTourId ? toursById.get(activeTourId) ?? null : null;
    const step = tour?.steps[stepIndex] ?? null;
    resolveRunRef.current += 1;
    setActiveTourId(null);
    setStepIndex(0);
    setTargetRect(null);
    setIsMeasuring(false);
    if (tour) {
      const next = markTourDismissed(persistenceState, tour);
      void persistState(next);
      onTourSkip?.(tour.id, step?.id ?? '');
    }
  }, [activeTourId, stepIndex, toursById, persistenceState, persistState, onTourSkip]);

  const startTour = useCallback(
    (tourId: string, options?: StartTourOptions): boolean => {
      if (!enabled) return false;
      const tour = toursById.get(tourId);
      if (!tour || tour.steps.length === 0) return false;
      if (!options?.force && !checkTourPending(tour, persistenceState)) {
        return false;
      }
      const startIdx = Math.min(
        Math.max(0, options?.startIndex ?? 0),
        tour.steps.length - 1,
      );
      setDirection(1);
      setActiveTourId(tour.id);
      setStepIndex(startIdx);
      return true;
    },
    [enabled, toursById, persistenceState],
  );

  const nextStep = useCallback(() => {
    if (!activeTour) return;
    if (stepIndex + 1 >= activeTour.steps.length) {
      completeTour();
      return;
    }
    setDirection(1);
    setStepIndex((prev) => prev + 1);
  }, [activeTour, stepIndex, completeTour]);

  const prevStep = useCallback(() => {
    if (!activeTour) return;
    if (stepIndex <= 0) return;
    setDirection(-1);
    setStepIndex((prev) => Math.max(0, prev - 1));
  }, [activeTour, stepIndex]);

  const isTourCompleted = useCallback(
    (tourId: string): boolean => {
      const tour = toursById.get(tourId);
      if (!tour) return false;
      return checkTourCompleted(tour, persistenceState);
    },
    [toursById, persistenceState],
  );

  const isTourPending = useCallback(
    (tourId: string): boolean => {
      const tour = toursById.get(tourId);
      if (!tour) return false;
      return checkTourPending(tour, persistenceState);
    },
    [toursById, persistenceState],
  );

  const resetTour = useCallback(
    async (tourId?: string) => {
      const next = resetTourState(persistenceState, tourId);
      await persistState(next);
    },
    [persistenceState, persistState],
  );

  const resetAllTours = useCallback(async () => {
    setPersistenceState({});
    try {
      if (storage.removeItem) {
        await storage.removeItem(storageKey);
      } else {
        await storage.setItem(storageKey, serializePersistedTourState({}));
      }
    } catch {
      // Ignore storage errors
    }
  }, [storage, storageKey]);

  const registerTarget = useCallback((id: string, entry: TargetRegistration) => {
    targetsRef.current.set(id, entry);
    return () => {
      const current = targetsRef.current.get(id);
      if (current === entry) {
        targetsRef.current.delete(id);
      }
    };
  }, []);

  // Resolve and measure the active step target whenever activeTour, stepIndex, enabled, or viewport changes.
  useEffect(() => {
    if (!enabled || !activeTour || !activeStep) {
      setTargetRect(null);
      setIsMeasuring(false);
      return;
    }

    const runId = ++resolveRunRef.current;
    let cancelled = false;

    const resolveStep = async () => {
      setIsMeasuring(true);
      try {
        if (activeStep.onBeforeEnter) {
          await activeStep.onBeforeEnter();
        }
      } catch {
        // Proceed gracefully even if navigation callback throws
      }

      if (cancelled || resolveRunRef.current !== runId) return;

      if (!activeStep.targetId) {
        setTargetRect(null);
        setTargetPadding(activeStep.spotlightPadding);
        setTargetRadius(activeStep.spotlightRadius);
        setIsMeasuring(false);
        return;
      }

      let measured: TourTargetRect | null = null;
      let entry: TargetRegistration | undefined;

      for (let attempt = 0; attempt < MAX_MEASURE_ATTEMPTS; attempt++) {
        if (cancelled || resolveRunRef.current !== runId) return;
        entry = targetsRef.current.get(activeStep.targetId);
        if (entry) {
          try {
            const candidate = await entry.measure();
            if (isValidRect(candidate)) {
              measured = candidate;
              break;
            }
          } catch {
            // Retry on next tick
          }
        }
        await sleep(MEASURE_RETRY_DELAY_MS);
      }

      if (cancelled || resolveRunRef.current !== runId) return;

      if (!measured && activeStep.skipIfMissing) {
        if (direction === -1) {
          if (stepIndex > 0) {
            setStepIndex((prev) => Math.max(0, prev - 1));
          } else {
            setTargetRect(null);
            setIsMeasuring(false);
          }
        } else if (stepIndex + 1 < activeTour.steps.length) {
          setStepIndex((prev) => prev + 1);
        } else {
          completeTour();
        }
        return;
      }

      setTargetRect(measured);
      setTargetPadding(activeStep.spotlightPadding ?? entry?.padding);
      setTargetRadius(activeStep.spotlightRadius ?? entry?.radius);
      setIsMeasuring(false);
    };

    void resolveStep();

    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    activeTour,
    activeStep,
    stepIndex,
    direction,
    viewportWidth,
    viewportHeight,
    completeTour,
  ]);

  const isActive = Boolean(enabled && activeTour && activeStep);
  const isSampleModeActive = Boolean(
    isActive && (activeStep?.sampleMode ?? activeTour?.sampleMode),
  );
  const sampleBannerLabel =
    activeStep?.sampleBannerLabel ??
    activeTour?.sampleBannerLabel ??
    DEFAULT_SAMPLE_BANNER_LABEL;

  const value = useMemo<TourContextValue>(
    () => ({
      availableTours: tours,
      activeTour,
      activeStep,
      activeStepIndex: stepIndex,
      totalSteps: activeTour?.steps.length ?? 0,
      isActive,
      isSampleModeActive,
      sampleBannerLabel,
      isHydrated,
      isMeasuring,
      targetRect,
      targetPadding,
      targetRadius,
      themeOverride: theme,
      isDark,
      startTour,
      nextStep,
      prevStep,
      skipTour,
      completeTour,
      isTourCompleted,
      isTourPending,
      resetTour,
      resetAllTours,
      registerTarget,
    }),
    [
      tours,
      activeTour,
      activeStep,
      stepIndex,
      isActive,
      isSampleModeActive,
      sampleBannerLabel,
      isHydrated,
      isMeasuring,
      targetRect,
      targetPadding,
      targetRadius,
      theme,
      isDark,
      startTour,
      nextStep,
      prevStep,
      skipTour,
      completeTour,
      isTourCompleted,
      isTourPending,
      resetTour,
      resetAllTours,
      registerTarget,
    ],
  );

  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

export function useOptionalTour(): TourContextValue | null {
  return useContext(TourContext);
}

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) {
    throw new Error('useTour must be used within a TourProvider');
  }
  return ctx;
}
