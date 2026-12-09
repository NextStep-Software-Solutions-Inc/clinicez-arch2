import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { DeviceEventEmitter } from 'react-native';
import { useAuth } from 'contexts/AuthContext';
import {
  getUnreadCount,
  NOTIFICATIONS_CHANGED_EVENT,
  syncNotificationsFromBackend,
} from 'services/notifications/notificationService';
import {
  syncPreferencesFromBackend,
  type isNotificationEnabled as isNotificationEnabledType,
} from 'services/notifications/notificationPreferencesService';
import {
  IN_APP_BANNER_EVENT,
  navigateFromNotificationData,
  NEW_REMOTE_NOTIFICATIONS_EVENT,
  type InAppBannerPayload,
} from 'services/notifications/notificationRouting';
import type InAppNotificationBannerType from 'components/notifications/InAppNotificationBanner';
import { registerDeviceSessionOnBackend } from 'services/api/sessionsApi';
import { getDeviceLabel, getOrCreateDeviceId } from 'services/devices/deviceIdentity';
import { DOCUMENTS_SYNCED_EVENT } from 'services/sync/documentsSyncService';

/**
 * Web notification context.
 *
 * Pulls notifications from the backend (poll + on window focus) into the local
 * store, surfaces live in-app toast banners and Web Notification API / Service Worker
 * alerts for newly arrived items, and keeps browser permission state interactive.
 */

export type WebPermissionStatus = 'granted' | 'denied' | 'undetermined';

export interface NotificationContextValue {
  unreadCount: number;
  permissionStatus: WebPermissionStatus;
  pushToken: string | null;
  /** Re-sync from the backend and re-count unread notifications. */
  refreshNotifications: () => void;
  /** Prompts the browser Notification API for permission when supported. */
  requestPermissions: () => Promise<boolean>;
}

const POLL_INTERVAL_MS = 60_000;

const NotificationContext = createContext<NotificationContextValue | null>(null);

function readWebPermissionStatus(): WebPermissionStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'undetermined';
  }
  const raw = window.Notification.permission;
  if (raw === 'granted') return 'granted';
  if (raw === 'denied') return 'denied';
  return 'undetermined';
}

async function displayBrowserWebNotification(item: InAppBannerPayload): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (window.Notification.permission !== 'granted') return;

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready.catch(() => null);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(item.title, {
          body: item.body,
          icon: '/favicon.ico',
          badge: '/favicon.ico',
          tag: item.id ? `clinicez-${item.id}` : 'clinicez-alert',
          data: {
            ...(item.data ?? {}),
            id: item.id,
            category: item.category,
            type: item.type,
            sourceId: item.sourceId,
          },
        });
        return;
      }
    }
  } catch {
    // Fall back to Notification constructor below
  }

  try {
    const n = new window.Notification(item.title, { body: item.body });
    n.onclick = () => {
      window.focus?.();
      navigateFromNotificationData(item.data, {
        id: item.id,
        type: item.type,
        category: item.category,
        sourceId: item.sourceId,
      });
    };
  } catch {
    // Ignored in restricted browser contexts
  }
}

export function useNotificationContext(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    return {
      unreadCount: 0,
      permissionStatus: 'undetermined',
      pushToken: null,
      refreshNotifications: () => {},
      requestPermissions: async () => false,
    };
  }
  return ctx;
}

interface NotificationProviderProps {
  children: ReactNode;
}

