import type {
  ClinicLabOrderRecord,
  LabOrderStage,
  LabResultObservation,
  LabResultReviewItem,
  LabResultReviewQueryOptions,
  LabResultReviewScope,
  LabResultSource,
  LabResultVerificationState,
} from './clinicService';

/**
 * Pure presentation logic for interoperable lab results and lab-order stages.
 * Kept free of React / React Native imports so it can be unit tested with `bun test`.
 */

/** Semantic tone; the UI maps it to a Badge variant. */
export type StatusTone = 'neutral' | 'info' | 'warning' | 'success' | 'danger' | 'accent';

export interface ResultProvenance {
  sourceLabel: string;
  verificationLabel: string;
  tone: StatusTone;
}

const SOURCE_LABELS: Record<string, string> = {
  ClinicEzLab: 'Clinic EZ Lab',
  ExternalLab: 'External lab',
  PatientUploaded: 'Patient uploaded',
};

/**
 * Provenance badge content for a result. The verification state drives the tone:
 * Rejected is always danger, Verified is success, anything else is an unverified warning.
 */
export function getResultProvenance(source: string, verificationState: string): ResultProvenance {
  const sourceLabel = SOURCE_LABELS[source] ?? humanizeEnum(source);
  if (verificationState === 'Rejected') {
    return { sourceLabel, verificationLabel: 'Rejected', tone: 'danger' };
  }
  if (verificationState === 'Verified') {
    return { sourceLabel, verificationLabel: 'Verified', tone: 'success' };
  }
  return { sourceLabel, verificationLabel: 'Unverified', tone: 'warning' };
}

/** "LabResults" -> "Lab results"; empty input -> "Unknown". */
export function humanizeEnum(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!text) return 'Unknown';
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

export const REVIEW_STATE_OPTIONS: ReadonlyArray<{ value: LabResultVerificationState; label: string }> = [
  { value: 'Unverified', label: 'Unverified' },
  { value: 'Verified', label: 'Verified' },
  { value: 'Rejected', label: 'Rejected' },
];

export const REVIEW_SCOPE_OPTIONS: ReadonlyArray<{ value: LabResultReviewScope; label: string }> = [
  { value: 'mine', label: 'My patients' },
  { value: 'all', label: 'All' },
];

/** Who or what the result came from, for the inbox row. */
export function resultOriginName(item: Pick<LabResultReviewItem, 'source' | 'externalLabName'>): string {
  const name = item.externalLabName?.trim();
  if (item.source === 'ClinicEzLab') return name || SOURCE_LABELS.ClinicEzLab;
  if (item.source === 'PatientUploaded') return name || 'Uploaded by patient';
  return name || 'Unnamed laboratory';
}

/** Only unverified results from outside the Clinic EZ lab can be accepted or rejected. */
export function canReviewResult(item: Pick<LabResultReviewItem, 'source' | 'verificationState'>): boolean {
  return item.verificationState === 'Unverified' && item.source !== 'ClinicEzLab';
}

export const REVIEW_REMARKS_MAX_LENGTH = 1000;

export type ReviewQuickFilter = 'all' | 'panic' | 'external' | 'patient';

export const REVIEW_QUICK_FILTER_OPTIONS: ReadonlyArray<{ value: ReviewQuickFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'panic', label: 'STAT Panic' },
  { value: 'external', label: 'External Lab' },
  { value: 'patient', label: 'Patient Uploaded' },
];

export type ReviewDecisionCheck = { ok: true; remarks?: string } | { ok: false; error: string };

/** Remarks are optional on accept, required (non-blank) on reject, and bounded to 1000 characters. */
export function validateReviewDecision(accepted: boolean, remarks: string): ReviewDecisionCheck {
  const trimmed = remarks.trim();
  if (!accepted && trimmed.length === 0) {
    return { ok: false, error: 'Enter remarks explaining why this result is rejected.' };
  }
  if (trimmed.length > REVIEW_REMARKS_MAX_LENGTH) {
    return {
      ok: false,
      error: `Remarks must be ${REVIEW_REMARKS_MAX_LENGTH} characters or fewer.`,
    };
  }
  return trimmed ? { ok: true, remarks: trimmed } : { ok: true };
}

