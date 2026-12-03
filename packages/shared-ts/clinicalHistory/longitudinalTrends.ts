// ---------------------------------------------------------------------------
// Lab Biomarkers (Clinic App & Patient App)
// ---------------------------------------------------------------------------

export interface ClinicLabObservationInput {
  id?: string | null;
  labOrderId?: string;
  labOrderItemId?: string | null;
  loincCode?: string | null;
  analyteCode: string;
  analyteName: string;
  valueText: string;
  numericValue?: number | null;
  unit?: string | null;
  referenceRangeLow?: number | null;
  referenceRangeHigh?: number | null;
  referenceRangeText?: string | null;
  abnormalFlag?: string | null;
  isCriticalPanic?: boolean;
  method?: string | null;
  remarks?: string | null;
}

export interface ClinicLabOrderInput {
  id: string;
  orderNumber?: string;
  orderDate?: string | null;
  orderedAt?: string | null;
  reportReleasedAt?: string | null;
  testName?: string | null;
  laboratoryName?: string | null;
  externalLabName?: string | null;
  observations?: ReadonlyArray<ClinicLabObservationInput> | null;
  observationsJson?: string | null;
}

export interface PatientLabResultInput {
  id: string;
  testName: string;
  componentParameter?: string | null;
  resultValue?: string | null;
  unit?: string | null;
  referenceRange?: string | null;
  flag?: string | null;
  dateOrdered?: string | null;
  dateResulted?: string | null;
  orderingPhysician?: string | null;
  laboratory?: string | null;
}

export interface ParsedLabReferenceRange {
  low: number | null;
  high: number | null;
  text: string | null;
}

export interface AnalyteTrendPoint {
  id: string;
  recordedAt: string;
  timestampMs: number;
  value: number;
  valueText: string;
  unit: string | null;
  referenceLow: number | null;
  referenceHigh: number | null;
  referenceRangeText: string | null;
  abnormalFlag: string | null;
  isAbnormal: boolean;
  isCriticalPanic: boolean;
  sourceLabel: string | null;
}

export interface AnalyteTrendSeries {
  analyteKey: string;
  analyteName: string;
  analyteCode: string | null;
  loincCode: string | null;
  unit: string | null;
  points: AnalyteTrendPoint[];
  latestValue: number;
  previousValue: number | null;
  delta: number | null;
  deltaPercent: number | null;
  latestFlag: string | null;
  isLatestAbnormal: boolean;
  isLatestCriticalPanic: boolean;
  referenceLow: number | null;
  referenceHigh: number | null;
  referenceRangeText: string | null;
  hasPlottableTrend: boolean;
}

function toTimestampMs(dateStr?: string | null): number {
  if (!dateStr) return 0;
  const ms = Date.parse(dateStr);
  return Number.isFinite(ms) ? ms : 0;
}

export function parseNumericLabValue(
  numericValue?: number | null,
  valueText?: string | null
): number | null {
  if (typeof numericValue === 'number' && Number.isFinite(numericValue)) {
    return numericValue;
  }
  if (!valueText || typeof valueText !== 'string') return null;
  const trimmed = valueText.trim();
  if (!trimmed) return null;

  // Reject purely qualitative text results
  if (/^(negative|positive|reactive|non-reactive|trace|normal|abnormal|none|n\/a)$/i.test(trimmed)) {
    return null;
  }

  // Reject range strings & microscopy HPF/LPF counts (e.g. "70-99", "70 - 99", "3-5/hpf", "0-2/hpf")
  if (/^[<>≤≥~]?\s*-?\d+(?:\.\d+)?\s*[-–—]\s*-?\d+/.test(trimmed)) {
    return null;
  }

  // Reject unit-only scientific-power strings (e.g. "10^3/uL", "10^6/uL", "10^9/L")
  if (/^[<>≤≥~]?\s*-?\d+\^\d+/.test(trimmed)) {
    return null;
  }

  // Reject numeric ratios and titers (e.g. "120/80", "1/320", "1:160")
  if (/^[<>≤≥~]?\s*-?\d+(?:\.\d+)?\s*[/:]\s*\d+/.test(trimmed)) {
    return null;
  }

  // Extract pure number or leading number with optional unit/comparator or scientific-power unit
  // (e.g. "101 mg/dL", "< 5.0", "6.2 10^3/mm3", "6.2 x 10^3/uL", "5.0 x10^3/uL")
  const match = trimmed.match(
    /^[<>≤≥~]?\s*(-?\d+(?:\.\d+)?)(?:(?:\s+[x×*]?\s*|\s*[x×*]\s*)\d+\^\d+(?:\/\s*[a-zA-Zµμ][a-zA-Zµμ0-9]*)?|\s*(?:[a-zA-Z%µμ][a-zA-Z%/µμ^0-9-]*|\/(?!\s*\d)\s*[a-zA-Zµμ][a-zA-Z%/µμ^0-9-]*))?$/
  );
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseLabReferenceRange(
  text?: string | null,
  explicitLow?: number | null,
  explicitHigh?: number | null
): ParsedLabReferenceRange {
  const lowNum =
    typeof explicitLow === 'number' && Number.isFinite(explicitLow) ? explicitLow : null;
  const highNum =
    typeof explicitHigh === 'number' && Number.isFinite(explicitHigh) ? explicitHigh : null;

  const trimmed = (text ?? '').trim();
  if (lowNum !== null || highNum !== null) {
    return {
      low: lowNum,
      high: highNum,
      text:
        trimmed ||
        (lowNum !== null && highNum !== null
          ? `${lowNum} - ${highNum}`
          : highNum !== null
            ? `< ${highNum}`
            : `> ${lowNum}`),
    };
  }

  if (!trimmed) {
    return { low: null, high: null, text: null };
  }

  // Range "70 - 99" or "0.67–1.17"
  const rangeMatch = trimmed.match(
    /(-?\d+(?:\.\d+)?)\s*[-–—to]+\s*(-?\d+(?:\.\d+)?)/i
  );
  if (rangeMatch) {
    const low = Number(rangeMatch[1]);
    const high = Number(rangeMatch[2]);
    if (Number.isFinite(low) && Number.isFinite(high)) {
      return { low, high, text: trimmed };
    }
  }

  // Upper bound "< 130" or "<= 200" or "≤ 199"
  const upperMatch = trimmed.match(/^(?:<=?|≤)\s*(-?\d+(?:\.\d+)?)/);
  if (upperMatch) {
    const high = Number(upperMatch[1]);
    if (Number.isFinite(high)) {
      return { low: null, high, text: trimmed };
    }
  }

  // Lower bound "> 40" or ">= 40" or "≥ 40"
  const lowerMatch = trimmed.match(/^(?:>=?|≥)\s*(-?\d+(?:\.\d+)?)/);
  if (lowerMatch) {
    const low = Number(lowerMatch[1]);
    if (Number.isFinite(low)) {
      return { low, high: null, text: trimmed };
    }
  }

  return { low: null, high: null, text: trimmed };
}

function safeParseObservationsJson(jsonStr?: string | null): ClinicLabObservationInput[] {
  if (!jsonStr || !jsonStr.trim()) return [];
  try {
    const parsed = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item === 'object');
  } catch {
    return [];
  }
}

export function isFlagAbnormal(flag?: string | null): boolean {
  if (!flag) return false;
  return (
    /^(h|high|l|low|hh|ll|c|critical|panic|abnormal)$/i.test(flag.trim()) ||
    /\b(?:high|low|critical|panic|abnormal)\b/i.test(flag)
  );
}

function isFlagCritical(flag?: string | null, explicitPanic?: boolean): boolean {
  if (explicitPanic) return true;
  if (!flag) return false;
  return /\b(?:critical|panic|hh|ll)\b/i.test(flag);
}

interface ParsedLabObservation {
  rawName: string;
  hasExplicitName: boolean;
  rawCode: string | null;
  rawLoinc: string | null;
  normName: string | null;
  normCode: string | null;
  normLoinc: string | null;
  point: AnalyteTrendPoint;
}

interface GlobalAnalyteIndices {
  loincsByCode: Map<string, Set<string>>;
  codesByLoinc: Map<string, Set<string>>;
  codesByName: Map<string, Set<string>>;
  loincsByName: Map<string, Set<string>>;
}

