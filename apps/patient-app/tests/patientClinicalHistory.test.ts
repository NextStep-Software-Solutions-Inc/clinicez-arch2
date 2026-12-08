import { afterEach, describe, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { getStateFromPath } from '@react-navigation/core';
import { getTableName } from 'drizzle-orm';
import { darkTheme, lightTheme } from '../constants/theme';
import {
  computeMetricSummaryStats,
  extractPatientClinicalAssessmentSummaries,
  groupLabAnalyteTrends,
  normalizePatientPhysicalExams,
  type NormalizedVitalReading,
} from '@shared/safe';

for (const reactPkg of [
  '../../../node_modules/react',
  '../../../packages/comms-sdk/node_modules/react',
]) {
  try {
    mock.module(require.resolve(reactPkg), () => ({ ...React, default: React }));
  } catch { /* not present */ }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-runtime`), () => ReactJsxRuntime);
  } catch { /* not present */ }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-dev-runtime`), () => ReactJsxDevRuntime);
  } catch { /* not present */ }
}
mock.module('react', () => ({ ...React, default: React }));
mock.module('react/jsx-runtime', () => ReactJsxRuntime);
mock.module('react/jsx-dev-runtime', () => ReactJsxDevRuntime);

const { createRoot } = await import('react-dom/client');
type Root = ReturnType<typeof createRoot>;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

class FakeHTMLIFrameElement {}
class FakeHTMLElement {}

