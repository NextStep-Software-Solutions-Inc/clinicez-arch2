import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';
import * as ExpoNotifications from 'expo-notifications';
import { useAuth } from 'contexts/AuthContext';
import {
  getNotificationPermissionStatus,
  getUnreadCount,
  markAsReadWithSync,
  NOTIFICATIONS_CHANGED_EVENT,
  registerForPushNotifications,
  saveNotification,
  syncNotificationsFromBackend,
  type NotificationPayload,
} from 'services/notifications/notificationService';
import {
  isNotificationEnabled,
  syncPreferencesFromBackend,
} from 'services/notifications/notificationPreferencesService';
import {
  IN_APP_BANNER_EVENT,
  navigateFromNotificationData,
  NEW_REMOTE_NOTIFICATIONS_EVENT,
  type InAppBannerPayload,
} from 'services/notifications/notificationRouting';
import type InAppNotificationBannerType from 'components/notifications/InAppNotificationBanner';
import { mutate } from 'swr';
import { registerDeviceSessionOnBackend } from 'services/api/sessionsApi';
import { getDeviceLabel, getOrCreateDeviceId } from 'services/devices/deviceIdentity';
import { DOCUMENTS_SYNCED_EVENT } from 'services/sync/documentsSyncService';
import { pullAndHydrateProfile } from 'services/api/syncService';

export interface NotificationContextValue {
  unreadCount: number;
  permissionStatus: ExpoNotifications.PermissionStatus | 'undetermined';
  pushToken: string | null;
  /** Call this to force the context to re-count unread notifications */
  refreshNotifications: () => void;
  /** Prompts for permission if not already granted */
  requestPermissions: () => Promise<boolean>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function useNotificationContext(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    console.warn('useNotificationContext used outside NotificationProvider — returning safe defaults');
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
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  const [unreadCount, setUnreadCount] = useState(0);
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<
    ExpoNotifications.PermissionStatus | 'undetermined'
  >('undetermined');
  const [activeBanner, setActiveBanner] = useState<InAppBannerPayload | null>(null);
  const listenerCleanupRef = useRef<(() => void) | null>(null);
  const handledColdResponseRef = useRef<string | null>(null);
  const hasInitialSyncRef = useRef(false);
  const seenRemoteIdsRef = useRef<Set<string>>(new Set());

  const hasActiveSession = Boolean(
    patientId && clerkSessionId && isClerkLoaded && isClerkSignedIn,
  );

  const syncAndCount = useCallback(async () => {
    if (!patientId) {
      setUnreadCount(0);
      return;
    }

    if (hasActiveSession) {
      try {
        await Promise.allSettled([
          syncNotificationsFromBackend(getTokenRef.current, patientId),
          syncPreferencesFromBackend(getTokenRef.current, patientId),
        ]);
      } catch {
        // Offline-tolerant
      }
      hasInitialSyncRef.current = true;
    }

    try {
      const count = await getUnreadCount(patientId);
      setUnreadCount(count);
    } catch {
      // ignore
    }
  }, [hasActiveSession, patientId]);

  const refresh = useCallback(() => {
    void syncAndCount();
  }, [syncAndCount]);

  const registerSession = useCallback(
    async (token: string | undefined) => {
      if (!patientId || !clerkSessionId) return;
      try {
        const deviceId = await getOrCreateDeviceId();
        await registerDeviceSessionOnBackend(getTokenRef.current, patientId, {
          deviceId,
          deviceLabel: getDeviceLabel(),
          clerkSessionId,
          pushToken: token,
        });
      } catch (err) {
        console.warn('Failed to register device session', err);
      }
    },
    [patientId, clerkSessionId],
  );

  const requestPermissions = useCallback(async (): Promise<boolean> => {
    if (!patientId) return false;
    const { token, status } = await registerForPushNotifications(patientId);
    setPermissionStatus(status);
    if (token) {
      setPushToken(token);
      await registerSession(token);
    }
    return status === 'granted';
  }, [patientId, registerSession]);

  useEffect(() => {
    hasInitialSyncRef.current = false;
    seenRemoteIdsRef.current.clear();

    // Check permission status without prompting unnecessarily; registers device session
    // and captures push token when already granted.
    getNotificationPermissionStatus().then(async (status) => {
      setPermissionStatus(status);
      if (!patientId) return;
      let token: string | undefined;
      if (status === 'granted') {
        const registration = await registerForPushNotifications(patientId);
        if (registration.token) {
          setPushToken(registration.token);
          token = registration.token;
        }
      }
      await registerSession(token);
    });
  }, [patientId, registerSession]);

  useEffect(() => {
    void syncAndCount();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void syncAndCount();
      }
    });

