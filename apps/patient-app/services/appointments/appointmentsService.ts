// ─────────────────────────────────────────────────────────────────────────────
// Appointments Service
// Orchestrates: mock API calls → SQLite cache reads/writes.
// The UI should always call fetchAppointments() — it attempts the live API and
// falls back to the SQLite cache on failure, returning an isFromCache flag.
// ─────────────────────────────────────────────────────────────────────────────

import { eq, desc, and, inArray } from 'drizzle-orm';
import NetInfo from '@react-native-community/netinfo';
import type { ExpoSQLiteDatabase } from 'drizzle-orm/expo-sqlite';
import { appointments } from '@db/schema/appointments';
import { bookingDrafts } from '@db/schema/bookingDrafts';
import { clinics } from '@db/schema/clinics';
// No mock imports
import { getClinicDetailOnline, listClinics } from '../discovery/discoveryService';
import {
    fetchAppointmentsLive,
    fetchAvailableSlotsLive,
    rescheduleAppointmentLive,
    cancelAppointmentLive,
    checkInAppointmentLive,
} from '../api/appointmentsApi';
import type { RemoteAppointment } from '../api/appointmentsApi';
import { safeRun } from '@shared/safe';
import { localAppointmentStatus } from './statusMap';
import { getManilaTimeParts } from './slotUtils';
import { isConcreteProviderName } from '../../components/appointments/prepGuideModel';
import type {
    AppointmentItem,
    AvailableSlotsResponse,
    BookingServiceOption,
    BookingProviderOption,
} from './types';

export interface FetchAppointmentsResult {
    items: AppointmentItem[];
    isFromCache: boolean;
    cachedAt: string | null;
}

// ── Local booking helpers (bookingDrafts with status='ready') ────────────────

const LEGACY_MATCH_WINDOW_MS = 60_000;

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

function normalizeId(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
}

/**
 * Parses a clinic-local (Asia/Manila, UTC+8) preferredDate + preferredTime pair into an ISO-8601 UTC string.
 * Supports 24-hour ("11:00", "9:30", "11:00:00") and 12-hour ("11:00 AM", "2:30 PM") wall-clock strings.
 */
export function parseManilaDraftScheduledAt(
    preferredDate: string | null | undefined,
    preferredTime: string | null | undefined,
): string {
    const rawDate = (preferredDate ?? '').trim().slice(0, 10);
    const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getManilaTimeParts().dateStr;

    let hour = 9;
    let minute = 0;
    const rawTime = (preferredTime ?? '').trim();
    if (rawTime) {
        const amPmMatch = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(rawTime);
        if (amPmMatch) {
            let parsedHour = parseInt(amPmMatch[1], 10);
            const parsedMinute = parseInt(amPmMatch[2], 10);
            const meridiem = amPmMatch[3].toUpperCase();
            if (parsedHour >= 1 && parsedHour <= 12 && parsedMinute >= 0 && parsedMinute <= 59) {
                if (meridiem === 'AM') {
                    if (parsedHour === 12) parsedHour = 0;
                } else if (parsedHour !== 12) {
                    parsedHour += 12;
                }
                hour = parsedHour;
                minute = parsedMinute;
            }
        } else {
            const h24Match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(rawTime);
            if (h24Match) {
                const parsedHour = parseInt(h24Match[1], 10);
                const parsedMinute = parseInt(h24Match[2], 10);
                if (parsedHour >= 0 && parsedHour <= 23 && parsedMinute >= 0 && parsedMinute <= 59) {
                    hour = parsedHour;
                    minute = parsedMinute;
                }
            }
        }
    }

    const [result, error] = safeRun(() => new Date(`${dateStr}T${pad2(hour)}:${pad2(minute)}:00+08:00`));
    if (error || result === null || Number.isNaN(result.getTime())) {
        return new Date().toISOString();
    }
    return result.toISOString();
}

/**
 * Extracts a selected provider's name from structured draft notes ("Provider: Dr. ...")
 * as a backwards-compatible fallback for rows saved before provider_name column existed.
 */
