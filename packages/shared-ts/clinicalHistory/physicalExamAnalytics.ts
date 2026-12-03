export type PhilHealthPeSystemKey =
  | 'generalSurvey'
  | 'skin'
  | 'heent'
  | 'chest'
  | 'heart'
  | 'abdomen'
  | 'neuro'
  | 'rectal'
  | 'gu'
  | 'musculoskeletal';

export type ClinicPeSystemKey =
  | Exclude<PhilHealthPeSystemKey, 'generalSurvey'>
  | 'psychiatric'
  | 'lymphatic';

export interface PhilHealthPeOptionEntry {
  code: string;
  label: string;
  isNormal: boolean;
  isActive: boolean;
}

export interface DecodedPeCodeItem {
  code: string;
  label: string;
  isNormal: boolean;
  isActive: boolean;
  isKnown: boolean;
}

export interface DecodedPeSystemResult {
  system: PhilHealthPeSystemKey | string;
  rawCodes: string;
  codes: string[];
  items: DecodedPeCodeItem[];
  labels: string[];
  isNormal: boolean;
  hasRecordedCodes: boolean;
  summary: string;
}

export interface DecodedGeneralSurveyResult {
  code: string;
  label: string;
  isNormal: boolean;
}

// ---------------------------------------------------------------------------
// Statutory PhilHealth PE Lookup Tables (verified from lib_*.json & EhrStaticOptions)
// ---------------------------------------------------------------------------

export const PHILHEALTH_PE_NORMAL_CODES: Record<PhilHealthPeSystemKey, ReadonlyArray<string>> = {
  generalSurvey: ['1'],
  skin: ['1'],
  heent: ['11'],
  chest: ['6'],
  heart: ['5'],
  abdomen: ['7'],
  neuro: ['6', '3'],
  rectal: ['1', '0'],
  gu: ['1'],
  musculoskeletal: ['1'],
};

export const PHILHEALTH_PE_SYSTEM_LABELS: Record<ClinicPeSystemKey | 'generalSurvey', string> = {
  generalSurvey: 'General Survey',
  skin: 'Skin & Extremities',
  heent: 'HEENT',
  chest: 'Chest & Lungs',
  heart: 'Heart & CVS',
  abdomen: 'Abdomen',
  neuro: 'Neurological',
  gu: 'Genitourinary',
  rectal: 'Digital Rectal Exam',
  musculoskeletal: 'Musculoskeletal',
  psychiatric: 'Psychiatric',
  lymphatic: 'Lymphatic',
};

export const STATUTORY_ORGAN_SYSTEM_ORDER: ReadonlyArray<ClinicPeSystemKey> = [
  'skin',
  'heent',
  'chest',
  'heart',
  'abdomen',
  'neuro',
  'gu',
  'rectal',
];

export const EXTENDED_ORGAN_SYSTEM_ORDER: ReadonlyArray<ClinicPeSystemKey> = [
  ...STATUTORY_ORGAN_SYSTEM_ORDER,
  'musculoskeletal',
  'psychiatric',
  'lymphatic',
];

export const PHILHEALTH_PE_CATALOG: Record<
  PhilHealthPeSystemKey,
  Readonly<Record<string, PhilHealthPeOptionEntry>>
