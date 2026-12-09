import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigation } from '@react-navigation/native';
import {
  SpotlightTourOverlay,
  TourProvider,
  useOptionalTour,
  type TourStorageAdapter,
  type TourTheme,
} from '@clinicez/guided-tour';
import { getActiveThemeState, subscribeActiveTheme } from '../../constants/theme';
import { useAuth } from '../../context/AuthContext';
import { useClinic } from '../../context/ClinicContext';
import { useThemeMode } from '../../context/ThemeModeContext';
import { getDeviceItem, setDeviceItem } from '../../utils/deviceStorage';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { buildClinicTours } from './clinicTours';
import ClinicTourHelpModal from './ClinicTourHelpModal';

const CHECKLIST_DISMISSED_KEY_PREFIX = 'clinicez.clinicChecklistDismissed.v1:';
const AUTO_START_DELAY_MS = 650;

const clinicTourStorage: TourStorageAdapter = {
  getItem: (key) => getDeviceItem(key),
  setItem: (key, value) => setDeviceItem(key, value),
  removeItem: (key) => setDeviceItem(key, null),
};

export interface ClinicTourContextValue {
  isHelpMenuOpen: boolean;
  openHelpMenu: () => void;
  closeHelpMenu: () => void;
  isChecklistDismissed: boolean;
  dismissChecklist: () => void;
  restoreChecklist: () => void;
}

const ClinicTourContext = createContext<ClinicTourContextValue | null>(null);

function useOptionalNavigation(): any {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useNavigation<any>();
  } catch {
    return null;
  }
}

function ClinicTourAutoStarter({
  enabled,
  userId,
}: {
  enabled: boolean;
  userId?: string | null;
}) {
  const tour = useOptionalTour();
  const attemptedScopeRef = useRef<string | null>(null);
  const startTour = tour?.startTour;
  const isHydrated = Boolean(tour?.isHydrated);
  const isActive = Boolean(tour?.isActive);
  const isWelcomePending = tour?.isTourPending('clinic-welcome') ?? false;

  useEffect(() => {
    if (!enabled || !userId || !isHydrated || !startTour || isActive) return undefined;
    if (attemptedScopeRef.current === userId) return undefined;
    if (!isWelcomePending) {
      attemptedScopeRef.current = userId;
      return undefined;
    }

    const timer = setTimeout(() => {
      attemptedScopeRef.current = userId;
      startTour('clinic-welcome');
    }, AUTO_START_DELAY_MS);

    return () => clearTimeout(timer);
  }, [enabled, userId, isHydrated, startTour, isActive, isWelcomePending]);

  return null;
}

export function ClinicTourProvider({ children }: { children: React.ReactNode }) {
  const { state: authState, user, permissions, can } = useAuth();
  const { facilityName } = useClinic();
  const { isDark } = useThemeMode();
  const { isWorkstation } = useBreakpoint();
  const navigation = useOptionalNavigation();

  const [isHelpMenuOpen, setIsHelpMenuOpen] = useState(false);
  const [activeThemeSnapshot, setActiveThemeSnapshot] = useState(() =>
    getActiveThemeState(),
  );

  useEffect(() => {
    setActiveThemeSnapshot(getActiveThemeState());
    return subscribeActiveTheme(() => {
      setActiveThemeSnapshot(getActiveThemeState());
    });
  }, []);

  const userScope = user?.id ?? 'anonymous';
  const checklistKey = `${CHECKLIST_DISMISSED_KEY_PREFIX}${userScope}`;

  const [isChecklistDismissed, setIsChecklistDismissed] = useState(() => {
    return getDeviceItem(checklistKey) === 'true';
  });

  useEffect(() => {
    setIsChecklistDismissed(getDeviceItem(checklistKey) === 'true');
  }, [checklistKey]);

  const dismissChecklist = useCallback(() => {
    setDeviceItem(checklistKey, 'true');
    setIsChecklistDismissed(true);
  }, [checklistKey]);

  const restoreChecklist = useCallback(() => {
    setDeviceItem(checklistKey, null);
    setIsChecklistDismissed(false);
  }, [checklistKey]);

  const openHelpMenu = useCallback(() => setIsHelpMenuOpen(true), []);
  const closeHelpMenu = useCallback(() => setIsHelpMenuOpen(false), []);

  const navigate = useCallback(
    (route: string, params?: Record<string, unknown>) => {
      try {
        navigation?.navigate?.(route, params);
      } catch {
        // Ignore if navigator is not mounted
      }
    },
    [navigation],
  );

  const tours = useMemo(
    () =>
      buildClinicTours({
        role: user?.roleName || user?.role || null,
        permissions,
        can,
        isWorkstation,
        facilityName,
        navigate,
      }),
    [user?.roleName, user?.role, permissions, can, isWorkstation, facilityName, navigate],
  );

  const tourTheme = useMemo<Partial<TourTheme>>(() => {
    const c = activeThemeSnapshot.resolvedColors;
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
      isDark,
    };
  }, [activeThemeSnapshot, isDark]);

  const isTourEnabled = authState === 'signedIn' && Boolean(user?.id);

  const clinicCtxValue = useMemo<ClinicTourContextValue>(
    () => ({
      isHelpMenuOpen,
      openHelpMenu,
      closeHelpMenu,
      isChecklistDismissed,
      dismissChecklist,
      restoreChecklist,
    }),
    [
      isHelpMenuOpen,
      openHelpMenu,
      closeHelpMenu,
      isChecklistDismissed,
      dismissChecklist,
      restoreChecklist,
    ],
  );

  return (
    <ClinicTourContext.Provider value={clinicCtxValue}>
      <TourProvider
        tours={tours}
        storage={clinicTourStorage}
        storageNamespace="clinicez.clinicTour"
        userScope={userScope}
        theme={tourTheme}
        isDark={isDark}
        enabled={isTourEnabled}
      >
        <ClinicTourAutoStarter enabled={isTourEnabled} userId={user?.id} />
        {children}
        <SpotlightTourOverlay />
        <ClinicTourHelpModal />
      </TourProvider>
    </ClinicTourContext.Provider>
  );
}

export function useOptionalClinicTour(): ClinicTourContextValue | null {
  return useContext(ClinicTourContext);
}

export function useClinicTour(): ClinicTourContextValue {
  const ctx = useContext(ClinicTourContext);
  if (!ctx) {
    throw new Error('useClinicTour must be used within a ClinicTourProvider');
  }
  return ctx;
}
