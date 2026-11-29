import React, { useState, useMemo, useEffect } from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText, Badge, Icon, Skeleton, Button } from '../ui';
import { CollapsibleSection, RotatingChevron, ensureChartMotionStyles } from './chartMotion';
import type { IconName } from '../ui/Icon';
import type { BadgeVariant } from '../ui/Badge';
import { formatLongAge } from '../../utils/age';
import type {
  ClinicPatient,
  PatientChart,
  PatientDemographics,
  TriageVitals,
  PatientProblemRecord,
  PatientAllergyRecord,
} from '../../services/clinicService';

export type UrgencyLevel = 'routine' | 'warning' | 'urgent' | 'emergency';

export interface VitalsThresholdResult {
  level: UrgencyLevel;
  label: string;
  isAbnormal: boolean;
}

export interface PatientSummarySpineProps {
  /** The patient record */
  patient?: ClinicPatient | null;
  /** Atomic patient chart */
  chart?: PatientChart | null;
  /** Direct demographics override */
  demographics?: PatientDemographics | null;
  /** Latest triage vitals override */
  vitals?: TriageVitals | null;
  /** Problems override */
  problems?: PatientProblemRecord[] | null;
  /** Allergies override */
  allergies?: PatientAllergyRecord[] | null;
  /** Active prescriptions override */
  activePrescriptions?: any[] | null;
  /** Active queue ticket number (e.g. "Q-104") */
  queueTicket?: string | null;
  /** Active queue priority (e.g. "Emergency", "Urgent", "Routine") */
  queuePriority?: string | null;
  /** Active chief complaint */
  chiefComplaint?: string | null;
  /** Active PhilHealth ATC override */
  activeAtc?: string | null;
  /** Active PhilHealth Case No override */
  activeCaseNo?: string | null;
  /** Loading state flag */
  loading?: boolean;
  /** Workstation display mode */
  variant?: 'full' | 'compact' | 'workstation';
  /** Compact alias */
  compact?: boolean;
  /** Default collapsed state */
  defaultCollapsed?: boolean;
  /**
   * When rendered inside a modal/drawer whose header already displays patient name,
   * code, demographics, verification, blood type, Edit, and Refresh, hide the
   * duplicated top identity row and render a compact clinical/statutory strip instead.
   */
  hideIdentityHeader?: boolean;
  /** Optional callback when clicking edit demographics */
  onPressEdit?: () => void;
  /** Optional callback to refresh patient data */
  onPressRefresh?: () => void | Promise<void>;
  /** Optional callback to record/update triage vitals */
  onPressRecordVitals?: () => void;
}

