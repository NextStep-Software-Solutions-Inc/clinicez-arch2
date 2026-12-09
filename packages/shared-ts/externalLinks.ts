/**
 * Safe URL and external action-link builders shared across frontend applications.
 * Eliminates ad-hoc string concatenation (`+ '?t='`, `+ '&foo='`, etc.).
 */

export type QueryParamMap = Record<string, string | number | boolean | null | undefined>;

/**
 * Builds an absolute URL with query parameters via the standard URL / URLSearchParams API.
 */
export function buildUrlWithParams(baseUrl: string, params?: QueryParamMap): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) {
    throw new Error('baseUrl is required');
  }
  const url = new URL(trimmed);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

/**
 * Appends or updates query parameters on an arbitrary URI (http/https, file://, content://, or relative).
 */
export function appendQueryParams(rawUri: string, params: QueryParamMap): string {
  const trimmed = rawUri.trim();
  if (!trimmed) return '';

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const encoded = search.toString();
  if (!encoded) return trimmed;

  try {
    const parsed = new URL(trimmed);
    for (const [key, value] of search.entries()) {
      parsed.searchParams.set(key, value);
    }
    return parsed.toString();
  } catch {
    const [withoutHash, hash] = trimmed.split('#', 2);
    const separator = withoutHash.includes('?') ? '&' : '?';
    return `${withoutHash}${separator}${encoded}${hash !== undefined ? `#${hash}` : ''}`;
  }
}

/**
 * Resolves a relative or absolute path against an origin base URL without duplicate slashes.
 */
export function resolveAgainstOrigin(rawPathOrUrl: string, originBase: string): string {
  const trimmed = rawPathOrUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const cleanOrigin = originBase.trim().replace(/\/+$/, '');
  if (!cleanOrigin) return trimmed;
  const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return new URL(cleanPath, `${cleanOrigin}/`).toString();
}

export interface MapsDirectionsOptions {
  query?: string | null;
  lat?: number | null;
  lng?: number | null;
  label?: string | null;
  platform?: string;
}

/**
 * Builds a platform-appropriate maps directions URL using URL/URLSearchParams.
 */
export function buildMapsDirectionsUrl(options: MapsDirectionsOptions): string | null {
  const hasCoords =
    typeof options.lat === 'number' &&
    Number.isFinite(options.lat) &&
    typeof options.lng === 'number' &&
    Number.isFinite(options.lng);

  const queryText = hasCoords
    ? `${options.lat},${options.lng}`
    : (options.query ?? '').trim();
  if (!queryText) return null;

  if (options.platform === 'ios') {
    const url = new URL('https://maps.apple.com/');
    url.searchParams.set('q', queryText);
    return url.toString();
  }

  if (options.platform === 'android') {
    const encodedQuery = encodeURIComponent(queryText);
    if (hasCoords) {
      const labelSuffix = options.label?.trim() ? `(${encodeURIComponent(options.label.trim())})` : '';
      return `geo:${options.lat},${options.lng}?q=${encodedQuery}${labelSuffix}`;
    }
    return `geo:0,0?q=${encodedQuery}`;
  }

  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', queryText);
  return url.toString();
}

/**
 * Builds a safe `mailto:` link. Returns `null` when email is missing or empty.
 */
export function buildMailtoUrl(
  email?: string | null,
  params?: { subject?: string | null; body?: string | null }
): string | null {
  const cleanEmail = (email ?? '').trim();
  if (!cleanEmail) return null;

  const search = new URLSearchParams();
  if (params?.subject?.trim()) search.set('subject', params.subject.trim());
  if (params?.body?.trim()) search.set('body', params.body.trim());
  const qs = search.toString();
  // URLSearchParams encodes spaces as '+'; mail clients prefer '%20'
  const mailQuery = qs ? `?${qs.replace(/\+/g, '%20')}` : '';
  return `mailto:${cleanEmail}${mailQuery}`;
}

/**
 * Builds a safe `tel:` link. Returns `null` when phone is missing or empty.
 */
export function buildTelUrl(phone?: string | null): string | null {
  const cleanPhone = (phone ?? '').trim().replace(/[\r\n\0]/g, '');
  if (!cleanPhone) return null;
  return `tel:${cleanPhone}`;
}
