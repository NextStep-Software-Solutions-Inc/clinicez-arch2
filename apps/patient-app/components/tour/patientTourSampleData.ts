import type {
  HomeAppointmentsSectionDto,
  HomeRecentVitalsDto,
  TodayMedicationScheduleDto,
} from '../../services/api/homeApi';
import type { AppointmentItem } from '../../services/appointments/types';
import type { FileBrowserFile } from '../../services/files/types';

export const PATIENT_TOUR_SAMPLE_PREFIX = 'tour-sample-';

export function isPatientTourSampleId(id?: string | null): boolean {
  return Boolean(id && id.startsWith(PATIENT_TOUR_SAMPLE_PREFIX));
}

const tomorrowIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const twoDaysIso = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
const nowDate = new Date();
const todayStr = nowDate.toISOString().slice(0, 10);

export const SAMPLE_HOME_APPOINTMENTS: HomeAppointmentsSectionDto = {
  carouselState: 'active',
  scheduledCount: 1,
  pastVisitsCount: 2,
  upcomingItems: [
    {
      id: `${PATIENT_TOUR_SAMPLE_PREFIX}home-appt-1`,
      clinicId: `${PATIENT_TOUR_SAMPLE_PREFIX}clinic-1`,
      clinicName: 'Demo Family Clinic (Sample)',
      clinicAddress: 'Makati Medical Avenue, Metro Manila',
      providerId: `${PATIENT_TOUR_SAMPLE_PREFIX}doc-1`,
      providerName: 'Dr. Elena Mendoza',
      providerSpecialty: 'Family Medicine',
      providerAvatarUrl: null,
      scheduledAt: tomorrowIso,
      checkInOpensAt: tomorrowIso,
      durationMinutes: 30,
      status: 'confirmed',
      serviceType: 'Annual Wellness Checkup',
      checkedInAt: null,
      isCheckedIn: false,
    },
  ],
};

export const SAMPLE_HOME_VITALS: HomeRecentVitalsDto = {
  hasAnyReadings: true,
  lastRecordedAt: nowDate.toISOString(),
  lastSource: 'Sample Preview',
  heartRateBpm: 72,
  heartRateDeltaBpm: -2,
  heartRateSeries: [
    { recordedAt: nowDate.toISOString(), value: 74 },
    { recordedAt: nowDate.toISOString(), value: 73 },
    { recordedAt: nowDate.toISOString(), value: 72 },
  ],
  systolicBp: 118,
  diastolicBp: 76,
  bloodPressureStatus: 'Normal',
  bloodPressureSeries: [
    { recordedAt: nowDate.toISOString(), value: 120, secondaryValue: 78 },
    { recordedAt: nowDate.toISOString(), value: 119, secondaryValue: 77 },
    { recordedAt: nowDate.toISOString(), value: 118, secondaryValue: 76 },
  ],
  fastingBloodGlucoseMgDl: 94,
  bloodGlucoseStatus: 'Normal',
  bloodGlucoseSeries: [
    { recordedAt: nowDate.toISOString(), value: 96 },
    { recordedAt: nowDate.toISOString(), value: 95 },
    { recordedAt: nowDate.toISOString(), value: 94 },
  ],
  sleepDurationMinutes: 450,
  deepSleepMinutes: 105,
  sleepDeltaPercent: 5,
  sleepSeries: [
    { recordedAt: nowDate.toISOString(), value: 420 },
    { recordedAt: nowDate.toISOString(), value: 440 },
    { recordedAt: nowDate.toISOString(), value: 450 },
  ],
};

export const SAMPLE_HOME_SCHEDULE: TodayMedicationScheduleDto = {
  activeCount: 1,
  items: [
    {
      medicationId: `${PATIENT_TOUR_SAMPLE_PREFIX}med-1`,
      medicationName: 'Vitamin D3 1000 IU (Sample)',
      dosage: '1 tablet',
      frequency: 'Once daily',
      route: 'Oral',
      instructions: 'Take with breakfast',
      scheduledTimeLabel: '8:00 AM',
      isTakenToday: false,
      takenAt: null,
      logId: null,
    },
  ],
};

