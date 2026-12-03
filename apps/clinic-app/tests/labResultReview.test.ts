import { describe, expect, test } from 'bun:test';
import {
  belongsInReviewFilter,
  buildReviewQueryOptions,
  canReviewResult,
  describeLabOrderStage,
  extractPanicCriticalSummary,
  formatFileSize,
  formatObservationReferenceRange,
  formatPathologistAttribution,
  formatQuote,
  formatReviewerAttribution,
  getObservationFlagBadge,
  getPanicAlertState,
  getResultProvenance,
  getStageChip,
  hasResultAttachment,
  humanizeEnum,
  isImageContentType,
  mergeReviewItemWithPanicOrder,
  panicOrderToReviewItem,
  parseOrderObservations,
  resultOriginName,
  REVIEW_REMARKS_MAX_LENGTH,
  validateReviewDecision,
} from '../services/labResultReview';
import type { ClinicLabOrderRecord, LabOrderStage, LabResultReviewItem } from '../services/clinicService';

describe('getResultProvenance', () => {
  test('Clinic EZ lab results are verified with a success tone', () => {
    expect(getResultProvenance('ClinicEzLab', 'Verified')).toEqual({
      sourceLabel: 'Clinic EZ Lab',
      verificationLabel: 'Verified',
      tone: 'success',
    });
  });

  test('external lab and patient uploads are unverified warnings', () => {
    expect(getResultProvenance('ExternalLab', 'Unverified')).toEqual({
      sourceLabel: 'External lab',
      verificationLabel: 'Unverified',
      tone: 'warning',
    });
    expect(getResultProvenance('PatientUploaded', 'Unverified')).toEqual({
      sourceLabel: 'Patient uploaded',
      verificationLabel: 'Unverified',
      tone: 'warning',
    });
  });

  test('rejected results are danger regardless of source', () => {
    for (const source of ['ClinicEzLab', 'ExternalLab', 'PatientUploaded']) {
      const result = getResultProvenance(source, 'Rejected');
      expect(result.tone).toBe('danger');
      expect(result.verificationLabel).toBe('Rejected');
    }
  });

  test('an accepted external result becomes verified', () => {
    const result = getResultProvenance('ExternalLab', 'Verified');
    expect(result.sourceLabel).toBe('External lab');
    expect(result.tone).toBe('success');
  });

  test('unknown values degrade gracefully instead of throwing', () => {
    expect(getResultProvenance('FaxMachine', 'Pending')).toEqual({
      sourceLabel: 'Fax machine',
      verificationLabel: 'Unverified',
      tone: 'warning',
    });
  });
});

describe('humanizeEnum', () => {
  test('splits PascalCase and handles empty input', () => {
    expect(humanizeEnum('LabResults')).toBe('Lab results');
    expect(humanizeEnum('in_process')).toBe('In process');
    expect(humanizeEnum('')).toBe('Unknown');
    expect(humanizeEnum(null)).toBe('Unknown');
  });
});

describe('canReviewResult', () => {
  test('only unverified non-ClinicEZ results can be reviewed', () => {
    expect(canReviewResult({ source: 'ExternalLab', verificationState: 'Unverified' })).toBe(true);
    expect(canReviewResult({ source: 'PatientUploaded', verificationState: 'Unverified' })).toBe(true);
    expect(canReviewResult({ source: 'ClinicEzLab', verificationState: 'Unverified' })).toBe(false);
    expect(canReviewResult({ source: 'ExternalLab', verificationState: 'Verified' })).toBe(false);
    expect(canReviewResult({ source: 'ExternalLab', verificationState: 'Rejected' })).toBe(false);
  });
});

describe('validateReviewDecision', () => {
  test('reject requires non-blank remarks', () => {
    expect(validateReviewDecision(false, '').ok).toBe(false);
    expect(validateReviewDecision(false, '   \n').ok).toBe(false);
    expect(validateReviewDecision(false, 'Wrong patient')).toEqual({ ok: true, remarks: 'Wrong patient' });
  });

  test('accept remarks are optional and trimmed', () => {
    expect(validateReviewDecision(true, '')).toEqual({ ok: true });
    expect(validateReviewDecision(true, '  looks fine ')).toEqual({ ok: true, remarks: 'looks fine' });
  });
});

