import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import {
  SpotlightTourOverlay,
  TourProvider,
  useOptionalTour,
  type TourStorageAdapter,
  type TourTheme,
} from '@clinicez/guided-tour';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useIsLocked, useResolvedNavAccess } from '../../hooks/useNavState';
import { navigationRef } from '../../navigation/Navigation';
import { storage } from '../../utils/storage';
import {
  buildPatientTours,
  shouldAutoStartPatientHomeTour,
} from './patientTours';

const AUTO_START_DELAY_MS = 650;
const WORKSTATION_MIN_WIDTH = 768;

const patientTourStorage: TourStorageAdapter = {
  getItem: (key) => storage.getItemAsync(key),
  setItem: (key, value) => storage.setItemAsync(key, value),
  removeItem: (key) => storage.deleteItemAsync(key),
};

export interface PatientTourContextValue {
  setHomeReady: (ready: boolean) => void;
  signalHomeReady: () => void;
  startHomeTour: () => void;
  startTourById: (tourId: string) => void;
  resetAllPatientTours: () => Promise<void>;
}

const PatientTourContext = createContext<PatientTourContextValue | null>(null);

function PatientTourBridge({
  isMainReady,
  isLocked,
  isHomeReady,
  userScope,
  children,
}: {
  isMainReady: boolean;
  isLocked: boolean;
  isHomeReady: boolean;
  userScope: string;
  children: React.ReactNode;
}) {
  const tour = useOptionalTour();
  const attemptedScopeRef = useRef<string | null>(null);

  const isHydrated = Boolean(tour?.isHydrated);
  const isActive = Boolean(tour?.isActive);
  const startTour = tour?.startTour;
  const resetAllTours = tour?.resetAllTours;
  const isPending = tour?.isTourPending('patient-home-tour') ?? false;

  useEffect(() => {
    if (isActive) return undefined;
    const ready = shouldAutoStartPatientHomeTour({
      isHydrated,
      isMainReady,
      isLocked,
      isHomeReady,
      isPending,
    });
    if (!ready || !startTour) {
      if (isHydrated && !isPending) {
        attemptedScopeRef.current = userScope;
      }
      return undefined;
    }
    if (attemptedScopeRef.current === userScope) return undefined;

    const timer = setTimeout(() => {
      attemptedScopeRef.current = userScope;
      startTour('patient-home-tour');
    }, AUTO_START_DELAY_MS);

    return () => clearTimeout(timer);
  }, [isHydrated, isMainReady, isLocked, isHomeReady, isPending, isActive, startTour, userScope]);

  const navigateToTab = useCallback(
    (tabName: 'HomeScreen' | 'RecordsScreen' | 'AppointmentsScreen') => {
      if (!navigationRef.isReady()) return;
      try {
        if (tabName === 'RecordsScreen') {
          (navigationRef as any).navigate('Main', {
            screen: 'BottomTabs',
            params: { screen: 'RecordsScreen', params: { screen: 'FilesBrowserScreen' } },
          });
        } else {
          (navigationRef as any).navigate('Main', {
            screen: 'BottomTabs',
            params: { screen: tabName },
          });
        }
      } catch {
        // Ignore if Main navigator is not active
      }
    },
    [],
  );

  const startHomeTour = useCallback(() => {
    navigateToTab('HomeScreen');
    setTimeout(() => {
      startTour?.('patient-home-tour', { force: true });
    }, 180);
  }, [navigateToTab, startTour]);

  const startTourById = useCallback(
    (tourId: string) => {
      setTimeout(() => {
        startTour?.(tourId, { force: true });
      }, 80);
    },
    [startTour],
  );

  const resetAllPatientTours = useCallback(async () => {
    attemptedScopeRef.current = null;
    await resetAllTours?.();
  }, [resetAllTours]);

  const existing = useContext(PatientTourContext);
  const merged = useMemo<PatientTourContextValue>(
    () => ({
      setHomeReady: existing?.setHomeReady ?? (() => {}),
      signalHomeReady: existing?.signalHomeReady ?? (() => {}),
      startHomeTour,
      startTourById,
      resetAllPatientTours,
    }),
    [existing?.setHomeReady, existing?.signalHomeReady, startHomeTour, startTourById, resetAllPatientTours],
  );

  return (
    <PatientTourContext.Provider value={merged}>
      {children}
      <SpotlightTourOverlay />
    </PatientTourContext.Provider>
  );
}