/** Builds server query options from search text, quick-filter chips, deep-link orderId, and pagination. */
export function buildReviewQueryOptions(params: {
  search?: string;
  quickFilter?: ReviewQuickFilter;
  orderId?: string;
  page?: number;
  pageSize?: number;
}): LabResultReviewQueryOptions {
  const options: LabResultReviewQueryOptions = {};
  const trimmedSearch = params.search?.trim();
  if (trimmedSearch) {
    options.search = trimmedSearch;
  }
  if (params.quickFilter === 'panic') {
    options.panicOnly = true;
  } else if (params.quickFilter === 'external') {
    options.source = 'ExternalLab';
  } else if (params.quickFilter === 'patient') {
    options.source = 'PatientUploaded';
  }
  const trimmedOrderId = params.orderId?.trim();
  if (trimmedOrderId) {
    options.orderId = trimmedOrderId;
  }
  if (params.page && params.page > 0) {
    options.page = params.page;
  }
  if (params.pageSize && params.pageSize > 0) {
    options.pageSize = params.pageSize;
  }
  return options;
}

/**
 * True only when the result actually has a downloadable file stored.
 * Prefers the server's explicit `hasFile` flag and otherwise requires a positive `fileSizeBytes`.
 * Never trusts `fileName` alone, as metadata can exist without binary payload bytes.
 */
export function hasResultAttachment(item: Pick<LabResultReviewItem, 'hasFile' | 'fileSizeBytes'>): boolean {
  if (typeof item.hasFile === 'boolean') {
    return item.hasFile;
  }
  return (
    item.fileSizeBytes !== null &&
    item.fileSizeBytes !== undefined &&
    Number.isFinite(item.fileSizeBytes) &&
    item.fileSizeBytes > 0
  );
}

/** True when a MIME content type represents an inline-previewable raster/vector image. */
export function isImageContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return false;
  return contentType.trim().toLowerCase().startsWith('image/');
}

export type PanicAlertState = 'none' | 'unacknowledged' | 'acknowledged';

/** Distinguishes unacknowledged STAT panic alerts from previously acknowledged critical alerts. */
export function getPanicAlertState(
  item: Pick<LabResultReviewItem, 'hasPanicAlert' | 'panicAcknowledgedAtUtc'>,
): PanicAlertState {
  if (!item.hasPanicAlert) return 'none';
  if (item.panicAcknowledgedAtUtc && item.panicAcknowledgedAtUtc.trim().length > 0) {
    return 'acknowledged';
  }
  return 'unacknowledged';
}

/** Formats an observation's reference interval, preferring explicit `referenceRangeText` over numeric bounds. */
export function formatObservationReferenceRange(
  obs: Pick<LabResultObservation, 'referenceRangeText' | 'referenceRangeLow' | 'referenceRangeHigh' | 'unit'>,
): string {
  const text = obs.referenceRangeText?.trim();
  if (text) return text;
  const hasLow = obs.referenceRangeLow !== null && obs.referenceRangeLow !== undefined && Number.isFinite(obs.referenceRangeLow);
  const hasHigh = obs.referenceRangeHigh !== null && obs.referenceRangeHigh !== undefined && Number.isFinite(obs.referenceRangeHigh);
  const unitSuffix = obs.unit?.trim() ? ` ${obs.unit.trim()}` : '';
  if (hasLow && hasHigh) {
    return `${obs.referenceRangeLow}\u2013${obs.referenceRangeHigh}${unitSuffix}`;
  }
  if (hasLow) {
    return `>= ${obs.referenceRangeLow}${unitSuffix}`;
  }
  if (hasHigh) {
    return `<= ${obs.referenceRangeHigh}${unitSuffix}`;
  }
  return '--';
}

export interface ObservationFlagBadge {
  label: string;
  tone: StatusTone;
}

/** Semantic badge descriptor for an analyte's abnormal or critical panic flag. */
export function getObservationFlagBadge(
  obs: Pick<LabResultObservation, 'abnormalFlag' | 'isCriticalPanic'>,
): ObservationFlagBadge | null {
  const raw = (obs.abnormalFlag ?? '').trim();
  const upper = raw.toUpperCase();
  if (obs.isCriticalPanic || upper === 'HH' || upper === 'LL' || upper === 'CRITICAL' || upper === 'CRIT' || upper === 'PANIC') {
    return { label: 'Critical', tone: 'danger' };
  }
  if (!upper || upper === 'N' || upper === 'NORMAL') {
    return null;
  }
  if (upper === 'H' || upper === 'HIGH') {
    return { label: 'H', tone: 'warning' };
  }
  if (upper === 'L' || upper === 'LOW') {
    return { label: 'L', tone: 'warning' };
  }
  if (upper === 'A' || upper === 'ABNORMAL') {
    return { label: 'Abnormal', tone: 'warning' };
  }
  return { label: raw, tone: 'info' };
}

