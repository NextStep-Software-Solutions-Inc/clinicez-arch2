import { describe, expect, test } from 'bun:test';
import {
  isPlaceholderHost,
  validateApexDomainValue,
  validateHttpUrlValue,
  validateSubdomainLabelValue,
  validateSubdomainListValue,
  validateClinicAppBuildEnv,
  validatePatientAppBuildEnv,
} from './buildEnvValidation';

const VALID_CLINIC_ENV = {
  EXPO_PUBLIC_BASE_DOMAIN: 'dev.clinicez.test',
  EXPO_PUBLIC_PORTAL_URL: 'https://portal.dev.clinicez.test',
  EXPO_PUBLIC_SERVICE_SUBDOMAIN: 'clinic',
  EXPO_PUBLIC_SERVICE_SUBDOMAINS: 'clinic,lab,pharmacy,org',
  EXPO_PUBLIC_CLINIC_API_URL: 'https://clinic-api.dev.clinicez.test/api/v1',
  EXPO_PUBLIC_COMMS_API_URL: 'https://comms-api.dev.clinicez.test',
};

const VALID_PATIENT_ENV = {
  EXPO_PUBLIC_BASE_DOMAIN: 'dev.clinicez.test',
  EXPO_PUBLIC_PORTAL_URL: 'https://portal.dev.clinicez.test',
  EXPO_PUBLIC_API_URL: 'https://patient-api.dev.clinicez.test/api/v1',
  EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_Y2xpbmljZXotZGV2LXRlc3Qua2V5',
};

