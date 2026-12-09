import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigation, navigationRef } from './navigation/Navigation';
import { linking } from './navigation/linking';
import {
  capturePendingDeepLinkFromWindow,
  consumePendingRedirectPath,
  extractMainDeepLinkPath,
  getPendingRedirectPath,
  isNavigationStateAtPath,
  resolvePendingRedirectTarget,
  setPendingRedirectPath,
} from './navigation/pendingRedirect';
import WebShell from 'components/ui/WebShell';
import { useOTAUpdate } from 'hooks/useOTAUpdate';
import { ThemeProvider } from "@react-navigation/native";
import { useFonts } from 'expo-font';
import { ActivityIndicator, ColorValue, Linking, Platform, StyleSheet, View } from 'react-native';
import { AppThemeProvider, useAppTheme } from 'contexts/ThemeContext';
import { buildNavigationTheme } from './constants/navigationTheme';
import { fontAssets, setCustomFontsAvailable } from './constants/fonts';
import { clinicalEmpathyFontAssets } from './constants/clinicalEmpathyFonts';
import { setClinicalEmpathyFontsAvailable } from './constants/clinicalEmpathy';
import { lightTheme } from './constants/theme';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { AuthProvider, useAuth } from 'contexts/AuthContext';
import CustomAlertModal from 'components/ui/CustomAlertModal';
import DialogHost from 'components/ui/DialogHost';
import GlobalUiTooltip from 'components/ui/GlobalUiTooltip';
import { OnboardingProvider } from 'contexts/OnboardingContext';
import { AppearanceProvider } from 'contexts/AppearanceContext';
import { NotificationProvider } from 'contexts/NotificationContext';
import { ClerkProvider, useUser } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { resourceCache } from '@clerk/expo/resource-cache'
import DatabaseProvider from 'components/DatabaseProvider';
import SyncManager from 'components/SyncManager';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { OfflineAlertProvider } from 'contexts/OfflineAlertContext';
import { useIsLocked, useIsMainReady, useResolvedNavAccess } from 'hooks/useNavState';
import SessionExpiredBanner from 'components/auth/SessionExpiredBanner';
import LoadingScreen from './navigation/screens/Loading.screen';
import { getApiBaseUrl, getClerkPublishableKey } from './services/config/appConfig';
import LockScreen from './navigation/screens/Lock.screen';
import UnlockScreen from './navigation/screens/Unlock.screen';
import * as ExpoNotifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { ErrorBoundary } from 'components/ui/ErrorBoundary';
import { VercelInsights } from 'components/analytics/VercelInsights';
import { scheduleLocalNotification } from 'services/notifications/notificationService';
import { PrivacyProvider } from 'contexts/PrivacyContext';
import { CommsProvider } from '@clinicez/comms-sdk';
import { communicationsService } from 'services/comms/communicationsService';
import { PatientTourProvider } from 'components/tour';

// ─── Background notification task ─────────────────────────────────────────────
// This task runs when a push notification is received while the app is
// killed or in the background. It lets the OS deliver the notification
// and keeps the notification handler available at the module level.
// Note: on iOS the task only fires when the app is woken by a background
// push (content-available: 1). Android handles background delivery via FCM
// without needing this task.
const BACKGROUND_NOTIFICATION_TASK = 'BACKGROUND_NOTIFICATION_TASK';

if (Platform.OS !== 'web') {
  interface BackgroundNotificationPayload {
    notification?: {
      request?: {
        content?: {
          data?: Record<string, unknown>;
        };
      };
    };
  }

  TaskManager.defineTask(BACKGROUND_NOTIFICATION_TASK, async ({ data, error }) => {
    if (error) {
      console.error('[BackgroundNotification] Task error:', error);
      return;
    }
    
    const payload = data as BackgroundNotificationPayload | undefined;
    const raw = payload?.notification?.request?.content;
    if (!raw) return;
    
    const rawData = raw.data;
    
    // If a silent push contains title/body inside the data payload (significant change),
    // we wake up and display it as a local follow-up notification.
    if (typeof rawData?.title === 'string' && typeof rawData?.body === 'string') {
      await scheduleLocalNotification(
        rawData.title,
        rawData.body,
        rawData,
        null // Trigger immediately
      );
    }
  });

  // Show banners, sounds, and badges while app is in foreground
  ExpoNotifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });

  // Register the background task so expo-notifications knows to wake it.
  // Must be called before the app renders (module level).
  ExpoNotifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK).catch(
    // Swallow the error — on Expo Go / simulators this will throw because
    // background tasks are not supported; it is safe to ignore.
    () => { },
  );
}

