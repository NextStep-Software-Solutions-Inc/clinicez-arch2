/**
 * Strict build & deployment environment validator for Clinic EZ frontend apps.
 * Ensures required apex domain, portal URL, service subdomain, and API/auth URLs
 * are explicitly configured and non-placeholder before builds or deployments proceed.
 */

const PLACEHOLDER_HOSTS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'yourdomain.com',
  'clinicez.invalid',
  'placeholder.invalid',
]);

const PLACEHOLDER_API_KEYS = new Set([
  'pk_test_placeholder_key',
  'pk_live_placeholder_key',
  'pk_test_placeholder',
]);

const DOMAIN_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SUBDOMAIN_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isPlaceholderHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!clean) return true;
  for (const placeholder of PLACEHOLDER_HOSTS) {
    if (clean === placeholder || clean.endsWith(`.${placeholder}`)) {
      return true;
    }
  }
  return false;
}

export function validateApexDomainValue(raw: string | undefined | null, varName: string): string {
  const value = (raw ?? '').trim().replace(/^\.+|\.+$/g, '').toLowerCase();
  if (!value) {
    throw new Error(`${varName} is required (apex/base domain must be provided).`);
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.includes('/') || value.includes(':')) {
    throw new Error(`${varName} must be a bare domain hostname without protocol, port, or path (got "${raw}").`);
  }
  if (!DOMAIN_HOST_REGEX.test(value)) {
    throw new Error(`${varName} must be a valid domain hostname (got "${raw}").`);
  }
  if (isPlaceholderHost(value)) {
    throw new Error(`${varName} must not use a placeholder domain (got "${raw}").`);
  }
  return value;
}

export function validateHttpUrlValue(
  raw: string | undefined | null,
  varName: string,
  options?: { allowSameOriginRoot?: boolean }
): string {
  const value = (raw ?? '').trim();
  if (!value) {
    throw new Error(`${varName} is required.`);
  }
  if (options?.allowSameOriginRoot && value === '/') {
    return '/';
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${varName} must be a valid http(s) URL (got "${raw}").`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${varName} must use http:// or https:// (got "${raw}").`);
  }
  if (!parsed.hostname || isPlaceholderHost(parsed.hostname)) {
    throw new Error(`${varName} must target a real configured host, not a placeholder (got "${raw}").`);
  }
  return value.replace(/\/+$/, '');
}

export function validateSubdomainLabelValue(raw: string | undefined | null, varName: string): string {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) {
    throw new Error(`${varName} is required (subdomain must be provided).`);
  }
  if (!SUBDOMAIN_LABEL_REGEX.test(value)) {
    throw new Error(`${varName} must be a valid DNS subdomain label (got "${raw}").`);
  }
  return value;
}

