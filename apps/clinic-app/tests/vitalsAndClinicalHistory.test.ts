import { describe, expect, test, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

const capturedPressables: Array<{
  accessibilityLabel?: string;
  testID?: string;
  title?: string;
  onPress?: () => void;
}> = [];

const createMockComponent = (name: string) => {
  const Comp = ({
    children,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    testID,
    onPress,
    placeholder,
    title,
  }: any) => {
    if (name === 'Pressable' && onPress) {
      capturedPressables.push({ accessibilityLabel, testID, title, onPress });
    }
    return React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(accessibilityState?.selected !== undefined
          ? { 'aria-selected': String(accessibilityState.selected) } : {}),
        ...(placeholder ? { 'data-placeholder': placeholder } : {}),
        ...(onPress ? { onClick: onPress } : {}),
      },
      title ?? null,
      placeholder ?? null,
      children
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFill: {} },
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
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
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

const createSvgMockComponent = (tag: string) => {
  const Comp = ({ children, testID, ...props }: any) =>
    React.createElement(
      tag,
      {
        ...props,
        ...(testID ? { 'data-testid': testID } : {}),
      },
      children
    );
  Comp.displayName = `MockSvg_${tag}`;
  return Comp;
};

mock.module('react-native-svg', () => ({
  Svg: createSvgMockComponent('svg'),
  Path: createSvgMockComponent('path'),
  Circle: createSvgMockComponent('circle'),
  Rect: createSvgMockComponent('rect'),
  Line: createSvgMockComponent('line'),
  Polyline: createSvgMockComponent('polyline'),
  Defs: createSvgMockComponent('defs'),
  LinearGradient: createSvgMockComponent('linearGradient'),
  Stop: createSvgMockComponent('stop'),
  G: createSvgMockComponent('g'),
  Text: createSvgMockComponent('text'),
  default: createSvgMockComponent('svg'),
}));

mock.module('../components/ui/Icon', () => {
  const MockIcon = ({ name }: any) => React.createElement('span', { 'data-icon': name });
  return {
    default: MockIcon,
    Icon: MockIcon,
    IconSlot: ({ icon }: any) => (icon ? React.createElement('span', { 'data-icon': icon }) : null),
    resolveIconName: (n: any) => n ?? null,
    ICONS: { heartPulse: MockIcon, activity: MockIcon, stethoscope: MockIcon, chart: MockIcon },
  };
});

mock.module('expo-crypto', () => ({
  randomUUID: () => 'mock-uuid-1234',
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

mock.module('../utils/useBreakpoint', () => ({
  useBreakpoint: () => ({
    width: 1280,
    height: 800,
    isCompact: false,
    isWorkstation: true,
    isDesktop: true,
    isWide: false,
  }),
}));

const sharedSafe = await import('@shared/safe');
const { theme } = await import('../constants/theme');
const { buildCleanNumericTicks } = await import('../hooks/useResolvedThemeColors');
const { buildVitalsFlowsheetPdfHtml } = await import('../utils/vitalsFlowsheetHtml');
const printHelperNative = await import('../utils/printHelper');
const printHelperWeb = await import('../utils/printHelper.web');

const {
  CHART_TABS,
  CHART_TAB_LABELS,
  PatientChartModal,
  PatientSummarySpine,
  CenteredModalChartLayout,
  SlideOverDrawerChartLayout,
  SplitPaneChartLayout,
  ExecutiveSummaryTab,
  DiagnosticLabTab,
  HealthProfilesTab,
  CardiometabolicRiskTab,
  EncountersTimelineTab,
  VitalsHistoryTab,
  VitalsInsightsGrid,
  VitalsTrendChart,
  VitalsFlowsheetView,
  VitalsRangesCompareView,
  VitalsTimelineView,
  VitalReadingDetailDrawer,
  PhysicalExamHistoryView,
  RosHistoryView,
  LabAndNcdTrendsView,
  SpecialtyHistoryView,
  evaluateBloodPressure,
  evaluateHeartRate,
  evaluateRespiratoryRate,
  evaluateTemperature,
  evaluateOxygenSat,
  formatVitalsRecordedTimestamp,
} = await import('../components/chart');
const { clinicService } = await import('../services/clinicService');
const { default: NursePreAssessmentCard } = await import('../components/consultation/NursePreAssessmentCard');
const { default: ChartTabContentView } = await import('../components/chart/ChartTabContentView');
const { default: EditVitalsModal } = await import('../components/consultation/EditVitalsModal');

import type {
  ClinicPatient,
  PatientChart,
  TriageVitals,
  ConsultationRecord,
  ClinicLabOrderRecord,
  NcdRiskAssessment,
  PatientPhysicalExamDto,
  ClinicProcedureRecord,
} from '../services/clinicService';

// ---------------------------------------------------------------------------
// Realistic Clinical Fixtures
// ---------------------------------------------------------------------------

const mockPatient: ClinicPatient = {
  id: 'pat-vitals-001',
  clinicId: 'clinic-1',
  tenantId: 'tenant-1',
  patientCode: 'CE-2026-0042',
  fullName: 'Elena Reyes',
  firstName: 'Elena',
  lastName: 'Reyes',
  dateOfBirth: '1988-05-12',
  age: 38,
  sex: 'Female',
  contactNumber: '09171234567',
  verificationStatus: 'Verified',
  bloodType: 'O+',
  createdAtUtc: '2026-01-10T08:00:00Z',
  updatedAtUtc: '2026-10-20T08:00:00Z',
};

const triageVitals1: TriageVitals = {
  id: 'v-triage-1',
  clinicId: 'clinic-1',
  queueItemId: 'q-1',
  consultationEncounterId: 'enc-1',
  recordedByNurseName: 'Nurse Ana Santos',
  recordedAt: '2026-08-01T09:00:00Z',
  systolicBp: 118,
  diastolicBp: 76,
  heartRateBpm: 72,
  temperatureCelsius: 36.6,
  respiratoryRateBreathsPerMin: 16,
  oxygenSaturationPercent: 99,
  heightCm: 160,
  weightKg: 62,
  bmi: 24.2,
  painScore: 2,
  bloodGlucoseRandomMgDl: 102,
  visualAcuityRight: '20/20',
  visualAcuityLeft: '20/25',
  visionBothEyes: '20/20',
  visionCorrectedRight: '20/20',
  visionCorrectedLeft: '20/20',
  nearVisionBoth: 'J1',
  visualAcuityRemarks: 'Clear with corrective lenses',
  chiefComplaint: 'Routine wellness check',
  preAssessmentNotes: 'Alert and oriented',
  homeInstructions: 'Maintain hydration and balanced diet',
  dispensedItems: [{ itemName: 'Paracetamol 500mg', quantity: 10, unit: 'tab' }],
};

const triageVitals2: TriageVitals = {
  id: 'v-triage-2',
  clinicId: 'clinic-1',
  queueItemId: 'q-2',
  consultationEncounterId: 'enc-2',
  recordedByNurseName: 'Nurse Bea Cruz',
  recordedAt: '2026-10-15T10:30:00Z',
  systolicBp: 146,
  diastolicBp: 94,
  heartRateBpm: 88,
  temperatureCelsius: 37.8,
  respiratoryRateBreathsPerMin: 20,
  oxygenSaturationPercent: 97,
  heightCm: 160,
  weightKg: 64,
  bmi: 25.0,
  painScore: 6,
  bloodGlucoseRandomMgDl: 158,
  visualAcuityRight: '20/30',
  visualAcuityLeft: '20/30',
  visionBothEyes: '20/25',
  chiefComplaint: 'Persistent headache and mild fever',
  triageAcuityReason: 'Elevated BP on arrival',
};

const physicalExamsFixture: PatientPhysicalExamDto[] = [
  {
    id: 'pe-1',
    patientId: 'pat-vitals-001',
    consultationEncounterId: 'enc-1',
    examDate: '2026-08-01T09:15:00Z',
    examinedByStaffName: 'Dr. Marco Diaz',
    generalSurveyId: '1',
    generalSurveyStatus: 'Awake and alert',
    skinId: '1',
    heentId: '11',
    chestId: '6',
    heartId: '5',
    abdomenId: '7',
    neuroId: '6',
    guId: '1',
    rectalId: '1',
    findings: [
      { id: 'f-1', system: 'chest', finding: 'Essentially normal', isNormal: true, philHealthFindingCode: '6' },
      { id: 'f-2', system: 'heent', finding: 'Essentially normal', isNormal: true, philHealthFindingCode: '11' },
    ],
  },
  {
    id: 'pe-2',
    patientId: 'pat-vitals-001',
    consultationEncounterId: 'enc-2',
    examDate: '2026-10-15T10:45:00Z',
    examinedByStaffName: 'Dr. Marco Diaz',
    generalSurveyId: '1',
    generalSurveyStatus: 'Awake and alert',
    skinId: '1',
    heentId: '11',
    chestId: '5',
    heartId: '5',
    abdomenId: '9',
    neuroId: '6',
    guId: '1',
    rectalId: '1',
    chestRemarks: 'Mild expiratory wheeze on right base',
    abdomenRemarks: 'Mild epigastric tenderness',
    findings: [
      {
        id: 'f-3',
        system: 'chest',
        finding: 'Wheezes',
        bodySite: 'Right lower lung field',
        laterality: 'Right',
        isNormal: false,
        philHealthFindingCode: '5',
      },
      {
        id: 'f-4',
        system: 'abdomen',
        finding: 'Abdominal tenderness',
        bodySite: 'Epigastrium',
        isNormal: false,
        philHealthFindingCode: '9',
      },
    ],
  },
];

const consultationsFixture: ConsultationRecord[] = [
  {
    id: 'enc-1',
    patientId: 'pat-vitals-001',
    doctorId: 'doc-1',
    doctorName: 'Dr. Marco Diaz',
    encounterDate: '2026-08-01T09:15:00Z',
    status: 'Signed',
    chiefComplaint: 'Annual checkup',
    assessment: 'Routine wellness',
    plan: 'Continue healthy diet',
    bpMonitoringLogs: [
      { id: 'bp-log-1', recordedAt: '2026-08-15T08:00:00Z', systolic: 122, diastolic: 78, pulseBpm: 70, location: 'Clinic', arm: 'Left' },
    ],
    reviewOfSystemsItems: [
      { id: 'ros-1', system: 'Neurological', symptomCode: 'HEADACHE', symptomLabel: 'Headache', status: 'Normal', isPertinentPositive: false },
      { id: 'ros-2', system: 'Respiratory', symptomCode: 'COUGH', symptomLabel: 'Dry cough', status: 'PertinentPositive', isPertinentPositive: true, painSite: 'Throat', remarks: 'Mild morning cough' },
    ],
    obGyneExam: {
      id: 'ob-1',
      gravida: 2,
      para: 1,
      gestationalAgeWeeks: 24,
      fundicHeightCm: 24,
      fetalHeartToneBpm: 142,
      fetalPresentation: 'Cephalic',
      edemaStatus: 'None',
    },
    pediatricMilestones: [
      {
        id: 'ped-1',
        milestoneVisitAge: '18 months',
        grossMotorStatus: 'Age Appropriate',
        fineMotorStatus: 'Age Appropriate',
        languageStatus: 'Delayed',
        cognitiveStatus: 'Age Appropriate',
        socialEmotionalStatus: 'Age Appropriate',
        dangerSigns: ['Speech delay'],
      },
    ],
    adolescentAssessment: {
      id: 'ado-1',
      tannerStage: 3,
      smrBreastRating: 'SMR 3',
      remarks: 'Appropriate pubertal progression',
    },
    headsssAssessments: [
      { id: 'hd-1', domain: 'Home', assessmentText: 'Supportive household', hasRedFlags: false },
      {
        id: 'hd-2',
        domain: 'SuicideDepression',
        assessmentText: 'Reports persistent low mood',
        hasRedFlags: true,
        redFlags: ['Persistent sadness'],
      },
    ],
  },
  {
    id: 'enc-2',
    patientId: 'pat-vitals-001',
    doctorId: 'doc-1',
    doctorName: 'Dr. Marco Diaz',
    encounterDate: '2026-10-15T10:45:00Z',
    status: 'Signed',
    chiefComplaint: 'Headache and wheezing',
    assessment: 'Stage 2 Hypertension; Acute bronchitis',
    plan: 'Start antihypertensive monitoring',
    reviewOfSystemsItems: [
      { id: 'ros-3', system: 'Neurological', symptomCode: 'HEADACHE', symptomLabel: 'Headache', status: 'PertinentPositive', isPertinentPositive: true, painSite: 'Frontal', remarks: 'Throbbing' },
      { id: 'ros-4', system: 'Respiratory', symptomCode: 'COUGH', symptomLabel: 'Dry cough', status: 'PertinentPositive', isPertinentPositive: true },
    ],
    obGyneExam: {
      id: 'ob-2',
      gravida: 2,
      para: 1,
      gestationalAgeWeeks: 32,
      fundicHeightCm: 31,
      fetalHeartToneBpm: 148,
      fetalPresentation: 'Cephalic',
    },
  },
];

const proceduresFixture: ClinicProcedureRecord[] = [
  {
    id: 'proc-1',
    patientId: 'pat-vitals-001',
    procedureName: 'Nebulization Therapy',
    category: 'Respiratory',
    scheduledAt: '2026-10-15T11:00:00Z',
    performedAt: '2026-10-15T11:10:00Z',
    performedByStaffName: 'Nurse Ana Santos',
    status: 'Completed',
    preProcedureVitalsJson: JSON.stringify({ systolicBp: 150, diastolicBp: 95, heartRateBpm: 112, oxygenSaturationPercent: 91 }),
    postProcedureVitalsJson: JSON.stringify({ systolicBp: 132, diastolicBp: 84, heartRateBpm: 124, oxygenSaturationPercent: 98 }),
  },
];

const labOrdersFixture: ClinicLabOrderRecord[] = [
  {
    id: 'lab-1',
    patientId: 'pat-vitals-001',
    orderNumber: 'LAB-2026-101',
    orderDate: '2026-08-01T10:00:00Z',
    status: 'Completed',
    items: [{ id: 'li-1', testName: 'HbA1c', category: 'Chemistry', diagnosticFee: 450, isDoneOutsideFacility: false }],
    observations: [
      {
        id: 'obs-1',
        labOrderId: 'lab-1',
        analyteCode: '4548-4',
        analyteName: 'HbA1c',
        valueText: '6.1',
        numericValue: 6.1,
        unit: '%',
        referenceRangeLow: 4.0,
        referenceRangeHigh: 5.6,
        abnormalFlag: 'H',
        isCriticalPanic: false,
      },
    ],
  },
  {
    id: 'lab-2',
    patientId: 'pat-vitals-001',
    orderNumber: 'LAB-2026-205',
    orderDate: '2026-10-15T11:30:00Z',
    status: 'Completed',
    items: [{ id: 'li-2', testName: 'HbA1c', category: 'Chemistry', diagnosticFee: 450, isDoneOutsideFacility: false }],
    observations: [
      {
        id: 'obs-2',
        labOrderId: 'lab-2',
        analyteCode: '4548-4',
        analyteName: 'HbA1c',
        valueText: '7.4',
        numericValue: 7.4,
        unit: '%',
        referenceRangeLow: 4.0,
        referenceRangeHigh: 5.6,
        abnormalFlag: 'HH',
        isCriticalPanic: true,
      },
    ],
  },
];

const ncdAssessmentsFixture: NcdRiskAssessment[] = [
  {
    id: 'ncd-1',
    patientId: 'pat-vitals-001',
    assessmentDate: '2026-08-01',
    riskBand: 'BandB',
    calculatedRiskScorePercent: 14,
    fastingBloodSugarMgDl: 110,
    totalCholesterolMgDl: 195,
    eatsProcessedFoodWeekly: true,
    physicalActivityAtLeast150MinsWeekly: false,
    smokingStatus: 'Current',
    isDeleted: false,
    createdAt: '2026-08-01T09:30:00Z',
  },
  {
    id: 'ncd-2',
    patientId: 'pat-vitals-001',
    assessmentDate: '2026-10-15',
    riskBand: 'BandC',
    calculatedRiskScorePercent: 22,
    fastingBloodSugarMgDl: 132,
    totalCholesterolMgDl: 228,
    eatsProcessedFoodWeekly: false,
    physicalActivityAtLeast150MinsWeekly: true,
    smokingStatus: 'Former',
    isDeleted: false,
    createdAt: '2026-10-15T11:00:00Z',
  },
];

const richPatientChart: PatientChart = {
  patientId: 'pat-vitals-001',
  patientName: 'Elena Reyes',
  totalVisits: 2,
  vitalsHistory: [triageVitals2, triageVitals1],
  consultations: consultationsFixture,
  draftConsultations: [],
  healthScreenings: [
    {
      id: 'hs-1',
      patientId: 'pat-vitals-001',
      screeningType: 'YakapFpe',
      status: 'Completed',
      screeningDate: '2026-09-01T08:00:00Z',
    },
  ],
  labOrdersHistory: labOrdersFixture,
  proceduresHistory: proceduresFixture,
  immunizations: [],
  problems: [],
  allergies: [],
  activePrescriptions: [],
  surgicalHistories: [],
  attachments: [],
  medicalCertificates: [],
  referralLetters: [],
  physicalExams: physicalExamsFixture,
  latestPhysicalExam: physicalExamsFixture[1],
  ncdAssessmentsHistory: ncdAssessmentsFixture,
  latestNcdAssessment: ncdAssessmentsFixture[1],
};

// ---------------------------------------------------------------------------
// 1. Vitals Views & Domain Sub-Sections
// ---------------------------------------------------------------------------

describe('Milestone M3 Clinic App — Vitals & Clinical History Suite', () => {
  test('1.1 VitalsHistoryTab handles Loading, Error, Empty, and Active states', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, { patient: mockPatient, loading: true })
    );
    expect(loadingHtml).toContain('data-component="View"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, {
        patient: mockPatient,
        error: 'Network timeout',
        onRetry: () => {},
      })
    );
    expect(errorHtml).toContain('Unable to Load Vitals &amp; Exams');
    expect(errorHtml).toContain('Network timeout');
    expect(errorHtml).toContain('Retry');

    const emptyHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, {
        patient: mockPatient,
        patientChart: { ...richPatientChart, vitalsHistory: [], consultations: [], proceduresHistory: [] },
        onPressRecordVitals: () => {},
      })
    );
    expect(emptyHtml).toContain('No Vitals Recorded Yet');
    expect(emptyHtml).toContain('Record Vitals');
  });

  test('1.2 VitalsHistoryTab renders domain sub-sections conditionally and hides ROS/Specialty when absent', () => {
    const fullHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, {
        patient: mockPatient,
        patientChart: richPatientChart,
      })
    );
    expect(fullHtml).toContain('Vitals');
    expect(fullHtml).toContain('Physical Exam');
    expect(fullHtml).toContain('ROS &amp; Symptoms');
    expect(fullHtml).toContain('Labs &amp; NCD');
    expect(fullHtml).toContain('Specialty');
    expect(fullHtml).toContain('Procedures (Pre/Post)');

    const minimalHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, {
        patient: mockPatient,
        patientChart: {
          ...richPatientChart,
          consultations: [],
          labOrdersHistory: [],
          ncdAssessmentsHistory: [],
          latestNcdAssessment: undefined,
        },
      })
    );
    expect(minimalHtml).toContain('Vitals');
    expect(minimalHtml).toContain('Physical Exam');
    expect(minimalHtml).not.toContain('ROS &amp; Symptoms');
    expect(minimalHtml).not.toContain('Labs &amp; NCD');
    expect(minimalHtml).not.toContain('Specialty');
  });

  test('1.3 All 5 Vitals views render cleanly (InsightsGrid, TrendChart, Flowsheet, RangesCompare, Timeline) & Drawer', () => {
    const allReadings = sharedSafe.normalizeClinicVitalsTimeline(
      richPatientChart.vitalsHistory ?? [],
      richPatientChart.consultations ?? [],
      richPatientChart.proceduresHistory ?? [],
      { includePeriProcedural: true }
    );
    const insights = sharedSafe.generateVitalsInsights(allReadings, {
      audience: 'clinician',
      ageYears: 38,
      includePeriProcedural: false,
    });

    const gridHtml = renderToStaticMarkup(
      React.createElement(VitalsInsightsGrid, {
        readings: allReadings,
        allReadings,
        insights,
        ageYears: 38,
        includePeriProcedural: false,
        onSelectMetricTrend: () => {},
        onSelectReading: () => {},
      })
    );
    expect(gridHtml).toContain('Visual Acuity');
    expect(gridHtml).toContain('20/25');
    expect(gridHtml).toContain('Blood Pressure');
    expect(gridHtml).toContain('<path');
    expect(gridHtml).not.toMatch(/\bNaN\b/);
    expect(gridHtml).not.toMatch(/Infinity/);

    const trendHtml = renderToStaticMarkup(
      React.createElement(VitalsTrendChart, {
        readings: allReadings,
        selectedMetric: 'bloodPressure',
        onSelectMetric: () => {},
        includePeriProcedural: false,
        ageYears: 38,
      })
    );
    expect(trendHtml).toContain('Blood Pressure');
    expect(trendHtml).toContain('In Range');
    expect(trendHtml).toContain('<path');
    expect(trendHtml).not.toMatch(/\bNaN\b/);
    expect(trendHtml).not.toMatch(/Infinity/);

    const flowsheetHtml = renderToStaticMarkup(
      React.createElement(VitalsFlowsheetView, {
        readings: allReadings,
        ageYears: 38,
        onSelectReading: () => {},
      })
    );
    expect(flowsheetHtml).toContain('Cardiopulmonary');
    expect(flowsheetHtml).toContain('Pain Score');
    expect(flowsheetHtml).toContain('Visual Acuity');
    expect(flowsheetHtml).toContain('Pre-Proc');
    expect(flowsheetHtml).toContain('Post-Proc');

    const rangesHtml = renderToStaticMarkup(
      React.createElement(VitalsRangesCompareView, {
        readings: allReadings,
        includePeriProcedural: false,
        ageYears: 38,
      })
    );
    expect(rangesHtml).toContain('Target-Range Compliance');
    expect(rangesHtml).toContain('Side-by-Side Reading Comparator');
    expect(rangesHtml).not.toMatch(/\bNaN\b/);
    expect(rangesHtml).not.toMatch(/Infinity/);

    const timelineHtml = renderToStaticMarkup(
      React.createElement(VitalsTimelineView, {
        readings: allReadings,
        ageYears: 38,
        onSelectReading: () => {},
      })
    );
    expect(timelineHtml).toContain('Pre-Proc');
    expect(timelineHtml).toContain('Post-Proc');

    const drawerHtml = renderToStaticMarkup(
      React.createElement(VitalReadingDetailDrawer, {
        visible: true,
        reading: allReadings[allReadings.length - 1],
        ageYears: 38,
        onClose: () => {},
      })
    );
    expect(drawerHtml).toContain('Visual Acuity');
    expect(drawerHtml).toContain('Paracetamol 500mg');
  });

  test('1.4 All 5 SVG chart components handle single-reading BP, flat values, empty data without NaN/Infinity, and thin 10-point X-axis labels', () => {
    const singleBpReading: TriageVitals = {
      id: 'v-single-bp',
      clinicId: 'clinic-1',
      queueItemId: 'q-single',
      recordedAt: '2026-10-20T09:00:00Z',
      systolicBp: 146,
      diastolicBp: 92,
    };
    const singleReadings = sharedSafe.normalizeClinicVitalsTimeline(
      [singleBpReading],
      [],
      [],
      { includePeriProcedural: false }
    );
    const singleInsights = sharedSafe.generateVitalsInsights(singleReadings, {
      audience: 'clinician',
      ageYears: 38,
      includePeriProcedural: false,
    });

    const singleGridHtml = renderToStaticMarkup(
      React.createElement(VitalsInsightsGrid, {
        readings: singleReadings,
        allReadings: singleReadings,
        insights: singleInsights,
        ageYears: 38,
        includePeriProcedural: false,
        onSelectMetricTrend: () => {},
        onSelectReading: () => {},
      })
    );
    expect(singleGridHtml).toContain('<line');
    expect(singleGridHtml).not.toMatch(/\bNaN\b/);
    expect(singleGridHtml).not.toMatch(/Infinity/);

    const singleTrendHtml = renderToStaticMarkup(
      React.createElement(VitalsTrendChart, {
        readings: singleReadings,
        selectedMetric: 'bloodPressure',
        onSelectMetric: () => {},
        includePeriProcedural: false,
        ageYears: 38,
      })
    );
    expect(singleTrendHtml).not.toMatch(/\bNaN\b/);
    expect(singleTrendHtml).not.toMatch(/Infinity/);

    const singleRangesHtml = renderToStaticMarkup(
      React.createElement(VitalsRangesCompareView, {
        readings: singleReadings,
        includePeriProcedural: false,
        ageYears: 38,
      })
    );
    expect(singleRangesHtml).not.toMatch(/\bNaN\b/);
    expect(singleRangesHtml).not.toMatch(/Infinity/);

    // Flat identical readings (min === max)
    const flatVitals: TriageVitals[] = [
      {
        id: 'v-flat-1',
        clinicId: 'clinic-1',
        queueItemId: 'q-f1',
        recordedAt: '2026-09-01T08:00:00Z',
        systolicBp: 120,
        diastolicBp: 80,
        heartRateBpm: 72,
      },
      {
        id: 'v-flat-2',
        clinicId: 'clinic-1',
        queueItemId: 'q-f2',
        recordedAt: '2026-09-15T08:00:00Z',
        systolicBp: 120,
        diastolicBp: 80,
        heartRateBpm: 72,
      },
    ];
    const flatReadings = sharedSafe.normalizeClinicVitalsTimeline(flatVitals, [], [], {
      includePeriProcedural: false,
    });
    const flatInsights = sharedSafe.generateVitalsInsights(flatReadings, {
      audience: 'clinician',
      ageYears: 38,
      includePeriProcedural: false,
    });

    for (const html of [
      renderToStaticMarkup(
        React.createElement(VitalsInsightsGrid, {
          readings: flatReadings,
          allReadings: flatReadings,
          insights: flatInsights,
          ageYears: 38,
          includePeriProcedural: false,
          onSelectMetricTrend: () => {},
          onSelectReading: () => {},
        })
      ),
      renderToStaticMarkup(
        React.createElement(VitalsTrendChart, {
          readings: flatReadings,
          selectedMetric: 'bloodPressure',
          onSelectMetric: () => {},
          includePeriProcedural: false,
          ageYears: 38,
        })
      ),
      renderToStaticMarkup(
        React.createElement(VitalsRangesCompareView, {
          readings: flatReadings,
          includePeriProcedural: false,
          ageYears: 38,
        })
      ),
    ]) {
      expect(html).not.toMatch(/\bNaN\b/);
      expect(html).not.toMatch(/Infinity/);
    }

    // Empty arrays across all 5 SVG components
    for (const html of [
      renderToStaticMarkup(
        React.createElement(VitalsInsightsGrid, {
          readings: [],
          allReadings: [],
          insights: sharedSafe.generateVitalsInsights([], { audience: 'clinician' }),
          ageYears: 38,
          includePeriProcedural: false,
          onSelectMetricTrend: () => {},
          onSelectReading: () => {},
        })
      ),
      renderToStaticMarkup(
        React.createElement(VitalsTrendChart, {
          readings: [],
          selectedMetric: 'bloodPressure',
          onSelectMetric: () => {},
          includePeriProcedural: false,
          ageYears: 38,
        })
      ),
      renderToStaticMarkup(
        React.createElement(VitalsRangesCompareView, {
          readings: [],
          includePeriProcedural: false,
          ageYears: 38,
        })
      ),
      renderToStaticMarkup(
        React.createElement(LabAndNcdTrendsView, {
          labOrders: [],
          ncdAssessments: [],
          latestNcdAssessment: null,
        })
      ),
      renderToStaticMarkup(
        React.createElement(SpecialtyHistoryView, {
          consultations: [],
        })
      ),
    ]) {
      expect(html).not.toMatch(/\bNaN\b/);
      expect(html).not.toMatch(/Infinity/);
    }

    // 10-point NCD trajectory & mini curves verify X-axis label thinning (<= 6 labels per chart)
    const tenNcdAssessments: NcdRiskAssessment[] = Array.from({ length: 10 }, (_, idx) => {
      const month = String(idx + 1).padStart(2, '0');
      return {
        id: `ncd-10-${idx + 1}`,
        patientId: 'pat-vitals-001',
        assessmentDate: `2026-${month}-05`,
        riskBand: idx % 2 === 0 ? 'BandB' : 'BandC',
        calculatedRiskScorePercent: 12 + idx * 2,
        fastingBloodSugarMgDl: 105 + idx * 4,
        totalCholesterolMgDl: 185 + idx * 5,
        isDeleted: false,
        createdAt: `2026-${month}-05T09:00:00Z`,
      };
    });
    const ncd10Html = renderToStaticMarkup(
      React.createElement(LabAndNcdTrendsView, {
        labOrders: [labOrdersFixture[0]],
        ncdAssessments: tenNcdAssessments,
        latestNcdAssessment: tenNcdAssessments[9],
      })
    );
    expect(ncd10Html).not.toMatch(/\bNaN\b/);
    expect(ncd10Html).not.toMatch(/Infinity/);
    const ncdSvgBlocks = ncd10Html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(ncdSvgBlocks.length).toBeGreaterThanOrEqual(4);
    // svgBlocks[0] = HbA1c single-point lab chart; [1] = NCD trajectory; [2] = FBS mini; [3] = Cholesterol mini
    for (const svgIdx of [1, 2, 3]) {
      const xLabels = ncdSvgBlocks[svgIdx].match(/text-anchor="middle"/g) ?? [];
      expect(xLabels.length).toBeGreaterThan(0);
      expect(xLabels.length).toBeLessThanOrEqual(6);
    }

    // 10-visit OB/GYN series verifies FHT X-axis label thinning (<= 6 labels)
    const tenObConsultations: ConsultationRecord[] = Array.from({ length: 10 }, (_, idx) => {
      const month = String(idx + 1).padStart(2, '0');
      return {
        id: `enc-ob-${idx + 1}`,
        patientId: 'pat-vitals-001',
        doctorId: 'doc-1',
        doctorName: 'Dr. Marco Diaz',
        encounterDate: `2026-${month}-10T09:00:00Z`,
        status: 'Signed',
        chiefComplaint: 'Prenatal follow-up',
        obGyneExam: {
          id: `ob-10-${idx + 1}`,
          gravida: 2,
          para: 1,
          gestationalAgeWeeks: 18 + idx * 2,
          fundicHeightCm: 18 + idx * 2,
          fetalHeartToneBpm: 140 + (idx % 3) * 4,
          fetalPresentation: 'Cephalic',
        },
      };
    });
    const ob10Html = renderToStaticMarkup(
      React.createElement(SpecialtyHistoryView, {
        consultations: tenObConsultations,
      })
    );
    expect(ob10Html).not.toMatch(/\bNaN\b/);
    expect(ob10Html).not.toMatch(/Infinity/);
    const obSvgBlocks = ob10Html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(obSvgBlocks.length).toBe(2);
    const fhtXLabels = obSvgBlocks[1].match(/text-anchor="middle"/g) ?? [];
    expect(fhtXLabels.length).toBeGreaterThan(0);
    expect(fhtXLabels.length).toBeLessThanOrEqual(6);
  });

  // ---------------------------------------------------------------------------
  // 2. Procedure Vitals Opt-In Baseline Protection & Tier 3 Exclusions
  // ---------------------------------------------------------------------------

  test('2.1 Procedure vitals are excluded by default from baseline Trends/Ranges averages and included when opted in', () => {
    const allReadings = sharedSafe.normalizeClinicVitalsTimeline(
      richPatientChart.vitalsHistory ?? [],
      richPatientChart.consultations ?? [],
      richPatientChart.proceduresHistory ?? [],
      { includePeriProcedural: true }
    );

    const baselineStats = sharedSafe.computeMetricSummaryStats(
      allReadings,
      'heartRateBpm',
      { includePeriProcedural: false }
    );
    const optedInStats = sharedSafe.computeMetricSummaryStats(
      allReadings,
      'heartRateBpm',
      { includePeriProcedural: true }
    );

    expect(baselineStats.excludedPeriProceduralCount).toBe(2);
    expect(baselineStats.max).toBe(88);
    expect(optedInStats.excludedPeriProceduralCount).toBe(0);
    expect(optedInStats.max).toBe(124);

    const trendExcludedHtml = renderToStaticMarkup(
      React.createElement(VitalsTrendChart, {
        readings: allReadings,
        selectedMetric: 'heartRateBpm',
        onSelectMetric: () => {},
        includePeriProcedural: false,
        ageYears: 38,
      })
    );
    expect(trendExcludedHtml).toContain('excluded');
  });

  test('2.2 Pain Score and Visual Acuity are excluded from PLOTTABLE_VITAL_METRICS trend charts, shown in Flowsheet/Drawer', () => {
    const plottableKeys = sharedSafe.PLOTTABLE_VITAL_METRICS as readonly string[];
    expect(plottableKeys).not.toContain('painScore');
    expect(plottableKeys).not.toContain('visualAcuity');
    expect(plottableKeys).not.toContain('visualAcuityLeft');
    expect(plottableKeys).not.toContain('visualAcuityRight');

    const allReadings = sharedSafe.normalizeClinicVitalsTimeline(
      richPatientChart.vitalsHistory ?? [],
      [],
      [],
      { includePeriProcedural: false }
    );
    const flowsheetHtml = renderToStaticMarkup(
      React.createElement(VitalsFlowsheetView, {
        readings: allReadings,
        ageYears: 38,
        onSelectReading: () => {},
      })
    );
    expect(flowsheetHtml).toContain('Pain Score');
    expect(flowsheetHtml).toContain('6/10');
    expect(flowsheetHtml).toContain('20/20');
  });

  // ---------------------------------------------------------------------------
  // 3. Physical Exam, ROS Heatmap, Labs & NCD, Conditional Specialty
  // ---------------------------------------------------------------------------

  test('3.1 PhysicalExamHistoryView renders Organ Matrix, Insights, Compare Exams, and decoded findings', () => {
    const html = renderToStaticMarkup(
      React.createElement(PhysicalExamHistoryView, {
        physicalExams: physicalExamsFixture,
        consultations: consultationsFixture,
      })
    );
    expect(html).toContain('Organ Matrix');
    expect(html).toContain('Compare Exams');
    expect(html).toContain('Wheezes');
    expect(html).toContain('Abdominal tenderness');
  });

  test('3.2 RosHistoryView renders System x Visit Symptom Heatmap and Recurrence Insights', () => {
    const html = renderToStaticMarkup(
      React.createElement(RosHistoryView, {
        consultations: consultationsFixture,
      })
    );
    expect(html).toContain('Pertinent Positives Only');
    expect(html).toContain('COUGH');
    expect(html).toContain('HEADACHE');
    expect(html).toContain('Respiratory');
  });

  test('3.3 LabAndNcdTrendsView renders quantitative Lab analyte curves and PhilPEN NCD risk trajectory', () => {
    const html = renderToStaticMarkup(
      React.createElement(LabAndNcdTrendsView, {
        labOrders: labOrdersFixture,
        ncdAssessments: ncdAssessmentsFixture,
        latestNcdAssessment: ncdAssessmentsFixture[1],
      })
    );
    expect(html).toContain('HbA1c');
    expect(html).toContain('14%');
    expect(html).toContain('22%');
    expect(html).toContain('Serial FBS Trajectory');
    expect(html).toContain('Serial Total Cholesterol');
    expect(html).not.toMatch(/\bNaN\b/);
    expect(html).not.toMatch(/Infinity/);
  });

  test('3.4 SpecialtyHistoryView renders populated OB/GYN, Pedia, HEADSSS panels and omits Health Screenings', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(SpecialtyHistoryView, { consultations: [] })
    );
    expect(emptyHtml).toContain('No Specialty Exam History');

    const fullHtml = renderToStaticMarkup(
      React.createElement(SpecialtyHistoryView, { consultations: consultationsFixture })
    );
    expect(fullHtml).toContain('OB/GYN Antenatal Trajectory');
    expect(fullHtml).toContain('Fetal Heart Tone');
    expect(fullHtml).toContain('Pediatric Developmental Milestones Matrix');
    expect(fullHtml).toContain('Speech delay');
    expect(fullHtml).toContain('Adolescent SMR &amp; HEADSSS Assessment Matrix');
    expect(fullHtml).toContain('SuicideDepression');
    expect(fullHtml).toContain('Persistent sadness');
    expect(fullHtml).not.toContain('YakapFpe');
    expect(fullHtml).not.toContain('Health Screening');
    expect(fullHtml).not.toMatch(/\bNaN\b/);
    expect(fullHtml).not.toMatch(/Infinity/);
  });

  // ---------------------------------------------------------------------------
  // 4. Printable PDF HTML Builder & Platform Print Helpers
  // ---------------------------------------------------------------------------

  test('4.1 buildVitalsFlowsheetPdfHtml generates CSP-safe HTML for both modes with PrintLetterhead & XSS escaping', () => {
    const allReadings = sharedSafe.normalizeClinicVitalsTimeline(
      richPatientChart.vitalsHistory ?? [],
      richPatientChart.consultations ?? [],
      richPatientChart.proceduresHistory ?? [],
      { includePeriProcedural: false }
    );
    const exams = sharedSafe.normalizeClinicPhysicalExams(
      physicalExamsFixture,
      consultationsFixture,
      null
    );
    const letterhead = {
      header: 'St. Luke Community Clinic <script>alert(1)</script>',
      subHeader: 'Primary Care & Diagnostics',
      address: '123 Rizal Ave, Manila',
      contact: '(02) 8123-4567',
      tin: '123-456-789-000',
      accreditationNumber: 'PHIC-9988',
      dohLto: 'DOH-LTO-4411',
    };

    const flowsheetHtml = buildVitalsFlowsheetPdfHtml(
      {
        mode: 'vitals_flowsheet',
        patientName: 'Elena <img src=x onerror=alert(1)> Reyes',
        patientCode: 'CE-2026-0042',
        patientAge: 38,
        patientSex: 'Female',
        ageYears: 38,
        timeRangeLabel: 'All',
        includePeriProcedural: false,
        readings: allReadings,
      },
      letterhead
    );
    expect(flowsheetHtml).toContain('CLINICAL VITALS FLOWSHEET');
    expect(flowsheetHtml).toContain('CE-2026-0042');
    expect(flowsheetHtml).toContain('PHIC-9988');
    expect(flowsheetHtml).toContain('DOH-LTO-4411');
    expect(flowsheetHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(flowsheetHtml).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(flowsheetHtml).not.toContain('<script');
    expect(flowsheetHtml).toContain(theme.colors.primary);

    const summaryHtml = buildVitalsFlowsheetPdfHtml(
      {
        mode: 'comprehensive_summary',
        patientName: 'Elena Reyes',
        patientCode: 'CE-2026-0042',
        readings: allReadings,
        physicalExams: exams,
        physicalExamInsights: sharedSafe.derivePhysicalExamInsights(exams),
      },
      letterhead
    );
    expect(summaryHtml).toContain('COMPREHENSIVE VITALS &amp; PHYSICAL EXAM SUMMARY');
    expect(summaryHtml).toContain('Wheezes');
    expect(summaryHtml).not.toContain('<script');

    expect(typeof printHelperNative.printVitalsFlowsheetPdf).toBe('function');
    expect(typeof printHelperWeb.printVitalsFlowsheetPdf).toBe('function');
  });

  // ---------------------------------------------------------------------------
  // 5. All 10 Entry-Point Integrations & PatientSummarySpine Contracts
  // ---------------------------------------------------------------------------

  test('5.1 Entry 1 & 6: CHART_TABS has 9 tabs with vitals after summary; layouts & ChartTabContentView wire Vitals & Exams', () => {
    expect(CHART_TABS).toHaveLength(9);
    expect(CHART_TABS[1]).toEqual({ value: 'vitals', label: 'Vitals & Exams', icon: 'heartPulse' });
    expect(CHART_TAB_LABELS.vitals).toBe('Vitals & Exams');

    const vitalsTabHtml = renderToStaticMarkup(
      React.createElement(ChartTabContentView, {
        patient: mockPatient,
        patientChart: richPatientChart,
        activeTab: 'vitals',
        onTabChange: () => {},
        onClose: () => {},
        onEditDemographics: () => {},
        currentLayout: 'modal',
        onSwitchLayout: () => {},
        initialVitalsSection: 'physical_exam',
      })
    );
    expect(vitalsTabHtml).toContain('Organ Matrix');

    const modalHtml = renderToStaticMarkup(
      React.createElement(PatientChartModal, {
        visible: true,
        patient: mockPatient,
        patientChart: richPatientChart,
        initialTab: 'vitals',
        initialVitalsSection: 'vitals',
        onClose: () => {},
      })
    );
    expect(modalHtml).toContain('Vitals &amp; Exams');
    expect(modalHtml).toContain('View vitals history');

    const centeredHtml = renderToStaticMarkup(
      React.createElement(CenteredModalChartLayout, {
        patient: mockPatient,
        patientChart: richPatientChart,
        activeTab: 'vitals',
        onTabChange: () => {},
        onClose: () => {},
        onEditDemographics: () => {},
        currentLayout: 'modal',
        onSwitchLayout: () => {},
      })
    );
    expect(centeredHtml).toContain('View vitals history');

    const drawerHtml = renderToStaticMarkup(
      React.createElement(SlideOverDrawerChartLayout, {
        patient: mockPatient,
        patientChart: richPatientChart,
        activeTab: 'vitals',
        onTabChange: () => {},
        onClose: () => {},
        onEditDemographics: () => {},
        currentLayout: 'drawer',
        onSwitchLayout: () => {},
      })
    );
    expect(drawerHtml).toContain('View vitals history');

    capturedPressables.length = 0;
    const splitNavSections: string[] = [];
    const splitNavTabs: string[] = [];
    const splitHtml = renderToStaticMarkup(
      React.createElement(SplitPaneChartLayout, {
        patient: mockPatient,
        patientChart: richPatientChart,
        activeTab: 'summary',
        onTabChange: (t: any) => splitNavTabs.push(t),
        onNavigateToVitalsSection: (s) => splitNavSections.push(s),
        onClose: () => {},
        onEditDemographics: () => {},
        currentLayout: 'split',
        onSwitchLayout: () => {},
      })
    );
    expect(splitHtml).toContain('Vitals &amp; Exams');
    expect(splitHtml).toContain('Trends');
    expect(splitHtml).toContain('Open vitals history and trends');
    const splitVitalsBox = capturedPressables.find(
      (p) => p.accessibilityLabel === 'Open vitals history and trends'
    );
    expect(splitVitalsBox).toBeDefined();
    splitVitalsBox?.onPress?.();
    expect(splitNavSections).toEqual(['vitals']);
  });

  test('5.2 Entry 3 & 4: ExecutiveSummaryTab renders Full Vitals CTA, clickable mini-grid, and Exam History CTA with count badge', () => {
    const navigatedSections: string[] = [];
    const navigatedTabs: string[] = [];

    capturedPressables.length = 0;
    const html = renderToStaticMarkup(
      React.createElement(ExecutiveSummaryTab, {
        patient: mockPatient,
        chart: richPatientChart,
        onNavigateTab: (t: any) => navigatedTabs.push(t),
        onNavigateToVitalsSection: (s) => navigatedSections.push(s),
      })
    );
    expect(html).toContain('Full Vitals');
    expect(html).toContain('Open full vitals history');
    expect(html).toContain('Exam History');
    expect(html).toContain('>2<');

    capturedPressables
      .find((p) => p.accessibilityLabel === 'View full vitals history and trends')
      ?.onPress?.();
    capturedPressables
      .find((p) => p.accessibilityLabel === 'Open full vitals history')
      ?.onPress?.();
    capturedPressables
      .find((p) => p.accessibilityLabel === 'View physical examination history')
      ?.onPress?.();
    expect(navigatedSections).toEqual(['vitals', 'vitals', 'physical_exam']);
    expect(navigatedTabs).toEqual([]);

    // Fallback to onNavigateTab('vitals') when onNavigateToVitalsSection is omitted
    capturedPressables.length = 0;
    renderToStaticMarkup(
      React.createElement(ExecutiveSummaryTab, {
        patient: mockPatient,
        chart: richPatientChart,
        onNavigateTab: (t: any) => navigatedTabs.push(t),
      })
    );
    capturedPressables
      .find((p) => p.accessibilityLabel === 'View full vitals history and trends')
      ?.onPress?.();
    expect(navigatedTabs).toEqual(['vitals']);
  });

  test('5.3 Entry 5: PatientSummarySpine adds History CTA without duplicating Record/Update Vitals & keeps evaluator parity', () => {
    let historyCalls = 0;
    capturedPressables.length = 0;
    const noVitalsMarkup = renderToStaticMarkup(
      React.createElement(PatientSummarySpine, {
        variant: 'workstation',
        patient: mockPatient,
        chart: null,
        vitals: null,
        onPressRecordVitals: () => {},
        onPressViewVitalsHistory: () => {
          historyCalls += 1;
        },
      })
    );
    expect(noVitalsMarkup).toContain('aria-label="View vitals history"');
    expect(noVitalsMarkup).toContain('>History<');
    expect((noVitalsMarkup.match(/aria-label="Record Vitals"/gi) || []).length).toBe(1);
    expect((noVitalsMarkup.match(/>Record Vitals</g) || []).length).toBe(1);
    capturedPressables
      .find((p) => p.accessibilityLabel === 'View vitals history')
      ?.onPress?.();
    expect(historyCalls).toBe(1);

    const withVitalsMarkup = renderToStaticMarkup(
      React.createElement(PatientSummarySpine, {
        variant: 'workstation',
        patient: mockPatient,
        chart: richPatientChart,
        vitals: triageVitals2,
        onPressRecordVitals: () => {},
        onPressViewVitalsHistory: () => {},
      })
    );
    expect(withVitalsMarkup).toContain('aria-label="View vitals history"');
    expect((withVitalsMarkup.match(/aria-label="Update Vitals"/gi) || []).length).toBe(1);
    expect((withVitalsMarkup.match(/>Update Vitals</g) || []).length).toBe(1);
    expect((withVitalsMarkup.match(/Record Vitals/g) || []).length).toBe(0);

    // Threshold evaluator parity with @shared/safe
    expect(evaluateBloodPressure(180, 120)).toEqual(sharedSafe.evaluateBloodPressure(180, 120));
    expect(evaluateHeartRate(135)).toEqual(sharedSafe.evaluateHeartRate(135));
    expect(evaluateRespiratoryRate(65, 0.5)).toEqual(sharedSafe.evaluateRespiratoryRate(65, 0.5));
    expect(evaluateRespiratoryRate(25, 30)).toEqual(sharedSafe.evaluateRespiratoryRate(25, 30));
    expect(evaluateTemperature(38.6)).toEqual(sharedSafe.evaluateTemperature(38.6));
    expect(evaluateOxygenSat(90)).toEqual(sharedSafe.evaluateOxygenSat(90));
  });

  test('5.4 Entry 7, 8, 9: DiagnosticLabTab, HealthProfilesTab/CardiometabolicRiskTab, and EncountersTimelineTab render cross-navigation CTAs', () => {
    let labTrendsClicks = 0;
    capturedPressables.length = 0;
    const labHtml = renderToStaticMarkup(
      React.createElement(DiagnosticLabTab, {
        patient: mockPatient,
        labOrders: labOrdersFixture,
        onViewLabTrends: () => {
          labTrendsClicks += 1;
        },
      })
    );
    expect(labHtml).toContain('Lab Trends');
    capturedPressables.find((p) => p.testID === 'lab-trends-button')?.onPress?.();
    expect(labTrendsClicks).toBe(1);

    const labNoObsHtml = renderToStaticMarkup(
      React.createElement(DiagnosticLabTab, {
        patient: mockPatient,
        labOrders: [{ ...labOrdersFixture[0], observations: [], observationsJson: undefined }],
        onViewLabTrends: () => {},
      })
    );
    expect(labNoObsHtml).not.toContain('Lab Trends');

    let riskClicks = 0;
    capturedPressables.length = 0;
    const profilesHtml = renderToStaticMarkup(
      React.createElement(HealthProfilesTab, {
        patient: mockPatient,
        latestNcdAssessment: ncdAssessmentsFixture[1],
        initialSubTab: 'cardiometabolic',
        onViewRiskTrends: () => {
          riskClicks += 1;
        },
      })
    );
    expect(profilesHtml).toContain('Risk History &amp; Trends');
    capturedPressables.find((p) => p.testID === 'risk-history-trends-button')?.onPress?.();
    expect(riskClicks).toBe(1);

    const riskHtml = renderToStaticMarkup(
      React.createElement(CardiometabolicRiskTab, {
        patient: mockPatient,
        initialLatestAssessment: ncdAssessmentsFixture[1],
        onViewRiskTrends: () => {},
      })
    );
    expect(riskHtml).toContain('Risk History &amp; Trends');

    let compareClicks = 0;
    capturedPressables.length = 0;
    const encountersHtml = renderToStaticMarkup(
      React.createElement(EncountersTimelineTab, {
        patient: mockPatient,
        consultations: consultationsFixture,
        onCompareVitalsAndExams: () => {
          compareClicks += 1;
        },
      })
    );
    expect(encountersHtml).toContain('Compare Vitals &amp; Exams');
    capturedPressables.find((p) => p.testID === 'compare-vitals-exams-button')?.onPress?.();
    expect(compareClicks).toBe(1);
  });

  test('5.5 Entry 2 & 10: EditVitalsModal renders View Vitals History CTA and screen wiring contracts exist in Consultations, Patients & Dashboard', () => {
    let editModalHistoryClicks = 0;
    capturedPressables.length = 0;
    const editModalHtml = renderToStaticMarkup(
      React.createElement(EditVitalsModal, {
        visible: true,
        queueItemId: 'q-1',
        patient: mockPatient,
        initialVitals: triageVitals1,
        onClose: () => {},
        onViewVitalsHistory: () => {
          editModalHistoryClicks += 1;
        },
        onSuccess: () => {},
      })
    );
    expect(editModalHtml).toContain('View Vitals History');
    capturedPressables
      .find((p) => p.accessibilityLabel === 'View Vitals History')
      ?.onPress?.();
    expect(editModalHistoryClicks).toBe(1);

    const clinicAppRoot = path.resolve(import.meta.dir, '..');
    const consultationsSrc = fs.readFileSync(
      path.join(clinicAppRoot, 'navigation/screens/Consultations.screen.tsx'),
      'utf8'
    );
    expect(consultationsSrc).toContain("label: 'Vitals & Exams'");
    expect(consultationsSrc).toContain('VitalsHistoryTab');
    expect(consultationsSrc).toContain('onPressViewVitalsHistory');
    expect(consultationsSrc).toContain('onNavigateToVitalsSection');
    expect(consultationsSrc).toContain('vitalsSection');

    const patientsSrc = fs.readFileSync(
      path.join(clinicAppRoot, 'navigation/screens/Patients.screen.tsx'),
      'utf8'
    );
    expect(patientsSrc).toContain('initialVitalsSection={vitalsSection}');
    expect(patientsSrc).toContain('onPressRecordVitals');
    expect(patientsSrc).toContain('vitalsSection');

    const dashboardSrc = fs.readFileSync(
      path.join(clinicAppRoot, 'navigation/screens/Dashboard.screen.tsx'),
      'utf8'
    );
    expect(dashboardSrc).toContain('onViewVitalsHistory');
    expect(dashboardSrc).toContain("openChartTab: 'vitals'");
    expect(dashboardSrc).toContain("vitalsSection: 'vitals'");
  });

  // ---------------------------------------------------------------------------
  // 6. Regression Tests: SVG Y-Axis Tick Alignment & DTO Nullability
  // ---------------------------------------------------------------------------

  test('6.1 buildCleanNumericTicks honors positive/negative minValue and decimal spans while preserving zero-baseline analytics ticks', () => {
    // Positive minValue: Temperature 34..39
    const tempTicks = buildCleanNumericTicks(39, { tickCount: 5, minValue: 34 });
    expect(tempTicks).toHaveLength(5);
    expect(tempTicks[0].ratio).toBe(0);
    expect(tempTicks[0].val).toBe(34);
    expect(tempTicks[0].label).toBe('34.0');
    expect(tempTicks[4].ratio).toBe(1);
    expect(tempTicks[4].val).toBe(39);
    expect(tempTicks[4].label).toBe('39.0');
    expect(tempTicks.map((t) => t.label)).toEqual(['34.0', '35.3', '36.5', '37.8', '39.0']);

    // Positive minValue: SpO2 94..101
    const spo2Ticks = buildCleanNumericTicks(101, { tickCount: 5, minValue: 94 });
    expect(spo2Ticks[0].val).toBe(94);
    expect(spo2Ticks[0].label).toBe('94.0');
    expect(spo2Ticks[4].val).toBe(101);
    expect(spo2Ticks[4].label).toBe('101.0');
    expect(spo2Ticks.some((t) => t.label === '0' || t.label === '25' || t.label === '51')).toBe(false);

    // Sub-unit positive span: Creatinine 0.48..1.32
    const creatTicks = buildCleanNumericTicks(1.32, { tickCount: 4, minValue: 0.48 });
    expect(creatTicks.map((t) => t.label)).toEqual(['0.5', '0.8', '1.0', '1.3']);
    expect(creatTicks[0].ratio).toBe(0);
    expect(creatTicks[0].val).toBeCloseTo(0.48, 6);
    expect(creatTicks[3].ratio).toBe(1);
    expect(creatTicks[3].val).toBeCloseTo(1.32, 6);

    // Negative minValue: WHO Z-score -3..3 and -3.5..3.0
    const zTicks = buildCleanNumericTicks(3, { tickCount: 5, minValue: -3 });
    expect(zTicks.map((t) => t.val)).toEqual([-3, -1.5, 0, 1.5, 3]);
    expect(zTicks.map((t) => t.label)).toEqual(['-3.0', '-1.5', '0.0', '1.5', '3.0']);

    const zAsymTicks = buildCleanNumericTicks(3, { tickCount: 5, minValue: -3.5 });
    expect(zAsymTicks[0].label).toBe('-3.5');
    expect(zAsymTicks[4].label).toBe('3.0');

    // Flat/zero span guard
    const flatTicks = buildCleanNumericTicks(36.5, { tickCount: 5, minValue: 36.5 });
    expect(flatTicks[0].val).toBe(36.5);
    expect(flatTicks[flatTicks.length - 1].val).toBeGreaterThan(36.5);
    expect(flatTicks.every((t) => Number.isFinite(t.val) && Number.isFinite(t.ratio))).toBe(true);

    // Preserved minValue = 0 integer & currency behavior for analytics charts
    expect(buildCleanNumericTicks(10, { tickCount: 4, minValue: 0 }).map((t) => t.label)).toEqual([
      '0',
      '3',
      '7',
      '10',
    ]);
    expect(buildCleanNumericTicks(2, { tickCount: 4, minValue: 0 })).toEqual([
      { ratio: 0, val: 0, label: '0' },
      { ratio: 0.5, val: 1, label: '1' },
      { ratio: 1, val: 2, label: '2' },
    ]);
    const pesoTicks = buildCleanNumericTicks(25000000, {
      isCurrency: true,
      tickCount: 4,
      minValue: 0,
    });
    expect(pesoTicks[0].label).toBe('₱0');
    expect(pesoTicks[3].label).toBe('₱25.0M');
  });

  test('6.2 VitalsTrendChart and LabAndNcdTrendsView SVG Y-axis labels align with [yMin, yMax] and never print 0 when yMin > 0', () => {
    const extractYLabels = (markup: string): string[] => {
      const matches = [...markup.matchAll(/<text[^>]*text-anchor="end"[^>]*>([^<]+)<\/text>/g)];
      return matches.map((m) => m[1]);
    };

    // Standalone clinic vitals with nullable queueItemId: null
    const standaloneVital: TriageVitals = {
      id: 'v-standalone-1',
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      queueItemId: null,
      patientId: 'pat-vitals-001',
      recordedAt: '2026-10-22T09:00:00Z',
      temperatureCelsius: 36.8,
      oxygenSaturationPercent: 98,
    };
    const readings = sharedSafe.normalizeClinicVitalsTimeline([standaloneVital], [], [], {
      includePeriProcedural: false,
    });

    const tempHtml = renderToStaticMarkup(
      React.createElement(VitalsTrendChart, {
        readings,
        selectedMetric: 'temperatureCelsius',
        onSelectMetric: () => {},
        includePeriProcedural: false,
        ageYears: 38,
      })
    );
    const tempLabels = extractYLabels(tempHtml);
    expect(tempLabels.length).toBe(5);
    expect(tempLabels).not.toContain('0');
    expect(tempLabels).not.toContain('0.0');
    expect(tempLabels.every((lbl) => Number(lbl) >= 33 && Number(lbl) <= 40)).toBe(true);

    const spo2Html = renderToStaticMarkup(
      React.createElement(VitalsTrendChart, {
        readings,
        selectedMetric: 'oxygenSaturationPercent',
        onSelectMetric: () => {},
        includePeriProcedural: false,
        ageYears: 38,
      })
    );
    const spo2Labels = extractYLabels(spo2Html);
    expect(spo2Labels.length).toBe(5);
    expect(spo2Labels).not.toContain('0');
    expect(spo2Labels).not.toContain('25');
    expect(spo2Labels).not.toContain('51');
    expect(spo2Labels.every((lbl) => Number(lbl) >= 90 && Number(lbl) <= 102)).toBe(true);

    // LabAndNcdTrendsView: HbA1c
    const hba1cHtml = renderToStaticMarkup(
      React.createElement(LabAndNcdTrendsView, {
        labOrders: labOrdersFixture,
        ncdAssessments: [],
        latestNcdAssessment: null,
      })
    );
    const hba1cLabels = extractYLabels(hba1cHtml);
    expect(hba1cLabels.length).toBe(4);
    expect(hba1cLabels).not.toContain('0');
    expect(hba1cLabels).not.toContain('0.0');
    expect(hba1cLabels.every((lbl) => Number(lbl) >= 3.5 && Number(lbl) <= 8.0)).toBe(true);

    // LabAndNcdTrendsView: Creatinine (0.9..1.0, ref 0.6..1.2 -> yMin=0.48, yMax=1.32)
    const creatinineOrders: ClinicLabOrderRecord[] = [
      {
        id: 'lab-cr-1',
        patientId: 'pat-vitals-001',
        orderNumber: 'LAB-CR-1',
        orderDate: '2026-09-01T10:00:00Z',
        status: 'Completed',
        items: [{ id: 'li-cr-1', testName: 'Creatinine', category: 'Chemistry', diagnosticFee: 250, isDoneOutsideFacility: false }],
        observations: [
          {
            id: 'obs-cr-1',
            labOrderId: 'lab-cr-1',
            analyteCode: '2160-0',
            analyteName: 'Creatinine',
            valueText: '0.9',
            numericValue: 0.9,
            unit: 'mg/dL',
            referenceRangeLow: 0.6,
            referenceRangeHigh: 1.2,
            isCriticalPanic: false,
          },
        ],
      },
      {
        id: 'lab-cr-2',
        patientId: 'pat-vitals-001',
        orderNumber: 'LAB-CR-2',
        orderDate: '2026-10-01T10:00:00Z',
        status: 'Completed',
        items: [{ id: 'li-cr-2', testName: 'Creatinine', category: 'Chemistry', diagnosticFee: 250, isDoneOutsideFacility: false }],
        observations: [
          {
            id: 'obs-cr-2',
            labOrderId: 'lab-cr-2',
            analyteCode: '2160-0',
            analyteName: 'Creatinine',
            valueText: '1.0',
            numericValue: 1.0,
            unit: 'mg/dL',
            referenceRangeLow: 0.6,
            referenceRangeHigh: 1.2,
            isCriticalPanic: false,
          },
        ],
      },
    ];
    const creatHtml = renderToStaticMarkup(
      React.createElement(LabAndNcdTrendsView, {
        labOrders: creatinineOrders,
        ncdAssessments: [],
        latestNcdAssessment: null,
      })
    );
    const creatLabels = extractYLabels(creatHtml);
    expect(creatLabels).toEqual(['0.5', '0.8', '1.0', '1.3']);

    // Nullable PatientPhysicalExamDto.findings compiles & normalizes cleanly
    const examWithNullFindings: PatientPhysicalExamDto = {
      id: 'pe-null-findings',
      examDate: '2026-10-22T09:15:00Z',
      findings: null,
    };
    const normalizedExams = sharedSafe.normalizeClinicPhysicalExams([examWithNullFindings], [], null);
    expect(normalizedExams).toHaveLength(1);
    expect(normalizedExams[0].abnormalCount).toBe(0);
  });

  test('6.3 buildCleanNumericTicks deduplicates top/bottom labels on sub-unit and rounded domains', () => {
    const subUnitTicks = buildCleanNumericTicks(0.01, { tickCount: 4, minValue: 0 });
    const subUnitLabels = subUnitTicks.map((t) => t.label);
    expect(new Set(subUnitLabels).size).toBe(subUnitLabels.length);
    expect(subUnitLabels).toEqual(['0.00', '0.01']);
    expect(subUnitTicks[0].ratio).toBe(0);
    expect(subUnitTicks[subUnitTicks.length - 1].ratio).toBe(1);

    const smallCurrencyTicks = buildCleanNumericTicks(0.84, {
      isCurrency: true,
      tickCount: 4,
      minValue: 0,
    });
    const currencyLabels = smallCurrencyTicks.map((t) => t.label);
    expect(new Set(currencyLabels).size).toBe(currencyLabels.length);
    expect(currencyLabels).toEqual(['₱0', '₱1']);
    expect(smallCurrencyTicks[0].ratio).toBe(0);
    expect(smallCurrencyTicks[smallCurrencyTicks.length - 1].ratio).toBe(1);

    const collapsedCurrencyTicks = buildCleanNumericTicks(0.2, {
      isCurrency: true,
      tickCount: 4,
      minValue: 0,
    });
    expect(collapsedCurrencyTicks.map((t) => t.label)).toEqual(['₱0']);
  });

  test('6.4 VitalsTrendChart correlation overlay handles negative Z-scores and sub-unit WHR within [24, 282] and aligns linearly with right-axis labels', () => {
    const extractOverlayCircles = (markup: string): number[] => {
      const circles = [...markup.matchAll(/<circle\b[^>]*>/g)].map((m) => m[0]);
      return circles
        .filter((tag) => /\br="3\.5"/.test(tag))
        .map((tag) => Number(tag.match(/\bcy="([^"]+)"/)?.[1]));
    };
    const extractRightAxisLabels = (markup: string): number[] => {
      const matches = [
        ...markup.matchAll(/<text\b[^>]*text-anchor="start"[^>]*>([^<]+)<\/text>/g),
      ];
      return matches.map((m) => Number(m[1]));
    };

    const zScoreReadings = sharedSafe.normalizeClinicVitalsTimeline(
      [
        {
          id: 'v-z-1',
          clinicId: 'clinic-1',
          queueItemId: null,
          recordedAt: '2026-09-01T09:00:00Z',
          heartRateBpm: 72,
          zScoreWeightForAge: -2.4,
        },
        {
          id: 'v-z-2',
          clinicId: 'clinic-1',
          queueItemId: null,
          recordedAt: '2026-10-01T09:00:00Z',
          heartRateBpm: 84,
          zScoreWeightForAge: -1.5,
        },
      ],
      [],
      [],
      { includePeriProcedural: false }
    );

    const zOverlayHtml = renderToStaticMarkup(
      React.createElement(VitalsTrendChart, {
        readings: zScoreReadings,
        selectedMetric: 'heartRateBpm',
        onSelectMetric: () => {},
        includePeriProcedural: false,
        ageYears: 2,
        initialOverlayMetric: 'zScoreWeightForAge',
      })
    );
    const zCys = extractOverlayCircles(zOverlayHtml);
    const zRightLabels = extractRightAxisLabels(zOverlayHtml);
    expect(zCys).toHaveLength(2);
    expect(zRightLabels).toHaveLength(2);
    const [zOMax, zOMin] = zRightLabels;
    expect(zOMax).toBeGreaterThan(zOMin);
    for (const cy of zCys) {
      expect(cy).toBeGreaterThanOrEqual(24);
      expect(cy).toBeLessThanOrEqual(282);
    }
    const zVals = [-2.4, -1.5];
    zVals.forEach((val, idx) => {
      const expectedCy = 24 + 258 - ((val - zOMin) / (zOMax - zOMin)) * 258;
      expect(zCys[idx]).toBeCloseTo(expectedCy, 1);
    });

    // Sub-unit Waist-to-Hip Ratio overlay [0.80, 0.85]
    const whrReadings = sharedSafe.normalizeClinicVitalsTimeline(
      [
        {
          id: 'v-whr-1',
          clinicId: 'clinic-1',
          queueItemId: null,
          recordedAt: '2026-09-01T09:00:00Z',
          heartRateBpm: 72,
          waistCircumferenceCm: 80,
          hipCircumferenceCm: 100,
        },
        {
          id: 'v-whr-2',
          clinicId: 'clinic-1',
          queueItemId: null,
          recordedAt: '2026-10-01T09:00:00Z',
          heartRateBpm: 84,
          waistCircumferenceCm: 85,
          hipCircumferenceCm: 100,
        },
      ],
      [],
      [],
      { includePeriProcedural: false }
    );

    const whrOverlayHtml = renderToStaticMarkup(
      React.createElement(VitalsTrendChart, {
        readings: whrReadings,
        selectedMetric: 'heartRateBpm',
        onSelectMetric: () => {},
        includePeriProcedural: false,
        ageYears: 38,
        initialOverlayMetric: 'waistToHipRatio',
      })
    );
    const whrCys = extractOverlayCircles(whrOverlayHtml);
    const whrRightLabels = extractRightAxisLabels(whrOverlayHtml);
    expect(whrCys).toHaveLength(2);
    expect(whrRightLabels).toHaveLength(2);
    const [whrOMax, whrOMin] = whrRightLabels;
    expect(whrOMax).toBeGreaterThan(whrOMin);
    for (const cy of whrCys) {
      expect(cy).toBeGreaterThanOrEqual(24);
      expect(cy).toBeLessThanOrEqual(282);
    }
    const whrVals = [0.80, 0.85];
    whrVals.forEach((val, idx) => {
      const expectedCy = 24 + 258 - ((val - whrOMin) / (whrOMax - whrOMin)) * 258;
      expect(whrCys[idx]).toBeCloseTo(expectedCy, 1);
    });
  });

  // ---------------------------------------------------------------------------
  // 7. Regression Tests: Vitals Vertical Scroll, Server-Side PDF & Triage Date
  // ---------------------------------------------------------------------------

  test('7.1 VitalsHistoryTab renders a vertical ScrollView across active, loading, and error states and inside all PatientChartModal layouts', () => {
    const activeHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, {
        patient: mockPatient,
        patientId: mockPatient.id,
        patientChart: richPatientChart,
      })
    );
    expect(activeHtml).toContain('data-component="ScrollView"');
    expect(activeHtml).toContain('data-testid="vitals-history-scroll-view"');

    const loadingHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, {
        patient: mockPatient,
        loading: true,
      })
    );
    expect(loadingHtml).toContain('data-component="ScrollView"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(VitalsHistoryTab, {
        patient: mockPatient,
        error: 'Network timeout',
      })
    );
    expect(errorHtml).toContain('data-component="ScrollView"');

    for (const preferredLayout of ['modal', 'drawer', 'split'] as const) {
      const modalHtml = renderToStaticMarkup(
        React.createElement(PatientChartModal, {
          visible: true,
          patient: mockPatient,
          patientChart: richPatientChart,
          initialTab: 'vitals',
          preferredLayout,
          onClose: () => {},
        })
      );
      expect(modalHtml).toContain('data-testid="vitals-history-scroll-view"');
    }
  });

  test('7.2 Print PDF and Summary PDF use server-side PDF endpoint in both PatientChartModal and Consultations workspace', () => {
    const flowsheetUrl = clinicService.getPatientVitalsPdfUrl('pat-vitals-001', {
      mode: 'vitals_flowsheet',
      range: '30d',
      includeTriageClinic: true,
      includeBpLogs: false,
      includePeriProcedural: false,
    });
    expect(flowsheetUrl).toContain('/patients/pat-vitals-001/vitals/pdf');
    expect(flowsheetUrl).toContain('mode=vitals_flowsheet');
    expect(flowsheetUrl).toContain('range=30d');
    expect(flowsheetUrl).toContain('includeTriageClinic=true');
    expect(flowsheetUrl).toContain('includeBpLogs=false');
    expect(flowsheetUrl).toContain('includePeriProcedural=false');

    const summaryUrl = clinicService.getPatientVitalsPdfUrl('pat-vitals-001', {
      mode: 'comprehensive_summary',
      range: 'all',
      includePeriProcedural: true,
    });
    expect(summaryUrl).toContain('/patients/pat-vitals-001/vitals/pdf');
    expect(summaryUrl).toContain('mode=comprehensive_summary');
    expect(summaryUrl).toContain('includePeriProcedural=true');

    const clinicAppRoot = path.resolve(import.meta.dir, '..');
    const vitalsTabSrc = fs.readFileSync(
      path.join(clinicAppRoot, 'components/chart/vitals/VitalsHistoryTab.tsx'),
      'utf8'
    );
    expect(vitalsTabSrc).toContain('clinicService.getPatientVitalsPdfUrl');
    expect(vitalsTabSrc).toContain("openDocument(url, 'application/pdf', fileName)");
    expect(vitalsTabSrc).not.toContain('printVitalsFlowsheetPdf(');

    const chartTabContentSrc = fs.readFileSync(
      path.join(clinicAppRoot, 'components/chart/ChartTabContentView.tsx'),
      'utf8'
    );
    expect(chartTabContentSrc).toContain('patientId={patient?.id}');

    const consultationsSrc = fs.readFileSync(
      path.join(clinicAppRoot, 'navigation/screens/Consultations.screen.tsx'),
      'utf8'
    );
    expect(consultationsSrc).toContain('patientId={selectedPatient?.patientId || patientRecord?.id}');
  });

  test('7.3 Latest Triage Vitals shows time-only for today and includes date when older than today in both PatientChartModal and Consultation workspace', () => {
    const refNow = new Date('2026-12-03T05:42:00Z'); // Dec 3, 2026 01:42 PM Asia/Manila

    // Same calendar day in Asia/Manila -> time only
    const sameDayFormatted = formatVitalsRecordedTimestamp('2026-12-03T01:31:00Z', {
      now: refNow,
      timeZoneId: 'Asia/Manila',
      dateFormat: 'MMM d, yyyy',
      timeFormat: '12h',
    });
    expect(sameDayFormatted).toBe('09:31 AM');

    // Yesterday in Asia/Manila -> date + time
    const yesterdayFormatted = formatVitalsRecordedTimestamp('2026-12-02T01:31:00Z', {
      now: refNow,
      timeZoneId: 'Asia/Manila',
      dateFormat: 'MMM d, yyyy',
      timeFormat: '12h',
    });
    expect(yesterdayFormatted).toBe('Dec 2, 2026 • 09:31 AM');

    // Multiple days old -> date + time
    const olderFormatted = formatVitalsRecordedTimestamp('2026-11-28T06:15:00Z', {
      now: refNow,
      timeZoneId: 'Asia/Manila',
      dateFormat: 'MMM d, yyyy',
      timeFormat: '12h',
    });
    expect(olderFormatted).toBe('Nov 28, 2026 • 02:15 PM');

    // Date-only string -> date only without fabricated clock time
    const dateOnly = formatVitalsRecordedTimestamp('2026-11-28', {
      now: refNow,
      timeZoneId: 'Asia/Manila',
      dateFormat: 'MMM d, yyyy',
    });
    expect(dateOnly).toBe('Nov 28, 2026');

    // Invalid timestamp -> null
    expect(formatVitalsRecordedTimestamp('not-a-date')).toBeNull();

    // Render PatientSummarySpine (shared by PatientChartModal & Consultation workspace) with a multi-day-old vitals reading
    const oldVitals: TriageVitals = {
      ...triageVitals2,
      recordedAt: '2025-05-14T01:31:00Z', // Always older than today
      recordedByNurseName: 'Justine Mae Tabasan',
    };
    const spineHtml = renderToStaticMarkup(
      React.createElement(PatientSummarySpine, {
        variant: 'workstation',
        patient: mockPatient,
        chart: { ...richPatientChart, vitalsHistory: [oldVitals] },
        vitals: oldVitals,
      })
    );
    expect(spineHtml).toContain('May 14, 2025');
    expect(spineHtml).toContain('09:31 AM');
    expect(spineHtml).toContain('Justine Mae Tabasan');

    // Render SplitPaneChartLayout (PatientChartModal split view) with older vitals
    const splitHtml = renderToStaticMarkup(
      React.createElement(SplitPaneChartLayout, {
        patient: mockPatient,
        patientChart: { ...richPatientChart, vitalsHistory: [oldVitals] },
        activeTab: 'vitals',
        onTabChange: () => {},
        onClose: () => {},
        onEditDemographics: () => {},
        currentLayout: 'split',
        onSwitchLayout: () => {},
      })
    );
    expect(splitHtml).toContain('data-testid="split-pane-latest-vitals-timestamp"');
    expect(splitHtml).toContain('May 14, 2025');

    // Render NursePreAssessmentCard (Consultation workspace) with older vitals
    const preAssessHtml = renderToStaticMarkup(
      React.createElement(NursePreAssessmentCard, {
        vitals: {
          ...oldVitals,
          preAssessmentNotes: 'Patient reports intermittent dizziness.',
          triageAcuityReason: 'Urgent',
        },
      })
    );
    expect(preAssessHtml).toContain('May 14, 2025');
    expect(preAssessHtml).toContain('09:31 AM');

    // Consultation workspace passes latestDisplayedVitals to PatientSummarySpine and uses formatVitalsRecordedTimestamp
    const clinicAppRoot = path.resolve(import.meta.dir, '..');
    const consultationsSrc = fs.readFileSync(
      path.join(clinicAppRoot, 'navigation/screens/Consultations.screen.tsx'),
      'utf8'
    );
    expect(consultationsSrc).toContain('formatVitalsRecordedTimestamp(latestDisplayedVitals.recordedAt)');
    expect(consultationsSrc).toContain('vitals={latestDisplayedVitals}');
  });
});
