// token-guard:ignore-file
/**
 * Utility functions for Patient Self-Enlistment, Join Link Security,
 * Expiration calculation, URL formatting, and Document Quarantine review.
 */

import { publicRoutes } from '@shared/safe';

export function generateRandomJoinCode(length: number = 8): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Exclude ambiguous chars (0, O, 1, I)
  let code = '';
  for (let i = 0; i < length; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

export const MAX_CLINIC_JOIN_CODE_LENGTH = 50;

/**
 * Sanitizes live Join Passcode edits in Clinic Settings while preserving hyphens
 * so previously saved clinic-prefixed codes (e.g. `45F9-LF9ZS5LT`) are not stripped
 * and double-prefixed on re-save.
 */
export function sanitizeJoinCodeInput(val: string): string {
  return val
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, MAX_CLINIC_JOIN_CODE_LENGTH);
}

/**
 * Validates non-empty Clinic Settings Join Passcodes against the canonical PublicRoutes contract.
 * Returns null when valid (or empty), or an actionable error message when invalid.
 */
export function validateClinicSettingsJoinCode(code: string): string | null {
  const clean = publicRoutes.normalizeJoinCode(code);
  if (!clean) return null;

  if (!clean.includes('-') && clean.length < 4) {
    return 'Join passcode must be at least 4 characters.';
  }

  if (!publicRoutes.isValidJoinCode(clean)) {
    return 'Join passcode must use letters and numbers (or a 4-character clinic prefix with a hyphen, e.g. 45F9-LF9ZS5LT).';
  }

  return null;
}

export type ExpirationWindow = '24h' | '7d' | '30d' | 'never' | 'custom';

export const BLANK_PASSCODE_EXPIRATION_HELPER =
  'Enter or generate a Join Passcode first to set an expiration window.';

export const UUID_LIKE_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-/i;

export interface PublicJoinTenantContext {
  tenantSlug?: string | null;
  facilitySlug?: string | null;
}

export interface PublicJoinSlugSettings {
  tenantId?: string | null;
  tenantSlug?: string | null;
  facilitySlug?: string | null;
  clinicSlug?: string | null;
}

export interface PublicJoinSlugs {
  tenantSlug: string;
  facilitySlug: string;
}

/**
 * Returns a trimmed non-empty slug only when it is NOT a raw UUID.
 */
export function sanitizePublicJoinSlug(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || UUID_LIKE_REGEX.test(trimmed)) return null;
  return trimmed;
}

/**
 * Resolves public `/join/<tenantSlug>/<facilitySlug>` route slugs while strictly
 * preventing raw GUID/UUID `tenantId` values from leaking into public URLs (#168).
 */
export function resolvePublicJoinSlugs(
  ctx?: PublicJoinTenantContext | null,
  settings?: PublicJoinSlugSettings | null,
  fallback?: PublicJoinSlugSettings | null
): PublicJoinSlugs {
  const ctxTenant = sanitizePublicJoinSlug(ctx?.tenantSlug);
  const ctxFacility = sanitizePublicJoinSlug(ctx?.facilitySlug);

  const settingsTenant =
    sanitizePublicJoinSlug(settings?.tenantSlug) ||
    sanitizePublicJoinSlug(fallback?.tenantSlug);

  const settingsFacility =
    sanitizePublicJoinSlug((settings as any)?.facilitySlug) ||
    sanitizePublicJoinSlug((settings as any)?.clinicSlug) ||
    sanitizePublicJoinSlug(fallback?.facilitySlug) ||
    sanitizePublicJoinSlug(fallback?.clinicSlug);

  if (ctxTenant && ctxFacility) {
    return {
      tenantSlug: ctxTenant,
      facilitySlug: ctxFacility,
    };
  }

  if (!ctxTenant && ctxFacility) {
    const tenantSlug = settingsTenant || ctxFacility;
    const facilitySlug =
      settingsFacility ||
      (settingsTenant && settingsTenant.toLowerCase() !== ctxFacility.toLowerCase() ? ctxFacility : 'main');

    return {
      tenantSlug: tenantSlug || 'clinic',
      facilitySlug: facilitySlug || 'main',
    };
  }

  if (ctxTenant && !ctxFacility) {
    return {
      tenantSlug: ctxTenant,
      facilitySlug: settingsFacility || 'main',
    };
  }

  return {
    tenantSlug: settingsTenant || 'clinic',
    facilitySlug: settingsFacility || 'main',
  };
}

