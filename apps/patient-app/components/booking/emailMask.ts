/**
 * Masks a patient email address for confirmation screens (e.g. `justi***@nextstep-software.com`).
 * Returns `null` when no valid email address is available so the UI does not claim an email was sent.
 */
export function maskPatientEmail(patientEmail?: string | null): string | null {
  const trimmed = patientEmail?.trim();
  if (!trimmed) return null;
  const parts = trimmed.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [name, domain] = parts;
  const prefix = name.slice(0, Math.min(name.length, 5));
  return `${prefix}***@${domain}`;
}
