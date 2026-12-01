import { validateDateString } from '../../ui/ValidatedDateInput';
import type {
  ClinicServiceItem,
  FacilityLicenseStatus,
  StaffMember,
} from '../../../services/clinicService';
import type { ReadinessCheckItem } from '../types';

export interface BuildReadinessChecksInput {
  license: FacilityLicenseStatus | null;
  clinicName: string;
  letterheadAddress: string;
  letterheadContact: string;
  accreditationNumber: string;
  isPhilHealthConfigured: boolean;
  operatingHours: string;
  letterheadDohLto: string;
  dohLtoExpiryDate: string;
  ltoEvidenceObjectKey: string | null;
  staff: StaffMember[];
  services: ClinicServiceItem[];
}

export interface ReadinessChecksResult {
  checks: ReadinessCheckItem[];
  mandatoryChecks: ReadinessCheckItem[];
  passedMandatory: number;
  isFacilityReady: boolean;
  readinessPercent: number;
  savedDohLto: string;
  savedDohLtoExpiry: string;
  hasLtoProof: boolean;
  hasDohLtoOrProof: boolean;
}

/**
 * Validates optional DOH License to Operate (LTO) number format inline.
 * Empty values are allowed when proof-only submission or clearing is used.
 */
export function validateDohLtoNumber(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length < 4) {
    return 'Enter a valid DOH LTO number (at least 4 characters).';
  }
  if (trimmed.length > 64) {
    return 'DOH LTO number must be 64 characters or fewer.';
  }
  if (!/^[A-Za-z0-9\-/.\s]+$/.test(trimmed)) {
    return 'DOH LTO number can only include letters, numbers, hyphens, dots, and slashes.';
  }
  if (!/\d/.test(trimmed)) {
    return 'DOH LTO number must include at least one digit.';
  }
  return null;
}

/**
 * Returns true when a valid YYYY-MM-DD DOH LTO expiry date is strictly in the past.
 */
