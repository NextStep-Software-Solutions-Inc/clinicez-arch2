// token-guard:ignore-file (native Android notification channel light colours)
import * as ExpoNotifications from 'expo-notifications';
import { storage } from '@utils/storage';
import { DeviceEventEmitter, Platform } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { db } from '@db/index';
import { notifications } from '@db/schema/notifications';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import type { NotificationCategory, NotificationType } from '@db/schema/notifications';

import {
  emitInAppNotificationBanner,
  NEW_REMOTE_NOTIFICATIONS_EVENT,
} from './notificationRouting';
import { getEasProjectId } from '../config/appConfig';

const PUSH_TOKEN_KEY = 'push_token';
export const NOTIFICATIONS_CHANGED_EVENT = 'notifications-changed';

if (Platform.OS !== 'web' && typeof ExpoNotifications?.setNotificationHandler === 'function') {
  try {
    ExpoNotifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      }),
    });
  } catch {
    // Ignored in non-native test runtimes
  }
}

const pendingNotificationSyncs = new Set<Promise<unknown>>();

function trackNotificationSync<T>(promise: Promise<T>): Promise<T> {
  pendingNotificationSyncs.add(promise);
  return promise.finally(() => {
    pendingNotificationSyncs.delete(promise);
  });
}

export async function waitForPendingNotificationSyncs(): Promise<void> {
  while (pendingNotificationSyncs.size > 0) {
    await Promise.allSettled([...pendingNotificationSyncs]);
  }
}

function emitNotificationsChanged(): void {
  if (typeof DeviceEventEmitter?.emit === 'function') {
    DeviceEventEmitter.emit(NOTIFICATIONS_CHANGED_EVENT);
  }
}

// ─── Push Permission & Token ─────────────────────────────────────────────────

function mapWebNotificationPermission(
  raw: string | undefined,
): ExpoNotifications.PermissionStatus {
  if (raw === 'granted') return ExpoNotifications.PermissionStatus.GRANTED;
  if (raw === 'denied') return ExpoNotifications.PermissionStatus.DENIED;
  return ExpoNotifications.PermissionStatus.UNDETERMINED;
}

function resolveEasProjectId(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants')?.default ?? require('expo-constants');
    const configured =
      Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
    if (typeof configured === 'string' && configured.trim().length > 0) {
      return configured.trim();
    }
  } catch {
    // Fallback below
  }
  return getEasProjectId();
}

export async function ensureAndroidNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (typeof ExpoNotifications?.setNotificationChannelAsync !== 'function') return;

  const highImportance = ExpoNotifications.AndroidImportance?.HIGH ?? 4;
  const maxImportance = ExpoNotifications.AndroidImportance?.MAX ?? 5;
  const defaultImportance = ExpoNotifications.AndroidImportance?.DEFAULT ?? 3;

  await ExpoNotifications.setNotificationChannelAsync('default', {
    name: 'General Alerts',
    importance: maxImportance,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#0D6963',
  });
  await ExpoNotifications.setNotificationChannelAsync('appointments', {
    name: 'Appointments & Check-Ins',
    importance: highImportance,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#3B82F6',
  });
  await ExpoNotifications.setNotificationChannelAsync('reminders', {
    name: 'Reminders & Medications',
    importance: highImportance,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#F59E0B',
  });
  await ExpoNotifications.setNotificationChannelAsync('messages', {
    name: 'Care Team Messages',
    importance: highImportance,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#8B5CF6',
  });
  await ExpoNotifications.setNotificationChannelAsync('clinic', {
    name: 'Clinic & Document Updates',
    importance: defaultImportance,
    lightColor: '#10B981',
  });
}

export async function getNotificationPermissionStatus(): Promise<ExpoNotifications.PermissionStatus> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return mapWebNotificationPermission(window.Notification.permission);
    }
    return ExpoNotifications.PermissionStatus.UNDETERMINED;
  }
  try {
    const { status } = await ExpoNotifications.getPermissionsAsync();
    return status;
  } catch {
    return ExpoNotifications.PermissionStatus.UNDETERMINED;
  }
}

export async function showWebBrowserNotification(
  title: string,
  body: string,
  data: Record<string, unknown> = {},
): Promise<boolean> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (window.Notification.permission !== 'granted') {
    return false;
  }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready.catch(() => null);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/favicon.ico',
          badge: '/favicon.ico',
          tag: typeof data.id === 'string' ? `clinicez-${data.id}` : 'clinicez-alert',
          data,
        });
        return true;
      }
    }
  } catch {
    // Fall back to Notification constructor below
  }

  try {
    new window.Notification(title, { body });
    return true;
  } catch {
    return false;
  }
}

