import type {
  TeleconsultPaymentPolicy,
  TeleconsultPaymentStatus,
} from '../services/clinicService';

/** Normalizes any clinic or legacy backend teleconsultation policy to Prepaid or Postpaid. */
export function normalizeTeleconsultPaymentPolicy(
  policy?: string | null,
): TeleconsultPaymentPolicy {
  return policy === 'Postpaid' || policy === 'Exempt' ? 'Postpaid' : 'Prepaid';
}

/** Normalizes any statutory backend payment status (converting legacy Exempt to Pending). */
export function normalizeTeleconsultPaymentStatus(
  status?: string | null,
): TeleconsultPaymentStatus {
  if (status === 'Paid') return 'Paid';
  if (status === 'Overridden') return 'Overridden';
  return 'Pending';
}
