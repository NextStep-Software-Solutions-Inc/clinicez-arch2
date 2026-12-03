export type SubstanceTriState = 'never' | 'current' | 'quit';

export interface ResolvedSmokingPackYears {
  /** Numeric pack-years to persist in UpdatePatientSocialHistoryPayload, or undefined when none/cleared. */
  value: number | undefined;
  /** Formatted numeric display text (e.g. "5", "2.5", "10.0", "0"). */
  displayText: string;
  /** Whether pack-years came from packsPerDay * yearsSmoking, a stored/imported direct value, or neither. */
  source: 'calculated' | 'recorded' | 'none';
}

const CURRENT_SMOKING_ALIASES = new Set([
  'current',
  'current_smoker',
  'currentsmoker',
  'smoker',
  'yes',
  'y',
  'active',
  'occasional',
  'daily',
  'regular',
  'true',
]);

const FORMER_SMOKING_ALIASES = new Set([
  'quit',
  'former',
  'former_smoker',
  'formersmoker',
  'x',
  'ex',
  'ex-smoker',
  'ex_smoker',
  'previous',
]);

/**
 * Normalizes v1-migrated and v2 smoking status strings (plus legacy boolean/date signals)
 * into the canonical tri-state ('never' | 'current' | 'quit').
 */
export function normalizeSmokingStatus(input?: {
  smokingStatus?: string | null;
  isSmoker?: boolean | null;
  smokingStoppedDate?: string | null;
} | null): SubstanceTriState {
  if (!input) return 'never';
  const raw = input.smokingStatus?.trim().toLowerCase() ?? '';
  if (CURRENT_SMOKING_ALIASES.has(raw)) {
    return 'current';
  }
  if (FORMER_SMOKING_ALIASES.has(raw) || Boolean(input.smokingStoppedDate?.trim())) {
    return 'quit';
  }
  if (input.isSmoker) {
    return 'current';
  }
  return 'never';
}

function parsePositiveNumber(input: string | number | null | undefined): number {
  if (input == null) return 0;
  const parsed = typeof input === 'number' ? input : parseFloat(input);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Extracts a direct/imported fallback smokingPackYears value when the record does not already
 * have a complete packsPerDay + yearsSmoking breakdown.
 *
 * Clinical note: Classic Clinic EZ (v1) PersonalHistory."numberOfPacksPerYear" (labeled
 * "PACKS PER YEAR" in v1) was used across clinics as cumulative Pack-Years per PhilHealth
 * Konsulta/Yakap convention (pSmokingPackYears) without separate packs/day or years columns.
 */
export function extractStoredPackYearsFallback(input?: {
  packsPerDay?: number | null;
  yearsSmoking?: number | null;
  smokingPackYears?: number | null;
} | null): number | null {
  if (!input) return null;
  const hasCompleteBreakdown =
    parsePositiveNumber(input.packsPerDay) > 0 && parsePositiveNumber(input.yearsSmoking) > 0;
  if (hasCompleteBreakdown) {
    return null;
  }
  const stored = parsePositiveNumber(input.smokingPackYears);
  return stored > 0 ? parseFloat(stored.toFixed(2)) : null;
}

/**
 * Formats a stored/direct pack-years value without trailing ".0" on whole numbers
 * (e.g. 5 -> "5", 2.5 -> "2.5", 2.75 -> "2.75").
 */
export function formatRecordedPackYears(value: number): string {
  const rounded = parseFloat(value.toFixed(2));
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Resolves effective smoking pack-years for both display and persistence:
 * 1. Non-smoker ('never') always clears smoking pack-years.
 * 2. When both packsPerDay > 0 and yearsSmoking > 0, dynamically calculates packsPerDay * yearsSmoking.
 * 3. Otherwise, falls back to any positive stored/imported smokingPackYears value.
 */
export function resolveSmokingPackYears(params: {
  smokingStatus: SubstanceTriState;
  packsPerDay?: string | number | null;
  yearsSmoking?: string | number | null;
  storedPackYears?: number | null;
}): ResolvedSmokingPackYears {
  if (params.smokingStatus === 'never') {
    return { value: undefined, displayText: '0', source: 'none' };
  }

  const packs = parsePositiveNumber(params.packsPerDay);
  const years = parsePositiveNumber(params.yearsSmoking);
  if (packs > 0 && years > 0) {
    const calculated = parseFloat((packs * years).toFixed(1));
    return {
      value: calculated,
      displayText: calculated.toFixed(1),
      source: 'calculated',
    };
  }

  const stored = parsePositiveNumber(params.storedPackYears);
  if (stored > 0) {
    const rounded = parseFloat(stored.toFixed(2));
    return {
      value: rounded,
      displayText: formatRecordedPackYears(rounded),
      source: 'recorded',
    };
  }

  return { value: undefined, displayText: '0', source: 'none' };
}
