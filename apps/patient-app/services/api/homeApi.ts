import { api, ApiError } from './apiClient';

export type WelcomeStepKey = 'health_profile' | 'link_insurance' | 'primary_clinic';
export type AppointmentCarouselState = 'first_time' | 'active' | 'returning_empty';
export type SearchCategoryFilter = 'all' | 'doctors' | 'clinics' | 'services';

export interface PatientHealthPassDto {
  patientId: string;
  clinicEzId: string;
  fullName: string;
  firstName: string;
  lastName: string;
  bloodType: string | null;
  bloodGroupDisplay: string | null;
  avatarUrl: string | null;
  unreadNotificationsCount: number;
  isLegacyAccountReclaimed?: boolean;
}

export interface WelcomeChecklistDto {
  visitedSteps: string[];
  completedCount: number;
  currentStepNumber: number;
  isHidden: boolean;
  hasHealthProfileData: boolean;
  hasInsuranceLinked: boolean;
  hasPrimaryClinic: boolean;
}

export interface HomeAppointmentCardDto {
  id: string;
  clinicId: string;
  clinicName: string;
  clinicAddress: string | null;
  providerId: string;
  providerName: string;
  providerSpecialty: string;
  providerAvatarUrl: string | null;
  scheduledAt: string;
  checkInOpensAt: string;
  durationMinutes: number;
  status: string;
  serviceType: string | null;
  checkedInAt: string | null;
  isCheckedIn: boolean;
  isTimeSlotUnassigned?: boolean;
}

export interface HomeAppointmentsSectionDto {
  carouselState: AppointmentCarouselState;
  scheduledCount: number;
  pastVisitsCount: number;
  upcomingItems: HomeAppointmentCardDto[];
}

export interface VitalSparklinePointDto {
  recordedAt: string;
  value: number;
  secondaryValue?: number | null;
}

export interface HomeRecentVitalsDto {
  hasAnyReadings: boolean;
  lastRecordedAt: string | null;
  lastSource: string | null;
  heartRateBpm: number | null;
  heartRateDeltaBpm: number | null;
  heartRateSeries: VitalSparklinePointDto[];
  systolicBp: number | null;
  diastolicBp: number | null;
  bloodPressureStatus: string | null;
  bloodPressureSeries: VitalSparklinePointDto[];
  fastingBloodGlucoseMgDl: number | null;
  bloodGlucoseStatus: string | null;
  bloodGlucoseSeries: VitalSparklinePointDto[];
  sleepDurationMinutes: number | null;
  deepSleepMinutes: number | null;
  sleepDeltaPercent: number | null;
  sleepSeries: VitalSparklinePointDto[];
}

export interface TodayMedicationScheduleItemDto {
  medicationId: string;
  medicationName: string;
  dosage: string | null;
  frequency: string | null;
  route: string | null;
  instructions: string | null;
  scheduledTimeLabel: string;
  isTakenToday: boolean;
  takenAt: string | null;
  logId: string | null;
}

export interface TodayMedicationScheduleDto {
  activeCount: number;
  items: TodayMedicationScheduleItemDto[];
}

export interface DailyMindfulMomentDto {
  id: string;
  category: string;
  title: string;
  body: string;
}

export interface PatientHomeDashboardDto {
  healthPass: PatientHealthPassDto;
  welcomeChecklist: WelcomeChecklistDto;
  appointments: HomeAppointmentsSectionDto;
  recentVitals: HomeRecentVitalsDto;
  todaySchedule: TodayMedicationScheduleDto;
  mindfulMoment: DailyMindfulMomentDto;
}

export interface LogPatientVitalsRequestDto {
  heartRateBpm?: number | null;
  systolicBp?: number | null;
  diastolicBp?: number | null;
  fastingBloodGlucoseMgDl?: number | null;
  sleepDurationMinutes?: number | null;
  deepSleepMinutes?: number | null;
  source?: string | null;
  recordedAt?: string | null;
}

