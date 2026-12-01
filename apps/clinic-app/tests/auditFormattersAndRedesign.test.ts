/**
 * Comprehensive Unit Test Suite: Audit Formatters & Holistic Redesign
 *
 * Covers:
 *  1. All helpers in `utils/auditFormatters.ts`:
 *     - humanizeIdentifier
 *     - formatAuditAction
 *     - formatAuditTarget
 *     - sanitizeAuditSummary (DPA RA 10173 masking + UUID shortening)
 *     - formatClientIp
 *     - parseAuditUserAgent
 *     - parseAuditMetadata (double-encoded nested JSON, Before/After diffs, DPA & secret redactions, chips, depth guard)
 *     - getActorInitials
 *  2. AuditInspectionDrawer redesign contracts:
 *     - DPA RA 10173 masked Action Summary (never leaks unmasked patient name)
 *     - Humanized headline + monospace raw action code
 *     - SkeletonList loading state & ErrorState on detailError (no misleading "No hashes" fallback)
 *     - Structured metadata rendering (diffs, DPA/secret badges, chips, nested PhysicalExamFindingsJson) + mounted Raw JSON collapsible
 *     - Parsed device/browser badge, cleaned client IP, collapsible technical IDs
 *     - 1-click Copy controls + structured notify.success toast & clipboard writes
 *     - Prev/Next stepping controls, viewport-fixed desktop overlay + chart motion dataSet attributes
 *     - Escape key dismissal listener on Web desktop + cleanup on unmount
 *     - Mobile Modal with safe-area insets & graceful fallback outside SafeAreaProvider
 *  3. AuditExportModal redesign contracts:
 *     - Zero literal Markdown backticks around audit.log.exported
 *     - Active search filter rendered via both activeSearch and activeFilters.search
 *     - Stale exportError reset when modal reopens (visible: false -> true)
 *     - Format cards checkCircle indicator, ghost Cancel button, flexWrap row limits
 */

import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

// =============================================================================
// 1. Headless React Native & Safe-Area Mocks
// =============================================================================

let currentWindowWidth = 1280;
let currentWindowHeight = 800;
let mockSafeAreaInsets: { top: number; right: number; bottom: number; left: number } | Error = {
  top: 47,
  right: 0,
  bottom: 34,
  left: 0,
};

function flattenStyle(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  if (typeof style === 'function') {
    return flattenStyle(style({ pressed: false, hovered: false }));
  }
  return typeof style === 'object' ? style : {};
}

const createMockComponent = (name: string) => {
  const Comp = ({
    children,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    placeholder,
    testID,
    onPress,
    style,
    dataSet,
    ...rest
  }: any) => {
    const dataAttrs: Record<string, any> = {};
    if (dataSet && typeof dataSet === 'object') {
      for (const [k, v] of Object.entries(dataSet)) {
        const kebab = k.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
        dataAttrs[`data-${kebab}`] = String(v);
      }
    }
    const resolvedStyle = flattenStyle(style);
    return React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(accessibilityState?.expanded !== undefined
          ? { 'aria-expanded': String(accessibilityState.expanded) }
          : {}),
        ...(accessibilityState?.selected !== undefined
          ? { 'aria-selected': String(accessibilityState.selected) }
          : {}),
        ...(placeholder ? { 'data-placeholder': placeholder } : {}),
        ...(Object.keys(resolvedStyle).length > 0
          ? { 'data-style': JSON.stringify(resolvedStyle) }
          : {}),
        ...(onPress ? { onClick: onPress } : {}),
        ...dataAttrs,
      },
      placeholder,
      children
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  StyleSheet: { create: (s: any) => s, flatten: flattenStyle },
  View: createMockComponent('View'),
  Pressable: createMockComponent('Pressable'),
  ScrollView: createMockComponent('ScrollView'),
  TextInput: createMockComponent('TextInput'),
  Text: createMockComponent('Text'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Modal: createMockComponent('Modal'),
  KeyboardAvoidingView: createMockComponent('KeyboardAvoidingView'),
  FlatList: createMockComponent('FlatList'),
  SectionList: createMockComponent('SectionList'),
  Switch: createMockComponent('Switch'),
  TouchableOpacity: createMockComponent('TouchableOpacity'),
  TouchableHighlight: createMockComponent('TouchableHighlight'),
  Image: createMockComponent('Image'),
  RefreshControl: createMockComponent('RefreshControl'),
  Dimensions: {
    get: () => ({ width: currentWindowWidth, height: currentWindowHeight }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: currentWindowWidth, height: currentWindowHeight }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) {
        this.val = val;
      }
      interpolate() {
        return this;
      }
    },
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    parallel: () => ({ start: (cb?: any) => cb && cb() }),
    sequence: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
  Alert: { alert: () => {} },
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  processColor: (c: any) => c,
}));

mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => {
    if (mockSafeAreaInsets instanceof Error) {
      throw mockSafeAreaInsets;
    }
    return mockSafeAreaInsets;
  },
  SafeAreaProvider: ({ children }: any) => children,
}));

