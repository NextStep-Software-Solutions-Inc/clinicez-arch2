import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const APP_ROOT = join(import.meta.dir, '..');
const readApp = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

function createTestDb() {
  const sqlite = new Database(':memory:');
  sqlite.run(`
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      data TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      read_at INTEGER,
      expires_at INTEGER,
      source_id TEXT,
      deleted_at INTEGER
    );
    CREATE TABLE notification_preferences (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      category TEXT NOT NULL,
      push_enabled INTEGER NOT NULL DEFAULT 1,
      in_app_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );
  `);
  return { sqlite, db: drizzle(sqlite) };
}

let activeDb = createTestDb().db;
let mockOs: 'web' | 'ios' | 'android' = 'web';
const emittedEvents: Array<{ event: string; payload: unknown }> = [];
const channelCalls: string[] = [];
const scheduledCalls: unknown[] = [];
const apiUpsertCalls: Array<{ category: string; pushEnabled: boolean; inAppEnabled: boolean }> = [];
const storeMap = new Map<string, string>();
let mockPermissionStatus = 'granted';
let mockRequestPermissionStatus = 'granted';
let mockExpoPushToken = 'ExponentPushToken[test-device-1]';

mock.module('react-native', () => ({
  Platform: {
    get OS() {
      return mockOs;
    },
    select: (obj: Record<string, unknown>) => obj?.[mockOs] ?? obj?.default,
  },
  DeviceEventEmitter: {
    emit: (event: string, payload?: unknown) => {
      emittedEvents.push({ event, payload });
    },
    addListener: () => ({ remove: () => {} }),
  },
}));

mock.module('@utils/storage', () => ({
  storage: {
    getItemAsync: async (key: string) => storeMap.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      storeMap.set(key, value);
    },
  },
}));

mock.module('expo-crypto', () => {
  let seq = 0;
  return {
    randomUUID: () => `uuid-${++seq}`,
  };
});