export function validateSubdomainListValue(
  raw: string | undefined | null,
  varName: string,
  requiredMember?: string
): string[] {
  const value = (raw ?? '').trim();
  if (!value) {
    throw new Error(`${varName} is required (comma-separated service subdomains must be provided).`);
  }
  const labels = value
    .split(/[\s,;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (labels.length === 0) {
    throw new Error(`${varName} must contain at least one valid subdomain label.`);
  }
  for (const label of labels) {
    if (!SUBDOMAIN_LABEL_REGEX.test(label)) {
      throw new Error(`${varName} contains an invalid DNS label "${label}".`);
    }
  }
  const unique = Array.from(new Set(labels));
  if (requiredMember && !unique.includes(requiredMember.toLowerCase())) {
    throw new Error(`${varName} ("${value}") must include "${requiredMember}".`);
  }
  return unique;
}

function collectErrors(checks: Array<() => void>): string[] {
  const errors: string[] = [];
  for (const check of checks) {
    try {
      check();
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  return errors;
}

/**
 * Validates all required Clinic App build & deployment variables.
 * Throws an Error listing all missing/invalid variables when validation fails.
 */
export function validateClinicAppBuildEnv(env: Record<string, string | undefined>): void {
  if (env.CLINIC_RUNTIME_CONFIG_MODE === 'container') {
    return;
  }

  let serviceSubdomain = '';
  const errors = collectErrors([
    () => {
      validateApexDomainValue(env.EXPO_PUBLIC_BASE_DOMAIN, 'EXPO_PUBLIC_BASE_DOMAIN');
    },
    () => {
      validateHttpUrlValue(env.EXPO_PUBLIC_PORTAL_URL, 'EXPO_PUBLIC_PORTAL_URL');
    },
    () => {
      serviceSubdomain = validateSubdomainLabelValue(
        env.EXPO_PUBLIC_SERVICE_SUBDOMAIN,
        'EXPO_PUBLIC_SERVICE_SUBDOMAIN'
      );
    },
    () => {
      validateSubdomainListValue(
        env.EXPO_PUBLIC_SERVICE_SUBDOMAINS,
        'EXPO_PUBLIC_SERVICE_SUBDOMAINS',
        serviceSubdomain || undefined
      );
    },
    () => {
      validateHttpUrlValue(env.EXPO_PUBLIC_CLINIC_API_URL, 'EXPO_PUBLIC_CLINIC_API_URL', {
        allowSameOriginRoot: env.CLINIC_ALLOW_SAME_ORIGIN_API === 'true',
      });
    },
    () => {
      const commsDisabled =
        env.EXPO_PUBLIC_ENABLE_COMMS === 'false' || env.EXPO_PUBLIC_ENABLE_COMMS === '0';
      if (!commsDisabled) {
        validateHttpUrlValue(env.EXPO_PUBLIC_COMMS_API_URL, 'EXPO_PUBLIC_COMMS_API_URL');
      }
    },
    () => {
      if (env.EXPO_PUBLIC_CLINIC_WEB_URL?.trim()) {
        validateHttpUrlValue(env.EXPO_PUBLIC_CLINIC_WEB_URL, 'EXPO_PUBLIC_CLINIC_WEB_URL');
      }
    },
    () => {
      if (env.EXPO_PUBLIC_STORAGE_PUBLIC_URL?.trim()) {
        validateHttpUrlValue(env.EXPO_PUBLIC_STORAGE_PUBLIC_URL, 'EXPO_PUBLIC_STORAGE_PUBLIC_URL');
      }
    },
  ]);

  if (errors.length > 0) {
    throw new Error(
      `Clinic App build/deployment blocked: missing or invalid required environment configuration:\n` +
        errors.map((e) => `  - ${e}`).join('\n')
    );
  }
}

/**
 * Validates all required Patient App build & deployment variables.
 * Throws an Error listing all missing/invalid variables when validation fails.
 */
export function validatePatientAppBuildEnv(env: Record<string, string | undefined>): void {
  const errors = collectErrors([
    () => {
      validateApexDomainValue(env.EXPO_PUBLIC_BASE_DOMAIN, 'EXPO_PUBLIC_BASE_DOMAIN');
    },
    () => {
      validateHttpUrlValue(env.EXPO_PUBLIC_PORTAL_URL, 'EXPO_PUBLIC_PORTAL_URL');
    },
    () => {
      validateHttpUrlValue(env.EXPO_PUBLIC_API_URL, 'EXPO_PUBLIC_API_URL');
    },
    () => {
      const clerkKey = (env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '').trim();
      if (!clerkKey) {
        throw new Error('EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY is required.');
      }
      if (PLACEHOLDER_API_KEYS.has(clerkKey) || !/^pk_(test|live)_[A-Za-z0-9_-]+$/.test(clerkKey)) {
        throw new Error('EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY must be a valid non-placeholder Clerk publishable key.');
      }
    },
    () => {
      if (env.EXPO_PUBLIC_PATIENT_WEB_URL?.trim()) {
        validateHttpUrlValue(env.EXPO_PUBLIC_PATIENT_WEB_URL, 'EXPO_PUBLIC_PATIENT_WEB_URL');
      }
    },
    () => {
      const supportEmail = env.EXPO_PUBLIC_SUPPORT_EMAIL?.trim();
      if (supportEmail && !EMAIL_REGEX.test(supportEmail)) {
        throw new Error(`EXPO_PUBLIC_SUPPORT_EMAIL must be a valid email address (got "${supportEmail}").`);
      }
    },
  ]);

  if (errors.length > 0) {
    throw new Error(
      `Patient App build/deployment blocked: missing or invalid required environment configuration:\n` +
        errors.map((e) => `  - ${e}`).join('\n')
    );
  }
}
