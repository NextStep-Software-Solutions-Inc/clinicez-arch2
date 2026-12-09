import type { TourDefinition, TourStep } from '@clinicez/guided-tour';
import { PERMISSIONS } from '../../constants/permissions';

export interface ClinicTourRoleContext {
  role?: string | null;
  permissions: string[];
  can: (permission: string) => boolean;
  isWorkstation: boolean;
  facilityName?: string;
  navigate?: (route: string, params?: Record<string, unknown>) => void;
}

export interface ClinicChecklistInput {
  facilityName?: string;
  hasAddress: boolean;
  roomsCount: number;
  staffCount: number;
  welcomeTourCompleted: boolean;
}

export interface ClinicChecklistStep {
  id: 'readiness' | 'rooms' | 'staff' | 'quick-tour';
  stepNumber: number;
  title: string;
  subtitle: string;
  done: boolean;
  actionLabel: string;
}

export interface ClinicChecklistSummary {
  steps: ClinicChecklistStep[];
  completedCount: number;
  totalCount: number;
  progressPercent: number;
  allComplete: boolean;
}

function hasRoleAccess(ctx: ClinicTourRoleContext, permission: string): boolean {
  if (ctx.role === 'Admin') return true;
  if (ctx.can(permission)) return true;
  return ctx.permissions.includes(permission);
}

/**
 * Builds the role- and permission-scoped guided tour catalog for clinic-app.
 * `clinic-welcome` is available to every signed-in staff role; workflow walkthroughs
 * are filtered by clinical/billing permissions and launched on-demand from `?` Help.
 */