export interface VitalSignsEntryDto {
  id: string;
  recordedAt: string;
  heartRateBpm: number | null;
  systolicBp: number | null;
  diastolicBp: number | null;
  fastingBloodGlucoseMgDl: number | null;
  sleepDurationMinutes: number | null;
  deepSleepMinutes: number | null;
  source: string | null;
}

export interface LogMedicationIntakeRequestDto {
  scheduledTimeLabel?: string | null;
  takenAt?: string | null;
  notes?: string | null;
}

export interface AppointmentCheckInResponseDto {
  appointmentId: string;
  checkedInAt: string;
  status: string;
  clinicName: string;
  providerName: string;
}

export interface DirectorySearchCountsDto {
  all: number;
  doctors: number;
  clinics: number;
  services: number;
}

export interface DirectoryAvailabilityWindowDto {
  dayOfWeek: string | number;
  startTime: string;
  endTime: string;
  slotDurationMinutes?: number;
}

export interface DirectoryDoctorAffiliationDto {
  clinicId: string;
  clinicName: string;
  clinicAddress: string | null;
  supportsAppointments: boolean;
  localSpecialty: string;
  nextAvailableAt: string | null;
  nextAvailableLabel: string;
  availabilities: DirectoryAvailabilityWindowDto[];
  providerId?: string;
  supportsTeleconsult?: boolean;
  isClinicOnline?: boolean;
}

export interface DirectoryDoctorDto {
  id: string;
  practitionerId?: string | null;
  clinicId: string;
  name: string;
  specialty: string;
  role?: string;
  avatarUrl: string | null;
  professionalLicenseNo: string | null;
  isVerified: boolean;
  clinicName: string;
  clinicAddress: string | null;
  clinicSupportsAppointments: boolean;
  nextAvailableAt: string | null;
  nextAvailableLabel: string;
  tags: string[];
  bio?: string | null;
  affiliations?: DirectoryDoctorAffiliationDto[] | null;
  clinicSupportsTeleconsult?: boolean;
  clinicIsOnline?: boolean;
}

export interface DirectoryClinicDto {
  id: string;
  name: string;
  primarySpecialty: string | null;
  description: string | null;
  address: string | null;
  logoUrl: string | null;
  coverImageUrl: string | null;
  operatingHours: string | null;
  openStatusLabel: string;
  isOpenNow: boolean;
  SupportsAppointments?: boolean;
  supportsAppointments: boolean;
  isPublic: boolean;
  isGated: boolean;
  isUnlocked: boolean;
  activeMemberCount: number;
  nextAvailableAt: string | null;
  nextAvailableLabel: string | null;
  tags: string[];
  isPlatformVerified?: boolean;
  supportsTeleconsult?: boolean;
  isClinicOnline?: boolean;
  deploymentMode?: string;
  maxActiveBookingsPerPatient?: number;
  maxAdvanceBookingDays?: number;
  latitude?: number | null;
  longitude?: number | null;
}

export interface DirectoryServiceDto {
  id: string;
  clinicId: string;
  clinicName: string;
  name: string;
  subtitle: string | null;
  description: string | null;
  durationMinutes: number | null;
  price: number | null;
  priceBadgeLabel: string;
  tags: string[];
  clinicSupportsAppointments?: boolean;
  isClinicOnline?: boolean;
}

export interface DirectorySearchResponseDto {
  query: string;
  category: SearchCategoryFilter;
  counts: DirectorySearchCountsDto;
  doctors: DirectoryDoctorDto[];
  clinics: DirectoryClinicDto[];
  services: DirectoryServiceDto[];
}

export type PractitionerVerificationLevel =
  | 'Unverified'
  | 'PendingVerification'
  | 'AwaitingConfirmation'
  | 'Verified'
  | 'Rejected'
  | 'Expired'
  | 'Suspended';

