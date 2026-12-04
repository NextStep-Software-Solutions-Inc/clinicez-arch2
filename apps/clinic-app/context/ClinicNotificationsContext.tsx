import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import * as ReactNative from 'react-native';
import {
  clinicService,
  ClinicStaffNotification,
} from '../services/clinicService';
import { useAuth } from './AuthContext';
import { useClinic } from './ClinicContext';
import { playStatAudioChime, triggerStatVibration } from '../utils/alertSounds';
import { notify } from '../utils/feedback';

const AppState = (ReactNative as any).AppState ?? (ReactNative as any).default?.AppState;

export interface ClinicNotificationsStoreOptions {
  pollingIntervalMs?: number;
  autoPoll?: boolean;
  /** When false, all effects, timers, and fetches are suppressed (used when backed by singleton provider). */
  enabled?: boolean;
  /** True when managed by the app-wide ClinicNotificationsProvider with a single hoisted drawer. */
  hostedDrawer?: boolean;
}

export interface ClinicNotificationsContextValue {
  notifications: ClinicStaffNotification[];
  unreadCount: number;
  hasStatAlert: boolean;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Schedules lightweight one-shot checks (4s, 12s) so async callbacks like document emails surface promptly. */
  scheduleFastCheck: () => void;
  markAsRead: (id: string) => Promise<boolean>;
  markAllAsRead: () => Promise<void>;
  isDrawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  /** True when backed by ClinicNotificationsProvider (drawer is hoisted in NavigatorOverlays). */
  isHostedDrawer: boolean;
}

export const ClinicNotificationsContext =
  createContext<ClinicNotificationsContextValue | null>(null);

export function useOptionalClinicNotificationsContext(): ClinicNotificationsContextValue | null {
  return useContext(ClinicNotificationsContext);
}

function isInitialVisibilityActive(): boolean {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return document.visibilityState !== 'hidden';
  }
  if (Platform.OS !== 'web' && AppState?.currentState) {
    return AppState.currentState === 'active';
  }
  return true;
}