function addToIndexSet(map: Map<string, Set<string>>, key: string, value: string): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveCanonicalKeyForCode(
  normCode: string,
  normName: string | null,
  indices: GlobalAnalyteIndices
): string {
  const codeLoincs = indices.loincsByCode.get(normCode);
  const loincCount = codeLoincs?.size ?? 0;

  // 1a. Code maps unambiguously to exactly one LOINC across the entire dataset -> lift to LOINC
  if (loincCount === 1) {
    const [onlyLoinc] = codeLoincs!;
    return `loinc:${onlyLoinc}`;
  }

  // 1b. Code maps to >1 LOINC -> code itself is ambiguous; isolate by code (never guess by name)
  if (loincCount > 1) {
    return `code:${normCode}`;
  }

  // 1c. loincCount === 0: check if normName uniquely bridges this code to a single LOINC
  if (normName) {
    const nameCodes = indices.codesByName.get(normName);
    const nameLoincs = indices.loincsByName.get(normName);
    if ((nameCodes?.size ?? 0) <= 1 && (nameLoincs?.size ?? 0) === 1) {
      const [onlyLoinc] = nameLoincs!;
      const loincCodes = indices.codesByLoinc.get(onlyLoinc);
      if ((loincCodes?.size ?? 0) === 0 || (loincCodes?.size === 1 && loincCodes.has(normCode))) {
        return `loinc:${onlyLoinc}`;
      }
    }
  }

  return `code:${normCode}`;
}

function resolveCanonicalGroupKey(
  obs: ParsedLabObservation,
  indices: GlobalAnalyteIndices
): string {
  // Priority 1: Explicit LOINC code is always canonical
  if (obs.normLoinc) {
    return `loinc:${obs.normLoinc}`;
  }

  // Priority 2: Explicit analyteCode (no LOINC)
  if (obs.normCode) {
    return resolveCanonicalKeyForCode(obs.normCode, obs.normName, indices);
  }

  // Priority 3: Uncoded observation (normName only)
  const normName = obs.normName!;
  const nameCodes = indices.codesByName.get(normName);
  const nameLoincs = indices.loincsByName.get(normName);

  // Collect all LOINCs directly on this name OR reachable via codes sharing this name
  const effectiveLoincs = new Set<string>(nameLoincs ?? []);
  if (nameCodes) {
    for (const c of nameCodes) {
      const cLoincs = indices.loincsByCode.get(c);
      if (cLoincs) {
        for (const l of cLoincs) effectiveLoincs.add(l);
      }
    }
  }

  // Ambiguous if >1 distinct analyteCode OR >1 distinct effective LOINC shares this name
  if ((nameCodes?.size ?? 0) > 1 || effectiveLoincs.size > 1) {
    return `name:${normName}`;
  }

  // Unambiguous single code on this name -> delegate to code resolution (handles both loinc-lifted and code-only)
  if (nameCodes?.size === 1) {
    const [onlyCode] = nameCodes;
    return resolveCanonicalKeyForCode(onlyCode, normName, indices);
  }

  // Unambiguous single LOINC on this name (and 0 codes on this name)
  if (effectiveLoincs.size === 1) {
    const [onlyLoinc] = effectiveLoincs;
    return `loinc:${onlyLoinc}`;
  }

  // Purely uncoded name across entire dataset
  return `name:${normName}`;
}

function pickCanonicalValue(
  items: ReadonlyArray<ParsedLabObservation>,
  extractValue: (item: ParsedLabObservation) => string | null,
  isPreferred?: (item: ParsedLabObservation) => boolean
): string | null {
  const stats = new Map<
    string,
    { count: number; maxTimestampMs: number; preferred: boolean }
  >();
  for (const item of items) {
    const val = extractValue(item);
    if (!val) continue;
    const pref = isPreferred ? isPreferred(item) : false;
    const existing = stats.get(val);
    if (existing) {
      existing.count += 1;
      if (item.point.timestampMs > existing.maxTimestampMs) {
        existing.maxTimestampMs = item.point.timestampMs;
      }
      if (pref) {
        existing.preferred = true;
      }
    } else {
      stats.set(val, {
        count: 1,
        maxTimestampMs: item.point.timestampMs,
        preferred: pref,
      });
    }
  }

  let bestVal: string | null = null;
  let bestMeta: { count: number; maxTimestampMs: number; preferred: boolean } | null = null;
  for (const [val, meta] of stats.entries()) {
    if (!bestMeta) {
      bestVal = val;
      bestMeta = meta;
      continue;
    }
    const prefDiff = (meta.preferred ? 1 : 0) - (bestMeta.preferred ? 1 : 0);
    if (prefDiff !== 0) {
      if (prefDiff > 0) {
        bestVal = val;
        bestMeta = meta;
      }
      continue;
    }
    if (meta.count !== bestMeta.count) {
      if (meta.count > bestMeta.count) {
        bestVal = val;
        bestMeta = meta;
      }
      continue;
    }
    if (meta.maxTimestampMs !== bestMeta.maxTimestampMs) {
      if (meta.maxTimestampMs > bestMeta.maxTimestampMs) {
        bestVal = val;
        bestMeta = meta;
      }
      continue;
    }
    if (compareCodeUnits(val, bestVal!) < 0) {
      bestVal = val;
      bestMeta = meta;
    }
  }

  return bestVal;
}