mock.module('expo-notifications', () => ({
  PermissionStatus: {
    UNDETERMINED: 'undetermined',
    GRANTED: 'granted',
    DENIED: 'denied',
  },
  AndroidImportance: { MAX: 5, HIGH: 4, DEFAULT: 3 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  setNotificationHandler: () => {},
  getPermissionsAsync: async () => ({ status: mockPermissionStatus }),
  requestPermissionsAsync: async () => ({ status: mockRequestPermissionStatus }),
  getExpoPushTokenAsync: async () => ({ data: mockExpoPushToken }),
  setNotificationChannelAsync: async (id: string) => {
    channelCalls.push(id);
  },
  addNotificationReceivedListener: () => ({ remove: () => {} }),
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  scheduleNotificationAsync: async (arg: unknown) => {
    scheduledCalls.push(arg);
    return `native-notif-${scheduledCalls.length}`;
  },
}));

mock.module('../services/config/appConfig', () => ({
  getEasProjectId: () => 'test-eas-project-id',
}));

let remotePrefsResponse: Array<{
  id: string;
  category: string;
  pushEnabled: boolean;
  inAppEnabled: boolean;
}> = [];
let remoteNotificationsResponse: Array<{
  id: string;
  type: string;
  category: string | null;
  title: string;
  body: string;
  isRead: boolean;
  readAt: string | null;
  expiresAt: string | null;
  sourceId: string | null;
  payload: string | null;
  createdAt: string;
}> = [];

mock.module('../services/api/notificationsApi', () => ({
  fetchNotificationsFromBackend: async () => ({
    items: remoteNotificationsResponse,
    unreadCount: remoteNotificationsResponse.filter((n) => !n.isRead).length,
    totalCount: remoteNotificationsResponse.length,
  }),
  markNotificationReadOnBackend: async () => {},
  markAllNotificationsReadOnBackend: async () => {},
  fetchNotificationPreferencesFromBackend: async () => remotePrefsResponse,
  upsertNotificationPreferenceOnBackend: async (
    _getToken: unknown,
    _patientId: string,
    category: string,
    pushEnabled: boolean,
    inAppEnabled: boolean,
  ) => {
    apiUpsertCalls.push({ category, pushEnabled, inAppEnabled });
    return {
      id: `pref-${category}`,
      category,
      pushEnabled,
      inAppEnabled,
    };
  },
}));

mock.module('@db/index', () => ({
  db: new Proxy(
    {},
    {
      get(_target, prop) {
        const value = (activeDb as any)[prop];
        return typeof value === 'function' ? value.bind(activeDb) : value;
      },
    },
  ),
}));

const {
  NOTIFICATION_CATEGORIES,
  getPreference,
  getPreferences,
  isNotificationEnabled,
  setPreferenceWithSync,
  syncPreferencesFromBackend,
} = await import('../services/notifications/notificationPreferencesService');

const {
  IN_APP_BANNER_EVENT,
  NEW_REMOTE_NOTIFICATIONS_EVENT,
} = await import('../services/notifications/notificationRouting');

const {
  clearAllNotificationsWithSync,
  getNotificationPermissionStatus,
  getNotifications,
  getUnreadCount,
  markAllAsReadWithSync,
  registerForPushNotifications,
  saveNotification,
  scheduleLocalNotification,
  syncNotificationsFromBackend,
} = await import('../services/notifications/notificationService');

describe('Notifications multi-platform readiness & delivery suite', () => {
  const PATIENT_ID = 'patient-notif-1';
  const mockGetToken = async () => 'jwt-token';

  beforeEach(() => {
    activeDb = createTestDb().db;
    mockOs = 'web';
    emittedEvents.length = 0;
    channelCalls.length = 0;
    scheduledCalls.length = 0;
    apiUpsertCalls.length = 0;
    storeMap.clear();
    mockPermissionStatus = 'granted';
    mockRequestPermissionStatus = 'granted';
    remotePrefsResponse = [];
    remoteNotificationsResponse = [];
    delete (globalThis as any).window;
    delete (globalThis as any).navigator;
  });

  test('Settings and Notifications screens remove all Coming soon placeholders across native and web', () => {
    const files = [
      'navigation/screens/settings/Settings.screen.tsx',
      'navigation/screens/settings/Settings.screen.web.tsx',
      'navigation/screens/settings/NotificationsSettings.screen.tsx',
      'navigation/screens/settings/NotificationsSettings.screen.web.tsx',
    ];
    for (const file of files) {
      const src = readApp(file);
      expect(src.toLowerCase()).not.toContain('coming soon');
    }

    const webCtx = readApp('contexts/NotificationContext.web.tsx');
    expect(webCtx).toContain('syncPreferencesFromBackend');
    const nativeSettings = readApp('navigation/screens/settings/NotificationsSettings.screen.tsx');
    const webSettings = readApp('navigation/screens/settings/NotificationsSettings.screen.web.tsx');
    expect(nativeSettings).toContain('saveNotification');
    expect(webSettings).toContain('saveNotification');
  });

  test('notification preferences cover all 5 categories and round-trip local + backend sync', async () => {
    expect(NOTIFICATION_CATEGORIES.map((c) => c.id)).toEqual([
      'appointments',
      'reminders',
      'clinic',
      'messages',
      'system',
    ]);

    const initial = await getPreferences(PATIENT_ID);
    expect(initial).toHaveLength(5);
    expect(initial.every((p) => p.pushEnabled && p.inAppEnabled)).toBe(true);

    await setPreferenceWithSync(mockGetToken, PATIENT_ID, 'messages', false, true);
    await setPreferenceWithSync(mockGetToken, PATIENT_ID, 'reminders', true, false);

    expect(apiUpsertCalls).toEqual([
      { category: 'Messages', pushEnabled: false, inAppEnabled: true },
      { category: 'Reminders', pushEnabled: true, inAppEnabled: false },
    ]);

    expect(await isNotificationEnabled(PATIENT_ID, 'messages', 'push')).toBe(false);
    expect(await isNotificationEnabled(PATIENT_ID, 'messages', 'inApp')).toBe(true);
    expect(await isNotificationEnabled(PATIENT_ID, 'reminders', 'push')).toBe(true);
    expect(await isNotificationEnabled(PATIENT_ID, 'reminders', 'inApp')).toBe(false);

    remotePrefsResponse = [
      { id: 'r1', category: 'Appointments', pushEnabled: false, inAppEnabled: false },
      { id: 'r2', category: 'Clinic', pushEnabled: true, inAppEnabled: false },
    ];
    await syncPreferencesFromBackend(mockGetToken, PATIENT_ID);

    const apptPref = await getPreference(PATIENT_ID, 'appointments');
    expect(apptPref.pushEnabled).toBe(false);
    expect(apptPref.inAppEnabled).toBe(false);
    const clinicPref = await getPreference(PATIENT_ID, 'clinic');
    expect(clinicPref.pushEnabled).toBe(true);
    expect(clinicPref.inAppEnabled).toBe(false);
  });

  test('Web platform delivers floating banner, Web Notification API, and permission requests', async () => {
    mockOs = 'web';
    const browserNotifications: Array<{ title: string; body?: string }> = [];
    let permission: 'default' | 'granted' | 'denied' = 'default';

    function MockNotification(title: string, options?: { body?: string }) {
      browserNotifications.push({ title, body: options?.body });
    }
    (MockNotification as any).permission = permission;
    (MockNotification as any).requestPermission = async () => {
      permission = 'granted';
      (MockNotification as any).permission = 'granted';
      return 'granted';
    };

    (globalThis as any).window = { Notification: MockNotification };

    expect(await getNotificationPermissionStatus()).toBe('undetermined');
    const reg = await registerForPushNotifications(PATIENT_ID);
    expect(reg.status).toBe('granted');
    expect(reg.token).toBeNull();
    expect(await getNotificationPermissionStatus()).toBe('granted');

    await scheduleLocalNotification('Test Alert', 'Real-time alert body', {
      type: 'system',
      category: 'system',
    });

    expect(browserNotifications).toEqual([{ title: 'Test Alert', body: 'Real-time alert body' }]);
    expect(emittedEvents.some((e) => e.event === IN_APP_BANNER_EVENT)).toBe(true);
  });

  test('iOS & Android platforms set up notification channels, fetch Expo token, and schedule native notifications', async () => {
    mockOs = 'android';
    mockPermissionStatus = 'undetermined';
    mockRequestPermissionStatus = 'granted';

    const reg = await registerForPushNotifications(PATIENT_ID);
    expect(reg.status).toBe('granted');
    expect(reg.token).toBe(mockExpoPushToken);
    expect(channelCalls).toEqual(['default', 'appointments', 'reminders', 'messages', 'clinic']);
    expect(storeMap.get('push_token')).toBe(mockExpoPushToken);

    await scheduleLocalNotification('Reminder', 'Take medication at 8 PM', {
      category: 'reminders',
    });
    expect(scheduledCalls).toHaveLength(1);

    mockOs = 'ios';
    await scheduleLocalNotification('Lab Ready', 'Your lab result is ready', {
      category: 'clinic',
    });
    expect(scheduledCalls).toHaveLength(2);
  });

  test('Remote sync, unread counts, banner event emission, mark-read, and clear-all work cleanly', async () => {
    mockOs = 'web';
    remoteNotificationsResponse = [
      {
        id: 'rem-1',
        type: 'AppointmentReminder',
        category: 'Appointments',
        title: 'Visit Tomorrow',
        body: 'Demo Family Clinic at 8:00 AM',
        isRead: false,
        readAt: null,
        expiresAt: null,
        sourceId: 'appt-1',
        payload: JSON.stringify({ appointmentId: 'appt-1' }),
        createdAt: new Date().toISOString(),
      },
      {
        id: 'rem-2',
        type: 'LabResult',
        category: 'Clinic',
        title: 'CBC Result Ready',
        body: 'Tap to inspect your report',
        isRead: true,
        readAt: new Date().toISOString(),
        expiresAt: null,
        sourceId: 'doc-1',
        payload: null,
        createdAt: new Date().toISOString(),
      },
    ];

    await syncNotificationsFromBackend(mockGetToken, PATIENT_ID);
    expect(await getUnreadCount(PATIENT_ID)).toBe(1);
    const list = await getNotifications(PATIENT_ID);
    expect(list).toHaveLength(2);

    const newRemoteEvent = emittedEvents.find((e) => e.event === NEW_REMOTE_NOTIFICATIONS_EVENT);
    expect(newRemoteEvent).toBeDefined();
    expect((newRemoteEvent!.payload as Array<{ id: string }>).map((x) => x.id)).toEqual(['rem-1']);

    await saveNotification(PATIENT_ID, {
      type: 'system',
      category: 'system',
      title: 'Test Notification',
      body: 'Local delivery test',
    });
    expect(await getUnreadCount(PATIENT_ID)).toBe(2);

    await markAllAsReadWithSync(mockGetToken, PATIENT_ID);
    expect(await getUnreadCount(PATIENT_ID)).toBe(0);

    await clearAllNotificationsWithSync(mockGetToken, PATIENT_ID);
    expect(await getNotifications(PATIENT_ID)).toHaveLength(0);
  });
});