export interface PractitionerProfileDto {
  id: string;
  practitionerId: string | null;
  name: string;
  firstName: string;
  lastName: string;
  role: string;
  primarySpecialty: string;
  bio: string | null;
  avatarUrl: string | null;
  displayPrcLicenseNo: string | null;
  prcExpiryDate: string | null;
  verificationLevel: PractitionerVerificationLevel;
  isVerified: boolean;
  verifiedAtUtc: string | null;
  affiliations: DirectoryDoctorAffiliationDto[];
}

export interface SearchDirectoryCatalogParams {
  q?: string;
  category?: SearchCategoryFilter;
  availableTodayOnly?: boolean;
  openNowOnly?: boolean;
  take?: number;
  skip?: number;
  forPatientId?: string | null;
}

export interface ClinicBookingCapabilitiesDto {
  clinicId: string;
  isClinicOnline: boolean;
  isOnlineBookingEnabled: boolean;
  isGated: boolean;
  isUnlocked: boolean;
  membershipStatus: string | null;
  unavailableReason: string | null;
  supportsInPerson: boolean;
  supportsTeleconsult: boolean;
  teleconsultDefaultFee: number | null;
  teleconsultPaymentPolicy: string | null;
  defaultSlotDurationMinutes: number;
  maxActiveBookingsPerPatient: number;
  maxAdvanceBookingDays?: number;
  deploymentMode: string;
  doctorFound: boolean;
  doctorIsBookable: boolean;
  isDoctorOnDuty: boolean;
  nonAvailabilityReason: string | null;
  activeGlobalBookings: number | null;
  maxGlobalBookings: number | null;
  activeClinicBookings: number | null;
  canBookAtClinic: boolean;
  limitReason: string | null;
  activeServices: Array<{
    id: string;
    name: string;
    category?: string | null;
    standardPrice?: number | null;
    isActive?: boolean;
  }>;
  slots: Array<{
    time: string;
    endTime: string;
    displayTime: string;
    period: 'morning' | 'afternoon' | 'evening';
    available: boolean;
    status: string;
    durationMinutes: number;
  }>;
  evaluatedAtUtc: string;
}

export async function getClinicBookingCapabilities(
  getToken: () => Promise<string | null>,
  clinicId: string,
  params?: {
    providerId?: string | null;
    date?: string | null;
    forPatientId?: string | null;
  },
): Promise<ClinicBookingCapabilitiesDto> {
  const token = await getToken().catch(() => null);
  const sp = new URLSearchParams();
  if (params?.providerId) sp.set('providerId', params.providerId);
  if (params?.date) sp.set('date', params.date);
  if (token && params?.forPatientId) sp.set('forPatientId', params.forPatientId);
  const qs = sp.toString();
  const path = `/clinics/${encodeURIComponent(clinicId)}/booking-capabilities${qs ? `?${qs}` : ''}`;
  return api.get<ClinicBookingCapabilitiesDto>(() => Promise.resolve(token), path);
}

export async function getPatientHomeDashboard(
  getToken: () => Promise<string | null>,
  patientId: string,
): Promise<PatientHomeDashboardDto> {
  return api.get<PatientHomeDashboardDto>(getToken, `/patients/${patientId}/home-dashboard`);
}

export async function postWelcomeStepVisited(
  getToken: () => Promise<string | null>,
  patientId: string,
  stepKey: WelcomeStepKey,
): Promise<WelcomeChecklistDto> {
  return api.post<WelcomeChecklistDto>(
    getToken,
    `/patients/${patientId}/welcome-steps/${encodeURIComponent(stepKey)}`,
    {},
  );
}

export async function postPatientVitals(
  getToken: () => Promise<string | null>,
  patientId: string,
  payload: LogPatientVitalsRequestDto,
): Promise<VitalSignsEntryDto> {
  return api.post<VitalSignsEntryDto>(getToken, `/patients/${patientId}/vitals`, payload);
}