export function extractProviderNameFromDraftNotes(notes: string | null | undefined): string | null {
    if (!notes) return null;
    const stripped = notes.replace(/^\[\[service:[^\]]+\]\]\n?/, '');
    const match = /^Provider:\s*(.+)$/im.exec(stripped);
    const candidate = match?.[1]?.trim() ?? '';
    return candidate.length > 0 ? candidate : null;
}

/**
 * Converts a confirmed local booking (bookingDrafts row with status='ready')
 * into an AppointmentItem so it can be displayed in the Appointments screen
 * before the server has synced it.
 */
export function localBookingToAppointmentItem(
    draft: typeof bookingDrafts.$inferSelect,
    clinic: typeof clinics.$inferSelect | undefined,
): AppointmentItem {
    // Parse service name from encoded notes: [[service:id=X;name=Y]]
    const serviceMatch = draft.notes?.match(/^\[\[service:id=[^;]+;name=([^\]]+)\]\]/);
    const serviceName = serviceMatch?.[1] ?? draft.reason ?? 'Booking Request';

    // Strip metadata prefix from notes for display
    const cleanNotes = draft.notes?.replace(/^\[\[service:[^\]]+\]\]\n?/, '').trim() || null;

    const scheduledAt = parseManilaDraftScheduledAt(draft.preferredDate, draft.preferredTime);

    const resolvedProviderName =
        draft.providerName?.trim() ||
        extractProviderNameFromDraftNotes(draft.notes) ||
        'To be assigned';
    const resolvedProviderId = draft.providerId?.trim() || 'local-pending';
    const hasSelectedProvider = isConcreteProviderName(resolvedProviderName);

    return {
        id: draft.id,
        draftId: draft.id,
        patientId: draft.patientId,
        clinic: {
            id: draft.clinicId,
            name: clinic?.name ?? 'Clinic',
            address: clinic?.address ?? '',
            logoUrl: clinic?.logoUrl ?? null,
            coverImageUrl: clinic?.coverImageUrl ?? null,
            phoneNumber: null,
        },
        provider: {
            id: resolvedProviderId,
            name: resolvedProviderName,
            specialty: '',
            avatarUrl: null,
            bio: hasSelectedProvider
                ? ''
                : 'The clinic will assign a provider once the appointment is confirmed.',
            credentials: [],
            affiliatedClinics: [],
            rating: 0,
        },
        serviceType: serviceName,
        scheduledAt,
        durationMinutes: 30,
        isTimeSlotUnassigned: !draft.preferredTime?.trim(),
        status: 'pending',
        notes: cleanNotes,
        attachedDocuments: [],
        cachedAt: draft.updatedAt.toISOString(),
        paymentStatus: null,
        paymentDueAt: null,
        invoiceAmount: null,
        currency: 'PHP',
    };
}

function remoteToLocalItem(remote: RemoteAppointment, patientId = ''): AppointmentItem {
    return {
        id: remote.id,
        draftId: remote.draftId ?? null,
        patientId,
        clinic: {
            id: remote.clinicId,
            name: remote.clinicName,
            address: remote.clinicAddress ?? '',
            logoUrl: remote.clinicLogoUrl ?? null,
            coverImageUrl: null,
            phoneNumber: '',
        },
        provider: {
            id: remote.provider.id,
            name: remote.provider.name,
            specialty: remote.provider.specialty ?? '',
            avatarUrl: remote.provider.avatarUrl ?? null,
            bio: '',
            credentials: [],
            affiliatedClinics: [],
            rating: 0,
        },
        serviceType: remote.serviceType ?? 'Consultation',
        scheduledAt: remote.scheduledAt,
        durationMinutes: remote.durationMinutes,
        isTimeSlotUnassigned: Boolean(remote.isTimeSlotUnassigned),
        checkedInAt: remote.checkedInAt ?? null,
        status: localAppointmentStatus(remote.status),
        notes: remote.notes ?? null,
        subject: remote.subject ?? null,
        chiefComplaint: remote.chiefComplaint ?? null,
        clinicalAssessment: remote.clinicalAssessment ?? null,
        doctorPlan: remote.doctorPlan ?? null,
        prescriptionsSummary: remote.prescriptionsSummary ?? null,
        prescriptionPublicVerificationUrl: remote.prescriptionPublicVerificationUrl ?? null,
        appointmentType: remote.appointmentType ?? null,
        isTeleconsult: Boolean(
            remote.isTeleconsult ||
            remote.appointmentType?.toLowerCase() === 'teleconsult' ||
            /^teleconsult(ation)?|virtual$/i.test((remote.serviceType ?? '').trim())
        ),
        callId: remote.callId ?? null,
        teleconsultPaymentPolicy: remote.paymentPolicy ?? null,
        teleconsultPaymentStatus: remote.paymentStatus ?? null,
        attachedDocuments: [],
        cachedAt: new Date().toISOString(),
        paymentStatus: null,
        paymentDueAt: null,
        invoiceAmount: null,
        currency: 'PHP',
    };
}