export function NotificationProvider({ children }: NotificationProviderProps) {
  const {
    internalPatientId: patientId,
    clerkSessionId,
    isClerkLoaded,
    isClerkSignedIn,
    getToken,
  } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);
  const [permissionStatus, setPermissionStatus] = useState<WebPermissionStatus>(
    readWebPermissionStatus,
  );
  const [activeBanner, setActiveBanner] = useState<InAppBannerPayload | null>(null);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const activePatientIdRef = useRef(patientId);
  activePatientIdRef.current = patientId;
  const registeredSessionRef = useRef<string | null>(null);
  const hasCompletedInitialSyncRef = useRef(false);
  const seenRemoteIdsRef = useRef<Set<string>>(new Set());
  const hasActiveClerkSession = Boolean(
    patientId && clerkSessionId && isClerkLoaded && isClerkSignedIn,
  );

  const refresh = useCallback(async () => {
    if (!patientId) {
      setUnreadCount(0);
      return;
    }
    if (hasActiveClerkSession) {
      try {
        await Promise.allSettled([
          syncNotificationsFromBackend(getTokenRef.current, patientId),
          syncPreferencesFromBackend(getTokenRef.current, patientId),
        ]);
      } catch {
        // Offline/transient failures are non-fatal: fall back to the local count.
      }
      hasCompletedInitialSyncRef.current = true;
    }
    try {
      const count = await getUnreadCount(patientId);
      if (activePatientIdRef.current === patientId) {
        setUnreadCount(count);
      }
    } catch {
      // ignore
    }
  }, [patientId, hasActiveClerkSession]);

  const requestPermissions = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return false;
    }
    try {
      const current = window.Notification.permission;
      const resolved =
        current === 'default' ? await window.Notification.requestPermission() : current;
      const mapped = readWebPermissionStatus();
      setPermissionStatus(mapped);
      return resolved === 'granted' || mapped === 'granted';
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    setPermissionStatus(readWebPermissionStatus());
  }, []);

  useEffect(() => {
    hasCompletedInitialSyncRef.current = false;
    seenRemoteIdsRef.current.clear();

    if (!hasActiveClerkSession || !patientId || !clerkSessionId) {
      registeredSessionRef.current = null;
      return;
    }
    const registrationKey = `${patientId}:${clerkSessionId}`;
    if (registeredSessionRef.current === registrationKey) return;
    registeredSessionRef.current = registrationKey;

    getOrCreateDeviceId()
      .then((deviceId) =>
        registerDeviceSessionOnBackend(getTokenRef.current, patientId, {
          deviceId,
          deviceLabel: getDeviceLabel(),
          clerkSessionId,
        }),
      )
      .catch((err: unknown) => {
        registeredSessionRef.current = null;
        console.warn('[DeviceSession] Failed to register web device session:', err);
      });
  }, [hasActiveClerkSession, patientId, clerkSessionId]);

  useEffect(() => {
    if (!patientId) {
      setUnreadCount(0);
      return undefined;
    }

    let cancelled = false;
    const updateLocalCount = () => {
      getUnreadCount(patientId)
        .then((count) => {
          if (!cancelled) setUnreadCount(count);
        })
        .catch(() => undefined);
    };
    updateLocalCount();

    const documentsSub = DeviceEventEmitter.addListener(DOCUMENTS_SYNCED_EVENT, updateLocalCount);
    const notificationsSub = DeviceEventEmitter.addListener(
      NOTIFICATIONS_CHANGED_EVENT,
      updateLocalCount,
    );
    const manualBannerSub = DeviceEventEmitter.addListener(
      IN_APP_BANNER_EVENT,
      (banner: InAppBannerPayload) => {
        if (!cancelled && banner?.title) {
          setActiveBanner(banner);
        }
      },
    );
    const remoteNewSub = DeviceEventEmitter.addListener(
      NEW_REMOTE_NOTIFICATIONS_EVENT,
      async (items: InAppBannerPayload[]) => {
        if (
          cancelled ||
          !hasCompletedInitialSyncRef.current ||
          !Array.isArray(items) ||
          items.length === 0
        ) {
          return;
        }
        const fresh = items.filter((item) => !item.id || !seenRemoteIdsRef.current.has(item.id));
        if (fresh.length === 0) return;
        for (const item of fresh) {
          if (item.id) seenRemoteIdsRef.current.add(item.id);
        }
        const first = fresh[0];
        let inAppAllowed = true;
        let pushAllowed = true;
        if (first.category) {
          try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { isNotificationEnabled } = require('services/notifications/notificationPreferencesService') as {
              isNotificationEnabled: typeof isNotificationEnabledType;
            };
            inAppAllowed = await isNotificationEnabled(patientId, first.category, 'inApp');
            pushAllowed = await isNotificationEnabled(patientId, first.category, 'push');
          } catch {
            inAppAllowed = true;
            pushAllowed = true;
          }
        }
        if (inAppAllowed && !cancelled) {
          setActiveBanner(first);
        }
        if (pushAllowed) {
          void displayBrowserWebNotification(first);
        }
      },
    );

    return () => {
      cancelled = true;
      documentsSub.remove();
      notificationsSub.remove();
      manualBannerSub.remove();
      remoteNewSub.remove();
    };
  }, [patientId]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    const sw = navigator.serviceWorker;
    if (!sw || typeof sw.addEventListener !== 'function') return undefined;

    const handleSwMessage = (event: MessageEvent) => {
      const msg = event?.data as { type?: string; data?: Record<string, unknown> } | undefined;
      if (msg?.type === 'CLINICEZ_NOTIFICATION_CLICK') {
        navigateFromNotificationData(msg.data ?? {});
      }
    };
    sw.addEventListener('message', handleSwMessage);
    return () => sw.removeEventListener('message', handleSwMessage);
  }, []);

  useEffect(() => {
    if (!hasActiveClerkSession) return undefined;

    void refresh();

    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refresh();
      }
    }, POLL_INTERVAL_MS);

    const onFocus = () => void refresh();
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
    }
    return () => {
      clearInterval(interval);
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus);
      }
    };
  }, [hasActiveClerkSession, clerkSessionId, refresh]);

  const handleBannerPress = useCallback(
    (banner: InAppBannerPayload) => {
      setActiveBanner(null);
      navigateFromNotificationData(banner.data, {
        id: banner.id,
        type: banner.type,
        category: banner.category,
        sourceId: banner.sourceId,
      });
    },
    [],
  );

  const handleBannerDismiss = useCallback(() => {
    setActiveBanner(null);
  }, []);

  const value = useMemo<NotificationContextValue>(
    () => ({
      unreadCount,
      permissionStatus,
      pushToken: null,
      refreshNotifications: () => void refresh(),
      requestPermissions,
    }),
    [unreadCount, permissionStatus, refresh, requestPermissions],
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
      {activeBanner
        ? (() => {
            // Lazy-require avoids loading react-native-svg in minimal unit test mocks when no banner is active.
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const InAppNotificationBanner = require('components/notifications/InAppNotificationBanner')
              .default as typeof InAppNotificationBannerType;
            return (
              <InAppNotificationBanner
                banner={activeBanner}
                onPress={handleBannerPress}
                onDismiss={handleBannerDismiss}
              />
            );
          })()
        : null}
    </NotificationContext.Provider>
  );
}
