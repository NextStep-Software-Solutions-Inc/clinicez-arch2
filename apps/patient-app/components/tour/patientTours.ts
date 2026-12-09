import type { TourDefinition } from '@clinicez/guided-tour';

export interface PatientTourContextConfig {
  isWebWorkstation: boolean;
  navigateToHome?: () => void;
  navigateToRecords?: () => void;
  navigateToAppointments?: () => void;
  navigateToMessages?: () => void;
}

export interface AutoStartPatientTourInput {
  isHydrated: boolean;
  isMainReady: boolean;
  isLocked: boolean;
  isHomeReady: boolean;
  isPending: boolean;
}

/**
 * Pure gating predicate ensuring the first-time Home spotlight tour never overlaps
 * skeleton loaders, pre-auth onboarding, or the PIN LockScreen.
 */
export function shouldAutoStartPatientHomeTour(input: AutoStartPatientTourInput): boolean {
  return (
    input.isHydrated &&
    input.isMainReady &&
    !input.isLocked &&
    input.isHomeReady &&
    input.isPending
  );
}

/**
 * Builds the guided tour catalog for patient-app, including deep cross-screen navigation
 * across Home, Records, Appointments, and Messages with ephemeral sample data previews.
 */
export function buildPatientTours(ctx: PatientTourContextConfig): TourDefinition[] {
  return [
    {
      id: 'patient-home-tour',
      version: 1,
      title: 'Full App Walkthrough',
      subtitle: 'Home, Digital Health Pass, Records, Appointments & Messages',
      estimatedSeconds: 50,
      sampleMode: true,
      steps: [
        {
          id: 'welcome-intro',
          badge: 'Quick Tour',
          placement: 'center',
          onBeforeEnter: () => ctx.navigateToHome?.(),
          title: 'Welcome to Clinic EZ',
          description:
            'Here is a quick interactive tour across Home, Records, Appointments, and Messages. Sample preview items may appear temporarily and are never saved.',
        },
        {
          id: 'health-pass',
          targetId: 'patient.home.healthPass',
          badge: 'Check-In',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Your Digital Health Pass',
          description:
            'Tap your Health Pass anytime to show your clinic QR code at check-in or quickly review your blood type and emergency profile.',
        },
        {
          id: 'quick-actions',
          targetId: 'patient.home.quickActions',
          badge: 'Shortcuts',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'One-Tap Quick Actions',
          description:
            'Book an appointment, find partner clinics, log home vitals, or share medical records securely in one tap.',
        },
        {
          id: 'appointments',
          targetId: 'patient.home.appointments',
          badge: 'Home · Visits',
          placement: 'top',
          skipIfMissing: true,
          title: 'Upcoming Appointments',
          description:
            'Track upcoming clinic bookings, get turn-by-turn directions, and stay updated on visit confirmations right from Home.',
        },
        {
          id: 'vitals-meds',
          targetId: 'patient.home.vitals',
          badge: 'Home · Health',
          placement: 'top',
          skipIfMissing: true,
          title: 'Recent Vitals & Daily Schedule',
          description:
            'Log blood pressure, heart rate, glucose, and sleep trends, and track today’s medication reminders.',
        },
        {
          id: 'records-tab',
          targetId: 'patient.records.list',
          badge: 'Records Tab',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigateToRecords?.(),
          title: 'Health Records & Lab Vault',
          description:
            'Browse your lab results, prescriptions, and uploaded documents offline, filter by category, and share securely with clinics.',
        },
        {
          id: 'appointments-tab',
          targetId: 'patient.appointments.list',
          badge: 'Appointments Tab',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigateToAppointments?.(),
          title: 'Appointments & Teleconsults',
          description:
            'View upcoming in-clinic visits or video teleconsultations, attach pre-visit files, reschedule, or join calls from here.',
        },
        {
          id: 'messages-tab',
          targetId: 'patient.messages.inbox',
          badge: 'Messages Tab',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigateToMessages?.(),
          title: 'Clinic Care Team Inbox',
          description:
            'Send direct inquiries and receive care updates from connected clinics, laboratories, and pharmacies.',
        },
        {
          id: 'navigation',
          targetId: ctx.isWebWorkstation ? 'patient.nav.webSidebar' : undefined,
          badge: 'All Set',
          placement: ctx.isWebWorkstation ? 'right' : 'center',
          onBeforeEnter: () => ctx.navigateToHome?.(),
          title: 'Navigate Your Care Anytime',
          description: ctx.isWebWorkstation
            ? 'Move between Home, Records, Appointments, Messages, and Settings from the sidebar. Replay this tour anytime via Quick Tour or Settings.'
            : 'Switch between Home, Records, Appointments, and Messages from the bottom tabs anytime. Replay this tour anytime in Settings → Help & Guided Tour.',
        },
      ],
    },
    {
      id: 'patient-records-tour',
      version: 1,
      title: 'Records & Sharing Guide',
      subtitle: 'Sample lab results, prescriptions & category filtering',
      estimatedSeconds: 20,
      sampleMode: true,
      steps: [
        {
          id: 'records-intro',
          targetId: 'patient.records.list',
          badge: 'Records',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigateToRecords?.(),
          title: 'Health Records & Sharing',
          description:
            'Filter lab results, prescriptions, and uploaded documents by category, preview offline anytime, and generate QR passes for clinics.',
        },
      ],
    },
    {
      id: 'patient-appointments-tour',
      version: 1,
      title: 'Appointments & Teleconsult Guide',
      subtitle: 'Sample clinic visits, video teleconsults & directions',
      estimatedSeconds: 20,
      sampleMode: true,
      steps: [
        {
          id: 'appointments-intro',
          targetId: 'patient.appointments.list',
          badge: 'Appointments',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigateToAppointments?.(),
          title: 'Appointments & Teleconsult',
          description:
            'Manage upcoming and past visits, attach pre-visit documents, get clinic directions, and join video consultations directly from here.',
        },
      ],
    },
  ];
}