/**
 * Reads all locally-confirmed bookings (status='ready') for a patient.
 * These are bookings submitted by the user but not yet acknowledged by the
 * server. They persist across app restarts and are merged into the
 * appointments list until the server sync replaces them.
 */
async function loadLocalBookings(
    db: ExpoSQLiteDatabase<any>,
    patientId: string,
): Promise<AppointmentItem[]> {
    const draftRows = await db
        .select()
        .from(bookingDrafts)
        .where(and(
            eq(bookingDrafts.patientId, patientId),
            eq(bookingDrafts.status, 'ready'),
        ))
        .orderBy(desc(bookingDrafts.updatedAt));

    if (draftRows.length === 0) return [];

    const clinicIds = [...new Set(draftRows.map(r => r.clinicId))];
    const clinicRows = await db.select().from(clinics).where(inArray(clinics.id, clinicIds));
    const clinicMap = new Map(clinicRows.map(c => [c.id, c]));

    return draftRows.map(draft => localBookingToAppointmentItem(draft, clinicMap.get(draft.clinicId)));
}

/**
 * Identifies local booking draft IDs that are already represented by a synced remote appointment.
 *
 * Pass 1 (authoritative): exact case-insensitive match on remote.id === local.id OR remote.draftId === local.id.
 *   This also reconciles pre-existing stuck local drafts whose remote appointments had the legacy +8h offset.
 * Pass 2 (legacy fallback): only for remote appointments without a draftId, performs a strict 1-to-1 match on
 *   same clinicId + scheduledAt within 60 seconds (+ compatible concrete provider name when both are present).
 */
export function findMatchedLocalBookingIds(
    local: AppointmentItem[],
    remote: AppointmentItem[],
): Set<string> {
    const matchedLocalIds = new Set<string>();
    const claimedRemoteIndexes = new Set<number>();

    const remoteIndexById = new Map<string, number>();
    const remoteIndexByDraftId = new Map<string, number>();

    remote.forEach((item, index) => {
        const idKey = normalizeId(item.id);
        if (idKey && !remoteIndexById.has(idKey)) {
            remoteIndexById.set(idKey, index);
        }
        const draftKey = normalizeId(item.draftId);
        if (draftKey && !remoteIndexByDraftId.has(draftKey)) {
            remoteIndexByDraftId.set(draftKey, index);
        }
    });

    // Pass 1: Authoritative id / draftId reconciliation
    for (const localItem of local) {
        const localKey = normalizeId(localItem.id);
        if (!localKey) continue;

        const matchedIdx = remoteIndexById.get(localKey) ?? remoteIndexByDraftId.get(localKey);
        if (matchedIdx !== undefined) {
            matchedLocalIds.add(localItem.id);
            claimedRemoteIndexes.add(matchedIdx);
        }
    }

    // Pass 2: Legacy fallback when remote appointment lacks draftId
    for (const localItem of local) {
        if (matchedLocalIds.has(localItem.id)) continue;

        const localClinicKey = normalizeId(localItem.clinic.id);
        const localMs = Date.parse(localItem.scheduledAt);
        if (!localClinicKey || !Number.isFinite(localMs)) continue;

        const localProviderConcrete = isConcreteProviderName(localItem.provider.name)
            ? localItem.provider.name.trim().toLowerCase()
            : null;

        const matchedIdx = remote.findIndex((remoteItem, idx) => {
            if (claimedRemoteIndexes.has(idx)) return false;
            if (normalizeId(remoteItem.draftId)) return false;
            if (normalizeId(remoteItem.clinic.id) !== localClinicKey) return false;

            const remoteMs = Date.parse(remoteItem.scheduledAt);
            if (!Number.isFinite(remoteMs) || Math.abs(remoteMs - localMs) > LEGACY_MATCH_WINDOW_MS) {
                return false;
            }

            if (localProviderConcrete && isConcreteProviderName(remoteItem.provider.name)) {
                return remoteItem.provider.name.trim().toLowerCase() === localProviderConcrete;
            }
            return true;
        });

        if (matchedIdx !== -1) {
            matchedLocalIds.add(localItem.id);
            claimedRemoteIndexes.add(matchedIdx);
        }
    }

    return matchedLocalIds;
}

