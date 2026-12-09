import type { PatientQueueItem, QueueMetrics } from '../../services/clinicService';
import type { BillingLineItem } from '../../utils/billingUtils';

export const TOUR_SAMPLE_PREFIX = 'tour-sample-';

export function isTourSampleId(id?: string | null): boolean {
  return Boolean(id && id.startsWith(TOUR_SAMPLE_PREFIX));
}

export const SAMPLE_CLINIC_QUEUE_METRICS: QueueMetrics = {
  inQueue: 3,
  urgentTriage: 1,
  completedToday: 8,
  totalCheckedIn: 11,
  averageWaitTimeMinutes: 12,
};

const nowIso = new Date().toISOString();
const todayStr = nowIso.slice(0, 10);

export const SAMPLE_CLINIC_QUEUE_ITEMS: PatientQueueItem[] = [
  {
    id: `${TOUR_SAMPLE_PREFIX}q-1`,
    tenantId: `${TOUR_SAMPLE_PREFIX}tenant`,
    clinicId: `${TOUR_SAMPLE_PREFIX}clinic`,
    queueNumber: 'Q-001',
    sequenceNumber: 1,
    queueDate: todayStr,
    patientId: `${TOUR_SAMPLE_PREFIX}patient-1`,
    patientName: 'Juan Dela Cruz (Sample)',
    priority: 'Urgent',
    status: 'Waiting',
    checkInTime: nowIso,
    chiefComplaint: 'High fever & persistent cough (2 days)',
    hasVitals: false,
    visitType: 'Consultation',
  },
  {
    id: `${TOUR_SAMPLE_PREFIX}q-2`,
    tenantId: `${TOUR_SAMPLE_PREFIX}tenant`,
    clinicId: `${TOUR_SAMPLE_PREFIX}clinic`,
    queueNumber: 'Q-002',
    sequenceNumber: 2,
    queueDate: todayStr,
    patientId: `${TOUR_SAMPLE_PREFIX}patient-2`,
    patientName: 'Maria Santos (Sample)',
    doctorName: 'Dr. Elena Mendoza',
    priority: 'Routine',
    status: 'Triaged',
    checkInTime: nowIso,
    chiefComplaint: 'Annual wellness check & blood pressure follow-up',
    hasVitals: true,
    vitalsSummary: 'BP 118/76 · HR 72 bpm · Temp 36.6 C · SpO2 99%',
    roomOrStation: 'Room 1',
    visitType: 'Consultation',
  },
  {
    id: `${TOUR_SAMPLE_PREFIX}q-3`,
    tenantId: `${TOUR_SAMPLE_PREFIX}tenant`,
    clinicId: `${TOUR_SAMPLE_PREFIX}clinic`,
    queueNumber: 'Q-003',
    sequenceNumber: 3,
    queueDate: todayStr,
    patientId: `${TOUR_SAMPLE_PREFIX}patient-3`,
    patientName: 'Roberto Lim (Sample)',
    doctorName: 'Dr. Elena Mendoza',
    priority: 'Routine',
    status: 'InConsultation',
    checkInTime: nowIso,
    chiefComplaint: 'Fasting lipid panel & CBC lab review',
    hasVitals: true,
    vitalsSummary: 'BP 126/82 · HR 78 bpm · Temp 36.8 C · SpO2 98%',
    roomOrStation: 'Room 2',
    visitType: 'FollowUp',
  },
];

export interface SampleBillingRemittance {
  grossToday: number;
  cashInDrawer: number;
  gcashCollected: number;
  discountsGiven: number;
  totalUnpaidBalances: number;
}

export const SAMPLE_BILLING_REMITTANCE: SampleBillingRemittance = {
  grossToday: 12450,
  cashInDrawer: 7200,
  gcashCollected: 5250,
  discountsGiven: 1450,
  totalUnpaidBalances: 850,
};

export interface SampleBillingPatientInfo {
  key: string;
  patientId: string;
  patientName: string;
  queueItemId: string;
  queueNumber: string;
  visitType: string;
  doctorName: string;
}

export const SAMPLE_BILLING_PATIENT: SampleBillingPatientInfo = {
  key: `${TOUR_SAMPLE_PREFIX}billing-q2`,
  patientId: `${TOUR_SAMPLE_PREFIX}patient-2`,
  patientName: 'Maria Santos (Sample)',
  queueItemId: `${TOUR_SAMPLE_PREFIX}q-2`,
  queueNumber: 'Q-002',
  visitType: 'Consultation',
  doctorName: 'Dr. Elena Mendoza',
};

export const SAMPLE_BILLING_LINE_ITEMS: BillingLineItem[] = [
  {
    id: `${TOUR_SAMPLE_PREFIX}li-1`,
    code: 'CONS-OPD',
    name: 'General Medical Consultation',
    category: 'Service',
    price: 650,
    qty: 1,
    doctorName: 'Dr. Elena Mendoza',
  },
  {
    id: `${TOUR_SAMPLE_PREFIX}li-2`,
    code: 'LAB-CBC',
    name: 'Complete Blood Count (CBC)',
    category: 'Laboratory',
    price: 350,
    qty: 1,
  },
  {
    id: `${TOUR_SAMPLE_PREFIX}li-3`,
    code: 'MED-AMOX',
    name: 'Amoxicillin 500mg Capsule (10s)',
    category: 'Medication',
    price: 150,
    qty: 1,
  },
];
