/**
 * Route detection utility for the unauthenticated public waiting area TV display kiosk.
 * Matches both path-based (/queue-display) and hash-based (#/queue-display) routes.
 */
export function isQueueDisplayPath(pathname?: string | null, hash?: string | null): boolean {
  const p = (pathname || '').toLowerCase();
  const h = (hash || '').toLowerCase();

  return (
    p === '/queue-display' ||
    p.startsWith('/queue-display/') ||
    p === '/queue-tv' ||
    p.startsWith('/queue-tv/') ||
    h === '#/queue-display' ||
    h.startsWith('#/queue-display') ||
    h === '#queue-display' ||
    h.startsWith('#queue-display') ||
    h === '#/queue-tv' ||
    h.startsWith('#/queue-tv')
  );
}

export function isCurrentRouteQueueDisplay(): boolean {
  if (typeof window !== 'undefined' && window.location) {
    return isQueueDisplayPath(window.location.pathname, window.location.hash);
  }
  return false;
}

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isGuidOrUuid(val?: string | null): boolean {
  return Boolean(val && UUID_REGEX.test(val.trim()));
}

/**
 * Picks the first trimmed non-empty candidate slug that is NOT a raw UUID/GUID.
 */
export function pickValidTvSlug(...candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && !isGuidOrUuid(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Resolves human-readable URL slugs for tenant and facility.
 * STRICT SECURITY & ACCURACY INVARIANTS:
 * - Under no circumstances may a UUID/GUID be returned.
 * - NEVER fabricate `facilitySlug = tenantSlug` or promote `facilitySlug` into `tenantSlug`
 *   when one slug is missing (which produces broken 404 URLs like `/queue-display/acme/acme`).
 *   Missing slugs remain empty strings so `buildCloudTvDisplayUrl` returns `''`.
 */
export function resolveTvDisplaySlugs(
  settings?: { tenantSlug?: string | null; facilitySlug?: string | null; tenantId?: string | null } | null,
  ctx?: { tenantSlug?: string | null; facilitySlug?: string | null } | null
): { tenantSlug: string; facilitySlug: string } {
  const tenantSlug = pickValidTvSlug(settings?.tenantSlug, ctx?.tenantSlug) ?? '';
  const facilitySlug = pickValidTvSlug(settings?.facilitySlug, ctx?.facilitySlug) ?? '';

  return { tenantSlug, facilitySlug };
}

/**
 * Constructs the canonical public Cloud TV display URL.
 * Guarantees zero UUID exposure and optionally appends configured PIN for authenticated setup.
 * Returns empty string if either tenantSlug or facilitySlug is unresolved.
 */
export function buildCloudTvDisplayUrl(
  portalBase: string,
  settings?: { tenantSlug?: string | null; facilitySlug?: string | null; tenantId?: string | null; tvDisplayPin?: string | null } | null,
  ctx?: { tenantSlug?: string | null; facilitySlug?: string | null } | null,
  includePin: boolean = false
): string {
  const cleanPortalBase = portalBase?.trim().replace(/\/+$/, '') ?? '';
  const { tenantSlug, facilitySlug } = resolveTvDisplaySlugs(settings, ctx);
  if (!cleanPortalBase || !tenantSlug || !facilitySlug) {
    return '';
  }
  const base = `${cleanPortalBase}/queue-display/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(facilitySlug)}`;
  if (includePin && settings?.tvDisplayPin && settings.tvDisplayPin.trim()) {
    return `${base}?pin=${encodeURIComponent(settings.tvDisplayPin.trim())}`;
  }
  return base;
}

export interface ResolveLocalLanTvUrlOptions {
  windowOrigin?: string | null;
  clinicWebUrl?: string | null;
  portalBaseUrl?: string | null;
}

function normalizeHttpOrigin(candidate?: string | null): string | null {
  if (!candidate || !candidate.trim()) return null;
  try {
    const parsed = new URL(candidate.trim());
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.origin &&
      parsed.origin !== 'null'
    ) {
      return parsed.origin.replace(/\/+$/, '');
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Derives the local / clinic-origin Waiting Room TV URL safely across Web and Native.
 * Priority:
 * 1. Active web origin (`window.location.origin`), preserving protocol & port
 * 2. Configured Clinic Web origin (`EXPO_PUBLIC_CLINIC_WEB_URL`)
 * 3. Configured Portal Web origin (`getPortalBaseUrl()`)
 *
 * NEVER derives from the pure JSON `.NET clinic-api` port (`:5245`) and NEVER
 * hardcodes `http://...:3000`.
 */
export function resolveLocalLanTvUrl(options?: ResolveLocalLanTvUrlOptions): string {
  const windowOrigin =
    options && 'windowOrigin' in options
      ? options.windowOrigin
      : typeof window !== 'undefined'
        ? window.location?.origin
        : null;

  const resolvedWindowOrigin = normalizeHttpOrigin(windowOrigin);
  if (resolvedWindowOrigin) {
    return `${resolvedWindowOrigin}/#/queue-display`;
  }

  const clinicWebUrl =
    options && 'clinicWebUrl' in options
      ? options.clinicWebUrl
      : typeof process !== 'undefined'
        ? process.env?.EXPO_PUBLIC_CLINIC_WEB_URL
        : null;

  const resolvedClinicWebOrigin = normalizeHttpOrigin(clinicWebUrl);
  if (resolvedClinicWebOrigin) {
    return `${resolvedClinicWebOrigin}/#/queue-display`;
  }

  const resolvedPortalOrigin = normalizeHttpOrigin(options?.portalBaseUrl);
  if (resolvedPortalOrigin) {
    return `${resolvedPortalOrigin}/#/queue-display`;
  }

  return '/#/queue-display';
}
