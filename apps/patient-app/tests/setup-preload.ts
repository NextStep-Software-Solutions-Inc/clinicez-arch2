import { mock } from 'bun:test';

/**
 * Global Bun test preload for patient-app.
 *
 * Ensures React Native Flow entrypoints (`react-native/index.js`) and native
 * Expo/SQLite bindings are stubbed BEFORE any test file executes CJS `require(...)`
 * inside `try/catch` blocks. Without pre-stubbing, Bun 1.3.x caches the failed
 * `SyntaxError: Unexpected typeof` module record when `require('react-native')`
 * or `require('@db/index')` fails inside a `try/catch`, causing subsequent test
 * files that call `mock.module(...)` to throw an unhandled error between tests.
 *
 * Individual test suites remain free to call `mock.module(...)` to override any
 * of these defaults for specific scenarios.
 */
if (typeof (globalThis as Record<string, unknown>).__DEV__ === 'undefined') {
  (globalThis as Record<string, unknown>).__DEV__ = false;
}
if (!process.env.EXPO_PUBLIC_CLINIC_APP_SCHEME) {
  process.env.EXPO_PUBLIC_CLINIC_APP_SCHEME = 'clinicez';
}

mock.module('react-native', () => ({
  Platform: {
    OS: 'web',
    select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default,
  },
  StyleSheet: {
    create: <T>(styles: T): T => styles,
    flatten: <T>(styles: T): T => styles,
    hairlineWidth: 1,
  },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Easing: {
    out: (fn: unknown) => fn,
    in: (fn: unknown) => fn,
    inOut: (fn: unknown) => fn,
    cubic: (t: number) => t,
    quad: (t: number) => t,
    linear: (t: number) => t,
  },
  DeviceEventEmitter: {
    emit: () => {},
    addListener: () => ({ remove: () => {} }),
  },
  TurboModuleRegistry: {
    get: () => null,
    getEnforcing: () => ({}),
  },
  Dimensions: {
    get: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
  useColorScheme: () => 'light',
  Animated: {
    Value: class {
      constructor(public _v = 0) {}
      setValue(v: number) { this._v = v; }
      stopAnimation() {}
      interpolate() { return this._v; }
    },
    View: 'Animated.View',
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({ start: () => {}, stop: () => {} }),
    timing: () => ({ start: (cb?: () => void) => cb?.(), stop: () => {} }),
    parallel: () => ({ start: (cb?: () => void) => cb?.(), stop: () => {} }),
  },
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  TouchableHighlight: 'TouchableHighlight',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  FlatList: 'FlatList',
  RefreshControl: 'RefreshControl',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  TextInput: 'TextInput',
  ActivityIndicator: 'ActivityIndicator',
  Image: 'Image',
  Modal: 'Modal',
  Linking: { openURL: async () => {} },
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => {} };
    }
    removeAllListeners() {}
  },
  processColor: (color: unknown) => color,
}));

await import('react-native');

mock.module('expo-sqlite', () => ({
  openDatabaseSync: () => ({}),
}));

mock.module('expo-constants', () => ({
  default: { expoConfig: { scheme: 'clinicez-patient', extra: {} } },
}));

mock.module('drizzle-orm/expo-sqlite', () => ({
  drizzle: () => ({}),
}));

mock.module('react-native-safe-area-context', () => ({
  SafeAreaProvider: 'SafeAreaProvider',
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

mock.module('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
    addEventListener: () => () => {},
  },
  fetch: async () => ({ isConnected: true, isInternetReachable: true }),
}));

mock.module('expo-crypto', () => ({
  getRandomBytes: (n: number) => {
    const bytes = new Uint8Array(n);
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  },
  digestStringAsync: async (_algo: string, s: string) => {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  },
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  randomUUID: () => globalThis.crypto.randomUUID(),
}));

export interface MockSecureStore {
  get?(key: string): string | undefined | null;
  set?(key: string, val: string): void;
  delete?(key: string): void | boolean;
  [key: string]: unknown;
}

declare global {
  // eslint-disable-next-line no-var
  var __secureStoreMap: Map<string, string> | undefined;
  // eslint-disable-next-line no-var
  var __customSecureStore: MockSecureStore | undefined;
}

const __defaultSecureStore = new Map<string, string>();
globalThis.__secureStoreMap = __defaultSecureStore;

mock.module('expo-secure-store', () => ({
  getItemAsync: async (key: string) => {
    const store = globalThis.__customSecureStore || __defaultSecureStore;
    if (typeof store.get === 'function') return store.get(key) ?? null;
    const val = (store as Record<string, unknown>)[key];
    return typeof val === 'string' ? val : null;
  },
  setItemAsync: async (key: string, val: string) => {
    const store = globalThis.__customSecureStore || __defaultSecureStore;
    if (typeof store.set === 'function') store.set(key, String(val));
    else (store as Record<string, unknown>)[key] = String(val);
  },
  deleteItemAsync: async (key: string) => {
    const store = globalThis.__customSecureStore || __defaultSecureStore;
    if (typeof store.delete === 'function') store.delete(key);
    else delete (store as Record<string, unknown>)[key];
  },
}));

mock.module('@clinicez/guided-tour', () => ({
  TourProvider: ({ children }: { children?: unknown }) => children ?? null,
  TourTarget: ({ children }: { children?: unknown }) => children ?? null,
  SpotlightTourOverlay: () => null,
  useOptionalTour: () => null,
  useTour: () => null,
}));