function formatPrcDisplay(rawPrc: string): string {
  const trimmed = rawPrc.trim();
  if (!trimmed) return '';
  return /^PRC\b/i.test(trimmed) ? trimmed : `PRC ${trimmed}`;
}

/** Formats pathologist sign-off name with PRC license when present. */
export function formatPathologistAttribution(
  item: Pick<LabResultReviewItem, 'verifiedByPathologist' | 'pathologistPrcLicense'>,
): string | null {
  const name = item.verifiedByPathologist?.trim();
  const prc = item.pathologistPrcLicense?.trim();
  if (!name && !prc) return null;
  const prcLabel = prc ? formatPrcDisplay(prc) : '';
  if (name && prcLabel) return `${name} · ${prcLabel}`;
  return name || prcLabel;
}

/** Formats clinic reviewer name with optional PRC license and formatted review timestamp. */
export function formatReviewerAttribution(
  item: Pick<LabResultReviewItem, 'verifiedByName' | 'verifiedByPrc'>,
  formattedTimestamp?: string | null,
): string | null {
  const name = item.verifiedByName?.trim();
  if (!name) return null;
  const parts = [name];
  const prc = item.verifiedByPrc?.trim();
  if (prc) parts.push(formatPrcDisplay(prc));
  const ts = formattedTimestamp?.trim();
  if (ts) parts.push(ts);
  return parts.join(' · ');
}

/** Safely extracts structured observations from a ClinicLabOrderRecord (preferring typed `observations` over JSON fallback). */
export function parseOrderObservations(
  order: Pick<ClinicLabOrderRecord, 'id' | 'observationsJson'> & { observations?: LabResultObservation[] | null },
): LabResultObservation[] {
  if (Array.isArray(order.observations) && order.observations.length > 0) {
    return order.observations;
  }
  const raw = order.observationsJson?.trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const results: LabResultObservation[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const analyteName = String(obj.analyteName ?? obj.AnalyteName ?? obj.name ?? obj.testName ?? '').trim();
      const analyteCode = String(obj.analyteCode ?? obj.AnalyteCode ?? obj.code ?? analyteName).trim();
      const valueText = String(obj.valueText ?? obj.ValueText ?? obj.value ?? obj.result ?? '').trim();
      if (!analyteName && !valueText) continue;
      const numericRaw = obj.numericValue ?? obj.NumericValue;
      const lowRaw = obj.referenceRangeLow ?? obj.ReferenceRangeLow;
      const highRaw = obj.referenceRangeHigh ?? obj.ReferenceRangeHigh;
      const flag = obj.abnormalFlag ?? obj.AbnormalFlag ?? obj.flag;
      const flagUpper = typeof flag === 'string' ? flag.trim().toUpperCase() : '';
      const isCritical = Boolean(
        obj.isCriticalPanic ??
          obj.IsCriticalPanic ??
          obj.isCritical ??
          (flagUpper === 'HH' || flagUpper === 'LL' || flagUpper === 'CRITICAL' || flagUpper === 'PANIC'),
      );
      results.push({
        id: obj.id ? String(obj.id) : null,
        labOrderId: order.id,
        labOrderItemId: obj.labOrderItemId ? String(obj.labOrderItemId) : null,
        loincCode: obj.loincCode || obj.LoincCode ? String(obj.loincCode ?? obj.LoincCode) : null,
        analyteCode: analyteCode || analyteName,
        analyteName: analyteName || analyteCode,
        valueText: valueText || '--',
        numericValue: typeof numericRaw === 'number' && Number.isFinite(numericRaw) ? numericRaw : null,
        unit: obj.unit || obj.Unit ? String(obj.unit ?? obj.Unit) : null,
        referenceRangeLow: typeof lowRaw === 'number' && Number.isFinite(lowRaw) ? lowRaw : null,
        referenceRangeHigh: typeof highRaw === 'number' && Number.isFinite(highRaw) ? highRaw : null,
        referenceRangeText:
          obj.referenceRangeText || obj.ReferenceRangeText || obj.referenceRange
            ? String(obj.referenceRangeText ?? obj.ReferenceRangeText ?? obj.referenceRange)
            : null,
        abnormalFlag: typeof flag === 'string' && flag.trim() ? flag.trim() : null,
        isCriticalPanic: isCritical,
        method: obj.method || obj.Method ? String(obj.method ?? obj.Method) : null,
        remarks: obj.remarks || obj.Remarks ? String(obj.remarks ?? obj.Remarks) : null,
      });
    }
    return results;
  } catch {
    return [];
  }
}