/**
 * Forces expiration window to `'never'` whenever `joinCode` is blank (#160),
 * matching backend persistence rules where empty passcodes cannot expire.
 */
export function resolveEffectiveExpirationWindow(
  joinCode: string | null | undefined,
  window: ExpirationWindow
): ExpirationWindow {
  if (!joinCode || joinCode.trim() === '') {
    return 'never';
  }
  return window;
}

export interface JoinLinkBaselineSettings {
  isJoinEnabled?: boolean | null;
  isMembersOnly?: boolean | null;
  joinCode?: string | null;
  joinCodeExpiresAt?: string | null;
}

export interface JoinLinkFormBaseline {
  isEnabled: boolean;
  isMembersOnly: boolean;
  joinCode: string;
  expirationWindow: ExpirationWindow;
  customDate: Date | null;
  customDateStr: string;
}

/**
 * Derives normalized form baseline state from loaded clinic settings.
 */
export function deriveJoinLinkFormBaseline(
  settings?: JoinLinkBaselineSettings | null,
  nowMs: number = Date.now()
): JoinLinkFormBaseline {
  if (!settings) {
    return {
      isEnabled: true,
      isMembersOnly: false,
      joinCode: '',
      expirationWindow: 'never',
      customDate: null,
      customDateStr: '',
    };
  }

  const nextCode = (settings.joinCode ?? '').trim().toUpperCase();
  const isEnabled = settings.isJoinEnabled ?? true;
  const isMembersOnly = Boolean(settings.isMembersOnly);

  if (nextCode.length > 0 && settings.joinCodeExpiresAt) {
    const expDate = new Date(settings.joinCodeExpiresAt);
    const customDateStr = Number.isNaN(expDate.getTime()) ? '' : expDate.toISOString().split('T')[0];
    const diffHours = (expDate.getTime() - nowMs) / (3600 * 1000);
    let expirationWindow: ExpirationWindow = 'custom';
    if (diffHours > 20 && diffHours <= 26) expirationWindow = '24h';
    else if (diffHours > 140 && diffHours <= 175) expirationWindow = '7d';
    else if (diffHours > 650 && diffHours <= 750) expirationWindow = '30d';

    return {
      isEnabled,
      isMembersOnly,
      joinCode: nextCode,
      expirationWindow,
      customDate: Number.isNaN(expDate.getTime()) ? null : expDate,
      customDateStr,
    };
  }

  return {
    isEnabled,
    isMembersOnly,
    joinCode: nextCode,
    expirationWindow: 'never',
    customDate: null,
    customDateStr: '',
  };
}

/**
 * Computes whether current Join Link form controls differ from the loaded settings baseline.
 */
export function isJoinLinkSettingsDirty(
  current: {
    isEnabled: boolean;
    isMembersOnly?: boolean;
    joinCode: string;
    effectiveExpirationWindow: ExpirationWindow;
    customDateStr: string;
  },
  settings?: JoinLinkBaselineSettings | null,
  nowMs: number = Date.now()
): boolean {
  const normalizedCode = current.joinCode.trim().toUpperCase();
  const currentMembersOnly = Boolean(current.isMembersOnly);
  if (!settings) {
    return current.isEnabled !== true || currentMembersOnly !== false || normalizedCode.length > 0;
  }

  const baseline = deriveJoinLinkFormBaseline(settings, nowMs);
  if (current.isEnabled !== baseline.isEnabled) return true;
  if (currentMembersOnly !== baseline.isMembersOnly) return true;
  if (normalizedCode !== baseline.joinCode) return true;
  if (current.effectiveExpirationWindow !== baseline.expirationWindow) return true;
  if (
    current.effectiveExpirationWindow === 'custom' &&
    current.customDateStr !== baseline.customDateStr
  ) {
    return true;
  }

  return false;
}