/**
 * Merges unsynced local confirmed bookings with server/cache items.
 * Remote/synced appointments always take precedence over matched local drafts.
 * Result is sorted newest scheduledAt first.
 */
export function mergeWithLocalBookings(
    local: AppointmentItem[],
    remote: AppointmentItem[],
): AppointmentItem[] {
    const matchedLocalIds = findMatchedLocalBookingIds(local, remote);
    const pendingUnmatchedLocal = local.filter((a) => !matchedLocalIds.has(a.id));
    const merged = [...remote, ...pendingUnmatchedLocal];
    return merged.sort((a, b) => {
        const msA = Date.parse(a.scheduledAt);
        const msB = Date.parse(b.scheduledAt);
        if (Number.isFinite(msA) && Number.isFinite(msB) && msA !== msB) {
            return msB - msA;
        }
        return b.scheduledAt.localeCompare(a.scheduledAt);
    });
}

async function pruneSyncedLocalBookings(
    db: ExpoSQLiteDatabase<any>,
    patientId: string,
    matchedLocalIds: Set<string>,
): Promise<void> {
    if (matchedLocalIds.size === 0) return;
    try {
        await db
            .delete(bookingDrafts)
            .where(and(
                eq(bookingDrafts.patientId, patientId),
                eq(bookingDrafts.status, 'ready'),
                inArray(bookingDrafts.id, [...matchedLocalIds]),
            ));
    } catch (err) {
        console.warn('[appointmentsService] Failed to prune synced local booking drafts:', err);
    }
}

// ── Cache helpers ─────────────────────────────────────────────────────────────

function rowToItem(row: typeof appointments.$inferSelect): AppointmentItem {
    return JSON.parse(row.rawJson) as AppointmentItem;
}

async function persistToCache(
    db: ExpoSQLiteDatabase<any>,
    patientId: string,
    items: AppointmentItem[],
): Promise<void> {
    const now = new Date().toISOString();

    // Delete all cached rows for this patient, then insert fresh ones
    await db.delete(appointments).where(eq(appointments.patientId, patientId));

    if (items.length === 0) return;

    const rows = items.map(item => ({
        id: item.id,
        patientId,
        clinicId: item.clinic.id,
        clinicName: item.clinic.name,
        clinicAddress: item.clinic.address ?? null,
        clinicLogoUrl: item.clinic.logoUrl ?? null,
        clinicCoverImageUrl: item.clinic.coverImageUrl ?? null,
        clinicPhoneNumber: item.clinic.phoneNumber ?? null,
        providerId: item.provider.id,
        providerName: item.provider.name,
        providerSpecialty: item.provider.specialty ?? null,
        providerAvatarUrl: item.provider.avatarUrl ?? null,
        providerBio: item.provider.bio ?? null,
        providerCredentialsJson: JSON.stringify(item.provider.credentials),
        providerAffiliatedClinicsJson: JSON.stringify(item.provider.affiliatedClinics),
        serviceType: item.serviceType ?? null,
        scheduledAt: item.scheduledAt,
        durationMinutes: item.durationMinutes,
        status: item.status,
        notes: item.notes ?? null,
        attachedDocumentsJson: JSON.stringify(item.attachedDocuments),
        cachedAt: now,
        rawJson: JSON.stringify({ ...item, cachedAt: now }),
    }));

    await db.insert(appointments).values(rows);
}

