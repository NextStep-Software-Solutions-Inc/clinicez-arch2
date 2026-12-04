import {
  getPortalApiUrl,
  resolveBaseDomain,
  MissingEnvironmentVariableError,
  MISSING_PATIENT_API_URL_ERROR_MESSAGE,
  MISSING_PORTAL_API_URL_ERROR_MESSAGE,
} from "./urls";

/**
 * Resolves the active base domain across environments without hardcoded domain fallbacks.
 */
export function getConsoleBaseDomain(hostname?: string): string {
  return resolveBaseDomain(hostname);
}

export const getFacilityBaseDomain = getConsoleBaseDomain;

/**
 * Resolves the patient-api base URL strictly from NEXT_PUBLIC_PATIENT_API_URL.
 * Zero fallback, zero localhost assumption, and zero hostname synthesis or derivation.
 *
 * NOTE: Reads `process.env.NEXT_PUBLIC_PATIENT_API_URL` via literal dot-notation
 * so Next.js statically inlines it into client bundles at build time.
 */
export function getPatientApiUrl(): string {
  const configured = process.env.NEXT_PUBLIC_PATIENT_API_URL?.trim().replace(/\/+$/, "");
  if (!configured) {
    throw new MissingEnvironmentVariableError(
      "NEXT_PUBLIC_PATIENT_API_URL",
      MISSING_PATIENT_API_URL_ERROR_MESSAGE
    );
  }
  return configured.endsWith("/api/v1") ? configured : `${configured}/api/v1`;
}

export {
  getPortalApiUrl,
  resolveBaseDomain,
  MissingEnvironmentVariableError,
  MISSING_PATIENT_API_URL_ERROR_MESSAGE,
  MISSING_PORTAL_API_URL_ERROR_MESSAGE,
};