describe('belongsInReviewFilter', () => {
  test('an item leaves the Unverified list once its state changes', () => {
    expect(belongsInReviewFilter({ verificationState: 'Verified' }, 'Unverified')).toBe(false);
    expect(belongsInReviewFilter({ verificationState: 'Unverified' }, 'Unverified')).toBe(true);
  });
});

describe('resultOriginName', () => {
  test('prefers the lab name, with a source-specific fallback', () => {
    expect(resultOriginName({ source: 'ExternalLab', externalLabName: ' Hi-Precision ' })).toBe('Hi-Precision');
    expect(resultOriginName({ source: 'ExternalLab', externalLabName: null })).toBe('Unnamed laboratory');
    expect(resultOriginName({ source: 'PatientUploaded', externalLabName: undefined })).toBe('Uploaded by patient');
    expect(resultOriginName({ source: 'ClinicEzLab', externalLabName: null })).toBe('Clinic EZ Lab');
  });
});

describe('formatFileSize', () => {
  test('formats bytes, KB and MB; blank for missing values', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatFileSize(null)).toBe('');
    expect(formatFileSize(-1)).toBe('');
  });
});

describe('getStageChip', () => {
  test('maps every stage to the agreed tone', () => {
    const expected: Record<LabOrderStage, string> = {
      Issued: 'neutral',
      Routed: 'neutral',
      Claimed: 'neutral',
      AwaitingPayment: 'warning',
      Paid: 'info',
      SpecimenCollected: 'info',
      InProcess: 'info',
      ResultFinalized: 'accent',
      ExternalSubmitted: 'accent',
      Reviewed: 'success',
      Rejected: 'danger',
      Cancelled: 'danger',
    };
    for (const [stage, tone] of Object.entries(expected)) {
      const chip = getStageChip(stage);
      expect(chip.tone).toBe(tone as typeof chip.tone);
      expect(chip.label.length).toBeGreaterThan(0);
    }
  });

  test('an unknown stage from a newer server is neutral with a readable label', () => {
    expect(getStageChip('PendingCourier')).toEqual({ label: 'Pending courier', tone: 'neutral' });
  });
});

describe('formatQuote', () => {
  test('formats amount with currency code and two decimals', () => {
    expect(formatQuote(1250, 'php')).toBe('PHP 1,250.00');
    expect(formatQuote(99.5, null)).toBe('99.50');
  });

  test('no quote when the amount is missing or not finite', () => {
    expect(formatQuote(null, 'PHP')).toBeNull();
    expect(formatQuote(undefined, 'PHP')).toBeNull();
    expect(formatQuote(Number.NaN, 'PHP')).toBeNull();
  });
});

describe('describeLabOrderStage', () => {
  test('legacy orders without a stage render no chip', () => {
    expect(describeLabOrderStage({})).toBeNull();
  });

  test('awaiting payment shows the quote only when payment is required', () => {
    const base = { stage: 'AwaitingPayment' as const, quotedAmount: 800, quotedCurrency: 'PHP', laboratoryName: ' Medilab ' };
    expect(describeLabOrderStage({ ...base, paymentRequired: true })).toEqual({
      chip: { label: 'Awaiting payment', tone: 'warning' },
      quote: 'PHP 800.00',
      laboratoryName: 'Medilab',
      reason: null,
    });
    expect(describeLabOrderStage({ ...base, paymentRequired: false })?.quote).toBeNull();
  });

  test('other stages never show a quote and surface the stage reason', () => {
    const result = describeLabOrderStage({
      stage: 'Rejected',
      stageReason: ' Sample hemolyzed ',
      quotedAmount: 800,
      quotedCurrency: 'PHP',
      paymentRequired: true,
      laboratoryName: null,
    });
    expect(result?.quote).toBeNull();
    expect(result?.laboratoryName).toBeNull();
    expect(result?.reason).toBe('Sample hemolyzed');
    expect(result?.chip.tone).toBe('danger');
  });
});

