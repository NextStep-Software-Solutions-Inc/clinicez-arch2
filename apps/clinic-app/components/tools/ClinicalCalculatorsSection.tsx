import React, { useCallback, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableStateCallbackType,
} from 'react-native';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  ErrorState,
  Icon,
  Input,
  ProgressBar,
  SegmentedControl,
  SkeletonList,
  StatCard,
  ThemedText,
  ValidatedDateInput,
  type BadgeVariant,
} from '@ui';
import { theme } from '@constants/theme';
import { notify } from '@utils/feedback';
import { useBreakpoint } from '@utils/useBreakpoint';
import {
  calculatePhilPenRisk,
  type PhilPenComputationResult,
  type RiskBandType,
} from '@utils/philpenCalculator';
import {
  calculateBmiAndBsa,
  calculateObEddAndAog,
  calculatePediatricDose,
  calculateRenalFunction,
  ftInToCm,
  getTodayIsoDate,
  lbToKg,
  PEDIATRIC_DOSE_PRESETS,
  type BiologicalSex,
  type BmiBsaResult,
  type CreatinineUnit,
  type ObEddResult,
  type PediatricDoseMode,
  type PediatricDoseResult,
  type RenalFunctionResult,
} from '@utils/clinicalCalculators';
import { clinicService, type PediatricZScoreResult } from '../../services/clinicService';
import { copyTextToClipboard } from '../../utils/clipboard';
import type { CalculatorSubTool } from './toolsCatalog';
import {
  CalculatorWorkbench,
  LabeledControl,
  PreviewCard,
  useToolsThemeSync,
} from './ToolsUiHelpers';

export interface ClinicalCalculatorsSectionProps {
  activeTool: CalculatorSubTool;
  onSelectTool: (tool: CalculatorSubTool) => void;
  canAccessPediatricZScore: boolean;
}

type HoverState = PressableStateCallbackType & { hovered?: boolean };

export interface CalculatorOption {
  value: CalculatorSubTool;
  label: string;
  icon: 'scale' | 'heartPulse' | 'baby' | 'calendar' | 'syringe';
}

const CALCULATOR_OPTIONS: readonly CalculatorOption[] = [
  { value: 'bmi-bsa', label: 'BMI & Body Size', icon: 'scale' },
  { value: 'philpen', label: 'Heart Risk (PHILPEN)', icon: 'heartPulse' },
  { value: 'pediatric-zscore', label: 'Child Growth', icon: 'baby' },
  { value: 'ob-edd', label: 'Due Date (EDD)', icon: 'calendar' },
  { value: 'dosing-egfr', label: 'Dosing & Kidney', icon: 'syringe' },
];

export function getVisibleCalculatorOptions(canAccessPediatricZScore: boolean): CalculatorOption[] {
  return canAccessPediatricZScore
    ? [...CALCULATOR_OPTIONS]
    : CALCULATOR_OPTIONS.filter((opt) => opt.value !== 'pediatric-zscore');
}

