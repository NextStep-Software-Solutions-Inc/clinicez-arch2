import {
  isDirectoryBookingPaused,
  practitionerProfileToDoctorDto,
  queryDirectorySearchCatalog,
  resolveDefaultAffiliation,
} from '../../services/search/directorySearchService';
import {
  getPractitionerProfile,
  type DirectoryClinicDto,
  type DirectoryDoctorDto,
  type DirectoryServiceDto,
  type PractitionerProfileDto,
} from '../../services/api/homeApi';
import {
  cachePractitionerProfile,
  getCachedPractitionerProfile,
} from '../../services/search/networkDirectory';
import {
  getClinicDoctors,
  sortBookingClinics,
  sortBookingDoctors,
  type BookingFlowStep,
} from './bookingUtils';

export interface LoadedBookingCatalog {
  doctors: DirectoryDoctorDto[];
  clinics: DirectoryClinicDto[];
  services: DirectoryServiceDto[];
  initialStep: BookingFlowStep;
  initialDoctorId?: string;
  initialClinicId?: string;
}

/** Loads directory catalog, practitioner deep-link profile, and resolved initial selection. */
export async function loadBookingCatalogData(params: {
  getToken: () => Promise<string | null>;
  patientId: string;
  clinicId?: string;
  providerId?: string;
  practitionerId?: string;
}): Promise<LoadedBookingCatalog> {
  const { getToken, patientId, clinicId, providerId, practitionerId } = params;
  const catalog = await queryDirectorySearchCatalog(getToken, patientId, {
    q: '',
    category: 'all',
    take: 200,
  });

  let list = [...catalog.data.doctors];
  const lookupId = providerId ?? practitionerId;
  let resolvedStep: BookingFlowStep = lookupId ? 3 : clinicId ? 2 : 1;
  let resolvedDoctorId: string | undefined = lookupId;
  let resolvedClinicId: string | undefined = clinicId;

  if (lookupId) {
    let doc = list.find(
      (d) =>
        d.id === lookupId ||
        d.practitionerId === lookupId ||
        Boolean(d.affiliations?.some((a) => a.providerId === lookupId)),
    );

    if (!doc) {
      let profile: PractitionerProfileDto | null = null;
      try {
        profile = await getPractitionerProfile(getToken, lookupId, patientId);
        if (profile) await cachePractitionerProfile(profile, patientId);
      } catch {
        profile = await getCachedPractitionerProfile(lookupId, patientId);
      }
      const converted = profile ? practitionerProfileToDoctorDto(profile, clinicId) : null;
      if (converted) {
        doc = converted;
        list = [converted, ...list];
      }
    }

    if (doc) {
      resolvedDoctorId = doc.id;
      const aff =
        (clinicId ? doc.affiliations?.find((a) => a.clinicId === clinicId) : undefined) ??
        (providerId ? doc.affiliations?.find((a) => a.providerId === providerId) : undefined) ??
        resolveDefaultAffiliation(doc, clinicId);
      resolvedClinicId = aff?.clinicId ?? clinicId ?? doc.clinicId;
      const clinicRow = catalog.data.clinics.find((c) => c.id === resolvedClinicId);
      const paused =
        !resolvedClinicId ||
        (aff ? !aff.supportsAppointments : !doc.clinicSupportsAppointments) ||
        Boolean(clinicRow && !clinicRow.supportsAppointments) ||
        isDirectoryBookingPaused(doc, clinicRow ?? null);
      if (paused) resolvedStep = 1;
    } else {
      resolvedStep = 1;
    }
  }

  if (clinicId) {
    const scoped = list.filter(
      (d) =>
        d.clinicId === clinicId ||
        Boolean(d.affiliations?.some((a) => a.clinicId === clinicId)),
    );
    if (scoped.length > 0) list = scoped;
  }

  const clinicsMap = new Map(catalog.data.clinics.map((c) => [c.id, c]));
  const ordered = sortBookingDoctors(list, 'availability', clinicsMap);

  // When scoped to a clinic deep link, preserve all clinics in catalog too so users can switch locations
  // if they navigate back to Step 1 (Location), while ordering the target clinic first.
  const doctorCountByClinic = new Map<string, number>();
  for (const c of catalog.data.clinics) {
    doctorCountByClinic.set(c.id, getClinicDoctors(c.id, catalog.data.doctors).length);
  }
  const orderedClinics = sortBookingClinics(
    catalog.data.clinics,
    'availability',
    doctorCountByClinic,
  );

  // Preserve auto-selection only for explicit deep links (clinicId or provider/practitioner lookup);
  // generic "+ Book New" entry starts cleanly at Step 1 (Location) until the user chooses a clinic or doctor.
  if (!lookupId && clinicId) {
    const clinicDocs = ordered.filter(
      (d) =>
        d.clinicId === clinicId ||
        Boolean(d.affiliations?.some((a) => a.clinicId === clinicId)),
    );
    if (clinicDocs.length === 1) {
      resolvedDoctorId = clinicDocs[0].id;
    } else {
      resolvedDoctorId = undefined;
    }
    resolvedClinicId = clinicId;
  } else if (!lookupId && !clinicId) {
    resolvedDoctorId = undefined;
    resolvedClinicId = undefined;
  }

  return {
    doctors: ordered,
    clinics: orderedClinics,
    services: catalog.data.services,
    initialStep: resolvedStep,
    initialDoctorId: resolvedDoctorId,
    initialClinicId: resolvedClinicId,
  };
}