export function groupLabAnalyteTrends(
  input: {
    clinicLabOrders?: ReadonlyArray<ClinicLabOrderInput> | null;
    patientLabResults?: ReadonlyArray<PatientLabResultInput> | null;
  },
  options?: { minPoints?: number }
): AnalyteTrendSeries[] {
  const minPoints = options?.minPoints ?? 1;

  // Pass 1: Unified Extraction & Immutable Global Index Construction
  const parsedObservations: ParsedLabObservation[] = [];
  const indices: GlobalAnalyteIndices = {
    loincsByCode: new Map<string, Set<string>>(),
    codesByLoinc: new Map<string, Set<string>>(),
    codesByName: new Map<string, Set<string>>(),
    loincsByName: new Map<string, Set<string>>(),
  };

  const recordObservation = (
    rawName: string,
    hasExplicitName: boolean,
    rawCode: string | null,
    rawLoinc: string | null,
    point: AnalyteTrendPoint
  ): void => {
    const normLoinc = rawLoinc ? rawLoinc.toLowerCase() : null;
    const normCode = rawCode ? rawCode.toLowerCase() : null;
    const normName = rawName ? rawName.toLowerCase() : null;

    if (!normLoinc && !normCode && !normName) return;

    parsedObservations.push({
      rawName,
      hasExplicitName,
      rawCode,
      rawLoinc,
      normName,
      normCode,
      normLoinc,
      point,
    });

    if (normCode && normLoinc) {
      addToIndexSet(indices.loincsByCode, normCode, normLoinc);
      addToIndexSet(indices.codesByLoinc, normLoinc, normCode);
    }
    if (normName && normCode) {
      addToIndexSet(indices.codesByName, normName, normCode);
    }
    if (normName && normLoinc) {
      addToIndexSet(indices.loincsByName, normName, normLoinc);
    }
  };

  for (const order of input.clinicLabOrders ?? []) {
    if (!order) continue;
    const obsList =
      order.observations && order.observations.length > 0
        ? order.observations
        : safeParseObservationsJson(order.observationsJson);
    const recordedAt = order.reportReleasedAt || order.orderDate || order.orderedAt || '';
    const tsMs = toTimestampMs(recordedAt);
    const sourceLabel = order.laboratoryName || order.externalLabName || order.orderNumber || null;

    for (let idx = 0; idx < obsList.length; idx++) {
      const obs = obsList[idx];
      if (!obs) continue;
      const numeric = parseNumericLabValue(obs.numericValue, obs.valueText);
      if (numeric === null) continue;

      const ref = parseLabReferenceRange(
        obs.referenceRangeText,
        obs.referenceRangeLow,
        obs.referenceRangeHigh
      );
      const outOfBounds =
        (ref.low !== null && numeric < ref.low) ||
        (ref.high !== null && numeric > ref.high);
      const isCrit = isFlagCritical(obs.abnormalFlag, obs.isCriticalPanic);
      const isAbn = isCrit || isFlagAbnormal(obs.abnormalFlag) || outOfBounds;

      const explicitName = (obs.analyteName ?? '').trim();
      const rawCode = obs.analyteCode?.trim() || null;
      const rawLoinc = obs.loincCode?.trim() || null;
      const rawName = explicitName || rawCode || rawLoinc || 'Lab Parameter';
      const hasExplicitName = explicitName.length > 0;

      recordObservation(rawName, hasExplicitName, rawCode, rawLoinc, {
        id: obs.id || `${order.id}_obs_${idx}`,
        recordedAt,
        timestampMs: tsMs,
        value: numeric,
        valueText: obs.valueText || String(numeric),
        unit: obs.unit ?? null,
        referenceLow: ref.low,
        referenceHigh: ref.high,
        referenceRangeText: ref.text,
        abnormalFlag:
          obs.abnormalFlag ??
          (outOfBounds ? (ref.high !== null && numeric > ref.high ? 'High' : 'Low') : 'Normal'),
        isAbnormal: isAbn,
        isCriticalPanic: isCrit,
        sourceLabel,
      });
    }
  }

  for (const row of input.patientLabResults ?? []) {
    if (!row) continue;
    const numeric = parseNumericLabValue(null, row.resultValue);
    if (numeric === null) continue;
    const recordedAt = row.dateResulted || row.dateOrdered || '';
    const tsMs = toTimestampMs(recordedAt);
    const ref = parseLabReferenceRange(row.referenceRange);
    const outOfBounds =
      (ref.low !== null && numeric < ref.low) ||
      (ref.high !== null && numeric > ref.high);
    const isCrit = isFlagCritical(row.flag, false);
    const isAbn = isCrit || isFlagAbnormal(row.flag) || outOfBounds;
    const rawName = (row.componentParameter ?? '').trim() || (row.testName ?? '').trim();
    const hasExplicitName = rawName.length > 0;

    recordObservation(rawName, hasExplicitName, null, null, {
      id: row.id,
      recordedAt,
      timestampMs: tsMs,
      value: numeric,
      valueText: row.resultValue || String(numeric),
      unit: row.unit ?? null,
      referenceLow: ref.low,
      referenceHigh: ref.high,
      referenceRangeText: ref.text,
      abnormalFlag: row.flag ?? null,
      isAbnormal: isAbn,
      isCriticalPanic: isCrit,
      sourceLabel: row.laboratory ?? null,
    });
  }

  // Pass 2: Pure Canonical Group Key Assignment
  const groups = new Map<string, ParsedLabObservation[]>();
  for (const item of parsedObservations) {
    const key = resolveCanonicalGroupKey(item, indices);
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
    }
    bucket.push(item);
  }

  // Pass 3: Permutation-Invariant Series Materialization
  const seriesList: AnalyteTrendSeries[] = [];
  for (const [analyteKey, items] of groups.entries()) {
    const sortedItems = [...items].sort((a, b) => {
      if (a.point.timestampMs !== b.point.timestampMs) {
        return a.point.timestampMs - b.point.timestampMs;
      }
      const idCmp = compareCodeUnits(a.point.id, b.point.id);
      if (idCmp !== 0) return idCmp;
      if (a.point.value !== b.point.value) return a.point.value - b.point.value;
      return compareCodeUnits(a.point.valueText, b.point.valueText);
    });
    const sortedPoints = sortedItems.map((i) => i.point);
    if (sortedPoints.length < minPoints) continue;

    const analyteName =
      pickCanonicalValue(
        sortedItems,
        (i) => i.rawName,
        (i) => i.hasExplicitName
      ) ??
      sortedItems[0]?.rawName ??
      'Lab Parameter';
    const analyteCode = pickCanonicalValue(sortedItems, (i) => i.rawCode);
    const loincCode = pickCanonicalValue(sortedItems, (i) => i.rawLoinc);

    const latest = sortedPoints[sortedPoints.length - 1];
    const previous = sortedPoints.length >= 2 ? sortedPoints[sortedPoints.length - 2] : null;
    const delta = previous ? Math.round((latest.value - previous.value) * 100) / 100 : null;
    const deltaPercent =
      previous && previous.value !== 0
        ? Math.round(((latest.value - previous.value) / Math.abs(previous.value)) * 1000) / 10
        : null;

    seriesList.push({
      analyteKey,
      analyteName,
      analyteCode,
      loincCode,
      unit: latest.unit,
      points: sortedPoints,
      latestValue: latest.value,
      previousValue: previous ? previous.value : null,
      delta,
      deltaPercent,
      latestFlag: latest.abnormalFlag,
      isLatestAbnormal: latest.isAbnormal,
      isLatestCriticalPanic: latest.isCriticalPanic,
      referenceLow: latest.referenceLow,
      referenceHigh: latest.referenceHigh,
      referenceRangeText: latest.referenceRangeText,
      hasPlottableTrend: sortedPoints.length >= 2,
    });
  }

  return seriesList.sort((a, b) => {
    const aLatest = a.points[a.points.length - 1]?.timestampMs ?? 0;
    const bLatest = b.points[b.points.length - 1]?.timestampMs ?? 0;
    if (bLatest !== aLatest) return bLatest - aLatest;
    return compareCodeUnits(a.analyteKey, b.analyteKey);
  });
}

// ---------------------------------------------------------------------------
// NCD / PhilPEN Cardiometabolic Risk Trajectory
// ---------------------------------------------------------------------------

export type NcdRiskBand = 'BandA' | 'BandB' | 'BandC' | 'BandD' | 'BandE';

export interface NcdRiskAssessmentInput {
  id: string;
  assessmentDate?: string | null;
  createdAt?: string | null;
  assessedByStaffName?: string | null;
  riskBand: NcdRiskBand | string;
  calculatedRiskScorePercent?: number | null;
  fastingBloodSugarMgDl?: number | null;
  totalCholesterolMgDl?: number | null;
  eatsProcessedFoodWeekly?: boolean | null;
  threeServingsVegetablesDaily?: boolean | null;
  twoToThreeServingsFruitDaily?: boolean | null;
  physicalActivityAtLeast150MinsWeekly?: boolean | null;
  diagnosedDiabetes?: string | boolean | null;
  hasRaisedBloodGlucose?: boolean | null;
  hasRaisedBloodLipids?: boolean | null;
  hasHistoryAnginaHeartAttack?: boolean | null;
  hasHistoryStrokeOrTia?: boolean | null;
  isDeleted?: boolean;
}

export interface NcdTrajectoryPoint {
  id: string;
  recordedAt: string;
  timestampMs: number;
  riskBand: NcdRiskBand;
  riskBandLabel: string;
  riskScorePercent: number;
  fastingBloodSugarMgDl: number | null;
  totalCholesterolMgDl: number | null;
  assessedByStaffName: string | null;
  eatsProcessedFoodWeekly: boolean | null;
  threeServingsVegetablesDaily: boolean | null;
  twoToThreeServingsFruitDaily: boolean | null;
  physicalActivityAtLeast150MinsWeekly: boolean | null;
  hasRaisedBloodGlucose: boolean | null;
  hasRaisedBloodLipids: boolean | null;
}

export interface NcdFactorDelta {
  key: string;
  label: string;
  earliestValue: string;
  latestValue: string;
  status: 'improved' | 'worsened' | 'unchanged';
}

export interface NcdRiskTrajectoryResult {
  points: NcdTrajectoryPoint[];
  latest: NcdTrajectoryPoint | null;
  previous: NcdTrajectoryPoint | null;
  riskScoreDelta: number | null;
  bandTransition: string | null;
  factorDeltas: NcdFactorDelta[];
}

const NCD_BAND_MIDPOINTS: Record<NcdRiskBand, number> = {
  BandA: 5,
  BandB: 15,
  BandC: 25,
  BandD: 35,
  BandE: 45,
};

const NCD_BAND_LABELS: Record<NcdRiskBand, string> = {
  BandA: 'Low (<10%)',
  BandB: 'Moderate (10–19%)',
  BandC: 'High (20–29%)',
  BandD: 'Very High (30–39%)',
  BandE: 'Critical (≥40%)',
};

function normalizeRiskBand(raw?: string | null): NcdRiskBand {
  const s = (raw ?? '').trim().toUpperCase();
  if (s === 'BANDE' || s === 'E') return 'BandE';
  if (s === 'BANDD' || s === 'D') return 'BandD';
  if (s === 'BANDC' || s === 'C') return 'BandC';
  if (s === 'BANDB' || s === 'B') return 'BandB';
  return 'BandA';
}

