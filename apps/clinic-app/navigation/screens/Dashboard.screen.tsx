import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, useWindowDimensions } from 'react-native';
import { useNavigation, useFocusEffect, useRoute } from '@react-navigation/native';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { usePersistedScrollPosition } from '../../hooks/usePersistedScrollPosition';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import {
  ThemedText,
  Badge,
  BadgeVariant,
  Button,
  Chip,
  Tabs,
  SearchBar,
  ActionMenu,
  Card,
  CardHeader,
  CardContent,
  StatCard,
  ProgressBar,
  Input,
  Modal,
  EmptyState,
  ErrorState,
  Skeleton,
  SkeletonList,
  SkeletonStat,
  Icon,
} from '@ui';
import { ResponsiveLayout } from '@layout';
import { theme } from '@constants/theme';
import { useClinic } from '@context/ClinicContext';
import { useStaff, formatStaffName } from '@context/StaffContext';
import QueueRoutingSelector from '../../components/queue/QueueRoutingSelector';
import { Alert, notify } from '@utils/feedback';
import { openDocument, downloadDocument } from '../../services/documentOpener';
import {
  TrendLineChart,
  TenderDonutChart,
  MorbidityDistributionChart,
  WorkloadBarChart,
  HourlyFlowBarChart,
  AcuityDonutChart,
} from '../../components/analytics';
import DateRangePickerModal from '../../components/ui/DateRangePickerModal';
import DatePickerModal from '../../components/ui/DatePickerModal';
import {
  clinicService,
  PatientQueueItem,
  ClinicPatient,
  PediatricZScoreResult,
  QueueMetrics,
  QueueStatus,
  QueuePriority,
  TriageVitals,
  RecordTriageRequest,
  ClinicAnalytics,
  DailyEodReport,
  MorbidityReport,
  TaxDiscountAuditReport,
  DoctorSharesReport,
  ClinicCensusReport,
  CensusSummary,
  CensusDemographicsBreakdown,
  CensusAcuityBreakdown,
  CensusProviderBreakdown,
  CensusItem,
  CensusFilterOptions,
  VisitType,
  VisitWorkflowMode,
  HealthScreeningRecord,
  ClinicDispensingLogRecord,
  resolveCensusLedgerEntryMeta,
  resolveCensusVisitServiceRows,
  resolveCensusIsolatedServiceRows,
  mapCensusVisitTypeLabel,
  normalizeCensusDisplayField,
  isPhysicianConsultationVisitType,
  isNurseAssessmentVisitType,
  RosCategoryCode,
  TriageDispensedItemInput,
  getManilaTodayStr,
  formatClinicDate,
  formatClinicTime,
} from '../../services/clinicService';
import ForceEodConfirmationModal from '../../components/queue/ForceEodConfirmationModal';
import DivertEmergencyModal from '../../components/queue/DivertEmergencyModal';
import HealthScreeningModal from '../../components/screening/HealthScreeningModal';
import IssueMedicalCertificateModal from '../../components/patient/IssueMedicalCertificateModal';
import {
  EditVitalsModal,
  NurseCareAndOtcDispensingSection,
  getRosShortLabel,
  isVisitTypeEligibleForOtcDispensing,
} from '../../components/consultation';

export const DASHBOARD_TABS = ['QUEUE', 'ANALYTICS', 'REPORTS'] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

export const REPORT_TYPES = [
  'DAILY_EOD',
  'CENSUS',
  'DISPENSING_LEDGER',
  'MORBIDITY',
  'TAX_DISCOUNT',
  'DOCTOR_SHARES',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const QUEUE_FILTERS = [
  'ALL',
  'Waiting',
  'Triaged',
  'InConsultation',
  'PendingProcedure',
  'OnHold',
  'NoShow',
  'Completed',
] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number];

export const DASHBOARD_ACTIVE_TAB_STORAGE_KEY = 'clinicez_dashboard_active_tab';
export const DASHBOARD_REPORT_TYPE_STORAGE_KEY = 'clinicez_dashboard_report_type';
export const DASHBOARD_QUEUE_FILTER_STORAGE_KEY = 'clinicez_dashboard_queue_filter';

export const QUEUE_FILTER_VALUE_ALIASES: Record<string, QueueFilter> = {
  all: 'ALL',
  waiting: 'Waiting',
  triage: 'Triaged',
  triaged: 'Triaged',
  in_consultation: 'InConsultation',
  'in-consultation': 'InConsultation',
  inconsultation: 'InConsultation',
  consultation: 'InConsultation',
  procedure: 'PendingProcedure',
  procedure_bay: 'PendingProcedure',
  'procedure-bay': 'PendingProcedure',
  procedurebay: 'PendingProcedure',
  pending_procedure: 'PendingProcedure',
  'pending-procedure': 'PendingProcedure',
  pendingprocedure: 'PendingProcedure',
  on_hold: 'OnHold',
  'on-hold': 'OnHold',
  onhold: 'OnHold',
  no_show: 'NoShow',
  'no-show': 'NoShow',
  noshow: 'NoShow',
  completed: 'Completed',
  done: 'Completed',
};

export interface DashboardRouteParams {
  tab?: string;
  report?: string;
  status?: string;
  queueStatus?: string;
  queueFilter?: string;
  preset?: string;
  acuity?: string;
  visitType?: string;
  repPreset?: string;
  repStart?: string;
  repEnd?: string;
  eodDate?: string;
}

export function isDashboardPathname(pathname?: string | null): boolean {
  const clean = (pathname || '').trim().toLowerCase().replace(/\/+$/, '');
  return clean === '' || clean === '/dashboard' || clean.endsWith('/dashboard');
}

function useOptionalDashboardRoute(): { params?: DashboardRouteParams } | null {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useRoute<any>();
  } catch {
    return null;
  }
}

const PRIORITY_OPTIONS: QueuePriority[] = ['Routine', 'Urgent', 'Emergency'];