function createFakeDocument() {
  const createNode = (tagName: string) => {
    const node: any = {
      nodeType: 1,
      nodeName: tagName.toUpperCase(),
      tagName: tagName.toUpperCase(),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [] as any[],
      attributes: {} as Record<string, string>,
      style: {},
      ownerDocument: null as any,
      parentNode: null as any,
      appendChild(child: any) {
        child.parentNode = node;
        node.childNodes.push(child);
        return child;
      },
      removeChild(child: any) {
        const idx = node.childNodes.indexOf(child);
        if (idx >= 0) node.childNodes.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      insertBefore(child: any, ref: any) {
        child.parentNode = node;
        const idx = ref ? node.childNodes.indexOf(ref) : -1;
        if (idx >= 0) node.childNodes.splice(idx, 0, child);
        else node.childNodes.push(child);
        return child;
      },
      addEventListener() {},
      removeEventListener() {},
      setAttribute(k: string, v: string) {
        node.attributes[k] = String(v);
      },
      removeAttribute(k: string) {
        delete node.attributes[k];
      },
    };
    let _textContent = '';
    Object.defineProperty(node, 'textContent', {
      get() {
        if (node.childNodes.length > 0) {
          return node.childNodes
            .map((c: any) => (c.nodeType === 3 ? String(c.nodeValue ?? '') : String(c.textContent ?? '')))
            .join('');
        }
        return _textContent;
      },
      set(val: unknown) {
        _textContent = String(val ?? '');
        node.childNodes = _textContent
          ? [
              {
                nodeType: 3,
                nodeName: '#text',
                nodeValue: _textContent,
                ownerDocument: node.ownerDocument,
                parentNode: node,
              },
            ]
          : [];
      },
    });
    return node;
  };

  const doc: any = {
    nodeType: 9,
    nodeName: '#document',
    defaultView: null as any,
    activeElement: null,
    documentElement: null as any,
    body: null as any,
    createElement(tag: string) {
      const el = createNode(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS(ns: string, tag: string) {
      const el = createNode(tag);
      el.namespaceURI = ns;
      el.ownerDocument = doc;
      return el;
    },
    createTextNode(text: string) {
      return {
        nodeType: 3,
        nodeName: '#text',
        nodeValue: text,
        ownerDocument: doc,
        parentNode: null,
      };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement = doc.createElement('html');
  doc.body = doc.createElement('body');
  doc.defaultView = {
    document: doc,
    HTMLIFrameElement: FakeHTMLIFrameElement,
    HTMLElement: FakeHTMLElement,
    Node: Object,
    addEventListener() {},
    removeEventListener() {},
  };
  return doc;
}

if (typeof (globalThis as any).HTMLIFrameElement === 'undefined') {
  (globalThis as any).HTMLIFrameElement = FakeHTMLIFrameElement;
}
if (typeof (globalThis as any).HTMLElement === 'undefined') {
  (globalThis as any).HTMLElement = FakeHTMLElement;
}
if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = createFakeDocument();
}
if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = (globalThis as any).document.defaultView;
}

function collectDomText(node: any): string {
  if (!node) return '';
  if (node.nodeType === 3) return String(node.nodeValue ?? '');
  if (!Array.isArray(node.childNodes)) return '';
  return node.childNodes.map((child: any) => collectDomText(child)).join(' ').replace(/\s+/g, ' ').trim();
}

let currentTheme = lightTheme;
let mockRouteParams: Record<string, unknown> = {};
const mockTableRows: Record<string, any[]> = {};
const pressableRegistry = new Map<string, { onPress?: () => void; disabled?: boolean }>();

const mockRnComponent =
  (tag: string) =>
  ({ children, onPress, ...rest }: any) => {
    if (rest.accessibilityLabel && tag === 'button') {
      pressableRegistry.set(rest.accessibilityLabel, {
        onPress: typeof onPress === 'function' ? onPress : undefined,
        disabled: Boolean(rest.disabled),
      });
    }
    return React.createElement(
      tag,
      {
        ...(rest.accessibilityLabel ? { 'aria-label': rest.accessibilityLabel } : {}),
        ...(typeof onPress === 'function' ? { 'data-pressable': 'true', onClick: onPress } : {}),
        ...(rest.disabled !== undefined ? { disabled: rest.disabled } : {}),
      },
      typeof children === 'function' ? children({ pressed: false, hovered: false }) : children,
    );
  };

mock.module('react-native', () => ({
  Platform: {
    OS: 'web',
    select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default,
  },
  StyleSheet: {
    create: <T>(styles: T): T => styles,
    flatten: <T>(styles: T): T => styles,
    hairlineWidth: 1,
  },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Easing: {
    out: (fn: unknown) => fn,
    in: (fn: unknown) => fn,
    inOut: (fn: unknown) => fn,
    cubic: (t: number) => t,
    quad: (t: number) => t,
    linear: (t: number) => t,
  },
  DeviceEventEmitter: {
    emit: () => {},
    addListener: () => ({ remove: () => {} }),
  },
  Dimensions: {
    get: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
  View: mockRnComponent('div'),
  Text: mockRnComponent('span'),
  Pressable: mockRnComponent('button'),
  ScrollView: mockRnComponent('div'),
  FlatList: ({ data = [], renderItem, ListHeaderComponent, ListEmptyComponent }: any) =>
    React.createElement(
      'div',
      null,
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item: any, index: number) =>
            React.createElement(React.Fragment, { key: item.id ?? index }, renderItem({ item, index })),
          ),
    ),
  Modal: ({ visible, children }: any) => (visible ? React.createElement('div', null, children) : null),
  ActivityIndicator: () => React.createElement('span', null, 'loading'),
  TextInput: (props: any) => React.createElement('input', { value: props.value }),
  KeyboardAvoidingView: mockRnComponent('div'),
  RefreshControl: () => null,
  Animated: {
    Value: class {
      constructor(public val: number) {}
      setValue(v: number) {
        this.val = v;
      }
      stopAnimation() {}
    },
    spring: () => ({ start: () => {} }),
    timing: () => ({ start: (cb?: () => void) => cb?.(), stop: () => {} }),
    parallel: () => ({ start: (cb?: () => void) => cb?.(), stop: () => {} }),
    View: mockRnComponent('div'),
    ScrollView: mockRnComponent('div'),
  },
  processColor: (color: unknown) => color,
}));

mock.module('react-native-svg', () => {
  const mk = (tag: string) => (props: any) =>
    React.createElement(tag, props, props?.children);
  return {
    default: mk('svg'),
    Svg: mk('svg'),
    Polyline: mk('polyline'),
    Rect: mk('rect'),
    Circle: mk('circle'),
    Line: mk('line'),
    Path: mk('path'),
    G: mk('g'),
    Text: mk('text'),
  };
});

mock.module('hooks/usePatientId', () => ({
  usePatientId: () => 'p-1',
}));

mock.module('hooks/useClinicNameMap', () => ({
  useClinicNameMap: () => ({
    clinicNameMap: { 'c-1': 'Makati Care Clinic' },
    getClinicName: (id?: string | null) => (id === 'c-1' ? 'Makati Care Clinic' : undefined),
  }),
}));

mock.module('hooks/useProfileSync', () => ({
  useProfileSync: () => {},
}));

mock.module('@db/index', () => ({
  db: {
    select: () => ({
      from: (table: any) => {
        let tableName = '';
        try {
          tableName = getTableName(table);
        } catch {
          tableName = '';
        }
        return {
          where: () => ({
            orderBy: async () => mockTableRows[tableName] ?? [],
          }),
        };
      },
    }),
  },
  originalDb: {},
}));

mock.module('@react-navigation/native', () => ({
  useRoute: () => ({ params: mockRouteParams }),
  useNavigation: () => ({ navigate: () => {}, goBack: () => {} }),
}));

mock.module('components/layout/Screen', () => ({
  default: ({ children }: any) => React.createElement('div', { 'data-screen': 'true' }, children),
}));

mock.module('components/home/LogVitalsModal', () => ({
  default: () => null,
}));

mock.module('components/records/RecordSkeletonList', () => ({
  RecordSkeletonList: () => React.createElement('div', null, 'loading-skeleton'),
}));

mock.module('contexts/AuthContext', () => ({
  useAuth: () => ({ getToken: async () => 'test-token' }),
}));

mock.module('services/home/homeDashboardService', () => ({
  logPatientVitals: async () => {},
}));

mock.module('@utils/dialog', () => ({
  dialog: { alert: () => {} },
}));

const mockThemeCtx = () => ({
  useAppTheme: () => currentTheme,
});
mock.module('contexts/ThemeContext', mockThemeCtx);
mock.module('../contexts/ThemeContext', mockThemeCtx);
mock.module('../../contexts/ThemeContext', mockThemeCtx);
mock.module(require.resolve('../contexts/ThemeContext'), mockThemeCtx);

const mockFonts = () => ({
  applyFontFamily: (s: unknown) => s,
});
mock.module('constants/fonts', mockFonts);
mock.module('../constants/fonts', mockFonts);
mock.module('../../constants/fonts', mockFonts);
mock.module(require.resolve('../constants/fonts'), mockFonts);

mock.module('hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({ isDesktop: false, isCompact: true, width: 390 }),
}));

mock.module('@ui/Icon', () => ({
  AppIcon: (props: any) => React.createElement('app-icon', { 'data-name': props.name, 'data-color': props.color }),
}));

mock.module('components/ui/Icon', () => ({
  AppIcon: (props: any) => React.createElement('app-icon', { 'data-name': props.name, 'data-color': props.color }),
}));

mock.module('../components/ui/Icon', () => ({
  AppIcon: (props: any) => React.createElement('app-icon', { 'data-name': props.name, 'data-color': props.color }),
}));