export function buildNcdRiskTrajectory(
  assessments?: ReadonlyArray<NcdRiskAssessmentInput> | null
): NcdRiskTrajectoryResult {
  const points: NcdTrajectoryPoint[] = [];

  for (const a of assessments ?? []) {
    if (!a || a.isDeleted) continue;
    const recordedAt = a.assessmentDate || a.createdAt || '';
    const band = normalizeRiskBand(a.riskBand);
    const pct =
      typeof a.calculatedRiskScorePercent === 'number' &&
      Number.isFinite(a.calculatedRiskScorePercent)
        ? a.calculatedRiskScorePercent
        : NCD_BAND_MIDPOINTS[band];

    points.push({
      id: a.id,
      recordedAt,
      timestampMs: toTimestampMs(recordedAt),
      riskBand: band,
      riskBandLabel: NCD_BAND_LABELS[band],
      riskScorePercent: pct,
      fastingBloodSugarMgDl:
        typeof a.fastingBloodSugarMgDl === 'number' && Number.isFinite(a.fastingBloodSugarMgDl)
          ? a.fastingBloodSugarMgDl
          : null,
      totalCholesterolMgDl:
        typeof a.totalCholesterolMgDl === 'number' && Number.isFinite(a.totalCholesterolMgDl)
          ? a.totalCholesterolMgDl
          : null,
      assessedByStaffName: a.assessedByStaffName ?? null,
      eatsProcessedFoodWeekly: a.eatsProcessedFoodWeekly ?? null,
      threeServingsVegetablesDaily: a.threeServingsVegetablesDaily ?? null,
      twoToThreeServingsFruitDaily: a.twoToThreeServingsFruitDaily ?? null,
      physicalActivityAtLeast150MinsWeekly:
        a.physicalActivityAtLeast150MinsWeekly ?? null,
      hasRaisedBloodGlucose: a.hasRaisedBloodGlucose ?? null,
      hasRaisedBloodLipids: a.hasRaisedBloodLipids ?? null,
    });
  }

  points.sort((a, b) => a.timestampMs - b.timestampMs);

  if (points.length === 0) {
    return {
      points: [],
      latest: null,
      previous: null,
      riskScoreDelta: null,
      bandTransition: null,
      factorDeltas: [],
    };
  }

  const latest = points[points.length - 1];
  const previous = points.length >= 2 ? points[points.length - 2] : null;
  const earliest = points[0];

  const riskScoreDelta = previous
    ? Math.round((latest.riskScorePercent - previous.riskScorePercent) * 10) / 10
    : null;
  const bandTransition =
    previous && previous.riskBand !== latest.riskBand
      ? `${previous.riskBand} → ${latest.riskBand}`
      : null;

  const factorDeltas: NcdFactorDelta[] = [];
  if (points.length >= 2) {
    const compareBool = (
      key: string,
      label: string,
      eVal: boolean | null,
      lVal: boolean | null,
      healthyValue: boolean
    ) => {
      if (eVal === null || lVal === null) return;
      const fmt = (v: boolean) => (v ? 'Yes' : 'No');
      let status: NcdFactorDelta['status'] = 'unchanged';
      if (eVal !== lVal) {
        status = lVal === healthyValue ? 'improved' : 'worsened';
      }
      factorDeltas.push({
        key,
        label,
        earliestValue: fmt(eVal),
        latestValue: fmt(lVal),
        status,
      });
    };

    compareBool(
      'physicalActivity',
      '150+ min/wk Physical Activity',
      earliest.physicalActivityAtLeast150MinsWeekly,
      latest.physicalActivityAtLeast150MinsWeekly,
      true
    );
    compareBool(
      'processedFood',
      'Weekly Processed Food',
      earliest.eatsProcessedFoodWeekly,
      latest.eatsProcessedFoodWeekly,
      false
    );
    compareBool(
      'vegetables',
      '3+ Servings Vegetables Daily',
      earliest.threeServingsVegetablesDaily,
      latest.threeServingsVegetablesDaily,
      true
    );
    compareBool(
      'fruit',
      '2–3 Servings Fruit Daily',
      earliest.twoToThreeServingsFruitDaily,
      latest.twoToThreeServingsFruitDaily,
      true
    );
  }

  return {
    points,
    latest,
    previous,
    riskScoreDelta,
    bandTransition,
    factorDeltas,
  };
}

export interface PatientNcdQuestionnaireInput {
  id: string;
  qid1Yn?: string | null;
  qid5Ynx?: string | null;
  qid9Yn?: string | null;
  qid13Yn?: string | null;
  qid17Abcde?: string | null;
  qid18Yn?: string | null;
  qid19FbsMgdl?: number | null;
  qid19FbsDate?: string | null;
  qid20CholeVal?: number | null;
  qid20CholeDate?: string | null;
  updatedAt?: Date | number | null;
}

export interface PatientNcdSummary {
  riskBand: NcdRiskBand | null;
  riskBandLabel: string;
  fastingBloodSugarMgDl: number | null;
  fastingBloodSugarDate: string | null;
  totalCholesterolMgDl: number | null;
  totalCholesterolDate: string | null;
  highlights: string[];
}

export function summarizePatientNcdQuestionnaire(
  row?: PatientNcdQuestionnaireInput | null
): PatientNcdSummary | null {
  if (!row) return null;
  const band = row.qid17Abcde ? normalizeRiskBand(row.qid17Abcde) : null;
  const highlights: string[] = [];

  if (row.qid1Yn === 'N') highlights.push('Tobacco-free');
  else if (row.qid1Yn === 'Y') highlights.push('Current tobacco use noted');

  if (row.qid13Yn === 'Y') highlights.push('Meets weekly physical activity goal');
  if (row.qid18Yn === 'Y') highlights.push('Known diabetes history');

  return {
    riskBand: band,
    riskBandLabel: band ? NCD_BAND_LABELS[band] : 'Risk band pending assessment',
    fastingBloodSugarMgDl:
      typeof row.qid19FbsMgdl === 'number' && Number.isFinite(row.qid19FbsMgdl)
        ? row.qid19FbsMgdl
        : null,
    fastingBloodSugarDate: row.qid19FbsDate ?? null,
    totalCholesterolMgDl:
      typeof row.qid20CholeVal === 'number' && Number.isFinite(row.qid20CholeVal)
        ? row.qid20CholeVal
        : null,
    totalCholesterolDate: row.qid20CholeDate ?? null,
    highlights,
  };
}

// ---------------------------------------------------------------------------
// Clinic-Only Extractors: ROS Matrix, OB/GYN, Pediatric Milestones, HEADSSS
// ---------------------------------------------------------------------------

export interface ClinicRosItemInput {
  id?: string;
  system?: string | null;
  symptomCode?: string | null;
  symptomTitle?: string | null;
  symptomName?: string | null;
  optionCode?: string | null;
  isNormal?: boolean | null;
  isPertinentPositive?: boolean | null;
  painSite?: string | null;
  othersSpecifyText?: string | null;
  otherSpecification?: string | null;
  remarks?: string | null;
}

export interface ClinicSpecialtyConsultationInput {
  id: string;
  encounterDate: string;
  doctorName?: string | null;
  reviewOfSystemsItems?: ReadonlyArray<ClinicRosItemInput> | null;
  obGyneExam?: {
    id?: string | null;
    gravidity?: number | null;
    parity?: number | null;
    termBirths?: number | null;
    pretermBirths?: number | null;
    abortions?: number | null;
    livingChildren?: number | null;
    lmp?: string | null;
    edd?: string | null;
    gestationalAgeWeeks?: number | null;
    fundicHeightCm?: number | null;
    fetalHeartToneBpm?: number | null;
    fetalPresentation?: string | null;
    remarks?: string | null;
  } | null;
  pediatricMilestones?: ReadonlyArray<{
    id?: string | null;
    milestoneVisitAge?: string | null;
    grossMotorStatus?: string | null;
    fineMotorStatus?: string | null;
    languageStatus?: string | null;
    cognitiveStatus?: string | null;
    socialEmotionalStatus?: string | null;
    dangerSigns?: ReadonlyArray<string> | null;
    remarks?: string | null;
  }> | null;
  adolescentAssessment?: {
    id?: string | null;
    tannerStage?: number | null;
    smrBreastRating?: string | null;
    smrGenitalRating?: string | null;
    smrPubicHairRating?: string | null;
    menarcheAgeYears?: number | null;
    isSexuallyActive?: boolean | null;
    substanceUseNoted?: boolean | null;
    depressionScreenPositive?: boolean | null;
    remarks?: string | null;
  } | null;
  headsssAssessments?: ReadonlyArray<{
    id?: string | null;
    domain: string;
    assessmentText: string;
    hasRedFlags?: boolean | null;
    redFlags?: ReadonlyArray<string> | null;
  }> | null;
}