export function computeJoinCodeExpiration(
  window: ExpirationWindow,
  customDate?: Date
): Date | null {
  const now = new Date();
  switch (window) {
    case '24h':
      return new Date(now.getTime() + 24 * 60 * 60 * 1000);
    case '7d':
      return new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    case '30d':
      return new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    case 'never':
      return null;
    default:
      return customDate || null;
  }
}

export function isJoinCodeActive(
  isEnabled: boolean,
  expiresAt: Date | string | null | undefined
): boolean {
  if (!isEnabled) return false;
  if (!expiresAt) return true;
  const expiry = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt;
  return expiry.getTime() > Date.now();
}

export function formatReceptionCodeUrl(
  baseUrl: string,
  code: string
): string {
  return publicRoutes.join({ baseUrl, code });
}

export function formatReceptionQrUrl(
  baseUrl: string,
  tenantSlug: string,
  facilitySlug: string,
  code?: string
): string {
  return publicRoutes.facilityJoin(tenantSlug, facilitySlug, { baseUrl, code });
}

/**
 * Parses an exact persisted ISO/Date `joinCodeExpiresAt` value without snapping
 * it to relative 24h/7d/30d buckets. Returns null when blank or invalid.
 */
export function parsePersistedJoinCodeExpiration(
  expiresAt: Date | string | null | undefined
): Date | null {
  if (!expiresAt) return null;
  const parsed = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatJoinCodeExpiration(expiresAt: Date | string | null | undefined): string {
  if (!expiresAt) return 'Never expires (Permanent link)';
  const date = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt;
  const now = Date.now();
  const diff = date.getTime() - now;
  if (diff <= 0) return 'Expired';

  const days = Math.floor(diff / (24 * 3600 * 1000));
  const hours = Math.floor((diff % (24 * 3600 * 1000)) / (3600 * 1000));
  const timeStr = date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });

  if (days > 0) return `${timeStr} (in ${days}d ${hours}h)`;
  return `${timeStr} (in ${hours}h)`;
}

/**
 * Formats a join code expiration timestamp for static printed posters.
 * Omits volatile relative suffixes (e.g. "(in 29d 14h)") that immediately go stale on paper,
 * and respects the clinic's IANA `timeZoneId` via `Intl.DateTimeFormat` when provided.
 */
export function formatPrintedJoinCodeExpiration(
  expiresAt: Date | string | null | undefined,
  timeZoneId?: string | null
): string {
  if (!expiresAt) return 'Never expires (Permanent link)';
  const date = parsePersistedJoinCodeExpiration(expiresAt);
  if (!date) return 'Never expires (Permanent link)';
  if (date.getTime() <= Date.now()) return 'Expired';

  const formatOptions: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  };

  const tz = timeZoneId?.trim();
  if (tz) {
    try {
      return new Intl.DateTimeFormat('en-US', { ...formatOptions, timeZone: tz }).format(date);
    } catch {
      // Fall back to runtime default timezone if timeZoneId is unrecognized
    }
  }

  return new Intl.DateTimeFormat('en-US', formatOptions).format(date);
}

export interface QuarantinedDoc {
  id: string;
  title: string;
  verificationStatus: 'PendingVerification' | 'Verified' | 'Rejected';
  rejectionReason?: string;
}

export function reviewDocument(
  doc: QuarantinedDoc,
  isApproved: boolean,
  reason?: string
): QuarantinedDoc {
  if (isApproved) {
    return {
      ...doc,
      verificationStatus: 'Verified',
      rejectionReason: undefined,
    };
  } else {
    if (!reason || !reason.trim()) {
      throw new Error('A rejection reason is mandatory when rejecting outside documents');
    }
    return {
      ...doc,
      verificationStatus: 'Rejected',
      rejectionReason: reason.trim(),
    };
  }
}
