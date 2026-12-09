import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import React, { act } from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime';

// ── Unify React instance across patient-app and workspace root ────────────────
for (const reactPkg of [
  '../../../node_modules/react',
  '../../../packages/comms-sdk/node_modules/react',
]) {
  try {
    mock.module(require.resolve(reactPkg), () => ({ ...React, default: React }));
  } catch {
    /* not present */
  }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-runtime`), () => ReactJsxRuntime);
  } catch {
    /* not present */
  }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-dev-runtime`), () => ReactJsxDevRuntime);
  } catch {
    /* not present */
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
  for (const spec of specifiers) {
    mock.module(spec, factory);
  }
}

// ── Mutable platform, storage, network & Clerk harness ───────────────────────
const platformState: { OS: 'ios' | 'android' | 'web' } = { OS: 'ios' };
const secureStoreMap = new Map<string, string>();
const operationLog: string[] = [];

const mockClerkState = {
  isLoaded: true,
  isSignedIn: true,
  userId: 'user_prev_1' as string | null,
  sessionId: 'sess_prev_1' as string | null,
  token: 'jwt-prev-1' as string | null,
  user: {
    id: 'user_prev_1',
    firstName: 'Maria',
    lastName: 'Clara',
    fullName: 'Maria Clara',
    primaryEmailAddress: { emailAddress: 'maria@example.com' },
  } as Record<string, unknown> | null,
};

let signOutImpl: () => Promise<void> = async () => {
  operationLog.push(`signOut:jwt=${secureStoreMap.get('__clerk_client_jwt') ?? 'MISSING'}`);
  mockClerkState.isSignedIn = false;
  mockClerkState.userId = null;
  mockClerkState.sessionId = null;
  mockClerkState.token = null;
  mockClerkState.user = null;
};

const networkState = { isOnline: true };

let getPatientImpl: (
  getToken: () => Promise<string | null>,
  clerkUserId: string,
) => Promise<{ id: string; firstName?: string; lastName?: string } | null> = async (
  _getToken,
  clerkUserId,
) => {
  operationLog.push(`getPatientByClerkId:${clerkUserId}`);
  return { id: `pat-for-${clerkUserId}`, firstName: 'Maria', lastName: 'Clara' };
};

let clearAllDataCount = 0;
let clearPendingRedirectCount = 0;

mock.module('react-native', () => ({
  Platform: {
    get OS() {
      return platformState.OS;
    },
    select: (obj: Record<string, unknown>) => obj?.[platformState.OS] ?? obj?.default,
  },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
  DeviceEventEmitter: {
    emit: () => {},
    addListener: () => ({ remove: () => {} }),
  },
}));

mock.module('expo-local-authentication', () => ({
  authenticateAsync: async () => ({ success: false, error: 'user_fallback' }),
}));

mock.module('@clerk/expo', () => ({
  useAuth: () => ({
    isLoaded: mockClerkState.isLoaded,
    isSignedIn: mockClerkState.isSignedIn,
    userId: mockClerkState.userId,
    sessionId: mockClerkState.sessionId,
    getToken: async () => mockClerkState.token,
  }),
  useUser: () => ({
    user: mockClerkState.user,
    isLoaded: mockClerkState.isLoaded,
  }),
  useClerk: () => ({
    signOut: () => signOutImpl(),
  }),
}));

mock.module('@clerk/expo/token-cache', () => ({
  tokenCache: {
    getToken: async (key: string) => secureStoreMap.get(key) ?? null,
    saveToken: async (key: string, token: string) => {
      secureStoreMap.set(key, token);
    },
    clearToken: async (key: string) => {
      operationLog.push(`tokenCache.clearToken:${key}`);
      secureStoreMap.delete(key);
    },
  },
}));