export function useClinicNotificationsStore(
  options: ClinicNotificationsStoreOptions = {}
): ClinicNotificationsContextValue {
  const {
    pollingIntervalMs = 45_000,
    autoPoll = true,
    enabled = true,
    hostedDrawer = false,
  } = options;

  const { user, state: authState } = useAuth();
  const { settings, license } = useClinic();

  const userId = user?.id ?? '';
  const clinicId = license?.clinicId || settings?.clinicId || user?.clinicId || '';
  const isAuthenticated =
    Boolean(userId) &&
    authState !== 'signedOut' &&
    authState !== 'workstationLocked' &&
    authState !== 'locked' &&
    authState !== 'unreachable';
  const scopeKey = `${userId}::${clinicId}`;

  const [notifications, setNotifications] = useState<ClinicStaffNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [hasStatAlert, setHasStatAlert] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(() => Boolean(enabled && isAuthenticated));
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);

  const notificationsRef = useRef<ClinicStaffNotification[]>(notifications);
  const unreadCountRef = useRef<number>(unreadCount);
  const hasStatAlertRef = useRef<boolean>(hasStatAlert);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const inFlightReadIdsRef = useRef<Set<string>>(new Set());
  const isFirstLoadRef = useRef<boolean>(true);
  const hasAttemptedLoadRef = useRef<boolean>(false);
  const prevScopeKeyRef = useRef<string>(scopeKey);
  const scopeGenerationRef = useRef<number>(0);
  const fetchSeqRef = useRef<number>(0);
  const mutationSeqRef = useRef<number>(0);
  const fastCheckTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearFastCheckTimers = useCallback(() => {
    fastCheckTimersRef.current.forEach((t) => clearTimeout(t));
    fastCheckTimersRef.current = [];
  }, []);

  const openDrawer = useCallback(() => {
    setIsDrawerOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
  }, []);

  // Reset all notification state, seen STAT cache, and drawer when user or clinic changes
  useEffect(() => {
    if (!enabled) return;
    if (prevScopeKeyRef.current !== scopeKey) {
      prevScopeKeyRef.current = scopeKey;
      scopeGenerationRef.current += 1;
      mutationSeqRef.current += 1;
      seenNotificationIdsRef.current = new Set();
      inFlightReadIdsRef.current = new Set();
      clearFastCheckTimers();
      isFirstLoadRef.current = true;
      hasAttemptedLoadRef.current = false;
      notificationsRef.current = [];
      unreadCountRef.current = 0;
      hasStatAlertRef.current = false;
      setNotifications([]);
      setUnreadCount(0);
      setHasStatAlert(false);
      setError(null);
      setRefreshing(false);
      setLoading(isAuthenticated);
      setIsDrawerOpen(false);
    }
  }, [enabled, scopeKey, isAuthenticated]);

  const refresh = useCallback(async () => {
    if (!enabled || !isAuthenticated) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const generation = scopeGenerationRef.current;
    const seq = ++fetchSeqRef.current;
    const startedMutationSeq = mutationSeqRef.current;
    const isInitialAttempt = !hasAttemptedLoadRef.current;

    if (isInitialAttempt) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }

    try {
      const [res, err] = await clinicService.getStaffNotifications({ limit: 50 });
      if (generation !== scopeGenerationRef.current || seq !== fetchSeqRef.current) {
        return;
      }

      hasAttemptedLoadRef.current = true;

      if (err || !res) {
        setError(err?.message || 'Unable to load notifications. Please try again.');
        return;
      }

      // Discard stale background poll if a user read mutation ran while this poll was in flight
      if (startedMutationSeq !== mutationSeqRef.current) {
        setError(null);
        return;
      }

      const items = res.items ?? [];
      const newUnreadCount = res.unreadCount ?? items.filter((n) => !n.isRead).length;
      const newHasStat =
        res.hasStatAlert ?? items.some((n) => !n.isRead && n.urgency === 'Stat');

      // Play STAT audio/vibration chime and surface unseen document email delivery callbacks after initial baseline
      if (!isFirstLoadRef.current) {
        const hasNewStatAlert = items.some(
          (n) =>
            !n.isRead &&
            n.urgency === 'Stat' &&
            !seenNotificationIdsRef.current.has(n.id)
        );

        if (hasNewStatAlert) {
          const activeSettings = settingsRef.current;
          if (activeSettings?.enableStatAudioAlert !== false) {
            playStatAudioChime();
          }
          if (activeSettings?.enableStatVibrationAlert !== false) {
            triggerStatVibration();
          }
        }

        const newDocEmailNotifications = items.filter(
          (n) =>
            !n.isRead &&
            n.sourceType === 'DocumentEmail' &&
            !seenNotificationIdsRef.current.has(n.id)
        );

        for (const docNotif of newDocEmailNotifications) {
          if (docNotif.urgency === 'Urgent' || docNotif.urgency === 'Stat') {
            notify.error(docNotif.body || docNotif.title);
          } else {
            notify.success(docNotif.body || docNotif.title);
          }
        }
      }

      items.forEach((n) => seenNotificationIdsRef.current.add(n.id));
      isFirstLoadRef.current = false;

      notificationsRef.current = items;
      unreadCountRef.current = newUnreadCount;
      hasStatAlertRef.current = newHasStat;

      setNotifications(items);
      setUnreadCount(newUnreadCount);
      setHasStatAlert(newHasStat);
      setError(null);
    } catch (e) {
      if (generation !== scopeGenerationRef.current || seq !== fetchSeqRef.current) {
        return;
      }
      hasAttemptedLoadRef.current = true;
      setError(
        e instanceof Error && e.message
          ? e.message
          : 'Unable to load notifications. Please try again.'
      );
    } finally {
      if (generation === scopeGenerationRef.current && seq === fetchSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [enabled, isAuthenticated]);

  const scheduleFastCheck = useCallback(() => {
    if (!enabled || !isAuthenticated) return;
    clearFastCheckTimers();
    const generation = scopeGenerationRef.current;
    const delays = [4_000, 12_000];
    fastCheckTimersRef.current = delays.map((delayMs) =>
      setTimeout(() => {
        if (generation === scopeGenerationRef.current) {
          void refresh();
        }
      }, delayMs)
    );
  }, [enabled, isAuthenticated, clearFastCheckTimers, refresh]);

  useEffect(() => {
    return () => {
      clearFastCheckTimers();
    };
  }, [clearFastCheckTimers]);

  const markAsRead = useCallback(async (id: string): Promise<boolean> => {
    if (!enabled) return false;

    // Prevent double-tap decrement corruption when already read or currently in flight
    if (inFlightReadIdsRef.current.has(id)) {
      return true;
    }

    const prevNotifications = notificationsRef.current;
    const target = prevNotifications.find((n) => n.id === id);
    if (target && target.isRead) {
      return true;
    }

    const wasUnread = Boolean(target && !target.isRead);
    const generation = scopeGenerationRef.current;
    inFlightReadIdsRef.current.add(id);
    mutationSeqRef.current += 1;

    const nowIso = new Date().toISOString();
    const nextNotifications = prevNotifications.map((n) =>
      n.id === id ? { ...n, isRead: true, readAt: n.readAt ?? nowIso } : n
    );
    const nextUnreadCount = wasUnread
      ? Math.max(0, unreadCountRef.current - 1)
      : unreadCountRef.current;
    const nextHasStatAlert = nextNotifications.some(
      (n) => !n.isRead && n.urgency === 'Stat'
    );

    notificationsRef.current = nextNotifications;
    unreadCountRef.current = nextUnreadCount;
    hasStatAlertRef.current = nextHasStatAlert;

    setNotifications(nextNotifications);
    setUnreadCount(nextUnreadCount);
    setHasStatAlert(nextHasStatAlert);

    const rollbackSingle = (message?: string) => {
      if (generation !== scopeGenerationRef.current) return;
      mutationSeqRef.current += 1;
      const rolledBack = notificationsRef.current.map((n) =>
        n.id === id && target ? target : n
      );
      const rolledBackUnread = wasUnread
        ? unreadCountRef.current + 1
        : unreadCountRef.current;
      const rolledBackStat = rolledBack.some((n) => !n.isRead && n.urgency === 'Stat');

      notificationsRef.current = rolledBack;
      unreadCountRef.current = rolledBackUnread;
      hasStatAlertRef.current = rolledBackStat;

      setNotifications(rolledBack);
      setUnreadCount(rolledBackUnread);
      setHasStatAlert(rolledBackStat);
      notify.error(message || 'Failed to mark notification as read.');
    };

    try {
      const result = await clinicService.markStaffNotificationRead(id);
      if (generation !== scopeGenerationRef.current) return false;
      const [success, err] = Array.isArray(result) ? result : [result, null];
      if (err || !success) {
        rollbackSingle(err?.message);
        return false;
      }
      return true;
    } catch (e) {
      rollbackSingle(e instanceof Error ? e.message : undefined);
      return false;
    } finally {
      inFlightReadIdsRef.current.delete(id);
    }
  }, [enabled]);

  const markAllAsRead = useCallback(async () => {
    if (!enabled) return;

    const prevNotifications = notificationsRef.current;
    const prevUnreadCount = unreadCountRef.current;
    const prevHasStatAlert = hasStatAlertRef.current;
    const generation = scopeGenerationRef.current;
    mutationSeqRef.current += 1;

    const now = new Date().toISOString();
    const nextNotifications = prevNotifications.map((n) => ({
      ...n,
      isRead: true,
      readAt: n.readAt ?? now,
    }));

    notificationsRef.current = nextNotifications;
    unreadCountRef.current = 0;
    hasStatAlertRef.current = false;

    setNotifications(nextNotifications);
    setUnreadCount(0);
    setHasStatAlert(false);

    const rollbackAll = (message?: string) => {
      if (generation !== scopeGenerationRef.current) return;
      mutationSeqRef.current += 1;
      notificationsRef.current = prevNotifications;
      unreadCountRef.current = prevUnreadCount;
      hasStatAlertRef.current = prevHasStatAlert;

      setNotifications(prevNotifications);
      setUnreadCount(prevUnreadCount);
      setHasStatAlert(prevHasStatAlert);
      notify.error(message || 'Failed to mark all notifications as read.');
    };

    try {
      const result = await clinicService.markAllStaffNotificationsRead();
      if (generation !== scopeGenerationRef.current) return;
      const [, err] = Array.isArray(result) ? result : [result, null];
      if (err) {
        rollbackAll(err?.message);
      }
    } catch (e) {
      rollbackAll(e instanceof Error ? e.message : undefined);
    }
  }, [enabled]);

  // Initial load on mount or auth/scope change
  useEffect(() => {
    if (!enabled) return;
    if (!isAuthenticated) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    void refresh();
  }, [enabled, isAuthenticated, scopeKey, refresh]);

  // Single polling loop with pause on background / visibilitychange
  useEffect(() => {
    if (!enabled || !isAuthenticated || !autoPoll || pollingIntervalMs <= 0) {
      return;
    }

    let timer: ReturnType<typeof setInterval> | null = null;
    let isActive = isInitialVisibilityActive();

    const stopTimer = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const startTimer = () => {
      stopTimer();
      timer = setInterval(() => {
        if (isActive) {
          void refresh();
        }
      }, pollingIntervalMs);
    };

    const handleAppStateChange = (state: string) => {
      isActive = state === 'active';
      if (isActive) {
        void refresh();
        startTimer();
      } else {
        stopTimer();
      }
    };

    const subscription = AppState?.addEventListener
      ? AppState.addEventListener('change', handleAppStateChange)
      : { remove: () => {} };

    const handleVisibilityChange = () => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        isActive = document.visibilityState === 'visible';
        if (isActive) {
          void refresh();
          startTimer();
        } else {
          stopTimer();
        }
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    if (isActive) {
      startTimer();
    }

    return () => {
      stopTimer();
      subscription?.remove?.();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [enabled, isAuthenticated, autoPoll, pollingIntervalMs, scopeKey, refresh]);

  return useMemo<ClinicNotificationsContextValue>(
    () => ({
      notifications,
      unreadCount,
      hasStatAlert,
      loading,
      refreshing,
      error,
      refresh,
      scheduleFastCheck,
      markAsRead,
      markAllAsRead,
      isDrawerOpen,
      openDrawer,
      closeDrawer,
      isHostedDrawer: hostedDrawer,
    }),
    [
      notifications,
      unreadCount,
      hasStatAlert,
      loading,
      refreshing,
      error,
      refresh,
      scheduleFastCheck,
      markAsRead,
      markAllAsRead,
      isDrawerOpen,
      openDrawer,
      closeDrawer,
      hostedDrawer,
    ]
  );
}

export interface ClinicNotificationsProviderProps {
  children: React.ReactNode;
  pollingIntervalMs?: number;
  autoPoll?: boolean;
}

export function ClinicNotificationsProvider({
  children,
  pollingIntervalMs = 45_000,
  autoPoll = true,
}: ClinicNotificationsProviderProps) {
  const value = useClinicNotificationsStore({
    pollingIntervalMs,
    autoPoll,
    enabled: true,
    hostedDrawer: true,
  });

  return (
    <ClinicNotificationsContext.Provider value={value}>
      {children}
    </ClinicNotificationsContext.Provider>
  );
}