mock.module('react-native-svg', () => ({
  Svg: createMockComponent('svg'),
  Path: createMockComponent('path'),
  Circle: createMockComponent('circle'),
  Rect: createMockComponent('rect'),
  Line: createMockComponent('line'),
  default: createMockComponent('svg'),
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
  Polyline: 'Polyline',
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

mock.module('@expo-google-fonts/geist', () => ({
  useFonts: () => [true],
}));

mock.module('@expo-google-fonts/geist-mono', () => ({
  useFonts: () => [true],
}));

mock.module('../utils/useBreakpoint', () => ({
  useBreakpoint: () => ({
    width: currentWindowWidth,
    height: currentWindowHeight,
    isCompact: currentWindowWidth < 768,
    isWorkstation: currentWindowWidth >= 768,
    isDesktop: currentWindowWidth >= 1024,
    isWide: currentWindowWidth >= 1280,
  }),
}));

// Dynamic imports after module mocks
const {
  humanizeIdentifier,
  formatAuditAction,
  formatAuditTarget,
  sanitizeAuditSummary,
  formatClientIp,
  parseAuditUserAgent,
  parseAuditMetadata,
  getActorInitials,
} = await import('../utils/auditFormatters');

const { AuditInspectionDrawer, copyAuditText, resolveAuditDrawerWebPortal } = await import(
  '../components/audit/AuditInspectionDrawer'
);
const { AuditExportModal } = await import('../components/audit/AuditExportModal');
const { getFeedbackState, resetFeedbackState } = await import('../utils/feedback');
type ClinicAuditEntryDto = import('../services/clinicService').ClinicAuditEntryDto;
type ClinicAuditEntryDetailDto = import('../services/clinicService').ClinicAuditEntryDetailDto;

// =============================================================================
// 2. Stateful Headless Component Harness (runs useState, useEffect, useMemo, etc.)
// =============================================================================

function mountComponentWithEffects<P>(
  Component: React.FC<P>,
  initialProps: P
) {
  const stateSlots: any[] = [];
  const refSlots: Array<{ current: any }> = [];
  const memoSlots: Array<{ value: any; deps: any[] | undefined }> = [];
  const effectSlots: Array<{ fn: () => any; cleanup?: any; deps: any[] | undefined; hasChanged: boolean }> = [];
  let slotIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;
  let currentProps = initialProps;
  let lastTree: React.ReactElement | null = null;

  const depsChanged = (prev: any[] | undefined, next: any[] | undefined) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  };

  const dispatcher = {
    useState: (initial: any) => {
      const idx = slotIdx++;
      if (stateSlots.length <= idx) {
        stateSlots.push(typeof initial === 'function' ? initial() : initial);
      }
      const setState = (next: any) => {
        const value = typeof next === 'function' ? next(stateSlots[idx]) : next;
        if (!Object.is(stateSlots[idx], value)) {
          stateSlots[idx] = value;
          render();
        }
      };
      return [stateSlots[idx], setState];
    },
    useRef: (initial: any) => {
      const idx = refIdx++;
      if (refSlots.length <= idx) {
        refSlots.push({ current: initial });
      }
      return refSlots[idx];
    },
    useMemo: (factory: () => any, deps?: any[]) => {
      const idx = memoIdx++;
      const prev = memoSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        memoSlots[idx] = { value: factory(), deps };
      }
      return memoSlots[idx].value;
    },
    useCallback: (fn: any, deps?: any[]) => {
      const idx = memoIdx++;
      const prev = memoSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        memoSlots[idx] = { value: fn, deps };
      }
      return memoSlots[idx].value;
    },
    useEffect: (fn: () => any, deps?: any[]) => {
      const idx = effectIdx++;
      const prev = effectSlots[idx];
      const changed = !prev || depsChanged(prev.deps, deps);
      effectSlots[idx] = { fn, deps, hasChanged: changed, cleanup: prev?.cleanup };
    },
    useContext: (ctx: any) => ctx?._currentValue,
    useSyncExternalStore: (_sub: any, getSnap: () => any) => getSnap(),
    useId: () => 'test-id',
  };

  function render() {
    slotIdx = 0;
    refIdx = 0;
    memoIdx = 0;
    effectIdx = 0;

    const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevDispatcher = internals ? internals.H : null;
    if (internals) {
      internals.H = dispatcher;
    }
    try {
      lastTree = Component(currentProps) as React.ReactElement | null;
    } finally {
      if (internals) {
        internals.H = prevDispatcher;
      }
    }

    for (const eff of effectSlots) {
      if (eff.hasChanged) {
        eff.hasChanged = false;
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
        }
        eff.cleanup = eff.fn();
      }
    }
  }

  render();

  return {
    get tree() {
      return lastTree;
    },
    setProps(next: Partial<P>) {
      currentProps = { ...currentProps, ...next };
      render();
    },
    unmount() {
      for (const eff of effectSlots) {
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
          eff.cleanup = undefined;
        }
      }
    },
  };
}