const { buildMergedPatientVitalsSlice } = await import('../hooks/usePatientVitalsHistory');
const { default: PatientVitalsOverview } = await import('../components/vitals/PatientVitalsOverview');
const { default: PatientVitalsTrendChart } = await import('../components/vitals/PatientVitalsTrendChart');
const { default: PatientVitalsTableCompare } = await import('../components/vitals/PatientVitalsTableCompare');
const { default: PatientVitalsTimeline, formatLimbMeasurements } = await import(
  '../components/vitals/PatientVitalsTimeline'
);
const { default: PatientLabTrendsView } = await import('../components/clinical/PatientLabTrendsView');
const { default: PatientAssessmentMiniTrend } = await import(
  '../components/clinical/PatientAssessmentMiniTrend'
);
const { RecentVitalsGrid } = await import('../components/home/RecentVitalsGrid');
const {
  linking,
  parseVitalInitialMetricParam,
  parseVitalInitialViewParam,
} = await import('../navigation/linking');
const { default: VitalSignsScreen } = await import('../navigation/screens/profile/VitalSigns.screen');
const {
  default: ClinicalAssessmentsScreen,
  sanitizePatientClinicalAssessmentRows,
} = await import('../navigation/screens/profile/ClinicalAssessments.screen');

const APP_ROOT = join(import.meta.dir, '..');
const readApp = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Milestone M4: Patient App Clinical History & Analytics', () => {
  test('1. Dual-table vitals merge deduplicates synthetic ${patientId}_latest_* cache rows and merges clinic + self telemetry', () => {
    const clinicRows = [
      {
        id: 'vs-1',
        patientId: 'p-1',
        clinicId: 'c-1',
        measuredAt: '2026-11-10T09:00:00.000Z',
        bpSystolic: 124,
        bpDiastolic: 80,
        heartRateBpm: 74,
        weightKg: 68.5,
        bmi: 24.1,
        temperatureCelsius: 36.7,
        spO2Percent: 98,
        respiratoryRate: 16,
        fastingBloodGlucose: 95,
        takenBy: 'Nurse Joy',
        facility: null,
      },
    ];

    const telemetryRows = [
      {
        id: 'p-1_latest_2026-11-10T09:00:00.000Z',
        patientId: 'p-1',
        recordedAt: '2026-11-10T09:00:00.000Z',
        bpSystolic: 124,
        bpDiastolic: 80,
        heartRateBpm: 74,
        fastingBloodGlucose: 95,
        sleepDurationMinutes: null,
        deepSleepMinutes: null,
        source: 'Synced Vitals',
        serverId: 'p-1_latest_2026-11-10T09:00:00.000Z',
      },
      {
        id: 'tel-1',
        patientId: 'p-1',
        recordedAt: '2026-11-12T07:30:00.000Z',
        bpSystolic: 118,
        bpDiastolic: 76,
        heartRateBpm: 69,
        fastingBloodGlucose: 91,
        sleepDurationMinutes: 450,
        deepSleepMinutes: 120,
        source: 'Apple Health',
        serverId: 'tel-1',
      },
    ];

    const slice = buildMergedPatientVitalsSlice(clinicRows, telemetryRows, {
      resolveClinicName: (id) => (id === 'c-1' ? 'Makati Care Clinic' : undefined),
      referenceDate: Date.parse('2026-11-15T00:00:00.000Z'),
    });

    // Synthetic duplicate at 2026-11-10T09:00:00.000Z is stripped!
    expect(slice.allReadings.length).toBe(2);
    expect(slice.allReadings[0].id).toBe('tel-1');
    expect(slice.allReadings[0].isClinicVerified).toBe(false);
    expect(slice.allReadings[0].sourceKind).toBe('wearable');
    expect(slice.allReadings[0].sleepDurationMinutes).toBe(450);

    expect(slice.allReadings[1].id).toBe('vs-1');
    expect(slice.allReadings[1].isClinicVerified).toBe(true);
    expect(slice.allReadings[1].facilityName).toBe('Makati Care Clinic');

    // Source filtering
    const clinicOnly = buildMergedPatientVitalsSlice(clinicRows, telemetryRows, {
      sourceFilter: 'clinic',
      referenceDate: Date.parse('2026-11-15T00:00:00.000Z'),
    });
    expect(clinicOnly.filteredReadings.length).toBe(1);
    expect(clinicOnly.filteredReadings[0].isClinicVerified).toBe(true);

    const selfOnly = buildMergedPatientVitalsSlice(clinicRows, telemetryRows, {
      sourceFilter: 'self',
      referenceDate: Date.parse('2026-11-15T00:00:00.000Z'),
    });
    expect(selfOnly.filteredReadings.length).toBe(1);
    expect(selfOnly.filteredReadings[0].isClinicVerified).toBe(false);
  });

  test('2. Conditional pediatric growth & vision detection in merged vitals slice', () => {
    const adultSlice = buildMergedPatientVitalsSlice(
      [
        {
          id: 'vs-adult',
          measuredAt: '2026-11-10T09:00:00.000Z',
          bpSystolic: 118,
          bpDiastolic: 76,
          heartRateBpm: 72,
        },
      ],
      [],
    );
    expect(adultSlice.hasPediatricGrowth).toBe(false);
    expect(adultSlice.hasVisionAcuity).toBe(false);
    expect(adultSlice.availableMetrics).not.toContain('zScoreWeightForAge');

    const pediaSlice = buildMergedPatientVitalsSlice(
      [
        {
          id: 'vs-pedia',
          measuredAt: '2026-11-10T09:00:00.000Z',
          weightKg: 12.4,
          zScore: -0.4,
          headCircumferenceCm: 48.2,
          midUpperArmCircCm: 15.1,
          bodyLengthCm: 88,
          leftVisionAcuity: '20/20',
          rightVisionAcuity: '20/25',
        },
      ],
      [],
    );
    expect(pediaSlice.hasPediatricGrowth).toBe(true);
    expect(pediaSlice.hasVisionAcuity).toBe(true);
    expect(pediaSlice.availableMetrics).toContain('zScoreWeightForAge');
    expect(pediaSlice.availableMetrics).toContain('headCircumferenceCm');
  });

  test('3. PhilHealth PE code decoder replaces raw numeric codes with human-readable labels', () => {
    const exams = normalizePatientPhysicalExams(
      [
        {
          id: 'pe-1',
          clinicId: 'c-1',
          examDate: '2026-11-12T10:00:00.000Z',
          genSurveyId: '1',
          skinId: '1',
          heentId: '11',
          chestId: '6',
          heartId: '5',
          abdomenId: '7',
          neuroId: '6',
          guId: '1',
          rectalId: '1',
        },
        {
          id: 'pe-2',
          clinicId: 'c-1',
          examDate: '2026-11-14T10:00:00.000Z',
          genSurveyId: '2',
          genSurveyRem: 'Mild discomfort',
          chestId: '7',
          chestRem: 'Mild wheeze',
          heartId: '5',
        },
      ],
      (id) => (id === 'c-1' ? 'Quezon City Health Hub' : undefined),
    );

    expect(exams.length).toBe(2);
    // Newest first
    expect(exams[0].id).toBe('pe-2');
    expect(exams[0].clinicName).toBe('Quezon City Health Hub');
    expect(exams[0].generalSurvey.isNormal).toBe(false);
    expect(exams[0].isAllNormal).toBe(false);
    expect(exams[0].systems.find((s) => s.system === 'chest')?.isNormal).toBe(false);

    // All normal exam (system-specific normal codes: 11, 6, 5, 7, 6, 1)
    expect(exams[1].id).toBe('pe-1');
    expect(exams[1].isAllNormal).toBe(true);
    expect(exams[1].abnormalCount).toBe(0);
    expect(exams[1].generalSurvey.label).toBe(
      'Conscious, coherent, oriented, not in acute distress',
    );
    expect(exams[1].systems.every((s) => s.isNormal)).toBe(true);
  });

  test('4. Lab Biomarker Trends strictly gate on >= 2 numeric readings for the same analyte', () => {
    const singleReading = groupLabAnalyteTrends({
      patientLabResults: [
        {
          id: 'lab-1',
          testName: 'Hemoglobin A1c',
          componentParameter: 'HbA1c',
          resultValue: '6.1',
          unit: '%',
          referenceRange: '4.0-5.6',
          flag: 'High',
          dateResulted: '2026-10-01',
        },
      ],
    });
    expect(singleReading.filter((s) => s.hasPlottableTrend).length).toBe(0);

    const multiReading = groupLabAnalyteTrends({
      patientLabResults: [
        {
          id: 'lab-1',
          testName: 'Hemoglobin A1c',
          componentParameter: 'HbA1c',
          resultValue: '6.4',
          unit: '%',
          referenceRange: '4.0-5.6',
          flag: 'High',
          dateResulted: '2026-08-01',
          laboratory: 'Central Lab',
        },
        {
          id: 'lab-2',
          testName: 'Hemoglobin A1c',
          componentParameter: 'HbA1c',
          resultValue: '5.8',
          unit: '%',
          referenceRange: '4.0-5.6',
          flag: 'High',
          dateResulted: '2026-11-01',
          laboratory: 'Central Lab',
        },
        {
          id: 'lab-qual',
          testName: 'Urinalysis',
          componentParameter: 'Glucose',
          resultValue: 'Negative',
          dateResulted: '2026-11-01',
        },
      ],
    });
    const plottable = multiReading.filter((s) => s.hasPlottableTrend);
    expect(plottable.length).toBe(1);
    expect(plottable[0].analyteName).toBe('HbA1c');
    expect(plottable[0].points.length).toBe(2);
    expect(plottable[0].delta).toBe(-0.6);
  });

  test('5. Clinical Assessments structured formatting & conditional PHQ-9/GAD-7/C-SSRS mini-trend (<2 vs >=2)', () => {
    const singleMental = extractPatientClinicalAssessmentSummaries([
      {
        id: 'ca-1',
        assessmentType: 'PHQ9',
        date: '2026-10-01',
        scoresJson: JSON.stringify({ totalScore: 9 }),
        findingsJson: JSON.stringify({ recommendations: ['Follow up in 4 weeks'] }),
      },
      {
        id: 'ca-dental',
        assessmentType: 'DentalVisit',
        date: '2026-10-15',
        findingsJson: JSON.stringify({ oralHygiene: 'Good', cariesPresent: false }),
      },
    ]);
    expect(singleMental.cards.length).toBe(2);
    expect(singleMental.trendSeries.length).toBe(0);
    expect(singleMental.cards[0].keyFields.some((f) => f.label === 'Oral Hygiene')).toBe(true);

    const multiMental = extractPatientClinicalAssessmentSummaries([
      {
        id: 'ca-1',
        assessmentType: 'PHQ9',
        date: '2026-10-01',
        scoresJson: JSON.stringify({ totalScore: 12 }),
      },
      {
        id: 'ca-2',
        assessmentType: 'PHQ9',
        date: '2026-11-01',
        scoresJson: JSON.stringify({ totalScore: 6 }),
      },
      {
        id: 'ca-3',
        assessmentType: 'GAD7',
        date: '2026-11-01',
        scoresJson: JSON.stringify({ totalScore: 4 }),
      },
    ]);
    expect(multiMental.trendSeries.length).toBe(1);
    expect(multiMental.trendSeries[0].assessmentType).toBe('PHQ9');
    expect(multiMental.trendSeries[0].delta).toBe(-6);
  });

  test('6. SVG charts and Vitals Studio components render cleanly in both light and dark themes', () => {
    const sampleReadings: NormalizedVitalReading[] = [
      {
        id: 'r-2',
        recordedAt: '2026-11-14T08:00:00.000Z',
        timestampMs: Date.parse('2026-11-14T08:00:00.000Z'),
        sourceKind: 'wearable',
        sourceLabel: 'Apple Health',
        isPeriProcedural: false,
        isClinicVerified: false,
        systolicBp: 118,
        diastolicBp: 76,
        heartRateBpm: 70,
        bloodGlucoseMgDl: 92,
        bloodGlucoseContext: 'fasting',
        sleepDurationMinutes: 460,
        deepSleepMinutes: 130,
      },
      {
        id: 'r-1',
        recordedAt: '2026-11-10T09:00:00.000Z',
        timestampMs: Date.parse('2026-11-10T09:00:00.000Z'),
        sourceKind: 'clinic_vitals',
        sourceLabel: 'Clinic Verified',
        isPeriProcedural: false,
        isClinicVerified: true,
        facilityName: 'Manila Health Clinic',
        recordedBy: 'Nurse Joy',
        systolicBp: 128,
        diastolicBp: 82,
        heartRateBpm: 78,
        bloodGlucoseMgDl: 102,
        bloodGlucoseContext: 'fasting',
      },
    ];

    for (const theme of [lightTheme, darkTheme]) {
      currentTheme = theme;

      const overviewHtml = renderToStaticMarkup(
        React.createElement(PatientVitalsOverview, {
          readings: sampleReadings,
          insights: [
            {
              id: 'bp-ok',
              severity: 'routine',
              category: 'bp',
              metric: 'bloodPressure',
              title: 'Blood Pressure in Healthy Range',
              description: 'Latest reading is 118/76 mmHg.',
            },
          ],
          hasPediatricGrowth: false,
          hasVisionAcuity: false,
          onSelectMetric: () => {},
          onLogVitals: () => {},
        }),
      );
      expect(overviewHtml).toContain('Health Takeaways');
      expect(overviewHtml).toContain('<svg');

      const bpTrendHtml = renderToStaticMarkup(
        React.createElement(PatientVitalsTrendChart, {
          readings: sampleReadings,
          selectedMetric: 'bloodPressure',
          onSelectMetric: () => {},
          availableMetrics: ['bloodPressure', 'heartRateBpm', 'sleepDurationMinutes'],
          stats: {
            metric: 'bloodPressure',
            count: 2,
            latest: 118,
            previous: 128,
            min: 118,
            max: 128,
            mean: 123,
            delta: -10,
            inRangeCount: 1,
            inRangePercent: 50,
            trendDirection: 'down',
            latestRecordedAt: '2026-11-14T08:00:00.000Z',
            excludedPeriProceduralCount: 0,
          },
        }),
      );
      expect(bpTrendHtml).toContain('Blood Pressure Trend');
      expect(bpTrendHtml).toContain('<polyline');

      const sleepTrendHtml = renderToStaticMarkup(
        React.createElement(PatientVitalsTrendChart, {
          readings: sampleReadings,
          selectedMetric: 'sleepDurationMinutes',
          onSelectMetric: () => {},
          availableMetrics: ['bloodPressure', 'sleepDurationMinutes'],
          stats: {
            metric: 'sleepDurationMinutes',
            count: 1,
            latest: 460,
            previous: null,
            min: 460,
            max: 460,
            mean: 460,
            delta: null,
            inRangeCount: 1,
            inRangePercent: 100,
            trendDirection: 'insufficient',
            latestRecordedAt: '2026-11-14T08:00:00.000Z',
            excludedPeriProceduralCount: 0,
          },
        }),
      );
      expect(sleepTrendHtml).toContain('Sleep Duration Trend');
      expect(sleepTrendHtml).toContain('<rect');

      const tableHtml = renderToStaticMarkup(
        React.createElement(PatientVitalsTableCompare, {
          readings: sampleReadings,
        }),
      );
      expect(tableHtml).toContain('Target-Range Summary');
      expect(tableHtml).toContain('Compare Two Readings');
      expect(tableHtml).toContain('All Readings Table');

      const timelineHtml = renderToStaticMarkup(
        React.createElement(PatientVitalsTimeline, {
          readings: sampleReadings,
          onLogVitals: () => {},
        }),
      );
      expect(timelineHtml).toContain('Clinic Verified');
      expect(timelineHtml).toContain('Apple Health');
    }

    expect(formatLimbMeasurements(JSON.stringify({ leftThigh: 42 }))).toBe('Left Thigh: 42 cm');
  });

  test('7. Lab Trends & Mental Health Mini Trend SVG views render and respect empty gating', () => {
    currentTheme = lightTheme;
    const emptyMiniHtml = renderToStaticMarkup(
      React.createElement(PatientAssessmentMiniTrend, { seriesList: [] }),
    );
    expect(emptyMiniHtml).toBe('');

    const { trendSeries } = extractPatientClinicalAssessmentSummaries([
      { id: '1', assessmentType: 'PHQ9', date: '2026-10-01', scoresJson: '{"totalScore": 14}' },
      { id: '2', assessmentType: 'PHQ9', date: '2026-11-01', scoresJson: '{"totalScore": 7}' },
    ]);
    const miniHtml = renderToStaticMarkup(
      React.createElement(PatientAssessmentMiniTrend, { seriesList: trendSeries }),
    );
    expect(miniHtml).toContain('Wellbeing Score Progress');
    expect(miniHtml).toContain('<polyline');

    const labSeries = groupLabAnalyteTrends({
      patientLabResults: [
        {
          id: 'l1',
          testName: 'Lipid Panel',
          componentParameter: 'LDL Cholesterol',
          resultValue: '132',
          unit: 'mg/dL',
          referenceRange: '0-100',
          flag: 'High',
          dateResulted: '2026-09-01',
        },
        {
          id: 'l2',
          testName: 'Lipid Panel',
          componentParameter: 'LDL Cholesterol',
          resultValue: '98',
          unit: 'mg/dL',
          referenceRange: '0-100',
          flag: 'Normal',
          dateResulted: '2026-11-01',
        },
      ],
    }).filter((s) => s.hasPlottableTrend);

    const labHtml = renderToStaticMarkup(
      React.createElement(PatientLabTrendsView, { seriesList: labSeries }),
    );
    expect(labHtml).toContain('LDL Cholesterol');
    expect(labHtml).toContain('<polyline');
  });

  test('8. Entry points wiring: RecentVitalsGrid, Home, Profile, Records, MainStack & linking', () => {
    const pressedMetrics: string[] = [];
    const gridHtml = renderToStaticMarkup(
      React.createElement(RecentVitalsGrid, {
        vitals: {
          hasAnyReadings: true,
          lastRecordedAt: '2026-11-14T08:00:00.000Z',
          lastSource: 'Apple Health',
          heartRateBpm: 72,
          heartRateDeltaBpm: 1,
          heartRateSeries: [{ recordedAt: '2026-11-14T08:00:00.000Z', value: 72 }],
          systolicBp: 118,
          diastolicBp: 76,
          bloodPressureStatus: 'Optimal',
          bloodPressureSeries: [],
          fastingBloodGlucoseMgDl: 94,
          bloodGlucoseStatus: 'Normal',
          bloodGlucoseSeries: [],
          sleepDurationMinutes: 450,
          deepSleepMinutes: 120,
          sleepDeltaPercent: 5,
          sleepSeries: [{ recordedAt: '2026-11-14T08:00:00.000Z', value: 450 }],
        },
        onHistoryPress: () => pressedMetrics.push('history'),
        onConnectOrLogPress: () => pressedMetrics.push('connect'),
        onMetricPress: (metric) => pressedMetrics.push(metric),
      }),
    );
    expect(gridHtml).toContain('History');
    expect(gridHtml).toContain('118/76');

    const gridSrc = readApp('components/home/RecentVitalsGrid.tsx');
    expect(gridSrc.includes("handleTilePress('heartRateBpm')")).toBe(true);
    expect(gridSrc.includes("handleTilePress('bloodPressure')")).toBe(true);
    expect(gridSrc.includes("handleTilePress('bloodGlucoseMgDl')")).toBe(true);
    expect(gridSrc.includes("handleTilePress('sleepDurationMinutes')")).toBe(true);

    const homeNative = readApp('navigation/screens/Home.screen.tsx');
    const homeWeb = readApp('navigation/screens/Home.screen.web.tsx');
    expect(homeNative.includes("initialView: 'trends'")).toBe(true);
    expect(homeNative.includes('initialMetric: metric')).toBe(true);
    expect(homeWeb.includes("initialView: 'trends'")).toBe(true);
    expect(homeWeb.includes('initialMetric: metric')).toBe(true);

    const profileNative = readApp('navigation/screens/profile/Profile.screen.tsx');
    const profileWeb = readApp('navigation/screens/profile/Profile.screen.web.tsx');
    for (const pSrc of [profileNative, profileWeb]) {
      expect(pSrc.includes('title="Clinical Records & Trends"')).toBe(true);
      expect(pSrc.includes('title="Health Records"')).toBe(false);
      expect(pSrc.includes('patientVitalTelemetry')).toBe(true);
      expect(pSrc.includes('VitalSignsScreen')).toBe(true);
      expect(pSrc.includes('LabResultsScreen')).toBe(true);
      expect(pSrc.includes('PhysicalExamScreen')).toBe(true);
      expect(pSrc.includes('ClinicalAssessmentsScreen')).toBe(true);
      expect(pSrc.includes('NcdQuestionnaireScreen')).toBe(true);
    }

    const recordsSrc = readApp('navigation/screens/records/Records.screen.tsx');
    expect(recordsSrc.includes('Vitals Trends')).toBe(true);
    expect(recordsSrc.includes('Lab Trends')).toBe(true);
    expect(recordsSrc.includes('Physical Exams')).toBe(true);

    const linkingSrc = readApp('navigation/linking.ts');
    expect(linkingSrc.includes('profile/vital-signs')).toBe(true);
    expect(linkingSrc.includes('initialMetric')).toBe(true);
    expect(linkingSrc.includes('initialView')).toBe(true);
  });

  afterEach(() => {
    for (const key of Object.keys(mockTableRows)) {
      delete mockTableRows[key];
    }
    mockRouteParams = {};
    pressableRegistry.clear();
  });

  test('9. Regression: linking.ts and VitalSignsScreen safely sanitize invalid initialMetric and initialView params', async () => {
    expect(parseVitalInitialMetricParam('heartRateBpm')).toBe('heartRateBpm');
    expect(parseVitalInitialMetricParam('bogus_metric')).toBeUndefined();
    expect(parseVitalInitialMetricParam('painScore')).toBeUndefined();
    expect(parseVitalInitialMetricParam('toString')).toBeUndefined();

    expect(parseVitalInitialViewParam('trends')).toBe('trends');
    expect(parseVitalInitialViewParam('bogus_view')).toBeUndefined();

    const badState = getStateFromPath(
      '/profile/vital-signs?initialMetric=bogus_metric&initialView=bogus_view',
      linking.config as any,
    );
    const mainRoute = badState?.routes?.[0];
    const vitalRoute = mainRoute?.state?.routes?.find((r) => r.name === 'VitalSignsScreen');
    expect((vitalRoute?.params as any)?.initialMetric).toBeUndefined();
    expect((vitalRoute?.params as any)?.initialView).toBeUndefined();

    const goodState = getStateFromPath(
      '/profile/vital-signs?initialMetric=heartRateBpm&initialView=trends',
      linking.config as any,
    );
    const goodVitalRoute = goodState?.routes?.[0]?.state?.routes?.find(
      (r) => r.name === 'VitalSignsScreen',
    );
    expect((goodVitalRoute?.params as any)?.initialMetric).toBe('heartRateBpm');
    expect((goodVitalRoute?.params as any)?.initialView).toBe('trends');

    // Render PatientVitalsTrendChart directly with bogus selectedMetric — must fall back safely
    const bogusChartHtml = renderToStaticMarkup(
      React.createElement(PatientVitalsTrendChart, {
        readings: [
          {
            id: 'r-bp-1',
            recordedAt: '2026-11-10T09:00:00.000Z',
            timestampMs: Date.parse('2026-11-10T09:00:00.000Z'),
            sourceKind: 'clinic_vitals',
            sourceLabel: 'Clinic Verified',
            isPeriProcedural: false,
            isClinicVerified: true,
            systolicBp: 120,
            diastolicBp: 80,
          },
        ],
        selectedMetric: 'bogus_metric' as any,
        onSelectMetric: () => {},
        availableMetrics: ['bloodPressure'],
        stats: {
          metric: 'bloodPressure',
          count: 1,
          latest: 120,
          previous: null,
          min: 120,
          max: 120,
          mean: 120,
          delta: null,
          inRangeCount: 1,
          inRangePercent: 100,
          trendDirection: 'insufficient',
          latestRecordedAt: '2026-11-10T09:00:00.000Z',
          excludedPeriProceduralCount: 0,
        },
      }),
    );
    expect(bogusChartHtml).toContain('Blood Pressure Trend');

    // Mount VitalSignsScreen with bogus params — must not throw TypeError and must fall back cleanly
    mockTableRows.vital_signs = [
      {
        id: 'vs-bp-1',
        patientId: 'p-1',
        clinicId: 'c-1',
        measuredAt: '2026-11-10T09:00:00.000Z',
        bpSystolic: 120,
        bpDiastolic: 80,
      },
    ];
    mockTableRows.patient_vital_telemetry = [];
    mockRouteParams = { initialView: 'bogus_view', initialMetric: 'bogus_metric' };

    const container = (globalThis as any).document.createElement('div');
    const root: Root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(VitalSignsScreen, {
          route: {
            key: 'vs-key',
            name: 'VitalSignsScreen',
            params: { initialView: 'bogus_view' as any, initialMetric: 'bogus_metric' as any },
          } as any,
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    const screenText = collectDomText(container);
    expect(screenText).toContain('Vital Signs Studio');
    expect(screenText).toContain('Your Vital Snapshots');
    expect(screenText).toContain('120/80');

    // Also test bogus initialMetric with valid initialView: 'trends'
    await act(async () => {
      root.render(
        React.createElement(VitalSignsScreen, {
          route: {
            key: 'vs-key-2',
            name: 'VitalSignsScreen',
            params: { initialView: 'trends', initialMetric: 'bogus_metric' as any },
          } as any,
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    const trendText = collectDomText(container);
    expect(trendText).toContain('Blood Pressure Trend');

    await act(async () => {
      root.unmount();
    });
  });

  test('10. Regression: PatientVitalsTableCompare baseline picker steps cleanly down to index 0 (newest reading)', async () => {
    const threeReadings: NormalizedVitalReading[] = [
      {
        id: 'r-nov12',
        recordedAt: '2026-11-12T08:00:00.000Z',
        timestampMs: Date.parse('2026-11-12T08:00:00.000Z'),
        sourceKind: 'clinic_vitals',
        sourceLabel: 'Clinic Verified',
        isPeriProcedural: false,
        isClinicVerified: true,
        systolicBp: 118,
        diastolicBp: 76,
        heartRateBpm: 70,
      },
      {
        id: 'r-nov11',
        recordedAt: '2026-11-11T08:00:00.000Z',
        timestampMs: Date.parse('2026-11-11T08:00:00.000Z'),
        sourceKind: 'clinic_vitals',
        sourceLabel: 'Clinic Verified',
        isPeriProcedural: false,
        isClinicVerified: true,
        systolicBp: 122,
        diastolicBp: 80,
        heartRateBpm: 74,
      },
      {
        id: 'r-nov10',
        recordedAt: '2026-11-10T08:00:00.000Z',
        timestampMs: Date.parse('2026-11-10T08:00:00.000Z'),
        sourceKind: 'clinic_vitals',
        sourceLabel: 'Clinic Verified',
        isPeriProcedural: false,
        isClinicVerified: true,
        systolicBp: 130,
        diastolicBp: 84,
        heartRateBpm: 80,
      },
    ];

    const container = (globalThis as any).document.createElement('div');
    const root: Root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(PatientVitalsTableCompare, { readings: threeReadings }));
    });

    // Initially compares Nov 10 (idx 2) vs Nov 12 (idx 0)
    expect(collectDomText(container)).toContain('-12/-8 mmHg');
    expect(collectDomText(container)).toContain('-10 bpm');
    expect(pressableRegistry.get('Newer baseline reading')?.disabled).toBe(false);

    // Step 1: idx 2 -> idx 1 (Nov 11 vs Nov 12)
    await act(async () => {
      pressableRegistry.get('Newer baseline reading')?.onPress?.();
    });
    expect(collectDomText(container)).toContain('-4/-4 mmHg');
    expect(collectDomText(container)).toContain('-4 bpm');
    expect(pressableRegistry.get('Newer baseline reading')?.disabled).toBe(false);

    // Step 2: idx 1 -> idx 0 (Nov 12 vs Nov 12 -> 'No change' & '0/0 mmHg', button disabled)
    await act(async () => {
      pressableRegistry.get('Newer baseline reading')?.onPress?.();
    });
    const finalText = collectDomText(container);
    expect(finalText).toContain('0/0 mmHg');
    expect(finalText).toContain('No change');
    expect(pressableRegistry.get('Newer baseline reading')?.disabled).toBe(true);

    await act(async () => {
      root.unmount();
    });
  });

  test('11. Regression: Partial BP (systolicBp only) renders SVG systolic points and Avg (Sys) / Range (Sys) labels', () => {
    const partialSlice = buildMergedPatientVitalsSlice(
      [
        {
          id: 'vs-partial',
          measuredAt: '2026-11-10T09:00:00.000Z',
          bpSystolic: 120,
        },
      ],
      [],
    );

    expect(partialSlice.availableMetrics).toContain('bloodPressure');
    const partialStats = computeMetricSummaryStats(partialSlice.filteredReadings, 'bloodPressure');
    expect(partialStats.count).toBe(1);
    expect(partialStats.latest).toBe(120);

    const partialHtml = renderToStaticMarkup(
      React.createElement(PatientVitalsTrendChart, {
        readings: partialSlice.filteredReadings,
        selectedMetric: 'bloodPressure',
        onSelectMetric: () => {},
        availableMetrics: partialSlice.availableMetrics,
        stats: partialStats,
      }),
    );

    expect(partialHtml).toContain('<svg');
    expect(partialHtml).toContain('<circle');
    expect(partialHtml).not.toContain('No Blood Pressure Readings');
    expect(partialHtml).not.toContain('NaN');
    expect(partialHtml).toContain('120/—');
    expect(partialHtml).toContain('Avg (Sys)');
    expect(partialHtml).toContain('Range (Sys)');

    // Mixed series with a missing diastolic gap in the middle must render cleanly without NaN
    const mixedSlice = buildMergedPatientVitalsSlice(
      [
        { id: 'bp-1', measuredAt: '2026-11-10T09:00:00.000Z', bpSystolic: 124, bpDiastolic: 80 },
        { id: 'bp-2', measuredAt: '2026-11-11T09:00:00.000Z', bpSystolic: 130 },
        { id: 'bp-3', measuredAt: '2026-11-12T09:00:00.000Z', bpSystolic: 118, bpDiastolic: 76 },
      ],
      [],
    );
    const mixedHtml = renderToStaticMarkup(
      React.createElement(PatientVitalsTrendChart, {
        readings: mixedSlice.filteredReadings,
        selectedMetric: 'bloodPressure',
        onSelectMetric: () => {},
        availableMetrics: mixedSlice.availableMetrics,
        stats: computeMetricSummaryStats(mixedSlice.filteredReadings, 'bloodPressure'),
      }),
    );
    expect(mixedHtml).toContain('<polyline');
    expect(mixedHtml).not.toContain('NaN');
  });

  test('12. Regression: ClinicalAssessmentsScreen formats array-of-objects in findingsJson without [object Object]', async () => {
    const rawAssessmentRows = [
      {
        id: 'ca-edge-1',
        patientId: 'p-1',
        assessmentType: 'DentalVisit',
        date: '2026-11-01',
        findingsJson: JSON.stringify({
          lesions: [{ site: 'buccal', size: '2mm' }],
          recommendations: [{ action: 'Follow up', timing: '2 weeks' }],
          oralHygiene: 'Good',
        }),
        scoresJson: JSON.stringify({ totalScore: 3 }),
      },
    ];

    const sanitized = sanitizePatientClinicalAssessmentRows(rawAssessmentRows);
    const summary = extractPatientClinicalAssessmentSummaries(sanitized);
    expect(summary.cards.length).toBe(1);
    const lesionField = summary.cards[0].keyFields.find((f) => f.label === 'Lesions');
    expect(lesionField?.value).toBe('Site: buccal, Size: 2mm');
    expect(lesionField?.value).not.toContain('[object Object]');
    expect(summary.cards[0].recommendations[0]).toBe('Action: Follow up, Timing: 2 weeks');

    mockTableRows.clinical_assessments = rawAssessmentRows;
    const container = (globalThis as any).document.createElement('div');
    const root: Root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(ClinicalAssessmentsScreen));
      await Promise.resolve();
      await Promise.resolve();
    });

    const renderedText = collectDomText(container);
    expect(renderedText).toContain('Site: buccal, Size: 2mm');
    expect(renderedText).toContain('Action: Follow up, Timing: 2 weeks');
    expect(renderedText).not.toContain('[object Object]');

    await act(async () => {
      root.unmount();
    });
  });
});