export function evaluateBloodPressure(systolic?: number, diastolic?: number): VitalsThresholdResult {
  if (!systolic || !diastolic) return { level: 'routine', label: '—', isAbnormal: false };
  if (systolic >= 180 || diastolic >= 120) {
    return { level: 'emergency', label: 'Crisis', isAbnormal: true };
  }
  if (systolic >= 140 || diastolic >= 90) {
    return { level: 'emergency', label: 'Stage 2 HTN', isAbnormal: true };
  }
  if (systolic < 90 || diastolic < 60) {
    return { level: 'urgent', label: 'Hypotension', isAbnormal: true };
  }
  if (systolic >= 130 || diastolic >= 80) {
    return { level: 'urgent', label: 'Stage 1 HTN', isAbnormal: true };
  }
  if (systolic >= 120 && diastolic < 80) {
    return { level: 'warning', label: 'Elevated', isAbnormal: true };
  }
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateHeartRate(hr?: number): VitalsThresholdResult {
  if (!hr) return { level: 'routine', label: '—', isAbnormal: false };
  if (hr > 130) return { level: 'emergency', label: 'Marked Tachycardia', isAbnormal: true };
  if (hr > 100) return { level: 'urgent', label: 'Tachycardia', isAbnormal: true };
  if (hr < 45) return { level: 'emergency', label: 'Severe Bradycardia', isAbnormal: true };
  if (hr < 60) return { level: 'urgent', label: 'Bradycardia', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateRespiratoryRate(rr?: number, ageYears?: number): VitalsThresholdResult {
  if (!rr || rr <= 0) return { level: 'routine', label: '—', isAbnormal: false };

  // Pediatric cohort evaluation (< 18 years)
  if (ageYears !== undefined && ageYears !== null && ageYears >= 0 && ageYears < 18) {
    if (ageYears < 1) {
      // Infant (< 1 year): Normal 30–60
      if (rr > 70) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 60) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 20) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 30) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    if (ageYears < 3) {
      // Toddler (1–2 years): Normal 24–40
      if (rr > 50) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 40) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 15) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 24) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    if (ageYears <= 5) {
      // Preschool (3–5 years): Normal 20–30
      if (rr > 40) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 30) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 12) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 20) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    if (ageYears <= 12) {
      // School-age (6–12 years): Normal 18–25
      if (rr > 35) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
      if (rr > 25) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
      if (rr < 10) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
      if (rr < 18) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
      return { level: 'routine', label: 'Normal', isAbnormal: false };
    }
    // Adolescent (13–17 years): Normal 12–20
    if (rr > 28) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
    if (rr > 20) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
    if (rr < 8) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
    if (rr < 12) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
    return { level: 'routine', label: 'Normal', isAbnormal: false };
  }

  // Adult thresholds (>= 18 years, or undefined/unspecified age)
  if (rr > 28) return { level: 'emergency', label: 'Severe Tachypnea', isAbnormal: true };
  if (rr > 20) return { level: 'urgent', label: 'Tachypnea', isAbnormal: true };
  if (rr < 8) return { level: 'emergency', label: 'Severe Bradypnea', isAbnormal: true };
  if (rr < 12) return { level: 'urgent', label: 'Bradypnea', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateTemperature(tempC?: number): VitalsThresholdResult {
  if (!tempC) return { level: 'routine', label: '—', isAbnormal: false };
  if (tempC >= 38.5) return { level: 'emergency', label: 'High Fever', isAbnormal: true };
  if (tempC >= 37.6) return { level: 'warning', label: 'Pyrexia', isAbnormal: true };
  if (tempC < 35.5) return { level: 'urgent', label: 'Hypothermia', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateOxygenSat(spo2?: number): VitalsThresholdResult {
  if (!spo2) return { level: 'routine', label: '—', isAbnormal: false };
  if (spo2 <= 90) return { level: 'emergency', label: 'Severe Hypoxia', isAbnormal: true };
  if (spo2 <= 94) return { level: 'warning', label: 'Mild Hypoxia', isAbnormal: true };
  return { level: 'routine', label: 'Normal', isAbnormal: false };
}

export function evaluateZScoreCategory(category?: string): BadgeVariant {
  if (!category) return 'neutral';
  const c = category.toLowerCase();
  if (c.includes('severely') || c.includes('sam') || c.includes('obese')) return 'emergency';
  if (c.includes('moderately') || c.includes('mam') || c.includes('overweight') || c.includes('stunted') || c.includes('wasted'))
    return 'urgent';
  if (c.includes('normal')) return 'success';
  return 'info';
}

export function formatPhilHealthPin(pin?: string): string {
  if (!pin) return '';
  const digits = pin.replace(/\D/g, '');
  if (digits.length !== 12) return pin;
  return `${digits.slice(0, 2)}-${digits.slice(2, 11)}-${digits.slice(11)}`;
}

import { formatBloodTypeLabel as sharedFormatBloodTypeLabel } from '../../constants/bloodTypes';

export function formatBloodTypeLabel(raw?: string | null): string | undefined {
  const formatted = sharedFormatBloodTypeLabel(raw);
  if (formatted === 'Unknown') return undefined;
  return formatted;
}

/**
 * Synchronizes `PatientChart.demographics` against an authoritative `ClinicPatient` record so
 * stale chart membership snapshots (e.g. an older `PatientPhilHealthMembership.MemberPin`)
 * never overwrite demographic edits saved on the patient record.
 */
export function reconcileChartWithPatient(
  chart: PatientChart,
  patient?: ClinicPatient | null,
): PatientChart {
  if (!patient) return chart;
  const isLoadedPatient = Boolean(
    patient.patientCode || patient.dateOfBirth || patient.philHealthNumber !== undefined,
  );
  if (!isLoadedPatient) return chart;

  const hasAuthoritativePin =
    'philHealthNumber' in patient && patient.philHealthNumber !== undefined;
  const resolvedPin = hasAuthoritativePin
    ? patient.philHealthNumber?.trim() || undefined
    : chart.demographics?.philHealthNumber;

  const hasAuthoritativeSenior =
    'seniorCitizenId' in patient && patient.seniorCitizenId !== undefined;
  const resolvedSeniorId = hasAuthoritativeSenior
    ? patient.seniorCitizenId || undefined
    : chart.demographics?.seniorCitizenId;

  const hasAuthoritativePwd = 'pwdId' in patient && patient.pwdId !== undefined;
  const resolvedPwdId = hasAuthoritativePwd
    ? patient.pwdId || undefined
    : chart.demographics?.pwdId;

  const resolvedBloodType =
    formatBloodTypeLabel(patient.bloodType) ||
    formatBloodTypeLabel(chart.demographics?.bloodType);

  const resolvedMemberStatus =
    (patient.customFields?.philHealthMemberType as string | undefined) ||
    chart.demographics?.memberStatus;

  const existingMembership = (chart as any).philHealthMembership;
  const syncedMembership =
    existingMembership && hasAuthoritativePin
      ? {
          ...existingMembership,
          philHealthPin: resolvedPin ?? null,
        }
      : existingMembership;

  const hasAuthoritativeAlerts = 'alerts' in patient && patient.alerts !== undefined;
  const resolvedAlerts = hasAuthoritativeAlerts
    ? patient.alerts || undefined
    : chart.demographics?.alerts;

  const hasAuthoritativeAllergies = Array.isArray(patient.structuredAllergies);

  return {
    ...chart,
    patientName: patient.fullName || chart.patientName,
    ...(hasAuthoritativeAllergies ? { allergies: patient.structuredAllergies } : {}),
    ...(syncedMembership !== undefined ? { philHealthMembership: syncedMembership } : {}),
    demographics: {
      ...chart.demographics,
      patientName: patient.fullName || chart.demographics?.patientName,
      patientCode: patient.patientCode || chart.demographics?.patientCode,
      age: patient.age ?? chart.demographics?.age ?? 0,
      dob: patient.dateOfBirth || chart.demographics?.dob || '',
      dateOfBirth: patient.dateOfBirth || chart.demographics?.dateOfBirth,
      sex: patient.sex || chart.demographics?.sex || '',
      bloodType: resolvedBloodType,
      contactNumber: patient.contactNumber || chart.demographics?.contactNumber || '',
      verificationStatus: patient.verificationStatus || chart.demographics?.verificationStatus,
      philHealthNumber: resolvedPin,
      memberStatus: resolvedMemberStatus,
      seniorCitizenId: resolvedSeniorId,
      isSenior: Boolean(resolvedSeniorId) || (patient.age ?? chart.demographics?.age ?? 0) >= 60,
      pwdId: resolvedPwdId,
      isPwd: Boolean(resolvedPwdId),
      alerts: resolvedAlerts,
    },
  };
}

/**
 * Evaluates whether an ICD-10 code represents active pregnancy, supervision of pregnancy,
 * or obstetric care (Z33.1, Z34, Z35, and Chapter 15 O00-O9A).
 */
export function isPregnancyIcd10(code?: string): boolean {
  if (!code) return false;
  const c = code.trim().toUpperCase();
  // Z33, Z33.1 (Pregnant state, incidental)
  if (c === 'Z33' || c.startsWith('Z33.')) return true;
  // Z34, Z34.0, Z34.8, Z34.9 (Supervision of normal pregnancy)
  if (c === 'Z34' || c.startsWith('Z34.')) return true;
  // Z35, Z35.0-Z35.9 (Supervision of high-risk pregnancy)
  if (c === 'Z35' || c.startsWith('Z35.')) return true;
  // O00-O9A (ICD-10 Chapter 15: Pregnancy, childbirth and the puerperium)
  if (/^O[0-9][0-9A-Z]?(?:\..*)?$/i.test(c)) return true;
  return false;
}

export interface EvaluatePregnancyAlertOptions {
  sex?: string;
  alerts?: string;
  reproductiveHistory?: {
    isApplicable?: boolean;
    isMenopausal?: boolean;
    menopauseAge?: number;
    remarks?: string;
  } | null;
  problems?: PatientProblemRecord[] | null;
}

/**
 * Evaluates whether a patient satisfies the clinical criteria for an active pregnancy alert.
 * 
 * Criteria:
 * 1. Biological sex must be female.
 * 2. Explicitly excludes non-pregnant or menopausal females.
 * 3. Requires at least one affirmative clinical indicator:
 *    - Alerts text matches active pregnancy or gestation.
 *    - Reproductive history remarks match active pregnancy.
 *    - Active problem list contains ICD-10 pregnancy codes (Z33.1, Z34, Z35, O00-O9A).
 */
export function evaluatePregnancyStatus(options: EvaluatePregnancyAlertOptions): boolean {
  const { sex, alerts, reproductiveHistory, problems } = options;

  // 1. Biological sex must be female
  const isFemale = typeof sex === 'string' && (
    sex.trim().toLowerCase() === 'female' || sex.trim().toLowerCase() === 'f'
  );
  if (!isFemale) {
    return false;
  }

  const alertsStr = alerts || '';
  const remarksStr = reproductiveHistory?.remarks || '';

  // 2. Explicit exclusions: menopausal or explicitly non-pregnant females
  const isMenopausal = Boolean(
    reproductiveHistory?.isMenopausal ||
    (typeof reproductiveHistory?.menopauseAge === 'number' && reproductiveHistory.menopauseAge > 0) ||
    /\b(menopausal|post-?menopausal|menopause)\b/i.test(alertsStr) ||
    /\b(menopausal|post-?menopausal|menopause)\b/i.test(remarksStr)
  );

  const isExplicitlyNonPregnant = Boolean(
    /\b(not|non-?|no|negative(?:\s+for)?)\s*(?:pregnant|pregnancy(?:\s+test)?|gestat|gravid)\b/i.test(alertsStr) ||
    /\b(not|non-?|no|negative(?:\s+for)?)\s*(?:pregnant|pregnancy(?:\s+test)?|gestat|gravid)\b/i.test(remarksStr) ||
    /\b(?:pregnancy(?:\s+test)?|upt|beta-?hcg)\s*(?:[:=–—-]|\bis\b)?\s*(negative|none|no|false|resolved|ended)\b/i.test(alertsStr) ||
    /\b(?:pregnancy(?:\s+test)?|upt|beta-?hcg)\s*(?:[:=–—-]|\bis\b)?\s*(negative|none|no|false|resolved|ended)\b/i.test(remarksStr)
  );

  if (isMenopausal || isExplicitlyNonPregnant) {
    return false;
  }

  // 3. Affirmative clinical criteria for active pregnancy
  // Criterion A: Alerts text matches active pregnancy or gestation
  const hasPregnancyAlert = Boolean(
    alertsStr &&
    /\b(pregnant|pregnancy|gestat(ion|ing)?|gravid|intrauterine pregnancy|iup)\b/i.test(alertsStr)
  );

  // Criterion B: Reproductive history remarks match active pregnancy
  const hasPregnancyRemarks = Boolean(
    remarksStr &&
    /\b(pregnant|pregnancy|gestat(ion|ing)?|gravid|intrauterine pregnancy|iup|trimester|expected delivery|edd|edc)\b/i.test(remarksStr)
  );

  // Criterion C: Active problem list contains ICD-10 pregnancy codes (Z33.1, Z34, Z35, O00-O9A)
  const hasPregnancyProblem = Boolean(
    problems &&
    problems.some(
      (p) =>
        p.status === 'Active' &&
        (isPregnancyIcd10(p.icd10Code) ||
          (/\b(pregnant|pregnancy|gestat(ion|ing)?|intrauterine pregnancy)\b/i.test(p.problemTitle || '') &&
           !/\b(not|non-?|no|negative)\b/i.test(p.problemTitle || '')))
    )
  );

  return hasPregnancyAlert || hasPregnancyRemarks || hasPregnancyProblem;
}

/**
 * Clinical regex matching high or moderate-high fall risk while strictly
 * rejecting low, no, none, zero, minimal, or resolved fall risk assessments.
 */
export const HIGH_FALL_RISK_REGEX =
  /(?<!\b(?:no|not|non|without)(?:\s+at)?\s+)\b(?:high|moderate[- ]high|moderate[- ]to[- ]high)\s+(?:risk\s+of\s+)?falls?(?:\s+risk|\s+hazard)?\b|(?<!\b(?:low|no|zero|minimal|resolved)\s+)\b(?:morse\s+)?falls?\s*(?:risk|scale)?\s*(?:\([^)]*\)\s*)?(?:\b(?:level|grade)\b\s*)?(?:[:=\-–—]|\bis\b)?\s*(?:\d+\s*\(?\s*)?(?:high|moderate[- ]high|moderate[- ]to[- ]high)\b(?!\s+risk\s+(?:of|for)\s+(?!falls?))|\bfalls?\s+risk\s*\([^)]*(?:high|moderate[- ]high)[^)]*\)|(?<!\b(?:no|not)\s+)\brisk\s+of\s+falls?\s*(?:[:=\-–—]|\bis\b)?\s*(?:high|moderate[- ]high)\b/i;

/**
 * Evaluates whether a clinical alert string indicates high fall risk.
 */
export function isHighFallRisk(alertsStr?: string | null): boolean {
  if (!alertsStr || typeof alertsStr !== 'string') return false;
  return HIGH_FALL_RISK_REGEX.test(alertsStr);
}

/**
 * Evaluates whether an alert string indicates a limb restriction alert (e.g. mastectomy, AV fistula).
 */
export function isLimbAlert(alertsStr?: string | null): boolean {
  if (!alertsStr || typeof alertsStr !== 'string') return false;
  return /\b(?:(?:left|right)\s+arm\s+alert|limb\s+alert|no\s+bp\s*(?:\/|\s+(?:and|or)\s+|,\s*)?iv)\b/i.test(alertsStr);
}

/**
 * Evaluates whether an alert string indicates seizure precautions.
 */
export function isSeizurePrecautions(alertsStr?: string | null): boolean {
  if (!alertsStr || typeof alertsStr !== 'string') return false;
  return /\bseizure\s+precautions?\b/i.test(alertsStr);
}

/**
 * Evaluates whether an alert string indicates combative or aggressive behavior risk.
 */
export function isCombativeRisk(alertsStr?: string | null): boolean {
  if (!alertsStr || typeof alertsStr !== 'string') return false;
  return /\b(?:combative(?:\s+risk)?|aggressive\s+risk)\b/i.test(alertsStr);
}

/**
 * Evaluates whether an alert string indicates wheelchair or mobility assistance requirement.
 */
export function isMobilityAssist(alertsStr?: string | null): boolean {
  if (!alertsStr || typeof alertsStr !== 'string') return false;
  return /\b(?:wheelchair(?:\s*\/\s*mobility\s+assist)?|mobility\s+assist(?:ance)?)\b/i.test(alertsStr);
}

export default function PatientSummarySpine({
  patient,
  chart,
  demographics: demoProp,
  vitals: vitalsProp,
  problems: problemsProp,
  allergies: allergiesProp,
  activePrescriptions: rxProp,
  queueTicket,
  queuePriority,
  chiefComplaint,
  activeAtc,
  activeCaseNo,
  loading = false,
  variant = 'full',
  compact = false,
  defaultCollapsed = false,
  hideIdentityHeader = false,
  onPressEdit,
  onPressRefresh,
  onPressRecordVitals,
}: PatientSummarySpineProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed || compact || variant === 'compact');
  const [isLocalRefreshing, setIsLocalRefreshing] = useState(false);
  const isRefreshing = Boolean(loading || isLocalRefreshing);

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  useEffect(() => {
    setCollapsed(Boolean(defaultCollapsed || compact || variant === 'compact'));
  }, [defaultCollapsed, compact, variant]);

  const handleRefresh = async () => {
    if (isRefreshing) return;
    if (onPressRefresh) {
      try {
        setIsLocalRefreshing(true);
        const minDurationPromise = new Promise((resolve) => setTimeout(resolve, 600));
        const res = (onPressRefresh as any)();
        if (Boolean(res) && typeof (res as any)?.then === 'function') {
          await Promise.all([res, minDurationPromise]);
        } else {
          await minDurationPromise;
        }
      } catch {
        // Handled upstream
      } finally {
        setIsLocalRefreshing(false);
      }
    }
  };

  // Consolidated demographics (explicit `demographics` prop > authoritative `patient` record > `chart.demographics` fallback)
  const chartDemo = chart?.demographics;
  const demo = demoProp || chartDemo;
  const hasLoadedPatient = Boolean(
    patient && (patient.patientCode || patient.dateOfBirth || patient.philHealthNumber !== undefined),
  );
  const hasAuthoritativePatientPin = Boolean(
    patient && 'philHealthNumber' in patient && patient.philHealthNumber !== undefined,
  );
  const fullName =
    demoProp?.patientName ||
    (hasLoadedPatient ? patient?.fullName : undefined) ||
    chartDemo?.patientName ||
    patient?.fullName ||
    chart?.patientName ||
    'Patient';
  const patientCode = demoProp?.patientCode || patient?.patientCode || chartDemo?.patientCode || '—';
  const dob =
    demoProp?.dob ||
    demoProp?.dateOfBirth ||
    patient?.dateOfBirth ||
    chartDemo?.dob ||
    chartDemo?.dateOfBirth;
  const derivedAgeFromDob = useMemo(() => {
    if (!dob) return undefined;
    const parsed = new Date(dob);
    if (Number.isNaN(parsed.getTime())) return undefined;
    const now = new Date();
    let yrs = now.getFullYear() - parsed.getFullYear();
    const m = now.getMonth() - parsed.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < parsed.getDate())) {
      yrs -= 1;
    }
    return Math.max(0, yrs);
  }, [dob]);
  const derivedAgeMonthsFromDob = useMemo(() => {
    if (!dob) return undefined;
    const parsed = new Date(dob);
    if (Number.isNaN(parsed.getTime())) return undefined;
    const now = new Date();
    let m = (now.getFullYear() - parsed.getFullYear()) * 12 + now.getMonth() - parsed.getMonth();
    if (now.getDate() < parsed.getDate()) {
      m -= 1;
    }
    return Math.max(0, m);
  }, [dob]);
  const rawAge =
    demoProp?.age ??
    (hasLoadedPatient ? patient?.age : undefined) ??
    chartDemo?.age ??
    patient?.age;
  const age = derivedAgeFromDob ?? rawAge ?? 0;
  const hasKnownAge =
    derivedAgeFromDob !== undefined ||
    demo?.age != null ||
    Boolean(patient?.age != null && (patient.patientCode || patient.dateOfBirth));
  const sex = demoProp?.sex || patient?.sex || chartDemo?.sex || '—';
  const bloodType =
    formatBloodTypeLabel(demoProp?.bloodType) ||
    formatBloodTypeLabel(patient?.bloodType) ||
    formatBloodTypeLabel(chartDemo?.bloodType);
  const isVerified =
    (demoProp?.verificationStatus || patient?.verificationStatus || chartDemo?.verificationStatus) !==
    'PendingVerification';

  // Consolidated PhilHealth credentials (authoritative `patient.philHealthNumber` wins over stale chart membership snapshots)
  const pin =
    demoProp?.philHealthNumber !== undefined
      ? demoProp.philHealthNumber?.trim() || undefined
      : hasAuthoritativePatientPin
        ? patient?.philHealthNumber?.trim() || undefined
        : chartDemo?.philHealthNumber?.trim() || undefined;
  const memberStatus =
    demoProp?.memberStatus ||
    (patient?.customFields?.philHealthMemberType as string | undefined) ||
    chartDemo?.memberStatus ||
    undefined;
  const atc =
    activeAtc !== undefined
      ? activeAtc?.trim() || undefined
      : demo?.philHealthAtc?.trim() || demo?.atc?.trim() || undefined;
  const caseNo =
    activeCaseNo !== undefined
      ? activeCaseNo?.trim() || undefined
      : demo?.activeCaseNo?.trim() || undefined;

  // Senior / PWD
  const seniorId =
    demoProp?.seniorCitizenId !== undefined
      ? demoProp.seniorCitizenId
      : hasLoadedPatient && patient && 'seniorCitizenId' in patient && patient.seniorCitizenId !== undefined
        ? patient.seniorCitizenId
        : chartDemo?.seniorCitizenId || patient?.seniorCitizenId;
  const isSenior = Boolean(demoProp?.isSenior ?? (seniorId ? true : chartDemo?.isSenior)) || (hasKnownAge && age >= 60);
  const pwdId =
    demoProp?.pwdId !== undefined
      ? demoProp.pwdId
      : hasLoadedPatient && patient && 'pwdId' in patient && patient.pwdId !== undefined
        ? patient.pwdId
        : chartDemo?.pwdId || patient?.pwdId;
  const isPwd = Boolean(demoProp?.isPwd ?? (pwdId ? true : chartDemo?.isPwd));
  const alertsStr = demoProp?.alerts || patient?.alerts || chartDemo?.alerts || '';

  // Latest Vitals
  const latestVitals = vitalsProp || chart?.vitalsHistory?.[0] || null;
  const rawVitals = latestVitals as any;
  const hrValue: number | undefined = latestVitals?.heartRateBpm ?? rawVitals?.heartRate;
  const rrValue: number | undefined = latestVitals?.respiratoryRateBreathsPerMin ?? rawVitals?.respiratoryRate;
  const tempValue: number | undefined = latestVitals?.temperatureCelsius ?? rawVitals?.temperature;
  const spo2Value: number | undefined = latestVitals?.oxygenSaturationPercent ?? rawVitals?.oxygenSaturation;
  const weightValue: number | undefined = latestVitals?.weightKg ?? rawVitals?.weight;
  const heightValue: number | undefined = latestVitals?.heightCm ?? rawVitals?.height;
  const bmiValue: number | undefined = useMemo(() => {
    if (latestVitals?.bmi && latestVitals.bmi > 0) return latestVitals.bmi;
    if (weightValue && heightValue && weightValue > 0 && heightValue > 0) {
      const heightM = heightValue / 100;
      return Number((weightValue / (heightM * heightM)).toFixed(2));
    }
    return undefined;
  }, [latestVitals?.bmi, weightValue, heightValue]);

  const bpEval = evaluateBloodPressure(latestVitals?.systolicBp, latestVitals?.diastolicBp);
  const hrEval = evaluateHeartRate(hrValue);
  const rrEval = evaluateRespiratoryRate(rrValue, hasKnownAge ? age : undefined);
  const tempEval = evaluateTemperature(tempValue);
  const spo2Eval = evaluateOxygenSat(spo2Value);

  // Pediatric check (Under 19 years old when age is known, or explicit WHO Z-score recorded)
  const isPediatric = (hasKnownAge && age < 19) || Boolean(latestVitals?.zScoreWeightForAge);

  const hasZScores = Boolean(
    latestVitals?.zScoreWeightForAge != null ||
    latestVitals?.zScoreLengthForAge != null ||
    latestVitals?.zScoreWeightForLength != null ||
    latestVitals?.philHealthZScoreCategory
  );

  const isPost60Months =
    (derivedAgeMonthsFromDob !== undefined && derivedAgeMonthsFromDob > 60) ||
    (hasKnownAge && age >= 5 && derivedAgeMonthsFromDob === undefined);

  // Red Alerts (Zone 4: Anaphylaxis, Fall Risk, Pregnancy)
  const redAlerts = useMemo(() => {
    const alerts: { title: string; subtitle?: string; icon: IconName }[] = [];

    // 1. Anaphylactic & severe allergies
    const structuredAllergies = allergiesProp || chart?.allergies || [];
    const severeAllergies = structuredAllergies.filter(
      (a) => a.isAnaphylactic || a.severity === 'LifeThreatening' || a.severity === 'Severe'
    );
    if (severeAllergies.length > 0) {
      severeAllergies.forEach((a) => {
        const isAnaphylaxis = Boolean(a.isAnaphylactic || a.severity === 'LifeThreatening');
        const riskLabel = isAnaphylaxis ? 'Anaphylaxis Risk' : 'Severe Allergy';
        alerts.push({
          title: `STAT ALLERGY: ${a.allergen.toUpperCase()}`,
          subtitle: a.reactionManifestation
            ? `Reaction: ${a.reactionManifestation} (${riskLabel})`
            : isAnaphylaxis
              ? 'High Anaphylaxis Risk'
              : 'Severe Allergic Reaction',
          icon: 'emergency',
        });
      });
    } else {
      // Fallback from raw string
      const rawAllergies = patient?.allergies || '';
      if (rawAllergies && /anaphylax|severe|penicillin|latex/i.test(rawAllergies)) {
        alerts.push({
          title: `ALLERGY ALERT: ${rawAllergies}`,
          subtitle: 'Potential severe drug reaction',
          icon: 'emergency',
        });
      }
    }

    // 2. High fall risk (excluding low/no/negative/resolved fall risk)
    const alertsStr = demo?.alerts || patient?.alerts || '';
    if (isHighFallRisk(alertsStr)) {
      alerts.push({
        title: 'HIGH FALL RISK',
        subtitle: 'Fall prevention protocol active',
        icon: 'alert',
      });
    }

    // 3. Pregnancy Alert (precise clinical criteria: female AND (alert OR remarks OR active ICD-10))
    const isPregnant = evaluatePregnancyStatus({
      sex,
      alerts: alertsStr,
      reproductiveHistory: chart?.reproductiveHistory,
      problems: problemsProp || chart?.problems,
    });
    if (isPregnant) {
      alerts.push({
        title: 'PREGNANCY / OB ALERT',
        subtitle: 'Maternal care protocol active • Review teratogenic meds',
        icon: 'alert',
      });
    }

    // 4. Limb Alert (No BP / IV on affected arm)
    if (isLimbAlert(alertsStr)) {
      const isLeft = /left arm/i.test(alertsStr);
      const isRight = /right arm/i.test(alertsStr);
      let armTitle = 'LIMB ALERT (NO BP/IV)';
      if (isLeft && !isRight) armTitle = 'LEFT ARM ALERT (NO BP/IV)';
      else if (isRight && !isLeft) armTitle = 'RIGHT ARM ALERT (NO BP/IV)';
      alerts.push({
        title: armTitle,
        subtitle: 'Do not use affected arm for blood pressure, venipuncture, or IV',
        icon: 'alertCircle',
      });
    }

    // 5. Seizure Precautions
    if (isSeizurePrecautions(alertsStr)) {
      alerts.push({
        title: 'SEIZURE PRECAUTIONS',
        subtitle: 'Seizure protocol active • Padded side rails / airway support ready',
        icon: 'zap',
      });
    }

    // 6. Combative / Aggressive Risk
    if (isCombativeRisk(alertsStr)) {
      alerts.push({
        title: 'SAFETY ALERT: COMBATIVE RISK',
        subtitle: 'Staff caution advised • De-escalation precautions in place',
        icon: 'alert',
      });
    }

    return alerts;
  }, [
    allergiesProp,
    chart?.allergies,
    chart?.reproductiveHistory,
    demo?.alerts,
    patient?.allergies,
    patient?.alerts,
    sex,
    problemsProp,
    chart?.problems,
  ]);

  // Active chronic problems (ICD-10)
  const activeProblems = useMemo(() => {
    const probList = problemsProp ?? chart?.problems;
    if (probList && probList.length > 0) {
      return probList.filter((p) => p.status === 'Active');
    }
    if (patient?.chronicConditions) {
      return patient.chronicConditions
        .split(',')
        .map((c, i) => ({
          id: `c-${i}`,
          icd10Code: '',
          problemTitle: c.trim(),
          isChronicNcd: true,
        }))
        .filter((p) => p.problemTitle.length > 0);
    }
    return [];
  }, [problemsProp, chart?.problems, patient?.chronicConditions]);

  // Active medications (reconciled across recent 5 consultations to match Executive Summary, deduplicated)
  const activeMeds = useMemo(() => {
    const formatMedLabel = (rx: any) =>
      [rx.genericName, rx.dosage, rx.sig ? `(${rx.sig})` : '']
        .map((part) => (part || '').trim())
        .filter(Boolean)
        .join(' ');

    if (rxProp !== undefined && rxProp !== null) {
      return rxProp.map(formatMedLabel).filter(Boolean);
    }
    const list: string[] = [];
    const seen = new Set<string>();
    const recentConsultations = (chart?.consultations || []).slice(0, 5);
    recentConsultations.forEach((c) => {
      (c.prescriptions || []).forEach((rx) => {
        const dedupeKey = `${(rx.genericName || '').trim().toLowerCase()}|${(rx.dosage || '').trim().toLowerCase()}`;
        if (!dedupeKey || dedupeKey === '|' || seen.has(dedupeKey)) return;
        seen.add(dedupeKey);
        const label = formatMedLabel(rx);
        if (label) list.push(label);
      });
    });
    return list;
  }, [rxProp, chart?.consultations]);

  if (loading && !patient && !chart) {
    return (
      <View style={styles.spineContainer}>
        <Skeleton height={24} width={220} style={{ marginBottom: theme.spacing.xs }} />
        <Skeleton height={16} width={340} style={{ marginBottom: theme.spacing.sm }} />
        <Skeleton height={38} style={{ borderRadius: theme.radii.sm }} />
      </View>
    );
  }

  const effectiveTicket = queueTicket || patient?.activeQueueTicket;
  const effectivePriority = queuePriority;

  const isRedundantMemberStatus = Boolean(
    !pin &&
      memberStatus &&
      /^(non[\s-]*(member|philhealth)|none|n\/a|uninsured)$/i.test(memberStatus.trim())
  );
  const showMemberStatusBadge = Boolean(memberStatus && !isRedundantMemberStatus);
  const formattedAtcBadgeLabel = atc
    ? atc.trim().toUpperCase() === 'WALKEDIN'
      ? 'Visit: Walk-In'
      : `Visit Code: ${atc}`
    : null;

  const statutoryBadges = (
    <>
      {/* Ticket & priority when identity header is hoisted to modal bar */}
      {hideIdentityHeader && effectiveTicket ? (
        effectiveTicket === 'DIRECT' || effectiveTicket.startsWith('DV-') ? (
          <Badge
            label={effectiveTicket === 'DIRECT' ? 'Direct • Draft' : `Direct • ${effectiveTicket}`}
            variant="routine"
            size="sm"
          />
        ) : (
          <Badge label={`Ticket: ${effectiveTicket}`} variant="primary" size="sm" icon="ticket" />
        )
      ) : null}
      {hideIdentityHeader && effectivePriority ? (
        <Badge
          label={effectivePriority}
          variant={
            effectivePriority.toLowerCase() === 'emergency'
              ? 'emergency'
              : effectivePriority.toLowerCase() === 'urgent'
              ? 'urgent'
              : 'routine'
          }
          size="sm"
        />
      ) : null}

      {/* PhilHealth PIN & Status */}
      {pin ? (
        <Badge
          label={`PIN: ${formatPhilHealthPin(pin)}`}
          variant="routine"
          size="sm"
          icon="yakap"
        />
      ) : (
        <Badge label="Non-PhilHealth" variant="neutral" size="sm" />
      )}
      {showMemberStatusBadge && memberStatus ? (
        <Badge label={memberStatus} variant="routine" size="sm" />
      ) : null}
      {caseNo ? (
        <Badge label={`Case: ${caseNo}`} variant="purple" size="sm" />
      ) : null}
      {formattedAtcBadgeLabel ? (
        <Badge label={formattedAtcBadgeLabel} variant="purple" size="sm" />
      ) : null}

      {/* Senior / PWD */}
      {isSenior ? (
        <Badge
          label={seniorId ? `Senior (${seniorId})` : 'Senior Citizen'}
          variant="info"
          size="sm"
        />
      ) : null}
      {isPwd ? (
        <Badge
          label={pwdId ? `PWD (${pwdId})` : 'PWD'}
          variant="info"
          size="sm"
          icon="accessibility"
        />
      ) : null}
      {isMobilityAssist(alertsStr) && !isPwd ? (
        <Badge
          label="Wheelchair Assist"
          variant="info"
          size="sm"
          icon="accessibility"
        />
      ) : null}
      {/hearing\s+impaired/i.test(alertsStr) ? (
        <Badge
          label="Hearing Impaired"
          variant="warning"
          size="sm"
          icon="earOff"
        />
      ) : null}
      {/visually\s+impaired/i.test(alertsStr) ? (
        <Badge
          label="Visually Impaired"
          variant="warning"
          size="sm"
          icon="eyeOff"
        />
      ) : null}
    </>
  );

  return (
    <View style={[styles.spineContainer, hideIdentityHeader && styles.spineContainerEmbedded]}>
      {hideIdentityHeader ? (
        /* Compact statutory strip + collapse toggle (identity already displayed in chart header) */
        <View style={styles.embeddedTopRow}>
          <View style={styles.embeddedBadgesWrap}>
            {statutoryBadges}
            {chiefComplaint ? (
              <ThemedText variant="caption" color={theme.colors.urgentText} numberOfLines={1}>
                CC: {chiefComplaint}
              </ThemedText>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: !collapsed }}
            accessibilityLabel={collapsed ? 'Expand clinical snapshot' : 'Collapse clinical snapshot'}
            onPress={() => setCollapsed(!collapsed)}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { chartInteractive: 'true' } } as Record<string, unknown>)
              : null)}
            style={({ pressed, hovered }: any) => [
              styles.snapshotToggleBtn,
              hovered && styles.snapshotToggleBtnHovered,
              pressed && styles.snapshotToggleBtnPressed,
            ]}
          >
            <ThemedText variant="captionBold" color={theme.colors.text}>
              {collapsed ? 'Clinical snapshot' : 'Hide snapshot'}
            </ThemedText>
            <RotatingChevron
              rotated={!collapsed}
              size={theme.sizes.iconSm - 2}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        </View>
      ) : (
        <>
          {/* ========================================================================= */}
          {/* ZONE 1, 2, 3: DEMOGRAPHICS, PHILHEALTH & STATUTORY POPULATION HEADER       */}
          {/* ========================================================================= */}
          <View style={styles.topRow}>
            <View style={styles.demographicsGroup}>
              <View style={styles.nameRow}>
                <ThemedText variant="title" style={styles.patientName} numberOfLines={1}>
                  {fullName}
                </ThemedText>
                {isVerified ? (
                  <Badge label="Verified" variant="success" size="sm" icon="checkCircle" />
                ) : (
                  <Badge label="Unverified" variant="warning" size="sm" icon="alert" />
                )}
                {bloodType ? (
                  <Badge label={bloodType} variant="neutral" size="sm" icon="droplet" />
                ) : null}
                {effectiveTicket ? (
                  effectiveTicket === 'DIRECT' || effectiveTicket.startsWith('DV-') ? (
                    <Badge
                      label={effectiveTicket === 'DIRECT' ? 'Direct • Draft' : `Direct • ${effectiveTicket}`}
                      variant="routine"
                      size="sm"
                    />
                  ) : (
                    <Badge label={`Ticket: ${effectiveTicket}`} variant="primary" size="sm" icon="ticket" />
                  )
                ) : null}
                {effectivePriority ? (
                  <Badge
                    label={effectivePriority}
                    variant={
                      effectivePriority.toLowerCase() === 'emergency'
                        ? 'emergency'
                        : effectivePriority.toLowerCase() === 'urgent'
                        ? 'urgent'
                        : 'routine'
                    }
                    size="sm"
                  />
                ) : null}
              </View>

              <View style={styles.metaRow}>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  Code: <ThemedText variant="smallBold" color={theme.colors.text}>{patientCode}</ThemedText>
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.borderDark}>•</ThemedText>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  {dob ? formatLongAge(dob) : `${age} yrs`}, {sex}
                </ThemedText>
                {dob ? (
                  <>
                    <ThemedText variant="small" color={theme.colors.borderDark}>•</ThemedText>
                    <ThemedText variant="small" color={theme.colors.textSecondary}>
                      DOB: {dob}
                    </ThemedText>
                  </>
                ) : null}
                {chiefComplaint ? (
                  <>
                    <ThemedText variant="small" color={theme.colors.borderDark}>•</ThemedText>
                    <ThemedText variant="small" color={theme.colors.urgentText} numberOfLines={1}>
                      CC: {chiefComplaint}
                    </ThemedText>
                  </>
                ) : null}
              </View>
            </View>

            {/* Right Action / Expand toggle */}
            <View style={styles.topActionsRow}>
              {onPressEdit ? (
                <Button
                  variant="ghost"
                  size="xs"
                  icon="edit"
                  iconOnly
                  accessibilityLabel="Edit Demographics"
                  onPress={onPressEdit}
                />
              ) : null}
              {onPressRefresh ? (
                <Button
                  variant="ghost"
                  size="xs"
                  icon="refresh"
                  iconOnly
                  accessibilityLabel="Refresh patient chart"
                  loading={isRefreshing}
                  disabled={isRefreshing}
                  onPress={handleRefresh}
                />
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: !collapsed }}
                accessibilityLabel={collapsed ? 'View Full Spine' : 'Compact'}
                onPress={() => setCollapsed(!collapsed)}
                {...(Platform.OS === 'web'
                  ? ({ dataSet: { chartInteractive: 'true' } } as Record<string, unknown>)
                  : null)}
                style={({ pressed, hovered }: any) => [
                  styles.snapshotToggleBtn,
                  hovered && styles.snapshotToggleBtnHovered,
                  pressed && styles.snapshotToggleBtnPressed,
                ]}
              >
                <ThemedText variant="captionBold" color={theme.colors.text}>
                  {collapsed ? 'View Full Spine' : 'Compact'}
                </ThemedText>
                <RotatingChevron
                  rotated={!collapsed}
                  size={theme.sizes.iconSm - 2}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
            </View>
          </View>

          {/* ZONE 2 & 3: STATUTORY BADGES STRIP */}
          <View style={styles.badgesStrip}>{statutoryBadges}</View>
        </>
      )}

      {/* ========================================================================= */}
      {/* ZONE 4: HIGH-URGENCY RED ALERT BANNERS (ANAPHYLAXIS, FALL RISK, PREGNANCY) */}
      {/* ========================================================================= */}
      {redAlerts.length > 0 ? (
        <View style={styles.redAlertsContainer}>
          {redAlerts.map((alert, idx) => (
            <View key={idx} style={styles.redAlertBanner}>
              <Icon name={alert.icon} size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
              <View style={styles.alertTextCol}>
                <ThemedText variant="smallBold" style={styles.redAlertTitle}>
                  {alert.title}
                </ThemedText>
                {alert.subtitle ? (
                  <ThemedText variant="small" style={styles.redAlertSubtitle}>
                    {alert.subtitle}
                  </ThemedText>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {/* Smooth animated expand/collapse for clinical vitals, chronic problems, and ongoing meds */}
      <CollapsibleSection expanded={!collapsed} testID="clinical-snapshot-collapsible">
        <>
          {/* ========================================================================= */}
          {/* ZONE 5: LATEST TRIAGE VITALS & WHO PEDIATRIC Z-SCORES                     */}
          {/* ========================================================================= */}
          <View style={styles.vitalsSection}>
            <View style={styles.sectionHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
                <Icon name="heartPulse" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Latest Triage Vitals
                </ThemedText>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
                {latestVitals?.recordedAt ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {new Date(latestVitals.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {latestVitals.recordedByNurseName ? ` by ${latestVitals.recordedByNurseName}` : ''}
                  </ThemedText>
                ) : null}
                {onPressRecordVitals ? (
                  <Button
                    variant="secondary"
                    size="xs"
                    icon="heartPulse"
                    title={latestVitals ? 'Update Vitals' : 'Record Vitals'}
                    accessibilityLabel={latestVitals ? 'Update Vitals' : 'Record Vitals'}
                    onPress={onPressRecordVitals}
                  />
                ) : null}
              </View>
            </View>

            {latestVitals ? (
              <View style={styles.vitalsGrid}>
                {/* Blood Pressure */}
                <View
                  style={[
                    styles.vitalTile,
                    bpEval.isAbnormal && bpEval.level === 'emergency' && styles.vitalTile_emergency,
                    bpEval.isAbnormal && bpEval.level === 'urgent' && styles.vitalTile_urgent,
                    bpEval.isAbnormal && bpEval.level === 'warning' && styles.vitalTile_warning,
                  ]}
                >
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>BP (mmHg)</ThemedText>
                  <ThemedText
                    variant="bodyBold"
                    style={[
                      styles.vitalValue,
                      bpEval.isAbnormal && bpEval.level === 'emergency' && styles.vitalText_emergency,
                      bpEval.isAbnormal && bpEval.level === 'urgent' && styles.vitalText_urgent,
                      bpEval.isAbnormal && bpEval.level === 'warning' && styles.vitalText_warning,
                    ]}
                  >
                    {latestVitals.systolicBp && latestVitals.diastolicBp
                      ? `${latestVitals.systolicBp}/${latestVitals.diastolicBp}`
                      : '—'}
                  </ThemedText>
                  {bpEval.isAbnormal ? (
                    <ThemedText
                      variant="caption"
                      style={[
                        bpEval.level === 'emergency' && styles.vitalText_emergency,
                        bpEval.level === 'urgent' && styles.vitalText_urgent,
                        bpEval.level === 'warning' && styles.vitalText_warning,
                      ]}
                    >
                      {bpEval.label}
                    </ThemedText>
                  ) : null}
                </View>

                {/* Heart Rate */}
                <View
                  style={[
                    styles.vitalTile,
                    hrEval.isAbnormal && hrEval.level === 'emergency' && styles.vitalTile_emergency,
                    hrEval.isAbnormal && hrEval.level === 'urgent' && styles.vitalTile_urgent,
                    hrEval.isAbnormal && hrEval.level === 'warning' && styles.vitalTile_warning,
                  ]}
                >
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>HR (bpm)</ThemedText>
                  <ThemedText
                    variant="bodyBold"
                    style={[
                      styles.vitalValue,
                      hrEval.isAbnormal && hrEval.level === 'emergency' && styles.vitalText_emergency,
                      hrEval.isAbnormal && hrEval.level === 'urgent' && styles.vitalText_urgent,
                      hrEval.isAbnormal && hrEval.level === 'warning' && styles.vitalText_warning,
                    ]}
                  >
                    {hrValue !== undefined ? hrValue : '—'}
                  </ThemedText>
                  {hrEval.isAbnormal ? (
                    <ThemedText
                      variant="caption"
                      style={[
                        hrEval.level === 'emergency' && styles.vitalText_emergency,
                        hrEval.level === 'urgent' && styles.vitalText_urgent,
                        hrEval.level === 'warning' && styles.vitalText_warning,
                      ]}
                    >
                      {hrEval.label}
                    </ThemedText>
                  ) : null}
                </View>

                {/* Respiratory Rate */}
                <View
                  style={[
                    styles.vitalTile,
                    rrEval.isAbnormal && rrEval.level === 'emergency' && styles.vitalTile_emergency,
                    rrEval.isAbnormal && rrEval.level === 'urgent' && styles.vitalTile_urgent,
                    rrEval.isAbnormal && rrEval.level === 'warning' && styles.vitalTile_warning,
                  ]}
                >
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>RR (cpm)</ThemedText>
                  <ThemedText
                    variant="bodyBold"
                    style={[
                      styles.vitalValue,
                      rrEval.isAbnormal && rrEval.level === 'emergency' && styles.vitalText_emergency,
                      rrEval.isAbnormal && rrEval.level === 'urgent' && styles.vitalText_urgent,
                      rrEval.isAbnormal && rrEval.level === 'warning' && styles.vitalText_warning,
                    ]}
                  >
                    {rrValue !== undefined ? rrValue : '—'}
                  </ThemedText>
                  {rrEval.isAbnormal ? (
                    <ThemedText
                      variant="caption"
                      style={[
                        rrEval.level === 'emergency' && styles.vitalText_emergency,
                        rrEval.level === 'urgent' && styles.vitalText_urgent,
                        rrEval.level === 'warning' && styles.vitalText_warning,
                      ]}
                    >
                      {rrEval.label}
                    </ThemedText>
                  ) : null}
                </View>

                {/* Temperature */}
                <View
                  style={[
                    styles.vitalTile,
                    tempEval.isAbnormal && tempEval.level === 'emergency' && styles.vitalTile_emergency,
                    tempEval.isAbnormal && tempEval.level === 'urgent' && styles.vitalTile_urgent,
                    tempEval.isAbnormal && tempEval.level === 'warning' && styles.vitalTile_warning,
                  ]}
                >
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>Temp (°C)</ThemedText>
                  <ThemedText
                    variant="bodyBold"
                    style={[
                      styles.vitalValue,
                      tempEval.isAbnormal && tempEval.level === 'emergency' && styles.vitalText_emergency,
                      tempEval.isAbnormal && tempEval.level === 'urgent' && styles.vitalText_urgent,
                      tempEval.isAbnormal && tempEval.level === 'warning' && styles.vitalText_warning,
                    ]}
                  >
                    {tempValue !== undefined ? `${tempValue}°C` : '—'}
                  </ThemedText>
                  {tempEval.isAbnormal ? (
                    <ThemedText
                      variant="caption"
                      style={[
                        tempEval.level === 'emergency' && styles.vitalText_emergency,
                        tempEval.level === 'urgent' && styles.vitalText_urgent,
                        tempEval.level === 'warning' && styles.vitalText_warning,
                      ]}
                    >
                      {tempEval.label}
                    </ThemedText>
                  ) : null}
                </View>

                {/* Oxygen Saturation */}
                <View
                  style={[
                    styles.vitalTile,
                    spo2Eval.isAbnormal && spo2Eval.level === 'emergency' && styles.vitalTile_emergency,
                    spo2Eval.isAbnormal && spo2Eval.level === 'urgent' && styles.vitalTile_urgent,
                    spo2Eval.isAbnormal && spo2Eval.level === 'warning' && styles.vitalTile_warning,
                  ]}
                >
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>SpO2 (%)</ThemedText>
                  <ThemedText
                    variant="bodyBold"
                    style={[
                      styles.vitalValue,
                      spo2Eval.isAbnormal && spo2Eval.level === 'emergency' && styles.vitalText_emergency,
                      spo2Eval.isAbnormal && spo2Eval.level === 'urgent' && styles.vitalText_urgent,
                      spo2Eval.isAbnormal && spo2Eval.level === 'warning' && styles.vitalText_warning,
                    ]}
                  >
                    {spo2Value !== undefined ? `${spo2Value}%` : '—'}
                  </ThemedText>
                  {spo2Eval.isAbnormal ? (
                    <ThemedText
                      variant="caption"
                      style={[
                        spo2Eval.level === 'emergency' && styles.vitalText_emergency,
                        spo2Eval.level === 'urgent' && styles.vitalText_urgent,
                        spo2Eval.level === 'warning' && styles.vitalText_warning,
                      ]}
                    >
                      {spo2Eval.label}
                    </ThemedText>
                  ) : null}
                </View>

                {/* Anthropometrics / BMI */}
                <View style={styles.vitalTile}>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>BMI (kg/m²)</ThemedText>
                  <ThemedText variant="bodyBold" color={theme.colors.text}>
                    {bmiValue !== undefined ? `${bmiValue}` : '—'}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {weightValue ? `${weightValue} kg` : ''}
                    {weightValue && heightValue ? ` • ${heightValue} cm` : heightValue ? `${heightValue} cm` : ''}
                  </ThemedText>
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 2 }}>
                <ThemedText variant="caption" color={theme.colors.textMuted} style={{ fontStyle: 'italic' }}>
                  No triage vitals recorded for today.
                </ThemedText>
              </View>
            )}

            {/* WHO Pediatric Z-Scores Sub-Strip (Children < 19 yrs) */}
            {isPediatric && latestVitals && (hasZScores || isPost60Months) ? (
              <View style={styles.pediatricBox}>
                <View style={styles.pediatricTitleRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
                    <Icon name="baby" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
                    <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
                      {hasZScores
                        ? 'WHO Pediatric Anthropometrics & Z-Scores'
                        : 'WHO Pediatric Anthropometrics'}
                    </ThemedText>
                  </View>
                  {hasZScores && latestVitals.philHealthZScoreCategory ? (
                    <Badge
                      label={latestVitals.philHealthZScoreCategory}
                      variant={evaluateZScoreCategory(latestVitals.philHealthZScoreCategory)}
                      size="sm"
                    />
                  ) : isPost60Months ? (
                    <Badge
                      label="WHO Under-5 curves apply to ≤60 months"
                      variant="neutral"
                      size="sm"
                    />
                  ) : null}
                </View>

                {hasZScores ? (
                  <View style={styles.pediatricPillsRow}>
                    <View style={styles.pediatricPill}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>WAZ (Weight-for-Age):</ThemedText>
                      <ThemedText variant="captionBold" color={theme.colors.text}>
                        {latestVitals.zScoreWeightForAge != null ? `${latestVitals.zScoreWeightForAge} SD` : '—'}
                      </ThemedText>
                    </View>
                    <View style={styles.pediatricPill}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>HAZ (Height-for-Age):</ThemedText>
                      <ThemedText variant="captionBold" color={theme.colors.text}>
                        {latestVitals.zScoreLengthForAge != null ? `${latestVitals.zScoreLengthForAge} SD` : '—'}
                      </ThemedText>
                    </View>
                    <View style={styles.pediatricPill}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>WHZ (Weight-for-Height):</ThemedText>
                      <ThemedText variant="captionBold" color={theme.colors.text}>
                        {latestVitals.zScoreWeightForLength != null ? `${latestVitals.zScoreWeightForLength} SD` : '—'}
                      </ThemedText>
                    </View>
                    {latestVitals.headCircumferenceCm ? (
                      <View style={styles.pediatricPill}>
                        <ThemedText variant="caption" color={theme.colors.textSecondary}>Head Circ:</ThemedText>
                        <ThemedText variant="captionBold" color={theme.colors.text}>
                          {latestVitals.headCircumferenceCm} cm
                        </ThemedText>
                      </View>
                    ) : null}
                  </View>
                ) : latestVitals.headCircumferenceCm ? (
                  <View style={styles.pediatricPillsRow}>
                    <View style={styles.pediatricPill}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>Head Circ:</ThemedText>
                      <ThemedText variant="captionBold" color={theme.colors.text}>
                        {latestVitals.headCircumferenceCm} cm
                      </ThemedText>
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          {/* ========================================================================= */}
          {/* ZONE 6: ACTIVE CHRONIC PROBLEM PILLS & ONGOING ACTIVE MEDICATIONS         */}
          {/* ========================================================================= */}
          <View style={styles.chronicAndMedsRow}>
            {/* Active Problems */}
            <View style={styles.halfPane}>
              <ThemedText variant="smallBold" color={theme.colors.text} style={{ marginBottom: 4 }}>
                Active Chronic Problems
              </ThemedText>
              <View style={styles.pillsWrap}>
                {activeProblems.length > 0 ? (
                  activeProblems.map((prob) => (
                    <View key={prob.id} style={styles.problemPill}>
                      <ThemedText
                        variant="smallBold"
                        color={theme.colors.primaryDark}
                        numberOfLines={1}
                        style={styles.pillTruncateText}
                      >
                        {prob.problemTitle}
                      </ThemedText>
                    </View>
                  ))
                ) : (
                  <ThemedText variant="small" color={theme.colors.textMuted} style={{ fontStyle: 'italic' }}>
                    None recorded
                  </ThemedText>
                )}
              </View>
            </View>

            {/* Active Medications */}
            <View style={styles.halfPane}>
              <ThemedText variant="smallBold" color={theme.colors.text} style={{ marginBottom: 4 }}>
                Ongoing Active Medications
              </ThemedText>
              <View style={styles.pillsWrap}>
                {activeMeds.length > 0 ? (
                  activeMeds.map((med, idx) => (
                    <View key={idx} style={styles.medicationPill}>
                      <View style={styles.pillFixedToken}>
                        <Icon name="pill" size={12} color={theme.colors.routineText} />
                      </View>
                      <ThemedText
                        variant="small"
                        color={theme.colors.text}
                        numberOfLines={1}
                        style={styles.pillTruncateText}
                      >
                        {med}
                      </ThemedText>
                    </View>
                  ))
                ) : (
                  <ThemedText variant="small" color={theme.colors.textMuted} style={{ fontStyle: 'italic' }}>
                    No ongoing medications recorded
                  </ThemedText>
                )}
              </View>
            </View>
          </View>
        </>
      </CollapsibleSection>
    </View>
  );
}

const styles = StyleSheet.create({
  spineContainer: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    shadowColor: theme.colors.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  spineContainerEmbedded: {
    borderWidth: 0,
    borderRadius: 0,
    padding: 0,
    marginBottom: 0,
    shadowOpacity: 0,
    elevation: 0,
    backgroundColor: theme.colors.transparent,
  },
  embeddedTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  snapshotToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: theme.spacing.xs + 1,
    minHeight: theme.sizes.controlSm - 4,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : null),
  },
  snapshotToggleBtnHovered: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.borderDark,
  },
  snapshotToggleBtnPressed: {
    backgroundColor: theme.colors.surfaceHighlight,
  },
  embeddedBadgesWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    minWidth: 180,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  demographicsGroup: {
    flex: 1,
    minWidth: 200,
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  patientName: {
    color: theme.colors.text,
    fontWeight: '700',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  topActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  badgesStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  redAlertsContainer: {
    marginTop: theme.spacing.sm,
    gap: 6,
  },
  redAlertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  alertTextCol: {
    flex: 1,
  },
  redAlertTitle: {
    color: theme.colors.emergencyText,
    fontWeight: '700',
  },
  redAlertSubtitle: {
    color: theme.colors.emergencyText,
  },
  vitalsSection: {
    marginTop: theme.spacing.sm,
    paddingTop: theme.spacing.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginBottom: 6,
  },
  vitalsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  vitalTile: {
    flex: 1,
    minWidth: 85,
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.borderLight,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  vitalTile_warning: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  vitalTile_urgent: {
    backgroundColor: theme.colors.urgentBg,
    borderColor: theme.colors.urgentBorder,
  },
  vitalTile_emergency: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
  },
  vitalValue: {
    color: theme.colors.text,
  },
  vitalText_warning: {
    color: theme.colors.warningText,
    fontWeight: '700',
  },
  vitalText_urgent: {
    color: theme.colors.urgentText,
    fontWeight: '700',
  },
  vitalText_emergency: {
    color: theme.colors.emergencyText,
    fontWeight: '700',
  },
  pediatricBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.xs,
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    gap: 4,
  },
  pediatricTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pediatricPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  pediatricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.surface,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: theme.radii.xs,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
  },
  chronicAndMedsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    marginTop: theme.spacing.sm,
    paddingTop: theme.spacing.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
  },
  halfPane: {
    flex: 1,
    minWidth: 240,
    maxWidth: '100%',
  },
  pillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    maxWidth: '100%',
  },
  problemPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.xs,
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
  medicationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    backgroundColor: theme.colors.routineBg,
    borderColor: theme.colors.routineBorder,
    borderWidth: 1,
    borderRadius: theme.radii.xs,
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
  pillFixedToken: {
    flexShrink: 0,
  },
  pillTruncateText: {
    flexShrink: 1,
  },
});
