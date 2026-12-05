import type { AppointmentItem, AppointmentStatus } from '../../services/appointments/types';
import type { IconName } from '../ui/iconNames';

export interface VisitPrepChecklistItem {
  id: string;
  title: string;
  subtitle: string;
  icon: IconName;
  defaultCompleted?: boolean;
}

export interface VisitPrepGuideContent {
  title: string;
  subtitle: string;
  isTelehealth: boolean;
  providerName: string;
  items: VisitPrepChecklistItem[];
}

const GENERIC_PROVIDER_LABELS = new Set([
  'attending physician',
  'attending specialist',
  'attending clinician',
  'unknown provider',
  'to be assigned',
  'dr. unassigned',
]);

export function formatDoctorDisplayName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return 'Healthcare Provider';
  return trimmed.replace(/^(?:m\.?d\.?|dr\.?)\s+(?=\S)/i, 'Dr. ');
}

export function resolveDisplayProviderName(
  providerName: string | null | undefined,
  status?: AppointmentStatus,
): string {
  const trimmed = (providerName ?? '').trim();
  if (trimmed.length > 0) {
    return isConcreteProviderName(trimmed) ? formatDoctorDisplayName(trimmed) : trimmed;
  }
  return status === 'pending' ? 'To be assigned' : 'Attending Physician';
}

export function isConcreteProviderName(providerName: string | null | undefined): boolean {
  const trimmed = (providerName ?? '').trim();
  return trimmed.length > 0 && !GENERIC_PROVIDER_LABELS.has(trimmed.toLowerCase());
}

export function isTelehealthAppointment(
  appointment: Pick<AppointmentItem, 'isTeleconsult' | 'appointmentType' | 'serviceType' | 'notes'>,
): boolean {
  if (appointment.isTeleconsult === true) return true;
  const apptType = (appointment.appointmentType ?? '').trim().toLowerCase();
  if (apptType === 'teleconsult' || apptType === 'teleconsultation' || apptType === 'virtual') {
    return true;
  }
  const service = (appointment.serviceType ?? '').trim();
  if (/^(teleconsult(ation)?|virtual)$/i.test(service)) {
    return true;
  }
  if (typeof appointment.notes === 'string' && /Mode:\s*Telehealth Video/i.test(appointment.notes)) {
    return true;
  }
  return false;
}

export function buildVisitPrepGuide(appointment: AppointmentItem): VisitPrepGuideContent {
  const isTelehealth = isTelehealthAppointment(appointment);
  const providerName = resolveDisplayProviderName(appointment.provider?.name, appointment.status);
  const doctorPhrase = isConcreteProviderName(providerName) ? providerName : 'your physician';

  if (isTelehealth) {
    return {
      title: 'Before Your Virtual Visit',
      subtitle: 'Complete these quick checks before joining your video consultation.',
      isTelehealth: true,
      providerName,
      items: [
        {
          id: 'tele-camera-mic',
          title: 'Camera & Microphone Check',
          subtitle: 'Join your virtual waiting room 10 minutes early to test audio and video.',
          icon: 'video',
        },
        {
          id: 'tele-quiet-space',
          title: 'Quiet, Well-Lit Space',
          subtitle: 'Choose a private spot with a stable internet connection for your consultation.',
          icon: 'shieldCheck',
        },
        {
          id: 'tele-medications',
          title: 'Current Medication List & Questions',
          subtitle: `Have your prescriptions, recent vitals, and questions ready so ${doctorPhrase} can review them smoothly.`,
          icon: 'pill',
        },
      ],
    };
  }

  return {
    title: 'Before Your Visit',
    subtitle: 'Everything you need for a smooth, on-time clinic check-in.',
    isTelehealth: false,
    providerName,
    items: [
      {
        id: 'inperson-arrive-early',
        title: 'Arrive 10–15 Minutes Early',
        subtitle: 'Allows time for reception check-in, registration updates, and routine vitals.',
        icon: 'clock',
      },
      {
        id: 'inperson-id-insurance',
        title: 'Government Photo ID & PhilHealth / HMO Card',
        subtitle: 'Required for front-desk identification and coverage verification.',
        icon: 'idCard',
      },
      {
        id: 'inperson-medications',
        title: 'Current Prescription Bottles or Medication List',
        subtitle: `Helps ${doctorPhrase} review dosages and check for contraindications.`,
        icon: 'pill',
      },
      {
        id: 'inperson-fasting',
        title: 'No Fasting Required',
        subtitle: 'Normal meals and hydration are permitted unless your clinic specifically advised otherwise.',
        icon: 'info',
      },
    ],
  };
}
