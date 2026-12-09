/**
 * Sharing scopes: granular categories of data a patient can release to a facility.
 * `key` is the PascalCase wire name used by patient-api (`AccessScopes` / `SharingScopes`).
 */

import { SHARING_SCOPE_KEYS, type SharingScope } from '../api/wireEnums';

export type ScopeSelection = Record<SharingScope, boolean>;

export type SharingScopeGroupId =
  | 'personal'
  | 'safety'
  | 'history'
  | 'specialized'
  | 'diagnostics'
  | 'preventive';

export interface SharingScopeInfo {
  key: SharingScope;
  group: SharingScopeGroupId;
  label: string;
  description: string;
  /** Pre-selected when the patient opens the share screen. */
  defaultEnabled: boolean;
}

export interface SharingScopeGroup {
  id: SharingScopeGroupId;
  title: string;
  description: string;
  scopes: readonly SharingScope[];
}

export const SHARING_SCOPES: readonly SharingScopeInfo[] = [
  {
    key: 'Demographics',
    group: 'personal',
    label: 'Identity & contact info',
    description: 'Full name, date of birth, sex, blood type, mobile number and email.',
    defaultEnabled: true,
  },
  {
    key: 'GovernmentIds',
    group: 'personal',
    label: 'Government & PhilHealth IDs',
    description: 'PhilHealth PIN/category, Senior Citizen ID and PWD ID numbers.',
    defaultEnabled: true,
  },
  {
    key: 'Addresses',
    group: 'personal',
    label: 'Residential addresses',
    description: 'Permanent and current street/PSGC address details.',
    defaultEnabled: true,
  },
  {
    key: 'EmergencyContacts',
    group: 'personal',
    label: 'Emergency contacts',
    description: 'Designated emergency contact names, relationships and numbers.',
    defaultEnabled: true,
  },
  {
    key: 'Allergies',
    group: 'safety',
    label: 'Allergies',
    description: 'Known allergens, reactions and severity to prevent harmful treatments.',
    defaultEnabled: true,
  },
  {
    key: 'Medications',
    group: 'safety',
    label: 'Current medications',
    description: 'Active medicines you take with dosage and frequency.',
    defaultEnabled: true,
  },
  {
    key: 'Conditions',
    group: 'history',
    label: 'Chronic conditions & past illnesses',
    description: 'Diagnosed chronic conditions and prior resolved or active illnesses.',
    defaultEnabled: true,
  },
  {
    key: 'SurgicalHistory',
    group: 'history',
    label: 'Surgical history',
    description: 'Prior surgeries, hospital, surgeon and recorded complications.',
    defaultEnabled: true,
  },
  {
    key: 'FamilyHistory',
    group: 'history',
    label: 'Family history',
    description: 'Hereditary or familial medical conditions and onset details.',
    defaultEnabled: false,
  },
  {
    key: 'SocialHistory',
    group: 'history',
    label: 'Social & lifestyle history',
    description: 'Smoking, alcohol, exercise, diet, sleep and occupational habits.',
    defaultEnabled: false,
  },
  {
    key: 'Disabilities',
    group: 'specialized',
    label: 'Disabilities & accessibility',
    description: 'Functional impairments, PWD certification and support needs.',
    defaultEnabled: false,
  },
  {
    key: 'TravelHistory',
    group: 'specialized',
    label: 'Travel history',
    description: 'Recent travel destinations, dates and post-travel symptoms.',
    defaultEnabled: false,
  },
  {
    key: 'ReproductiveHealth',
    group: 'specialized',
    label: 'Reproductive health',
    description: 'Obstetric/pregnancy history, contraceptives or male reproductive info.',
    defaultEnabled: false,
  },
  {
    key: 'MentalHealth',
    group: 'specialized',
    label: 'Mental health profile',
    description: 'Behavioral health diagnoses, therapy details and medications.',
    defaultEnabled: false,
  },
  {
    key: 'DentalVision',
    group: 'specialized',
    label: 'Dental & vision profile',
    description: 'Dentist/optometrist info, orthodontics and corrective lenses.',
    defaultEnabled: false,
  },
  {
    key: 'Immunizations',
    group: 'diagnostics',
    label: 'Immunizations',
    description: 'Provider-administered and self-reported vaccines with dates.',
    defaultEnabled: false,
  },
  {
    key: 'LabResults',
    group: 'diagnostics',
    label: 'Lab results',
    description: 'Laboratory results, analyte panels and findings from past tests.',
    defaultEnabled: false,
  },
  {
    key: 'ImagingResults',
    group: 'diagnostics',
    label: 'Imaging results',
    description: 'X-ray, ultrasound, CT/MRI findings and impressions.',
    defaultEnabled: false,
  },
  {
    key: 'Prescriptions',
    group: 'diagnostics',
    label: 'Prescriptions & dispensing',
    description: 'Prescriptions issued to you and their pharmacy dispensing history.',
    defaultEnabled: false,
  },
  {
    key: 'Vitals',
    group: 'diagnostics',
    label: 'Vital signs',
    description: 'Blood pressure, heart rate, temperature, weight, BMI and glucose.',
    defaultEnabled: false,
  },
  {
    key: 'Consultations',
    group: 'preventive',
    label: 'Past consultations',
    description: 'Chief complaints, diagnoses, ICD-10 codes and care plans from prior visits.',
    defaultEnabled: false,
  },
  {
    key: 'PhysicalExams',
    group: 'preventive',
    label: 'Physical examinations',
    description: 'System-by-system physician exam notes and statutory findings.',
    defaultEnabled: false,
  },
  {
    key: 'NcdQuestionnaire',
    group: 'preventive',
    label: 'NCD risk profile (PhilPEN)',
    description: 'Cardiometabolic risk responses, fasting glucose and cholesterol checks.',
    defaultEnabled: false,
  },
  {
    key: 'ClinicalAssessments',
    group: 'preventive',
    label: 'Clinical assessments',
    description: 'Preventive screenings and structured clinical assessment scores.',
    defaultEnabled: false,
  },
];

