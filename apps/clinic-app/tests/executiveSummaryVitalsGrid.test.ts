import { describe, expect, test, mock } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

const createMockComponent = (name: string) => {
  const Comp = ({ children, accessibilityLabel, accessibilityRole, testID }: any) =>
    React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
      },
      children
    );
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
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
  Dimensions: {
    get: () => ({ width: 1440, height: 900 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1440, height: 900 }),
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
    sequence: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb() }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
  Alert: { alert: () => {} },
}));

mock.module('expo-crypto', () => ({
  randomUUID: () => 'mock-uuid-' + Math.random().toString(36).substring(2, 9),
}));

mock.module('react-native-svg', () => ({
  Svg: createMockComponent('Svg'),
  Path: createMockComponent('Path'),
  Circle: createMockComponent('Circle'),
  Rect: createMockComponent('Rect'),
  Line: createMockComponent('Line'),
  default: createMockComponent('Svg'),
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
  Polyline: createMockComponent('Polyline'),
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const {
  default: ExecutiveSummaryTab,
  SUMMARY_VITALS_FOUR_COL_MIN_WIDTH,
  QUADRANT_FOUR_COL_MIN_WIDTH,
  QUADRANT_TWO_COL_MIN_WIDTH,
  buildSummaryVitalTiles,
  resolveSummaryVitalsColumns,
  resolveQuadrantColumns,
  chunkIntoRows,
} = await import('../components/chart/ExecutiveSummaryTab');

const { default: SplitPaneChartLayout } = await import(
  '../components/chart/layouts/SplitPaneChartLayout'
);

const mockPatient: any = {
  id: 'pat-353',
  patientCode: 'PAT-2026-0353',
  firstName: 'Juan',
  lastName: 'Dela Cruz',
  fullName: 'Juan Dela Cruz',
  sex: 'Male',
  age: 34,
  dateOfBirth: '1992-05-10',
  verificationStatus: 'Verified',
};

const fullVitals: any = {
  id: 'v-353',
  queueItemId: 'q-353',
  patientId: 'pat-353',
  recordedAt: '2026-12-03T08:30:00Z',
  systolicBp: 120,
  diastolicBp: 80,
  heartRateBpm: 72,
  temperatureCelsius: 37,
  oxygenSaturationPercent: 98,
  respiratoryRateBreathsPerMin: 16,
  weightKg: 70,
  heightCm: 175,
  bmi: 22.86,
};

const mockChart: any = {
  patientId: 'pat-353',
  totalVisits: 3,
  consultations: [],
  vitalsHistory: [fullVitals],
  proceduresHistory: [],
  labOrdersHistory: [
    {
      id: 'lab-1',
      orderNumber: 'V1-ECG-3',
      status: 'Completed',
      items: [{ testName: '12 Lead ECG' }],
    },
  ],
  invoicesHistory: [],
  problems: [],
  allergies: [],
};

describe('Issue 353: ExecutiveSummaryTab complete vitals and symmetrical grid alignment', () => {
  test('buildSummaryVitalTiles returns all 8 vitals in canonical order with BMI fallback and placeholders', () => {
    const completeTiles = buildSummaryVitalTiles(fullVitals);
    expect(completeTiles).toEqual([
      { key: 'bp', label: 'BP (mmHg)', value: '120/80' },
      { key: 'hr', label: 'HR (bpm)', value: '72' },
      { key: 'temp', label: 'Temp (°C)', value: '37°C' },
      { key: 'spo2', label: 'SpO2 (%)', value: '98%' },
      { key: 'rr', label: 'RR (cpm)', value: '16' },
      { key: 'bmi', label: 'BMI (kg/m²)', value: '22.86' },
      { key: 'weight', label: 'Weight', value: '70 kg' },
      { key: 'height', label: 'Height', value: '175 cm' },
    ]);

    const derivedBmiTiles = buildSummaryVitalTiles({
      ...fullVitals,
      bmi: undefined,
    });
    expect(derivedBmiTiles.find((t) => t.key === 'bmi')?.value).toBe('22.86');

    const partialTiles = buildSummaryVitalTiles({
      ...fullVitals,
      systolicBp: undefined,
      diastolicBp: undefined,
      respiratoryRateBreathsPerMin: undefined,
      weightKg: undefined,
      heightCm: undefined,
      bmi: undefined,
    });
    expect(partialTiles.find((t) => t.key === 'bp')?.value).toBe('—');
    expect(partialTiles.find((t) => t.key === 'rr')?.value).toBe('—');
    expect(partialTiles.find((t) => t.key === 'bmi')?.value).toBe('—');
    expect(partialTiles.find((t) => t.key === 'weight')?.value).toBe('—');
    expect(partialTiles.find((t) => t.key === 'height')?.value).toBe('—');
  });

  test('resolveSummaryVitalsColumns only selects even divisors of 8 (2x4 or 4x2) with zero orphan rows', () => {
    const tiles = buildSummaryVitalTiles(fullVitals);

    for (const width of [0, 200, 237, 297, SUMMARY_VITALS_FOUR_COL_MIN_WIDTH - 1]) {
      const cols = resolveSummaryVitalsColumns(width);
      expect(cols).toBe(2);
      const rows = chunkIntoRows(tiles, cols);
      expect(rows.length).toBe(4);
      expect(rows.every((row) => row.length === 2)).toBe(true);
    }

    for (const width of [SUMMARY_VITALS_FOUR_COL_MIN_WIDTH, 357, 433, 520]) {
      const cols = resolveSummaryVitalsColumns(width);
      expect(cols).toBe(4);
      const rows = chunkIntoRows(tiles, cols);
      expect(rows.length).toBe(2);
      expect(rows.every((row) => row.length === 4)).toBe(true);
      expect(rows[0].map((t) => t.key)).toEqual(['bp', 'hr', 'temp', 'spo2']);
      expect(rows[1].map((t) => t.key)).toEqual(['rr', 'bmi', 'weight', 'height']);
    }
  });

  test('resolveQuadrantColumns yields even row layouts (4x1, 2x2, or 1x4) without 3+1 orphan quadrant', () => {
    const fourCards = ['problems', 'allergies', 'medications', 'vitals-labs'];

    expect(resolveQuadrantColumns(QUADRANT_FOUR_COL_MIN_WIDTH)).toBe(4);
    expect(chunkIntoRows(fourCards, resolveQuadrantColumns(1090)).map((r) => r.length)).toEqual([4]);

    expect(resolveQuadrantColumns(QUADRANT_FOUR_COL_MIN_WIDTH - 1)).toBe(2);
    expect(resolveQuadrantColumns(930)).toBe(2);
    expect(resolveQuadrantColumns(QUADRANT_TWO_COL_MIN_WIDTH)).toBe(2);
    expect(chunkIntoRows(fourCards, resolveQuadrantColumns(930)).map((r) => r.length)).toEqual([2, 2]);

    expect(resolveQuadrantColumns(QUADRANT_TWO_COL_MIN_WIDTH - 1)).toBe(1);
    expect(chunkIntoRows(fourCards, resolveQuadrantColumns(390)).map((r) => r.length)).toEqual([
      1, 1, 1, 1,
    ]);
  });

  test('ExecutiveSummaryTab and SplitPaneChartLayout render all 8 vitals in Vitals & Lab Status', () => {
    const summaryMarkup = renderToStaticMarkup(
      React.createElement(ExecutiveSummaryTab, {
        patient: mockPatient,
        chart: mockChart,
        onNavigateTab: () => {},
      })
    );

    for (const expected of [
      'data-testid="summary-vitals-mini-grid"',
      'aria-label="Open full vitals history"',
      'Full Vitals',
      'Full Labs',
      'BP (mmHg)',
      '120/80',
      'HR (bpm)',
      '72',
      'Temp (°C)',
      '37°C',
      'SpO2 (%)',
      '98%',
      'RR (cpm)',
      '16',
      'BMI (kg/m²)',
      '22.86',
      'Weight',
      '70 kg',
      'Height',
      '175 cm',
    ]) {
      expect(summaryMarkup).toContain(expected);
    }

    const splitPaneMarkup = renderToStaticMarkup(
      React.createElement(SplitPaneChartLayout, {
        patient: mockPatient,
        patientChart: mockChart,
        activeTab: 'summary',
        currentLayout: 'split',
        onTabChange: () => {},
        onClose: () => {},
        onSwitchLayout: () => {},
      })
    );

    expect(splitPaneMarkup).toContain('Vitals &amp; Lab Status');
    expect(splitPaneMarkup).toContain('RR (cpm)');
    expect(splitPaneMarkup).toContain('BMI (kg/m²)');
    expect(splitPaneMarkup).toContain('22.86');
    expect(splitPaneMarkup).toContain('70 kg');
    expect(splitPaneMarkup).toContain('175 cm');
  });

  test('ExecutiveSummaryTab preserves empty state when no vitals are recorded', () => {
    const emptyMarkup = renderToStaticMarkup(
      React.createElement(ExecutiveSummaryTab, {
        patient: mockPatient,
        chart: { ...mockChart, vitalsHistory: [] },
        onNavigateTab: () => {},
      })
    );
    expect(emptyMarkup).toContain('No vitals recorded for today.');
    expect(emptyMarkup).not.toContain('data-testid="summary-vitals-mini-grid"');
  });
});
