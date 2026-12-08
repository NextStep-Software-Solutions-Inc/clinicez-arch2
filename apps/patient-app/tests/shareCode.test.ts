import { describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getStateFromPath } from '@react-navigation/core';
import { linking } from '../navigation/linking';
import { SHARING_SCOPE_KEYS } from '../services/api/wireEnums';
import { resolveScopeSelection, toApiScopes } from '../services/sharing/scopes';
import {
  DEFAULT_SHARE_REDEMPTIONS,
  SHARE_REDEMPTION_OPTIONS,
  redemptionLabel,
} from '../services/sharing/redemptions';
import {
  codeSecondsLeft,
  formatCountdown,
  shareCodeFailureMessage,
  watchCodeExpiry,
} from '../services/sharing/shareCode';
import type { TimerApi } from '../services/sharing/qrRefresh';

interface Scheduled {
  id: number;
  at: number;
  callback: () => void;
}

function createFakeClock() {
  let time = 0;
  let nextId = 1;
  let queue: Scheduled[] = [];

  const timers: TimerApi = {
    setTimeout: (callback, delayMs) => {
      const id = nextId++;
      queue.push({ id, at: time + delayMs, callback });
      return id;
    },
    clearTimeout: (handle) => {
      queue = queue.filter((entry) => entry.id !== handle);
    },
  };

  return {
    timers,
    now: () => time,
    pending: () => queue.length,
    advance: (ms: number) => {
      const target = time + ms;
      for (;;) {
        const due = queue.filter((entry) => entry.at <= target).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        queue = queue.filter((entry) => entry.id !== due.id);
        time = due.at;
        due.callback();
      }
      time = target;
    },
  };
}

describe('formatCountdown', () => {
  test('formats mm:ss with zero padding', () => {
    expect(formatCountdown(600)).toBe('10:00');
    expect(formatCountdown(65)).toBe('01:05');
    expect(formatCountdown(9)).toBe('00:09');
    expect(formatCountdown(0)).toBe('00:00');
  });

  test('clamps negatives and drops fractions', () => {
    expect(formatCountdown(-5)).toBe('00:00');
    expect(formatCountdown(59.9)).toBe('00:59');
  });
});

describe('codeSecondsLeft', () => {
  test('rounds up while the code is still valid and never goes below zero', () => {
    expect(codeSecondsLeft(10_000, 0)).toBe(10);
    expect(codeSecondsLeft(10_000, 9_001)).toBe(1);
    expect(codeSecondsLeft(10_000, 10_000)).toBe(0);
    expect(codeSecondsLeft(10_000, 20_000)).toBe(0);
  });
});

describe('watchCodeExpiry', () => {
  test('ticks every second and expires exactly once', () => {
    const clock = createFakeClock();
    const ticks: number[] = [];
    let expired = 0;
    watchCodeExpiry({
      expiresAtMs: 3_000,
      onTick: (seconds) => ticks.push(seconds),
      onExpire: () => { expired += 1; },
      timers: clock.timers,
      now: clock.now,
    });

    expect(ticks).toEqual([3]);
    clock.advance(1_000);
    clock.advance(1_000);
    expect(expired).toBe(0);
    clock.advance(1_000);
    expect(ticks).toEqual([3, 2, 1, 0]);
    expect(expired).toBe(1);
    clock.advance(10_000);
    expect(expired).toBe(1);
    expect(clock.pending()).toBe(0);
  });

  test('expires immediately when the deadline has already passed', () => {
    const clock = createFakeClock();
    let expired = 0;
    watchCodeExpiry({
      expiresAtMs: -1,
      onTick: () => {},
      onExpire: () => { expired += 1; },
      timers: clock.timers,
      now: clock.now,
    });
    expect(expired).toBe(1);
    expect(clock.pending()).toBe(0);
  });

  test('stop cancels the pending tick and is idempotent', () => {
    const clock = createFakeClock();
    const ticks: number[] = [];
    let expired = 0;
    const stop = watchCodeExpiry({
      expiresAtMs: 5_000,
      onTick: (seconds) => ticks.push(seconds),
      onExpire: () => { expired += 1; },
      timers: clock.timers,
      now: clock.now,
    });

    clock.advance(1_000);
    stop();
    stop();
    clock.advance(10_000);
    expect(ticks).toEqual([5, 4]);
    expect(expired).toBe(0);
    expect(clock.pending()).toBe(0);
  });
});

describe('shareCodeFailureMessage', () => {
  test('maps offline, conflict and rate limit to guidance', () => {
    expect(shareCodeFailureMessage(0, 'x')).toContain('No connection');
    expect(shareCodeFailureMessage(409, 'x')).toContain('5 active codes');
    expect(shareCodeFailureMessage(429, 'x')).toContain('Too many requests');
  });

  test('passes other server messages through', () => {
    expect(shareCodeFailureMessage(500, 'Server exploded')).toBe('Server exploded');
  });
});