function collectElements(
  node: any,
  predicate: (el: React.ReactElement<any>) => boolean,
  acc: React.ReactElement<any>[] = []
): React.ReactElement<any>[] {
  if (!node) return acc;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, acc);
    return acc;
  }
  if (React.isValidElement<any>(node)) {
    if (predicate(node)) {
      acc.push(node);
    }
    if (node.props?.children) {
      collectElements(node.props.children, predicate, acc);
    }
    if (node.props?.footer) {
      collectElements(node.props.footer, predicate, acc);
    }
  }
  return acc;
}

function extractTextContent(node: any): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractTextContent).join('');
  if (React.isValidElement<any>(node)) {
    return (
      extractTextContent(node.props?.children) +
      extractTextContent(node.props?.footer)
    );
  }
  return '';
}

// =============================================================================
// 3. Test Fixtures
// =============================================================================

const SAMPLE_ENTRY: ClinicAuditEntryDto = {
  id: 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789ab',
  tenantId: 'tenant-ustp-01',
  clinicId: 'clinic-cdo-main',
  timestamp: '2026-10-17T04:15:00Z',
  category: 'Clinical',
  severity: 'Routine',
  action: 'clinical.consultation.updated',
  actorStaffId: 'staff-dr-santos',
  actorName: 'Dr. Maria Santos',
  actorRole: 'Doctor',
  clientIpAddress: '::ffff:192.168.1.42',
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36',
  targetEntityType: 'ConsultationEncounter',
  targetEntityId: '98765432-1234-4321-abcd-9876543210ff',
  patientId: 'pat-sofia-01',
  patientNameMasked: 'D*** C***, S***',
  patientPinMasked: '12-****5678-9',
  outcome: 'Success',
  description:
    'Updated consultation draft (Target ID: 98765432-1234-4321-abcd-9876543210ff, Patient: Dela Cruz, Sofia A.)',
  metadataJson: JSON.stringify({
    consultationStatus: { before: 'Draft', after: 'Signed' },
    icd10Codes: ['I10', 'E11.9'],
    chiefComplaint: '[Clinical Text Redacted - DPA RA 10173]',
    signingToken: '[REDACTED_SECRET]',
    isTeleconsult: true,
    PhysicalExamFindingsJson: JSON.stringify({
      generalSurvey: 'Awake, alert, not in cardiorespiratory distress',
      heartRateBpm: 76,
    }),
  }),
  createdAt: '2026-10-17T04:15:00Z',
};

const SAMPLE_DETAIL: ClinicAuditEntryDetailDto = {
  ...SAMPLE_ENTRY,
  proseChecksums: {
    chiefComplaintHash:
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    soapSubjectiveHash:
      'a8f4e2d3198fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852112',
  },
};

// =============================================================================
// SUITE 1: utils/auditFormatters.ts (Complete Coverage)
// =============================================================================

