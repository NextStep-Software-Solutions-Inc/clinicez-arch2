import { type SegmentedOption } from '../../ui/SegmentedControl';
import { type ClinicSettingsRecord } from '../../../services/clinicService';
import {
  DEFAULT_CLINIC_BRAND_COLOR,
  HEX_COLOR,
  isUsableAccent,
} from '../../../constants/color';

export type StudioCategory = 'Clinical' | 'Placard' | 'Reports';

export type StudioDocumentType =
  | 'Medical Certificate'
  | 'Electronic Prescription'
  | 'Lab Requisition Slip'
  | 'Clinical Referral Letter'
  | 'Reception QR Placard'
  | 'Daily End-of-Day Report'
  | 'DOH Outpatient Morbidity Report'
  | 'BIR Tax & Discount Audit Report'
  | 'Doctor Shares Settlement'
  | 'Executive Analytics Summary';

export type StudioSignatureMode = 'ESignatureSpecimen' | 'DigitalSealOnly' | 'WetSignature';

export type PaperSize = 'Letter' | 'A4' | 'A5';

export interface StationeryFormValues {
  letterheadHeader: string;
  letterheadSubHeader: string;
  letterheadAddress: string;
  letterheadContact: string;
  dohLicenseToOperate: string;
  accreditationNumber: string;
  primaryLogoUrl: string | null;
  letterheadAccentColorHex: string;
  paperSize: PaperSize;
  letterheadFooter: string;
  defaultApproverName: string;
  defaultApproverTitle: string;
}

export const CATEGORY_OPTIONS: SegmentedOption<StudioCategory>[] = [
  { value: 'Clinical', label: 'Clinical (4)' },
  { value: 'Placard', label: 'Placard (1)' },
  { value: 'Reports', label: 'Reports (5)' },
];

export const CLINICAL_DOC_OPTIONS: SegmentedOption<StudioDocumentType>[] = [
  { value: 'Medical Certificate', label: 'Medical Certificate' },
  { value: 'Electronic Prescription', label: 'Prescription' },
  { value: 'Lab Requisition Slip', label: 'Lab Requisition Slip' },
  { value: 'Clinical Referral Letter', label: 'Clinical Referral Letter' },
];

export const PLACARD_DOC_OPTIONS: SegmentedOption<StudioDocumentType>[] = [
  { value: 'Reception QR Placard', label: 'Reception QR Placard' },
];

export const REPORTS_DOC_OPTIONS: SegmentedOption<StudioDocumentType>[] = [
  { value: 'Daily End-of-Day Report', label: 'Daily EOD' },
  { value: 'DOH Outpatient Morbidity Report', label: 'DOH Morbidity' },
  { value: 'BIR Tax & Discount Audit Report', label: 'BIR Tax Audit' },
  { value: 'Doctor Shares Settlement', label: 'Doctor Shares' },
  { value: 'Executive Analytics Summary', label: 'Analytics' },
];

export const DOC_TYPE_OPTIONS: SegmentedOption<StudioDocumentType>[] = CLINICAL_DOC_OPTIONS;

export const ALL_DOC_TYPE_OPTIONS: SegmentedOption<StudioDocumentType>[] = [
  ...CLINICAL_DOC_OPTIONS,
  ...PLACARD_DOC_OPTIONS,
  ...REPORTS_DOC_OPTIONS,
];

export const SIGNATURE_MODE_OPTIONS: SegmentedOption<StudioSignatureMode>[] = [
  { value: 'ESignatureSpecimen', label: 'Digital E-Signature' },
  { value: 'DigitalSealOnly', label: 'Digital Seal' },
  { value: 'WetSignature', label: 'Wet Signature' },
];

export const PAPER_SIZE_OPTIONS: SegmentedOption<PaperSize>[] = [
  { value: 'Letter', label: 'Letter' },
  { value: 'A4', label: 'A4' },
  { value: 'A5', label: 'A5' },
];

export const DEFAULT_STATUTORY_FOOTER =
  'Valid Philippine Clinical Document. Digitally certified via Clinic EZ in compliance with RA 8792 & RA 10173.';

export function deriveStationeryFormValues(
  record: ClinicSettingsRecord | null | undefined
): StationeryFormValues {
  const docAccent =
    record?.letterheadAccentColorHex ||
    record?.documentAccentColorHex ||
    record?.primaryColorHex ||
    DEFAULT_CLINIC_BRAND_COLOR;
  return {
    letterheadHeader: record?.letterheadHeader || record?.clinicName || '',
    letterheadSubHeader: record?.letterheadSubHeader || '',
    letterheadAddress: record?.letterheadAddress || '',
    letterheadContact: record?.letterheadContact || '',
    dohLicenseToOperate: record?.dohLicenseToOperate || record?.letterheadDohLto || '',
    accreditationNumber: record?.accreditationNumber || '',
    primaryLogoUrl: record?.primaryLogoUrl ?? null,
    letterheadAccentColorHex: docAccent,
    paperSize: ((record?.paperSize as PaperSize) || 'Letter') as PaperSize,
    letterheadFooter: record?.letterheadFooter || DEFAULT_STATUTORY_FOOTER,
    defaultApproverName: record?.defaultApproverName || '',
    defaultApproverTitle: record?.defaultApproverTitle || '',
  };
}

