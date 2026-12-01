import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { linking } from '../navigation/linking';
import {
  capturePendingDeepLinkFromWindow,
  clearPendingRedirectPath,
  consumePendingRedirectPath,
  extractMainDeepLinkPath,
  getPendingRedirectPath,
  isNavigationStateAtPath,
  normalizeIncomingPath,
  resolvePendingRedirectTarget,
  setPendingRedirectPath,
} from '../navigation/pendingRedirect';

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

class MemorySessionStorage {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

describe('Issue #331: /appointments Email Deep-Link & Post-Login Redirect', () => {
  const originalWindow = (globalThis as any).window;
  let sessionStorageMock: MemorySessionStorage;

  beforeEach(() => {
    sessionStorageMock = new MemorySessionStorage();
    (globalThis as any).window = {
      location: {
        origin: 'https://my.dev.clinicez.net',
        pathname: '/',
        search: '',
      },
      sessionStorage: sessionStorageMock,
    };
    clearPendingRedirectPath();
  });

  afterEach(() => {
    clearPendingRedirectPath();
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
  });

  test('1. extractMainDeepLinkPath accepts /appointments and authenticated Main routes across relative, same-origin, and native scheme URLs', () => {
    expect(extractMainDeepLinkPath('/appointments', linking.config)).toBe('/appointments');
    expect(extractMainDeepLinkPath('/appointments?tab=upcoming', linking.config)).toBe(
      '/appointments?tab=upcoming',
    );
    expect(extractMainDeepLinkPath('/appointments/apt-123', linking.config)).toBe(
      '/appointments/apt-123',
    );
    expect(
      extractMainDeepLinkPath(
        'https://my.dev.clinicez.net/appointments',
        linking.config,
        'https://my.dev.clinicez.net',
      ),
    ).toBe('/appointments');
    expect(extractMainDeepLinkPath('clinicez-patient://appointments', linking.config)).toBe(
      '/appointments',
    );
    expect(
      extractMainDeepLinkPath('clinicez-patient:///appointments/apt-123', linking.config),
    ).toBe('/appointments/apt-123');
  });

  test('2. extractMainDeepLinkPath rejects public/auth/boot routes, unknown paths, and open-redirect attempts', () => {
    const rejectedInputs = [
      '',
      '/',
      '/welcome',
      '/onboard',
      '/intro',
      '/login',
      '/register',
      '/verify',
      '/forgot-password',
      '/loading',
      '/setup-pin',
      '/not-a-real-route',
      '//evil.example/appointments',
      'https://evil.example/appointments',
      'javascript:alert(1)',
      '/appointments\\..\\evil',
      '/appointments\r\nSet-Cookie: a=b',
    ];

    for (const candidate of rejectedInputs) {
      expect(
        extractMainDeepLinkPath(candidate, linking.config, 'https://my.dev.clinicez.net'),
      ).toBeNull();
    }

    expect(normalizeIncomingPath('https://my.dev.clinicez.net/appointments')).toBeNull();
  });

  test('3. resolvePendingRedirectTarget resolves /appointments into Main -> BottomTabs -> AppointmentsScreen and matches current path checks', () => {
    const target = resolvePendingRedirectTarget('/appointments', linking.config);
    expect(target).not.toBeNull();
    expect(target!.state.routes[0]?.name).toBe('Main');
    expect(target!.action).toMatchObject({
      type: 'NAVIGATE',
      payload: {
        name: 'Main',
        params: {
          screen: 'BottomTabs',
          params: {
            screen: 'AppointmentsScreen',
            path: '/appointments',
          },
        },
      },
    });

    expect(
      isNavigationStateAtPath(
        target!.state,
        '/appointments',
        linking.config,
        linking.getPathFromState,
      ),
    ).toBe(true);

    const homeTarget = resolvePendingRedirectTarget('/home', linking.config);
    expect(homeTarget).not.toBeNull();
    expect(
      isNavigationStateAtPath(
        homeTarget!.state,
        '/appointments',
        linking.config,
        linking.getPathFromState,
      ),
    ).toBe(false);
  });

  test('4. sessionStorage preserves /appointments across unauthenticated login & OAuth redirects until consumed or cleared on logout', () => {
    // 1) User clicks email deep link while signed out
    (globalThis as any).window.location.pathname = '/appointments';
    expect(capturePendingDeepLinkFromWindow(linking.config)).toBe('/appointments');
    expect(getPendingRedirectPath()).toBe('/appointments');

    // 2) App redirects to /login or returns to / after Google SSO OAuth callback — must NOT wipe stored target
    (globalThis as any).window.location.pathname = '/login';
    expect(capturePendingDeepLinkFromWindow(linking.config)).toBeNull();
    expect(getPendingRedirectPath()).toBe('/appointments');

    (globalThis as any).window.location.pathname = '/';
    expect(capturePendingDeepLinkFromWindow(linking.config)).toBeNull();
    expect(getPendingRedirectPath()).toBe('/appointments');

    // 3) Once Main becomes ready, consumePendingRedirectPath returns /appointments once and clears it
    expect(consumePendingRedirectPath()).toBe('/appointments');
    expect(getPendingRedirectPath()).toBeNull();
    expect(consumePendingRedirectPath()).toBeNull();

    // 4) Explicit logout clears any pending redirect
    setPendingRedirectPath('/appointments');
    expect(getPendingRedirectPath()).toBe('/appointments');
    clearPendingRedirectPath();
    expect(getPendingRedirectPath()).toBeNull();
  });

  test('5. App.tsx and AuthContext.tsx wire boot deep-link capture, deferred initial Navigation mount, and logout cleanup', () => {
    const appSrc = readAppFile('App.tsx');
    expect(appSrc.includes('capturePendingDeepLinkFromWindow(linking.config)')).toBe(true);
    expect(appSrc.includes('hasCompletedInitialBoot')).toBe(true);
    expect(appSrc.includes('consumePendingRedirectPath()')).toBe(true);
    expect(appSrc.includes("navigationRef.navigate('Auth', { screen: 'Login' })")).toBe(true);

    const authSrc = readAppFile('contexts/AuthContext.tsx');
    expect(authSrc.includes('clearPendingRedirectPath()')).toBe(true);
  });
});
