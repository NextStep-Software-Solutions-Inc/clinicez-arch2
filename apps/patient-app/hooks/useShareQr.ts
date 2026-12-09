import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useAuth } from 'contexts/AuthContext';
import { useNetworkOnline } from 'hooks/useNetworkOnline';
import { ApiError } from 'services/api/apiClient';
import { createShareToken, type ShareTokenResponse } from 'services/api/sharingApi';
import {
  createQrRefresher,
  refreshRemainingFraction,
  refreshRemainingSeconds,
  remainingSeconds,
  type QrSession,
} from 'services/sharing/qrRefresh';
import type { SharingScope } from 'services/api/wireEnums';

const SCOPE_CHANGE_DEBOUNCE_MS = 400;
const TICK_MS = 250;

export interface ShareQrState {
  session: QrSession<ShareTokenResponse> | null;
  /** Last request failure; cleared by the next successful token. */
  error: string | null;
  isOffline: boolean;
  /** True while a manual refresh request is in flight. */
  isRefreshing: boolean;
  /** True only when the token has passed its server `expiresAt` (e.g. offline past grace buffer). */
  isExpired?: boolean;
  /** 0..1 of the current display rotation window left (1 when there is no token yet). */
  fraction: number;
  secondsLeft: number;
  /** Immediately requests a fresh rotating token and resets the countdown. */
  refresh: () => void;
}

/**
 * Keeps a fresh, rotating share token for the selected scopes. The QR stops rotating while the
 * screen is blurred/unmounted, the app is backgrounded or the device is offline, and restarts
 * (with a brand-new token) when any of those end or the scope selection or scan limit changes.
 */
export function useShareQr(
  patientId: string,
  scopes: readonly SharingScope[],
  maxRedemptions: number,
): ShareQrState {
  const { getToken } = useAuth();
  const isFocused = useIsFocused();
  const { isOnline } = useNetworkOnline();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [session, setSession] = useState<QrSession<ShareTokenResponse> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const lastManualRefreshNonceRef = useRef(0);
  const [now, setNow] = useState(Date.now());

  const scopesKey = scopes.join(',');
  const stableScopes = useMemo(() => (scopesKey ? (scopesKey.split(',') as SharingScope[]) : []), [scopesKey]);
  const active = Boolean(patientId) && isFocused && appActive && isOnline && stableScopes.length > 0;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  const refresh = useCallback(() => {
    setError(null);
    if (!active) {
      setIsRefreshing(false);
      return;
    }
    setIsRefreshing(true);
    setRefreshNonce((n) => n + 1);
  }, [active]);

  useEffect(() => {
    setSession(null);
    setError(null);
    if (!active) {
      setIsRefreshing(false);
      return undefined;
    }

    const isManualRefresh = refreshNonce !== lastManualRefreshNonceRef.current;
    lastManualRefreshNonceRef.current = refreshNonce;
    const delayMs = isManualRefresh ? 0 : SCOPE_CHANGE_DEBOUNCE_MS;

    const refresher = createQrRefresher<ShareTokenResponse>({
      request: () => createShareToken(getToken, patientId, stableScopes, { maxRedemptions }),
      onSession: (next) => {
        setError(null);
        setIsRefreshing(false);
        setNow(Date.now());
        setSession(next);
      },
      onError: (err) => {
        setIsRefreshing(false);
        setError(err instanceof ApiError ? err.firstMessage : 'Could not create a share code. Retrying…');
      },
    });
    const startTimer = setTimeout(refresher.start, delayMs);
    return () => {
      clearTimeout(startTimer);
      refresher.stop();
    };
  }, [active, getToken, patientId, stableScopes, maxRedemptions, refreshNonce]);

  useEffect(() => {
    if (!session) return undefined;
    const ticker = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(ticker);
  }, [session]);

  return {
    session,
    error,
    isOffline: !isOnline,
    isRefreshing,
    isExpired: session !== null && remainingSeconds(session, now) === 0,
    fraction: session ? refreshRemainingFraction(session, now) : 1,
    secondsLeft: session ? refreshRemainingSeconds(session, now) : 0,
    refresh,
  };
}