export const SAMPLE_APPOINTMENTS_LIST: AppointmentItem[] = [
  {
    id: `${PATIENT_TOUR_SAMPLE_PREFIX}appt-1`,
    patientId: `${PATIENT_TOUR_SAMPLE_PREFIX}patient`,
    clinic: {
      id: `${PATIENT_TOUR_SAMPLE_PREFIX}clinic-1`,
      name: 'Demo Family Clinic (Sample)',
      address: 'Makati Medical Avenue, Metro Manila',
    },
    provider: {
      id: `${PATIENT_TOUR_SAMPLE_PREFIX}doc-1`,
      name: 'Dr. Elena Mendoza',
      specialty: 'Family Medicine',
      credentials: ['MD', 'DFM'],
      affiliatedClinics: [],
      rating: 4.9,
    },
    serviceType: 'Annual Wellness Consultation',
    scheduledAt: tomorrowIso,
    durationMinutes: 30,
    status: 'confirmed',
    subject: 'Follow-up & Wellness Check',
    chiefComplaint: 'Annual checkup and blood pressure review',
    attachedDocuments: [],
    cachedAt: nowDate.toISOString(),
    paymentStatus: 'unpaid',
    invoiceAmount: 650,
    currency: 'PHP',
    isTeleconsult: false,
  },
  {
    id: `${PATIENT_TOUR_SAMPLE_PREFIX}appt-2`,
    patientId: `${PATIENT_TOUR_SAMPLE_PREFIX}patient`,
    clinic: {
      id: `${PATIENT_TOUR_SAMPLE_PREFIX}clinic-2`,
      name: 'Metro Multi-Specialty Clinic (Sample)',
      address: 'Ayala Triangle, Makati',
    },
    provider: {
      id: `${PATIENT_TOUR_SAMPLE_PREFIX}doc-2`,
      name: 'Dr. Marco Villanueva',
      specialty: 'Internal Medicine',
      credentials: ['MD', 'FPCP'],
      affiliatedClinics: [],
      rating: 4.8,
    },
    serviceType: 'Video Teleconsultation',
    scheduledAt: twoDaysIso,
    durationMinutes: 20,
    status: 'confirmed',
    subject: 'Lab Result Teleconsult',
    chiefComplaint: 'Review CBC & fasting glucose results',
    attachedDocuments: [],
    cachedAt: nowDate.toISOString(),
    paymentStatus: 'paid',
    invoiceAmount: 750,
    currency: 'PHP',
    isTeleconsult: true,
    teleconsultPaymentPolicy: 'Prepaid',
    teleconsultPaymentStatus: 'Paid',
  },
];

export const SAMPLE_FILES_LIST: FileBrowserFile[] = [
  {
    id: `${PATIENT_TOUR_SAMPLE_PREFIX}file-1`,
    patientId: `${PATIENT_TOUR_SAMPLE_PREFIX}patient`,
    clinicId: `${PATIENT_TOUR_SAMPLE_PREFIX}clinic-1`,
    documentTypeId: 'file-type-lab-result',
    name: 'Sample CBC Lab Result.pdf',
    title: 'Complete Blood Count (Sample)',
    type: 'application/pdf',
    mimeType: 'application/pdf',
    extension: 'pdf',
    sizeBytes: 245760,
    documentDate: todayStr,
    facilityName: 'Demo Family Clinic (Sample)',
    notes: 'Sample laboratory report preview',
    serverUrl: null,
    localPath: null,
    isCached: true,
    cloudObjectKey: null,
    syncStatus: 'synced',
    syncOperation: 'insert',
    syncError: null,
    lastSyncError: null,
    retryCount: 0,
    createdAt: nowDate,
    updatedAt: nowDate,
    deletedAt: null,
    syncedAt: nowDate,
    serverId: null,
    serverCreatedAt: null,
    serverUpdatedAt: null,
    kind: 'file',
    typeLabel: 'Lab Result',
    previewKind: 'pdf',
  },
  {
    id: `${PATIENT_TOUR_SAMPLE_PREFIX}file-2`,
    patientId: `${PATIENT_TOUR_SAMPLE_PREFIX}patient`,
    clinicId: `${PATIENT_TOUR_SAMPLE_PREFIX}clinic-1`,
    documentTypeId: 'file-type-prescription',
    name: 'Sample Prescription — Dr. Elena Mendoza.pdf',
    title: 'Outpatient Prescription (Sample)',
    type: 'application/pdf',
    mimeType: 'application/pdf',
    extension: 'pdf',
    sizeBytes: 128400,
    documentDate: todayStr,
    facilityName: 'Demo Family Clinic (Sample)',
    notes: 'Sample prescription document preview',
    serverUrl: null,
    localPath: null,
    isCached: true,
    cloudObjectKey: null,
    syncStatus: 'synced',
    syncOperation: 'insert',
    syncError: null,
    lastSyncError: null,
    retryCount: 0,
    createdAt: nowDate,
    updatedAt: nowDate,
    deletedAt: null,
    syncedAt: nowDate,
    serverId: null,
    serverCreatedAt: null,
    serverUpdatedAt: null,
    kind: 'file',
    typeLabel: 'Prescription',
    previewKind: 'pdf',
  },
];
