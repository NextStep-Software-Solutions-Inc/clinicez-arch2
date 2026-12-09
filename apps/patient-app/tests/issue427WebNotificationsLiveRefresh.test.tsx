// token-guard:ignore-file
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import * as path from 'node:path';
import React, { act } from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime';
import { notifications } from '../db/schema/notifications';

for (const reactPkg of [
  '../../../node_modules/react',
  '../../../packages/comms-sdk/node_modules/react',
]) {
  try {
    mock.module(require.resolve(reactPkg), () => ({ ...React, default: React }));
  } catch {
    /* ignore */
  }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-runtime`), () => ReactJsxRuntime);
  } catch {
    /* ignore */
  }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-dev-runtime`), () => ReactJsxDevRuntime);
  } catch {
    /* ignore */
  }
}
mock.module('react', () => ({ ...React, default: React }));
mock.module('react/jsx-runtime', () => ReactJsxRuntime);
mock.module('react/jsx-dev-runtime', () => ReactJsxDevRuntime);

const { createRoot } = await import('react-dom/client');
type Root = ReturnType<typeof createRoot>;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const APP_ROOT = path.resolve(import.meta.dir, '..');
function mockAliasAndPath(specifiers: string[], factory: () => Record<string, unknown>) {
  for (const spec of specifiers) mock.module(spec, factory);
}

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
  `);
  return { sqlite, db: drizzle(sqlite) };
}

let activeSqlite: InstanceType<typeof Database> | null = null;
let activeDb = createTestDb().db;

const emitterListeners = new Map<string, Set<(payload?: any) => void>>();
const emittedEvents: Array<{ event: string; payload: any }> = [];
const mockDeviceEventEmitter = {
  emit: (event: string, payload?: any) => {
    emittedEvents.push({ event, payload });
    emitterListeners.get(event)?.forEach((fn) => fn(payload));
  },
  addListener: (event: string, fn: (payload?: any) => void) => {
    let set = emitterListeners.get(event);
    if (!set) {
      set = new Set();
      emitterListeners.set(event, set);
    }
    set.add(fn);
    return {
      remove: () => {
        set?.delete(fn);
      },
    };
  },
};

function makeNode(tag: string, nodeType = 1): any {
  const children: any[] = [];
  const attrs: Record<string, any> = {};
  const node: any = {
    nodeType,
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    style: {},
    childNodes: children,
    children,
    parentNode: null,
    ownerDocument: null as any,
    textContent: '',
    nodeValue: '',
    appendChild(child: any) {
      child.parentNode = node;
      children.push(child);
      return child;
    },
    insertBefore(child: any, ref: any) {
      child.parentNode = node;
      const idx = children.indexOf(ref);
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child: any) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    setAttribute(k: string, v: any) {
      attrs[k] = String(v);
    },
    getAttribute(k: string) {
      return attrs[k] ?? null;
    },
    removeAttribute(k: string) {
      delete attrs[k];
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
  };
  Object.defineProperty(node, 'firstChild', { get: () => children[0] ?? null });
  Object.defineProperty(node, 'lastChild', { get: () => children[children.length - 1] ?? null });
  Object.defineProperty(node, 'nextSibling', {
    get: () => {
      if (!node.parentNode) return null;
      const sibs = node.parentNode.childNodes;
      const idx = sibs.indexOf(node);
      return idx >= 0 ? (sibs[idx + 1] ?? null) : null;
    },
  });
  return node;
}

function collectText(node: any): string {
  if (!node) return '';
  if (node.nodeType === 3) return String(node.nodeValue ?? node.textContent ?? '');
  if ((!node.childNodes || node.childNodes.length === 0) && node.textContent) {
    return String(node.textContent);
  }
  return (node.childNodes ?? []).map(collectText).join(' ');
}

const RNComp = (name: string) =>
  React.forwardRef(({ children, testID, ...rest }: any, ref: any) =>
    React.createElement(
      'div',
      { ref, 'data-rn': name, 'data-testid': testID, onClick: rest.onPress },
      typeof children === 'function' ? children({ hovered: false, pressed: false }) : children,
    ),
  );

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default },
  DeviceEventEmitter: mockDeviceEventEmitter,
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFillObject: {} },
  View: RNComp('View'),
  Text: RNComp('Text'),
  Pressable: RNComp('Pressable'),
  RefreshControl: RNComp('RefreshControl'),
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(v: any) {
        this.val = v;
      }
      interpolate() {
        return this;
      }
    },
    event: () => () => {},
    ScrollView: RNComp('Animated.ScrollView'),
    View: RNComp('Animated.View'),
  },
}));

mock.module('expo-notifications', () => ({
  PermissionStatus: { UNDETERMINED: 'undetermined', GRANTED: 'granted', DENIED: 'denied' },
  AndroidImportance: { MAX: 5, HIGH: 4 },
  getPermissionsAsync: async () => ({ status: 'granted' }),
  requestPermissionsAsync: async () => ({ status: 'granted' }),
  getExpoPushTokenAsync: async () => ({ data: null }),
  setNotificationChannelAsync: async () => {},
  addNotificationReceivedListener: () => ({ remove: () => {} }),
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  scheduleNotificationAsync: async () => 'mock-id',
}));

mock.module('@react-navigation/native', () => ({
  useFocusEffect: (cb: () => void) => {
    React.useEffect(() => {
      const cleanup = cb();
      return typeof cleanup === 'function' ? cleanup : undefined;
    }, [cb]);
  },
  useNavigation: () => ({
    navigate: () => {},
    canGoBack: () => true,
    goBack: () => {},
  }),
}));

mockAliasAndPath(
  ['@db/index', '../db/index', path.resolve(APP_ROOT, 'db/index.ts')],
  () => ({
    db: new Proxy(
      {},
      {
        get(_target, prop) {
          const value = (activeDb as any)[prop];
          return typeof value === 'function' ? value.bind(activeDb) : value;
        },
      },
    ),
  }),
);

const PATIENT_ID = 'patient-427';
const mockGetToken = async () => 'jwt-427';
let remoteItems: any[] = [];

mockAliasAndPath(
  ['services/api/notificationsApi', '../services/api/notificationsApi', path.resolve(APP_ROOT, 'services/api/notificationsApi.ts')],
  () => ({
    fetchNotificationsFromBackend: async () => ({
      items: remoteItems,
      unreadCount: remoteItems.filter((i) => !i.isRead).length,
      totalCount: remoteItems.length,
    }),
    markNotificationReadOnBackend: async () => {},
    markAllNotificationsReadOnBackend: async () => {},
    fetchNotificationPreferencesFromBackend: async () => [],
    upsertNotificationPreferenceOnBackend: async () => {},
  }),
);

mockAliasAndPath(
  ['contexts/AuthContext', '../../contexts/AuthContext', path.resolve(APP_ROOT, 'contexts/AuthContext.tsx')],
  () => ({
    useAuth: () => ({
      internalPatientId: PATIENT_ID,
      getToken: mockGetToken,
    }),
  }),
);

mockAliasAndPath(
  ['hooks/usePatientId', '../../hooks/usePatientId', path.resolve(APP_ROOT, 'hooks/usePatientId.ts')],
  () => ({
    usePatientId: () => PATIENT_ID,
  }),
);

mockAliasAndPath(
  ['hooks/usePersistedTab', '../../hooks/usePersistedTab', path.resolve(APP_ROOT, 'hooks/usePersistedTab.ts')],
  () => ({
    usePersistedTab: ({ defaultValue }: { defaultValue: string }) => React.useState(defaultValue),
  }),
);

mockAliasAndPath(
  ['hooks/useScreenLayout', '../../hooks/useScreenLayout', path.resolve(APP_ROOT, 'hooks/useScreenLayout.ts')],
  () => ({
    OVERLAY_HEADER_OFFSET: 64,
    SCREEN_MAX_WIDTH: { content: 1120 },
    useScreenLayout: () => ({
      isCompact: false,
      isDesktop: false,
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
      horizontalPadding: 16,
      pageBottomPadding: 24,
      getPaddedColumnMaxWidth: (w: number) => w,
    }),
  }),
);

mockAliasAndPath(
  ['contexts/ThemeContext', '../../contexts/ThemeContext', path.resolve(APP_ROOT, 'contexts/ThemeContext.tsx')],
  () => ({
    useAppTheme: () => ({
      colors: new Proxy({}, { get: () => '#0D6963' }),
      spacing: { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
      radii: { sm: 4, md: 8, lg: 12, xl: 16, full: 999 },
      sizes: { controlMd: 40, iconSm: 16, iconMd: 20, iconLg: 24, iconXl: 32 },
    }),
  }),
);

const refreshNotificationsSpy = mock(() => {});
mockAliasAndPath(
  ['contexts/NotificationContext', '../../contexts/NotificationContext', path.resolve(APP_ROOT, 'contexts/NotificationContext.tsx')],
  () => ({
    useNotificationContext: () => ({
      unreadCount: 1,
      permissionStatus: 'granted',
      requestPermissions: async () => true,
      refreshNotifications: refreshNotificationsSpy,
    }),
  }),
);

const PassThrough = (name: string) => ({ children, title, body, label, subtitle }: any) =>
  React.createElement(
    'div',
    { 'data-comp': name },
    title,
    subtitle,
    label,
    body,
    typeof children === 'function'
      ? children({ isOpen: false, close: () => {}, consumeDragGuard: () => false })
      : children,
  );

mockAliasAndPath(['components/ui/ThemedText', '../../components/ui/ThemedText', path.resolve(APP_ROOT, 'components/ui/ThemedText.tsx')], () => ({
  default: ({ children }: any) => React.createElement('span', null, children),
}));
mockAliasAndPath(['components/ui/Button', '../../components/ui/Button', path.resolve(APP_ROOT, 'components/ui/Button.tsx')], () => ({
  default: PassThrough('Button'),
}));
mockAliasAndPath(['components/ui/CollapsibleHeader', '../../components/ui/CollapsibleHeader', path.resolve(APP_ROOT, 'components/ui/CollapsibleHeader.tsx')], () => ({
  default: PassThrough('CollapsibleHeader'),
}));
mockAliasAndPath(['components/ui/EmptyState', '../../components/ui/EmptyState', path.resolve(APP_ROOT, 'components/ui/EmptyState.tsx')], () => ({
  default: PassThrough('EmptyState'),
}));
mockAliasAndPath(['components/ui/FilterChipBar', '../../components/ui/FilterChipBar', path.resolve(APP_ROOT, 'components/ui/FilterChipBar.tsx')], () => ({
  FilterChipBar: PassThrough('FilterChipBar'),
}));
mockAliasAndPath(['components/ui/Icon', '../../components/ui/Icon', path.resolve(APP_ROOT, 'components/ui/Icon.tsx')], () => ({
  AppIcon: PassThrough('AppIcon'),
}));
mockAliasAndPath(['components/ui/IconButton', '../../components/ui/IconButton', path.resolve(APP_ROOT, 'components/ui/IconButton.tsx')], () => ({
  default: PassThrough('IconButton'),
}));
mockAliasAndPath(['components/ui/Motion', '../../components/ui/Motion', path.resolve(APP_ROOT, 'components/ui/Motion.tsx')], () => ({
  MotionCardEnter: PassThrough('MotionCardEnter'),
  MotionTransitionStage: PassThrough('MotionTransitionStage'),
}));
mockAliasAndPath(['components/ui/SearchBar', '../../components/ui/SearchBar', path.resolve(APP_ROOT, 'components/ui/SearchBar.tsx')], () => ({
  default: PassThrough('SearchBar'),
}));
mockAliasAndPath(['components/ui/SwipeActionStrip', '../../components/ui/SwipeActionStrip', path.resolve(APP_ROOT, 'components/ui/SwipeActionStrip.tsx')], () => ({
  getSwipeStripWidth: () => 80,
  SwipeActionStrip: PassThrough('SwipeActionStrip'),
}));
mockAliasAndPath(['components/discovery/DetailUiParts', '../../components/discovery/DetailUiParts', path.resolve(APP_ROOT, 'components/discovery/DetailUiParts.tsx')], () => ({
  DetailAmbientBackdrop: PassThrough('DetailAmbientBackdrop'),
  DetailHeroTitle: PassThrough('DetailHeroTitle'),
}));
mockAliasAndPath(['components/files/WebSwipeableRow.web', '../../components/files/WebSwipeableRow.web', path.resolve(APP_ROOT, 'components/files/WebSwipeableRow.web.tsx')], () => ({
  WebSwipeableRow: PassThrough('WebSwipeableRow'),
}));
mockAliasAndPath(['components/home/HomeOfflinePillBanner', '../../components/home/HomeOfflinePillBanner', path.resolve(APP_ROOT, 'components/home/HomeOfflinePillBanner.tsx')], () => ({
  LiveHomeOfflinePillBanner: PassThrough('LiveHomeOfflinePillBanner'),
}));
mockAliasAndPath(['components/records/RecordSkeletonList', '../../components/records/RecordSkeletonList', path.resolve(APP_ROOT, 'components/records/RecordSkeletonList.tsx')], () => ({
  RecordSkeletonList: PassThrough('RecordSkeletonList'),
}));
mockAliasAndPath(['utils/dialog', '../../utils/dialog', path.resolve(APP_ROOT, 'utils/dialog.ts')], () => ({
  dialog: { alert: () => {} },
}));

const { NOTIFICATIONS_CHANGED_EVENT, syncNotificationsFromBackend } = await import(
  '../services/notifications/notificationService'
);
const NotificationScreenWeb = (await import('../navigation/screens/Notification.screen.web')).default;

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('Issue #427 — Patient Web Notification.screen.web live refresh on NOTIFICATIONS_CHANGED_EVENT', () => {
  const origDocument = (globalThis as any).document;
  const origWindow = (globalThis as any).window;
  let fakeDoc: any;
  let container: any;
  let root: Root;

  beforeEach(() => {
    const created = createTestDb();
    activeSqlite = created.sqlite;
    activeDb = created.db;
    emitterListeners.clear();
    emittedEvents.length = 0;
    remoteItems = [];
    refreshNotificationsSpy.mockClear();

    fakeDoc = makeNode('#document', 9);
    fakeDoc.createElement = (tag: string) => {
      const n = makeNode(tag, 1);
      n.ownerDocument = fakeDoc;
      return n;
    };
    fakeDoc.createElementNS = (_ns: string, tag: string) => {
      const n = makeNode(tag, 1);
      n.ownerDocument = fakeDoc;
      return n;
    };
    fakeDoc.createTextNode = (txt: string) => {
      const n = makeNode('#text', 3);
      n.nodeValue = txt;
      n.textContent = txt;
      n.ownerDocument = fakeDoc;
      return n;
    };
    fakeDoc.body = makeNode('body', 1);
    fakeDoc.documentElement = makeNode('html', 1);
    const fakeWin: any = {
      document: fakeDoc,
      event: undefined,
      HTMLIFrameElement: function () {},
      HTMLElement: function () {},
      Element: function () {},
      Node: function () {},
    };
    fakeDoc.defaultView = fakeWin;
    (globalThis as any).document = fakeDoc;
    (globalThis as any).window = fakeWin;

    container = fakeDoc.createElement('div');
    fakeDoc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    (globalThis as any).document = origDocument;
    (globalThis as any).window = origWindow;
    activeSqlite?.close();
    activeSqlite = null;
  });

  test('syncNotificationsFromBackend emits NOTIFICATIONS_CHANGED_EVENT and live-updates mounted NotificationScreenWeb without reload', async () => {
    await activeDb.insert(notifications).values({
      id: 'notif-initial',
      patientId: PATIENT_ID,
      type: 'system',
      category: 'clinic',
      title: 'Welcome to ClinicEZ',
      body: 'Initial cached alert',
      data: null,
      isRead: true,
      createdAt: new Date(Date.now() - 120_000),
      readAt: new Date(Date.now() - 60_000),
      expiresAt: null,
      sourceId: null,
      deletedAt: null,
    });

    await act(async () => {
      root.render(<NotificationScreenWeb />);
    });
    await act(async () => {
      await flushMicrotasks();
    });

    expect(collectText(container)).toContain('Welcome to ClinicEZ');
    expect(collectText(container)).not.toContain('Checked In: Ticket Q-011');

    // Simulate background 60s poll syncing a newly issued ticket_issued notification
    remoteItems = [
      {
        id: 'notif-q011',
        type: 'System',
        category: 'Clinic',
        title: 'Checked In: Ticket Q-011',
        body: 'You are checked in with ticket Q-011. You are next in line!',
        isRead: false,
        readAt: null,
        expiresAt: null,
        sourceId: 'ticket-11:ticket_issued',
        payload: JSON.stringify({ queueTicketId: 'ticket-11', ticketNumber: 'Q-011', alertKind: 'ticket_issued' }),
        createdAt: new Date().toISOString(),
      },
    ];

    await act(async () => {
      await syncNotificationsFromBackend(mockGetToken, PATIENT_ID);
    });
    await act(async () => {
      await flushMicrotasks();
    });

    expect(emittedEvents.some((e) => e.event === NOTIFICATIONS_CHANGED_EVENT)).toBe(true);
    expect(collectText(container)).toContain('Checked In: Ticket Q-011');
    expect(collectText(container)).toContain('You are checked in with ticket Q-011.');
  });
});
