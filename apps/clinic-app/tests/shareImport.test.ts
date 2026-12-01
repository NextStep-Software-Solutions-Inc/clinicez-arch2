import { describe, expect, test, mock } from 'bun:test';
import React from 'react';

const createMockComponent = (name: string) => {
  const Comp = ({ children, placeholder }: any) =>
    React.createElement('div', { 'data-component': name }, placeholder, children);
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFillObject: {} },
  View: createMockComponent('View'),
  Text: createMockComponent('Text'),
  TextInput: createMockComponent('TextInput'),
  Pressable: createMockComponent('Pressable'),
  ScrollView: createMockComponent('ScrollView'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Modal: createMockComponent('Modal'),
  Image: createMockComponent('Image'),
  KeyboardAvoidingView: createMockComponent('KeyboardAvoidingView'),
  Switch: createMockComponent('Switch'),
  FlatList: createMockComponent('FlatList'),
  SectionList: createMockComponent('SectionList'),
  TouchableOpacity: createMockComponent('TouchableOpacity'),
  TouchableHighlight: createMockComponent('TouchableHighlight'),
  RefreshControl: createMockComponent('RefreshControl'),
  Alert: { alert: () => {} },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  Touchable: { Mixin: {} },
  Dimensions: { get: () => ({ width: 1280, height: 800 }), addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) { this.val = val; }
      interpolate() { return this; }
    },
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
}));
const {
  buildRedeemRequest,
  decidePoll,
  DEFAULT_SHARE_PURPOSE,
  describeShareStatus,
  findAmbiguousShareCodeChars,
  formatAmbiguousShareCodeWarning,
  formatClinicEzIdInput,
  formatShareCodeInput,
  isAutoVerifyShareCode,
  isAutoVerifyShareToken,
  isRedeemReady,
  isTerminalShareStatus,
  isValidSignedShareToken,
  normalizeClinicEzId,
  normalizeShareCode,
  normalizeShareToken,
  parseSmartShareInput,
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
  scopeLabels,
  SHARE_CODE_ALPHABET,
  SHARE_PURPOSE_PRESETS,
} = await import('../services/shareImport');
const { formatDateTime, isPast } = await import('../utils/formatDateTime');

describe('normalizeShareToken', () => {
  test('returns a bare token unchanged', () => {
    expect(normalizeShareToken('abcDEF123_-xyz')).toBe('abcDEF123_-xyz');
  });

  test('strips the whitespace and newline a keyboard-wedge scanner appends', () => {
    expect(normalizeShareToken('  abcDEF123xyz\r\n')).toBe('abcDEF123xyz');
    expect(normalizeShareToken('abcDEF123xyz\t')).toBe('abcDEF123xyz');
  });

  test('extracts the token from a URL query or last path segment', () => {
    expect(normalizeShareToken('https://app.clinicez.ph/share?token=tok_12345678&x=1')).toBe('tok_12345678');
    expect(normalizeShareToken('https://app.clinicez.ph/s?shareToken=tok_12345678')).toBe('tok_12345678');
    expect(normalizeShareToken('https://app.clinicez.ph/share/tok_12345678/')).toBe('tok_12345678');
    expect(normalizeShareToken('clinicez://share/tok_12345678')).toBe('tok_12345678');
  });

  test('extracts the token from a JSON payload', () => {
    expect(normalizeShareToken('{"shareToken":"tok_12345678","v":1}')).toBe('tok_12345678');
    expect(normalizeShareToken('{"token":"tok_12345678"}')).toBe('tok_12345678');
  });

  test('rejects empty, too short, too long or whitespace-containing input', () => {
    expect(normalizeShareToken('')).toBeNull();
    expect(normalizeShareToken('   ')).toBeNull();
    expect(normalizeShareToken(null)).toBeNull();
    expect(normalizeShareToken(undefined)).toBeNull();
    expect(normalizeShareToken('short')).toBeNull();
    expect(normalizeShareToken('two words here 12345')).toBeNull();
    expect(normalizeShareToken('x'.repeat(2000))).toBeNull();
    expect(normalizeShareToken('{"nothing":"here"}')).toBeNull();
  });

  test('rejects 8-character codes and ClinicEZ IDs without dots from masquerading as tokens', () => {
    expect(normalizeShareToken('ABCD-EFGH')).toBeNull();
    expect(normalizeShareToken('ABCDEFGH')).toBeNull();
    expect(normalizeShareToken('ce-1234-5678')).toBeNull();
    expect(normalizeShareToken('CE-ABCD-1234')).toBeNull();
  });
});

