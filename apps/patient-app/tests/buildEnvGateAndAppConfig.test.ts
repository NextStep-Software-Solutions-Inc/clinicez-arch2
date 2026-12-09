import { afterEach, describe, expect, test } from 'bun:test';
import os from 'node:os';
import path from 'node:path';
import getAppConfig from '../app.config';
import {
  getApiBaseUrl,
  getBaseDomain,
  getClerkPublishableKey,
  getDefaultPrivacyPolicyUrl,
  getDefaultTermsUrl,
  getPortalBaseUrl,
  getSupportEmail,
  resolvePublicMediaUrl,
} from '../services/config/appConfig';

const APP_ROOT = path.resolve(import.meta.dir, '..');
const VALIDATE_SCRIPT = path.join(APP_ROOT, 'scripts/validate-build-env.mjs');

describe('Patient App Build Env Blocking & Config Helpers', () => {
  const savedEnv = { ...process.env };
  const originalWindow = (globalThis as Record<string, unknown>).window;

  afterEach(() => {
    process.env = { ...savedEnv };
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  test('blocks validate-build-env.mjs when apex, portal, API, or Clerk key is missing or placeholder', () => {
    const missingRes = Bun.spawnSync(['bun', VALIDATE_SCRIPT, '--no-dotenv'], {
      cwd: os.tmpdir(),
      env: { PATH: process.env.PATH ?? '' },
    });
    expect(missingRes.exitCode).toBe(1);
    const missingStderr = missingRes.stderr.toString();
    expect(missingStderr).toContain('EXPO_PUBLIC_BASE_DOMAIN');
    expect(missingStderr).toContain('EXPO_PUBLIC_PORTAL_URL');
    expect(missingStderr).toContain('EXPO_PUBLIC_API_URL');
    expect(missingStderr).toContain('EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY');

    const placeholderRes = Bun.spawnSync(['bun', VALIDATE_SCRIPT, '--no-dotenv'], {
      cwd: os.tmpdir(),
      env: {
        PATH: process.env.PATH ?? '',
        EXPO_PUBLIC_BASE_DOMAIN: 'example.com',
        EXPO_PUBLIC_PORTAL_URL: 'https://portal.yourdomain.com',
        EXPO_PUBLIC_API_URL: 'https://patient-api.yourdomain.com/api/v1',
        EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_placeholder_key',
      },
    });
    expect(placeholderRes.exitCode).toBe(1);
  });

  test('passes validate-build-env.mjs when all required variables are non-placeholder', () => {
    const res = Bun.spawnSync(['bun', VALIDATE_SCRIPT, '--no-dotenv'], {
      cwd: os.tmpdir(),
      env: {
        PATH: process.env.PATH ?? '',
        EXPO_PUBLIC_BASE_DOMAIN: 'dev.myclinic.test',
        EXPO_PUBLIC_PORTAL_URL: 'https://portal.dev.myclinic.test',
        EXPO_PUBLIC_API_URL: 'https://patient-api.dev.myclinic.test/api/v1',
        EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_Y2xpbmljZXotZGV2LXRlc3Qua2V5',
      },
    });
    expect(res.exitCode).toBe(0);
  });

  test('blocks EAS/validated app.config.ts evaluation when required env vars are missing', () => {
    delete process.env.EXPO_PUBLIC_BASE_DOMAIN;
    delete process.env.EXPO_PUBLIC_PORTAL_URL;
    delete process.env.EXPO_PUBLIC_API_URL;
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
    process.env.VALIDATE_BUILD_ENV = '1';

    expect(() =>
      getAppConfig({ projectRoot: APP_ROOT, config: {} as any } as any),
    ).toThrow(/Patient App build\/deployment blocked/);
  });

  test('appConfig returns empty strings instead of hardcoded fallbacks when unconfigured and derives links when configured', () => {
    delete (globalThis as Record<string, unknown>).window;
    delete process.env.EXPO_PUBLIC_BASE_DOMAIN;
    delete process.env.EXPO_PUBLIC_PORTAL_URL;
    delete process.env.EXPO_PUBLIC_API_URL;
    delete process.env.EXPO_PUBLIC_SUPPORT_EMAIL;
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_placeholder_key';

    expect(getBaseDomain()).toBe('');
    expect(getPortalBaseUrl()).toBe('');
    expect(getApiBaseUrl()).toBe('');
    expect(getDefaultPrivacyPolicyUrl()).toBe('');
    expect(getDefaultTermsUrl()).toBe('');
    expect(getSupportEmail()).toBe('');
    expect(getClerkPublishableKey()).toBe('');

    process.env.EXPO_PUBLIC_BASE_DOMAIN = 'myclinic.test';
    process.env.EXPO_PUBLIC_PORTAL_URL = 'https://portal.myclinic.test/';
    process.env.EXPO_PUBLIC_API_URL = 'https://api.myclinic.test/api/v1/';
    process.env.EXPO_PUBLIC_SUPPORT_EMAIL = 'help@myclinic.test';
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_live_123456';

    expect(getBaseDomain()).toBe('myclinic.test');
    expect(getPortalBaseUrl()).toBe('https://portal.myclinic.test');
    expect(getApiBaseUrl()).toBe('https://api.myclinic.test/api/v1');
    expect(getDefaultPrivacyPolicyUrl()).toBe('https://portal.myclinic.test/privacy');
    expect(getDefaultTermsUrl()).toBe('https://portal.myclinic.test/terms');
    expect(getSupportEmail()).toBe('help@myclinic.test');
    expect(getClerkPublishableKey()).toBe('pk_live_123456');
  });

  test('resolvePublicMediaUrl prefixes relative /api/v1 paths with API origin without duplicating prefix', () => {
    delete process.env.EXPO_PUBLIC_API_URL;
    expect(resolvePublicMediaUrl(null)).toBeNull();
    expect(resolvePublicMediaUrl('  ')).toBeNull();
    expect(resolvePublicMediaUrl('https://cdn.example/logo.png')).toBe('https://cdn.example/logo.png');
    expect(resolvePublicMediaUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(resolvePublicMediaUrl('/api/v1/clinics/abc/logo?v=123')).toBe('/api/v1/clinics/abc/logo?v=123');

    process.env.EXPO_PUBLIC_API_URL = 'https://api.myclinic.test/api/v1';
    expect(resolvePublicMediaUrl('/api/v1/clinics/abc/logo?v=123')).toBe(
      'https://api.myclinic.test/api/v1/clinics/abc/logo?v=123',
    );
    expect(resolvePublicMediaUrl('/api/v1/providers/xyz/avatar?v=456')).toBe(
      'https://api.myclinic.test/api/v1/providers/xyz/avatar?v=456',
    );
  });
});
