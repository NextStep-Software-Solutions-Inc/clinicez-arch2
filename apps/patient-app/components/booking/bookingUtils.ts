import type {
  ClinicBookingCapabilitiesDto,
  DirectoryClinicDto,
  DirectoryDoctorDto,
} from '../../services/api/homeApi';
import type { AvailableSlot } from '../../services/appointments/types';
import { formatDoctorDisplayName } from '../appointments/prepGuideModel';

export { formatDoctorDisplayName };

export type BookingRouteParams =
  | {
      clinicId?: string;
      providerId?: string;
      practitionerId?: string;
      providerName?: string;
      serviceId?: string;
      reason?: string;
    }
  | undefined;

export type BookingStep = 1 | 2 | 3 | 4;
export type BookingFlowStep = 1 | 2 | 3 | 4 | 5;
export type ConsultationMode = 'in_person' | 'telehealth';
export type TimeOfDayPeriod = 'morning' | 'afternoon' | 'evening';
export type DoctorSortMode = 'availability' | 'name';
export type ClinicSortMode = 'availability' | 'name';

function resolveDoctorClinicStatus(
  doctor: DirectoryDoctorDto,
  clinicsById?: ReadonlyMap<string, DirectoryClinicDto>,
): { isOnline: boolean; isUnlocked: boolean } {
  const clinic = clinicsById?.get(doctor.clinicId);
  const isOnline =
    clinic?.isClinicOnline !== false && doctor.clinicIsOnline !== false;
  const isUnlocked = !(clinic?.isGated && !clinic.isUnlocked);
  return { isOnline, isUnlocked };
}

function resolveEarliestAvailabilityMs(doctor: DirectoryDoctorDto): number {
  let earliest = Number.POSITIVE_INFINITY;
  const candidates = [
    doctor.nextAvailableAt,
    ...(doctor.affiliations?.map((a) => (a.supportsAppointments ? a.nextAvailableAt : null)) ?? []),
  ];
  for (const iso of candidates) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!Number.isNaN(ms) && ms < earliest) {
      earliest = ms;
    }
  }
  return earliest;
}

function resolveWeeklySlotCoverageCount(doctor: DirectoryDoctorDto): number {
  if (!doctor.affiliations || doctor.affiliations.length === 0) return 0;
  return doctor.affiliations.reduce(
    (max, aff) => Math.max(max, aff.availabilities?.length ?? 0),
    0,
  );
}

/** Strips physician honorific prefixes so `Name` sort matches rendered alphabetical order. */
export function normalizeDoctorNameForSort(name: string | null | undefined): string {
  return (name ?? '')
    .trim()
    .replace(/^(?:m\.?d\.?|dra?\.?)\s+(?=\S)/i, '')
    .trim();
}

/**
 * Canonical doctor ordering shared between initial flow pre-selection and Step 1 display list.
 */
export function sortBookingDoctors(
  doctors: DirectoryDoctorDto[],
  sortBy: DoctorSortMode,
  clinicsById?: ReadonlyMap<string, DirectoryClinicDto>,
): DirectoryDoctorDto[] {
  const copy = [...doctors];
  if (sortBy === 'availability') {
    return copy.sort((a, b) => {
      const aClinic = resolveDoctorClinicStatus(a, clinicsById);
      const bClinic = resolveDoctorClinicStatus(b, clinicsById);

      const aReady = a.clinicSupportsAppointments && aClinic.isOnline && aClinic.isUnlocked;
      const bReady = b.clinicSupportsAppointments && bClinic.isOnline && bClinic.isUnlocked;
      if (aReady !== bReady) return aReady ? -1 : 1;

      if (a.clinicSupportsAppointments !== b.clinicSupportsAppointments) {
        return a.clinicSupportsAppointments ? -1 : 1;
      }

      const aMs = resolveEarliestAvailabilityMs(a);
      const bMs = resolveEarliestAvailabilityMs(b);
      if (aMs !== bMs) return aMs - bMs;

      const aCoverage = resolveWeeklySlotCoverageCount(a);
      const bCoverage = resolveWeeklySlotCoverageCount(b);
      if (aCoverage !== bCoverage) return bCoverage - aCoverage;

      if (a.isVerified !== b.isVerified) return a.isVerified ? -1 : 1;

      return normalizeDoctorNameForSort(a.name).localeCompare(
        normalizeDoctorNameForSort(b.name),
        undefined,
        { sensitivity: 'base' },
      );
    });
  }

  return copy.sort((a, b) =>
    normalizeDoctorNameForSort(a.name).localeCompare(
      normalizeDoctorNameForSort(b.name),
      undefined,
      { sensitivity: 'base' },
    ),
  );
}