describe('normalizeClinicEzId', () => {
  test('canonicalizes standard ClinicEZ IDs', () => {
    expect(normalizeClinicEzId('CE-ABCD-1234')).toBe('CE-ABCD-1234');
    expect(normalizeClinicEzId('ce-abcd-1234')).toBe('CE-ABCD-1234');
    expect(normalizeClinicEzId('ce abcd 1234')).toBe('CE-ABCD-1234');
    expect(normalizeClinicEzId('ceabcd1234')).toBe('CE-ABCD-1234');
  });

  test('canonicalizes IDs without CE prefix if 8 characters', () => {
    expect(normalizeClinicEzId('ABCD-1234')).toBe('CE-ABCD-1234');
    expect(normalizeClinicEzId('abcd1234')).toBe('CE-ABCD-1234');
  });

  test('rejects invalid or incomplete ClinicEZ IDs', () => {
    expect(normalizeClinicEzId(null)).toBeNull();
    expect(normalizeClinicEzId(undefined)).toBeNull();
    expect(normalizeClinicEzId('')).toBeNull();
    expect(normalizeClinicEzId('CE-123')).toBeNull();
    expect(normalizeClinicEzId('CE-TOO-LONG-123456')).toBeNull();
  });
});

describe('normalizeShareCode', () => {
  test('canonicalizes 8-character share codes', () => {
    expect(normalizeShareCode('ABCD-EFGH')).toBe('ABCD-EFGH');
    expect(normalizeShareCode('abcd-efgh')).toBe('ABCD-EFGH');
    expect(normalizeShareCode('abcdefgh')).toBe('ABCD-EFGH');
    expect(normalizeShareCode('abcd efgh')).toBe('ABCD-EFGH');
  });

  test('rejects invalid share codes', () => {
    expect(normalizeShareCode(null)).toBeNull();
    expect(normalizeShareCode(undefined)).toBeNull();
    expect(normalizeShareCode('')).toBeNull();
    expect(normalizeShareCode('ABC')).toBeNull();
    expect(normalizeShareCode('ABCDEFGHIJKL')).toBeNull();
  });
});

