/**
 * Pure session expiry and navigation access helpers shared by AuthContext,
 * useNavState, RootStackWeb, and unit tests.
 */

export interface ProfileBackgroundFetchParams {
  internalPatientId: string | null | undefined;
  isClerkLoaded: boolean;
  isClerkSignedIn: boolean;
  isSessionExpired: boolean;
  hasBackgroundFetched: boolean;
  inFlight: boolean;
}

/**
 * Gates ProfileScreenWeb's one-time background sync until Clerk has finished
 * loading and an active session is established, avoiding premature latching
 * during cold boot while `isClerkLoaded === false`.
 */
export function canStartProfileBackgroundFetch({
  internalPatientId,
  isClerkLoaded,
  isClerkSignedIn,
  isSessionExpired,
  hasBackgroundFetched,
  inFlight,
}: ProfileBackgroundFetchParams): boolean {
  return Boolean(
    internalPatientId &&
      isClerkLoaded &&
      isClerkSignedIn &&
      !isSessionExpired &&
      !hasBackgroundFetched &&
      !inFlight,
  );
}

export interface SessionExpiryParams {
  isOnline: boolean;
  isClerkLoaded: boolean;
  isClerkSignedIn: boolean;
  isLocallyAuthenticated: boolean;
}

/**
 * Returns true only when the device is online, Clerk has finished loading,
 * no Clerk session is active, and the user has an established local PIN vault.
 * Remains false offline or while Clerk is still loading so cold-boot offline
 * PIN access is never misclassified as an expired session.
 */
export function computeIsSessionExpired({
  isOnline,
  isClerkLoaded,
  isClerkSignedIn,
  isLocallyAuthenticated,
}: SessionExpiryParams): boolean {
  return Boolean(isOnline && isClerkLoaded && !isClerkSignedIn && isLocallyAuthenticated);
}

/**
 * Builds a deterministic session identity key for Clerk session suppression.
 * Includes both userId and sessionId so a new sign-in by the same user
 * (which creates a fresh Clerk sessionId) immediately clears suppression.
 */
export function buildClerkSessionKey(
  userId: string | null | undefined,
  sessionId: string | null | undefined,
): string | null {
  if (!userId) return null;
  return `${userId}:${sessionId ?? ''}`;
}

/**
 * Returns true when Clerk still reports an active in-memory session, but that exact
 * session key was explicitly signed out locally (e.g., offline logout or signOut()
 * failure after backend revocation).
 */
export function isClerkSessionSuppressed(
  isClerkSignedInRaw: boolean,
  activeSessionKey: string | null,
  suppressedSessionKey: string | null,
): boolean {
  return Boolean(
    isClerkSignedInRaw &&
      activeSessionKey !== null &&
      suppressedSessionKey !== null &&
      activeSessionKey === suppressedSessionKey,
  );
}

export interface NavAccessParams {
  isAuthenticated: boolean;
  isInitialized: boolean;
  internalPatientId: string | null;
  hasPIN: boolean;
  isLocked: boolean;
  isLoading: boolean;
  isLoggingOut?: boolean;
  onboardingComplete: boolean;
  onboardingLoading: boolean;
  isClerkLoaded: boolean;
  isClerkSignedIn: boolean;
  isReauthenticating: boolean;
}

export interface NavAccessState {
  isAppLoading: boolean;
  isOnboarding: boolean;
  isInAuthFlow: boolean;
  isSettingUpPIN: boolean;
  isLocked: boolean;
  isMainReady: boolean;
  isOnboardingWeb: boolean;
  isUnauthenticatedWeb: boolean;
  isSettingUpPINWeb: boolean;
  isMainReadyWeb: boolean;
}

export function resolveNavAccess(params: NavAccessParams): NavAccessState {
  const {
    isAuthenticated,
    isInitialized,
    internalPatientId,
    hasPIN,
    isLocked,
    isLoading,
    isLoggingOut = false,
    onboardingComplete,
    onboardingLoading,
    isClerkLoaded,
    isClerkSignedIn,
    isReauthenticating,
  } = params;

  let isAppLoading: boolean;
  if (isLoggingOut) {
    // Hold navigation in Loading until signOut, local vault wipe, and state reset complete.
    isAppLoading = true;
  } else if (isReauthenticating) {
    // Wait briefly only once Clerk signs back in while AuthContext verifies/switches account
    isAppLoading = isClerkSignedIn;
  } else if (isInitialized && internalPatientId && hasPIN) {
    isAppLoading = isLoading || onboardingLoading;
  } else if (isAuthenticated && !isInitialized) {
    isAppLoading = true;
  } else {
    isAppLoading = isLoading || onboardingLoading || !isClerkLoaded;
  }

  const isOnboarding = !isAppLoading && !isReauthenticating && !onboardingComplete;
  const isInAuthFlow =
    !isAppLoading &&
    ((isReauthenticating && !isClerkSignedIn) || (onboardingComplete && !isAuthenticated));
  const isSettingUpPIN =
    !isAppLoading && !isReauthenticating && onboardingComplete && isAuthenticated && isInitialized && !hasPIN;
  const locked =
    !isAppLoading &&
    !isReauthenticating &&
    onboardingComplete &&
    isAuthenticated &&
    isInitialized &&
    hasPIN &&
    isLocked;
  const isMainReady =
    !isAppLoading && !isReauthenticating && onboardingComplete && isAuthenticated && isInitialized && hasPIN;

  const isOnboardingWeb = !isAppLoading && !isAuthenticated && !isReauthenticating;
  const isUnauthenticatedWeb =
    !isAppLoading && (!isAuthenticated || (isReauthenticating && !isClerkSignedIn));
  const isSettingUpPINWeb =
    !isAppLoading && !isReauthenticating && isAuthenticated && isInitialized && !hasPIN;
  const isMainReadyWeb =
    !isAppLoading && !isReauthenticating && isAuthenticated && isInitialized && hasPIN;

  return {
    isAppLoading,
    isOnboarding,
    isInAuthFlow,
    isSettingUpPIN,
    isLocked: locked,
    isMainReady,
    isOnboardingWeb,
    isUnauthenticatedWeb,
    isSettingUpPINWeb,
    isMainReadyWeb,
  };
}