export function isLtoExpiryPast(raw?: string | null, referenceDate = new Date()): boolean {
  const trimmed = (raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parsed = validateDateString(trimmed, { boundaryMode: 'any' });
  if (!parsed.isValid) return false;

  const year = referenceDate.getFullYear();
  const month = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const day = String(referenceDate.getDate()).padStart(2, '0');
  const todayIso = `${year}-${month}-${day}`;
  return trimmed < todayIso;
}

export function buildReadinessChecks({
  license,
  clinicName,
  letterheadAddress,
  letterheadContact,
  accreditationNumber,
  isPhilHealthConfigured,
  operatingHours,
  letterheadDohLto,
  dohLtoExpiryDate,
  ltoEvidenceObjectKey,
  staff,
  services,
}: BuildReadinessChecksInput): ReadinessChecksResult {
  // 1. License Check
  const hasActiveLicense = Boolean(
    license &&
      license.status === 'Active' &&
      !license.isTampered &&
      (!license.expiresAtUtc || new Date(license.expiresAtUtc) > new Date()) &&
      (license.limits?.maxStaff ?? 0) > 0,
  );

  // 2. Profile Check
  const hasProfile = Boolean(
    clinicName?.trim() && (letterheadAddress?.trim() || letterheadContact?.trim()),
  );

  // 3. Operating Hours Check
  const hasOperatingHours = Boolean(operatingHours && operatingHours.trim().length > 0);

  // 4. DOH LTO Number or Proof Check
  const savedDohLto = letterheadDohLto?.trim() || '';
  const savedDohLtoExpiry = dohLtoExpiryDate?.trim() || '';
  const hasLtoProof = Boolean(ltoEvidenceObjectKey?.trim());
  const hasDohLtoOrProof = Boolean(savedDohLto || hasLtoProof);

  // 5. Doctor with PRC
  const activeDoctors = staff.filter(
    (s) => s.isActive && s.role === 'Doctor' && Boolean(s.prcLicenseNumber?.trim()),
  );
  const hasDoctor = activeDoctors.length > 0;

  // 6. Front Desk or Cashier
  const activeFrontDesk = staff.filter(
    (s) =>
      s.isActive &&
      (s.role === 'Receptionist' || s.role === 'Cashier' || s.role === 'Admin'),
  );
  const hasFrontDesk = activeFrontDesk.length > 0;

  // 7. Fee Schedule & Catalog
  const activeServices = services.filter((s) => s.isActive);
  const hasServices = activeServices.length > 0;

  // 8. PhilHealth (Optional)
  const hasPhilHealth =
    Boolean(accreditationNumber?.trim()) && Boolean(isPhilHealthConfigured);

  // 9. Contact / Official details (Optional)
  const hasOfficialDetails = Boolean(
    letterheadAddress?.trim() && letterheadContact?.trim(),
  );

  const checks: ReadinessCheckItem[] = [
    {
      id: 'license',
      category: 'license',
      title: 'Facility License & Operational Seats',
      description: hasActiveLicense
        ? `Clinic license is active (${license?.planTier} plan, ${license?.limits?.maxStaff ?? 0} seats).`
        : 'A valid facility license is required to activate and run the clinic.',
      status: hasActiveLicense ? 'passed' : 'failed',
      required: true,
      actionLabel: hasActiveLicense ? 'Manage License' : 'Install License Key',
      actionTab: 'license',
    },
    {
      id: 'profile',
      category: 'profile',
      title: 'Clinic Legal Profile & Address',
      description: hasProfile
        ? `Configured as "${clinicName}" with registered facility address.`
        : 'Specify the registered facility name and physical address for prescriptions and official documents.',
      status: hasProfile ? 'passed' : 'failed',
      required: true,
      actionLabel: 'Configure Profile',
      actionTab: 'general',
    },
    {
      id: 'hours',
      category: 'profile',
      title: 'Clinic Operating Hours & Schedule',
      description: hasOperatingHours
        ? `Configured schedule: "${operatingHours.trim()}".`
        : 'Weekly operating hours and clinic schedule must be configured before admitting patients and publishing.',
      status: hasOperatingHours ? 'passed' : 'failed',
      required: true,
      actionLabel: hasOperatingHours ? 'Edit Hours' : 'Set Operating Hours',
      actionTab: 'general',
    },
    {
      id: 'dohLto',
      category: 'directory',
      title: 'DOH License to Operate (LTO) & Proof',
      description: hasDohLtoOrProof
        ? [
            savedDohLto ? `LTO No. ${savedDohLto}` : null,
            savedDohLtoExpiry ? `Expires ${savedDohLtoExpiry}` : null,
            hasLtoProof ? 'LTO proof document uploaded' : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : 'Enter a DOH LTO number or upload an LTO proof document (PDF, JPEG, or PNG) for directory verification.',
      status: hasDohLtoOrProof ? 'passed' : 'failed',
      required: true,
      actionLabel: hasLtoProof ? 'Replace LTO Proof' : 'Upload LTO Proof',
      actionTab: 'documents',
    },
    {
      id: 'doctor',
      category: 'staff',
      title: 'Attending Physician / Doctor with PRC',
      description: hasDoctor
        ? `${activeDoctors.length} doctor(s) on roster with PRC license numbers.`
        : 'Philippine regulatory compliance requires at least one registered physician with a valid PRC license.',
      status: hasDoctor ? 'passed' : 'failed',
      required: true,
      actionLabel: '+ Add Doctor',
      actionTab: 'staff',
    },
    {
      id: 'frontdesk',
      category: 'staff',
      title: 'Front Desk / Cashier Operations',
      description: hasFrontDesk
        ? `${activeFrontDesk.length} front-desk, cashier, or admin staff assigned to coordinate queues and billing.`
        : 'At least one receptionist or cashier is required to handle patient check-in and issue receipts.',
      status: hasFrontDesk ? 'passed' : 'failed',
      required: true,
      actionLabel: '+ Add Front Desk',
      actionTab: 'staff',
    },
    {
      id: 'catalog',
      category: 'services',
      title: 'Fee Schedule & Clinical Services',
      description: hasServices
        ? `${activeServices.length} billable service(s) and consultation fees active in catalog.`
        : 'Define standard outpatient consultation fees and clinical procedures before admitting patients.',
      status: hasServices ? 'passed' : 'failed',
      required: true,
      actionLabel: '+ Add Services',
      actionTab: 'services',
    },
    {
      id: 'philhealth',
      category: 'philhealth',
      title: 'PhilHealth YAKAP Accreditation',
      description: hasPhilHealth
        ? `Accreditation number ${accreditationNumber} configured for YAKAP primary care benefits.`
        : Boolean(accreditationNumber?.trim())
        ? `Accreditation number ${accreditationNumber} entered, but PhilHealth credentials are still pending configuration.`
        : 'Configure your DOH/PhilHealth accreditation code to submit Yakap claims (optional for private clinics).',
      status: hasPhilHealth ? 'passed' : 'warning',
      required: false,
      actionLabel: 'Configure Accreditation',
      actionTab: 'philhealth',
    },
    {
      id: 'legal',
      category: 'legal',
      title: 'Official Letterhead & Contact Info',
      description: hasOfficialDetails
        ? 'Letterhead headers and official contact channels are populated.'
        : 'Add phone numbers, email, and printed receipt header details.',
      status: hasOfficialDetails ? 'passed' : 'warning',
      required: false,
      actionLabel: 'Edit Letterhead',
      actionTab: 'general',
    },
  ];

  const mandatoryChecks = checks.filter((c) => c.required);
  const passedMandatory = mandatoryChecks.filter((c) => c.status === 'passed').length;
  const isFacilityReady = passedMandatory === mandatoryChecks.length;
  const readinessPercent = Math.round(
    (checks.filter((c) => c.status === 'passed').length / checks.length) * 100,
  );

  return {
    checks,
    mandatoryChecks,
    passedMandatory,
    isFacilityReady,
    readinessPercent,
    savedDohLto,
    savedDohLtoExpiry,
    hasLtoProof,
    hasDohLtoOrProof,
  };
}