    // Handle cold-start notification tap when app was terminated
    if (typeof ExpoNotifications.getLastNotificationResponseAsync === 'function') {
      ExpoNotifications.getLastNotificationResponseAsync()
        .then((response) => {
          if (!response) return;
          const reqId = response.notification.request.identifier;
          if (handledColdResponseRef.current === reqId) return;
          handledColdResponseRef.current = reqId;
          const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
          setTimeout(() => {
            navigateFromNotificationData(data);
          }, 150);
        })
        .catch(() => {});
    }

    // Foreground push listener: revalidate SWR caches, refresh SQLite on sync_ready, persist locally, and display in-app toast
    const receivedSub = ExpoNotifications.addNotificationReceivedListener(async (notification) => {
      const raw = notification.request.content;
      mutate(() => true, undefined, { revalidate: true });

      if (raw.data?.type === 'sync_ready' && patientId) {
        void pullAndHydrateProfile(patientId, getTokenRef.current).catch(() => {});
      }

      if (!raw.title && !raw.body) {
        return;
      }

      const category = ((raw.data?.category as any) ?? 'system') as NotificationPayload['category'];
      const type = ((raw.data?.type as any) ?? 'system') as NotificationPayload['type'];
      const payload: NotificationPayload = {
        type,
        category,
        title: raw.title ?? 'Notification',
        body: raw.body ?? '',
        data: raw.data as Record<string, unknown>,
        sourceId: raw.data?.sourceId as string | undefined,
      };

      let savedId: string | undefined;
      if (patientId) {
        try {
          const saved = await saveNotification(patientId, payload);
          savedId = saved?.id;
        } catch {
          // ignore
        }
      }

      let showBanner = true;
      if (patientId) {
        try {
          showBanner = await isNotificationEnabled(patientId, category, 'inApp');
        } catch {
          showBanner = true;
        }
      }
      if (showBanner) {
        setActiveBanner({
          id: savedId,
          title: payload.title,
          body: payload.body,
          category,
          type,
          sourceId: payload.sourceId ?? null,
          data: payload.data ?? null,
        });
      }

      refresh();
    });

    const responseSub = ExpoNotifications.addNotificationResponseReceivedListener((response) => {
      const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
      navigateFromNotificationData(data);
    });

    const documentsSub = DeviceEventEmitter.addListener(DOCUMENTS_SYNCED_EVENT, () => {
      refresh();
    });
    const notificationsSub = DeviceEventEmitter.addListener(NOTIFICATIONS_CHANGED_EVENT, () => {
      if (patientId) {
        getUnreadCount(patientId)
          .then((count) => setUnreadCount(count))
          .catch(() => {});
      }
    });
    const manualBannerSub = DeviceEventEmitter.addListener(
      IN_APP_BANNER_EVENT,
      (banner: InAppBannerPayload) => {
        if (banner?.title) {
          setActiveBanner(banner);
        }
      },
    );
    const remoteNewSub = DeviceEventEmitter.addListener(
      NEW_REMOTE_NOTIFICATIONS_EVENT,
      async (items: InAppBannerPayload[]) => {
        if (!hasInitialSyncRef.current || !Array.isArray(items) || items.length === 0) return;
        const fresh = items.filter((item) => !item.id || !seenRemoteIdsRef.current.has(item.id));
        if (fresh.length === 0) return;
        for (const item of fresh) {
          if (item.id) seenRemoteIdsRef.current.add(item.id);
        }
        const first = fresh[0];
        let showInApp = true;
        if (patientId && first.category) {
          try {
            showInApp = await isNotificationEnabled(patientId, first.category, 'inApp');
          } catch {
            showInApp = true;
          }
        }
        if (showInApp) {
          setActiveBanner(first);
        }
      },
    );

    listenerCleanupRef.current = () => {
      appStateSub.remove();
      receivedSub.remove();
      responseSub.remove();
      documentsSub.remove();
      notificationsSub.remove();
      manualBannerSub.remove();
      remoteNewSub.remove();
    };

    return () => {
      listenerCleanupRef.current?.();
      listenerCleanupRef.current = null;
    };
  }, [patientId, refresh, syncAndCount]);

  const handleBannerPress = useCallback(
    (banner: InAppBannerPayload) => {
      setActiveBanner(null);
      if (banner.id && patientId) {
        void markAsReadWithSync(getTokenRef.current, patientId, banner.id).then(() => {
          refresh();
        });
      }
      navigateFromNotificationData(banner.data, {
        id: banner.id,
        type: banner.type,
        category: banner.category,
        sourceId: banner.sourceId,
      });
    },
    [patientId, refresh],
  );

  return (
    <NotificationContext.Provider
      value={{
        unreadCount,
        permissionStatus,
        pushToken,
        refreshNotifications: refresh,
        requestPermissions,
      }}
    >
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
                onDismiss={() => setActiveBanner(null)}
              />
            );
          })()
        : null}
    </NotificationContext.Provider>
  );
}
