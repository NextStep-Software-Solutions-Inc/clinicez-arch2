import { createContext, useCallback, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { AppState, AppStateStatus, DeviceEventEmitter, Platform } from 'react-native';
import { useAuth as useClerkAuth, useClerk, useUser } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import * as Crypto from 'expo-crypto';
import CryptoJS from 'crypto-js';
import { storage as SecureStore } from '../utils/storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { getPatientByClerkId, createPatient } from '../services/api/patientApi';
import { hasFileApi } from '../services/api/filesApi';
import { upsertPatientSummary } from '../db/hydrate';
import { clearWebDatabaseSnapshot, ensureDatabaseReady } from '../db/index';
import { clearAllData } from '../db/seedDemoData';
import { blobStorage } from '../services/storage';
import { refreshDocumentTypes } from '../services/files/filesShared';
import { refreshOrganizationsFromApi, refreshClinicsFromApi } from '../services/discovery/discoveryService';
import { pullDocumentChanges } from '../services/sync/documentsSyncService';
import { clearNetworkDirectoryCache, refreshNetworkDirectory } from '../services/search/networkDirectory';
import { markLegacyWelcomeBannerPending } from '../services/home/legacyWelcomeBanner';
import { useNetworkOnline } from '../hooks/useNetworkOnline';
import {
  buildClerkSessionKey,
  computeIsSessionExpired,
  isClerkSessionSuppressed,
} from '../utils/sessionExpiry';
import { clearPendingRedirectPath } from '../navigation/pendingRedirect';
import { syncPatientProfileToClerk } from '../services/profile/clerkProfileSync';
import { clearScopedWebAvatarCaches } from '../services/profile/avatarCache';
import { clearResolvedAvatarCache } from '../hooks/useResolvedAvatarUri';

const PIN_KEY = 'app_pin';
const PIN_SALT_KEY = 'app_pin_salt';
const HAS_PIN_KEY = 'has_pin';
const BIOMETRICS_ENABLED_KEY = 'biometrics_enabled';
const LOCK_TIMEOUT_KEY = 'lock_timeout';
const INTERNAL_PATIENT_ID_KEY = 'internal_patient_id';
const BOOTSTRAP_COMPLETE_KEY = 'app_bootstrap_complete';
const CLERK_CLIENT_JWT_KEY = '__clerk_client_jwt';
const DEFAULT_LOCK_TIMEOUT_MS = 30_000;
const WEB_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 min default idle timeout on web
const PBKDF2_ITERATIONS = 10_000;

/**
 * Constant-time string equality to prevent timing side-channel attacks
 */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Generates a 128-bit (16-byte) cryptographically secure random salt in hex format
 */
function generateSaltHex(): string {
  const bytes = Crypto.getRandomBytes(16);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Derives a 256-bit key from PIN and salt using PBKDF2 with HMAC-SHA256
 */
async function deriveKeyPbkdf2(
  pin: string,
  saltHex: string,
  iterations: number = PBKDF2_ITERATIONS
): Promise<string> {
  // Fast path: Web Crypto API in browser / Node / Bun
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle?.deriveBits) {
    try {
      const enc = new TextEncoder();
      const keyMaterial = await globalThis.crypto.subtle.importKey(
        'raw',
        enc.encode(pin),
        { name: 'PBKDF2' },
        false,
        ['deriveBits']
      );
      const saltBytes = new Uint8Array(
        saltHex.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || []
      );
      const derivedBits = await globalThis.crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBytes,
          iterations,
          hash: 'SHA-256',
        },
        keyMaterial,
        256
      );
      return Array.from(new Uint8Array(derivedBits))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback to CryptoJS if WebCrypto fails or is unavailable
    }
  }

  // Pure-JS path: Works in React Native Hermes & JSC without native bindings
  const salt = CryptoJS.enc.Hex.parse(saltHex);
  const derived = CryptoJS.PBKDF2(pin, salt, {
    keySize: 256 / 32,
    iterations,
    hasher: CryptoJS.algo.SHA256,
  });
  return derived.toString(CryptoJS.enc.Hex);
}