if (Platform.OS === 'web' && typeof window !== 'undefined') {
  // Capture any deep-link target (e.g. /appointments) before React Navigation mounts
  // or redirects unauthenticated visitors to Onboarding/Auth.
  capturePendingDeepLinkFromWindow(linking.config);

  if (typeof document !== 'undefined' && !document.querySelector('link[rel="manifest"]')) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/manifest.json';
    document.head.appendChild(link);
  }

  if ('serviceWorker' in navigator && process.env.NODE_ENV !== 'test') {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          // Registration successful
        })
        .catch((err) => {
          console.error('[SW] Service Worker registration failed:', err);
        });
    });
  }
}

const publishableKey = getClerkPublishableKey();

function LockOverlay({ backgroundColor }: { backgroundColor: ColorValue }) {
  const isLocked = useIsLocked();
  const [screen, setScreen] = useState<'locked' | 'unlock'>('locked');

  useEffect(() => {
    if (!isLocked) setScreen('locked');
  }, [isLocked]);

  if (!isLocked) return null;

  return (
    <View style={[styles.lockOverlay, { backgroundColor }]}>
      {screen === 'unlock' ? <UnlockScreen /> : <LockScreen onUnlockPress={() => setScreen('unlock')} />}
    </View>
  );
}

function OTAUpdater() {
  useOTAUpdate();
  return null;
}

function NativeSessionExpiredBanner() {
  const isMainReady = useIsMainReady();
  const isLocked = useIsLocked();
  const { isSessionExpired } = useAuth();
  const insets = useSafeAreaInsets();

  if (Platform.OS === 'web' || !isMainReady || isLocked || !isSessionExpired) {
    return null;
  }

  return <SessionExpiredBanner topInset={insets.top} />;
}