describe('parseSmartShareInput', () => {
  test('parses labeled patient-app copy string', () => {
    const parsed = parseSmartShareInput('Clinic EZ ID: CE-ABCD-1234 | Code: WXYZ-5678');
    expect(parsed).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
    const parsedLegacy = parseSmartShareInput('ClinicEZ ID: CE-ABCD-1234 | Code: WXYZ-5678');
    expect(parsedLegacy).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
  });

  test('parses multi-line or comma-separated pairs', () => {
    expect(parseSmartShareInput('CE-ABCD-1234, WXYZ-5678')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
    expect(parseSmartShareInput('CE-ABCD-1234\nWXYZ-5678')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
    expect(parseSmartShareInput('WXYZ-5678 CE-ABCD-1234')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
  });

  test('parses single ID or single Code', () => {
    expect(parseSmartShareInput('CE-ABCD-1234')).toEqual({ clinicEzId: 'CE-ABCD-1234' });
    expect(parseSmartShareInput('WXYZ-5678')).toEqual({ code: 'WXYZ-5678' });
    expect(parseSmartShareInput('CE42-7890')).toEqual({ code: 'CE42-7890' });
  });

  test('parses slash, dash, semicolon, colon, or sentence-embedded pairs', () => {
    expect(parseSmartShareInput('CE-ABCD-1234 / WXYZ-5678')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
    expect(parseSmartShareInput('CE-ABCD-1234 - WXYZ-5678')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
    expect(parseSmartShareInput('CE-ABCD-1234;WXYZ-5678')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
    expect(parseSmartShareInput('CE-ABCD-1234:WXYZ-5678')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
    expect(parseSmartShareInput('Patient Maria Santos: CE-ABCD-1234, code WXYZ-5678')).toEqual({
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
    });
  });

  test('ignores English words ending in id without falsely fabricating an ID', () => {
    expect(parseSmartShareInput('Valid: tomorrow. Code: WXYZ-5678')).toEqual({
      code: 'WXYZ-5678',
    });
  });

  test('parses token URLs or bare tokens', () => {
    expect(parseSmartShareInput('https://app.clinicez.ph/share?token=tok_12345678')).toEqual({
      token: 'tok_12345678',
    });
    expect(parseSmartShareInput('tok_12345678')).toEqual({
      token: 'tok_12345678',
    });
  });

  test('returns null for empty or invalid input', () => {
    expect(parseSmartShareInput(null)).toBeNull();
    expect(parseSmartShareInput('')).toBeNull();
    expect(parseSmartShareInput('???')).toBeNull();
  });
});

describe('buildRedeemRequest', () => {
  test('defaults the purpose and keeps the chief complaint only when queuing in token mode', () => {
    expect(buildRedeemRequest({ mode: 'token', token: 'tok_12345678', purpose: '  ', addToQueue: true, chiefComplaint: ' cough ' })).toEqual({
      ok: true,
      request: { shareToken: 'tok_12345678', purpose: DEFAULT_SHARE_PURPOSE, addToQueue: true, chiefComplaint: 'cough' },
    });
    expect(buildRedeemRequest({ mode: 'token', token: 'tok_12345678', purpose: 'Follow-up', addToQueue: false, chiefComplaint: 'cough' })).toEqual({
      ok: true,
      request: { shareToken: 'tok_12345678', purpose: 'Follow-up', addToQueue: false },
    });
  });

  test('omits a blank chief complaint', () => {
    const result = buildRedeemRequest({ token: 'tok_12345678', purpose: '', addToQueue: true, chiefComplaint: '  ' });
    expect(result.ok && 'chiefComplaint' in result.request).toBe(false);
  });

  test('fails with a message for an unusable token', () => {
    const result = buildRedeemRequest({ token: 'nope', purpose: '', addToQueue: true, chiefComplaint: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
  });

  test('gives diagnostic feedback when code is entered in token mode', () => {
    const result = buildRedeemRequest({ mode: 'token', token: 'ABCD-EFGH', purpose: '', addToQueue: false, chiefComplaint: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('looks like a one-time code');
  });

  test('builds request in code mode with valid clinicEzId and code', () => {
    const result = buildRedeemRequest({
      mode: 'code',
      clinicEzId: 'ce-abcd-1234',
      code: 'wxyz-5678',
      purpose: 'Consultation',
      addToQueue: true,
      chiefComplaint: 'fever',
    });
    expect(result).toEqual({
      ok: true,
      request: {
        clinicEzId: 'CE-ABCD-1234',
        code: 'WXYZ-5678',
        purpose: 'Consultation',
        addToQueue: true,
        chiefComplaint: 'fever',
      },
    });
  });

  test('validates errors in code mode', () => {
    expect(buildRedeemRequest({ mode: 'code', clinicEzId: '', code: '', purpose: '', addToQueue: false, chiefComplaint: '' })).toEqual({
      ok: false,
      error: "Enter the patient's Clinic EZ ID and one-time code.",
    });
    expect(buildRedeemRequest({ mode: 'code', clinicEzId: 'bad', code: 'WXYZ-5678', purpose: '', addToQueue: false, chiefComplaint: '' })).toEqual({
      ok: false,
      error: 'Enter a valid Clinic EZ ID (e.g. CE-ABCD-1234).',
    });
    expect(buildRedeemRequest({ mode: 'code', clinicEzId: 'CE-ABCD-1234', code: 'bad', purpose: '', addToQueue: false, chiefComplaint: '' })).toEqual({
      ok: false,
      error: 'Enter a valid 8-character one-time code (e.g. ABCD-EFGH).',
    });
  });
});

describe('polling decisions', () => {
  test('polls every ~2 seconds and gives up after ~60 seconds', () => {
    expect(POLL_INTERVAL_MS).toBe(2000);
    expect(POLL_TIMEOUT_MS).toBe(60_000);
  });

  test('terminal statuses stop polling immediately', () => {
    for (const status of ['Imported', 'Denied', 'Failed']) {
      expect(isTerminalShareStatus(status)).toBe(true);
      expect(decidePoll(status, 0)).toBe('stop');
      expect(decidePoll(status, POLL_TIMEOUT_MS + 1)).toBe('stop');
    }
  });

  test('pending continues until the timeout, then times out', () => {
    expect(isTerminalShareStatus('Pending')).toBe(false);
    expect(decidePoll('Pending', 0)).toBe('continue');
    expect(decidePoll('Pending', POLL_TIMEOUT_MS - 1)).toBe('continue');
    expect(decidePoll('Pending', POLL_TIMEOUT_MS)).toBe('timeout');
  });

  test('a failed poll request (no status) keeps trying until the timeout', () => {
    expect(decidePoll(null, 4000)).toBe('continue');
    expect(decidePoll(null, POLL_TIMEOUT_MS)).toBe('timeout');
  });
});

describe('scopeLabels', () => {
  test('humanizes scope flag names and de-duplicates', () => {
    expect(scopeLabels(['Demographics', 'LabResults', 'Vitals', 'LabResults'])).toEqual([
      'Demographics',
      'Lab results',
      'Vitals',
    ]);
  });

  test('splits comma-joined flag strings and tolerates empty input', () => {
    expect(scopeLabels(['Allergies, Medications'])).toEqual(['Allergies', 'Medications']);
    expect(scopeLabels([])).toEqual([]);
    expect(scopeLabels(null)).toEqual([]);
  });

  test('unknown scopes are humanized', () => {
    expect(scopeLabels(['DentalRecords'])).toEqual(['Dental records']);
  });
});

describe('describeShareStatus', () => {
  test('imported is a success', () => {
    expect(describeShareStatus({ status: 'Imported' })).toEqual({
      title: 'Patient imported',
      tone: 'success',
      detail: null,
    });
  });

  test('denied and failed surface the server reason, with fallbacks', () => {
    expect(describeShareStatus({ status: 'Denied', denialReason: ' Token expired ' })).toMatchObject({
      tone: 'danger',
      detail: 'Token expired',
    });
    expect(describeShareStatus({ status: 'Denied', denialReason: null }).detail).toBeTruthy();
    expect(describeShareStatus({ status: 'Failed', denialReason: 'Hub unavailable' }).detail).toBe('Hub unavailable');
    expect(describeShareStatus({ status: 'Failed' }).detail).toBeTruthy();
  });

  test('pending is informational', () => {
    expect(describeShareStatus({ status: 'Pending' }).tone).toBe('info');
  });
});

describe('date helpers', () => {
  test('formatDateTime returns a placeholder for missing or invalid input', () => {
    expect(formatDateTime(null)).toBe('--');
    expect(formatDateTime(undefined)).toBe('--');
    expect(formatDateTime('not a date')).toBe('--');
    expect(formatDateTime('2026-01-15T08:30:00Z')).not.toBe('--');
  });

  test('isPast compares against the supplied clock and ignores missing values', () => {
    const now = Date.parse('2026-06-01T00:00:00Z');
    expect(isPast('2026-05-31T23:59:59Z', now)).toBe(true);
    expect(isPast('2026-06-01T00:00:01Z', now)).toBe(false);
    expect(isPast(null, now)).toBe(false);
    expect(isPast('garbage', now)).toBe(false);
  });
});

describe('live input formatters & readiness validation', () => {
  test('formatClinicEzIdInput auto-formats toward CE-XXXX-XXXX cleanly', () => {
    expect(formatClinicEzIdInput('')).toBe('');
    expect(formatClinicEzIdInput('c')).toBe('C');
    expect(formatClinicEzIdInput('ce')).toBe('CE');
    expect(formatClinicEzIdInput('ce-')).toBe('CE-');
    expect(formatClinicEzIdInput('ceab')).toBe('CE-AB');
    expect(formatClinicEzIdInput('ceabcd1234')).toBe('CE-ABCD-1234');
    expect(formatClinicEzIdInput('ce-abcd-1234-extra')).toBe('CE-ABCD-1234');
    expect(formatClinicEzIdInput('abcd1234')).toBe('ABCD-1234');
  });

  test('formatShareCodeInput auto-formats toward XXXX-XXXX and caps at 8 chars', () => {
    expect(formatShareCodeInput('')).toBe('');
    expect(formatShareCodeInput('wxy')).toBe('WXY');
    expect(formatShareCodeInput('wxyz5')).toBe('WXYZ-5');
    expect(formatShareCodeInput('wxyz-5678')).toBe('WXYZ-5678');
    expect(formatShareCodeInput('wxyz5678999')).toBe('WXYZ-5678');
  });

  test('isRedeemReady blocks partial codes/IDs and enables only when input is valid', () => {
    expect(isRedeemReady({ mode: 'code', token: '', clinicEzId: 'CE-TEST-1234', code: 'BAD' })).toBe(false);
    expect(isRedeemReady({ mode: 'code', token: '', clinicEzId: 'CE-12', code: 'WXYZ-5678' })).toBe(false);
    expect(isRedeemReady({ mode: 'code', token: '', clinicEzId: 'CE-TEST-1234', code: 'WXYZ-5678' })).toBe(true);
    expect(isRedeemReady({ mode: 'token', token: 'bad', clinicEzId: '', code: '' })).toBe(false);
    expect(isRedeemReady({ mode: 'token', token: 'tok_12345678', clinicEzId: '', code: '' })).toBe(true);
    expect(SHARE_PURPOSE_PRESETS).toContain(DEFAULT_SHARE_PURPOSE);
  });

  test('isValidSignedShareToken & isAutoVerifyShareToken accept genuine tokens/links and reject arbitrary strings/URLs', () => {
    const payload = btoa(
      JSON.stringify({
        v: 1,
        jti: '0123456789abcdef0123456789abcdef',
        pid: '7cd23fec-ac5f-5671-a975-dba2ad54669f',
        sc: 3,
        pu: 'Consultation',
        exp: 1999999999,
        mr: 1,
      })
    )
      .replace(/=+$/, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    const signedToken = `${payload}.abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`;

    expect(isValidSignedShareToken(signedToken)).toBe(true);
    expect(isAutoVerifyShareToken(signedToken)).toBe(true);
    expect(isAutoVerifyShareToken(`https://app.clinicez.ph/share?token=${signedToken}`)).toBe(true);
    expect(isAutoVerifyShareToken(`https://app.clinicez.ph/share/${signedToken}`)).toBe(true);
    expect(isAutoVerifyShareToken(`clinicez://share/${signedToken}`)).toBe(true);
    expect(isAutoVerifyShareToken(`{"shareToken":"${signedToken}"}`)).toBe(true);
    expect(isAutoVerifyShareToken('https://app.clinicez.ph/share?token=tok_12345678')).toBe(true);

    // Rejects unrelated links, random text, partial strings, and malformed JSON/JWTs
    expect(isValidSignedShareToken('not-a-real-token')).toBe(false);
    expect(isValidSignedShareToken('abcDEF123_-xyz')).toBe(false);
    expect(isAutoVerifyShareToken('https://google.com/search?q=patient')).toBe(false);
    expect(isAutoVerifyShareToken('https://example.com/about')).toBe(false);
    expect(isAutoVerifyShareToken('random-password-12345')).toBe(false);
    expect(isAutoVerifyShareToken('CE-ABCD-1234')).toBe(false);
    expect(isAutoVerifyShareToken('WXYZ-5678')).toBe(false);
    expect(isAutoVerifyShareToken('{"hello":"world"}')).toBe(false);
  });

  test('SHARE_CODE_ALPHABET & ambiguous character guards match patient-api ShareCodeService.cs (excludes 0, O, 1, I, L)', () => {
    expect(SHARE_CODE_ALPHABET).toBe('ABCDEFGHJKMNPQRSTUVWXYZ23456789');
    expect(SHARE_CODE_ALPHABET.length).toBe(31);
    for (const excluded of ['0', 'O', '1', 'I', 'L']) {
      expect(SHARE_CODE_ALPHABET.includes(excluded)).toBe(false);
    }

    expect(findAmbiguousShareCodeChars('WXYZ-5678')).toEqual([]);
    expect(findAmbiguousShareCodeChars('WXY0-1IL0')).toEqual(['0', '1', 'I', 'L']);
    expect(formatAmbiguousShareCodeWarning('WXYZ-5678')).toBeNull();
    expect(formatAmbiguousShareCodeWarning('WXYO-5678')).toContain('O');

    expect(isAutoVerifyShareCode('WXYZ-5678')).toBe(true);
    expect(isAutoVerifyShareCode('WXY0-5678')).toBe(false);
    expect(isAutoVerifyShareCode('WXYO-5678')).toBe(false);
    expect(isAutoVerifyShareCode('WXY1-5678')).toBe(false);
    expect(isAutoVerifyShareCode('WXYI-5678')).toBe(false);
    expect(isAutoVerifyShareCode('WXYL-5678')).toBe(false);
    expect(isAutoVerifyShareCode('WXYZ')).toBe(false);

    // Explicit CE- prefixed partial Clinic EZ ID must NOT be misclassified as an 8-char share code
    expect(parseSmartShareInput('CE-ABCD-12')).toBeNull();
  });
});