describe('validateReviewDecision max length', () => {
  test('rejects remarks exceeding 1000 characters', () => {
    const overLimit = 'a'.repeat(REVIEW_REMARKS_MAX_LENGTH + 1);
    const acceptCheck = validateReviewDecision(true, overLimit);
    expect(acceptCheck.ok).toBe(false);
    const rejectCheck = validateReviewDecision(false, overLimit);
    expect(rejectCheck.ok).toBe(false);
    const exactLimit = 'b'.repeat(REVIEW_REMARKS_MAX_LENGTH);
    expect(validateReviewDecision(true, exactLimit)).toEqual({ ok: true, remarks: exactLimit });
  });
});

describe('buildReviewQueryOptions', () => {
  test('maps quick filters, search, orderId, and pagination cleanly', () => {
    expect(buildReviewQueryOptions({ quickFilter: 'all', search: '   ' })).toEqual({});
    expect(buildReviewQueryOptions({ quickFilter: 'panic', search: ' Dela Cruz ', page: 2, pageSize: 25 })).toEqual({
      search: 'Dela Cruz',
      panicOnly: true,
      page: 2,
      pageSize: 25,
    });
    expect(buildReviewQueryOptions({ quickFilter: 'external' })).toEqual({ source: 'ExternalLab' });
    expect(buildReviewQueryOptions({ quickFilter: 'patient', orderId: ' ord-1 ' })).toEqual({
      source: 'PatientUploaded',
      orderId: 'ord-1',
    });
  });
});

describe('hasResultAttachment and isImageContentType', () => {
  test('prefers explicit hasFile boolean and never relies on fileName alone', () => {
    expect(hasResultAttachment({ hasFile: true, fileSizeBytes: null })).toBe(true);
    expect(hasResultAttachment({ hasFile: false, fileSizeBytes: 4096 })).toBe(false);
    expect(hasResultAttachment({ hasFile: undefined, fileSizeBytes: 2048 })).toBe(true);
    expect(hasResultAttachment({ hasFile: undefined, fileSizeBytes: 0 })).toBe(false);
    expect(hasResultAttachment({ hasFile: undefined, fileSizeBytes: null })).toBe(false);
  });

  test('detects image MIME types case-insensitively', () => {
    expect(isImageContentType('image/png')).toBe(true);
    expect(isImageContentType('IMAGE/JPEG')).toBe(true);
    expect(isImageContentType('application/pdf')).toBe(false);
    expect(isImageContentType(null)).toBe(false);
  });
});

describe('getPanicAlertState', () => {
  test('distinguishes none, unacknowledged, and acknowledged panic alerts', () => {
    expect(getPanicAlertState({ hasPanicAlert: false, panicAcknowledgedAtUtc: null })).toBe('none');
    expect(getPanicAlertState({ hasPanicAlert: true, panicAcknowledgedAtUtc: null })).toBe('unacknowledged');
    expect(
      getPanicAlertState({ hasPanicAlert: true, panicAcknowledgedAtUtc: '2026-12-01T10:00:00Z' }),
    ).toBe('acknowledged');
  });
});

describe('observation formatting and flags', () => {
  test('formats explicit referenceRangeText before numeric bounds', () => {
    expect(
      formatObservationReferenceRange({
        referenceRangeText: '3.5 - 5.1 mmol/L',
        referenceRangeLow: 3.5,
        referenceRangeHigh: 5.1,
        unit: 'mmol/L',
      }),
    ).toBe('3.5 - 5.1 mmol/L');
    expect(
      formatObservationReferenceRange({
        referenceRangeText: null,
        referenceRangeLow: 3.5,
        referenceRangeHigh: 5.1,
        unit: 'mmol/L',
      }),
    ).toBe('3.5\u20135.1 mmol/L');
    expect(
      formatObservationReferenceRange({ referenceRangeLow: 60, referenceRangeHigh: null, unit: 'mL/min' }),
    ).toBe('>= 60 mL/min');
    expect(
      formatObservationReferenceRange({ referenceRangeLow: null, referenceRangeHigh: 200, unit: 'mg/dL' }),
    ).toBe('<= 200 mg/dL');
    expect(formatObservationReferenceRange({})).toBe('--');
  });

  test('maps critical panic and H/L abnormal flags accurately', () => {
    expect(getObservationFlagBadge({ isCriticalPanic: true, abnormalFlag: 'H' })).toEqual({
      label: 'Critical',
      tone: 'danger',
    });
    expect(getObservationFlagBadge({ isCriticalPanic: false, abnormalFlag: 'HH' })).toEqual({
      label: 'Critical',
      tone: 'danger',
    });
    expect(getObservationFlagBadge({ isCriticalPanic: false, abnormalFlag: 'H' })).toEqual({
      label: 'H',
      tone: 'warning',
    });
    expect(getObservationFlagBadge({ isCriticalPanic: false, abnormalFlag: 'L' })).toEqual({
      label: 'L',
      tone: 'warning',
    });
    expect(getObservationFlagBadge({ isCriticalPanic: false, abnormalFlag: 'N' })).toBeNull();
    expect(getObservationFlagBadge({ isCriticalPanic: false, abnormalFlag: null })).toBeNull();
  });
});