export async function registerForPushNotifications(_patientId: string): Promise<{
  token: string | null;
  status: ExpoNotifications.PermissionStatus;
}> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return { token: null, status: ExpoNotifications.PermissionStatus.UNDETERMINED };
    }
    try {
      const current = window.Notification.permission;
      if (current === 'granted' || current === 'denied') {
        return { token: null, status: mapWebNotificationPermission(current) };
      }
      const next = await window.Notification.requestPermission();
      return { token: null, status: mapWebNotificationPermission(next) };
    } catch {
      return { token: null, status: ExpoNotifications.PermissionStatus.UNDETERMINED };
    }
  }

  // Android 13+ requires at least one notification channel before requesting runtime POST_NOTIFICATIONS permission.
  await ensureAndroidNotificationChannels().catch(() => {});

  const { status: existingStatus } = await ExpoNotifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await ExpoNotifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowBadge: true,
        allowSound: true,
      },
    });
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    return { token: null, status: finalStatus };
  }

  // Expo push tokens work in EAS / standalone builds with an explicit projectId.
  let token: string | null = null;
  try {
    const projectId = resolveEasProjectId();
    const tokenData = await ExpoNotifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    token = tokenData.data;
    await storage.setItemAsync(PUSH_TOKEN_KEY, token);
  } catch {
    token = await storage.getItemAsync(PUSH_TOKEN_KEY).catch(() => null);
  }

  return { token, status: finalStatus };
}

export async function getStoredPushToken(): Promise<string | null> {
  return storage.getItemAsync(PUSH_TOKEN_KEY);
}

// ─── Notification Listeners ────────────────────────────────────────────────────

export interface NotificationPayload {
  type: NotificationType;
  category: NotificationCategory;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sourceId?: string;
}

export function setupNotificationListeners(
  patientId: string,
  onNotification: (payload: NotificationPayload) => void,
  onNotificationResponse: (response: ExpoNotifications.NotificationResponse) => void,
): () => void {
  if (Platform.OS === 'web') {
    return () => {};
  }

  const receivedSub = ExpoNotifications.addNotificationReceivedListener(async (notification) => {
    const raw = notification.request.content;
    const payload: NotificationPayload = {
      type: (raw.data?.type as NotificationType) ?? 'system',
      category: (raw.data?.category as NotificationCategory) ?? 'system',
      title: raw.title ?? 'Notification',
      body: raw.body ?? '',
      data: raw.data as Record<string, unknown>,
      sourceId: raw.data?.sourceId as string | undefined,
    };
    // Persist in-app
    await saveNotification(patientId, payload);
    onNotification(payload);
  });

  const responseSub = ExpoNotifications.addNotificationResponseReceivedListener(onNotificationResponse);

  return () => {
    receivedSub.remove();
    responseSub.remove();
  };
}

// ─── Notification CRUD ─────────────────────────────────────────────────────────

export async function saveNotification(
  patientId: string,
  payload: NotificationPayload,
): Promise<typeof notifications.$inferSelect> {
  const now = new Date();
  const row = {
    id: randomUUID(),
    patientId,
    type: payload.type,
    category: payload.category,
    title: payload.title,
    body: payload.body,
    data: payload.data ? JSON.stringify(payload.data) : null,
    isRead: false,
    createdAt: now,
    readAt: null,
    expiresAt: null,
    sourceId: payload.sourceId ?? null,
    deletedAt: null,
  };
  await db.insert(notifications).values(row);
  emitNotificationsChanged();
  return row as unknown as typeof notifications.$inferSelect;
}

export type NotificationFilter = 'all' | 'unread' | NotificationCategory;

export async function getNotifications(
  patientId: string,
  opts: { filter?: NotificationFilter; limit?: number } = {},
) {
  const { filter = 'all', limit = 100 } = opts;

  const conditions = [
    eq(notifications.patientId, patientId),
    isNull(notifications.deletedAt),
  ];

  if (filter === 'unread') {
    conditions.push(eq(notifications.isRead, false));
  } else if (filter !== 'all') {
    // category filter
    conditions.push(eq(notifications.category, filter));
  }

  return db
    .select()
    .from(notifications)
    .where(and(...conditions))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

export async function getUnreadCount(patientId: string): Promise<number> {
  const rows = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.patientId, patientId),
        eq(notifications.isRead, false),
        isNull(notifications.deletedAt),
      ),
    );
  return rows.length;
}

