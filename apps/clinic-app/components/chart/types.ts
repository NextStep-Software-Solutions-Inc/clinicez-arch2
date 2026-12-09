import type { TabOption } from '../ui/Tabs';
import type { IconName } from '../ui/Icon';
import type {
  ClinicPatient,
  PatientChart,
  ClinicRecordAttachmentRecord,
  AdministerVaccinePayload,
  RecordHistoricalImmunizationPayload,
  RecordAefiPayload,
  ConsultationRecord,
} from '../../services/clinicService';

export type VitalsHistorySection =
  | 'vitals'
  | 'physical_exam'
  | 'ros'
  | 'labs_ncd'
  | 'specialty';

export type ChartTab =
  | 'summary'
  | 'vitals'
  | 'encounters'
  | 'diagnostics'
  | 'procedures'
  | 'immunizations'
  | 'profiles'
  | 'vault'
  | 'documents'
  | 'dental';

export const CHART_TABS: TabOption<ChartTab>[] = [
  { value: 'summary', label: 'Summary', icon: 'dashboard' },
  { value: 'vitals', label: 'Vitals & Exams', icon: 'heartPulse' },
  { value: 'encounters', label: 'Encounters', icon: 'calendarClock' },
  { value: 'diagnostics', label: 'Diagnostics', icon: 'lab' },
  { value: 'procedures', label: 'Procedures', icon: 'bandage' },
  { value: 'immunizations', label: 'Vaccines', icon: 'syringe' },
  { value: 'profiles', label: 'Health Profiles', icon: 'fileHeart' },
  { value: 'vault', label: 'Doc Vault', icon: 'folderOpen' },
  { value: 'documents', label: 'Admin Vault', icon: 'fileBadge' },
];

export const DENTAL_CHART_TAB: TabOption<ChartTab> = {
  value: 'dental',
  label: 'Dental Chart',
  icon: 'tooth',
};

export const CHART_TAB_LABELS: Record<ChartTab, string> = {
  summary: 'Summary',
  vitals: 'Vitals & Exams',
  encounters: 'Encounters',
  diagnostics: 'Diagnostics',
  procedures: 'Procedures',
  immunizations: 'Immunizations',
  profiles: 'Health Profiles',
  vault: 'Doc Vault',
  documents: 'Admin Vault',
  dental: 'Dental Chart',
};

export function pushChartTabHistory<T extends string>(
  history: readonly T[],
  currentTab: T,
  nextTab: T,
  maxDepth = 20,
): T[] {
  if (nextTab === currentTab) {
    return [...history];
  }
  const next = [...history, currentTab];
  return next.length > maxDepth ? next.slice(next.length - maxDepth) : next;
}

export function popChartTabHistory<T extends string>(
  history: readonly T[],
  allowedTabs?: readonly T[],
): { previousTab: T | null; nextHistory: T[] } {
  if (history.length === 0) {
    return { previousTab: null, nextHistory: [] };
  }
  const allowedSet = allowedTabs ? new Set<T>(allowedTabs) : null;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const candidate = history[i];
    if (!allowedSet || allowedSet.has(candidate)) {
      return {
        previousTab: candidate,
        nextHistory: history.slice(0, i),
      };
    }
  }
  return { previousTab: null, nextHistory: [] };
}

export function getAvailableChartTabs(
  enableDentalModule?: boolean,
  hasDentalRecords?: boolean
): TabOption<ChartTab>[] {
  if (enableDentalModule || hasDentalRecords) {
    return [...CHART_TABS, DENTAL_CHART_TAB];
  }
  return CHART_TABS;
}

export type ChartLayoutMode = 'modal' | 'split' | 'drawer';

export const DEFAULT_CHART_LAYOUT: ChartLayoutMode = 'modal';

export interface ChartLayoutOptionMeta {
  id: ChartLayoutMode;
  label: string;
  shortLabel: string;
  badge: string;
  icon: IconName;
  description: string;
}

export const CHART_LAYOUT_OPTIONS: readonly ChartLayoutOptionMeta[] = [
  {
    id: 'modal',
    label: 'Centered Workstation Modal',
    shortLabel: 'Modal',
    badge: 'Standard Default',
    icon: 'layoutModal',
    description: 'Expansive centered dialog with 1-click Maximize toggle. Ideal for general consultations and balanced multitasking.',
  },
  {
    id: 'split',
    label: 'Split-Pane Clinical Workstation',
    shortLabel: 'Split-Pane',
    badge: 'Institutional EMR',
    icon: 'layoutSplit',
    description: 'Dual-column layout with persistent left navigation sidebar and wide clinical reading canvas. Ideal for deep chart review and specialist clinics.',
  },
  {
    id: 'drawer',
    label: 'Slide-Over Focus Drawer',
    shortLabel: 'Drawer',
    badge: 'Fast-Paced Triage',
    icon: 'layoutDrawer',
    description: 'Right-anchored offcanvas sheet occupying 75% screen width. Keeps the patient queue visible in peripheral view. Ideal for triage and front desk.',
  },
] as const;

