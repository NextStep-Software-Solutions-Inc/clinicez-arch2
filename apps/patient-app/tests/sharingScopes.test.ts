import { describe, expect, test } from 'bun:test';
import { SHARING_SCOPE_KEYS } from '../services/api/wireEnums';
import {
  SHARING_SCOPES,
  countSelectedScopes,
  defaultScopeSelection,
  fromApiScopes,
  isSharingScope,
  parseShareScopesParam,
  resolveScopeSelection,
  scopeLabel,
  stringifyShareScopesParam,
  toApiScopes,
} from '../services/sharing/scopes';
import { formatAccessActor } from '../services/sharing/presentation';

describe('sharing scopes', () => {
  test('exposes all 24 PascalCase API scopes', () => {
    expect([...SHARING_SCOPE_KEYS]).toEqual([
      'Demographics',
      'GovernmentIds',
      'Addresses',
      'EmergencyContacts',
      'Allergies',
      'Medications',
      'Conditions',
      'SurgicalHistory',
      'FamilyHistory',
      'SocialHistory',
      'Disabilities',
      'TravelHistory',
      'ReproductiveHealth',
      'MentalHealth',
      'DentalVision',
      'Immunizations',
      'LabResults',
      'ImagingResults',
      'Prescriptions',
      'Vitals',
      'Consultations',
      'PhysicalExams',
      'NcdQuestionnaire',
      'ClinicalAssessments',
    ]);
    expect(SHARING_SCOPES.map((scope) => scope.key)).toEqual([...SHARING_SCOPE_KEYS]);
  });

  test('every scope has a label and an explanation', () => {
    for (const scope of SHARING_SCOPES) {
      expect(scope.label.length).toBeGreaterThan(0);
      expect(scope.description.length).toBeGreaterThan(0);
    }
  });

  test('defaults enable the core identity and safety scopes only', () => {
    expect(toApiScopes(defaultScopeSelection())).toEqual([
      'Demographics',
      'GovernmentIds',
      'Addresses',
      'EmergencyContacts',
      'Allergies',
      'Medications',
      'Conditions',
      'SurgicalHistory',
    ]);
  });

  test('toApiScopes returns selected scopes in canonical order', () => {
    const selection = fromApiScopes(['Vitals', 'LabResults']);
    expect(toApiScopes(selection)).toEqual(['LabResults', 'Vitals']);
    expect(countSelectedScopes(selection)).toBe(2);
  });

  test('fromApiScopes ignores unknown names and round-trips known ones', () => {
    const selection = fromApiScopes(['Allergies', 'billing', 'allergies']);
    expect(toApiScopes(selection)).toEqual(['Allergies']);
    expect(toApiScopes(fromApiScopes([...SHARING_SCOPE_KEYS]))).toEqual([...SHARING_SCOPE_KEYS]);
  });

  test('empty selection maps to an empty API list', () => {
    expect(toApiScopes(fromApiScopes([]))).toEqual([]);
  });

  test('isSharingScope and scopeLabel handle unknown values', () => {
    expect(isSharingScope('Vitals')).toBe(true);
    expect(isSharingScope('billing')).toBe(false);
    expect(scopeLabel('billing')).toBe('billing');
    expect(scopeLabel('LabResults')).toBe('Lab results');
  });

  test('formatAccessActor humanizes internal facility/patient/system identifiers', () => {
    expect(formatAccessActor('facility:bbbbbbbb-0001-4000-8000-000000000001/44444444-0001-4000-8000-000000000004')).toBe('Clinic staff');
    expect(formatAccessActor('patient:f235dfae-cddd-419c-8988-c19f0f08a737')).toBe('You');
    expect(formatAccessActor('system')).toBe('System');
    expect(formatAccessActor('')).toBe('Clinic staff');
    expect(formatAccessActor('Dr. Santos')).toBe('Dr. Santos');
  });

  test('resolveScopeSelection falls back to default core scopes only when route scopes are omitted', () => {
    expect(toApiScopes(resolveScopeSelection(undefined))).toEqual([
      'Demographics',
      'GovernmentIds',
      'Addresses',
      'EmergencyContacts',
      'Allergies',
      'Medications',
      'Conditions',
      'SurgicalHistory',
    ]);
  });

  test('resolveScopeSelection preserves all 24 scopes and explicit empty selection', () => {
    const allScopes = resolveScopeSelection([...SHARING_SCOPE_KEYS]);
    expect(countSelectedScopes(allScopes)).toBe(24);
    expect(allScopes.Immunizations).toBe(true);
    expect(allScopes.Consultations).toBe(true);
    expect(toApiScopes(allScopes)).toEqual([...SHARING_SCOPE_KEYS]);

    const emptyExplicit = resolveScopeSelection([]);
    expect(countSelectedScopes(emptyExplicit)).toBe(0);
    expect(toApiScopes(emptyExplicit)).toEqual([]);

    const fromQueryString = resolveScopeSelection('Vitals,Immunizations,Demographics,unknown');
    expect(toApiScopes(fromQueryString)).toEqual(['Demographics', 'Immunizations', 'Vitals']);
  });

  test('parseShareScopesParam and stringifyShareScopesParam normalize canonical order and filter junk', () => {
    expect(parseShareScopesParam('Vitals, Immunizations, invalid, Allergies')).toEqual([
      'Allergies',
      'Immunizations',
      'Vitals',
    ]);
    expect(parseShareScopesParam('')).toEqual([]);
    expect(parseShareScopesParam('   ')).toEqual([]);

    expect(stringifyShareScopesParam(['Vitals', 'Immunizations', 'Demographics'])).toBe(
      'Demographics,Immunizations,Vitals',
    );
    expect(stringifyShareScopesParam([...SHARING_SCOPE_KEYS])).toBe(SHARING_SCOPE_KEYS.join(','));
    expect(stringifyShareScopesParam([])).toBe('');
    expect(stringifyShareScopesParam(undefined)).toBe('');
  });
});
