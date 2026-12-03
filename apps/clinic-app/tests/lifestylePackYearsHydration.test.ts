// token-guard:ignore-file
import { describe, expect, test, mock, beforeEach } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import type {
  ClinicPatient,
  PatientSocialHistory,
  UpdatePatientSocialHistoryPayload,
} from '../services/clinicService';
import {
  extractStoredPackYearsFallback,
  formatRecordedPackYears,
  normalizeSmokingStatus,
  resolveSmokingPackYears,
} from '../utils/socialHistorySmoking';

(globalThis as any).__DEV__ = true;

const createMockComponent = (name: string) => {
  const Comp = ({ children, ...props }: any) =>
    React.createElement('div', { 'data-component': name, ...props }, children);
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFillObject: {} },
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
  Alert: { alert: () => {} },
  Dimensions: {
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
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
    sequence: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb() }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
  Easing: { linear: (t: number) => t, inOut: () => (t: number) => t, ease: (t: number) => t },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
}));

mock.module('expo-crypto', () => ({
  randomUUID: () => 'mock-uuid-' + Math.random().toString(36).substring(2, 9),
}));

mock.module('react-native-svg', () => ({
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  Line: 'Line',
  Polyline: 'Polyline',
  Polygon: 'Polygon',
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
  default: 'Svg',
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

mock.module('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'staff-1', name: 'Dr. Clinic Tester', role: 'Doctor' },
    state: 'authenticated',
    permissions: ['patients:read', 'patients:write'],
  }),
  usePermission: () => true,
}));

mock.module('../context/ClinicContext', () => ({
  useClinic: () => ({
    dateFormat: 'MM/DD/YYYY',
    timeFormat: '12h',
    timeZoneId: 'Asia/Manila',
  }),
}));

mock.module('../hooks/useEhrOptions', () => ({
  useEhrOptions: (category: string) => {
    if (category === 'physical_activity') {
      return {
        loading: false,
        options: [{ code: 'MODERATE', label: 'Moderate Activity (≥150 mins/week)' }],
      };
    }
    if (category === 'dietary_intake') {
      return {
        loading: false,
        options: [{ code: 'BALANCED', label: 'Balanced Diet' }],
      };
    }
    if (category === 'alcohol_type') {
      return {
        loading: false,
        options: [{ code: 'OCCASIONAL', label: 'Occasional / Social' }],
      };
    }
    return { loading: false, options: [] };
  },
}));

const { clinicService } = await import('../services/clinicService');
const { default: LifestyleSocialTab } = await import('../components/chart/LifestyleSocialTab');

let savedPayloads: UpdatePatientSocialHistoryPayload[] = [];

clinicService.getSocialHistory = async () => [null as any, null];
clinicService.updateSocialHistory = async (_patientId: string, payload: UpdatePatientSocialHistoryPayload) => {
  savedPayloads.push(payload);
  const updated: PatientSocialHistory = {
    id: 'soc-v1-1',
    clinicId: 'clinic-1',
    patientId: _patientId,
    isSmoker: Boolean(payload.isSmoker),
    smokingStatus: payload.smokingStatus,
    packsPerDay: payload.packsPerDay,
    cigarettesPerDay: payload.cigarettesPerDay,
    yearsSmoking: payload.yearsSmoking,
    smokingPackYears: payload.smokingPackYears,
    smokingStoppedDate: payload.smokingStoppedDate,
    isAlcoholDrinker: Boolean(payload.isAlcoholDrinker),
    alcoholStatus: payload.alcoholStatus,
    usesIllicitDrugs: Boolean(payload.usesIllicitDrugs),
    isSexuallyActive: Boolean(payload.isSexuallyActive),
    remarks: payload.remarks,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: new Date().toISOString(),
  };
  return [updated, null];
};

interface MountedTree<P> {
  getTree: () => any;
  setProps: (next: Partial<P>) => void;
  unmount: () => void;
}