describe('auditFormatters.ts: Comprehensive Helper Coverage', () => {
  describe('humanizeIdentifier', () => {
    test('converts camelCase, PascalCase, dots, underscores, and clinical acronyms accurately', () => {
      expect(humanizeIdentifier('consultationEncounter')).toBe('Consultation Encounter');
      expect(humanizeIdentifier('philhealth_pin')).toBe('PhilHealth PIN');
      expect(humanizeIdentifier('yakap.transmittal.id')).toBe('YAKAP Transmittal ID');
      expect(humanizeIdentifier('icd10Codes')).toBe('ICD-10 Codes');
      expect(humanizeIdentifier('eodSoaOrUtcIp')).toBe('EOD SOA OR UTC IP');
      expect(humanizeIdentifier('pwdAtcPanJson')).toBe('PWD ATC PAN JSON');
      expect(humanizeIdentifier('')).toBe('');
    });
  });

  describe('formatAuditAction', () => {
    test('maps known dotted action codes to plain-English titles, tones, and icons', () => {
      const signed = formatAuditAction('clinical.consultation.signed');
      expect(signed.title).toBe('Signed Consultation Note');
      expect(signed.code).toBe('clinical.consultation.signed');
      expect(signed.tone).toBe('success');
      expect(signed.icon).toBe('checkCircle');

      const failed = formatAuditAction('auth.login.failed');
      expect(failed.title).toBe('Failed Sign-In Attempt');
      expect(failed.tone).toBe('danger');
      expect(failed.icon).toBe('alertCircle');

      const voided = formatAuditAction('billing.invoice.voided');
      expect(voided.title).toBe('Voided Invoice');
      expect(voided.tone).toBe('warning');
      expect(voided.icon).toBe('alert');

      const exported = formatAuditAction('audit.log.exported');
      expect(exported.title).toBe('Exported Audit Log');
      expect(exported.tone).toBe('info');
      expect(exported.icon).toBe('download');

      const viewed = formatAuditAction('audit.log.viewed');
      expect(viewed.title).toBe('Viewed Audit Log');
      expect(viewed.tone).toBe('info');
      expect(viewed.icon).toBe('eye');
    });

    test('humanizes unknown multi-segment and single-segment actions gracefully', () => {
      const unknown3 = formatAuditAction('inventory.batch_stock.adjusted');
      expect(unknown3.title).toBe('Adjusted Batch Stock');
      expect(unknown3.code).toBe('inventory.batch_stock.adjusted');
      expect(unknown3.tone).toBe('neutral');
      expect(unknown3.icon).toBe('clipboard');

      const unknown2 = formatAuditAction('device.revoked');
      expect(unknown2.title).toBe('Revoked Device');
      expect(unknown2.tone).toBe('danger');

      const single = formatAuditAction('maintenance');
      expect(single.title).toBe('Maintenance');

      const empty = formatAuditAction(null);
      expect(empty).toEqual({
        title: 'System Event',
        code: '',
        tone: 'neutral',
        icon: 'clipboard',
      });
    });
  });

  describe('formatAuditTarget', () => {
    test('maps known C# entity types, shortens UUIDs and long IDs, and preserves fullId', () => {
      const uuid = '98765432-1234-4321-abcd-9876543210ff';
      const consultation = formatAuditTarget('ConsultationEncounter', uuid);
      expect(consultation).toEqual({
        label: 'Consultation',
        rawType: 'ConsultationEncounter',
        shortId: '98765432…',
        fullId: uuid,
      });

      const recording = formatAuditTarget(
        'TeleconsultRecordingSession',
        'REC-SESSION-LONG-IDENTIFIER-2026'
      );
      expect(recording.label).toBe('Teleconsult Recording');
      expect(recording.shortId).toBe('REC-SESSION-LONG…');
      expect(recording.fullId).toBe('REC-SESSION-LONG-IDENTIFIER-2026');

      const invoice = formatAuditTarget('Invoice', 'INV-2026-0042');
      expect(invoice.label).toBe('Invoice / SOA');
      expect(invoice.shortId).toBe('INV-2026-0042');

      const custom = formatAuditTarget('CustomLabPanel', null);
      expect(custom.label).toBe('Custom Lab Panel');
      expect(custom.shortId).toBeUndefined();
      expect(custom.fullId).toBeUndefined();

      const missing = formatAuditTarget('', '');
      expect(missing.label).toBe('Clinic Record');
    });
  });

  describe('sanitizeAuditSummary (DPA RA 10173 Masking)', () => {
    test('replaces unmasked patient names with masked identity and shortens inline UUIDs', () => {
      const raw =
        'Updated Consultation Draft (Target ID: 98765432-1234-4321-abcd-9876543210ff, Patient: Dela Cruz, Sofia A.)';
      const sanitized = sanitizeAuditSummary(raw, 'D*** C***, S***');

      expect(sanitized).toBe(
        'Updated Consultation Draft (Target ID: 98765432…, Patient: D*** C***, S***)'
      );
      expect(sanitized).not.toContain('Dela Cruz');
      expect(sanitized).not.toContain('Sofia');
    });

    test('handles semicolon-delimited and end-of-line patient segments', () => {
      expect(
        sanitizeAuditSummary('Viewed chart; Patient: Santos, Juan M.; Status: Active', 'J*** S***')
      ).toBe('Viewed chart; Patient: J*** S***; Status: Active');

      expect(
        sanitizeAuditSummary('Checked in Patient: Reyes, Maria', 'M*** R***')
      ).toBe('Checked in Patient: M*** R***');
    });

    test('returns original summary unchanged when patientNameMasked is absent and handles empty input', () => {
      expect(sanitizeAuditSummary('Voided duplicate invoice', null)).toBe(
        'Voided duplicate invoice'
      );
      expect(sanitizeAuditSummary('', 'J*** D***')).toBe('');
      expect(sanitizeAuditSummary(undefined, undefined)).toBe('');
    });
  });

  describe('formatClientIp', () => {
    test('strips leading IPv4-mapped IPv6 prefix ::ffff: while preserving other formats', () => {
      expect(formatClientIp('::ffff:192.168.1.42')).toBe('192.168.1.42');
      expect(formatClientIp('::FFFF:10.0.0.8')).toBe('10.0.0.8');
      expect(formatClientIp('203.177.12.45')).toBe('203.177.12.45');
      expect(formatClientIp('2001:0db8:85a3::7334')).toBe('2001:0db8:85a3::7334');
      expect(formatClientIp('2001:0db8::1, ::ffff:192.0.2.128')).toBe(
        '2001:0db8::1, ::ffff:192.0.2.128'
      );
      expect(formatClientIp('')).toBe('—');
      expect(formatClientIp(null)).toBe('—');
    });
  });

  describe('parseAuditUserAgent', () => {
    test('parses major desktop/mobile browsers, OS platforms, and native mobile app UAs', () => {
      expect(
        parseAuditUserAgent(
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/152.0.0.0 Safari/537.36'
        ).summary
      ).toBe('Chrome 152 · macOS');

      expect(
        parseAuditUserAgent(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0'
        ).summary
      ).toBe('Edge 124 · Windows');

      expect(
        parseAuditUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0')
          .summary
      ).toBe('Firefox 130 · Linux');

      expect(
        parseAuditUserAgent(
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
        ).summary
      ).toBe('Safari 17 · macOS');

      expect(parseAuditUserAgent('ClinicEZ/2.0 CFNetwork iPhone iOS 17').summary).toBe(
        'Clinic Mobile App · iOS'
      );

      expect(parseAuditUserAgent('Expo/2.31 ReactNative Android 14').summary).toBe(
        'Clinic Mobile App · Android'
      );

      expect(parseAuditUserAgent('').summary).toBe('System / Internal');
      expect(parseAuditUserAgent(null).raw).toBe('');
    });
  });

  describe('parseAuditMetadata', () => {
    test('parses double-encoded nested JSON (PhysicalExamFindingsJson), diffs, DPA/Secret redactions, chips, booleans, and numbers', () => {
      const payload = {
        statusChange: { before: 'Draft', after: 'Signed' },
        roleChange: { old: 'Nurse', new: 'HeadNurse' },
        roomMove: { from: 'Room 1', to: 'Room 2' },
        tierSwitch: { previous: 'Basic', current: 'Pro' },
        chiefComplaint: '[Clinical Text Redacted - DPA RA 10173]',
        apiKey: '[REDACTED_SECRET]',
        icd10Codes: ['I10', 'E11.9'],
        attachments: [{ id: 'a1' }, { id: 'a2' }],
        emptyList: [],
        isVerified: true,
        isVoided: false,
        attemptCount: 3,
        ignoredNull: null,
        PhysicalExamFindingsJson: JSON.stringify({
          generalSurvey: 'Awake and coherent',
          cardiovascular: 'Normal rate and rhythm',
        }),
      };

      const parsed = parseAuditMetadata(JSON.stringify(payload));
      expect(parsed.isJson).toBe(true);
      expect(parsed.diffCount).toBe(4);
      expect(parsed.redactedCount).toBe(2);

      const byKey = Object.fromEntries(parsed.rows.map((r) => [r.key, r]));
      expect(byKey.statusChange.kind).toBe('diff');
      expect(byKey.statusChange.beforeValue).toBe('Draft');
      expect(byKey.statusChange.afterValue).toBe('Signed');

      expect(byKey.roleChange.kind).toBe('diff');
      expect(byKey.roomMove.kind).toBe('diff');
      expect(byKey.tierSwitch.kind).toBe('diff');

      expect(byKey.chiefComplaint.kind).toBe('redactedDpa');
      expect(byKey.chiefComplaint.value).toBe('Redacted (DPA RA 10173)');

      expect(byKey.apiKey.kind).toBe('redactedSecret');
      expect(byKey.apiKey.value).toBe('Secret Redacted');

      expect(byKey.icd10Codes.kind).toBe('chips');
      expect(byKey.icd10Codes.chips).toEqual(['I10', 'E11.9']);

      expect(byKey.attachments.value).toBe('2 items');
      expect(byKey.emptyList).toBeUndefined();
      expect(byKey.ignoredNull).toBeUndefined();

      expect(byKey.isVerified).toMatchObject({ kind: 'boolean', value: 'Yes' });
      expect(byKey.isVoided).toMatchObject({ kind: 'boolean', value: 'No' });
      expect(byKey.attemptCount).toMatchObject({ kind: 'number', value: '3' });

      expect(byKey.PhysicalExamFindingsJson.kind).toBe('nested');
      expect(byKey.PhysicalExamFindingsJson.label).toBe('Physical Exam Findings');
      expect(byKey.PhysicalExamFindingsJson.nestedRows?.length).toBe(2);
      expect(byKey.PhysicalExamFindingsJson.nestedRows?.[0].label).toBe('General Survey');
    });

    test('handles malformed JSON, primitive JSON values, empty input, and deep nesting safely', () => {
      const malformed = parseAuditMetadata('CORRUPT { not valid json');
      expect(malformed.isJson).toBe(false);
      expect(malformed.rows).toEqual([
        { key: 'raw', label: 'Details', value: 'CORRUPT { not valid json', kind: 'text' },
      ]);
      expect(malformed.prettyJson).toBe('CORRUPT { not valid json');

      const empty = parseAuditMetadata('');
      expect(empty.rows).toEqual([]);
      expect(empty.prettyJson).toBe('');
      expect(empty.isJson).toBe(false);

      const primitive = parseAuditMetadata('"plain-string-payload"');
      expect(primitive.isJson).toBe(true);
      expect(primitive.rows[0].value).toBe('plain-string-payload');

      let deep: any = { leaf: 'reached' };
      for (let i = 0; i < 15; i++) deep = { nested: deep };
      const deepParsed = parseAuditMetadata(JSON.stringify(deep));
      expect(deepParsed.isJson).toBe(true);
      expect(deepParsed.prettyJson).toContain('"leaf": "reached"');
    });
  });

  describe('getActorInitials', () => {
    test('extracts clean 2-letter initials while ignoring Dr. honorifics', () => {
      expect(getActorInitials('Dr. Maria Santos')).toBe('MS');
      expect(getActorInitials('Dr Jose Rizal')).toBe('JR');
      expect(getActorInitials('Ana Clara Reyes')).toBe('AR');
      expect(getActorInitials('Administrator')).toBe('AD');
      expect(getActorInitials('')).toBe('SY');
      expect(getActorInitials(null)).toBe('SY');
    });
  });
});