export interface RosMatrixCell {
  consultationId: string;
  encounterDate: string;
  status: 'PertinentPositive' | 'Normal' | 'NotRecorded';
  painSite?: string | null;
  remarks?: string | null;
}

export interface RosMatrixRow {
  symptomKey: string;
  system: string;
  symptomLabel: string;
  positiveCount: number;
  totalVisitsEvaluated: number;
  cells: RosMatrixCell[];
}

export interface RosLongitudinalMatrix {
  visitColumns: Array<{
    consultationId: string;
    encounterDate: string;
    doctorName?: string | null;
  }>;
  rows: RosMatrixRow[];
}

export interface RosClinicalInsight {
  id: string;
  kind: 'recurring' | 'resolved' | 'normal';
  symptomLabel: string;
  system: string;
  message: string;
}

function isRosPositive(item: ClinicRosItemInput): boolean {
  if (typeof item.isPertinentPositive === 'boolean') return item.isPertinentPositive;
  if (typeof item.isNormal === 'boolean') return !item.isNormal;
  return true;
}

export function buildRosLongitudinalMatrix(
  consultations?: ReadonlyArray<ClinicSpecialtyConsultationInput> | null
): RosLongitudinalMatrix {
  const withRos = [...(consultations ?? [])]
    .filter((c) => c && (c.reviewOfSystemsItems?.length ?? 0) > 0)
    .sort((a, b) => toTimestampMs(b.encounterDate) - toTimestampMs(a.encounterDate));

  const visitColumns = withRos.map((c) => ({
    consultationId: c.id,
    encounterDate: c.encounterDate,
    doctorName: c.doctorName ?? null,
  }));

  const symptomMap = new Map<
    string,
    {
      system: string;
      symptomLabel: string;
      byVisit: Map<string, ClinicRosItemInput>;
    }
  >();

  for (const c of withRos) {
    for (const item of c.reviewOfSystemsItems ?? []) {
      if (!item) continue;
      const system = item.system?.trim() || 'General';
      const label =
        item.symptomTitle?.trim() ||
        item.symptomName?.trim() ||
        item.othersSpecifyText?.trim() ||
        item.otherSpecification?.trim() ||
        item.symptomCode?.trim() ||
        item.optionCode?.trim() ||
        'Symptom';
      const key = `${system.toLowerCase()}::${label.toLowerCase()}`;

      let entry = symptomMap.get(key);
      if (!entry) {
        entry = { system, symptomLabel: label, byVisit: new Map() };
        symptomMap.set(key, entry);
      }
      entry.byVisit.set(c.id, item);
    }
  }

  const rows: RosMatrixRow[] = [];
  for (const [symptomKey, entry] of symptomMap.entries()) {
    let positiveCount = 0;
    const cells: RosMatrixCell[] = visitColumns.map((col) => {
      const item = entry.byVisit.get(col.consultationId);
      if (!item) {
        return {
          consultationId: col.consultationId,
          encounterDate: col.encounterDate,
          status: 'NotRecorded',
        };
      }
      const pos = isRosPositive(item);
      if (pos) positiveCount++;
      return {
        consultationId: col.consultationId,
        encounterDate: col.encounterDate,
        status: pos ? 'PertinentPositive' : 'Normal',
        painSite: item.painSite ?? null,
        remarks: item.remarks ?? null,
      };
    });

    rows.push({
      symptomKey,
      system: entry.system,
      symptomLabel: entry.symptomLabel,
      positiveCount,
      totalVisitsEvaluated: visitColumns.length,
      cells,
    });
  }

  rows.sort((a, b) => b.positiveCount - a.positiveCount);
  return { visitColumns, rows };
}

export function deriveRosInsights(
  consultations?: ReadonlyArray<ClinicSpecialtyConsultationInput> | null
): RosClinicalInsight[] {
  const matrix = buildRosLongitudinalMatrix(consultations);
  if (matrix.visitColumns.length === 0) return [];

  const insights: RosClinicalInsight[] = [];
  for (const row of matrix.rows) {
    if (row.positiveCount >= 2) {
      insights.push({
        id: `ros-recur-${row.symptomKey}`,
        kind: 'recurring',
        symptomLabel: row.symptomLabel,
        system: row.system,
        message: `${row.symptomLabel} reported in ${row.positiveCount} of ${row.totalVisitsEvaluated} visits`,
      });
    } else if (
      row.cells.length >= 2 &&
      row.cells[0].status !== 'PertinentPositive' &&
      row.cells.slice(1).some((c) => c.status === 'PertinentPositive')
    ) {
      insights.push({
        id: `ros-resolved-${row.symptomKey}`,
        kind: 'resolved',
        symptomLabel: row.symptomLabel,
        system: row.system,
        message: `Previously reported ${row.symptomLabel} not active on latest visit`,
      });
    }
  }

  if (insights.length === 0) {
    const anyPos = matrix.rows.some((r) => r.positiveCount > 0);
    if (!anyPos) {
      insights.push({
        id: 'ros-all-normal',
        kind: 'normal',
        symptomLabel: 'Review of Systems',
        system: 'General',
        message: `No pertinent positive symptoms across ${matrix.visitColumns.length} visits`,
      });
    }
  }

  return insights;
}

export interface ObGyneAntenatalPoint {
  consultationId: string;
  encounterDate: string;
  timestampMs: number;
  gestationalAgeWeeks: number | null;
  fundicHeightCm: number | null;
  /** McDonald's rule expected fundic height (GA in cm for 20–36 wks) */
  expectedFundicHeightCm: number | null;
  fundicHeightVarianceCm: number | null;
  isFundicHeightAbnormal: boolean;
  fetalHeartToneBpm: number | null;
  isFetalHeartToneAbnormal: boolean;
  fetalPresentation: string | null;
  gravidity: number | null;
  parity: number | null;
  lmp: string | null;
  edd: string | null;
  remarks: string | null;
}

export function extractObGyneAntenatalSeries(
  consultations?: ReadonlyArray<ClinicSpecialtyConsultationInput> | null
): ObGyneAntenatalPoint[] {
  const points: ObGyneAntenatalPoint[] = [];

  for (const c of consultations ?? []) {
    if (!c || !c.obGyneExam) continue;
    const ob = c.obGyneExam;
    const ga =
      typeof ob.gestationalAgeWeeks === 'number' && Number.isFinite(ob.gestationalAgeWeeks)
        ? ob.gestationalAgeWeeks
        : null;
    const fh =
      typeof ob.fundicHeightCm === 'number' && Number.isFinite(ob.fundicHeightCm)
        ? ob.fundicHeightCm
        : null;
    // McDonald's rule applies primarily between 20 and 36 weeks GA
    const expectedFh = ga !== null && ga >= 20 && ga <= 36 ? ga : null;
    const variance =
      fh !== null && expectedFh !== null ? Math.round((fh - expectedFh) * 10) / 10 : null;
    const fhAbnormal = variance !== null && Math.abs(variance) > 2;
    const fht =
      typeof ob.fetalHeartToneBpm === 'number' && Number.isFinite(ob.fetalHeartToneBpm)
        ? ob.fetalHeartToneBpm
        : null;
    const fhtAbnormal = fht !== null && (fht < 110 || fht > 160);

    points.push({
      consultationId: c.id,
      encounterDate: c.encounterDate,
      timestampMs: toTimestampMs(c.encounterDate),
      gestationalAgeWeeks: ga,
      fundicHeightCm: fh,
      expectedFundicHeightCm: expectedFh,
      fundicHeightVarianceCm: variance,
      isFundicHeightAbnormal: fhAbnormal,
      fetalHeartToneBpm: fht,
      isFetalHeartToneAbnormal: fhtAbnormal,
      fetalPresentation: ob.fetalPresentation ?? null,
      gravidity:
        typeof ob.gravidity === 'number' && Number.isFinite(ob.gravidity) ? ob.gravidity : null,
      parity: typeof ob.parity === 'number' && Number.isFinite(ob.parity) ? ob.parity : null,
      lmp: ob.lmp ?? null,
      edd: ob.edd ?? null,
      remarks: ob.remarks ?? null,
    });
  }

  return points.sort((a, b) => a.timestampMs - b.timestampMs);
}