async function readFromCache(
    db: ExpoSQLiteDatabase<any>,
    patientId: string,
): Promise<AppointmentItem[]> {
    const rows = await db
        .select()
        .from(appointments)
        .where(eq(appointments.patientId, patientId))
        .orderBy(desc(appointments.scheduledAt));
    return rows.map(rowToItem);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Fetches appointments from the live API, persists them to SQLite, and returns
 * the items with isFromCache = false.
 *
 * On any failure (network error, API error), reads from the SQLite cache and
 * returns items with isFromCache = true.
 *
 * The Appointments screen should always call this function on focus so users
 * always see the most up-to-date schedule when online.
 */
export async function fetchAppointments(
    patientId: string,
    db: ExpoSQLiteDatabase<any>,
    getToken: () => Promise<string | null>,
): Promise<FetchAppointmentsResult> {
    const localBookings = await loadLocalBookings(db, patientId);
    const netInfo = await NetInfo.fetch();
    const isOnline = Boolean(netInfo.isConnected && netInfo.isInternetReachable !== false);

    if (!isOnline) {
        const cached = await readFromCache(db, patientId);
        const cachedAt = cached.length > 0 ? cached[0].cachedAt : null;
        return {
            items: mergeWithLocalBookings(localBookings, cached),
            isFromCache: true,
            cachedAt,
        };
    }

    try {
        const res = await fetchAppointmentsLive(getToken, patientId);
        const rawItems = res.items.map((item) => remoteToLocalItem(item, patientId));
        const clinicIds = [...new Set(rawItems.map((i) => i.clinic.id).filter(Boolean))];
        const cachedClinicRows =
            clinicIds.length > 0
                ? await db.select().from(clinics).where(inArray(clinics.id, clinicIds))
                : [];
        const clinicById = new Map(cachedClinicRows.map((c) => [c.id, c]));
        const apiItems = rawItems.map((item) => {
            const cachedClinic = clinicById.get(item.clinic.id);
            if (!cachedClinic) return item;
            return {
                ...item,
                clinic: {
                    ...item.clinic,
                    address: item.clinic.address || cachedClinic.address || '',
                    logoUrl: item.clinic.logoUrl ?? cachedClinic.logoUrl ?? null,
                    coverImageUrl: item.clinic.coverImageUrl ?? cachedClinic.coverImageUrl ?? null,
                },
            };
        });

        apiItems.sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime());

        await persistToCache(db, patientId, apiItems);
        const matchedLocalIds = findMatchedLocalBookingIds(localBookings, apiItems);
        await pruneSyncedLocalBookings(db, patientId, matchedLocalIds);
        const remainingLocal = localBookings.filter((a) => !matchedLocalIds.has(a.id));
        return {
            items: mergeWithLocalBookings(remainingLocal, apiItems),
            isFromCache: false,
            cachedAt: new Date().toISOString(),
        };
    } catch {
        const cached = await readFromCache(db, patientId);
        const cachedAt = cached.length > 0 ? cached[0].cachedAt : null;
        return {
            items: mergeWithLocalBookings(localBookings, cached),
            isFromCache: true,
            cachedAt,
        };
    }
}

export async function getCachedAppointmentsWithLocalBookings(
    patientId: string,
    db: ExpoSQLiteDatabase<any>,
): Promise<FetchAppointmentsResult> {
    const localBookings = await loadLocalBookings(db, patientId);
    const cached = await readFromCache(db, patientId);
    const cachedAt = cached.length > 0 ? cached[0].cachedAt : null;
    return {
        items: mergeWithLocalBookings(localBookings, cached),
        isFromCache: true,
        cachedAt,
    };
}