/**
 * Standard props passed to each layout implementation.
 * Ensures strict decoupling and zero logic bleed across layout components.
 */
export interface ChartLayoutProps {
  patient: ClinicPatient | null;
  patientChart: PatientChart | null;
  loadingChart?: boolean;
  chartError?: string | null;
  patientAttachments?: ClinicRecordAttachmentRecord[];
  activeTab: ChartTab;
  onTabChange: (tab: ChartTab) => void;
  onClose: () => void;
  onRefreshChart?: () => void | Promise<void>;
  onEditDemographics: () => void;
  onUnlinkCloudAccount?: () => void;

  // In-modal quick layout switcher
  currentLayout: ChartLayoutMode;
  onSwitchLayout: (layout: ChartLayoutMode) => void;

  // Previous chart section navigation
  canGoBackTab?: boolean;
  previousTabLabel?: string | null;
  onBackTab?: () => void;

  // Clinical Tab Action Handlers
  onViewPrescriptionSlip?: (consultation: ConsultationRecord) => void;
  onOpenExternalDispense?: (consultation: ConsultationRecord) => void;
  onResumeDraftConsultation?: (consultation: ConsultationRecord) => void;
  onViewLabSlip?: (orderId: string) => void;
  onAttachExternalResult?: (orderId: string) => void;
  onUploadDocument?: () => void;
  onVerifyAttachment?: (attachmentId: string, isApproved: boolean, rejectionReason?: string) => Promise<void>;
  onDownloadAttachment?: (attachmentId: string, contentType?: string, fileName?: string) => Promise<void>;
  onAdministerVaccine?: (payload: AdministerVaccinePayload) => Promise<void>;
  onRecordHistoricalVaccine?: (payload: RecordHistoricalImmunizationPayload) => Promise<void>;
  onRecordAefi?: (immId: string, payload: RecordAefiPayload) => Promise<void>;
  availableTabs?: TabOption<ChartTab>[];
  focusToothNumber?: number;
  onOrderDentalProcedure?: (toothNumber: number, toothSurface?: string) => void;
  onVoidDentalCondition?: (toothNumber: number, recordId: string, reason?: string) => void | Promise<void>;
  onOrderProcedure?: () => void;
  onOrderDiagnostic?: () => void;
  initialVitalsSection?: VitalsHistorySection;
  onVitalsSectionChange?: (section: VitalsHistorySection) => void;
  onNavigateToVitalsSection?: (section: VitalsHistorySection) => void;
  onPressRecordVitals?: () => void;
  queueItemId?: string | null;
  allowDuplicateActive?: boolean;
}

export interface PatientChartModalProps {
  visible: boolean;
  patient: ClinicPatient | null;
  patientChart: PatientChart | null;
  loadingChart?: boolean;
  chartError?: string | null;
  patientAttachments?: ClinicRecordAttachmentRecord[];
  initialTab?: ChartTab;
  activeTab?: ChartTab;
  onTabChange?: (tab: ChartTab) => void;
  onClose: () => void;
  onRefreshChart?: () => void | Promise<void>;
  onPatientUpdated?: (updated: ClinicPatient) => void;
  onPressEdit?: () => void;
  onPressUnlinkCloudAccount?: () => void;
  /** Override layout mode; falls back to clinic setting or 'modal' */
  preferredLayout?: ChartLayoutMode;
  availableTabs?: TabOption<ChartTab>[];
  focusToothNumber?: number;
  onOrderDentalProcedure?: (toothNumber: number, toothSurface?: string) => void;
  onVoidDentalCondition?: (toothNumber: number, recordId: string, reason?: string) => void | Promise<void>;
  onOrderProcedure?: () => void;
  onOrderDiagnostic?: () => void;
  initialVitalsSection?: VitalsHistorySection;
  onVitalsSectionChange?: (section: VitalsHistorySection) => void;
  onNavigateToVitalsSection?: (section: VitalsHistorySection) => void;
  onPressRecordVitals?: () => void;
  queueItemId?: string | null;
  allowDuplicateActive?: boolean;

  // Tab Action Handlers
  onViewPrescriptionSlip?: (consultation: ConsultationRecord) => void;
  onOpenExternalDispense?: (consultation: ConsultationRecord) => void;
  onResumeDraftConsultation?: (consultation: ConsultationRecord) => void;
  onViewLabSlip?: (orderId: string) => void;
  onAttachExternalResult?: (orderId: string) => void;
  onUploadDocument?: () => void;
  onVerifyAttachment?: (attachmentId: string, isApproved: boolean, rejectionReason?: string) => Promise<void>;
  onDownloadAttachment?: (attachmentId: string, contentType?: string, fileName?: string) => Promise<void>;
  onAdministerVaccine?: (payload: AdministerVaccinePayload) => Promise<void>;
  onRecordHistoricalVaccine?: (payload: RecordHistoricalImmunizationPayload) => Promise<void>;
  onRecordAefi?: (immId: string, payload: RecordAefiPayload) => Promise<void>;
}