export function buildClinicTours(ctx: ClinicTourRoleContext): TourDefinition[] {
  const facilityLabel = ctx.facilityName?.trim() || 'your clinic';
  const roleLabel = ctx.role?.trim() ? ` (${ctx.role.trim()})` : '';

  const tours: TourDefinition[] = [
    {
      id: 'clinic-welcome',
      version: 1,
      title: 'Workstation Quick Tour',
      subtitle: 'Core navigation, Cmd+K search, live queue & alerts',
      estimatedSeconds: 45,
      steps: [
        {
          id: 'welcome-intro',
          badge: 'Quick Tour',
          placement: 'center',
          title: `Welcome to ${facilityLabel}`,
          description: `Here is a quick tour of your Clinic EZ workstation${roleLabel}. You can skip anytime or replay it from the ? Help button.`,
        },
        ctx.isWorkstation
          ? {
              id: 'nav-sidebar',
              targetId: 'clinic.nav.sidebar',
              badge: 'Navigation',
              placement: 'right',
              skipIfMissing: true,
              title: 'Workspace Modules',
              description:
                'Switch between Dashboard, Patients, Consultations, Appointments, Billing, and Settings. Modules adapt automatically to your role.',
            }
          : {
              id: 'nav-bottom-bar',
              targetId: 'clinic.nav.bottomBar',
              badge: 'Navigation',
              placement: 'top',
              skipIfMissing: true,
              title: 'Module Navigation',
              description:
                'Jump between your core clinical and operations modules here, or tap More for additional tools.',
            },
        {
          id: 'global-search',
          targetId: 'clinic.header.search',
          badge: 'Productivity',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Instant Global Search',
          description:
            'Press Cmd+K (or Ctrl+K) anytime to jump straight to patients, visits, quick actions, or clinic settings.',
        },
        {
          id: 'dashboard-tabs',
          targetId: 'clinic.dashboard.tabs',
          badge: 'Dashboard',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigate?.('Dashboard', { tab: 'QUEUE' }),
          title: 'Live Queue, Analytics & Reports',
          description:
            'Monitor today’s live patient flow, review clinical analytics, or export EOD reports from these three tabs.',
        },
        {
          id: 'header-utilities',
          targetId: 'clinic.header.utilities',
          badge: 'Alerts & Comms',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Comms & STAT Notifications',
          description:
            'Open clinic chat & triage inbox or check urgent STAT clinical notifications right from the header.',
        },
        {
          id: 'header-help',
          targetId: 'clinic.header.help',
          badge: 'Always Available',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Quick Tours & Help Anytime',
          description:
            'Click the ? button anytime for role-specific walkthroughs, or visit My Profile → Preferences to replay tips.',
        },
      ],
    },
  ];

  if (hasRoleAccess(ctx, PERMISSIONS.queueRead)) {
    tours.push({
      id: 'clinic-queue',
      version: 1,
      title: 'Queue & Triage Walkthrough',
      subtitle: 'Live stats, status filters & sample patient queue flow',
      estimatedSeconds: 35,
      sampleMode: true,
      steps: [
        {
          id: 'queue-tabs',
          targetId: 'clinic.dashboard.tabs',
          badge: 'Queue Flow',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigate?.('Dashboard', { tab: 'QUEUE' }),
          title: 'Live OPD Queue',
          description:
            'All walk-ins and checked-in appointments flow through Live Queue with real-time counts and urgency badges.',
        },
        {
          id: 'queue-filters',
          targetId: 'clinic.queue.filters',
          badge: 'Filtering',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Filter by Visit Stage',
          description:
            'Focus on Waiting patients for triage, Triaged patients ready for the doctor, or Procedure Bay & Completed visits.',
        },
        {
          id: 'queue-list',
          targetId: 'clinic.queue.list',
          badge: 'Sample Preview',
          placement: 'top',
          skipIfMissing: true,
          title: 'Triage, Call & Handoff Cards',
          description:
            'Each queue card lets nurses record vitals, call patients to consultation rooms, put visits on hold, or hand off to Billing.',
        },
      ],
    });
  }

  if (hasRoleAccess(ctx, PERMISSIONS.consultationsRead)) {
    tours.push({
      id: 'clinic-consultations',
      version: 1,
      title: 'Consultation Chart Tour',
      subtitle: 'Queue toolbar, patient chips & clinical charting',
      estimatedSeconds: 40,
      sampleMode: true,
      steps: [
        {
          id: 'consult-intro',
          badge: 'Consultations',
          placement: 'center',
          onBeforeEnter: () => ctx.navigate?.('Consultations'),
          title: 'Physician Consultation Workspace',
          description:
            'Manage waiting patients, resume past drafts, and complete SOAP notes, orders, and prescriptions from one workspace.',
        },
        {
          id: 'consult-toolbar',
          targetId: 'clinic.consultations.header',
          badge: 'Queue Controls',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Filter Queue & Call Next Patient',
          description:
            'Switch between Waiting for Doctor, My Room, Pending Procedure, or Past Drafts, and use Call Next to bring in the next patient.',
        },
        {
          id: 'consult-queue-list',
          targetId: 'clinic.consultations.queueList',
          badge: 'Sample Preview',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Select a Patient to Chart',
          description:
            'Pick any queued patient chip to open their longitudinal chart, vitals history, SOAP note editor, labs, and e-prescriptions.',
        },
      ],
    });
  }

  if (hasRoleAccess(ctx, PERMISSIONS.billingRead)) {
    tours.push({
      id: 'clinic-billing',
      version: 1,
      title: 'Billing & Cashier Tour',
      subtitle: 'Sample invoice, statutory discounts & payment checkout',
      estimatedSeconds: 45,
      sampleMode: true,
      steps: [
        {
          id: 'billing-workspace',
          targetId: 'clinic.billing.workspace',
          badge: 'Billing & Cashier',
          placement: 'bottom',
          skipIfMissing: true,
          onBeforeEnter: () => ctx.navigate?.('Billing', { mode: 'queue' }),
          title: 'Daily Totals & Billing Modes',
          description:
            'Track today’s gross collection, cash in drawer, GCash, and discounts, or switch between Queue, Unsettled, Paid, Registry, and Retail modes.',
        },
        {
          id: 'billing-patient',
          targetId: 'clinic.billing.patientSelector',
          badge: 'Step 1 · Sample',
          placement: 'bottom',
          skipIfMissing: true,
          title: 'Select Patient to Bill',
          description:
            'Patients finishing triage or consultation appear here automatically. We loaded a sample patient (Maria Santos) to preview a complete bill.',
        },
        {
          id: 'billing-items',
          targetId: 'clinic.billing.invoiceItems',
          badge: 'Step 2 · Sample',
          placement: 'top',
          skipIfMissing: true,
          title: 'Review & Add Line Items',
          description:
            'Consultation fees, lab orders, and dispensed medicines appear automatically—or add extra services and custom supplies.',
        },
        {
          id: 'billing-discounts',
          targetId: 'clinic.billing.discounts',
          badge: 'Step 3 · Sample',
          placement: 'top',
          skipIfMissing: true,
          title: 'Apply Statutory or PhilHealth Discounts',
          description:
            'Apply Senior Citizen (20%), PWD (20%), or PhilHealth YAKAP coverage with automatic VAT and ceiling calculations.',
        },
        {
          id: 'billing-payment',
          targetId: 'clinic.billing.payment',
          badge: 'Step 4 · Sample',
          placement: 'left',
          skipIfMissing: true,
          title: 'Collect Payment & Print Receipt',
          description:
            'Choose Cash, GCash, Maya, or Card, preview change due, or defer with a promissory note before issuing the official receipt.',
        },
      ],
    });
  }

  const workflowSteps: TourStep[] = [
    {
      id: 'wf-intro',
      badge: 'Full Workflow',
      placement: 'center',
      onBeforeEnter: () => ctx.navigate?.('Dashboard', { tab: 'QUEUE' }),
      title: `Complete Clinic Workflow — ${facilityLabel}`,
      description:
        'Follow an end-to-end patient visit across Queue, Patients, Consultations, Appointments, and Billing using temporary sample data.',
    },
  ];

  if (hasRoleAccess(ctx, PERMISSIONS.queueRead)) {
    workflowSteps.push({
      id: 'wf-queue',
      targetId: 'clinic.queue.list',
      badge: '1 · Check-In & Triage',
      placement: 'top',
      skipIfMissing: true,
      onBeforeEnter: () => ctx.navigate?.('Dashboard', { tab: 'QUEUE' }),
      title: 'Live Queue & Triage',
      description:
        'Reception checks in patients here and nurses record vitals, urgency badges (STAT/Urgent/Routine), and room assignments.',
    });
  }

  if (hasRoleAccess(ctx, PERMISSIONS.patientsRead)) {
    workflowSteps.push({
      id: 'wf-patients',
      targetId: 'clinic.patients.workspace',
      badge: '2 · Patient Registry',
      placement: 'bottom',
      skipIfMissing: true,
      onBeforeEnter: () => ctx.navigate?.('Patients'),
      title: 'Patient Directory & Intake',
      description:
        'Search clinic charts, register walk-in patients, approve Patient App join requests, or scan a patient’s Health Pass QR.',
    });
  }

  if (hasRoleAccess(ctx, PERMISSIONS.consultationsRead)) {
    workflowSteps.push({
      id: 'wf-consultations',
      targetId: 'clinic.consultations.queueList',
      badge: '3 · Consultation',
      placement: 'bottom',
      skipIfMissing: true,
      onBeforeEnter: () => ctx.navigate?.('Consultations'),
      title: 'Doctor Consultation & Charting',
      description:
        'Call triaged patients into your room, review longitudinal charts, enter SOAP notes, order labs, and issue e-prescriptions.',
    });
  }

  if (hasRoleAccess(ctx, PERMISSIONS.appointmentsRead)) {
    workflowSteps.push({
      id: 'wf-appointments',
      targetId: 'clinic.appointments.workspace',
      badge: '4 · Scheduling',
      placement: 'bottom',
      skipIfMissing: true,
      onBeforeEnter: () => ctx.navigate?.('Appointments'),
      title: 'Appointments & Doctor Rosters',
      description:
        'Manage daily, weekly, and monthly bookings, follow-up visits, and physician shift rosters.',
    });
  }

  if (hasRoleAccess(ctx, PERMISSIONS.billingRead)) {
    workflowSteps.push(
      {
        id: 'wf-billing-patient',
        targetId: 'clinic.billing.patientSelector',
        badge: '5 · Billing & Checkout',
        placement: 'bottom',
        skipIfMissing: true,
        onBeforeEnter: () => ctx.navigate?.('Billing', { mode: 'queue' }),
        title: 'Patient Bill & Line Items',
        description:
          'Completed visits automatically populate here with their consultation, lab, and medication charges.',
      },
      {
        id: 'wf-billing-payment',
        targetId: 'clinic.billing.payment',
        badge: '6 · Settlement',
        placement: 'left',
        skipIfMissing: true,
        title: 'Discounts & Official Receipt',
        description:
          'Apply Senior/PWD/PhilHealth coverage, record Cash or digital payments, and print thermal or full-page receipts.',
      },
    );
  }

  workflowSteps.push({
    id: 'wf-done',
    badge: 'Workflow Complete',
    placement: 'center',
    onBeforeEnter: () => ctx.navigate?.('Dashboard', { tab: 'QUEUE' }),
    title: 'You’re Ready to Run Clinic EZ',
    description:
      'Sample preview data has been cleared. Open ? Help anytime to replay this full walkthrough or any individual station tour.',
  });

  if (workflowSteps.length > 2) {
    tours.push({
      id: 'clinic-full-workflow',
      version: 1,
      title: 'Complete Clinic Workflow Tour',
      subtitle: 'Multi-screen patient journey with sample queue & billing data',
      estimatedSeconds: 90,
      sampleMode: true,
      steps: workflowSteps,
    });
  }

  return tours;
}