/** Returns unique bookable doctors belonging to or affiliated with a clinic. */
export function getClinicDoctors(
  clinicId: string,
  doctors: DirectoryDoctorDto[],
): DirectoryDoctorDto[] {
  if (!clinicId) return [];
  const seen = new Set<string>();
  const result: DirectoryDoctorDto[] = [];
  for (const doc of doctors) {
    const isPrimary = doc.clinicId === clinicId;
    const isAffiliated = Boolean(doc.affiliations?.some((a) => a.clinicId === clinicId));
    if (!isPrimary && !isAffiliated) continue;
    const key = doc.practitionerId ?? doc.id;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(doc);
  }
  return result;
}

/** Returns specialty strings for a doctor at a specific clinic (or overall primary specialty). */
function getDoctorClinicSpecialty(doc: DirectoryDoctorDto, clinicId: string): string {
  const aff = doc.affiliations?.find((a) => a.clinicId === clinicId);
  return aff?.localSpecialty || doc.specialty || 'General Practice';
}

/** Checks whether a clinic (or any of its doctors) offers the selected specialty filter. */
export function clinicMatchesSpecialty(
  clinic: DirectoryClinicDto,
  clinicDoctors: DirectoryDoctorDto[],
  specialty: string,
): boolean {
  if (!specialty || specialty === 'all') return true;
  if (clinicDoctors.length > 0) {
    return clinicDoctors.some((d) => getDoctorClinicSpecialty(d, clinic.id) === specialty);
  }
  return (clinic.primarySpecialty || 'General Practice') === specialty;
}

/** Checks whether a clinic or any of its doctors matches a free-text search query. */
export function clinicMatchesSearch(
  clinic: DirectoryClinicDto,
  clinicDoctors: DirectoryDoctorDto[],
  query: string,
): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  if (
    clinic.name.toLowerCase().includes(trimmed) ||
    (clinic.address ?? '').toLowerCase().includes(trimmed) ||
    (clinic.primarySpecialty ?? '').toLowerCase().includes(trimmed) ||
    clinic.tags.some((t) => t.toLowerCase().includes(trimmed))
  ) {
    return true;
  }
  return clinicDoctors.some(
    (d) =>
      d.name.toLowerCase().includes(trimmed) ||
      d.specialty.toLowerCase().includes(trimmed) ||
      Boolean(
        d.affiliations?.some(
          (a) =>
            a.clinicId === clinic.id &&
            (a.localSpecialty.toLowerCase().includes(trimmed) ||
              a.clinicName.toLowerCase().includes(trimmed) ||
              (a.clinicAddress ?? '').toLowerCase().includes(trimmed)),
        ),
      ),
  );
}

