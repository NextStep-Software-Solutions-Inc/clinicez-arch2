import type { DiscountType, PaymentMethod } from '../services/clinicService';

export interface BillingLineItem {
  id: string;
  code: string;
  name: string;
  category: string;
  price: number;
  qty: number;
  doctorId?: string;
  doctorName?: string;
}

export interface ComputeBillingDiscountInput {
  grossAmount: number;
  discountType: DiscountType;
  /** Optional PhilHealth coverage percentage (0–100). Defaults to 100 when omitted or blank. */
  philHealthCoveragePct?: number | string | null;
  /** Optional peso ceiling cap on PhilHealth coverage. Uncapped when omitted or blank. */
  philHealthCeilingCap?: number | string | null;
}

export interface ComputedBillingDiscount {
  requestedPercentage: number;
  effectivePercentage: number;
  discountAmount: number;
  netAmount: number;
  ceilingApplied: boolean;
  appliedCap?: number;
}

export interface PaymentReferenceCopy {
  label: string;
  placeholder: string;
  helperText: string;
  missingError: string;
  settleBlockedHint: string;
  toastTitle: string;
  toastDescription: string;
}

const roundCurrency = (value: number): number =>
  Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;

export function parseOptionalNonNegativeNumber(raw?: number | string | null): number | undefined {
  if (raw == null) return undefined;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return undefined;
    return roundCurrency(raw);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return roundCurrency(parsed);
}

/**
 * Mirrors Clinic API's `BillingDiscountCalculator.Compute` so cashier preview totals,
 * invoice creation/update, and SOA PDF previews stay centavo-exact.
 */
export function computeBillingDiscount(
  input: ComputeBillingDiscountInput
): ComputedBillingDiscount {
  const gross = Math.max(0, roundCurrency(input.grossAmount));
  const { discountType } = input;

  if (discountType === 'SeniorCitizen' || discountType === 'Pwd') {
    const discountAmount = Math.min(gross, roundCurrency(gross * 0.2));
    return {
      requestedPercentage: 20,
      effectivePercentage: 20,
      discountAmount,
      netAmount: Math.max(0, roundCurrency(gross - discountAmount)),
      ceilingApplied: false,
    };
  }

  if (discountType === 'PhilHealthKonsulta') {
    const parsedPct = parseOptionalNonNegativeNumber(input.philHealthCoveragePct);
    const requestedPercentage =
      parsedPct !== undefined ? Math.min(100, Math.max(0, parsedPct)) : 100;
    const appliedCap = parseOptionalNonNegativeNumber(input.philHealthCeilingCap);
    const uncappedDiscount = Math.min(gross, roundCurrency(gross * (requestedPercentage / 100)));

    if (appliedCap !== undefined && appliedCap < uncappedDiscount) {
      const discountAmount = Math.min(gross, appliedCap);
      const effectivePercentage = gross > 0 ? roundCurrency((discountAmount / gross) * 100) : 0;
      return {
        requestedPercentage,
        effectivePercentage,
        discountAmount,
        netAmount: Math.max(0, roundCurrency(gross - discountAmount)),
        ceilingApplied: true,
        appliedCap,
      };
    }

    return {
      requestedPercentage,
      effectivePercentage: requestedPercentage,
      discountAmount: uncappedDiscount,
      netAmount: Math.max(0, roundCurrency(gross - uncappedDiscount)),
      ceilingApplied: false,
      appliedCap,
    };
  }

  return {
    requestedPercentage: 0,
    effectivePercentage: 0,
    discountAmount: 0,
    netAmount: gross,
    ceilingApplied: false,
  };
}

/** Every non-Cash tender requires a transaction, approval, or claim reference number for audit & reconciliation. */
export function requiresPaymentReference(method?: PaymentMethod | string): boolean {
  return Boolean(method && method !== 'Cash');
}

