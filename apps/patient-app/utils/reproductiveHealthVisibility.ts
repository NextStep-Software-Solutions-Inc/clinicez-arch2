/**
 * Determines which Reproductive Health profile sections should be shown based
 * on the patient's recorded biological sex.
 *
 * - Female (`'Female'`, `'F'`, case-insensitive): Obstetric Profile only.
 * - Male (`'Male'`, `'M'`, case-insensitive): Male Reproductive Health only.
 * - Unspecified / Other / Intersex / Unknown: both sections remain accessible
 *   so no health history is hidden before demographics are completed.
 */

export interface ReproductiveHealthVisibility {
  showObstetricProfile: boolean;
  showMaleReproductive: boolean;
  isSexUnspecified: boolean;
}

export const UNSPECIFIED_SEX_REPRODUCTIVE_FOOTER =
  'Set your sex in Personal Info to tailor these sections.';

export function getReproductiveHealthVisibility(
  sex: string | null | undefined,
): ReproductiveHealthVisibility {
  const normalized = typeof sex === 'string' ? sex.trim().toLowerCase() : '';

  if (normalized === 'female' || normalized === 'f') {
    return {
      showObstetricProfile: true,
      showMaleReproductive: false,
      isSexUnspecified: false,
    };
  }

  if (normalized === 'male' || normalized === 'm') {
    return {
      showObstetricProfile: false,
      showMaleReproductive: true,
      isSexUnspecified: false,
    };
  }

  return {
    showObstetricProfile: true,
    showMaleReproductive: true,
    isSexUnspecified: normalized.length === 0,
  };
}

export function getReproductiveHealthFooter(
  sex: string | null | undefined,
  hasLoadedSex: boolean,
): string | undefined {
  if (!hasLoadedSex) return undefined;
  return getReproductiveHealthVisibility(sex).isSexUnspecified
    ? UNSPECIFIED_SEX_REPRODUCTIVE_FOOTER
    : undefined;
}