function mountWithHooks<P extends object>(
  Component: React.ComponentType<P>,
  initialProps: P
): MountedTree<P> {
  const stateSlots: any[] = [];
  const effectSlots: Array<{ fn: () => any; cleanup?: any; deps?: any[]; changed: boolean }> = [];
  const refSlots: Array<{ current: any }> = [];
  const memoSlots: Array<{ val: any; deps?: any[] }> = [];
  const callbackSlots: Array<{ fn: any; deps?: any[] }> = [];

  let slotIdx = 0;
  let effectIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let callbackIdx = 0;
  let currentProps: P = { ...initialProps };
  let latestTree: any = null;
  let isRendering = false;
  let queuedRender = false;

  const depsChanged = (prevDeps: any[] | undefined, nextDeps: any[] | undefined) => {
    if (!prevDeps || !nextDeps || prevDeps.length !== nextDeps.length) return true;
    return nextDeps.some((d, i) => !Object.is(d, prevDeps[i]));
  };

  const dispatcher = {
    useState: (initial: any) => {
      const idx = slotIdx++;
      if (stateSlots.length <= idx) {
        stateSlots.push(typeof initial === 'function' ? initial() : initial);
      }
      const setter = (updater: any) => {
        const nextVal = typeof updater === 'function' ? updater(stateSlots[idx]) : updater;
        if (!Object.is(stateSlots[idx], nextVal)) {
          stateSlots[idx] = nextVal;
          scheduleRender();
        }
      };
      return [stateSlots[idx], setter];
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
        memoSlots[idx] = { val: factory(), deps };
      }
      return memoSlots[idx].val;
    },
    useCallback: (fn: any, deps?: any[]) => {
      const idx = callbackIdx++;
      const prev = callbackSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        callbackSlots[idx] = { fn, deps };
      }
      return callbackSlots[idx].fn;
    },
    useEffect: (fn: () => any, deps?: any[]) => {
      const idx = effectIdx++;
      const prev = effectSlots[idx];
      const changed = !prev || depsChanged(prev.deps, deps);
      effectSlots[idx] = { fn, deps, changed, cleanup: prev?.cleanup };
    },
    useContext: (ctx: any) => ctx?._currentValue ?? null,
  };

  function scheduleRender() {
    if (isRendering) {
      queuedRender = true;
      return;
    }
    render();
  }

  function render() {
    do {
      queuedRender = false;
      isRendering = true;
      slotIdx = 0;
      effectIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      callbackIdx = 0;

      const internals = (React as any)
        .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const prevDispatcher = internals ? internals.H : null;
      if (internals) internals.H = dispatcher;
      try {
        latestTree = (Component as any)(currentProps);
      } finally {
        if (internals) internals.H = prevDispatcher;
        isRendering = false;
      }
    } while (queuedRender);

    for (const eff of effectSlots) {
      if (eff.changed) {
        eff.changed = false;
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
        }
        eff.cleanup = eff.fn();
      }
    }
  }

  render();

  return {
    getTree: () => latestTree,
    setProps: (next: Partial<P>) => {
      currentProps = { ...currentProps, ...next };
      scheduleRender();
    },
    unmount: () => {
      for (const eff of effectSlots) {
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
          eff.cleanup = undefined;
        }
      }
    },
  };
}

const statelessReadDispatcher = {
  useState: (initial: any) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: (initial: any) => ({ current: initial }),
  useMemo: (factory: () => any) => factory(),
  useCallback: (fn: any) => fn,
  useEffect: () => {},
  useContext: (ctx: any) => ctx?._currentValue ?? null,
};

function collectText(node: any): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (typeof node === 'object') {
    const labelPart = node.props?.label ? `${node.props.label} ` : '';
    const titlePart = node.props?.title ? `${node.props.title} ` : '';
    if (typeof node.type === 'function') {
      const internals = (React as any)
        .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const prev = internals ? internals.H : null;
      if (internals) internals.H = statelessReadDispatcher;
      try {
        return `${labelPart}${titlePart}${collectText(node.type(node.props || {}))}`;
      } catch {
        return `${labelPart}${titlePart}${collectText(node.props?.children)}`;
      } finally {
        if (internals) internals.H = prev;
      }
    }
    return `${labelPart}${titlePart}${collectText(node.props?.children)}`;
  }
  return '';
}

