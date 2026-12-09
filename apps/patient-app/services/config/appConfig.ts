import Constants from 'expo-constants';
import {
  isPlaceholderHost,
  publicRoutes,
  resolveAgainstOrigin,
} from '@shared/safe';

const PLACEHOLDER_CLERK_KEYS = new Set([
  'pk_test_placeholder_key',
  'pk_live_placeholder_key',
  'pk_test_placeholder',
]);

function sanitizeHttpOrigin(raw?: string | null): string {
  const value = (raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    if (!parsed.hostname || isPlaceholderHost(parsed.hostname)) {
      return '';
    }
    return value;
  } catch {
    return '';
  }
}

export function getApiBaseUrl(): string {
  return sanitizeHttpOrigin(process.env.EXPO_PUBLIC_API_URL);
}

export function getBaseDomain(): string {
  const raw = (process.env.EXPO_PUBLIC_BASE_DOMAIN ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, '');
  if (!raw || raw.includes('/') || raw.includes(':')) {
    return '';
  }
  return isPlaceholderHost(raw) ? '' : raw;
}

export function getPortalBaseUrl(): string {
  const explicit = sanitizeHttpOrigin(process.env.EXPO_PUBLIC_PORTAL_URL);
  if (explicit) return explicit;

  const apex = getBaseDomain();
  if (apex) return `https://${apex}`;

  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.trim().replace(/\/+$/, '');
    if (origin && origin !== 'null') {
      return origin;
    }
  }

  return '';
}

export function getSupportEmail(): string {
  return (process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? '').trim();
}

export function getDefaultPrivacyPolicyUrl(): string {
  const portalOrigin = getPortalBaseUrl();
  return portalOrigin ? publicRoutes.privacyPolicy(portalOrigin) : '';
}

export function getDefaultTermsUrl(): string {
  const portalOrigin = getPortalBaseUrl();
  return portalOrigin ? publicRoutes.termsOfService(portalOrigin) : '';
}

export function resolvePortalDocumentUrl(pathOrUrl: string): string {
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const portalOrigin = getPortalBaseUrl();
  return portalOrigin ? resolveAgainstOrigin(trimmed, portalOrigin) : '';
}

export function resolvePublicMediaUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/|data:|blob:|file:)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    const apiBase = getApiBaseUrl();
    if (apiBase) {
      try {
        const origin = new URL(apiBase).origin;
        return resolveAgainstOrigin(trimmed, origin);
      } catch {
        // Fall back to relative path when URL parsing fails
      }
    }
    return trimmed;
  }
  return trimmed;
}

export function getConfiguredAppSchemes(): string[] {
  const schemes: string[] = [];
  const rawExpoScheme = Constants.expoConfig?.scheme;
  if (Array.isArray(rawExpoScheme)) {
    for (const s of rawExpoScheme) {
      const clean = String(s).trim().toLowerCase().replace(/:\/\/$|:$|^\s+/g, '');
      if (clean && !schemes.includes(clean)) schemes.push(clean);
    }
  } else if (typeof rawExpoScheme === 'string') {
    const clean = rawExpoScheme.trim().toLowerCase().replace(/:\/\/$|:$/g, '');
    if (clean) schemes.push(clean);
  }

  const envSchemes = (process.env.EXPO_PUBLIC_APP_SCHEME ?? '').split(',');
  for (const s of envSchemes) {
    const clean = s.trim().toLowerCase().replace(/:\/\/$|:$/g, '');
    if (clean && !schemes.includes(clean)) schemes.push(clean);
  }

  return schemes;
}

export function getLinkingPrefixes(): string[] {
  const prefixes: string[] = getConfiguredAppSchemes().map((s) => `${s}://`);

  const portalOrigin = getPortalBaseUrl();
  if (portalOrigin && (portalOrigin.startsWith('http://') || portalOrigin.startsWith('https://'))) {
    if (!prefixes.includes(portalOrigin)) {
      prefixes.push(portalOrigin);
    }
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.trim().replace(/\/+$/, '');
    if (origin && origin !== 'null' && !prefixes.includes(origin)) {
      prefixes.push(origin);
    }
  }

  return prefixes;
}

export function getClerkPublishableKey(): string {
  const key = (process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '').trim();
  if (!key || PLACEHOLDER_CLERK_KEYS.has(key)) {
    return '';
  }
  return key;
}

export function getEasProjectId(): string {
  const fromExtra = Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof fromExtra === 'string' && fromExtra.trim()) {
    return fromExtra.trim();
  }
  const fromEnv = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return fromEnv.trim();
  }
  return '';
}
