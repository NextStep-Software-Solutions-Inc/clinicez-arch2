import type {
  TeleconsultPaymentPolicy,
  TeleconsultRecordingPolicy,
} from '../../../../services/clinicService';

export interface RecordingPolicyOption {
  readonly id: TeleconsultRecordingPolicy;
  readonly label: string;
  readonly description: string;
}

export const TELECONSULT_PAYMENT_POLICIES: readonly TeleconsultPaymentPolicy[] = [
  'Prepaid',
  'Postpaid',
  'Exempt',
] as const;

export const RECORDING_POLICY_OPTIONS: readonly RecordingPolicyOption[] = [
  {
    id: 'Disabled',
    label: 'Disabled',
    description:
      'Consultations are not recorded. Retention and consent settings below are inactive.',
  },
  {
    id: 'WorkspaceVaultOnly',
    label: 'Clinic Records Only',
    description: 'Encrypted recordings are saved only to your clinic records.',
  },
  {
    id: 'Both',
    label: 'Clinic Records & Patient',
    description:
      'Encrypted recordings are saved to your clinic records and shared with the patient.',
  },
] as const;

export function getRecordingPolicyDescription(
  policy: TeleconsultRecordingPolicy | string
): string {
  const match = RECORDING_POLICY_OPTIONS.find((opt) => opt.id === policy);
  return (
    match?.description ??
    'Controls encrypted video recording storage during teleconsultations.'
  );
}

export const TELECONSULT_FEE_REGEX = /^\d+(\.\d{1,2})?$/;
export const TELECONSULT_RETENTION_REGEX = /^\d+$/;
export const MIN_TELECONSULT_FEE = 0;
export const MAX_TELECONSULT_FEE = 500000;
export const MIN_TELECONSULT_RETENTION_DAYS = 1;
export const MAX_TELECONSULT_RETENTION_DAYS = 3650;

export interface NumericFieldValidationResult {
  valid: boolean;
  value: number | null;
  error?: string;
}

export function validateTeleconsultFee(raw: string): NumericFieldValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      value: null,
      error: 'Enter a consultation fee between ₱0 and ₱500,000.',
    };
  }
  if (trimmed.startsWith('-')) {
    return {
      valid: false,
      value: null,
      error: 'Consultation fee cannot be negative.',
    };
  }
  if (!TELECONSULT_FEE_REGEX.test(trimmed)) {
    return {
      valid: false,
      value: null,
      error: 'Enter a valid amount (numbers only, up to 2 decimal places).',
    };
  }
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_TELECONSULT_FEE ||
    parsed > MAX_TELECONSULT_FEE
  ) {
    return {
      valid: false,
      value: null,
      error: 'Consultation fee must be between ₱0 and ₱500,000.',
    };
  }
  return { valid: true, value: parsed };
}

export function validateTeleconsultRetentionDays(
  raw: string,
  recordingEnabled: boolean
): NumericFieldValidationResult {
  if (!recordingEnabled) {
    const trimmed = raw.trim();
    if (TELECONSULT_RETENTION_REGEX.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (parsed >= MIN_TELECONSULT_RETENTION_DAYS && parsed <= MAX_TELECONSULT_RETENTION_DAYS) {
        return { valid: true, value: parsed };
      }
    }
    return { valid: true, value: null };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      value: null,
      error: 'Enter retention days between 1 and 3,650.',
    };
  }
  if (trimmed.startsWith('-')) {
    return {
      valid: false,
      value: null,
      error: 'Retention days cannot be negative.',
    };
  }
  if (!TELECONSULT_RETENTION_REGEX.test(trimmed)) {
    return {
      valid: false,
      value: null,
      error: 'Enter a whole number of days (1 to 3,650).',
    };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_TELECONSULT_RETENTION_DAYS ||
    parsed > MAX_TELECONSULT_RETENTION_DAYS
  ) {
    return {
      valid: false,
      value: null,
      error: 'Retention period must be between 1 and 3,650 days.',
    };
  }
  return { valid: true, value: parsed };
}