mockAliasAndPath(
  ['../utils/storage', 'utils/storage', path.resolve(APP_ROOT, 'utils/storage.ts')],
  () => ({
    storage: {
      getItemAsync: async (key: string) => secureStoreMap.get(key) ?? null,
      setItemAsync: async (key: string, val: string) => {
        operationLog.push(`storage.set:${key}=${val}`);
        secureStoreMap.set(key, val);
      },
      deleteItemAsync: async (key: string) => {
        operationLog.push(`storage.delete:${key}`);
        secureStoreMap.delete(key);
      },
    },
  }),
);

mockAliasAndPath(
  ['../hooks/useNetworkOnline', 'hooks/useNetworkOnline', path.resolve(APP_ROOT, 'hooks/useNetworkOnline.ts')],
  () => ({
    useNetworkOnline: () => ({ isOnline: networkState.isOnline }),
  }),
);

mockAliasAndPath(
  ['../services/api/patientApi', 'services/api/patientApi', path.resolve(APP_ROOT, 'services/api/patientApi.ts')],
  () => ({
    getPatientByClerkId: (getToken: () => Promise<string | null>, clerkUserId: string) =>
      getPatientImpl(getToken, clerkUserId),
    createPatient: async () => null,
  }),
);

mockAliasAndPath(
  ['../services/api/filesApi', 'services/api/filesApi', path.resolve(APP_ROOT, 'services/api/filesApi.ts')],
  () => ({
    hasFileApi: () => false,
  }),
);

mockAliasAndPath(
  ['../db/hydrate', 'db/hydrate', path.resolve(APP_ROOT, 'db/hydrate.ts')],
  () => ({
    upsertPatientSummary: async () => {},
  }),
);

mockAliasAndPath(
  ['../db/index', '@db/index', path.resolve(APP_ROOT, 'db/index.ts')],
  () => ({
    ensureDatabaseReady: async () => {},
    clearWebDatabaseSnapshot: async () => {
      operationLog.push('clearWebDatabaseSnapshot');
    },
  }),
);

mockAliasAndPath(
  ['../db/seedDemoData', '@db/seedDemoData', path.resolve(APP_ROOT, 'db/seedDemoData.ts')],
  () => ({
    clearAllData: async () => {
      clearAllDataCount += 1;
      operationLog.push('clearAllData');
    },
  }),
);

mockAliasAndPath(
  ['../services/storage', 'services/storage', path.resolve(APP_ROOT, 'services/storage/index.ts')],
  () => ({
    blobStorage: {
      clearCache: async () => {
        operationLog.push('blobStorage.clearCache');
      },
    },
  }),
);

mockAliasAndPath(
  ['../services/files/filesShared', path.resolve(APP_ROOT, 'services/files/filesShared.ts')],
  () => ({
    refreshDocumentTypes: async () => {},
  }),
);

mockAliasAndPath(
  ['../services/discovery/discoveryService', path.resolve(APP_ROOT, 'services/discovery/discoveryService.ts')],
  () => ({
    refreshOrganizationsFromApi: async () => {},
    refreshClinicsFromApi: async () => {},
  }),
);

mockAliasAndPath(
  ['../services/sync/documentsSyncService', path.resolve(APP_ROOT, 'services/sync/documentsSyncService.ts')],
  () => ({
    pullDocumentChanges: async () => {},
  }),
);

mockAliasAndPath(
  ['../services/search/networkDirectory', path.resolve(APP_ROOT, 'services/search/networkDirectory.ts')],
  () => ({
    clearNetworkDirectoryCache: async () => {},
    refreshNetworkDirectory: async () => {},
  }),
);

mockAliasAndPath(
  ['../services/home/legacyWelcomeBanner', path.resolve(APP_ROOT, 'services/home/legacyWelcomeBanner.ts')],
  () => ({
    markLegacyWelcomeBannerPending: async () => {},
  }),
);

mockAliasAndPath(
  ['../navigation/pendingRedirect', path.resolve(APP_ROOT, 'navigation/pendingRedirect.ts')],
  () => ({
    clearPendingRedirectPath: () => {
      clearPendingRedirectCount += 1;
      operationLog.push('clearPendingRedirectPath');
    },
  }),
);