export interface PediatricMilestoneEntry {
  id: string;
  consultationId: string;
  encounterDate: string;
  timestampMs: number;
  milestoneVisitAge: string;
  grossMotorStatus: string | null;
  fineMotorStatus: string | null;
  languageStatus: string | null;
  cognitiveStatus: string | null;
  socialEmotionalStatus: string | null;
  dangerSigns: string[];
  hasDelayedDomain: boolean;
  remarks: string | null;
}

const PEDS_PRE_NEGATION_CUES = new Set([
  'no', 'not', 'not_yet', 'without', 'wo', 'denies', 'denied', 'deny',
  'negative', 'neg', 'neg_cue', 'neither', 'nor', 'none', 'never', 'nil',
]);

const PEDS_POST_NEGATION_CUES = new Set([
  'none', 'negative', 'neg', 'absent', 'no', 'nil', 'na', '0',
  'post_neg_cue', 'post_neg_phrase',
]);

const PEDS_POST_NEG_LINKING = new Set([
  ':', '-', 'is', 'are', 'was', 'were', 'being', 'currently', 'now', 'all',
]);

const PEDS_SCOPE_RESET_AFTER_CONSUMED = new Set(['with', 'plus', 'alongside']);
const PEDS_COORD_OR = new Set(['or', 'nor', '/']);
const PEDS_COORD_AND = new Set(['and', '&']);
const PEDS_AFFIRMATIVE_PREDICATES = new Set([
  'noted', 'present', 'observed', 'seen', 'identified', 'found', 'persists', 'worsening', 'reported',
]);

const PEDS_ABNORMALITY_TERMS = new Set([
  'delay', 'delays', 'delayed', 'delaying',
  'concern', 'concerns', 'concerned', 'concerning',
  'absent',
  'fail', 'failed', 'failing', 'failure', 'fails',
  'abnormal', 'abnormally', 'abnormality', 'abnormalities',
  'red_flag',
]);

const PEDS_NORMALITY_TERMS = new Set([
  'normal', 'appropriate', 'age_appropriate', 'at_par', 'on_track',
  'mastered', 'acquired', 'expected', 'cleared',
]);

const PEDS_DIRECT_NORM_NEGATORS = new Set([
  'not', 'not_yet', 'no', 'never', 'neither', 'nor',
]);

const PEDS_LEXICAL_EXEMPTIONS = new Set([
  'unconcerned', 'non-delayed', 'nondelayed', 'non-abnormal', 'non-concerning',
  'delay-free', 'concern-free', 'red-flag-free', 'red_flag_free',
]);