/**
 * Reads appointments directly from the SQLite cache without touching the network.
 * Useful for initial render before the network call resolves.
 */
export async function getCachedAppointments(
    patientId: string,
    db: ExpoSQLiteDatabase<any>,
): Promise<AppointmentItem[]> {
    return readFromCache(db, patientId);
}

/**
 * Returns a single appointment by ID from the SQLite cache.
 * Returns null if not found.
 */
export async function getAppointmentDetail(
    appointmentId: string,
    db: ExpoSQLiteDatabase<any>,
): Promise<AppointmentItem | null> {
    // 1. Check the API cache first (server-confirmed appointments)
    const rows = await db
        .select()
        .from(appointments)
        .where(eq(appointments.id, appointmentId));

    if (rows.length > 0) {
        const item = rowToItem(rows[0]);
        if (item.clinic.id && (!item.clinic.address || !item.clinic.logoUrl)) {
            const clinicRows = await db.select().from(clinics).where(eq(clinics.id, item.clinic.id));
            const cachedClinic = clinicRows[0];
            if (cachedClinic) {
                return {
                    ...item,
                    clinic: {
                        ...item.clinic,
                        address: item.clinic.address || cachedClinic.address || '',
                        logoUrl: item.clinic.logoUrl ?? cachedClinic.logoUrl ?? null,
                        coverImageUrl: item.clinic.coverImageUrl ?? cachedClinic.coverImageUrl ?? null,
                    },
                };
            }
        }
        return item;
    }

    // 1b. If caller holds a draftId (e.g. tapped a pending card or deep-link after sync pruned the draft),
    //     resolve the synced appointment whose rawJson carries that draftId.
    const normalizedId = normalizeId(appointmentId);
    if (normalizedId) {
        const cachedRows = await db.select().from(appointments);
        for (const cachedRow of cachedRows) {
            try {
                const parsed = rowToItem(cachedRow);
                if (normalizeId(parsed.draftId) === normalizedId) {
                    return parsed;
                }
            } catch {
                // Ignore malformed cached rawJson
            }
        }
    }

    // 2. Fall back to locally-confirmed bookings not yet synced to server
    const draftRows = await db
        .select()
        .from(bookingDrafts)
        .where(and(
            eq(bookingDrafts.id, appointmentId),
            eq(bookingDrafts.status, 'ready'),
        ));

    if (draftRows.length === 0) return null;

    const draft = draftRows[0];
    const clinicRows = await db.select().from(clinics).where(eq(clinics.id, draft.clinicId));
    return localBookingToAppointmentItem(draft, clinicRows[0]);
}

/**
 * Updates an appointment's schedule in-place:
 *   - Sets scheduledAt to the new ISO-8601 datetime
 *   - Resets status to 'pending' (awaiting clinic re-confirmation)
 *   - Appends the reschedule reason to notes; everything else is preserved as-is
 *
 * Works for both API-cached appointments (in `appointments` table) and
 * locally-confirmed bookings (in `bookingDrafts` with status='ready').
 */