export function PatientTourProvider({ children }: { children: React.ReactNode }) {
  const appTheme = useAppTheme();
  const { width } = useWindowDimensions();
  const { internalPatientId, userId } = useAuth();
  const isLocked = useIsLocked();
  const navAccess = useResolvedNavAccess();

  const isMainReady =
    Platform.OS === 'web' ? navAccess.isMainReadyWeb : navAccess.isMainReady;
  const isWebWorkstation = Platform.OS === 'web' && width >= WORKSTATION_MIN_WIDTH;
  const userScope = internalPatientId ?? userId ?? 'anonymous';

  const [isHomeReady, setIsHomeReady] = useState(false);

  useEffect(() => {
    if (!isMainReady) {
      setIsHomeReady(false);
    }
  }, [isMainReady, userScope]);

  const setHomeReady = useCallback((ready: boolean) => {
    setIsHomeReady(ready);
  }, []);

  const signalHomeReady = useCallback(() => {
    setIsHomeReady(true);
  }, []);

  const navigateToHome = useCallback(() => {
    if (!navigationRef.isReady()) return;
    try {
      (navigationRef as any).navigate('Main', {
        screen: 'BottomTabs',
        params: { screen: 'HomeScreen' },
      });
    } catch {
      // Ignore
    }
  }, []);

  const navigateToRecords = useCallback(() => {
    if (!navigationRef.isReady()) return;
    try {
      (navigationRef as any).navigate('Main', {
        screen: 'BottomTabs',
        params: { screen: 'RecordsScreen', params: { screen: 'FilesBrowserScreen' } },
      });
    } catch {
      // Ignore
    }
  }, []);

  const navigateToAppointments = useCallback(() => {
    if (!navigationRef.isReady()) return;
    try {
      (navigationRef as any).navigate('Main', {
        screen: 'BottomTabs',
        params: { screen: 'AppointmentsScreen' },
      });
    } catch {
      // Ignore
    }
  }, []);

  const navigateToMessages = useCallback(() => {
    if (!navigationRef.isReady()) return;
    try {
      if (Platform.OS === 'web') {
        (navigationRef as any).navigate('Main', {
          screen: 'MessagesInboxScreen',
        });
      } else {
        (navigationRef as any).navigate('Main', {
          screen: 'BottomTabs',
          params: { screen: 'MessagesScreen' },
        });
      }
    } catch {
      // Ignore
    }
  }, []);

  const tours = useMemo(
    () =>
      buildPatientTours({
        isWebWorkstation,
        navigateToHome,
        navigateToRecords,
        navigateToAppointments,
        navigateToMessages,
      }),
    [
      isWebWorkstation,
      navigateToHome,
      navigateToRecords,
      navigateToAppointments,
      navigateToMessages,
    ],
  );

  const tourTheme = useMemo<Partial<TourTheme>>(() => {
    const c = appTheme.colors;
    return {
      overlay: c.overlay,
      surface: c.surface,
      border: c.border,
      text: c.text,
      textSecondary: c.textSecondary,
      textMuted: c.textMuted,
      primary: c.primary,
      onPrimary: c.onPrimary,
      primarySubtle: c.primarySubtle,
      primaryBorder: c.primaryBorder,
      surfaceSubtle: c.surfaceSubtle,
      shadow: c.shadow,
      warningBg: c.warningBg,
      warningBorder: c.warningBorder,
      warningText: c.warningText,
      isDark: appTheme.dark,
    };
  }, [appTheme]);

  const baseCtx = useMemo<PatientTourContextValue>(
    () => ({
      setHomeReady,
      signalHomeReady,
      startHomeTour: () => {},
      startTourById: () => {},
      resetAllPatientTours: async () => {},
    }),
    [setHomeReady, signalHomeReady],
  );

  return (
    <PatientTourContext.Provider value={baseCtx}>
      <TourProvider
        tours={tours}
        storage={patientTourStorage}
        storageNamespace="clinicez.patientTour"
        userScope={userScope}
        theme={tourTheme}
        isDark={appTheme.dark}
        enabled={isMainReady && !isLocked}
      >
        <PatientTourBridge
          isMainReady={isMainReady}
          isLocked={isLocked}
          isHomeReady={isHomeReady}
          userScope={userScope}
        >
          {children}
        </PatientTourBridge>
      </TourProvider>
    </PatientTourContext.Provider>
  );
}

export function useOptionalPatientTour(): PatientTourContextValue | null {
  return useContext(PatientTourContext);
}

export function usePatientTour(): PatientTourContextValue {
  const ctx = useContext(PatientTourContext);
  if (!ctx) {
    throw new Error('usePatientTour must be used within a PatientTourProvider');
  }
  return ctx;
}