> = {
  generalSurvey: {
    '1': {
      code: '1',
      label: 'Conscious, coherent, oriented, not in acute distress',
      isNormal: true,
      isActive: true,
    },
    '2': {
      code: '2',
      label: 'Altered sensorium / In acute distress',
      isNormal: false,
      isActive: true,
    },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  skin: {
    '1': { code: '1', label: 'Essentially normal', isNormal: true, isActive: true },
    '2': { code: '2', label: 'Clubbing', isNormal: false, isActive: true },
    '3': { code: '3', label: 'Cold clammy', isNormal: false, isActive: true },
    '4': { code: '4', label: 'Cyanosis/mottled skin', isNormal: false, isActive: true },
    '5': { code: '5', label: 'Edema/swelling', isNormal: false, isActive: true },
    '6': { code: '6', label: 'Decreased mobility', isNormal: false, isActive: true },
    '7': { code: '7', label: 'Pale nailbeds', isNormal: false, isActive: true },
    '8': { code: '8', label: 'Poor skin turgor', isNormal: false, isActive: true },
    '9': { code: '9', label: 'Rashes/Petechiae', isNormal: false, isActive: true },
    '10': { code: '10', label: 'Weak pulses', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  heent: {
    // Legacy inactive v1.0 codes
    '1': { code: '1', label: 'Anicteric sclerae', isNormal: true, isActive: false },
    '2': { code: '2', label: 'Intact tympanic membrane', isNormal: true, isActive: false },
    '3': { code: '3', label: 'Pupils briskly reactive to light', isNormal: true, isActive: false },
    '4': { code: '4', label: 'Tonsillopharyngeal congestion', isNormal: false, isActive: false },
    '5': { code: '5', label: 'Hypertrophic tonsils', isNormal: false, isActive: false },
    '6': { code: '6', label: 'Alar flaring', isNormal: false, isActive: false },
    '7': { code: '7', label: 'Nasal discharge', isNormal: false, isActive: false },
    '8': { code: '8', label: 'Aural discharge', isNormal: false, isActive: false },
    '9': { code: '9', label: 'Palpable mass', isNormal: false, isActive: false },
    '10': { code: '10', label: 'Exudates', isNormal: false, isActive: false },
    // Active v1.1 codes (normal = '11')
    '11': { code: '11', label: 'Essentially Normal', isNormal: true, isActive: true },
    '12': { code: '12', label: 'Abnormal pupillary reaction', isNormal: false, isActive: true },
    '13': { code: '13', label: 'Cervical lymphadenopathy', isNormal: false, isActive: true },
    '14': { code: '14', label: 'Dry mucous membrane', isNormal: false, isActive: true },
    '15': { code: '15', label: 'Icteric sclerae', isNormal: false, isActive: true },
    '16': { code: '16', label: 'Pale conjunctivae', isNormal: false, isActive: true },
    '17': { code: '17', label: 'Sunken eyeballs', isNormal: false, isActive: true },
    '18': { code: '18', label: 'Sunken fontanelle', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  chest: {
    // Legacy inactive v1.0 codes
    '1': { code: '1', label: 'Symmetrical chest expansion', isNormal: true, isActive: false },
    '2': { code: '2', label: 'Clear breath sounds', isNormal: true, isActive: false },
    '9': { code: '9', label: 'Enlarged axillary lymph nodes', isNormal: false, isActive: false },
    // Active v1.1 codes (normal = '6')
    '3': { code: '3', label: 'Retractions', isNormal: false, isActive: true },
    '4': { code: '4', label: 'Crackles/rales', isNormal: false, isActive: true },
    '5': { code: '5', label: 'Wheezes', isNormal: false, isActive: true },
    '6': { code: '6', label: 'Essentially normal', isNormal: true, isActive: true },
    '7': { code: '7', label: 'Asymmetrical chest expansion', isNormal: false, isActive: true },
    '8': { code: '8', label: 'Decreased breath sounds', isNormal: false, isActive: true },
    '10': { code: '10', label: 'Lumps over breast(s)', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  heart: {
    // Legacy inactive v1.0 codes
    '1': { code: '1', label: 'Adynamic precordium', isNormal: true, isActive: false },
    '2': { code: '2', label: 'Normal rate regular rhythm', isNormal: true, isActive: false },
    // Active v1.1 codes (normal = '5')
    '3': { code: '3', label: 'Heaves/thrills', isNormal: false, isActive: true },
    '4': { code: '4', label: 'Murmurs', isNormal: false, isActive: true },
    '5': { code: '5', label: 'Essentially normal', isNormal: true, isActive: true },
    '6': { code: '6', label: 'Displaced apex beat', isNormal: false, isActive: true },
    '7': { code: '7', label: 'Irregular rhythm', isNormal: false, isActive: true },
    '8': { code: '8', label: 'Muffled heart sounds', isNormal: false, isActive: true },
    '9': { code: '9', label: 'Pericardial bulge', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  abdomen: {
    // Legacy inactive v1.0 codes
    '1': { code: '1', label: 'Flat', isNormal: true, isActive: false },
    '2': { code: '2', label: 'Flabby', isNormal: true, isActive: false },
    '3': { code: '3', label: 'Globular', isNormal: true, isActive: false },
    '4': { code: '4', label: 'Muscle guarding', isNormal: false, isActive: false },
    '5': { code: '5', label: 'Tenderness', isNormal: false, isActive: false },
    '6': { code: '6', label: 'Palpable mass', isNormal: false, isActive: false },
    // Active v1.1 codes (normal = '7')
    '7': { code: '7', label: 'Essentially normal', isNormal: true, isActive: true },
    '8': { code: '8', label: 'Abdominal rigidity', isNormal: false, isActive: true },
    '9': { code: '9', label: 'Abdominal tenderness', isNormal: false, isActive: true },
    '10': { code: '10', label: 'Hyperactive bowel sounds', isNormal: false, isActive: true },
    '11': { code: '11', label: 'Palpable mass(es)', isNormal: false, isActive: true },
    '12': { code: '12', label: 'Tympanitic/dull abdomen', isNormal: false, isActive: true },
    '13': { code: '13', label: 'Uterine contraction', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  neuro: {
    '1': { code: '1', label: 'Developmental delay', isNormal: false, isActive: true },
    '2': { code: '2', label: 'Seizures', isNormal: false, isActive: true },
    '3': { code: '3', label: 'Normal', isNormal: true, isActive: true },
    '4': { code: '4', label: 'Motor Deficit', isNormal: false, isActive: true },
    '5': { code: '5', label: 'Sensory Deficit', isNormal: false, isActive: true },
    '6': { code: '6', label: 'Essentially normal', isNormal: true, isActive: true },
    '7': { code: '7', label: 'Abnormal gait', isNormal: false, isActive: true },
    '8': { code: '8', label: 'Abnormal position sense', isNormal: false, isActive: true },
    '9': { code: '9', label: 'Abnormal sensation', isNormal: false, isActive: true },
    '10': { code: '10', label: 'Abnormal reflex(es)', isNormal: false, isActive: true },
    '11': { code: '11', label: 'Poor/altered memory', isNormal: false, isActive: true },
    '12': { code: '12', label: 'Poor muscle tone/strength', isNormal: false, isActive: true },
    '13': { code: '13', label: 'Poor coordination', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  rectal: {
    '0': { code: '0', label: 'Not Applicable', isNormal: true, isActive: true },
    '1': { code: '1', label: 'Essentially normal', isNormal: true, isActive: true },
    '2': { code: '2', label: 'Enlarged prostate', isNormal: false, isActive: true },
    '3': { code: '3', label: 'Mass', isNormal: false, isActive: true },
    '4': { code: '4', label: 'Hemorrhoids', isNormal: false, isActive: true },
    '5': { code: '5', label: 'Pus', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  gu: {
    '1': { code: '1', label: 'Essentially normal', isNormal: true, isActive: true },
    '2': { code: '2', label: 'Blood stained in exam finger', isNormal: false, isActive: true },
    '3': { code: '3', label: 'Cervical dilatation', isNormal: false, isActive: true },
    '4': { code: '4', label: 'Presence of abnormal discharge', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
  musculoskeletal: {
    '1': {
      code: '1',
      label: 'Essentially normal (Full ROM, no deformities)',
      isNormal: true,
      isActive: true,
    },
    '2': { code: '2', label: 'Joint swelling / tenderness', isNormal: false, isActive: true },
    '3': { code: '3', label: 'Limited range of motion', isNormal: false, isActive: true },
    '4': { code: '4', label: 'Deformity / fracture', isNormal: false, isActive: true },
    '99': { code: '99', label: 'Others', isNormal: false, isActive: true },
  },
};

export function normalizePeSystemKey(system: string): ClinicPeSystemKey | 'generalSurvey' {
  const norm = system.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (norm === 'generalsurvey' || norm === 'gensurveyid' || norm === 'gensurvey') {
    return 'generalSurvey';
  }
  if (norm === 'skin' || norm === 'skinid' || norm === 'skinextremities') return 'skin';
  if (norm === 'heent' || norm === 'heentid') return 'heent';
  if (
    norm === 'chest' ||
    norm === 'chestid' ||
    norm === 'chestlungs' ||
    norm === 'clinicalbreastexam' ||
    norm === 'breast' ||
    norm === 'breastexam'
  ) {
    return 'chest';
  }
  if (norm === 'heart' || norm === 'heartid' || norm === 'heartcvs') return 'heart';
  if (norm === 'abdomen' || norm === 'abdomenid') return 'abdomen';
  if (norm === 'neuro' || norm === 'neuroid' || norm === 'neurological') return 'neuro';
  if (norm === 'rectal' || norm === 'rectalid' || norm === 'digitalrectal') return 'rectal';
  if (norm === 'gu' || norm === 'guid' || norm === 'genitourinary') return 'gu';
  if (norm === 'musculoskeletal' || norm === 'musculoskeletalid' || norm === 'msk') {
    return 'musculoskeletal';
  }
  if (norm === 'psychiatric' || norm === 'psych') return 'psychiatric';
  if (norm === 'lymphatic' || norm === 'lymph') return 'lymphatic';
  return 'skin';
}

const GENERAL_SURVEY_ENUM_ABNORMAL_LABELS: Readonly<Record<string, string>> = {
  lethargic: 'Lethargic',
  cachectic: 'Cachectic',
  toxiclooking: 'Toxic-looking',
  unconscious: 'Unconscious',
};

export function decodeGeneralSurveyCode(code?: string | null): DecodedGeneralSurveyResult {
  const trimmed = (code ?? '').trim();
  if (!trimmed) {
    return {
      code: '1',
      label: PHILHEALTH_PE_CATALOG.generalSurvey['1'].label,
      isNormal: true,
    };
  }
  // Handle string status values like "Normal" and enum ordinal '0' (GeneralSurveyStatus.Normal)
  if (/^normal$/i.test(trimmed) || trimmed === '0') {
    return {
      code: '1',
      label: PHILHEALTH_PE_CATALOG.generalSurvey['1'].label,
      isNormal: true,
    };
  }
  if (/^other$/i.test(trimmed)) {
    return {
      code: '99',
      label: PHILHEALTH_PE_CATALOG.generalSurvey['99'].label,
      isNormal: false,
    };
  }
  const enumAlpha = trimmed.toLowerCase().replace(/[^a-z]/g, '');
  if (enumAlpha && Object.hasOwn(GENERAL_SURVEY_ENUM_ABNORMAL_LABELS, enumAlpha)) {
    return {
      code: '2',
      label: GENERAL_SURVEY_ENUM_ABNORMAL_LABELS[enumAlpha],
      isNormal: false,
    };
  }
  if (/^abnormal$/i.test(trimmed) || /distress|altered/i.test(trimmed)) {
    return {
      code: '2',
      label: PHILHEALTH_PE_CATALOG.generalSurvey['2'].label,
      isNormal: false,
    };
  }

  const entry = Object.hasOwn(PHILHEALTH_PE_CATALOG.generalSurvey, trimmed)
    ? PHILHEALTH_PE_CATALOG.generalSurvey[trimmed]
    : undefined;
  if (entry) {
    return {
      code: entry.code,
      label: entry.label,
      isNormal: entry.isNormal,
    };
  }

  return {
    code: trimmed,
    label: `Survey Code ${trimmed}`,
    isNormal: false,
  };
}

export function decodePhilHealthPeCodes(
  system: PhilHealthPeSystemKey | string,
  rawCodes?: string | null
): DecodedPeSystemResult {
  const canonical = normalizePeSystemKey(system);
  const raw = (rawCodes ?? '').trim();
  if (!raw) {
    return {
      system: canonical,
      rawCodes: '',
      codes: [],
      items: [],
      labels: [],
      isNormal: true,
      hasRecordedCodes: false,
      summary: 'Not recorded',
    };
  }

  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const uniqueCodes: string[] = [];
  for (const t of tokens) {
    if (!uniqueCodes.includes(t)) uniqueCodes.push(t);
  }

  const catalog = Object.hasOwn(PHILHEALTH_PE_CATALOG, canonical)
    ? PHILHEALTH_PE_CATALOG[canonical as PhilHealthPeSystemKey]
    : undefined;
  const normalSet = Object.hasOwn(PHILHEALTH_PE_NORMAL_CODES, canonical)
    ? PHILHEALTH_PE_NORMAL_CODES[canonical as PhilHealthPeSystemKey]
    : [];

  const items: DecodedPeCodeItem[] = uniqueCodes.map((code) => {
    const entry = catalog && Object.hasOwn(catalog, code) ? catalog[code] : undefined;
    if (entry) {
      return {
        code,
        label: entry.label,
        isNormal: entry.isNormal || normalSet.includes(code),
        isActive: entry.isActive,
        isKnown: true,
      };
    }
    return {
      code,
      label: `Finding Code ${code}`,
      isNormal: normalSet.includes(code),
      isActive: true,
      isKnown: false,
    };
  });

  const isNormal = items.every((item) => item.isNormal);
  const labels = items.map((item) => item.label);

  return {
    system: canonical,
    rawCodes: raw,
    codes: uniqueCodes,
    items,
    labels,
    isNormal,
    hasRecordedCodes: items.length > 0,
    summary: labels.join(', '),
  };
}

// ---------------------------------------------------------------------------
// Structural Input Shapes (Clinic API DTOs & Patient App Drizzle Rows)
// ---------------------------------------------------------------------------

export interface ClinicPeFindingInput {
  id?: string | null;
  system: string;
  isNormal: boolean;
  findingTitle: string;
  optionCode?: string | null;
  philHealthFindingCode?: string | null;
  bodySite?: string | null;
  laterality?: string | null;
  remarks?: string | null;
}

export interface ClinicPhysicalExamInput {
  id?: string | null;
  examDate?: string | null;
  consultationEncounterId?: string | null;
  examinedByStaffId?: string | null;
  examinedByStaffName?: string | null;
  generalSurveyStatus?: string | null;
  generalSurveyId?: string | null;
  generalSurveyRemarks?: string | null;
  musculoskeletalRemarks?: string | null;
  psychiatricRemarks?: string | null;
  lymphaticRemarks?: string | null;
  heentRemarks?: string | null;
  chestRemarks?: string | null;
  heartRemarks?: string | null;
  abdomenRemarks?: string | null;
  genitourinaryRemarks?: string | null;
  digitalRectalRemarks?: string | null;
  skinExtremitiesRemarks?: string | null;
  neurologicalRemarks?: string | null;
  findings?: ReadonlyArray<ClinicPeFindingInput> | null;
}

export interface ClinicConsultationPeInput {
  id: string;
  encounterDate: string;
  doctorName?: string | null;
  generalSurveyId?: string | null;
  generalSurveyRemarks?: string | null;
  physicalExams?: ReadonlyArray<ClinicPhysicalExamInput> | null;
}

export interface ClinicPhysicalExamProfileInput {
  id: string;
  genSurveyId: string;
  genSurveyRemarks?: string | null;
  skinId: string;
  skinRemarks?: string | null;
  heentId: string;
  heentRemarks?: string | null;
  chestId: string;
  chestRemarks?: string | null;
  heartId: string;
  heartRemarks?: string | null;
  abdomenId: string;
  abdomenRemarks?: string | null;
  neuroId: string;
  neuroRemarks?: string | null;
  rectalId: string;
  rectalRemarks?: string | null;
  guId: string;
  guRemarks?: string | null;
  createdAt: string;
  updatedAt?: string | null;
}

export interface PatientPhysicalExamRowInput {
  id: string;
  patientId?: string;
  clinicId?: string | null;
  examDate: string;
  genSurveyId?: string | null;
  genSurveyRem?: string | null;
  skinRem?: string | null;
  heentRem?: string | null;
  chestRem?: string | null;
  heartRem?: string | null;
  abdomenRem?: string | null;
  neuroRem?: string | null;
  rectalRem?: string | null;
  guRem?: string | null;
  skinId?: string | null;
  heentId?: string | null;
  chestId?: string | null;
  heartId?: string | null;
  abdomenId?: string | null;
  neuroId?: string | null;
  guId?: string | null;
  rectalId?: string | null;
}

// ---------------------------------------------------------------------------
// Normalized PE Models & Clinic/Patient Helpers
// ---------------------------------------------------------------------------

export interface NormalizedPeFindingItem {
  title: string;
  code?: string | null;
  isNormal: boolean;
  bodySite?: string | null;
  laterality?: string | null;
  remarks?: string | null;
}

export interface NormalizedPeSystemState {
  system: ClinicPeSystemKey;
  label: string;
  isNormal: boolean;
  isRecorded: boolean;
  summary: string;
  codes: string[];
  remarks?: string | null;
  items: NormalizedPeFindingItem[];
}

export interface NormalizedPhysicalExam {
  id: string;
  examDate: string;
  timestampMs: number;
  consultationEncounterId?: string | null;
  examinerName?: string | null;
  source: 'clinic_exam' | 'consultation_exam' | 'profile_snapshot';
  generalSurvey: DecodedGeneralSurveyResult;
  generalSurveyRemarks?: string | null;
  systems: Partial<Record<ClinicPeSystemKey, NormalizedPeSystemState>>;
  abnormalCount: number;
  recordedSystemsCount: number;
}

export interface NormalizedPatientPeSystem {
  system: ClinicPeSystemKey;
  label: string;
  isNormal: boolean;
  decodedLabels: string[];
  remarks?: string | null;
  summary: string;
}

export interface NormalizedPatientPhysicalExam {
  id: string;
  examDate: string;
  timestampMs: number;
  clinicName: string | null;
  generalSurvey: DecodedGeneralSurveyResult;
  generalSurveyRemarks?: string | null;
  systems: NormalizedPatientPeSystem[];
  abnormalCount: number;
  isAllNormal: boolean;
}

function toTimestampMs(dateStr?: string | null): number {
  if (!dateStr) return 0;
  const ms = Date.parse(dateStr);
  return Number.isFinite(ms) ? ms : 0;
}

function getSystemRemarksFromDto(
  exam: ClinicPhysicalExamInput,
  sys: ClinicPeSystemKey
): string | null {
  switch (sys) {
    case 'skin':
      return exam.skinExtremitiesRemarks ?? null;
    case 'heent':
      return exam.heentRemarks ?? null;
    case 'chest':
      return exam.chestRemarks ?? null;
    case 'heart':
      return exam.heartRemarks ?? null;
    case 'abdomen':
      return exam.abdomenRemarks ?? null;
    case 'neuro':
      return exam.neurologicalRemarks ?? null;
    case 'gu':
      return exam.genitourinaryRemarks ?? null;
    case 'rectal':
      return exam.digitalRectalRemarks ?? null;
    case 'musculoskeletal':
      return exam.musculoskeletalRemarks ?? null;
    case 'psychiatric':
      return exam.psychiatricRemarks ?? null;
    case 'lymphatic':
      return exam.lymphaticRemarks ?? null;
  }
}

function buildNormalizedFromClinicDto(
  exam: ClinicPhysicalExamInput,
  fallback: {
    examDate: string;
    consultationEncounterId?: string | null;
    examinerName?: string | null;
    generalSurveyId?: string | null;
    generalSurveyRemarks?: string | null;
    source: NormalizedPhysicalExam['source'];
    fallbackId: string;
  }
): NormalizedPhysicalExam {
  const examDate = exam.examDate || fallback.examDate;
  const surveyRaw =
    exam.generalSurveyId || exam.generalSurveyStatus || fallback.generalSurveyId || '1';
  const generalSurvey = decodeGeneralSurveyCode(surveyRaw);
  const generalSurveyRemarks =
    exam.generalSurveyRemarks ?? fallback.generalSurveyRemarks ?? null;

  const grouped = new Map<ClinicPeSystemKey, ClinicPeFindingInput[]>();
  for (const f of exam.findings ?? []) {
    const key = normalizePeSystemKey(f.system);
    if (key === 'generalSurvey') continue;
    const list = grouped.get(key) ?? [];
    list.push(f);
    grouped.set(key, list);
  }

  const systems: Partial<Record<ClinicPeSystemKey, NormalizedPeSystemState>> = {};
  let abnormalCount = generalSurvey.isNormal ? 0 : 1;
  let recordedSystemsCount = 0;

  for (const sys of EXTENDED_ORGAN_SYSTEM_ORDER) {
    const findings = grouped.get(sys) ?? [];
    const sysRemarks = getSystemRemarksFromDto(exam, sys);
    if (findings.length === 0 && !sysRemarks) continue;

    recordedSystemsCount++;
    const codes: string[] = [];
    const items: NormalizedPeFindingItem[] = [];
    const summaryParts: string[] = [];

    for (const f of findings) {
      const code = f.philHealthFindingCode ?? f.optionCode ?? null;
      if (code && !codes.includes(code)) codes.push(code);

      let title = f.findingTitle?.trim() || '';
      let isNormal = f.isNormal;
      if (!title && code) {
        const decoded = decodePhilHealthPeCodes(sys, code);
        title = decoded.summary;
        isNormal = decoded.isNormal;
      }

      const detailBits = [f.bodySite, f.laterality].filter(Boolean).join(' · ');
      const displayTitle = detailBits ? `${title} (${detailBits})` : title;
      if (displayTitle) summaryParts.push(displayTitle);

      items.push({
        title: title || 'Recorded finding',
        code,
        isNormal,
        bodySite: f.bodySite ?? null,
        laterality: f.laterality ?? null,
        remarks: f.remarks ?? null,
      });
    }

    const isNormal = items.length > 0 ? items.every((i) => i.isNormal) : true;
    if (!isNormal) abnormalCount++;

    systems[sys] = {
      system: sys,
      label: PHILHEALTH_PE_SYSTEM_LABELS[sys],
      isNormal,
      isRecorded: true,
      summary:
        summaryParts.join('; ') ||
        sysRemarks ||
        (isNormal ? 'Essentially normal' : 'Abnormal finding'),
      codes,
      remarks: sysRemarks,
      items,
    };
  }

  return {
    id: exam.id || fallback.fallbackId,
    examDate,
    timestampMs: toTimestampMs(examDate),
    consultationEncounterId:
      exam.consultationEncounterId ?? fallback.consultationEncounterId ?? null,
    examinerName: exam.examinedByStaffName ?? fallback.examinerName ?? null,
    source: fallback.source,
    generalSurvey,
    generalSurveyRemarks,
    systems,
    abnormalCount,
    recordedSystemsCount,
  };
}

export function normalizeClinicPhysicalExams(
  physicalExams?: ReadonlyArray<ClinicPhysicalExamInput> | null,
  consultations?: ReadonlyArray<ClinicConsultationPeInput> | null,
  profile?: ClinicPhysicalExamProfileInput | null
): NormalizedPhysicalExam[] {
  const byKey = new Map<string, NormalizedPhysicalExam>();

  const makeDedupKey = (exam: NormalizedPhysicalExam): string => {
    if (exam.consultationEncounterId) {
      return `consult:${exam.consultationEncounterId}`;
    }
    return `id:${exam.id}`;
  };

  for (let idx = 0; idx < (physicalExams ?? []).length; idx++) {
    const pe = physicalExams![idx];
    if (!pe) continue;
    const norm = buildNormalizedFromClinicDto(pe, {
      examDate: pe.examDate || '',
      consultationEncounterId: pe.consultationEncounterId ?? null,
      examinerName: pe.examinedByStaffName ?? null,
      source: 'clinic_exam',
      fallbackId: `pe_${idx}`,
    });
    const key = makeDedupKey(norm);
    byKey.set(key, norm);
  }

  for (const c of consultations ?? []) {
    if (!c) continue;
    for (let idx = 0; idx < (c.physicalExams ?? []).length; idx++) {
      const cPe = c.physicalExams![idx];
      if (!cPe) continue;
      const norm = buildNormalizedFromClinicDto(cPe, {
        examDate: c.encounterDate,
        consultationEncounterId: c.id,
        examinerName: c.doctorName ?? null,
        generalSurveyId: c.generalSurveyId ?? null,
        generalSurveyRemarks: c.generalSurveyRemarks ?? null,
        source: 'consultation_exam',
        fallbackId: `cpe_${c.id}_${idx}`,
      });
      const consultKey = `consult:${c.id}`;
      const idKey = `id:${norm.id}`;
      const existing = byKey.get(consultKey) ?? byKey.get(idKey);
      if (existing) {
        // Keep richer primary chart PhysicalExamDto, enriching examiner/survey if missing
        if (!existing.examinerName && norm.examinerName) {
          existing.examinerName = norm.examinerName;
        }
        if (!existing.generalSurveyRemarks && norm.generalSurveyRemarks) {
          existing.generalSurveyRemarks = norm.generalSurveyRemarks;
        }
        continue;
      }
      byKey.set(consultKey, norm);
    }
  }

  if (byKey.size === 0 && profile) {
    const profilePairs: Array<{
      sys: ClinicPeSystemKey;
      code: string;
      remarks?: string | null;
    }> = [
      { sys: 'skin', code: profile.skinId, remarks: profile.skinRemarks },
      { sys: 'heent', code: profile.heentId, remarks: profile.heentRemarks },
      { sys: 'chest', code: profile.chestId, remarks: profile.chestRemarks },
      { sys: 'heart', code: profile.heartId, remarks: profile.heartRemarks },
      { sys: 'abdomen', code: profile.abdomenId, remarks: profile.abdomenRemarks },
      { sys: 'neuro', code: profile.neuroId, remarks: profile.neuroRemarks },
      { sys: 'gu', code: profile.guId, remarks: profile.guRemarks },
      { sys: 'rectal', code: profile.rectalId, remarks: profile.rectalRemarks },
    ];

    const generalSurvey = decodeGeneralSurveyCode(profile.genSurveyId);
    const systems: Partial<Record<ClinicPeSystemKey, NormalizedPeSystemState>> = {};
    let abnormalCount = generalSurvey.isNormal ? 0 : 1;

    for (const pair of profilePairs) {
      const decoded = decodePhilHealthPeCodes(pair.sys, pair.code);
      if (!decoded.isNormal) abnormalCount++;
      systems[pair.sys] = {
        system: pair.sys,
        label: PHILHEALTH_PE_SYSTEM_LABELS[pair.sys],
        isNormal: decoded.isNormal,
        isRecorded: decoded.hasRecordedCodes || Boolean(pair.remarks),
        summary: decoded.summary || pair.remarks || 'Not recorded',
        codes: decoded.codes,
        remarks: pair.remarks ?? null,
        items: decoded.items.map((item) => ({
          title: item.label,
          code: item.code,
          isNormal: item.isNormal,
          remarks: pair.remarks ?? null,
        })),
      };
    }

    const dateStr = profile.updatedAt || profile.createdAt;
    byKey.set(`profile:${profile.id}`, {
      id: profile.id,
      examDate: dateStr,
      timestampMs: toTimestampMs(dateStr),
      source: 'profile_snapshot',
      generalSurvey,
      generalSurveyRemarks: profile.genSurveyRemarks ?? null,
      systems,
      abnormalCount,
      recordedSystemsCount: 8,
    });
  }

  return Array.from(byKey.values()).sort((a, b) => b.timestampMs - a.timestampMs);
}

export function normalizePatientPhysicalExams(
  rows?: ReadonlyArray<PatientPhysicalExamRowInput> | null,
  resolveClinicName?: (clinicId?: string | null) => string | undefined | null
): NormalizedPatientPhysicalExam[] {
  const normalized: NormalizedPatientPhysicalExam[] = [];

  for (const row of rows ?? []) {
    if (!row) continue;
    const generalSurvey = decodeGeneralSurveyCode(row.genSurveyId);
    const systemConfigs: Array<{
      sys: ClinicPeSystemKey;
      rawCodes?: string | null;
      remarks?: string | null;
    }> = [
      { sys: 'skin', rawCodes: row.skinId, remarks: row.skinRem },
      { sys: 'heent', rawCodes: row.heentId, remarks: row.heentRem },
      { sys: 'chest', rawCodes: row.chestId, remarks: row.chestRem },
      { sys: 'heart', rawCodes: row.heartId, remarks: row.heartRem },
      { sys: 'abdomen', rawCodes: row.abdomenId, remarks: row.abdomenRem },
      { sys: 'neuro', rawCodes: row.neuroId, remarks: row.neuroRem },
      { sys: 'gu', rawCodes: row.guId, remarks: row.guRem },
      { sys: 'rectal', rawCodes: row.rectalId, remarks: row.rectalRem },
    ];

    const systems: NormalizedPatientPeSystem[] = [];
    let abnormalCount = generalSurvey.isNormal ? 0 : 1;

    for (const cfg of systemConfigs) {
      const decoded = decodePhilHealthPeCodes(cfg.sys, cfg.rawCodes);
      if (!decoded.hasRecordedCodes && !cfg.remarks) continue;
      if (!decoded.isNormal) abnormalCount++;
      systems.push({
        system: cfg.sys,
        label: PHILHEALTH_PE_SYSTEM_LABELS[cfg.sys],
        isNormal: decoded.isNormal,
        decodedLabels: decoded.labels,
        remarks: cfg.remarks ?? null,
        summary: decoded.summary || cfg.remarks || 'Essentially normal',
      });
    }

    normalized.push({
      id: row.id,
      examDate: row.examDate,
      timestampMs: toTimestampMs(row.examDate),
      clinicName:
        row.clinicId && resolveClinicName
          ? (resolveClinicName(row.clinicId) ?? null)
          : null,
      generalSurvey,
      generalSurveyRemarks: row.genSurveyRem ?? null,
      systems,
      abnormalCount,
      isAllNormal: abnormalCount === 0,
    });
  }

  return normalized.sort((a, b) => b.timestampMs - a.timestampMs);
}

// ---------------------------------------------------------------------------
// Clinic-Only Organ Matrix, Exam Diff & Insights
// ---------------------------------------------------------------------------

export type OrganCellChangeMarker = 'New' | 'Resolved' | 'Persistent' | 'Normal';

export interface OrganMatrixCell {
  examId: string;
  examDate: string;
  status: 'Normal' | 'Abnormal' | 'NotRecorded';
  summary: string;
  changeMarker?: OrganCellChangeMarker;
}

export interface OrganMatrixRow {
  system: ClinicPeSystemKey;
  label: string;
  hasAnyAbnormal: boolean;
  cells: OrganMatrixCell[];
}

export interface OrganSystemMatrix {
  examColumns: Array<{
    examId: string;
    examDate: string;
    examinerName?: string | null;
    abnormalCount: number;
  }>;
  rows: OrganMatrixRow[];
}

export function buildOrganSystemMatrix(
  exams: ReadonlyArray<NormalizedPhysicalExam>
): OrganSystemMatrix {
  // Order columns newest-first (matches input or explicit sort)
  const ordered = [...exams].sort((a, b) => b.timestampMs - a.timestampMs);

  const activeSystems = EXTENDED_ORGAN_SYSTEM_ORDER.filter(
    (sys) =>
      STATUTORY_ORGAN_SYSTEM_ORDER.includes(sys) ||
      ordered.some((e) => Boolean(e.systems[sys]?.isRecorded))
  );

  const examColumns = ordered.map((e) => ({
    examId: e.id,
    examDate: e.examDate,
    examinerName: e.examinerName ?? null,
    abnormalCount: e.abnormalCount,
  }));

  const rows: OrganMatrixRow[] = activeSystems.map((sys) => {
    let hasAnyAbnormal = false;
    const cells: OrganMatrixCell[] = ordered.map((exam, idx) => {
      const state = exam.systems[sys];
      if (!state || !state.isRecorded) {
        return {
          examId: exam.id,
          examDate: exam.examDate,
          status: 'NotRecorded',
          summary: '—',
        };
      }

      if (!state.isNormal) hasAnyAbnormal = true;

      // Compare against immediate prior exam (idx + 1 since sorted newest-first)
      const prevExam = idx + 1 < ordered.length ? ordered[idx + 1] : undefined;
      const prevState = prevExam?.systems[sys];

      let changeMarker: OrganCellChangeMarker = state.isNormal ? 'Normal' : 'New';
      if (state.isNormal) {
        if (prevState && prevState.isRecorded && !prevState.isNormal) {
          changeMarker = 'Resolved';
        } else {
          changeMarker = 'Normal';
        }
      } else {
        if (prevState && prevState.isRecorded && !prevState.isNormal) {
          changeMarker = 'Persistent';
        } else {
          changeMarker = 'New';
        }
      }

      return {
        examId: exam.id,
        examDate: exam.examDate,
        status: state.isNormal ? 'Normal' : 'Abnormal',
        summary: state.summary,
        changeMarker,
      };
    });

    return {
      system: sys,
      label: PHILHEALTH_PE_SYSTEM_LABELS[sys],
      hasAnyAbnormal,
      cells,
    };
  });

  return { examColumns, rows };
}

export type PhysicalExamChangeKind =
  | 'new_abnormal'
  | 'resolved'
  | 'persistent_abnormal'
  | 'unchanged_normal'
  | 'changed';

export interface PhysicalExamDiffRow {
  system: ClinicPeSystemKey;
  label: string;
  previousStatus: 'Normal' | 'Abnormal' | 'NotRecorded';
  previousSummary: string;
  latestStatus: 'Normal' | 'Abnormal' | 'NotRecorded';
  latestSummary: string;
  change: PhysicalExamChangeKind;
}

export function comparePhysicalExams(
  previousExam: NormalizedPhysicalExam | null | undefined,
  latestExam: NormalizedPhysicalExam | null | undefined
): PhysicalExamDiffRow[] {
  if (!previousExam && !latestExam) return [];

  const systems = EXTENDED_ORGAN_SYSTEM_ORDER.filter(
    (sys) =>
      STATUTORY_ORGAN_SYSTEM_ORDER.includes(sys) ||
      Boolean(previousExam?.systems[sys]?.isRecorded) ||
      Boolean(latestExam?.systems[sys]?.isRecorded)
  );

  return systems.map((sys) => {
    const prev = previousExam?.systems[sys];
    const curr = latestExam?.systems[sys];

    const previousStatus: PhysicalExamDiffRow['previousStatus'] =
      !prev || !prev.isRecorded
        ? 'NotRecorded'
        : prev.isNormal
          ? 'Normal'
          : 'Abnormal';
    const latestStatus: PhysicalExamDiffRow['latestStatus'] =
      !curr || !curr.isRecorded
        ? 'NotRecorded'
        : curr.isNormal
          ? 'Normal'
          : 'Abnormal';

    let change: PhysicalExamChangeKind = 'unchanged_normal';
    if (latestStatus === 'Abnormal' && previousStatus === 'Abnormal') {
      change = 'persistent_abnormal';
    } else if (latestStatus === 'Abnormal' && previousStatus !== 'Abnormal') {
      change = 'new_abnormal';
    } else if (latestStatus === 'Normal' && previousStatus === 'Abnormal') {
      change = 'resolved';
    } else if (
      prev?.summary &&
      curr?.summary &&
      prev.summary !== curr.summary &&
      latestStatus !== 'NotRecorded' &&
      previousStatus !== 'NotRecorded'
    ) {
      change = 'changed';
    }

    return {
      system: sys,
      label: PHILHEALTH_PE_SYSTEM_LABELS[sys],
      previousStatus,
      previousSummary: prev?.summary || '—',
      latestStatus,
      latestSummary: curr?.summary || '—',
      change,
    };
  });
}

export interface PhysicalExamInsight {
  id: string;
  kind: 'persistent' | 'new' | 'resolved' | 'normal';
  system?: ClinicPeSystemKey;
  title: string;
  description: string;
}

export function derivePhysicalExamInsights(
  exams: ReadonlyArray<NormalizedPhysicalExam>
): PhysicalExamInsight[] {
  if (exams.length === 0) return [];
  const ordered = [...exams].sort((a, b) => b.timestampMs - a.timestampMs);
  const latest = ordered[0];
  const previous = ordered.length >= 2 ? ordered[1] : undefined;

  const insights: PhysicalExamInsight[] = [];

  if (!previous) {
    const abnormalSystems = Object.values(latest.systems).filter(
      (s): s is NormalizedPeSystemState => Boolean(s && s.isRecorded && !s.isNormal)
    );
    if (abnormalSystems.length === 0 && latest.generalSurvey.isNormal) {
      insights.push({
        id: 'pe-all-normal',
        kind: 'normal',
        title: 'All Examined Organ Systems Normal',
        description: 'Latest physical examination recorded no abnormal findings.',
      });
      return insights;
    }
    if (!latest.generalSurvey.isNormal) {
      insights.push({
        id: 'pe-new-generalSurvey',
        kind: 'new',
        title: `General Survey: ${latest.generalSurvey.label}`,
        description:
          latest.generalSurveyRemarks ||
          'Abnormal general survey finding noted on the latest examination.',
      });
    }
    for (const ab of abnormalSystems) {
      insights.push({
        id: `pe-new-${ab.system}`,
        kind: 'new',
        system: ab.system,
        title: `${ab.label}: ${ab.summary}`,
        description: 'Abnormal finding noted on the latest examination.',
      });
    }
    return insights;
  }

  if (!latest.generalSurvey.isNormal && !previous.generalSurvey.isNormal) {
    let streak = 0;
    for (const ex of ordered) {
      if (!ex.generalSurvey.isNormal) streak++;
      else break;
    }
    insights.push({
      id: 'pe-persistent-generalSurvey',
      kind: 'persistent',
      title: `Persistent General Survey Finding (${streak} visits)`,
      description: `Latest: ${latest.generalSurvey.label} (Prior: ${previous.generalSurvey.label})`,
    });
  } else if (!latest.generalSurvey.isNormal && previous.generalSurvey.isNormal) {
    insights.push({
      id: 'pe-new-generalSurvey',
      kind: 'new',
      title: `New General Survey Finding`,
      description: latest.generalSurveyRemarks
        ? `${latest.generalSurvey.label} — ${latest.generalSurveyRemarks}`
        : latest.generalSurvey.label,
    });
  } else if (latest.generalSurvey.isNormal && !previous.generalSurvey.isNormal) {
    insights.push({
      id: 'pe-resolved-generalSurvey',
      kind: 'resolved',
      title: 'Resolved General Survey Finding',
      description: `Improved from "${previous.generalSurvey.label}" to ${latest.generalSurvey.label}.`,
    });
  }

  const diff = comparePhysicalExams(previous, latest);
  for (const row of diff) {
    if (row.change === 'persistent_abnormal') {
      // Count consecutive exams with abnormal finding in this system
      let streak = 0;
      for (const ex of ordered) {
        const st = ex.systems[row.system];
        if (st && st.isRecorded && !st.isNormal) streak++;
        else break;
      }
      insights.push({
        id: `pe-persistent-${row.system}`,
        kind: 'persistent',
        system: row.system,
        title: `Persistent ${row.label} Finding (${streak} visits)`,
        description: `Latest: ${row.latestSummary} (Prior: ${row.previousSummary})`,
      });
    } else if (row.change === 'new_abnormal') {
      insights.push({
        id: `pe-new-${row.system}`,
        kind: 'new',
        system: row.system,
        title: `New ${row.label} Finding`,
        description: row.latestSummary,
      });
    } else if (row.change === 'resolved') {
      insights.push({
        id: `pe-resolved-${row.system}`,
        kind: 'resolved',
        system: row.system,
        title: `Resolved ${row.label} Finding`,
        description: `Improved from "${row.previousSummary}" to normal.`,
      });
    }
  }

  if (insights.length === 0) {
    const allNormalAcrossHistory = ordered.every(
      (e) => e.abnormalCount === 0 && e.generalSurvey.isNormal
    );
    insights.push({
      id: 'pe-all-normal',
      kind: 'normal',
      title: 'All Examined Organ Systems Normal',
      description: allNormalAcrossHistory
        ? `Consistent normal findings across ${ordered.length} physical examinations.`
        : 'Latest and prior physical examinations recorded no abnormal findings (earlier visits had abnormal findings).',
    });
  }

  return insights;
}
