import { notify } from './feedback';
import type { EmailDocumentsResponse } from '../services/clinicService';

export const NO_PATIENT_EMAIL_TOOLTIP = 'No email address on file for this patient';
export const NO_PATIENT_EMAIL_NOTICE =
  'No email address on file — update Patient Demographics to email copies.';

export function hasPatientEmailOnFile(email?: string | null): boolean {
  return Boolean(email && email.trim().length > 0);
}

/**
 * Formats the immediate non-blocking confirmation shown after the clinic API
 * returns `202 Accepted`. Never claims delivery is complete before Hangfire/SMTP finishes.
 */
export function formatEmailQueuedMessage(response: EmailDocumentsResponse): string {
  const base = `Email queued for sending to ${response.recipientEmail}`;
  if (response.attachmentCount > 1) {
    return `${base} (${response.attachmentCount} documents)`;
  }
  return base;
}

/**
 * Displays accurate queued feedback and triggers fast background polling so
 * the subsequent async delivery confirmation (sent/failed) appears promptly.
 */
export function announceEmailQueued(
  response: EmailDocumentsResponse,
  scheduleFastCheck?: (() => void) | null
): void {
  notify.info(formatEmailQueuedMessage(response));
  if (response.warnings && response.warnings.length > 0) {
    notify.warning(response.warnings.join(' '));
  }
  scheduleFastCheck?.();
}
