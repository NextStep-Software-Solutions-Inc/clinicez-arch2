import {
  getActionFromState,
  getPathFromState as defaultGetPathFromState,
  getStateFromPath,
  type NavigationState,
  type PartialState,
} from '@react-navigation/core';
import type { LinkingOptions } from '@react-navigation/native';
import { getConfiguredAppSchemes } from '../services/config/appConfig';

const STORAGE_KEY = 'clinicez_pending_redirect_path';
const RELATIVE_URL_BASE = 'https://placeholder.invalid';

let memoryPendingPath: string | null = null;

function readSessionStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(key);
    }
  } catch {
    // Ignore restricted storage environments (e.g. private browsing / sandboxed iframes)
  }
  return null;
}

function writeSessionStorage(key: string, value: string | null): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (value === null) {
        window.sessionStorage.removeItem(key);
      } else {
        window.sessionStorage.setItem(key, value);
      }
    }
  } catch {
    // Ignore restricted storage environments
  }
}

/**
 * Normalizes a relative path, custom-scheme deep link, or same-origin HTTP(S) URL
 * into a safe internal pathname + query string (e.g. `/appointments?tab=upcoming`).
 * Rejects protocol-relative URLs, backslashes, control characters, and foreign origins.
 */
export function normalizeIncomingPath(
  rawUrlOrPath: string | null | undefined,
  allowedOrigin?: string,
): string | null {
  if (!rawUrlOrPath || typeof rawUrlOrPath !== 'string') return null;
  const trimmed = rawUrlOrPath.trim();
  if (!trimmed || trimmed.includes('\\') || /[\r\n\0]/.test(trimmed)) {
    return null;
  }

  let candidatePath: string;
  const lower = trimmed.toLowerCase();
  const matchedSchemePrefix = getConfiguredAppSchemes()
    .map((scheme) => `${scheme}://`)
    .find((prefix) => lower.startsWith(prefix));

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return null;
    candidatePath = trimmed;
  } else if (matchedSchemePrefix) {
    const remainder = trimmed.slice(matchedSchemePrefix.length).replace(/^\/+/, '');
    if (!remainder) return null;
    candidatePath = `/${remainder}`;
  } else if (lower.startsWith('http://') || lower.startsWith('https://')) {
    if (!allowedOrigin) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.origin !== allowedOrigin) return null;
      candidatePath = `${parsed.pathname}${parsed.search}`;
    } catch {
      return null;
    }
  } else {
    return null;
  }

  try {
    const parsed = new URL(candidatePath, RELATIVE_URL_BASE);
    if (parsed.origin !== RELATIVE_URL_BASE) return null;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function isMainScopedState(state: PartialState<NavigationState> | undefined): boolean {
  if (!state?.routes?.length) return false;
  const targetRoute = state.routes[state.index ?? state.routes.length - 1];
  return targetRoute?.name === 'Main';
}

/**
 * Extracts a safe internal path only if it resolves to an authenticated `Main` screen
 * under the provided React Navigation linking config.
 */
export function extractMainDeepLinkPath(
  rawUrlOrPath: string | null | undefined,
  linkingConfig: LinkingOptions<any>['config'],
  allowedOrigin?: string,
): string | null {
  const normalized = normalizeIncomingPath(rawUrlOrPath, allowedOrigin);
  if (!normalized || !linkingConfig) return null;

  try {
    const parsedState = getStateFromPath(normalized, linkingConfig as any);
    if (!isMainScopedState(parsedState)) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

export function setPendingRedirectPath(path: string | null): void {
  memoryPendingPath = path;
  writeSessionStorage(STORAGE_KEY, path);
}

export function getPendingRedirectPath(): string | null {
  const fromStorage = readSessionStorage(STORAGE_KEY);
  if (fromStorage !== null) {
    memoryPendingPath = fromStorage;
    return fromStorage;
  }
  return memoryPendingPath;
}

export function consumePendingRedirectPath(): string | null {
  const current = getPendingRedirectPath();
  clearPendingRedirectPath();
  return current;
}

export function clearPendingRedirectPath(): void {
  memoryPendingPath = null;
  writeSessionStorage(STORAGE_KEY, null);
}

/**
 * Captures the current browser pathname + search as a pending redirect if it targets
 * a `Main` route. Leaves any previously stored pending redirect intact when the current
 * URL is a public/auth route (e.g. `/` or `/login` after an OAuth callback).
 */
export function capturePendingDeepLinkFromWindow(
  linkingConfig: LinkingOptions<any>['config'],
): string | null {
  if (typeof window === 'undefined' || !window.location) return null;
  const raw = `${window.location.pathname ?? ''}${window.location.search ?? ''}`;
  const extracted = extractMainDeepLinkPath(raw, linkingConfig, window.location.origin);
  if (extracted) {
    setPendingRedirectPath(extracted);
  }
  return extracted;
}

export interface PendingRedirectTarget {
  state: PartialState<NavigationState>;
  action: ReturnType<typeof getActionFromState>;
}

export function resolvePendingRedirectTarget(
  path: string,
  linkingConfig: LinkingOptions<any>['config'],
): PendingRedirectTarget | null {
  const normalized = normalizeIncomingPath(path);
  if (!normalized || !linkingConfig) return null;

  try {
    const state = getStateFromPath(normalized, linkingConfig as any);
    if (!state || !isMainScopedState(state)) return null;
    const action = getActionFromState(state, linkingConfig as any);
    return { state, action };
  } catch {
    return null;
  }
}

function canonicalizeComparablePath(path: string): string {
  const [pathname, search] = path.split('?');
  const trimmedPathname = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return search ? `${trimmedPathname}?${search}` : trimmedPathname;
}

export function isNavigationStateAtPath(
  currentState: NavigationState | PartialState<NavigationState> | undefined,
  targetPath: string,
  linkingConfig: LinkingOptions<any>['config'],
  getPathFromStateFn: typeof defaultGetPathFromState = defaultGetPathFromState,
): boolean {
  if (!currentState || !linkingConfig) return false;
  try {
    const currentPath = getPathFromStateFn(currentState, linkingConfig as any);
    return canonicalizeComparablePath(currentPath) === canonicalizeComparablePath(targetPath);
  } catch {
    return false;
  }
}
