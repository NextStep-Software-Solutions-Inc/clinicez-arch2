// ─────────────────────────────────────────────────────────────────────────────
// Appointments Feature — TypeScript Types
// ─────────────────────────────────────────────────────────────────────────────

export type AppointmentStatus =
    | 'confirmed'
    | 'pending'
    | 'canceled'
    | 'action_required'
    | 'completed'
    | 'no_show';

export interface AffiliatedClinic {
    id: string;
    name: string;
    logoUrl?: string | null;
    coverImageUrl?: string | null;
    address: string;
}

export interface ProviderSnapshot {
    id: string;
    name: string;
    specialty: string;
    avatarUrl?: string | null;
    bio?: string | null;
    credentials: string[];
    affiliatedClinics: AffiliatedClinic[];
    rating: number;  // 0–5, one decimal place
}

export interface ClinicSnapshot {
    id: string;
    name: string;
    address: string;
    logoUrl?: string | null;
    coverImageUrl?: string | null;
    phoneNumber?: string | null;
    latitude?: number | null;
    longitude?: number | null;
}

export interface AttachedDocument {
    id: string;
    name: string;
    uploadedAt: string;  // ISO-8601
    sizeBytes: number;
    mimeType: string;
    uploadedBy: 'patient' | 'clinic';
}

export interface AppointmentItem {
    id: string;
    draftId?: string | null;
    patientId: string;
    clinic: ClinicSnapshot;
    provider: ProviderSnapshot;
    serviceType: string;
    scheduledAt: string;          // ISO-8601 datetime
    durationMinutes: number;
    isTimeSlotUnassigned?: boolean;
    checkedInAt?: string | null;
    status: AppointmentStatus;
    subject?: string | null;         // optional visit subject/title set by patient
    chiefComplaint?: string | null;  // main reason for the visit (patient-entered)
    notes?: string | null;           // additional notes
    attachedDocuments: AttachedDocument[];
    cachedAt: string;             // ISO-8601
    // Payment / invoicing
    paymentStatus?: 'unpaid' | 'paid' | 'waived' | null;
    paymentDueAt?: string | null; // ISO-8601
    invoiceAmount?: number | null; // in local currency
    currency?: string;            // e.g. 'PHP'

    // Clinical Visit Summary & Sealed Care Plan from Clinic EMR
    clinicalAssessment?: string | null;
    doctorPlan?: string | null;
    prescriptionsSummary?: string | null;
    prescriptionPublicVerificationUrl?: string | null;

    // Teleconsultation metadata
    appointmentType?: string | null;
    isTeleconsult?: boolean;
    callId?: string | null;
    teleconsultPaymentPolicy?: 'Prepaid' | 'Postpaid' | 'Exempt' | string | null;
    teleconsultPaymentStatus?: string | null;
}

export interface AppointmentsApiResponse {
    appointments: AppointmentItem[];
    fetchedAt: string;  // ISO-8601
}

// ── Booking Wizard Types ──────────────────────────────────────────────────────

export interface AvailableSlot {
    id: string;
    time: string;                         // e.g. "09:00"
    displayTime: string;                   // e.g. "9:00 AM"
    period: 'morning' | 'afternoon' | 'evening';
    available: boolean;
}

export interface AvailableSlotsResponse {
    date: string;                         // YYYY-MM-DD
    slots: AvailableSlot[];
    isClinicOnline?: boolean;
    isOnlineBookingEnabled?: boolean;
    isGated?: boolean;
    isUnlocked?: boolean;
    membershipStatus?: string | null;
    unavailableReason?: string | null;
    supportsTeleconsult?: boolean;
    defaultSlotDurationMinutes?: number;
    maxActiveBookingsPerPatient?: number;
    maxAdvanceBookingDays?: number;
    doctorIsOnDuty?: boolean;
    nonAvailabilityReason?: string | null;
    activeGlobalBookings?: number | null;
    maxGlobalBookings?: number | null;
    activeClinicBookings?: number | null;
    canBookAtClinic?: boolean;
    limitReason?: string | null;
}

export interface BookingServiceOption {
    id: string;
    name: string;
    description?: string | null;
    durationMinutes: number;
    price?: number | null;   // null or 0 means free; positive = fee in local currency
    currency?: string;       // e.g. 'PHP'
}

export interface BookingProviderOption {
    id: string;
    name: string;
    specialty: string;
    avatarUrl?: string | null;
}

export type WizardStep = 1 | 2 | 3 | 4 | 5;

export interface BookingWizardState {
    step: WizardStep;
    clinicId: string;
    clinicName: string;
    service: BookingServiceOption | null;
    provider: BookingProviderOption | null;
    skipProvider: boolean;
    date: string;             // YYYY-MM-DD
    slotId: string;
    skipSchedule: boolean;
    subject: string;          // optional visit subject/title
    chiefComplaint: string;   // required
    notes: string;            // optional additional notes
    consentPrivacy: boolean;
    consentTerms: boolean;
    attachedFileIds: string[];
}

// ── Navigation param lists ────────────────────────────────────────────────────

import type { StaticScreenProps } from '@react-navigation/native';

export type AppointmentDetailParams = { appointmentId: string };
export type ProviderProfileParams = { providerData: ProviderSnapshot };
export type BookingDraftParams = { clinicId?: string } | undefined;
export type RescheduleParams = { appointmentId: string; clinicId: string; currentScheduledAt: string };

export type AppointmentDetailScreenProps = StaticScreenProps<AppointmentDetailParams>;
export type ProviderProfileScreenProps = StaticScreenProps<ProviderProfileParams>;
export type BookingDraftScreenProps = StaticScreenProps<BookingDraftParams>;
export type RescheduleScreenProps = StaticScreenProps<RescheduleParams>;