function normalizeMilestoneClauseText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, ' — ')
    .replace(/\b(?:cannot|can't|unable\s+to|not|never)\s+rul(?:e|ed)\s+out\b/g, ' suspect_cue ')
    .replace(/\b(?:rule\s+out|r\/o)\b/g, ' suspect_cue ')
    .replace(/\bruled\s+out\b/g, ' post_neg_cue ')
    .replace(/\bnot\s+(?:noted|present|observed|seen|identified|found)\b/g, ' post_neg_phrase ')
    .replace(/\b(?:negative|neg)\s+for\b/g, ' neg_cue ')
    .replace(/\b(?:absence|free|cleared)\s+(?:of|from)\b/g, ' neg_cue ')
    .replace(/\bno\s+(?:longer|evidence\s+of|signs?\s+of|history\s+of)\b/g, ' neg_cue ')
    .replace(/\bwithout\s+evidence\s+of\b/g, ' neg_cue ')
    .replace(/\bnot\s+yet\b/g, ' not_yet ')
    .replace(/\bw\/o\b/g, ' without ')
    .replace(/\bn\/a\b/g, ' na ')
    .replace(/\bred[\s-]*flags?[\s-]+free\b/g, ' red_flag_free ')
    .replace(/\bred[\s-]*flags?\b(?!-free\b)/g, ' red_flag ')
    .replace(/\bage[\s-]+appropriate\b/g, ' age_appropriate ')
    .replace(/\bon[\s-]+track\b/g, ' on_track ')
    .replace(/\bat[\s-]+par\b/g, ' at_par ')
    .replace(
      /\bnon[\s-]+(age_appropriate|on_track|at_par|normal|appropriate|mastered|acquired|expected|cleared)\b/g,
      ' not $1 '
    );
}

function tokenizeMilestoneClause(clause: string): string[] {
  const spaced = clause
    .replace(/([/:])/g, ' $1 ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return [];
  return spaced
    .split(' ')
    .map((t) => t.replace(/^[^a-z0-9_/:]+|[^a-z0-9_/:]+$/gi, ''))
    .filter(Boolean);
}

function hasMilestonePreNegationCue(seg: string): boolean {
  return tokenizeMilestoneClause(seg).some((t) => PEDS_PRE_NEGATION_CUES.has(t));
}

function evaluateMilestoneClause(clauseText: string): boolean {
  const tokens = tokenizeMilestoneClause(clauseText);
  if (tokens.length === 0) return false;

  let negated = false;
  let consumedNegatedFinding = false;
  let directNegatedForNormality = false;
  let hasUnnegatedAbnormality = false;
  let lastUnnegatedAbnormalityIdx = -1;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (PEDS_LEXICAL_EXEMPTIONS.has(token)) continue;

    if (token === ':') {
      negated = false;
      directNegatedForNormality = false;
      continue;
    }

    if (token === 'suspect_cue') {
      negated = false;
      directNegatedForNormality = false;
      consumedNegatedFinding = false;
      continue;
    }

    if (token === 'post_neg_phrase') {
      if (
        lastUnnegatedAbnormalityIdx !== -1 &&
        tokens.slice(lastUnnegatedAbnormalityIdx + 1, i).every((t) => PEDS_POST_NEG_LINKING.has(t))
      ) {
        hasUnnegatedAbnormality = false;
        lastUnnegatedAbnormalityIdx = -1;
        consumedNegatedFinding = true;
      } else {
        negated = true;
        consumedNegatedFinding = false;
        directNegatedForNormality = false;
      }
      continue;
    }

    if (
      PEDS_POST_NEGATION_CUES.has(token) &&
      lastUnnegatedAbnormalityIdx !== -1 &&
      tokens.slice(lastUnnegatedAbnormalityIdx + 1, i).every((t) => PEDS_POST_NEG_LINKING.has(t))
    ) {
      hasUnnegatedAbnormality = false;
      lastUnnegatedAbnormalityIdx = -1;
      consumedNegatedFinding = true;
      continue;
    }

    if (
      negated &&
      !consumedNegatedFinding &&
      token === 'without' &&
      (tokens[i - 1] === 'not' || tokens[i - 1] === 'never')
    ) {
      negated = false;
      directNegatedForNormality = false;
      continue;
    }

    if (PEDS_PRE_NEGATION_CUES.has(token)) {
      negated = true;
      consumedNegatedFinding = false;
      directNegatedForNormality = PEDS_DIRECT_NORM_NEGATORS.has(token);
      continue;
    }

    if (PEDS_SCOPE_RESET_AFTER_CONSUMED.has(token)) {
      if (consumedNegatedFinding) {
        negated = false;
        directNegatedForNormality = false;
      }
      continue;
    }

    if (PEDS_COORD_AND.has(token)) {
      directNegatedForNormality = false;
      if (consumedNegatedFinding) {
        const tail = tokens.slice(i + 1);
        if (
          tail.some((t) => PEDS_AFFIRMATIVE_PREDICATES.has(t)) &&
          tail.some((t) => PEDS_ABNORMALITY_TERMS.has(t))
        ) {
          negated = false;
        }
      }
      continue;
    }

    if (PEDS_COORD_OR.has(token)) {
      directNegatedForNormality = false;
      continue;
    }

    if (PEDS_ABNORMALITY_TERMS.has(token)) {
      if (negated) {
        consumedNegatedFinding = true;
        directNegatedForNormality = false;
      } else {
        hasUnnegatedAbnormality = true;
        lastUnnegatedAbnormalityIdx = i;
      }
      continue;
    }

    if (PEDS_NORMALITY_TERMS.has(token)) {
      if (directNegatedForNormality && !consumedNegatedFinding) {
        hasUnnegatedAbnormality = true;
        lastUnnegatedAbnormalityIdx = i;
      }
      directNegatedForNormality = false;
      continue;
    }
  }

  return hasUnnegatedAbnormality;
}

export function hasDelayedMilestoneText(raw?: string | null): boolean {
  if (!raw || !raw.trim()) return false;
  const normalized = normalizeMilestoneClauseText(raw);

  const hardClauses = normalized
    .split(
      /[.;!?\n\r()\[\]]+|\s+[—-]\s+(?!\s*(?:none|negative|neg|absent|no|nil|na|0|post_neg_cue|post_neg_phrase)\b)|(?:,\s*)?\b(?:but|however|although|though|except|whereas|nevertheless|nonetheless|aside\s+from|other\s+than)\b|[,;]\s*\byet\b/i
    )
    .map((s) => s.trim())
    .filter(Boolean);

  for (const hc of hardClauses) {
    const segs = hc
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    let i = 0;
    while (i < segs.length) {
      if (hasMilestonePreNegationCue(segs[i])) {
        let orEnd = -1;
        for (let j = i + 1; j < segs.length; j++) {
          if (/^(?:or|nor)\b/i.test(segs[j])) {
            orEnd = j;
            continue;
          }
          if (orEnd !== -1) break;
          if (hasMilestonePreNegationCue(segs[j])) break;
        }
        if (orEnd !== -1) {
          const combined = segs.slice(i, orEnd + 1).join(' ');
          if (evaluateMilestoneClause(combined)) return true;
          i = orEnd + 1;
          continue;
        }
      }
      if (evaluateMilestoneClause(segs[i])) return true;
      i++;
    }
  }
  return false;
}

export function extractPediatricMilestonesHistory(
  consultations?: ReadonlyArray<ClinicSpecialtyConsultationInput> | null
): PediatricMilestoneEntry[] {
  const entries: PediatricMilestoneEntry[] = [];

  for (const c of consultations ?? []) {
    if (!c || !c.pediatricMilestones) continue;
    for (let idx = 0; idx < c.pediatricMilestones.length; idx++) {
      const m = c.pediatricMilestones[idx];
      if (!m) continue;
      const statuses = [
        m.grossMotorStatus,
        m.fineMotorStatus,
        m.languageStatus,
        m.cognitiveStatus,
        m.socialEmotionalStatus,
      ];
      const hasDelayedDomain = statuses.some((s) => hasDelayedMilestoneText(s));
      entries.push({
        id: m.id || `peds_${c.id}_${idx}`,
        consultationId: c.id,
        encounterDate: c.encounterDate,
        timestampMs: toTimestampMs(c.encounterDate),
        milestoneVisitAge: m.milestoneVisitAge?.trim() || 'Visit',
        grossMotorStatus: m.grossMotorStatus ?? null,
        fineMotorStatus: m.fineMotorStatus ?? null,
        languageStatus: m.languageStatus ?? null,
        cognitiveStatus: m.cognitiveStatus ?? null,
        socialEmotionalStatus: m.socialEmotionalStatus ?? null,
        dangerSigns: [...(m.dangerSigns ?? [])].filter(Boolean),
        hasDelayedDomain,
        remarks: m.remarks ?? null,
      });
    }
  }

  return entries.sort((a, b) => a.timestampMs - b.timestampMs);
}

export interface AdolescentHeadsssEntry {
  consultationId: string;
  encounterDate: string;
  timestampMs: number;
  tannerStage: number | null;
  smrBreastRating: string | null;
  smrGenitalRating: string | null;
  smrPubicHairRating: string | null;
  menarcheAgeYears: number | null;
  isSexuallyActive: boolean | null;
  substanceUseNoted: boolean | null;
  depressionScreenPositive: boolean | null;
  adolescentRemarks: string | null;
  domains: Array<{
    domain: string;
    assessmentText: string;
    hasRedFlags: boolean;
    redFlags: string[];
  }>;
  totalRedFlags: number;
  flaggedDomains: string[];
}

export function extractAdolescentHeadsssHistory(
  consultations?: ReadonlyArray<ClinicSpecialtyConsultationInput> | null
): AdolescentHeadsssEntry[] {
  const entries: AdolescentHeadsssEntry[] = [];

  for (const c of consultations ?? []) {
    if (!c) continue;
    const adol = c.adolescentAssessment;
    const headsss = c.headsssAssessments ?? [];
    if (!adol && headsss.length === 0) continue;

    const domains = headsss.map((h) => {
      const redFlags = [...(h.redFlags ?? [])].filter(Boolean);
      const hasRedFlags = Boolean(h.hasRedFlags) || redFlags.length > 0;
      return {
        domain: h.domain,
        assessmentText: h.assessmentText,
        hasRedFlags,
        redFlags,
      };
    });

    const flaggedDomains = domains.filter((d) => d.hasRedFlags).map((d) => d.domain);
    const totalRedFlags =
      domains.reduce((acc, d) => acc + (d.redFlags.length || (d.hasRedFlags ? 1 : 0)), 0) +
      (adol?.substanceUseNoted ? 1 : 0) +
      (adol?.depressionScreenPositive ? 1 : 0);

    entries.push({
      consultationId: c.id,
      encounterDate: c.encounterDate,
      timestampMs: toTimestampMs(c.encounterDate),
      tannerStage:
        typeof adol?.tannerStage === 'number' && Number.isFinite(adol.tannerStage)
          ? adol.tannerStage
          : null,
      smrBreastRating: adol?.smrBreastRating ?? null,
      smrGenitalRating: adol?.smrGenitalRating ?? null,
      smrPubicHairRating: adol?.smrPubicHairRating ?? null,
      menarcheAgeYears:
        typeof adol?.menarcheAgeYears === 'number' && Number.isFinite(adol.menarcheAgeYears)
          ? adol.menarcheAgeYears
          : null,
      isSexuallyActive: adol?.isSexuallyActive ?? null,
      substanceUseNoted: adol?.substanceUseNoted ?? null,
      depressionScreenPositive: adol?.depressionScreenPositive ?? null,
      adolescentRemarks: adol?.remarks ?? null,
      domains,
      totalRedFlags,
      flaggedDomains,
    });
  }

  return entries.sort((a, b) => b.timestampMs - a.timestampMs);
}

// ---------------------------------------------------------------------------
// Patient-Only Extractor: Structured Assessment Cards + Conditional Mental Health Trend
// ---------------------------------------------------------------------------

export type CanonicalAssessmentType =
  | 'OccupationalHealth'
  | 'DentalVisit'
  | 'EyeExam'
  | 'CervicalScreening'
  | 'BreastExam'
  | 'PSA'
  | 'TesticularExam'
  | 'PHQ9'
  | 'GAD7'
  | 'CSSRS';

export type AssessmentCategoryGroup =
  | 'mental_health'
  | 'preventive_screening'
  | 'occupational_dental_vision';

export interface PatientClinicalAssessmentInput {
  id: string;
  clinicId?: string | null;
  assessmentType: string;
  date: string;
  assessedBy?: string | null;
  scoresJson?: string | null;
  findingsJson?: string | null;
}

export interface PatientAssessmentSummaryCard {
  id: string;
  assessmentType: CanonicalAssessmentType | string;
  typeLabel: string;
  categoryGroup: AssessmentCategoryGroup;
  date: string;
  timestampMs: number;
  assessedBy: string | null;
  clinicId: string | null;
  headline: string;
  severityLabel: string | null;
  numericScore: number | null;
  maxScore: number | null;
  keyFields: Array<{ label: string; value: string }>;
  recommendations: string[];
}

export interface PatientMentalHealthTrendPoint {
  id: string;
  date: string;
  timestampMs: number;
  score: number;
  severityLabel: string;
}

export interface PatientMentalHealthTrendSeries {
  assessmentType: 'PHQ9' | 'GAD7' | 'CSSRS';
  label: string;
  maxScore: number;
  points: PatientMentalHealthTrendPoint[];
  latestScore: number;
  previousScore: number;
  delta: number;
}

export interface PatientClinicalAssessmentsResult {
  cards: PatientAssessmentSummaryCard[];
  trendSeries: PatientMentalHealthTrendSeries[];
}

function canonicalizeAssessmentType(raw: string): CanonicalAssessmentType | string {
  const norm = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  switch (norm) {
    case 'phq9':
      return 'PHQ9';
    case 'gad7':
      return 'GAD7';
    case 'cssrs':
      return 'CSSRS';
    case 'occupationalhealth':
      return 'OccupationalHealth';
    case 'dentalvisit':
      return 'DentalVisit';
    case 'eyeexam':
      return 'EyeExam';
    case 'cervicalscreening':
      return 'CervicalScreening';
    case 'breastexam':
      return 'BreastExam';
    case 'psa':
      return 'PSA';
    case 'testicularexam':
      return 'TesticularExam';
    default:
      return raw;
  }
}

const ASSESSMENT_TYPE_META: Record<
  CanonicalAssessmentType,
  { label: string; group: AssessmentCategoryGroup; maxScore: number | null }
> = {
  PHQ9: { label: 'PHQ-9 Depression Screen', group: 'mental_health', maxScore: 27 },
  GAD7: { label: 'GAD-7 Anxiety Screen', group: 'mental_health', maxScore: 21 },
  CSSRS: { label: 'C-SSRS Suicide Risk Screen', group: 'mental_health', maxScore: 5 },
  CervicalScreening: {
    label: 'Cervical Screening',
    group: 'preventive_screening',
    maxScore: null,
  },
  BreastExam: { label: 'Breast Examination', group: 'preventive_screening', maxScore: null },
  PSA: { label: 'PSA Screening', group: 'preventive_screening', maxScore: null },
  TesticularExam: {
    label: 'Testicular Examination',
    group: 'preventive_screening',
    maxScore: null,
  },
  OccupationalHealth: {
    label: 'Occupational Health',
    group: 'occupational_dental_vision',
    maxScore: null,
  },
  DentalVisit: {
    label: 'Dental Visit',
    group: 'occupational_dental_vision',
    maxScore: null,
  },
  EyeExam: {
    label: 'Eye Examination',
    group: 'occupational_dental_vision',
    maxScore: null,
  },
};

function safeParseJsonObject(raw?: string | null): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatScalarOrList(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (Array.isArray(val)) return val.map((v) => String(v)).join(', ');
  if (typeof val === 'object') {
    return Object.entries(val as Record<string, unknown>)
      .map(([k, v]) => `${humanizeKey(k)}: ${formatScalarOrList(v)}`)
      .join('; ');
  }
  return String(val);
}

function extractNumericScore(
  type: CanonicalAssessmentType | string,
  scores: Record<string, unknown> | null
): number | null {
  if (!scores) return null;
  const candidate =
    scores.total ??
    scores.totalScore ??
    scores.score ??
    scores.overallScore ??
    (type === 'CSSRS' ? scores.riskLevel ?? scores.severityScore : undefined);
  if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  if (typeof candidate === 'string' && candidate.trim() !== '') {
    const n = Number(candidate);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function classifyMentalHealthSeverity(
  type: 'PHQ9' | 'GAD7' | 'CSSRS',
  score: number
): string {
  if (type === 'PHQ9') {
    if (score >= 20) return 'Severe';
    if (score >= 15) return 'Moderately Severe';
    if (score >= 10) return 'Moderate';
    if (score >= 5) return 'Mild';
    return 'Minimal';
  }
  if (type === 'GAD7') {
    if (score >= 15) return 'Severe';
    if (score >= 10) return 'Moderate';
    if (score >= 5) return 'Mild';
    return 'Minimal';
  }
  // CSSRS
  if (score >= 4) return 'High Risk';
  if (score >= 2) return 'Moderate Risk';
  if (score >= 1) return 'Low Risk';
  return 'No Risk Identified';
}

export function extractPatientClinicalAssessmentSummaries(
  assessments?: ReadonlyArray<PatientClinicalAssessmentInput> | null
): PatientClinicalAssessmentsResult {
  const cards: PatientAssessmentSummaryCard[] = [];
  const mentalHealthBuckets: Record<
    'PHQ9' | 'GAD7' | 'CSSRS',
    PatientMentalHealthTrendPoint[]
  > = {
    PHQ9: [],
    GAD7: [],
    CSSRS: [],
  };

  for (const item of assessments ?? []) {
    if (!item) continue;
    const canonical = canonicalizeAssessmentType(item.assessmentType);
    const meta = Object.hasOwn(ASSESSMENT_TYPE_META, canonical)
      ? ASSESSMENT_TYPE_META[canonical as CanonicalAssessmentType]
      : {
          label: humanizeKey(item.assessmentType) || item.assessmentType,
          group: 'occupational_dental_vision' as AssessmentCategoryGroup,
          maxScore: null,
        };

    const scores = safeParseJsonObject(item.scoresJson);
    const findings = safeParseJsonObject(item.findingsJson);
    const numericScore = extractNumericScore(canonical, scores);
    const tsMs = toTimestampMs(item.date);

    let severityLabel: string | null = null;
    if (
      (canonical === 'PHQ9' || canonical === 'GAD7' || canonical === 'CSSRS') &&
      numericScore !== null
    ) {
      severityLabel = classifyMentalHealthSeverity(canonical, numericScore);
      mentalHealthBuckets[canonical].push({
        id: item.id,
        date: item.date,
        timestampMs: tsMs,
        score: numericScore,
        severityLabel,
      });
    } else if (findings?.interpretation && typeof findings.interpretation === 'string') {
      severityLabel = findings.interpretation;
    } else if (scores?.fitnessForWork && typeof scores.fitnessForWork === 'string') {
      severityLabel = scores.fitnessForWork;
    } else if (findings?.result && typeof findings.result === 'string') {
      severityLabel = findings.result;
    }

    const keyFields: Array<{ label: string; value: string }> = [];
    if (scores) {
      for (const [k, v] of Object.entries(scores)) {
        if (v === null || v === undefined || v === '') continue;
        keyFields.push({ label: humanizeKey(k), value: formatScalarOrList(v) });
      }
    }

    const recommendations: string[] = [];
    if (findings) {
      if (Array.isArray(findings.recommendations)) {
        for (const rec of findings.recommendations) {
          if (rec != null && String(rec).trim()) recommendations.push(String(rec));
        }
      }
      for (const [k, v] of Object.entries(findings)) {
        if (k === 'recommendations') continue;
        if (v === null || v === undefined || v === '') continue;
        keyFields.push({ label: humanizeKey(k), value: formatScalarOrList(v) });
      }
    }

    const headline =
      numericScore !== null && meta.maxScore !== null
        ? `Score ${numericScore}/${meta.maxScore}${severityLabel ? ` (${severityLabel})` : ''}`
        : severityLabel ||
          (findings?.notes && typeof findings.notes === 'string'
            ? findings.notes
            : `${meta.label} Completed`);

    cards.push({
      id: item.id,
      assessmentType: canonical,
      typeLabel: meta.label,
      categoryGroup: meta.group,
      date: item.date,
      timestampMs: tsMs,
      assessedBy: item.assessedBy ?? null,
      clinicId: item.clinicId ?? null,
      headline,
      severityLabel,
      numericScore,
      maxScore: meta.maxScore,
      keyFields,
      recommendations,
    });
  }

  cards.sort((a, b) => b.timestampMs - a.timestampMs);

  // Strictly emit numeric trend series ONLY when >= 2 scored entries exist
  const trendSeries: PatientMentalHealthTrendSeries[] = [];
  for (const type of ['PHQ9', 'GAD7', 'CSSRS'] as const) {
    const pts = [...mentalHealthBuckets[type]].sort(
      (a, b) => a.timestampMs - b.timestampMs
    );
    if (pts.length < 2) continue;
    const latest = pts[pts.length - 1];
    const previous = pts[pts.length - 2];
    trendSeries.push({
      assessmentType: type,
      label: ASSESSMENT_TYPE_META[type].label,
      maxScore: ASSESSMENT_TYPE_META[type].maxScore ?? 27,
      points: pts,
      latestScore: latest.score,
      previousScore: previous.score,
      delta: latest.score - previous.score,
    });
  }

  return { cards, trendSeries };
}
