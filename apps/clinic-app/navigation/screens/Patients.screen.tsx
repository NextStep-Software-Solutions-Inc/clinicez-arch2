import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Pressable,
  ActivityIndicator,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
} from 'react-native';
import { Alert } from '@utils/feedback';
import { useNavigation, useFocusEffect, type StaticScreenProps } from '@react-navigation/native';
import { ThemedText, Badge, Button, Chip, Input, SearchBar, Tabs, Card, Icon, IconSlot, EmptyState, ErrorState, Skeleton, SkeletonList, ValidatedDateInput, validateDateString, BloodTypeSelect, Modal, PsgcAddressSelector, Select, type SelectOption, type TabOption } from '@ui';
import * as DocumentPicker from 'expo-document-picker';
import { pickLabResultDocument, type PickedDocumentResult } from '../../utils/documentPickerHelper';
import { filterPhilHealthSexLabels } from '../../utils/philhealthSex';
import { stripMarkdownSingleLine } from '../../utils/markdown';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import { useOptionalClinicNotificationsContext } from '@context/ClinicNotificationsContext';
import {
  announceEmailQueued,
  hasPatientEmailOnFile,
  NO_PATIENT_EMAIL_NOTICE,
  NO_PATIENT_EMAIL_TOOLTIP,
} from '../../utils/documentEmailFeedback';
import {
  PatientSummarySpine,
  reconcileChartWithPatient,
  PatientChartModal,
  CHART_TABS,
  type ChartTab,
  type VitalsHistorySection,
  ExecutiveSummaryTab,
  EncountersTimelineTab,
  DiagnosticLabTab,
  NursingProceduresTab,
  StatutoryImmunizationsTab,
  HealthProfilesTab,
  ExternalDocumentVaultTab,
  ClinicalHistoryTab,
  LifestyleSocialTab,
  ReproductiveHealthTab,
  CardiometabolicRiskTab,
} from '../../components/chart';
import { useClinic } from '@context/ClinicContext';
import { useStaff, formatStaffName } from '@context/StaffContext';
import { openDocument } from '../../services/documentOpener';
import { notify } from '@utils/feedback';
import { ResponsiveLayout } from '@layout';
import { TourTarget } from '@clinicez/guided-tour';
import { theme } from '@constants/theme';
import { PERMISSIONS } from '@constants/permissions';
import { useAuth, usePermission } from '@context/AuthContext';
import AttachExternalDocumentModal, {
  normalizeAttachmentStaffAttribution,
} from '../../components/chart/AttachExternalDocumentModal';
import { LabOrderStageChip } from '../../components/interop/InteropBadges';
import PrescriptionSlipModal from '../../components/PrescriptionSlipModal';
import RecordExternalDispenseModal from '../../components/RecordExternalDispenseModal';
import PhilHealthCoverageModal from '../../components/patient/PhilHealthCoverageModal';
import HealthScreeningModal from '../../components/screening/HealthScreeningModal';
import DebouncedDuplicateChecker from '../../components/patient/DebouncedDuplicateChecker';
import DuplicatePatientWarningModal from '../../components/patient/DuplicatePatientWarningModal';
import StructuredAllergyIntakeModal, {
  AllergyPillList,
  CreateAllergyRequest,
} from '../../components/patient/StructuredAllergyIntakeModal';
import StructuredMedicalHistoryModal, {
  MedicalHistoryPillList,
  MedicalHistoryItem,
  PHILHEALTH_QUICK_CONDITIONS,
  formatMedicalHistoriesSummary,
} from '../../components/patient/StructuredMedicalHistoryModal';
import ClinicalAlertsSection from '../../components/patient/ClinicalAlertsSection';
import EditPatientModal, { LEGACY_PRIMARY_ADDRESS_FIELD_KEYS } from '../../components/patient/EditPatientModal';
import GuardianSection, {
  createEmptyGuardianDraft,
  isMinorFromDob,
  normalizeGuardianPayload,
  validateGuardianDraft,
} from '../../components/patient/GuardianSection';
import PatientDirectoryCard, {
  PatientDirectoryTableHeader,
  TABLE_INLINE_ACTIONS_MIN_WIDTH,
  type PatientDirectoryViewMode,
  hasKnownAllergies,
} from '../../components/patient/PatientDirectoryCard';
import PatientFilterModal, {
  EMPTY_PATIENT_DIRECTORY_FILTERS,
  countActivePatientFilters,
  toServerPatientFilters,
  type PatientDirectoryFilters,
} from '../../components/patient/PatientFilterModal';
import PatientJoinRequestsModal from '../../components/patient/PatientJoinRequestsModal';
import {
  ArchivePatientModal,
  MergeDuplicatePatientsModal,
  UnlinkCloudAccountModal,
  VerifyPendingPatientModal,
} from '../../components/patient/PatientLifecycleModals';
import ScheduleVisitModal from '../../components/patient/ScheduleVisitModal';
import ServiceCheckInModal, {
  isSeniorOrPwdEligible,
  type ServiceCheckInPayload,
} from '../../components/patient/ServiceCheckInModal';
import ConsultationTypeModal from '../../components/patient/ConsultationTypeModal';
import QueueTicketPickerModal from '../../components/patient/QueueTicketPickerModal';
import IssueMedicalCertificateModal from '../../components/patient/IssueMedicalCertificateModal';
import { RecordVitalsModal, parseBooleanRouteParam } from '../../components/consultation';
import QueueConflictModal from '../../components/queue/QueueConflictModal';
import QueueRoutingSelector from '../../components/queue/QueueRoutingSelector';
import { DynamicCustomFieldsRenderer, validateCustomFields, sanitizeCustomFieldsPayload } from '../../components/custom-fields';
import { formatLongAge, isSeniorFromDob } from '../../utils/age';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { useVirtualList } from '../../utils/useVirtualList';
import { getSessionItem, setSessionItem } from '../../utils/deviceStorage';
import { useEhrOptions } from '../../hooks/useEhrOptions';

import {
  clinicService,
  getManilaTodayStr,
  isPatientCloudAccountLinked,
  ClinicPatient,
  PatientQueueItem,
  PatientActiveQueueTicket,
  PatientDirectoryCounts,
  StaffMember,
  RegisterPatientPayload,
  PatientChart,
  LabOrderSlipData,
  ClinicLabOrderRecord,
  PrescriptionSlipData,
  ConsultationRecord,
  ClinicRecordAttachmentRecord,
  ClinicCustomFieldDefinition,
  DuplicateMatch,
  VisitType,
  PatientAddressDto,
  PatientGuardianDto,
  PatientPhilHealthCoverageDto,
  HealthScreeningDetailRecord,
  PatientLinkRequestDto,
} from '../../services/clinicService';

import { resolveAgainstOrigin } from '@shared/safe';
import { offlineSyncService } from '../../services/offlineSyncService';
import { getSetting } from '../../services/runtimeConfig';
import { shouldQueueOffline } from '../../services/outboxPolicy';

const VISIT_TYPE_OPTIONS: Array<{ key: VisitType; label: string }> = [
  { key: 'RoutineCheckup', label: 'Routine Checkup' },
  { key: 'AcuteIllnessConsultation', label: 'Acute Illness Consultation' },
  { key: 'ChronicDiseaseFollowUp', label: 'Chronic Disease Follow-Up' },
  { key: 'PreventiveHealthAssessment', label: 'Preventive Health Assessment' },
  { key: 'UrgentCareVisit', label: 'Urgent Care Visit' },
];