/** Extracts a concise critical analyte summary string for STAT Panic alert banners. */
export function extractPanicCriticalSummary(
  order: Pick<ClinicLabOrderRecord, 'id' | 'criticalFindings' | 'criticalFindingsJson' | 'observationsJson' | 'items' | 'testName'>,
): string | null {
  const direct = order.criticalFindings?.trim();
  if (direct) return direct;

  const criticalJson = order.criticalFindingsJson?.trim();
  if (criticalJson) {
    try {
      const parsed = JSON.parse(criticalJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const parts = parsed
          .map((item: unknown) => {
            if (typeof item === 'string') return item.trim();
            if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              const name = String(obj.analyteName ?? obj.AnalyteName ?? obj.analyte ?? obj.name ?? '').trim();
              const val = String(obj.valueText ?? obj.ValueText ?? obj.value ?? '').trim();
              const unit = String(obj.unit ?? obj.Unit ?? '').trim();
              if (name && val) return `${name}: ${val}${unit ? ` ${unit}` : ''}`;
              return name || val;
            }
            return '';
          })
          .filter(Boolean);
        if (parts.length > 0) return parts.join(' · ');
      }
    } catch {
      // ignore malformed JSON
    }
  }

  const criticalObs = parseOrderObservations(order).filter((o) => o.isCriticalPanic);
  if (criticalObs.length > 0) {
    return criticalObs
      .map((o) => `${o.analyteName}: ${o.valueText}${o.unit ? ` ${o.unit}` : ''}`)
      .join(' · ');
  }

  const testNames = (order.items ?? []).map((i) => i.testName?.trim()).filter(Boolean);
  if (testNames.length > 0) return testNames.join(', ');
  return order.testName?.trim() || null;
}

/** Converts an active STAT panic lab order into a review modal item when no separate inbox row exists. */
export function panicOrderToReviewItem(order: ClinicLabOrderRecord): LabResultReviewItem {
  const firstResult = order.results?.[0];
  const rawSource = firstResult?.source;
  const source: LabResultSource =
    rawSource === 'ClinicEzLab' || rawSource === 'ExternalLab' || rawSource === 'PatientUploaded'
      ? rawSource
      : order.externalLabName?.trim()
        ? 'ExternalLab'
        : 'ClinicEzLab';
  const rawState = firstResult?.verificationState;
  const verificationState: LabResultVerificationState =
    rawState === 'Unverified' || rawState === 'Verified' || rawState === 'Rejected'
      ? rawState
      : source === 'ClinicEzLab'
        ? 'Verified'
        : 'Unverified';
  const testNames = (order.items ?? []).map((i) => i.testName).filter(Boolean);
  if (testNames.length === 0 && order.testName?.trim()) {
    testNames.push(order.testName.trim());
  }
  const observations = parseOrderObservations(order);

  return {
    id: firstResult?.id || order.id,
    labOrderId: order.id,
    orderNumber: order.orderNumber,
    patientId: order.patientId,
    patientName: order.patientName,
    orderedByDoctorName: order.orderedByDoctorName ?? null,
    testNames,
    source,
    verificationState,
    externalLabName: order.externalLabName ?? order.laboratoryName ?? null,
    fileName: null,
    contentType: order.externalReportType ?? null,
    fileSizeBytes: null,
    submittedAtUtc: order.reportReleasedAt || order.panicAlertTriggeredAt || order.orderedAt || order.orderDate,
    hasPanicAlert: Boolean(order.hasCriticalPanicAlert ?? true),
    hasFile: false,
    notes: order.notes ?? null,
    clinicalDiagnosis: order.clinicalDiagnosis ?? null,
    pathologistImpression: order.pathologistImpression ?? null,
    verifiedByPathologist: order.verifiedByPathologist ?? null,
    pathologistPrcLicense: order.pathologistPrcLicense ?? null,
    consultationId: order.consultationId ?? null,
    panicAlertTriggeredAtUtc: order.panicAlertTriggeredAt ?? null,
    panicAcknowledgedAtUtc: order.panicAcknowledgedAt ?? null,
    panicAcknowledgedBy: order.panicAcknowledgedBy ?? null,
    observations: observations.length > 0 ? observations : undefined,
  };
}