function AppWithTheme() {
  const theme = useAppTheme();
  const {
    showUserNotFoundAlert,
    setShowUserNotFoundAlert,
    userId,
    logout,
    getToken,
    internalPatientId,
    isReauthenticating,
  } = useAuth();
  const { user } = useUser();
  const navAccess = useResolvedNavAccess();
  const isMainReadyForPlatform =
    Platform.OS === 'web' ? navAccess.isMainReadyWeb : navAccess.isMainReady;
  const isUnauthenticatedForPlatform =
    Platform.OS === 'web' ? navAccess.isUnauthenticatedWeb : navAccess.isInAuthFlow;

  // Defer mounting Navigation until initial hydration finishes so `useLinking`
  // never overwrites an incoming web deep-link (e.g. `/appointments`) with `/loading`.
  const [hasCompletedInitialBoot, setHasCompletedInitialBoot] = useState(!navAccess.isAppLoading);
  const [isNavReady, setIsNavReady] = useState(false);
  const [navStateTick, setNavStateTick] = useState(0);
  const hasRedirectedToLoginRef = useRef(false);

  useEffect(() => {
    if (!navAccess.isAppLoading && !hasCompletedInitialBoot) {
      setHasCompletedInitialBoot(true);
    }
  }, [navAccess.isAppLoading, hasCompletedInitialBoot]);

  // Capture native deep links received before Main is accessible (e.g. cold boot while signed out).
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const recordNativeUrl = (url: string | null) => {
      if (!url || isMainReadyForPlatform) return;
      const extracted = extractMainDeepLinkPath(url, linking.config);
      if (extracted) {
        setPendingRedirectPath(extracted);
      }
    };

    Linking.getInitialURL().then(recordNativeUrl).catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => recordNativeUrl(url));
    return () => sub.remove();
  }, [isMainReadyForPlatform]);

  // Redirect unauthenticated deep-link visitors directly to Login once on web,
  // and replay the pending Main deep-link as soon as Main becomes mounted and ready.
  useEffect(() => {
    if (!hasCompletedInitialBoot || navAccess.isAppLoading || !isNavReady || !navigationRef.isReady()) {
      return;
    }

    const rootState = navigationRef.getRootState();
    const routeNames = rootState?.routeNames ?? [];

    if (isMainReadyForPlatform) {
      hasRedirectedToLoginRef.current = false;
      if (!routeNames.includes('Main')) return;

      const pendingPath = getPendingRedirectPath();
      if (!pendingPath) return;

      const targetPath = consumePendingRedirectPath();
      if (!targetPath) return;

      if (isNavigationStateAtPath(rootState, targetPath, linking.config, linking.getPathFromState)) {
        return;
      }

      const target = resolvePendingRedirectTarget(targetPath, linking.config);
      if (!target) return;

      if (target.action) {
        navigationRef.dispatch(target.action);
      } else {
        navigationRef.resetRoot(target.state as any);
      }
      return;
    }

    if (
      Platform.OS === 'web' &&
      isUnauthenticatedForPlatform &&
      !isReauthenticating &&
      !hasRedirectedToLoginRef.current &&
      getPendingRedirectPath() &&
      routeNames.includes('Auth')
    ) {
      hasRedirectedToLoginRef.current = true;
      const activeRootRoute = rootState?.routes?.[rootState.index ?? 0]?.name;
      if (activeRootRoute !== 'Auth') {
        navigationRef.navigate('Auth', { screen: 'Login' });
      }
    }
  }, [
    hasCompletedInitialBoot,
    navAccess.isAppLoading,
    isNavReady,
    navStateTick,
    isMainReadyForPlatform,
    isUnauthenticatedForPlatform,
    isReauthenticating,
  ]);

  const selectedTheme = useMemo(() => buildNavigationTheme(theme), [theme]);

  const getCommsTicket = useCallback(async () => {
    return communicationsService.getCommsTicket(getToken);
  }, [getToken]);

  const handleNavReady = useCallback(() => {
    setIsNavReady(true);
    setNavStateTick((t) => t + 1);
  }, []);

  const handleNavStateChange = useCallback(() => {
    setNavStateTick((t) => t + 1);
  }, []);

  return (
    <>
      <StatusBar style={theme.dark ? 'light' : 'dark'} />
      <SyncManager />
      <NotificationProvider>
        <BottomSheetModalProvider>
          <ThemeProvider value={selectedTheme}>
            <OfflineAlertProvider>
              <PrivacyProvider>
                <CommsProvider
                  baseUrl={getApiBaseUrl()}
                  getCommsTicket={getCommsTicket}
                  tenantId="patient-home"
                  facilityId="patient-portal"
                  staffId={internalPatientId ?? userId ?? 'patient'}
                  staffDisplayName={user?.fullName ?? 'Patient'}
                  options={{ autoConnect: false }}
                >
                  <PatientTourProvider>
                    <WebShell>
                      <NativeSessionExpiredBanner />
                      {!hasCompletedInitialBoot ? (
                        <LoadingScreen />
                      ) : (
                        <Navigation
                          ref={navigationRef}
                          theme={selectedTheme}
                          linking={linking}
                          onReady={handleNavReady}
                          onStateChange={handleNavStateChange}
                        />
                      )}
                      <LockOverlay backgroundColor={selectedTheme.colors.background} />
                    </WebShell>
                  </PatientTourProvider>
                  <DialogHost />
                  <GlobalUiTooltip />
                  <CustomAlertModal
                    visible={showUserNotFoundAlert}
                    title="Profile Setup Incomplete"
                    message="We could not find a health profile linked to this account yet. Please sign out and try again when connected, or contact clinic support."
                    buttonText="Sign Out"
                    iconName="alert"
                    onClose={async () => {
                      setShowUserNotFoundAlert(false);
                      await logout();
                    }}
                  />
                </CommsProvider>
              </PrivacyProvider>
            </OfflineAlertProvider>
          </ThemeProvider>
        </BottomSheetModalProvider>
      </NotificationProvider>
    </>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    ...fontAssets,
    ...clinicalEmpathyFontAssets,
  });

  // If the typeface fails to load, fall back to the system font instead of rendering
  // text against missing font families.
  if (fontError) {
    setCustomFontsAvailable(false);
    setClinicalEmpathyFontsAvailable(false);
  }

  if (!fontsLoaded && !fontError) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator size="large" color={lightTheme.colors.primary} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ClerkProvider
          publishableKey={publishableKey}
          tokenCache={Platform.OS !== 'web' ? tokenCache : undefined}
          __experimental_resourceCache={Platform.OS !== 'web' ? resourceCache : undefined}
        >
          <AppearanceProvider>
            <AppThemeProvider>
              <DatabaseProvider>
                <OnboardingProvider>
                  <AuthProvider>
                    <OTAUpdater />
                    <ErrorBoundary>
                      <AppWithTheme />
                    </ErrorBoundary>
                  </AuthProvider>
                </OnboardingProvider>
              </DatabaseProvider>
            </AppThemeProvider>
          </AppearanceProvider>
        </ClerkProvider>
      </GestureHandlerRootView>
      <VercelInsights />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: lightTheme.colors.background,
  },
  lockOverlay: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 1000,
  },
});