export async function markAsRead(id: string): Promise<void> {
  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(eq(notifications.id, id));
  emitNotificationsChanged();
}

export async function markAllAsRead(patientId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(
      and(
        eq(notifications.patientId, patientId),
        eq(notifications.isRead, false),
        isNull(notifications.deletedAt),
      ),
    );
  emitNotificationsChanged();
}

export async function deleteNotification(id: string): Promise<void> {
  await db
    .update(notifications)
    .set({ deletedAt: new Date() })
    .where(eq(notifications.id, id));
  emitNotificationsChanged();
}

// ─── Backend Sync ──────────────────────────────────────────────────────────────

import {
  fetchNotificationsFromBackend,
  markNotificationReadOnBackend,
  markAllNotificationsReadOnBackend,
  type SyncNotificationDto,
} from '../api/notificationsApi';
import {
    inferNotificationCategoryFromType,
    localNotificationCategory,
    localNotificationType,
} from './wireMapping';

/**
 * Upserts backend notifications into the local SQLite table. Rows the user deleted
 * locally stay deleted (`deletedAt` is never reset by an upsert).
 */
export async function upsertRemoteNotifications(
  patientId: string,
  items: readonly SyncNotificationDto[],
): Promise<void> {
  let existingIds = new Set<string>();
  try {
    const existingRows = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.patientId, patientId));
    existingIds = new Set(existingRows.map((r) => r.id));
  } catch {
    existingIds = new Set<string>();
  }

  const newlyArrivedUnread: Array<{
    id: string;
    title: string;
    body: string;
    category: NotificationCategory;
    type: NotificationType;
    sourceId: string | null;
    data: Record<string, unknown> | null;
  }> = [];

  for (const n of items) {
    const mappedType = localNotificationType(n.type);
    const mappedCategory = n.category
      ? localNotificationCategory(n.category)
      : inferNotificationCategoryFromType(mappedType);

    await db
      .insert(notifications)
      .values({
        id: n.id,
        patientId,
        type: mappedType,
        category: mappedCategory,
        title: n.title,
        body: n.body,
        data: n.payload ?? null,
        isRead: n.isRead,
        createdAt: n.createdAt ? new Date(n.createdAt) : new Date(),
        readAt: n.readAt ? new Date(n.readAt) : null,
        expiresAt: n.expiresAt ? new Date(n.expiresAt) : null,
        sourceId: n.sourceId ?? null,
        deletedAt: null,
      })
      .onConflictDoUpdate({
        target: notifications.id,
        set: {
          type: mappedType,
          category: mappedCategory,
          isRead: n.isRead,
          readAt: n.readAt ? new Date(n.readAt) : null,
          title: n.title,
          body: n.body,
          data: n.payload ?? null,
          sourceId: n.sourceId ?? null,
        },
      });

    if (!existingIds.has(n.id) && !n.isRead) {
      let parsedData: Record<string, unknown> | null = null;
      if (n.payload) {
        try {
          parsedData = JSON.parse(n.payload) as Record<string, unknown>;
        } catch {
          parsedData = null;
        }
      }
      newlyArrivedUnread.push({
        id: n.id,
        title: n.title,
        body: n.body,
        category: mappedCategory,
        type: mappedType,
        sourceId: n.sourceId ?? null,
        data: parsedData,
      });
    }
  }

  if (newlyArrivedUnread.length > 0 && typeof DeviceEventEmitter?.emit === 'function') {
    DeviceEventEmitter.emit(NEW_REMOTE_NOTIFICATIONS_EVENT, newlyArrivedUnread);
  }

  if (items.length > 0) {
    emitNotificationsChanged();
  }
}

async function resolveAuthGetToken(
  getToken: () => Promise<string | null>,
): Promise<(() => Promise<string | null>) | null> {
  const token = await getToken();
  if (!token || !token.trim()) {
    return null;
  }
  return () => Promise.resolve(token);
}

/**
 * Pulls the latest notifications from the backend and upserts them into the
 * local SQLite table. Intended to be called on app foreground / pull-to-refresh.
 * Fails silently when offline or unauthenticated.
 */