export async function rescheduleAppointment(
    appointmentId: string,
    newScheduledAt: string,
    reason: string,
    db: ExpoSQLiteDatabase<any>,
    getToken?: () => Promise<string | null>,
    patientId?: string,
    isTimeSlotUnassigned = false,
): Promise<AppointmentItem | null> {
    const network = await NetInfo.fetch();
    if (!network.isConnected) {
        throw new Error('OFFLINE_ERROR');
    }

    const existing = await getAppointmentDetail(appointmentId, db);
    if (!existing) return null;

    let resolvedPatientId = patientId || existing.patientId;
    if (!resolvedPatientId) {
        const rows = await db
            .select({ patientId: appointments.patientId })
            .from(appointments)
            .where(eq(appointments.id, appointmentId));
        if (rows.length > 0 && rows[0].patientId) {
            resolvedPatientId = String(rows[0].patientId);
        }
    }

    if (getToken && resolvedPatientId) {
        await rescheduleAppointmentLive(
            getToken,
            resolvedPatientId,
            appointmentId,
            newScheduledAt,
            reason.trim(),
            isTimeSlotUnassigned,
        );
    }

    const now = new Date().toISOString();
    const rescheduleNote = reason.trim()
        ? `Reschedule request: ${reason.trim()}`
        : 'Reschedule requested by patient';

    const updatedNotes = existing.notes
        ? `${existing.notes}\n\n${rescheduleNote}`
        : rescheduleNote;

    const updated: AppointmentItem = {
        ...existing,
        patientId: resolvedPatientId || existing.patientId,
        scheduledAt: newScheduledAt,
        isTimeSlotUnassigned,
        status: 'pending',
        notes: updatedNotes,
        cachedAt: now,
    };

    // 1. Update the API-cache table (server-confirmed appointments)
    await db
        .update(appointments)
        .set({
            scheduledAt: newScheduledAt,
            status: 'pending',
            notes: updatedNotes,
            cachedAt: now,
            rawJson: JSON.stringify(updated),
        })
        .where(eq(appointments.id, appointmentId));

    // 2. Also update bookingDrafts for locally-confirmed bookings that
    //    haven't synced yet (their id matches appointmentId in that table).
    //    Store preferredDate/preferredTime in clinic Asia/Manila wall-clock time.
    const parsedNewDate = new Date(newScheduledAt);
    const manilaParts = Number.isNaN(parsedNewDate.getTime())
        ? { dateStr: newScheduledAt.slice(0, 10), timeStr: newScheduledAt.slice(11, 16) }
        : getManilaTimeParts(parsedNewDate);
    await db
        .update(bookingDrafts)
        .set({
            preferredDate: manilaParts.dateStr,
            preferredTime: isTimeSlotUnassigned ? '' : manilaParts.timeStr,
            notes: (() => {
                // Preserve the [[service:...]] metadata prefix if present
                const raw = existing.notes ?? '';
                const metaMatch = raw.match(/^(\[\[service:[^\]]+\]\]\n?)([\s\S]*)$/);
                if (metaMatch) {
                    const body = metaMatch[2].trim();
                    const newBody = body ? `${body}\n\n${rescheduleNote}` : rescheduleNote;
                    return `${metaMatch[1]}${newBody}`;
                }
                return raw ? `${raw}\n\n${rescheduleNote}` : rescheduleNote;
            })(),
            updatedAt: new Date(),
        })
        .where(eq(bookingDrafts.id, appointmentId));

    return updated;
}

/**
 * Cancels an appointment online and updates local SQLite cache.
 */
export async function cancelAppointment(
    appointmentId: string,
    reason: string,
    db: ExpoSQLiteDatabase<any>,
    getToken?: () => Promise<string | null>,
    patientId?: string,
): Promise<AppointmentItem | null> {
    const existing = await getAppointmentDetail(appointmentId, db);
    if (!existing) return null;

    let resolvedPatientId = patientId || existing.patientId;
    if (!resolvedPatientId) {
        const rows = await db
            .select({ patientId: appointments.patientId })
            .from(appointments)
            .where(eq(appointments.id, appointmentId));
        if (rows.length > 0 && rows[0].patientId) {
            resolvedPatientId = String(rows[0].patientId);
        }
    }

    const netInfo = await NetInfo.fetch();
    const isOnline = Boolean(netInfo.isConnected && netInfo.isInternetReachable !== false);

    if (isOnline && getToken && resolvedPatientId) {
        try {
            await cancelAppointmentLive(getToken, resolvedPatientId, appointmentId, reason.trim());
        } catch (err) {
            console.warn('[appointmentsService] Live cancel failed, falling back to local cancellation', err);
        }
    }

    const now = new Date().toISOString();
    const cancelNote = reason.trim()
        ? `Cancellation reason: ${reason.trim()}`
        : 'Cancelled by patient';
    const updatedNotes = existing.notes ? `${existing.notes}\n\n${cancelNote}` : cancelNote;

    const updated: AppointmentItem = {
        ...existing,
        status: 'canceled',
        notes: updatedNotes,
        cachedAt: now,
    };

    // 1. Update in appointments cache
    await db
        .update(appointments)
        .set({
            status: 'canceled',
            notes: updatedNotes,
            cachedAt: now,
            rawJson: JSON.stringify(updated),
        })
        .where(eq(appointments.id, appointmentId));

    // 2. Also remove from local bookingDrafts if it was a draft
    await db
        .delete(bookingDrafts)
        .where(eq(bookingDrafts.id, appointmentId));

    return updated;
}