export function getPaymentReferenceCopy(method?: PaymentMethod | string): PaymentReferenceCopy {
  switch (method) {
    case 'GCash':
      return {
        label: 'GCash reference number',
        placeholder: 'e.g. 1029 4857 2910',
        helperText: 'Required to verify and reconcile this GCash payment.',
        missingError: 'Enter the GCash reference number.',
        settleBlockedHint: 'Enter the GCash reference number above to enable settlement.',
        toastTitle: 'GCash reference required',
        toastDescription: 'Enter the GCash transaction or reference number before collecting payment.',
      };
    case 'Maya':
      return {
        label: 'Maya reference number',
        placeholder: 'e.g. MY-20261201-8421',
        helperText: 'Required to verify and reconcile this Maya payment.',
        missingError: 'Enter the Maya reference number.',
        settleBlockedHint: 'Enter the Maya reference number above to enable settlement.',
        toastTitle: 'Maya reference required',
        toastDescription: 'Enter the Maya transaction or reference number before collecting payment.',
      };
    case 'CreditCard':
    case 'DebitCard':
      return {
        label: 'Card approval / trace number',
        placeholder: 'e.g. APPR-482910',
        helperText: 'Required from the card terminal slip to settle this payment.',
        missingError: 'Enter the card approval or trace number.',
        settleBlockedHint: 'Enter the card approval or trace number above to enable settlement.',
        toastTitle: 'Card reference required',
        toastDescription: 'Enter the card approval or trace number before collecting payment.',
      };
    case 'PhilHealthKonsulta':
      return {
        label: 'PhilHealth claim / transaction number',
        placeholder: 'e.g. PHIC-2026-00412',
        helperText: 'Required for PhilHealth YAKAP claim reconciliation.',
        missingError: 'Enter the PhilHealth claim or transaction number.',
        settleBlockedHint: 'Enter the PhilHealth transaction or claim number above to enable settlement.',
        toastTitle: 'PhilHealth reference required',
        toastDescription: 'Enter a valid PhilHealth claim or transaction reference number to settle this account.',
      };
    default:
      return {
        label: 'Transaction or reference number',
        placeholder: 'Reference or approval number',
        helperText: 'Required to verify and reconcile this payment.',
        missingError: 'Enter the transaction or reference number.',
        settleBlockedHint: 'Enter the transaction or reference number above to enable settlement.',
        toastTitle: 'Reference number required',
        toastDescription: 'Enter the transaction or reference number before collecting payment.',
      };
  }
}

/** Consolidates items with identical item code/description, price, and attending clinician attribution. */
export function consolidateLineItems<T extends BillingLineItem>(items: T[]): T[] {
  const consolidated: T[] = [];
  for (const item of items) {
    const itemCode = (item.code || '').trim().toLowerCase();
    const itemName = (item.name || '').trim().toLowerCase();
    const itemDoctorId = (item.doctorId || '').trim();
    const itemDoctorName = (item.doctorName || '').trim().toLowerCase();

    const existing = consolidated.find((c) => {
      const cCode = (c.code || '').trim().toLowerCase();
      const cName = (c.name || '').trim().toLowerCase();
      const cDoctorId = (c.doctorId || '').trim();
      const cDoctorName = (c.doctorName || '').trim().toLowerCase();

      const codeMatches = itemCode && cCode ? itemCode === cCode : itemName === cName;
      const priceMatches = Math.abs(item.price - c.price) < 0.001;
      const doctorMatches = itemDoctorId && cDoctorId
        ? itemDoctorId === cDoctorId
        : itemDoctorId === cDoctorId || (!itemDoctorId && !cDoctorId && itemDoctorName === cDoctorName);

      return codeMatches && priceMatches && doctorMatches;
    });

    if (existing) {
      existing.qty += item.qty;
      if (!existing.doctorName && item.doctorName) {
        existing.doctorName = item.doctorName;
      }
    } else {
      consolidated.push({ ...item });
    }
  }
  return consolidated;
}