export async function syncNotificationsFromBackend(
  getToken: () => Promise<string | null>,
  patientId: string,
): Promise<void> {
  try {
    await waitForPendingNotificationSyncs();
    const resolvedGetToken = await resolveAuthGetToken(getToken);
    if (!resolvedGetToken) return;
    const result = await fetchNotificationsFromBackend(resolvedGetToken, patientId, { take: 100 });
    await upsertRemoteNotifications(patientId, result.items);
  } catch {
    // Offline — local cache remains unchanged
  }
}

/**
 * Marks a single notification as read locally and syncs to the backend (offline-tolerant).
 */
export async function markAsReadWithSync(
  getToken: () => Promise<string | null>,
  patientId: string,
  id: string,
): Promise<void> {
  return trackNotificationSync(
    (async () => {
      await markAsRead(id);
      try {
        const resolvedGetToken = await resolveAuthGetToken(getToken);
        if (!resolvedGetToken) return;
        await markNotificationReadOnBackend(resolvedGetToken, patientId, id);
      } catch {
        /* offline */
      }
    })(),
  );
}

/**
 * Marks all notifications as read locally and syncs to the backend (offline-tolerant).
 */
export async function markAllAsReadWithSync(
  getToken: () => Promise<string | null>,
  patientId: string,
): Promise<void> {
  return trackNotificationSync(
    (async () => {
      await markAllAsRead(patientId);
      try {
        const resolvedGetToken = await resolveAuthGetToken(getToken);
        if (!resolvedGetToken) return;
        await markAllNotificationsReadOnBackend(resolvedGetToken, patientId);
      } catch {
        /* offline */
      }
    })(),
  );
}

export async function clearAllNotifications(patientId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ deletedAt: new Date() })
    .where(
      and(eq(notifications.patientId, patientId), isNull(notifications.deletedAt)),
    );
  emitNotificationsChanged();
}

/**
 * Soft-deletes a notification locally and, if it was unread, marks it as read on the
 * backend so remote unread counts stay consistent (offline-tolerant).
 */
export async function deleteNotificationWithSync(
  getToken: () => Promise<string | null>,
  patientId: string,
  id: string,
): Promise<void> {
  return trackNotificationSync(
    (async () => {
      const existing = await db
        .select({ isRead: notifications.isRead })
        .from(notifications)
        .where(eq(notifications.id, id))
        .limit(1);
      await deleteNotification(id);
      if (existing[0] && !existing[0].isRead) {
        try {
          const resolvedGetToken = await resolveAuthGetToken(getToken);
          if (!resolvedGetToken) return;
          await markNotificationReadOnBackend(resolvedGetToken, patientId, id);
        } catch {
          /* offline */
        }
      }
    })(),
  );
}

/**
 * Soft-deletes all notifications locally and marks them read on the backend so remote
 * unread counts stay consistent (offline-tolerant).
 */
export async function clearAllNotificationsWithSync(
  getToken: () => Promise<string | null>,
  patientId: string,
): Promise<void> {
  return trackNotificationSync(
    (async () => {
      await clearAllNotifications(patientId);
      try {
        const resolvedGetToken = await resolveAuthGetToken(getToken);
        if (!resolvedGetToken) return;
        await markAllNotificationsReadOnBackend(resolvedGetToken, patientId);
      } catch {
        /* offline */
      }
    })(),
  );
}

// ─── Dev / Seed ──────────────────────────────────────────────────────────────

/** Inserts a realistic set of mock notifications for every category.
 *  Only intended for __DEV__ usage. */
