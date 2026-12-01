import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

const createMockRN = (name: string) => {
  const Comp = ({
    children,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    placeholder,
    onPress,
    value,
    testID,
  }: any) =>
    React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(accessibilityState?.selected !== undefined
          ? { 'aria-selected': String(accessibilityState.selected) }
          : {}),
        ...(placeholder ? { 'data-placeholder': placeholder } : {}),
        ...(value !== undefined ? { 'data-value': String(value) } : {}),
        onClick: onPress,
      },
      children,
    );
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (o: any) => o.web ?? o.default },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFillObject: {} },
  View: createMockRN('View'),
  Text: createMockRN('Text'),
  Pressable: createMockRN('Pressable'),
  ScrollView: createMockRN('ScrollView'),
  RefreshControl: createMockRN('RefreshControl'),
  TextInput: createMockRN('TextInput'),
  ActivityIndicator: createMockRN('ActivityIndicator'),
  Image: createMockRN('Image'),
  Modal: createMockRN('Modal'),
  KeyboardAvoidingView: createMockRN('KeyboardAvoidingView'),
  FlatList: createMockRN('FlatList'),
  SectionList: createMockRN('SectionList'),
  Switch: createMockRN('Switch'),
  TouchableOpacity: createMockRN('TouchableOpacity'),
  TouchableHighlight: createMockRN('TouchableHighlight'),
  Alert: { alert: () => {} },
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  I18nManager: { isRTL: false, getConstants: () => ({ isRTL: false }) },
  PixelRatio: { get: () => 2, getFontScale: () => 1, roundToNearestPixel: (n: number) => n },
  BackHandler: { addEventListener: () => ({ remove: () => {} }), exitApp: () => {} },
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => {} };
    }
  },
  NativeModules: {},
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  Linking: { openURL: async () => {}, canOpenURL: async () => true },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 1280, height: 860 }),
  Dimensions: {
    get: () => ({ width: 1280, height: 860 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove: () => {} }) },
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(v: any) {
        this.val = v;
      }
      interpolate() {
        return this;
      }
    },
    timing: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    spring: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    loop: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    sequence: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    parallel: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    createAnimatedComponent: (C: any) => C,
    View: createMockRN('Animated.View'),
    Text: createMockRN('Animated.Text'),
  },
}));

mock.module('react-native-svg', () => ({
  Svg: createMockRN('Svg'),
  Path: createMockRN('Path'),
  Circle: createMockRN('Circle'),
  Rect: createMockRN('Rect'),
  Line: createMockRN('Line'),
  G: createMockRN('G'),
  default: createMockRN('Svg'),
}));

