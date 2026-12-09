import { afterEach, describe, expect, it, mock } from 'bun:test';
import os from 'node:os';
import path from 'node:path';
import getAppConfig from '../app.config';

mock.module('react-native', () => ({
  Platform: {
    OS: 'web',
    select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default,
  },
}));

mock.module('../utils/deviceStorage', () => {
  const store = new Map<string, string>();
  return {
    getDeviceItem: (key: string) => store.get(key) ?? null,
    setDeviceItem: (key: string, val: string | null) => {
      if (val === null) store.delete(key);
      else store.set(key, val);
    },
  };
});

const {
  getClinicWebBaseUrl,
  getPortalBaseUrl,
  getServiceSubdomain,
  getSetting,
} = await import('../services/runtimeConfig');

const APP_ROOT = path.resolve(import.meta.dir, '..');
const VALIDATE_SCRIPT = path.join(APP_ROOT, 'scripts/validate-build-env.mjs');

describe('Clinic App Build Env Blocking & Runtime URL Config', () => {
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

  it('blocks validate-build-env.mjs when apex, subdomain, or API URLs are omitted', () => {
    const res = Bun.spawnSync(['bun', VALIDATE_SCRIPT, '--no-dotenv'], {
      cwd: os.tmpdir(),
      env: { PATH: process.env.PATH ?? '' },
    });
    expect(res.exitCode).toBe(1);
    const stderr = res.stderr.toString();
    expect(stderr).toContain('EXPO_PUBLIC_BASE_DOMAIN');
    expect(stderr).toContain('EXPO_PUBLIC_PORTAL_URL');
    expect(stderr).toContain('EXPO_PUBLIC_SERVICE_SUBDOMAIN');
    expect(stderr).toContain('EXPO_PUBLIC_CLINIC_API_URL');
  });

  it('passes validate-build-env.mjs when required apex, subdomain, portal, and API URLs are provided', () => {
    const res = Bun.spawnSync(['bun', VALIDATE_SCRIPT, '--no-dotenv'], {
      cwd: os.tmpdir(),
      env: {
        PATH: process.env.PATH ?? '',
        EXPO_PUBLIC_BASE_DOMAIN: 'dev.myclinic.test',
        EXPO_PUBLIC_PORTAL_URL: 'https://portal.dev.myclinic.test',
        EXPO_PUBLIC_SERVICE_SUBDOMAIN: 'clinic',
        EXPO_PUBLIC_SERVICE_SUBDOMAINS: 'clinic,lab,pharmacy,org',
        EXPO_PUBLIC_CLINIC_API_URL: 'https://clinic-api.dev.myclinic.test/api/v1',
        EXPO_PUBLIC_COMMS_API_URL: 'https://comms-api.dev.myclinic.test',
      },
    });
    expect(res.exitCode).toBe(0);
  });

  it('allows on-prem Docker container builds when CLINIC_RUNTIME_CONFIG_MODE=container', () => {
    const res = Bun.spawnSync(['bun', VALIDATE_SCRIPT, '--no-dotenv'], {
      cwd: os.tmpdir(),
      env: {
        PATH: process.env.PATH ?? '',
        CLINIC_RUNTIME_CONFIG_MODE: 'container',
      },
    });
    expect(res.exitCode).toBe(0);
  });

  it('blocks EAS/validated app.config.ts evaluation when required apex or subdomain env is missing', () => {
    delete process.env.EXPO_PUBLIC_BASE_DOMAIN;
    delete process.env.EXPO_PUBLIC_PORTAL_URL;
    delete process.env.EXPO_PUBLIC_SERVICE_SUBDOMAIN;
    delete process.env.EXPO_PUBLIC_CLINIC_API_URL;
    process.env.VALIDATE_BUILD_ENV = '1';

    expect(() =>
      getAppConfig({ projectRoot: APP_ROOT, config: {} as any } as any),
    ).toThrow(/Clinic App build\/deployment blocked/);
  });

  it('does not fall back to hardcoded domains or service subdomains when unconfigured', () => {
    delete (globalThis as Record<string, unknown>).window;
    delete process.env.EXPO_PUBLIC_BASE_DOMAIN;
    delete process.env.EXPO_PUBLIC_PORTAL_URL;
    delete process.env.EXPO_PUBLIC_SERVICE_SUBDOMAIN;
    delete process.env.EXPO_PUBLIC_CLINIC_API_URL;
    delete process.env.EXPO_PUBLIC_CLINIC_WEB_URL;

    expect(getServiceSubdomain()).toBe('');
    expect(getPortalBaseUrl()).toBe('');
    expect(getClinicWebBaseUrl()).toBe('');
    expect(getSetting('EXPO_PUBLIC_CLINIC_API_URL')).toBeUndefined();
  });
});