export async function seedMockNotifications(patientId: string): Promise<void> {
  const now = Date.now();
  const mins = (n: number) => new Date(now - n * 60_000);
  const hrs = (n: number) => new Date(now - n * 3_600_000);
  const days = (n: number) => new Date(now - n * 86_400_000);

  const mocks: Array<{
    createdAt: Date;
    isRead: boolean;
    payload: NotificationPayload;
  }> = [
      // ── Appointments ──────────────────────────────────────────────────────────
      {
        createdAt: mins(5),
        isRead: false,
        payload: {
          type: 'appointment_reminder' as const,
          category: 'appointments',
          title: 'Appointment Confirmed',
          body: 'Your appointment with Dr. Reyes on Jun 15 at 10:00 AM has been confirmed.',
        },
      },
      {
        createdAt: hrs(2),
        isRead: false,
        payload: {
          type: 'appointment_reminder' as const,
          category: 'appointments',
          title: 'Appointment Tomorrow',
          body: 'Reminder: You have an appointment with Dr. Santos tomorrow at 2:00 PM.',
        },
      },
      {
        createdAt: days(1),
        isRead: true,
        payload: {
          type: 'appointment_reminder' as const,
          category: 'appointments',
          title: 'Appointment Rescheduled',
          body: 'Your appointment with Makati Medical Center has been moved to Jun 20 at 9:00 AM.',
        },
      },
      // ── Reminders ─────────────────────────────────────────────────────────────
      {
        createdAt: mins(30),
        isRead: false,
        payload: {
          type: 'medication_reminder' as const,
          category: 'reminders',
          title: 'Take Your Medication',
          body: "Time to take Metformin 500 mg. Don't skip your dose.",
        },
      },
      {
        createdAt: hrs(5),
        isRead: false,
        payload: {
          type: 'medication_reminder' as const,
          category: 'reminders',
          title: 'Blood Pressure Check',
          body: 'Your weekly blood pressure log is due. Please update your vitals.',
        },
      },
      {
        createdAt: days(2),
        isRead: true,
        payload: {
          type: 'medication_reminder' as const,
          category: 'reminders',
          title: 'Annual Check-up Due',
          body: "It's been over a year since your last annual physical. Book an appointment soon.",
        },
      },
      // ── Clinic ────────────────────────────────────────────────────────────────
      {
        createdAt: hrs(1),
        isRead: false,
        payload: {
          type: 'lab_result' as const,
          category: 'clinic',
          title: 'New Lab Result Available',
          body: 'Your CBC panel result from Jun 12 is now available. Tap to view.',
        },
      },
      {
        createdAt: hrs(8),
        isRead: true,
        payload: {
          type: 'clinic_announcement' as const,
          category: 'clinic',
          title: 'Prescription Ready',
          body: 'Your prescription for Amlodipine 5 mg is ready for pick-up at the clinic.',
        },
      },
      {
        createdAt: days(3),
        isRead: true,
        payload: {
          type: 'clinic_announcement' as const,
          category: 'clinic',
          title: 'Clinic Maintenance Notice',
          body: 'Clinic EZ Marikina will be closed on Jun 17 for scheduled maintenance.',
        },
      },
      // ── Messages ──────────────────────────────────────────────────────────────
      {
        createdAt: mins(45),
        isRead: false,
        payload: {
          type: 'new_message' as const,
          category: 'messages',
          title: 'Message from Dr. Reyes',
          body: 'Please bring your previous lab results to your next visit.',
        },
      },
      {
        createdAt: days(1),
        isRead: true,
        payload: {
          type: 'new_message' as const,
          category: 'messages',
          title: 'Clinic Replied',
          body: 'Makati Medical answered your query about vaccine availability.',
        },
      },
      // ── System ────────────────────────────────────────────────────────────────
      {
        createdAt: hrs(3),
        isRead: false,
        payload: {
          type: 'system' as const,
          category: 'system',
          title: 'App Updated',
          body: "Clinic EZ has been updated to version 2.1. Check out what's new.",
        },
      },
      {
        createdAt: days(5),
        isRead: true,
        payload: {
          type: 'system' as const,
          category: 'system',
          title: 'Welcome to Clinic EZ',
          body: 'Your account is set up. Start by connecting to a clinic near you.',
        },
      },
    ];

  for (const mock of mocks) {
    const row = {
      id: randomUUID(),
      patientId,
      type: mock.payload.type,
      category: mock.payload.category,
      title: mock.payload.title,
      body: mock.payload.body,
      data: null,
      isRead: mock.isRead,
      createdAt: mock.createdAt,
      readAt: mock.isRead ? mock.createdAt : null,
      expiresAt: null,
      sourceId: null,
      deletedAt: null,
    };
    await db.insert(notifications).values(row);
  }
}

// ─── Local Scheduling ──────────────────────────────────────────────────────────

export async function scheduleLocalNotification(
  title: string,
  body: string,
  data: Record<string, unknown> = {},
  trigger: ExpoNotifications.NotificationTriggerInput = { type: ExpoNotifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1 },
): Promise<string> {
  if (Platform.OS === 'web') {
    emitInAppNotificationBanner({
      title,
      body,
      category: (data.category as NotificationCategory) ?? 'reminders',
      type: (data.type as NotificationType) ?? 'system',
      sourceId: typeof data.sourceId === 'string' ? data.sourceId : null,
      data,
    });
    await showWebBrowserNotification(title, body, data);
    return `web-notification-${Date.now()}`;
  }

  await ensureAndroidNotificationChannels().catch(() => {});

  return ExpoNotifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      data,
      sound: true,
    },
    trigger,
  });
}