// =============================================================================
// SUITE 2: AuditInspectionDrawer Redesign Behavior
// =============================================================================

describe('AuditInspectionDrawer: Holistic Redesign & Forensic Controls', () => {
  beforeEach(() => {
    currentWindowWidth = 1280;
    currentWindowHeight = 800;
    mockSafeAreaInsets = { top: 47, right: 0, bottom: 34, left: 0 };
    resetFeedbackState();
  });

  test('enforces DPA RA 10173 masking in Action Summary and displays humanized headline + raw action code', () => {
    const markup = renderToStaticMarkup(
      React.createElement(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: SAMPLE_DETAIL,
        loadingDetail: false,
        onClose: () => {},
      })
    );

    // Humanized headline + raw dotted code
    expect(markup).toContain('Updated Consultation Draft');
    expect(markup).toContain('clinical.consultation.updated');

    // DPA RA 10173 patient masking inside Action Summary: masked name shown, real name NEVER leaked
    expect(markup).toContain('Patient: D*** C***, S***');
    expect(markup).not.toContain('Dela Cruz, Sofia A.');
    expect(markup).toContain('Target ID: 98765432…');

    // Cleaned IPv4-mapped IPv6 and parsed browser/OS badge
    expect(markup).toContain('192.168.1.42');
    expect(markup).not.toContain('::ffff:192.168.1.42');
    expect(markup).toContain('Chrome 152 · macOS');
    expect(markup).toContain('MS'); // Actor initials
  });

  test('renders structured metadata cards (diffs, DPA/secret badges, chips, unwrapped nested JSON) AND mounted Raw JSON', () => {
    const markup = renderToStaticMarkup(
      React.createElement(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: SAMPLE_DETAIL,
        loadingDetail: false,
        onClose: () => {},
      })
    );

    // Structured summaries & rows
    expect(markup).toContain('1 field change');
    expect(markup).toContain('2 redacted fields');
    expect(markup).toContain('Draft');
    expect(markup).toContain('Signed');
    expect(markup).toContain('Redacted (DPA RA 10173)');
    expect(markup).toContain('Secret Redacted');
    expect(markup).toContain('Physical Exam Findings');
    expect(markup).toContain('General Survey');
    expect(markup).toContain('Awake, alert, not in cardiorespiratory distress');
    expect(markup).toContain('I10');
    expect(markup).toContain('E11.9');

    // Raw JSON collapsible is collapsed visually (data-expanded="false") yet mounted for forensic SSR
    expect(markup).toContain('data-testid="audit-raw-json-collapsible"');
    expect(markup).toContain('data-chart-collapsible="true"');
    expect(markup).toContain('data-expanded="false"');
    expect(markup).toContain('View Raw JSON');
    expect(markup).toContain('[Clinical Text Redacted - DPA RA 10173]');
    expect(markup).toContain('[REDACTED_SECRET]');
  });

  test('renders SkeletonList while loadingDetail=true and ErrorState when detailError is truthy (never false negative fallback)', () => {
    const loadingMarkup = renderToStaticMarkup(
      React.createElement(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: null,
        loadingDetail: true,
        onClose: () => {},
      })
    );

    expect(loadingMarkup).toContain('role="progressbar"');
    expect(loadingMarkup).not.toContain('Fetching cryptographic digests...');
    expect(loadingMarkup).not.toContain(
      'No free-text clinical prose hashes attached to this transaction.'
    );

    let retried = false;
    const errorMarkup = renderToStaticMarkup(
      React.createElement(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: null,
        loadingDetail: false,
        detailError: '503 Service Unavailable while fetching forensic digests',
        onRetryDetail: () => {
          retried = true;
        },
        onClose: () => {},
      })
    );

    expect(errorMarkup).toContain('Unable to load verification digests');
    expect(errorMarkup).toContain('503 Service Unavailable while fetching forensic digests');
    expect(errorMarkup).toContain('Retry');
    expect(errorMarkup).not.toContain(
      'No free-text clinical prose hashes attached to this transaction.'
    );
    expect(retried).toBe(false);
  });

  test('renders Prev/Next stepping buttons and 1-click Copy controls; copyAuditText writes clipboard and triggers structured toast', async () => {
    const markup = renderToStaticMarkup(
      React.createElement(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: SAMPLE_DETAIL,
        loadingDetail: false,
        onClose: () => {},
        onSelectPrev: () => {},
        onSelectNext: () => {},
        hasPrev: true,
        hasNext: true,
      })
    );

    expect(markup).toContain('aria-label="Previous audit entry"');
    expect(markup).toContain('aria-label="Next audit entry"');
    expect(markup).toContain('aria-label="Copy Event ID"');
    expect(markup).toContain('aria-label="Copy Target Entity ID"');
    expect(markup).toContain('aria-label="Copy Client IP"');
    expect(markup).toContain('aria-label="Copy raw metadata JSON"');
    expect(markup).toContain('aria-label="Copy chiefComplaintHash SHA-256 checksum"');

    // Verify clipboard write + structured toast
    const writtenValues: string[] = [];
    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: async (text: string) => {
            writtenValues.push(text);
          },
        },
      },
    });

    try {
      const ok = await copyAuditText('Event ID', SAMPLE_ENTRY.id);
      expect(ok).toBe(true);
      expect(writtenValues).toEqual([SAMPLE_ENTRY.id]);

      const feedback = getFeedbackState();
      expect(feedback.toasts.length).toBe(1);
      expect(feedback.toasts[0].kind).toBe('success');
      expect(feedback.toasts[0].message).toBe('Event ID copied');
      expect(feedback.toasts[0].description).toBe(SAMPLE_ENTRY.id);
      expect(feedback.toasts[0].icon).toBe('copy');
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: originalNavigator,
      });
    }
  });

  test('uses viewport-fixed overlay with slide motion on Web desktop and safe-area padded Modal on mobile', () => {
    currentWindowWidth = 1280;
    const desktopMarkup = renderToStaticMarkup(
      React.createElement(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: null,
        loadingDetail: false,
        onClose: () => {},
      })
    );
    expect(desktopMarkup).not.toContain('data-component="Modal"');
    expect(desktopMarkup).toContain('data-chart-overlay-enter="true"');
    expect(desktopMarkup).toContain('data-chart-drawer-enter="true"');
    expect(desktopMarkup).toContain('&quot;position&quot;:&quot;fixed&quot;');
    expect(desktopMarkup).toContain('&quot;zIndex&quot;:1100');

    // Mobile with real SafeAreaInsets
    currentWindowWidth = 390;
    mockSafeAreaInsets = { top: 47, right: 0, bottom: 34, left: 0 };
    const mobileMarkup = renderToStaticMarkup(
      React.createElement(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: null,
        loadingDetail: false,
        onClose: () => {},
      })
    );
    expect(mobileMarkup).toContain('data-component="Modal"');
    expect(mobileMarkup).toContain('&quot;paddingTop&quot;:47');
    expect(mobileMarkup).toContain('&quot;paddingBottom&quot;:34');

    // Mobile fallback when rendered outside SafeAreaProvider (useSafeAreaInsets throws)
    mockSafeAreaInsets = new Error('No safe area value available');
    expect(() => {
      const fallbackMarkup = renderToStaticMarkup(
        React.createElement(AuditInspectionDrawer, {
          entry: SAMPLE_ENTRY,
          detail: null,
          loadingDetail: false,
          onClose: () => {},
        })
      );
      expect(fallbackMarkup).toContain('data-component="Modal"');
      expect(fallbackMarkup).toContain('&quot;paddingTop&quot;:0');
    }).not.toThrow();
  });

  test('attaches Web Escape key listener on desktop and invokes onClose only on Escape, cleaning up on unmount', () => {
    const listeners: Record<string, Array<(ev: any) => void>> = {};
    const originalWindow = globalThis.window;
    (globalThis as any).window = {
      addEventListener: (type: string, fn: (ev: any) => void) => {
        listeners[type] = listeners[type] || [];
        listeners[type].push(fn);
      },
      removeEventListener: (type: string, fn: (ev: any) => void) => {
        listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
      },
    };

    try {
      currentWindowWidth = 1280;
      let closeCount = 0;
      const mounted = mountComponentWithEffects(AuditInspectionDrawer, {
        entry: SAMPLE_ENTRY,
        detail: null,
        loadingDetail: false,
        onClose: () => {
          closeCount += 1;
        },
      });

      expect(listeners.keydown?.length).toBe(1);

      // Non-Escape key does not dismiss
      listeners.keydown[0]({ key: 'Enter', defaultPrevented: false, preventDefault: () => {} });
      expect(closeCount).toBe(0);

      // Escape key invokes onClose and calls preventDefault
      let prevented = false;
      listeners.keydown[0]({
        key: 'Escape',
        defaultPrevented: false,
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented).toBe(true);
      expect(closeCount).toBe(1);

      // Unmount removes listener cleanly
      mounted.unmount();
      expect(listeners.keydown?.length).toBe(0);
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  test('portals desktop slide-over overlay to document.body on browser Web so it escapes ResponsiveLayout overflow/z-index clipping', () => {
    const fakeBody = { nodeType: 1, tagName: 'BODY' } as unknown as Element;

    // Resolves react-dom createPortal on browser Web when document.body exists
    const resolvedPortal = resolveAuditDrawerWebPortal({
      platformOs: 'web',
      doc: { body: fakeBody },
      isBunRuntime: false,
    });
    expect(typeof resolvedPortal).toBe('function');

    // Returned createPortal mounts the overlay into document.body
    const sampleOverlay = React.createElement('div', { 'data-chart-overlay-enter': 'true' });
    const portalNode = resolvedPortal!(sampleOverlay, fakeBody) as unknown as {
      $$typeof: symbol;
      containerInfo: Element;
      children: React.ReactElement;
    };
    expect(portalNode.$$typeof).toBe(Symbol.for('react.portal'));
    expect(portalNode.containerInfo).toBe(fakeBody);
    expect(portalNode.children).toBe(sampleOverlay);

    // Safely skips portaling on native platforms, SSR without document.body, or Bun test runtime
    expect(
      resolveAuditDrawerWebPortal({
        platformOs: 'ios',
        doc: { body: fakeBody },
        isBunRuntime: false,
      })
    ).toBeNull();
    expect(
      resolveAuditDrawerWebPortal({
        platformOs: 'android',
        doc: { body: fakeBody },
        isBunRuntime: false,
      })
    ).toBeNull();
    expect(
      resolveAuditDrawerWebPortal({
        platformOs: 'web',
        doc: null,
        isBunRuntime: false,
      })
    ).toBeNull();
    expect(
      resolveAuditDrawerWebPortal({
        platformOs: 'web',
        doc: { body: null },
        isBunRuntime: false,
      })
    ).toBeNull();
    expect(
      resolveAuditDrawerWebPortal({
        platformOs: 'web',
        doc: { body: fakeBody },
        isBunRuntime: true,
      })
    ).toBeNull();

    // Source contract: desktop (!isCompact) branch portals desktopOverlay into document.body
    const drawerSource = fs.readFileSync(
      path.resolve(import.meta.dir, '../components/audit/AuditInspectionDrawer.tsx'),
      'utf8'
    );
    expect(drawerSource).toContain('const webPortal = resolveAuditDrawerWebPortal();');
    expect(drawerSource).toContain('return webPortal(desktopOverlay, document.body);');
  });
});

// =============================================================================
// SUITE 3: AuditExportModal Redesign Behavior
// =============================================================================

describe('AuditExportModal: Holistic Redesign & Error Lifecycle', () => {
  test('renders audit.log.exported cleanly with ZERO literal Markdown backticks', () => {
    const markup = renderToStaticMarkup(
      React.createElement(AuditExportModal, {
        visible: true,
        onClose: () => {},
        onExport: async () => ({ success: true }),
        isExporting: false,
        activeCategory: 'All',
        activeSeverity: 'All',
        activeSearch: '',
        startDate: '',
        endDate: '',
      })
    );

    expect(markup).toContain('audit.log.exported');
    expect(markup).toContain('DPA RA 10173');
    expect(markup).toContain('STAT Event');
    expect(markup).not.toContain('`');
    expect(markup).toContain('aria-label="Limit to 1000 records"');
    expect(markup).toContain('aria-label="Limit to 5000 records"');
    expect(markup).toContain('aria-label="Limit to 10000 records"');
    expect(markup).toContain('&quot;flexWrap&quot;:&quot;wrap&quot;');
  });

  test('displays active search filter in Export Scope via activeFilters.search and activeSearch', () => {
    const viaActiveFilters = renderToStaticMarkup(
      React.createElement(AuditExportModal, {
        visible: true,
        onClose: () => {},
        onExport: async () => ({ success: true }),
        isExporting: false,
        activeFilters: {
          category: 'Clinical Access',
          severity: 'Urgent',
          search: 'Dr. Santos',
          startDate: '2026-10-01',
          endDate: '2026-10-17',
        },
      })
    );

    expect(viaActiveFilters).toContain('Export Scope (Active Filters)');
    expect(viaActiveFilters).toContain('Clinical Access');
    expect(viaActiveFilters).toContain('Urgent');
    expect(viaActiveFilters).toContain('Dr. Santos');
    expect(viaActiveFilters).toContain('2026-10-01 → 2026-10-17');

    // Omits Search row when search is empty/whitespace
    const noSearch = renderToStaticMarkup(
      React.createElement(AuditExportModal, {
        visible: true,
        onClose: () => {},
        onExport: async () => ({ success: true }),
        isExporting: false,
        activeFilters: {
          category: 'All',
          severity: 'All',
          search: '   ',
        },
      })
    );
    expect(noSearch).toContain('Beginning → Now');
    expect(noSearch).not.toContain('>Search<');
  });

  test('resets stale exportError when modal is closed and reopened (visible: false -> true)', async () => {
    const mounted = mountComponentWithEffects(AuditExportModal, {
      visible: true,
      onClose: () => {},
      onExport: async () => ({
        success: false,
        error: 'Export gateway timed out (504)',
      }),
      isExporting: false,
      activeCategory: 'Security',
      activeSeverity: 'Emergency',
      activeSearch: 'lockout',
      startDate: '',
      endDate: '',
    });

    // Find the primary Export CTA button in the Modal footer and trigger a failed export
    const exportButtons = collectElements(
      mounted.tree,
      (el) => el.props?.title === 'Export CSV'
    );
    expect(exportButtons.length).toBe(1);

    await exportButtons[0].props.onPress();

    // Error alert should now be present in the rendered tree
    expect(extractTextContent(mounted.tree)).toContain('Export gateway timed out (504)');

    // Close and reopen the modal -> useEffect clears stale exportError
    mounted.setProps({ visible: false });
    mounted.setProps({ visible: true });

    expect(extractTextContent(mounted.tree)).not.toContain(
      'Export gateway timed out (504)'
    );

    // Also verify Cancel button uses canonical ghost variant
    const cancelButtons = collectElements(
      mounted.tree,
      (el) => el.props?.title === 'Cancel'
    );
    expect(cancelButtons.length).toBe(1);
    expect(cancelButtons[0].props.variant).toBe('ghost');

    mounted.unmount();
  });
});