async function hashPinWithSalt(pin: string, saltHex: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${saltHex}:${pin}`);
}

const LOCAL_VAULT_KEYS = [
  INTERNAL_PATIENT_ID_KEY,
  PIN_KEY,
  PIN_SALT_KEY,
  HAS_PIN_KEY,
  BIOMETRICS_ENABLED_KEY,
  LOCK_TIMEOUT_KEY,
  BOOTSTRAP_COMPLETE_KEY,
  'privacy_hide_amounts',
  'privacy_blur_previews',
  'privacy_local_analytics',
  'privacy_hidden_ids',
  'push_token',
  'debug_force_yakap_registered',
] as const;

async function clearLocalVaultData(): Promise<void> {
  await ensureDatabaseReady?.().catch((err) => {
    console.warn('[AuthContext] WebDB init failed prior to vault wipe:', err);
  });
  await clearAllData().catch((err) => {
    console.warn('[AuthContext] Failed to wipe local SQLite data:', err);
  });
  await clearWebDatabaseSnapshot().catch((err) => {
    console.warn('[AuthContext] Failed to wipe Web IndexedDB snapshot:', err);
  });
  await clearNetworkDirectoryCache().catch((err) => {
    console.warn('[AuthContext] Failed to clear network directory cache:', err);
  });
  await blobStorage.clearCache().catch((err) => {
    console.warn('[AuthContext] Failed to clear blob cache:', err);
  });
  clearResolvedAvatarCache();
  clearScopedWebAvatarCaches();
  await Promise.all(LOCAL_VAULT_KEYS.map((key) => SecureStore.deleteItemAsync(key).catch(() => {})));
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    LOCAL_VAULT_KEYS.forEach((key) => {
      try {
        window.localStorage.removeItem(key);
      } catch {}
    });
  }
}

async function clearClerkResourceCachePrefix(baseKey: string): Promise<void> {
  const clearKey = async (key: string) => {
    await Promise.resolve(tokenCache?.clearToken?.(key)).catch(() => {});
    await SecureStore.deleteItemAsync(key).catch(() => {});
  };

  await clearKey(`${baseKey}-latest`);
  for (const slot of ['A', 'B'] as const) {
    const slotKey = `${baseKey}-${slot}`;
    const metadataKey = `${slotKey}-metadata`;
    let totalChunks = 0;
    try {
      const rawMeta =
        (await Promise.resolve(tokenCache?.getToken?.(metadataKey)).catch(() => null)) ??
        (await SecureStore.getItemAsync(metadataKey).catch(() => null));
      if (rawMeta) {
        const parsed = JSON.parse(rawMeta) as { totalChunks?: unknown };
        if (typeof parsed.totalChunks === 'number' && Number.isFinite(parsed.totalChunks)) {
          totalChunks = Math.min(Math.max(0, Math.floor(parsed.totalChunks)), 64);
        }
      }
    } catch {}

    await clearKey(`${slotKey}-complete`);
    await clearKey(metadataKey);
    for (let i = 0; i < totalChunks; i++) {
      await clearKey(`${slotKey}-chunk-${i}`);
    }
  }
}

async function clearClerkFallbackStorage(): Promise<void> {
  if (Platform.OS !== 'web') {
    await Promise.resolve(tokenCache?.clearToken?.(CLERK_CLIENT_JWT_KEY)).catch(() => {});
  }
  await SecureStore.deleteItemAsync(CLERK_CLIENT_JWT_KEY).catch(() => {});

  if (Platform.OS !== 'web') {
    const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
    const pkSuffix = publishableKey ? publishableKey.slice(-5) : '';
    if (pkSuffix) {
      await Promise.all([
        clearClerkResourceCachePrefix(`__clerk_cache_client_${pkSuffix}`),
        clearClerkResourceCachePrefix(`__clerk_cache_session_jwt_${pkSuffix}`),
      ]);
    }
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(CLERK_CLIENT_JWT_KEY);
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith('__clerk')) {
          window.localStorage.removeItem(k);
        }
      }
    } catch {}
  }
}

interface AuthContextType {
  isAuthenticated: boolean;
  isClerkLoaded: boolean;
  isClerkSignedIn: boolean;
  isLocallyAuthenticated: boolean;
  isSessionExpired: boolean;
  isReauthenticating: boolean;
  isLoggingOut: boolean;
  startReauth: () => void;
  cancelReauth: () => void;
  isLocked: boolean;
  hasPIN: boolean;
  biometricsEnabled: boolean;
  lockTimeout: number;
  isLoading: boolean;
  isInitialized: boolean;
  internalPatientId: string | null;
  clerkSessionId: string | null;
  getToken: () => Promise<string | null>;
  logout: () => Promise<void>;
  lock: () => void;
  unlock: () => void;
  runWithAutoLockPaused: <T>(task: () => Promise<T>) => Promise<T>;
  savePin: (pin: string) => Promise<void>;
  verifyPin: (pin: string) => Promise<boolean>;
  setBiometricsEnabled: (enabled: boolean) => Promise<void>;
  setLockTimeout: (ms: number) => Promise<void>;
  authenticateWithBiometrics: () => Promise<'success' | 'fallback' | 'error'>;
  userId: string | null;
  showUserNotFoundAlert: boolean;
  setShowUserNotFoundAlert: (show: boolean) => void;
  verificationError: Error | null;
  retryVerification: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const {
    isLoaded: isClerkLoadedRaw,
    isSignedIn,
    userId: rawUserId,
    sessionId: rawSessionId,
    getToken,
  } = useClerkAuth();
  const { user } = useUser();
  const { signOut } = useClerk();
  const { isOnline } = useNetworkOnline();
  const [hasPIN, setHasPIN] = useState(false);
  const [biometricsEnabled, setBiometricsEnabledState] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [lockTimeout, setLockTimeoutState] = useState(DEFAULT_LOCK_TIMEOUT_MS);
  const [isLoading, setIsLoading] = useState(true);
  const [isInitialized, setIsInitialized] = useState(false);
  const [internalPatientId, setInternalPatientId] = useState<string | null>(null);
  const [showUserNotFoundAlert, setShowUserNotFoundAlert] = useState(false);
  const [verificationError, setVerificationError] = useState<Error | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [isReauthenticating, setIsReauthenticating] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [suppressedClerkSessionKey, setSuppressedClerkSessionKey] = useState<string | null>(null);
  const isLoggingOutRef = useRef(false);
  const logoutPromiseRef = useRef<Promise<void> | null>(null);
  const logoutGenerationRef = useRef(0);
  const suppressedClerkSessionKeyRef = useRef<string | null>(null);
  const pendingSignOutSessionKeyRef = useRef<string | null>(null);

  const currentClerkSessionKey = buildClerkSessionKey(rawUserId, rawSessionId);
  const isSessionSuppressed = isClerkSessionSuppressed(
    Boolean(isSignedIn),
    currentClerkSessionKey,
    suppressedClerkSessionKey,
  );
  const isSessionSuppressedRef = useRef(isSessionSuppressed);
  isSessionSuppressedRef.current = isSessionSuppressed;

  const isClerkLoaded = Boolean(isClerkLoadedRaw);
  const isClerkSignedIn = Boolean(isSignedIn) && !isSessionSuppressed;
  const userId = isClerkSignedIn ? (rawUserId ?? null) : null;
  const effectiveSessionId = isClerkSignedIn ? (rawSessionId ?? null) : null;

  const isReauthenticatingRef = useRef(isReauthenticating);
  isReauthenticatingRef.current = isReauthenticating;
  const isVerifying = !!(isClerkSignedIn && !isLoggingOut && (!internalPatientId || isReauthenticating));
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const autoLockPauseDepthRef = useRef(0);

  const rawGetTokenRef = useRef(getToken);
  rawGetTokenRef.current = getToken;
  const getTokenRef = useRef<() => Promise<string | null>>(async () => {
    if (isLoggingOutRef.current || isSessionSuppressedRef.current) {
      return null;
    }
    return rawGetTokenRef.current();
  });
  const userRef = useRef(user);
  userRef.current = user;
  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;
  const rawClerkStateRef = useRef({
    isSignedIn: Boolean(isSignedIn),
    userId: rawUserId ?? null,
    sessionId: rawSessionId ?? null,
  });
  rawClerkStateRef.current = {
    isSignedIn: Boolean(isSignedIn),
    userId: rawUserId ?? null,
    sessionId: rawSessionId ?? null,
  };

  // Stabilize identity so effects relying on context `getToken` never loop on Clerk hook re-renders,
  // and block token vending while logging out or suppressing a failed-signOut session.
  const stableGetToken = useCallback(() => getTokenRef.current(), []);

  const retryVerification = useCallback(() => {
    setVerificationError(null);
    setRetryCount((prev) => prev + 1);
  }, []);

  const clearLockTimer = useCallback(() => {
    if (lockTimerRef.current) {
      clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  }, []);

  const scheduleLock = useCallback(() => {
    clearLockTimer();

    if (!hasPIN || lockTimeout < 0 || autoLockPauseDepthRef.current > 0) return;

    if (lockTimeout === 0) {
      setIsLocked(true);
      return;
    }

    lockTimerRef.current = setTimeout(() => {
      setIsLocked(true);
    }, lockTimeout);
  }, [clearLockTimer, hasPIN, lockTimeout]);

  // Clear session suppression once Clerk reflects signed-out or activates a new session.
  useEffect(() => {
    if (!suppressedClerkSessionKey) return;
    if (!isSignedIn || (currentClerkSessionKey && currentClerkSessionKey !== suppressedClerkSessionKey)) {
      suppressedClerkSessionKeyRef.current = null;
      isSessionSuppressedRef.current = false;
      setSuppressedClerkSessionKey(null);
      if (pendingSignOutSessionKeyRef.current === suppressedClerkSessionKey) {
        pendingSignOutSessionKeyRef.current = null;
      }
    }
  }, [isSignedIn, currentClerkSessionKey, suppressedClerkSessionKey]);

  // Retry Clerk signOut once connectivity returns if an earlier signOut failed (e.g., offline logout)
  // and Clerk still holds the exact same suppressed session in memory.
  useEffect(() => {
    if (!isOnline || isLoggingOut) return;
    const pendingKey = pendingSignOutSessionKeyRef.current;
    if (!pendingKey) return;
    if (!isSignedIn || currentClerkSessionKey !== pendingKey) {
      pendingSignOutSessionKeyRef.current = null;
      return;
    }
    pendingSignOutSessionKeyRef.current = null;
    void signOutRef.current().catch((err) => {
      console.warn('[AuthContext] Deferred Clerk signOut retry failed:', err);
    });
  }, [isOnline, isLoggingOut, isSignedIn, currentClerkSessionKey]);

  // Hydrate PIN, biometrics, session, and bootstrap state from secure store on mount
  useEffect(() => {
    const logoutGeneration = logoutGenerationRef.current;
    const hydrate = async () => {
      const [storedHasPIN, storedBiometrics, storedTimeout, storedInternalId, storedBootstrap] =
        await Promise.all([
          SecureStore.getItemAsync(HAS_PIN_KEY),
          SecureStore.getItemAsync(BIOMETRICS_ENABLED_KEY),
          SecureStore.getItemAsync(LOCK_TIMEOUT_KEY),
          SecureStore.getItemAsync(INTERNAL_PATIENT_ID_KEY),
          SecureStore.getItemAsync(BOOTSTRAP_COMPLETE_KEY),
        ]);
      if (isLoggingOutRef.current || logoutGenerationRef.current !== logoutGeneration) {
        setIsLoading(false);
        return;
      }
      const pinSet = storedHasPIN === 'true';
      setHasPIN(pinSet);
      setBiometricsEnabledState(storedBiometrics === 'true');
      if (storedTimeout !== null) {
        const parsed = parseInt(storedTimeout, 10);
        if (!isNaN(parsed)) setLockTimeoutState(parsed);
      }
      if (storedInternalId) {
        setInternalPatientId(storedInternalId);
      }
      setIsInitialized(storedBootstrap === 'true');
      // Enforce PIN lock on cold boot / reload across BOTH Native and Web
      setIsLocked(pinSet);
      setIsLoading(false);
    };
    hydrate();
  }, []);

  // Effect to verify user existence in the backend DB and retrieve their internal patient ID
  useEffect(() => {
    if (isLoggingOut) return;

    let cancelled = false;
    const logoutGeneration = logoutGenerationRef.current;
    const isStale = () =>
      cancelled || isLoggingOutRef.current || logoutGenerationRef.current !== logoutGeneration;

    const verifyUser = async () => {
      if (isClerkSignedIn && userId) {
        try {
          setVerificationError(null);
          await ensureDatabaseReady?.();
          if (isStale()) return;

          const [storedId, storedBootstrap] = await Promise.all([
            SecureStore.getItemAsync(INTERNAL_PATIENT_ID_KEY),
            SecureStore.getItemAsync(BOOTSTRAP_COMPLETE_KEY),
          ]);
          if (isStale()) return;

          let prefetchedPatient: Awaited<ReturnType<typeof getPatientByClerkId>> | undefined = undefined;

          if (isReauthenticatingRef.current && storedId) {
            let reauthPatient: Awaited<ReturnType<typeof getPatientByClerkId>> = null;
            let lookupFailed = false;
            try {
              reauthPatient = await getPatientByClerkId(getTokenRef.current, userId);
              prefetchedPatient = reauthPatient;
            } catch (lookupErr) {
              lookupFailed = true;
              console.warn('[AuthContext] Re-auth patient lookup failed:', lookupErr);
            }
            if (isStale()) return;

            if (lookupFailed && storedBootstrap === 'true') {
              setInternalPatientId(storedId);
              setIsInitialized(true);
              setIsReauthenticating(false);
              return;
            }

            if (reauthPatient?.id && reauthPatient.id === storedId && storedBootstrap === 'true') {
              await upsertPatientSummary(reauthPatient, userId);
              if (isStale()) return;
              DeviceEventEmitter.emit('profile-synced', { patientId: storedId, timestamp: Date.now() });
              setInternalPatientId(storedId);
              setIsInitialized(true);
              setIsReauthenticating(false);
              pullDocumentChanges(storedId, getTokenRef.current).catch((err) =>
                console.warn('[AuthContext] Background document pull failed:', err)
              );
              refreshNetworkDirectory(getTokenRef.current, storedId).catch((err) =>
                console.warn('[AuthContext] Background network directory refresh failed:', err)
              );
              return;
            }

            if (!lookupFailed && (!reauthPatient?.id || reauthPatient.id !== storedId)) {
              await clearLocalVaultData();
              if (isStale()) return;
              setHasPIN(false);
              setIsLocked(false);
              setIsInitialized(false);
              setInternalPatientId(null);
            }
          } else if (storedId) {
            setInternalPatientId(storedId);
            if (storedBootstrap === 'true') {
              setIsInitialized(true);
              setIsReauthenticating(false);
              // Verify cached patient ID matches active Clerk session before running background syncs
              getPatientByClerkId(getTokenRef.current, userId)
                .then(async (patient) => {
                  if (isStale()) return;
                  if (patient?.id && patient.id === storedId) {
                    await upsertPatientSummary(patient, userId);
                    if (isStale()) return;
                    void syncPatientProfileToClerk(userRef.current, {
                      firstName: patient.firstName,
                      lastName: patient.lastName,
                    });
                    DeviceEventEmitter.emit('profile-synced', { patientId: storedId, timestamp: Date.now() });
                    pullDocumentChanges(storedId, getTokenRef.current).catch((err) =>
                      console.warn('[AuthContext] Background document pull failed:', err)
                    );
                    refreshNetworkDirectory(getTokenRef.current, storedId).catch((err) =>
                      console.warn('[AuthContext] Background network directory refresh failed:', err)
                    );
                    return;
                  }
                  // Authoritative server response (404 null or different patient ID for this Clerk user):
                  // clear stale cached vault so bootstrap / JIT provisioning links the active Clerk user.
                  console.warn(
                    '[AuthContext] Cached patient ID does not match active Clerk account; resetting local vault to re-sync.'
                  );
                  await clearLocalVaultData();
                  if (isStale()) return;
                  setHasPIN(false);
                  setIsLocked(false);
                  setIsInitialized(false);
                  setInternalPatientId(null);
                  setRetryCount((prev) => prev + 1);
                })
                .catch((err) =>
                  console.warn('[AuthContext] Background refresh of patient summary failed:', err)
                );
              return;
            }
          }

          let patient =
            prefetchedPatient !== undefined
              ? prefetchedPatient
              : await getPatientByClerkId(getTokenRef.current, userId);
          if (isStale()) return;

          // JIT Auto-Provisioning: If Clerk authenticated user is missing from DB, create profile automatically
          if (!patient || !patient.id) {
            try {
              const userEmail = user?.primaryEmailAddress?.emailAddress;
              const newPatientId = await createPatient(getTokenRef.current, {
                clerkUserId: userId,
                firstName: user?.firstName?.trim() || user?.fullName?.trim() || userEmail || 'Patient',
                lastName: user?.lastName?.trim() || '',
                nationality: 'Filipino',
                email: userEmail ?? null,
              });
              if (isStale()) return;

              if (newPatientId) {
                patient = await getPatientByClerkId(getTokenRef.current, userId);
                if (isStale()) return;
              }
            } catch (provisionErr) {
              console.error('[AuthContext] JIT auto-provisioning failed:', provisionErr);
            }
          }

          if (patient && patient.id) {
            // Mandatory online bootstrap configuration download:
            // Must succeed before marking the vault initialized on first boot or post-logout.
            await refreshDocumentTypes(patient.id, getTokenRef.current, {
              force: true,
              throwOnError: hasFileApi(),
            });
            if (isStale()) return;

            await Promise.all([
              refreshOrganizationsFromApi(patient.id, '', getTokenRef.current).catch((err) =>
                console.warn('[AuthContext] Refresh orgs failed during bootstrap:', err)
              ),
              refreshClinicsFromApi(patient.id, '', undefined, getTokenRef.current).catch((err) =>
                console.warn('[AuthContext] Refresh clinics failed during bootstrap:', err)
              ),
              refreshNetworkDirectory(getTokenRef.current, patient.id).catch((err) =>
                console.warn('[AuthContext] Refresh network directory failed during bootstrap:', err)
              ),
            ]);
            if (isStale()) return;

            await pullDocumentChanges(patient.id, getTokenRef.current).catch((err) =>
              console.warn('[AuthContext] Initial pull changes failed during bootstrap:', err)
            );
            if (isStale()) return;

            // Persist demographics to local SQLite
            await upsertPatientSummary(patient, userId).catch((err) =>
              console.warn('[AuthContext] Failed to cache patient summary:', err)
            );
            if (isStale()) return;

            void syncPatientProfileToClerk(userRef.current, {
              firstName: patient.firstName,
              lastName: patient.lastName,
            });

            if (patient.isLegacyAccountReclaimed) {
              await markLegacyWelcomeBannerPending(patient.id);
              if (isStale()) return;
            }

            await SecureStore.setItemAsync(INTERNAL_PATIENT_ID_KEY, patient.id);
            await SecureStore.setItemAsync(BOOTSTRAP_COMPLETE_KEY, 'true');
            if (isStale()) return;
            setInternalPatientId(patient.id);
            setIsInitialized(true);
            setIsReauthenticating(false);
          } else {
            if (isStale()) return;
            setIsReauthenticating(false);
            setShowUserNotFoundAlert(true);
          }
        } catch (err) {
          if (isStale()) return;
          console.error('[AuthContext] Error verifying user in backend:', err);
          setVerificationError(err as Error);
        }
      } else {
        // When Clerk is NOT signed in (offline, initializing, or cold boot):
        // Retain internalPatientId if stored locally — NEVER delete!
        const [storedId, storedBootstrap] = await Promise.all([
          SecureStore.getItemAsync(INTERNAL_PATIENT_ID_KEY),
          SecureStore.getItemAsync(BOOTSTRAP_COMPLETE_KEY),
        ]);
        if (isStale()) return;
        if (storedId) {
          setInternalPatientId(storedId);
          if (storedBootstrap === 'true') {
            setIsInitialized(true);
          }
        } else {
          setInternalPatientId(null);
          setIsInitialized(false);
        }
        setVerificationError(null);
      }
    };

    verifyUser();
    return () => {
      cancelled = true;
    };
  }, [isClerkSignedIn, userId, isLoggingOut, retryCount, user]);

  // Lock only after real background time
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const handleAppStateChange = (nextState: AppStateStatus) => {
      appStateRef.current = nextState;

      if (nextState === 'background') {
        scheduleLock();
      } else if (nextState === 'active') {
        clearLockTimer();
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
      clearLockTimer();
    };
  }, [clearLockTimer, scheduleLock]);

  // Web idle lock policy: locks after 15 min of no pointer/keyboard activity or on explicit lock.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (typeof window === 'undefined') return;
    if (isLoggingOut) return;

    let webIdleTimer: ReturnType<typeof setTimeout> | null = null;

    const resetIdleTimer = () => {
      if (webIdleTimer) {
        clearTimeout(webIdleTimer);
      }
      const isLocallyAuth = !!(internalPatientId && hasPIN);
      const isUserAuth = isClerkSignedIn || isLocallyAuth;
      if (!hasPIN || !isUserAuth) return;

      webIdleTimer = setTimeout(() => {
        setIsLocked(true);
      }, WEB_IDLE_TIMEOUT_MS);
    };

    resetIdleTimer();

    const activityEvents = ['pointerdown', 'keydown', 'mousemove', 'wheel', 'touchstart', 'scroll'];
    const handleActivity = () => {
      resetIdleTimer();
    };

    activityEvents.forEach((event) => {
      window.addEventListener(event, handleActivity, { passive: true });
    });

    return () => {
      if (webIdleTimer) clearTimeout(webIdleTimer);
      activityEvents.forEach((event) => {
        window.removeEventListener(event, handleActivity);
      });
    };
  }, [hasPIN, isClerkSignedIn, internalPatientId, isLoggingOut]);

  const logout = useCallback((): Promise<void> => {
    if (logoutPromiseRef.current) {
      return logoutPromiseRef.current;
    }

    const task = (async () => {
      isLoggingOutRef.current = true;
      setIsLoggingOut(true);
      setIsReauthenticating(false);
      clearLockTimer();
      logoutGenerationRef.current += 1;

      const {
        isSignedIn: wasClerkSignedIn,
        userId: prevUserId,
        sessionId: prevSessionId,
      } = rawClerkStateRef.current;
      const sessionKeyToSuppress = wasClerkSignedIn
        ? buildClerkSessionKey(prevUserId, prevSessionId)
        : null;

      let signOutFailed = false;
      try {
        // 1. Revoke Clerk session FIRST while __clerk_client_jwt is still intact in tokenCache
        //    so Expo native can authenticate DELETE /v1/client/sessions to Clerk FAPI.
        try {
          await signOutRef.current();
        } catch (err) {
          signOutFailed = true;
          console.warn(
            '[AuthContext] Clerk signOut failed (falling back to local session suppression):',
            err,
          );
        }

        // Suppress the just-signed-out Clerk session key immediately so a failed/offline signOut
        // or delayed Clerk hook commit cannot re-trigger verifyUser or CreatePINScreen.
        if (sessionKeyToSuppress) {
          suppressedClerkSessionKeyRef.current = sessionKeyToSuppress;
          isSessionSuppressedRef.current = true;
          setSuppressedClerkSessionKey(sessionKeyToSuppress);
          pendingSignOutSessionKeyRef.current = signOutFailed ? sessionKeyToSuppress : null;
        } else {
          suppressedClerkSessionKeyRef.current = null;
          isSessionSuppressedRef.current = false;
          setSuppressedClerkSessionKey(null);
          pendingSignOutSessionKeyRef.current = null;
        }

        // 2. Wipe local SQLite, IndexedDB, caches, vault keys, and fallback Clerk tokens/caches.
        await clearLocalVaultData();
        await clearClerkFallbackStorage();

        // 3. Reset in-memory React state and clear any pending deep-link redirect.
        clearPendingRedirectPath();
        setHasPIN(false);
        setIsLocked(false);
        setIsReauthenticating(false);
        setInternalPatientId(null);
        setVerificationError(null);
        setIsInitialized(false);
        setBiometricsEnabledState(false);
        setShowUserNotFoundAlert(false);
      } finally {
        isLoggingOutRef.current = false;
        setIsLoggingOut(false);
        logoutPromiseRef.current = null;
      }
    })();

    logoutPromiseRef.current = task;
    return task;
  }, [clearLockTimer]);

  const lock = () => setIsLocked(true);
  const unlock = () => setIsLocked(false);
  const startReauth = useCallback(() => {
    setIsLocked(false);
    setIsReauthenticating(true);
  }, []);
  const cancelReauth = useCallback(() => {
    setIsReauthenticating(false);
  }, []);

  const runWithAutoLockPaused = useCallback(async <T,>(task: () => Promise<T>): Promise<T> => {
    autoLockPauseDepthRef.current += 1;
    clearLockTimer();

    try {
      return await task();
    } finally {
      autoLockPauseDepthRef.current = Math.max(0, autoLockPauseDepthRef.current - 1);

      if (autoLockPauseDepthRef.current === 0 && appStateRef.current === 'background') {
        scheduleLock();
      }
    }
  }, [clearLockTimer, scheduleLock]);

  const savePin = async (pin: string) => {
    const saltHex = generateSaltHex();
    const derivedKeyHex = await deriveKeyPbkdf2(pin, saltHex, PBKDF2_ITERATIONS);
    const hashedPin = `${saltHex}:${derivedKeyHex}:${PBKDF2_ITERATIONS}`;
    await Promise.all([
      SecureStore.setItemAsync(PIN_SALT_KEY, saltHex),
      SecureStore.setItemAsync(PIN_KEY, hashedPin),
      SecureStore.setItemAsync(HAS_PIN_KEY, 'true'),
    ]);
    setHasPIN(true);
    setIsLocked(false);
  };

  const verifyPin = async (pin: string): Promise<boolean> => {
    const [stored, legacySalt] = await Promise.all([
      SecureStore.getItemAsync(PIN_KEY),
      SecureStore.getItemAsync(PIN_SALT_KEY),
    ]);
    if (!stored) {
      return false;
    }

    const parts = stored.split(':');

    // 1. Modern PBKDF2 format: saltHex:derivedKeyHex:iterations
    if (parts.length === 3) {
      const [saltHex, derivedKeyHex, iterStr] = parts;
      const iters = parseInt(iterStr, 10) || PBKDF2_ITERATIONS;
      const candidateKey = await deriveKeyPbkdf2(pin, saltHex, iters);
      if (constantTimeEqual(derivedKeyHex, candidateKey)) {
        setIsLocked(false);
        return true;
      }
      return false;
    }

    // 2. Legacy 2-part format: saltHex:sha256Hex
    if (parts.length === 2) {
      const [saltHex, sha256Hex] = parts;
      const candidateHash = await hashPinWithSalt(pin, saltHex);
      if (constantTimeEqual(sha256Hex, candidateHash)) {
        await savePin(pin); // Transparent upgrade to PBKDF2
        setIsLocked(false);
        return true;
      }
      return false;
    }

    // 3. Legacy separate keys: stored is SHA-256 and legacySalt is present
    if (legacySalt) {
      const candidateHash = await hashPinWithSalt(pin, legacySalt);
      if (constantTimeEqual(stored, candidateHash)) {
        await savePin(pin); // Transparent upgrade
        setIsLocked(false);
        return true;
      }
      return false;
    }

    // 4. Backwards-compatible migration for pre-existing unhashed PINs
    if (stored === pin) {
      await savePin(pin); // Transparent upgrade
      setIsLocked(false);
      return true;
    }

    return false;
  };

  const setBiometricsEnabled = async (enabled: boolean) => {
    await SecureStore.setItemAsync(BIOMETRICS_ENABLED_KEY, enabled ? 'true' : 'false');
    setBiometricsEnabledState(enabled);
  };

  const setLockTimeout = async (ms: number) => {
    await SecureStore.setItemAsync(LOCK_TIMEOUT_KEY, String(ms));
    setLockTimeoutState(ms);
  };

  const authenticateWithBiometrics = async (): Promise<'success' | 'fallback' | 'error'> => {
    if (Platform.OS === 'web') {
      return 'fallback';
    }
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock Clinic EZ',
        fallbackLabel: 'Use PIN',
        disableDeviceFallback: true,
      });
      if (result.success) {
        setIsLocked(false);
        return 'success';
      }
      if (result.error === 'user_fallback' || result.error === 'system_cancel') {
        return 'fallback';
      }
      return 'error';
    } catch {
      return 'error';
    }
  };

  const isLocallyAuthenticated = !!(internalPatientId && hasPIN);
  const isAuthenticated = isClerkSignedIn || isLocallyAuthenticated;
  const isSessionExpired = computeIsSessionExpired({
    isOnline,
    isClerkLoaded,
    isClerkSignedIn,
    isLocallyAuthenticated,
  });

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        isClerkLoaded,
        isClerkSignedIn,
        isLocallyAuthenticated,
        isSessionExpired,
        isReauthenticating,
        isLoggingOut,
        startReauth,
        cancelReauth,
        isLocked,
        hasPIN,
        biometricsEnabled,
        lockTimeout,
        isLoading: isLoading || isVerifying || isLoggingOut,
        isInitialized,
        internalPatientId,
        clerkSessionId: effectiveSessionId,
        getToken: stableGetToken,
        logout,
        lock,
        unlock,
        runWithAutoLockPaused,
        savePin,
        verifyPin,
        setBiometricsEnabled,
        setLockTimeout,
        authenticateWithBiometrics,
        userId,
        showUserNotFoundAlert,
        setShowUserNotFoundAlert,
        verificationError,
        retryVerification,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