mock.module('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true }));
mock.module('expo-crypto', () => ({ randomUUID: () => 'uuid-test-1' }));
mock.module('expo-clipboard', () => ({ setStringAsync: async () => true }));
mock.module('../constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));
mock.module('@constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));

const {
  default: ClinicalCalculatorsSection,
  getVisibleCalculatorOptions,
  classifyPediatricZScoreIndicators,
  evaluateBmiInputs,
  evaluatePhilPenInputs,
  evaluateObEddInputs,
  evaluateRenalInputs,
  evaluatePediatricDoseInputs,
  formatBmiClinicalSummary,
  formatPhilPenClinicalSummary,
  formatPediatricZScoreClinicalSummary,
  formatObEddClinicalSummary,
  formatPediatricDoseClinicalSummary,
  formatRenalClinicalSummary,
} = await import('../components/tools/ClinicalCalculatorsSection');

const { calculatePhilPenRisk } = await import('../utils/philpenCalculator');

const {
  default: MedicalLookupsSection,
  createLatestRequestGuard,
  formatFullPsgcAddress,
  formatClinicServiceSummary,
  SERVICES_PAGE_SIZE,
} = await import('../components/tools/MedicalLookupsSection');

const { locationService } = await import('../services/locationService');

const EMPTY_PHILPEN_INPUTS = {
  age: '',
  sex: 'Male' as const,
  smoker: false,
  diabetes: false,
  sbp: '',
  dbp: '',
  fbs: '',
  cholesterol: '',
  bmi: '',
  priorAnginaMi: false,
  priorStrokeTia: false,
  severeChestPain: false,
  transientNeuro: false,
};

describe('Stream D: Clinical Calculators & Medical Lookups', () => {
  // =========================================================================
  // 1. P0-5 Calculator Option RBAC Filtering & Fallback
  // =========================================================================
  describe('1. Clinical Calculators RBAC Filtering', () => {
    test('1.1 Hides Child Growth (pediatric-zscore) option when canAccessPediatricZScore is false', () => {
      const restricted = getVisibleCalculatorOptions(false);
      expect(restricted.map((o) => o.value)).toEqual([
        'bmi-bsa',
        'philpen',
        'ob-edd',
        'dosing-egfr',
      ]);

      const full = getVisibleCalculatorOptions(true);
      expect(full.map((o) => o.value)).toContain('pediatric-zscore');
      expect(full.length).toBe(5);
    });

    test('1.2 Renders graceful Access restricted card if deep-linked to pediatric-zscore without permission', () => {
      const html = renderToStaticMarkup(
        React.createElement(ClinicalCalculatorsSection, {
          activeTool: 'pediatric-zscore',
          onSelectTool: () => {},
          canAccessPediatricZScore: false,
        }),
      );
      expect(html).toContain('Access restricted');
      expect(html).not.toContain('Child Growth');
      expect(html).toContain('aria-label="Clinical calculators"');
    });

    test('1.3 Renders Child Growth assessment date field and WHO 0–60 Months Z-score copy when permitted', () => {
      const html = renderToStaticMarkup(
        React.createElement(ClinicalCalculatorsSection, {
          activeTool: 'pediatric-zscore',
          onSelectTool: () => {},
          canAccessPediatricZScore: true,
        }),
      );
      expect(html).toContain('Child Growth');
      expect(html).toContain('WHO 0–60 Months');
      expect(html).toContain('Z-scores (SD)');
      expect(html).not.toContain('0–59 Months');
      expect(html).not.toContain('percentiles');
      expect(html).toContain('Assessment date (optional)');
    });
  });

  // =========================================================================
  // 2. P1-5 Clinical Input Guardrails & Inline Validation
  // =========================================================================
  describe('2. Clinical Input Guardrails', () => {
    test('2.1 PHILPEN refuses to fabricate Band A 6.5% when only smoker/diabetes is toggled without Age + SBP', () => {
      const onlySmoker = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        smoker: true,
        diabetes: true,
      });
      expect(onlySmoker.status).toBe('incomplete');
      if (onlySmoker.status === 'incomplete') {
        expect(onlySmoker.validationMessage).toContain('Age');
        expect(onlySmoker.validationMessage).toContain('Systolic BP');
      }

      const onlyAge = evaluatePhilPenInputs({ ...EMPTY_PHILPEN_INPUTS, age: '55' });
      expect(onlyAge.status).toBe('incomplete');

      const onlySbp = evaluatePhilPenInputs({ ...EMPTY_PHILPEN_INPUTS, sbp: '135' });
      expect(onlySbp.status).toBe('incomplete');
    });

    test('2.2 PHILPEN surfaces urgent/established CVD clinical alert without fabricating age=0 score', () => {
      const urgentSymptom = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        severeChestPain: true,
      });
      expect(urgentSymptom.status).toBe('override-only');
      if (urgentSymptom.status === 'override-only') {
        expect(urgentSymptom.badgeLabel).toBe('Urgent Clinical Alert');
        expect(urgentSymptom.overrideReason).toContain('chest pain');
        expect(urgentSymptom.missingScoreNotice).toContain('Age and Systolic BP');
      }

      const establishedCvd = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        priorStrokeTia: true,
      });
      expect(establishedCvd.status).toBe('override-only');
      if (establishedCvd.status === 'override-only') {
        expect(establishedCvd.riskBand).toBe('BandE');
        expect(establishedCvd.overrideTitle).toContain('Established CVD');
      }

      const crisisBp = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        sbp: '190',
      });
      expect(crisisBp.status).toBe('override-only');
      if (crisisBp.status === 'override-only') {
        expect(crisisBp.riskBand).toBe('BandE');
        expect(crisisBp.overrideTitle).toContain('Hypertensive Emergency');
      }
    });

    test('2.3 PHILPEN shows WHO/PHILPEN 40-79 age calibration note when age < 40 or age > 79', () => {
      const young = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        age: '32',
        sbp: '120',
      });
      expect(young.status).toBe('ready');
      if (young.status === 'ready') {
        expect(young.ageCalibrationNotice).toContain('40–79');
      }

      const elderly = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        age: '84',
        sbp: '140',
      });
      expect(elderly.status).toBe('ready');
      if (elderly.status === 'ready') {
        expect(elderly.ageCalibrationNotice).toContain('40–79');
      }

      const calibrated = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        age: '58',
        sbp: '142',
      });
      expect(calibrated.status).toBe('ready');
      if (calibrated.status === 'ready') {
        expect(calibrated.ageCalibrationNotice).toBeNull();
      }
    });

    test('2.4 OB EDD surfaces explicit validation warnings for out-of-range cycle, future LMP, or LMP > 320 days ago', () => {
      const shortCycle = evaluateObEddInputs({
        lmpDate: '2026-01-01',
        cycleLength: '15',
        refDate: '2026-04-01',
      });
      expect(shortCycle.result).toBeNull();
      expect(shortCycle.validationMessage).toContain('20 and 45 days');

      const longCycle = evaluateObEddInputs({
        lmpDate: '2026-01-01',
        cycleLength: '50',
        refDate: '2026-04-01',
      });
      expect(longCycle.result).toBeNull();
      expect(longCycle.validationMessage).toContain('20 and 45 days');

      const futureLmp = evaluateObEddInputs({
        lmpDate: '2026-06-15',
        cycleLength: '28',
        refDate: '2026-05-01',
      });
      expect(futureLmp.result).toBeNull();
      expect(futureLmp.validationMessage).toContain('future');

      const staleLmp = evaluateObEddInputs({
        lmpDate: '2025-01-01',
        cycleLength: '28',
        refDate: '2026-05-01',
      });
      expect(staleLmp.result).toBeNull();
      expect(staleLmp.validationMessage).toContain('320 days');

      const valid = evaluateObEddInputs({
        lmpDate: '2026-01-01',
        cycleLength: '28',
        refDate: '2026-05-21',
      });
      expect(valid.validationMessage).toBeNull();
      expect(valid.result?.eddDateStr).toBe('2026-10-08');
    });

    test('2.5 Adult Kidney eGFR surfaces inline clinical note for age < 18, age > 120, or creatinine <= 0', () => {
      const pediatricAge = evaluateRenalInputs({
        scrValue: '0.8',
        scrUnit: 'mg/dL',
        renalAge: '14',
        renalSex: 'male',
        renalWeight: '',
      });
      expect(pediatricAge.result).toBeNull();
      expect(pediatricAge.validationMessage).toContain('18–120');

      const overAge = evaluateRenalInputs({
        scrValue: '1.0',
        scrUnit: 'mg/dL',
        renalAge: '130',
        renalSex: 'female',
        renalWeight: '',
      });
      expect(overAge.result).toBeNull();
      expect(overAge.validationMessage).toContain('18–120');

      const zeroScr = evaluateRenalInputs({
        scrValue: '0',
        scrUnit: 'mg/dL',
        renalAge: '45',
        renalSex: 'male',
        renalWeight: '',
      });
      expect(zeroScr.result).toBeNull();
      expect(zeroScr.validationMessage).toContain('greater than 0');

      const badWeightValidEgfr = evaluateRenalInputs({
        scrValue: '1.1',
        scrUnit: 'mg/dL',
        renalAge: '50',
        renalSex: 'male',
        renalWeight: '-10',
      });
      expect(badWeightValidEgfr.validationMessage).toBeNull();
      expect(badWeightValidEgfr.result).not.toBeNull();
      expect(badWeightValidEgfr.weightWarning).toContain('greater than 0 kg');
    });

    test('2.6 BMI & BSA warns on <= 0 inputs and notes Devine IBW height threshold (< 152.4 cm)', () => {
      const zeroWeight = evaluateBmiInputs({
        unit: 'metric',
        sex: 'male',
        weightInput: '0',
        heightCmInput: '170',
        heightFtInput: '',
        heightInInput: '',
      });
      expect(zeroWeight.result).toBeNull();
      expect(zeroWeight.validationMessage).toContain('positive number');

      const shortAdult = evaluateBmiInputs({
        unit: 'metric',
        sex: 'female',
        weightInput: '50',
        heightCmInput: '148',
        heightFtInput: '',
        heightInInput: '',
      });
      expect(shortAdult.result).not.toBeNull();
      expect(shortAdult.result?.idealBodyWeightKg).toBeNull();
      expect(shortAdult.ibwNotice).toContain('152.4 cm');

      const tallAdult = evaluateBmiInputs({
        unit: 'metric',
        sex: 'female',
        weightInput: '58',
        heightCmInput: '165',
        heightFtInput: '',
        heightInInput: '',
      });
      expect(tallAdult.result?.idealBodyWeightKg).not.toBeNull();
      expect(tallAdult.ibwNotice).toBeNull();
    });

    test('2.7 Pediatric dosing surfaces validation warnings for <= 0 inputs and malformed safety caps', () => {
      const zeroDose = evaluatePediatricDoseInputs({
        doseWeight: '14',
        doseMgPerKg: '0',
        doseMode: 'perDay',
        dosesPerDay: 3,
        concMg: '250',
        concMl: '5',
        maxDailyMg: '',
      });
      expect(zeroDose.result).toBeNull();
      expect(zeroDose.validationMessage).toContain('greater than 0');

      const malformedCap = evaluatePediatricDoseInputs({
        doseWeight: '50',
        doseMgPerKg: '15',
        doseMode: 'perDose',
        dosesPerDay: 4,
        concMg: '250',
        concMl: '5',
        maxDailyMg: '4,000',
      });
      expect(malformedCap.result).toBeNull();
      expect(malformedCap.validationMessage).toContain('Daily safety limit');
    });

    test('2.8 PHILPEN urgent warning symptoms override across established CVD and high baseline bands, plus mmol/L & plausibility checks', () => {
      // Acute chest pain + Established CVD must surface emergency referral (never masked by routine follow-up)
      const cvdWithChestPain = calculatePhilPenRisk({
        ageYears: 62,
        sex: 'Male',
        systolicBp: 135,
        hasAnginaOrHeartAttack: true,
        severeChestPainOver30Mins: true,
      });
      expect(cvdWithChestPain.riskBand).toBe('BandE');
      expect(cvdWithChestPain.crisisOverrideApplied).toBe(true);
      expect(cvdWithChestPain.overrideReason).toContain('Acute Warning Symptoms');
      expect(cvdWithChestPain.overrideReason).toContain('Established CVD');
      expect(cvdWithChestPain.managementRecommendation).toContain('EMERGENCY');

      // High baseline Band D (points >= 11) + transient neuro deficit must still apply crisis override & emergency referral
      const bandDWithNeuro = calculatePhilPenRisk({
        ageYears: 72, // +6
        sex: 'Male', // +1
        isSmoker: true, // +3
        systolicBp: 145, // +3 => 13 pts (Band D)
        transientNeurologicalDeficits: true,
      });
      expect(bandDWithNeuro.riskBand).toBe('BandD');
      expect(bandDWithNeuro.crisisOverrideApplied).toBe(true);
      expect(bandDWithNeuro.overrideReason).toContain('Acute Warning Symptoms');
      expect(bandDWithNeuro.managementRecommendation).toContain('EMERGENCY');

      // mmol/L conversions: TC 6.5 mmol/L (≈251 mg/dL, +4 pts) & FBS 7.2 mmol/L (≈130 mg/dL >= 126, +4 pts)
      const mmolEval = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        age: '55', // +3
        sex: 'Male', // +1
        sbp: '132', // +1
        cholesterol: '6.5',
        cholesterolUnit: 'mmol/L', // +4
        fbs: '7.2',
        fbsUnit: 'mmol/L', // +4 => total 13 pts (Band D)
      });
      expect(mmolEval.status).toBe('ready');
      if (mmolEval.status === 'ready') {
        expect(mmolEval.result.totalPoints).toBe(13);
        expect(mmolEval.result.riskBand).toBe('BandD');
        expect(mmolEval.inputWarnings).toEqual([]);
      }

      // Implausible mmol/L-like values entered in mg/dL mode + malformed DBP produce inline warnings
      const plausibilityEval = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        age: '55',
        sbp: '132',
        dbp: '115mmHg',
        cholesterol: '6.2',
        cholesterolUnit: 'mg/dL',
        fbs: '7.1',
        fbsUnit: 'mg/dL',
      });
      expect(plausibilityEval.status).toBe('ready');
      if (plausibilityEval.status === 'ready') {
        expect(plausibilityEval.inputWarnings.some((w) => w.includes('Diastolic BP'))).toBe(true);
        expect(plausibilityEval.inputWarnings.some((w) => w.includes('Total cholesterol'))).toBe(true);
        expect(plausibilityEval.inputWarnings.some((w) => w.includes('Fasting blood sugar'))).toBe(true);
      }

      // Adult Kidney: µmol/L mode with mg/dL-like value (<15) emits plausibility warning
      const renalPlausibility = evaluateRenalInputs({
        scrValue: '1.1',
        scrUnit: 'umol/L',
        renalAge: '55',
        renalSex: 'male',
        renalWeight: '',
      });
      expect(renalPlausibility.scrPlausibilityWarning).toContain('µmol/L');
    });

    test('2.9 Child Growth classifies WHZ, HAZ, WAZ, and optional BAZ so severe stunting/underweight are never hidden by Normal WFH', () => {
      const stuntedChild = classifyPediatricZScoreIndicators({
        ageInMonths: 36,
        adjustedLengthHeightCm: 83.0,
        weightForHeightZScore: -0.2, // Normal WHZ
        heightForAgeZScore: -3.4, // Severely Stunted
        weightForAgeZScore: -3.1, // Severely Underweight
        bmiForAgeZScore: -0.1,
        philHealthZScoreCategory: 'Normal',
      });
      expect(stuntedChild.indicators.length).toBe(4);
      expect(stuntedChild.highestSeverity).toBe('emergency');
      expect(stuntedChild.abnormalIndicators.map((i) => i.classification)).toEqual([
        'Severely Stunted',
        'Severely Underweight',
      ]);
    });
  });

  // =========================================================================
  // 3. Chart-Ready Clinical Summary Formatters
  // =========================================================================
  describe('3. Clinical Summary Formatters for SOAP Notes', () => {
    test('3.1 Formats BMI/BSA, PHILPEN, WHO Z-Score, OB EDD, Pediatric Dose, and Renal summaries cleanly', () => {
      const bmiEval = evaluateBmiInputs({
        unit: 'metric',
        sex: 'male',
        weightInput: '65',
        heightCmInput: '165',
        heightFtInput: '',
        heightInInput: '',
      });
      const bmiSummary = formatBmiClinicalSummary({
        result: bmiEval.result!,
        weightKg: bmiEval.weightKg!,
        heightCm: bmiEval.heightCm!,
        sex: 'male',
      });
      expect(bmiSummary).toContain('BMI 23.9 kg/m²');
      expect(bmiSummary).toContain('Asia-Pacific: Overweight (At Risk)');
      expect(bmiSummary).toContain('Mosteller');
      expect(bmiSummary).toContain('Ideal Body Weight');

      const philpenEval = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        age: '35',
        sbp: '130',
        smoker: true,
      });
      expect(philpenEval.status).toBe('ready');
      const philpenSummary = formatPhilPenClinicalSummary({
        evaluation: philpenEval as Extract<typeof philpenEval, { status: 'ready' }>,
        inputs: { ...EMPTY_PHILPEN_INPUTS, age: '35', sbp: '130', smoker: true },
      });
      expect(philpenSummary).toContain('PHILPEN 10-Yr CVD Risk');
      expect(philpenSummary).toContain('40–79y');

      const zSummary = formatPediatricZScoreClinicalSummary({
        result: {
          ageInMonths: 18,
          adjustedLengthHeightCm: 80.2,
          weightForAgeZScore: -0.45,
          heightForAgeZScore: -0.8,
          weightForHeightZScore: 0.12,
          philHealthZScoreCategory: 'Normal',
          interpretation: 'Normal growth trajectory.',
        },
        sex: 'Female',
        weightKg: '10.2',
        assessmentDate: '2026-05-01',
      });
      expect(zSummary).toContain('18 mo');
      expect(zSummary).toContain('assessed 2026-05-01');
      expect(zSummary).toContain('WFA -0.45 SD');
      expect(zSummary).toContain('Normal');

      const obEval = evaluateObEddInputs({
        lmpDate: '2026-01-01',
        cycleLength: '28',
        refDate: '2026-05-21',
      });
      const obSummary = formatObEddClinicalSummary({
        result: obEval.result!,
        referenceDate: '2026-05-21',
      });
      expect(obSummary).toContain('AOG 20w 0d');
      expect(obSummary).toContain('EDD 2026-10-08');

      const doseEval = evaluatePediatricDoseInputs({
        doseWeight: '80',
        doseMgPerKg: '15',
        doseMode: 'perDose',
        dosesPerDay: 4,
        concMg: '250',
        concMl: '5',
        maxDailyMg: '4000',
      });
      const doseSummary = formatPediatricDoseClinicalSummary({
        result: doseEval.result!,
        weightKg: '80',
        doseMgPerKg: '15',
        doseMode: 'perDose',
        presetName: 'Paracetamol',
        concentrationMg: '250',
        concentrationMl: '5',
      });
      expect(doseSummary).toContain('Paracetamol');
      expect(doseSummary).toContain('ALERT: Exceeds daily cap (4000 mg/day)');
      expect(doseSummary).toContain('250 mg/5 mL');

      const renalEval = evaluateRenalInputs({
        scrValue: '106.08',
        scrUnit: 'umol/L',
        renalAge: '55',
        renalSex: 'male',
        renalWeight: '70',
      });
      const renalSummary = formatRenalClinicalSummary({
        result: renalEval.result!,
        ageYears: '55',
        sex: 'male',
        scrRaw: '106.08',
        scrUnit: 'umol/L',
        weightKg: '70',
      });
      expect(renalSummary).toContain('CKD-EPI 2021');
      expect(renalSummary).toContain('G2');
      expect(renalSummary).toContain('Weight: 70 kg · Cockcroft-Gault CrCl');

      // PHILPEN summary includes DBP without SBP, optional labs/BMI, and avoids "15 pts" on overrides
      const dbpCrisisEval = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        dbp: '118',
        cholesterol: '6.0',
        cholesterolUnit: 'mmol/L',
        fbs: '7.5',
        fbsUnit: 'mmol/L',
        bmi: '29.4',
      });
      expect(dbpCrisisEval.status).toBe('override-only');
      const dbpCrisisSummary = formatPhilPenClinicalSummary({
        evaluation: dbpCrisisEval as Extract<typeof dbpCrisisEval, { status: 'override-only' }>,
        inputs: {
          ...EMPTY_PHILPEN_INPUTS,
          dbp: '118',
          cholesterol: '6.0',
          cholesterolUnit: 'mmol/L',
          fbs: '7.5',
          fbsUnit: 'mmol/L',
          bmi: '29.4',
        },
      });
      expect(dbpCrisisSummary).toContain('DBP 118 mmHg');
      expect(dbpCrisisSummary).toContain('TC 6.0 mmol/L');
      expect(dbpCrisisSummary).toContain('FBS 7.5 mmol/L');
      expect(dbpCrisisSummary).toContain('BMI 29.4 kg/m²');

      const readyCrisisEval = evaluatePhilPenInputs({
        ...EMPTY_PHILPEN_INPUTS,
        age: '58',
        sbp: '186',
      });
      expect(readyCrisisEval.status).toBe('ready');
      const readyCrisisSummary = formatPhilPenClinicalSummary({
        evaluation: readyCrisisEval as Extract<typeof readyCrisisEval, { status: 'ready' }>,
        inputs: { ...EMPTY_PHILPEN_INPUTS, age: '58', sbp: '186' },
      });
      expect(readyCrisisSummary).toContain('Override applied');
      expect(readyCrisisSummary).not.toContain('15 pts');
    });
  });

  // =========================================================================
  // 4. P1-4 PSGC locationService Error Propagation & Backwards Compatibility
  // =========================================================================
  describe('4. locationService Error Propagation & Caching', () => {
    let axiosGetSpy: ReturnType<typeof spyOn> | null = null;
    const originalApiUrl = process.env.EXPO_PUBLIC_CLINIC_API_URL;

    beforeEach(() => {
      locationService.clearCache();
      process.env.EXPO_PUBLIC_CLINIC_API_URL = 'http://localhost:5000';
    });

    afterEach(() => {
      axiosGetSpy?.mockRestore();
      axiosGetSpy = null;
      locationService.clearCache();
      if (originalApiUrl === undefined) {
        delete process.env.EXPO_PUBLIC_CLINIC_API_URL;
      } else {
        process.env.EXPO_PUBLIC_CLINIC_API_URL = originalApiUrl;
      }
    });

    test('4.1 searchLocations propagates network/server errors instead of swallowing into []', async () => {
      axiosGetSpy = spyOn(axios, 'get').mockRejectedValueOnce(new Error('Network Error: offline'));
      await expect(locationService.searchLocations('Makati', 40)).rejects.toThrow(
        'Network Error: offline',
      );
    });

    test('4.2 searchLocations supports opt-out { throwOnError: false } and normalizes valid responses', async () => {
      axiosGetSpy = spyOn(axios, 'get').mockRejectedValueOnce(new Error('503 Service Unavailable'));
      const silent = await locationService.searchLocations('Makati', 40, { throwOnError: false });
      expect(silent).toEqual([]);

      axiosGetSpy.mockResolvedValueOnce({
        data: {
          data: [
            {
              psgcCode: '1376020000',
              name: 'City of Makati',
              level: 'City',
              zipCode: '1200',
            },
          ],
        },
      } as any);
      const found = await locationService.searchLocations('Makati', 40);
      expect(found.length).toBe(1);
      expect(found[0].psgcCode).toBe('1376020000');
      expect(found[0].name).toBe('City of Makati');
    });

    test('4.3 Hierarchy calls propagate errors with { throwOnError: true } while staying safe for passive callers', async () => {
      axiosGetSpy = spyOn(axios, 'get').mockRejectedValue(new Error('Gateway timeout'));

      // Strict mode for MedicalLookupsSection inline ErrorState + Retry
      await expect(locationService.getRegions({ throwOnError: true })).rejects.toThrow(
        'Gateway timeout',
      );
      await expect(
        locationService.getProvinces('0400000000', { throwOnError: true }),
      ).rejects.toThrow('Gateway timeout');
      await expect(
        locationService.getCities('0421000000', '0400000000', { throwOnError: true }),
      ).rejects.toThrow('Gateway timeout');
      await expect(
        locationService.getBarangays('0421080000', { throwOnError: true }),
      ).rejects.toThrow('Gateway timeout');

      // Default passive mode keeps existing usePsgcLocations callers rejection-free
      expect(await locationService.getRegions()).toEqual([]);
      expect(await locationService.getProvinces('0400000000')).toEqual([]);
    });
  });

  // =========================================================================
  // 5. P1-4 Async Race Guard & P2 Lookup Helpers
  // =========================================================================
  describe('5. Async Race-Condition Guard & Lookup Formatting', () => {
    test('5.1 LatestRequestGuard drops slow out-of-order responses and honors invalidation', async () => {
      const guard = createLatestRequestGuard();
      const applied: string[] = [];

      let resolveFirst!: (val: string) => void;
      let resolveSecond!: (val: string) => void;

      const req1 = guard.next();
      const p1 = new Promise<string>((r) => {
        resolveFirst = r;
      }).then((val) => {
        if (guard.isCurrent(req1)) applied.push(val);
      });

      const req2 = guard.next();
      const p2 = new Promise<string>((r) => {
        resolveSecond = r;
      }).then((val) => {
        if (guard.isCurrent(req2)) applied.push(val);
      });

      // Second (newer) request finishes first, then first (stale) request finishes later
      resolveSecond('newer-result');
      await p2;
      resolveFirst('stale-result');
      await p1;

      expect(applied).toEqual(['newer-result']);

      // Invalidation (e.g. user cleared input or unmounted) drops in-flight request
      const req3 = guard.next();
      guard.invalidate();
      expect(guard.isCurrent(req3)).toBe(false);
    });

    test('5.2 formatFullPsgcAddress handles both 4-level provincial and 3-level NCR hierarchies', () => {
      const fullAddress = formatFullPsgcAddress({
        barangay: { psgcCode: '042108001', code: '042108001', name: 'Brgy. Salitran', level: 'Barangay' },
        city: { psgcCode: '0421080000', code: '0421080000', name: 'City of Dasmariñas', level: 'City', zipCode: '4114' },
        province: { psgcCode: '0421000000', code: '0421000000', name: 'Cavite', level: 'Province' },
        region: { psgcCode: '0400000000', code: '0400000000', name: 'Region IV-A (CALABARZON)', level: 'Region' },
      });
      expect(fullAddress).toBe('Brgy. Salitran, City of Dasmariñas, Cavite, Region IV-A (CALABARZON) 4114');

      const ncrAddress = formatFullPsgcAddress({
        barangay: { psgcCode: '137602001', code: '137602001', name: 'Bel-Air', level: 'Barangay', zipCode: '1209' },
        city: { psgcCode: '1376020000', code: '1376020000', name: 'City of Makati', level: 'City' },
        province: null,
        region: { psgcCode: '1300000000', code: '1300000000', name: 'National Capital Region (NCR)', level: 'Region' },
      });
      expect(ncrAddress).toBe('Bel-Air, City of Makati, National Capital Region (NCR) 1209');
    });

    test('5.3 formatClinicServiceSummary formats code, name, price, category, and optional PhilHealth code', () => {
      const text = formatClinicServiceSummary({
        code: 'CONS-01',
        name: 'General Consultation',
        category: 'Consultation',
        standardPrice: 500,
        philHealthCode: 'PH-001',
      });
      expect(text).toContain('CONS-01 · General Consultation');
      expect(text).toContain('500.00');
      expect(text).toContain('Consultations');
      expect(text).toContain('PhilHealth: PH-001');
      expect(SERVICES_PAGE_SIZE).toBe(50);
    });

    test('5.4 MedicalLookupsSection renders canonical SearchBar, accessibilityLabel, and optional Manage in Settings', () => {
      const icdHtml = renderToStaticMarkup(
        React.createElement(MedicalLookupsSection, {
          activeTool: 'icd10',
          onSelectTool: () => {},
          canAccessIcd10: true,
          canAccessServices: true,
          canViewSettings: true,
          onOpenSettingsTab: () => {},
        }),
      );
      expect(icdHtml).toContain('aria-label="Medical reference lookups"');
      expect(icdHtml).toContain('ICD-10 Diagnosis Lookup');
      // Redundant primary Search button beside auto-debounced SearchBar has been removed
      expect(icdHtml).not.toContain('>Search<');

      const svcHtml = renderToStaticMarkup(
        React.createElement(MedicalLookupsSection, {
          activeTool: 'services',
          onSelectTool: () => {},
          canAccessIcd10: true,
          canAccessServices: true,
          canViewSettings: true,
          onOpenSettingsTab: () => {},
        }),
      );
      expect(svcHtml).toContain('Manage in Settings');
    });
  });

  // =========================================================================
  // 6. Source Architecture & Token / Primitive Hygiene Contracts
  // =========================================================================
  describe('6. Source Hygiene & Canonical Primitives Contracts', () => {
    const calcSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/tools/ClinicalCalculatorsSection.tsx'),
      'utf8',
    );
    const lookupSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/tools/MedicalLookupsSection.tsx'),
      'utf8',
    );

    test('6.1 Neither section imports Easing from react-native or uses legacy variant="outline"', () => {
      expect(calcSrc).not.toMatch(/import\s*\{[^}]*\bEasing\b[^}]*\}\s*from\s*['"]react-native['"]/);
      expect(lookupSrc).not.toMatch(/import\s*\{[^}]*\bEasing\b[^}]*\}\s*from\s*['"]react-native['"]/);
      expect(calcSrc).not.toContain('variant="outline"');
      expect(lookupSrc).not.toContain('variant="outline"');
    });

    test('6.2 Both sections adopt useToolsThemeSync, copyTextToClipboard, and canonical @ui primitives', () => {
      expect(calcSrc).toContain('useToolsThemeSync()');
      expect(calcSrc).toContain('copyTextToClipboard');
      expect(calcSrc).toContain('<Chip');
      expect(calcSrc).not.toContain('function ToggleChip');
      expect(calcSrc).toContain('accessibilityState={{ selected: isSelected }}');
      expect(calcSrc).toContain('accessibilityLabel="Clinical calculators"');
      expect(calcSrc).toContain('accessibilityLabel="Dosing or kidney calculator mode"');

      expect(lookupSrc).toContain('useToolsThemeSync()');
      expect(lookupSrc).toContain('copyTextToClipboard');
      expect(lookupSrc).not.toContain('navigator.clipboard');
      expect(lookupSrc).toContain('<SearchBar');
      expect(lookupSrc).toContain('variant="code"');
      expect(lookupSrc).toContain('Copy full address');
      expect(lookupSrc).toContain('Reset filters');
    });

    test('6.3 Wave 1 safety guardrails: clears stale zResult on all Child Growth inputs and clears preset+note on manual dosing edits', () => {
      // Child Growth: all 6 input handlers clear zResult immediately
      expect(calcSrc).toMatch(/setZDob\(val\);\s*setZResult\(null\);/);
      expect(calcSrc).toMatch(/setZAssessmentDate\(val\);\s*setZResult\(null\);/);
      expect(calcSrc).toMatch(/setZSex\(val\);\s*setZResult\(null\);/);
      expect(calcSrc).toMatch(/setZWeight\(val\);\s*setZResult\(null\);/);
      expect(calcSrc).toMatch(/setZLength\(val\);\s*setZResult\(null\);/);
      expect(calcSrc).toMatch(/setZPosture\(val\);\s*setZResult\(null\);/);

      // Pediatric Dosing: clearSelectedPreset clears both selectedPresetId & activePresetNote on all manual dosing edits
      expect(calcSrc).toMatch(/setSelectedPresetId\(null\);\s*setActivePresetNote\(null\);/);
      expect(calcSrc).toMatch(/setDoseMgPerKg\(val\);\s*clearSelectedPreset\(\);/);
      expect(calcSrc).toMatch(/setDoseMode\(val\);\s*clearSelectedPreset\(\);/);
      expect(calcSrc).toMatch(/setDosesPerDay\(val\);\s*clearSelectedPreset\(\);/);
      expect(calcSrc).toMatch(/setConcMg\(val\);\s*clearSelectedPreset\(\);/);
      expect(calcSrc).toMatch(/setConcMl\(val\);\s*clearSelectedPreset\(\);/);
      expect(calcSrc).toMatch(/setMaxDailyMg\(val\);\s*clearSelectedPreset\(\);/);

      // Renal footer conditionally renders Cockcroft-Gault & Converted creatinine
      expect(calcSrc).toContain("renalEval.result.cockcroftGaultCrCl !== null");
      expect(calcSrc).toContain("scrUnit === 'umol/L'");
    });
  });
});