const humanizeKey = (key: string) => {
  const words = key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

type PatientFilter = 'ALL' | 'MY_PATIENTS' | 'STUDENTS' | 'EMPLOYEES' | 'ALERTS' | 'SENIOR_PWD' | 'ARCHIVED';

export const isMyPatient = (p: ClinicPatient, currentStaff: StaffMember | null | undefined): boolean => {
  if (!currentStaff || !currentStaff.id) return false;
  const staffId = currentStaff.id;
  const isDoctor = currentStaff.role === 'Doctor';
  const isNurse = currentStaff.role === 'Nurse';

  if (isDoctor) {
    return (
      p.customFields?.assigned_doctor_id === staffId ||
      p.customFields?.doctor_id === staffId ||
      p.customFields?.activeQueueDoctorId === staffId ||
      (p as any).activeQueueDoctorId === staffId ||
      (p as any).doctorId === staffId ||
      Boolean(p.activeQueueTickets?.some((t) => t.doctorId === staffId))
    );
  }

  if (isNurse) {
    const nurseRooms = currentStaff.assignedRoomIds ?? (currentStaff.assignedRoomId ? [currentStaff.assignedRoomId] : []);
    const patientRoomId = (p as any).roomId || (p as any).activeQueueRoomId || p.customFields?.room_id || p.customFields?.assigned_room_id;
    const roomMatch = !!patientRoomId && nurseRooms.includes(patientRoomId);
    const ticketRoomMatch = Boolean(p.activeQueueTickets?.some((t) => !!t.roomId && nurseRooms.includes(t.roomId)));

    return (
      p.customFields?.nurse_id === staffId ||
      p.customFields?.assigned_nurse_id === staffId ||
      p.customFields?.vitals_recorded_by_nurse_id === staffId ||
      p.customFields?.recorded_by_nurse_id === staffId ||
      roomMatch ||
      ticketRoomMatch
    );
  }

  return (
    p.customFields?.assigned_doctor_id === staffId ||
    p.customFields?.doctor_id === staffId ||
    p.customFields?.nurse_id === staffId ||
    p.customFields?.assigned_nurse_id === staffId ||
    p.customFields?.staff_id === staffId ||
    p.customFields?.activeQueueDoctorId === staffId ||
    (p as any).activeQueueDoctorId === staffId ||
    (p as any).doctorId === staffId ||
    Boolean(p.activeQueueTickets?.some((t) => t.doctorId === staffId))
  );
};

const ACTIVE_SCREENING_MODAL_KEY = 'clinicez_patients_active_health_screening_modal';
const ACTIVE_SCREENING_MODAL_TTL_MS = 12 * 60 * 60 * 1000;

interface ActiveHealthScreeningModalSession {
  patientId: string;
  queueItemId: string | null;
  initialTrack: 'Regular' | 'YakapAvailment';
  allowDuplicateActive: boolean;
  updatedAt: number;
}

function readActiveScreeningModalSession(): ActiveHealthScreeningModalSession | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(ACTIVE_SCREENING_MODAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveHealthScreeningModalSession;
    if (
      parsed?.patientId &&
      typeof parsed.updatedAt === 'number' &&
      Date.now() - parsed.updatedAt <= ACTIVE_SCREENING_MODAL_TTL_MS
    ) {
      return parsed;
    }
    sessionStorage.removeItem(ACTIVE_SCREENING_MODAL_KEY);
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function writeActiveScreeningModalSession(session: ActiveHealthScreeningModalSession): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(ACTIVE_SCREENING_MODAL_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage access errors
  }
}

function clearActiveScreeningModalSession(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(ACTIVE_SCREENING_MODAL_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export type PatientsScreenProps = StaticScreenProps<
  | {
      openPatientId?: string;
      patientId?: string;
      openRegister?: boolean;
      openJoinRequests?: boolean;
      linkRequestId?: string;
      verificationFilter?: string;
      tab?: ChartTab | string;
      openChartTab?: ChartTab | string;
      vitalsSection?: VitalsHistorySection | string;
      toothNumber?: number | string;
      tooth?: number | string;
    }
  | undefined
>;

const VALID_VITALS_SECTIONS: readonly VitalsHistorySection[] = [
  'vitals',
  'physical_exam',
  'ros',
  'labs_ncd',
  'specialty',
];

function normalizeVitalsSection(raw?: string | null): VitalsHistorySection | undefined {
  if (!raw) return undefined;
  return (VALID_VITALS_SECTIONS as readonly string[]).includes(raw)
    ? (raw as VitalsHistorySection)
    : undefined;
}

export default function PatientsScreen({ route }: PatientsScreenProps) {
  const navigation = useNavigation<any>();
  const { width, isWorkstation, isDesktop, isCompact } = useBreakpoint();
  const compactTableActions = width < TABLE_INLINE_ACTIONS_MIN_WIDTH;
  const canImportPatient = usePermission(PERMISSIONS.patientsWrite);
  const canUnlinkCloudAccount = usePermission(PERMISSIONS.patientsUnlinkCloudAccount);
  const routeParams = route?.params;
  const openRegister = parseBooleanRouteParam(routeParams?.openRegister);
  const openJoinRequests = parseBooleanRouteParam(routeParams?.openJoinRequests);
  const rawOpenPatientId = routeParams?.openPatientId || routeParams?.patientId;
  const openPatientId =
    openRegister || rawOpenPatientId === 'quick-action-register'
      ? undefined
      : rawOpenPatientId;
  const routeTab = (routeParams?.tab || routeParams?.openChartTab) as ChartTab | undefined;
  const routeVitalsSection = normalizeVitalsSection(routeParams?.vitalsSection);
  const rawRouteTooth = routeParams?.toothNumber ?? routeParams?.tooth;
  const routeToothNumber = useMemo(() => {
    if (rawRouteTooth === undefined || rawRouteTooth === null) return undefined;
    const parsed = typeof rawRouteTooth === 'number' ? rawRouteTooth : parseInt(String(rawRouteTooth), 10);
    return !isNaN(parsed) && parsed > 0 ? parsed : undefined;
  }, [rawRouteTooth]);
  const { letterhead, rooms = [], accreditationNumber } = useClinic();
  const notifications = useOptionalClinicNotificationsContext();
  const { isBusy: isDocEmailBusy, runAction: runDocEmailAction } = useIsolatedActionState();
  const hasPhilHealthAccreditation = Boolean(accreditationNumber && accreditationNumber.trim());
  const { currentName, staff: staffList, current: currentStaff } = useStaff();
  const { user: authUser } = useAuth();
  const actorStaffName = (currentName || authUser?.name || authUser?.email || '').trim();
  const rawActorStaffId = currentStaff?.id || authUser?.id || '';
  const actorStaffId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawActorStaffId)
    ? rawActorStaffId
    : undefined;
  const [patients, setPatients] = useState<ClinicPatient[] | null>(null);
  const [totalCounts, setTotalCounts] = useState<PatientDirectoryCounts | null>(null);
  const [patientsError, setPatientsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [filterMode, setFilterMode] = usePersistedTab<PatientFilter>({
    storageKey: 'clinicez_patients_filter_mode',
    allowedValues: ['ALL', 'MY_PATIENTS', 'STUDENTS', 'EMPLOYEES', 'ALERTS', 'SENIOR_PWD', 'ARCHIVED'],
    defaultValue: 'ALL',
    routeParam: (route?.params as any)?.filter,
    queryParam: 'filter',
    queryParamAliases: ['filterMode', 'category'],
    omitDefaultFromUrl: true,
    navigation,
    pathnameMatcher: (p) => (p || '').includes('patients'),
    onPersist: (mode, prev) => {
      setPatientsError(null);
      if (mode !== prev) {
        setPatients(null);
        setLoading(true);
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      }
    },
  });

  const [viewMode, setViewMode] = usePersistedTab<PatientDirectoryViewMode>({
    storageKey: 'clinicez_patients_view_mode',
    allowedValues: ['cards', 'table'],
    defaultValue: 'cards',
    routeParam: (route?.params as any)?.view,
    queryParam: 'view',
    queryParamAliases: ['viewMode'],
    omitDefaultFromUrl: true,
    navigation,
    pathnameMatcher: (p) => (p || '').includes('patients'),
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const handleFilterModeChange = (mode: PatientFilter) => {
    setFilterMode(mode);
  };

  const handleViewModeChange = (mode: PatientDirectoryViewMode) => {
    setViewMode(mode);
  };

  const effectiveViewMode: PatientDirectoryViewMode = isDesktop ? viewMode : 'cards';
  const [directoryFilters, setDirectoryFilters] = useState<PatientDirectoryFilters>(
    EMPTY_PATIENT_DIRECTORY_FILTERS
  );
  const [filterModalVisible, setFilterModalVisible] = useState(false);

  // Register Modal state
  const [registerVisible, setRegisterVisible] = useState(false);
  const [savingPatient, setSavingPatient] = useState(false);
  const [formClassification, setFormClassification] = useState<'General' | 'Student' | 'Employee'>('General');
  const [formStudentId, setFormStudentId] = useState('');
  const [formCollege, setFormCollege] = useState('');
  const [formProgram, setFormProgram] = useState('');
  const [formYearLevel, setFormYearLevel] = useState('');
  const [formEmployeeId, setFormEmployeeId] = useState('');
  const [formDepartment, setFormDepartment] = useState('');
  const [tenantCustomFields, setTenantCustomFields] = useState<ClinicCustomFieldDefinition[]>([]);
  const [dynamicFieldValues, setDynamicFieldValues] = useState<Record<string, any>>({});
  const [dynamicFieldErrors, setDynamicFieldErrors] = useState<Record<string, string>>({});
  const [formFirstName, setFormFirstName] = useState('');
  const [formLastName, setFormLastName] = useState('');
  const [formMiddleName, setFormMiddleName] = useState('');
  const [formSuffix, setFormSuffix] = useState('');
  const [formDob, setFormDob] = useState('');
  const [formSex, setFormSex] = useState('Male');
  const [formGenderIdentity, setFormGenderIdentity] = useState('');
  const [formCivilStatus, setFormCivilStatus] = useState('Single');
  const { options: dynamicSexOptions } = useEhrOptions('sex');
  const sexOptions = useMemo(() => {
    return filterPhilHealthSexLabels(dynamicSexOptions);
  }, [dynamicSexOptions]);

  const { options: dynamicGenderIdentityOptions } = useEhrOptions('gender_identity');
  const genderIdentitySelectOptions = useMemo<SelectOption[]>(() => {
    return dynamicGenderIdentityOptions.map((o) => ({
      value: o.code,
      label: o.label,
      requiresCustom: Boolean(o.requiresSpecifyText),
    }));
  }, [dynamicGenderIdentityOptions]);

  const { options: dynamicCivilStatusOptions } = useEhrOptions('civil_status');
  const civilStatusOptions = useMemo(() => {
    return dynamicCivilStatusOptions.map((o) => o.label);
  }, [dynamicCivilStatusOptions]);
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formSeniorId, setFormSeniorId] = useState('');
  const [formPwdId, setFormPwdId] = useState('');
  const [formBloodType, setFormBloodType] = useState('');
  const [formAllergies, setFormAllergies] = useState('');
  const [formChronicConditions, setFormChronicConditions] = useState('');
  const [formMedicalHistories, setFormMedicalHistories] = useState<MedicalHistoryItem[]>([]);
  const [medicalHistoryModalVisible, setMedicalHistoryModalVisible] = useState(false);
  const [formAlerts, setFormAlerts] = useState('');
  const [structuredAllergies, setStructuredAllergies] = useState<CreateAllergyRequest[]>([]);
  const [allergyModalVisible, setAllergyModalVisible] = useState(false);
  const [formChiefComplaint, setFormChiefComplaint] = useState('');
  const [formTriagePriority, setFormTriagePriority] = useState<'Routine' | 'Urgent' | 'Emergency'>('Routine');
  const [formTriageDoctorId, setFormTriageDoctorId] = useState<string>('');
  const [formTriageRoomId, setFormTriageRoomId] = useState<string>('');
  const [formPatientCode, setFormPatientCode] = useState('');
  const [formAddress, setFormAddress] = useState<PatientAddressDto>({
    addressType: 'Permanent',
    isSameAsPermanent: false,
    streetAddress: '',
  });
  const [formGuardian, setFormGuardian] = useState<PatientGuardianDto | null>(null);
  const [formGuardianErrors, setFormGuardianErrors] = useState<Record<string, string>>({});
  const [isGuardianPinValid, setIsGuardianPinValid] = useState<boolean | null>(null);
  const [formFieldErrors, setFormFieldErrors] = useState<Record<string, string>>({});

  const clearFormGuardianError = (field: string) => {
    setFormGuardianErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const isSenior = useMemo(
    () => isSeniorFromDob(formDob) || Boolean(formSeniorId?.trim()),
    [formDob, formSeniorId]
  );

  const activeTenantCustomFields = useMemo(
    () => tenantCustomFields.filter((f) => !LEGACY_PRIMARY_ADDRESS_FIELD_KEYS.has(f.fieldKey)),
    [tenantCustomFields]
  );
  const secondaryAddressCustomFields = useMemo(
    () => activeTenantCustomFields.filter((f) => f.category === 'Address'),
    [activeTenantCustomFields]
  );
  const emergencyCustomFields = useMemo(
    () => activeTenantCustomFields.filter((f) => f.category === 'Emergency Contacts'),
    [activeTenantCustomFields]
  );
  const otherCustomFields = useMemo(
    () =>
      activeTenantCustomFields.filter(
        (f) => f.category !== 'Address' && f.category !== 'Emergency Contacts'
      ),
    [activeTenantCustomFields]
  );

  // Duplicate Patient Warning Modal Safeguard states
  const [duplicateWarningVisible, setDuplicateWarningVisible] = useState(false);
  const [detectedDuplicates, setDetectedDuplicates] = useState<DuplicateMatch[]>([]);
  const [pendingRegisterOptions, setPendingRegisterOptions] = useState<{ sendToTriage?: boolean } | null>(null);

  const toggleQuickCondition = (code: string, title: string) => {
    setFormMedicalHistories((prev) => {
      const exists = prev.some(
        (c) =>
          c.philHealthMdiseaseCode === code ||
          c.conditionTitle.trim().toLowerCase() === title.trim().toLowerCase()
      );
      if (exists) {
        return prev.filter(
          (c) =>
            c.philHealthMdiseaseCode !== code &&
            c.conditionTitle.trim().toLowerCase() !== title.trim().toLowerCase()
        );
      } else {
        return [...prev, { conditionTitle: title, philHealthMdiseaseCode: code }];
      }
    });
  };

  const quickCodesSet = useMemo(() => new Set(PHILHEALTH_QUICK_CONDITIONS.map((q) => q.code)), []);
  const quickTitlesSet = useMemo(() => new Set(PHILHEALTH_QUICK_CONDITIONS.map((q) => q.title.toLowerCase())), []);

  const additionalFormConditions = useMemo(() => {
    return formMedicalHistories.filter(
      (c) =>
        (!(c.philHealthMdiseaseCode && quickCodesSet.has(c.philHealthMdiseaseCode)) &&
         !quickTitlesSet.has(c.conditionTitle.trim().toLowerCase())) ||
        Boolean(c.clinicalNotes?.trim()) ||
        Boolean(c.icd10Code?.trim())
    );
  }, [formMedicalHistories, quickCodesSet, quickTitlesSet]);

  const clearFieldError = (field: string) => {
    setFormFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  // Chart Modal state
  const [chartVisible, setChartVisible] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<ClinicPatient | null>(null);
  const [patientChart, setPatientChart] = useState<PatientChart | null>(null);
  const [loadingChart, setLoadingChart] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);

  const [activeChartTab, setActiveChartTab] = usePersistedTab<ChartTab>({
    storageKey: 'clinicez_active_chart_tab',
    allowedValues: [...CHART_TABS.map((t) => t.value), 'dental'],
    defaultValue: routeToothNumber ? 'dental' : 'summary',
    routeParam: routeTab,
    queryParam: 'chartTab',
    queryParamAliases: ['tab'],
    syncUrl: chartVisible,
    clearUrlOnInactive: true,
    navigation,
    pathnameMatcher: (p) => (p || '').includes('patients'),
  });

  const getInitialFocusTooth = (): number | undefined => {
    if (routeToothNumber !== undefined) {
      return routeToothNumber;
    }
    if (typeof window !== 'undefined' && window.location?.search) {
      try {
        const sp = new URLSearchParams(window.location.search);
        const toothStr = sp.get('tooth') || sp.get('toothNumber');
        if (toothStr) {
          const num = parseInt(toothStr, 10);
          if (!isNaN(num) && num > 0) return num;
        }
      } catch {}
    }
    return undefined;
  };

  const getInitialVitalsSection = (): VitalsHistorySection => {
    if (routeVitalsSection) return routeVitalsSection;
    if (typeof window !== 'undefined' && window.location?.search) {
      try {
        const sp = new URLSearchParams(window.location.search);
        const fromQuery = normalizeVitalsSection(sp.get('vitalsSection'));
        if (fromQuery) return fromQuery;
      } catch {}
    }
    return 'vitals';
  };

  const [focusToothNumber, setFocusToothNumber] = useState<number | undefined>(getInitialFocusTooth);
  const [vitalsSection, setVitalsSection] = useState<VitalsHistorySection>(getInitialVitalsSection);

  const handleChartTabChange = (tab: ChartTab) => {
    setActiveChartTab(tab);
  };

  // Queue Check-In Anti-Spam & Concurrency Guard states
  const isCheckingInRef = useRef(false);
  const isRegisteringRef = useRef(false);
  const isFirstFocusRef = useRef(true);
  const [checkingInPatientId, setCheckingInPatientId] = useState<string | null>(null);
  const [serviceModalPatient, setServiceModalPatient] = useState<ClinicPatient | null>(null);
  const [selectedVisitTypeIntent, setSelectedVisitTypeIntent] = useState<VisitType>('RoutineCheckup');
  const [checkInModalPatient, setCheckInModalPatient] = useState<ClinicPatient | null>(null);
  const [checkInDoctorId, setCheckInDoctorId] = useState<string>('');
  const [checkInRoomId, setCheckInRoomId] = useState<string>('');
  const [checkInPriority, setCheckInPriority] = useState<'Routine' | 'Urgent' | 'Emergency'>('Routine');
  const [checkInVisitType, setCheckInVisitType] = useState<VisitType>('RoutineCheckup');
  const [checkInComplaint, setCheckInComplaint] = useState<string>('');
  const [conflictModal, setConflictModal] = useState<{
    visible: boolean;
    error?: any;
    patientName?: string;
  } | null>(null);
  const [chartQueueItemId, setChartQueueItemId] = useState<string | null>(null);
  const [chartForceSeparateVisit, setChartForceSeparateVisit] = useState(false);
  const [medCertModalVisible, setMedCertModalVisible] = useState(false);
  const [medCertPatient, setMedCertPatient] = useState<ClinicPatient | null>(null);
  const [medCertQueueItemId, setMedCertQueueItemId] = useState<string | null>(null);
  const [medCertForceSeparateVisit, setMedCertForceSeparateVisit] = useState(false);
  const [ticketPickerState, setTicketPickerState] = useState<{
    visible: boolean;
    patient: ClinicPatient;
    tickets: Array<PatientQueueItem | PatientActiveQueueTicket>;
    serviceTitle: string;
    onSelect: (ticket: PatientQueueItem | PatientActiveQueueTicket) => void;
    onCreateNew?: () => void;
  } | null>(null);

  const activeDoctors = useMemo(
    () => (staffList || []).filter((s) => s.role === 'Doctor' && s.isActive),
    [staffList],
  );
  const activeRooms = useMemo(
    () => (rooms || []).filter((r) => r.isActive),
    [rooms],
  );

  // Standalone PhilHealth Coverage & Enlistment Modal state (administrative, zero visit/queue writes)
  const [philHealthCoverageModalVisible, setPhilHealthCoverageModalVisible] = useState(false);
  const [selectedPatientForCoverage, setSelectedPatientForCoverage] = useState<ClinicPatient | null>(null);

  // Guided 4-Station Health Screening Modal state (lazy direct visit on first save only)
  const [healthScreeningModalVisible, setHealthScreeningModalVisible] = useState(false);
  const [healthScreeningPatient, setHealthScreeningPatient] = useState<ClinicPatient | null>(null);
  const [healthScreeningQueueItemId, setHealthScreeningQueueItemId] = useState<string | null>(null);
  const [healthScreeningAllowDuplicateActive, setHealthScreeningAllowDuplicateActive] = useState(false);
  const [healthScreeningInitialTrack, setHealthScreeningInitialTrack] = useState<'Regular' | 'YakapAvailment'>('Regular');

  // Reopen active Health Screening modal across browser refresh if still in progress
  useEffect(() => {
    const savedSession = readActiveScreeningModalSession();
    if (!savedSession) return;
    let cancelled = false;
    clinicService
      .getPatientById?.(savedSession.patientId)
      .then(([loadedPatient]) => {
        if (cancelled) return;
        if (loadedPatient) {
          setHealthScreeningPatient(loadedPatient);
          setHealthScreeningQueueItemId(savedSession.queueItemId ?? null);
          setHealthScreeningAllowDuplicateActive(Boolean(savedSession.allowDuplicateActive));
          setHealthScreeningInitialTrack(savedSession.initialTrack || 'Regular');
          setHealthScreeningModalVisible(true);
        } else {
          clearActiveScreeningModalSession();
        }
      })
      .catch(() => {
        // Non-blocking: leave screen usable if patient fetch fails
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Edit Patient Demographics state
  const [editPatientModalVisible, setEditPatientModalVisible] = useState(false);
  const [patientToEdit, setPatientToEdit] = useState<ClinicPatient | null>(null);

  // In-Place Schedule Visit Modal state
  const [scheduleModalPatient, setScheduleModalPatient] = useState<ClinicPatient | null>(null);

  // Standalone Consultation Type Choice Modal state (for PhilHealth accredited clinics)
  const [consultationChoicePatient, setConsultationChoicePatient] = useState<ClinicPatient | null>(null);

  // Standalone Direct Record Vitals Modal state
  const [vitalsModalVisible, setVitalsModalVisible] = useState(false);
  const [vitalsPatient, setVitalsPatient] = useState<ClinicPatient | null>(null);
  const [vitalsQueueItemId, setVitalsQueueItemId] = useState<string | null>(null);
  const [vitalsForceSeparateVisit, setVitalsForceSeparateVisit] = useState(false);

  // Lab Slip & External Results Interoperability state
  const [selectedSlip, setSelectedSlip] = useState<LabOrderSlipData | null>(null);
  const [slipModalVisible, setSlipModalVisible] = useState(false);
  const [attachModalVisible, setAttachModalVisible] = useState(false);
  const [targetOrderId, setTargetOrderId] = useState<string | null>(null);
  const [externalLabName, setExternalLabName] = useState('');
  const [externalFileType, setExternalFileType] = useState<'Photo' | 'PDF'>('PDF');
  const [externalNotes, setExternalNotes] = useState('');
  const [pickedExternalFile, setPickedExternalFile] = useState<PickedDocumentResult | null>(null);
  const [pickingExternalFile, setPickingExternalFile] = useState(false);
  const [attaching, setAttaching] = useState(false);

  // External Physical Attachments & Verification (School Clinic & 80/20) state
  const [patientAttachments, setPatientAttachments] = useState<ClinicRecordAttachmentRecord[]>([]);
  const [loadingAttachments, setLoadingAttachments] = useState(false);
  const [uploadDocModalVisible, setUploadDocModalVisible] = useState(false);
  const [verifyingAttachmentId, setVerifyingAttachmentId] = useState<string | null>(null);

  // Prescription Slip & External Dispense (Path B) state
  const [selectedRxSlip, setSelectedRxSlip] = useState<PrescriptionSlipData | null>(null);
  const [rxSlipModalVisible, setRxSlipModalVisible] = useState(false);
  const [targetConsultationId, setTargetConsultationId] = useState<string | null>(null);
  const [targetPrescriptionNumber, setTargetPrescriptionNumber] = useState<string | undefined>(undefined);
  const [externalDispenseModalVisible, setExternalDispenseModalVisible] = useState(false);

  // Offline outbox states
  const [offlinePendingCount, setOfflinePendingCount] = useState(offlineSyncService.getPendingCount());
  const [offlineFailedCount, setOfflineFailedCount] = useState(offlineSyncService.getFailedCount());
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Patient App join / chart linkage requests & chart lifecycle modals
  const [joinRequests, setJoinRequests] = useState<PatientLinkRequestDto[]>([]);
  const [joinRequestsLoading, setJoinRequestsLoading] = useState(false);
  const [joinRequestsModalVisible, setJoinRequestsModalVisible] = useState(openJoinRequests);
  const [archiveModalPatient, setArchiveModalPatient] = useState<ClinicPatient | null>(null);
  const [unlinkModalPatient, setUnlinkModalPatient] = useState<ClinicPatient | null>(null);
  const [mergeModalPatient, setMergeModalPatient] = useState<ClinicPatient | null>(null);
  const [verifyPendingModalPatient, setVerifyPendingModalPatient] = useState<ClinicPatient | null>(null);

  useEffect(() => {
    if (openJoinRequests) {
      setJoinRequestsModalVisible(true);
    }
  }, [openJoinRequests]);
  const PAGE_SIZE = 50;
  const [page, setPage] = useState<number>(1);
  const [hasMore, setHasMore] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const isLoadingMoreRef = useRef<boolean>(false);

  // Virtualization & scroll tracking
  const [scrollY, setScrollY] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(800);
  const [listTopOffset, setListTopOffset] = useState(180);
  const lastScrollYRef = useRef(0);
  const viewportHeightRef = useRef(800);
  const scrollViewRef = useRef<ScrollView>(null);
  const fetchRequestIdRef = useRef(0);

  const fetchPatients = useCallback(async (
    termOverride?: string,
    filterOverride?: PatientFilter,
    directoryFiltersOverride?: PatientDirectoryFilters
  ) => {
    const requestId = ++fetchRequestIdRef.current;
    const activeSearch = termOverride !== undefined ? termOverride : debouncedSearchTerm;
    const activeFilter = filterOverride !== undefined ? filterOverride : filterMode;
    const activeDirectoryFilters = directoryFiltersOverride !== undefined ? directoryFiltersOverride : directoryFilters;
    const serverDirectoryFilters = {
      ...toServerPatientFilters(activeDirectoryFilters),
      ...(activeFilter === 'ARCHIVED' ? { archivedOnly: true } : {}),
    };
    const hasAlertsFilter = activeFilter === 'ALERTS' ? true : undefined;
    const serverFilterMode = activeFilter !== 'ALL' ? activeFilter : undefined;
    const staffId = currentStaff?.id || actorStaffId;
    const doctorId =
      currentStaff?.role === 'Doctor'
        ? currentStaff?.id
        : authUser?.role === 'Doctor'
          ? actorStaffId
          : undefined;
    const roomIds = currentStaff?.assignedRoomIds ?? (currentStaff?.assignedRoomId ? [currentStaff.assignedRoomId] : undefined);

    setPatientsError(null);
    setPage(1);
    setScrollY(0);
    lastScrollYRef.current = 0;
    clinicService
      .getPatientCounts(activeSearch || undefined, staffId, doctorId, roomIds, undefined, serverDirectoryFilters)
      .then(([countsData]) => {
        if (requestId === fetchRequestIdRef.current && countsData) {
          setTotalCounts(countsData);
        }
      });

    const [data, err] = await clinicService.getPatients(
      activeSearch || undefined,
      hasAlertsFilter,
      1,
      PAGE_SIZE,
      serverFilterMode,
      staffId,
      doctorId,
      undefined,
      roomIds,
      serverDirectoryFilters
    );
    if (requestId !== fetchRequestIdRef.current) {
      return;
    }
    if (err) {
      setPatients(null);
      setHasMore(false);
      setPatientsError(err.message || 'Unable to load patients.');
      return;
    }
    setPatientsError(null);
    const items = data ?? [];
    setPatients(items);
    setHasMore(items.length === PAGE_SIZE);
  }, [debouncedSearchTerm, filterMode, directoryFilters, currentStaff, actorStaffId, authUser?.role]);

  const loadMorePatients = useCallback(async () => {
    if (isLoadingMoreRef.current || loadingMore || loading || !hasMore) return;
    isLoadingMoreRef.current = true;
    setLoadingMore(true);

    const nextPage = page + 1;
    const activeSearch = debouncedSearchTerm;
    const serverDirectoryFilters = {
      ...toServerPatientFilters(directoryFilters),
      ...(filterMode === 'ARCHIVED' ? { archivedOnly: true } : {}),
    };
    const hasAlertsFilter = filterMode === 'ALERTS' ? true : undefined;
    const serverFilterMode = filterMode !== 'ALL' ? filterMode : undefined;
    const staffId = currentStaff?.id || actorStaffId;
    const doctorId =
      currentStaff?.role === 'Doctor'
        ? currentStaff?.id
        : authUser?.role === 'Doctor'
          ? actorStaffId
          : undefined;
    const roomIds = currentStaff?.assignedRoomIds ?? (currentStaff?.assignedRoomId ? [currentStaff.assignedRoomId] : undefined);

    const [data, err] = await clinicService.getPatients(
      activeSearch || undefined,
      hasAlertsFilter,
      nextPage,
      PAGE_SIZE,
      serverFilterMode,
      staffId,
      doctorId,
      undefined,
      roomIds,
      serverDirectoryFilters
    );


    setLoadingMore(false);
    isLoadingMoreRef.current = false;

    if (err) {
      return;
    }

    const newItems = data ?? [];
    if (newItems.length > 0) {
      setPatients((prev) => {
        if (!prev) return newItems;
        const existingIds = new Set(prev.map((p) => p.id));
        const deduped = newItems.filter((p) => !existingIds.has(p.id));
        return [...prev, ...deduped];
      });
      setPage(nextPage);
    }

    if (newItems.length < PAGE_SIZE) {
      setHasMore(false);
    }
  }, [page, hasMore, loadingMore, loading, debouncedSearchTerm, filterMode, directoryFilters, currentStaff, actorStaffId, authUser?.role]);

  const fetchFilterPreviewCount = useCallback(
    async (draftFilters: PatientDirectoryFilters, signal?: AbortSignal): Promise<number | null> => {
      const staffId = currentStaff?.id || actorStaffId;
      const doctorId =
        currentStaff?.role === 'Doctor'
          ? currentStaff?.id
          : authUser?.role === 'Doctor'
            ? actorStaffId
            : undefined;
      const roomIds = currentStaff?.assignedRoomIds ?? (currentStaff?.assignedRoomId ? [currentStaff.assignedRoomId] : undefined);
      const serverFilters = toServerPatientFilters(draftFilters);
      const [countsData, err] = await clinicService.getPatientCounts(
        debouncedSearchTerm || undefined,
        staffId,
        doctorId,
        roomIds,
        undefined,
        serverFilters,
        signal ? { signal } : undefined
      );
      if (err || !countsData) return null;
      switch (filterMode) {
        case 'MY_PATIENTS':
          return countsData.myPatients ?? 0;
        case 'STUDENTS':
          return countsData.students;
        case 'EMPLOYEES':
          return countsData.employees;
        case 'ALERTS':
          return countsData.alerts;
        case 'SENIOR_PWD':
          return countsData.seniorPwd;
        case 'ARCHIVED':
          return countsData.archivedCount ?? 0;
        case 'ALL':
        default:
          return countsData.all;
      }
    },
    [debouncedSearchTerm, filterMode, currentStaff, actorStaffId, authUser?.role]
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;

      // Update scroll position for virtualizer (throttled to 25px steps to avoid unnecessary re-renders)
      const currentY = Math.max(0, contentOffset.y);
      if (Math.abs(currentY - lastScrollYRef.current) >= 25 || currentY === 0) {
        lastScrollYRef.current = currentY;
        setScrollY(currentY);
      }
      if (layoutMeasurement.height > 0 && Math.abs(layoutMeasurement.height - viewportHeightRef.current) >= 50) {
        viewportHeightRef.current = layoutMeasurement.height;
        setViewportHeight(layoutMeasurement.height);
      }

      // Near-bottom detection for infinite scroll
      const isNearBottom = layoutMeasurement.height + contentOffset.y >= contentSize.height - 350;
      if (isNearBottom && hasMore && !loadingMore && !loading) {
        loadMorePatients();
      }
    },
    [hasMore, loadingMore, loading, loadMorePatients]
  );

  const fetchJoinRequests = useCallback(async () => {
    if (typeof clinicService.getPatientLinkRequests !== 'function') return;
    setJoinRequestsLoading(true);
    try {
      const [data, err] = await clinicService.getPatientLinkRequests('PendingReview');
      if (!err && Array.isArray(data)) {
        setJoinRequests(data);
      }
    } catch {
      // Ignore permission or transient background errors so directory list stays unblocked
    } finally {
      setJoinRequestsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setPatientsError(null);
    setLoading(true);
    fetchPatients().finally(() => {
      if (active) {
        setLoading(false);
      }
    });
    void fetchJoinRequests();
    return () => {
      active = false;
    };
  }, [fetchPatients, fetchJoinRequests]);

  useEffect(() => {
    clinicService.getCustomFields('ClinicPatient').then(([fields]) => {
      if (fields && fields.length > 0) {
        setTenantCustomFields(fields);
      }
    });

    const unsub = offlineSyncService.subscribe(() => {
      setOfflinePendingCount(offlineSyncService.getPendingCount());
      setOfflineFailedCount(offlineSyncService.getFailedCount());
    });
    return unsub;
  }, []);

  const fetchPatientsRef = useRef(fetchPatients);
  fetchPatientsRef.current = fetchPatients;
  const fetchJoinRequestsRef = useRef(fetchJoinRequests);
  fetchJoinRequestsRef.current = fetchJoinRequests;

  useFocusEffect(
    useCallback(() => {
      if (isFirstFocusRef.current) {
        isFirstFocusRef.current = false;
        return;
      }
      fetchPatientsRef.current();
      void fetchJoinRequestsRef.current();
    }, [])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([fetchPatients(), fetchJoinRequests()]);
    setRefreshing(false);
  }, [fetchPatients, fetchJoinRequests]);

  const handleRegisterPatient = async (options?: { sendToTriage?: boolean; bypassDuplicateCheck?: boolean }) => {
    if (isRegisteringRef.current || savingPatient) return;
    isRegisteringRef.current = true;
    try {
      const sendToTriage = options?.sendToTriage ?? false;

      const clientErrors: Record<string, string> = {};
      if (!formFirstName.trim()) {
        clientErrors.firstName = 'First name is required.';
      }
      if (!formLastName.trim()) {
        clientErrors.lastName = 'Last name is required.';
      }
      if (!formDob.trim()) {
        clientErrors.dateOfBirth = 'Date of birth is required.';
      } else {
        const dobValidation = validateDateString(formDob, { boundaryMode: 'pastOrToday' });
        if (!dobValidation.isValid) {
          clientErrors.dateOfBirth =
            dobValidation.errorMessage || 'Enter a valid date of birth not in the future.';
        }
      }
      if (!formPhone.trim()) {
        clientErrors.contactNumber = 'Contact phone number is required.';
      } else {
        const phoneDigits = formPhone.replace(/\D/g, '');
        if (phoneDigits.length < 7 || phoneDigits.length > 15) {
          clientErrors.contactNumber = 'Enter a valid phone number (7–15 digits).';
        }
      }
      if (formEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formEmail.trim())) {
        clientErrors.email = 'Enter a valid email address (e.g. patient@example.com).';
      }

      if (Object.keys(clientErrors).length > 0) {
        setFormFieldErrors(clientErrors);
        const firstErrorMessage = Object.values(clientErrors)[0];
        notify.warning(firstErrorMessage);
        return;
      }
      setFormFieldErrors({});

    const guardianCheck = validateGuardianDraft(
      formGuardian,
      isMinorFromDob(formDob),
      isGuardianPinValid
    );
    if (!guardianCheck.isValid) {
      setFormGuardianErrors(guardianCheck.errors);
      Alert.alert('Check Guardian Details', guardianCheck.summary);
      return;
    }

    // Defensive custom fields validation
    const staticValues = { sex: formSex, civilStatus: formCivilStatus, dateOfBirth: formDob };
    if (activeTenantCustomFields.length > 0) {
      const { isValid, errors } = validateCustomFields(activeTenantCustomFields, dynamicFieldValues, staticValues);
      if (!isValid) {
        setDynamicFieldErrors(errors);
        const errorMessages = Object.values(errors);
        const hasFormatOrBoundaryError = errorMessages.some((msg) => !msg.endsWith('is required.'));
        Alert.alert(
          hasFormatOrBoundaryError ? 'Check Additional Details' : 'Missing Required Details',
          errorMessages.join('\n')
        );
        return;
      }
    }

    // Pre-flight duplicate check safeguard: surface warning modal if duplicate candidates detected
    if (!options?.bypassDuplicateCheck) {
      const [dupCheck] = await clinicService.checkPatientDuplicates({
        firstName: formFirstName.trim(),
        lastName: formLastName.trim(),
        dateOfBirth: formDob.trim(),
        contactNumber: formPhone.trim(),
      });

      if (dupCheck && dupCheck.hasDuplicates && dupCheck.matches.length > 0) {
        setDetectedDuplicates(dupCheck.matches);
        setPendingRegisterOptions(options ?? null);
        setDuplicateWarningVisible(true);
        return;
      }
    }

    setSavingPatient(true);

    const customFields: Record<string, any> = {};
    if (activeTenantCustomFields.length > 0) {
      const cleanCustom = sanitizeCustomFieldsPayload(activeTenantCustomFields, dynamicFieldValues, staticValues);
      Object.assign(customFields, cleanCustom);
    } else {
      if (formClassification === 'Student') {
        customFields['classification'] = 'Student';
        if (formStudentId.trim()) customFields['student_id'] = formStudentId.trim();
        if (formCollege.trim()) customFields['college'] = formCollege.trim();
        if (formProgram.trim()) customFields['program'] = formProgram.trim();
        if (formYearLevel.trim()) customFields['year_level'] = formYearLevel.trim();
      } else if (formClassification === 'Employee') {
        customFields['classification'] = 'Employee';
        if (formEmployeeId.trim()) customFields['employee_id'] = formEmployeeId.trim();
        if (formDepartment.trim()) customFields['department'] = formDepartment.trim();
      }
    }

    const allergiesSummary = structuredAllergies.length > 0
      ? structuredAllergies.map((a) => a.allergen).join(', ')
      : formAllergies.trim() || undefined;

    const isPrioritySeries = isSeniorOrPwdEligible({
      dateOfBirth: formDob.trim(),
      seniorCitizenId: formSeniorId.trim(),
      pwdId: formPwdId.trim(),
      customFields,
    });
    const seriesPrefix = isPrioritySeries ? 'SQ' : 'Q';

    const payload: RegisterPatientPayload = {
      firstName: formFirstName.trim(),
      lastName: formLastName.trim(),
      middleName: formMiddleName.trim() || undefined,
      suffix: formSuffix.trim() || undefined,
      dateOfBirth: formDob.trim(),
      sex: formSex,
      genderIdentity: formGenderIdentity.trim() || undefined,
      civilStatus: formCivilStatus,
      contactNumber: formPhone.trim(),
      email: formEmail.trim() || undefined,
      seniorCitizenId: formSeniorId.trim() || undefined,
      pwdId: formPwdId.trim() || undefined,
      bloodType: formBloodType || undefined,
      allergies: allergiesSummary,
      chronicConditions: formMedicalHistories.length > 0
        ? formatMedicalHistoriesSummary(formMedicalHistories)
        : formChronicConditions.trim() || undefined,
      alerts: formAlerts.trim() || undefined,
      customFields: Object.keys(customFields).length > 0 ? customFields : undefined,
      verificationStatus: 'Verified',
      structuredAllergies: structuredAllergies.length > 0 ? structuredAllergies : undefined,
      medicalHistories: formMedicalHistories.length > 0 ? formMedicalHistories : undefined,
      addresses: formAddress.regionPsgc || formAddress.streetAddress ? [formAddress] : undefined,
      guardians: (() => {
        const g = normalizeGuardianPayload(formGuardian);
        return g ? [g] : undefined;
      })(),
      regionPsgc: formAddress.regionPsgc || undefined,
      provincePsgc: formAddress.provincePsgc || undefined,
      cityMunicipalityPsgc: formAddress.cityMunicipalityPsgc || undefined,
      barangayPsgc: formAddress.barangayPsgc || undefined,
      zipCode: formAddress.zipCode || undefined,
      sendToTriage,
      seriesPrefix: sendToTriage ? seriesPrefix : undefined,
      priority: sendToTriage ? formTriagePriority : 'Routine',
      chiefComplaint: sendToTriage && formChiefComplaint.trim() ? formChiefComplaint.trim() : undefined,
      doctorId: sendToTriage && formTriageDoctorId ? formTriageDoctorId : undefined,
      doctorName:
        sendToTriage && formTriageDoctorId
          ? (() => {
              const d = activeDoctors.find((doc) => doc.id === formTriageDoctorId);
              return d ? formatStaffName(d) : undefined;
            })()
          : undefined,
      roomId: sendToTriage && formTriageRoomId ? formTriageRoomId : undefined,
      roomOrStation:
        sendToTriage && formTriageRoomId
          ? activeRooms.find((r) => r.id === formTriageRoomId)?.name
          : undefined,
      queueDate: sendToTriage ? getManilaTodayStr() : undefined,
      patientCode: formPatientCode.trim() || undefined,
    };

    const [newPat, err] = await clinicService.registerPatient(payload);
    setSavingPatient(false);

    if (newPat) {
      if (filterMode === 'ALL') {
        setPatients((prev) => [newPat, ...(prev ?? [])]);
      } else {
        void fetchPatients();
      }
      setTotalCounts((prev) =>
        prev
          ? {
              ...prev,
              all: prev.all + 1,
            }
          : prev
      );
      void clinicService
        .getPatientCounts(
          debouncedSearchTerm || undefined,
          currentStaff?.id || actorStaffId,
          currentStaff?.role === 'Doctor'
            ? currentStaff?.id
            : authUser?.role === 'Doctor'
              ? actorStaffId
              : undefined,
          currentStaff?.assignedRoomIds ?? (currentStaff?.assignedRoomId ? [currentStaff.assignedRoomId] : undefined)
        )
        .then(([countsData]) => {
          if (countsData) setTotalCounts(countsData);
        });
      setFormFieldErrors({});
      if (sendToTriage) {
        const ticketText = newPat.activeQueueTicket ? ` (${newPat.activeQueueTicket})` : '';
        notify.success(`${newPat.fullName} registered and added to queue${ticketText}.`);
      } else {
        notify.success(`${newPat.fullName} registered (${newPat.patientCode}).`);
      }
    } else if (shouldQueueOffline(err?.status ?? 0)) {
      // Server unreachable: keep the registration on this device and sync it when the connection is back.
      const offlinePat = await offlineSyncService.enqueuePatient(payload);
      setPatients((prev) => [offlinePat, ...(prev ?? [])]);
      const triageNote = sendToTriage ? ' and will be placed in the triage queue upon sync' : '';
      Alert.alert(
        'Saved on this device',
        `${offlinePat.fullName} was saved locally because the server could not be reached. It will sync automatically${triageNote}.${err?.message ? `\n\n${err.message}` : ''}`
      );
    } else {
      // The server answered and refused: extract field errors and bind to form inputs
      const fieldErrorsMap: Record<string, string> = {};
      if (err) {
        if (typeof err.getFieldErrorsMap === 'function') {
          Object.assign(fieldErrorsMap, err.getFieldErrorsMap());
        }
        const pcErr = err.getFieldError?.('patientCode');
        if (formPatientCode.trim()) {
          if (pcErr) fieldErrorsMap.patientCode = pcErr;
        } else {
          delete fieldErrorsMap.patientCode;
        }

        const fnErr = err.getFieldError?.('firstName');
        if (fnErr) fieldErrorsMap.firstName = fnErr;

        const lnErr = err.getFieldError?.('lastName');
        if (lnErr) fieldErrorsMap.lastName = lnErr;

        const mnErr = err.getFieldError?.('middleName');
        if (mnErr) fieldErrorsMap.middleName = mnErr;

        const sfxErr = err.getFieldError?.('suffix');
        if (sfxErr) fieldErrorsMap.suffix = sfxErr;

        const dobErr = err.getFieldError?.('dateOfBirth') || err.getFieldError?.('dob');
        if (dobErr) fieldErrorsMap.dateOfBirth = dobErr;

        const phoneErr = err.getFieldError?.('contactNumber') || err.getFieldError?.('phone');
        if (phoneErr) fieldErrorsMap.contactNumber = phoneErr;

        const emailErr = err.getFieldError?.('email');
        if (emailErr) fieldErrorsMap.email = emailErr;
      }
      setFormFieldErrors(fieldErrorsMap);

      const errorMessage = err?.message || 'The server rejected this registration.';
      notify.error(errorMessage, { traceId: err?.traceId });
      return;
    }

    setRegisterVisible(false);
    resetRegistrationForm();

    if (newPat) {
      const ticketNote =
        sendToTriage && newPat.activeQueueTicket
          ? ` and added to the queue (${newPat.activeQueueTicket})`
          : sendToTriage
            ? ' and added to the queue'
            : '';
      Alert.alert(
        'Patient Registered',
        `${newPat.fullName} (${newPat.patientCode}) has been registered${ticketNote}. What would you like to do next?`,
        [
          {
            text: 'Close',
            style: 'cancel',
          },
          {
            text: 'Register New Patient',
            style: 'cancel',
            onPress: () => {
              resetRegistrationForm();
              setRegisterVisible(true);
            },
          },
          {
            text: 'Open Chart',
            onPress: () => {
              handleOpenChart(newPat);
            },
          },
        ]
      );
    }
    } finally {
      isRegisteringRef.current = false;
    }
  };

  const resetRegistrationForm = () => {
    setDynamicFieldValues({});
    setDynamicFieldErrors({});
    setFormFieldErrors({});
    setFormPatientCode('');
    setFormClassification('General');
    setFormStudentId('');
    setFormCollege('');
    setFormProgram('');
    setFormYearLevel('');
    setFormEmployeeId('');
    setFormDepartment('');
    setFormFirstName('');
    setFormLastName('');
    setFormMiddleName('');
    setFormSuffix('');
    setFormDob('');
    setFormSex('Male');
    setFormGenderIdentity('');
    setFormCivilStatus('Single');
    setFormPhone('');
    setFormEmail('');
    setFormSeniorId('');
    setFormPwdId('');
    setFormBloodType('');
    setFormAllergies('');
    setFormChronicConditions('');
    setFormMedicalHistories([]);
    setMedicalHistoryModalVisible(false);
    setFormAlerts('');
    setStructuredAllergies([]);
    setFormChiefComplaint('');
    setFormTriagePriority('Routine');
    setFormTriageDoctorId('');
    setFormTriageRoomId('');
    setFormAddress({
      addressType: 'Permanent',
      isSameAsPermanent: false,
      streetAddress: '',
    });
    setFormGuardian(null);
    setFormGuardianErrors({});
    setIsGuardianPinValid(null);
  };

  const handleUseExistingProfile = async (patientId: string) => {
    setDuplicateWarningVisible(false);
    setPendingRegisterOptions(null);
    setRegisterVisible(false);
    resetRegistrationForm();
    await handleViewExistingPatient(patientId);
  };

  const handleCreateProfileAnyway = async () => {
    setDuplicateWarningVisible(false);
    const options = pendingRegisterOptions;
    setPendingRegisterOptions(null);
    await handleRegisterPatient({
      sendToTriage: options?.sendToTriage ?? false,
      bypassDuplicateCheck: true,
    });
  };

  const handleCloseDuplicateWarning = () => {
    setDuplicateWarningVisible(false);
    setPendingRegisterOptions(null);
  };

  const handleViewExistingPatient = async (patientId: string) => {
    setRegisterVisible(false);
    const [patient, err] = await clinicService.getPatientById(patientId);
    if (patient) {
      handleOpenChart(patient);
    } else {
      Alert.alert('Error', err?.message || 'Could not load existing patient record.');
    }
  };

  const handleOpenChart = async (
    patient: ClinicPatient,
    tabToOpen?: ChartTab,
    toothToFocus?: number,
    queueItemId?: string | null,
    forceSeparateVisit: boolean = false,
    vitalsSectionToFocus?: VitalsHistorySection,
  ) => {
    setChartQueueItemId(queueItemId ?? null);
    setChartForceSeparateVisit(forceSeparateVisit);
    setSelectedPatient(patient);
    const targetTab = tabToOpen ?? activeChartTab ?? 'summary';
    setActiveChartTab(targetTab);
    if (vitalsSectionToFocus) {
      setVitalsSection(vitalsSectionToFocus);
    }
    if (toothToFocus !== undefined) {
      setFocusToothNumber(toothToFocus);
    }
    setSessionItem('clinicez_active_patient_id', patient.id);
    setSessionItem('clinicez_active_chart_tab', targetTab);
    if (typeof window !== 'undefined' && window.history?.replaceState && window.location) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('patientId', patient.id);
        url.searchParams.set('tab', targetTab);
        if (vitalsSectionToFocus) {
          url.searchParams.set('vitalsSection', vitalsSectionToFocus);
        }
        if (toothToFocus !== undefined) {
          url.searchParams.set('toothNumber', String(toothToFocus));
        }
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
    setChartVisible(true);
    setLoadingChart(true);
    setLoadingAttachments(true);
    if (selectedPatient?.id !== patient.id) {
      setPatientChart(null);
      setPatientAttachments([]);
    }
    const [[chartData, chartErr], [freshPatient]] = await Promise.all([
      clinicService.getPatientChart(patient.id),
      typeof clinicService.getPatientById === 'function'
        ? clinicService.getPatientById(patient.id)
        : Promise.resolve([null, null] as const),
    ]);
    const authoritativePatient = freshPatient || patient;
    if (freshPatient) {
      setSelectedPatient(freshPatient);
      setPatients((prev) =>
        prev ? prev.map((p) => (p.id === freshPatient.id ? freshPatient : p)) : prev,
      );
    }
    if (chartData) {
      if (!chartData.dentalTeeth || chartData.dentalTeeth.length === 0) {
        const [dentalData] = await clinicService.getPatientDentalChart(patient.id);
        if (dentalData?.teeth && dentalData.teeth.length > 0) {
          chartData.dentalTeeth = dentalData.teeth;
          chartData.dentalChart = dentalData;
        }
      }
      setPatientChart(reconcileChartWithPatient(chartData, authoritativePatient));
      setChartError(null);
      if (chartData.attachments) {
        setPatientAttachments(chartData.attachments);
        setLoadingAttachments(false);
      }
    } else {
      setChartError(chartErr?.message || 'Unable to load the patient chart.');
    }
    setLoadingChart(false);

    // Fetch attachments fallback if not populated
    if (!chartData?.attachments) {
      const [attData] = await clinicService.getPatientRecordAttachments(patient.id);
      if (attData) {
        setPatientAttachments(attData);
      } else {
        setPatientAttachments([]);
      }
      setLoadingAttachments(false);
    }
  };

  const handleCloseChart = () => {
    setChartVisible(false);
    setSelectedPatient(null);
    setChartQueueItemId(null);
    setFocusToothNumber(undefined);
    setVitalsSection('vitals');
    setActiveChartTab('summary');
    setSessionItem('clinicez_active_patient_id', null);
    setSessionItem('clinicez_active_chart_tab', null);
    if (typeof window !== 'undefined' && window.history?.replaceState && window.location) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('patientId');
        url.searchParams.delete('tab');
        url.searchParams.delete('subTab');
        url.searchParams.delete('vitalsSection');
        url.searchParams.delete('tooth');
        url.searchParams.delete('toothNumber');
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  };

  // Restore open chart session on mount if page was refreshed
  useEffect(() => {
    if (openPatientId) return; // Handled by openPatientId effect below
    let targetPatientId: string | null = null;
    if (typeof window !== 'undefined' && window.location?.search) {
      try {
        const sp = new URLSearchParams(window.location.search);
        targetPatientId = sp.get('patientId');
      } catch {}
    }
    if (!targetPatientId) {
      targetPatientId = getSessionItem('clinicez_active_patient_id');
    }
    if (!targetPatientId) return;

    let cancelled = false;
    (async () => {
      const [patient] = await clinicService.getPatientById(targetPatientId!);
      if (cancelled || !patient) return;
      const initialTab = activeChartTab;
      const initialTooth = getInitialFocusTooth();
      handleOpenChart(patient, initialTab, initialTooth);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Arriving from "Scan patient QR", Global Search, or in-app deep link: open the patient's chart once.
  useEffect(() => {
    if (!openPatientId) return;
    let cancelled = false;
    (async () => {
      const [patient, err] = await clinicService.getPatientById(openPatientId);
      if (cancelled) return;
      navigation.setParams({
        openPatientId: undefined,
        patientId: undefined,
        tab: undefined,
        openChartTab: undefined,
        vitalsSection: undefined,
        toothNumber: undefined,
        tooth: undefined,
      });
      if (patient) {
        setPatients((prev) => {
          if (!prev) return [patient];
          const index = prev.findIndex((p) => p.id === patient.id);
          if (index >= 0) {
            const next = [...prev];
            next[index] = { ...next[index], ...patient };
            return next;
          }
          return [patient, ...prev];
        });
        const targetTab = routeTab || (routeToothNumber ? 'dental' : undefined);
        handleOpenChart(patient, targetTab, routeToothNumber, undefined, false, routeVitalsSection);
      } else {
        notify.error(err?.message || 'Could not open the imported patient.');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPatientId, routeTab, routeToothNumber, routeVitalsSection]);

  // Reactive tab/tooth/vitalsSection switching when chart is already open for the active patient
  useEffect(() => {
    if (chartVisible && selectedPatient && !openPatientId) {
      if (routeTab) {
        setActiveChartTab(routeTab);
      }
      if (routeVitalsSection) {
        setVitalsSection(routeVitalsSection);
      }
      if (routeToothNumber !== undefined) {
        setFocusToothNumber(routeToothNumber);
        if (!routeTab) {
          setActiveChartTab('dental');
        }
      }
      if (routeTab || routeToothNumber !== undefined || routeVitalsSection) {
        navigation.setParams({
          tab: undefined,
          openChartTab: undefined,
          vitalsSection: undefined,
          toothNumber: undefined,
          tooth: undefined,
        });
      }
    }
  }, [chartVisible, selectedPatient, openPatientId, routeTab, routeToothNumber, routeVitalsSection]);

  // Arriving from Dashboard "New patient": open the registration dialog automatically.
  useEffect(() => {
    if (!openRegister) return;
    navigation.setParams({ openRegister: undefined });
    resetRegistrationForm();
    setRegisterVisible(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRegister]);

  const handleOpenPhilHealthProfile = (patient: ClinicPatient) => {
    setSelectedPatientForCoverage(patient);
    setPhilHealthCoverageModalVisible(true);
  };

  const handlePhilHealthCoverageSaved = (coverage: PatientPhilHealthCoverageDto) => {
    if (coverage?.patientId) {
      setPatients((prev) =>
        prev
          ? prev.map((p) =>
              p.id === coverage.patientId
                ? {
                    ...p,
                    philHealthNumber:
                      coverage.philHealthNumber !== undefined
                        ? (coverage.philHealthNumber ?? undefined)
                        : p.philHealthNumber,
                  }
                : p
            )
          : prev
      );
      if (selectedPatient?.id === coverage.patientId) {
        setSelectedPatient((prev) =>
          prev
            ? {
                ...prev,
                philHealthNumber:
                  coverage.philHealthNumber !== undefined
                    ? (coverage.philHealthNumber ?? undefined)
                    : prev.philHealthNumber,
              }
            : prev
        );
      }
    }
    if (selectedPatient && chartVisible && selectedPatient.id === coverage?.patientId) {
      handleOpenChart(selectedPatient, activeChartTab);
    }
  };

  const handleOpenEditDemographics = (patient: ClinicPatient) => {
    setPatientToEdit(patient);
    setEditPatientModalVisible(true);
  };

  const handlePatientDemographicsSaved = (updated: ClinicPatient) => {
    setPatients((prev) =>
      prev ? prev.map((p) => (p.id === updated.id ? updated : p)) : [updated]
    );
    if (selectedPatient?.id === updated.id) {
      setSelectedPatient(updated);
    }
    setPatientChart((prev) =>
      prev && prev.patientId === updated.id
        ? reconcileChartWithPatient(prev, updated)
        : prev
    );
  };

  const handleVerifyAttachment = async (
    attachmentId: string,
    isApproved: boolean,
    userRejectionReason?: string
  ) => {
    setVerifyingAttachmentId(attachmentId);
    const rejectionReason = !isApproved
      ? (userRejectionReason?.trim() || 'Document illegible or missing official physician signature/stamp.')
      : undefined;
    const [, verifyErr] = await clinicService.verifyRecordAttachment(
      attachmentId,
      isApproved,
      rejectionReason,
      actorStaffName || undefined,
      actorStaffId
    );
    setVerifyingAttachmentId(null);
    if (verifyErr) {
      notify.error(verifyErr.message || 'Could not update the document.');
      return;
    }

    setPatientAttachments((prev) =>
      prev.map((att) =>
        att.id === attachmentId
          ? {
              ...att,
              verificationStatus: isApproved ? 'Verified' : 'Rejected',
              rejectionReason,
              verifiedAt: new Date().toISOString(),
              verifiedByStaffId: actorStaffId || att.verifiedByStaffId,
              verifiedByStaffName: actorStaffName || att.verifiedByStaffName || undefined,
            }
          : att
      )
    );

    setPatientChart((prev) =>
      prev
        ? {
            ...prev,
            attachments: (prev.attachments || []).map((att) =>
              att.id === attachmentId
                ? {
                    ...att,
                    verificationStatus: isApproved ? 'Verified' : 'Rejected',
                    rejectionReason,
                    verifiedAt: new Date().toISOString(),
                    verifiedByStaffId: actorStaffId || att.verifiedByStaffId,
                    verifiedByStaffName: actorStaffName || att.verifiedByStaffName || undefined,
                  }
                : att
            ),
          }
        : prev
    );

    notify.success(isApproved ? 'Document verified.' : 'Document rejected.');
  };

  const handleDownloadAttachment = async (attachmentId: string, contentType?: string, fileName?: string) => {
    try {
      const url = clinicService.getRecordAttachmentDownloadUrl(attachmentId);
      if (!(await openDocument(url, contentType, fileName))) throw new Error('Could not open the document');
    } catch (e: any) {
      Alert.alert('Unable to open document', e.message || 'Network error');
    }
  };

  const handleViewSlip = async (orderId: string) => {
    const [slip, slipErr] = await clinicService.getLabOrderSlip(orderId);
    if (slip) {
      setSelectedSlip(slip);
      setSlipModalVisible(true);
    } else {
      notify.error(slipErr?.message || 'Unable to load the lab requisition slip.');
    }
  };

  const handleOpenAttach = (orderId: string) => {
    setTargetOrderId(orderId);
    setExternalLabName('');
    setExternalFileType('PDF');
    setExternalNotes('');
    setPickedExternalFile(null);
    setAttachModalVisible(true);
  };

  const handlePickExternalFile = async () => {
    setPickingExternalFile(true);
    try {
      const res = await pickLabResultDocument();
      if (res) {
        setPickedExternalFile(res);
        setExternalFileType(res.documentType);
      }
    } catch (err: any) {
      notify.error(err?.message || 'Failed to select document file.');
    } finally {
      setPickingExternalFile(false);
    }
  };

  const handleConfirmAttach = async () => {
    if (!targetOrderId) return;
    if (!externalLabName.trim()) {
      notify.error('Diagnostic laboratory name is required.');
      return;
    }
    if (!pickedExternalFile?.base64) {
      notify.error('A result file is required. Please choose a PDF or image.');
      return;
    }

    setAttaching(true);
    const [updated, err] = await clinicService.attachExternalLabResult(targetOrderId, {
      externalLabName: externalLabName.trim(),
      documentType: externalFileType,
      fileBase64: pickedExternalFile.base64,
      contentType: pickedExternalFile.mimeType,
      fileName: pickedExternalFile.name,
      notes: externalNotes.trim() || undefined,
      documentUrl: resolveAgainstOrigin('external-labs/lab-result.pdf', getSetting('EXPO_PUBLIC_STORAGE_PUBLIC_URL') ?? ''),
      uploadedBy: currentName || undefined
    });
    setAttaching(false);

    if (err) {
      notify.error(err.message || 'Could not attach the laboratory result.');
      return;
    }

    setAttachModalVisible(false);
    notify.success('External laboratory result attached. Requisition marked as completed.');
    if (selectedPatient) {
      handleOpenChart(selectedPatient);
    }
  };

  const handleViewPrescriptionSlip = async (consultation: ConsultationRecord) => {
    const [slip, slipErr] = await clinicService.getPrescriptionSlip(consultation.id);
    if (slip) {
      setSelectedRxSlip(slip);
      setRxSlipModalVisible(true);
    } else {
      notify.error(slipErr?.message || 'Unable to load the prescription slip.');
    }
  };

  const handleOpenExternalDispense = (consultation: ConsultationRecord) => {
    setTargetConsultationId(consultation.id);
    setTargetPrescriptionNumber(consultation.prescriptionNumber);
    setExternalDispenseModalVisible(true);
  };

  const handleExternalDispenseSuccess = (updatedSlip: PrescriptionSlipData) => {
    if (patientChart) {
      const updatedConsultations = patientChart.consultations.map(c => {
        if (c.id === updatedSlip.consultationId) {
          return {
            ...c,
            rxDispenseStatus: 'DispensedExternally' as const,
            rxDispensedPharmacyName: updatedSlip.dispensedPharmacyName,
            rxDispensedPharmacistName: updatedSlip.dispensedPharmacistName,
            rxDispensedPharmacistPrc: updatedSlip.dispensedPharmacistPrc,
            rxDispensedReceiptNumber: updatedSlip.dispensedReceiptNumber,
            rxDispensedAt: updatedSlip.dispensedAt,
            rxDispenseNotes: updatedSlip.dispenseNotes,
          };
        }
        return c;
      });
      setPatientChart({ ...patientChart, consultations: updatedConsultations });
    }
    setSelectedRxSlip(updatedSlip);
  };

  const handleQueueCheckIn = (patient: ClinicPatient, visitType?: VisitType) => {
    if (isCheckingInRef.current || checkingInPatientId) return;
    setServiceModalPatient(patient);
    setSelectedVisitTypeIntent(visitType || 'RoutineCheckup');
  };

  const handleSelectService = (patient: ClinicPatient, visitType: VisitType) => {
    if (isCheckingInRef.current || checkingInPatientId) return;
    setServiceModalPatient(patient);
    setSelectedVisitTypeIntent(visitType);
  };

  const handleConfirmServiceCheckIn = async (payload: ServiceCheckInPayload) => {
    if (!serviceModalPatient || isCheckingInRef.current || checkingInPatientId) return;
    const patient = serviceModalPatient;
    isCheckingInRef.current = true;
    setCheckingInPatientId(patient.id);

    try {
      const [data, checkInErr] = await clinicService.checkInPatient({
        ...payload,
        queueDate: payload.queueDate || getManilaTodayStr(),
      });
      if (checkInErr) {
        throw checkInErr;
      }
      return data;
    } finally {
      isCheckingInRef.current = false;
      setCheckingInPatientId(null);
    }
  };

  const resolveActiveVisitForAction = (
    patient: ClinicPatient,
    serviceTitle: string,
    onProceed: (queueItemId: string | null, forceSeparateVisit?: boolean) => void
  ) => {
    const activeTickets = (patient.activeQueueTickets || []).filter(
      (t) => !['Completed', 'Cancelled', 'NoShow', 'DischargedNonDoctor', 'Diverted'].includes(t.status)
    );

    if (activeTickets.length === 0) {
      onProceed(null, false);
      return;
    }

    if (activeTickets.length === 1) {
      onProceed(activeTickets[0].id, false);
      return;
    }

    // >= 2 active tickets
    setTicketPickerState({
      visible: true,
      patient,
      tickets: activeTickets,
      serviceTitle,
      onSelect: (chosenTicket) => {
        setTicketPickerState(null);
        onProceed(chosenTicket.id, false);
      },
      onCreateNew: () => {
        setTicketPickerState(null);
        onProceed(null, true);
      },
    });
  };

  const handleStartConsultationAction = (
    patient: ClinicPatient,
    forcedProgram?: 'regular' | 'yakap'
  ) => {
    if (hasPhilHealthAccreditation && !forcedProgram) {
      setConsultationChoicePatient(patient);
      return;
    }
    setConsultationChoicePatient(null);

    const isYakap = forcedProgram === 'yakap';
    resolveActiveVisitForAction(patient, 'Doctor Consultation', (queueItemId, forceSeparateVisit) => {
      const shouldForceSeparate = parseBooleanRouteParam(forceSeparateVisit);
      navigation.navigate('Consultations', {
        queueId: queueItemId || undefined,
        queueItemId: queueItemId || undefined,
        patientId: patient.id,
        patientName: patient.fullName,
        directVisitMode: isYakap ? 'yakap' : 'regular',
        ...(shouldForceSeparate ? { forceSeparateVisit: true } : {}),
      });
      if (queueItemId) {
        notify.info('Resuming encounter in consultation workstation');
      }
    });
  };

  const openHealthScreeningForPatient = (
    patient: ClinicPatient,
    track: 'Regular' | 'YakapAvailment' = 'Regular'
  ) => {
    resolveActiveVisitForAction(patient, 'Health Screening', (queueItemId, forceSeparateVisit) => {
      writeActiveScreeningModalSession({
        patientId: patient.id,
        queueItemId,
        initialTrack: track,
        allowDuplicateActive: Boolean(forceSeparateVisit),
        updatedAt: Date.now(),
      });
      setHealthScreeningPatient(patient);
      setHealthScreeningQueueItemId(queueItemId);
      setHealthScreeningAllowDuplicateActive(Boolean(forceSeparateVisit));
      setHealthScreeningInitialTrack(track);
      setHealthScreeningModalVisible(true);
    });
  };

  const handleStartProfilingAction = (patient: ClinicPatient) => {
    openHealthScreeningForPatient(patient, 'Regular');
  };

  const handleRecordVitalsAction = (patient: ClinicPatient) => {
    resolveActiveVisitForAction(patient, 'Vitals Check', (queueItemId, forceSeparateVisit) => {
      setVitalsPatient(patient);
      setVitalsQueueItemId(queueItemId);
      setVitalsForceSeparateVisit(Boolean(forceSeparateVisit));
      setVitalsModalVisible(true);
    });
  };

  const handlePerformProcedureAction = (patient: ClinicPatient) => {
    resolveActiveVisitForAction(patient, 'Clinical Procedure', (queueItemId, forceSeparateVisit) => {
      handleOpenChart(patient, 'procedures', undefined, queueItemId, Boolean(forceSeparateVisit));
    });
  };

  const handleIssueClearanceAction = (patient: ClinicPatient) => {
    resolveActiveVisitForAction(patient, 'Medical Certificate', (queueItemId, forceSeparateVisit) => {
      setMedCertPatient(patient);
      setMedCertQueueItemId(queueItemId);
      setMedCertForceSeparateVisit(Boolean(forceSeparateVisit));
      setMedCertModalVisible(true);
    });
  };

  const handleVitalsRecorded = () => {
    setVitalsModalVisible(false);
    setVitalsPatient(null);
    setVitalsQueueItemId(null);
    setVitalsForceSeparateVisit(false);
    notify.success('Vitals recorded successfully');
    fetchPatients();
    if (chartVisible && selectedPatient) {
      void handleOpenChart(
        selectedPatient,
        activeChartTab,
        undefined,
        chartQueueItemId,
        chartForceSeparateVisit
      );
    }
  };

  const activeTotal = useMemo(() => {
    if (!totalCounts) return undefined;
    switch (filterMode) {
      case 'MY_PATIENTS':
        return totalCounts.myPatients;
      case 'STUDENTS':
        return totalCounts.students;
      case 'EMPLOYEES':
        return totalCounts.employees;
      case 'ALERTS':
        return totalCounts.alerts;
      case 'SENIOR_PWD':
        return totalCounts.seniorPwd;
      case 'ARCHIVED':
        return totalCounts.archivedCount;
      case 'ALL':
      default:
        return totalCounts.all;
    }
  }, [totalCounts, filterMode]);

  const filteredPatients = useMemo(() => patients ?? [], [patients]);

  const activeDemographicFilterCount = countActivePatientFilters(directoryFilters);
  const hasDemographicFilters = activeDemographicFilterCount > 0;
  const displayedPatients = filteredPatients;

  const handleUnarchivePatient = useCallback(async (patient: ClinicPatient) => {
    const [restored, err] = await clinicService.unarchivePatient(patient.id);
    if (err || !restored) {
      notify.error(err?.message || 'Unable to restore archived patient chart.');
      return;
    }
    notify.success(`Restored patient chart ${patient.patientCode}.`);
    void fetchPatients();
  }, [fetchPatients]);

  const handleClearDemographicFilters = () => {
    setDirectoryFilters(EMPTY_PATIENT_DIRECTORY_FILTERS);
  };

  const formatTabCount = useCallback((total: number | undefined): number | undefined => {
    return total;
  }, []);

  const isTable = effectiveViewMode === 'table';
  const itemHeight = isTable ? 64 : 270;
  const itemsPerRow = isTable ? 1 : isDesktop ? 2 : 1;

  const virtualWindow = useVirtualList({
    items: displayedPatients,
    itemHeight,
    viewportHeight,
    scrollY,
    listTopOffset,
    itemsPerRow,
    overscan: isTable ? 8 : 4,
  });

  const visibleCardRows = useMemo(() => {
    if (isTable) return [];
    const rows: Array<{ key: string; items: ClinicPatient[] }> = [];
    const slice = virtualWindow.visibleItems;
    const step = isDesktop ? 2 : 1;
    for (let i = 0; i < slice.length; i += step) {
      const pair = slice.slice(i, i + step);
      const globalRowIndex = Math.floor((virtualWindow.startIndex + i) / step);
      rows.push({
        key: `card-row-${globalRowIndex}-${pair[0].id}`,
        items: pair,
      });
    }
    return rows;
  }, [isTable, virtualWindow.visibleItems, virtualWindow.startIndex, isDesktop]);

  const handleResetFilters = () => {
    setSearchTerm('');
    setDebouncedSearchTerm('');
    setDirectoryFilters(EMPTY_PATIENT_DIRECTORY_FILTERS);
    handleFilterModeChange('ALL');
  };

  const handleSyncNow = async () => {
    setSyncingOffline(true);
    const report = await offlineSyncService.syncPendingOutbox({ force: true });
    setSyncingOffline(false);
    const synced = report.syncedPatients + report.syncedAttachments;
    const remaining = report.failedCount > 0 ? ` ${report.failedCount} still waiting.` : '';
    const rejected = report.deadCount > 0 ? ` ${report.deadCount} need attention.` : '';
    Alert.alert(
      synced > 0 ? 'Sync complete' : 'Nothing synced',
      `Synced ${report.syncedPatients} patient(s) and ${report.syncedAttachments} attachment(s).${remaining}${rejected}` +
        (report.errors.length > 0 ? `\n\n${report.errors.slice(0, 3).join('\n')}` : '')
    );
    fetchPatients();
  };

  const retryPatients = () => {
    setPatientsError(null);
    setLoading(true);
    fetchPatients().finally(() => setLoading(false));
  };

  const isSearchPending = searchTerm.trim() !== debouncedSearchTerm.trim();
  const showSkeleton = (loading || isSearchPending) && !refreshing;
  const isCenteredEmptyState =
    !showSkeleton && !(patientsError && patients === null) && displayedPatients.length === 0;

  return (
    <ResponsiveLayout
      headerTitle="Patients"
      actions={[
        {
          id: 'join-requests',
          label: joinRequests.length > 0 ? `Join Requests (${joinRequests.length})` : 'Join Requests',
          shortLabel: joinRequests.length > 0 ? `Requests (${joinRequests.length})` : 'Requests',
          icon: 'users' as const,
          variant: joinRequests.length > 0 ? ('secondary' as const) : ('outline' as const),
          onPress: () => setJoinRequestsModalVisible(true),
        },
        {
          id: 'register',
          label: 'New Patient',
          shortLabel: 'New Patient',
          icon: 'plus' as const,
          variant: 'primary' as const,
          primary: true,
          onPress: () => setRegisterVisible(true),
        },
      ]}
    >
      <ScrollView
        ref={scrollViewRef}
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          isCenteredEmptyState && styles.contentCenteredState,
        ]}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.primary]} />}
      >
      {joinRequests.length > 0 && (
        <View style={styles.joinRequestsBanner} testID="patients-join-requests-banner">
          <Icon name="users" size={theme.sizes.iconMd} color={theme.colors.primaryDark} />
          <View style={styles.offlineBannerText}>
            <ThemedText variant="bodyBold" color={theme.colors.primaryDark}>
              {joinRequests.length} pending clinic join {joinRequests.length === 1 ? 'request' : 'requests'}
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textSecondary}>
              Review Patient App membership requests and approve or decline clinic access.
            </ThemedText>
          </View>
          <Button
            title="Review"
            variant="primary"
            size="sm"
            onPress={() => setJoinRequestsModalVisible(true)}
          />
        </View>
      )}

      {/* Offline outbox sync banner */}
      {offlinePendingCount > 0 && (
        <View style={styles.offlineBanner}>
          <Icon name="wifi" size={theme.sizes.iconMd} color={theme.colors.warningText} />
          <View style={styles.offlineBannerText}>
            <ThemedText variant="bodyBold" color={theme.colors.warningText}>
              {offlinePendingCount} item{offlinePendingCount > 1 ? 's' : ''} waiting to sync
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.warningText}>
              Registrations and documents saved on this device are uploaded once the connection is back.
            </ThemedText>
          </View>
          <Button
            title={syncingOffline ? 'Syncing…' : 'Sync now'}
            variant="secondary"
            size="sm"
            icon="refresh"
            loading={syncingOffline}
            disabled={syncingOffline}
            onPress={handleSyncNow}
          />
        </View>
      )}

      {offlineFailedCount > 0 && (
        <View style={styles.offlineFailedBanner}>
          <Icon name="alert" size={theme.sizes.iconMd} color={theme.colors.emergencyText} />
          <View style={styles.offlineBannerText}>
            <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
              {offlineFailedCount} saved item{offlineFailedCount > 1 ? 's' : ''} could not be synced
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.emergencyText}>
              The server rejected them. Retry after fixing the cause, or discard them.
            </ThemedText>
          </View>
          <Button title="Retry" variant="secondary" size="sm" icon="refresh" onPress={() => offlineSyncService.retryFailed()} />
          <Button title="Discard" variant="secondary" size="sm" onPress={() => offlineSyncService.discardFailed()} />
        </View>
      )}

      {/* Search & Demographic Filters Toggle */}
      <TourTarget id="clinic.patients.workspace">
        <View style={styles.searchToolbarRow}>
        <SearchBar
          value={searchTerm}
          onChangeText={setSearchTerm}
          onClear={() => {
            setSearchTerm('');
            setDebouncedSearchTerm('');
          }}
          onSubmitEditing={() => {
            setDebouncedSearchTerm(searchTerm);
          }}
          placeholder="Search by name, code, phone, or ID"
          accessibilityLabel="Search patients by name, code, phone, or ID"
          size="md"
          rightSlot={
            canImportPatient ? (
              <Button
                variant="ghost"
                size="xs"
                icon="scan"
                iconOnly
                tooltip="Scan QR or enter share code"
                accessibilityLabel="Import patient share"
                onPress={() => navigation.navigate('ShareImport')}
              />
            ) : undefined
          }
          containerStyle={styles.searchInputFlex}
        />
        <View style={styles.filterTriggerWrap}>
          <Button
            testID="patients-demographic-filters-toggle"
            icon="filter"
            iconOnly
            variant={activeDemographicFilterCount > 0 ? 'primarySubtle' : 'secondary'}
            size="md"
            tooltip={
              activeDemographicFilterCount > 0
                ? `${activeDemographicFilterCount} active ${activeDemographicFilterCount === 1 ? 'filter' : 'filters'} — click to adjust`
                : 'Filter patients'
            }
            accessibilityLabel={
              activeDemographicFilterCount > 0
                ? `Filter patients (${activeDemographicFilterCount} active)`
                : 'Filter patients'
            }
            onPress={() => setFilterModalVisible(true)}
          />
          {activeDemographicFilterCount > 0 ? (
            <View
              style={styles.filterActiveBadge}
              pointerEvents="none"
              testID="patients-filter-active-indicator"
            >
              <ThemedText
                variant="captionBold"
                color={theme.colors.onPrimary}
                style={styles.filterActiveBadgeText}
                truncate={false}
              >
                {activeDemographicFilterCount}
              </ThemedText>
            </View>
          ) : null}
        </View>
        </View>
      </TourTarget>

      {/* Filters & Workstation View Switcher Toolbar */}
      <View style={styles.toolbarRow}>
        <View style={styles.toolbarTabs}>
          <Tabs<PatientFilter>
            variant="segmented"
            value={filterMode}
            onChange={handleFilterModeChange}
            options={([
              { value: 'ALL', label: 'All patients', count: totalCounts?.all },
              { value: 'MY_PATIENTS', label: 'My patients', count: totalCounts?.myPatients },
              { value: 'STUDENTS', label: 'Students', count: totalCounts?.students },
              { value: 'EMPLOYEES', label: 'Employees', count: totalCounts?.employees },
              {
                value: 'ALERTS',
                label: 'Alerts & allergies',
                count: totalCounts?.alerts,
                badgeVariant: (totalCounts?.alerts ?? 0) > 0 ? 'emergency' : undefined,
              },
              { value: 'SENIOR_PWD', label: 'Senior & PWD', count: totalCounts?.seniorPwd },
              { value: 'ARCHIVED', label: 'Archived', count: totalCounts?.archivedCount },
            ] as TabOption<PatientFilter>[]).filter(
              (opt) =>
                !(
                  (opt.value === 'STUDENTS' || opt.value === 'EMPLOYEES') &&
                  filterMode !== opt.value &&
                  totalCounts &&
                  opt.count === 0
                )
            )}
          />
        </View>

        {isDesktop ? (
          <View style={styles.toolbarRight}>
            <Tabs<PatientDirectoryViewMode>
              variant="segmented"
              value={viewMode}
              onChange={handleViewModeChange}
              options={[
                { value: 'cards', label: 'Cards view', icon: 'grid', iconOnly: true },
                { value: 'table', label: 'Compact table view', icon: 'list', iconOnly: true },
              ]}
            />
          </View>
        ) : null}
      </View>

      {showSkeleton ? (
        effectiveViewMode === 'table' ? (
          <Card style={styles.tableCard} testID="patients-loading-skeleton">
            <PatientDirectoryTableHeader compactActions={compactTableActions} />
            <View style={styles.tableSkeletonRows}>
              {Array.from({ length: 6 }).map((_, idx) => (
                <View key={idx} style={styles.tableSkeletonRow}>
                  <View style={styles.tableSkeletonIdentity}>
                    <Skeleton width={32} height={32} radius={theme.radii.full} />
                    <View style={styles.skeletonColStack}>
                      <Skeleton width="72%" height={14} radius={theme.radii.sm} />
                      <Skeleton width="46%" height={11} radius={theme.radii.sm} />
                    </View>
                  </View>
                  <View style={styles.tableSkeletonDemo}>
                    <Skeleton width="84%" height={13} radius={theme.radii.sm} />
                    <Skeleton width="58%" height={11} radius={theme.radii.sm} />
                  </View>
                  <View style={styles.tableSkeletonContact}>
                    <Skeleton width="66%" height={13} radius={theme.radii.sm} />
                    <Skeleton width="82%" height={11} radius={theme.radii.sm} />
                  </View>
                  <View style={styles.tableSkeletonFlags}>
                    <Skeleton width={76} height={22} radius={theme.radii.full} />
                  </View>
                  <View
                    style={[
                      styles.tableSkeletonActions,
                      compactTableActions && styles.tableSkeletonActionsCompact,
                    ]}
                  >
                    {compactTableActions ? (
                      <Skeleton width={32} height={32} radius={theme.radii.md} />
                    ) : (
                      <>
                        <Skeleton width={82} height={30} radius={theme.radii.md} />
                        <Skeleton width={88} height={30} radius={theme.radii.md} />
                        <Skeleton width={104} height={30} radius={theme.radii.md} />
                      </>
                    )}
                  </View>
                </View>
              ))}
            </View>
          </Card>
        ) : (
          <View style={styles.virtualListContainer} testID="patients-loading-skeleton">
            {Array.from({ length: isDesktop ? 3 : 4 }).map((_, rowIdx) => (
              <View
                key={rowIdx}
                style={isDesktop ? styles.cardRowDesktop : styles.cardRowMobile}
              >
                {Array.from({ length: isDesktop ? 2 : 1 }).map((__, colIdx) => (
                  <View
                    key={`${rowIdx}-${colIdx}`}
                    style={[
                      styles.patientSkeletonCard,
                      isDesktop && styles.patientSkeletonCardDesktop,
                    ]}
                  >
                    <View style={styles.patientSkeletonHeader}>
                      <Skeleton width={40} height={40} radius={theme.radii.full} />
                      <View style={styles.skeletonColStack}>
                        <View style={styles.patientSkeletonTitleRow}>
                          <Skeleton width="54%" height={15} radius={theme.radii.sm} />
                          <Skeleton width={92} height={18} radius={theme.radii.full} />
                        </View>
                        <Skeleton width="78%" height={12} radius={theme.radii.sm} />
                      </View>
                    </View>
                    <View style={styles.patientSkeletonMeta}>
                      <Skeleton width="42%" height={12} radius={theme.radii.sm} />
                      <Skeleton width="30%" height={20} radius={theme.radii.full} />
                    </View>
                    <View style={styles.patientSkeletonFooter}>
                      <Skeleton width="30%" height={34} radius={theme.radii.md} />
                      <Skeleton width="32%" height={34} radius={theme.radii.md} />
                      <Skeleton width="32%" height={34} radius={theme.radii.md} />
                    </View>
                  </View>
                ))}
              </View>
            ))}
          </View>
        )
      ) : patientsError && patients === null ? (
        <ErrorState title="Unable to load patients" message={patientsError} onRetry={retryPatients} />
      ) : displayedPatients.length === 0 && hasDemographicFilters && !searchTerm && filterMode === 'ALL' ? (
        <EmptyState
          icon="patients"
          title="No patients match these filters"
          description="Try adjusting your age range, sex, queue status, or coverage filters, or clear them to view all patients."
          actionTitle="Clear filters"
          onAction={handleClearDemographicFilters}
          secondaryActionTitle="Adjust filters"
          onSecondaryAction={() => setFilterModalVisible(true)}
          style={styles.emptyStateFill}
        />
      ) : displayedPatients.length === 0 ? (
        <EmptyState
          icon="patients"
          title={searchTerm || filterMode !== 'ALL' ? 'No patients match your search' : 'No patients registered yet'}
          description={
            searchTerm || filterMode !== 'ALL'
              ? 'Try a different name, code or filter.'
              : 'Register the first patient to start building the clinic registry.'
          }
          actionTitle={searchTerm || filterMode !== 'ALL' ? 'Clear search & filters' : 'Register patient'}
          onAction={searchTerm || filterMode !== 'ALL' ? handleResetFilters : () => setRegisterVisible(true)}
          style={styles.emptyStateFill}
        />
      ) : effectiveViewMode === 'table' ? (
        <Card style={styles.tableCard}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={[
              styles.tableScrollContent,
              isDesktop && styles.tableScrollContentFit,
            ]}
          >
            <View
              style={[styles.tableInner, isDesktop && styles.tableInnerFit]}
              onLayout={(e) => {
                const layoutY = e.nativeEvent.layout.y;
                if (layoutY > 0 && Math.abs(layoutY - listTopOffset) > 10) {
                  setListTopOffset(layoutY);
                }
              }}
            >
              <PatientDirectoryTableHeader compactActions={compactTableActions} />
              {virtualWindow.paddingTop > 0 && (
                <View style={{ height: virtualWindow.paddingTop, width: '100%' }} />
              )}
              {virtualWindow.visibleItems.map((item) => (
                <PatientDirectoryCard
                  key={item.id}
                  patient={item}
                  mode="table"
                  compactActions={compactTableActions}
                  checkingIn={checkingInPatientId === item.id}
                  disableCheckIn={!!checkingInPatientId}
                  onOpenChart={(p) => handleOpenChart(p)}
                  onEditDemographics={handleOpenEditDemographics}
                  onOpenPhilHealth={handleOpenPhilHealthProfile}
                  onScheduleVisit={(p) => setScheduleModalPatient(p)}
                  onBookAppointment={(p) => setScheduleModalPatient(p)}
                  onQueuePatient={handleQueueCheckIn}
                  onAddToQueue={handleQueueCheckIn}
                  onSelectService={handleSelectService}
                  onStartConsultation={handleStartConsultationAction}
                  onStartHealthScreening={handleStartProfilingAction}
                  onStartProfiling={handleStartProfilingAction}
                  onRecordVitals={handleRecordVitalsAction}
                  onPerformProcedure={handlePerformProcedureAction}
                  onIssueClearance={handleIssueClearanceAction}
                  onArchivePatient={canImportPatient ? (p) => setArchiveModalPatient(p) : undefined}
                  onUnarchivePatient={canImportPatient ? handleUnarchivePatient : undefined}
                  onMergePatient={canImportPatient ? (p) => setMergeModalPatient(p) : undefined}
                  onUnlinkCloudAccount={canUnlinkCloudAccount ? (p) => setUnlinkModalPatient(p) : undefined}
                  onReviewPendingVerification={canImportPatient ? (p) => setVerifyPendingModalPatient(p) : undefined}
                  hasPhilHealthAccreditation={hasPhilHealthAccreditation}
                />
              ))}
              {virtualWindow.paddingBottom > 0 && (
                <View style={{ height: virtualWindow.paddingBottom, width: '100%' }} />
              )}
            </View>
          </ScrollView>
        </Card>
      ) : (
        <View
          style={styles.virtualListContainer}
          onLayout={(e) => {
            const layoutY = e.nativeEvent.layout.y;
            if (layoutY > 0 && Math.abs(layoutY - listTopOffset) > 10) {
              setListTopOffset(layoutY);
            }
          }}
        >
          {virtualWindow.paddingTop > 0 && (
            <View style={{ height: virtualWindow.paddingTop, width: '100%' }} />
          )}
          {visibleCardRows.map((row) => (
            <View
              key={row.key}
              style={isDesktop ? styles.cardRowDesktop : styles.cardRowMobile}
            >
              {row.items.map((item) => (
                <PatientDirectoryCard
                  key={item.id}
                  patient={item}
                  mode="card"
                  isDesktopGrid={isDesktop}
                  checkingIn={checkingInPatientId === item.id}
                  disableCheckIn={!!checkingInPatientId}
                  onOpenChart={(p) => handleOpenChart(p)}
                  onEditDemographics={handleOpenEditDemographics}
                  onOpenPhilHealth={handleOpenPhilHealthProfile}
                  onScheduleVisit={(p) => setScheduleModalPatient(p)}
                  onBookAppointment={(p) => setScheduleModalPatient(p)}
                  onQueuePatient={handleQueueCheckIn}
                  onAddToQueue={handleQueueCheckIn}
                  onSelectService={handleSelectService}
                  onStartConsultation={handleStartConsultationAction}
                  onStartHealthScreening={handleStartProfilingAction}
                  onStartProfiling={handleStartProfilingAction}
                  onRecordVitals={handleRecordVitalsAction}
                  onPerformProcedure={handlePerformProcedureAction}
                  onIssueClearance={handleIssueClearanceAction}
                  onArchivePatient={canImportPatient ? (p) => setArchiveModalPatient(p) : undefined}
                  onUnarchivePatient={canImportPatient ? handleUnarchivePatient : undefined}
                  onMergePatient={canImportPatient ? (p) => setMergeModalPatient(p) : undefined}
                  onUnlinkCloudAccount={canUnlinkCloudAccount ? (p) => setUnlinkModalPatient(p) : undefined}
                  onReviewPendingVerification={canImportPatient ? (p) => setVerifyPendingModalPatient(p) : undefined}
                  hasPhilHealthAccreditation={hasPhilHealthAccreditation}
                />
              ))}
              {isDesktop && row.items.length === 1 && (
                <View style={styles.cardRowPlaceholder} />
              )}
            </View>
          ))}
          {virtualWindow.paddingBottom > 0 && (
            <View style={{ height: virtualWindow.paddingBottom, width: '100%' }} />
          )}
        </View>
      )}

      {/* Infinite Scroll Load More Footer */}
      {!showSkeleton && patients && patients.length > 0 && (
        <View style={styles.infiniteScrollFooter}>
          {loadingMore ? (
            <View style={styles.loadingMoreRow}>
              <ActivityIndicator size="small" color={theme.colors.primary} />
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Loading more patients (50 at a time)...
              </ThemedText>
            </View>
          ) : hasMore ? (
            <View style={{ alignItems: 'center', gap: 8 }}>
              <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.endOfListText}>
                Showing {patients.length} of {activeTotal ?? patients.length} {activeTotal === 1 ? 'patient' : 'patients'}
              </ThemedText>
              <Button
                title="Load more patients"
                variant="ghost"
                size="sm"
                icon="chevronDown"
                onPress={loadMorePatients}
              />
            </View>
          ) : hasDemographicFilters ? (
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.endOfListText}>
              Showing all {filteredPatients.length} matching {filteredPatients.length === 1 ? 'patient' : 'patients'}
            </ThemedText>
          ) : (
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.endOfListText}>
              All {filteredPatients.length} {filteredPatients.length === 1 ? 'patient' : 'patients'} loaded
            </ThemedText>
          )}
        </View>
      )}

      {/* Patient Filter Dialog (Server-Side Age range, Sex, Queue status, Coverage) */}
      <PatientFilterModal
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        value={directoryFilters}
        onApply={setDirectoryFilters}
        sexOptions={sexOptions}
        patients={filteredPatients}
        totalUnfilteredCount={activeTotal}
        onFetchMatchCount={fetchFilterPreviewCount}
      />

      {/* Register Patient Modal */}
      <Modal
        visible={registerVisible}
        onClose={savingPatient ? undefined : () => setRegisterVisible(false)}
        title="Register Patient"
        subtitle="Add a new patient record"
        maxWidth={680}
        backdropDismissible={!savingPatient}
        footer={
          <View style={styles.registerModalFooter}>
            <Button
              title="Cancel"
              variant="ghost"
              size="md"
              disabled={savingPatient}
              onPress={() => setRegisterVisible(false)}
            />
            <View style={styles.dualActionRow}>
              <Button
                title="Save Patient"
                variant="secondary"
                size="md"
                disabled={savingPatient}
                onPress={() => handleRegisterPatient({ sendToTriage: false })}
                style={styles.dualActionBtn}
              />
              <Button
                title="Register & Queue"
                variant="primary"
                size="md"
                icon="ticketPlus"
                loading={savingPatient}
                disabled={savingPatient}
                onPress={() => handleRegisterPatient({ sendToTriage: true })}
                style={styles.dualActionBtn}
              />
            </View>
          </View>
        }
      >
        <View style={styles.registerFormContent}>
          {/* Debounced Duplicate Detection Banner */}
          <DebouncedDuplicateChecker
            firstName={formFirstName}
            lastName={formLastName}
            dateOfBirth={formDob}
            contactNumber={formPhone}
            onSelectDuplicate={handleViewExistingPatient}
            onSelectExistingPatient={handleViewExistingPatient}
          />

          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
            Basic Information
          </ThemedText>

          <View style={isCompact ? styles.formRowStacked : styles.formRow}>
            <View style={styles.formFieldCol}>
              <Input
                label="Patient Code"
                placeholder="Auto-generated if left blank"
                value={formPatientCode}
                onChangeText={(val) => {
                  setFormPatientCode(val);
                  clearFieldError('patientCode');
                }}
                error={formFieldErrors.patientCode}
              />
            </View>
          </View>

          <View style={isCompact ? styles.formRowStacked : styles.formRow}>
            <View style={styles.formFieldCol}>
              <Input
                label="First Name"
                required
                placeholder="e.g. Maria"
                value={formFirstName}
                onChangeText={(val) => {
                  setFormFirstName(val);
                  clearFieldError('firstName');
                }}
                error={formFieldErrors.firstName}
              />
            </View>
            <View style={styles.formFieldCol}>
              <Input
                label="Middle Name"
                placeholder="e.g. Delos"
                value={formMiddleName}
                onChangeText={(val) => {
                  setFormMiddleName(val);
                  clearFieldError('middleName');
                }}
                error={formFieldErrors.middleName}
              />
            </View>
          </View>

          <View style={isCompact ? styles.formRowStacked : styles.formRow}>
            <View style={styles.formFieldCol}>
              <Input
                label="Last Name"
                required
                placeholder="e.g. Santos"
                value={formLastName}
                onChangeText={(val) => {
                  setFormLastName(val);
                  clearFieldError('lastName');
                }}
                error={formFieldErrors.lastName}
              />
            </View>
            <View style={styles.formFieldCol}>
              <Input
                label="Suffix"
                placeholder="e.g. Jr., Sr., III"
                value={formSuffix}
                onChangeText={(val) => {
                  setFormSuffix(val);
                  clearFieldError('suffix');
                }}
                error={formFieldErrors.suffix}
              />
            </View>
          </View>

          <View style={isCompact ? styles.formRowStacked : styles.formRow}>
            <View style={styles.formFieldCol}>
              <ValidatedDateInput
                label="Date of Birth"
                required
                value={formDob}
                onChangeText={(val) => {
                  setFormDob(val);
                  clearFieldError('dateOfBirth');
                  clearFieldError('dob');
                }}
                boundaryMode="pastOrToday"
                placeholder="YYYY-MM-DD"
                error={formFieldErrors.dateOfBirth || formFieldErrors.dob}
              />
            </View>
            <View style={styles.formFieldCol}>
              <BloodTypeSelect
                value={formBloodType}
                onChange={setFormBloodType}
              />
            </View>
          </View>

          {/* Biological Sex & Gender Identity Side-by-Side */}
          <View style={isCompact ? styles.formRowStacked : styles.formRow}>
            <View style={styles.demographicFieldCol}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.demographicFieldLabel}>
                Sex<ThemedText variant="captionBold" color={theme.colors.emergency}> *</ThemedText>
              </ThemedText>
              <View style={styles.wrappingPillRow}>
                {sexOptions.map((sex) => {
                  const isSelected = formSex === sex;
                  return (
                    <Chip
                      key={sex}
                      label={sex}
                      selected={isSelected}
                      tone="primary"
                      size="md"
                      role="radio"
                      accessibilityRole="radio"
                      accessibilityLabel={`Sex: ${sex}`}
                      onPress={() => setFormSex(sex)}
                    />
                  );
                })}
              </View>
            </View>
            <View style={styles.demographicFieldCol}>
              <Select
                label="Gender Identity"
                placeholder="Select gender identity"
                value={formGenderIdentity}
                options={genderIdentitySelectOptions}
                onSelect={setFormGenderIdentity}
                allowClear
                allowCustom
                modalTitle="Select Gender Identity"
              />
            </View>
          </View>

          {/* Civil Status Selector */}
          <View style={styles.demographicFieldGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.demographicFieldLabel}>
              Civil Status
            </ThemedText>
            <View style={styles.wrappingPillRow}>
              {civilStatusOptions.map((status) => {
                const isSelected = formCivilStatus === status;
                return (
                  <Chip
                    key={status}
                    label={status}
                    selected={isSelected}
                    tone="primary"
                    size="md"
                    role="radio"
                    accessibilityRole="radio"
                    accessibilityLabel={`Civil Status: ${status}`}
                    onPress={() => setFormCivilStatus(status)}
                  />
                );
              })}
            </View>
          </View>

          {/* Contact & Address Section */}
          <View style={styles.registerSectionDivider} />
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
            Contact & Address
          </ThemedText>

          <View style={isCompact ? styles.formRowStacked : styles.formRow}>
            <View style={styles.formFieldCol}>
              <Input
                label="Contact Phone"
                required
                placeholder="0917-123-4567"
                value={formPhone}
                onChangeText={(val) => {
                  setFormPhone(val);
                  clearFieldError('contactNumber');
                  clearFieldError('phone');
                }}
                error={formFieldErrors.contactNumber || formFieldErrors.phone}
              />
            </View>
            <View style={styles.formFieldCol}>
              <Input
                label="Email Address"
                placeholder="patient@example.com"
                value={formEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                onChangeText={(val) => {
                  setFormEmail(val);
                  clearFieldError('email');
                }}
                error={formFieldErrors.email}
              />
            </View>
          </View>

          {/* Home Address */}
          <PsgcAddressSelector
            value={formAddress}
            onChange={setFormAddress}
          />

          {/* Secondary Address (Dynamic Custom Fields) */}
          {secondaryAddressCustomFields.length > 0 && (
            <View style={styles.registerCustomFieldGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
                Secondary Address
              </ThemedText>
              <DynamicCustomFieldsRenderer
                fields={secondaryAddressCustomFields}
                values={dynamicFieldValues}
                onChange={(key, val) => {
                  setDynamicFieldValues((prev) => ({ ...prev, [key]: val }));
                  setDynamicFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next[key];
                    return next;
                  });
                }}
                errors={dynamicFieldErrors}
                staticValues={{
                  sex: formSex,
                  civilStatus: formCivilStatus,
                  dateOfBirth: formDob,
                }}
              />
            </View>
          )}

          {/* Guardian & Government IDs */}
          <View style={styles.registerSectionDivider} />
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
            Guardian & Government IDs
          </ThemedText>

          <GuardianSection
            guardian={formGuardian}
            onChange={setFormGuardian}
            patientDateOfBirth={formDob}
            errors={formGuardianErrors}
            onClearError={clearFormGuardianError}
            onPinValidityChange={setIsGuardianPinValid}
          />

          {/* Emergency Contact (Dynamic Custom Fields) */}
          {emergencyCustomFields.length > 0 && (
            <View style={styles.registerCustomFieldGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
                Emergency Contact
              </ThemedText>
              <DynamicCustomFieldsRenderer
                fields={emergencyCustomFields}
                values={dynamicFieldValues}
                onChange={(key, val) => {
                  setDynamicFieldValues((prev) => ({ ...prev, [key]: val }));
                  setDynamicFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next[key];
                    return next;
                  });
                }}
                errors={dynamicFieldErrors}
                staticValues={{
                  sex: formSex,
                  civilStatus: formCivilStatus,
                  dateOfBirth: formDob,
                }}
              />
            </View>
          )}

          {/* Government IDs (PhilHealth membership is managed via Manage PhilHealth) */}
          <View style={isCompact ? styles.formRowStacked : styles.formRow}>
            {isSenior && (
              <View style={styles.formFieldCol}>
                <Input
                  label="Senior Citizen ID"
                  placeholder="e.g. SC-2026-00418"
                  value={formSeniorId}
                  onChangeText={setFormSeniorId}
                />
              </View>
            )}
            <View style={styles.formFieldCol}>
              <Input
                label="PWD ID"
                placeholder="e.g. PWD-2026-00821"
                value={formPwdId}
                onChangeText={setFormPwdId}
              />
            </View>
          </View>

          {/* Additional Custom Fields */}
          {otherCustomFields.length > 0 && (
            <View style={styles.registerCustomFieldGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
                Additional Details
              </ThemedText>
              <DynamicCustomFieldsRenderer
                fields={otherCustomFields}
                values={dynamicFieldValues}
                onChange={(key, val) => {
                  setDynamicFieldValues((prev) => ({ ...prev, [key]: val }));
                  setDynamicFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next[key];
                    return next;
                  });
                }}
                errors={dynamicFieldErrors}
                staticValues={{
                  sex: formSex,
                  civilStatus: formCivilStatus,
                  dateOfBirth: formDob,
                }}
              />
            </View>
          )}

          {/* Clinical Summary (Optional) */}
          <View style={styles.registerSectionDivider} />
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
            Clinical Summary (Optional)
          </ThemedText>

          {/* Known Allergies */}
          <View style={styles.allergySectionCard}>
            <View style={styles.allergySectionHeader}>
              <View style={styles.allergySectionTitleRow}>
                <Icon name="emergency" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Known Allergies
                </ThemedText>
              </View>
              <Button
                title="Add Allergy"
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={() => setAllergyModalVisible(true)}
              />
            </View>

            <AllergyPillList
              allergies={structuredAllergies}
              onRemove={(index) => {
                setStructuredAllergies((prev) => prev.filter((_, i) => i !== index));
              }}
            />
          </View>

          {/* Past Medical History & Chronic Conditions */}
          <View style={styles.allergySectionCard}>
            <View style={styles.sectionHeaderBetween}>
              <View style={styles.sectionHeaderLeft}>
                <Icon name="medical" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Medical History & Chronic Conditions
                </ThemedText>
              </View>
              <Button
                title="Add Condition"
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={() => setMedicalHistoryModalVisible(true)}
              />
            </View>

            {/* Quick Chips Row */}
            <View style={styles.quickChipsRow}>
              {PHILHEALTH_QUICK_CONDITIONS.map((qc) => {
                const isSelected = formMedicalHistories.some(
                  (c) =>
                    c.philHealthMdiseaseCode === qc.code ||
                    c.conditionTitle.trim().toLowerCase() === qc.title.trim().toLowerCase()
                );
                return (
                  <Chip
                    key={qc.code}
                    label={qc.label}
                    selected={isSelected}
                    tone="primary"
                    size="md"
                    rightIcon={isSelected ? 'check' : undefined}
                    onPress={() => toggleQuickCondition(qc.code, qc.title)}
                  />
                );
              })}
            </View>

            {additionalFormConditions.length > 0 && (
              <View style={styles.additionalConditionsWrap}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.additionalConditionsLabel}>
                  Other Recorded Conditions
                </ThemedText>
                <MedicalHistoryPillList
                  items={additionalFormConditions}
                  onRemove={(index) => {
                    const target = additionalFormConditions[index];
                    setFormMedicalHistories((prev) => prev.filter((item) => item !== target));
                  }}
                />
              </View>
            )}

            {formMedicalHistories.length === 0 && (
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                No chronic conditions recorded.
              </ThemedText>
            )}
          </View>

          {/* Clinical & Safety Alerts */}
          <ClinicalAlertsSection
            alerts={formAlerts}
            onChangeAlerts={setFormAlerts}
          />

          {/* Queue Assignment (Optional) */}
          <View style={styles.registerSectionDivider} />
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.registerSectionHeader}>
            Queue Assignment (Optional)
          </ThemedText>

          <View style={styles.triageRoutingBox}>
            <QueueRoutingSelector
              selectedDoctorId={formTriageDoctorId}
              onSelectDoctor={setFormTriageDoctorId}
              selectedRoomId={formTriageRoomId}
              onSelectRoom={setFormTriageRoomId}
              activeDoctors={activeDoctors}
              activeRooms={activeRooms}
              formatStaffName={formatStaffName}
            />
            <Input
              label="Reason for Visit"
              placeholder="e.g. Fever for 3 days, cough and sore throat"
              value={formChiefComplaint}
              onChangeText={setFormChiefComplaint}
            />
          </View>
        </View>
      </Modal>

      {/* Duplicate Patient Warning Modal Safeguard */}
      <DuplicatePatientWarningModal
        visible={duplicateWarningVisible}
        matches={detectedDuplicates}
        onUseExistingProfile={handleUseExistingProfile}
        onCreateNewProfileAnyway={handleCreateProfileAnyway}
        onClose={handleCloseDuplicateWarning}
        isRegistering={savingPatient}
      />

      {/* Structured Allergy Intake Sub-Modal */}
      <StructuredAllergyIntakeModal
        visible={allergyModalVisible}
        onClose={() => setAllergyModalVisible(false)}
        allergies={structuredAllergies}
        onChange={setStructuredAllergies}
      />

      {/* Structured Medical History Intake Sub-Modal */}
      <StructuredMedicalHistoryModal
        visible={medicalHistoryModalVisible}
        onClose={() => setMedicalHistoryModalVisible(false)}
        conditions={formMedicalHistories}
        onChange={setFormMedicalHistories}
      />

      {/* Patient Longitudinal Chart Workstation Modal */}
      <PatientChartModal
        visible={chartVisible}
        patient={selectedPatient}
        queueItemId={chartQueueItemId}
        allowDuplicateActive={chartForceSeparateVisit}
        patientChart={patientChart}
        loadingChart={loadingChart}
        chartError={chartError}
        patientAttachments={patientAttachments}
        initialTab={activeChartTab}
        activeTab={activeChartTab}
        initialVitalsSection={vitalsSection}
        focusToothNumber={focusToothNumber}
        onTabChange={handleChartTabChange}
        onPressRecordVitals={
          selectedPatient ? () => handleRecordVitalsAction(selectedPatient) : undefined
        }
        onClose={handleCloseChart}
        onPressUnlinkCloudAccount={
          canUnlinkCloudAccount &&
          selectedPatient &&
          !selectedPatient.isArchived &&
          isPatientCloudAccountLinked(selectedPatient)
            ? () => setUnlinkModalPatient(selectedPatient)
            : undefined
        }
        onRefreshChart={() =>
          selectedPatient
            ? handleOpenChart(selectedPatient, activeChartTab, undefined, chartQueueItemId, chartForceSeparateVisit)
            : Promise.resolve()
        }
        onViewPrescriptionSlip={handleViewPrescriptionSlip}
        onOpenExternalDispense={handleOpenExternalDispense}
        onResumeDraftConsultation={(consultation) => {
          if (!selectedPatient) return;
          handleCloseChart();
          navigation.navigate('Consultations', {
            consultationId: consultation.id,
            queueId: consultation.queueItemId ?? undefined,
            queueItemId: consultation.queueItemId ?? undefined,
            patientId: selectedPatient.id,
            patientName: selectedPatient.fullName,
            directVisitMode: consultation.isYakapEligible ? 'yakap' : 'regular',
          });
          notify.info('Opening in-progress encounter in consultation workstation');
        }}
        onViewLabSlip={handleViewSlip}
        onAttachExternalResult={handleOpenAttach}
        onUploadDocument={() => setUploadDocModalVisible(true)}
        onVerifyAttachment={handleVerifyAttachment}
        onDownloadAttachment={handleDownloadAttachment}
        onAdministerVaccine={async (payload) => {
          if (!selectedPatient) return;
          const [, err] = await clinicService.administerVaccine(selectedPatient.id, payload);
          if (err) {
            notify.error(err.message || 'Could not record vaccine administration.');
            throw new Error(err.message || 'Could not record vaccine administration.');
          } else {
            notify.success('Vaccine administration recorded.');
            handleOpenChart(selectedPatient, activeChartTab);
          }
        }}
        onRecordHistoricalVaccine={async (payload) => {
          if (!selectedPatient) return;
          const [, err] = await clinicService.recordHistoricalImmunization(selectedPatient.id, payload);
          if (err) {
            notify.error(err.message || 'Could not record historical immunization.');
            throw new Error(err.message || 'Could not record historical immunization.');
          } else {
            notify.success('Historical immunization added.');
            handleOpenChart(selectedPatient, activeChartTab);
          }
        }}
        onRecordAefi={async (immId, payload) => {
          if (!selectedPatient) return;
          const [, err] = await clinicService.recordImmunizationAefi(selectedPatient.id, immId, payload);
          if (err) {
            notify.error(err.message || 'Could not record adverse reaction.');
            throw new Error(err.message || 'Could not record adverse reaction.');
          } else {
            notify.success('Adverse event (AEFI) recorded.');
            handleOpenChart(selectedPatient, activeChartTab);
          }
        }}
        onPatientUpdated={handlePatientDemographicsSaved}
      />

      {/* Edit Patient Modal */}
      <EditPatientModal
        visible={editPatientModalVisible}
        patient={patientToEdit}
        onClose={() => {
          setEditPatientModalVisible(false);
          setPatientToEdit(null);
        }}
        onSaved={handlePatientDemographicsSaved}
        onSelectExistingPatient={handleViewExistingPatient}
      />

      {/* Lab Order Slip Modal with Verifiable QR Code & Upload Token */}
      <Modal raw visible={slipModalVisible} transparent animationType="slide" onClose={() => setSlipModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxWidth: 560 }]}>
            <View style={styles.slipHeader}>
              <ThemedText style={styles.slipClinicName}>{selectedSlip?.clinicName}</ThemedText>
              <ThemedText style={styles.slipClinicMeta}>{selectedSlip?.clinicAddress}</ThemedText>
              <ThemedText style={styles.slipClinicMeta}>{selectedSlip?.clinicContact}</ThemedText>
              <View style={styles.slipDivider} />
              <ThemedText style={styles.slipTitle}>OFFICIAL LABORATORY REQUISITION SLIP</ThemedText>
              <ThemedText style={styles.slipOrderNo}>Order: {selectedSlip?.orderNumber}</ThemedText>
            </View>

            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12 }}>
              {/* Doctor & Patient Info */}
              <View style={styles.slipSectionBox}>
                <ThemedText style={styles.slipSectionHeading}>Attending Physician</ThemedText>
                <ThemedText style={styles.slipBodyText}>Doctor: {selectedSlip?.doctorName}</ThemedText>
                <ThemedText style={styles.slipBodyText}>PRC License: {selectedSlip?.doctorPrcLicense}</ThemedText>
              </View>

              <View style={styles.slipSectionBox}>
                <ThemedText style={styles.slipSectionHeading}>Patient Information</ThemedText>
                <ThemedText style={styles.slipBodyText}>Patient: {selectedSlip?.patientName}</ThemedText>
                <ThemedText style={styles.slipBodyText}>Age/Sex: {selectedSlip?.patientAge}y • {selectedSlip?.patientGender}</ThemedText>
                {selectedSlip?.philHealthNumber && (
                  <ThemedText style={styles.slipBodyText}>PhilHealth PIN: {selectedSlip.philHealthNumber}</ThemedText>
                )}
                {selectedSlip?.clinicalDiagnosis && (
                  <ThemedText style={styles.slipBodyText}>
                    Diagnosis: {stripMarkdownSingleLine(selectedSlip.clinicalDiagnosis)}
                  </ThemedText>
                )}
              </View>

              {/* Tests Requested */}
              <View style={styles.slipSectionBox}>
                <ThemedText style={styles.slipSectionHeading}>Requested Diagnostic Tests</ThemedText>
                {selectedSlip?.items?.map((item, i) => (
                  <View key={i} style={styles.slipTestRow}>
                    <ThemedText style={styles.slipTestName}>• {item.testName}</ThemedText>
                    <ThemedText style={styles.slipTestCat}>({item.category})</ThemedText>
                  </View>
                ))}
              </View>

              {/* Interoperability QR Code & Public Token Portal */}
              <View style={styles.slipQrBox}>
                <ThemedText style={styles.slipQrTitle}>Universal Patient Choice (Dual-Path)</ThemedText>
                <ThemedText style={styles.slipQrHelp}>
                  Present this digital slip to ANY laboratory (whether or not it uses Clinic EZ).
                </ThemedText>
                <View style={styles.qrPlaceholder}>
                  <ThemedText style={styles.qrCodeText}>[ VERIFIABLE QR CODE ]</ThemedText>
                  <ThemedText style={styles.qrPayloadText}>{selectedSlip?.qrPayload}</ThemedText>
                </View>
                <ThemedText style={styles.uploadUrlNotice}>
                  External Lab Upload Link: {selectedSlip?.publicUploadUrl}
                </ThemedText>
              </View>
            </ScrollView>

            {(() => {
              const slipEmail = selectedSlip?.patientEmail ?? selectedPatient?.email ?? null;
              const hasSlipEmail = hasPatientEmailOnFile(slipEmail);
              const emailKey = `patients-email-lab-slip-${selectedSlip?.orderId ?? ''}`;
              return (
                <>
                  {!hasSlipEmail ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: theme.spacing.sm,
                        backgroundColor: theme.colors.warningBg,
                        borderColor: theme.colors.warningBorder,
                        borderWidth: theme.sizes.borderWidth,
                        borderRadius: theme.radii.md,
                        padding: theme.spacing.sm,
                        marginTop: theme.spacing.sm,
                      }}
                      testID="patients-lab-slip-no-email-notice"
                    >
                      <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                      <ThemedText variant="caption" color={theme.colors.warningText} style={{ flex: 1 }}>
                        {NO_PATIENT_EMAIL_NOTICE}
                      </ThemedText>
                    </View>
                  ) : null}

                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10, marginTop: 12 }}>
                    {selectedSlip?.orderId && (
                      <>
                        <Button
                          title="Send Copy via Email"
                          variant="ghost"
                          size="md"
                          icon="mail"
                          testID="email-lab-slip-modal-btn"
                          loading={isDocEmailBusy(emailKey)}
                          disabled={!hasSlipEmail || isDocEmailBusy(emailKey)}
                          tooltip={!hasSlipEmail ? NO_PATIENT_EMAIL_TOOLTIP : undefined}
                          onPress={() => {
                            void runDocEmailAction(emailKey, async () => {
                              const [res, err] = await clinicService.emailLabOrderDocument(selectedSlip.orderId, {
                                documentKind: 'Requisition',
                              });
                              if (err || !res) {
                                notify.error(err?.message || 'Failed to queue laboratory requisition email.');
                                return;
                              }
                              announceEmailQueued(res, notifications?.scheduleFastCheck);
                            });
                          }}
                        />
                        <Button
                          title="Download Official Requisition PDF"
                          variant="success"
                          size="md"
                          icon="download"
                          onPress={async () => {
                            const url = clinicService.getLabOrderSlipPdfUrl(selectedSlip.orderId);
                            try {
                              if (!(await openDocument(url))) throw new Error('Could not open the document');
                            } catch {
                              Alert.alert('Download Error', 'Could not open requisition slip PDF. Please check connection and try again.');
                            }
                          }}
                        />
                      </>
                    )}
                    <Button
                      title="Close"
                      variant="secondary"
                      size="md"
                      onPress={() => setSlipModalVisible(false)}
                    />
                  </View>
                </>
              );
            })()}
          </View>
        </View>
      </Modal>

      {/* Attach External Lab Result Modal (Path B) */}
      <Modal raw visible={attachModalVisible} transparent animationType="slide" onClose={() => setAttachModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxWidth: 480 }]}>
            <View style={styles.modalHeader}>
              <ThemedText style={styles.modalTitle}>Attach External Lab Result (Path B)</ThemedText>
              <Button
                variant="ghost"
                size="sm"
                icon="close"
                iconOnly
                accessibilityLabel="Close"
                onPress={() => setAttachModalVisible(false)}
              />
            </View>
            <ThemedText style={styles.modalSub}>
              Attach test reports from outside diagnostic centers to complete the electronic health record.
            </ThemedText>

            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ gap: 12, paddingVertical: 4 }}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
            >
              <Input
                label="Diagnostic Laboratory Name"
                required
                value={externalLabName}
                onChangeText={setExternalLabName}
                placeholder="Laboratory name"
              />

              <View>
                <ThemedText style={styles.inputLabel}>Result File Attachment * (PDF, JPEG, PNG)</ThemedText>
                {pickedExternalFile ? (
                  <View style={{ gap: 6 }}>
                    <View style={styles.pickedFileBox}>
                      <View style={styles.pickedFileInfo}>
                        <Icon
                          name={externalFileType === 'PDF' ? 'file' : 'camera'}
                          size={theme.sizes.iconMd}
                          color={theme.colors.primary}
                        />
                        <View style={{ flex: 1 }}>
                          <ThemedText variant="captionBold" color={theme.colors.text} numberOfLines={1}>
                            {pickedExternalFile.name}
                          </ThemedText>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {pickedExternalFile.size ? `${(pickedExternalFile.size / 1024).toFixed(1)} KB • ` : ''}
                            Ready to attach
                          </ThemedText>
                        </View>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <Button
                          title="Change"
                          variant="secondary"
                          size="xs"
                          onPress={handlePickExternalFile}
                          disabled={pickingExternalFile || attaching}
                        />
                        <Button
                          title="Clear"
                          variant="dangerOutline"
                          size="xs"
                          onPress={() => setPickedExternalFile(null)}
                          disabled={attaching}
                        />
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
                      <ThemedText style={{ fontSize: theme.fontSizes.xs, color: theme.colors.textSecondary }}>
                        Document Format:
                      </ThemedText>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        {(['PDF', 'Photo'] as const).map(fmt => (
                          <Chip
                            key={fmt}
                            label={fmt === 'PDF' ? 'Official PDF' : 'Scanned Photo'}
                            selected={externalFileType === fmt}
                            tone="info"
                            size="sm"
                            onPress={() => setExternalFileType(fmt)}
                          />
                        ))}
                      </View>
                    </View>
                  </View>
                ) : (
                  <Button
                    title={pickingExternalFile ? 'Opening File Browser...' : 'Select Result Document (PDF / Photo)'}
                    variant="secondary"
                    size="md"
                    icon="upload"
                    onPress={handlePickExternalFile}
                    disabled={pickingExternalFile || attaching}
                  />
                )}
              </View>

              <Input
                label="Staff Review Notes"
                value={externalNotes}
                onChangeText={setExternalNotes}
                placeholder="Official stamp and physician signature verified."
              />
            </ScrollView>

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 16 }}>
              <Button
                title="Cancel"
                variant="secondary"
                size="md"
                onPress={() => setAttachModalVisible(false)}
                disabled={attaching}
              />

              <Button
                title="Confirm & Mark Completed"
                variant="primary"
                size="md"
                loading={attaching}
                disabled={attaching}
                onPress={handleConfirmAttach}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Electronic Prescription Slip Modal (Dual-Path) */}
      <PrescriptionSlipModal
        visible={rxSlipModalVisible}
        onClose={() => setRxSlipModalVisible(false)}
        slip={selectedRxSlip}
        patientEmail={selectedPatient?.email}
        onOpenExternalDispense={() => {
          setRxSlipModalVisible(false);
          setExternalDispenseModalVisible(true);
        }}
      />

      {/* Record External Dispense Modal (Path B) */}
      <RecordExternalDispenseModal
        visible={externalDispenseModalVisible}
        onClose={() => setExternalDispenseModalVisible(false)}
        consultationId={targetConsultationId || ''}
        prescriptionNumber={targetPrescriptionNumber}
        onSuccess={handleExternalDispenseSuccess}
      />

      {/* Attach External Physical Document Modal */}
      <AttachExternalDocumentModal
        visible={uploadDocModalVisible}
        patient={selectedPatient}
        patientId={selectedPatient?.id}
        onClose={() => setUploadDocModalVisible(false)}
        onAttachmentUploaded={async (attributedAtt) => {
          setPatientAttachments((prev) => [
            attributedAtt,
            ...prev.filter((a) => a.id !== attributedAtt.id),
          ]);
          setPatientChart((prev) =>
            prev
              ? {
                  ...prev,
                  attachments: [
                    attributedAtt,
                    ...(prev.attachments || []).filter((a) => a.id !== attributedAtt.id),
                  ],
                }
              : prev
          );
          if (selectedPatient) {
            void handleOpenChart(
              selectedPatient,
              activeChartTab,
              undefined,
              chartQueueItemId,
              chartForceSeparateVisit
            );
          }
        }}
      />

      {/* Standalone PhilHealth Coverage & Annual YAKAP Enlistment Modal (Administrative, Zero Visit Created) */}
      <PhilHealthCoverageModal
        visible={philHealthCoverageModalVisible}
        onClose={() => {
          setPhilHealthCoverageModalVisible(false);
          setSelectedPatientForCoverage(null);
        }}
        patient={selectedPatientForCoverage}
        onSaved={handlePhilHealthCoverageSaved}
        onStartYakapScreening={(targetPatient) => {
          setPhilHealthCoverageModalVisible(false);
          setSelectedPatientForCoverage(null);
          openHealthScreeningForPatient(targetPatient, 'YakapAvailment');
        }}
      />

      {/* Guided 4-Station Health Screening Modal (Zero Writes on Open/Cancel) */}
      <HealthScreeningModal
        visible={healthScreeningModalVisible}
        onClose={() => {
          clearActiveScreeningModalSession();
          setHealthScreeningModalVisible(false);
          setHealthScreeningPatient(null);
          setHealthScreeningQueueItemId(null);
          setHealthScreeningAllowDuplicateActive(false);
          setHealthScreeningInitialTrack('Regular');
        }}
        patient={healthScreeningPatient}
        queueItemId={healthScreeningQueueItemId}
        initialTrack={healthScreeningInitialTrack}
        allowDuplicateActive={healthScreeningAllowDuplicateActive}
        onSessionQueueLinked={(linkedQueueItemId: string) => {
          const current = readActiveScreeningModalSession();
          if (current) {
            writeActiveScreeningModalSession({
              ...current,
              queueItemId: linkedQueueItemId,
              updatedAt: Date.now(),
            });
          }
        }}
        onSuccess={(screening: HealthScreeningDetailRecord) => {
          const isTerminal = screening.status === 'Completed' || screening.status === 'Cancelled';
          if (isTerminal) {
            clearActiveScreeningModalSession();
          }
          // Keep modal open on Station 4 completion so user sees completion banner & MedCert CTA.
          if (screening.queueItemId && screening.patientId) {
            const isTerminal = screening.status === 'Completed' || screening.status === 'Cancelled';
            setPatients((prev) =>
              prev
                ? prev.map((p) => {
                    if (p.id !== screening.patientId) return p;
                    const existingTickets = p.activeQueueTickets || [];
                    if (isTerminal) {
                      const remainingTickets = existingTickets.filter((t) => t.id !== screening.queueItemId);
                      return {
                        ...p,
                        activeQueueTicket: remainingTickets[0]?.queueNumber ?? undefined,
                        activeQueueItemId: remainingTickets[0]?.id ?? undefined,
                        activeQueueTickets: remainingTickets,
                      };
                    }
                    const hasTicket = existingTickets.some((t) => t.id === screening.queueItemId);
                    const nextTicketNumber = screening.queueNumber || p.activeQueueTicket;
                    const updatedTickets = hasTicket
                      ? existingTickets.map((t) =>
                          t.id === screening.queueItemId
                            ? {
                                ...t,
                                status: 'Triaged',
                                queueNumber: screening.queueNumber || t.queueNumber,
                              }
                            : t
                        )
                      : screening.queueNumber
                      ? [
                          ...existingTickets,
                          {
                            id: screening.queueItemId!,
                            queueNumber: screening.queueNumber,
                            status: 'Triaged',
                            priority: 'Routine',
                            visitType: 'PreventiveHealthAssessment',
                            checkInTime: screening.screeningDateUtc,
                          },
                        ]
                      : existingTickets;
                    return {
                      ...p,
                      activeQueueTicket: nextTicketNumber ?? p.activeQueueTicket,
                      activeQueueItemId: p.activeQueueItemId ?? screening.queueItemId ?? undefined,
                      activeQueueTickets: updatedTickets,
                    };
                  })
                : prev
            );
          }
          if (selectedPatient && chartVisible && selectedPatient.id === screening.patientId) {
            handleOpenChart(selectedPatient, activeChartTab);
          }
        }}
        onIssueMedCert={({ patient: targetPatient, queueItemId }) => {
          clearActiveScreeningModalSession();
          setHealthScreeningModalVisible(false);
          setHealthScreeningPatient(null);
          setHealthScreeningQueueItemId(null);
          setHealthScreeningAllowDuplicateActive(false);
          setHealthScreeningInitialTrack('Regular');
          setMedCertPatient(targetPatient);
          setMedCertQueueItemId(queueItemId);
          setMedCertForceSeparateVisit(false);
          setMedCertModalVisible(true);
        }}
        onEscalateToConsultation={({ patient: targetPatient, queueItemId, workflowMode }) => {
          clearActiveScreeningModalSession();
          setHealthScreeningModalVisible(false);
          setHealthScreeningPatient(null);
          setHealthScreeningQueueItemId(null);
          setHealthScreeningAllowDuplicateActive(false);
          setHealthScreeningInitialTrack('Regular');
          navigation.navigate('Consultations', {
            queueId: queueItemId,
            queueItemId,
            patientId: targetPatient.id,
            patientName: targetPatient.fullName,
            directVisitMode: workflowMode === 'YakapAvailment' ? 'yakap' : 'regular',
          });
        }}
      />

      {/* PhilHealth Accredited Consultation Type Selection Modal */}
      <ConsultationTypeModal
        visible={Boolean(consultationChoicePatient)}
        patient={consultationChoicePatient}
        onClose={() => setConsultationChoicePatient(null)}
        onSelectType={(program) => {
          const pt = consultationChoicePatient;
          if (pt) {
            handleStartConsultationAction(pt, program);
          }
        }}
      />

      {/* Standalone Direct Record Vitals Modal */}
      <RecordVitalsModal
        visible={vitalsModalVisible}
        onClose={() => {
          setVitalsModalVisible(false);
          setVitalsPatient(null);
          setVitalsQueueItemId(null);
          setVitalsForceSeparateVisit(false);
        }}
        patient={vitalsPatient}
        queueItemId={vitalsQueueItemId}
        allowDuplicateActive={vitalsForceSeparateVisit}
        currentStaffId={currentStaff?.id}
        currentStaffName={currentStaff ? formatStaffName(currentStaff) : currentName}
        onSuccess={handleVitalsRecorded}
      />

      {/* Issue Medical Certificate Modal */}
      <IssueMedicalCertificateModal
        visible={medCertModalVisible}
        patient={medCertPatient}
        queueItemId={medCertQueueItemId}
        allowDuplicateActive={medCertForceSeparateVisit}
        onClose={() => {
          setMedCertModalVisible(false);
          setMedCertPatient(null);
          setMedCertQueueItemId(null);
          setMedCertForceSeparateVisit(false);
        }}
        onSuccess={() => {
          setMedCertModalVisible(false);
          setMedCertPatient(null);
          setMedCertQueueItemId(null);
          setMedCertForceSeparateVisit(false);
          fetchPatients();
        }}
      />

      {/* Visit Purpose Queueing Modal */}
      <ServiceCheckInModal
        visible={!!serviceModalPatient}
        patient={serviceModalPatient}
        initialVisitType={selectedVisitTypeIntent}
        activeDoctors={activeDoctors}
        activeRooms={activeRooms}
        onClose={() => setServiceModalPatient(null)}
        onConfirm={handleConfirmServiceCheckIn}
        onSuccess={(ticketNumber) => {
          if (serviceModalPatient && ticketNumber) {
            setPatients((prev) =>
              (prev || []).map((p) =>
                p.id === serviceModalPatient.id
                  ? { ...p, activeQueueTicket: ticketNumber }
                  : p
              )
            );
          }
          fetchPatients();
        }}
        onNavigateToDashboard={() => {
          setServiceModalPatient(null);
          navigation.navigate('Dashboard');
        }}
      />

      {/* Active Queue Ticket Conflict Modal */}
      <QueueConflictModal
        visible={!!conflictModal?.visible}
        onDismiss={() => setConflictModal(null)}
        onViewInQueue={() => {
          setConflictModal(null);
          navigation.navigate('Dashboard');
        }}
        error={conflictModal?.error}
        patientName={conflictModal?.patientName}
      />

      {/* Active Queue Ticket Picker Modal (when ≥2 active tickets exist) */}
      <QueueTicketPickerModal
        visible={!!ticketPickerState?.visible}
        patient={ticketPickerState?.patient || null}
        tickets={ticketPickerState?.tickets || []}
        serviceTitle={ticketPickerState?.serviceTitle}
        onSelectTicket={(t) => ticketPickerState?.onSelect(t)}
        onCreateNewTicket={ticketPickerState?.onCreateNew}
        onClose={() => setTicketPickerState(null)}
      />

      {/* In-Place Schedule Visit Modal */}
      <ScheduleVisitModal
        visible={!!scheduleModalPatient}
        patient={scheduleModalPatient}
        onClose={() => setScheduleModalPatient(null)}
        onNavigateToAppointments={(patientId) => {
          setScheduleModalPatient(null);
          navigation.navigate('Appointments', patientId ? { patientId } : undefined);
        }}
      />

      {/* Patient App Join & Chart Linkage Requests */}
      <PatientJoinRequestsModal
        visible={joinRequestsModalVisible}
        onClose={() => setJoinRequestsModalVisible(false)}
        requests={joinRequests}
        loading={joinRequestsLoading}
        canManageRequests={canImportPatient}
        onRefresh={() => void fetchJoinRequests()}
        onResolved={() => {
          void fetchJoinRequests();
          void fetchPatients();
        }}
      />

      {/* Archive Chart Modal */}
      <ArchivePatientModal
        visible={!!archiveModalPatient}
        patient={archiveModalPatient}
        onClose={() => setArchiveModalPatient(null)}
        onRequestUnlink={canUnlinkCloudAccount ? (p) => setUnlinkModalPatient(p) : undefined}
        onArchived={() => {
          setArchiveModalPatient(null);
          void fetchPatients();
        }}
      />

      {/* Unlink ClinicEZ Mobile Account Modal */}
      <UnlinkCloudAccountModal
        visible={!!unlinkModalPatient}
        patient={unlinkModalPatient}
        onClose={() => setUnlinkModalPatient(null)}
        onUnlinked={(updated) => {
          setUnlinkModalPatient(null);
          setSelectedPatient((prev) => (prev && prev.id === updated.id ? updated : prev));
          setPatientChart((prev) =>
            prev && prev.patientId === updated.id
              ? reconcileChartWithPatient(prev, updated)
              : prev
          );
          void fetchPatients();
        }}
      />

      {/* Merge Duplicate Charts Modal */}
      <MergeDuplicatePatientsModal
        visible={!!mergeModalPatient}
        survivor={mergeModalPatient}
        activePatients={patients || []}
        onClose={() => setMergeModalPatient(null)}
        onMerged={() => {
          setMergeModalPatient(null);
          void fetchPatients();
        }}
      />

      {/* PendingVerification Review & Attach-to-Existing Modal */}
      <VerifyPendingPatientModal
        visible={!!verifyPendingModalPatient}
        patient={verifyPendingModalPatient}
        onClose={() => setVerifyPendingModalPatient(null)}
        onResolved={() => {
          setVerifyPendingModalPatient(null);
          void fetchPatients();
        }}
      />
    </ScrollView>
  </ResponsiveLayout>
);
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  content: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    gap: theme.spacing.lg,
    width: '100%',
    paddingBottom: theme.spacing['4xl'],
  },
  contentCenteredState: {
    paddingBottom: theme.spacing.lg,
  },
  emptyStateFill: {
    flex: 1,
    minHeight: 320,
  },
  patientSkeletonCard: {
    flex: 1,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  patientSkeletonCardDesktop: {
    flex: 1,
    minWidth: 0,
  },
  patientSkeletonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  skeletonColStack: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs + 2,
  },
  patientSkeletonTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  patientSkeletonMeta: {
    gap: theme.spacing.xs + 2,
  },
  patientSkeletonFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  tableSkeletonRows: {
    width: '100%',
  },
  tableSkeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    gap: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  tableSkeletonIdentity: {
    flex: 2.6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minWidth: 0,
  },
  tableSkeletonDemo: {
    flex: 2.0,
    gap: theme.spacing.xs,
    minWidth: 0,
  },
  tableSkeletonContact: {
    flex: 1.9,
    gap: theme.spacing.xs,
    minWidth: 0,
  },
  tableSkeletonFlags: {
    flex: 1.4,
    minWidth: 0,
  },
  tableSkeletonActions: {
    width: 396,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.xs + 2,
  },
  tableSkeletonActionsCompact: {
    width: 72,
  },
  joinRequestsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
  },
  offlineBannerText: {
    flex: 1,
    minWidth: 220,
    gap: theme.spacing.xs,
  },
  offlineFailedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
  },
  searchToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    width: '100%',
    minWidth: 0,
  },
  searchInput: {
    width: '100%',
  },
  searchInputFlex: {
    flex: 1,
    minWidth: 0,
  },
  filterTriggerWrap: {
    position: 'relative',
    flexShrink: 0,
  },
  filterActiveBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    borderWidth: 2,
    borderColor: theme.colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterActiveBadgeText: {
    fontSize: theme.fontSizes.xs - 1,
    lineHeight: theme.fontSizes.xs + 1,
    textAlign: 'center',
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'nowrap',
    gap: theme.spacing.md,
    width: '100%',
    minWidth: 0,
  },
  toolbarTabs: {
    flexDirection: 'row',
    flex: 1,
    minWidth: 0,
  },
  toolbarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: theme.spacing.sm,
  },
  infiniteScrollFooter: {
    paddingVertical: theme.spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  loadingMoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
  },
  endOfListText: {
    fontStyle: 'italic',
    paddingVertical: theme.spacing.sm,
  },
  skeletonWrap: {
    padding: theme.spacing.lg,
  },
  list: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.lg,
  },
  virtualListContainer: {
    width: '100%',
  },
  cardRowDesktop: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing.lg,
    width: '100%',
    marginBottom: theme.spacing.lg,
  },
  cardRowMobile: {
    flexDirection: 'column',
    width: '100%',
    marginBottom: theme.spacing.lg,
  },
  cardRowPlaceholder: {
    flex: 1,
    minWidth: 0,
  },
  tableCard: {
    padding: 0,
    overflow: 'hidden',
  },
  tableScrollContent: {
    flexGrow: 1,
    minWidth: '100%',
  },
  tableScrollContentFit: {
    width: '100%',
    maxWidth: '100%',
  },
  tableInner: {
    flex: 1,
    width: '100%',
    minWidth: 1020,
  },
  tableInnerFit: {
    minWidth: 0,
    width: '100%',
    maxWidth: '100%',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.spacing.md,
  },
  modalContent: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.xl,
    gap: theme.spacing.lg,
    width: '100%',
    maxWidth: 720,
    maxHeight: '95%',
    alignSelf: 'center',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    paddingBottom: theme.spacing.md,
  },
  modalTitle: {
    fontSize: theme.fontSizes.xl,
    fontWeight: '600',
    color: theme.colors.text,
  },
  modalSub: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textMuted,
    lineHeight: 18,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalCloseText: {
    fontSize: theme.fontSizes.xl,
    fontWeight: '700',
    color: theme.colors.textMuted,
  },
  formRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  formRowStacked: {
    flexDirection: 'column',
    gap: theme.spacing.sm,
  },
  formFieldCol: {
    flex: 1,
    minWidth: 0,
  },
  inputLabel: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '600',
    color: theme.colors.textSecondary,
    marginBottom: theme.spacing.xs,
  },
  textInput: {
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    minHeight: theme.sizes.controlMd,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    fontSize: theme.fontSizes.md,
    color: theme.colors.text,
  },
  chartSummaryBar: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 10,
  },
  chartMetric: {
    flex: 1,
    alignItems: 'center',
  },
  chartMetricVal: {
    fontSize: theme.fontSizes.xl,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  chartMetricLabel: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textMuted,
  },
  chartSection: {
    gap: 6,
  },
  chartSectionTitle: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '700',
    color: theme.colors.textSecondary,
  },
  historyCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 10,
    gap: 4,
  },
  labCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 12,
    gap: 6,
    marginBottom: 8,
  },
  orderNumberText: {
    fontSize: theme.fontSizes.md,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  orderStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radii.sm,
  },
  statusBadgePending: {
    backgroundColor: theme.colors.warningBg,
  },
  statusBadgeCompleted: {
    backgroundColor: theme.colors.successBg,
  },
  orderStatusText: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
    color: theme.colors.text,
  },
  testChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  testChip: {
    backgroundColor: theme.colors.primarySubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.primaryBorder,
  },
  testChipText: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '600',
    color: theme.colors.primaryDark,
  },
  externalResultBanner: {
    backgroundColor: theme.colors.purpleBg,
    padding: 8,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.purpleBorder,
    gap: 2,
    marginTop: 4,
  },
  externalResultTitle: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
    color: theme.colors.purpleText,
  },
  externalResultMeta: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.purple,
  },
  verifiedPathologistBanner: {
    backgroundColor: theme.colors.successBg,
    padding: 8,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.successBorder,
    gap: 2,
    marginTop: 4,
  },
  verifiedPathologistTitle: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
    color: theme.colors.successText,
  },
  verifiedPathologistImpression: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.successText,
    fontStyle: 'italic',
  },
  labActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
  },
  slipHeader: {
    alignItems: 'center',
    gap: 2,
    marginBottom: 8,
  },
  slipClinicName: {
    fontSize: theme.fontSizes.lg,
    fontWeight: '700',
    color: theme.colors.text,
  },
  slipClinicMeta: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textMuted,
  },
  slipDivider: {
    height: 1,
    backgroundColor: theme.colors.surfaceHighlight,
    width: '100%',
    marginVertical: 6,
  },
  slipTitle: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  slipOrderNo: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
    color: theme.colors.textSecondary,
  },
  slipSectionBox: {
    backgroundColor: theme.colors.surfaceMuted,
    padding: 10,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    gap: 3,
  },
  slipSectionHeading: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
    color: theme.colors.textSecondary,
  },
  slipBodyText: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.text,
  },
  slipTestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  slipTestName: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '600',
    color: theme.colors.text,
  },
  slipTestCat: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textMuted,
  },
  slipQrBox: {
    backgroundColor: theme.colors.surfaceMuted,
    padding: 12,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderDark,
    alignItems: 'center',
    gap: 4,
  },
  slipQrTitle: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
    color: theme.colors.text,
  },
  slipQrHelp: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textSecondary,
    textAlign: 'center',
  },
  qrPlaceholder: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.borderDark,
    padding: 12,
    borderRadius: theme.radii.md,
    marginVertical: 6,
    alignItems: 'center',
  },
  qrCodeText: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  qrPayloadText: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textMuted,
    fontFamily: 'monospace',
    marginTop: 4,
  },
  uploadUrlNotice: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.info,
    textAlign: 'center',
  },
  formatChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  formatChipActive: {
    backgroundColor: theme.colors.infoBg,
    borderColor: theme.colors.info,
  },
  formatChipText: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '600',
    color: theme.colors.textSecondary,
  },
  formatChipTextActive: {
    color: theme.colors.infoText,
  },
  pickedFileBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    borderRadius: theme.radii.md,
    gap: theme.spacing.sm,
  },
  pickedFileInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flex: 1,
  },
  categoryRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  demographicFieldCol: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  demographicFieldGroup: {
    gap: theme.spacing.xs,
  },
  demographicFieldLabel: {
    marginBottom: 2,
  },
  horizontalPillScroll: {
    width: '100%',
    flexGrow: 0,
  },
  horizontalPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingRight: theme.spacing.xs,
  },
  scrollableCategoryPill: {
    flexShrink: 0,
    minHeight: theme.sizes.controlMd,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryPill: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
  },
  categoryPillActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  categoryPillText: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '600',
    color: theme.colors.textSecondary,
  },
  categoryPillTextActive: {
    color: theme.colors.textInverted,
  },
  institutionalBox: {
    backgroundColor: theme.colors.infoBg,
    borderWidth: 1,
    borderColor: theme.colors.infoBorder,
    borderRadius: theme.radii.md,
    padding: 12,
    gap: 10,
  },
  institutionalBoxTitle: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '700',
    color: theme.colors.infoText,
  },
  institutionalBanner: {
    backgroundColor: theme.colors.infoBg,
    borderWidth: 1,
    borderColor: theme.colors.infoBorder,
    borderRadius: theme.radii.md,
    padding: 12,
    gap: 8,
  },
  institutionalBannerTitle: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '700',
    color: theme.colors.infoText,
  },
  institutionalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  institutionalItem: {
    minWidth: '45%',
    flex: 1,
  },
  institutionalLabel: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textMuted,
    fontWeight: '500',
  },
  institutionalValue: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '700',
    color: theme.colors.text,
  },
  attachmentCard: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: 12,
    gap: 8,
  },
  attachmentTitle: {
    fontSize: theme.fontSizes.sm,
    fontWeight: '700',
    color: theme.colors.text,
  },
  attachmentMeta: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textMuted,
    marginTop: 2,
  },
  attachmentNotes: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.textSecondary,
    fontStyle: 'italic',
    marginTop: 4,
  },
  attBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
  },
  attBadgeVerified: {
    backgroundColor: theme.colors.successBg,
    borderColor: theme.colors.successBorder,
  },
  attBadgePending: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  attBadgeRejected: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
  },
  attBadgeText: {
    fontSize: theme.fontSizes.xs,
    fontWeight: '700',
  },
  attBadgeTextVerified: {
    color: theme.colors.successText,
  },
  attBadgeTextPending: {
    color: theme.colors.warningText,
  },
  attBadgeTextRejected: {
    color: theme.colors.emergencyText,
  },
  verifiedMetaBox: {
    backgroundColor: theme.colors.successBg,
    borderWidth: 1,
    borderColor: theme.colors.successBorder,
    padding: 8,
    borderRadius: theme.radii.sm,
  },
  verifiedMetaText: {
    fontSize: theme.fontSizes.xs,
    color: theme.colors.successText,
    fontWeight: '600',
  },
  attActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  registerFormContent: {
    gap: theme.spacing.md,
  },
  registerSectionDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
    marginTop: theme.spacing.xs,
  },
  registerSectionHeader: {
    letterSpacing: 0.2,
  },
  registerCustomFieldGroup: {
    gap: theme.spacing.sm,
  },
  registerModalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    width: '100%',
  },
  allergySectionCard: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    gap: theme.spacing.sm,
  },
  allergySectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  allergySectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  triageRoutingBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  wrappingPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  dualActionRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  dualActionBtn: {
    minWidth: 140,
  },
  sectionHeaderBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  additionalConditionsWrap: {
    marginTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  additionalConditionsLabel: {
    marginBottom: theme.spacing.xs,
  },
  quickChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  visitTypeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  visitTypeChip: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radii.full,
    borderWidth: 1,
    borderColor: theme.colors.borderDark,
    backgroundColor: theme.colors.surface,
  },
  visitTypeChip_selected: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
    borderWidth: 1.5,
  },
  priorityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  priorityChip: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: theme.radii.full,
    borderWidth: 1,
    backgroundColor: theme.colors.surface,
  },
  priorityChip_routine: {
    borderColor: theme.colors.borderDark,
    backgroundColor: theme.colors.surface,
  },
  priorityChip_routine_selected: {
    backgroundColor: theme.colors.routineBg,
    borderColor: theme.colors.routine,
    borderWidth: 1.5,
  },
  priorityChip_urgent: {
    borderColor: theme.colors.urgentBorder,
    backgroundColor: theme.colors.surface,
  },
  priorityChip_urgent_selected: {
    backgroundColor: theme.colors.urgentBg,
    borderColor: theme.colors.urgent,
    borderWidth: 1.5,
  },
  priorityChip_emergency: {
    borderColor: theme.colors.emergencyBorder,
    backgroundColor: theme.colors.surface,
  },
  priorityChip_emergency_selected: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergency,
    borderWidth: 1.5,
  },
});