/** Merges missing panic/clinical details from an active panic order into a review queue item. */
export function mergeReviewItemWithPanicOrder(
  item: LabResultReviewItem,
  panicOrder?: ClinicLabOrderRecord | null,
): LabResultReviewItem {
  if (!panicOrder || panicOrder.id !== item.labOrderId) return item;
  const parsedObs = item.observations && item.observations.length > 0
    ? item.observations
    : parseOrderObservations(panicOrder);
  return {
    ...item,
    hasPanicAlert: item.hasPanicAlert || Boolean(panicOrder.hasCriticalPanicAlert),
    panicAlertTriggeredAtUtc: item.panicAlertTriggeredAtUtc ?? panicOrder.panicAlertTriggeredAt ?? null,
    panicAcknowledgedAtUtc: item.panicAcknowledgedAtUtc ?? panicOrder.panicAcknowledgedAt ?? null,
    panicAcknowledgedBy: item.panicAcknowledgedBy ?? panicOrder.panicAcknowledgedBy ?? null,
    clinicalDiagnosis: item.clinicalDiagnosis ?? panicOrder.clinicalDiagnosis ?? null,
    notes: item.notes ?? panicOrder.notes ?? null,
    pathologistImpression: item.pathologistImpression ?? panicOrder.pathologistImpression ?? null,
    verifiedByPathologist: item.verifiedByPathologist ?? panicOrder.verifiedByPathologist ?? null,
    pathologistPrcLicense: item.pathologistPrcLicense ?? panicOrder.pathologistPrcLicense ?? null,
    observations: parsedObs.length > 0 ? parsedObs : item.observations,
  };
}

/** Whether a reviewed item still belongs in the list for the active filter. */
export function belongsInReviewFilter(
  item: Pick<LabResultReviewItem, 'verificationState'>,
  filter: LabResultVerificationState,
): boolean {
  return item.verificationState === filter;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// Lab order stage chips
// ---------------------------------------------------------------------------

export interface StageChip {
  label: string;
  tone: StatusTone;
}

const STAGE_CHIPS: Record<LabOrderStage, StageChip> = {
  Issued: { label: 'Issued', tone: 'neutral' },
  Routed: { label: 'Routed to lab', tone: 'neutral' },
  Claimed: { label: 'Claimed by lab', tone: 'neutral' },
  AwaitingPayment: { label: 'Awaiting payment', tone: 'warning' },
  Paid: { label: 'Paid', tone: 'info' },
  SpecimenCollected: { label: 'Specimen collected', tone: 'info' },
  InProcess: { label: 'In process', tone: 'info' },
  ResultFinalized: { label: 'Result finalized', tone: 'accent' },
  ExternalSubmitted: { label: 'External result submitted', tone: 'accent' },
  Reviewed: { label: 'Reviewed', tone: 'success' },
  Rejected: { label: 'Rejected', tone: 'danger' },
  Cancelled: { label: 'Cancelled', tone: 'danger' },
};

/** Chip for a stage; unknown strings from a newer server degrade to a neutral humanized label. */
export function getStageChip(stage: string): StageChip {
  return STAGE_CHIPS[stage as LabOrderStage] ?? { label: humanizeEnum(stage), tone: 'neutral' };
}

/** "PHP 1,250.00"; null when there is no quote. Falls back to a plain number if the currency code is invalid. */
export function formatQuote(amount: number | null | undefined, currency: string | null | undefined): string | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return null;
  const code = (currency ?? '').trim().toUpperCase();
  const number = amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return code ? `${code} ${number}` : number;
}

export interface LabOrderStageDisplay {
  chip: StageChip;
  /** e.g. "PHP 1,250.00" while the order is awaiting payment and a quote exists. */
  quote: string | null;
  laboratoryName: string | null;
  reason: string | null;
}

type StageSource = Pick<
  ClinicLabOrderRecord,
  'stage' | 'stageReason' | 'quotedAmount' | 'quotedCurrency' | 'paymentRequired' | 'laboratoryName'
>;

/** Everything the lab-order list needs to render a stage chip; null for legacy orders without a stage. */
export function describeLabOrderStage(order: StageSource): LabOrderStageDisplay | null {
  if (!order.stage) return null;
  const showQuote = order.stage === 'AwaitingPayment' && order.paymentRequired === true;
  return {
    chip: getStageChip(order.stage),
    quote: showQuote ? formatQuote(order.quotedAmount, order.quotedCurrency) : null,
    laboratoryName: order.laboratoryName?.trim() || null,
    reason: order.stageReason?.trim() || null,
  };
}