export const SHARING_SCOPE_GROUPS: readonly SharingScopeGroup[] = [
  {
    id: 'personal',
    title: 'Personal & identity',
    description: 'Demographics, PhilHealth/IDs, addresses and emergency contacts',
    scopes: ['Demographics', 'GovernmentIds', 'Addresses', 'EmergencyContacts'],
  },
  {
    id: 'safety',
    title: 'Allergies & medications',
    description: 'Critical drug safety alerts and active medications',
    scopes: ['Allergies', 'Medications'],
  },
  {
    id: 'history',
    title: 'Medical & family history',
    description: 'Chronic conditions, surgeries, family and lifestyle history',
    scopes: ['Conditions', 'SurgicalHistory', 'FamilyHistory', 'SocialHistory'],
  },
  {
    id: 'specialized',
    title: 'Specialized & sensitive profiles',
    description: 'Disabilities, travel, reproductive, mental health, dental & vision',
    scopes: ['Disabilities', 'TravelHistory', 'ReproductiveHealth', 'MentalHealth', 'DentalVision'],
  },
  {
    id: 'diagnostics',
    title: 'Vitals, labs & prescriptions',
    description: 'Immunizations, lab/imaging reports, prescriptions and vital signs',
    scopes: ['Immunizations', 'LabResults', 'ImagingResults', 'Prescriptions', 'Vitals'],
  },
  {
    id: 'preventive',
    title: 'Consultations & screenings',
    description: 'Prior visits, physical exams, PhilPEN NCD risk and assessments',
    scopes: ['Consultations', 'PhysicalExams', 'NcdQuestionnaire', 'ClinicalAssessments'],
  },
];

const SCOPE_BY_KEY: ReadonlyMap<SharingScope, SharingScopeInfo> = new Map(
  SHARING_SCOPES.map((scope) => [scope.key, scope]),
);

export function getScopeInfo(key: SharingScope): SharingScopeInfo | undefined {
  return SCOPE_BY_KEY.get(key);
}

export function defaultScopeSelection(): ScopeSelection {
  return Object.fromEntries(
    SHARING_SCOPES.map((scope) => [scope.key, scope.defaultEnabled]),
  ) as ScopeSelection;
}

export function setScopesEnabled(
  selection: ScopeSelection,
  scopes: readonly SharingScope[],
  enabled: boolean,
): ScopeSelection {
  const next = { ...selection };
  for (const scope of scopes) {
    next[scope] = enabled;
  }
  return next;
}

/** Selected scopes as the API array, in canonical order. */
export function toApiScopes(selection: ScopeSelection): SharingScope[] {
  return SHARING_SCOPE_KEYS.filter((key) => selection[key]);
}

export function isSharingScope(value: string): value is SharingScope {
  return (SHARING_SCOPE_KEYS as readonly string[]).includes(value);
}

/** Builds a selection from an API scope list; unknown names are ignored. */
export function fromApiScopes(scopes: readonly string[]): ScopeSelection {
  const selection = Object.fromEntries(SHARING_SCOPE_KEYS.map((key) => [key, false])) as ScopeSelection;
  for (const scope of scopes) {
    if (isSharingScope(scope)) selection[scope] = true;
  }
  return selection;
}

/** Parses a comma-separated `scopes` query parameter into canonical API scopes. */
export function parseShareScopesParam(raw: string): SharingScope[] {
  if (!raw.trim()) return [];
  return toApiScopes(
    fromApiScopes(
      raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  );
}

/** Serializes selected API scopes into a stable comma-separated query parameter. */
export function stringifyShareScopesParam(scopes: readonly string[] | string | undefined): string {
  if (scopes === undefined) return '';
  if (typeof scopes === 'string') return parseShareScopesParam(scopes).join(',');
  return toApiScopes(fromApiScopes(scopes)).join(',');
}

/**
 * Resolves initial toggle selection from optional navigation params (`scopes` array or
 * comma-separated query string). Falls back to `defaultScopeSelection()` only when no
 * `scopes` parameter was provided (e.g. direct navigation to `/share/code`).
 */
export function resolveScopeSelection(scopes?: readonly string[] | string): ScopeSelection {
  if (scopes === undefined) return defaultScopeSelection();
  if (typeof scopes === 'string') return fromApiScopes(parseShareScopesParam(scopes));
  return fromApiScopes(scopes);
}

export function scopeLabel(scope: string): string {
  return SHARING_SCOPES.find((info) => info.key === scope)?.label ?? scope;
}

export function countSelectedScopes(selection: ScopeSelection): number {
  return toApiScopes(selection).length;
}