const peso = (value?: number | null) =>
  `₱${(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const parseOptionalInt = (value: string): number | undefined => {
  const parsed = parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
};

const parseOptionalFloat = (value: string): number | undefined => {
  const parsed = parseFloat(value);
  return Number.isNaN(parsed) ? undefined : parsed;
};

const waitingMinutes = (checkInTime: string): number | null => {
  const started = new Date(checkInTime).getTime();
  if (Number.isNaN(started)) return null;
  return Math.max(0, Math.round((Date.now() - started) / 60000));
};

const priorityVariant = (priority: QueuePriority): BadgeVariant => {
  switch (priority) {
    case 'Emergency':
      return 'emergency';
    case 'Urgent':
      return 'urgent';
    default:
      return 'routine';
  }
};

const statusBadge = (status: QueueStatus): { label: string; variant: BadgeVariant; icon?: string } => {
  switch (status) {
    case 'Waiting':
      return { label: 'Waiting', variant: 'warning' };
    case 'Triaged':
      return { label: 'Triaged', variant: 'success' };
    case 'InConsultation':
      return { label: 'In consultation', variant: 'purple' };
    case 'OnHold':
      return { label: 'On hold', variant: 'warning', icon: 'clock' };
    case 'NoShow':
      return { label: 'No show', variant: 'neutral', icon: 'alertCircle' };
    case 'Cancelled':
      return { label: 'Cancelled', variant: 'neutral', icon: 'close' };
    case 'PendingProcedure':
      return { label: 'Procedure bay', variant: 'urgent' };
    case 'ReEvaluation':
      return { label: 'Re-evaluation', variant: 'emergency' };
    case 'Completed':
      return { label: 'Completed', variant: 'neutral' };
    case 'DischargedNonDoctor':
      return { label: 'Discharged (Non-Doctor)', variant: 'success', icon: 'check' };
    case 'Diverted':
      return { label: 'Diverted (ER Transfer)', variant: 'emergency', icon: 'alert' };
    default:
      return { label: status, variant: 'neutral' };
  }
};

const getServiceBadge = (
  visitType?: VisitType | string
): { label: string; variant: BadgeVariant; icon?: string } => {
  switch (visitType) {
    case 'PreventiveHealthAssessment':
      return { label: 'Preventive Health Assessment', variant: 'info', icon: 'heartPulse' };
    case 'AcuteIllnessConsultation':
      return { label: 'Acute Illness Consultation', variant: 'primary', icon: 'activity' };
    case 'ChronicDiseaseFollowUp':
      return { label: 'Chronic Disease Follow-Up', variant: 'primary', icon: 'refresh' };
    case 'UrgentCareVisit':
      return { label: 'Urgent Care Visit', variant: 'urgent', icon: 'emergency' };
    case 'RoutineCheckup':
      return { label: 'Routine Checkup', variant: 'primary', icon: 'stethoscope' };
    default:
      return { label: '', variant: 'neutral' };
  }
};

type MeasurementPosture = 'STANDING' | 'RECUMBENT';

const getZScoreBadgeVariant = (category?: string): BadgeVariant => {
  if (!category) return 'neutral';
  const c = category.toLowerCase();
  if (c.includes('severely') || c.includes('obese')) return 'emergency';
  if (c.includes('moderately') || c.includes('overweight') || c.includes('stunted') || c.includes('wasted')) return 'warning';
  if (c.includes('normal')) return 'success';
  return 'info';
};

interface TriageForm {
  bpSys: string;
  bpDia: string;
  hr: string;
  rr: string;
  temp: string;
  spo2: string;
  height: string;
  weight: string;
  pain: string;
  visualAcuityLeft: string;
  visualAcuityRight: string;
  headCircumference: string;
  midUpperArmCircumference: string;
  posture: MeasurementPosture;
  notes: string;
  priority: QueuePriority;
  preAssessmentNotes: string;
  preAssessmentRemarks: string;
  homeInstructions: string;
  rosCategory: RosCategoryCode;
  dispensedItems: TriageDispensedItemInput[];
}

const EMPTY_TRIAGE: TriageForm = {
  bpSys: '',
  bpDia: '',
  hr: '',
  rr: '',
  temp: '',
  spo2: '',
  height: '',
  weight: '',
  pain: '',
  visualAcuityLeft: '',
  visualAcuityRight: '',
  headCircumference: '',
  midUpperArmCircumference: '',
  posture: 'STANDING',
  notes: '',
  priority: 'Routine',
  preAssessmentNotes: '',
  preAssessmentRemarks: '',
  homeInstructions: '',
  rosCategory: 'EssentiallyNormal',
  dispensedItems: [],
};

function DataRow({
  label,
  value,
  emphasize,
  striped,
  isLast,
}: {
  label: string;
  value: string | number;
  emphasize?: boolean;
  striped?: boolean;
  isLast?: boolean;
}) {
  return (
    <View
      style={[
        styles.dataRow,
        striped && styles.dataRowStriped,
        emphasize && styles.dataRowEmphasize,
        isLast && styles.dataRowLast,
      ]}
    >
      <ThemedText
        variant={emphasize ? 'bodyBold' : 'body'}
        color={emphasize ? theme.colors.text : theme.colors.textSecondary}
        style={styles.dataLabel}
      >
        {label}
      </ThemedText>
      <ThemedText
        variant={emphasize ? 'bodyBold' : 'body'}
        color={theme.colors.text}
        style={styles.reportZebraValue}
      >
        {value}
      </ThemedText>
    </View>
  );
}

function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <Card>
      <CardContent>
        <SkeletonList rows={rows} />
      </CardContent>
    </Card>
  );
}


function formatTimeOnly(timeStr?: string | null): string {
  if (!timeStr) return '—';
  try {
    const d = new Date(timeStr);
    if (Number.isNaN(d.getTime())) return timeStr;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return timeStr;
  }
}

function formatDateRangeLabel(start?: string, end?: string): string {
  const cleanStart = start ? start.slice(0, 10) : '';
  const cleanEnd = end ? end.slice(0, 10) : '';
  if (!cleanStart && !cleanEnd) return 'All Time';
  if (cleanStart && !cleanEnd) return `From ${cleanStart}`;
  if (!cleanStart && cleanEnd) return `Up to ${cleanEnd}`;
  if (cleanStart === cleanEnd) return cleanStart;
  return `${cleanStart} to ${cleanEnd}`;
}

function computeDatePresetRange(preset: 'today' | 'yesterday' | '7d' | '30d' | 'this_month' | 'all' | 'ytd'): { start: string; end: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  if (preset === 'today') {
    return { start: todayStr, end: todayStr };
  }
  if (preset === 'yesterday') {
    const d = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return { start: yStr, end: yStr };
  }
  if (preset === '7d') {
    const d = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { start: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, end: todayStr };
  }
  if (preset === '30d') {
    const d = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
    return { start: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, end: todayStr };
  }
  if (preset === 'this_month') {
    const startOfMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
    return { start: startOfMonth, end: todayStr };
  }
  if (preset === 'all') {
    return { start: '', end: '' };
  }
  return { start: `${now.getFullYear()}-01-01`, end: todayStr };
}

export default function DashboardScreen({
  route: routeProp,
}: { route?: { params?: DashboardRouteParams } } = {}) {
  const { width: viewportWidth } = useWindowDimensions();
  const isCompactPhone = viewportWidth < 640;
  const isCompactDateToolbar = viewportWidth < 768;
  const isTwoColStatGrid = viewportWidth < 1100;
  const statItemFourStyle = isTwoColStatGrid
    ? [styles.statItem, isCompactPhone ? styles.statItemTwoColPhone : styles.statItemTwoColTablet]
    : styles.statItem;
  const statItemThreeStyle = isCompactPhone
    ? [styles.statItem, styles.statItemTwoColPhone]
    : styles.statItem;
  const statRowStyle = isCompactPhone ? [styles.statRow, styles.statRowCompact] : styles.statRow;

  const navigation = useNavigation<any>();
  const hookRoute = useOptionalDashboardRoute();
  const routeParams = routeProp?.params ?? hookRoute?.params;
  const { facilityName, letterhead, settings, rooms } = useClinic();
  const { current: currentStaff, currentName, staff: staffList } = useStaff();
  const activeDoctors = useMemo(
    () => (staffList || []).filter((s) => s.role === 'Doctor' && s.isActive),
    [staffList]
  );
  const activeRooms = useMemo(
    () => (rooms || []).filter((r) => r.isActive),
    [rooms]
  );
  const [reassignModalItem, setReassignModalItem] = useState<PatientQueueItem | null>(null);
  const [reassignDoctorId, setReassignDoctorId] = useState<string>('');
  const [reassignRoomId, setReassignRoomId] = useState<string>('');
  const [savingReassignment, setSavingReassignment] = useState<boolean>(false);
  const [dischargeModalItem, setDischargeModalItem] = useState<PatientQueueItem | null>(null);
  const [dischargeRemarks, setDischargeRemarks] = useState<string>('');
  const [savingDischarge, setSavingDischarge] = useState<boolean>(false);
  const [divertModalItem, setDivertModalItem] = useState<PatientQueueItem | null>(null);
  const [healthScreeningsByQueueId, setHealthScreeningsByQueueId] = useState<Record<string, HealthScreeningRecord | null>>({});
  const screeningHydrationSeqRef = useRef(0);
  const lastScreeningKeyRef = useRef<string>('');
  const { isBusy: isActionBusy, runAction } = useIsolatedActionState();
  const [screeningModalVisible, setScreeningModalVisible] = useState(false);
  const [screeningPatient, setScreeningPatient] = useState<ClinicPatient | null>(null);
  const [screeningQueueItemId, setScreeningQueueItemId] = useState<string | null>(null);
  const [screeningInitialId, setScreeningInitialId] = useState<string | null>(null);
  const [screeningInitialTrack, setScreeningInitialTrack] = useState<'Regular' | 'YakapAvailment'>('Regular');
  const [medCertModalVisible, setMedCertModalVisible] = useState(false);
  const [medCertPatient, setMedCertPatient] = useState<ClinicPatient | null>(null);
  const [medCertQueueItemId, setMedCertQueueItemId] = useState<string | null>(null);

  const activeTabRef = useRef<DashboardTab>('QUEUE');
  const reportTypeRef = useRef<ReportType>('DAILY_EOD');
  const queueFilterRef = useRef<QueueFilter>('ALL');
  const resetScrollRef = useRef<((targetKey?: string) => void) | null>(null);

  const [activeTab, setActiveTab] = usePersistedTab<DashboardTab>({
    storageKey: DASHBOARD_ACTIVE_TAB_STORAGE_KEY,
    allowedValues: DASHBOARD_TABS,
    defaultValue: 'QUEUE',
    routeParam: routeParams?.tab,
    queryParam: 'tab',
    pathnameMatcher: isDashboardPathname,
    navigation,
    cleanupParamsByValue: {
      QUEUE: ['report', 'subTab', 'reportType', 'repPreset', 'repStart', 'repEnd', 'eodDate', 'acuity', 'censusAcuity', 'visitType', 'censusVisitType'],
      REPORTS: ['status', 'queueStatus', 'queueFilter', 'filter', 'preset', 'period', 'analyticsPreset'],
      ANALYTICS: ['status', 'queueStatus', 'queueFilter', 'filter', 'report', 'subTab', 'reportType', 'repPreset', 'repStart', 'repEnd', 'eodDate', 'acuity', 'censusAcuity', 'visitType', 'censusVisitType'],
    },
    onPersist: (nextTab) => {
      activeTabRef.current = nextTab;
      const scrollKey =
        nextTab === 'REPORTS'
          ? `clinicez.scroll.dashboard.REPORTS.${reportTypeRef.current}`
          : nextTab === 'QUEUE'
            ? `clinicez.scroll.dashboard.QUEUE.${queueFilterRef.current}`
            : `clinicez.scroll.dashboard.${nextTab}`;
      resetScrollRef.current?.(scrollKey);
    },
  });
  activeTabRef.current = activeTab;

  const [metrics, setMetrics] = useState<QueueMetrics | null>(null);
  const [queue, setQueue] = useState<PatientQueueItem[] | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<ClinicAnalytics | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [queueFilter, setQueueFilter] = usePersistedTab<QueueFilter>({
    storageKey: DASHBOARD_QUEUE_FILTER_STORAGE_KEY,
    allowedValues: QUEUE_FILTERS,
    defaultValue: 'ALL',
    omitDefaultFromUrl: true,
    routeParam: routeParams?.status || routeParams?.queueStatus || routeParams?.queueFilter,
    queryParam: 'status',
    queryParamAliases: ['queueStatus', 'queueFilter', 'filter'],
    valueAliases: QUEUE_FILTER_VALUE_ALIASES,
    pathnameMatcher: isDashboardPathname,
    syncUrl: activeTab === 'QUEUE',
    clearUrlOnInactive: true,
    navigation,
    onPersist: (nextFilter) => {
      queueFilterRef.current = nextFilter;
      resetScrollRef.current?.(`clinicez.scroll.dashboard.QUEUE.${nextFilter}`);
    },
  });
  queueFilterRef.current = queueFilter;

  const [showForceEodModal, setShowForceEodModal] = useState(false);

  // Nurse triage modal state
  const [triageItem, setTriageItem] = useState<PatientQueueItem | null>(null);
  const [triagePatient, setTriagePatient] = useState<ClinicPatient | null>(null);
  const [zScorePreview, setZScorePreview] = useState<PediatricZScoreResult | null>(null);
  const [triage, setTriage] = useState<TriageForm>(EMPTY_TRIAGE);
  const [savingTriageMode, setSavingTriageMode] = useState<'save' | 'escalate' | null>(null);
  const [editVitalsItem, setEditVitalsItem] = useState<PatientQueueItem | null>(null);

  // Escalate VitalsCheckOnly -> Consultation modal state
  const [escalateModalItem, setEscalateModalItem] = useState<PatientQueueItem | null>(null);
  const [escalatePriority, setEscalatePriority] = useState<QueuePriority>('Emergency');
  const [escalateReason, setEscalateReason] = useState<string>('');
  const [savingEscalation, setSavingEscalation] = useState<boolean>(false);

  // Asynchronous physician review of nurse OTC/supply dispensing
  const [unreviewedOtcLogs, setUnreviewedOtcLogs] = useState<ClinicDispensingLogRecord[]>([]);
  const [showOtcReviewModal, setShowOtcReviewModal] = useState<boolean>(false);
  const [reviewNotesById, setReviewNotesById] = useState<Record<string, string>>({});

  // Clinic reports and analytics state
  const [reportType, setReportType] = usePersistedTab<ReportType>({
    storageKey: DASHBOARD_REPORT_TYPE_STORAGE_KEY,
    allowedValues: REPORT_TYPES,
    defaultValue: 'DAILY_EOD',
    routeParam: routeParams?.report,
    queryParam: 'report',
    queryParamAliases: ['subTab', 'reportType'],
    pathnameMatcher: isDashboardPathname,
    syncUrl: activeTab === 'REPORTS',
    clearUrlOnInactive: true,
    navigation,
    cleanupParamsByValue: {
      DAILY_EOD: ['repPreset', 'repStart', 'repEnd', 'acuity', 'censusAcuity', 'visitType', 'censusVisitType'],
      CENSUS: ['eodDate'],
      DISPENSING_LEDGER: ['eodDate', 'acuity', 'censusAcuity', 'visitType', 'censusVisitType'],
      MORBIDITY: ['eodDate', 'acuity', 'censusAcuity', 'visitType', 'censusVisitType'],
      TAX_DISCOUNT: ['eodDate', 'acuity', 'censusAcuity', 'visitType', 'censusVisitType'],
      DOCTOR_SHARES: ['eodDate', 'acuity', 'censusAcuity', 'visitType', 'censusVisitType'],
    },
    onPersist: (nextReport) => {
      reportTypeRef.current = nextReport;
      resetScrollRef.current?.(`clinicez.scroll.dashboard.REPORTS.${nextReport}`);
    },
  });
  reportTypeRef.current = reportType;

  const dashboardScrollKey =
    activeTab === 'REPORTS'
      ? `clinicez.scroll.dashboard.REPORTS.${reportType}`
      : activeTab === 'QUEUE'
        ? `clinicez.scroll.dashboard.QUEUE.${queueFilter}`
        : `clinicez.scroll.dashboard.${activeTab}`;
  const {
    scrollViewRef: dashboardScrollRef,
    onScroll: handleDashboardScroll,
    onContentSizeChange: handleDashboardContentSizeChange,
    resetScrollPosition: resetDashboardScrollPosition,
  } = usePersistedScrollPosition({
    storageKey: dashboardScrollKey,
    ready: !loading,
  });
  resetScrollRef.current = resetDashboardScrollPosition;
  const [eodReport, setEodReport] = useState<DailyEodReport | null>(null);
  const [censusReport, setCensusReport] = useState<ClinicCensusReport | null>(null);
  const [morbidityReport, setMorbidityReport] = useState<MorbidityReport | null>(null);
  const [taxReport, setTaxReport] = useState<TaxDiscountAuditReport | null>(null);
  const [doctorSharesReport, setDoctorSharesReport] = useState<DoctorSharesReport | null>(null);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [censusSearchQuery, setCensusSearchQuery] = useState('');
  const [censusAcuityFilter, setCensusAcuityFilter] = usePersistedTab<'ALL' | 'Routine' | 'Urgent' | 'Emergency'>({
    storageKey: 'clinicez_dashboard_census_acuity',
    allowedValues: ['ALL', 'Routine', 'Urgent', 'Emergency'],
    defaultValue: 'ALL',
    routeParam: routeParams?.acuity,
    queryParam: 'acuity',
    queryParamAliases: ['censusAcuity'],
    pathnameMatcher: isDashboardPathname,
    syncUrl: activeTab === 'REPORTS' && reportType === 'CENSUS',
    clearUrlOnInactive: true,
    omitDefaultFromUrl: true,
    navigation,
  });
  const [censusVisitTypeFilter, setCensusVisitTypeFilter] = usePersistedTab<string>({
    storageKey: 'clinicez_dashboard_census_visit_type',
    allowedValues: [
      'ALL',
      'RoutineCheckup',
      'AcuteIllnessConsultation',
      'FollowUpConsultation',
      'ChronicDiseaseManagement',
      'PrescriptionRefill',
      'DiagnosticLabFollowUp',
      'VaccinationImmunization',
      'WoundCareDressing',
      'PediatricWellBabyVisit',
      'PreEmploymentSchoolCheck',
      'Other',
    ],
    defaultValue: 'ALL',
    routeParam: routeParams?.visitType,
    queryParam: 'visitType',
    queryParamAliases: ['censusVisitType'],
    pathnameMatcher: isDashboardPathname,
    syncUrl: activeTab === 'REPORTS' && reportType === 'CENSUS',
    clearUrlOnInactive: true,
    omitDefaultFromUrl: true,
    navigation,
  });
  const [censusPage, setCensusPage] = useState<number>(1);
  const [censusPageSize, setCensusPageSize] = useState<10 | 20 | 50>(20);
  const [censusPageLoading, setCensusPageLoading] = useState<boolean>(false);
  const censusSearchMountedRef = useRef<boolean>(false);
  const [dispensingSearchQuery, setDispensingSearchQuery] = useState<string>('');
  const [dispensingSourceFilter, setDispensingSourceFilter] = useState<
    'ALL' | 'Doctor Consultation' | 'Nurse Vitals Check'
  >('ALL');
  const [expandedCustomRows, setExpandedCustomRows] = useState<Record<string, boolean>>({});
  const toggleCustomRow = useCallback((rowKey: string) => {
    setExpandedCustomRows((prev) => ({
      ...prev,
      [rowKey]: !prev[rowKey],
    }));
  }, []);
  const [expandedCensusRows, setExpandedCensusRows] = useState<Record<string, boolean>>({});
  const toggleCensusRow = useCallback((rowKey: string) => {
    setExpandedCensusRows((prev) => ({
      ...prev,
      [rowKey]: !prev[rowKey],
    }));
  }, []);
  const setAllCensusRowsExpanded = useCallback((rowKeys: string[], expanded: boolean) => {
    setExpandedCensusRows((prev) => {
      const next = { ...prev };
      for (const k of rowKeys) {
        next[k] = expanded;
      }
      return next;
    });
  }, []);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsPreset, setAnalyticsPreset] = usePersistedTab<'today' | 'yesterday' | '7d' | '30d' | 'ytd'>({
    storageKey: 'clinicez_dashboard_analytics_preset',
    allowedValues: ['today', 'yesterday', '7d', '30d', 'ytd'],
    defaultValue: '7d',
    routeParam: routeParams?.preset as any,
    queryParam: 'preset',
    queryParamAliases: ['period', 'analyticsPreset'],
    pathnameMatcher: isDashboardPathname,
    syncUrl: activeTab === 'ANALYTICS',
    clearUrlOnInactive: true,
    omitDefaultFromUrl: true,
    navigation,
  });
  const initialAnalyticsRange = useMemo(() => computeDatePresetRange(analyticsPreset), [analyticsPreset]);
  const [analyticsStartDate, setAnalyticsStartDate] = useState(initialAnalyticsRange.start);
  const [analyticsEndDate, setAnalyticsEndDate] = useState(initialAnalyticsRange.end);
  const [reportsPreset, setReportsPreset] = usePersistedTab<'today' | 'yesterday' | '7d' | '30d' | 'this_month' | 'all' | 'custom'>({
    storageKey: 'clinicez_dashboard_reports_preset',
    allowedValues: ['today', 'yesterday', '7d', '30d', 'this_month', 'all', 'custom'],
    defaultValue: 'today',
    routeParam: routeParams?.repPreset as any,
    queryParam: 'repPreset',
    queryParamAliases: ['reportPreset'],
    pathnameMatcher: isDashboardPathname,
    syncUrl: activeTab === 'REPORTS' && reportType !== 'DAILY_EOD',
    clearUrlOnInactive: true,
    omitDefaultFromUrl: true,
    navigation,
  });
  const defaultReportsRange = useMemo(() => {
    return reportsPreset === 'custom'
      ? { start: getManilaTodayStr(), end: getManilaTodayStr() }
      : computeDatePresetRange(reportsPreset);
  }, [reportsPreset]);
  const [reportsStartDate, setReportsStartDate] = useState<string>(() =>
    routeParams?.repStart || defaultReportsRange.start
  );
  const [reportsEndDate, setReportsEndDate] = useState<string>(() =>
    routeParams?.repEnd || defaultReportsRange.end
  );
  const [eodDate, setEodDate] = useState<string>(() =>
    routeParams?.eodDate || getManilaTodayStr()
  );

  // Keep report dates synced whenever preset changes away from 'custom'
  useEffect(() => {
    if (reportsPreset !== 'custom') {
      const next = computeDatePresetRange(reportsPreset);
      setReportsStartDate(next.start);
      setReportsEndDate(next.end);
    }
  }, [reportsPreset]);
  const [isAnalyticsDateRangeModalOpen, setIsAnalyticsDateRangeModalOpen] = useState(false);
  const [isReportsDateRangeModalOpen, setIsReportsDateRangeModalOpen] = useState(false);
  const [isEodDatePickerModalOpen, setIsEodDatePickerModalOpen] = useState(false);

  const loadUnreviewedOtcLogs = useCallback(async () => {
    const [logsData] = await clinicService.getDispensingLogs({ unreviewedOnly: true });
    setUnreviewedOtcLogs(logsData ?? []);
  }, []);

  const hydrateActiveHealthScreenings = useCallback(async (items: PatientQueueItem[] | null, force = false) => {
    const activeScreeningItems = (items ?? []).filter((item) => {
      const terminal =
        item.status === 'Completed' ||
        item.status === 'DischargedNonDoctor' ||
        item.status === 'Cancelled' ||
        item.status === 'NoShow' ||
        item.status === 'Diverted';
      return !terminal && item.visitType === 'PreventiveHealthAssessment';
    });
    const key = activeScreeningItems.map((i) => `${i.id}:${i.status}`).sort().join('|');
    if (!force && key === lastScreeningKeyRef.current) return;
    lastScreeningKeyRef.current = key;
    const seq = ++screeningHydrationSeqRef.current;
    if (activeScreeningItems.length === 0) {
      setHealthScreeningsByQueueId({});
      return;
    }
    const results = await Promise.allSettled(
      activeScreeningItems.map(async (item) => {
        const [rows] = await clinicService.getPatientHealthScreenings(item.patientId, item.id);
        const active = (rows ?? []).find((s) => s.status !== 'Cancelled') ?? null;
        return [item.id, active] as const;
      })
    );
    if (seq !== screeningHydrationSeqRef.current) return;
    const nextMap: Record<string, HealthScreeningRecord | null> = {};
    for (const r of results) {
      if (r.status === 'fulfilled') {
        const [qId, record] = r.value;
        nextMap[qId] = record;
      }
    }
    setHealthScreeningsByQueueId(nextMap);
  }, []);

  const loadData = useCallback(async () => {
    const todayStr = getManilaTodayStr();
    lastScreeningKeyRef.current = '';
    const [
      [metricsData, metricsErr],
      [queueData, queueErr],
      [analyticsData, analyticsErr],
      [eodData, eodErr],
      [censusData, censusErr],
      [morbidityData, morbidityErr],
      [taxData, taxErr],
      [sharesData, sharesErr],
      [otcLogsData],
    ] = await Promise.all([
      clinicService.getQueueMetrics(todayStr),
      clinicService.getQueue({ date: todayStr, view: 'All' }),
      clinicService.getClinicAnalytics(),
      clinicService.getDailyEodReport(todayStr),
      clinicService.getCensusReport(todayStr, todayStr, { page: 1, pageSize: 20 }),
      clinicService.getMorbidityReport(),
      clinicService.getTaxDiscountAuditReport(),
      clinicService.getDoctorSharesReport(),
      clinicService.getDispensingLogs({ unreviewedOnly: true }),
    ]);

    setMetrics(metricsData ?? null);
    setQueue(queueData ?? null);
    setQueueError(queueErr || metricsErr ? (queueErr ?? metricsErr)?.message ?? 'Request failed' : null);
    void hydrateActiveHealthScreenings(queueData ?? null, true);

    setAnalytics(analyticsData ?? null);
    setAnalyticsError(analyticsErr ? analyticsErr.message : null);

    setEodReport(eodData ?? null);
    setCensusReport(censusData ?? null);
    setMorbidityReport(morbidityData ?? null);
    setTaxReport(taxData ?? null);
    setDoctorSharesReport(sharesData ?? null);
    setUnreviewedOtcLogs(otcLogsData ?? []);
    const reportErr = eodErr ?? censusErr ?? morbidityErr ?? taxErr ?? sharesErr;
    setReportsError(reportErr ? reportErr.message : null);
  }, [hydrateActiveHealthScreenings]);

  useEffect(() => {
    void hydrateActiveHealthScreenings(queue);
  }, [queue, hydrateActiveHealthScreenings]);

  const handleOpenHealthScreening = useCallback(async (item: PatientQueueItem) => {
    await runAction(`queue:${item.id}:screening`, async () => {
      const [patientRecord, patErr] = await clinicService.getPatientById(item.patientId);
      if (patErr || !patientRecord) {
        notify.error(patErr?.message || 'Unable to load patient details for health screening.');
        return;
      }
      const existing = healthScreeningsByQueueId[item.id] ?? null;
      const track: 'Regular' | 'YakapAvailment' =
        existing?.workflowMode ??
        ((item.visitWorkflowMode as VisitWorkflowMode | undefined) === 'YakapAvailment'
          ? 'YakapAvailment'
          : 'Regular');
      setScreeningPatient(patientRecord);
      setScreeningQueueItemId(item.id);
      setScreeningInitialId(existing?.id ?? null);
      setScreeningInitialTrack(track);
      setScreeningModalVisible(true);
    });
  }, [healthScreeningsByQueueId, runAction]);

  const loadAnalytics = useCallback(async (start?: string, end?: string) => {
    setAnalyticsLoading(true);
    const [
      [analyticsData, analyticsErr],
      [morbidityData, morbidityErr],
    ] = await Promise.all([
      clinicService.getClinicAnalytics(start || undefined, end || undefined),
      clinicService.getMorbidityReport(start || undefined, end || undefined),
    ]);
    setAnalytics(analyticsData ?? null);
    setAnalyticsError(analyticsErr ? analyticsErr.message : null);
    if (morbidityData) setMorbidityReport(morbidityData);
    if (morbidityErr && !analyticsErr) setAnalyticsError(morbidityErr.message);
    setAnalyticsLoading(false);
  }, []);

  const fetchCensusPage = useCallback(
    async (params: {
      start?: string;
      end?: string;
      page: number;
      pageSize: 10 | 20 | 50;
      acuity?: 'ALL' | 'Routine' | 'Urgent' | 'Emergency';
      visitType?: string;
      search?: string;
    }) => {
      setCensusPageLoading(true);
      setReportsError(null);
      const effectiveStart = params.start !== undefined ? params.start : reportsStartDate;
      const effectiveEnd = params.end !== undefined ? params.end : reportsEndDate;
      const [data, err] = await clinicService.getCensusReport(effectiveStart || undefined, effectiveEnd || undefined, {
        page: params.page,
        pageSize: params.pageSize,
        acuity: params.acuity && params.acuity !== 'ALL' ? params.acuity : undefined,
        tableVisitType:
          params.visitType && params.visitType !== 'ALL' ? params.visitType : undefined,
        search: params.search?.trim() ? params.search.trim() : undefined,
      });
      setCensusPageLoading(false);
      if (data) {
        setCensusReport(data);
        setCensusPage(data.pageNumber ?? params.page);
      }
      if (err) {
        setReportsError(err.message);
      }
    },
    [reportsStartDate, reportsEndDate],
  );

  const loadReports = useCallback(
    async (type: ReportType, start?: string, end?: string, date?: string) => {
      setReportsError(null);
      if (type === 'DAILY_EOD') {
        const [data, err] = await clinicService.getDailyEodReport(date || getManilaTodayStr());
        setEodReport(data ?? null);
        if (err) setReportsError(err.message);
      } else if (type === 'CENSUS' || type === 'DISPENSING_LEDGER') {
        setCensusPage(1);
        const [data, err] = await clinicService.getCensusReport(
          start || undefined,
          end || undefined,
          {
            page: 1,
            pageSize: censusPageSize,
            acuity:
              type === 'CENSUS' && censusAcuityFilter !== 'ALL'
                ? censusAcuityFilter
                : undefined,
            tableVisitType:
              type === 'CENSUS' && censusVisitTypeFilter !== 'ALL'
                ? censusVisitTypeFilter
                : undefined,
            search:
              type === 'CENSUS' && censusSearchQuery.trim()
                ? censusSearchQuery.trim()
                : undefined,
          },
        );
        setCensusReport(data ?? null);
        if (err) setReportsError(err.message);
      } else if (type === 'MORBIDITY') {
        const [data, err] = await clinicService.getMorbidityReport(start || undefined, end || undefined);
        setMorbidityReport(data ?? null);
        if (err) setReportsError(err.message);
      } else if (type === 'TAX_DISCOUNT') {
        const [data, err] = await clinicService.getTaxDiscountAuditReport(start || undefined, end || undefined);
        setTaxReport(data ?? null);
        if (err) setReportsError(err.message);
      } else if (type === 'DOCTOR_SHARES') {
        const [data, err] = await clinicService.getDoctorSharesReport(start || undefined, end || undefined);
        setDoctorSharesReport(data ?? null);
        if (err) setReportsError(err.message);
      }
    },
    [censusPageSize, censusAcuityFilter, censusVisitTypeFilter, censusSearchQuery],
  );

  useEffect(() => {
    if (!censusSearchMountedRef.current) {
      censusSearchMountedRef.current = true;
      return;
    }
    if (activeTab !== 'REPORTS' || reportType !== 'CENSUS') {
      return;
    }
    const timer = setTimeout(() => {
      setCensusPage(1);
      fetchCensusPage({
        page: 1,
        pageSize: censusPageSize,
        acuity: censusAcuityFilter,
        visitType: censusVisitTypeFilter,
        search: censusSearchQuery,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [
    censusSearchQuery,
    activeTab,
    reportType,
    censusPageSize,
    censusAcuityFilter,
    censusVisitTypeFilter,
    fetchCensusPage,
  ]);

  useEffect(() => {
    setLoading(true);
    loadData().finally(() => setLoading(false));
  }, [loadData]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const loadMetrics = useCallback(async () => {
    const [metricsData] = await clinicService.getQueueMetrics(getManilaTodayStr());
    if (metricsData) setMetrics(metricsData);
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  const retry = useCallback(() => {
    setLoading(true);
    loadData().finally(() => setLoading(false));
  }, [loadData]);

  const requireStaff = (action: string): boolean => {
    if (currentStaff) return true;
    Alert.alert('Choose who is working', `Select your name under "Working as" before you ${action}.`);
    return false;
  };

  // Queue actions
  const handleCallPatient = async (item: PatientQueueItem) => {
    const doctorId = currentStaff?.id ?? item.doctorId;
    const doctorName = currentName || item.doctorName;
    if (!doctorId && !doctorName) {
      requireStaff('call a patient');
      return;
    }

    const roomId = currentStaff?.assignedRoomId ?? item.roomId ?? undefined;
    const roomOrStation = currentStaff?.assignedRoomName ?? item.roomOrStation ?? undefined;

    await runAction(`queue:${item.id}:call`, async () => {
      const [, err] = await clinicService.callQueueItem(
        item.id,
        doctorId,
        doctorName,
        roomOrStation,
        roomId,
      );

      if (err) {
        if (err.status === 409 || err.errorCode === 'CONFLICT' || err.errorCode === 'active_queue_ticket_exists') {
          notify.warning(err.message || 'This patient is already being attended by another provider.');
          loadData();
          return;
        }
        notify.error(err.message || 'Could not call the patient.');
        return;
      }

      setQueue((prev) =>
        (prev ?? []).map((q) =>
          q.id === item.id
            ? {
                ...q,
                status: 'InConsultation' as QueueStatus,
                calledTime: new Date().toISOString(),
                doctorId: doctorId ?? q.doctorId,
                doctorName: doctorName ?? q.doctorName,
                roomId: roomId ?? q.roomId,
                roomOrStation: roomOrStation ?? q.roomOrStation,
              }
            : q
        )
      );
    });
  };

  const handleOpenTriage = async (item: PatientQueueItem) => {
    setTriageItem(item);
    setTriage({ ...EMPTY_TRIAGE, priority: item.priority, notes: item.chiefComplaint ?? '' });
    setZScorePreview(null);
    setTriagePatient(null);
    const [patientData] = await clinicService.getPatientById(item.patientId);
    if (patientData) {
      setTriagePatient(patientData);
      if (typeof patientData.age === 'number' && patientData.age < 2) {
        setTriage((prev) => ({ ...prev, posture: 'RECUMBENT' }));
      }
    }
  };

  const handleOpenEditVitals = (item: PatientQueueItem) => {
    setEditVitalsItem(item);
  };

  const handleEditVitalsSuccess = (
    _updatedVitals: TriageVitals,
    summaryData?: { priority?: QueuePriority; vitalsSummary?: string; chiefComplaint?: string }
  ) => {
    if (!editVitalsItem) return;
    setQueue((prev) =>
      (prev ?? []).map((q) =>
        q.id === editVitalsItem.id
          ? {
              ...q,
              status: q.status === 'Waiting' ? ('Triaged' as QueueStatus) : q.status,
              priority: summaryData?.priority ?? q.priority,
              hasVitals: true,
              vitalsSummary: summaryData?.vitalsSummary || q.vitalsSummary,
              chiefComplaint: summaryData?.chiefComplaint || q.chiefComplaint,
            }
          : q
      )
    );
    setEditVitalsItem(null);
  };

  const handlePutOnHold = async (item: PatientQueueItem) => {
    await runAction(`queue:${item.id}:hold`, async () => {
      const [, err] = await clinicService.putOnHold(item.id);
      if (err) {
        notify.error(err.message || 'Could not put patient on hold.');
        return;
      }
      notify.info(`${item.patientName} put on hold.`);
      setQueue((prev) =>
        (prev ?? []).map((q) => (q.id === item.id ? { ...q, status: 'OnHold' as QueueStatus } : q))
      );
      loadMetrics();
    });
  };

  const handleMarkNoShow = (item: PatientQueueItem) => {
    Alert.alert(
      'Mark as No-Show?',
      `Mark ${item.patientName} (Ticket ${item.queueNumber}) as no-show? This records their departure timestamp.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Mark No-Show',
          style: 'destructive',
          onPress: async () => {
            await runAction(`queue:${item.id}:noshow`, async () => {
              const [, err] = await clinicService.markNoShow(item.id);
              if (err) {
                notify.error(err.message || 'Could not mark patient as no-show.');
                return;
              }
              notify.info(`${item.patientName} marked as no-show.`);
              setQueue((prev) =>
                (prev ?? []).map((q) =>
                  q.id === item.id
                    ? {
                        ...q,
                        status: 'NoShow' as QueueStatus,
                        completedTime: new Date().toISOString(),
                      }
                    : q
                )
              );
              loadMetrics();
            });
          },
        },
      ]
    );
  };

  const handleCancelVisit = (item: PatientQueueItem) => {
    Alert.alert(
      'Cancel Visit?',
      `Cancel queue visit for ${item.patientName} (Ticket ${item.queueNumber})? This marks the patient as Left Without Being Seen (LWBS).`,
      [
        { text: 'Keep In Line', style: 'cancel' },
        {
          text: 'Cancel Visit',
          style: 'destructive',
          onPress: async () => {
            await runAction(`queue:${item.id}:cancel`, async () => {
              const [, err] = await clinicService.cancelQueueTicket(item.id, 'Patient left / LWBS');
              if (err) {
                notify.error(err.message || 'Could not cancel queue visit.');
                return;
              }
              notify.info(`Visit cancelled for ${item.patientName}.`);
              setQueue((prev) =>
                (prev ?? []).map((q) =>
                  q.id === item.id
                    ? {
                        ...q,
                        status: 'Cancelled' as QueueStatus,
                        completedTime: new Date().toISOString(),
                      }
                    : q
                )
              );
              loadMetrics();
            });
          },
        },
      ]
    );
  };

  const handleReactivate = async (item: PatientQueueItem) => {
    await runAction(`queue:${item.id}:reactivate`, async () => {
      const [, err] = await clinicService.reactivateQueueItem(item.id);
      if (err) {
        notify.error(err.message || 'Could not reactivate queue ticket.');
        return;
      }
      notify.success(`${item.patientName} restored to waiting line.`);
      setQueue((prev) =>
        (prev ?? []).map((q) => (q.id === item.id ? { ...q, status: 'Waiting' as QueueStatus } : q))
      );
      loadMetrics();
    });
  };

  const handleConfirmDischarge = async () => {
    if (!dischargeModalItem || savingDischarge) return;
    setSavingDischarge(true);
    const [, err] = await clinicService.completeNonDoctorVisit(
      dischargeModalItem.id,
      dischargeRemarks.trim() || undefined,
    );
    setSavingDischarge(false);
    if (err) {
      notify.error(err.message || 'Could not discharge queue visit.');
      return;
    }
    notify.success(`${dischargeModalItem.patientName} discharged successfully.`);
    setQueue((prev) =>
      (prev ?? []).map((q) =>
        q.id === dischargeModalItem.id
          ? {
              ...q,
              status: 'DischargedNonDoctor' as QueueStatus,
              completedTime: new Date().toISOString(),
              dischargeNotes: dischargeRemarks.trim() || undefined,
              dischargedAt: new Date().toISOString(),
            }
          : q
      )
    );
    setDischargeModalItem(null);
    setDischargeRemarks('');
    loadMetrics();
  };

  const handleOpenReassign = (item: PatientQueueItem) => {
    setReassignModalItem(item);
    const docId = item.doctorId ?? '';
    setReassignDoctorId(docId);
    if (docId) {
      const doc = activeDoctors.find((d) => d.id === docId);
      const docRooms = doc?.assignedRoomIds ?? (doc?.assignedRoomId ? [doc.assignedRoomId] : []);
      setReassignRoomId(item.roomId ?? (docRooms[0] ?? ''));
    } else {
      setReassignRoomId(item.roomId ?? '');
    }
  };

  const handleSaveReassignment = async () => {
    if (!reassignModalItem || savingReassignment) return;
    setSavingReassignment(true);
    const chosenDoctor = reassignDoctorId ? activeDoctors.find((d) => d.id === reassignDoctorId) : undefined;
    const chosenRoom = reassignRoomId ? activeRooms.find((r) => r.id === reassignRoomId) : undefined;

    const [, err] = await clinicService.reassignQueueItem(reassignModalItem.id, {
      doctorId: chosenDoctor?.id,
      doctorName: chosenDoctor ? formatStaffName(chosenDoctor) : undefined,
      roomId: chosenRoom?.id,
      roomOrStation: chosenRoom?.name,
    });
    setSavingReassignment(false);

    if (err) {
      notify.error(err.message || 'Could not assign doctor/room to this ticket.');
      return;
    }

    const assignedDocLabel = chosenDoctor ? formatStaffName(chosenDoctor) : 'Unassigned';
    notify.success(`${reassignModalItem.patientName} assigned to ${assignedDocLabel}.`);
    setQueue((prev) =>
      (prev ?? []).map((q) =>
        q.id === reassignModalItem.id
          ? {
              ...q,
              doctorId: chosenDoctor?.id,
              doctorName: chosenDoctor ? formatStaffName(chosenDoctor) : undefined,
              roomId: chosenRoom?.id,
              roomOrStation: chosenRoom?.name,
            }
          : q
      )
    );
    setReassignModalItem(null);
  };

  const isPediatric = useMemo(() => {
    if (!triagePatient) return false;
    if (typeof triagePatient.age === 'number') {
      return triagePatient.age <= 5;
    }
    if (triagePatient.dateOfBirth) {
      const dob = new Date(triagePatient.dateOfBirth);
      const diffMs = Date.now() - dob.getTime();
      const ageYears = diffMs / (1000 * 60 * 60 * 24 * 365.25);
      return ageYears <= 5.1;
    }
    return false;
  }, [triagePatient]);

  useEffect(() => {
    if (!triageItem || !triagePatient || !isPediatric) {
      setZScorePreview(null);
      return;
    }
    const heightCm = parseOptionalFloat(triage.height);
    const weightKg = parseOptionalFloat(triage.weight);
    if (!heightCm || !weightKg || !triagePatient.dateOfBirth || !triagePatient.sex) {
      setZScorePreview(null);
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      const [res] = await clinicService.calculatePediatricZScore({
        dateOfBirth: triagePatient.dateOfBirth,
        sex: triagePatient.sex,
        lengthOrHeightCm: heightCm,
        weightKg,
        isMeasuredRecumbent: triage.posture === 'RECUMBENT',
      });
      if (active) {
        setZScorePreview(res ?? null);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [triage.height, triage.weight, triage.posture, triagePatient, isPediatric, triageItem]);

  const setTriageField = <K extends keyof TriageForm>(key: K, value: TriageForm[K]) =>
    setTriage((prev) => ({ ...prev, [key]: value }));

  const handleSaveTriage = async (escalateToDoctor: boolean = false) => {
    if (!triageItem) return;
    if (!requireStaff('record vitals')) return;

    const systolicBp = parseOptionalInt(triage.bpSys);
    const diastolicBp = parseOptionalInt(triage.bpDia);
    const heartRateBpm = parseOptionalInt(triage.hr);
    const respiratoryRateBreathsPerMin = parseOptionalInt(triage.rr);
    const temperatureCelsius = parseOptionalFloat(triage.temp);
    const oxygenSaturationPercent = parseOptionalInt(triage.spo2);
    const heightCm = parseOptionalFloat(triage.height);
    const weightKg = parseOptionalFloat(triage.weight);
    const painScore = parseOptionalInt(triage.pain);
    const visualAcuityLeft = triage.visualAcuityLeft.trim() || undefined;
    const visualAcuityRight = triage.visualAcuityRight.trim() || undefined;
    const headCircumferenceCm = parseOptionalFloat(triage.headCircumference);
    const midUpperArmCircumferenceCm = parseOptionalFloat(triage.headCircumference ? triage.midUpperArmCircumference : triage.midUpperArmCircumference);

    const hasAnyVital = [
      systolicBp,
      diastolicBp,
      heartRateBpm,
      respiratoryRateBreathsPerMin,
      temperatureCelsius,
      oxygenSaturationPercent,
      heightCm,
      weightKg,
      painScore,
      headCircumferenceCm,
      midUpperArmCircumferenceCm,
    ].some((v) => v !== undefined) || !!visualAcuityLeft || !!visualAcuityRight;
    if (!hasAnyVital) {
      Alert.alert('No vitals entered', 'Enter at least one vital sign before saving.');
      return;
    }

    const bmi =
      heightCm && weightKg ? Math.round((weightKg / ((heightCm / 100) * (heightCm / 100))) * 10) / 10 : undefined;

    const request: RecordTriageRequest = {
      nurseId: currentStaff?.id,
      recordedByNurseName: currentName,
      systolicBp,
      diastolicBp,
      heartRateBpm,
      temperatureCelsius,
      respiratoryRateBreathsPerMin,
      oxygenSaturationPercent,
      heightCm,
      weightKg,
      painScore,
      notes: triage.notes,
      chiefComplaint: triage.notes.trim() || undefined,
      visualAcuityLeft,
      visualAcuityRight,
      headCircumferenceCm,
      midUpperArmCircumferenceCm,
      isMeasuredRecumbent: triage.posture === 'RECUMBENT',
      zScoreWeightForAge: zScorePreview?.weightForAgeZScore,
      zScoreLengthForAge: zScorePreview?.heightForAgeZScore,
      zScoreWeightForLength: zScorePreview?.weightForHeightZScore,
      philHealthZScoreCategory: zScorePreview?.philHealthZScoreCategory,
      philHealthZScoreCode: zScorePreview?.philHealthZScoreCode,
      preAssessmentNotes: triage.preAssessmentNotes.trim() || undefined,
      preAssessmentRemarks: triage.preAssessmentRemarks.trim() || undefined,
      triageAcuityReason: triage.priority,
      priority: triage.priority,
      homeInstructions: triage.homeInstructions.trim() || undefined,
      rosCategory: triage.rosCategory,
      dispensedItems:
        isVisitTypeEligibleForOtcDispensing(triageItem.visitType) && triage.dispensedItems.length > 0
          ? triage.dispensedItems.map((it) => ({
              ...it,
              rosCategory: it.rosCategory || triage.rosCategory,
            }))
          : undefined,
    };

    setSavingTriageMode(escalateToDoctor ? 'escalate' : 'save');
    const [, err] = await clinicService.recordTriage(triageItem.id, request);

    if (err) {
      setSavingTriageMode(null);
      notify.error(err.message || 'Could not save vitals.');
      return;
    }

    let escalatedVisit: PatientQueueItem | null = null;
    if (escalateToDoctor) {
      const escPriority: QueuePriority = triage.priority === 'Routine' ? 'Urgent' : triage.priority;
      const [escRes, escErr] = await clinicService.escalateToConsultation(triageItem.id, {
        priority: escPriority,
        escalationReason:
          triage.preAssessmentNotes.trim() ||
          triage.notes.trim() ||
          'Escalated from nurse vitals check to physician consultation',
      });
      if (escErr) {
        notify.warning(escErr.message || 'Vitals saved, but could not escalate visit to consultation.');
      } else {
        escalatedVisit = escRes;
      }
    }
    setSavingTriageMode(null);

    const summaryParts: string[] = [];
    if (systolicBp !== undefined && diastolicBp !== undefined) summaryParts.push(`BP ${systolicBp}/${diastolicBp}`);
    if (heartRateBpm !== undefined) summaryParts.push(`HR ${heartRateBpm}`);
    if (respiratoryRateBreathsPerMin !== undefined) summaryParts.push(`RR ${respiratoryRateBreathsPerMin}/min`);
    if (temperatureCelsius !== undefined) summaryParts.push(`Temp ${temperatureCelsius}°C`);
    if (oxygenSaturationPercent !== undefined) summaryParts.push(`SpO2 ${oxygenSaturationPercent}%`);
    if (bmi !== undefined) summaryParts.push(`BMI ${bmi}`);
    if (zScorePreview?.philHealthZScoreCategory) summaryParts.push(`Z: ${zScorePreview.philHealthZScoreCategory}`);
    const summary = summaryParts.join(' • ');

    setQueue((prev) =>
      (prev ?? []).map((q) =>
        q.id === triageItem.id
          ? {
              ...q,
              visitType: escalatedVisit?.visitType ?? q.visitType,
              status: escalatedVisit?.status ?? (q.status === 'Waiting' ? ('Triaged' as QueueStatus) : q.status),
              priority: escalatedVisit?.priority ?? triage.priority,
              hasVitals: true,
              vitalsSummary: summary || q.vitalsSummary,
              chiefComplaint: triage.notes || q.chiefComplaint,
            }
          : q
      )
    );
    notify.success(escalatedVisit ? 'Vitals saved and visit escalated to Physician Consultation.' : 'Vitals saved.');
    if (triage.dispensedItems.length > 0) {
      loadUnreviewedOtcLogs();
    }
    setTriageItem(null);
    setTriagePatient(null);
    setZScorePreview(null);
  };

  const handleConfirmEscalateVisit = async () => {
    if (!escalateModalItem || savingEscalation) return;
    setSavingEscalation(true);
    const [updatedVisit, err] = await clinicService.escalateToConsultation(escalateModalItem.id, {
      priority: escalatePriority,
      escalationReason:
        escalateReason.trim() || 'Escalated from routine vitals check to physician consultation',
    });
    setSavingEscalation(false);
    if (err || !updatedVisit) {
      notify.error(err?.message || 'Could not escalate visit to physician consultation.');
      return;
    }
    notify.success(`${escalateModalItem.patientName} escalated to Physician Consultation (${updatedVisit.priority}).`);
    setQueue((prev) =>
      (prev ?? []).map((q) => (q.id === updatedVisit.id ? { ...q, ...updatedVisit } : q))
    );
    setEscalateModalItem(null);
    setEscalateReason('');
    loadMetrics();
  };

  const handleReviewOtcDispenseLog = async (log: ClinicDispensingLogRecord, flagIntervention: boolean) => {
    const actionKey = `otc:${log.id}:${flagIntervention ? 'flag' : 'review'}`;
    await runAction(actionKey, async () => {
      const notes = (reviewNotesById[log.id] || '').trim() || undefined;
      const [, err] = await clinicService.reviewDispensingLog(log.id, {
        reviewNotes: notes,
        interventionFlagged: flagIntervention,
      });
      if (err) {
        notify.error(err.message || 'Could not record physician review.');
        return;
      }
      notify.success(
        flagIntervention
          ? `Follow-up intervention flagged for ${log.patientName}.`
          : `Marked OTC dispensing for ${log.patientName} as reviewed.`
      );
      setUnreviewedOtcLogs((prev) => prev.filter((item) => item.id !== log.id));
      loadReports('CENSUS', reportsStartDate, reportsEndDate);
    });
  };

  const queueCounts = useMemo(() => {
    const items = queue ?? [];
    const count = (status: QueueStatus) => items.filter((q) => q.status === status).length;
    return {
      ALL: items.length,
      Waiting: count('Waiting'),
      Triaged: count('Triaged'),
      InConsultation: count('InConsultation'),
      PendingProcedure: count('PendingProcedure'),
      OnHold: count('OnHold'),
      NoShow: count('NoShow'),
      Completed: items.filter((q) => q.status === 'Completed' || q.status === 'DischargedNonDoctor').length,
    };
  }, [queue]);

  const filteredQueue = useMemo(() => {
    const list = (queue ?? []).filter((item) => {
      if (queueFilter === 'ALL') return true;
      if (queueFilter === 'Completed') {
        return item.status === 'Completed' || item.status === 'DischargedNonDoctor';
      }
      return item.status === queueFilter;
    });
    if (queueFilter === 'ALL') {
      const statusOrder: Record<string, number> = {
        InConsultation: 0,
        Triaged: 1,
        Waiting: 2,
        PendingProcedure: 3,
        ReEvaluation: 4,
        OnHold: 5,
        Completed: 6,
        DischargedNonDoctor: 6,
        Diverted: 7,
        NoShow: 8,
        Cancelled: 9,
      };
      return [...list].sort((a, b) => {
        const orderA = statusOrder[a.status] ?? 99;
        const orderB = statusOrder[b.status] ?? 99;
        if (orderA !== orderB) return orderA - orderB;
        return a.sequenceNumber - b.sequenceNumber;
      });
    }
    return list;
  }, [queue, queueFilter]);

  const reportTitle: Record<ReportType, string> = {
    DAILY_EOD: 'Daily end-of-day report',
    CENSUS: 'Clinic census report',
    DISPENSING_LEDGER: 'Clinic Medicine & Supply Dispensing Ledger',
    MORBIDITY: 'Morbidity report',
    TAX_DISCOUNT: 'Senior / PWD discount audit',
    DOCTOR_SHARES: 'Doctor shares',
  };

  const getCurrentReportPdfUrl = useCallback((): string => {
    switch (reportType) {
      case 'DAILY_EOD':
        return clinicService.getDailyEodPdfUrl(eodDate || eodReport?.reportDate);
      case 'CENSUS':
      case 'DISPENSING_LEDGER':
        return clinicService.getCensusPdfUrl(
          reportsStartDate || censusReport?.startDate,
          reportsEndDate || censusReport?.endDate
        );
      case 'MORBIDITY':
        return clinicService.getMorbidityPdfUrl(
          reportsStartDate || morbidityReport?.startDate,
          reportsEndDate || morbidityReport?.endDate
        );
      case 'TAX_DISCOUNT':
        return clinicService.getTaxDiscountsPdfUrl(
          reportsStartDate || taxReport?.startDate,
          reportsEndDate || taxReport?.endDate
        );
      case 'DOCTOR_SHARES':
        return clinicService.getDoctorSharesPdfUrl(
          reportsStartDate || doctorSharesReport?.startDate,
          reportsEndDate || doctorSharesReport?.endDate
        );
    }
  }, [reportType, eodDate, eodReport, reportsStartDate, reportsEndDate, censusReport, morbidityReport, taxReport, doctorSharesReport]);

  const getCurrentReportPdfFilename = useCallback((): string => {
    const today = getManilaTodayStr();
    switch (reportType) {
      case 'DAILY_EOD': {
        const d = (eodDate || eodReport?.reportDate || today).slice(0, 10);
        return `DailyEodReport-${d}.pdf`;
      }
      case 'CENSUS':
      case 'DISPENSING_LEDGER': {
        const s = (reportsStartDate || censusReport?.startDate || today).slice(0, 10);
        const e = (reportsEndDate || censusReport?.endDate || today).slice(0, 10);
        return `ClinicCensusReport-${s}-${e}.pdf`;
      }
      case 'MORBIDITY': {
        const s = (reportsStartDate || morbidityReport?.startDate || today).slice(0, 10);
        const e = (reportsEndDate || morbidityReport?.endDate || today).slice(0, 10);
        return `MorbidityReport-${s}-${e}.pdf`;
      }
      case 'TAX_DISCOUNT': {
        const s = (reportsStartDate || taxReport?.startDate || today).slice(0, 10);
        const e = (reportsEndDate || taxReport?.endDate || today).slice(0, 10);
        return `TaxDiscountAuditReport-${s}-${e}.pdf`;
      }
      case 'DOCTOR_SHARES': {
        const s = (reportsStartDate || doctorSharesReport?.startDate || today).slice(0, 10);
        const e = (reportsEndDate || doctorSharesReport?.endDate || today).slice(0, 10);
        return `DoctorSharesReport-${s}-${e}.pdf`;
      }
    }
  }, [reportType, eodDate, eodReport, reportsStartDate, reportsEndDate, censusReport, morbidityReport, taxReport, doctorSharesReport]);

  const handleExportReportPdf = useCallback(async (actionKey: string = 'reports-header-print', customUrl?: string) => {
    await runAction(actionKey, async () => {
      const url = customUrl || getCurrentReportPdfUrl();
      try {
        const opened = await openDocument(url);
        if (!opened) {
          notify.error('Unable to open document. Please check popup permissions.');
        }
      } catch (err: any) {
        notify.error(err?.message ?? 'Failed to stream vector PDF.');
      }
    });
  }, [runAction, getCurrentReportPdfUrl]);

  const handleDownloadReportPdf = useCallback(async (actionKey: string = 'reports-header-pdf', customUrl?: string, customFilename?: string) => {
    await runAction(actionKey, async () => {
      const url = customUrl || getCurrentReportPdfUrl();
      const filename = customFilename || getCurrentReportPdfFilename();
      try {
        const downloaded = await downloadDocument(url, filename);
        if (!downloaded) {
          notify.error('Failed to download PDF file. Please try again.');
        }
      } catch (err: any) {
        notify.error(err?.message ?? 'Failed to download PDF file.');
      }
    });
  }, [runAction, getCurrentReportPdfUrl, getCurrentReportPdfFilename]);

  const handleExportCensusExcel = useCallback(async (actionKey: string = 'reports-header-excel') => {
    await runAction(actionKey, async () => {
      const start = (reportsStartDate || censusReport?.startDate || getManilaTodayStr()).slice(0, 10);
      const end = (reportsEndDate || censusReport?.endDate || getManilaTodayStr()).slice(0, 10);
      const url = clinicService.getCensusExcelUrl(start, end);
      const filename = `ClinicCensusReport-${start}-${end}.xlsx`;
      try {
        const downloaded = await downloadDocument(url, filename);
        if (!downloaded) {
          notify.error('Failed to download Excel file. Please try again.');
        }
      } catch (err: any) {
        notify.error(err?.message ?? 'Failed to download Excel file.');
      }
    });
  }, [runAction, reportsStartDate, reportsEndDate, censusReport]);

  const handleExportAnalyticsPdf = useCallback(async (actionKey: string = 'analytics-print', mode: 'open' | 'download' = 'open') => {
    const url = clinicService.getAnalyticsPdfUrl(
      analyticsStartDate || undefined,
      analyticsEndDate || undefined
    );
    if (mode === 'download') {
      const today = getManilaTodayStr();
      const s = (analyticsStartDate || today).slice(0, 10);
      const e = (analyticsEndDate || today).slice(0, 10);
      await handleDownloadReportPdf(actionKey, url, `ClinicAnalyticsReport-${s}-${e}.pdf`);
      return;
    }
    await handleExportReportPdf(actionKey, url);
  }, [analyticsStartDate, analyticsEndDate, handleExportReportPdf, handleDownloadReportPdf]);

  const currentReportReady =
    (reportType === 'DAILY_EOD' && !!eodReport) ||
    (reportType === 'CENSUS' && !!censusReport) ||
    (reportType === 'DISPENSING_LEDGER' && !!censusReport) ||
    (reportType === 'MORBIDITY' && !!morbidityReport) ||
    (reportType === 'TAX_DISCOUNT' && !!taxReport) ||
    (reportType === 'DOCTOR_SHARES' && !!doctorSharesReport);

  // ------------------------------------------------------------------
  // Tab: live queue
  // ------------------------------------------------------------------
  const renderQueue = () => {
    const showSkeleton = loading && !queue;
    const maxFlow = Math.max(metrics?.totalCheckedIn ?? 0, 1);
    const completionRate = metrics ? (metrics.completedToday / maxFlow) * 100 : 0;

    return (
      <View style={styles.section}>
        <View style={statRowStyle}>
          {showSkeleton ? (
            <>
              <SkeletonStat style={styles.statItem} />
              <SkeletonStat style={styles.statItem} />
              <SkeletonStat style={styles.statItem} />
              <SkeletonStat style={styles.statItem} />
            </>
          ) : metrics ? (
            <>
              <StatCard compact={isCompactPhone} style={statItemFourStyle} label="In queue" value={metrics.inQueue} icon="clock" />
              <StatCard
                compact={isCompactPhone}
                style={statItemFourStyle}
                label="Urgent"
                value={metrics.urgentTriage}
                icon="alert"
                valueColor={metrics.urgentTriage > 0 ? theme.colors.emergency : undefined}
              />
              <StatCard
                compact={isCompactPhone}
                style={statItemFourStyle}
                label="Completed today"
                value={metrics.completedToday}
                icon="checkCircle"
                valueColor={metrics.completedToday > 0 ? theme.colors.success : undefined}
              />
              <StatCard compact={isCompactPhone} style={statItemFourStyle} label="Checked in today" value={metrics.totalCheckedIn} icon="patients" />
            </>
          ) : null}
        </View>

        {metrics ? (
          <Card style={isCompactPhone ? styles.compactProgressCard : undefined}>
            <CardContent style={styles.progressBlock}>
              <View style={styles.rowBetween}>
                <ThemedText variant={isCompactPhone ? 'smallBold' : 'bodyBold'}>Visits completed</ThemedText>
                <ThemedText variant={isCompactPhone ? 'caption' : 'small'} color={theme.colors.textSecondary}>
                  {metrics.completedToday} of {metrics.totalCheckedIn} checked in
                </ThemedText>
              </View>
              <ProgressBar
                progress={completionRate}
                variant="wavy"
                color={theme.colors.success}
              />
            </CardContent>
          </Card>
        ) : null}

        {unreviewedOtcLogs.length > 0 ? (
          <Card>
            <CardContent style={styles.otcReviewBanner}>
              <View style={styles.otcReviewBannerInfo}>
                <View style={styles.badgeWrapRow}>
                  <Icon name="pill" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  <ThemedText variant="bodyBold" color={theme.colors.text}>
                    Nurse OTC &amp; Supply Dispensing — Physician Review Queue
                  </ThemedText>
                  <Badge
                    label={`${unreviewedOtcLogs.length} unreviewed`}
                    variant="warning"
                    size="sm"
                  />
                </View>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  Nurses logged routine OTC medicines/supplies during vitals checks. Doctors can review asynchronously and intervene if follow-up is needed.
                </ThemedText>
              </View>
              <Button
                title="Review Dispensed OTC"
                variant="outline"
                size="sm"
                icon="eye"
                onPress={() => setShowOtcReviewModal(true)}
              />
            </CardContent>
          </Card>
        ) : null}

        <View style={styles.queueActionsRow}>
          <View style={styles.queueFilterWrap}>
            <Tabs<QueueFilter>
              variant="segmented"
              size="sm"
              accessibilityLabel="Queue status filter"
              value={queueFilter}
              onChange={setQueueFilter}
              options={[
                { value: 'ALL', label: 'All', count: queueCounts.ALL },
                { value: 'Waiting', label: 'Waiting', count: queueCounts.Waiting },
                { value: 'Triaged', label: 'Triaged', count: queueCounts.Triaged },
                { value: 'InConsultation', label: 'In consultation', count: queueCounts.InConsultation },
                { value: 'PendingProcedure', label: 'Procedure bay', count: queueCounts.PendingProcedure },
                { value: 'OnHold', label: 'On hold', count: queueCounts.OnHold },
                { value: 'NoShow', label: 'No show', count: queueCounts.NoShow },
                { value: 'Completed', label: 'Completed', count: queueCounts.Completed },
              ]}
            />
          </View>
        </View>

        {showSkeleton ? (
          <LoadingBlock rows={4} />
        ) : queueError && !queue ? (
          <ErrorState title="Unable to load the queue" message={queueError} onRetry={retry} />
        ) : filteredQueue.length === 0 ? (
          <Card>
            <EmptyState
              icon="patients"
              title={queueFilter === 'ALL' ? 'No patients in the queue' : 'No patients match this filter'}
              description={
                queueFilter === 'ALL'
                  ? 'Patients appear here once they are checked in.'
                  : 'Try another status filter.'
              }
              actionTitle={queueFilter === 'ALL' ? 'Register a patient' : undefined}
              onAction={queueFilter === 'ALL' ? () => navigation.navigate('Patients', { openRegister: true }) : undefined}
            />
          </Card>
        ) : (
          filteredQueue.map((item) => {
            const badge = statusBadge(item.status);
            const isCalling = isActionBusy(`queue:${item.id}:call`);
            const isHolding = isActionBusy(`queue:${item.id}:hold`);
            const isReactivating = isActionBusy(`queue:${item.id}:reactivate`);
            const isMarkingNoShow = isActionBusy(`queue:${item.id}:noshow`);
            const isCancelling = isActionBusy(`queue:${item.id}:cancel`);
            const isOpeningScreening = isActionBusy(`queue:${item.id}:screening`);
            const isCompleted = item.status === 'Completed' || item.status === 'DischargedNonDoctor';
            const isInConsult = item.status === 'InConsultation';
            const isWaiting = item.status === 'Waiting';
            const isTriaged = item.status === 'Triaged';
            const isOnHold = item.status === 'OnHold';
            const isTerminal = isCompleted || item.status === 'Cancelled' || item.status === 'NoShow' || item.status === 'Diverted';

            // Wait time calculation for all active waiting patients
            const isWaitingState = isWaiting || isTriaged || isOnHold;
            const waited = isWaitingState ? waitingMinutes(item.checkInTime) : null;
            const isOverdueWait = waited !== null && waited > 60;

            // Direct action eligibility - turn-based workstation workflow to prevent race conditions
            const canCall = isWaiting || isTriaged;
            const canExamine = isInConsult || isCompleted;
            const canTriage = (isWaiting || isTriaged) && !isTerminal;
            const canDischarge =
              (isTriaged || isInConsult) &&
              !isCompleted &&
              !isTerminal;
            const canDivert = !isTerminal;
            const canHold = isWaiting || isTriaged;
            const canNoShow = isWaiting || isTriaged || isOnHold;
            const canCancel = !isTerminal;
            const canReactivate = isOnHold || item.status === 'NoShow';
            const canAssignOrReassign = !isTerminal;
            const canExecuteProcedure = item.status === 'PendingProcedure';

            const hasCareActions = canCall || canExamine || canTriage || canAssignOrReassign || canExecuteProcedure;
            const hasFlowActions = canHold || canReactivate || canDischarge || isCompleted;
            const hasExceptionActions = canNoShow || canCancel;
            const hasEmergencyActions = canDivert;
            const serviceBadge = getServiceBadge(item.visitType);
            const activeScreening =
              item.visitType === 'PreventiveHealthAssessment'
                ? healthScreeningsByQueueId[item.id] ?? null
                : null;
            const isAwaitingDoctorPe = !isTerminal && activeScreening?.status === 'AwaitingDoctor';
            const canLaunchScreening = !isTerminal && item.visitType === 'PreventiveHealthAssessment';

            return (
              <Card key={item.id}>
                <CardContent style={styles.queueItem}>
                  <View style={styles.queueHeader}>
                    <View style={styles.queueIdentityRow}>
                      <Badge label={item.queueNumber} variant={priorityVariant(item.priority)} />
                      <View style={styles.queueTitle}>
                        <ThemedText variant="bodyBold" truncate>
                          {item.patientName}
                        </ThemedText>
                        <ThemedText
                          variant="small"
                          truncate
                          color={isOverdueWait ? theme.colors.emergencyText : theme.colors.textSecondary}
                        >
                          {item.doctorName ? item.doctorName : 'Unassigned'}
                          {item.priority !== 'Routine' ? ` • ${item.priority}` : ''}
                          {waited !== null ? ` • waiting ${waited} min` : ''}
                        </ThemedText>
                      </View>
                    </View>
                    <View style={styles.badgeRow}>
                      {serviceBadge.label ? (
                        <Badge
                          label={serviceBadge.label}
                          variant={serviceBadge.variant}
                          icon={serviceBadge.icon}
                          size="sm"
                        />
                      ) : null}
                      {item.roomOrStation ? (
                        <Badge label={item.roomOrStation} variant="outline" size="sm" icon="clinic" />
                      ) : null}
                      {isOverdueWait ? (
                        <Badge label="Waiting > 60m" variant="emergency" icon="alert" />
                      ) : null}
                      {isAwaitingDoctorPe ? (
                        <Badge label="Awaiting Doctor PE" variant="warning" size="sm" icon="stethoscope" />
                      ) : null}
                      <Badge label={badge.label} variant={badge.variant} icon={badge.icon} />
                    </View>
                  </View>

                  {item.chiefComplaint &&
                  item.chiefComplaint.trim().toLowerCase() !==
                    (serviceBadge?.label ?? '').trim().toLowerCase() ? (
                    <ThemedText variant="body" color={theme.colors.textSecondary}>
                      {item.chiefComplaint}
                    </ThemedText>
                  ) : null}

                  {item.hasVitals && item.vitalsSummary ? (
                    <View style={styles.vitalsStrip}>
                      <ThemedText variant="small" color={theme.colors.textSecondary}>
                        {item.vitalsSummary
                          .replace(/(\d+)\.00(?=[°%])/g, '$1')
                          .replace(/(\d+\.\d)0(?=[°%])/g, '$1')}
                      </ThemedText>
                    </View>
                  ) : canTriage ? (
                    <View style={styles.pendingStrip}>
                      <ThemedText variant="small" color={theme.colors.warningText}>
                        Vitals not recorded yet
                      </ThemedText>
                    </View>
                  ) : null}

                  {item.status === 'Diverted' && item.divertedToFacility ? (
                    <View style={styles.vitalsStrip}>
                      <ThemedText variant="small" color={theme.colors.emergencyText}>
                        ER Transfer: {item.divertedToFacility} ({item.transportMode || 'Ambulance'})
                      </ThemedText>
                    </View>
                  ) : null}

                  {hasCareActions || hasFlowActions || hasExceptionActions || hasEmergencyActions ? (
                    <View style={styles.actionClustersWrap}>
                      {hasCareActions || hasFlowActions ? (
                        <View style={styles.primaryActionGroup}>
                          {hasCareActions ? (
                            <View style={styles.actionCluster} testID="care-encounter-cluster">
                              {canCall ? (
                                <Button
                                  title="Call Patient"
                                  variant="primary"
                                  size="sm"
                                  icon="arrowRight"
                                  loading={isCalling}
                                  disabled={isCalling}
                                  onPress={() => handleCallPatient(item)}
                                />
                              ) : null}
                              {canExamine ? (
                                <Button
                                  title="Examine"
                                  variant={isInConsult && !canCall ? 'primary' : 'secondary'}
                                  size="sm"
                                  icon="consultations"
                                  onPress={() =>
                                    navigation.navigate('Consultations', {
                                      patientId: item.patientId,
                                      patientName: item.patientName,
                                      queueId: item.id,
                                    })
                                  }
                                />
                              ) : null}
                              {canExecuteProcedure ? (
                                <Button
                                  title="Perform procedure"
                                  variant="primary"
                                  size="sm"
                                  icon="syringe"
                                  onPress={() =>
                                    navigation.navigate('Consultations', {
                                      patientId: item.patientId,
                                      patientName: item.patientName,
                                      queueId: item.id,
                                      initialChartTab: 'procedures',
                                    })
                                  }
                                />
                              ) : null}
                              {canTriage ? (
                                <Button
                                  title={item.hasVitals ? 'Update Vitals' : 'Record Vitals'}
                                  variant="secondary"
                                  size="sm"
                                  icon="activity"
                                  onPress={() => {
                                    if (item.hasVitals) {
                                      handleOpenEditVitals(item);
                                    } else {
                                      handleOpenTriage(item);
                                    }
                                  }}
                                />
                              ) : null}
                              {canLaunchScreening ? (
                                <Button
                                  title="Health Screening"
                                  variant={isAwaitingDoctorPe ? 'primary' : 'secondary'}
                                  size="sm"
                                  icon="heartPulse"
                                  loading={isOpeningScreening}
                                  disabled={isOpeningScreening}
                                  onPress={() => handleOpenHealthScreening(item)}
                                />
                              ) : null}
                              {isNurseAssessmentVisitType(item.visitType) &&
                              item.status !== 'Cancelled' &&
                              item.status !== 'NoShow' &&
                              item.status !== 'Diverted' ? (
                                <Button
                                  title="Escalate to MD"
                                  variant="dangerOutline"
                                  size="sm"
                                  icon="emergency"
                                  onPress={() => {
                                    setEscalateModalItem(item);
                                    setEscalatePriority(item.priority === 'Routine' ? 'Emergency' : item.priority);
                                    setEscalateReason('');
                                  }}
                                />
                              ) : null}
                              {canAssignOrReassign ? (
                                item.doctorName ? (
                                  <Button
                                    title="Reassign"
                                    variant="secondary"
                                    size="sm"
                                    icon="refresh"
                                    onPress={() => handleOpenReassign(item)}
                                  />
                                ) : (
                                  <Button
                                    title="Assign Doctor"
                                    variant="secondary"
                                    size="sm"
                                    icon="userCheck"
                                    onPress={() => handleOpenReassign(item)}
                                  />
                                )
                              ) : null}
                            </View>
                          ) : null}

                          {hasCareActions && hasFlowActions ? (
                            <View style={styles.actionClusterSeparator} testID="care-flow-separator" />
                          ) : null}

                          {hasFlowActions ? (
                            <View style={styles.actionCluster} testID="flow-completion-cluster">
                              {canHold ? (
                                <Button
                                  title="Put on Hold"
                                  variant="secondary"
                                  size="sm"
                                  icon="clock"
                                  loading={isHolding}
                                  disabled={isHolding}
                                  onPress={() => handlePutOnHold(item)}
                                />
                              ) : null}
                              {canReactivate ? (
                                <Button
                                  title="Re-activate"
                                  variant="primary"
                                  size="sm"
                                  icon="refresh"
                                  loading={isReactivating}
                                  disabled={isReactivating}
                                  onPress={() => handleReactivate(item)}
                                />
                              ) : null}
                              {canDischarge ? (
                                <Button
                                  title="Discharge Visit"
                                  variant="secondary"
                                  size="sm"
                                  icon="check"
                                  onPress={() => {
                                    setDischargeModalItem(item);
                                    setDischargeRemarks('');
                                  }}
                                />
                              ) : null}
                              {isCompleted ? (
                                <Button
                                  title="Bill Visit"
                                  variant="primary"
                                  size="sm"
                                  icon="billing"
                                  onPress={() =>
                                    navigation.navigate('Billing', {
                                      patientId: item.patientId,
                                      patientName: item.patientName,
                                    })
                                  }
                                />
                              ) : null}
                            </View>
                          ) : null}
                        </View>
                      ) : null}

                      {hasExceptionActions || hasEmergencyActions ? (
                        <View style={styles.trailingActionGroup}>
                          {hasCareActions || hasFlowActions ? (
                            <View style={styles.actionClusterSeparator} testID="workflow-exceptions-separator" />
                          ) : null}

                          {hasExceptionActions ? (
                            <View style={styles.actionCluster} testID="exceptions-cluster">
                              {canNoShow ? (
                                <Button
                                  title="No-Show"
                                  variant="secondary"
                                  size="sm"
                                  icon="alertCircle"
                                  loading={isMarkingNoShow}
                                  disabled={isMarkingNoShow}
                                  onPress={() => handleMarkNoShow(item)}
                                />
                              ) : null}
                              {canCancel ? (
                                <Button
                                  title="Cancel Visit"
                                  variant="dangerGhost"
                                  size="sm"
                                  icon="trash"
                                  loading={isCancelling}
                                  disabled={isCancelling}
                                  onPress={() => handleCancelVisit(item)}
                                />
                              ) : null}
                            </View>
                          ) : null}

                          {hasExceptionActions && hasEmergencyActions ? (
                            <View style={styles.actionClusterSeparator} testID="exceptions-emergency-separator" />
                          ) : null}

                          {hasEmergencyActions ? (
                            <View style={[styles.actionCluster, styles.emergencyCluster]} testID="emergency-cluster">
                              <Button
                                title="Divert to ER"
                                variant="danger"
                                size="sm"
                                icon="alert"
                                testID="divert-emergency-button"
                                onPress={() => setDivertModalItem(item)}
                              />
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </CardContent>
              </Card>
            );
          })
        )}
      </View>
    );
  };

  // ------------------------------------------------------------------
  // Tab: analytics
  // ------------------------------------------------------------------
  const renderAnalytics = () => {
    if ((loading || analyticsLoading) && !analytics) {
      return (
        <View style={styles.section}>
          <View style={styles.statRow}>
            <SkeletonStat style={styles.statItem} />
            <SkeletonStat style={styles.statItem} />
            <SkeletonStat style={styles.statItem} />
            <SkeletonStat style={styles.statItem} />
          </View>
          <LoadingBlock rows={5} />
        </View>
      );
    }
    if (!analytics) {
      return (
        <ErrorState
          title="Unable to load analytics"
          message={analyticsError ?? 'No analytics are available yet.'}
          onRetry={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
        />
      );
    }

    return (
      <View style={styles.section}>
        {/* Top Controls: Date Range Filters & 1-Click PDF Actions */}
        <View style={styles.analyticsHeaderRow}>
          <View style={styles.datePickerToolbar}>
            <View style={styles.dateTriggerGroup}>
              <Button
                variant="secondary"
                size="sm"
                icon="calendar"
                title={formatDateRangeLabel(analyticsStartDate, analyticsEndDate)}
                tooltip="Select analytics date range"
                accessibilityLabel="Select analytics date range"
                onPress={() => setIsAnalyticsDateRangeModalOpen(true)}
              />
              <Button
                variant="ghost"
                size="sm"
                icon="refresh"
                iconOnly
                spinIcon={analyticsLoading}
                disabled={analyticsLoading}
                tooltip="Refresh analytics"
                accessibilityLabel="Refresh analytics"
                onPress={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
              />
            </View>

            {!isCompactDateToolbar ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.presetChipsScroll}
                contentContainerStyle={styles.presetChipsRow}
              >
                {(['today', '7d', '30d', 'ytd'] as const).map((preset) => {
                  const labelMap = {
                    today: 'Today',
                    '7d': 'Last 7 Days',
                    '30d': 'Last 30 Days',
                    ytd: 'Year to Date',
                  };
                  return (
                    <Chip
                      key={preset}
                      active={analyticsPreset === preset}
                      size="sm"
                      label={labelMap[preset]}
                      onPress={() => {
                        setAnalyticsPreset(preset);
                        const range = computeDatePresetRange(preset);
                        setAnalyticsStartDate(range.start);
                        setAnalyticsEndDate(range.end);
                        loadAnalytics(range.start, range.end);
                      }}
                      accessibilityLabel={`Select ${labelMap[preset]}`}
                    />
                  );
                })}
              </ScrollView>
            ) : null}
          </View>
          <View style={styles.reportActionsRow}>
            <Button
              title={isActionBusy('analytics-pdf') ? 'Exporting...' : 'Export PDF'}
              variant="secondary"
              size="sm"
              icon="download"
              loading={isActionBusy('analytics-pdf')}
              disabled={isActionBusy('analytics-pdf')}
              tooltip="Open print-ready analytics PDF"
              accessibilityLabel="Export analytics PDF"
              onPress={() => handleExportAnalyticsPdf('analytics-pdf', 'open')}
            />
          </View>
        </View>

        <DateRangePickerModal
          visible={isAnalyticsDateRangeModalOpen}
          onClose={() => setIsAnalyticsDateRangeModalOpen(false)}
          startDate={analyticsStartDate}
          endDate={analyticsEndDate}
          boundaryMode="pastOrToday"
          onApply={(start, end) => {
            setAnalyticsStartDate(start);
            setAnalyticsEndDate(end);
            setIsAnalyticsDateRangeModalOpen(false);
            loadAnalytics(start, end);
          }}
        />

        {/* KPI Stat Cards */}
        <View style={statRowStyle}>
          <StatCard
            compact={isCompactPhone}
            style={statItemFourStyle}
            label="Gross billings"
            value={peso(analytics.totalGrossRevenue)}
            subtext="Before discounts"
            icon="billing"
          />
          <StatCard
            compact={isCompactPhone}
            style={statItemFourStyle}
            label="Net collections"
            value={peso(analytics.totalCollections)}
            subtext="Received payments"
            icon="cash"
            valueColor={theme.colors.success}
          />
          <StatCard
            compact={isCompactPhone}
            style={statItemFourStyle}
            label="Senior / PWD discounts"
            value={peso(analytics.seniorDiscountsGiven + analytics.pwdDiscountsGiven)}
            icon="tag"
            valueColor={theme.colors.warningText}
          />
          <StatCard
            compact={isCompactPhone}
            style={statItemFourStyle}
            label="Unpaid balances"
            value={peso(analytics.totalUnpaidBalances)}
            icon="receipt"
            valueColor={analytics.totalUnpaidBalances > 0 ? theme.colors.emergency : undefined}
          />
        </View>

        <View style={statRowStyle}>
          <StatCard
            compact={isCompactPhone}
            style={statItemThreeStyle}
            label="Average wait"
            value={`${analytics.flow.averageWaitMinutes.toFixed(1)} min`}
            icon="timer"
          />
          <StatCard
            compact={isCompactPhone}
            style={statItemThreeStyle}
            label="Average consultation"
            value={`${analytics.flow.averageConsultMinutes.toFixed(1)} min`}
            icon="clock"
          />
          <StatCard
            compact={isCompactPhone}
            style={statItemThreeStyle}
            label="Average ticket"
            value={peso(analytics.averageTicketSize)}
            icon="receipt"
          />
        </View>

        {analytics.financialEfficiency ? (
          <View style={statRowStyle}>
            <StatCard
              compact={isCompactPhone}
              style={statItemThreeStyle}
              label="Collection Efficiency"
              value={`${analytics.financialEfficiency.collectionEfficiencyRate.toFixed(1)}%`}
              subtext="Collections vs Net Billed"
              icon="cash"
              valueColor={theme.colors.success}
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemThreeStyle}
              label="Discount Penetration"
              value={`${analytics.financialEfficiency.discountImpactRate.toFixed(1)}%`}
              subtext="Discounts vs Gross"
              icon="tag"
              valueColor={theme.colors.warningText}
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemThreeStyle}
              label="Avg Revenue / Patient"
              value={peso(analytics.financialEfficiency.averageRevenuePerPatient)}
              subtext="Per unique patient"
              icon="receipt"
            />
          </View>
        ) : null}

        {/* 1. TrendLineChart: Daily Revenue vs Patient Volume Trend (single clean card, no double-nesting) */}
        <TrendLineChart
          data={analytics.revenueTrend}
          loading={analyticsLoading}
          error={analyticsError}
          onRetry={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
        />

        {/* 2. Responsive 2-Column: TenderDonutChart & WorkloadBarChart */}
        <View style={styles.twoCol}>
          <TenderDonutChart
            style={styles.col}
            data={analytics.tenderShares}
            loading={analyticsLoading}
            error={analyticsError}
            onRetry={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
          />

          <WorkloadBarChart
            style={styles.col}
            data={analytics.doctorStats}
            loading={analyticsLoading}
            error={analyticsError}
            onRetry={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
          />
        </View>

        {/* 3. Responsive 2-Column: Hourly Peak Arrival Flow & Triage Acuity / Visit Channel */}
        <View style={styles.twoCol}>
          <HourlyFlowBarChart
            style={styles.col}
            data={analytics.hourlyFlow ?? []}
            loading={analyticsLoading}
            error={analyticsError}
            onRetry={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
          />

          <AcuityDonutChart
            style={styles.col}
            acuityData={analytics.acuitySplit}
            visitTypeData={analytics.visitTypeSplit}
            loading={analyticsLoading}
            error={analyticsError}
            onRetry={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
          />
        </View>

        {/* 4. Patient Demographics & Age Cohort Breakdown */}
        {analytics.demographics ? (
          <Card>
            <CardHeader
              title="Patient Demographics & Age Cohorts"
              subtitle={`Total registered patient cohort: ${analytics.demographics.pediatricCount + analytics.demographics.adultCount + analytics.demographics.seniorCount}`}
            />
            <CardContent>
              <View style={styles.demographicGrid}>
                <View style={styles.demoCohortItem}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Pediatric (&lt;18y)
                  </ThemedText>
                  <ThemedText variant="title" color={theme.colors.primaryDark}>
                    {analytics.demographics.pediatricCount}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {`${Math.round(analytics.demographics.pediatricPercentage)}%`}
                  </ThemedText>
                </View>
                <View style={styles.demoCohortItem}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Adult (18–59y)
                  </ThemedText>
                  <ThemedText variant="title" color={theme.colors.primaryDark}>
                    {analytics.demographics.adultCount}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {`${Math.round(analytics.demographics.adultPercentage)}%`}
                  </ThemedText>
                </View>
                <View style={styles.demoCohortItem}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Senior (60+y)
                  </ThemedText>
                  <ThemedText variant="title" color={theme.colors.primaryDark}>
                    {analytics.demographics.seniorCount}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {`${Math.round(analytics.demographics.seniorPercentage)}%`}
                  </ThemedText>
                </View>
                <View style={styles.demoCohortItem}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Female / Male / Other
                  </ThemedText>
                  <ThemedText variant="title" color={theme.colors.primaryDark}>
                    {`${analytics.demographics.femaleCount} / ${analytics.demographics.maleCount} / ${analytics.demographics.otherCount}`}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    Gender split
                  </ThemedText>
                </View>
              </View>
            </CardContent>
          </Card>
        ) : null}

        {/* 5. MorbidityDistributionChart: Top ICD-10 Conditions with Demographic Age Cohorts */}
        <Card>
          <CardHeader
            title="Top ICD-10 Morbidity Distribution"
            subtitle={formatDateRangeLabel(
              morbidityReport?.startDate ?? analytics.startDate,
              morbidityReport?.endDate ?? analytics.endDate,
            )}
          />
          <CardContent>
            <MorbidityDistributionChart
              data={morbidityReport?.diseases ?? (analytics.topDiagnoses as any) ?? []}
              loading={analyticsLoading}
              error={analyticsError}
              onRetry={() => loadAnalytics(analyticsStartDate, analyticsEndDate)}
            />
          </CardContent>
        </Card>

        {/* 4. Top Services Breakdown */}
        <Card>
          <CardHeader title="Top Services Billed" />
          <CardContent>
            {analytics.topServices.length === 0 ? (
              <ThemedText variant="body" color={theme.colors.textMuted}>
                No services billed in this period.
              </ThemedText>
            ) : (
              <View style={styles.zebraListBox}>
                {analytics.topServices.map((service, idx) => (
                  <View
                    key={`${service.itemType}-${service.itemName}`}
                    style={[
                      styles.reportZebraRow,
                      idx % 2 === 1 && styles.reportZebraRowAlt,
                      idx === analytics.topServices.length - 1 && styles.reportZebraRowLast,
                    ]}
                  >
                    <ThemedText variant="body" style={styles.flexFill}>
                      {service.itemName}
                    </ThemedText>
                    <ThemedText variant="smallBold" style={styles.reportZebraValue}>
                      {service.quantity}
                    </ThemedText>
                  </View>
                ))}
              </View>
            )}
          </CardContent>
        </Card>
      </View>
    );
  };

  // ------------------------------------------------------------------
  // Tab: clinic reports
  // ------------------------------------------------------------------
  const renderReportBody = () => {
    if (loading && !currentReportReady) return <LoadingBlock rows={6} />;
    if (!currentReportReady) {
      return (
        <ErrorState
          title="Report unavailable"
          message={reportsError ?? 'This report could not be generated.'}
          onRetry={retry}
        />
      );
    }

    if (reportType === 'DAILY_EOD' && eodReport) {
      const volumeRows: Array<{ label: string; value: string | number; emphasize?: boolean }> = [
        { label: 'Checked in', value: eodReport.totalCheckedIn },
        { label: 'Walk-ins', value: eodReport.totalWalkIns },
        { label: 'Appointments', value: eodReport.totalAppointments },
        { label: 'Completed visits', value: eodReport.totalCompletedVisits },
        { label: 'Still waiting or in consultation', value: eodReport.totalWaitingOrInConsultation },
      ];
      const financialRows: Array<{ label: string; value: string | number; emphasize?: boolean }> = [
        { label: 'Gross amount', value: peso(eodReport.totalGrossAmount) },
        { label: 'Discounts', value: peso(eodReport.totalDiscountsGiven) },
        { label: 'Senior discounts', value: peso(eodReport.totalSeniorDiscounts) },
        { label: 'PWD discounts', value: peso(eodReport.totalPwdDiscounts) },
        { label: 'PhilHealth covered', value: peso(eodReport.totalPhilHealthCovered) },
        { label: 'Net amount', value: peso(eodReport.totalNetAmount), emphasize: true },
        { label: 'Amount collected', value: peso(eodReport.totalAmountCollected), emphasize: true },
        { label: 'Cash in drawer', value: peso(eodReport.cashInDrawer) },
        { label: 'Unpaid balances', value: peso(eodReport.totalUnpaidBalances) },
      ];
      const clinicalRows: Array<{ label: string; value: string | number; emphasize?: boolean }> = [
        { label: 'Procedures performed', value: eodReport.totalProceduresPerformed },
        { label: 'Lab orders issued', value: eodReport.totalLabOrdersIssued },
        { label: 'Prescriptions written', value: eodReport.totalPrescriptionsWritten },
        { label: 'Dangerous drug prescriptions', value: eodReport.totalDangerousDrugPrescriptions },
      ];

      return (
        <View key="report-daily-eod" style={styles.listGap}>
          <View style={statRowStyle}>
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Checked in"
              value={eodReport.totalCheckedIn}
              subtext={`${eodReport.totalWalkIns} Walk-ins • ${eodReport.totalAppointments} Appts`}
              icon="patients"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Completed visits"
              value={eodReport.totalCompletedVisits}
              subtext={`${eodReport.totalWaitingOrInConsultation} still active`}
              icon="checkCircle"
              valueColor={eodReport.totalCompletedVisits > 0 ? theme.colors.success : undefined}
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Amount collected"
              value={peso(eodReport.totalAmountCollected)}
              subtext={`Cash in drawer ${peso(eodReport.cashInDrawer)}`}
              icon="cash"
              valueColor={theme.colors.success}
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Unpaid balances"
              value={peso(eodReport.totalUnpaidBalances)}
              subtext={`Net billed ${peso(eodReport.totalNetAmount)}`}
              icon="receipt"
              valueColor={eodReport.totalUnpaidBalances > 0 ? theme.colors.warningText : undefined}
            />
          </View>

          <Card>
            <CardHeader
              title={reportTitle.DAILY_EOD}
              subtitle={formatClinicDate(eodReport.reportDate)}
            />
            <CardContent style={styles.listGap}>
              <View>
                <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.reportSectionLabel}>
                  Queue &amp; Visit Volume
                </ThemedText>
                <View style={styles.zebraListBox}>
                  {volumeRows.map((row, idx) => (
                    <DataRow
                      key={row.label}
                      label={row.label}
                      value={row.value}
                      emphasize={row.emphasize}
                      striped={idx % 2 === 1}
                      isLast={idx === volumeRows.length - 1}
                    />
                  ))}
                </View>
              </View>

              <View>
                <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.reportSectionLabel}>
                  Financial Close-Out
                </ThemedText>
                <View style={styles.zebraListBox}>
                  {financialRows.map((row, idx) => (
                    <DataRow
                      key={row.label}
                      label={row.label}
                      value={row.value}
                      emphasize={row.emphasize}
                      striped={idx % 2 === 1}
                      isLast={idx === financialRows.length - 1}
                    />
                  ))}
                </View>
              </View>

              {eodReport.collectionsByMethod.length > 0 ? (
                <View>
                  <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.reportSectionLabel}>
                    Collections by Payment Method
                  </ThemedText>
                  <View style={styles.zebraListBox}>
                    {eodReport.collectionsByMethod.map((method, idx) => (
                      <DataRow
                        key={method.method}
                        label={`${method.method} (${method.transactionCount})`}
                        value={peso(method.totalAmount)}
                        striped={idx % 2 === 1}
                        isLast={idx === eodReport.collectionsByMethod.length - 1}
                      />
                    ))}
                  </View>
                </View>
              ) : null}

              <View>
                <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.reportSectionLabel}>
                  Clinical Output
                </ThemedText>
                <View style={styles.zebraListBox}>
                  {clinicalRows.map((row, idx) => (
                    <DataRow
                      key={row.label}
                      label={row.label}
                      value={row.value}
                      emphasize={row.emphasize}
                      striped={idx % 2 === 1}
                      isLast={idx === clinicalRows.length - 1}
                    />
                  ))}
                </View>
              </View>
            </CardContent>
          </Card>
        </View>
      );
    }

    if (reportType === 'CENSUS' && censusReport) {
      const formatCustomFieldPills = (customFields?: Record<string, any> | string | null): string[] => {
        if (!customFields) return [];
        let parsed: any = {};
        if (typeof customFields === 'string') {
          try {
            parsed = JSON.parse(customFields);
          } catch {
            return [customFields];
          }
        } else if (typeof customFields === 'object') {
          parsed = customFields;
        }

        // Defensive guard: handle "null", primitives, or arrays returned by JSON.parse
        if (!parsed || typeof parsed !== 'object') {
          return typeof parsed === 'string' && parsed !== '' ? [parsed] : [];
        }
        if (Array.isArray(parsed)) {
          return parsed.map((item) => String(item));
        }

        const pills: string[] = [];
        for (const [key, val] of Object.entries(parsed)) {
          const lowerKey = key.toLowerCase();
          if (lowerKey.endsWith('_updated_at') || lowerKey.endsWith('_created_at')) {
            continue;
          }
          if (val !== null && val !== undefined && val !== '') {
            const cleanKey = key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
            let formattedVal = '';
            if (Array.isArray(val)) {
              formattedVal = val
                .map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')))
                .filter(Boolean)
                .join(', ');
            } else if (typeof val === 'object') {
              formattedVal = Object.entries(val as Record<string, unknown>)
                .filter(([, nested]) => nested !== null && nested !== undefined && nested !== '')
                .map(([k, nested]) => `${k}: ${String(nested)}`)
                .join(', ');
            } else {
              formattedVal = String(val);
            }
            if (formattedVal) {
              pills.push(`${cleanKey}: ${formattedVal}`);
            }
          }
        }
        return pills;
      };

      const formatTurnaroundBadge = (mins?: number | null): string => {
        if (mins === null || mins === undefined) return '—';
        return `${mins}m`;
      };

      const getAcuityVariant = (acuity?: string): BadgeVariant => {
        const norm = (acuity || '').toLowerCase();
        if (norm === 'emergency' || norm === 'stat') return 'emergency';
        if (norm === 'urgent') return 'urgent';
        return 'routine';
      };

      const dispensingLedger = censusReport.dispensingLedger || [];
      const isServerPaginated =
        typeof censusReport.pageNumber === 'number' &&
        typeof censusReport.totalItems === 'number' &&
        (censusReport.pageSize ?? 0) > 0;

      const q = censusSearchQuery.trim().toLowerCase();
      const rawItems = censusReport.items || [];
      const filteredItems = isServerPaginated
        ? rawItems
        : rawItems.filter((item) => {
            if (censusAcuityFilter !== 'ALL' && (item.acuity || '').toLowerCase() !== censusAcuityFilter.toLowerCase()) {
              return false;
            }
            if (censusVisitTypeFilter !== 'ALL' && (item.visitType || '').toLowerCase() !== censusVisitTypeFilter.toLowerCase()) {
              return false;
            }
            if (!q) return true;

            const pills = formatCustomFieldPills(item.customFields).join(' ').toLowerCase();
            const subRowsBlob = resolveCensusVisitServiceRows(item, dispensingLedger)
              .map((sr) =>
                [
                  sr.serviceName,
                  sr.referenceNumber ?? '',
                  sr.attendingDoctor ?? '',
                  sr.attendingNurse ?? '',
                  sr.doctorDiagnosis ?? '',
                  sr.serviceDetails ?? '',
                  sr.disposition ?? '',
                ].join(' '),
              )
              .join(' ');
            const searchableBlob = [
              item.patientName,
              item.patientCode,
              item.queueNumber,
              item.servicesAvailedSummary ?? '',
              (item.servicesAvailed || []).join(' '),
              item.rosCategory ?? '',
              item.dispensedMedicinesSummary ?? '',
              item.doctorDiagnosis ?? '',
              item.clinicalAssessment ?? '',
              item.nurseImpression ?? item.nurseAssessment ?? '',
              item.attendingDoctor ?? '',
              item.attendingNurse ?? '',
              item.chiefComplaint ?? '',
              item.systemsReviewed ?? '',
              item.proceduresPerformed ?? '',
              subRowsBlob,
              pills,
            ]
              .join(' ')
              .toLowerCase();

            return searchableBlob.includes(q);
          });

      const effectivePage = censusReport.pageNumber ?? censusPage;
      const effectivePageSize =
        censusReport.pageSize && censusReport.pageSize > 0
          ? censusReport.pageSize
          : censusPageSize;
      const totalMatchingEncounters =
        typeof censusReport.totalItems === 'number'
          ? censusReport.totalItems
          : filteredItems.length;
      const effectiveTotalPages = Math.max(
        1,
        censusReport.totalPages ??
          Math.ceil(totalMatchingEncounters / Math.max(1, effectivePageSize)),
      );
      const hasPrevPage =
        typeof censusReport.hasPreviousPage === 'boolean'
          ? censusReport.hasPreviousPage
          : effectivePage > 1;
      const hasNextPage =
        typeof censusReport.hasNextPage === 'boolean'
          ? censusReport.hasNextPage
          : effectivePage < effectiveTotalPages;
      const rangeStart =
        totalMatchingEncounters === 0
          ? 0
          : (effectivePage - 1) * effectivePageSize + 1;
      const rangeEnd =
        totalMatchingEncounters === 0
          ? 0
          : Math.min(totalMatchingEncounters, rangeStart + filteredItems.length - 1);

      return (
        <View key="report-census" style={styles.listGap}>
          {/* Summary Telemetry KPI Cards */}
          <View style={statRowStyle}>
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Total Census"
              value={censusReport.summary.totalCensus}
              subtext={`${censusReport.summary.newPatients} New • ${censusReport.summary.returningPatients} Returning`}
              icon="patients"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Consultations"
              value={censusReport.summary.consultations ?? censusReport.summary.consultationCount ?? 0}
              subtext={`${Math.max(censusReport.summary.inClinicProceduresCount ?? 0, censusReport.summary.standaloneProcedures ?? censusReport.summary.procedureCount ?? 0)} Procedures • ${censusReport.summary.vitalsCheckVisits ?? censusReport.summary.vitalsCheckOnlyCount ?? 0} Vitals Check`}
              icon="stethoscope"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Medicine Dispensing"
              value={censusReport.summary.visitsWithMedicineDispensing ?? 0}
              subtext={`${censusReport.summary.totalDispensedUnits ?? 0} Units • ${dispensingLedger.length} Ledger Entries`}
              icon="pill"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Avg Turnaround"
              value={`${(censusReport.summary.averageTurnaroundMinutes ?? 0).toFixed(1)} min`}
              subtext={`${censusReport.summary.completedVisits ?? censusReport.summary.completedCount ?? 0} Completed • ${censusReport.summary.divertedVisits ?? censusReport.summary.divertedCount ?? 0} Diverted`}
              icon="timer"
            />
          </View>

          <View style={statRowStyle}>
            <Card style={statItemThreeStyle}>
              <CardContent style={styles.demographicsCardContent}>
                <View style={styles.cardHeaderSmall}>
                  <Icon name="users" size={16} color={theme.colors.primary} />
                  <ThemedText variant="captionBold" color={theme.colors.text}>
                    Demographics
                  </ThemedText>
                </View>
                <View style={styles.badgeWrapRow}>
                  <Badge
                    label={`Pedia: ${censusReport.demographics?.pediatricCount ?? censusReport.summary?.pediatricCount ?? 0}`}
                    variant="neutral"
                    size="sm"
                  />
                  <Badge
                    label={`Adult: ${censusReport.demographics?.adultCount ?? censusReport.summary?.adultCount ?? 0}`}
                    variant="neutral"
                    size="sm"
                  />
                  <Badge
                    label={`Senior: ${censusReport.demographics?.seniorCount ?? censusReport.summary?.seniorCount ?? 0}`}
                    variant="neutral"
                    size="sm"
                  />
                  {(censusReport.demographics?.pwdCount ?? censusReport.summary?.pwdCount ?? 0) > 0 && (
                    <Badge
                      label={`PWD: ${censusReport.demographics?.pwdCount ?? censusReport.summary?.pwdCount ?? 0}`}
                      variant="purple"
                      size="sm"
                    />
                  )}
                  {(censusReport.demographics?.philHealthCount ?? censusReport.summary?.philHealthCount ?? 0) > 0 && (
                    <Badge
                      label={`PhilHealth: ${censusReport.demographics?.philHealthCount ?? censusReport.summary?.philHealthCount ?? 0}`}
                      variant="info"
                      size="sm"
                    />
                  )}
                </View>
              </CardContent>
            </Card>

            <Card style={statItemThreeStyle}>
              <CardContent style={styles.demographicsCardContent}>
                <View style={styles.cardHeaderSmall}>
                  <Icon name="alert" size={16} color={theme.colors.primary} />
                  <ThemedText variant="captionBold" color={theme.colors.text}>
                    Clinical Acuity
                  </ThemedText>
                </View>
                <View style={styles.badgeWrapRow}>
                  <Badge
                    label={`Routine: ${censusReport.acuity?.routineCount ?? censusReport.summary.routineCount ?? 0}`}
                    variant="routine"
                    size="sm"
                  />
                  <Badge
                    label={`Urgent: ${censusReport.acuity?.urgentCount ?? censusReport.summary.urgentCount ?? 0}`}
                    variant="urgent"
                    size="sm"
                  />
                  <Badge
                    label={`Emergency: ${censusReport.acuity?.emergencyCount ?? censusReport.summary.emergencyCount ?? 0}`}
                    variant="emergency"
                    size="sm"
                  />
                </View>
              </CardContent>
            </Card>

            <Card style={statItemThreeStyle}>
              <CardContent style={styles.demographicsCardContent}>
                <View style={styles.cardHeaderSmall}>
                  <Icon name="clipboard" size={16} color={theme.colors.primary} />
                  <ThemedText variant="captionBold" color={theme.colors.text}>
                    Review of Systems (ROS) Breakdown
                  </ThemedText>
                </View>
                {(() => {
                  const explicitRos = censusReport.rosBreakdown;
                  let rosRows: Array<{ rosCategory: string; visitCount: number; dispensingCount: number }> = [];
                  if (explicitRos && explicitRos.length > 0) {
                    rosRows = explicitRos;
                  } else {
                    const map = new Map<string, { rosCategory: string; visitCount: number; dispensingCount: number }>();
                    for (const it of censusReport.items ?? []) {
                      if (it.rosCategory && it.rosCategory.trim().length > 0) {
                        const key = it.rosCategory.trim();
                        const prev = map.get(key) ?? { rosCategory: key, visitCount: 0, dispensingCount: 0 };
                        prev.visitCount += 1;
                        map.set(key, prev);
                      }
                    }
                    for (const dl of censusReport.dispensingLedger ?? []) {
                      if (dl.rosCategory && dl.rosCategory.trim().length > 0) {
                        const key = dl.rosCategory.trim();
                        const prev = map.get(key) ?? { rosCategory: key, visitCount: 0, dispensingCount: 0 };
                        prev.dispensingCount += 1;
                        map.set(key, prev);
                      }
                    }
                    rosRows = Array.from(map.values()).sort(
                      (a, b) => b.visitCount - a.visitCount || b.dispensingCount - a.dispensingCount,
                    );
                  }

                  if (rosRows.length === 0) {
                    return (
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        No ROS categories recorded in this period
                      </ThemedText>
                    );
                  }

                  return (
                    <View style={styles.badgeWrapRow}>
                      {rosRows.map((ros) => (
                        <Badge
                          key={`ros-breakdown-${ros.rosCategory}`}
                          label={`${ros.rosCategory}: ${ros.visitCount}`}
                          variant={ros.rosCategory.toLowerCase().includes('normal') ? 'success' : 'neutral'}
                          size="sm"
                        />
                      ))}
                    </View>
                  );
                })()}
              </CardContent>
            </Card>
          </View>

          <Card style={styles.censusBreakdownFull}>
            <CardContent style={styles.demographicsCardContent}>
              <View style={styles.cardHeaderSmall}>
                <Icon name="medical" size={16} color={theme.colors.primary} />
                <ThemedText variant="captionBold" color={theme.colors.text}>
                  Services Availed Breakdown
                </ThemedText>
              </View>
              {(() => {
                const itemsList = censusReport.items ?? [];
                const svcList = censusReport.serviceBreakdown;
                const getSvcValue = (name: string, fallback: number, preferVolume = false) => {
                  const found = svcList?.find((s) => s.serviceName.toLowerCase() === name.toLowerCase());
                  if (found) return preferVolume ? found.totalVolume : found.visitCount;
                  return fallback;
                };
                const consultCnt = getSvcValue(
                  'Consultation',
                  censusReport.summary.consultations ?? censusReport.summary.consultationCount ?? 0,
                );
                const vitalsCnt = getSvcValue(
                  'Vitals Check',
                  censusReport.summary.vitalsCheckVisits ??
                    censusReport.summary.vitalsCheckOnlyCount ??
                    itemsList.filter((i) => isNurseAssessmentVisitType(i.visitType) || i.servicesAvailed?.includes('Preventive Health Assessment') || i.servicesAvailed?.includes('Vitals Check')).length,
                );
                const procCnt = getSvcValue(
                  'In-Clinic Procedure',
                  censusReport.summary.inClinicProceduresCount ??
                    censusReport.summary.standaloneProcedures ??
                    censusReport.summary.procedureCount ??
                    itemsList.filter((i) => i.servicesAvailed?.includes('In-Clinic Procedure')).length,
                );
                const dispCnt = getSvcValue(
                  'Medicine Dispensing',
                  censusReport.summary.visitsWithMedicineDispensing ?? 0,
                );
                const rxCnt = getSvcValue(
                  'Prescription',
                  censusReport.summary.prescriptionsIssued ?? 0,
                  true,
                );
                const medCertCnt = getSvcValue(
                  'Medical Certificate',
                  censusReport.summary.medicalCertificatesIssued ?? 0,
                  true,
                );
                const refCnt = getSvcValue(
                  'Referral',
                  censusReport.summary.referralsIssued ?? 0,
                  true,
                );
                const labCnt = getSvcValue(
                  'Laboratory Requisition',
                  censusReport.summary.labRequisitionsIssued ?? 0,
                  true,
                );

                const procItemCounts = new Map<string, number>();
                const inClinicDiagCounts = new Map<string, number>();
                const outsideDiagCounts = new Map<string, number>();

                if (
                  censusReport.itemizedProcedures ||
                  censusReport.itemizedInClinicDiagnostics ||
                  censusReport.itemizedOutsideDiagnostics
                ) {
                  for (const p of censusReport.itemizedProcedures ?? []) {
                    if (p.itemName) procItemCounts.set(p.itemName, p.count);
                  }
                  for (const d of censusReport.itemizedInClinicDiagnostics ?? []) {
                    if (d.itemName) inClinicDiagCounts.set(d.itemName, d.count);
                  }
                  for (const d of censusReport.itemizedOutsideDiagnostics ?? []) {
                    if (d.itemName) outsideDiagCounts.set(d.itemName, d.count);
                  }
                } else {
                  for (const visitItem of itemsList) {
                    const visitIsolated = resolveCensusIsolatedServiceRows(
                      visitItem,
                      dispensingLedger,
                    );
                    for (const sr of visitIsolated) {
                      if (sr.serviceName === 'In-Clinic Procedure') {
                        const pLabel = (
                          sr.serviceItemName ||
                          sr.serviceDetails?.split('•')[0] ||
                          ''
                        ).trim();
                        if (pLabel) {
                          procItemCounts.set(pLabel, (procItemCounts.get(pLabel) ?? 0) + 1);
                        }
                      } else if (sr.serviceName === 'In-Clinic Diagnostic') {
                        const dLabel = (
                          sr.serviceItemName ||
                          sr.serviceDetails?.split('•')[0] ||
                          ''
                        ).trim();
                        if (dLabel) {
                          inClinicDiagCounts.set(
                            dLabel,
                            (inClinicDiagCounts.get(dLabel) ?? 0) + 1,
                          );
                        }
                      } else if (sr.serviceName === 'Diagnostic Order (Outside)') {
                        const outLabel = (
                          sr.serviceItemName ||
                          sr.referenceNumber ||
                          'Diagnostic Requisition'
                        ).trim();
                        if (outLabel) {
                          outsideDiagCounts.set(
                            outLabel,
                            (outsideDiagCounts.get(outLabel) ?? 0) + 1,
                          );
                        }
                      }
                    }
                  }
                }

                const itemizedProcedures = Array.from(procItemCounts.entries());
                const itemizedInClinicDiags = Array.from(inClinicDiagCounts.entries());
                const itemizedOutsideDiags = Array.from(outsideDiagCounts.entries());

                return (
                  <View style={styles.demographicsCardContent}>
                    <View style={styles.badgeWrapRow}>
                      <Badge label={`Consultation: ${consultCnt}`} variant="outline" size="sm" />
                      <Badge label={`Vitals Check: ${vitalsCnt}`} variant="outline" size="sm" />
                      <Badge label={`Procedures: ${procCnt}`} variant="outline" size="sm" />
                      <Badge label={`Dispensing: ${dispCnt}`} variant="primary" size="sm" />
                      <Badge label={`Rx: ${rxCnt}`} variant="info" size="sm" />
                      <Badge label={`Med Certs: ${medCertCnt}`} variant="neutral" size="sm" />
                      <Badge label={`Referrals: ${refCnt}`} variant="neutral" size="sm" />
                      <Badge label={`Lab Reqs: ${labCnt}`} variant="purple" size="sm" />
                    </View>
                    {itemizedProcedures.length > 0 && (
                      <View style={styles.badgeWrapRow}>
                        <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                          Performed Procedures:
                        </ThemedText>
                        {itemizedProcedures.map(([pName, count]) => (
                          <Badge
                            key={`proc-item-${pName}`}
                            label={`${pName}: ${count}`}
                            variant="outline"
                            size="xs"
                          />
                        ))}
                      </View>
                    )}
                    {(itemizedInClinicDiags.length > 0 || itemizedOutsideDiags.length > 0) && (
                      <View style={styles.badgeWrapRow}>
                        <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                          Diagnostics:
                        </ThemedText>
                        {itemizedInClinicDiags.map(([dName, count]) => (
                          <Badge
                            key={`diag-in-${dName}`}
                            label={`In-Clinic • ${dName}: ${count}`}
                            variant="info"
                            size="xs"
                          />
                        ))}
                        {itemizedOutsideDiags.map(([dName, count]) => (
                          <Badge
                            key={`diag-out-${dName}`}
                            label={`Outside • ${dName}: ${count}`}
                            variant="purple"
                            size="xs"
                          />
                        ))}
                      </View>
                    )}
                  </View>
                );
              })()}
            </CardContent>
          </Card>

          {/* Interactive Search & Filter Controls */}
          <Card>
            <CardContent style={styles.censusFilterCardContent}>
              <View style={styles.censusSearchRow}>
                <View style={styles.flexFill}>
                  <SearchBar
                    placeholder="Search patient, code, ticket, doctor, nurse, diagnosis..."
                    value={censusSearchQuery}
                    onChangeText={setCensusSearchQuery}
                    accessibilityLabel="Search Census Register"
                  />
                </View>
              </View>

              <View style={styles.censusFilterPillsRow}>
                <View style={styles.censusFilterPillsGroup}>
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Acuity:
                  </ThemedText>
                  {(['ALL', 'Routine', 'Urgent', 'Emergency'] as const).map((acuity) => {
                    const active = censusAcuityFilter === acuity;
                    return (
                      <Chip
                        key={acuity}
                        active={active}
                        size="sm"
                        tone={
                          acuity === 'Emergency'
                            ? 'danger'
                            : acuity === 'Urgent'
                              ? 'warning'
                              : 'primary'
                        }
                        label={acuity === 'ALL' ? 'All' : acuity}
                        onPress={() => {
                          setCensusAcuityFilter(acuity);
                          setCensusPage(1);
                          fetchCensusPage({
                            page: 1,
                            pageSize: censusPageSize,
                            acuity,
                            visitType: censusVisitTypeFilter,
                            search: censusSearchQuery,
                          });
                        }}
                        accessibilityLabel={`Filter census acuity ${acuity}`}
                      />
                    );
                  })}
                </View>

                <View style={styles.censusFilterPillsGroup}>
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Visit:
                  </ThemedText>
                  {(['ALL', 'RoutineCheckup', 'AcuteIllnessConsultation', 'ChronicDiseaseFollowUp', 'PreventiveHealthAssessment', 'UrgentCareVisit'] as const).map((vt) => {
                    const active = censusVisitTypeFilter === vt;
                    const label =
                      vt === 'ALL'
                        ? 'All'
                        : vt === 'RoutineCheckup'
                        ? 'Routine Checkup'
                        : vt === 'AcuteIllnessConsultation'
                        ? 'Acute Illness'
                        : vt === 'ChronicDiseaseFollowUp'
                        ? 'Follow-Up'
                        : vt === 'PreventiveHealthAssessment'
                        ? 'Health Assessment'
                        : 'Urgent Care';
                    return (
                      <Chip
                        key={vt}
                        active={active}
                        size="sm"
                        label={label}
                        onPress={() => {
                          setCensusVisitTypeFilter(vt);
                          setCensusPage(1);
                          fetchCensusPage({
                            page: 1,
                            pageSize: censusPageSize,
                            acuity: censusAcuityFilter,
                            visitType: vt,
                            search: censusSearchQuery,
                          });
                        }}
                        accessibilityLabel={`Filter census visit type ${vt}`}
                      />
                    );
                  })}
                </View>
              </View>
            </CardContent>
          </Card>

          {/* Searchable Master-Detail Collapsible Patient Census Register Table */}
          {(() => {
            const visibleRowKeys = filteredItems.map(
              (item, idx) => item.id || `census-row-${item.queueNumber}-${idx}`,
            );
            const allCensusRowsExpanded =
              visibleRowKeys.length > 0 && visibleRowKeys.every((k) => !!expandedCensusRows[k]);

            return (
              <Card style={styles.censusTableCard}>
                <CardHeader
                  title="Census Register"
                  subtitle={
                    totalMatchingEncounters > 0
                      ? `Showing ${rangeStart}–${rangeEnd} of ${totalMatchingEncounters} encounters • Page ${effectivePage} of ${effectiveTotalPages} • ${reportsPreset === 'all' ? 'All Time' : formatDateRangeLabel(reportsStartDate || censusReport.startDate, reportsEndDate || censusReport.endDate)}`
                      : `Showing 0 of ${censusReport.summary.totalCensus ?? 0} encounters • ${reportsPreset === 'all' ? 'All Time' : formatDateRangeLabel(reportsStartDate || censusReport.startDate, reportsEndDate || censusReport.endDate)}`
                  }
                  rightAction={
                    filteredItems.length > 0 ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={allCensusRowsExpanded ? 'chevronUp' : 'chevronDown'}
                        title={allCensusRowsExpanded ? 'Collapse all' : 'Expand all'}
                        tooltip={
                          allCensusRowsExpanded
                            ? 'Collapse all Services Availed rows'
                            : 'Expand all Services Availed rows'
                        }
                        accessibilityLabel={
                          allCensusRowsExpanded
                            ? 'Collapse all census rows'
                            : 'Expand all census rows'
                        }
                        onPress={() =>
                          setAllCensusRowsExpanded(visibleRowKeys, !allCensusRowsExpanded)
                        }
                      />
                    ) : undefined
                  }
                />
                {filteredItems.length === 0 ? (
                  <EmptyState
                    icon="search"
                    title="No census encounters match"
                    description="Try clearing search or adjusting date and acuity filters."
                  />
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator
                    contentContainerStyle={styles.tableScrollContent}
                  >
                    <View style={styles.censusTableInner}>
                      {/* Main Table Column Headers */}
                      <View style={styles.censusTableHeaderRow}>
                        <View style={styles.colCensusToggle} />
                        <View style={styles.colCensusTicket}>
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            Ticket, Date &amp; Time
                          </ThemedText>
                        </View>
                        <View style={styles.colCensusVisitType}>
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            Visit Type
                          </ThemedText>
                        </View>
                        <View style={styles.colCensusPatient}>
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            Patient &amp; Demographics
                          </ThemedText>
                        </View>
                        <View style={styles.colCensusCustom}>
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            Classifications &amp; Custom Fields
                          </ThemedText>
                        </View>
                        <View style={styles.colCensusServicesSummary}>
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            Services Availed
                          </ThemedText>
                        </View>
                        <View style={styles.colCensusBilling}>
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            Billing &amp; Payment
                          </ThemedText>
                        </View>
                      </View>

                      {/* Collapsible Visit Rows + Zebra-Striped Nested Service Sub-Table */}
                      {filteredItems.map((item, idx) => {
                        const customPills = formatCustomFieldPills(item.customFields);
                        const classifications = item.classifications || (item.classification ? [item.classification] : []);
                        const rowKey = item.id || `census-row-${item.queueNumber}-${idx}`;
                        const isEven = idx % 2 === 0;
                        const isRowExpanded = !!expandedCensusRows[rowKey];
                        const visitTypeLabel = mapCensusVisitTypeLabel(item.visitType);
                        const isConsultationVisit =
                          isPhysicianConsultationVisitType(item.visitType) ||
                          Boolean(normalizeCensusDisplayField(item.doctorDiagnosis));
                        const isolatedServiceRows = resolveCensusIsolatedServiceRows(item, dispensingLedger);
                        const totalProcRows = isolatedServiceRows.filter(
                          (r) => r.serviceName === 'In-Clinic Procedure',
                        ).length;
                        const totalInClinicDiagRows = isolatedServiceRows.filter(
                          (r) => r.serviceName === 'In-Clinic Diagnostic',
                        ).length;
                        const totalOutsideDiagRows = isolatedServiceRows.filter(
                          (r) => r.serviceName === 'Diagnostic Order (Outside)',
                        ).length;
                        let procOrdinal = 0;
                        let inClinicDiagOrdinal = 0;
                        let outsideDiagOrdinal = 0;

                        const computedFeesSum = isolatedServiceRows.reduce(
                          (acc, r) => acc + (r.serviceFee ?? 0),
                          0,
                        );
                        const visitTotalBilled =
                          (item.netAmount ?? 0) > 0
                            ? (item.netAmount ?? 0)
                            : (item.grossAmount ?? 0) > 0
                              ? (item.grossAmount ?? 0)
                              : (item.totalServiceFees ?? computedFeesSum);
                        const visitBalanceDue = item.balanceDue ?? 0;

                        const uniqueServiceNames = Array.from(
                          new Set(isolatedServiceRows.map((sr) => sr.serviceName)),
                        );
                        const previewServices = uniqueServiceNames.slice(0, 2);
                        const extraServiceCount = Math.max(
                          0,
                          uniqueServiceNames.length - previewServices.length,
                        );

                        return (
                          <View
                            key={rowKey}
                            style={[
                              styles.censusVisitBlock,
                              !isEven && styles.censusTableRowAlt,
                              isRowExpanded && styles.censusVisitBlockExpanded,
                            ]}
                          >
                            {/* Compact Main Visit Row */}
                            <View style={styles.censusMainRow}>
                              <View style={styles.colCensusToggle}>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  icon={isRowExpanded ? 'chevronDown' : 'chevronRight'}
                                  iconOnly
                                  tooltip={
                                    isRowExpanded
                                      ? 'Collapse services breakdown'
                                      : 'Expand services breakdown'
                                  }
                                  accessibilityLabel={
                                    isRowExpanded
                                      ? `Collapse services for ${item.queueNumber}`
                                      : `Expand services for ${item.queueNumber}`
                                  }
                                  onPress={() => toggleCensusRow(rowKey)}
                                />
                              </View>

                              {/* 1. Ticket, Date & Time */}
                              <View style={styles.colCensusTicket}>
                                <View style={styles.rowBetween}>
                                  <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
                                    {item.queueNumber}
                                  </ThemedText>
                                  <Badge
                                    label={formatTurnaroundBadge(item.turnaroundMinutes)}
                                    variant="neutral"
                                    size="xs"
                                  />
                                </View>
                                <ThemedText variant="captionBold" color={theme.colors.text}>
                                  {formatClinicDate(item.checkInTime)}
                                </ThemedText>
                                <ThemedText variant="caption" color={theme.colors.textMuted}>
                                  In: {formatTimeOnly(item.checkInTime)}
                                  {item.completedTime ? ` • Out: ${formatTimeOnly(item.completedTime)}` : ''}
                                </ThemedText>
                              </View>

                              {/* 2. Visit Type */}
                              <View style={styles.colCensusVisitType}>
                                {visitTypeLabel ? (
                                  <View style={styles.badgeWrapRow}>
                                    <Badge
                                      label={visitTypeLabel}
                                      variant={isConsultationVisit ? 'primary' : 'outline'}
                                      size="xs"
                                    />
                                  </View>
                                ) : null}
                                <View style={styles.badgeWrapRow}>
                                  <Badge
                                    label={item.acuity || 'Routine'}
                                    variant={getAcuityVariant(item.acuity)}
                                    size="xs"
                                  />
                                </View>
                              </View>

                              {/* 3. Patient & Demographics */}
                              <View style={styles.colCensusPatient}>
                                <ThemedText variant="bodyBold" color={theme.colors.text}>
                                  {item.patientName}
                                </ThemedText>
                                <ThemedText variant="caption" color={theme.colors.textMuted}>
                                  {item.patientCode} • {item.age} yo • {item.sex}
                                  {item.civilStatus ? ` • ${item.civilStatus}` : ''}
                                </ThemedText>
                              </View>

                              {/* 4. Classifications & Custom Fields */}
                              <View style={styles.colCensusCustom}>
                                {(() => {
                                  const allCustomItems = [
                                    ...classifications.map((c, i) => ({
                                      key: `cls-${i}`,
                                      label: c,
                                      variant: 'outline' as const,
                                    })),
                                    ...customPills.map((p, i) => ({
                                      key: `cp-${i}`,
                                      label: p,
                                      variant: 'neutral' as const,
                                    })),
                                  ];
                                  const isExpanded = !!expandedCustomRows[rowKey];
                                  const visibleItems =
                                    isExpanded || allCustomItems.length <= 2
                                      ? allCustomItems
                                      : allCustomItems.slice(0, 2);
                                  const hiddenCount = allCustomItems.length - 2;

                                  return (
                                    <View style={styles.badgeWrapRow}>
                                      {allCustomItems.length === 0 ? (
                                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                                          None
                                        </ThemedText>
                                      ) : (
                                        <>
                                          {visibleItems.map((ci) => (
                                            <Badge
                                              key={ci.key}
                                              label={ci.label}
                                              variant={ci.variant}
                                              size="xs"
                                            />
                                          ))}
                                          {allCustomItems.length > 2 && (
                                            <Button
                                              variant="ghost"
                                              size="xs"
                                              title={isExpanded ? 'See less' : `+${hiddenCount} more`}
                                              onPress={() => toggleCustomRow(rowKey)}
                                              accessibilityLabel={
                                                isExpanded
                                                  ? 'Collapse custom fields'
                                                  : `Show ${hiddenCount} more custom fields`
                                              }
                                            />
                                          )}
                                        </>
                                      )}
                                    </View>
                                  );
                                })()}
                              </View>

                              {/* 5. Services Availed Collapsible Trigger & Compact Summary */}
                              <View style={styles.colCensusServicesSummary}>
                                <View style={styles.badgeWrapRow}>
                                  <Button
                                    variant={isRowExpanded ? 'primarySubtle' : 'secondary'}
                                    size="xs"
                                    title={`${isolatedServiceRows.length} ${isolatedServiceRows.length === 1 ? 'service' : 'services'}`}
                                    rightIcon={isRowExpanded ? 'chevronUp' : 'chevronDown'}
                                    onPress={() => toggleCensusRow(rowKey)}
                                    accessibilityLabel={
                                      isRowExpanded
                                        ? `Hide ${isolatedServiceRows.length} services for ${item.queueNumber}`
                                        : `Show ${isolatedServiceRows.length} services for ${item.queueNumber}`
                                    }
                                  />
                                </View>
                                {!isRowExpanded && previewServices.length > 0 ? (
                                  <View style={styles.badgeWrapRow}>
                                    {previewServices.map((svcName) => (
                                      <Badge
                                        key={`${rowKey}-preview-${svcName}`}
                                        label={svcName}
                                        variant={
                                          svcName === 'Doctor Consultation'
                                            ? 'primary'
                                            : svcName.includes('Dispensing') ||
                                                svcName === 'In-Clinic Diagnostic'
                                              ? 'info'
                                              : svcName === 'Diagnostic Order (Outside)'
                                                ? 'purple'
                                                : svcName === 'In-Clinic Procedure'
                                                  ? 'warning'
                                                  : 'outline'
                                        }
                                        size="xs"
                                      />
                                    ))}
                                    {extraServiceCount > 0 ? (
                                      <Badge
                                        label={`+${extraServiceCount} more`}
                                        variant="neutral"
                                        size="xs"
                                      />
                                    ) : null}
                                  </View>
                                ) : null}
                              </View>

                              {/* 6. Grouped Visit Overall Billing & Payment */}
                              <View style={styles.colCensusBilling}>
                                <View style={styles.badgeWrapRow}>
                                  <Badge
                                    label={item.billingStatus || 'Unbilled'}
                                    variant={item.billingStatus === 'Paid' ? 'success' : 'neutral'}
                                    size="xs"
                                  />
                                </View>
                                <View style={styles.rowBetween}>
                                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                                    Total:
                                  </ThemedText>
                                  <ThemedText variant="smallBold" color={theme.colors.text}>
                                    {peso(visitTotalBilled)}
                                  </ThemedText>
                                </View>
                                {(item.grossAmount ?? 0) > visitTotalBilled && visitTotalBilled > 0 ? (
                                  <View style={styles.rowBetween}>
                                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                                      Gross:
                                    </ThemedText>
                                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                                      {peso(item.grossAmount ?? 0)}
                                    </ThemedText>
                                  </View>
                                ) : null}
                                <View style={styles.rowBetween}>
                                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                                    Paid:
                                  </ThemedText>
                                  <ThemedText
                                    variant="captionBold"
                                    color={
                                      (item.amountPaid ?? 0) > 0
                                        ? theme.colors.successText
                                        : theme.colors.textMuted
                                    }
                                  >
                                    {peso(item.amountPaid)}
                                  </ThemedText>
                                </View>
                                {visitBalanceDue > 0 ? (
                                  <View style={styles.rowBetween}>
                                    <ThemedText variant="caption" color={theme.colors.warningText}>
                                      Bal:
                                    </ThemedText>
                                    <ThemedText variant="captionBold" color={theme.colors.warningText}>
                                      {peso(visitBalanceDue)}
                                    </ThemedText>
                                  </View>
                                ) : null}
                                {item.officialReceiptNumber ? (
                                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                                    {item.officialReceiptNumber}
                                  </ThemedText>
                                ) : null}
                              </View>
                            </View>

                            {/* Expanded Zebra-Striped Per-Service Breakdown Sub-Table */}
                            {isRowExpanded ? (
                              <View style={styles.censusSubTableWrap}>
                                <View style={styles.censusSubTableBox}>
                                  <View style={styles.censusSubTableHeader}>
                                    <View style={styles.colSubService}>
                                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                                        Service Availed
                                      </ThemedText>
                                    </View>
                                    <View style={styles.colSubStaff}>
                                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                                        Attending Staff
                                      </ThemedText>
                                    </View>
                                    <View style={styles.colSubNurse}>
                                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                                        Triage &amp; Vitals
                                      </ThemedText>
                                    </View>
                                    <View style={styles.colSubDoctor}>
                                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                                        Doctor Diagnosis &amp; Systems
                                      </ThemedText>
                                    </View>
                                    <View style={styles.colSubOutcome}>
                                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                                        Service Details &amp; Outcome
                                      </ThemedText>
                                    </View>
                                    <View style={styles.colSubFee}>
                                      <ThemedText
                                        variant="captionBold"
                                        color={theme.colors.textSecondary}
                                        style={styles.rightAlignedText}
                                      >
                                        Service Fee
                                      </ThemedText>
                                    </View>
                                  </View>

                                  {isolatedServiceRows.map((sub, sIdx) => {
                                    const isProcRow = sub.serviceName === 'In-Clinic Procedure';
                                    const isInClinicDiagRow = sub.serviceName === 'In-Clinic Diagnostic';
                                    const isOutsideDiagRow = sub.serviceName === 'Diagnostic Order (Outside)';
                                    if (isProcRow) procOrdinal += 1;
                                    if (isInClinicDiagRow) inClinicDiagOrdinal += 1;
                                    if (isOutsideDiagRow) outsideDiagOrdinal += 1;

                                    const subBadgeVariant: BadgeVariant =
                                      sub.serviceName === 'Doctor Consultation'
                                        ? 'primary'
                                        : sub.serviceName === 'Vitals & Triage'
                                          ? 'outline'
                                          : isProcRow
                                            ? 'warning'
                                            : isInClinicDiagRow
                                              ? 'info'
                                              : isOutsideDiagRow
                                                ? 'purple'
                                                : sub.serviceName.includes('Dispensing')
                                                  ? 'info'
                                                  : 'outline';

                                    const ordinalLabel = isProcRow
                                      ? `${procOrdinal} of ${totalProcRows}`
                                      : isInClinicDiagRow
                                        ? `${inClinicDiagOrdinal} of ${totalInClinicDiagRows}`
                                        : isOutsideDiagRow
                                          ? `${outsideDiagOrdinal} of ${totalOutsideDiagRows}`
                                          : '';

                                    const rowFee = sub.serviceFee ?? 0;

                                    return (
                                      <View
                                        key={`${rowKey}-svc-${sub.subRowIndex}-${sIdx}`}
                                        style={[
                                          styles.serviceSubRow,
                                          sIdx % 2 === 1 && styles.serviceSubRowAlt,
                                          sIdx > 0 && styles.serviceSubRowDivider,
                                        ]}
                                      >
                                        {/* Service Availed + Specific Procedure / Test Item */}
                                        <View style={styles.colSubService}>
                                          <View style={styles.badgeWrapRow}>
                                            <Badge
                                              label={sub.serviceName}
                                              variant={subBadgeVariant}
                                              size="xs"
                                            />
                                            {ordinalLabel ? (
                                              <Badge
                                                label={ordinalLabel}
                                                variant="neutral"
                                                size="xs"
                                              />
                                            ) : null}
                                          </View>
                                          {sub.serviceItemName &&
                                          sub.serviceItemName.toLowerCase() !==
                                            sub.serviceName.toLowerCase() ? (
                                            <ThemedText variant="captionBold" color={theme.colors.text}>
                                              {sub.serviceItemName}
                                            </ThemedText>
                                          ) : null}
                                          {sub.referenceNumber ? (
                                            <ThemedText variant="caption" color={theme.colors.textSecondary}>
                                              {sub.referenceNumber}
                                            </ThemedText>
                                          ) : null}
                                          {sub.serviceTime ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              {formatTimeOnly(sub.serviceTime)}
                                            </ThemedText>
                                          ) : null}
                                        </View>

                                        {/* Attending Staff */}
                                        <View style={styles.colSubStaff}>
                                          {sub.attendingDoctor ? (
                                            <ThemedText variant="captionBold" color={theme.colors.text}>
                                              MD: {sub.attendingDoctor}
                                            </ThemedText>
                                          ) : null}
                                          {sub.attendingNurse ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              RN: {sub.attendingNurse}
                                            </ThemedText>
                                          ) : null}
                                          {!sub.attendingDoctor && !sub.attendingNurse ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              —
                                            </ThemedText>
                                          ) : null}
                                        </View>

                                        {/* Triage & Vitals */}
                                        <View style={styles.colSubNurse}>
                                          {sub.chiefComplaint ? (
                                            <ThemedText variant="caption" color={theme.colors.text}>
                                              CC: {sub.chiefComplaint}
                                            </ThemedText>
                                          ) : null}
                                          {sub.nurseAssessment &&
                                          sub.nurseAssessment !== sub.chiefComplaint ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              Impression: {sub.nurseAssessment}
                                            </ThemedText>
                                          ) : null}
                                          {sub.vitalsSnapshot ? (
                                            <ThemedText variant="caption" color={theme.colors.primaryDark}>
                                              Vitals: {sub.vitalsSnapshot}
                                            </ThemedText>
                                          ) : null}
                                          {!sub.chiefComplaint && !sub.nurseAssessment && !sub.vitalsSnapshot ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              —
                                            </ThemedText>
                                          ) : null}
                                        </View>

                                        {/* Doctor Diagnosis & Systems */}
                                        <View style={styles.colSubDoctor}>
                                          {sub.doctorDiagnosis ? (
                                            <ThemedText variant="captionBold" color={theme.colors.text}>
                                              {sub.doctorDiagnosis}
                                            </ThemedText>
                                          ) : null}
                                          {sub.rosCategory ? (
                                            <View style={styles.badgeWrapRow}>
                                              <Badge
                                                label={`ROS: ${getRosShortLabel(sub.rosCategory)}`}
                                                variant={
                                                  sub.rosCategory === 'EssentiallyNormal' ||
                                                  sub.rosCategory === 'Essentially Normal'
                                                    ? 'success'
                                                    : 'info'
                                                }
                                                size="xs"
                                              />
                                            </View>
                                          ) : null}
                                          {sub.clinicalAssessment ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              {sub.clinicalAssessment}
                                            </ThemedText>
                                          ) : null}
                                          {sub.systemsReviewed ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              Systems: {sub.systemsReviewed}
                                            </ThemedText>
                                          ) : null}
                                          {!sub.doctorDiagnosis &&
                                          !sub.rosCategory &&
                                          !sub.clinicalAssessment &&
                                          !sub.systemsReviewed ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              —
                                            </ThemedText>
                                          ) : null}
                                        </View>

                                        {/* Service Details & Outcome */}
                                        <View style={styles.colSubOutcome}>
                                          {sub.serviceDetails ? (
                                            <ThemedText variant="caption" color={theme.colors.text}>
                                              {sub.serviceDetails}
                                            </ThemedText>
                                          ) : null}
                                          {sub.disposition ? (
                                            <View style={styles.badgeWrapRow}>
                                              <Badge
                                                label={sub.disposition}
                                                variant={
                                                  sub.disposition.includes('Transfer') ||
                                                  sub.disposition.includes('Diversion')
                                                    ? 'emergency'
                                                    : 'outline'
                                                }
                                                size="xs"
                                              />
                                            </View>
                                          ) : null}
                                          {!sub.serviceDetails && !sub.disposition ? (
                                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                                              —
                                            </ThemedText>
                                          ) : null}
                                        </View>

                                        {/* Per-Service Fee / Cost */}
                                        <View style={styles.colSubFee}>
                                          <ThemedText
                                            variant={rowFee > 0 ? 'captionBold' : 'caption'}
                                            color={rowFee > 0 ? theme.colors.text : theme.colors.textMuted}
                                            style={styles.rightAlignedText}
                                          >
                                            {peso(rowFee)}
                                          </ThemedText>
                                        </View>
                                      </View>
                                    );
                                  })}
                                </View>
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  </ScrollView>
                )}

            {/* Server-Side Pagination Bar */}
            <View style={styles.censusPaginationFooter} testID="census-server-pagination">
              <View style={styles.censusPaginationInfoRow}>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  {totalMatchingEncounters > 0
                    ? `Rows ${rangeStart}–${rangeEnd} of ${totalMatchingEncounters}`
                    : '0 matching encounters'}
                </ThemedText>
                <View style={styles.censusFilterPillsGroup}>
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Per page:
                  </ThemedText>
                  {([10, 20, 50] as const).map((sz) => {
                    const activeSize = censusPageSize === sz;
                    return (
                      <Chip
                        key={`census-ps-${sz}`}
                        active={activeSize}
                        size="xs"
                        label={String(sz)}
                        onPress={() => {
                          setCensusPageSize(sz);
                          setCensusPage(1);
                          fetchCensusPage({
                            page: 1,
                            pageSize: sz,
                            acuity: censusAcuityFilter,
                            visitType: censusVisitTypeFilter,
                            search: censusSearchQuery,
                          });
                        }}
                        accessibilityLabel={`Set census rows per page to ${sz}`}
                      />
                    );
                  })}
                </View>
              </View>

              <View style={styles.censusPaginationControls}>
                <Button
                  title="First"
                  variant="outline"
                  size="xs"
                  disabled={!hasPrevPage || censusPageLoading}
                  onPress={() =>
                    fetchCensusPage({
                      page: 1,
                      pageSize: censusPageSize,
                      acuity: censusAcuityFilter,
                      visitType: censusVisitTypeFilter,
                      search: censusSearchQuery,
                    })
                  }
                  accessibilityLabel="First census page"
                />
                <Button
                  title="Previous"
                  variant="outline"
                  size="xs"
                  disabled={!hasPrevPage || censusPageLoading}
                  onPress={() =>
                    fetchCensusPage({
                      page: Math.max(1, effectivePage - 1),
                      pageSize: censusPageSize,
                      acuity: censusAcuityFilter,
                      visitType: censusVisitTypeFilter,
                      search: censusSearchQuery,
                    })
                  }
                  accessibilityLabel="Previous census page"
                />
                <Badge
                  label={
                    censusPageLoading
                      ? 'Loading...'
                      : `Page ${effectivePage} of ${effectiveTotalPages}`
                  }
                  variant="neutral"
                  size="sm"
                />
                <Button
                  title="Next"
                  variant="outline"
                  size="xs"
                  disabled={!hasNextPage || censusPageLoading}
                  onPress={() =>
                    fetchCensusPage({
                      page: Math.min(effectiveTotalPages, effectivePage + 1),
                      pageSize: censusPageSize,
                      acuity: censusAcuityFilter,
                      visitType: censusVisitTypeFilter,
                      search: censusSearchQuery,
                    })
                  }
                  accessibilityLabel="Next census page"
                />
                <Button
                  title="Last"
                  variant="outline"
                  size="xs"
                  disabled={!hasNextPage || censusPageLoading}
                  onPress={() =>
                    fetchCensusPage({
                      page: effectiveTotalPages,
                      pageSize: censusPageSize,
                      acuity: censusAcuityFilter,
                      visitType: censusVisitTypeFilter,
                      search: censusSearchQuery,
                    })
                  }
                  accessibilityLabel="Last census page"
                />
              </View>
            </View>
          </Card>
            );
          })()}
        </View>
      );
    }

    if (reportType === 'DISPENSING_LEDGER' && censusReport) {
      const dispensingLedger = censusReport.dispensingLedger || [];
      const pendingReviewCount = dispensingLedger.filter((entry) => {
        const meta = resolveCensusLedgerEntryMeta(entry);
        return !meta.isReviewedByDoctor;
      }).length;
      const totalUnits =
        censusReport.summary.totalDispensedUnits ??
        dispensingLedger.reduce((sum, e) => sum + (e.quantityDispensed ?? 0), 0);
      const visitsWithDispensing = censusReport.summary.visitsWithMedicineDispensing ?? 0;

      const ledgerQuery = dispensingSearchQuery.trim().toLowerCase();
      const filteredDispensingLedger = dispensingLedger.filter((entry) => {
        const meta = resolveCensusLedgerEntryMeta(entry);
        if (
          dispensingSourceFilter !== 'ALL' &&
          meta.sourceBadgeLabel !== dispensingSourceFilter
        ) {
          return false;
        }
        if (!ledgerQuery) return true;
        const blob = [
          entry.queueNumber ?? '',
          entry.patientName,
          entry.itemName,
          entry.dosageOrSpec ?? '',
          entry.dispensedByStaffName,
          entry.rosCategoryLabel || getRosShortLabel(entry.rosCategory),
          entry.directionsOrInstructions ?? '',
          meta.sourceBadgeLabel,
          meta.categoryBadgeLabel,
        ]
          .join(' ')
          .toLowerCase();
        return blob.includes(ledgerQuery);
      });

      return (
        <View key="report-dispensing-ledger" style={styles.listGap}>
          <View style={statRowStyle}>
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Ledger Entries"
              value={dispensingLedger.length}
              subtext={
                reportsPreset === 'all'
                  ? 'All Time'
                  : formatDateRangeLabel(
                      reportsStartDate || censusReport.startDate,
                      reportsEndDate || censusReport.endDate,
                    )
              }
              icon="pill"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Total Units Dispensed"
              value={totalUnits}
              subtext="Medicines & medical supplies"
              icon="activity"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Visits with Dispensing"
              value={visitsWithDispensing}
              subtext="Doctor starter stock & nurse OTC"
              icon="patients"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Pending MD Review"
              value={pendingReviewCount}
              subtext="Async physician oversight"
              icon="stethoscope"
            />
          </View>

          <Card>
            <CardContent style={styles.censusFilterCardContent}>
              <View style={styles.censusSearchRow}>
                <View style={styles.flexFill}>
                  <SearchBar
                    placeholder="Search patient, ticket, medicine or supply, staff, ROS..."
                    value={dispensingSearchQuery}
                    onChangeText={setDispensingSearchQuery}
                    accessibilityLabel="Search Dispensing Ledger"
                  />
                </View>
              </View>
              <View style={styles.censusFilterPillsRow}>
                <View style={styles.censusFilterPillsGroup}>
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Source Workflow:
                  </ThemedText>
                  {(
                    [
                      'ALL',
                      'Doctor Consultation',
                      'Nurse Vitals Check',
                    ] as const
                  ).map((src) => {
                    const active = dispensingSourceFilter === src;
                    return (
                      <Chip
                        key={src}
                        active={active}
                        size="sm"
                        label={src === 'ALL' ? 'All' : src}
                        onPress={() => setDispensingSourceFilter(src)}
                        accessibilityLabel={`Filter dispensing source ${src}`}
                      />
                    );
                  })}
                </View>
              </View>
            </CardContent>
          </Card>

          {/* Unified Clinic Medicine & Medical Supply Dispensing Ledger */}
          <Card style={styles.censusTableCard}>
            <CardHeader
              title="Clinic Medicine & Supply Dispensing Ledger"
              subtitle={`Showing ${filteredDispensingLedger.length} of ${dispensingLedger.length} entries • Unified non-pharmacy ledger across Doctor Consultations & Nurse Vitals Checks`}
            />
            {filteredDispensingLedger.length === 0 ? (
              <EmptyState
                icon="pill"
                title="No clinic stock medicines or supplies dispensed in this period"
                description="Starter medicines handed out during signed doctor consultations and routine OTC items logged during nurse vitals checks appear here."
              />
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator
                contentContainerStyle={styles.tableScrollContent}
              >
                <View style={styles.dispensingLedgerInner}>
                  <View style={styles.censusTableHeaderRow}>
                    <View style={styles.colDispTicket}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Date, Time &amp; Ticket
                      </ThemedText>
                    </View>
                    <View style={styles.colDispSource}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Source Workflow
                      </ThemedText>
                    </View>
                    <View style={styles.colDispPatient}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Patient &amp; ROS Category
                      </ThemedText>
                    </View>
                    <View style={styles.colDispItem}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Dispensed Item &amp; Quantity
                      </ThemedText>
                    </View>
                    <View style={styles.colDispStaff}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Dispensed By
                      </ThemedText>
                    </View>
                    <View style={styles.colDispReview}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Instructions &amp; Physician Review
                      </ThemedText>
                    </View>
                  </View>

                  {filteredDispensingLedger.map((entry, idx) => {
                    const isEven = idx % 2 === 0;
                    const ledgerMeta = resolveCensusLedgerEntryMeta(entry);
                    return (
                      <View
                        key={entry.id || `ledger-${idx}`}
                        style={[styles.censusTableRow, styles.dispensingLedgerRow, !isEven && styles.censusTableRowAlt]}
                      >
                        <View style={styles.colDispTicket}>
                          <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
                            {entry.queueNumber || '—'}
                          </ThemedText>
                          <ThemedText variant="caption" color={theme.colors.text}>
                            {formatClinicDate(entry.dispensedAt)} • {formatTimeOnly(entry.dispensedAt)}
                          </ThemedText>
                        </View>

                        <View style={styles.colDispSource}>
                          <Badge
                            label={ledgerMeta.sourceBadgeLabel}
                            variant={ledgerMeta.isDoctorSource ? 'primary' : 'info'}
                            size="xs"
                          />
                        </View>

                        <View style={styles.colDispPatient}>
                          <ThemedText variant="bodyBold" color={theme.colors.text}>
                            {entry.patientName}
                          </ThemedText>
                          <Badge
                            label={`ROS: ${entry.rosCategoryLabel || getRosShortLabel(entry.rosCategory)}`}
                            variant="neutral"
                            size="xs"
                          />
                        </View>

                        <View style={styles.colDispItem}>
                          <View style={styles.badgeWrapRow}>
                            <ThemedText variant="smallBold" color={theme.colors.text}>
                              {entry.itemName}
                              {entry.dosageOrSpec ? ` ${entry.dosageOrSpec}` : ''}
                            </ThemedText>
                            <Badge
                              label={ledgerMeta.categoryBadgeLabel}
                              variant={ledgerMeta.isMedicalSupply ? 'info' : 'routine'}
                              size="xs"
                            />
                          </View>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            {entry.quantityDispensed} {entry.formOrUnit || 'pcs'}
                          </ThemedText>
                        </View>

                        <View style={styles.colDispStaff}>
                          <ThemedText variant="captionBold" color={theme.colors.text}>
                            {entry.dispensedByStaffName}
                          </ThemedText>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {entry.dispensedByRole}
                          </ThemedText>
                        </View>

                        <View style={styles.colDispReview}>
                          {entry.directionsOrInstructions ? (
                            <ThemedText variant="caption" color={theme.colors.text}>
                              {entry.directionsOrInstructions}
                            </ThemedText>
                          ) : null}
                          <Badge
                            label={ledgerMeta.reviewBadgeLabel}
                            variant={ledgerMeta.reviewBadgeVariant}
                            size="xs"
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            )}
          </Card>
        </View>
      );
    }

    if (reportType === 'MORBIDITY' && morbidityReport) {
      const topDisease = morbidityReport.diseases[0];
      const morbiditySummaryRows = [
        { label: 'Encounters reviewed', value: morbidityReport.totalEncountersReviewed },
        { label: 'Diagnoses recorded', value: morbidityReport.totalDiagnosesRecorded },
      ];

      return (
        <View key="report-morbidity" style={styles.listGap}>
          <View style={statRowStyle}>
            <StatCard
              compact={isCompactPhone}
              style={statItemThreeStyle}
              label="Encounters reviewed"
              value={morbidityReport.totalEncountersReviewed}
              subtext={formatDateRangeLabel(morbidityReport.startDate, morbidityReport.endDate)}
              icon="stethoscope"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemThreeStyle}
              label="Diagnoses recorded"
              value={morbidityReport.totalDiagnosesRecorded}
              subtext={`${morbidityReport.diseases.length} distinct ICD-10 codes`}
              icon="clipboard"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemThreeStyle}
              label="Top condition"
              value={topDisease ? topDisease.icd10Code : '—'}
              subtext={topDisease ? `${topDisease.description} (${topDisease.totalCases})` : 'No diagnoses yet'}
              icon="activity"
            />
          </View>

          <Card>
            <CardHeader
              title={reportTitle.MORBIDITY}
              subtitle={formatDateRangeLabel(morbidityReport.startDate, morbidityReport.endDate)}
            />
            <CardContent style={styles.listGap}>
              <View style={styles.zebraListBox}>
                {morbiditySummaryRows.map((row, idx) => (
                  <DataRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    striped={idx % 2 === 1}
                    isLast={idx === morbiditySummaryRows.length - 1}
                  />
                ))}
              </View>

              <View>
                <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.reportSectionLabel}>
                  ICD-10 Disease Breakdown
                </ThemedText>
                {morbidityReport.diseases.length === 0 ? (
                  <ThemedText variant="body" color={theme.colors.textMuted}>
                    No diagnoses recorded in this period.
                  </ThemedText>
                ) : (
                  <View style={styles.zebraListBox}>
                    {morbidityReport.diseases.map((disease, idx) => (
                      <View
                        key={disease.icd10Code}
                        style={[
                          styles.reportZebraRow,
                          idx % 2 === 1 && styles.reportZebraRowAlt,
                          idx === morbidityReport.diseases.length - 1 && styles.reportZebraRowLast,
                        ]}
                      >
                        <View style={styles.flexFill}>
                          <ThemedText variant="body">
                            {disease.rank}. {disease.description}
                          </ThemedText>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {disease.icd10Code} • children {disease.pediatricCases} • adults {disease.adultCases} • seniors{' '}
                            {disease.seniorCases}
                          </ThemedText>
                        </View>
                        <ThemedText variant="smallBold" style={styles.reportZebraValue}>
                          {disease.totalCases} • {disease.percentageOfTotal.toFixed(1)}%
                        </ThemedText>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </CardContent>
          </Card>
        </View>
      );
    }

    if (reportType === 'TAX_DISCOUNT' && taxReport) {
      const taxSummaryRows: Array<{ label: string; value: string | number; emphasize?: boolean }> = [
        { label: 'Invoices audited', value: taxReport.totalInvoicesAudited },
        { label: 'Gross sales', value: peso(taxReport.totalGrossSales) },
        { label: 'Senior discounts', value: peso(taxReport.totalSeniorDiscounts) },
        { label: 'PWD discounts', value: peso(taxReport.totalPwdDiscounts) },
        { label: 'VAT exempted', value: peso(taxReport.totalVatExempted) },
        { label: 'Net collections', value: peso(taxReport.totalNetCollections), emphasize: true },
      ];

      return (
        <View key="report-tax-discount" style={styles.listGap}>
          <View style={statRowStyle}>
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Invoices audited"
              value={taxReport.totalInvoicesAudited}
              subtext={formatDateRangeLabel(taxReport.startDate, taxReport.endDate)}
              icon="receipt"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Senior discounts"
              value={peso(taxReport.totalSeniorDiscounts)}
              subtext="20% senior relief"
              icon="tag"
              valueColor={theme.colors.warningText}
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="PWD discounts"
              value={peso(taxReport.totalPwdDiscounts)}
              subtext="20% PWD relief"
              icon="tag"
              valueColor={theme.colors.warningText}
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Net collections"
              value={peso(taxReport.totalNetCollections)}
              subtext={`VAT exempted ${peso(taxReport.totalVatExempted)}`}
              icon="cash"
              valueColor={theme.colors.success}
            />
          </View>

          <Card>
            <CardHeader
              title={reportTitle.TAX_DISCOUNT}
              subtitle={formatDateRangeLabel(taxReport.startDate, taxReport.endDate)}
            />
            <CardContent style={styles.listGap}>
              <View style={styles.zebraListBox}>
                {taxSummaryRows.map((row, idx) => (
                  <DataRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    emphasize={row.emphasize}
                    striped={idx % 2 === 1}
                    isLast={idx === taxSummaryRows.length - 1}
                  />
                ))}
              </View>

              <View>
                <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.reportSectionLabel}>
                  Discounted Invoices
                </ThemedText>
                {taxReport.items.length === 0 ? (
                  <ThemedText variant="body" color={theme.colors.textMuted}>
                    No discounted invoices in this period.
                  </ThemedText>
                ) : (
                  <View style={styles.zebraListBox}>
                    {taxReport.items.map((row, idx) => (
                      <View
                        key={row.invoiceNumber}
                        style={[
                          styles.reportZebraRow,
                          idx % 2 === 1 && styles.reportZebraRowAlt,
                          idx === taxReport.items.length - 1 && styles.reportZebraRowLast,
                        ]}
                      >
                        <View style={styles.flexFill}>
                          <ThemedText variant="body">{row.patientName}</ThemedText>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {row.invoiceNumber} • {row.discountType}
                            {row.identificationCardNumber ? ` • ID ${row.identificationCardNumber}` : ''}
                          </ThemedText>
                        </View>
                        <ThemedText variant="smallBold" style={styles.reportZebraValue}>
                          {peso(row.discountAmount)}
                        </ThemedText>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </CardContent>
          </Card>
        </View>
      );
    }

    if (reportType === 'DOCTOR_SHARES' && doctorSharesReport) {
      const shareSummaryRows: Array<{ label: string; value: string | number; emphasize?: boolean }> = [
        { label: 'Clinic encounters', value: doctorSharesReport.totalClinicEncounters },
        { label: 'Gross revenue', value: peso(doctorSharesReport.totalClinicGrossRevenue) },
        { label: 'Physician shares', value: peso(doctorSharesReport.totalPhysicianShares) },
        { label: 'Facility share', value: peso(doctorSharesReport.totalFacilityShares), emphasize: true },
      ];

      return (
        <View key="report-doctor-shares" style={styles.listGap}>
          <View style={statRowStyle}>
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Clinic encounters"
              value={doctorSharesReport.totalClinicEncounters}
              subtext={`${doctorSharesReport.doctorShares.length} providers`}
              icon="stethoscope"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Gross revenue"
              value={peso(doctorSharesReport.totalClinicGrossRevenue)}
              subtext={formatDateRangeLabel(doctorSharesReport.startDate, doctorSharesReport.endDate)}
              icon="billing"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Physician shares"
              value={peso(doctorSharesReport.totalPhysicianShares)}
              subtext="Estimated PF payout"
              icon="cash"
            />
            <StatCard
              compact={isCompactPhone}
              style={statItemFourStyle}
              label="Facility share"
              value={peso(doctorSharesReport.totalFacilityShares)}
              subtext="Net clinic share"
              icon="clinic"
              valueColor={theme.colors.success}
            />
          </View>

          <Card>
            <CardHeader
              title={reportTitle.DOCTOR_SHARES}
              subtitle={formatDateRangeLabel(doctorSharesReport.startDate, doctorSharesReport.endDate)}
            />
            <CardContent style={styles.listGap}>
              <View style={styles.zebraListBox}>
                {shareSummaryRows.map((row, idx) => (
                  <DataRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    emphasize={row.emphasize}
                    striped={idx % 2 === 1}
                    isLast={idx === shareSummaryRows.length - 1}
                  />
                ))}
              </View>

              <View>
                <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.reportSectionLabel}>
                  Provider Breakdown
                </ThemedText>
                {doctorSharesReport.doctorShares.length === 0 ? (
                  <ThemedText variant="body" color={theme.colors.textMuted}>
                    No doctor activity in this period.
                  </ThemedText>
                ) : (
                  <View style={styles.zebraListBox}>
                    {doctorSharesReport.doctorShares.map((doctor, idx) => (
                      <View
                        key={doctor.doctorId}
                        style={[
                          styles.reportZebraRow,
                          idx % 2 === 1 && styles.reportZebraRowAlt,
                          idx === doctorSharesReport.doctorShares.length - 1 && styles.reportZebraRowLast,
                        ]}
                      >
                        <View style={styles.flexFill}>
                          <ThemedText variant="body">{doctor.doctorName}</ThemedText>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {doctor.totalEncounters} {doctor.totalEncounters === 1 ? 'visit' : 'visits'} • gross {peso(doctor.totalGrossGenerated)}
                          </ThemedText>
                        </View>
                        <ThemedText variant="smallBold" style={styles.reportZebraValue}>
                          {peso(doctor.estimatedPhysicianShare)}
                        </ThemedText>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </CardContent>
          </Card>
        </View>
      );
    }

    return null;
  };

  const renderReports = () => (
    <View style={styles.section}>
      {/* Row 1: Full-width scrollable Report Type switcher (never crushed on tablet/mobile) */}
      <View style={styles.reportsHeaderRow}>
        <View style={styles.segmentedWrapFull}>
          <Tabs<ReportType>
            variant="segmented"
            size="sm"
            accessibilityLabel="Report type"
            value={reportType}
            onChange={setReportType}
            options={[
              { value: 'DAILY_EOD', label: 'End of day' },
              { value: 'CENSUS', label: 'Clinic census' },
              { value: 'DISPENSING_LEDGER', label: 'Dispensing ledger' },
              { value: 'MORBIDITY', label: 'Morbidity' },
              { value: 'TAX_DISCOUNT', label: 'Discount audit' },
              { value: 'DOCTOR_SHARES', label: 'Doctor shares' },
            ]}
          />
        </View>
      </View>

      {/* Row 2: Unified Date Filter + Export Actions toolbar */}
      <View style={styles.analyticsHeaderRow}>
        <View style={styles.datePickerToolbar}>
          {reportType === 'DAILY_EOD' ? (
            <>
              <View style={styles.dateTriggerGroup}>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="calendar"
                  title={eodDate || getManilaTodayStr()}
                  tooltip="Select EOD report date"
                  accessibilityLabel="Select EOD report date"
                  onPress={() => setIsEodDatePickerModalOpen(true)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  icon="refresh"
                  iconOnly
                  tooltip="Refresh report"
                  accessibilityLabel="Refresh report"
                  onPress={() => loadReports('DAILY_EOD', undefined, undefined, eodDate)}
                />
              </View>

              {!isCompactDateToolbar ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.presetChipsScroll}
                  contentContainerStyle={styles.presetChipsRow}
                >
                  {([
                    { key: 'today', label: 'Today', date: getManilaTodayStr() },
                    {
                      key: 'yesterday',
                      label: 'Yesterday',
                      date: (() => {
                        const now = new Date();
                        const y = new Date(now.getTime() - 24 * 60 * 60 * 1000);
                        const pad = (n: number) => String(n).padStart(2, '0');
                        return `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;
                      })(),
                    },
                  ] as const).map((p) => {
                    const isActive = (eodDate || getManilaTodayStr()) === p.date;
                    return (
                      <Chip
                        key={p.key}
                        active={isActive}
                        size="sm"
                        label={p.label}
                        onPress={() => {
                          setEodDate(p.date);
                          loadReports('DAILY_EOD', undefined, undefined, p.date);
                        }}
                        accessibilityLabel={`Select ${p.label} for EOD`}
                      />
                    );
                  })}
                </ScrollView>
              ) : null}
            </>
          ) : (
            <>
              <View style={styles.dateTriggerGroup}>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="calendar"
                  title={formatDateRangeLabel(reportsStartDate, reportsEndDate)}
                  tooltip="Select report date range"
                  accessibilityLabel="Select report date range"
                  onPress={() => setIsReportsDateRangeModalOpen(true)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  icon="refresh"
                  iconOnly
                  tooltip="Refresh report"
                  accessibilityLabel="Refresh report"
                  onPress={() => loadReports(reportType, reportsStartDate, reportsEndDate)}
                />
              </View>

              {!isCompactDateToolbar ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.presetChipsScroll}
                  contentContainerStyle={styles.presetChipsRow}
                >
                  {(['today', 'yesterday', '7d', 'this_month', 'all'] as const).map((preset) => {
                    const labelMap: Record<string, string> = {
                      today: 'Today',
                      yesterday: 'Yesterday',
                      '7d': 'Last 7 Days',
                      this_month: 'This Month',
                      all: 'All Time',
                    };
                    const range = computeDatePresetRange(preset);
                    const isActive =
                      reportsPreset === preset ||
                      (reportsPreset === 'custom' &&
                        reportsStartDate === range.start &&
                        reportsEndDate === range.end);
                    return (
                      <Chip
                        key={preset}
                        active={isActive}
                        size="sm"
                        label={labelMap[preset]}
                        onPress={() => {
                          setReportsPreset(preset);
                          const range = computeDatePresetRange(preset);
                          setReportsStartDate(range.start);
                          setReportsEndDate(range.end);
                          loadReports(reportType, range.start, range.end);
                        }}
                        accessibilityLabel={`Select ${labelMap[preset]}`}
                      />
                    );
                  })}
                </ScrollView>
              ) : null}
            </>
          )}
        </View>

        <View style={styles.reportActionsRow}>
          {reportType === 'CENSUS' || reportType === 'DISPENSING_LEDGER' ? (
            <ActionMenu
              align="right"
              disabled={!currentReportReady}
              triggerAriaLabel="Export report options"
              items={[
                {
                  id: 'report-export-pdf',
                  label: isActionBusy('reports-header-pdf') ? 'Exporting PDF...' : 'Export PDF',
                  hint: 'Open print-ready PDF report',
                  icon: 'file',
                  disabled: !currentReportReady || isActionBusy('reports-header-pdf'),
                  onPress: () => handleExportReportPdf('reports-header-pdf'),
                },
                {
                  id: 'report-download-excel',
                  label: isActionBusy('reports-header-excel') ? 'Exporting Excel...' : 'Export Excel (.xlsx)',
                  hint: 'Download structured spreadsheet workbook',
                  icon: 'download',
                  dividerBefore: true,
                  disabled: !currentReportReady || isActionBusy('reports-header-excel'),
                  onPress: () => handleExportCensusExcel('reports-header-excel'),
                },
              ]}
              customTrigger={({ open, isOpen }) => {
                const isBusyExport =
                  isActionBusy('reports-header-pdf') ||
                  isActionBusy('reports-header-excel');
                return (
                  <Button
                    title={isBusyExport ? 'Exporting...' : 'Export'}
                    variant="secondary"
                    size="sm"
                    icon="download"
                    rightIcon={isOpen ? 'chevronUp' : 'chevronDown'}
                    loading={isBusyExport}
                    disabled={!currentReportReady}
                    accessibilityLabel="Export report"
                    onPress={open}
                  />
                );
              }}
            />
          ) : (
            <Button
              title={isActionBusy('reports-header-pdf') ? 'Exporting...' : 'Export PDF'}
              variant="secondary"
              size="sm"
              icon="download"
              loading={isActionBusy('reports-header-pdf')}
              disabled={!currentReportReady || isActionBusy('reports-header-pdf')}
              tooltip="Open print-ready PDF report"
              accessibilityLabel="Export report PDF"
              onPress={() => handleExportReportPdf('reports-header-pdf')}
            />
          )}
        </View>
      </View>

      <DatePickerModal
        visible={isEodDatePickerModalOpen}
        onClose={() => setIsEodDatePickerModalOpen(false)}
        value={eodDate || getManilaTodayStr()}
        boundaryMode="pastOrToday"
        label="Select EOD Report Date"
        onSelect={(date) => {
          setEodDate(date);
          setIsEodDatePickerModalOpen(false);
          loadReports('DAILY_EOD', undefined, undefined, date);
        }}
      />

      <DateRangePickerModal
        visible={isReportsDateRangeModalOpen}
        onClose={() => setIsReportsDateRangeModalOpen(false)}
        startDate={reportsStartDate}
        endDate={reportsEndDate}
        boundaryMode="pastOrToday"
        onApply={(start, end) => {
          if (!start && !end) {
            setReportsPreset('all');
          } else {
            const matchPreset = (['today', 'yesterday', '7d', 'this_month'] as const).find((p) => {
              const r = computeDatePresetRange(p);
              return r.start === start && r.end === end;
            });
            setReportsPreset(matchPreset ?? 'custom');
          }
          setReportsStartDate(start);
          setReportsEndDate(end);
          setIsReportsDateRangeModalOpen(false);
          loadReports(reportType, start, end);
        }}
      />

      {renderReportBody()}
    </View>
  );

  const triageNumberField = (
    label: string,
    key: keyof TriageForm,
    options?: { keyboardType?: 'numeric' | 'decimal-pad'; placeholder?: string }
  ) => (
    <View style={styles.formCell}>
      <Input
        label={label}
        value={triage[key] as string}
        onChangeText={(text) => setTriageField(key, text as never)}
        keyboardType={options?.keyboardType ?? 'numeric'}
        placeholder={options?.placeholder}
      />
    </View>
  );

  return (
    <ResponsiveLayout
      headerTitle="Dashboard"
      actions={[
        {
          id: 'new-patient',
          label: 'New Patient',
          shortLabel: 'New Patient',
          icon: 'plus' as const,
          variant: 'primary' as const,
          primary: true,
          onPress: () => navigation.navigate('Patients', { openRegister: true }),
        },
      ]}
    >
      <ScrollView
        ref={dashboardScrollRef}
        style={styles.container}
        contentContainerStyle={[styles.content, isCompactPhone && styles.contentCompact]}
        onScroll={handleDashboardScroll}
        onContentSizeChange={handleDashboardContentSizeChange}
        scrollEventThrottle={16}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.primary]} />}
      >
        <Tabs<DashboardTab>
          variant="underline"
          accessibilityLabel="Dashboard sections"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: 'QUEUE', label: 'Live queue', icon: 'clock' },
            { value: 'ANALYTICS', label: 'Analytics', icon: 'chart' },
            { value: 'REPORTS', label: 'Reports', icon: 'file' },
          ]}
        />

        {activeTab === 'QUEUE' ? renderQueue() : null}
        {activeTab === 'ANALYTICS' ? renderAnalytics() : null}
        {activeTab === 'REPORTS' ? renderReports() : null}
      </ScrollView>

      {/* Triage / vitals */}
      <Modal
        visible={!!triageItem}
        onClose={() => {
          setTriageItem(null);
          setTriagePatient(null);
          setZScorePreview(null);
        }}
        title="Record vitals"
        subtitle={
          triageItem
            ? `${triageItem.queueNumber} • ${triageItem.patientName}${
                triagePatient ? ` (${triagePatient.age}yo ${triagePatient.sex})` : ''
              }`
            : undefined
        }
        maxWidth={680}
        footer={
          <View style={styles.modalFooter}>
            <Button
              title="Cancel"
              variant="secondary"
              onPress={() => {
                setTriageItem(null);
                setTriagePatient(null);
                setZScorePreview(null);
              }}
              disabled={savingTriageMode !== null}
            />
            {(isNurseAssessmentVisitType(triageItem?.visitType) || triage.priority === 'Emergency') ? (
              <Button
                title="Save & Escalate to MD"
                variant="dangerOutline"
                icon="emergency"
                onPress={() => handleSaveTriage(true)}
                loading={savingTriageMode === 'escalate'}
                disabled={savingTriageMode === 'escalate'}
              />
            ) : null}
            <Button
              title="Save vitals"
              variant="primary"
              onPress={() => handleSaveTriage(false)}
              loading={savingTriageMode === 'save'}
              disabled={savingTriageMode === 'save'}
            />
          </View>
        }
      >
        <View style={styles.triageSectionHeader}>
          <Icon name="heartPulse" size={16} color={theme.colors.primary} />
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Standard Vital Signs
          </ThemedText>
        </View>

        <View style={styles.formGrid}>
          {triageNumberField('Systolic BP (mmHg)', 'bpSys')}
          {triageNumberField('Diastolic BP (mmHg)', 'bpDia')}
          {triageNumberField('Heart rate (bpm)', 'hr')}
          {triageNumberField('Respiratory rate (/min)', 'rr')}
          {triageNumberField('Temperature (°C)', 'temp', { keyboardType: 'decimal-pad' })}
          {triageNumberField('SpO2 (%)', 'spo2')}
          {triageNumberField('Pain score (0-10)', 'pain')}
        </View>

        <View style={styles.triageSectionHeader}>
          <Icon name="activity" size={16} color={theme.colors.primary} />
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Anthropometrics & Growth
          </ThemedText>
        </View>

        <View style={styles.formGrid}>
          {triageNumberField('Height / Length (cm)', 'height', { keyboardType: 'decimal-pad' })}
          {triageNumberField('Weight (kg)', 'weight', { keyboardType: 'decimal-pad' })}
          {isPediatric ? (
            <>
              {triageNumberField('Head circumference (cm)', 'headCircumference', { keyboardType: 'decimal-pad' })}
              {triageNumberField('MUAC (cm)', 'midUpperArmCircumference', { keyboardType: 'decimal-pad' })}
            </>
          ) : null}
        </View>

        {isPediatric ? (
          <View style={styles.postureSection}>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Measurement Posture (WHO adjustment: +0.7cm standing under 24m, -0.7cm recumbent &ge;24m)
            </ThemedText>
            <Tabs<MeasurementPosture>
              variant="segmented"
              size="sm"
              value={triage.posture}
              onChange={(val) => setTriageField('posture', val)}
              options={[
                { value: 'STANDING', label: 'Standing height' },
                { value: 'RECUMBENT', label: 'Recumbent length (lying)' },
              ]}
            />
          </View>
        ) : null}

        {/* Live WHO Z-score chip preview badge */}
        {isPediatric && zScorePreview ? (
          <View style={styles.zScoreCard}>
            <View style={styles.zScoreHeader}>
              <View style={styles.zScoreTitleRow}>
                <Icon name="baby" size={16} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Live WHO Pediatric Growth & Z-Score
                </ThemedText>
              </View>
              {zScorePreview.philHealthZScoreCategory ? (
                <Badge
                  label={zScorePreview.philHealthZScoreCategory}
                  variant={getZScoreBadgeVariant(zScorePreview.philHealthZScoreCategory)}
                />
              ) : null}
            </View>
            <View style={styles.zScorePillsRow}>
              <View style={styles.zScorePill}>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Weight-for-Age (WAZ)
                </ThemedText>
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  {zScorePreview.weightForAgeZScore != null ? `${zScorePreview.weightForAgeZScore} SD` : '—'}
                </ThemedText>
              </View>
              <View style={styles.zScorePill}>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Length/Height-for-Age (HAZ)
                </ThemedText>
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  {zScorePreview.heightForAgeZScore != null ? `${zScorePreview.heightForAgeZScore} SD` : '—'}
                </ThemedText>
              </View>
              <View style={styles.zScorePill}>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Weight-for-Length (WHZ)
                </ThemedText>
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  {zScorePreview.weightForHeightZScore != null ? `${zScorePreview.weightForHeightZScore} SD` : '—'}
                </ThemedText>
              </View>
            </View>
            {zScorePreview.interpretation ? (
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {zScorePreview.interpretation} • Age: {zScorePreview.ageInMonths} mo • Adj: {zScorePreview.adjustedLengthHeightCm} cm
              </ThemedText>
            ) : null}
          </View>
        ) : null}

        <View style={styles.triageSectionHeader}>
          <Icon name="eye" size={16} color={theme.colors.primary} />
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Visual Acuity (Snellen)
          </ThemedText>
        </View>

        <View style={styles.formGrid}>
          <View style={styles.formCell}>
            <Input
              label="Left eye (OS)"
              value={triage.visualAcuityLeft}
              onChangeText={(text) => setTriageField('visualAcuityLeft', text)}
              placeholder="e.g. 20/20"
            />
          </View>
          <View style={styles.formCell}>
            <Input
              label="Right eye (OD)"
              value={triage.visualAcuityRight}
              onChangeText={(text) => setTriageField('visualAcuityRight', text)}
              placeholder="e.g. 20/20"
            />
          </View>
        </View>

        {/* Nursing Pre-Assessment & Acuity */}
        <View style={styles.triageSectionHeader}>
          <Icon name="consultations" size={16} color={theme.colors.primary} />
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Nursing Pre-Assessment & Acuity
          </ThemedText>
        </View>

        <View style={styles.prioritySection}>
          <ThemedText variant="caption" color={theme.colors.textSecondary} style={{ marginBottom: 4 }}>
            Triage Priority
          </ThemedText>
          <Tabs<QueuePriority>
            variant="segmented"
            size="sm"
            value={triage.priority}
            onChange={(value) => setTriageField('priority', value)}
            options={PRIORITY_OPTIONS.map((p) => ({ value: p, label: p }))}
          />
        </View>

        {/* Clinical Observation Quick Chips */}
        <View style={styles.chipsSection}>
          <ThemedText variant="caption" color={theme.colors.textSecondary} style={{ marginBottom: 4 }}>
            Pre-assessment Observations (tap to add to remarks)
          </ThemedText>
          <View style={styles.chipsRow}>
            {[
              'Alert & Oriented',
              'Mild Distress',
              'Acute Dyspnea',
              'Severe Pain',
              'Wheelchair Bound',
              'Fall Risk',
              'Ambulatory with Assist',
            ].map((chip) => {
              const isActive = triage.preAssessmentRemarks.includes(chip);
              return (
                <Chip
                  key={chip}
                  active={isActive}
                  size="sm"
                  icon={isActive ? 'check' : 'plus'}
                  label={chip}
                  onPress={() => {
                    if (isActive) {
                      const updated = triage.preAssessmentRemarks
                        .split(' • ')
                        .filter((c) => c.trim() !== chip)
                        .join(' • ');
                      setTriageField('preAssessmentRemarks', updated);
                    } else {
                      const updated = triage.preAssessmentRemarks.trim()
                        ? `${triage.preAssessmentRemarks.trim()} • ${chip}`
                        : chip;
                      setTriageField('preAssessmentRemarks', updated);
                    }
                  }}
                />
              );
            })}
          </View>
        </View>

        <Input
          label="Pre-assessment remarks (optional)"
          placeholder="Nurse initial observations, mobility, patient status..."
          value={triage.preAssessmentRemarks}
          onChangeText={(text) => setTriageField('preAssessmentRemarks', text)}
        />

        <Input
          label="Pre-assessment notes (optional)"
          placeholder="Detailed clinical triage notes for physician handoff..."
          value={triage.preAssessmentNotes}
          onChangeText={(text) => setTriageField('preAssessmentNotes', text)}
          multiline
          numberOfLines={2}
        />

        <Input
          label="Chief complaint / notes"
          value={triage.notes}
          onChangeText={(text) => setTriageField('notes', text)}
          multiline
          numberOfLines={2}
        />

        <NurseCareAndOtcDispensingSection
          hideChiefComplaint
          allowDispensing={isVisitTypeEligibleForOtcDispensing(triageItem?.visitType)}
          chiefComplaint={triage.notes}
          onChangeChiefComplaint={(text) => setTriageField('notes', text)}
          homeInstructions={triage.homeInstructions}
          onChangeHomeInstructions={(text) => setTriageField('homeInstructions', text)}
          rosCategory={triage.rosCategory}
          onChangeRosCategory={(val) => setTriageField('rosCategory', val)}
          dispensedItems={triage.dispensedItems}
          onChangeDispensedItems={(items) => setTriageField('dispensedItems', items)}
        />
      </Modal>

      {/* Edit vitals modal */}
      <EditVitalsModal
        visible={!!editVitalsItem}
        queueItemId={editVitalsItem?.id ?? null}
        visitType={editVitalsItem?.visitType}
        patientId={editVitalsItem?.patientId}
        currentStaffId={currentStaff?.id}
        currentStaffName={currentName}
        onClose={() => setEditVitalsItem(null)}
        onEscalatedToConsultation={(updatedVisit) => {
          setQueue((prev) =>
            (prev ?? []).map((q) => (q.id === updatedVisit.id ? { ...q, ...updatedVisit } : q))
          );
          loadUnreviewedOtcLogs();
        }}
        onSuccess={(updatedVitals, summaryData) => {
          handleEditVitalsSuccess(updatedVitals, summaryData);
          loadUnreviewedOtcLogs();
        }}
      />

      {/* Escalate VitalsCheckOnly -> Doctor Consultation Modal */}
      <Modal
        visible={!!escalateModalItem}
        onClose={() => {
          if (!savingEscalation) {
            setEscalateModalItem(null);
            setEscalateReason('');
          }
        }}
        title="Escalate Vitals Check to Physician Consultation"
        subtitle={
          escalateModalItem
            ? `Ticket ${escalateModalItem.queueNumber} • ${escalateModalItem.patientName}`
            : undefined
        }
        maxWidth={520}
        footer={
          <View style={styles.modalFooter}>
            <Button
              title="Cancel"
              variant="ghost"
              disabled={savingEscalation}
              onPress={() => {
                setEscalateModalItem(null);
                setEscalateReason('');
              }}
            />
            <Button
              title="Escalate to Doctor"
              variant="danger"
              icon="emergency"
              loading={savingEscalation}
              onPress={handleConfirmEscalateVisit}
            />
          </View>
        }
      >
        <View style={styles.listGap}>
          <ThemedText variant="body" color={theme.colors.text}>
            Elevate this nurse Vitals Check visit into a Doctor Consultation while keeping the same visit ticket, recorded vitals, and dispensed care notes.
          </ThemedText>
          <Tabs<QueuePriority>
            variant="segmented"
            size="sm"
            value={escalatePriority}
            onChange={setEscalatePriority}
            options={[
              { value: 'Emergency', label: 'STAT / Emergency' },
              { value: 'Urgent', label: 'Urgent' },
              { value: 'Routine', label: 'Routine' },
            ]}
          />
          <Input
            label="Clinical Reason / Red Flags"
            placeholder="e.g. Hypertensive urgency BP 180/110, persistent severe pain, high fever..."
            value={escalateReason}
            onChangeText={setEscalateReason}
            multiline
            numberOfLines={3}
          />
        </View>
      </Modal>

      {/* Physician Asynchronous Review of Nurse OTC / Medical Supply Dispensing */}
      <Modal
        visible={showOtcReviewModal}
        onClose={() => setShowOtcReviewModal(false)}
        title="Nurse OTC & Supply Dispensing — Physician Review"
        subtitle="Asynchronous physician oversight for routine OTC medicines & supplies dispensed during nurse vitals checks"
        maxWidth={720}
        footer={
          <View style={styles.modalFooter}>
            <Button
              title="Close"
              variant="outline"
              onPress={() => setShowOtcReviewModal(false)}
            />
          </View>
        }
      >
        {unreviewedOtcLogs.length === 0 ? (
          <EmptyState
            icon="checkCircle"
            title="All nurse-dispensed OTC items have been reviewed"
            description="New routine OTC medicines or supplies logged during nurse vitals checks will appear here automatically."
          />
        ) : (
          <View style={styles.listGap}>
            {unreviewedOtcLogs.map((log) => {
              const isDoctorUser = currentStaff?.role === 'Doctor';
              const isFlagging = isActionBusy(`otc:${log.id}:flag`);
              const isMarkingReviewed = isActionBusy(`otc:${log.id}:review`);
              return (
                <View key={log.id} style={styles.otcReviewCard}>
                  <View style={styles.rowBetween}>
                    <View style={styles.badgeWrapRow}>
                      <Badge label={log.queueNumber || 'Visit'} variant="primary" size="xs" />
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        {log.patientName}
                      </ThemedText>
                      <Badge
                        label={`ROS: ${log.rosCategoryLabel || getRosShortLabel(log.rosCategory)}`}
                        variant="neutral"
                        size="xs"
                      />
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {formatClinicDate(log.dispensedAt)} • {formatClinicTime(log.dispensedAt)}
                    </ThemedText>
                  </View>

                  <View style={styles.badgeWrapRow}>
                    <Badge
                      label={log.itemCategory === 'MedicalSupply' ? 'Medical Supply' : 'OTC Medicine'}
                      variant={log.itemCategory === 'MedicalSupply' ? 'info' : 'routine'}
                      size="xs"
                    />
                    <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
                      {log.itemName}
                      {log.dosageOrSpec ? ` ${log.dosageOrSpec}` : ''} — {log.quantityDispensed} {log.formOrUnit || 'pcs'}
                    </ThemedText>
                  </View>

                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    Logged by {log.dispensedByStaffName} ({log.dispensedByRole})
                    {log.chiefComplaint ? ` • CC: ${log.chiefComplaint}` : ''}
                  </ThemedText>

                  {log.vitalsSummary ? (
                    <ThemedText variant="caption" color={theme.colors.primaryDark}>
                      Vitals: {log.vitalsSummary}
                    </ThemedText>
                  ) : null}

                  {log.directionsOrInstructions || log.homeInstructions ? (
                    <ThemedText variant="caption" color={theme.colors.text}>
                      Home Care / Directions: {[log.directionsOrInstructions, log.homeInstructions].filter(Boolean).join(' • ')}
                    </ThemedText>
                  ) : null}

                  {isDoctorUser ? (
                    <View style={styles.listGap}>
                      <Input
                        label="Physician Review Notes (optional)"
                        placeholder="e.g. Appropriate symptomatic relief; advise follow-up if fever persists >48h..."
                        value={reviewNotesById[log.id] || ''}
                        onChangeText={(txt) =>
                          setReviewNotesById((prev) => ({ ...prev, [log.id]: txt }))
                        }
                      />
                      <View style={styles.otcReviewActions}>
                        <Button
                          title="Open Patient Chart"
                          variant="ghost"
                          size="xs"
                          icon="file"
                          onPress={() => {
                            setShowOtcReviewModal(false);
                            navigation.navigate('Patients', { patientId: log.patientId });
                          }}
                        />
                        <Button
                          title="Flag Intervention"
                          variant="dangerOutline"
                          size="xs"
                          icon="alert"
                          loading={isFlagging}
                          disabled={isFlagging}
                          onPress={() => handleReviewOtcDispenseLog(log, true)}
                        />
                        <Button
                          title="Mark Reviewed"
                          variant="success"
                          size="xs"
                          icon="check"
                          loading={isMarkingReviewed}
                          disabled={isMarkingReviewed}
                          onPress={() => handleReviewOtcDispenseLog(log, false)}
                        />
                      </View>
                    </View>
                  ) : (
                    <View style={styles.otcReviewActions}>
                      <Badge label="Awaiting Physician Review" variant="warning" size="xs" />
                      <Button
                        title="Open Patient Chart"
                        variant="ghost"
                        size="xs"
                        icon="file"
                        onPress={() => {
                          setShowOtcReviewModal(false);
                          navigation.navigate('Patients', { patientId: log.patientId });
                        }}
                      />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </Modal>



      <ForceEodConfirmationModal
        visible={showForceEodModal}
        onClose={() => setShowForceEodModal(false)}
        activeTicketCount={
          (queueCounts.Waiting ?? 0) + (queueCounts.Triaged ?? 0) + (queueCounts.OnHold ?? 0)
        }
        onSuccess={retry}
      />

      {/* Reassign / Assign Doctor & Room Modal */}
      <Modal
        visible={!!reassignModalItem}
        onClose={() => !savingReassignment && setReassignModalItem(null)}
        title={reassignModalItem?.doctorName ? 'Reassign Doctor & Room' : 'Assign Doctor & Room'}
        subtitle={
          reassignModalItem
            ? `Ticket ${reassignModalItem.queueNumber} · ${reassignModalItem.patientName}`
            : ''
        }
        maxWidth={540}
        footer={
          <>
            <Button
              title="Cancel"
              variant="ghost"
              onPress={() => setReassignModalItem(null)}
              disabled={savingReassignment}
            />
            <Button
              title="Save Assignment"
              icon="check"
              onPress={handleSaveReassignment}
              loading={savingReassignment}
            />
          </>
        }
      >
        <View style={{ gap: theme.spacing.md }}>
          <QueueRoutingSelector
            selectedDoctorId={reassignDoctorId}
            onSelectDoctor={setReassignDoctorId}
            selectedRoomId={reassignRoomId}
            onSelectRoom={setReassignRoomId}
            activeDoctors={activeDoctors}
            activeRooms={activeRooms}
            formatStaffName={formatStaffName}
          />
        </View>
      </Modal>

      {/* Discharge / Complete Non-Doctor Visit Modal */}
      <Modal
        visible={!!dischargeModalItem}
        onClose={() => !savingDischarge && setDischargeModalItem(null)}
        title="Discharge / Complete Visit"
        subtitle={
          dischargeModalItem
            ? `Ticket ${dischargeModalItem.queueNumber} · ${dischargeModalItem.patientName} (${getServiceBadge(dischargeModalItem.visitType).label})`
            : ''
        }
        maxWidth={480}
        footer={
          <>
            <Button
              title="Cancel"
              variant="ghost"
              onPress={() => setDischargeModalItem(null)}
              disabled={savingDischarge}
            />
            <Button
              title="Confirm Discharge"
              icon="check"
              onPress={handleConfirmDischarge}
              loading={savingDischarge}
            />
          </>
        }
      >
        <View style={{ gap: theme.spacing.md }}>
          <ThemedText variant="body" color={theme.colors.textSecondary}>
            Complete this visit without physician consultation (e.g., vitals check, OTC medicine/supply dispensing, procedure, or specimen drop-off).
          </ThemedText>
          <Input
            label="Discharge remarks (optional)"
            placeholder="e.g. Vitals normal, patient advised home care..."
            value={dischargeRemarks}
            onChangeText={setDischargeRemarks}
            multiline
            numberOfLines={3}
          />
        </View>
      </Modal>

      {/* Divert Emergency Patient Modal */}
      <DivertEmergencyModal
        visible={!!divertModalItem}
        ticket={divertModalItem}
        onClose={() => setDivertModalItem(null)}
        onSuccess={() => {
          setDivertModalItem(null);
          loadData();
        }}
      />

      {/* Guided 4-Station Health Screening Modal (Outside ScrollView to preserve scroll & filter state) */}
      <HealthScreeningModal
        visible={screeningModalVisible}
        onClose={() => {
          setScreeningModalVisible(false);
          setScreeningPatient(null);
          setScreeningQueueItemId(null);
          setScreeningInitialId(null);
          setScreeningInitialTrack('Regular');
        }}
        patient={screeningPatient}
        queueItemId={screeningQueueItemId}
        initialScreeningId={screeningInitialId}
        initialTrack={screeningInitialTrack}
        onSuccess={() => {
          void loadData();
        }}
        onIssueMedCert={({ patient: targetPatient, queueItemId: qId }) => {
          setScreeningModalVisible(false);
          setScreeningPatient(null);
          setScreeningQueueItemId(null);
          setScreeningInitialId(null);
          setMedCertPatient(targetPatient);
          setMedCertQueueItemId(qId);
          setMedCertModalVisible(true);
        }}
        onEscalateToConsultation={({ patient: targetPatient, queueItemId: qId, workflowMode }) => {
          setScreeningModalVisible(false);
          setScreeningPatient(null);
          setScreeningQueueItemId(null);
          setScreeningInitialId(null);
          navigation.navigate('Consultations', {
            queueId: qId,
            queueItemId: qId,
            patientId: targetPatient.id,
            patientName: targetPatient.fullName,
            directVisitMode: workflowMode === 'YakapAvailment' ? 'yakap' : 'regular',
          });
        }}
      />

      {/* Post-Screening Medical Certificate / Fit-to-Work Modal */}
      <IssueMedicalCertificateModal
        visible={medCertModalVisible}
        patient={medCertPatient}
        queueItemId={medCertQueueItemId}
        allowDuplicateActive
        onClose={() => {
          setMedCertModalVisible(false);
          setMedCertPatient(null);
          setMedCertQueueItemId(null);
        }}
        onSuccess={() => {
          setMedCertModalVisible(false);
          setMedCertPatient(null);
          setMedCertQueueItemId(null);
          void loadData();
        }}
      />
    </ResponsiveLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  content: {
    padding: theme.spacing.lg,
    gap: theme.spacing.lg,
    width: '100%',
    paddingBottom: theme.spacing['4xl'],
  },
  contentCompact: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  compactProgressCard: {
    padding: theme.spacing.md,
  },
  section: {
    gap: theme.spacing.lg,
  },
  queueActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  queueFilterWrap: {
    flex: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  statRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  statRowCompact: {
    gap: theme.spacing.sm,
  },
  statItem: {
    flexGrow: 1,
    flexBasis: 180,
  },
  statItemTwoColPhone: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 140,
  },
  statItemTwoColTablet: {
    flexGrow: 1,
    flexBasis: '47%',
    minWidth: 220,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  progressBlock: {
    gap: theme.spacing.sm,
  },
  queueItem: {
    gap: theme.spacing.md,
  },
  queueHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  queueIdentityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    flex: 1,
    minWidth: 200,
  },
  queueTitle: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
    maxWidth: '100%',
  },
  vitalsStrip: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  pendingStrip: {
    backgroundColor: theme.colors.warningBg,
    borderRadius: theme.radii.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  actionClustersWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  primaryActionGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
    maxWidth: '100%',
    flexShrink: 1,
    minWidth: 0,
  },
  trailingActionGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginLeft: 'auto',
    maxWidth: '100%',
    flexShrink: 1,
    minWidth: 0,
  },
  actionCluster: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
    maxWidth: '100%',
    flexShrink: 1,
    minWidth: 0,
  },
  emergencyCluster: {
    alignItems: 'center',
  },
  actionClusterSeparator: {
    width: theme.sizes.borderWidth,
    height: theme.sizes.iconMd,
    backgroundColor: theme.colors.border,
    alignSelf: 'center',
  },
  listGap: {
    gap: theme.spacing.md,
  },
  flexFill: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  twoCol: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.lg,
  },
  col: {
    flexGrow: 1,
    flexBasis: 320,
  },
  trendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  trendLabel: {
    width: 64,
  },
  trendBar: {
    flex: 1,
  },
  trendValue: {
    width: 96,
    textAlign: 'right',
  },
  zebraListBox: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    borderRadius: theme.radii.md,
    overflow: 'hidden',
    backgroundColor: theme.colors.surface,
  },
  dataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  dataRowStriped: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  dataRowEmphasize: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  dataRowLast: {
    borderBottomWidth: 0,
  },
  dataLabel: {
    flex: 1,
    minWidth: 0,
  },
  reportSectionLabel: {
    marginBottom: theme.spacing.xs,
  },
  reportZebraRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  reportZebraRowAlt: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  reportZebraRowLast: {
    borderBottomWidth: 0,
  },
  reportZebraValue: {
    textAlign: 'right',
    flexShrink: 0,
  },
  censusBreakdownFull: {
    width: '100%',
  },
  divider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.border,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  formGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  formCell: {
    flexGrow: 1,
    flexBasis: 150,
  },
  triageSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
    marginBottom: theme.spacing.xs,
  },
  postureSection: {
    gap: theme.spacing.xs,
    marginTop: theme.spacing.sm,
  },
  zScoreCard: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    marginTop: theme.spacing.sm,
  },
  zScoreHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  zScoreTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  zScorePillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  zScorePill: {
    flexGrow: 1,
    flexBasis: 100,
    backgroundColor: theme.colors.surface,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.xs,
  },
  prioritySection: {
    gap: theme.spacing.sm,
    marginVertical: theme.spacing.md,
  },
  chipsSection: {
    marginVertical: theme.spacing.xs,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  analyticsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  dateRangePickerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    flex: 1,
  },
  dateInputWrap: {
    minWidth: 140,
    flex: 1,
  },
  applyButtonWrap: {
    flexShrink: 0,
  },
  reportsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  segmentedWrap: {
    flex: 1,
    minWidth: 260,
  },
  segmentedWrapFull: {
    width: '100%',
    minWidth: 0,
  },
  reportActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    flexShrink: 0,
    maxWidth: '100%',
  },
  datePickerToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  dateTriggerGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  presetChipsScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  presetChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'nowrap',
  },
  demographicGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  demoCohortItem: {
    flexGrow: 1,
    flexBasis: 160,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  censusFilterCardContent: {
    gap: theme.spacing.sm,
  },
  censusSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  censusFilterPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  censusFilterPillsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  censusTableCard: {
    overflow: 'hidden',
  },
  tableScrollContent: {
    flexGrow: 1,
    minWidth: '100%',
  },
  censusTableInner: {
    width: '100%',
    minWidth: 960,
  },
  censusTableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceSubtle,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
  },
  censusTableRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  censusTableRowAlt: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  censusVisitBlock: {
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  censusVisitBlockExpanded: {
    borderBottomColor: theme.colors.borderDark,
  },
  censusMainRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  colCensusToggle: {
    width: 34,
    paddingRight: theme.spacing.xs,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  colCensusTicket: {
    flex: 1.05,
    flexBasis: 0,
    minWidth: 132,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colCensusVisitType: {
    flex: 1.15,
    flexBasis: 0,
    minWidth: 145,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
    overflow: 'hidden',
  },
  colCensusPatient: {
    flex: 1.35,
    flexBasis: 0,
    minWidth: 170,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colCensusCustom: {
    flex: 1.05,
    flexBasis: 0,
    minWidth: 130,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
    overflow: 'hidden',
  },
  colCensusServicesSummary: {
    flex: 1.55,
    flexBasis: 0,
    minWidth: 195,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
    overflow: 'hidden',
  },
  colCensusBilling: {
    flex: 1.05,
    flexBasis: 0,
    minWidth: 130,
    gap: theme.spacing.xs,
  },
  censusSubTableWrap: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  censusSubTableBox: {
    width: '100%',
    backgroundColor: theme.colors.surface,
  },
  censusSubTableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceSubtle,
    paddingVertical: theme.spacing.xs,
    paddingLeft: theme.spacing.xl,
    paddingRight: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
  },
  serviceSubRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: theme.spacing.sm,
    paddingLeft: theme.spacing.xl,
    paddingRight: theme.spacing.md,
    backgroundColor: theme.colors.surface,
  },
  serviceSubRowAlt: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  serviceSubRowDivider: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  colSubService: {
    flex: 1.35,
    flexBasis: 0,
    minWidth: 165,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
    overflow: 'hidden',
  },
  colSubStaff: {
    flex: 1,
    flexBasis: 0,
    minWidth: 125,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colSubNurse: {
    flex: 1.3,
    flexBasis: 0,
    minWidth: 155,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colSubDoctor: {
    flex: 1.45,
    flexBasis: 0,
    minWidth: 170,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colSubOutcome: {
    flex: 1.3,
    flexBasis: 0,
    minWidth: 155,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colSubFee: {
    flex: 0.7,
    flexBasis: 0,
    minWidth: 85,
    gap: theme.spacing.xs,
  },
  rightAlignedText: {
    textAlign: 'right',
  },
  demographicsCardContent: {
    gap: theme.spacing.sm,
  },
  cardHeaderSmall: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  badgeWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    maxWidth: '100%',
    gap: theme.spacing.xs,
    alignItems: 'center',
  },
  otcReviewBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  otcReviewBannerInfo: {
    flex: 1,
    minWidth: 260,
    gap: theme.spacing.xs,
  },
  otcReviewCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceMuted,
    gap: theme.spacing.xs,
  },
  otcReviewActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  dispensingLedgerInner: {
    width: '100%',
    minWidth: 960,
  },
  dispensingLedgerRow: {
    paddingVertical: theme.spacing.sm,
    alignItems: 'flex-start',
  },
  colDispTicket: {
    flex: 1,
    flexBasis: 0,
    minWidth: 120,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colDispSource: {
    flex: 1.05,
    flexBasis: 0,
    minWidth: 132,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colDispPatient: {
    flex: 1.15,
    flexBasis: 0,
    minWidth: 148,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colDispItem: {
    flex: 1.4,
    flexBasis: 0,
    minWidth: 180,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colDispStaff: {
    flex: 1.1,
    flexBasis: 0,
    minWidth: 140,
    paddingRight: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  colDispReview: {
    flex: 1.7,
    flexBasis: 0,
    minWidth: 200,
    gap: theme.spacing.xs,
  },
  censusPaginationFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceMuted,
  },
  censusPaginationInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  censusPaginationControls: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