/** Canonical clinic ordering: online/bookable clinics with doctors first, then earliest slot / doctor count / name. */
export function sortBookingClinics(
  clinics: DirectoryClinicDto[],
  sortBy: ClinicSortMode,
  doctorCountByClinic?: ReadonlyMap<string, number>,
): DirectoryClinicDto[] {
  const copy = [...clinics];
  if (sortBy === 'name') {
    return copy.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  return copy.sort((a, b) => {
    const aUnlocked = !(a.isGated && !a.isUnlocked);
    const bUnlocked = !(b.isGated && !b.isUnlocked);
    const aOnline = a.isClinicOnline !== false;
    const bOnline = b.isClinicOnline !== false;
    const aCount = doctorCountByClinic?.get(a.id) ?? 0;
    const bCount = doctorCountByClinic?.get(b.id) ?? 0;

    const aReady = a.supportsAppointments && aOnline && aUnlocked && aCount > 0;
    const bReady = b.supportsAppointments && bOnline && bUnlocked && bCount > 0;
    if (aReady !== bReady) return aReady ? -1 : 1;

    if ((aCount > 0) !== (bCount > 0)) return aCount > 0 ? -1 : 1;
    if (aOnline !== bOnline) return aOnline ? -1 : 1;
    if (a.supportsAppointments !== b.supportsAppointments) {
      return a.supportsAppointments ? -1 : 1;
    }

    const aMs = a.nextAvailableAt ? Date.parse(a.nextAvailableAt) : Number.POSITIVE_INFINITY;
    const bMs = b.nextAvailableAt ? Date.parse(b.nextAvailableAt) : Number.POSITIVE_INFINITY;
    const normAMs = Number.isNaN(aMs) ? Number.POSITIVE_INFINITY : aMs;
    const normBMs = Number.isNaN(bMs) ? Number.POSITIVE_INFINITY : bMs;
    if (normAMs !== normBMs) return normAMs - normBMs;

    if (aCount !== bCount) return bCount - aCount;

    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

/** Formats local Date as yyyy-MM-dd for Manila calendar slot cache lookups. */
export function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Shifts an HH:mm time string by deltaMinutes and formats as 12h AM/PM display time. */
export function shiftSlotTime(rawTime: string | undefined, deltaMinutes: number): string {
  const parts = (rawTime || '10:30').split(':');
  const hour = parseInt(parts[0] || '10', 10);
  const min = parseInt(parts[1] || '30', 10);
  if (Number.isNaN(hour) || Number.isNaN(min)) return rawTime || '';
  const totalMinutes = (hour * 60 + min + deltaMinutes + 24 * 60) % (24 * 60);
  const nextHour24 = Math.floor(totalMinutes / 60);
  const nextMin = totalMinutes % 60;
  const period = nextHour24 >= 12 ? 'PM' : 'AM';
  const displayHour = nextHour24 > 12 ? nextHour24 - 12 : nextHour24 === 0 ? 12 : nextHour24;
  return `${displayHour}:${nextMin < 10 ? '0' : ''}${nextMin} ${period}`;
}

/** Classifies a slot into morning (<12:00), afternoon (12:00-16:59), or evening (>=17:00). */
export function classifySlotPeriod(slot: AvailableSlot): TimeOfDayPeriod {
  const raw = (slot.period || '').toLowerCase();
  if (raw === 'morning' || raw === 'afternoon' || raw === 'evening') {
    return raw;
  }
  const hour = parseInt(slot.time.split(':')[0] || '10', 10);
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export const BOOKING_VISIT_REASON_OPTIONS: Array<{
  key: string;
  label: string;
  icon: 'stethoscope' | 'heartPulse' | 'refresh' | 'shieldCheck';
}> = [
  { key: 'RoutineCheckup', label: 'Routine Checkup', icon: 'stethoscope' },
  { key: 'AcuteIllnessConsultation', label: 'Acute Illness Consultation', icon: 'heartPulse' },
  { key: 'ChronicDiseaseFollowUp', label: 'Chronic Disease Follow-Up', icon: 'refresh' },
  { key: 'PreventiveHealthAssessment', label: 'Preventive Health Assessment', icon: 'shieldCheck' },
];

export interface MembershipRestrictionState {
  isRestricted: boolean;
  membershipStatus: string | null;
  reason: string | null;
}

export function resolveMembershipRestriction(
  clinic?: DirectoryClinicDto | null,
  capabilities?: ClinicBookingCapabilitiesDto | null,
  targetClinicId?: string,
): MembershipRestrictionState {
  const effectiveClinicId = targetClinicId ?? clinic?.id ?? capabilities?.clinicId;
  const matchingCapabilities =
    capabilities && (!effectiveClinicId || capabilities.clinicId === effectiveClinicId)
      ? capabilities
      : null;

  const isLockedByCapabilities = Boolean(
    matchingCapabilities?.isGated && !matchingCapabilities.isUnlocked,
  );
  const isLockedByClinic = Boolean(
    clinic && (!effectiveClinicId || clinic.id === effectiveClinicId) && clinic.isGated && !clinic.isUnlocked,
  );
  const isRestricted = isLockedByCapabilities || isLockedByClinic;
  const membershipStatus = matchingCapabilities?.membershipStatus ?? null;

  if (!isRestricted) {
    return { isRestricted: false, membershipStatus, reason: null };
  }

  const clinicName = clinic?.name || 'this clinic';
  const defaultReason =
    membershipStatus === 'Pending'
      ? `Your membership request at ${clinicName} is still pending approval. You cannot view schedules or book appointments until approved.`
      : membershipStatus === 'Rejected'
        ? `Your membership request at ${clinicName} was declined. Please contact the clinic or use a valid invite code first.`
        : `You cannot book an appointment at ${clinicName} because you are not a member yet. Please join this clinic first to unlock doctor schedules.`;

  return {
    isRestricted: true,
    membershipStatus,
    reason: matchingCapabilities?.unavailableReason || defaultReason,
  };
}

export function doctorHasTelehealthTag(
  doctor: DirectoryDoctorDto,
  clinic?: DirectoryClinicDto | null,
  capabilities?: ClinicBookingCapabilitiesDto | null,
): boolean {
  if (capabilities && capabilities.clinicId === (clinic?.id ?? doctor.clinicId)) {
    return Boolean(capabilities.supportsTeleconsult);
  }
  if (clinic && typeof clinic.supportsTeleconsult === 'boolean') {
    return clinic.supportsTeleconsult;
  }
  return doctor.tags.some((tag) => tag.toLowerCase().includes('telehealth'));
}

export function formatPesoAmount(amount: number): string {
  return `₱${amount.toFixed(2)}`;
}

/** Formats text with a center ellipsis (`…`) when exceeding maxChars for Web single-line titles. */
export function formatMiddleEllipsis(text: string, maxChars = 26): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const keep = Math.max(6, Math.floor((maxChars - 1) / 2));
  return `${trimmed.slice(0, keep).trimEnd()}…${trimmed.slice(-keep).trimStart()}`;
}