const PRESET_DISPLAY_META: Record<string, { name: string; schedule: string }> = {
  paracetamol: { name: 'Paracetamol', schedule: '15 mg/kg/dose · every 6h' },
  ibuprofen: { name: 'Ibuprofen', schedule: '10 mg/kg/dose · every 8h' },
  amoxicillin: { name: 'Amoxicillin', schedule: '45 mg/kg/day · twice daily' },
  cefalexin: { name: 'Cefalexin', schedule: '50 mg/kg/day · 3x daily' },
};

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function parsePositiveFloat(raw: string): number | undefined {
  if (!raw.trim()) return undefined;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function parseNonNegativeFloat(raw: string): number | undefined {
  if (!raw.trim()) return undefined;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function parseStrictIsoUtcMidnight(raw: string): number | null {
  const m = ISO_DATE_RE.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function riskBandMeta(band: RiskBandType): { label: string; range: string; variant: BadgeVariant } {
  switch (band) {
    case 'BandE':
      return { label: 'Band E · Critical Risk', range: '40% or higher', variant: 'emergency' };
    case 'BandD':
      return { label: 'Band D · Very High Risk', range: '30% to under 40%', variant: 'urgent' };
    case 'BandC':
      return { label: 'Band C · High Risk', range: '20% to under 30%', variant: 'warning' };
    case 'BandB':
      return { label: 'Band B · Moderate Risk', range: '10% to under 20%', variant: 'info' };
    case 'BandA':
    default:
      return { label: 'Band A · Low Risk', range: 'Under 10%', variant: 'routine' };
  }
}

export type LabConcentrationUnit = 'mg/dL' | 'mmol/L';

const CHOLESTEROL_MMOL_TO_MGDL = 38.67;
const FBS_MMOL_TO_MGDL = 18.018;

export interface PediatricZScoreIndicator {
  key: 'whz' | 'haz' | 'waz' | 'baz';
  shortCode: 'WFH' | 'HFA' | 'WFA' | 'BAZ';
  label: string;
  zScore: number;
  classification: string;
  variant: BadgeVariant;
  isAbnormal: boolean;
}

export type ExtendedPediatricZScoreResult = PediatricZScoreResult & {
  bmiForAgeZScore?: number;
};

export function classifyPediatricZScoreIndicators(
  result: ExtendedPediatricZScoreResult,
): {
  indicators: PediatricZScoreIndicator[];
  abnormalIndicators: PediatricZScoreIndicator[];
  highestSeverity: BadgeVariant;
} {
  const indicators: PediatricZScoreIndicator[] = [];

  if (result.weightForHeightZScore !== undefined && Number.isFinite(result.weightForHeightZScore)) {
    const z = result.weightForHeightZScore;
    let classification = 'Normal';
    let variant: BadgeVariant = 'success';
    if (z < -3) {
      classification = 'Severely Wasted';
      variant = 'emergency';
    } else if (z < -2) {
      classification = 'Moderately Wasted';
      variant = 'urgent';
    } else if (z > 3) {
      classification = 'Obese';
      variant = 'emergency';
    } else if (z > 2) {
      classification = 'Overweight';
      variant = 'warning';
    } else if (z > 1) {
      classification = 'Possible Risk of Overweight';
      variant = 'info';
    }
    indicators.push({
      key: 'whz',
      shortCode: 'WFH',
      label: 'Weight-for-Length/Height (WHZ)',
      zScore: z,
      classification,
      variant,
      isAbnormal: variant === 'emergency' || variant === 'urgent' || variant === 'warning',
    });
  }

  if (result.heightForAgeZScore !== undefined && Number.isFinite(result.heightForAgeZScore)) {
    const z = result.heightForAgeZScore;
    let classification = 'Normal';
    let variant: BadgeVariant = 'success';
    if (z < -3) {
      classification = 'Severely Stunted';
      variant = 'emergency';
    } else if (z < -2) {
      classification = 'Moderately Stunted';
      variant = 'urgent';
    } else if (z > 3) {
      classification = 'Very Tall';
      variant = 'info';
    }
    indicators.push({
      key: 'haz',
      shortCode: 'HFA',
      label: 'Length/Height-for-Age (HAZ)',
      zScore: z,
      classification,
      variant,
      isAbnormal: variant === 'emergency' || variant === 'urgent',
    });
  }

  if (result.weightForAgeZScore !== undefined && Number.isFinite(result.weightForAgeZScore)) {
    const z = result.weightForAgeZScore;
    let classification = 'Normal';
    let variant: BadgeVariant = 'success';
    if (z < -3) {
      classification = 'Severely Underweight';
      variant = 'emergency';
    } else if (z < -2) {
      classification = 'Moderately Underweight';
      variant = 'urgent';
    } else if (z > 2) {
      classification = 'High Weight-for-Age (check WHZ)';
      variant = 'warning';
    }
    indicators.push({
      key: 'waz',
      shortCode: 'WFA',
      label: 'Weight-for-Age (WAZ)',
      zScore: z,
      classification,
      variant,
      isAbnormal: variant === 'emergency' || variant === 'urgent' || variant === 'warning',
    });
  }

  if (result.bmiForAgeZScore !== undefined && Number.isFinite(result.bmiForAgeZScore)) {
    const z = result.bmiForAgeZScore;
    let classification = 'Normal';
    let variant: BadgeVariant = 'success';
    if (z < -3) {
      classification = 'Severely Wasted (BMI)';
      variant = 'emergency';
    } else if (z < -2) {
      classification = 'Moderately Wasted (BMI)';
      variant = 'urgent';
    } else if (z > 3) {
      classification = 'Obese (BMI)';
      variant = 'emergency';
    } else if (z > 2) {
      classification = 'Overweight (BMI)';
      variant = 'warning';
    } else if (z > 1) {
      classification = 'Possible Risk of Overweight (BMI)';
      variant = 'info';
    }
    indicators.push({
      key: 'baz',
      shortCode: 'BAZ',
      label: 'BMI-for-Age (BAZ)',
      zScore: z,
      classification,
      variant,
      isAbnormal: variant === 'emergency' || variant === 'urgent' || variant === 'warning',
    });
  }

  const abnormalIndicators = indicators.filter((ind) => ind.isAbnormal);
  let highestSeverity: BadgeVariant = 'success';
  if (indicators.some((ind) => ind.variant === 'emergency')) highestSeverity = 'emergency';
  else if (indicators.some((ind) => ind.variant === 'urgent')) highestSeverity = 'urgent';
  else if (indicators.some((ind) => ind.variant === 'warning')) highestSeverity = 'warning';
  else if (indicators.some((ind) => ind.variant === 'info')) highestSeverity = 'info';

  return { indicators, abnormalIndicators, highestSeverity };
}

function zScoreTone(z?: number): BadgeVariant {
  if (z === undefined || !Number.isFinite(z)) return 'neutral';
  if (z < -3 || z > 3) return 'emergency';
  if (z < -2 || z > 2) return 'warning';
  return 'success';
}

// ---------------------------------------------------------------------------
// Pure Clinical Input Guardrails (exported for deterministic unit testing)
// ---------------------------------------------------------------------------

export interface BmiEvaluation {
  result: BmiBsaResult | null;
  weightKg: number | null;
  heightCm: number | null;
  validationMessage: string | null;
  ibwNotice: string | null;
}

export function evaluateBmiInputs(params: {
  unit: 'metric' | 'imperial';
  sex: 'unspecified' | BiologicalSex;
  weightInput: string;
  heightCmInput: string;
  heightFtInput: string;
  heightInInput: string;
}): BmiEvaluation {
  const { unit, sex, weightInput, heightCmInput, heightFtInput, heightInInput } = params;
  const weightTrimmed = weightInput.trim();
  const rawWeight = parsePositiveFloat(weightInput);

  if (weightTrimmed && rawWeight === undefined) {
    return {
      result: null,
      weightKg: null,
      heightCm: null,
      validationMessage: `Weight must be a positive number (${unit === 'metric' ? 'kg' : 'lb'}).`,
      ibwNotice: null,
    };
  }

  let heightCm: number | undefined;
  if (unit === 'metric') {
    const heightTrimmed = heightCmInput.trim();
    heightCm = parsePositiveFloat(heightCmInput);
    if (heightTrimmed && heightCm === undefined) {
      return {
        result: null,
        weightKg: rawWeight ? rawWeight : null,
        heightCm: null,
        validationMessage: 'Height must be a positive number (cm).',
        ibwNotice: null,
      };
    }
  } else {
    const hasFt = Boolean(heightFtInput.trim());
    const hasIn = Boolean(heightInInput.trim());
    if (hasFt || hasIn) {
      const ft = hasFt ? parseNonNegativeFloat(heightFtInput) : 0;
      const inch = hasIn ? parseNonNegativeFloat(heightInInput) : 0;
      if (ft === undefined || inch === undefined) {
        return {
          result: null,
          weightKg: rawWeight ? lbToKg(rawWeight) : null,
          heightCm: null,
          validationMessage: 'Height feet and inches must be valid non-negative numbers.',
          ibwNotice: null,
        };
      }
      const converted = ftInToCm(ft, inch);
      if (converted <= 0) {
        return {
          result: null,
          weightKg: rawWeight ? lbToKg(rawWeight) : null,
          heightCm: null,
          validationMessage: 'Height must be greater than 0.',
          ibwNotice: null,
        };
      }
      heightCm = converted;
    }
  }

  if (!rawWeight || !heightCm) {
    return {
      result: null,
      weightKg: rawWeight ? (unit === 'metric' ? rawWeight : lbToKg(rawWeight)) : null,
      heightCm: heightCm ?? null,
      validationMessage: null,
      ibwNotice: null,
    };
  }

  const weightKg = unit === 'metric' ? rawWeight : lbToKg(rawWeight);
  const result = calculateBmiAndBsa({
    weightKg,
    heightCm,
    sex: sex === 'unspecified' ? undefined : sex,
  });

  const ibwNotice =
    result && sex !== 'unspecified' && result.idealBodyWeightKg === null
      ? 'Devine Ideal Body Weight applies to adult heights ≥ 152.4 cm (5 ft 0 in).'
      : null;

  return {
    result,
    weightKg,
    heightCm,
    validationMessage: null,
    ibwNotice,
  };
}

export interface PhilPenFormInputs {
  age: string;
  sex: 'Male' | 'Female';
  smoker: boolean;
  diabetes: boolean;
  sbp: string;
  dbp: string;
  fbs: string;
  fbsUnit?: LabConcentrationUnit;
  cholesterol: string;
  cholesterolUnit?: LabConcentrationUnit;
  bmi: string;
  priorAnginaMi: boolean;
  priorStrokeTia: boolean;
  severeChestPain: boolean;
  transientNeuro: boolean;
}

export type PhilPenEvaluation =
  | { status: 'empty' }
  | { status: 'incomplete'; validationMessage: string; inputWarnings: string[] }
  | {
      status: 'override-only';
      riskBand: RiskBandType;
      badgeLabel: string;
      badgeVariant: BadgeVariant;
      overrideTitle: string;
      overrideReason: string;
      recommendation: string;
      missingScoreNotice: string;
      inputWarnings: string[];
    }
  | {
      status: 'ready';
      result: PhilPenComputationResult;
      ageCalibrationNotice: string | null;
      inputWarnings: string[];
    };

export function evaluatePhilPenInputs(inputs: PhilPenFormInputs): PhilPenEvaluation {
  const ageVal = parsePositiveFloat(inputs.age);
  const sbpVal = parsePositiveFloat(inputs.sbp);
  const dbpVal = parsePositiveFloat(inputs.dbp);
  const fbsRaw = parsePositiveFloat(inputs.fbs);
  const cholRaw = parsePositiveFloat(inputs.cholesterol);
  const bmiVal = parsePositiveFloat(inputs.bmi);

  const cholUnit: LabConcentrationUnit = inputs.cholesterolUnit ?? 'mg/dL';
  const fbsUnit: LabConcentrationUnit = inputs.fbsUnit ?? 'mg/dL';

  const cholMgDl =
    cholRaw !== undefined
      ? cholUnit === 'mmol/L'
        ? cholRaw * CHOLESTEROL_MMOL_TO_MGDL
        : cholRaw
      : undefined;
  const fbsMgDl =
    fbsRaw !== undefined
      ? fbsUnit === 'mmol/L'
        ? fbsRaw * FBS_MMOL_TO_MGDL
        : fbsRaw
      : undefined;

  const hasInvalidAge = Boolean(inputs.age.trim()) && ageVal === undefined;
  const hasInvalidSbp = Boolean(inputs.sbp.trim()) && sbpVal === undefined;
  const hasInvalidDbp = Boolean(inputs.dbp.trim()) && dbpVal === undefined;
  const hasInvalidChol = Boolean(inputs.cholesterol.trim()) && cholRaw === undefined;
  const hasInvalidFbs = Boolean(inputs.fbs.trim()) && fbsRaw === undefined;
  const hasInvalidBmi = Boolean(inputs.bmi.trim()) && bmiVal === undefined;

  const inputWarnings: string[] = [];
  if (hasInvalidDbp) {
    inputWarnings.push(
      'Diastolic BP must be a positive number (mmHg) — malformed value is ignored and cannot trigger hypertensive crisis checks.',
    );
  }
  if (hasInvalidChol) {
    inputWarnings.push(
      `Total cholesterol must be a positive number (${cholUnit}) — malformed value is ignored.`,
    );
  } else if (cholRaw !== undefined) {
    if (cholUnit === 'mg/dL' && cholRaw < 50) {
      inputWarnings.push(
        `Total cholesterol (${cholRaw} mg/dL) is implausibly low for mg/dL — check if this is in mmol/L (e.g. ${cholRaw} mmol/L ≈ ${Math.round(cholRaw * CHOLESTEROL_MMOL_TO_MGDL)} mg/dL) and switch the unit toggle.`,
      );
    } else if (cholUnit === 'mmol/L' && cholRaw > 30) {
      inputWarnings.push(
        `Total cholesterol (${cholRaw} mmol/L) is implausibly high for mmol/L — check if this value is in mg/dL and switch the unit toggle.`,
      );
    }
  }
  if (hasInvalidFbs) {
    inputWarnings.push(
      `Fasting blood sugar must be a positive number (${fbsUnit}) — malformed value is ignored.`,
    );
  } else if (fbsRaw !== undefined) {
    if (fbsUnit === 'mg/dL' && fbsRaw < 30) {
      inputWarnings.push(
        `Fasting blood sugar (${fbsRaw} mg/dL) is implausibly low for mg/dL — check if this is in mmol/L (e.g. ${fbsRaw} mmol/L ≈ ${Math.round(fbsRaw * FBS_MMOL_TO_MGDL)} mg/dL) and switch the unit toggle.`,
      );
    } else if (fbsUnit === 'mmol/L' && fbsRaw > 50) {
      inputWarnings.push(
        `Fasting blood sugar (${fbsRaw} mmol/L) is implausibly high for mmol/L — check if this value is in mg/dL and switch the unit toggle.`,
      );
    }
  }
  if (hasInvalidBmi) {
    inputWarnings.push('BMI must be a positive number (kg/m²) — malformed value is ignored.');
  }

  const hasHypertensiveCrisis = Boolean(
    (sbpVal !== undefined && sbpVal >= 180) || (dbpVal !== undefined && dbpVal >= 110),
  );
  const hasEstablishedCvd = inputs.priorAnginaMi || inputs.priorStrokeTia;
  const hasUrgentSymptom = inputs.severeChestPain || inputs.transientNeuro;
  const hasAnyOverride = hasHypertensiveCrisis || hasEstablishedCvd || hasUrgentSymptom;

  const hasAnyInput = Boolean(
    inputs.age.trim() ||
      inputs.sbp.trim() ||
      inputs.dbp.trim() ||
      inputs.fbs.trim() ||
      inputs.cholesterol.trim() ||
      inputs.bmi.trim() ||
      inputs.smoker ||
      inputs.diabetes ||
      hasAnyOverride,
  );

  if (!hasAnyInput) {
    return { status: 'empty' };
  }

  // Full percentage score is ONLY computed when both Age and Systolic BP are entered
  if (ageVal !== undefined && sbpVal !== undefined) {
    const result = calculatePhilPenRisk({
      ageYears: ageVal,
      sex: inputs.sex,
      isSmoker: inputs.smoker,
      systolicBp: sbpVal,
      diastolicBp: dbpVal,
      diagnosedDiabetes: inputs.diabetes,
      fastingBloodSugarMgDl: fbsMgDl,
      totalCholesterolMgDl: cholMgDl,
      bodyMassIndex: bmiVal,
      hasAnginaOrHeartAttack: inputs.priorAnginaMi,
      hasStrokeOrTia: inputs.priorStrokeTia,
      severeChestPainOver30Mins: inputs.severeChestPain,
      transientNeurologicalDeficits: inputs.transientNeuro,
    });

    const ageCalibrationNotice =
      ageVal < 40 || ageVal > 79
        ? 'Clinical note: WHO/DOH PHILPEN 10-year CVD risk charts are calibrated for adults aged 40–79 years. Interpret scores outside this range with clinical judgment.'
        : null;

    return { status: 'ready', result, ageCalibrationNotice, inputWarnings };
  }

  // Urgent warning symptoms, established CVD, or hypertensive crisis override without Age+SBP
  if (hasAnyOverride) {
    if (hasHypertensiveCrisis && hasUrgentSymptom) {
      return {
        status: 'override-only',
        riskBand: 'BandE',
        badgeLabel: 'Band E · Critical Risk',
        badgeVariant: 'emergency',
        overrideTitle: 'Hypertensive Emergency + Urgent Warning Symptoms',
        overrideReason:
          'Blood pressure ≥ 180/110 mmHg with severe prolonged chest pain (> 30 min) or acute neurological deficits warrants immediate Band E emergency referral.',
        recommendation:
          'EMERGENCY: Hypertensive crisis with acute warning symptoms. Immediate emergency referral, ECG/neurologic evaluation, and urgent intervention required.',
        missingScoreNotice:
          'Enter both Age and Systolic BP to also document the full point-based risk chart.',
        inputWarnings,
      };
    }

    if (hasHypertensiveCrisis) {
      return {
        status: 'override-only',
        riskBand: 'BandE',
        badgeLabel: 'Band E · Critical Risk',
        badgeVariant: 'emergency',
        overrideTitle: 'Hypertensive Emergency Override',
        overrideReason:
          'Blood pressure ≥ 180/110 mmHg warrants immediate Band E classification regardless of chart score.',
        recommendation:
          'EMERGENCY: Hypertensive crisis. Immediate specialist referral and aggressive antihypertensive intervention required.',
        missingScoreNotice:
          'Enter both Age and Systolic BP to also document the full point-based risk chart.',
        inputWarnings,
      };
    }

    if (hasUrgentSymptom && hasEstablishedCvd) {
      return {
        status: 'override-only',
        riskBand: 'BandE',
        badgeLabel: 'Urgent Clinical Alert',
        badgeVariant: 'emergency',
        overrideTitle: 'Urgent Warning Symptoms + Established CVD',
        overrideReason:
          'Severe prolonged chest pain (> 30 min) or acute neurological deficits with established CVD require immediate emergency referral (Band E ≥40%).',
        recommendation:
          'EMERGENCY: Acute warning symptoms in a patient with established CVD. Immediate emergency referral and acute coronary/stroke evaluation required — do not defer to routine follow-up.',
        missingScoreNotice:
          'Enter both Age and Systolic BP if you also want to record baseline risk vitals.',
        inputWarnings,
      };
    }

    if (hasEstablishedCvd) {
      return {
        status: 'override-only',
        riskBand: 'BandE',
        badgeLabel: 'Band E · Critical Risk',
        badgeVariant: 'emergency',
        overrideTitle: 'Established CVD Override',
        overrideReason:
          'History of documented Angina, Heart Attack, Stroke, or TIA elevates patient immediately to Band E (≥40%).',
        recommendation:
          'Very High Risk: Established cardiovascular or cerebrovascular disease. Intensive secondary prevention, high-intensity statin, and cardiology follow-up.',
        missingScoreNotice:
          'Enter both Age and Systolic BP if you also want to record baseline risk vitals.',
        inputWarnings,
      };
    }

    return {
      status: 'override-only',
      riskBand: 'BandD',
      badgeLabel: 'Urgent Clinical Alert',
      badgeVariant: 'emergency',
      overrideTitle: 'Urgent Warning Symptoms Flagged',
      overrideReason:
        'Severe prolonged chest pain (> 30 min) or acute neurological deficits require immediate emergency assessment.',
      recommendation:
        'EMERGENCY: Acute warning symptoms (severe chest pain > 30 min or transient neurological deficits). Immediate emergency referral and acute coronary/stroke assessment required.',
      missingScoreNotice:
        '10-year percentage risk band requires Age and Systolic BP; urgent symptoms independently elevate clinical priority.',
      inputWarnings,
    };
  }

  // Incomplete baseline fields (e.g. only smoker/diabetes toggled or only Age or only SBP)
  if (hasInvalidAge || hasInvalidSbp) {
    return {
      status: 'incomplete',
      validationMessage:
        'Enter valid positive values for both Age (years) and Systolic BP (mmHg) to calculate a 10-year PHILPEN CVD risk band.',
      inputWarnings,
    };
  }

  if (ageVal === undefined && sbpVal === undefined) {
    return {
      status: 'incomplete',
      validationMessage:
        'Enter both Age (years) and Systolic BP (mmHg) to calculate a 10-year PHILPEN CVD risk band.',
      inputWarnings,
    };
  }

  if (ageVal === undefined) {
    return {
      status: 'incomplete',
      validationMessage:
        'Enter patient Age (years) alongside Systolic BP to calculate a 10-year PHILPEN CVD risk band.',
      inputWarnings,
    };
  }

  return {
    status: 'incomplete',
    validationMessage:
      'Enter Systolic BP (mmHg) alongside Age to calculate a 10-year PHILPEN CVD risk band.',
    inputWarnings,
  };
}

export interface ObEddEvaluation {
  result: ObEddResult | null;
  validationMessage: string | null;
}

export function evaluateObEddInputs(params: {
  lmpDate: string;
  cycleLength: string;
  refDate: string;
}): ObEddEvaluation {
  const { lmpDate, cycleLength, refDate } = params;
  const lmpTrimmed = lmpDate.trim();
  const cycleTrimmed = cycleLength.trim();
  const refTrimmed = refDate.trim();

  // Check cycle length range (20–45 days) whenever provided
  let parsedCycle = 28;
  if (cycleTrimmed) {
    const num = Number(cycleTrimmed);
    if (!Number.isFinite(num) || Math.round(num) < 20 || Math.round(num) > 45) {
      return {
        result: null,
        validationMessage: 'Cycle length must be between 20 and 45 days (standard is 28 days).',
      };
    }
    parsedCycle = Math.round(num);
  }

  if (!lmpTrimmed) {
    return { result: null, validationMessage: null };
  }

  // Allow user to finish typing YYYY-MM-DD before warning on incomplete string
  if (lmpTrimmed.length < 10) {
    return { result: null, validationMessage: null };
  }

  const lmpMs = parseStrictIsoUtcMidnight(lmpTrimmed);
  if (lmpMs === null) {
    return {
      result: null,
      validationMessage: 'Enter a valid Last Menstrual Period (LMP) calendar date in YYYY-MM-DD format.',
    };
  }

  const effectiveRef = refTrimmed || getTodayIsoDate();
  if (effectiveRef.length < 10) {
    return { result: null, validationMessage: null };
  }
  const refMs = parseStrictIsoUtcMidnight(effectiveRef);
  if (refMs === null) {
    return {
      result: null,
      validationMessage: 'Enter a valid reference date in YYYY-MM-DD format.',
    };
  }

  const aogTotalDays = Math.floor((refMs - lmpMs) / MS_PER_DAY);
  if (aogTotalDays < 0) {
    return {
      result: null,
      validationMessage: `LMP (${lmpTrimmed}) cannot be in the future relative to the reference date (${effectiveRef}).`,
    };
  }

  if (aogTotalDays > 320) {
    return {
      result: null,
      validationMessage: `LMP is ${aogTotalDays} days before the reference date. Valid range is 0–320 days (up to ~45 weeks) prior to the reference date.`,
    };
  }

  const result = calculateObEddAndAog({
    lmpDateStr: lmpTrimmed,
    cycleLengthDays: parsedCycle,
    referenceDateStr: effectiveRef,
  });

  return {
    result,
    validationMessage: result
      ? null
      : 'Unable to calculate due date. Check that LMP is within 0–320 days and cycle length is 20–45 days.',
  };
}

export interface RenalEvaluation {
  result: RenalFunctionResult | null;
  validationMessage: string | null;
  weightWarning: string | null;
  scrPlausibilityWarning: string | null;
}

export function evaluateRenalInputs(params: {
  scrValue: string;
  scrUnit: CreatinineUnit;
  renalAge: string;
  renalSex: BiologicalSex;
  renalWeight: string;
}): RenalEvaluation {
  const { scrValue, scrUnit, renalAge, renalSex, renalWeight } = params;
  const scrTrimmed = scrValue.trim();
  const ageTrimmed = renalAge.trim();
  const weightTrimmed = renalWeight.trim();

  const scrNum = scrTrimmed ? Number(scrTrimmed) : undefined;
  const ageNum = ageTrimmed ? Number(ageTrimmed) : undefined;
  const weightNum = weightTrimmed ? Number(weightTrimmed) : undefined;

  const weightWarning =
    weightTrimmed && (!Number.isFinite(weightNum) || (weightNum ?? 0) <= 0)
      ? 'Weight must be greater than 0 kg to estimate Cockcroft-Gault CrCl.'
      : null;

  const scrPlausibilityWarning =
    scrUnit === 'umol/L' &&
    scrNum !== undefined &&
    Number.isFinite(scrNum) &&
    scrNum > 0 &&
    scrNum < 15
      ? `Serum creatinine (${scrNum} µmol/L) is unusually low — check if this value is in mg/dL (e.g. 1.1 mg/dL ≈ 97 µmol/L) and switch the unit toggle.`
      : null;

  if (scrTrimmed && (!Number.isFinite(scrNum) || (scrNum ?? 0) <= 0)) {
    return {
      result: null,
      validationMessage: `Serum creatinine must be greater than 0 ${scrUnit}.`,
      weightWarning,
      scrPlausibilityWarning: null,
    };
  }

  if (ageTrimmed) {
    if (!Number.isFinite(ageNum) || (ageNum ?? 0) <= 0) {
      return {
        result: null,
        validationMessage: 'Enter a valid adult age between 18 and 120 years.',
        weightWarning,
        scrPlausibilityWarning,
      };
    }
    if ((ageNum as number) < 18) {
      return {
        result: null,
        validationMessage:
          'CKD-EPI 2021 eGFR is validated for adults aged 18–120 years. Use a pediatric equation (e.g. Bedside Schwartz) for patients under 18.',
        weightWarning,
        scrPlausibilityWarning,
      };
    }
    if ((ageNum as number) > 120) {
      return {
        result: null,
        validationMessage: 'CKD-EPI 2021 eGFR is validated for adults aged 18–120 years.',
        weightWarning,
        scrPlausibilityWarning,
      };
    }
  }

  if (scrNum === undefined || ageNum === undefined) {
    return { result: null, validationMessage: null, weightWarning, scrPlausibilityWarning };
  }

  const result = calculateRenalFunction({
    creatinineValue: scrNum,
    creatinineUnit: scrUnit,
    ageYears: ageNum,
    sex: renalSex,
    weightKg: weightNum !== undefined && Number.isFinite(weightNum) && weightNum > 0 ? weightNum : undefined,
  });

  return {
    result,
    validationMessage: null,
    weightWarning,
    scrPlausibilityWarning,
  };
}

export interface PediatricDoseEvaluation {
  result: PediatricDoseResult | null;
  validationMessage: string | null;
  concentrationWarning: string | null;
}

export function evaluatePediatricDoseInputs(params: {
  doseWeight: string;
  doseMgPerKg: string;
  doseMode: PediatricDoseMode;
  dosesPerDay: number;
  concMg: string;
  concMl: string;
  maxDailyMg: string;
  maxSingleDoseMg?: string;
  maxMgPerKgPerDay?: string;
}): PediatricDoseEvaluation {
  const {
    doseWeight,
    doseMgPerKg,
    doseMode,
    dosesPerDay,
    concMg,
    concMl,
    maxDailyMg,
    maxSingleDoseMg = '',
    maxMgPerKgPerDay = '',
  } = params;
  const wTrim = doseWeight.trim();
  const mgTrim = doseMgPerKg.trim();
  const maxDailyTrim = maxDailyMg.trim();
  const maxSingleTrim = maxSingleDoseMg.trim();
  const maxMgKgTrim = maxMgPerKgPerDay.trim();
  const concMgTrim = concMg.trim();
  const concMlTrim = concMl.trim();

  const w = parsePositiveFloat(doseWeight);
  const mgKg = parsePositiveFloat(doseMgPerKg);
  const parsedMaxDaily = parsePositiveFloat(maxDailyMg);
  const parsedMaxSingle = parsePositiveFloat(maxSingleDoseMg);
  const parsedMaxMgKg = parsePositiveFloat(maxMgPerKgPerDay);
  const parsedConcMg = parsePositiveFloat(concMg);
  const parsedConcMl = parsePositiveFloat(concMl);

  let concentrationWarning: string | null = null;
  if ((concMgTrim && parsedConcMg === undefined) || (concMlTrim && parsedConcMl === undefined)) {
    concentrationWarning =
      'Liquid strength (mg) and volume (mL) must both be positive numbers to compute liquid mL doses.';
  } else if (Boolean(concMgTrim) !== Boolean(concMlTrim)) {
    concentrationWarning =
      'Enter both medicine strength (mg) and liquid volume (mL) to compute liquid mL doses.';
  }

  if (wTrim && w === undefined) {
    return {
      result: null,
      validationMessage: 'Child weight must be greater than 0 kg.',
      concentrationWarning,
    };
  }
  if (mgTrim && mgKg === undefined) {
    return {
      result: null,
      validationMessage: 'Target dose must be greater than 0 mg/kg.',
      concentrationWarning,
    };
  }
  if (maxDailyTrim && parsedMaxDaily === undefined) {
    return {
      result: null,
      validationMessage:
        'Daily safety limit must be a positive number in mg/day (e.g. 4000, without commas) — fix or clear it before prescribing.',
      concentrationWarning,
    };
  }
  if (maxSingleTrim && parsedMaxSingle === undefined) {
    return {
      result: null,
      validationMessage:
        'Single-dose safety limit must be a positive number in mg (e.g. 1000, without commas) — fix or clear it before prescribing.',
      concentrationWarning,
    };
  }
  if (maxMgKgTrim && parsedMaxMgKg === undefined) {
    return {
      result: null,
      validationMessage:
        'Weight-based daily limit must be a positive number in mg/kg/day (e.g. 75) — fix or clear it before prescribing.',
      concentrationWarning,
    };
  }

  if (!w || !mgKg) {
    return { result: null, validationMessage: null, concentrationWarning };
  }

  return {
    result: calculatePediatricDose({
      weightKg: w,
      doseMgPerKg: mgKg,
      mode: doseMode,
      dosesPerDay,
      concentrationMg: parsedConcMg,
      concentrationMl: parsedConcMl,
      maxDailyDoseMg: parsedMaxDaily,
      maxSingleDoseMg: parsedMaxSingle,
      maxMgPerKgPerDay: parsedMaxMgKg,
    }),
    validationMessage: null,
    concentrationWarning,
  };
}

// ---------------------------------------------------------------------------
// Chart-Ready Clinical Summary Formatters (SOAP note clipboard output)
// ---------------------------------------------------------------------------

export function formatBmiClinicalSummary(params: {
  result: BmiBsaResult;
  weightKg: number;
  heightCm: number;
  sex: 'unspecified' | BiologicalSex;
}): string {
  const { result, weightKg, heightCm, sex } = params;
  const parts = [
    `BMI & Body Size: Wt ${weightKg.toFixed(1)} kg, Ht ${heightCm.toFixed(1)} cm`,
    `BMI ${result.bmi.toFixed(1)} kg/m² (Asia-Pacific: ${result.asiaPacific.label}; WHO Global: ${result.whoGlobal.label})`,
    `BSA ${result.bsaMosteller.toFixed(2)} m² (Mosteller) / ${result.bsaDuBois.toFixed(2)} m² (Du Bois)`,
  ];
  if (result.idealBodyWeightKg !== null && sex !== 'unspecified') {
    parts.push(`Ideal Body Weight (Devine, ${sex === 'male' ? 'Male' : 'Female'}): ${result.idealBodyWeightKg.toFixed(1)} kg`);
  }
  return parts.join(' | ');
}

export function formatPhilPenClinicalSummary(params: {
  evaluation: Extract<PhilPenEvaluation, { status: 'ready' | 'override-only' }>;
  inputs: PhilPenFormInputs;
}): string {
  const { evaluation, inputs } = params;
  const cholUnit: LabConcentrationUnit = inputs.cholesterolUnit ?? 'mg/dL';
  const fbsUnit: LabConcentrationUnit = inputs.fbsUnit ?? 'mg/dL';
  const sbpVal = parsePositiveFloat(inputs.sbp);
  const dbpVal = parsePositiveFloat(inputs.dbp);
  const cholVal = parsePositiveFloat(inputs.cholesterol);
  const fbsVal = parsePositiveFloat(inputs.fbs);
  const bmiVal = parsePositiveFloat(inputs.bmi);

  const vitals: string[] = [];
  if (inputs.age.trim()) vitals.push(`${inputs.age.trim()}yo ${inputs.sex}`);
  if (sbpVal !== undefined && dbpVal !== undefined) {
    vitals.push(`BP ${inputs.sbp.trim()}/${inputs.dbp.trim()} mmHg`);
  } else if (sbpVal !== undefined) {
    vitals.push(`SBP ${inputs.sbp.trim()} mmHg`);
  } else if (dbpVal !== undefined) {
    vitals.push(`DBP ${inputs.dbp.trim()} mmHg`);
  }
  if (cholVal !== undefined) {
    vitals.push(
      cholUnit === 'mmol/L'
        ? `TC ${inputs.cholesterol.trim()} mmol/L (${Math.round(cholVal * CHOLESTEROL_MMOL_TO_MGDL)} mg/dL)`
        : `TC ${inputs.cholesterol.trim()} mg/dL`,
    );
  }
  if (fbsVal !== undefined) {
    vitals.push(
      fbsUnit === 'mmol/L'
        ? `FBS ${inputs.fbs.trim()} mmol/L (${Math.round(fbsVal * FBS_MMOL_TO_MGDL)} mg/dL)`
        : `FBS ${inputs.fbs.trim()} mg/dL`,
    );
  }
  if (bmiVal !== undefined) {
    vitals.push(`BMI ${inputs.bmi.trim()} kg/m²`);
  }
  if (inputs.smoker) vitals.push('Smoker');
  if (inputs.diabetes) vitals.push('Diabetes');

  if (evaluation.status === 'override-only') {
    const header = `PHILPEN CVD Assessment (${evaluation.badgeLabel} — ${evaluation.overrideTitle})`;
    const context = vitals.length > 0 ? ` [${vitals.join(', ')}]` : '';
    return `${header}${context}: ${evaluation.overrideReason} Plan: ${evaluation.recommendation}`;
  }

  const band = riskBandMeta(evaluation.result.riskBand);
  const scoreDetail = evaluation.result.crisisOverrideApplied
    ? 'Override applied'
    : `${evaluation.result.totalPoints} pts`;
  const parts = [
    `PHILPEN 10-Yr CVD Risk: ${band.label} (${evaluation.result.calculatedScorePercent.toFixed(1)}%, ${scoreDetail})`,
  ];
  if (vitals.length > 0) parts.push(vitals.join(', '));
  if (evaluation.result.crisisOverrideApplied && evaluation.result.overrideReason) {
    parts.push(`Override: ${evaluation.result.overrideReason}`);
  }
  parts.push(`Plan: ${evaluation.result.managementRecommendation}`);
  if (evaluation.ageCalibrationNotice) {
    parts.push('Note: Age outside 40–79y WHO/PHILPEN chart calibration range.');
  }
  return parts.join(' | ');
}

export function formatPediatricZScoreClinicalSummary(params: {
  result: ExtendedPediatricZScoreResult;
  sex: 'Male' | 'Female';
  weightKg: string;
  assessmentDate?: string;
}): string {
  const { result, sex, weightKg, assessmentDate } = params;
  const { indicators, abnormalIndicators } = classifyPediatricZScoreIndicators(result);
  const byCode = new Map(indicators.map((ind) => [ind.shortCode, ind]));

  const parts = [
    `WHO Child Growth (${sex}, ${result.ageInMonths} mo${assessmentDate ? `, assessed ${assessmentDate}` : ''})`,
    `Wt ${weightKg} kg, Adj Ht/Len ${result.adjustedLengthHeightCm.toFixed(1)} cm`,
  ];
  const zParts: string[] = [];
  for (const code of ['WFA', 'HFA', 'WFH', 'BAZ'] as const) {
    const ind = byCode.get(code);
    if (ind) {
      zParts.push(`${code} ${ind.zScore.toFixed(2)} SD (${ind.classification})`);
    }
  }
  if (zParts.length > 0) parts.push(`Z-scores: ${zParts.join(', ')}`);
  if (abnormalIndicators.length > 0) {
    parts.push(
      `Flags: ${abnormalIndicators.map((ind) => `${ind.classification} (${ind.shortCode} ${ind.zScore.toFixed(2)} SD)`).join(', ')}`,
    );
  }
  if (result.philHealthZScoreCategory) {
    parts.push(`PhilHealth WFH Category: ${result.philHealthZScoreCategory}`);
  }
  if (result.interpretation) parts.push(result.interpretation);
  return parts.join(' | ');
}

export function formatObEddClinicalSummary(params: {
  result: ObEddResult;
  referenceDate: string;
}): string {
  const { result, referenceDate } = params;
  const timing =
    result.daysRemaining >= 0
      ? `${result.daysRemaining}d remaining`
      : `${Math.abs(result.daysRemaining)}d past EDD`;
  return [
    `OB Dating (as of ${referenceDate}): LMP ${result.lmpDateStr} (${result.cycleLengthDays}-day cycle)`,
    `AOG ${result.aogFormatted} (${result.trimesterLabel}, ${result.progressPercent}%)`,
    `EDD ${result.eddDateStr} (${timing})`,
    `Est. Conception ${result.conceptionDateStr}`,
  ].join(' | ');
}

export function formatPediatricDoseClinicalSummary(params: {
  result: PediatricDoseResult;
  weightKg: string;
  doseMgPerKg: string;
  doseMode: PediatricDoseMode;
  presetName?: string | null;
  concentrationMg?: string;
  concentrationMl?: string;
}): string {
  const {
    result,
    weightKg,
    doseMgPerKg,
    doseMode,
    presetName,
    concentrationMg,
    concentrationMl,
  } = params;
  const medLabel = presetName ? `${presetName} ` : '';
  const validConcMg = concentrationMg ? parsePositiveFloat(concentrationMg) : undefined;
  const validConcMl = concentrationMl ? parsePositiveFloat(concentrationMl) : undefined;
  const strengthText =
    validConcMg !== undefined && validConcMl !== undefined
      ? ` of ${concentrationMg!.trim()} mg/${concentrationMl!.trim()} mL`
      : '';

  const singleMl = result.singleDoseMl !== null ? ` (${result.singleDoseMl} mL${strengthText})` : '';
  const dailyMl =
    result.dailyTotalMl !== null ? ` (${result.dailyTotalMl} mL/day${strengthText})` : '';

  const parts = [
    `Pediatric Dosing — ${medLabel}(Wt ${weightKg} kg @ ${doseMgPerKg} mg/kg/${doseMode === 'perDay' ? 'day' : 'dose'})`,
  ];

  if (result.exceedsAnyCap && result.cappedDailyTotalMg !== null && result.cappedSingleDoseMg !== null) {
    const capMl =
      result.cappedSingleDoseMl !== null ? ` (${result.cappedSingleDoseMl} mL${strengthText})` : '';
    const capDailyMl =
      result.cappedDailyTotalMl !== null
        ? ` (${result.cappedDailyTotalMl} mL/day${strengthText})`
        : '';
    const alertHeader = result.exceedsMaxDaily
      ? `ALERT: Exceeds daily cap (${result.cappedDailyTotalMg} mg/day)`
      : `ALERT: ${result.capAlertReason ?? 'Exceeds safety cap'}`;
    parts.push(
      `${alertHeader}; capped single dose ${result.cappedSingleDoseMg} mg${capMl} q${result.intervalHours}h (${result.cappedDailyTotalMg} mg/day${capDailyMl})`,
    );
    parts.push(
      `Uncapped calculated: ${result.singleDoseMg} mg${singleMl} q${result.intervalHours}h (${result.dailyTotalMg} mg/day${dailyMl})`,
    );
  } else {
    parts.push(
      `Single dose: ${result.singleDoseMg} mg${singleMl} every ${result.intervalHours}h (${result.dosesPerDay}x/day)`,
    );
    parts.push(`Daily total: ${result.dailyTotalMg} mg/day${dailyMl}`);
  }

  return parts.join(' | ');
}

export function formatRenalClinicalSummary(params: {
  result: RenalFunctionResult;
  ageYears: string;
  sex: BiologicalSex;
  scrRaw: string;
  scrUnit: CreatinineUnit;
  weightKg?: string;
}): string {
  const { result, ageYears, sex, scrRaw, scrUnit, weightKg } = params;
  const parts = [
    `Renal Function (${ageYears}yo ${sex === 'male' ? 'Male' : 'Female'}, SCr ${scrRaw} ${scrUnit}${scrUnit === 'umol/L' ? ` / ${result.creatinineMgDl.toFixed(2)} mg/dL` : ''})`,
    `eGFR (CKD-EPI 2021): ${result.egfrCkdEpi2021} mL/min/1.73m² (${result.kdigoStage} · ${result.kdigoLabel})`,
  ];
  if (result.cockcroftGaultCrCl !== null) {
    const weightPrefix = weightKg && weightKg.trim() ? `Weight: ${weightKg.trim()} kg · ` : '';
    parts.push(`${weightPrefix}Cockcroft-Gault CrCl: ${result.cockcroftGaultCrCl} mL/min`);
  }
  return parts.join(' | ');
}

async function copySummaryWithFeedback(summary: string, label: string): Promise<void> {
  const copied = await copyTextToClipboard(summary);
  if (copied) {
    notify.success(`${label} copied to clipboard.`);
  } else {
    notify.error(`Could not copy ${label.toLowerCase()}.`);
  }
}

export default function ClinicalCalculatorsSection({
  activeTool,
  onSelectTool,
  canAccessPediatricZScore,
}: ClinicalCalculatorsSectionProps) {
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(() => createStyles(scaleSpace), [themeVersion, scaleSpace]);

  const { isCompact, width } = useBreakpoint();
  const twoColWorkbench = !isCompact && width >= 860;
  const inputGroupStyle = isCompact ? styles.inputCol : styles.inputWrapRow;
  const inputCellStyle = isCompact ? styles.fullWidth : styles.inputCell;

  const calculatorOptions = useMemo(
    () => getVisibleCalculatorOptions(canAccessPediatricZScore),
    [canAccessPediatricZScore],
  );

  // Explicit balanced row layout for the 4 medicine presets: 2x2 on tablet/desktop/standard mobile, 1-col on narrow mobile
  const presetColumns = isCompact && width < 420 ? 1 : 2;
  const presetRows = useMemo(() => {
    const rows: (typeof PEDIATRIC_DOSE_PRESETS)[] = [];
    for (let i = 0; i < PEDIATRIC_DOSE_PRESETS.length; i += presetColumns) {
      rows.push(PEDIATRIC_DOSE_PRESETS.slice(i, i + presetColumns));
    }
    return rows;
  }, [presetColumns]);

  // ── 1. BMI & BSA State ────────────────────────────────────────────────────
  const [bmiUnit, setBmiUnit] = useState<'metric' | 'imperial'>('metric');
  const [bmiSex, setBmiSex] = useState<'unspecified' | BiologicalSex>('unspecified');
  const [weightInput, setWeightInput] = useState('');
  const [heightCmInput, setHeightCmInput] = useState('');
  const [heightFtInput, setHeightFtInput] = useState('');
  const [heightInInput, setHeightInInput] = useState('');

  const bmiEval = useMemo(
    () =>
      evaluateBmiInputs({
        unit: bmiUnit,
        sex: bmiSex,
        weightInput,
        heightCmInput,
        heightFtInput,
        heightInInput,
      }),
    [bmiUnit, bmiSex, weightInput, heightCmInput, heightFtInput, heightInInput],
  );

  // ── 2. PHILPEN CVD Risk State ─────────────────────────────────────────────
  const [cvdAge, setCvdAge] = useState('');
  const [cvdSex, setCvdSex] = useState<'Male' | 'Female'>('Male');
  const [cvdSmoker, setCvdSmoker] = useState(false);
  const [cvdDiabetes, setCvdDiabetes] = useState(false);
  const [cvdSbp, setCvdSbp] = useState('');
  const [cvdDbp, setCvdDbp] = useState('');
  const [cvdFbs, setCvdFbs] = useState('');
  const [cvdFbsUnit, setCvdFbsUnit] = useState<LabConcentrationUnit>('mg/dL');
  const [cvdCholesterol, setCvdCholesterol] = useState('');
  const [cvdCholUnit, setCvdCholUnit] = useState<LabConcentrationUnit>('mg/dL');
  const [cvdBmi, setCvdBmi] = useState('');
  const [cvdPriorAnginaMi, setCvdPriorAnginaMi] = useState(false);
  const [cvdPriorStrokeTia, setCvdPriorStrokeTia] = useState(false);
  const [cvdSevereChestPain, setCvdSevereChestPain] = useState(false);
  const [cvdTransientNeuro, setCvdTransientNeuro] = useState(false);

  const philpenInputs = useMemo<PhilPenFormInputs>(
    () => ({
      age: cvdAge,
      sex: cvdSex,
      smoker: cvdSmoker,
      diabetes: cvdDiabetes,
      sbp: cvdSbp,
      dbp: cvdDbp,
      fbs: cvdFbs,
      fbsUnit: cvdFbsUnit,
      cholesterol: cvdCholesterol,
      cholesterolUnit: cvdCholUnit,
      bmi: cvdBmi,
      priorAnginaMi: cvdPriorAnginaMi,
      priorStrokeTia: cvdPriorStrokeTia,
      severeChestPain: cvdSevereChestPain,
      transientNeuro: cvdTransientNeuro,
    }),
    [
      cvdAge,
      cvdSex,
      cvdSmoker,
      cvdDiabetes,
      cvdSbp,
      cvdDbp,
      cvdFbs,
      cvdFbsUnit,
      cvdCholesterol,
      cvdCholUnit,
      cvdBmi,
      cvdPriorAnginaMi,
      cvdPriorStrokeTia,
      cvdSevereChestPain,
      cvdTransientNeuro,
    ],
  );

  const philpenEval = useMemo(() => evaluatePhilPenInputs(philpenInputs), [philpenInputs]);
  const hasCvdInputs = philpenEval.status !== 'empty';

  // ── 3. Pediatric Growth Z-Score State ─────────────────────────────────────
  const [zDob, setZDob] = useState('');
  const [zAssessmentDate, setZAssessmentDate] = useState(getTodayIsoDate());
  const [zSex, setZSex] = useState<'Male' | 'Female'>('Male');
  const [zWeight, setZWeight] = useState('');
  const [zLength, setZLength] = useState('');
  const [zPosture, setZPosture] = useState<'recumbent' | 'standing'>('recumbent');
  const [zLoading, setZLoading] = useState(false);
  const [zError, setZError] = useState<string | null>(null);
  const [zResult, setZResult] = useState<ExtendedPediatricZScoreResult | null>(null);

  const handleCalculateZScore = useCallback(async () => {
    const dobTrimmed = zDob.trim();
    const assessmentTrimmed = zAssessmentDate.trim();
    const w = parsePositiveFloat(zWeight);
    const len = parsePositiveFloat(zLength);
    if (!dobTrimmed || parseStrictIsoUtcMidnight(dobTrimmed) === null || !w || !len) {
      setZError('Enter a valid date of birth (YYYY-MM-DD), weight (kg), and length/height (cm).');
      return;
    }
    if (assessmentTrimmed) {
      const assessMs = parseStrictIsoUtcMidnight(assessmentTrimmed);
      const dobMs = parseStrictIsoUtcMidnight(dobTrimmed);
      if (assessMs === null) {
        setZError('Enter a valid assessment date (YYYY-MM-DD) or leave blank for today.');
        return;
      }
      if (dobMs !== null && assessMs < dobMs) {
        setZError('Assessment date cannot be earlier than the child’s date of birth.');
        return;
      }
    }

    setZLoading(true);
    setZError(null);
    const [res, err] = await clinicService.calculatePediatricZScore({
      dateOfBirth: dobTrimmed,
      sex: zSex,
      weightKg: w,
      lengthOrHeightCm: len,
      isMeasuredRecumbent: zPosture === 'recumbent',
      ...(assessmentTrimmed ? { assessmentDate: assessmentTrimmed } : {}),
    });
    if (err || !res) {
      setZResult(null);
      setZError(
        err?.message ||
          'Unable to compute WHO Z-scores. Ensure the child is under 5 years (0–60 months).',
      );
    } else {
      setZResult(res);
    }
    setZLoading(false);
  }, [zDob, zAssessmentDate, zSex, zWeight, zLength, zPosture]);

  // ── 4. OB EDD / AOG State ─────────────────────────────────────────────────
  const [lmpDate, setLmpDate] = useState('');
  const [cycleLength, setCycleLength] = useState('28');
  const [refDate, setRefDate] = useState(getTodayIsoDate());

  const obEval = useMemo(
    () => evaluateObEddInputs({ lmpDate, cycleLength, refDate }),
    [lmpDate, cycleLength, refDate],
  );

  // ── 5. Dosing & eGFR State ────────────────────────────────────────────────
  const [dosingSubMode, setDosingSubMode] = useState<'pediatric' | 'egfr'>('pediatric');

  // Pediatric Dosing
  const [doseWeight, setDoseWeight] = useState('');
  const [doseMgPerKg, setDoseMgPerKg] = useState('');
  const [doseMode, setDoseMode] = useState<PediatricDoseMode>('perDay');
  const [dosesPerDay, setDosesPerDay] = useState<'1' | '2' | '3' | '4'>('3');
  const [concMg, setConcMg] = useState('250');
  const [concMl, setConcMl] = useState('5');
  const [maxDailyMg, setMaxDailyMg] = useState('');
  const [maxSingleMg, setMaxSingleMg] = useState('');
  const [maxMgPerKgDay, setMaxMgPerKgDay] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [activePresetNote, setActivePresetNote] = useState<string | null>(null);

  const clearSelectedPreset = useCallback(() => {
    setSelectedPresetId(null);
    setActivePresetNote(null);
  }, []);

  const pediatricDoseEval = useMemo(
    () =>
      evaluatePediatricDoseInputs({
        doseWeight,
        doseMgPerKg,
        doseMode,
        dosesPerDay: Number(dosesPerDay),
        concMg,
        concMl,
        maxDailyMg,
        maxSingleDoseMg: maxSingleMg,
        maxMgPerKgPerDay: maxMgPerKgDay,
      }),
    [
      doseWeight,
      doseMgPerKg,
      doseMode,
      dosesPerDay,
      concMg,
      concMl,
      maxDailyMg,
      maxSingleMg,
      maxMgPerKgDay,
    ],
  );

  // Renal eGFR
  const [scrValue, setScrValue] = useState('');
  const [scrUnit, setScrUnit] = useState<CreatinineUnit>('mg/dL');
  const [renalAge, setRenalAge] = useState('');
  const [renalSex, setRenalSex] = useState<BiologicalSex>('male');
  const [renalWeight, setRenalWeight] = useState('');

  const renalEval = useMemo(
    () =>
      evaluateRenalInputs({
        scrValue,
        scrUnit,
        renalAge,
        renalSex,
        renalWeight,
      }),
    [scrValue, scrUnit, renalAge, renalSex, renalWeight],
  );

  // ── Renderers ─────────────────────────────────────────────────────────────

  const renderValidationNotice = (message: string, tone: 'warning' | 'info' = 'warning') => (
    <View
      style={[
        styles.inlineNoticeBox,
        tone === 'warning' ? styles.inlineNoticeWarning : styles.inlineNoticeInfo,
      ]}
      accessibilityRole="alert"
    >
      <Icon
        name={tone === 'warning' ? 'alert' : 'info'}
        size={theme.sizes.iconSm}
        color={tone === 'warning' ? theme.colors.warningText : theme.colors.infoText}
      />
      <ThemedText
        variant="small"
        color={tone === 'warning' ? theme.colors.warningText : theme.colors.infoText}
        style={styles.flexFill}
      >
        {message}
      </ThemedText>
    </View>
  );

  const renderBmiBsa = () => (
    <Card>
      <CardHeader
        title="BMI & Body Size (BSA)"
        subtitle="Calculates BMI (Global & Asia-Pacific ranges), Body Surface Area, and ideal body weight."
        icon="scale"
        rightAction={
          weightInput || heightCmInput || heightFtInput || heightInInput ? (
            <Button
              title="Reset"
              size="sm"
              variant="ghost"
              onPress={() => {
                setWeightInput('');
                setHeightCmInput('');
                setHeightFtInput('');
                setHeightInInput('');
              }}
            />
          ) : undefined
        }
      />

      <CalculatorWorkbench
        twoColumn={twoColWorkbench}
        inputs={
          <View style={styles.inputsStack}>
            <View style={styles.controlsRow}>
              <LabeledControl label="Units">
                <SegmentedControl
                  accessibilityLabel="BMI measurement units"
                  options={[
                    { value: 'metric', label: 'Metric (kg / cm)' },
                    { value: 'imperial', label: 'Imperial (lb / ft)' },
                  ]}
                  value={bmiUnit}
                  onChange={(v) => setBmiUnit(v)}
                />
              </LabeledControl>
              <LabeledControl label="Sex (for ideal weight)">
                <SegmentedControl
                  accessibilityLabel="Sex for ideal body weight"
                  options={[
                    { value: 'unspecified', label: 'Any' },
                    { value: 'male', label: 'Male' },
                    { value: 'female', label: 'Female' },
                  ]}
                  value={bmiSex}
                  onChange={(v) => setBmiSex(v)}
                />
              </LabeledControl>
            </View>

            <View style={inputGroupStyle}>
              <View style={inputCellStyle}>
                <Input
                  label={bmiUnit === 'metric' ? 'Weight (kg)' : 'Weight (lb)'}
                  placeholder={bmiUnit === 'metric' ? 'e.g. 65' : 'e.g. 143'}
                  value={weightInput}
                  onChangeText={setWeightInput}
                  keyboardType="numeric"
                />
              </View>
              {bmiUnit === 'metric' ? (
                <View style={inputCellStyle}>
                  <Input
                    label="Height (cm)"
                    placeholder="e.g. 165"
                    value={heightCmInput}
                    onChangeText={setHeightCmInput}
                    keyboardType="numeric"
                  />
                </View>
              ) : (
                <>
                  <View style={inputCellStyle}>
                    <Input
                      label="Height (ft)"
                      placeholder="e.g. 5"
                      value={heightFtInput}
                      onChangeText={setHeightFtInput}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={inputCellStyle}>
                    <Input
                      label="Inches (in)"
                      placeholder="e.g. 5"
                      value={heightInInput}
                      onChangeText={setHeightInInput}
                      keyboardType="numeric"
                    />
                  </View>
                </>
              )}
            </View>
          </View>
        }
        results={
          bmiEval.validationMessage ? (
            renderValidationNotice(bmiEval.validationMessage, 'warning')
          ) : bmiEval.result && bmiEval.weightKg !== null && bmiEval.heightCm !== null ? (
            <View style={styles.resultStack}>
              <View style={styles.statsRow}>
                <StatCard
                  label="Body Mass Index (BMI)"
                  value={`${bmiEval.result.bmi.toFixed(1)}`}
                  subtext="kg/m²"
                  icon="scale"
                  style={styles.statCardCompact}
                />
                <StatCard
                  label="Body Surface Area (BSA)"
                  value={`${bmiEval.result.bsaMosteller.toFixed(2)} m²`}
                  subtext={`Alt. (Du Bois): ${bmiEval.result.bsaDuBois.toFixed(2)} m²`}
                  icon="ruler"
                  style={styles.statCardCompact}
                />
                {bmiEval.result.idealBodyWeightKg !== null ? (
                  <StatCard
                    label="Ideal Body Weight"
                    value={`${bmiEval.result.idealBodyWeightKg.toFixed(1)} kg`}
                    subtext={bmiSex === 'male' ? 'Adult Male (Devine)' : 'Adult Female (Devine)'}
                    icon="patient"
                    style={styles.statCardCompact}
                  />
                ) : null}
              </View>

              <View style={styles.classificationBox}>
                <View style={styles.spreadRow}>
                  <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                    Asia-Pacific Range (Philippines)
                  </ThemedText>
                  <Badge
                    label={bmiEval.result.asiaPacific.label}
                    variant={bmiEval.result.asiaPacific.tone}
                  />
                </View>
                <View style={styles.spreadRow}>
                  <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                    WHO Global Range
                  </ThemedText>
                  <Badge
                    label={bmiEval.result.whoGlobal.label}
                    variant={bmiEval.result.whoGlobal.tone}
                  />
                </View>
              </View>

              {bmiEval.ibwNotice ? renderValidationNotice(bmiEval.ibwNotice, 'info') : null}

              <View style={styles.resultFooterRow}>
                <Button
                  title="Copy Clinical Summary"
                  size="sm"
                  variant="secondary"
                  icon="copy"
                  onPress={() =>
                    void copySummaryWithFeedback(
                      formatBmiClinicalSummary({
                        result: bmiEval.result!,
                        weightKg: bmiEval.weightKg!,
                        heightCm: bmiEval.heightCm!,
                        sex: bmiSex,
                      }),
                      'BMI clinical summary',
                    )
                  }
                />
              </View>
            </View>
          ) : (
            <PreviewCard
              icon="scale"
              title="BMI & Body Size Results"
              subtitle="Updates automatically as soon as weight and height are entered."
              bullets={[
                'Body Mass Index with Asia-Pacific & WHO Global categories',
                'Body Surface Area using Mosteller & Du Bois formulas',
                'Ideal adult weight when sex is chosen',
              ]}
            />
          )
        }
      />
    </Card>
  );

  const renderPhilPen = () => (
    <Card>
      <CardHeader
        title="Heart & Stroke Risk (PHILPEN)"
        subtitle="DOH PHILPEN 10-year heart and stroke risk check (Bands A–E)."
        icon="heartPulse"
        rightAction={
          hasCvdInputs ? (
            <Button
              title="Reset"
              size="sm"
              variant="ghost"
              onPress={() => {
                setCvdAge('');
                setCvdSbp('');
                setCvdDbp('');
                setCvdFbs('');
                setCvdFbsUnit('mg/dL');
                setCvdCholesterol('');
                setCvdCholUnit('mg/dL');
                setCvdBmi('');
                setCvdSmoker(false);
                setCvdDiabetes(false);
                setCvdPriorAnginaMi(false);
                setCvdPriorStrokeTia(false);
                setCvdSevereChestPain(false);
                setCvdTransientNeuro(false);
              }}
            />
          ) : undefined
        }
      />

      <CalculatorWorkbench
        twoColumn={twoColWorkbench}
        inputs={
          <View style={styles.inputsStack}>
            <View style={inputGroupStyle}>
              <View style={inputCellStyle}>
                <Input
                  label="Age (years)"
                  placeholder="e.g. 56 (chart: 40–79)"
                  value={cvdAge}
                  onChangeText={setCvdAge}
                  keyboardType="numeric"
                />
              </View>
              <View style={inputCellStyle}>
                <LabeledControl label="Sex">
                  <SegmentedControl
                    accessibilityLabel="Patient sex for PHILPEN risk"
                    options={[
                      { value: 'Male', label: 'Male' },
                      { value: 'Female', label: 'Female' },
                    ]}
                    value={cvdSex}
                    onChange={setCvdSex}
                  />
                </LabeledControl>
              </View>
            </View>

            <View style={inputGroupStyle}>
              <View style={inputCellStyle}>
                <Input
                  label="Systolic BP (mmHg)"
                  placeholder="e.g. 140"
                  value={cvdSbp}
                  onChangeText={setCvdSbp}
                  keyboardType="numeric"
                />
              </View>
              <View style={inputCellStyle}>
                <Input
                  label="Diastolic BP (mmHg)"
                  placeholder="e.g. 90"
                  value={cvdDbp}
                  onChangeText={setCvdDbp}
                  keyboardType="numeric"
                />
              </View>
            </View>

            <View style={styles.controlsRow}>
              <LabeledControl label="Cholesterol Unit">
                <SegmentedControl
                  accessibilityLabel="Total cholesterol unit"
                  options={[
                    { value: 'mg/dL', label: 'mg/dL' },
                    { value: 'mmol/L', label: 'mmol/L' },
                  ]}
                  value={cvdCholUnit}
                  onChange={setCvdCholUnit}
                />
              </LabeledControl>
              <LabeledControl label="Blood Sugar Unit">
                <SegmentedControl
                  accessibilityLabel="Fasting blood sugar unit"
                  options={[
                    { value: 'mg/dL', label: 'mg/dL' },
                    { value: 'mmol/L', label: 'mmol/L' },
                  ]}
                  value={cvdFbsUnit}
                  onChange={setCvdFbsUnit}
                />
              </LabeledControl>
            </View>

            <View style={inputGroupStyle}>
              <View style={inputCellStyle}>
                <Input
                  label={`Total Cholesterol (${cvdCholUnit})`}
                  placeholder={cvdCholUnit === 'mg/dL' ? 'Optional (e.g. 220)' : 'Optional (e.g. 5.7)'}
                  value={cvdCholesterol}
                  onChangeText={setCvdCholesterol}
                  keyboardType="numeric"
                />
              </View>
              <View style={inputCellStyle}>
                <Input
                  label="BMI (kg/m²)"
                  placeholder="Used if cholesterol blank"
                  value={cvdBmi}
                  onChangeText={setCvdBmi}
                  keyboardType="numeric"
                />
              </View>
              <View style={inputCellStyle}>
                <Input
                  label={`Fasting Blood Sugar (${cvdFbsUnit})`}
                  placeholder={cvdFbsUnit === 'mg/dL' ? 'Optional (126+ = high)' : 'Optional (7.0+ = high)'}
                  value={cvdFbs}
                  onChangeText={setCvdFbs}
                  keyboardType="numeric"
                />
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Risk Factors & History
              </ThemedText>
              <View style={styles.chipRow}>
                <Chip
                  label="Current smoker"
                  active={cvdSmoker}
                  tone="primary"
                  icon={cvdSmoker ? 'checkCircle' : 'dot'}
                  size="sm"
                  onPress={() => setCvdSmoker((v) => !v)}
                />
                <Chip
                  label="Diagnosed diabetes"
                  active={cvdDiabetes}
                  tone="primary"
                  icon={cvdDiabetes ? 'checkCircle' : 'dot'}
                  size="sm"
                  onPress={() => setCvdDiabetes((v) => !v)}
                />
                <Chip
                  label="Prior angina / heart attack"
                  active={cvdPriorAnginaMi}
                  tone="danger"
                  icon={cvdPriorAnginaMi ? 'checkCircle' : 'dot'}
                  size="sm"
                  onPress={() => setCvdPriorAnginaMi((v) => !v)}
                />
                <Chip
                  label="Prior stroke / TIA"
                  active={cvdPriorStrokeTia}
                  tone="danger"
                  icon={cvdPriorStrokeTia ? 'checkCircle' : 'dot'}
                  size="sm"
                  onPress={() => setCvdPriorStrokeTia((v) => !v)}
                />
              </View>
            </View>

            <View style={styles.redFlagBox}>
              <View style={styles.redFlagHeader}>
                <Icon
                  name="alertCircle"
                  size={theme.sizes.iconSm}
                  color={theme.colors.emergencyText}
                />
                <ThemedText variant="captionBold" color={theme.colors.emergencyText}>
                  Urgent Warning Symptoms (Immediate Elevation)
                </ThemedText>
              </View>
              <View style={styles.chipRow}>
                <Chip
                  label="Severe chest pain > 30 min"
                  active={cvdSevereChestPain}
                  tone="danger"
                  icon={cvdSevereChestPain ? 'checkCircle' : 'dot'}
                  size="sm"
                  onPress={() => setCvdSevereChestPain((v) => !v)}
                />
                <Chip
                  label="Sudden weakness, numbness, or speech trouble"
                  active={cvdTransientNeuro}
                  tone="danger"
                  icon={cvdTransientNeuro ? 'checkCircle' : 'dot'}
                  size="sm"
                  onPress={() => setCvdTransientNeuro((v) => !v)}
                />
              </View>
            </View>
          </View>
        }
        results={
          philpenEval.status === 'ready' ? (
            (() => {
              const { result, ageCalibrationNotice, inputWarnings } = philpenEval;
              const bandInfo = riskBandMeta(result.riskBand);
              return (
                <View style={styles.resultStack}>
                  {inputWarnings.map((warning, idx) => (
                    <React.Fragment key={`philpen-warn-${idx}`}>
                      {renderValidationNotice(warning, 'warning')}
                    </React.Fragment>
                  ))}

                  <View
                    style={[
                      styles.resultBox,
                      result.crisisOverrideApplied || result.riskBand === 'BandE'
                        ? styles.resultBoxEmergency
                        : result.riskBand === 'BandD' || result.riskBand === 'BandC'
                          ? styles.resultBoxWarning
                          : styles.resultBoxValid,
                    ]}
                  >
                    <View style={styles.spreadRow}>
                      <Badge label={bandInfo.label} variant={bandInfo.variant} />
                      <ThemedText
                        variant="captionBold"
                        color={
                          result.crisisOverrideApplied
                            ? theme.colors.emergencyText
                            : theme.colors.textSecondary
                        }
                      >
                        {result.crisisOverrideApplied
                          ? 'Override applied'
                          : `Score: ${result.totalPoints} pts`}
                      </ThemedText>
                    </View>

                    <View style={styles.statsRow}>
                      <StatCard
                        label="10-Year Risk Estimate"
                        value={`${result.calculatedScorePercent.toFixed(1)}%`}
                        subtext={`Range: ${bandInfo.range}`}
                        icon="heartPulse"
                        style={styles.statCardCompact}
                      />
                    </View>

                    {result.crisisOverrideApplied && result.overrideReason ? (
                      <ThemedText variant="smallBold" color={theme.colors.emergencyText}>
                        {result.overrideReason}
                      </ThemedText>
                    ) : null}

                    <View style={styles.recommendationBlock}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Recommended Next Steps
                      </ThemedText>
                      <ThemedText variant="small">{result.managementRecommendation}</ThemedText>
                    </View>

                    {result.usedBmiFallback ? (
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        Estimated using BMI because total cholesterol was not entered.
                      </ThemedText>
                    ) : null}
                  </View>

                  {ageCalibrationNotice ? renderValidationNotice(ageCalibrationNotice, 'info') : null}

                  <View style={styles.resultFooterRow}>
                    <Button
                      title="Copy Clinical Summary"
                      size="sm"
                      variant="secondary"
                      icon="copy"
                      onPress={() =>
                        void copySummaryWithFeedback(
                          formatPhilPenClinicalSummary({
                            evaluation: philpenEval,
                            inputs: philpenInputs,
                          }),
                          'PHILPEN clinical summary',
                        )
                      }
                    />
                  </View>
                </View>
              );
            })()
          ) : philpenEval.status === 'override-only' ? (
            <View style={styles.resultStack}>
              {philpenEval.inputWarnings.map((warning, idx) => (
                <React.Fragment key={`philpen-ov-warn-${idx}`}>
                  {renderValidationNotice(warning, 'warning')}
                </React.Fragment>
              ))}

              <View style={[styles.resultBox, styles.resultBoxEmergency]} accessibilityRole="alert">
                <View style={styles.spreadRow}>
                  <Badge
                    label={philpenEval.badgeLabel}
                    variant={philpenEval.badgeVariant}
                    icon="alertCircle"
                  />
                  <ThemedText variant="captionBold" color={theme.colors.emergencyText}>
                    {philpenEval.overrideTitle}
                  </ThemedText>
                </View>

                <ThemedText variant="smallBold" color={theme.colors.emergencyText}>
                  {philpenEval.overrideReason}
                </ThemedText>

                <View style={styles.recommendationBlock}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Recommended Next Steps
                  </ThemedText>
                  <ThemedText variant="small">{philpenEval.recommendation}</ThemedText>
                </View>

                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {philpenEval.missingScoreNotice}
                </ThemedText>
              </View>

              <View style={styles.resultFooterRow}>
                <Button
                  title="Copy Clinical Summary"
                  size="sm"
                  variant="secondary"
                  icon="copy"
                  onPress={() =>
                    void copySummaryWithFeedback(
                      formatPhilPenClinicalSummary({
                        evaluation: philpenEval,
                        inputs: philpenInputs,
                      }),
                      'PHILPEN clinical alert',
                    )
                  }
                />
              </View>
            </View>
          ) : philpenEval.status === 'incomplete' ? (
            <View style={styles.resultStack}>
              {philpenEval.inputWarnings.map((warning, idx) => (
                <React.Fragment key={`philpen-inc-warn-${idx}`}>
                  {renderValidationNotice(warning, 'warning')}
                </React.Fragment>
              ))}
              {renderValidationNotice(philpenEval.validationMessage, 'info')}
              <PreviewCard
                icon="heartPulse"
                title="10-Year Risk Band (A–E)"
                subtitle="Required baseline fields: Age (40–79) and Systolic BP."
                bullets={[
                  'Avoids estimating a score until both Age and Systolic BP are recorded',
                  'Immediately flags hypertensive crises, established CVD, and urgent warning symptoms',
                  'Provides DOH PHILPEN clinical follow-up guidance',
                ]}
              />
            </View>
          ) : (
            <PreviewCard
              icon="heartPulse"
              title="10-Year Risk Band (A–E)"
              subtitle="Enter patient age and systolic blood pressure, or flag urgent symptoms on the left."
              bullets={[
                'Scores 10-year heart attack and stroke risk from Band A (< 10%) to Band E (40%+)',
                'Automatically flags hypertensive crises and urgent warning symptoms',
                'Provides clear clinical follow-up guidance',
              ]}
            />
          )
        }
      />
    </Card>
  );

  const renderPediatricZScore = () => {
    if (!canAccessPediatricZScore) {
      return (
        <Card>
          <EmptyState
            icon="lock"
            title="Access restricted"
            description="Ask a clinic administrator to enable patient record access for your account."
          />
        </Card>
      );
    }

    const zIndicatorsSummary = zResult ? classifyPediatricZScoreIndicators(zResult) : null;

    return (
      <Card>
        <CardHeader
          title="Child Growth Check (WHO 0–60 Months)"
          subtitle="WHO weight and height Z-score check for children aged 0–60 months."
          icon="baby"
          rightAction={
            zResult || zDob || zWeight || zLength ? (
              <Button
                title="Reset"
                size="sm"
                variant="ghost"
                onPress={() => {
                  setZDob('');
                  setZAssessmentDate(getTodayIsoDate());
                  setZWeight('');
                  setZLength('');
                  setZResult(null);
                  setZError(null);
                }}
              />
            ) : undefined
          }
        />

        <CalculatorWorkbench
          twoColumn={twoColWorkbench}
          inputs={
            <View style={styles.inputsStack}>
              <View style={inputGroupStyle}>
                <View style={inputCellStyle}>
                  <ValidatedDateInput
                    label="Date of birth"
                    placeholder="YYYY-MM-DD"
                    value={zDob}
                    onChangeText={(val) => {
                      setZDob(val);
                      setZResult(null);
                      setZError(null);
                    }}
                    boundaryMode="pastOrToday"
                  />
                </View>
                <View style={inputCellStyle}>
                  <ValidatedDateInput
                    label="Assessment date (optional)"
                    placeholder="YYYY-MM-DD"
                    helperText="Defaults to today"
                    value={zAssessmentDate}
                    onChangeText={(val) => {
                      setZAssessmentDate(val);
                      setZResult(null);
                      setZError(null);
                    }}
                    boundaryMode="pastOrToday"
                  />
                </View>
              </View>

              <LabeledControl label="Sex">
                <SegmentedControl
                  accessibilityLabel="Child sex for WHO Z-score"
                  options={[
                    { value: 'Male', label: 'Male' },
                    { value: 'Female', label: 'Female' },
                  ]}
                  value={zSex}
                  onChange={(val) => {
                    setZSex(val);
                    setZResult(null);
                    setZError(null);
                  }}
                />
              </LabeledControl>

              <View style={inputGroupStyle}>
                <View style={inputCellStyle}>
                  <Input
                    label="Weight (kg)"
                    placeholder="e.g. 10.4"
                    value={zWeight}
                    onChangeText={(val) => {
                      setZWeight(val);
                      setZResult(null);
                      setZError(null);
                    }}
                    keyboardType="numeric"
                  />
                </View>
                <View style={inputCellStyle}>
                  <Input
                    label="Length / Height (cm)"
                    placeholder="e.g. 79.5"
                    value={zLength}
                    onChangeText={(val) => {
                      setZLength(val);
                      setZResult(null);
                      setZError(null);
                    }}
                    keyboardType="numeric"
                  />
                </View>
              </View>

              <LabeledControl label="Measurement Position">
                <SegmentedControl
                  accessibilityLabel="Child height measurement position"
                  options={[
                    { value: 'recumbent', label: 'Lying down (< 2 yrs)' },
                    { value: 'standing', label: 'Standing (2+ yrs)' },
                  ]}
                  value={zPosture}
                  onChange={(val) => {
                    setZPosture(val);
                    setZResult(null);
                    setZError(null);
                  }}
                />
              </LabeledControl>

              <View style={styles.actionsRow}>
                <Button
                  title="Check Child Growth"
                  icon="calculator"
                  variant="primary"
                  loading={zLoading}
                  onPress={handleCalculateZScore}
                />
              </View>
            </View>
          }
          results={
            zLoading ? (
              <SkeletonList rows={3} rowHeight={theme.sizes.controlMd} />
            ) : zError ? (
              <ErrorState
                compact
                title="Unable to check child growth"
                message={zError}
                onRetry={handleCalculateZScore}
              />
            ) : zResult && zIndicatorsSummary ? (
              <View style={styles.resultStack}>
                {zIndicatorsSummary.abnormalIndicators.length > 0 ? (
                  <View
                    style={[
                      styles.resultBox,
                      zIndicatorsSummary.highestSeverity === 'emergency'
                        ? styles.resultBoxEmergency
                        : styles.resultBoxWarning,
                    ]}
                    accessibilityRole="alert"
                  >
                    <View style={styles.resultHeader}>
                      <Badge
                        label={
                          zIndicatorsSummary.highestSeverity === 'emergency'
                            ? 'Severe Growth Alert'
                            : 'Abnormal Growth Flag'
                        }
                        variant={zIndicatorsSummary.highestSeverity}
                        icon="alertCircle"
                      />
                    </View>
                    <ThemedText
                      variant="smallBold"
                      color={
                        zIndicatorsSummary.highestSeverity === 'emergency'
                          ? theme.colors.emergencyText
                          : theme.colors.warningText
                      }
                    >
                      {zIndicatorsSummary.abnormalIndicators
                        .map(
                          (ind) =>
                            `${ind.classification} (${ind.shortCode} ${ind.zScore.toFixed(2)} SD)`,
                        )
                        .join(' · ')}
                    </ThemedText>
                  </View>
                ) : null}

                <View style={styles.statsRow}>
                  <StatCard
                    label="Child Age"
                    value={`${zResult.ageInMonths} mo`}
                    subtext={`Adjusted: ${zResult.adjustedLengthHeightCm.toFixed(1)} cm`}
                    icon="baby"
                    style={styles.statCardCompact}
                  />
                  {zResult.weightForAgeZScore !== undefined ? (
                    <StatCard
                      label="Weight-for-Age"
                      value={zResult.weightForAgeZScore.toFixed(2)}
                      subtext="Z-score (SD)"
                      icon="scale"
                      style={styles.statCardCompact}
                    />
                  ) : null}
                  {zResult.heightForAgeZScore !== undefined ? (
                    <StatCard
                      label="Length/Height-for-Age"
                      value={zResult.heightForAgeZScore.toFixed(2)}
                      subtext="Z-score (SD)"
                      icon="ruler"
                      style={styles.statCardCompact}
                    />
                  ) : null}
                  {zResult.weightForHeightZScore !== undefined ? (
                    <StatCard
                      label="Weight-for-Length/Height"
                      value={zResult.weightForHeightZScore.toFixed(2)}
                      subtext="Z-score (SD)"
                      icon="activity"
                      style={styles.statCardCompact}
                    />
                  ) : null}
                  {zResult.bmiForAgeZScore !== undefined ? (
                    <StatCard
                      label="BMI-for-Age"
                      value={zResult.bmiForAgeZScore.toFixed(2)}
                      subtext="Z-score (SD)"
                      icon="scale"
                      style={styles.statCardCompact}
                    />
                  ) : null}
                </View>

                <View style={styles.classificationBox}>
                  <ThemedText variant="bodyBold">Anthropometric Interpretations</ThemedText>
                  {zIndicatorsSummary.indicators.map((ind) => (
                    <View key={ind.key} style={styles.spreadRow}>
                      <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                        {ind.label}
                      </ThemedText>
                      <Badge
                        label={`${ind.classification} (${ind.zScore.toFixed(2)} SD)`}
                        variant={ind.variant}
                      />
                    </View>
                  ))}
                  {zResult.philHealthZScoreCategory ? (
                    <View style={styles.spreadRow}>
                      <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                        PhilHealth WFH Category
                      </ThemedText>
                      <Badge
                        label={
                          zResult.philHealthZScoreCode &&
                          !zResult.philHealthZScoreCode.includes('/') &&
                          !/^(boys|girls)-/i.test(zResult.philHealthZScoreCode)
                            ? `${zResult.philHealthZScoreCategory} (${zResult.philHealthZScoreCode})`
                            : zResult.philHealthZScoreCategory
                        }
                        variant={zScoreTone(
                          zResult.weightForHeightZScore ?? zResult.weightForAgeZScore,
                        )}
                      />
                    </View>
                  ) : null}
                  {zResult.interpretation ? (
                    <ThemedText variant="small" color={theme.colors.textSecondary}>
                      {zResult.interpretation}
                    </ThemedText>
                  ) : null}
                </View>

                <View style={styles.resultFooterRow}>
                  <Button
                    title="Copy Clinical Summary"
                    size="sm"
                    variant="secondary"
                    icon="copy"
                    onPress={() =>
                      void copySummaryWithFeedback(
                        formatPediatricZScoreClinicalSummary({
                          result: zResult,
                          sex: zSex,
                          weightKg: zWeight.trim(),
                          assessmentDate: zAssessmentDate.trim() || undefined,
                        }),
                        'WHO growth summary',
                      )
                    }
                  />
                </View>
              </View>
            ) : (
              <PreviewCard
                icon="baby"
                title="WHO Growth Assessment"
                subtitle="Enter date of birth, weight, and height, then tap Check Child Growth."
                bullets={[
                  'Weight-for-Age, Height-for-Age, and Weight-for-Height Z-scores (SD)',
                  'Automatic length adjustment based on lying or standing posture',
                  'WHO stunting, underweight, wasting, and PhilHealth classifications',
                ]}
              />
            )
          }
        />
      </Card>
    );
  };

  const renderObEdd = () => (
    <Card>
      <CardHeader
        title="Pregnancy Due Date & Weeks (EDD / AOG)"
        subtitle="Estimates due date, weeks pregnant, trimester, and checkup milestones based on last period."
        icon="calendar"
        rightAction={
          lmpDate || cycleLength !== '28' ? (
            <Button
              title="Reset"
              size="sm"
              variant="ghost"
              onPress={() => {
                setLmpDate('');
                setCycleLength('28');
                setRefDate(getTodayIsoDate());
              }}
            />
          ) : undefined
        }
      />

      <CalculatorWorkbench
        twoColumn={twoColWorkbench}
        inputs={
          <View style={styles.inputsStack}>
            <ValidatedDateInput
              label="Last Menstrual Period (LMP)"
              placeholder="YYYY-MM-DD"
              value={lmpDate}
              onChangeText={setLmpDate}
              boundaryMode="pastOrToday"
            />
            <View style={inputGroupStyle}>
              <View style={inputCellStyle}>
                <Input
                  label="Cycle length (days, 20–45)"
                  placeholder="28"
                  value={cycleLength}
                  onChangeText={setCycleLength}
                  keyboardType="numeric"
                />
              </View>
              <View style={inputCellStyle}>
                <ValidatedDateInput
                  label="Reference date"
                  placeholder="YYYY-MM-DD"
                  value={refDate}
                  onChangeText={setRefDate}
                  boundaryMode="any"
                />
              </View>
            </View>
          </View>
        }
        results={
          obEval.validationMessage ? (
            renderValidationNotice(obEval.validationMessage, 'warning')
          ) : obEval.result ? (
            <View style={styles.resultStack}>
              <View style={styles.statsRow}>
                <StatCard
                  label="Estimated Due Date (EDD)"
                  value={obEval.result.eddDateStr}
                  subtext={
                    obEval.result.daysRemaining >= 0
                      ? `${obEval.result.daysRemaining} days remaining`
                      : `${Math.abs(obEval.result.daysRemaining)} days past due date`
                  }
                  icon="calendar"
                  style={styles.statCardCompact}
                />
                <StatCard
                  label="Weeks Pregnant (AOG)"
                  value={obEval.result.aogFormatted}
                  subtext={`${obEval.result.aogTotalDays} total days`}
                  icon="clock"
                  style={styles.statCardCompact}
                />
                <StatCard
                  label="Estimated Conception"
                  value={obEval.result.conceptionDateStr}
                  subtext={`${obEval.result.cycleLengthDays}-day cycle`}
                  icon="heartPulse"
                  style={styles.statCardCompact}
                />
              </View>

              <View style={styles.classificationBox}>
                <View style={styles.spreadRow}>
                  <ThemedText variant="bodyBold">
                    Pregnancy Progress ({obEval.result.progressPercent}%)
                  </ThemedText>
                  <Badge
                    label={obEval.result.trimesterLabel}
                    variant={obEval.result.trimesterTone}
                  />
                </View>
                <ProgressBar progress={obEval.result.progressPercent} color={theme.colors.primary} />
              </View>

              <View style={styles.fieldGroup}>
                <ThemedText variant="bodyBold">Prenatal Milestones</ThemedText>
                {obEval.result.milestones.map((m, idx) => (
                  <View
                    key={m.weeks}
                    style={[
                      styles.listRow,
                      idx === obEval.result!.milestones.length - 1 && styles.listRowLast,
                    ]}
                  >
                    <View style={styles.flexFill}>
                      <ThemedText variant="smallBold">
                        Week {m.weeks} · {m.label}
                      </ThemedText>
                    </View>
                    <View style={styles.milestoneEnd}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        {m.dateStr}
                      </ThemedText>
                      <Badge
                        label={m.reached ? 'Reached' : 'Upcoming'}
                        variant={m.reached ? 'success' : 'neutral'}
                        size="xs"
                      />
                    </View>
                  </View>
                ))}
              </View>

              <View style={styles.resultFooterRow}>
                <Button
                  title="Copy Clinical Summary"
                  size="sm"
                  variant="secondary"
                  icon="copy"
                  onPress={() =>
                    void copySummaryWithFeedback(
                      formatObEddClinicalSummary({
                        result: obEval.result!,
                        referenceDate: refDate.trim() || getTodayIsoDate(),
                      }),
                      'OB dating summary',
                    )
                  }
                />
              </View>
            </View>
          ) : (
            <PreviewCard
              icon="calendar"
              title="Due Date & Prenatal Timeline"
              subtitle="Enter the Last Menstrual Period (LMP) date to calculate."
              bullets={[
                'Estimated due date adjusted for cycle length (20–45 days)',
                'Current gestational age in weeks and days plus trimester badge',
                'Key prenatal checkup and ultrasound scan dates',
              ]}
            />
          )
        }
      />
    </Card>
  );

  const renderDosingAndEgfr = () => {
    const hasPediatricInputs = Boolean(
      doseWeight || doseMgPerKg || maxDailyMg || maxSingleMg || maxMgPerKgDay,
    );
    const hasRenalInputs = Boolean(scrValue || renalAge || renalWeight);

    const handleResetDosing = () => {
      if (dosingSubMode === 'pediatric') {
        setDoseWeight('');
        setDoseMgPerKg('');
        setMaxDailyMg('');
        setMaxSingleMg('');
        setMaxMgPerKgDay('');
        clearSelectedPreset();
      } else {
        setScrValue('');
        setRenalAge('');
        setRenalWeight('');
      }
    };

    const showReset = dosingSubMode === 'pediatric' ? hasPediatricInputs : hasRenalInputs;
    const selectedPresetName = selectedPresetId
      ? PRESET_DISPLAY_META[selectedPresetId]?.name ?? null
      : null;
    const hasValidConc = Boolean(parsePositiveFloat(concMg) && parsePositiveFloat(concMl));
    const strengthSuffix = hasValidConc ? ` (${concMg.trim()} mg/${concMl.trim()} mL)` : '';

    return (
      <Card>
        <CardHeader
          title={
            dosingSubMode === 'pediatric'
              ? 'Child Weight-Based Dosing'
              : 'Adult Kidney Function (eGFR & CrCl)'
          }
          subtitle={
            dosingSubMode === 'pediatric'
              ? 'Calculate single dose and daily total in mg and liquid mL, with daily, per-kg, and single-dose safety limits.'
              : 'Estimates kidney filtration (eGFR) and drug-dosing clearance (ages 18+).'
          }
          icon={dosingSubMode === 'pediatric' ? 'syringe' : 'droplet'}
          rightAction={
            showReset ? (
              <Button title="Reset" size="sm" variant="ghost" onPress={handleResetDosing} />
            ) : undefined
          }
        />

        <View style={styles.subModeRow}>
          <SegmentedControl
            accessibilityLabel="Dosing or kidney calculator mode"
            options={[
              { value: 'pediatric', label: 'Child Dosing', icon: 'syringe' },
              { value: 'egfr', label: 'Adult Kidney', icon: 'droplet' },
            ]}
            value={dosingSubMode}
            onChange={setDosingSubMode}
          />
        </View>

        {dosingSubMode === 'pediatric' ? (
          <CalculatorWorkbench
            twoColumn={twoColWorkbench}
            inputs={
              <View style={styles.inputsStack}>
                <View style={styles.fieldGroup}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Common Medicine Presets (Confirm before prescribing)
                  </ThemedText>
                  <View style={styles.presetGrid}>
                    {presetRows.map((row, rowIndex) => (
                      <View key={`preset-row-${rowIndex}`} style={styles.presetRow}>
                        {row.map((preset) => {
                          const display = PRESET_DISPLAY_META[preset.id];
                          const isSelected = selectedPresetId === preset.id;
                          return (
                            <Pressable
                              key={preset.id}
                              onPress={() => {
                                setDoseMgPerKg(String(preset.doseMgPerKg));
                                setDoseMode(preset.mode);
                                setDosesPerDay(
                                  String(preset.dosesPerDay) as '1' | '2' | '3' | '4',
                                );
                                setConcMg(String(preset.concentrationMg));
                                setConcMl(String(preset.concentrationMl));
                                setMaxDailyMg(String(preset.maxDailyDoseMg));
                                setMaxSingleMg(String(preset.maxSingleDoseMg));
                                setMaxMgPerKgDay(String(preset.maxMgPerKgPerDay));
                                setSelectedPresetId(preset.id);
                                setActivePresetNote(preset.note);
                              }}
                              accessibilityRole="button"
                              accessibilityState={{ selected: isSelected }}
                              style={(state: HoverState) => [
                                styles.presetChip,
                                isSelected && styles.presetChipActive,
                                !isSelected && state.hovered && styles.presetChipHover,
                                state.pressed && styles.presetChipPressed,
                              ]}
                            >
                              <ThemedText
                                variant="smallBold"
                                color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                              >
                                {display?.name ?? preset.label}
                              </ThemedText>
                              <ThemedText
                                variant="caption"
                                color={
                                  isSelected ? theme.colors.primaryDark : theme.colors.textMuted
                                }
                              >
                                {display?.schedule ?? ''}
                              </ThemedText>
                            </Pressable>
                          );
                        })}
                        {row.length < presetColumns
                          ? Array.from({ length: presetColumns - row.length }).map((_, idx) => (
                              <View
                                key={`preset-spacer-${rowIndex}-${idx}`}
                                style={styles.presetSpacer}
                              />
                            ))
                          : null}
                      </View>
                    ))}
                  </View>
                  {activePresetNote ? (
                    <View style={styles.presetNoteBox}>
                      <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.primary} />
                      <ThemedText
                        variant="caption"
                        color={theme.colors.textSecondary}
                        style={styles.flexFill}
                      >
                        {activePresetNote}
                      </ThemedText>
                    </View>
                  ) : null}
                </View>

                <View style={inputGroupStyle}>
                  <View style={inputCellStyle}>
                    <Input
                      label="Child weight (kg)"
                      placeholder="e.g. 14"
                      value={doseWeight}
                      onChangeText={setDoseWeight}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={inputCellStyle}>
                    <Input
                      label={
                        doseMode === 'perDay'
                          ? 'Target dose (mg/kg/day)'
                          : 'Target dose (mg/kg/dose)'
                      }
                      placeholder="e.g. 45"
                      value={doseMgPerKg}
                      onChangeText={(val) => {
                        setDoseMgPerKg(val);
                        clearSelectedPreset();
                      }}
                      keyboardType="numeric"
                    />
                  </View>
                </View>

                <View style={styles.controlsRow}>
                  <LabeledControl label="Dose Type">
                    <SegmentedControl
                      accessibilityLabel="Pediatric dose calculation type"
                      options={[
                        { value: 'perDay', label: 'mg/kg/day (daily total)' },
                        { value: 'perDose', label: 'mg/kg/dose (each)' },
                      ]}
                      value={doseMode}
                      onChange={(val) => {
                        setDoseMode(val);
                        clearSelectedPreset();
                      }}
                    />
                  </LabeledControl>
                  <LabeledControl label="Schedule">
                    <SegmentedControl
                      accessibilityLabel="Pediatric dosing schedule"
                      options={[
                        { value: '1', label: 'Once daily (24h)' },
                        { value: '2', label: 'Twice daily (12h)' },
                        { value: '3', label: '3x daily (8h)' },
                        { value: '4', label: '4x daily (6h)' },
                      ]}
                      value={dosesPerDay}
                      onChange={(val) => {
                        setDosesPerDay(val);
                        clearSelectedPreset();
                      }}
                    />
                  </LabeledControl>
                </View>

                <View style={inputGroupStyle}>
                  <View style={styles.concentrationGroup}>
                    <View style={styles.concentrationInput}>
                      <Input
                        label="Medicine strength (mg)"
                        placeholder="e.g. 250"
                        value={concMg}
                        onChangeText={(val) => {
                          setConcMg(val);
                          clearSelectedPreset();
                        }}
                        keyboardType="numeric"
                      />
                    </View>
                    <View style={styles.slashDivider}>
                      <ThemedText variant="h3" color={theme.colors.textMuted}>
                        /
                      </ThemedText>
                    </View>
                    <View style={styles.concentrationInput}>
                      <Input
                        label="Liquid volume (mL)"
                        placeholder="e.g. 5"
                        value={concMl}
                        onChangeText={(val) => {
                          setConcMl(val);
                          clearSelectedPreset();
                        }}
                        keyboardType="numeric"
                      />
                    </View>
                  </View>
                </View>

                <View style={inputGroupStyle}>
                  <View style={inputCellStyle}>
                    <Input
                      label="Daily safety limit (mg/day)"
                      placeholder="Optional daily max"
                      value={maxDailyMg}
                      onChangeText={(val) => {
                        setMaxDailyMg(val);
                        clearSelectedPreset();
                      }}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={inputCellStyle}>
                    <Input
                      label="Single-dose limit (mg)"
                      placeholder="Optional per-dose max"
                      value={maxSingleMg}
                      onChangeText={(val) => {
                        setMaxSingleMg(val);
                        clearSelectedPreset();
                      }}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={inputCellStyle}>
                    <Input
                      label="Weight-based limit (mg/kg/day)"
                      placeholder="Optional mg/kg/day max"
                      value={maxMgPerKgDay}
                      onChangeText={(val) => {
                        setMaxMgPerKgDay(val);
                        clearSelectedPreset();
                      }}
                      keyboardType="numeric"
                    />
                  </View>
                </View>
              </View>
            }
            results={
              pediatricDoseEval.validationMessage ? (
                renderValidationNotice(pediatricDoseEval.validationMessage, 'warning')
              ) : pediatricDoseEval.result ? (
                <View style={styles.resultStack}>
                  {pediatricDoseEval.concentrationWarning
                    ? renderValidationNotice(pediatricDoseEval.concentrationWarning, 'warning')
                    : null}

                  {pediatricDoseEval.result.exceedsAnyCap &&
                  pediatricDoseEval.result.cappedSingleDoseMg !== null &&
                  pediatricDoseEval.result.cappedDailyTotalMg !== null ? (
                    <>
                      <View
                        style={[styles.resultBox, styles.resultBoxEmergency]}
                        accessibilityRole="alert"
                      >
                        <View style={styles.resultHeader}>
                          <Badge
                            label="Safety Limit Exceeded — Dose Capped"
                            variant="emergency"
                            icon="alertCircle"
                          />
                        </View>
                        <ThemedText variant="smallBold" color={theme.colors.emergencyText}>
                          {pediatricDoseEval.result.capAlertReason}. Safe capped dose shown below.
                        </ThemedText>
                      </View>

                      <View style={styles.statsRow}>
                        <StatCard
                          label={`Safe Capped Single Dose (every ${pediatricDoseEval.result.intervalHours}h)`}
                          value={`${pediatricDoseEval.result.cappedSingleDoseMg} mg`}
                          subtext={
                            pediatricDoseEval.result.cappedSingleDoseMl !== null
                              ? `${pediatricDoseEval.result.cappedSingleDoseMl} mL per dose${strengthSuffix}`
                              : `${pediatricDoseEval.result.dosesPerDay}x daily (capped)`
                          }
                          icon="syringe"
                          style={styles.statCardCompact}
                        />
                        <StatCard
                          label="Safe Capped Daily Total"
                          value={`${pediatricDoseEval.result.cappedDailyTotalMg} mg/day`}
                          subtext={
                            pediatricDoseEval.result.cappedDailyTotalMl !== null
                              ? `${pediatricDoseEval.result.cappedDailyTotalMl} mL / day${strengthSuffix}`
                              : `${pediatricDoseEval.result.dosesPerDay} doses / day (capped)`
                          }
                          icon="pill"
                          style={styles.statCardCompact}
                        />
                      </View>

                      <View style={styles.classificationBox}>
                        <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                          Uncapped calculated (do not exceed safety limits)
                        </ThemedText>
                        <ThemedText variant="small" color={theme.colors.textMuted}>
                          Single dose: {pediatricDoseEval.result.singleDoseMg} mg
                          {pediatricDoseEval.result.singleDoseMl !== null
                            ? ` (${pediatricDoseEval.result.singleDoseMl} mL${strengthSuffix})`
                            : ''}{' '}
                          · Daily total: {pediatricDoseEval.result.dailyTotalMg} mg/day
                          {pediatricDoseEval.result.dailyTotalMl !== null
                            ? ` (${pediatricDoseEval.result.dailyTotalMl} mL/day)`
                            : ''}
                        </ThemedText>
                      </View>
                    </>
                  ) : (
                    <View style={styles.statsRow}>
                      <StatCard
                        label={`Single Dose (every ${pediatricDoseEval.result.intervalHours}h)`}
                        value={`${pediatricDoseEval.result.singleDoseMg} mg`}
                        subtext={
                          pediatricDoseEval.result.singleDoseMl !== null
                            ? `${pediatricDoseEval.result.singleDoseMl} mL per dose${strengthSuffix}`
                            : `${pediatricDoseEval.result.dosesPerDay}x daily`
                        }
                        icon="syringe"
                        style={styles.statCardCompact}
                      />
                      <StatCard
                        label="Total Daily Dose"
                        value={`${pediatricDoseEval.result.dailyTotalMg} mg/day`}
                        subtext={
                          pediatricDoseEval.result.dailyTotalMl !== null
                            ? `${pediatricDoseEval.result.dailyTotalMl} mL / day${strengthSuffix}`
                            : `${pediatricDoseEval.result.dosesPerDay} doses / day`
                        }
                        icon="pill"
                        style={styles.statCardCompact}
                      />
                    </View>
                  )}

                  <View style={styles.resultFooterRow}>
                    <Button
                      title="Copy Clinical Summary"
                      size="sm"
                      variant="secondary"
                      icon="copy"
                      onPress={() =>
                        void copySummaryWithFeedback(
                          formatPediatricDoseClinicalSummary({
                            result: pediatricDoseEval.result!,
                            weightKg: doseWeight.trim(),
                            doseMgPerKg: doseMgPerKg.trim(),
                            doseMode,
                            presetName: selectedPresetName,
                            concentrationMg: concMg.trim() || undefined,
                            concentrationMl: concMl.trim() || undefined,
                          }),
                          'Pediatric dosing summary',
                        )
                      }
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.resultStack}>
                  {pediatricDoseEval.concentrationWarning
                    ? renderValidationNotice(pediatricDoseEval.concentrationWarning, 'warning')
                    : null}
                  <PreviewCard
                    icon="syringe"
                    title="Weight-Based Dose Results"
                    subtitle="Pick a medicine preset or enter target dose and child weight."
                    bullets={[
                      'Exact single dose in mg and liquid volume in mL',
                      'Total daily medicine amount matched to your schedule',
                      'Automatic safety capping for daily, per-kg, and single-dose limits',
                    ]}
                  />
                </View>
              )
            }
          />
        ) : (
          <CalculatorWorkbench
            twoColumn={twoColWorkbench}
            inputs={
              <View style={styles.inputsStack}>
                <View style={styles.controlsRow}>
                  <LabeledControl label="Creatinine Unit">
                    <SegmentedControl
                      accessibilityLabel="Serum creatinine unit"
                      options={[
                        { value: 'mg/dL', label: 'mg/dL' },
                        { value: 'umol/L', label: 'µmol/L' },
                      ]}
                      value={scrUnit}
                      onChange={setScrUnit}
                    />
                  </LabeledControl>
                  <LabeledControl label="Sex">
                    <SegmentedControl
                      accessibilityLabel="Patient sex for kidney function"
                      options={[
                        { value: 'male', label: 'Male' },
                        { value: 'female', label: 'Female' },
                      ]}
                      value={renalSex}
                      onChange={setRenalSex}
                    />
                  </LabeledControl>
                </View>

                <View style={inputGroupStyle}>
                  <View style={inputCellStyle}>
                    <Input
                      label={`Serum Creatinine (${scrUnit})`}
                      placeholder={scrUnit === 'mg/dL' ? 'e.g. 1.1' : 'e.g. 97'}
                      value={scrValue}
                      onChangeText={setScrValue}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={inputCellStyle}>
                    <Input
                      label="Age (years, 18–120)"
                      placeholder="e.g. 54"
                      value={renalAge}
                      onChangeText={setRenalAge}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={inputCellStyle}>
                    <Input
                      label="Weight (kg, optional)"
                      placeholder="For CrCl dosing"
                      value={renalWeight}
                      onChangeText={setRenalWeight}
                      keyboardType="numeric"
                    />
                  </View>
                </View>
              </View>
            }
            results={
              renalEval.validationMessage ? (
                <View style={styles.resultStack}>
                  {renalEval.scrPlausibilityWarning
                    ? renderValidationNotice(renalEval.scrPlausibilityWarning, 'warning')
                    : null}
                  {renderValidationNotice(renalEval.validationMessage, 'warning')}
                </View>
              ) : renalEval.result ? (
                <View style={styles.resultStack}>
                  {renalEval.scrPlausibilityWarning
                    ? renderValidationNotice(renalEval.scrPlausibilityWarning, 'warning')
                    : null}

                  <View style={styles.statsRow}>
                    <StatCard
                      label="Kidney Filtration (eGFR)"
                      value={`${renalEval.result.egfrCkdEpi2021}`}
                      subtext="mL/min/1.73 m²"
                      icon="droplet"
                      style={styles.statCardCompact}
                    />
                    {renalEval.result.cockcroftGaultCrCl !== null ? (
                      <StatCard
                        label="Creatinine Clearance (CrCl)"
                        value={`${renalEval.result.cockcroftGaultCrCl}`}
                        subtext="mL/min (for drug dosing)"
                        icon="activity"
                        style={styles.statCardCompact}
                      />
                    ) : null}
                  </View>

                  <View style={styles.classificationBox}>
                    <View style={styles.spreadRow}>
                      <ThemedText variant="bodyBold">Kidney Stage (KDIGO)</ThemedText>
                      <Badge
                        label={`${renalEval.result.kdigoStage} · ${renalEval.result.kdigoLabel}`}
                        variant={renalEval.result.kdigoTone}
                      />
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {renalEval.result.cockcroftGaultCrCl !== null
                        ? 'CKD-EPI 2021 & Cockcroft-Gault'
                        : 'CKD-EPI 2021'}
                      {scrUnit === 'umol/L'
                        ? ` · Converted creatinine: ${renalEval.result.creatinineMgDl.toFixed(2)} mg/dL`
                        : ''}
                      . Repeat tests after 3+ months and check urine protein before confirming
                      long-term kidney stage.
                    </ThemedText>
                  </View>

                  {renalEval.weightWarning
                    ? renderValidationNotice(renalEval.weightWarning, 'warning')
                    : null}

                  <View style={styles.resultFooterRow}>
                    <Button
                      title="Copy Clinical Summary"
                      size="sm"
                      variant="secondary"
                      icon="copy"
                      onPress={() =>
                        void copySummaryWithFeedback(
                          formatRenalClinicalSummary({
                            result: renalEval.result!,
                            ageYears: renalAge.trim(),
                            sex: renalSex,
                            scrRaw: scrValue.trim(),
                            scrUnit,
                            weightKg: renalWeight.trim() || undefined,
                          }),
                          'Renal function summary',
                        )
                      }
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.resultStack}>
                  {renalEval.scrPlausibilityWarning
                    ? renderValidationNotice(renalEval.scrPlausibilityWarning, 'warning')
                    : null}
                  <PreviewCard
                    icon="droplet"
                    title="Adult Kidney Results"
                    subtitle="Enter serum creatinine and adult age (18–120) to calculate."
                    bullets={[
                      'Estimated kidney filtration rate (eGFR)',
                      'Kidney stage classification (G1 to G5)',
                      'Drug-dosing creatinine clearance (CrCl) when weight is added',
                    ]}
                  />
                </View>
              )
            }
          />
        )}
      </Card>
    );
  };

  return (
    <View style={styles.container}>
      <SegmentedControl
        accessibilityLabel="Clinical calculators"
        options={calculatorOptions}
        value={activeTool}
        onChange={onSelectTool}
      />

      {activeTool === 'bmi-bsa' ? renderBmiBsa() : null}
      {activeTool === 'philpen' ? renderPhilPen() : null}
      {activeTool === 'pediatric-zscore' ? renderPediatricZScore() : null}
      {activeTool === 'ob-edd' ? renderObEdd() : null}
      {activeTool === 'dosing-egfr' ? renderDosingAndEgfr() : null}
    </View>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  return StyleSheet.create({
    container: {
      gap: scaleSpace(theme.spacing.lg),
    },
    flexFill: {
      flex: 1,
    },
    fullWidth: {
      width: '100%',
    },
    inputsStack: {
      gap: scaleSpace(theme.spacing.md),
    },
    subModeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
    },
    controlsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.md),
      alignItems: 'flex-start',
    },
    inputWrapRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.md),
      alignItems: 'flex-end',
    },
    inputCell: {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 190,
      minWidth: 185,
    },
    inputCol: {
      flexDirection: 'column',
      gap: scaleSpace(theme.spacing.md),
    },
    concentrationGroup: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: scaleSpace(theme.spacing.xs),
      flexGrow: 1.4,
      flexShrink: 1,
      minWidth: 220,
    },
    concentrationInput: {
      flex: 1,
      minWidth: 90,
    },
    slashDivider: {
      height: theme.sizes.controlMd,
      justifyContent: 'center',
      paddingHorizontal: scaleSpace(theme.spacing.xs),
    },
    actionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
      alignItems: 'center',
    },
    fieldGroup: {
      gap: scaleSpace(theme.spacing.sm),
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    redFlagBox: {
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.emergencyBorder,
      backgroundColor: theme.colors.emergencySubtle,
      gap: scaleSpace(theme.spacing.sm),
    },
    redFlagHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.xs),
    },
    presetGrid: {
      gap: scaleSpace(theme.spacing.sm),
    },
    presetRow: {
      flexDirection: 'row',
      gap: scaleSpace(theme.spacing.sm),
    },
    presetChip: {
      flex: 1,
      minWidth: 0,
      paddingVertical: scaleSpace(theme.spacing.sm),
      paddingHorizontal: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceSubtle,
      gap: Math.max(2, Math.round(scaleSpace(theme.spacing.xs) / 2)),
      ...Platform.select({
        web: {
          cursor: 'pointer',
          transition: 'background-color 140ms ease, border-color 140ms ease',
        } as any,
      }),
    },
    presetSpacer: {
      flex: 1,
      minWidth: 0,
    },
    presetChipActive: {
      backgroundColor: theme.colors.primaryLight,
      borderColor: theme.colors.primary,
    },
    presetChipHover: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.primaryBorder,
    },
    presetChipPressed: {
      opacity: 0.88,
    },
    presetNoteBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.sm),
      padding: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.primarySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
    },
    inlineNoticeBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.sm),
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
    },
    inlineNoticeWarning: {
      backgroundColor: theme.colors.warningBg,
      borderColor: theme.colors.warningBorder,
    },
    inlineNoticeInfo: {
      backgroundColor: theme.colors.infoBg,
      borderColor: theme.colors.infoBorder,
    },
    resultStack: {
      gap: scaleSpace(theme.spacing.md),
    },
    resultFooterRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    statsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.md),
    },
    statCardCompact: {
      flex: 1,
      minWidth: 145,
    },
    classificationBox: {
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      gap: scaleSpace(theme.spacing.sm),
    },
    recommendationBlock: {
      gap: scaleSpace(theme.spacing.xs),
    },
    resultBox: {
      padding: scaleSpace(theme.spacing.md),
      gap: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
    },
    resultBoxValid: {
      backgroundColor: theme.colors.successBg,
      borderColor: theme.colors.successBorder,
    },
    resultBoxWarning: {
      backgroundColor: theme.colors.warningBg,
      borderColor: theme.colors.warningBorder,
    },
    resultBoxEmergency: {
      backgroundColor: theme.colors.emergencySubtle,
      borderColor: theme.colors.emergencyBorder,
    },
    resultHeader: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    spreadRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    listRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.md),
      paddingVertical: scaleSpace(theme.spacing.sm),
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
    },
    listRowLast: {
      borderBottomWidth: 0,
      paddingBottom: 0,
    },
    milestoneEnd: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
  });
}