describe('attributions and panic order adapters', () => {
  test('formats pathologist and reviewer PRC attributions cleanly', () => {
    expect(
      formatPathologistAttribution({ verifiedByPathologist: 'Dr. Elena Cruz', pathologistPrcLicense: '0099123' }),
    ).toBe('Dr. Elena Cruz · PRC 0099123');
    expect(formatPathologistAttribution({ verifiedByPathologist: null, pathologistPrcLicense: null })).toBeNull();
    expect(
      formatReviewerAttribution({ verifiedByName: 'Dr. Jose Reyes', verifiedByPrc: '0123456' }, 'Dec 1, 2026'),
    ).toBe('Dr. Jose Reyes · PRC 0123456 · Dec 1, 2026');
  });

  test('parses order observations, extracts critical summary, and converts panic orders to review items', () => {
    const panicOrder: ClinicLabOrderRecord = {
      id: 'order-panic-1',
      tenantId: 't1',
      clinicId: 'c1',
      orderNumber: 'LAB-2026-0099',
      patientId: 'pat-1',
      patientName: 'Maria Santos',
      orderedByDoctorName: 'Dr. Jose Reyes',
      orderDate: '2026-12-01T08:00:00Z',
      status: 'Completed',
      items: [{ id: 'i1', testName: 'Serum Potassium', category: 'Chemistry', status: 'Completed' }],
      hasCriticalPanicAlert: true,
      panicAlertTriggeredAt: '2026-12-01T09:15:00Z',
      observationsJson: JSON.stringify([
        {
          analyteCode: 'K',
          analyteName: 'Potassium',
          valueText: '6.8',
          unit: 'mmol/L',
          referenceRangeLow: 3.5,
          referenceRangeHigh: 5.1,
          abnormalFlag: 'HH',
          isCriticalPanic: true,
        },
      ]),
      pathologistImpression: 'Severe hyperkalemia; repeat sample ruled out hemolysis.',
      verifiedByPathologist: 'Dr. Elena Cruz',
      pathologistPrcLicense: '0099123',
    };

    const obs = parseOrderObservations(panicOrder);
    expect(obs).toHaveLength(1);
    expect(obs[0].analyteName).toBe('Potassium');
    expect(obs[0].isCriticalPanic).toBe(true);

    expect(extractPanicCriticalSummary(panicOrder)).toBe('Potassium: 6.8 mmol/L');

    const adapted = panicOrderToReviewItem(panicOrder);
    expect(adapted.labOrderId).toBe('order-panic-1');
    expect(adapted.hasPanicAlert).toBe(true);
    expect(adapted.hasFile).toBe(false);
    expect(adapted.observations).toHaveLength(1);
    expect(adapted.verifiedByPathologist).toBe('Dr. Elena Cruz');

    const baseReviewItem: LabResultReviewItem = {
      id: 'res-1',
      labOrderId: 'order-panic-1',
      orderNumber: 'LAB-2026-0099',
      patientId: 'pat-1',
      patientName: 'Maria Santos',
      testNames: ['Serum Potassium'],
      source: 'ExternalLab',
      verificationState: 'Unverified',
      submittedAtUtc: '2026-12-01T09:15:00Z',
      hasPanicAlert: true,
    };
    const merged = mergeReviewItemWithPanicOrder(baseReviewItem, panicOrder);
    expect(merged.observations).toHaveLength(1);
    expect(merged.panicAlertTriggeredAtUtc).toBe('2026-12-01T09:15:00Z');
  });
});