mockAliasAndPath(
  ['../services/profile/clerkProfileSync', path.resolve(APP_ROOT, 'services/profile/clerkProfileSync.ts')],
  () => ({
    syncPatientProfileToClerk: async () => {},
  }),
);

const {
  buildClerkSessionKey,
  isClerkSessionSuppressed,
  resolveNavAccess,
} = await import('../utils/sessionExpiry');
const { AuthProvider, useAuth } = await import('../contexts/AuthContext');

// ── Minimal DOM host for React 19 createRoot in Bun (zero external DOM deps) ─
class FakeHTMLIFrameElement {}
class FakeHTMLElement {}

function createFakeLocalStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      operationLog.push(`localStorage.remove:${key}`);
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    _map: store,
  };
}

function createFakeDom() {
  const createNode = (tagName: string) => {
    const node: any = {
      nodeType: 1,
      nodeName: tagName.toUpperCase(),
      tagName: tagName.toUpperCase(),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [] as any[],
      style: {},
      ownerDocument: null as any,
      parentNode: null as any,
      appendChild(child: any) {
        child.parentNode = node;
        node.childNodes.push(child);
        return child;
      },
      removeChild(child: any) {
        const idx = node.childNodes.indexOf(child);
        if (idx >= 0) node.childNodes.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      insertBefore(child: any, ref: any) {
        child.parentNode = node;
        const idx = ref ? node.childNodes.indexOf(ref) : -1;
        if (idx >= 0) node.childNodes.splice(idx, 0, child);
        else node.childNodes.push(child);
        return child;
      },
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
      removeAttribute() {},
    };
    return node;
  };

  const doc: any = {
    nodeType: 9,
    nodeName: '#document',
    defaultView: null as any,
    activeElement: null,
    documentElement: null as any,
    body: null as any,
    createElement(tag: string) {
      const el = createNode(tag);
      el.ownerDocument = doc;
      return el;
    },
    createTextNode(text: string) {
      return {
        nodeType: 3,
        nodeName: '#text',
        nodeValue: text,
        ownerDocument: doc,
        parentNode: null,
      };
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const localStorage = createFakeLocalStorage();
  const win: any = {
    document: doc,
    localStorage,
    HTMLIFrameElement: FakeHTMLIFrameElement,
    HTMLElement: FakeHTMLElement,
    addEventListener() {},
    removeEventListener() {},
  };

  doc.documentElement = doc.createElement('html');
  doc.body = doc.createElement('body');
  doc.defaultView = win;

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  (globalThis as any).window = win;
  (globalThis as any).document = doc;
  (globalThis as any).HTMLElement = FakeHTMLElement;
  (globalThis as any).HTMLIFrameElement = FakeHTMLIFrameElement;

  return { win, doc, container, localStorage };
}

function flushMicrotasks(ticks = 6) {
  return (async () => {
    for (let i = 0; i < ticks; i++) {
      await Promise.resolve();
    }
  })();
}

describe('Issue #390: Patient App Sign-Out Session Revocation & PIN Loop Prevention', () => {
  let root: Root | null = null;
  let fakeLocalStorage: ReturnType<typeof createFakeLocalStorage> | null = null;
  let container: HTMLElement | null = null;
  let latestAuth: ReturnType<typeof useAuth> | null = null;
  let forceRerender: (() => void) | null = null;
  const originalPublishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const originalWindow = (globalThis as any).window;
  const originalDocument = (globalThis as any).document;
  const originalHTMLElement = (globalThis as any).HTMLElement;
  const originalHTMLIFrameElement = (globalThis as any).HTMLIFrameElement;

  function Harness() {
    latestAuth = useAuth();
    return null;
  }

  function Host() {
    const [, setTick] = React.useState(0);
    forceRerender = () => setTick((t) => t + 1);
    return React.createElement(AuthProvider, null, React.createElement(Harness));
  }

  async function mountProvider() {
    const dom = createFakeDom();
    fakeLocalStorage = dom.localStorage;
    container = dom.container as unknown as HTMLElement;
    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(Host));
      await flushMicrotasks();
    });
  }

  async function rerenderHarness() {
    await act(async () => {
      forceRerender?.();
      await flushMicrotasks();
    });
  }

  beforeEach(() => {
    platformState.OS = 'ios';
    secureStoreMap.clear();
    operationLog.length = 0;
    clearAllDataCount = 0;
    clearPendingRedirectCount = 0;
    networkState.isOnline = true;
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_12345abcde';

    mockClerkState.isLoaded = true;
    mockClerkState.isSignedIn = true;
    mockClerkState.userId = 'user_prev_1';
    mockClerkState.sessionId = 'sess_prev_1';
    mockClerkState.token = 'jwt-prev-1';
    mockClerkState.user = {
      id: 'user_prev_1',
      firstName: 'Maria',
      lastName: 'Clara',
      fullName: 'Maria Clara',
      primaryEmailAddress: { emailAddress: 'maria@example.com' },
    };

    signOutImpl = async () => {
      operationLog.push(`signOut:jwt=${secureStoreMap.get('__clerk_client_jwt') ?? 'MISSING'}`);
      mockClerkState.isSignedIn = false;
      mockClerkState.userId = null;
      mockClerkState.sessionId = null;
      mockClerkState.token = null;
      mockClerkState.user = null;
    };

    getPatientImpl = async (_getToken, clerkUserId) => {
      operationLog.push(`getPatientByClerkId:${clerkUserId}`);
      return { id: `pat-for-${clerkUserId}`, firstName: 'Maria', lastName: 'Clara' };
    };

    // Seed an active authenticated patient session with PIN + Clerk client JWT + resource cache
    secureStoreMap.set('has_pin', 'true');
    secureStoreMap.set('app_pin', 'salt:hash:10000');
    secureStoreMap.set('app_pin_salt', 'salt');
    secureStoreMap.set('internal_patient_id', 'pat-for-user_prev_1');
    secureStoreMap.set('app_bootstrap_complete', 'true');
    secureStoreMap.set('__clerk_client_jwt', 'live-clerk-client-jwt-token');
    secureStoreMap.set('__clerk_cache_client_abcde-latest', 'A');
    secureStoreMap.set('__clerk_cache_client_abcde-A-complete', 'true');
    secureStoreMap.set('__clerk_cache_client_abcde-A-metadata', JSON.stringify({ totalChunks: 1 }));
    secureStoreMap.set('__clerk_cache_client_abcde-A-chunk-0', '{"sessions":["sess_prev_1"]}');
    secureStoreMap.set('__clerk_cache_session_jwt_abcde-latest', 'A');
    secureStoreMap.set('__clerk_cache_session_jwt_abcde-A-complete', 'true');
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    (globalThis as any).window = originalWindow;
    (globalThis as any).document = originalDocument;
    (globalThis as any).HTMLElement = originalHTMLElement;
    (globalThis as any).HTMLIFrameElement = originalHTMLIFrameElement;
    fakeLocalStorage = null;
    container = null;
    latestAuth = null;
    forceRerender = null;
    if (originalPublishableKey === undefined) {
      delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
    } else {
      process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = originalPublishableKey;
    }
  });

  describe('1. Pure session suppression & navigation access helpers', () => {
    test('buildClerkSessionKey and isClerkSessionSuppressed suppress only the exact signed-out session', () => {
      const oldKey = buildClerkSessionKey('user_prev_1', 'sess_prev_1');
      const sameUserNewSession = buildClerkSessionKey('user_prev_1', 'sess_new_2');
      const otherUserSession = buildClerkSessionKey('user_other_2', 'sess_other_1');

      expect(oldKey).toBe('user_prev_1:sess_prev_1');
      expect(buildClerkSessionKey(null, 'sess_prev_1')).toBeNull();
      expect(isClerkSessionSuppressed(true, oldKey, oldKey)).toBe(true);
      expect(isClerkSessionSuppressed(true, sameUserNewSession, oldKey)).toBe(false);
      expect(isClerkSessionSuppressed(true, otherUserSession, oldKey)).toBe(false);
      expect(isClerkSessionSuppressed(false, oldKey, oldKey)).toBe(false);
    });

    test('resolveNavAccess holds isAppLoading=true and blocks SetupPIN/Main/Auth while isLoggingOut=true', () => {
      const midLogoutNav = resolveNavAccess({
        isAuthenticated: true,
        isInitialized: true,
        internalPatientId: 'pat-1',
        hasPIN: false, // PIN already cleared while Clerk hasn't settled yet
        isLocked: false,
        isLoading: false,
        isLoggingOut: true,
        onboardingComplete: true,
        onboardingLoading: false,
        isClerkLoaded: true,
        isClerkSignedIn: true,
        isReauthenticating: true,
      });

      expect(midLogoutNav.isAppLoading).toBe(true);
      expect(midLogoutNav.isSettingUpPIN).toBe(false);
      expect(midLogoutNav.isSettingUpPINWeb).toBe(false);
      expect(midLogoutNav.isMainReady).toBe(false);
      expect(midLogoutNav.isMainReadyWeb).toBe(false);
      expect(midLogoutNav.isInAuthFlow).toBe(false);
      expect(midLogoutNav.isLocked).toBe(false);
    });
  });

  describe('2. Ordered signOut() execution & local vault wipe', () => {
    test('calls signOut() BEFORE deleting __clerk_client_jwt or wiping local vault data, then routes cleanly to Auth/Login', async () => {
      await mountProvider();
      expect(latestAuth?.isAuthenticated).toBe(true);
      expect(latestAuth?.isClerkSignedIn).toBe(true);
      expect(latestAuth?.hasPIN).toBe(true);

      operationLog.length = 0;

      await act(async () => {
        await latestAuth!.logout();
        await flushMicrotasks();
      });
      await rerenderHarness();

      // 1. Clerk signOut saw the intact __clerk_client_jwt before any cleanup ran
      const signOutIndex = operationLog.findIndex((entry) => entry.startsWith('signOut:'));
      const clearVaultIndex = operationLog.indexOf('clearAllData');
      const tokenClearIndex = operationLog.indexOf('tokenCache.clearToken:__clerk_client_jwt');
      const storageDeleteJwtIndex = operationLog.indexOf('storage.delete:__clerk_client_jwt');

      expect(signOutIndex).toBeGreaterThanOrEqual(0);
      expect(operationLog[signOutIndex]).toBe('signOut:jwt=live-clerk-client-jwt-token');
      expect(clearVaultIndex).toBeGreaterThan(signOutIndex);
      expect(tokenClearIndex).toBeGreaterThan(signOutIndex);
      expect(storageDeleteJwtIndex).toBeGreaterThan(signOutIndex);

      // 2. Fallback cleanup wiped __clerk_client_jwt, Clerk resource cache slots, and vault keys
      expect(secureStoreMap.has('__clerk_client_jwt')).toBe(false);
      expect(secureStoreMap.has('__clerk_cache_client_abcde-latest')).toBe(false);
      expect(secureStoreMap.has('__clerk_cache_client_abcde-A-complete')).toBe(false);
      expect(secureStoreMap.has('__clerk_cache_client_abcde-A-chunk-0')).toBe(false);
      expect(secureStoreMap.has('__clerk_cache_session_jwt_abcde-A-complete')).toBe(false);
      expect(secureStoreMap.has('internal_patient_id')).toBe(false);
      expect(secureStoreMap.has('has_pin')).toBe(false);
      expect(clearAllDataCount).toBe(1);
      expect(clearPendingRedirectCount).toBe(1);

      // 3. Resulting navigation state routes directly to Login (Auth), never SetupPIN or Main
      expect(latestAuth?.isLoggingOut).toBe(false);
      expect(latestAuth?.isClerkSignedIn).toBe(false);
      expect(latestAuth?.isAuthenticated).toBe(false);
      expect(latestAuth?.isInitialized).toBe(false);
      expect(latestAuth?.hasPIN).toBe(false);
      expect(latestAuth?.internalPatientId).toBeNull();
      expect(latestAuth?.userId).toBeNull();

      const nav = resolveNavAccess({
        isAuthenticated: latestAuth!.isAuthenticated,
        isInitialized: latestAuth!.isInitialized,
        internalPatientId: latestAuth!.internalPatientId,
        hasPIN: latestAuth!.hasPIN,
        isLocked: latestAuth!.isLocked,
        isLoading: latestAuth!.isLoading,
        isLoggingOut: latestAuth!.isLoggingOut,
        onboardingComplete: true,
        onboardingLoading: false,
        isClerkLoaded: latestAuth!.isClerkLoaded,
        isClerkSignedIn: latestAuth!.isClerkSignedIn,
        isReauthenticating: latestAuth!.isReauthenticating,
      });
      expect(nav.isAppLoading).toBe(false);
      expect(nav.isInAuthFlow).toBe(true);
      expect(nav.isSettingUpPIN).toBe(false);
      expect(nav.isMainReady).toBe(false);
    });

    test('on web, calls signOut() BEFORE clearing window.localStorage __clerk* keys and vault keys', async () => {
      platformState.OS = 'web';
      await mountProvider();
      fakeLocalStorage!.setItem('__clerk_client_jwt', 'web-clerk-jwt');
      fakeLocalStorage!.setItem('__clerk_environment', '{"env":true}');
      fakeLocalStorage!.setItem('has_pin', 'true');
      fakeLocalStorage!.setItem('onboarding_complete', 'true');

      signOutImpl = async () => {
        operationLog.push(
          `webSignOut:lsJwt=${fakeLocalStorage!.getItem('__clerk_client_jwt') ?? 'MISSING'}`,
        );
        mockClerkState.isSignedIn = false;
        mockClerkState.userId = null;
        mockClerkState.sessionId = null;
        mockClerkState.token = null;
        mockClerkState.user = null;
      };

      operationLog.length = 0;

      await act(async () => {
        await latestAuth!.logout();
        await flushMicrotasks();
      });
      await rerenderHarness();

      const signOutIndex = operationLog.findIndex((entry) => entry.startsWith('webSignOut:'));
      const lsRemoveJwtIndex = operationLog.indexOf('localStorage.remove:__clerk_client_jwt');
      const lsRemoveEnvIndex = operationLog.indexOf('localStorage.remove:__clerk_environment');

      expect(signOutIndex).toBeGreaterThanOrEqual(0);
      expect(operationLog[signOutIndex]).toBe('webSignOut:lsJwt=web-clerk-jwt');
      expect(lsRemoveJwtIndex).toBeGreaterThan(signOutIndex);
      expect(lsRemoveEnvIndex).toBeGreaterThan(signOutIndex);
      expect(fakeLocalStorage!.getItem('__clerk_client_jwt')).toBeNull();
      expect(fakeLocalStorage!.getItem('__clerk_environment')).toBeNull();
      expect(fakeLocalStorage!.getItem('has_pin')).toBeNull();
      // Onboarding flag must remain preserved across logout
      expect(fakeLocalStorage!.getItem('onboarding_complete')).toBe('true');
    });
  });

  describe('3. Failed / offline signOut() session suppression & recovery', () => {
    test('suppresses stale Clerk session when signOut() fails offline, blocks CreatePIN loop, retries once back online, and allows fresh re-login', async () => {
      networkState.isOnline = false;
      let signOutAttempts = 0;
      signOutImpl = async () => {
        signOutAttempts += 1;
        operationLog.push(`signOut-attempt-${signOutAttempts}`);
        if (!networkState.isOnline) {
          // Simulates offline failure: Clerk throws and leaves in-memory isSignedIn === true
          throw new Error('Network request failed');
        }
        mockClerkState.isSignedIn = false;
        mockClerkState.userId = null;
        mockClerkState.sessionId = null;
        mockClerkState.token = null;
        mockClerkState.user = null;
      };

      await mountProvider();
      operationLog.length = 0;

      // Offline logout
      await act(async () => {
        await latestAuth!.logout();
        await flushMicrotasks();
      });
      await rerenderHarness();

      // Clerk raw hook still thinks user_prev_1:sess_prev_1 is signed in,
      // but AuthContext suppresses it and NEVER re-bootstraps or prompts SetupPIN!
      expect(mockClerkState.isSignedIn).toBe(true);
      expect(latestAuth?.isClerkSignedIn).toBe(false);
      expect(latestAuth?.isAuthenticated).toBe(false);
      expect(latestAuth?.isLoading).toBe(false);
      expect(latestAuth?.isLoggingOut).toBe(false);
      expect(latestAuth?.userId).toBeNull();
      expect(latestAuth?.clerkSessionId).toBeNull();
      expect(await latestAuth!.getToken()).toBeNull();
      expect(operationLog.some((e) => e.startsWith('getPatientByClerkId:'))).toBe(false);

      const offlinePostLogoutNav = resolveNavAccess({
        isAuthenticated: latestAuth!.isAuthenticated,
        isInitialized: latestAuth!.isInitialized,
        internalPatientId: latestAuth!.internalPatientId,
        hasPIN: latestAuth!.hasPIN,
        isLocked: latestAuth!.isLocked,
        isLoading: latestAuth!.isLoading,
        isLoggingOut: latestAuth!.isLoggingOut,
        onboardingComplete: true,
        onboardingLoading: false,
        isClerkLoaded: latestAuth!.isClerkLoaded,
        isClerkSignedIn: latestAuth!.isClerkSignedIn,
        isReauthenticating: latestAuth!.isReauthenticating,
      });
      expect(offlinePostLogoutNav.isAppLoading).toBe(false);
      expect(offlinePostLogoutNav.isInAuthFlow).toBe(true);
      expect(offlinePostLogoutNav.isSettingUpPIN).toBe(false);
      expect(offlinePostLogoutNav.isMainReady).toBe(false);

      // Reconnecting online retries signOut() once to clear Clerk's in-memory session
      networkState.isOnline = true;
      await rerenderHarness();
      expect(signOutAttempts).toBe(2);
      expect(mockClerkState.isSignedIn).toBe(false);

      // Re-signing in as the SAME user with a new Clerk sessionId bootstraps cleanly
      mockClerkState.isSignedIn = true;
      mockClerkState.userId = 'user_prev_1';
      mockClerkState.sessionId = 'sess_fresh_2';
      mockClerkState.token = 'jwt-fresh-2';
      mockClerkState.user = { id: 'user_prev_1', firstName: 'Maria', lastName: 'Clara' };
      await rerenderHarness();

      expect(latestAuth?.isClerkSignedIn).toBe(true);
      expect(latestAuth?.isAuthenticated).toBe(true);
      expect(latestAuth?.internalPatientId).toBe('pat-for-user_prev_1');
      expect(latestAuth?.isInitialized).toBe(true);
      expect(await latestAuth!.getToken()).toBe('jwt-fresh-2');
    });

    test('signing into a new session immediately clears suppression even if Clerk never transitioned through isSignedIn=false', async () => {
      signOutImpl = async () => {
        throw new Error('401 session already revoked by revokeAllDeviceSessions');
      };

      await mountProvider();
      await act(async () => {
        await latestAuth!.logout();
        await flushMicrotasks();
      });
      await rerenderHarness();

      expect(latestAuth?.isClerkSignedIn).toBe(false);
      expect(latestAuth?.isAuthenticated).toBe(false);

      // New sign-in arrives directly with a new sessionId
      mockClerkState.sessionId = 'sess_new_after_revoke';
      mockClerkState.token = 'jwt-new-after-revoke';
      await rerenderHarness();

      expect(latestAuth?.isClerkSignedIn).toBe(true);
      expect(latestAuth?.isAuthenticated).toBe(true);
      expect(latestAuth?.clerkSessionId).toBe('sess_new_after_revoke');
    });
  });

  describe('4. Concurrency, in-flight verifyUser cancellation, and screen wiring invariants', () => {
    test('discards in-flight verifyUser results that resolve after logout() starts and coalesces concurrent logout() calls', async () => {
      // Boot without cached internalPatientId so verifyUser blocks on getPatientByClerkId
      secureStoreMap.delete('internal_patient_id');
      secureStoreMap.delete('app_bootstrap_complete');
      secureStoreMap.delete('has_pin');

      let resolvePatient!: (value: { id: string; firstName: string; lastName: string } | null) => void;
      getPatientImpl = () =>
        new Promise((resolve) => {
          resolvePatient = resolve;
        });

      let resolveSignOut!: () => void;
      let signOutCalls = 0;
      signOutImpl = () => {
        signOutCalls += 1;
        return new Promise<void>((resolve) => {
          resolveSignOut = () => {
            mockClerkState.isSignedIn = false;
            mockClerkState.userId = null;
            mockClerkState.sessionId = null;
            mockClerkState.token = null;
            resolve();
          };
        });
      };

      await mountProvider();
      expect(latestAuth?.isLoading).toBe(true);

      // Trigger two concurrent logout() calls while verifyUser is still in-flight
      let logoutP1!: Promise<void>;
      let logoutP2!: Promise<void>;
      await act(async () => {
        logoutP1 = latestAuth!.logout();
        logoutP2 = latestAuth!.logout();
        await flushMicrotasks(2);
      });
      expect(latestAuth?.isLoggingOut).toBe(true);
      expect(signOutCalls).toBe(1);

      // Old in-flight getPatientByClerkId resolves mid-logout — must be ignored
      await act(async () => {
        resolvePatient({ id: 'pat-stale-from-previous-user', firstName: 'Stale', lastName: 'User' });
        await flushMicrotasks();
      });

      // Finish signOut
      await act(async () => {
        resolveSignOut();
        await Promise.all([logoutP1, logoutP2]);
        await flushMicrotasks();
      });
      await rerenderHarness();

      expect(signOutCalls).toBe(1);
      expect(latestAuth?.isLoggingOut).toBe(false);
      expect(latestAuth?.isAuthenticated).toBe(false);
      expect(latestAuth?.internalPatientId).toBeNull();
      expect(latestAuth?.isInitialized).toBe(false);
      expect(secureStoreMap.has('internal_patient_id')).toBe(false);
      expect(secureStoreMap.has('app_bootstrap_complete')).toBe(false);
    });

    test('useNavState, RootStack.web, and LoadingScreen wire isLoggingOut guard', () => {
      const readApp = (relPath: string) =>
        fs.readFileSync(path.resolve(APP_ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');

      expect(readApp('hooks/useNavState.ts')).toContain('isLoggingOut: Boolean(auth.isLoggingOut)');
      expect(readApp('navigation/navigators/RootStack.web.tsx')).toContain(
        'isLoggingOut: Boolean(auth.isLoggingOut)',
      );
      const loadingSrc = readApp('navigation/screens/Loading.screen.tsx');
      expect(loadingSrc).toContain('isLoggingOut');
      expect(loadingSrc).toContain('!isLoggingOut &&');
    });
  });
});