describe('redemptions', () => {
  test('offers 1, 2, 3, 5 and 10 scans with 1 as default', () => {
    expect([...SHARE_REDEMPTION_OPTIONS]).toEqual([1, 2, 3, 5, 10]);
    expect(DEFAULT_SHARE_REDEMPTIONS).toBe(1);
  });

  test('labels singular and plural', () => {
    expect(redemptionLabel(1)).toBe('1 scan');
    expect(redemptionLabel(5)).toBe('5 scans');
  });
});

describe('Issue #306 — ShareRecordsScreen to ShareCodeScreen scope preservation', () => {
  const APP_ROOT = path.resolve(import.meta.dir, '..');

  test('ShareRecordsScreen passes selected scopes to ShareCodeScreen and ShareCodeScreen hydrates from route params', () => {
    const shareRecordsSrc = fs.readFileSync(
      path.join(APP_ROOT, 'navigation/screens/sharing/ShareRecords.screen.tsx'),
      'utf8',
    );
    const shareCodeSrc = fs.readFileSync(
      path.join(APP_ROOT, 'navigation/screens/sharing/ShareCode.screen.tsx'),
      'utf8',
    );

    expect(shareRecordsSrc).toContain(
      "navigation.navigate('Main', { screen: 'ShareCodeScreen', params: { scopes } })",
    );
    expect(shareCodeSrc).toContain('resolveScopeSelection(routeScopes)');
    expect(shareCodeSrc).not.toContain('useState<ScopeSelection>(defaultScopeSelection)');
  });

  test('web linking round-trips all 24 selected scopes (including Immunizations & Consultations) through /share/code', () => {
    const allScopes = [...SHARING_SCOPE_KEYS];
    const url = linking.getPathFromState!(
      {
        routes: [
          {
            name: 'Main',
            state: {
              routes: [
                {
                  name: 'ShareCodeScreen',
                  params: { scopes: allScopes },
                },
              ],
            },
          },
        ],
      } as any,
      linking.config,
    );

    expect(url).toContain('/share/code');
    expect(url).toContain('Immunizations');
    expect(url).toContain('Consultations');

    const parsedState = getStateFromPath(url, linking.config as any);
    const mainRoute = parsedState?.routes?.[0] as any;
    const shareCodeRoute = mainRoute?.state?.routes?.[0];
    expect(shareCodeRoute?.name).toBe('ShareCodeScreen');
    expect(shareCodeRoute?.params?.scopes).toEqual(allScopes);
    expect(toApiScopes(resolveScopeSelection(shareCodeRoute?.params?.scopes))).toEqual(allScopes);
  });

  test('direct /share/code visit without query params falls back to the 8 default scopes', () => {
    const parsedState = getStateFromPath('/share/code', linking.config as any);
    const mainRoute = parsedState?.routes?.[0] as any;
    const shareCodeRoute = mainRoute?.state?.routes?.[0];
    expect(shareCodeRoute?.name).toBe('ShareCodeScreen');
    expect(shareCodeRoute?.params?.scopes).toBeUndefined();
    expect(toApiScopes(resolveScopeSelection(shareCodeRoute?.params?.scopes))).toEqual([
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

  test('web linking preserves explicit empty scope selection (?scopes=) instead of resetting to defaults', () => {
    const url = linking.getPathFromState!(
      {
        routes: [
          {
            name: 'Main',
            state: {
              routes: [
                {
                  name: 'ShareCodeScreen',
                  params: { scopes: [] },
                },
              ],
            },
          },
        ],
      } as any,
      linking.config,
    );

    const parsedState = getStateFromPath(url, linking.config as any);
    const mainRoute = parsedState?.routes?.[0] as any;
    const shareCodeRoute = mainRoute?.state?.routes?.[0];
    expect(shareCodeRoute?.name).toBe('ShareCodeScreen');
    expect(shareCodeRoute?.params?.scopes).toEqual([]);
    expect(toApiScopes(resolveScopeSelection(shareCodeRoute?.params?.scopes))).toEqual([]);
  });

  test('ShareCodeScreen uses inline ID copy icon without standalone Copy ID button and keeps active code visible on error', () => {
    const screenSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../navigation/screens/sharing/ShareCode.screen.tsx'),
      'utf8',
    );
    const hookSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../hooks/useShareCode.ts'),
      'utf8',
    );

    expect(screenSrc).not.toContain('label="Copy ID"');
    expect(screenSrc).not.toContain("'Copy ID'");
    expect(screenSrc).toContain('accessibilityLabel={copiedTarget === \'id\' ? \'Clinic EZ ID copied\' : \'Copy Clinic EZ ID\'}');
    expect(screenSrc).toContain("name={copiedTarget === 'id' ? 'check' : 'copy'}");
    expect(screenSrc).toContain('{errorBanner}');
    const generateStart = hookSrc.indexOf('const generate =');
    const tryIndex = hookSrc.indexOf('try {', generateStart);
    const beforeTry = hookSrc.slice(generateStart, tryIndex);
    expect(beforeTry).not.toContain('setCode(null)');
  });
});