export function evaluateClinicOnboardingChecklist(
  input: ClinicChecklistInput,
): ClinicChecklistSummary {
  const steps: ClinicChecklistStep[] = [
    {
      id: 'readiness',
      stepNumber: 1,
      title: 'Review Facility Profile & Readiness',
      subtitle: 'Verify clinic name, address & DOH/PhilHealth readiness checks',
      done: Boolean(input.facilityName?.trim() && input.hasAddress),
      actionLabel: 'Open Readiness',
    },
    {
      id: 'rooms',
      stepNumber: 2,
      title: 'Configure Rooms & Clinical Stations',
      subtitle: 'Set up triage, consultation, and procedure rooms',
      done: input.roomsCount > 0,
      actionLabel: 'Configure Rooms',
    },
    {
      id: 'staff',
      stepNumber: 3,
      title: 'Invite Staff & Assign Roles',
      subtitle: 'Add doctors, nurses, receptionists, and cashiers',
      done: input.staffCount > 1,
      actionLabel: 'Manage Staff',
    },
    {
      id: 'quick-tour',
      stepNumber: 4,
      title: 'Complete the Workstation Quick Tour',
      subtitle: '45-second spotlight tour of navigation, search & live queue',
      done: input.welcomeTourCompleted,
      actionLabel: input.welcomeTourCompleted ? 'Replay Tour' : 'Start Tour',
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const totalCount = steps.length;
  const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 100;

  return {
    steps,
    completedCount,
    totalCount,
    progressPercent,
    allComplete: completedCount >= totalCount,
  };
}