/**
 * Initiates check-in for an appointment online and reflects status in SQLite.
 */
export async function checkInAppointment(
    appointmentId: string,
    db: ExpoSQLiteDatabase<any>,
    getToken?: () => Promise<string | null>,
    patientId?: string,
): Promise<{ success: boolean; checkedInAt?: string }> {
    const existing = await getAppointmentDetail(appointmentId, db);
    let resolvedPatientId = patientId || existing?.patientId;
    if (!resolvedPatientId) {
        const rows = await db
            .select({ patientId: appointments.patientId })
            .from(appointments)
            .where(eq(appointments.id, appointmentId));
        if (rows.length > 0 && rows[0].patientId) {
            resolvedPatientId = String(rows[0].patientId);
        }
    }

    const netInfo = await NetInfo.fetch();
    const isOnline = Boolean(netInfo.isConnected && netInfo.isInternetReachable !== false);
    const now = new Date().toISOString();

    if (isOnline && getToken && resolvedPatientId) {
        try {
            const res = await checkInAppointmentLive(getToken, resolvedPatientId, appointmentId);
            if (existing) {
                const updated: AppointmentItem = {
                    ...existing,
                    status: 'confirmed',
                    checkedInAt: res.checkedInAt ?? now,
                    cachedAt: now,
                };
                await db
                    .update(appointments)
                    .set({
                        cachedAt: now,
                        rawJson: JSON.stringify(updated),
                    })
                    .where(eq(appointments.id, appointmentId));
            }
            return { success: true, checkedInAt: res.checkedInAt };
        } catch (err) {
            console.warn('[appointmentsService] Live check-in failed', err);
        }
    }

    if (existing) {
        const updated: AppointmentItem = {
            ...existing,
            cachedAt: now,
        };
        await db
            .update(appointments)
            .set({
                cachedAt: now,
                rawJson: JSON.stringify(updated),
            })
            .where(eq(appointments.id, appointmentId));
    }
    return { success: true, checkedInAt: now };
}


/**
 * Fetches available time slots for a clinic on a given date.
 * Not cached — always live (mock for now).
 */
export async function fetchAvailableSlots(
    clinicId: string,
    providerId: string,
    date: string,
    getToken: () => Promise<string | null>,
    forPatientId?: string,
    signal?: AbortSignal,
): Promise<AvailableSlotsResponse> {
    const live = await fetchAvailableSlotsLive(getToken, clinicId, providerId, date, forPatientId, signal);
    return live as AvailableSlotsResponse;
}

/**
 * Fetches bookable service options for a clinic.
 * Not cached — always live (mock for now).
 */
export async function fetchServiceOptions(
    clinicId: string,
    patientId: string,
    getToken: () => Promise<string | null>
): Promise<BookingServiceOption[]> {
    const detail = await getClinicDetailOnline(patientId, clinicId, getToken);
    if (!detail) throw new Error('Clinic not found');
    return detail.services.map(s => ({ ...s, durationMinutes: s.durationMinutes ?? 0 }));
}

/**
 * Fetches available healthcare providers for a clinic.
 * Not cached — always live (mock for now).
 */
export async function fetchProviderOptions(
    clinicId: string,
    patientId: string,
    getToken: () => Promise<string | null>
): Promise<BookingProviderOption[]> {
    const detail = await getClinicDetailOnline(patientId, clinicId, getToken);
    if (!detail) throw new Error('Clinic not found');
    return detail.healthcareProviders;
}