describe('buildEnvValidation', () => {
  test('isPlaceholderHost detects empty and placeholder hosts while allowing real hosts', () => {
    expect(isPlaceholderHost('')).toBe(true);
    expect(isPlaceholderHost('example.com')).toBe(true);
    expect(isPlaceholderHost('portal.example.com')).toBe(true);
    expect(isPlaceholderHost('patient.yourdomain.com')).toBe(true);
    expect(isPlaceholderHost('clinicez.invalid')).toBe(true);
    expect(isPlaceholderHost('placeholder.invalid')).toBe(true);

    expect(isPlaceholderHost('app.myclinic.ph')).toBe(false);
    expect(isPlaceholderHost('dev.clinicez.test')).toBe(false);
    expect(isPlaceholderHost('localhost')).toBe(false);
  });

  test('validateApexDomainValue rejects missing, protocol-prefixed, port-suffixed, and placeholder domains', () => {
    expect(() => validateApexDomainValue('', 'EXPO_PUBLIC_BASE_DOMAIN')).toThrow(/required/);
    expect(() => validateApexDomainValue('https://myclinic.ph', 'EXPO_PUBLIC_BASE_DOMAIN')).toThrow(/bare domain/);
    expect(() => validateApexDomainValue('myclinic.ph:8080', 'EXPO_PUBLIC_BASE_DOMAIN')).toThrow(/bare domain/);
    expect(() => validateApexDomainValue('example.com', 'EXPO_PUBLIC_BASE_DOMAIN')).toThrow(/placeholder/);
    expect(validateApexDomainValue('.MyClinic.PH.', 'EXPO_PUBLIC_BASE_DOMAIN')).toBe('myclinic.ph');
  });

  test('validateHttpUrlValue rejects missing, non-http, and placeholder URLs', () => {
    expect(() => validateHttpUrlValue('', 'EXPO_PUBLIC_PORTAL_URL')).toThrow(/required/);
    expect(() => validateHttpUrlValue('ftp://portal.myclinic.ph', 'EXPO_PUBLIC_PORTAL_URL')).toThrow(/http:\/\/ or https:\/\//);
    expect(() => validateHttpUrlValue('https://portal.example.com', 'EXPO_PUBLIC_PORTAL_URL')).toThrow(/placeholder/);
    expect(validateHttpUrlValue('/', 'EXPO_PUBLIC_CLINIC_API_URL', { allowSameOriginRoot: true })).toBe('/');
    expect(() => validateHttpUrlValue('/', 'EXPO_PUBLIC_CLINIC_API_URL')).toThrow(/valid http\(s\) URL/);
    expect(validateHttpUrlValue('https://portal.myclinic.ph/', 'EXPO_PUBLIC_PORTAL_URL')).toBe('https://portal.myclinic.ph');
  });

  test('validateSubdomainLabelValue and validateSubdomainListValue enforce valid DNS labels and membership', () => {
    expect(() => validateSubdomainLabelValue('', 'EXPO_PUBLIC_SERVICE_SUBDOMAIN')).toThrow(/required/);
    expect(() => validateSubdomainLabelValue('-bad-', 'EXPO_PUBLIC_SERVICE_SUBDOMAIN')).toThrow(/valid DNS/);
    expect(validateSubdomainLabelValue('Clinic', 'EXPO_PUBLIC_SERVICE_SUBDOMAIN')).toBe('clinic');

    expect(() => validateSubdomainListValue('', 'EXPO_PUBLIC_SERVICE_SUBDOMAINS')).toThrow(/required/);
    expect(() => validateSubdomainListValue('lab,pharmacy', 'EXPO_PUBLIC_SERVICE_SUBDOMAINS', 'clinic')).toThrow(/must include "clinic"/);
    expect(validateSubdomainListValue('clinic, lab, CLINIC', 'EXPO_PUBLIC_SERVICE_SUBDOMAINS', 'clinic')).toEqual(['clinic', 'lab']);
  });

  test('validateClinicAppBuildEnv blocks when apex/subdomain/API vars are missing unless container mode is active', () => {
    expect(() => validateClinicAppBuildEnv(VALID_CLINIC_ENV)).not.toThrow();

    expect(() =>
      validateClinicAppBuildEnv({ ...VALID_CLINIC_ENV, EXPO_PUBLIC_BASE_DOMAIN: '' }),
    ).toThrow(/EXPO_PUBLIC_BASE_DOMAIN/);

    expect(() =>
      validateClinicAppBuildEnv({ ...VALID_CLINIC_ENV, EXPO_PUBLIC_SERVICE_SUBDOMAIN: '' }),
    ).toThrow(/EXPO_PUBLIC_SERVICE_SUBDOMAIN/);

    expect(() =>
      validateClinicAppBuildEnv({ ...VALID_CLINIC_ENV, EXPO_PUBLIC_CLINIC_API_URL: '' }),
    ).toThrow(/EXPO_PUBLIC_CLINIC_API_URL/);

    expect(() =>
      validateClinicAppBuildEnv({ ...VALID_CLINIC_ENV, EXPO_PUBLIC_COMMS_API_URL: '' }),
    ).toThrow(/EXPO_PUBLIC_COMMS_API_URL/);

    expect(() =>
      validateClinicAppBuildEnv({
        ...VALID_CLINIC_ENV,
        EXPO_PUBLIC_ENABLE_COMMS: 'false',
        EXPO_PUBLIC_COMMS_API_URL: '',
      }),
    ).not.toThrow();

    expect(() =>
      validateClinicAppBuildEnv({ CLINIC_RUNTIME_CONFIG_MODE: 'container' }),
    ).not.toThrow();
  });

  test('validatePatientAppBuildEnv blocks missing or placeholder apex, portal, API, and Clerk keys', () => {
    expect(() => validatePatientAppBuildEnv(VALID_PATIENT_ENV)).not.toThrow();

    expect(() =>
      validatePatientAppBuildEnv({ ...VALID_PATIENT_ENV, EXPO_PUBLIC_BASE_DOMAIN: '' }),
    ).toThrow(/EXPO_PUBLIC_BASE_DOMAIN/);

    expect(() =>
      validatePatientAppBuildEnv({ ...VALID_PATIENT_ENV, EXPO_PUBLIC_PORTAL_URL: 'https://example.com' }),
    ).toThrow(/EXPO_PUBLIC_PORTAL_URL/);

    expect(() =>
      validatePatientAppBuildEnv({ ...VALID_PATIENT_ENV, EXPO_PUBLIC_API_URL: '' }),
    ).toThrow(/EXPO_PUBLIC_API_URL/);

    expect(() =>
      validatePatientAppBuildEnv({ ...VALID_PATIENT_ENV, EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_placeholder_key' }),
    ).toThrow(/EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY/);

    expect(() =>
      validatePatientAppBuildEnv({ ...VALID_PATIENT_ENV, EXPO_PUBLIC_SUPPORT_EMAIL: 'not-an-email' }),
    ).toThrow(/EXPO_PUBLIC_SUPPORT_EMAIL/);
  });
});