export function getDocOptionsForCategory(
  category: StudioCategory
): SegmentedOption<StudioDocumentType>[] {
  if (category === 'Clinical') return CLINICAL_DOC_OPTIONS;
  if (category === 'Placard') return PLACARD_DOC_OPTIONS;
  return REPORTS_DOC_OPTIONS;
}

export function getPaperDimensionStyle(size: PaperSize): { maxWidth: number; minHeight: number } {
  switch (size) {
    case 'A5':
      return { maxWidth: 480, minHeight: 620 };
    case 'A4':
      return { maxWidth: 620, minHeight: 840 };
    case 'Letter':
    default:
      return { maxWidth: 640, minHeight: 780 };
  }
}

export function getPaperSizeLabel(size: PaperSize): string {
  switch (size) {
    case 'Letter':
      return 'Letter (8.5 × 11 in)';
    case 'A4':
      return 'A4 (210 × 297 mm)';
    case 'A5':
      return 'A5 (148 × 210 mm · Notepad)';
  }
}

export function validateFacilityHeader(header: string): string | null {
  if (!header.trim()) {
    return 'Facility header is required.';
  }
  return null;
}

export function validateAccentHexOnBlur(raw: string): {
  error: string | null;
  normalized: string | null;
} {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed || trimmed === '#') {
    return {
      error: `Enter a 6-digit color code (e.g. ${DEFAULT_CLINIC_BRAND_COLOR}).`,
      normalized: null,
    };
  }
  const normalized = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (!HEX_COLOR.test(normalized)) {
    return {
      error: `Enter a complete 6-digit color code (e.g. ${DEFAULT_CLINIC_BRAND_COLOR}).`,
      normalized: null,
    };
  }
  if (!isUsableAccent(normalized)) {
    return {
      error: 'This color is too light for printed headings. Choose a deeper shade.',
      normalized: null,
    };
  }
  return { error: null, normalized };
}

export function isStationeryDirty(
  form: StationeryFormValues,
  customHexInput: string,
  baseline: StationeryFormValues,
  isNewRecord: boolean
): boolean {
  if (isNewRecord) return true;
  return (
    form.letterheadHeader !== baseline.letterheadHeader ||
    form.letterheadSubHeader !== baseline.letterheadSubHeader ||
    form.letterheadAddress !== baseline.letterheadAddress ||
    form.letterheadContact !== baseline.letterheadContact ||
    form.dohLicenseToOperate !== baseline.dohLicenseToOperate ||
    form.accreditationNumber !== baseline.accreditationNumber ||
    form.primaryLogoUrl !== baseline.primaryLogoUrl ||
    form.letterheadAccentColorHex.toUpperCase() !== baseline.letterheadAccentColorHex.toUpperCase() ||
    customHexInput.toUpperCase() !== baseline.letterheadAccentColorHex.toUpperCase() ||
    form.paperSize !== baseline.paperSize ||
    form.letterheadFooter !== baseline.letterheadFooter ||
    form.defaultApproverName !== baseline.defaultApproverName ||
    form.defaultApproverTitle !== baseline.defaultApproverTitle
  );
}

export function buildStationerySavePayload(
  form: StationeryFormValues,
  resolvedAccentHex: string,
  isPendingFacility: boolean
): Partial<ClinicSettingsRecord> {
  return {
    letterheadHeader: form.letterheadHeader.trim(),
    letterheadSubHeader: form.letterheadSubHeader.trim(),
    letterheadAddress: form.letterheadAddress.trim(),
    letterheadContact: form.letterheadContact.trim(),
    dohLicenseToOperate: form.dohLicenseToOperate.trim(),
    letterheadDohLto: form.dohLicenseToOperate.trim(),
    accreditationNumber: form.accreditationNumber.trim(),
    primaryLogoUrl: form.primaryLogoUrl,
    letterheadAccentColorHex: resolvedAccentHex,
    documentAccentColorHex: resolvedAccentHex,
    paperSize: form.paperSize,
    letterheadFooter: form.letterheadFooter.trim(),
    defaultApproverName: form.defaultApproverName.trim(),
    defaultApproverTitle: form.defaultApproverTitle.trim(),
    ...(isPendingFacility ? { skipPendingVerificationSync: true } : {}),
  };
}

export function createDefaultStationerySettings(): ClinicSettingsRecord {
  return {
    id: 'new',
    tenantId: 'default',
    clinicId: 'default',
    clinicName: 'Primary Care Clinic',
    operatingHours: 'Mon-Fri 8:00 AM - 5:00 PM',
    defaultSlotDurationMinutes: 30,
    queuePrefix: 'Q',
    invoicePrefix: 'INV',
    defaultConsultationFee: 400,
    vatRate: 0.12,
    letterheadHeader: 'PRIMARY CARE MEDICAL CLINIC',
    letterheadSubHeader: 'Ambulatory Outpatient Services',
    letterheadAddress: 'Medical Arts Building, Manila',
    letterheadContact: 'Tel: (02) 8000-0000',
    paperSize: 'Letter',
    letterheadFooter: DEFAULT_STATUTORY_FOOTER,
  };
}
