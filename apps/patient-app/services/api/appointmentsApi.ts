import { z } from 'zod';
import { api, ApiError } from './apiClient';
import { appointmentStatusSchema } from './wireEnums';

// ── Schemas ───────────────────────────────────────────────────────────────────

const clinicProviderSnapshotSchema = z.object({
    id: z.string(),
    name: z.string(),
    specialty: z.string().nullish(),
    avatarUrl: z.string().nullish(),
});
export type ClinicProviderSnapshot = z.infer<typeof clinicProviderSnapshotSchema>;

export const remoteAppointmentSchema = z.object({
    id: z.string(),
    clinicId: z.string(),
    clinicName: z.string(),
    provider: clinicProviderSnapshotSchema,
    serviceType: z.string().nullish(),
    /** ISO-8601 UTC */
    scheduledAt: z.string(),
    durationMinutes: z.number(),
    /** PascalCase member name: Pending | Confirmed | Cancelled | Completed | NoShow | ActionRequired */
    status: appointmentStatusSchema,
    notes: z.string().nullish(),
    subject: z.string().nullish(),
    chiefComplaint: z.string().nullish(),
    clinicalAssessment: z.string().nullish(),
    doctorPlan: z.string().nullish(),
    prescriptionsSummary: z.string().nullish(),
    prescriptionPublicVerificationUrl: z.string().nullish(),
    appointmentType: z.string().nullish(),
    isTeleconsult: z.boolean().nullish(),
    callId: z.string().nullish(),
    paymentPolicy: z.string().nullish(),
    paymentStatus: z.string().nullish(),
    draftId: z.string().nullish(),
    isTimeSlotUnassigned: z.boolean().nullish(),
    clinicAddress: z.string().nullish(),
    clinicLogoUrl: z.string().nullish(),
    checkedInAt: z.string().nullish(),
});
export type RemoteAppointment = z.infer<typeof remoteAppointmentSchema>;

export const clinicAppointmentsResultSchema = z.object({
    items: z.array(remoteAppointmentSchema),
    totalCount: z.number(),
});
export type ClinicAppointmentsResult = z.infer<typeof clinicAppointmentsResultSchema>;

// ── API function ──────────────────────────────────────────────────────────────

/**
 * Fetches appointments directly from the PatientApp backend.
 */
export async function fetchAppointmentsLive(
    getToken: () => Promise<string | null>,
    patientId: string,
): Promise<ClinicAppointmentsResult> {
    const data = await api.get<unknown>(getToken, `/patients/${patientId}/appointments`);
    return clinicAppointmentsResultSchema.parse(data);
}
export interface LiveAvailableSlot {
    id: string;
    time: string;
    displayTime: string;
    period: 'morning' | 'afternoon' | 'evening';
    available: boolean;
}

export interface LiveAvailableSlotsResponse {
    date: string;
    slots: LiveAvailableSlot[];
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

export async function fetchAvailableSlotsLive(
    getToken: () => Promise<string | null>,
    clinicId: string,
    providerId: string,
    date: string,
    forPatientId?: string,
    signal?: AbortSignal,
): Promise<LiveAvailableSlotsResponse> {
    const token = await getToken().catch(() => null);
    const withPatientContext = Boolean(token && forPatientId);
    const params = new URLSearchParams({ date });
    if (withPatientContext && forPatientId) {
        params.set('forPatientId', forPatientId);
    }
    try {
        return await api.get<LiveAvailableSlotsResponse>(
            () => Promise.resolve(token),
            `/clinics/${clinicId}/providers/${providerId}/slots?${params}`,
            { signal },
        );
    } catch (err) {
        // Public clinic slot endpoint allows anonymous queries when stale/unlinked patient context is rejected
        if (withPatientContext && err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            const publicParams = new URLSearchParams({ date });
            return api.get<LiveAvailableSlotsResponse>(
                () => Promise.resolve(null),
                `/clinics/${clinicId}/providers/${providerId}/slots?${publicParams}`,
                { signal },
            );
        }
        throw err;
    }
}

export async function rescheduleAppointmentLive(
    getToken: () => Promise<string | null>,
    patientId: string,
    appointmentId: string,
    scheduledAt: string,
    reason: string,
    isTimeSlotUnassigned = false,
): Promise<RemoteAppointment> {
    const data = await api.post<unknown>(
        getToken,
        `/patients/${patientId}/appointments/${appointmentId}/reschedule`,
        { scheduledAt, reason, isTimeSlotUnassigned },
    );
    return remoteAppointmentSchema.parse(data);
}

export async function cancelAppointmentLive(
    getToken: () => Promise<string | null>,
    patientId: string,
    appointmentId: string,
    reason?: string,
): Promise<RemoteAppointment> {
    const data = await api.post<unknown>(
        getToken,
        `/patients/${patientId}/appointments/${appointmentId}/cancel`,
        { reason },
    );
    return remoteAppointmentSchema.parse(data);
}

export interface CheckInAppointmentResult {
    appointmentId: string;
    checkedInAt: string;
    queueNumber?: string;
    kioskPassCode?: string;
    status: string;
}

export async function checkInAppointmentLive(
    getToken: () => Promise<string | null>,
    patientId: string,
    appointmentId: string,
): Promise<CheckInAppointmentResult> {
    const data = await api.post<CheckInAppointmentResult>(
        getToken,
        `/patients/${patientId}/appointments/${appointmentId}/check-in`,
        {},
    );
    return data;
}