export async function getTodayMedicationSchedule(
  getToken: () => Promise<string | null>,
  patientId: string,
): Promise<TodayMedicationScheduleDto> {
  return api.get<TodayMedicationScheduleDto>(getToken, `/patients/${patientId}/medications/today`);
}

export async function postMedicationIntakeLog(
  getToken: () => Promise<string | null>,
  patientId: string,
  medicationId: string,
  payload: LogMedicationIntakeRequestDto = {},
): Promise<TodayMedicationScheduleItemDto> {
  return api.post<TodayMedicationScheduleItemDto>(
    getToken,
    `/patients/${patientId}/medications/${medicationId}/log`,
    payload,
  );
}

export async function postAppointmentCheckIn(
  getToken: () => Promise<string | null>,
  patientId: string,
  appointmentId: string,
): Promise<AppointmentCheckInResponseDto> {
  return api.post<AppointmentCheckInResponseDto>(
    getToken,
    `/patients/${patientId}/appointments/${appointmentId}/check-in`,
    {},
  );
}

function buildDirectorySearchUrl(
  params: SearchDirectoryCatalogParams,
  includeForPatientId: boolean,
): string {
  const searchParams = new URLSearchParams();
  if (params.q && params.q.trim().length > 0) {
    searchParams.set('q', params.q.trim());
  }
  if (params.category && params.category !== 'all') {
    searchParams.set('category', params.category);
  }
  if (params.availableTodayOnly) {
    searchParams.set('availableTodayOnly', 'true');
  }
  if (params.openNowOnly) {
    searchParams.set('openNowOnly', 'true');
  }
  if (params.take) {
    searchParams.set('take', String(params.take));
  }
  if (params.skip && params.skip > 0) {
    searchParams.set('skip', String(params.skip));
  }
  if (includeForPatientId && params.forPatientId) {
    searchParams.set('forPatientId', params.forPatientId);
  }
  const qs = searchParams.toString();
  return `/directory/search${qs ? `?${qs}` : ''}`;
}

export async function searchDirectoryCatalog(
  getToken: () => Promise<string | null>,
  params: SearchDirectoryCatalogParams = {},
): Promise<DirectorySearchResponseDto> {
  const token = await getToken().catch(() => null);
  const withPatientContext = Boolean(token && params.forPatientId);
  const url = buildDirectorySearchUrl(params, withPatientContext);
  try {
    return await api.get<DirectorySearchResponseDto>(() => Promise.resolve(token), url);
  } catch (err) {
    // Public directory endpoint allows anonymous queries when patient-scoped auth is rejected
    if (withPatientContext && err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      const publicUrl = buildDirectorySearchUrl(params, false);
      return api.get<DirectorySearchResponseDto>(() => Promise.resolve(null), publicUrl);
    }
    throw err;
  }
}

export async function getPractitionerProfile(
  getToken: () => Promise<string | null>,
  id: string,
  forPatientId?: string | null,
): Promise<PractitionerProfileDto | null> {
  const trimmedId = id.trim();
  if (!trimmedId) return null;

  const token = await getToken().catch(() => null);
  const withPatientContext = Boolean(token && forPatientId);
  const encodedId = encodeURIComponent(trimmedId);
  const url = withPatientContext && forPatientId
    ? `/practitioners/${encodedId}?forPatientId=${encodeURIComponent(forPatientId)}`
    : `/practitioners/${encodedId}`;

  try {
    return await api.get<PractitionerProfileDto>(() => Promise.resolve(token), url);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    if (withPatientContext && err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      try {
        return await api.get<PractitionerProfileDto>(() => Promise.resolve(null), `/practitioners/${encodedId}`);
      } catch (retryErr) {
        if (retryErr instanceof ApiError && retryErr.status === 404) {
          return null;
        }
        throw retryErr;
      }
    }
    throw err;
  }
}