function findFirstPressableWithText(node: any, targetText: string): (() => void) | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findFirstPressableWithText(item, targetText);
      if (found) return found;
    }
    return null;
  }
  if (typeof node.props?.onPress === 'function') {
    const text = collectText(node);
    if (text.includes(targetText)) {
      return node.props.onPress;
    }
  }
  if (Array.isArray(node.props?.options) && typeof node.props?.onChange === 'function') {
    const matchedOpt = node.props.options.find(
      (opt: any) => typeof opt?.label === 'string' && opt.label.includes(targetText)
    );
    if (matchedOpt) {
      return () => node.props.onChange(matchedOpt.value);
    }
  }
  if (typeof node.type === 'function') {
    const internals = (React as any)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prev = internals ? internals.H : null;
    if (internals) internals.H = statelessReadDispatcher;
    try {
      const rendered = node.type(node.props || {});
      const foundInFn = findFirstPressableWithText(rendered, targetText);
      if (foundInFn) return foundInFn;
    } catch {
      // Fallback below
    } finally {
      if (internals) internals.H = prev;
    }
  }
  const children = node.props?.children;
  if (children) {
    return findFirstPressableWithText(children, targetText);
  }
  return null;
}

function findInputOnChangeByLabel(node: any, targetLabel: string): ((val: string) => void) | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findInputOnChangeByLabel(item, targetLabel);
      if (found) return found;
    }
    return null;
  }
  if (
    typeof node.props?.label === 'string' &&
    node.props.label.includes(targetLabel) &&
    typeof node.props?.onChangeText === 'function'
  ) {
    return node.props.onChangeText;
  }
  if (typeof node.type === 'function') {
    const internals = (React as any)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prev = internals ? internals.H : null;
    if (internals) internals.H = statelessReadDispatcher;
    try {
      const rendered = node.type(node.props || {});
      const foundInFn = findInputOnChangeByLabel(rendered, targetLabel);
      if (foundInFn) return foundInFn;
    } catch {
      // Fallback below
    } finally {
      if (internals) internals.H = prev;
    }
  }
  const children = node.props?.children;
  if (children) {
    return findInputOnChangeByLabel(children, targetLabel);
  }
  return null;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Issue #352: V1-Migrated Smoking Pack-Years Hydration & Auto-Save Preservation', () => {
  const adultPatient: ClinicPatient = {
    id: 'pat-v1-smoker-1',
    name: 'Santos, Roberto',
    age: 48,
    sex: 'Male',
    contact: '09171234567',
  } as ClinicPatient;

  beforeEach(() => {
    savedPayloads = [];
  });

  describe('Pure socialHistorySmoking helpers', () => {
    test('normalizes v1 and v2 smoking statuses accurately', () => {
      expect(normalizeSmokingStatus({ smokingStatus: 'CURRENT' })).toBe('current');
      expect(normalizeSmokingStatus({ smokingStatus: 'YES' })).toBe('current');
      expect(normalizeSmokingStatus({ smokingStatus: 'CURRENT_SMOKER' })).toBe('current');
      expect(normalizeSmokingStatus({ smokingStatus: 'FORMER' })).toBe('quit');
      expect(normalizeSmokingStatus({ smokingStatus: 'EX' })).toBe('quit');
      expect(normalizeSmokingStatus({ smokingStatus: 'EX-SMOKER' })).toBe('quit');
      expect(normalizeSmokingStatus({ smokingStatus: 'FORMER_SMOKER' })).toBe('quit');
      expect(normalizeSmokingStatus({ smokingStatus: 'NEVER' })).toBe('never');
      expect(normalizeSmokingStatus({ isSmoker: true })).toBe('current');
      expect(normalizeSmokingStatus({ isSmoker: false, smokingStoppedDate: '2022-01-01' })).toBe('quit');
    });

    test('formats recorded pack-years without trailing .0 on integers', () => {
      expect(formatRecordedPackYears(5)).toBe('5');
      expect(formatRecordedPackYears(2.5)).toBe('2.5');
      expect(formatRecordedPackYears(2.75)).toBe('2.75');
    });

    test('extractStoredPackYearsFallback only retains stored value when breakdown is incomplete', () => {
      expect(extractStoredPackYearsFallback({ smokingPackYears: 5 })).toBe(5);
      expect(extractStoredPackYearsFallback({ packsPerDay: 1, smokingPackYears: 5 })).toBe(5);
      expect(extractStoredPackYearsFallback({ packsPerDay: 1, yearsSmoking: 5, smokingPackYears: 5 })).toBeNull();
      expect(extractStoredPackYearsFallback({ smokingPackYears: 0 })).toBeNull();
    });

    test('resolveSmokingPackYears prioritizes calculated breakdown, falls back to recorded, and clears on never', () => {
      expect(
        resolveSmokingPackYears({
          smokingStatus: 'current',
          packsPerDay: '',
          yearsSmoking: '',
          storedPackYears: 5,
        })
      ).toEqual({ value: 5, displayText: '5', source: 'recorded' });

      expect(
        resolveSmokingPackYears({
          smokingStatus: 'current',
          packsPerDay: '2',
          yearsSmoking: '10',
          storedPackYears: 5,
        })
      ).toEqual({ value: 20, displayText: '20.0', source: 'calculated' });

      expect(
        resolveSmokingPackYears({
          smokingStatus: 'never',
          packsPerDay: '2',
          yearsSmoking: '10',
          storedPackYears: 5,
        })
      ).toEqual({ value: undefined, displayText: '0', source: 'none' });
    });
  });

  describe('LifestyleSocialTab component behavior (Acceptance Criteria 1–4)', () => {
    test('AC1 (Current Smoker): displays 5 pack-years for v1-migrated patient with empty packsPerDay/yearsSmoking', () => {
      const harness = mountWithHooks(LifestyleSocialTab, {
        patient: adultPatient,
        initialSocialHistory: {
          id: 'soc-v1-1',
          clinicId: 'clinic-1',
          patientId: adultPatient.id,
          isSmoker: true,
          smokingStatus: 'CURRENT',
          smokingPackYears: 5,
          isAlcoholDrinker: false,
          usesIllicitDrugs: false,
          isSexuallyActive: false,
          createdAt: '2026-11-01T00:00:00Z',
        },
      });

      try {
        const text = collectText(harness.getTree());
        expect(text).toContain('Recorded Smoking Pack-Years: 5 pack-years (imported / direct)');
        expect(text).not.toContain('Calculated Smoking Pack-Years: 0 pack-years');
      } finally {
        harness.unmount();
      }
    });

    test('AC1 (Former Smoker): displays 5 pack-years for v1-migrated EX/FORMER smoker with empty breakdown', () => {
      const harness = mountWithHooks(LifestyleSocialTab, {
        patient: adultPatient,
        initialSocialHistory: {
          id: 'soc-v1-2',
          clinicId: 'clinic-1',
          patientId: adultPatient.id,
          isSmoker: false,
          smokingStatus: 'EX',
          smokingPackYears: 5,
          isAlcoholDrinker: false,
          usesIllicitDrugs: false,
          isSexuallyActive: false,
          createdAt: '2026-11-01T00:00:00Z',
        },
      });

      try {
        const text = collectText(harness.getTree());
        expect(text).toContain('Recorded Cumulative Pack-Years: 5 pack-years (imported / direct)');
      } finally {
        harness.unmount();
      }
    });

    test('AC2: editing an unrelated field (Remarks) preserves smokingPackYears = 5 on auto-save', async () => {
      const harness = mountWithHooks(LifestyleSocialTab, {
        patient: adultPatient,
        initialSocialHistory: {
          id: 'soc-v1-3',
          clinicId: 'clinic-1',
          patientId: adultPatient.id,
          isSmoker: true,
          smokingStatus: 'CURRENT',
          smokingPackYears: 5,
          isAlcoholDrinker: false,
          usesIllicitDrugs: false,
          isSexuallyActive: false,
          createdAt: '2026-11-01T00:00:00Z',
        },
      });

      try {
        const setRemarks = findInputOnChangeByLabel(harness.getTree(), 'Clinical Remarks');
        expect(setRemarks).not.toBeNull();
        setRemarks!('Advised smoking cessation');

        await wait(850);

        expect(savedPayloads.length).toBe(1);
        expect(savedPayloads[0].smokingStatus).toBe('current');
        expect(savedPayloads[0].smokingPackYears).toBe(5);
        expect(savedPayloads[0].remarks).toBe('Advised smoking cessation');
      } finally {
        harness.unmount();
      }
    });

    test('AC3: entering both Packs per Day and Years Smoking dynamically recalculates and updates smokingPackYears', async () => {
      const harness = mountWithHooks(LifestyleSocialTab, {
        patient: adultPatient,
        initialSocialHistory: {
          id: 'soc-v1-4',
          clinicId: 'clinic-1',
          patientId: adultPatient.id,
          isSmoker: true,
          smokingStatus: 'current',
          smokingPackYears: 5,
          isAlcoholDrinker: false,
          usesIllicitDrugs: false,
          isSexuallyActive: false,
          createdAt: '2026-11-01T00:00:00Z',
        },
      });

      try {
        const setPacks = findInputOnChangeByLabel(harness.getTree(), 'Packs per Day');
        const setYears = findInputOnChangeByLabel(harness.getTree(), 'Years Smoking');
        expect(setPacks).not.toBeNull();
        expect(setYears).not.toBeNull();

        // Partial entry still preserves recorded 5 pack-years until both fields are entered
        setPacks!('1.5');
        expect(collectText(harness.getTree())).toContain(
          'Recorded Smoking Pack-Years: 5 pack-years (imported / direct)'
        );

        // Complete entry dynamically recalculates to 15.0 pack-years
        setYears!('10');
        expect(collectText(harness.getTree())).toContain(
          'Calculated Smoking Pack-Years: 15.0 pack-years'
        );

        await wait(850);

        expect(savedPayloads.length).toBe(1);
        expect(savedPayloads[0].packsPerDay).toBe(1.5);
        expect(savedPayloads[0].yearsSmoking).toBe(10);
        expect(savedPayloads[0].smokingPackYears).toBe(15);
      } finally {
        harness.unmount();
      }
    });

    test('AC4: switching Tobacco Smoking Status to Non-Smoker (never) clears smokingPackYears', async () => {
      const harness = mountWithHooks(LifestyleSocialTab, {
        patient: adultPatient,
        initialSocialHistory: {
          id: 'soc-v1-5',
          clinicId: 'clinic-1',
          patientId: adultPatient.id,
          isSmoker: true,
          smokingStatus: 'CURRENT',
          smokingPackYears: 5,
          isAlcoholDrinker: false,
          usesIllicitDrugs: false,
          isSexuallyActive: false,
          createdAt: '2026-11-01T00:00:00Z',
        },
      });

      try {
        const nonSmokerBtn = findFirstPressableWithText(harness.getTree(), 'Non-Smoker');
        expect(nonSmokerBtn).not.toBeNull();
        nonSmokerBtn!();

        await wait(500);

        expect(savedPayloads.length).toBe(1);
        expect(savedPayloads[0].isSmoker).toBe(false);
        expect(savedPayloads[0].smokingStatus).toBe('never');
        expect(savedPayloads[0].smokingPackYears).toBeUndefined();
        expect(savedPayloads[0].packsPerDay).toBeUndefined();
        expect(savedPayloads[0].yearsSmoking).toBeUndefined();
      } finally {
        harness.unmount();
      }
    });

    test('Clear button on recorded pack-years callout explicitly clears storedPackYears', async () => {
      const harness = mountWithHooks(LifestyleSocialTab, {
        patient: adultPatient,
        initialSocialHistory: {
          id: 'soc-v1-6',
          clinicId: 'clinic-1',
          patientId: adultPatient.id,
          isSmoker: true,
          smokingStatus: 'CURRENT',
          smokingPackYears: 5,
          isAlcoholDrinker: false,
          usesIllicitDrugs: false,
          isSexuallyActive: false,
          createdAt: '2026-11-01T00:00:00Z',
        },
      });

      try {
        const clearBtn = findFirstPressableWithText(harness.getTree(), 'Clear');
        expect(clearBtn).not.toBeNull();
        clearBtn!();

        expect(collectText(harness.getTree())).toContain('Calculated Smoking Pack-Years: 0 pack-years');

        await wait(500);

        expect(savedPayloads.length).toBe(1);
        expect(savedPayloads[0].smokingStatus).toBe('current');
        expect(savedPayloads[0].smokingPackYears).toBeUndefined();
      } finally {
        harness.unmount();
      }
    });

    test('HealthScreeningModal preserves smokingPackYears via resolveSmokingPackYears and clears on never', () => {
      const modalSrc = fs.readFileSync(
        path.resolve(__dirname, '../components/screening/HealthScreeningModal.tsx'),
        'utf8'
      );
      expect(modalSrc).toContain('resolveSmokingPackYears');
      expect(modalSrc).toContain('smokingPackYears: resolvedPackYears.value');
      expect(modalSrc).toContain('smokingPackYears: undefined');
      expect(modalSrc).toContain('Recorded Smoking Pack-Years:');
    });
  });
});
