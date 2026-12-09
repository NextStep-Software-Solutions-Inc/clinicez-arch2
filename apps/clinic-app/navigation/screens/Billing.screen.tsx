import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Pressable,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { Alert, notify } from '@utils/feedback';
import { useNavigation, useRoute } from '@react-navigation/native';
import {
  ThemedText,
  Badge,
  Button,
  Chip,
  Input,
  SearchBar,
  ValidatedDateInput,
  validateDateString,
  Card,
  CardHeader,
  StatCard,
  AnimatedNumber,
  Tabs,
  AnimatedChartPanel,
  CollapsibleSection,
  Icon,
  EmptyState,
  ErrorState,
  Skeleton,
  SkeletonList,
  SkeletonStat,
  Modal,
  ActionMenu,
  type ActionMenuItem,
  type IconName,
  type TabOption,
} from '@ui';
import { ResponsiveLayout } from '@layout';
import { TourTarget, useOptionalTour } from '@clinicez/guided-tour';
import {
  isTourSampleId,
  SAMPLE_BILLING_LINE_ITEMS,
  SAMPLE_BILLING_PATIENT,
  SAMPLE_BILLING_REMITTANCE,
} from '../../components/tour';
import { theme } from '@constants/theme';
import { useClinic } from '../../context/ClinicContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import {
  parseConfiguredSearchFields,
} from '../../components/patient/PatientSearchResultRow';
import { computePatientLocation } from '../../utils/patientLocation';
// PatientSearchResultRow-aligned search display field configuration
import type { ClinicCustomFieldDefinition } from '../../services/clinicService';
import { useStaff } from '../../context/StaffContext';
import { openDocument, openDocumentBlob } from '../../services/documentOpener';
import {
  clinicService,
  DiscountType,
  PaymentMethod,
  ClinicServiceItem,
  PatientQueueItem,
  InvoiceRecord,
  ClinicSettingsRecord,
  ClinicPatient,
  HealthScreeningRecord,
  PatientPhilHealthCoverageDto,
  VisitWorkflowMode,
  getManilaTodayStr,
  formatClinicDate,
  formatClinicDateTime,
  formatClinicTime,
} from '../../services/clinicService';
import {
  printThermalReceipt,
  printProfessionalReceipt,
  type PrintLetterhead,
  type ReceiptData,
  type ReceiptItem,
} from '../../utils/printHelper';
import {
  type BillingLineItem,
  consolidateLineItems,
  computeBillingDiscount,
  parseOptionalNonNegativeNumber,
  requiresPaymentReference,
  getPaymentReferenceCopy,
} from '../../utils/billingUtils';

export type LineItemForm = BillingLineItem;
export { consolidateLineItems };

export type BillingMode = 'queue' | 'unsettled' | 'paid' | 'registry' | 'retail';

/** The patient being billed: either a queue entry or a patient opened from another screen. */
interface BillingPatient {
  key: string;
  patientId: string;
  patientName: string;
  queueItemId?: string;
  queueNumber?: string;
  visitType?: string;
  visitWorkflowMode?: VisitWorkflowMode;
  isDirectVisit?: boolean;
  doctorId?: string;
  doctorName?: string;
  isAlreadyBilled?: boolean;
  existingInvoiceNumber?: string;
  hasOpenSoa?: boolean;
  activeInvoice?: InvoiceRecord;
  hasAddOnUnbilled?: boolean;
  addOnUnbilledCount?: number;
  isPromissory?: boolean;
  promissoryDueDate?: string;
  promissoryReason?: string;
  isWalkInRetail?: boolean;
}

interface Remittance {
  grossToday: number;
  cashInDrawer: number;
  gcashCollected: number;
  discountsGiven: number;
  totalUnpaidBalances?: number;
}

interface ReceiptSummary extends ReceiptData {
  invoiceId?: string;
  orNumber: string;
  netAmount: number;
  change: number;
  cashierName: string;
  patientName: string;
  paidAt: string;
}

interface LoadErrors {
  services?: string;
  queue?: string;
  eod?: string;
  invoices?: string;
}

const DISCOUNT_OPTIONS: Array<{ key: DiscountType; label: string; icon?: IconName }> = [
  { key: 'None', label: 'None' },
  { key: 'SeniorCitizen', label: 'Senior Citizen (20%)', icon: 'discount' },
  { key: 'Pwd', label: 'PWD (20%)', icon: 'discount' },
  { key: 'PhilHealthKonsulta', label: 'PhilHealth YAKAP', icon: 'shieldCheck' },
];

const PAYMENT_METHOD_OPTIONS: Array<{ key: PaymentMethod; label: string; icon: IconName }> = [
  { key: 'Cash', label: 'Cash', icon: 'cash' },
  { key: 'GCash', label: 'GCash', icon: 'smartphone' },
  { key: 'Maya', label: 'Maya', icon: 'smartphone' },
  { key: 'CreditCard', label: 'Card', icon: 'billing' },
  { key: 'PhilHealthKonsulta', label: 'PhilHealth', icon: 'shieldCheck' },
];

const CUSTOM_ITEM_CATEGORIES: Array<{ key: string; label: string; icon: IconName }> = [
  { key: 'Supply', label: 'Supply', icon: 'bandage' },
  { key: 'Medication', label: 'Medication', icon: 'pill' },
  { key: 'Service', label: 'Service', icon: 'clipboard' },
];

const PHILHEALTH_COVERAGE_PRESETS: Array<{ label: string; value: string }> = [
  { label: '100%', value: '100' },
  { label: '80%', value: '80' },
  { label: '50%', value: '50' },
];

const PHILHEALTH_CAP_PRESETS: Array<{ key: string; label: string; value: string }> = [
  { key: 'none', label: 'No cap', value: '' },
  { key: '500', label: '₱500', value: '500' },
  { key: '1700', label: '₱1,700', value: '1700' },
  { key: '2000', label: '₱2,000', value: '2000' },
];

function formatDiscountLabel(type?: DiscountType | string): string {
  switch (type) {
    case 'SeniorCitizen':
      return 'Senior Citizen (20%)';
    case 'Pwd':
      return 'PWD (20%)';
    case 'PhilHealthKonsulta':
      return 'PhilHealth YAKAP';
    case 'None':
    case undefined:
    case '':
      return 'None';
    default:
      return type;
  }
}

function formatPaymentMethodDisplay(method?: PaymentMethod | string): string {
  if (method === 'CreditCard') return 'Card';
  if (method === 'PhilHealthKonsulta') return 'PhilHealth YAKAP';
  return method || 'Cash';
}

function formatInvoiceStatusLabel(status?: string): string {
  switch (status) {
    case 'Draft':
      return 'Draft SOA';
    case 'PartiallyPaid':
      return 'Partially Paid';
    case 'Paid':
      return 'Paid';
    case 'Voided':
      return 'Voided';
    case 'Refunded':
      return 'Refunded';
    default:
      return status || 'Open';
  }
}

function parsePromissoryNote(notes?: string): {
  dueDate?: string;
  reason?: string;
  guarantor?: string;
  summary?: string;
} {
  if (!notes) return {};
  const trimmed = notes.trim();
  const dueDateMatch = trimmed.match(/due on (\d{4}-\d{2}-\d{2}|[^.]+)\./i);
  const dueDate = dueDateMatch?.[1]?.trim();

  const guarantorMatch = trimmed.match(/\(Guarantor:\s*([^)]+)\)/i);
  const guarantor = guarantorMatch?.[1]?.trim();

  let cleaned = trimmed
    .replace(/^\[PROMISSORY NOTE\]\s*/i, '')
    .replace(/Patient deferred payment due on [^.]+\.\s*/i, '')
    .replace(/\(Auth:\s*[^)]+\)/gi, '')
    .replace(/\(Guarantor:\s*[^)]+\)/gi, '')
    .replace(/\bCreditCard\b/g, 'Card')
    .replace(/\bDebitCard\b/g, 'Debit Card')
    .replace(/\bPhilHealthKonsulta\b/g, 'PhilHealth YAKAP')
    .replace(/\bHmoInsurance\b/g, 'HMO / Insurance')
    .trim();

  const reasonMatch = cleaned.match(/^Reason:\s*(.+)$/i);
  const reason = (reasonMatch ? reasonMatch[1] : cleaned).replace(/\.\s*$/, '').trim() || undefined;

  const parts: string[] = [];
  if (reason) parts.push(reason);
  if (guarantor) parts.push(`Guarantor: ${guarantor}`);
  return {
    dueDate,
    reason,
    guarantor,
    summary: parts.length > 0 ? parts.join(' · ') : undefined,
  };
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const parts = isoDate.split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return getManilaTodayStr();
  }
  const utc = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
}

function getDefaultDeferDueDate(): string {
  return addDaysToIsoDate(getManilaTodayStr(), 7);
}

function formatPeso(value?: number | null): string {
  return `₱${(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}


function toBillingPatient(
  item: PatientQueueItem,
  paidByQueueId?: Map<string, string>,
  openSoaByQueueId?: Map<string, InvoiceRecord>
): BillingPatient {
  const openInv = item.id ? openSoaByQueueId?.get(item.id) : undefined;
  const paidInvNum = item.id ? paidByQueueId?.get(item.id) : undefined;
  const isPromissory = Boolean(
    openInv?.notes?.includes('[PROMISSORY NOTE]') ||
    openInv?.notes?.toLowerCase().includes('promissory note')
  );
  return {
    key: item.id,
    patientId: item.patientId,
    patientName: item.patientName,
    queueItemId: item.id,
    queueNumber: item.queueNumber,
    visitType: item.visitType,
    visitWorkflowMode: item.visitWorkflowMode,
    isDirectVisit: Boolean(item.isDirectVisit || item.queueNumber?.startsWith('DV-')),
    doctorId: item.doctorId,
    doctorName: item.doctorName,
    hasOpenSoa: Boolean(openInv),
    activeInvoice: openInv,
    isAlreadyBilled: !openInv && Boolean(paidInvNum),
    existingInvoiceNumber: openInv ? openInv.invoiceNumber : paidInvNum,
    isPromissory,
  };
}

export default function BillingScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { width } = useWindowDimensions();
  const isWide = width >= 1120;
  const isMobile = width < theme.breakpoints.tablet;

  const { facilityName, accreditationNumber, taxIdentificationNumber, letterhead, settings } = useClinic();
  const { current: currentStaff, currentName } = useStaff();
  const { isBusy: isDocBusy, runAction: runDocAction } = useIsolatedActionState();

  const [billingMode, setBillingMode] = usePersistedTab<BillingMode>({
    storageKey: 'clinicez_billing_mode',
    allowedValues: ['queue', 'unsettled', 'paid', 'registry', 'retail'],
    defaultValue: 'queue',
    routeParam: (route?.params as any)?.mode,
    queryParam: 'mode',
    queryParamAliases: ['tab'],
    omitDefaultFromUrl: true,
    navigation,
    pathnameMatcher: (p) => (p || '').includes('billing'),
  });
  const [walkInCustomerName, setWalkInCustomerName] = useState('');
  const [walkInCustomerTouched, setWalkInCustomerTouched] = useState(false);
  const [registrySearch, setRegistrySearch] = useState('');
  const [registryResults, setRegistryResults] = useState<ClinicPatient[]>([]);
  const [isSearchingRegistry, setIsSearchingRegistry] = useState(false);
  const [hasSearchedRegistry, setHasSearchedRegistry] = useState(false);
  const [isRegistrySearchExpanded, setIsRegistrySearchExpanded] = useState(false);
  const [serviceSearch, setServiceSearch] = useState('');
  const [services, setServices] = useState<ClinicServiceItem[]>([]);
  const [patients, setPatients] = useState<BillingPatient[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [clinicSettings, setClinicSettings] = useState<ClinicSettingsRecord | null>(null);
  const [customFieldDefs, setCustomFieldDefs] = useState<ClinicCustomFieldDefinition[]>([]);

  useEffect(() => {
    clinicService.getCustomFields('ClinicPatient').then(([defs]) => {
      if (defs) setCustomFieldDefs(defs);
    });
  }, []);

  const configuredSearchFields = useMemo(
    () =>
      parseConfiguredSearchFields(
        settings?.patientSearchDisplayFieldsJson ?? clinicSettings?.patientSearchDisplayFieldsJson
      ),
    [settings?.patientSearchDisplayFieldsJson, clinicSettings?.patientSearchDisplayFieldsJson]
  );
  const [selectedPatient, setSelectedPatient] = useState<BillingPatient | null>(null);
  const [activeInvoice, setActiveInvoice] = useState<InvoiceRecord | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [remittance, setRemittance] = useState<Remittance | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErrors, setLoadErrors] = useState<LoadErrors>({});

  // Billing Line Items
  const [lineItems, setLineItems] = useState<LineItemForm[]>([]);

  // Discount
  const [discountType, setDiscountType] = useState<DiscountType>('None');
  const [discountId, setDiscountId] = useState('');
  const [philHealthCoveragePct, setPhilHealthCoveragePct] = useState('100');
  const [philHealthCeilingCap, setPhilHealthCeilingCap] = useState('');

  // Payment
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [cashTendered, setCashTendered] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [referenceNumberTouched, setReferenceNumberTouched] = useState(false);
  const [isPartialPayment, setIsPartialPayment] = useState(false);
  const [partialAmount, setPartialAmount] = useState('');

  // Status
  const [isProcessing, setIsProcessing] = useState(false);
  const tour = useOptionalTour();
  const isTourSample = Boolean(tour?.isActive && tour?.isSampleModeActive);
  const injectedSampleRef = useRef(false);
  const injectedRemittanceRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<ReceiptSummary | null>(null);
  const [receiptModalVisible, setReceiptModalVisible] = useState(false);
  const [currentPatientProfile, setCurrentPatientProfile] = useState<ClinicPatient | null>(null);
  const [selectedHealthScreening, setSelectedHealthScreening] = useState<HealthScreeningRecord | null>(null);
  const [yakapCoverage, setYakapCoverage] = useState<PatientPhilHealthCoverageDto | null>(null);
  const [trackYakapCoPayment, setTrackYakapCoPayment] = useState(false);
  const [yakapCoPaymentAmount, setYakapCoPaymentAmount] = useState('');
  const handledParamPatientRef = useRef<string | null>(null);

  // Defer / Promissory Note Modal State
  const [deferModalVisible, setDeferModalVisible] = useState(false);
  const [deferReason, setDeferReason] = useState('Patient requested deferred settlement / promissory note signed');
  const [deferDueDate, setDeferDueDate] = useState(getDefaultDeferDueDate);
  const [deferGuarantor, setDeferGuarantor] = useState('');
  const [isDeferring, setIsDeferring] = useState(false);

  // Custom Item Modal State
  const [customItemModalVisible, setCustomItemModalVisible] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [customItemCategory, setCustomItemCategory] = useState('Supply');
  const [customItemPrice, setCustomItemPrice] = useState('');
  const [customItemQty, setCustomItemQty] = useState('1');
  const [customItemDoctorName, setCustomItemDoctorName] = useState('');

  const loadInitialData = useCallback(async () => {
    const todayStr = getManilaTodayStr();
    const [
      [servicesData, svcErr],
      [queueData, qErr],
      [eodData, eodErr],
      [invoicesTodayData, invErr],
      [openDraftsData, draftErr],
      [openPartialData],
      [settingsData],
    ] = await Promise.all([
      clinicService.getServices(),
      clinicService.getQueue({ date: todayStr, view: 'All' }),
      clinicService.getDailyEodReport(todayStr),
      clinicService.getInvoices(todayStr),
      clinicService.getInvoices(undefined, undefined, 'Draft'),
      clinicService.getInvoices(undefined, undefined, 'PartiallyPaid'),
      clinicService.getSettings(),
    ]);

    const errors: LoadErrors = {};

    if (svcErr) {
      errors.services = svcErr.message || 'Unable to load the service catalog.';
    } else {
      setServices(servicesData ?? []);
    }

    if (invErr && draftErr) {
      errors.invoices = invErr.message || 'Unable to load invoices.';
    }

    const invoiceMap = new Map<string, InvoiceRecord>();
    for (const inv of (invoicesTodayData ?? [])) invoiceMap.set(inv.id, inv);
    for (const inv of (openDraftsData ?? [])) invoiceMap.set(inv.id, inv);
    for (const inv of (openPartialData ?? [])) invoiceMap.set(inv.id, inv);
    const allInvoices = Array.from(invoiceMap.values());
    setInvoices(allInvoices);
    if (settingsData) setClinicSettings(settingsData);

    const openSoaByQueueId = new Map<string, InvoiceRecord>();
    const paidByQueueId = new Map<string, string>();

    for (const inv of allInvoices) {
      if (inv.status === 'Voided' || inv.status === 'Refunded' || !inv.queueItemId) continue;
      if (inv.status === 'Draft' || inv.status === 'PartiallyPaid') {
        openSoaByQueueId.set(inv.queueItemId, inv);
      } else if (inv.status === 'Paid') {
        paidByQueueId.set(inv.queueItemId, inv.invoiceNumber);
      }
    }

    if (qErr) {
      errors.queue = qErr.message || 'Unable to load today\'s queue.';
    } else {
      setPatients(
        (queueData ?? []).map((item) =>
          toBillingPatient(item, paidByQueueId, openSoaByQueueId)
        )
      );
    }

    if (eodErr || !eodData) {
      errors.eod = eodErr?.message || 'Unable to load today\'s totals.';
      setRemittance(null);
    } else {
      const totalUnpaidBalances = allInvoices
        .filter((i) => i.status !== 'Paid' && i.status !== 'Voided' && i.status !== 'Refunded')
        .reduce((sum, i) => sum + (i.balanceDue ?? Math.max(0, i.netAmount - (i.amountPaid ?? 0))), 0);

      setRemittance({
        grossToday: eodData.totalGrossAmount,
        cashInDrawer: eodData.cashInDrawer,
        gcashCollected: eodData.collectionsByMethod.find(c => c.method === 'GCash')?.totalAmount ?? 0,
        discountsGiven: eodData.totalDiscountsGiven,
        totalUnpaidBalances,
      });
    }

    setLoadErrors(errors);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    if (isTourSample) {
      if (billingMode !== 'queue') {
        setBillingMode('queue');
      }
      if (!injectedSampleRef.current && !loading && patients.length === 0 && !selectedPatient) {
        injectedSampleRef.current = true;
        const samplePatient: BillingPatient = {
          ...SAMPLE_BILLING_PATIENT,
        };
        setPatients([samplePatient]);
        setSelectedPatient(samplePatient);
        setLineItems(SAMPLE_BILLING_LINE_ITEMS);
        setDiscountType('SeniorCitizen');
        setDiscountId('OSCA-SAMPLE-1042');
        setCashTendered('1000');
      }
      if (!injectedRemittanceRef.current && !loading && (!remittance || remittance.grossToday === 0)) {
        injectedRemittanceRef.current = true;
        setRemittance(SAMPLE_BILLING_REMITTANCE);
      }
    } else if (injectedSampleRef.current || injectedRemittanceRef.current) {
      const hadInjectedPatient = injectedSampleRef.current;
      const hadInjectedRemittance = injectedRemittanceRef.current;
      injectedSampleRef.current = false;
      injectedRemittanceRef.current = false;
      if (hadInjectedPatient) {
        setPatients((prev) => prev.filter((p) => !isTourSampleId(p.key)));
        setSelectedPatient((prev) => (prev && isTourSampleId(prev.key) ? null : prev));
        setLineItems((prev) => prev.filter((l) => !isTourSampleId(l.id)));
        setDiscountType('None');
        setDiscountId('');
        setCashTendered('');
      }
      if (hadInjectedRemittance) {
        setRemittance(null);
        void loadInitialData();
      }
    }
  }, [isTourSample, billingMode, loading, patients.length, selectedPatient, remittance, setBillingMode, loadInitialData]);

  const handleSelectPatient = useCallback(async (p: BillingPatient) => {
    if (isTourSampleId(p.key)) {
      setSelectedPatient(p);
      setLineItems(SAMPLE_BILLING_LINE_ITEMS);
      setDiscountType('SeniorCitizen');
      setDiscountId('OSCA-SAMPLE-1042');
      setCashTendered('1000');
      return;
    }
    setSelectedPatient(p);
    setLastReceipt(null);
    setAllowDuplicate(false);
    setIsPartialPayment(false);
    setPartialAmount('');
    setCashTendered('');
    setReferenceNumber('');
    setReferenceNumberTouched(false);
    setPhilHealthCoveragePct('100');
    setPhilHealthCeilingCap('');
    setSelectedHealthScreening(null);
    setYakapCoverage(null);
    setTrackYakapCoPayment(false);
    setYakapCoPaymentAmount('');

    let initialItems: LineItemForm[] = [];

    if (p.activeInvoice && p.activeInvoice.lineItems && p.activeInvoice.lineItems.length > 0) {
      setActiveInvoice(p.activeInvoice);
      initialItems = p.activeInvoice.lineItems.map(l => ({
        id: l.id || `li-${Date.now()}-${Math.random()}`,
        code: l.itemCode || '',
        name: l.description,
        category: l.category,
        price: l.unitPrice,
        qty: l.quantity,
        doctorId: l.doctorId,
        doctorName: l.doctorName,
      }));
      setLineItems(consolidateLineItems(initialItems));
      setDiscountType(p.activeInvoice.discountType || 'None');
      setDiscountId(p.activeInvoice.discountIdNumber || '');
      if (
        p.activeInvoice.discountType === 'PhilHealthKonsulta' &&
        p.activeInvoice.grossAmount > 0 &&
        p.activeInvoice.discountAmount < p.activeInvoice.grossAmount
      ) {
        if (
          p.activeInvoice.discountPercentage > 0 &&
          p.activeInvoice.discountPercentage < 100 &&
          Number.isInteger(p.activeInvoice.discountPercentage)
        ) {
          setPhilHealthCoveragePct(String(p.activeInvoice.discountPercentage));
          setPhilHealthCeilingCap('');
        } else {
          setPhilHealthCoveragePct('100');
          setPhilHealthCeilingCap(String(p.activeInvoice.discountAmount));
        }
      }
    } else {
      setActiveInvoice(null);
      setLineItems([]);
      setDiscountType('None');
      setDiscountId('');
    }

    // Auto-detect and prefill Senior Citizen or PWD ID from patient profile
    let loadedPatientProfile: ClinicPatient | null = null;
    try {
      const [patientData] = await clinicService.getPatientById(p.patientId);
      if (patientData) {
        loadedPatientProfile = patientData;
        setCurrentPatientProfile(patientData);
        if (!p.activeInvoice) {
          if (patientData.seniorCitizenId) {
            setDiscountType('SeniorCitizen');
            setDiscountId(patientData.seniorCitizenId);
          } else if (patientData.pwdId) {
            setDiscountType('Pwd');
            setDiscountId(patientData.pwdId);
          }
        }
      }
    } catch {
      // Non-fatal if demographic lookup fails
    }

    // Scope paid invoices strictly to this visit when queueItemId is present
    const paidInvoicesForVisit = invoices.filter((inv) =>
      p.queueItemId
        ? inv.queueItemId === p.queueItemId && inv.status === 'Paid'
        : inv.patientId === p.patientId && inv.status === 'Paid'
    );
    const paidItemCodeCounts = new Map<string, number>();
    const paidItemNameCounts = new Map<string, number>();
    for (const paidInv of paidInvoicesForVisit) {
      for (const item of paidInv.lineItems || []) {
        if (item.itemCode) {
          const k = item.itemCode.toLowerCase();
          paidItemCodeCounts.set(k, (paidItemCodeCounts.get(k) || 0) + (item.quantity || 1));
        }
        if (item.description) {
          const k = item.description.toLowerCase();
          paidItemNameCounts.set(k, (paidItemNameCounts.get(k) || 0) + (item.quantity || 1));
        }
      }
    }

    // Auto-rehydrate any unbilled in-clinic procedures, consultations, health screenings, or screening labs for this visit
    try {
      const shouldCheckScreening = Boolean(p.queueItemId || p.visitType === 'PreventiveHealthAssessment');
      const [[procsData], [consultsData], [screeningsData], [labOrdersData]] = await Promise.all([
        clinicService.getProcedures(p.patientId),
        clinicService.getConsultations(p.patientId),
        shouldCheckScreening
          ? clinicService.getPatientHealthScreenings(p.patientId, p.queueItemId)
          : Promise.resolve([null, null] as const),
        shouldCheckScreening
          ? clinicService.getLabOrders(p.patientId, undefined, undefined, { includeUnsigned: true })
          : Promise.resolve([null, null] as const),
      ]);

      const updatedItems = [...initialItems];
      let addedCount = 0;

      const draftCodeCounts = new Map<string, number>();
      const draftNameCounts = new Map<string, number>();
      for (const item of initialItems) {
        if (item.code) {
          const k = item.code.toLowerCase();
          draftCodeCounts.set(k, (draftCodeCounts.get(k) || 0) + (item.qty || 1));
        }
        if (item.name) {
          const k = item.name.toLowerCase();
          draftNameCounts.set(k, (draftNameCounts.get(k) || 0) + (item.qty || 1));
        }
      }

      const visitConsultations = p.queueItemId
        ? (consultsData ?? []).filter((c) => c.queueItemId === p.queueItemId)
        : [];
      const isConsultationVisit =
        visitConsultations.length > 0 ||
        (Boolean(p.doctorId) && p.visitType !== 'PreventiveHealthAssessment');

      // Ensure consultation service fee is present if not already billed on THIS visit
      const hasConsultationItem = updatedItems.some(
        (i) => i.category?.toLowerCase() === 'consultation' || i.name.toLowerCase().includes('consultation')
      );
      const isConsultationPaidOnVisit = Array.from(paidItemNameCounts.keys()).some((name) =>
        name.includes('consultation')
      );

      if (
        !hasConsultationItem &&
        !isConsultationPaidOnVisit &&
        !p.isAlreadyBilled &&
        isConsultationVisit
      ) {
        const consultSvc = services.find(
          (s) => s.category?.toLowerCase() === 'consultation' || s.name.toLowerCase().includes('consultation')
        );
        const consultPrice = consultSvc?.standardPrice ?? clinicSettings?.defaultConsultationFee ?? 500;
        updatedItems.unshift({
          id: `consult-${Date.now()}`,
          code: consultSvc?.code || 'CONSULT',
          name: consultSvc?.name || 'General Medical Consultation',
          category: 'Consultation',
          price: consultPrice,
          qty: 1,
          doctorId: p.doctorId,
          doctorName: p.doctorName,
        });
        addedCount++;
      }

      // Resolve Health Screening episode for this visit (exclude Cancelled and EscalatedToConsultation)
      const visitScreening = (screeningsData ?? []).find(
        (s) =>
          s.status !== 'Cancelled' &&
          s.status !== 'EscalatedToConsultation' &&
          (!p.queueItemId || s.queueItemId === p.queueItemId)
      ) ?? null;
      setSelectedHealthScreening(visitScreening);

      const isYakapScreeningVisit =
        visitScreening?.workflowMode === 'YakapAvailment' ||
        (p.visitWorkflowMode === 'YakapAvailment' && p.visitType === 'PreventiveHealthAssessment');

      const activeCatalog = services.filter((s) => s.isActive !== false);
      const effectiveSettings = clinicSettings ?? settings;

      if (isYakapScreeningVisit) {
        const [covData] = await clinicService.getPatientPhilHealthCoverage(p.patientId);
        if (covData) {
          setYakapCoverage(covData);
        }
        if (!p.activeInvoice && !p.isAlreadyBilled) {
          const hasExistingYakapItem = updatedItems.some(
            (i) => i.code?.toUpperCase() === 'YAKAP-FPE'
          );
          if (!hasExistingYakapItem && updatedItems.length === 0) {
            updatedItems.push({
              id: `yakap-fpe-${visitScreening?.id || p.queueItemId || Date.now()}`,
              code: 'YAKAP-FPE',
              name: 'PhilHealth Annual Health Checkup',
              category: 'Preventive',
              price: 0,
              qty: 1,
              doctorId: visitScreening?.examinedByDoctorId || p.doctorId,
              doctorName: visitScreening?.examinedByDoctorName || p.doctorName,
            });
          }
          setDiscountType('PhilHealthKonsulta');
          setDiscountId(covData?.philHealthNumber || loadedPatientProfile?.philHealthNumber || '');
          setPaymentMethod('PhilHealthKonsulta');
          setReferenceNumber(
            visitScreening?.profilingTransNo ||
            covData?.currentYearFpeStatus?.profilingTransNo ||
            visitScreening?.philHealthAtc ||
            ''
          );
          if (updatedItems.length > 0) {
            setLineItems(consolidateLineItems(updatedItems));
          }
        }
      } else if (visitScreening && visitScreening.workflowMode === 'Regular') {
        const preferredCode = (effectiveSettings?.defaultHealthScreeningServiceCode || 'HEALTH-SCREEN')
          .trim()
          .toUpperCase();
        const screeningSvc =
          (visitScreening.serviceItemId
            ? activeCatalog.find((s) => s.id === visitScreening.serviceItemId)
            : undefined) ||
          (effectiveSettings?.defaultHealthScreeningServiceItemId
            ? activeCatalog.find((s) => s.id === effectiveSettings.defaultHealthScreeningServiceItemId)
            : undefined) ||
          activeCatalog.find((s) => s.code?.trim().toUpperCase() === preferredCode) ||
          activeCatalog.find((s) => s.code?.trim().toUpperCase() === 'HEALTH-SCREEN') ||
          activeCatalog.find((s) => s.name.toLowerCase().includes('health screening'));

        const screeningCode = screeningSvc?.code || preferredCode || 'HEALTH-SCREEN';
        const screeningName = screeningSvc?.name || 'Health Screening & Assessment';
        const codeKey = screeningCode.toLowerCase();
        const nameKey = screeningName.toLowerCase();
        const draftCodeRem = draftCodeCounts.get(codeKey) || 0;
        const draftNameRem = draftNameCounts.get(nameKey) || 0;
        const paidCodeRem = paidItemCodeCounts.get(codeKey) || 0;
        const paidNameRem = paidItemNameCounts.get(nameKey) || 0;

        if (draftCodeRem > 0 || draftNameRem > 0) {
          if (draftCodeRem > 0) draftCodeCounts.set(codeKey, draftCodeRem - 1);
          if (draftNameRem > 0) draftNameCounts.set(nameKey, draftNameRem - 1);
        } else if (paidCodeRem > 0 || paidNameRem > 0) {
          if (paidCodeRem > 0) paidItemCodeCounts.set(codeKey, paidCodeRem - 1);
          if (paidNameRem > 0) paidItemNameCounts.set(nameKey, paidNameRem - 1);
        } else {
          updatedItems.push({
            id: `screening-${visitScreening.id}`,
            code: screeningCode,
            name: screeningName,
            category: screeningSvc?.category || 'Consultation',
            price: screeningSvc?.standardPrice ?? 0,
            qty: 1,
            doctorId: visitScreening.examinedByDoctorId || p.doctorId,
            doctorName: visitScreening.examinedByDoctorName || p.doctorName,
          });
          addedCount++;
        }
      }

      // Check ordered in-clinic labs/diagnostics tied to this visit (regular consultations & screening visits)
      if (!isYakapScreeningVisit && labOrdersData && labOrdersData.length > 0) {
        const visitConsultIds = new Set(visitConsultations.map((c) => c.id));
        const visitLabOrders = labOrdersData.filter((lo) => {
          if (lo.status === 'Cancelled') return false;
          if (p.queueItemId && lo.queueItemId === p.queueItemId) return true;
          if (lo.consultationId && visitConsultIds.has(lo.consultationId)) return true;
          return !p.queueItemId && visitConsultIds.size === 0;
        });
        for (const lo of visitLabOrders) {
          for (const labItem of lo.items || []) {
            if (labItem.status === 'Cancelled' || (labItem as any).isDoneOutsideFacility) continue;
            const rawTestCode = ((labItem as any).testCode || '').trim();
            const matchedSvc = activeCatalog.find(
              (s) =>
                (rawTestCode && s.code?.toLowerCase() === rawTestCode.toLowerCase()) ||
                s.name.toLowerCase() === labItem.testName.toLowerCase()
            );
            const codeKey = (rawTestCode || matchedSvc?.code || '').toLowerCase();
            const nameKey = labItem.testName.toLowerCase();

            const draftCodeRem = codeKey ? (draftCodeCounts.get(codeKey) || 0) : 0;
            const draftNameRem = draftNameCounts.get(nameKey) || 0;
            if (draftCodeRem > 0 || draftNameRem > 0) {
              if (codeKey && draftCodeRem > 0) draftCodeCounts.set(codeKey, draftCodeRem - 1);
              if (draftNameRem > 0) draftNameCounts.set(nameKey, draftNameRem - 1);
              continue;
            }

            const paidCodeRem = codeKey ? (paidItemCodeCounts.get(codeKey) || 0) : 0;
            const paidNameRem = paidItemNameCounts.get(nameKey) || 0;
            if (paidCodeRem > 0 || paidNameRem > 0) {
              if (codeKey && paidCodeRem > 0) paidItemCodeCounts.set(codeKey, paidCodeRem - 1);
              if (paidNameRem > 0) paidItemNameCounts.set(nameKey, paidNameRem - 1);
              continue;
            }

            updatedItems.push({
              id: `lab-${labItem.id || Date.now()}-${Math.random()}`,
              code: rawTestCode || matchedSvc?.code || '',
              name: labItem.testName,
              category: labItem.category || matchedSvc?.category || 'Diagnostic',
              price: (labItem as any).diagnosticFee ?? matchedSvc?.standardPrice ?? 0,
              qty: 1,
              doctorId: lo.orderedByDoctorId || visitScreening?.examinedByDoctorId || p.doctorId,
              doctorName: lo.orderedByDoctorName || visitScreening?.examinedByDoctorName || p.doctorName,
            });
            addedCount++;
          }
        }
      }

      // Check for ordered in-clinic procedures not yet in line items and not already paid for this visit
      if (procsData && procsData.length > 0) {
        const visitProcedures = procsData.filter((proc) => {
          if (proc.status === 'Cancelled') return false;
          if (p.queueItemId) {
            return proc.queueItemId === p.queueItemId;
          }
          return false;
        });

        for (const proc of visitProcedures) {
          const codeKey = proc.procedureCode?.toLowerCase();
          const nameKey = proc.procedureName.toLowerCase();

          const draftCodeRem = codeKey ? (draftCodeCounts.get(codeKey) || 0) : 0;
          const draftNameRem = draftNameCounts.get(nameKey) || 0;
          if (draftCodeRem > 0 || draftNameRem > 0) {
            if (codeKey && draftCodeRem > 0) draftCodeCounts.set(codeKey, draftCodeRem - 1);
            if (draftNameRem > 0) draftNameCounts.set(nameKey, draftNameRem - 1);
            continue;
          }

          const paidCodeRem = codeKey ? (paidItemCodeCounts.get(codeKey) || 0) : 0;
          const paidNameRem = paidItemNameCounts.get(nameKey) || 0;
          if (paidCodeRem > 0 || paidNameRem > 0) {
            if (codeKey && paidCodeRem > 0) paidItemCodeCounts.set(codeKey, paidCodeRem - 1);
            if (paidNameRem > 0) paidItemNameCounts.set(nameKey, paidNameRem - 1);
            continue;
          }

          const matchedSvc = services.find(
            (s) =>
              s.name.toLowerCase() === proc.procedureName.toLowerCase() ||
              (proc.procedureCode && s.code === proc.procedureCode)
          );
          updatedItems.push({
            id: `proc-${proc.id || Date.now()}-${Math.random()}`,
            code: proc.procedureCode || matchedSvc?.code || '',
            name: proc.procedureName,
            category: proc.category || matchedSvc?.category || 'Procedure',
            price: matchedSvc?.standardPrice ?? 0,
            qty: 1,
            doctorId: proc.orderedByDoctorId || p.doctorId,
            doctorName: proc.orderedByDoctorName || p.doctorName,
          });
          addedCount++;
        }
      }

      if (addedCount > 0) {
        setLineItems(consolidateLineItems(updatedItems));
        if (p.isAlreadyBilled) {
          setSelectedPatient((prev) =>
            prev ? { ...prev, hasAddOnUnbilled: true, addOnUnbilledCount: addedCount } : prev
          );
          setAllowDuplicate(true);
          notify.info(
            `Detected ${addedCount} add-on unbilled item(s) for ${p.patientName}. Supplemental invoice enabled.`
          );
        } else {
          notify.info(`Auto-populated ${addedCount} visit service(s) for ${p.patientName}.`);
        }
      }
    } catch {
      // Non-fatal if procedure or screening lookup fails
    }
  }, [services, clinicSettings, settings, invoices]);

  const handleSelectRegistryPatient = useCallback(async (patient: ClinicPatient) => {
    const openInv = invoices.find(
      (inv) => inv.patientId === patient.id && (inv.status === 'Draft' || inv.status === 'PartiallyPaid')
    );
    const paidInv = invoices.find((inv) => inv.patientId === patient.id && inv.status === 'Paid');
    const bp: BillingPatient = {
      key: `registry-${patient.id}`,
      patientId: patient.id,
      patientName: patient.fullName || `${patient.firstName} ${patient.lastName}`,
      hasOpenSoa: Boolean(openInv),
      activeInvoice: openInv,
      isAlreadyBilled: !openInv && Boolean(paidInv),
      existingInvoiceNumber: openInv ? openInv.invoiceNumber : paidInv?.invoiceNumber,
    };
    await handleSelectPatient(bp);
    setIsRegistrySearchExpanded(false);
  }, [invoices, handleSelectPatient]);

  const handleSearchRegistry = useCallback(async () => {
    if (!registrySearch.trim()) return;
    setIsSearchingRegistry(true);
    setHasSearchedRegistry(true);
    try {
      const [res, err] = await clinicService.getPatients(registrySearch.trim());
      if (err || !res) {
        setRegistryResults([]);
      } else {
        setRegistryResults(res);
      }
    } catch {
      setRegistryResults([]);
    } finally {
      setIsSearchingRegistry(false);
    }
  }, [registrySearch]);

  const handleClearRegistrySearch = useCallback(() => {
    setRegistrySearch('');
    setRegistryResults([]);
    setHasSearchedRegistry(false);
  }, []);

  useEffect(() => {
    const term = registrySearch.trim();
    if (term.length < 2) {
      if (term.length === 0 && hasSearchedRegistry) {
        setRegistryResults([]);
        setHasSearchedRegistry(false);
      }
      return;
    }
    const timer = setTimeout(() => {
      handleSearchRegistry();
    }, 350);
    return () => clearTimeout(timer);
  }, [registrySearch, handleSearchRegistry, hasSearchedRegistry]);

  const handleSelectUnsettledInvoice = useCallback((inv: InvoiceRecord) => {
    const isPromissory = Boolean(
      inv.notes?.includes('[PROMISSORY NOTE]') ||
      inv.notes?.toLowerCase().includes('promissory') ||
      (inv as any).isDeferred
    );
    const p: BillingPatient = {
      key: `unsettled-${inv.id}`,
      patientId: inv.patientId || '',
      patientName: inv.patientName,
      queueItemId: inv.queueItemId,
      hasOpenSoa: true,
      activeInvoice: inv,
      isAlreadyBilled: false,
      existingInvoiceNumber: inv.invoiceNumber,
      isPromissory,
    };
    handleSelectPatient(p);
    setBillingMode('queue');
  }, [handleSelectPatient]);

  useEffect(() => {
    if (loading) return;
    const params = route.params as { patientId?: string; patientName?: string; invoiceId?: string } | undefined;
    if (params?.invoiceId && handledParamPatientRef.current !== params.invoiceId) {
      handledParamPatientRef.current = params.invoiceId;
      const matchedInv = invoices.find((x) => x.id === params.invoiceId);
      if (matchedInv) {
        handleSelectUnsettledInvoice(matchedInv);
        return;
      }
    }
    if (params?.patientId && handledParamPatientRef.current !== params.patientId) {
      handledParamPatientRef.current = params.patientId;
      const p = patients.find((x) => x.patientId === params.patientId);
      if (p) {
        handleSelectPatient(p);
      } else if (params.patientName) {
        const matchingDraft = invoices.find(
          (inv) => inv.patientId === params.patientId && (inv.status === 'Draft' || inv.status === 'PartiallyPaid')
        );
        const matchingPaid = invoices.find(
          (inv) => inv.patientId === params.patientId && inv.status === 'Paid'
        );
        const newP: BillingPatient = {
          key: `patient-${params.patientId}`,
          patientId: params.patientId,
          patientName: params.patientName,
          hasOpenSoa: Boolean(matchingDraft),
          activeInvoice: matchingDraft,
          isAlreadyBilled: !matchingDraft && Boolean(matchingPaid),
          existingInvoiceNumber: matchingDraft ? matchingDraft.invoiceNumber : matchingPaid?.invoiceNumber,
        };
        handleSelectPatient(newP);
      }
    }
  }, [route.params, patients, loading, invoices, handleSelectPatient, handleSelectUnsettledInvoice]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadInitialData();
    setRefreshing(false);
  }, [loadInitialData]);

  const retryLoad = useCallback(() => {
    setLoading(true);
    loadInitialData();
  }, [loadInitialData]);

  // Financial Computations
  const grossAmount = Math.round(
    lineItems.reduce((sum, item) => sum + item.price * item.qty, 0) * 100
  ) / 100;
  const discountBreakdown = computeBillingDiscount({
    grossAmount,
    discountType,
    philHealthCoveragePct,
    philHealthCeilingCap,
  });
  const discountPercentage = discountBreakdown.effectivePercentage;
  const discountAmount = discountBreakdown.discountAmount;
  const netAmount = discountBreakdown.netAmount;
  const philHealthCustomPctParam =
    discountType === 'PhilHealthKonsulta'
      ? parseOptionalNonNegativeNumber(philHealthCoveragePct) ?? 100
      : undefined;
  const philHealthCapParam =
    discountType === 'PhilHealthKonsulta'
      ? parseOptionalNonNegativeNumber(philHealthCeilingCap)
      : undefined;
  const previousPayments = activeInvoice?.amountPaid ?? 0;
  const balanceDue = Math.max(0, Math.round((netAmount - previousPayments) * 100) / 100);
  const paymentReferenceRequired = requiresPaymentReference(paymentMethod);
  const paymentReferenceCopy = getPaymentReferenceCopy(paymentMethod);
  const isMissingRequiredReference = paymentReferenceRequired && !referenceNumber.trim();

  const parsedPartial = parseFloat(partialAmount);
  const amountToCollect =
    isPartialPayment && !isNaN(parsedPartial) && parsedPartial > 0
      ? Math.min(balanceDue, Math.round(parsedPartial * 100) / 100)
      : balanceDue;

  const tenderedVal = parseFloat(cashTendered) || 0;
  const changeDue =
    paymentMethod === 'Cash'
      ? Math.max(0, Math.round((tenderedVal - amountToCollect) * 100) / 100)
      : 0;

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return services;
    return services.filter(
      (svc) =>
        svc.name.toLowerCase().includes(q) ||
        (svc.code && svc.code.toLowerCase().includes(q)) ||
        (svc.category && svc.category.toLowerCase().includes(q))
    );
  }, [services, serviceSearch]);

  const patientChoices =
    selectedPatient && !selectedPatient.isWalkInRetail && !patients.some((p) => p.key === selectedPatient.key)
      ? [selectedPatient, ...patients]
      : patients;

  const handleAddService = (svc: ClinicServiceItem) => {
    const targetDoctorId = selectedPatient?.doctorId;
    const targetDoctorName = selectedPatient?.doctorName || currentName;
    const targetCode = (svc.code || '').trim().toLowerCase();
    const targetName = svc.name.trim().toLowerCase();
    const targetPrice = svc.standardPrice;

    setLineItems((prev) => {
      const existingIndex = prev.findIndex((item) => {
        const itemCode = (item.code || '').trim().toLowerCase();
        const itemName = item.name.trim().toLowerCase();
        const itemDoctorId = (item.doctorId || '').trim();
        const itemDoctorName = (item.doctorName || '').trim().toLowerCase();

        const codeMatches = targetCode && itemCode ? itemCode === targetCode : itemName === targetName;
        const priceMatches = Math.abs(item.price - targetPrice) < 0.001;
        const doctorMatches = itemDoctorId && targetDoctorId
          ? itemDoctorId === targetDoctorId
          : itemDoctorId === (targetDoctorId || '') ||
            (!itemDoctorId && !targetDoctorId && itemDoctorName === (targetDoctorName || '').trim().toLowerCase());

        return codeMatches && priceMatches && doctorMatches;
      });

      if (existingIndex >= 0) {
        return prev.map((item, idx) =>
          idx === existingIndex ? { ...item, qty: item.qty + 1 } : item
        );
      }

      return [
        ...prev,
        {
          id: `li-${Date.now()}-${Math.random()}`,
          code: svc.code,
          name: svc.name,
          category: svc.category,
          price: svc.standardPrice,
          qty: 1,
          doctorId: targetDoctorId,
          doctorName: targetDoctorName,
        }
      ];
    });
  };

  const handleUpdateQty = (itemId: string, newQty: number) => {
    const validQty = Math.max(1, newQty);
    setLineItems(prev =>
      prev.map(item => (item.id === itemId ? { ...item, qty: validQty } : item))
    );
  };

  const handleAddCustomItem = () => {
    const name = customItemName.trim();
    const parsedPrice = parseFloat(customItemPrice);
    const qty = Math.max(1, parseInt(customItemQty, 10) || 1);
    const targetDoctorId = selectedPatient?.doctorId;
    const targetDoctorName = customItemDoctorName.trim() || selectedPatient?.doctorName || currentName;
    if (!name) {
      notify.warning('Item description required', {
        description: 'Enter a description for the custom supply, medication, or service.',
      });
      return;
    }
    if (isNaN(parsedPrice) || parsedPrice <= 0) {
      notify.warning('Invalid unit price', {
        description: 'Enter a unit price greater than ₱0.00.',
      });
      return;
    }
    const price = Math.round(parsedPrice * 100) / 100;

    setLineItems((prev) => {
      const targetName = name.toLowerCase();
      const existingIndex = prev.findIndex((item) => {
        const itemName = item.name.trim().toLowerCase();
        const itemDoctorId = (item.doctorId || '').trim();
        const itemDoctorName = (item.doctorName || '').trim().toLowerCase();

        const nameMatches = itemName === targetName;
        const priceMatches = Math.abs(item.price - price) < 0.001;
        const doctorMatches = itemDoctorId && targetDoctorId
          ? itemDoctorId === targetDoctorId
          : itemDoctorId === (targetDoctorId || '') ||
            (!itemDoctorId && !targetDoctorId && itemDoctorName === (targetDoctorName || '').trim().toLowerCase());

        return nameMatches && priceMatches && doctorMatches;
      });

      if (existingIndex >= 0) {
        return prev.map((item, idx) =>
          idx === existingIndex ? { ...item, qty: item.qty + qty } : item
        );
      }

      return [
        ...prev,
        {
          id: `custom-${Date.now()}-${Math.random()}`,
          code: `CUST-${Date.now().toString().slice(-4)}`,
          name,
          category: customItemCategory || 'Supply',
          price,
          qty,
          doctorId: targetDoctorId,
          doctorName: targetDoctorName,
        },
      ];
    });
    setCustomItemName('');
    setCustomItemPrice('');
    setCustomItemQty('1');
    setCustomItemCategory('Supply');
    setCustomItemModalVisible(false);
    notify.success('Custom item added', {
      description: `${qty} × ${name} (${formatPeso(price)}) added to this invoice.`,
      icon: 'listChecks',
    });
  };

  const handleDeferPayment = async () => {
    if (!selectedPatient) return;
    if (isTourSampleId(selectedPatient.key)) {
      notify.info('Sample preview invoice — finish or skip the tour to bill real patients.');
      return;
    }
    if (lineItems.length === 0) {
      notify.warning('Empty invoice', {
        description: 'Add at least one billable item before deferring payment.',
      });
      return;
    }
    const dueValidation = validateDateString(deferDueDate, { boundaryMode: 'futureOrToday' });
    if (!deferDueDate.trim() || !dueValidation.isValid) {
      notify.warning('Valid due date required', {
        description: dueValidation.errorMessage || 'Choose today or a future promissory due date.',
      });
      return;
    }
    if (!deferReason.trim()) {
      notify.warning('Reason required', {
        description: 'Enter a brief reason for deferring payment.',
      });
      return;
    }

    setIsDeferring(true);
    const guarantorText = deferGuarantor.trim() ? ` (Guarantor: ${deferGuarantor.trim()})` : '';
    const promissoryNote = `[PROMISSORY NOTE] Patient deferred payment due on ${dueValidation.formattedDate}. Reason: ${deferReason.trim()} (Auth: ${currentName || 'Authorized Cashier'})${guarantorText}`.trim();

    try {
      const lineItemsPayload = lineItems.map((l) => ({
        serviceItemId: undefined,
        itemCode: l.code,
        description: l.name,
        category: l.category,
        unitPrice: l.price,
        quantity: l.qty,
        doctorId: l.doctorId,
        doctorName: l.doctorName,
      }));

      if (activeInvoice) {
        const [updated, err] = await clinicService.updateInvoice(activeInvoice.id, {
          discountType,
          discountIdNumber: discountId,
          customDiscountPercentage: philHealthCustomPctParam,
          discountAmountCap: philHealthCapParam,
          notes: promissoryNote,
          lineItems: lineItemsPayload,
        });
        if (err || !updated) {
          throw new Error(err?.message || 'Could not update invoice with promissory note.');
        }
      } else {
        const [created, err] = await clinicService.createInvoice({
          patientId: selectedPatient.patientId,
          patientName: selectedPatient.patientName,
          queueItemId: selectedPatient.queueItemId,
          attendingDoctorId: selectedPatient.doctorId,
          discountType,
          discountIdNumber: discountId,
          customDiscountPercentage: philHealthCustomPctParam,
          discountAmountCap: philHealthCapParam,
          notes: promissoryNote,
          allowDuplicate: true,
          lineItems: lineItemsPayload,
        });
        if (err || !created) {
          throw new Error(err?.message || 'Could not create deferred invoice.');
        }
      }

      if (selectedPatient.queueItemId) {
        await clinicService.completeQueueItem(selectedPatient.queueItemId);
      }

      notify.success('Payment deferred', {
        description: `Promissory note saved for ${selectedPatient.patientName} (due ${dueValidation.formattedDate}). Moved to Unpaid Balances.`,
        icon: 'overdue',
      });
      setDeferModalVisible(false);
      setSelectedPatient(null);
      setActiveInvoice(null);
      setLineItems([]);
      await loadInitialData();
      setBillingMode('unsettled');
    } catch (err: any) {
      notify.error('Could not defer payment', {
        description: err?.message || 'Please check your connection and try again.',
      });
    } finally {
      setIsDeferring(false);
    }
  };

  const handleRemoveItem = (id: string) => {
    setLineItems(prev => prev.filter(i => i.id !== id));
  };

  const printLetterhead: PrintLetterhead = {
    header: letterhead?.header || facilityName || clinicSettings?.clinicName || 'Clinic EZ Healthcare',
    subHeader: letterhead?.subHeader,
    address: letterhead?.address,
    contact: letterhead?.contact,
    tin: taxIdentificationNumber || clinicSettings?.taxIdentificationNumber,
    accreditationNumber: accreditationNumber || clinicSettings?.accreditationNumber,
    dohLto: clinicSettings?.letterheadDohLto,
  };

  const handleDiscountTypeChange = (type: DiscountType) => {
    setDiscountType(type);
    setReferenceNumberTouched(false);
    if (type === 'SeniorCitizen') {
      setDiscountId(currentPatientProfile?.seniorCitizenId || '');
      setPhilHealthCoveragePct('100');
      setPhilHealthCeilingCap('');
    } else if (type === 'Pwd') {
      setDiscountId(currentPatientProfile?.pwdId || '');
      setPhilHealthCoveragePct('100');
      setPhilHealthCeilingCap('');
    } else if (type === 'PhilHealthKonsulta') {
      setDiscountId(currentPatientProfile?.philHealthNumber || '');
      const projected = computeBillingDiscount({
        grossAmount,
        discountType: 'PhilHealthKonsulta',
        philHealthCoveragePct,
        philHealthCeilingCap,
      });
      if (projected.netAmount === 0) {
        setPaymentMethod('PhilHealthKonsulta');
      } else if (paymentMethod === 'PhilHealthKonsulta') {
        setPaymentMethod('Cash');
      }
    } else {
      setDiscountId('');
      setPhilHealthCoveragePct('100');
      setPhilHealthCeilingCap('');
      if (paymentMethod === 'PhilHealthKonsulta') {
        setPaymentMethod('Cash');
      }
    }
  };

  const handlePhilHealthLimitChange = (nextPct: string, nextCap: string) => {
    setPhilHealthCoveragePct(nextPct);
    setPhilHealthCeilingCap(nextCap);
    const projected = computeBillingDiscount({
      grossAmount,
      discountType: 'PhilHealthKonsulta',
      philHealthCoveragePct: nextPct,
      philHealthCeilingCap: nextCap,
    });
    if (projected.netAmount > 0 && paymentMethod === 'PhilHealthKonsulta') {
      setPaymentMethod('Cash');
      setReferenceNumberTouched(false);
    } else if (projected.netAmount === 0 && grossAmount > 0 && paymentMethod === 'Cash') {
      setPaymentMethod('PhilHealthKonsulta');
      setReferenceNumberTouched(false);
    }
  };

  const handlePrintThermalReceipt = () => {
    if (!lastReceipt) return;
    printThermalReceipt(lastReceipt, printLetterhead);
  };

  const handlePrintOfficialReceiptPdf = async (
    receipt?: ReceiptSummary | InvoiceRecord,
    actionKey = 'or-pdf'
  ) => {
    const target = receipt || lastReceipt;
    if (!target) return;
    const invId = 'invoiceId' in target ? target.invoiceId : ('id' in target ? target.id : undefined);
    if (invId) {
      await runDocAction(actionKey, async () => {
        try {
          const opened = await openDocument(clinicService.getReceiptPdfUrl(invId));
          if (!opened) {
            notify.error('Could not open Receipt PDF', {
              description: 'The receipt PDF could not be loaded or your browser blocked the popup.',
            });
          }
        } catch {
          notify.error('Could not open Receipt PDF', {
            description: 'Please check your connection and try again.',
          });
        }
      });
      return;
    }
    handlePrintProfessionalReceipt(target);
  };

  const handleOpenInvoicePdf = async (invoiceId: string, actionKey: string) => {
    await runDocAction(actionKey, async () => {
      try {
        const opened = await openDocument(clinicService.getInvoicePdfUrl(invoiceId));
        if (!opened) {
          notify.error('Could not open SOA PDF', {
            description: 'The SOA PDF could not be loaded or your browser blocked the popup.',
          });
        }
      } catch {
        notify.error('Could not open SOA PDF', {
          description: 'Please check your connection and try again.',
        });
      }
    });
  };

  const handlePrintProfessionalReceipt = (receipt?: ReceiptSummary | InvoiceRecord) => {
    if (receipt) {
      if ('items' in receipt && Array.isArray((receipt as any).items)) {
        printProfessionalReceipt(receipt as ReceiptSummary, printLetterhead);
      } else {
        const inv = receipt as InvoiceRecord;
        const payment = inv.payments?.[0];
        const receiptData: ReceiptData = {
          orNumber: payment?.paymentNumber || inv.invoiceNumber.replace(/^INV-/, 'OR-'),
          invoiceNumber: inv.invoiceNumber,
          patientName: inv.patientName,
          patientId: inv.patientId,
          cashierName: payment?.receivedByStaffName || inv.billedByStaffName || currentName,
          paidAt: payment?.paymentDate
            ? formatClinicDateTime(payment.paymentDate)
            : formatClinicDateTime(inv.invoiceDate),
          paymentMethod: payment?.method || 'Cash',
          referenceNumber: payment?.referenceNumber,
          grossAmount: inv.grossAmount,
          discountType: inv.discountType,
          discountIdNumber: inv.discountIdNumber,
          discountAmount: inv.discountAmount,
          netAmount: inv.netAmount,
          cashTendered: payment?.method === 'Cash' ? payment.amount : undefined,
          change: 0,
          items: (inv.lineItems || []).map((li) => ({
            code: li.itemCode,
            description: li.description,
            category: li.category,
            unitPrice: li.unitPrice,
            quantity: li.quantity,
            totalPrice: li.totalPrice,
            doctorId: li.doctorId,
            doctorName: li.doctorName,
          })),
        };
        printProfessionalReceipt(receiptData, printLetterhead);
      }
    } else if (lastReceipt) {
      printProfessionalReceipt(lastReceipt, printLetterhead);
    }
  };

  const handleReprintPaidThermal = (inv: InvoiceRecord) => {
    const payment = inv.payments?.[0];
    const receiptData: ReceiptData = {
      orNumber: payment?.paymentNumber || inv.invoiceNumber,
      invoiceNumber: inv.invoiceNumber,
      patientName: inv.patientName,
      patientId: inv.patientId,
      cashierName: payment?.receivedByStaffName || inv.billedByStaffName || currentName,
      paidAt: payment?.paymentDate
        ? formatClinicDateTime(payment.paymentDate)
        : formatClinicDateTime(inv.invoiceDate),
      paymentMethod: payment?.method || 'Cash',
      referenceNumber: payment?.referenceNumber,
      grossAmount: inv.grossAmount,
      discountType: inv.discountType,
      discountIdNumber: inv.discountIdNumber,
      discountAmount: inv.discountAmount,
      netAmount: inv.netAmount,
      cashTendered: payment?.method === 'Cash' ? payment.amount : undefined,
      change: 0,
      items: (inv.lineItems || []).map((li) => ({
        code: li.itemCode,
        description: li.description,
        category: li.category,
        unitPrice: li.unitPrice,
        quantity: li.quantity,
        totalPrice: li.totalPrice,
        doctorId: li.doctorId,
        doctorName: li.doctorName,
      })),
    };
    printThermalReceipt(receiptData, printLetterhead);
  };

  const handlePrintInvoicePdf = async () => {
    await runDocAction('soa-banner-pdf', async () => {
      if (activeInvoice?.id) {
        try {
          const opened = await openDocument(clinicService.getInvoicePdfUrl(activeInvoice.id));
          if (!opened) {
            notify.error('Could not open SOA PDF', {
              description: 'The SOA PDF could not be loaded or your browser blocked the popup.',
            });
          }
        } catch {
          notify.error('Could not open SOA PDF', {
            description: 'Please check your connection and try again.',
          });
        }
        return;
      }

      if (!selectedPatient) {
        notify.warning('Select a patient first', {
          description: 'Choose a patient and add items before printing an SOA PDF.',
        });
        return;
      }

      try {
        const [blob, err] = await clinicService.downloadInvoicePreviewPdf({
          patientId: selectedPatient.patientId,
          patientName: selectedPatient.patientName,
          queueNumber: selectedPatient.queueNumber,
          attendingDoctorName: selectedPatient.doctorName,
          discountType,
          discountIdNumber: discountId.trim() || undefined,
          customDiscountPercentage: philHealthCustomPctParam,
          discountAmountCap: philHealthCapParam,
          lineItems: lineItems.map((li) => ({
            serviceItemId: undefined,
            itemCode: li.code,
            description: li.name,
            category: li.category,
            unitPrice: li.price,
            quantity: li.qty,
          })),
          notes: 'Statement of Account Preview',
        });
        if (blob && !err) {
          const opened = openDocumentBlob(blob);
          if (!opened) {
            notify.warning('Popup blocked', {
              description: 'Allow popups for this site to view the generated SOA PDF.',
            });
          }
        } else {
          notify.error('Could not generate SOA PDF', {
            description: err?.message || 'Please check your connection and try again.',
          });
        }
      } catch {
        notify.error('Could not generate SOA PDF', {
          description: 'An unexpected error occurred while preparing the SOA PDF.',
        });
      }
    });
  };

  const handleSettlePayment = async () => {
    setLastReceipt(null);

    if (!selectedPatient) {
      notify.warning('Select a patient', {
        description: 'Choose the patient to bill before collecting payment.',
      });
      return;
    }

    if (isTourSampleId(selectedPatient.key)) {
      notify.info('Sample preview invoice — finish or skip the tour to bill real patients.');
      return;
    }

    if (!currentStaff) {
      notify.warning('Choose who you are working as', {
        description: "Select your name under 'Working as' in the sidebar so the receipt shows who collected this payment.",
      });
      return;
    }

    if (lineItems.length === 0) {
      notify.warning('Empty invoice', {
        description: 'Add at least one billable service or item before collecting payment.',
      });
      return;
    }

    if ((discountType === 'SeniorCitizen' || discountType === 'Pwd') && discountId.trim().length < 3) {
      notify.warning('Valid discount ID required', {
        description: 'Enter a valid Senior OSCA ID or PWD ID number (at least 3 characters) to apply the 20% statutory discount.',
      });
      return;
    }

    if (amountToCollect <= 0 && balanceDue > 0) {
      notify.warning('No outstanding balance to collect.');
      return;
    }

    if (requiresPaymentReference(paymentMethod) && !referenceNumber.trim()) {
      setReferenceNumberTouched(true);
      notify.warning(paymentReferenceCopy.toastTitle, {
        description: paymentReferenceCopy.toastDescription,
      });
      return;
    }

    if (paymentMethod === 'Cash' && tenderedVal < amountToCollect) {
      notify.warning('Insufficient cash tendered', {
        description: `Amount to collect is ${formatPeso(amountToCollect)}.`,
      });
      return;
    }

    const isRetail = billingMode === 'retail' || Boolean(selectedPatient.isWalkInRetail);
    const effWalkInName = isRetail ? walkInCustomerName.trim() : selectedPatient.patientName;

    if (isRetail && !effWalkInName) {
      setWalkInCustomerTouched(true);
      notify.warning('Customer name required', {
        description: 'Enter a customer name before completing a walk-in sale.',
      });
      return;
    }

    setIsProcessing(true);

    let invoiceToPayId: string;
    let orNumber: string;

    if (activeInvoice) {
      invoiceToPayId = activeInvoice.id;
      orNumber = activeInvoice.invoiceNumber;

      const [updatedInvoice, updateErr] = await clinicService.updateInvoice(activeInvoice.id, {
        discountType,
        discountIdNumber: discountId,
        customDiscountPercentage: philHealthCustomPctParam,
        discountAmountCap: philHealthCapParam,
        notes: isPartialPayment && amountToCollect < balanceDue
          ? `Partial payment via ${paymentMethod}`
          : isRetail
          ? `Retail POS sale via ${paymentMethod}`
          : `Settled via ${paymentMethod}`,
        lineItems: lineItems.map(l => ({
          itemCode: l.code,
          description: l.name,
          category: l.category,
          unitPrice: l.price,
          quantity: l.qty,
          doctorId: l.doctorId,
          doctorName: l.doctorName,
        })),
      });

      if (updateErr || !updatedInvoice) {
        setIsProcessing(false);
        notify.error('Could not update invoice', {
          description: updateErr?.message || 'The Statement of Account could not be updated. Please try again.',
        });
        return;
      }
    } else {
      if (selectedPatient.isAlreadyBilled && !allowDuplicate && !isRetail && !selectedPatient.hasAddOnUnbilled) {
        setIsProcessing(false);
        notify.warning('Duplicate invoice blocked', {
          description: `Invoice #${selectedPatient.existingInvoiceNumber} was already issued for this visit. Allow an extra bill below to proceed.`,
        });
        return;
      }

      const invoicePayload = {
        patientId: isRetail ? undefined : selectedPatient.patientId,
        patientName: effWalkInName,
        isWalkInRetail: isRetail,
        walkInCustomerName: isRetail ? effWalkInName : undefined,
        queueItemId: selectedPatient.queueItemId,
        attendingDoctorId: selectedPatient.doctorId,
        discountType,
        discountIdNumber: discountId,
        customDiscountPercentage: philHealthCustomPctParam,
        discountAmountCap: philHealthCapParam,
        notes: isPartialPayment && amountToCollect < balanceDue
          ? `Partial payment via ${paymentMethod}`
          : isRetail
          ? `Retail POS sale via ${paymentMethod}`
          : `Settled via ${paymentMethod}`,
        allowDuplicate: isRetail ? true : (allowDuplicate || Boolean(selectedPatient.hasAddOnUnbilled)),
        lineItems: lineItems.map(l => ({
          serviceItemId: undefined,
          itemCode: l.code,
          description: l.name,
          category: l.category,
          unitPrice: l.price,
          quantity: l.qty,
          doctorId: l.doctorId,
          doctorName: l.doctorName,
        })),
      };

      const [invoice, invErr] = await clinicService.createInvoice(invoicePayload);

      if (invErr || !invoice) {
        setIsProcessing(false);
        notify.error('Invoice not created', {
          description: invErr?.message || 'The invoice could not be created. Please try again.',
        });
        return;
      }

      invoiceToPayId = invoice.id;
      orNumber = invoice.invoiceNumber;
    }

    if (amountToCollect > 0 || balanceDue === 0) {
      const isPartial = isPartialPayment && amountToCollect < balanceDue;
      const [paidInvoice, payErr] = await clinicService.recordPayment(invoiceToPayId, {
        amount: amountToCollect,
        method: paymentMethod,
        referenceNumber: referenceNumber?.trim() || undefined,
        notes: isPartial
          ? `Partial payment received from ${effWalkInName} by ${currentName}`
          : balanceDue === 0
          ? `Settled (₱0.00 / 100% discount / ${paymentMethod}) by ${currentName}${referenceNumber ? ` [Ref: ${referenceNumber.trim()}]` : ''}`
          : `Received from ${effWalkInName} by ${currentName}`,
      });

      if (payErr || !paidInvoice) {
        setIsProcessing(false);
        Alert.alert(
          'Payment not recorded',
          `Invoice ${orNumber} was prepared but the payment could not be recorded: ${
            payErr?.message || 'unknown error'
          }. Check the invoice before trying again to avoid billing twice.`,
        );
        return;
      }

      const latestPayment = paidInvoice.payments[paidInvoice.payments.length - 1];
      if (latestPayment) {
        orNumber = latestPayment.paymentNumber;
      }
    }

    setIsProcessing(false);

    const receiptItems: ReceiptItem[] = lineItems.map((li) => ({
      code: li.code,
      description: li.name,
      category: li.category,
      unitPrice: li.price,
      quantity: li.qty,
      totalPrice: li.price * li.qty,
      doctorId: li.doctorId,
      doctorName: li.doctorName,
    }));

    setLastReceipt({
      invoiceId: invoiceToPayId,
      orNumber,
      invoiceNumber: activeInvoice?.invoiceNumber,
      patientName: effWalkInName,
      patientId: isRetail ? undefined : selectedPatient.patientId,
      cashierName: currentName,
      paidAt: formatClinicDateTime(new Date()),
      paymentMethod,
      referenceNumber: referenceNumber || undefined,
      grossAmount,
      discountType,
      discountIdNumber: discountId,
      discountAmount,
      netAmount: amountToCollect,
      cashTendered: paymentMethod === 'Cash' ? tenderedVal : undefined,
      change: changeDue,
      items: receiptItems,
    });
    setReceiptModalVisible(true);

    const remainingAfterPayment = Math.max(0, Math.round((balanceDue - amountToCollect) * 100) / 100);
    const methodLabel = formatPaymentMethodDisplay(paymentMethod);
    if (isPartialPayment && amountToCollect < balanceDue) {
      notify.success('Partial payment collected', {
        description: `${formatPeso(amountToCollect)} via ${methodLabel} (OR #${orNumber}). Remaining balance: ${formatPeso(remainingAfterPayment)}.`,
        icon: 'paymentSettled',
        action: {
          label: 'View receipt',
          icon: 'receiptText',
          onPress: () => setReceiptModalVisible(true),
        },
      });
    } else if (balanceDue === 0) {
      notify.success('Payment collected', {
        description: `Zero-balance settlement recorded via ${methodLabel}. OR #${orNumber} issued.`,
        icon: 'paymentSettled',
        action: {
          label: 'View receipt',
          icon: 'receiptText',
          onPress: () => setReceiptModalVisible(true),
        },
      });
    } else {
      notify.success('Payment collected', {
        description: `${formatPeso(amountToCollect)} via ${methodLabel} for ${effWalkInName}. OR #${orNumber}.`,
        icon: 'paymentSettled',
        action: {
          label: 'View receipt',
          icon: 'receiptText',
          onPress: () => setReceiptModalVisible(true),
        },
      });
    }

    // Auto-complete linked queue ticket on full payment settlement (F13)
    if ((!isPartialPayment || amountToCollect >= balanceDue || balanceDue === 0) && selectedPatient?.queueItemId) {
      clinicService.completeQueueItem(selectedPatient.queueItemId).catch(() => {});
    }

    // Persist Senior Citizen / PWD ID to patient profile in background if updated
    if (currentPatientProfile && selectedPatient && !selectedPatient.isWalkInRetail) {
      const seniorIdChanged =
        discountType === 'SeniorCitizen' &&
        discountId.trim() &&
        currentPatientProfile.seniorCitizenId !== discountId.trim();
      const pwdIdChanged =
        discountType === 'Pwd' &&
        discountId.trim() &&
        currentPatientProfile.pwdId !== discountId.trim();

      if (seniorIdChanged || pwdIdChanged) {
        clinicService
          .updatePatient(selectedPatient.patientId, {
            ...currentPatientProfile,
            seniorCitizenId:
              discountType === 'SeniorCitizen'
                ? discountId.trim()
                : currentPatientProfile.seniorCitizenId,
            pwdId:
              discountType === 'Pwd' ? discountId.trim() : currentPatientProfile.pwdId,
          })
          .catch(() => {});
      }
    }

    const hadExistingInvoice = Boolean(activeInvoice);
    setRemittance(prev =>
      prev
        ? {
            grossToday: hadExistingInvoice ? prev.grossToday : prev.grossToday + grossAmount,
            cashInDrawer: paymentMethod === 'Cash' ? prev.cashInDrawer + amountToCollect : prev.cashInDrawer,
            gcashCollected: paymentMethod === 'GCash' ? prev.gcashCollected + amountToCollect : prev.gcashCollected,
            discountsGiven: hadExistingInvoice ? prev.discountsGiven : prev.discountsGiven + discountAmount,
            totalUnpaidBalances: hadExistingInvoice
              ? Math.max(0, (prev.totalUnpaidBalances ?? 0) - amountToCollect)
              : (prev.totalUnpaidBalances ?? 0) + remainingAfterPayment,
          }
        : prev,
    );

    // Reset billing form to prevent accidental duplicate submission
    if (isRetail) {
      setLineItems([]);
      setCashTendered('');
      setReferenceNumber('');
      setReferenceNumberTouched(false);
      setDiscountId('');
      setDiscountType('None');
      setPhilHealthCoveragePct('100');
      setPhilHealthCeilingCap('');
      setIsPartialPayment(false);
      setPartialAmount('');
      setWalkInCustomerName('');
      setWalkInCustomerTouched(false);
      setSelectedPatient({
        key: 'retail-walk-in',
        patientId: '',
        patientName: '',
        isWalkInRetail: true,
      });
    } else {
      setSelectedPatient(null);
      setActiveInvoice(null);
      setCurrentPatientProfile(null);
      setSelectedHealthScreening(null);
      setYakapCoverage(null);
      setTrackYakapCoPayment(false);
      setYakapCoPaymentAmount('');
      setLineItems([]);
      setCashTendered('');
      setReferenceNumber('');
      setReferenceNumberTouched(false);
      setDiscountId('');
      setDiscountType('None');
      setPhilHealthCoveragePct('100');
      setPhilHealthCeilingCap('');
      setIsPartialPayment(false);
      setPartialAmount('');
      setAllowDuplicate(false);
    }

    // Clear route param so subsequent loadInitialData does NOT re-select this patient!
    handledParamPatientRef.current = null;
    const currentRouteParams = route.params as { patientId?: string; patientName?: string } | undefined;
    if (currentRouteParams?.patientId) {
      navigation.setParams({ patientId: undefined, patientName: undefined });
    }

    await loadInitialData();
  };

  const renderTotals = () => (
    <View style={styles.statsRow}>
      {loading ? (
        <>
          <SkeletonStat style={isMobile ? styles.statItemMobile : styles.statItem} />
          <SkeletonStat style={isMobile ? styles.statItemMobile : styles.statItem} />
          <SkeletonStat style={isMobile ? styles.statItemMobile : styles.statItem} />
          <SkeletonStat style={isMobile ? styles.statItemMobile : styles.statItem} />
        </>
      ) : loadErrors.eod || !remittance ? (
        <ErrorState
          compact
          title="Today's totals unavailable"
          message={loadErrors.eod}
          onRetry={retryLoad}
          style={styles.statsError}
        />
      ) : (
        <>
          <StatCard
            label="Invoiced today"
            value={formatPeso(remittance.grossToday)}
            icon="peso"
            animated
            compact={!isWide}
            style={!isWide ? styles.statItemMobile : styles.statItem}
          />
          <StatCard
            label="Cash in drawer"
            value={formatPeso(remittance.cashInDrawer)}
            icon="cash"
            valueColor={theme.colors.successText}
            animated
            compact={!isWide}
            style={!isWide ? styles.statItemMobile : styles.statItem}
          />
          <StatCard
            label="GCash"
            value={formatPeso(remittance.gcashCollected)}
            icon="smartphone"
            valueColor={theme.colors.primary}
            animated
            compact={!isWide}
            style={!isWide ? styles.statItemMobile : styles.statItem}
          />
          {typeof remittance.totalUnpaidBalances === 'number' && remittance.totalUnpaidBalances > 0 && (
            <StatCard
              label="Unpaid balance"
              value={formatPeso(remittance.totalUnpaidBalances)}
              icon="overdue"
              valueColor={theme.colors.emergencyText}
              animated
              compact={!isWide}
              style={!isWide ? styles.statItemMobile : styles.statItem}
            />
          )}
        </>
      )}
    </View>
  );

  const activePatients = patientChoices.filter(
    (p) => !p.isWalkInRetail && (!p.isAlreadyBilled || p.hasOpenSoa || p.hasAddOnUnbilled) && !p.isPromissory
  );
  const patientsToBill = selectedPatient && !activePatients.some((p) => p.key === selectedPatient.key) && !selectedPatient.isWalkInRetail
    ? [selectedPatient, ...activePatients]
    : activePatients;
  const paidInvoicesToday = invoices.filter((i) => i.status === 'Paid');
  const unsettledInvoices = invoices.filter((i) => {
    if (i.status === 'Paid' || i.status === 'Voided' || i.status === 'Refunded') return false;
    const balance = i.balanceDue ?? Math.max(0, i.netAmount - (i.amountPaid ?? 0));
    return balance > 0;
  });

  const renderPatientSelector = () => (
    <Card>
      <CardHeader title="Patient to bill" icon="patient" />
      {loading ? (
        <SkeletonList rows={2} rowHeight={theme.sizes.controlMd} />
      ) : loadErrors.queue ? (
        <ErrorState compact title="Queue unavailable" message={loadErrors.queue} onRetry={retryLoad} />
      ) : patientsToBill.length === 0 ? (
        <EmptyState
          icon="patients"
          title="No patients waiting to be billed"
          description="Checked-in patients and completed encounters awaiting payment appear here."
        />
      ) : (
        <View style={styles.chipRow}>
          {patientsToBill.map(p => {
            const isSelected = selectedPatient?.key === p.key;
            const isDv = p.isDirectVisit || p.queueNumber?.startsWith('DV-');
            const queueLabel = p.queueNumber ? (isDv ? `Direct • ${p.queueNumber}` : p.queueNumber) : null;
            const chipLabel = queueLabel ? `${queueLabel} · ${p.patientName}` : p.patientName;
            const statusMeta = p.hasOpenSoa
              ? 'SOA Ready'
              : p.hasAddOnUnbilled
              ? 'Add-on Unbilled'
              : undefined;
            return (
              <Chip
                key={p.key}
                size="md"
                selected={isSelected}
                tone={p.hasOpenSoa && !isSelected ? 'warning' : 'primary'}
                icon={isSelected ? 'check' : p.hasOpenSoa ? 'receipt' : 'patient'}
                label={chipLabel}
                meta={statusMeta}
                testID={`billing-patient-chip-${p.key}`}
                onPress={() => handleSelectPatient(p)}
              />
            );
          })}
        </View>
      )}
    </Card>
  );

  const renderBilledAndPaidToday = () => (
    <Card style={styles.billedCard}>
      <CardHeader
        title="Paid Receipts Today"
        icon="paymentSettled"
        rightAction={<Badge label={`${paidInvoicesToday.length}`} variant="success" size="sm" />}
      />
      {paidInvoicesToday.length === 0 ? (
        <EmptyState
          icon="paymentSettled"
          title="No receipts issued today"
          description="Settled invoices will appear here for quick reprinting and SOA lookup."
        />
      ) : (
        <View style={styles.billedList}>
          {paidInvoicesToday.map((inv) => {
            const payment = inv.payments?.[0];
            const receiptOr = payment?.paymentNumber || inv.invoiceNumber;
            const payTime = payment?.paymentDate
              ? formatClinicTime(payment.paymentDate)
              : formatClinicTime(inv.invoiceDate);
            const orActionKey = `or-pdf-${inv.id}`;
            const soaActionKey = `soa-pdf-${inv.id}`;
            const isReceiptBusy = isDocBusy(orActionKey) || isDocBusy(soaActionKey);
            const mobileReceiptMenuItems: ActionMenuItem[] = [
              {
                id: 'thermal',
                label: 'Print OR (Thermal Paper)',
                hint: '80mm / 58mm thermal slip',
                icon: 'print',
                onPress: () => handleReprintPaidThermal(inv),
              },
              {
                id: 'or-pdf',
                label: isDocBusy(orActionKey) ? 'Opening OR PDF...' : 'Print OR (PDF)',
                hint: 'Official Receipt document',
                icon: 'receiptText',
                disabled: isDocBusy(orActionKey),
                onPress: () => handlePrintOfficialReceiptPdf(inv, orActionKey),
              },
              {
                id: 'soa-pdf',
                label: isDocBusy(soaActionKey) ? 'Opening SOA PDF...' : 'View SOA (PDF)',
                hint: 'Statement of Account',
                icon: 'receipt',
                dividerBefore: true,
                disabled: isDocBusy(soaActionKey),
                onPress: () => handleOpenInvoicePdf(inv.id, soaActionKey),
              },
            ];
            return (
              <View key={inv.id} style={styles.billedRow}>
                <View style={styles.listRowInfo}>
                  <View style={styles.billedTitleRow}>
                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                      {inv.patientName}
                    </ThemedText>
                    <Badge label={`OR #${receiptOr}`} variant="success" size="sm" />
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {payTime} • {formatPaymentMethodDisplay(payment?.method)} • Net: {formatPeso(inv.netAmount)}
                    {inv.attendingDoctorName
                      ? ` • ${/^dr\.?\s/i.test(inv.attendingDoctorName.trim()) ? inv.attendingDoctorName.trim() : `Dr. ${inv.attendingDoctorName.trim()}`}`
                      : ''}
                  </ThemedText>
                </View>
                <View style={styles.billedActionsRow}>
                  {isMobile ? (
                    <ActionMenu
                      align="left"
                      triggerAriaLabel={`Receipt actions for ${inv.patientName}`}
                      items={mobileReceiptMenuItems}
                      customTrigger={({ open, isOpen }) => (
                        <Button
                          size="sm"
                          variant="outline"
                          icon="print"
                          rightIcon={isOpen ? 'chevronUp' : 'chevronDown'}
                          title={isReceiptBusy ? 'Opening...' : 'Receipt actions'}
                          loading={isReceiptBusy}
                          onPress={open}
                          testID={`paid-receipt-actions-${inv.id}`}
                        />
                      )}
                    />
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        icon="print"
                        title="Print OR (Thermal Paper)"
                        onPress={() => handleReprintPaidThermal(inv)}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        icon="receiptText"
                        title="Print OR (PDF)"
                        loading={isDocBusy(orActionKey)}
                        onPress={() => handlePrintOfficialReceiptPdf(inv, orActionKey)}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="receipt"
                        title="View SOA (PDF)"
                        loading={isDocBusy(soaActionKey)}
                        onPress={() => handleOpenInvoicePdf(inv.id, soaActionKey)}
                      />
                    </>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );

  const renderReceiptModal = () => (
    <Modal
      visible={receiptModalVisible}
      onClose={() => setReceiptModalVisible(false)}
      title="Payment Received"
      subtitle={
        lastReceipt
          ? `OR #${lastReceipt.orNumber}${facilityName ? ` · ${facilityName}` : ''} · ${lastReceipt.paidAt}`
          : undefined
      }
      maxWidth={540}
      footer={
        lastReceipt ? (
          <View style={styles.modalFooterRow}>
            {isMobile ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  title="Done"
                  onPress={() => setReceiptModalVisible(false)}
                />
                <ActionMenu
                  align="right"
                  triggerAriaLabel="Print and download receipt options"
                  items={[
                    {
                      id: 'receipt-modal-thermal',
                      label: 'Thermal Receipt',
                      hint: '80mm / 58mm thermal slip',
                      icon: 'print',
                      onPress: handlePrintThermalReceipt,
                    },
                    {
                      id: 'receipt-modal-or-pdf',
                      label: isDocBusy('or-pdf-modal') ? 'Opening Receipt PDF...' : 'Receipt PDF',
                      hint: 'Official Receipt document',
                      icon: 'receiptText',
                      disabled: isDocBusy('or-pdf-modal'),
                      onPress: () => handlePrintOfficialReceiptPdf(lastReceipt, 'or-pdf-modal'),
                    },
                    {
                      id: 'receipt-modal-soa-pdf',
                      label: isDocBusy('soa-pdf-modal') ? 'Opening SOA PDF...' : 'SOA PDF',
                      hint: 'Statement of Account',
                      icon: 'receipt',
                      dividerBefore: true,
                      disabled: !lastReceipt.invoiceId || isDocBusy('soa-pdf-modal'),
                      onPress: () => {
                        if (lastReceipt.invoiceId) {
                          handleOpenInvoicePdf(lastReceipt.invoiceId, 'soa-pdf-modal');
                        }
                      },
                    },
                  ]}
                  customTrigger={({ open, isOpen }) => {
                    const isModalDocBusy = isDocBusy('or-pdf-modal') || isDocBusy('soa-pdf-modal');
                    return (
                      <Button
                        size="sm"
                        variant="primary"
                        icon="print"
                        rightIcon={isOpen ? 'chevronUp' : 'chevronDown'}
                        title={isModalDocBusy ? 'Opening...' : 'Print & PDF'}
                        loading={isModalDocBusy}
                        onPress={open}
                        testID="receipt-modal-actions-menu"
                      />
                    );
                  }}
                />
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  icon="print"
                  variant="primary"
                  title="Thermal Receipt"
                  onPress={handlePrintThermalReceipt}
                />
                <Button
                  size="sm"
                  icon="receiptText"
                  variant="secondary"
                  title="Receipt PDF"
                  loading={isDocBusy('or-pdf-modal')}
                  onPress={() => handlePrintOfficialReceiptPdf(lastReceipt, 'or-pdf-modal')}
                />
                <Button
                  size="sm"
                  variant="outline"
                  icon="receipt"
                  title="SOA PDF"
                  loading={isDocBusy('soa-pdf-modal')}
                  disabled={!lastReceipt.invoiceId}
                  onPress={() => {
                    if (lastReceipt.invoiceId) {
                      handleOpenInvoicePdf(lastReceipt.invoiceId, 'soa-pdf-modal');
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  title="Done"
                  onPress={() => setReceiptModalVisible(false)}
                />
              </>
            )}
          </View>
        ) : undefined
      }
    >
      {lastReceipt && (
        <View style={styles.receiptModalBody}>
          <View style={styles.receiptModalHeader}>
            <View style={styles.receiptHeroBadge}>
              <Icon name="paymentSettled" size={theme.sizes.iconLg} color={theme.colors.successText} />
            </View>
            <AnimatedNumber
              value={formatPeso(lastReceipt.netAmount)}
              variant="h2"
              color={theme.colors.successText}
              animateOnMount
              durationMs={420}
            />
            <Badge
              label={`OR #${lastReceipt.orNumber}`}
              variant="success"
              size="sm"
              style={styles.receiptOrBadge}
            />
          </View>

          <View style={styles.receiptModalInfoCard}>
            <View style={styles.summaryRow}>
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                Patient
              </ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.text} style={styles.summaryValue}>
                {lastReceipt.patientName}
              </ThemedText>
            </View>
            <View style={styles.summaryRow}>
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                Payment method
              </ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.text} style={styles.summaryValue}>
                {formatPaymentMethodDisplay(lastReceipt.paymentMethod)}
                {lastReceipt.referenceNumber ? ` (${lastReceipt.referenceNumber})` : ''}
              </ThemedText>
            </View>
            <View style={styles.summaryRow}>
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                Cashier
              </ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.text} style={styles.summaryValue}>
                {lastReceipt.cashierName}
              </ThemedText>
            </View>
            {lastReceipt.discountAmount > 0 && (
              <View style={styles.summaryRow}>
                <ThemedText variant="body" color={theme.colors.emergencyText}>
                  Discount ({formatDiscountLabel(lastReceipt.discountType)})
                </ThemedText>
                <AnimatedNumber
                  value={`-${formatPeso(lastReceipt.discountAmount)}`}
                  variant="bodyBold"
                  color={theme.colors.emergencyText}
                  animateOnMount
                  durationMs={340}
                  style={styles.summaryValue}
                />
              </View>
            )}
            <View style={[styles.summaryRow, styles.receiptNetRow]}>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Amount settled
              </ThemedText>
              <AnimatedNumber
                value={formatPeso(lastReceipt.netAmount)}
                variant="h3"
                color={theme.colors.successText}
                animateOnMount
                durationMs={380}
                style={styles.summaryValue}
              />
            </View>
            {lastReceipt.change > 0 && (
              <View style={styles.summaryRow}>
                <ThemedText variant="body" color={theme.colors.textSecondary}>
                  Change returned
                </ThemedText>
                <AnimatedNumber
                  value={formatPeso(lastReceipt.change)}
                  variant="bodyBold"
                  color={theme.colors.text}
                  animateOnMount
                  durationMs={340}
                  style={styles.summaryValue}
                />
              </View>
            )}
          </View>
        </View>
      )}
    </Modal>
  );

  const isSelectedYakapScreening = Boolean(
    selectedHealthScreening?.workflowMode === 'YakapAvailment' ||
      (selectedPatient?.visitWorkflowMode === 'YakapAvailment' &&
        selectedPatient?.visitType === 'PreventiveHealthAssessment')
  );

  const activeYakapEnlistment = useMemo(() => {
    if (!yakapCoverage?.enlistments?.length) return null;
    const fpeEnlistmentId = yakapCoverage.currentYearFpeStatus?.enlistmentId;
    return (
      (fpeEnlistmentId
        ? yakapCoverage.enlistments.find((e) => e.id === fpeEnlistmentId)
        : undefined) || yakapCoverage.enlistments[0]
    );
  }, [yakapCoverage]);

  const upsertYakapCoPaymentLineItem = (enabled: boolean, rawAmount: string) => {
    const parsed = Math.max(0, parseFloat(rawAmount) || 0);
    setLineItems((prev) => {
      const withoutCopay = prev.filter((item) => item.code !== 'YAKAP-COPAY');
      if (!enabled || parsed <= 0) {
        return withoutCopay;
      }
      return [
        ...withoutCopay,
        {
          id: 'yakap-copay',
          code: 'YAKAP-COPAY',
          name: 'PhilHealth Annual Checkup Optional Co-Payment',
          category: 'Co-Payment',
          price: parsed,
          qty: 1,
          doctorId: selectedHealthScreening?.examinedByDoctorId || selectedPatient?.doctorId,
          doctorName: selectedHealthScreening?.examinedByDoctorName || selectedPatient?.doctorName,
        },
      ];
    });
    if (enabled && parsed > 0) {
      setDiscountType('None');
      if (paymentMethod === 'PhilHealthKonsulta') {
        setPaymentMethod('Cash');
      }
    } else {
      setDiscountType('PhilHealthKonsulta');
      setPaymentMethod('PhilHealthKonsulta');
    }
  };

  const renderInvoiceItems = () => {
    const canPrintSoa = Boolean(activeInvoice || (!selectedPatient?.isWalkInRetail && lineItems.length > 0));
    const mobileInvoiceMenuItems: ActionMenuItem[] = [
      {
        id: 'invoice-add-custom',
        label: 'Custom Supply / Med',
        hint: 'Add clinic supply, medication, or custom charge',
        icon: 'plus',
        onPress: () => {
          setCustomItemDoctorName(selectedPatient?.doctorName || currentName);
          setCustomItemModalVisible(true);
        },
      },
      ...(canPrintSoa
        ? [
            {
              id: 'invoice-print-soa',
              label: isDocBusy('soa-banner-pdf') ? 'Opening SOA PDF...' : 'Print SOA (PDF)',
              hint: 'Statement of Account document',
              icon: 'receiptText' as IconName,
              dividerBefore: true,
              disabled: isDocBusy('soa-banner-pdf'),
              onPress: handlePrintInvoicePdf,
            },
          ]
        : []),
    ];

    return (
    <Card>
      <CardHeader
        title="Invoice items"
        icon="listChecks"
        rightAction={
          isMobile ? (
            <View style={styles.cardHeaderRightRow}>
              <Badge label={`${lineItems.length}`} variant="neutral" />
              <ActionMenu
                align="right"
                triggerAriaLabel="Invoice item actions"
                items={mobileInvoiceMenuItems}
                customTrigger={({ open, isOpen }) => (
                  <Button
                    size="xs"
                    variant="outline"
                    icon="receiptText"
                    rightIcon={isOpen ? 'chevronUp' : 'chevronDown'}
                    title="Actions"
                    loading={isDocBusy('soa-banner-pdf')}
                    onPress={open}
                    testID="billing-invoice-actions-menu"
                  />
                )}
              />
            </View>
          ) : (
            <Badge label={`${lineItems.length}`} variant="neutral" />
          )
        }
      />

      {isSelectedYakapScreening && (
        <View style={styles.yakapCoveredBanner} testID="billing-yakap-fpe-banner">
          <View style={styles.yakapCoveredHeader}>
            <Badge
              label="PhilHealth Annual Checkup Covered (₱0.00)"
              variant="success"
              size="sm"
              icon="shieldCheck"
            />
            {selectedHealthScreening?.profilingTransNo || yakapCoverage?.currentYearFpeStatus?.profilingTransNo ? (
              <Badge
                label={`Ref: ${selectedHealthScreening?.profilingTransNo || yakapCoverage?.currentYearFpeStatus?.profilingTransNo}`}
                variant="primary"
                size="sm"
              />
            ) : null}
          </View>
          <ThemedText variant="caption" color={theme.colors.successText}>
            PhilHealth Annual Checkup is fully covered (₱0.00).
            {selectedHealthScreening?.philHealthAtc
              ? ` Visit Code: ${selectedHealthScreening.philHealthAtc}.`
              : selectedHealthScreening?.isWalkedIn
              ? ' Walk-In.'
              : ''}
          </ThemedText>
          {activeYakapEnlistment?.hasCoPayment ? (
            <ThemedText variant="captionBold" color={theme.colors.successText}>
              Enlistment Co-Payment Logged: {formatPeso(activeYakapEnlistment.coPaymentAmount ?? 0)}
              {activeYakapEnlistment.coPaymentBalance != null
                ? ` · Balance: ${formatPeso(activeYakapEnlistment.coPaymentBalance)}`
                : ''}
              {activeYakapEnlistment.coPaymentDate
                ? ` · Date: ${formatClinicDate(activeYakapEnlistment.coPaymentDate)}`
                : ''}
            </ThemedText>
          ) : null}
          <View style={styles.yakapCopayToggleRow}>
            <Button
              size="xs"
              variant={trackYakapCoPayment ? 'primary' : 'outline'}
              icon={trackYakapCoPayment ? 'check' : 'plus'}
              title={trackYakapCoPayment ? 'Optional Co-Payment Enabled' : 'Track Optional Co-Payment'}
              testID="yakap-copay-toggle"
              onPress={() => {
                const next = !trackYakapCoPayment;
                setTrackYakapCoPayment(next);
                if (!next) {
                  setYakapCoPaymentAmount('');
                  upsertYakapCoPaymentLineItem(false, '0');
                } else {
                  const defaultAmt =
                    yakapCoPaymentAmount ||
                    (activeYakapEnlistment?.coPaymentBalance && activeYakapEnlistment.coPaymentBalance > 0
                      ? String(activeYakapEnlistment.coPaymentBalance)
                      : '');
                  setYakapCoPaymentAmount(defaultAmt);
                  if (defaultAmt) {
                    upsertYakapCoPaymentLineItem(true, defaultAmt);
                  }
                }
              }}
            />
          </View>
          <CollapsibleSection expanded={trackYakapCoPayment}>
            <View style={styles.yakapCopayInputWrap}>
              <Input
                label="Optional Co-Payment (₱)"
                keyboardType="numeric"
                placeholder="0.00"
                value={yakapCoPaymentAmount}
                onChangeText={(val) => {
                  setYakapCoPaymentAmount(val);
                  upsertYakapCoPaymentLineItem(true, val);
                }}
              />
            </View>
          </CollapsibleSection>
        </View>
      )}

      {activeInvoice && (
        <View style={styles.soaHeaderBanner}>
          <View style={styles.soaBannerLead}>
            <Icon name="receipt" size={theme.sizes.iconMd} color={theme.colors.primaryDark} />
            <View style={styles.flexFill}>
              <ThemedText variant="bodyBold" color={theme.colors.primaryDark}>
                Statement of Account: #{activeInvoice.invoiceNumber}
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.primaryDark}>
                {activeInvoice.attendingDoctorName
                  ? `Attending: ${/^dr\.?\s/i.test(activeInvoice.attendingDoctorName.trim()) ? activeInvoice.attendingDoctorName.trim() : `Dr. ${activeInvoice.attendingDoctorName.trim()}`} • `
                  : ''}
                Status: {formatInvoiceStatusLabel(activeInvoice.status)}
              </ThemedText>
            </View>
          </View>
          <View style={styles.soaBannerActions}>
            {!isMobile && (
              <Button
                size="sm"
                variant="outline"
                icon="receiptText"
                title="Print SOA (PDF)"
                loading={isDocBusy('soa-banner-pdf')}
                onPress={handlePrintInvoicePdf}
              />
            )}
            <Badge
              label={formatInvoiceStatusLabel(activeInvoice.status)}
              variant={activeInvoice.status === 'Draft' ? 'warning' : 'info'}
              size="sm"
            />
          </View>
        </View>
      )}

      {!activeInvoice && lineItems.length > 0 && (
        <View style={styles.soaHeaderBanner}>
          <View style={styles.soaBannerLead}>
            <Icon name="receipt" size={theme.sizes.iconMd} color={theme.colors.primaryDark} />
            <View style={styles.flexFill}>
              <View style={styles.inlineBadgeRow}>
                <ThemedText variant="bodyBold" color={theme.colors.primaryDark}>
                  {selectedPatient?.isWalkInRetail
                    ? 'Walk-In Retail Cart'
                    : selectedPatient?.hasAddOnUnbilled
                    ? 'Supplemental Statement of Account'
                    : 'Draft Statement of Account'}
                </ThemedText>
                {selectedPatient?.hasAddOnUnbilled && (
                  <Badge label="Add-on Unbilled" variant="warning" size="sm" />
                )}
              </View>
              <ThemedText variant="caption" color={theme.colors.primaryDark}>
                {selectedPatient?.isWalkInRetail
                  ? `Customer: ${selectedPatient.patientName || '(Name required)'} • OTC medicines & supplies`
                  : selectedPatient?.hasAddOnUnbilled
                  ? `${selectedPatient?.doctorName ? `Attending: Dr. ${selectedPatient.doctorName} • ` : ''}Add-on unbilled procedures for ${selectedPatient.queueNumber || 'this encounter'}`
                  : `${selectedPatient?.doctorName ? `Attending: Dr. ${selectedPatient.doctorName} • ` : ''}Auto-populated from today's encounter & procedures`}
              </ThemedText>
            </View>
          </View>
          {!selectedPatient?.isWalkInRetail && !isMobile && (
            <View style={styles.soaBannerActions}>
              <Button
                size="sm"
                variant="outline"
                icon="receiptText"
                title="Print SOA (PDF)"
                loading={isDocBusy('soa-banner-pdf')}
                onPress={handlePrintInvoicePdf}
              />
            </View>
          )}
        </View>
      )}

      {activeInvoice?.billingRequestedAt && (
        <View style={styles.cashierCounterBanner}>
          <Icon name="clinic" size={theme.sizes.iconMd} color={theme.colors.emergencyText} />
          <View style={styles.flexFill}>
            <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
              Dispatched to Central Cashier Station
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.emergencyText}>
              This invoice was routed to the central cashier counter (Cashier App). Official receipts and cash collections should be processed at the cashier station.
            </ThemedText>
          </View>
        </View>
      )}

      {lineItems.length === 0 ? (
        <ThemedText variant="body" color={theme.colors.textMuted}>
          No items yet. Add a service from the catalog below.
        </ThemedText>
      ) : (
        lineItems.map(item => (
          <View key={item.id} style={styles.lineItemRow}>
            <View style={styles.lineItemInfo}>
              <ThemedText variant="bodyBold">{item.name}</ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {item.category}{item.doctorName ? ` • ${item.doctorName.startsWith('Dr.') ? item.doctorName : `Dr. ${item.doctorName}`}` : ''} · {formatPeso(item.price)}
              </ThemedText>
            </View>
            <View style={styles.lineItemControls}>
              <View style={styles.qtyStepperRow}>
                <Button
                  variant="ghost"
                  size="xs"
                  icon="minus"
                  iconOnly
                  onPress={() => handleUpdateQty(item.id, item.qty - 1)}
                  accessibilityLabel={`Decrease quantity of ${item.name}`}
                />
                <ThemedText variant="bodyBold" style={styles.qtyText}>
                  {item.qty}
                </ThemedText>
                <Button
                  variant="ghost"
                  size="xs"
                  icon="plus"
                  iconOnly
                  onPress={() => handleUpdateQty(item.id, item.qty + 1)}
                  accessibilityLabel={`Increase quantity of ${item.name}`}
                />
              </View>
              <AnimatedNumber
                value={formatPeso(item.price * item.qty)}
                variant="bodyBold"
                color={theme.colors.primary}
                animateOnMount={false}
                durationMs={260}
                style={styles.lineItemAmount}
              />
              <Button
                variant="dangerGhost"
                size="xs"
                icon="close"
                iconOnly
                onPress={() => handleRemoveItem(item.id)}
                accessibilityLabel={`Remove ${item.name}`}
              />
            </View>
          </View>
        ))
      )}

      {!isMobile && (
        <View style={styles.customItemActionRow}>
          <Button
            size="sm"
            variant="secondary"
            icon="plus"
            title="Custom Supply / Med"
            onPress={() => {
              setCustomItemDoctorName(selectedPatient?.doctorName || currentName);
              setCustomItemModalVisible(true);
            }}
          />
        </View>
      )}

      <View style={styles.catalogSection}>
        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
          Add a service
        </ThemedText>
        {!loading && !loadErrors.services && services.length > 6 && (
          <SearchBar
            size="sm"
            value={serviceSearch}
            onChangeText={setServiceSearch}
            onClear={() => setServiceSearch('')}
            placeholder="Filter services by name, code, or category..."
            accessibilityLabel="Filter billable services"
            testID="billing-service-search"
          />
        )}
        {loading ? (
          <View style={styles.chipRow}>
            <Skeleton width={theme.sizes.sidebarWidth / 2} height={theme.sizes.controlSm} radius={theme.radii.sm} />
            <Skeleton width={theme.sizes.sidebarWidth / 2} height={theme.sizes.controlSm} radius={theme.radii.sm} />
            <Skeleton width={theme.sizes.sidebarWidth / 2} height={theme.sizes.controlSm} radius={theme.radii.sm} />
          </View>
        ) : loadErrors.services ? (
          <ErrorState compact title="Service catalog unavailable" message={loadErrors.services} onRetry={retryLoad} />
        ) : services.length === 0 ? (
          <EmptyState
            icon="clipboard"
            title="No services in the catalog"
            description="Add services to the fee schedule in Settings to bill them here."
          />
        ) : filteredServices.length === 0 ? (
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            No services match "{serviceSearch.trim()}".
          </ThemedText>
        ) : (
          <View style={styles.chipRow}>
            {filteredServices.map((svc) => (
              <Chip
                key={svc.id}
                icon="plus"
                label={svc.name}
                meta={formatPeso(svc.standardPrice)}
                size="md"
                tone="primary"
                onPress={() => handleAddService(svc)}
                accessibilityLabel={`Add service ${svc.name} for ${formatPeso(svc.standardPrice)}`}
              />
            ))}
          </View>
        )}
      </View>
    </Card>
    );
  };

  const renderDiscounts = () => (
    <Card>
      <CardHeader title="Discounts" icon="discount" />
      <View style={styles.chipRow}>
        {DISCOUNT_OPTIONS.map(d => (
          <Chip
            key={d.key}
            size="md"
            selected={discountType === d.key}
            tone="primary"
            icon={d.icon}
            label={d.label}
            testID={`billing-discount-${d.key}`}
            onPress={() => handleDiscountTypeChange(d.key)}
          />
        ))}
      </View>

      <CollapsibleSection expanded={discountType === 'SeniorCitizen' || discountType === 'Pwd'}>
        <View style={styles.collapsibleField}>
          <Input
            label={discountType === 'SeniorCitizen' ? 'Senior Citizen OSCA ID number' : 'PWD ID number'}
            placeholder="ID number"
            value={discountId}
            onChangeText={setDiscountId}
            required
          />
        </View>
      </CollapsibleSection>

      <CollapsibleSection expanded={discountType === 'PhilHealthKonsulta'}>
        <View style={styles.philHealthPanel} testID="billing-philhealth-ceiling-panel">
          <Input
            label="PhilHealth Identification Number (PIN)"
            placeholder="e.g. 12-345678901-2"
            value={discountId}
            onChangeText={setDiscountId}
            testID="billing-philhealth-pin-input"
          />

          <View style={styles.philHealthCeilingRow}>
            <View style={styles.philHealthFieldWrap}>
              <Input
                label="Coverage (%)"
                keyboardType="numeric"
                placeholder="100"
                value={philHealthCoveragePct}
                onChangeText={(val) => handlePhilHealthLimitChange(val, philHealthCeilingCap)}
                helperText="0–100% of gross charges"
                testID="billing-philhealth-coverage-pct"
              />
            </View>
            <View style={styles.philHealthFieldWrap}>
              <Input
                label="Benefit ceiling cap (₱)"
                keyboardType="numeric"
                placeholder="No limit"
                value={philHealthCeilingCap}
                onChangeText={(val) => handlePhilHealthLimitChange(philHealthCoveragePct, val)}
                helperText="Optional max peso benefit"
                testID="billing-philhealth-ceiling-cap"
              />
            </View>
          </View>

          <View style={styles.philHealthPresetRow}>
            {PHILHEALTH_COVERAGE_PRESETS.map((preset) => (
              <Chip
                key={preset.value}
                size="sm"
                tone="primary"
                selected={(philHealthCoveragePct.trim() || '100') === preset.value}
                label={preset.label}
                testID={`billing-philhealth-pct-${preset.value}`}
                onPress={() => handlePhilHealthLimitChange(preset.value, philHealthCeilingCap)}
              />
            ))}
            {PHILHEALTH_CAP_PRESETS.map((preset) => (
              <Chip
                key={preset.key}
                size="sm"
                tone="neutral"
                selected={philHealthCeilingCap.trim() === preset.value}
                label={preset.label}
                testID={`billing-philhealth-cap-${preset.key}`}
                onPress={() => handlePhilHealthLimitChange(philHealthCoveragePct, preset.value)}
              />
            ))}
          </View>

          {grossAmount > 0 && (
            <View style={styles.philHealthSummaryBox} testID="billing-philhealth-coverage-summary">
              <Icon
                name="shieldCheck"
                size={theme.sizes.iconSm}
                color={discountBreakdown.netAmount > 0 ? theme.colors.warningText : theme.colors.successText}
              />
              <ThemedText
                variant="caption"
                color={discountBreakdown.netAmount > 0 ? theme.colors.warningText : theme.colors.successText}
                style={styles.flexFill}
              >
                {discountBreakdown.ceilingApplied && discountBreakdown.appliedCap !== undefined
                  ? `PhilHealth covers ${formatPeso(discountBreakdown.discountAmount)} (capped at ${formatPeso(discountBreakdown.appliedCap)} ceiling) · Patient co-pay: ${formatPeso(discountBreakdown.netAmount)}`
                  : discountBreakdown.netAmount > 0
                  ? `PhilHealth covers ${discountBreakdown.effectivePercentage}% (${formatPeso(discountBreakdown.discountAmount)}) · Patient co-pay: ${formatPeso(discountBreakdown.netAmount)}`
                  : `Full PhilHealth coverage (${formatPeso(discountBreakdown.discountAmount)}) · ₱0.00 patient balance`}
              </ThemedText>
            </View>
          )}
        </View>
      </CollapsibleSection>
    </Card>
  );

  const renderPayment = () => {
    const activeTargetLabel = selectedPatient
      ? selectedPatient.isWalkInRetail
        ? walkInCustomerName.trim() || 'Walk-in customer'
        : selectedPatient.patientName
      : null;

    const paymentSplitOptions: TabOption<'full' | 'partial'>[] = [
      { value: 'full', label: 'Full payment' },
      { value: 'partial', label: 'Partial payment' },
    ];

    const exactStr = amountToCollect.toFixed(2);
    const remainingAfterPartial = Math.max(0, Math.round((balanceDue - amountToCollect) * 100) / 100);

    return (
      <Card>
        <CardHeader
          title="Payment"
          icon="handCoins"
          rightAction={
            activeTargetLabel ? (
              <Badge
                label={activeTargetLabel}
                variant={selectedPatient?.isWalkInRetail ? 'info' : 'primary'}
                icon="patient"
                size="sm"
              />
            ) : undefined
          }
        />
        <View style={styles.chipRow}>
          {PAYMENT_METHOD_OPTIONS.map(m => (
            <Chip
              key={m.key}
              size="md"
              selected={paymentMethod === m.key}
              tone="primary"
              icon={m.icon}
              label={m.label}
              testID={`billing-method-${m.key}`}
              onPress={() => {
                setPaymentMethod(m.key);
                setReferenceNumberTouched(false);
              }}
            />
          ))}
        </View>

        {balanceDue > 0 && (
          <View style={styles.paymentModeWrap}>
            <Tabs
              variant="segmented"
              size="sm"
              fullWidth
              options={paymentSplitOptions}
              value={isPartialPayment ? 'partial' : 'full'}
              onChange={(nextMode) => {
                if (nextMode === 'partial') {
                  setIsPartialPayment(true);
                  setPartialAmount((balanceDue / 2).toFixed(2));
                } else {
                  setIsPartialPayment(false);
                  setPartialAmount('');
                }
              }}
              testID="billing-payment-split-tabs"
            />
          </View>
        )}

        <CollapsibleSection expanded={isPartialPayment && balanceDue > 0}>
          <View style={styles.partialPayBox}>
            <Input
              label="Partial amount to collect now"
              keyboardType="numeric"
              placeholder={balanceDue.toFixed(2)}
              value={partialAmount}
              onChangeText={setPartialAmount}
            />
            <View style={styles.summaryRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Remaining balance after this payment
              </ThemedText>
              <AnimatedNumber
                value={formatPeso(remainingAfterPartial)}
                variant="captionBold"
                color={theme.colors.textSecondary}
                animateOnMount={false}
                durationMs={340}
                style={styles.summaryValue}
              />
            </View>
          </View>
        </CollapsibleSection>

        {paymentMethod === 'Cash' ? (
          <>
            <Input
              label="Cash tendered"
              keyboardType="numeric"
              placeholder={exactStr}
              value={cashTendered}
              onChangeText={setCashTendered}
            />
            <View style={styles.fastCashRow}>
              <Chip
                size="sm"
                selected={cashTendered === exactStr && amountToCollect > 0}
                tone="primary"
                label="Exact"
                testID="billing-fast-cash-exact"
                onPress={() => setCashTendered(exactStr)}
              />
              <Chip
                size="sm"
                selected={cashTendered === '100'}
                tone="primary"
                label="₱100"
                testID="billing-fast-cash-100"
                onPress={() => setCashTendered('100')}
              />
              <Chip
                size="sm"
                selected={cashTendered === '500'}
                tone="primary"
                label="₱500"
                testID="billing-fast-cash-500"
                onPress={() => setCashTendered('500')}
              />
              <Chip
                size="sm"
                selected={cashTendered === '1000'}
                tone="primary"
                label="₱1,000"
                testID="billing-fast-cash-1000"
                onPress={() => setCashTendered('1000')}
              />
            </View>
            <View style={styles.summaryRow}>
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                Change due
              </ThemedText>
              <AnimatedNumber
                value={formatPeso(changeDue)}
                variant="bodyBold"
                color={theme.colors.successText}
                animateOnMount={false}
                durationMs={340}
                style={styles.summaryValue}
              />
            </View>
          </>
        ) : (
          <Input
            label={paymentReferenceCopy.label}
            placeholder={paymentReferenceCopy.placeholder}
            value={referenceNumber}
            onChangeText={(text) => {
              setReferenceNumber(text);
              if (!referenceNumberTouched) setReferenceNumberTouched(true);
            }}
            onBlur={() => setReferenceNumberTouched(true)}
            required
            helperText={paymentReferenceCopy.helperText}
            error={
              referenceNumberTouched && !referenceNumber.trim()
                ? paymentReferenceCopy.missingError
                : undefined
            }
            testID="billing-reference-number-input"
          />
        )}
      </Card>
    );
  };

  const renderTotalsAndSettle = () => (
    <Card>
      <View style={styles.summaryRow}>
        <ThemedText variant="body" color={theme.colors.textSecondary}>
          Gross amount
        </ThemedText>
        <AnimatedNumber
          value={formatPeso(grossAmount)}
          variant="bodyBold"
          animateOnMount={false}
          durationMs={340}
          style={styles.summaryValue}
        />
      </View>
      {discountAmount > 0 && (
        <View style={styles.summaryRow}>
          <ThemedText variant="body" color={theme.colors.emergencyText}>
            {discountType === 'PhilHealthKonsulta'
              ? discountBreakdown.ceilingApplied && discountBreakdown.appliedCap !== undefined
                ? `PhilHealth coverage (capped at ${formatPeso(discountBreakdown.appliedCap)})`
                : `PhilHealth coverage (${discountPercentage}%)`
              : `Discount (${discountPercentage}%)`}
          </ThemedText>
          <AnimatedNumber
            value={`-${formatPeso(discountAmount)}`}
            variant="bodyBold"
            color={theme.colors.emergencyText}
            animateOnMount={false}
            durationMs={340}
            style={styles.summaryValue}
          />
        </View>
      )}
      <View style={[styles.summaryRow, styles.netRow]}>
        <ThemedText variant="h3">Net total due</ThemedText>
        <AnimatedNumber
          value={formatPeso(netAmount)}
          variant="title"
          color={theme.colors.primary}
          animateOnMount={false}
          durationMs={340}
          style={styles.summaryValue}
        />
      </View>
      {previousPayments > 0 && (
        <>
          <View style={styles.summaryRow}>
            <ThemedText variant="body" color={theme.colors.successText}>
              Previously paid
            </ThemedText>
            <AnimatedNumber
              value={`-${formatPeso(previousPayments)}`}
              variant="bodyBold"
              color={theme.colors.successText}
              animateOnMount={false}
              durationMs={340}
              style={styles.summaryValue}
            />
          </View>
          <View style={[styles.summaryRow, styles.netRow]}>
            <ThemedText variant="h3">Remaining balance due</ThemedText>
            <AnimatedNumber
              value={formatPeso(balanceDue)}
              variant="title"
              color={theme.colors.emergencyText}
              animateOnMount={false}
              durationMs={340}
              style={styles.summaryValue}
            />
          </View>
        </>
      )}

      {selectedPatient?.isAlreadyBilled && !activeInvoice && (
        selectedPatient.hasAddOnUnbilled ? (
          <View style={[styles.duplicateWarningBox, styles.addOnWarningBox]}>
            <Icon name="alertCircle" size={theme.sizes.iconMd} color={theme.colors.warningText} />
            <View style={styles.flexFill}>
              <View style={styles.inlineBadgeRow}>
                <ThemedText variant="bodyBold" color={theme.colors.warningText}>
                  Add-On Unbilled Procedures
                </ThemedText>
                <Badge label="Add-on Unbilled" variant="warning" size="sm" />
              </View>
              <ThemedText variant="caption" color={theme.colors.warningText}>
                Invoice #{selectedPatient.existingInvoiceNumber} was settled earlier. Newly ordered procedures ({selectedPatient.addOnUnbilledCount || lineItems.length}) can be billed as a supplemental invoice.
              </ThemedText>
            </View>
          </View>
        ) : (
          <View style={styles.duplicateWarningBox}>
            <Icon name="alertCircle" size={theme.sizes.iconMd} color={theme.colors.emergencyText} />
            <View style={styles.flexFill}>
              <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
                Patient Already Billed & Settled
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.emergencyText}>
                Invoice #{selectedPatient.existingInvoiceNumber} was already issued and paid for this encounter today.
              </ThemedText>
              <Button
                variant={allowDuplicate ? 'dangerOutline' : 'outline'}
                size="xs"
                title={
                  allowDuplicate
                    ? 'Extra bill allowed'
                    : 'Allow additional invoice'
                }
                onPress={() => setAllowDuplicate((prev) => !prev)}
                style={styles.overrideCheck}
              />
            </View>
          </View>
        )
      )}

      <View style={styles.settleActionRow}>
        <Button
          variant="primary"
          size="lg"
          icon="check"
          title={
            isPartialPayment && amountToCollect < balanceDue
              ? `Collect Partial · ${formatPeso(amountToCollect)}`
              : balanceDue === 0
              ? paymentMethod === 'PhilHealthKonsulta'
                ? `Settle & Issue PhilHealth Clearance · ₱0.00`
                : `Settle Balance · ₱0.00`
              : activeInvoice
              ? `Settle Balance · ${formatPeso(amountToCollect)}`
              : `Collect & Issue Receipt · ${formatPeso(amountToCollect)}`
          }
          loading={isProcessing}
          disabled={
            !selectedPatient ||
            (Boolean(selectedPatient.isWalkInRetail || billingMode === 'retail') && !walkInCustomerName.trim()) ||
            lineItems.length === 0 ||
            (amountToCollect <= 0 && balanceDue > 0) ||
            (isPartialPayment && amountToCollect <= 0) ||
            isMissingRequiredReference ||
            (Boolean(selectedPatient.isAlreadyBilled) && !activeInvoice && !allowDuplicate && !selectedPatient.hasAddOnUnbilled && !selectedPatient.isWalkInRetail)
          }
          onPress={handleSettlePayment}
          style={styles.settlePrimaryButton}
        />
        {Boolean(selectedPatient?.isWalkInRetail || billingMode === 'retail') && !walkInCustomerName.trim() && (
          <ThemedText variant="caption" color={theme.colors.emergencyText} style={styles.settleHelperText}>
            Enter customer name to collect payment and issue receipt.
          </ThemedText>
        )}
        {selectedPatient && lineItems.length > 0 && isMissingRequiredReference && (
          <ThemedText
            variant="caption"
            color={theme.colors.emergencyText}
            style={styles.settleHelperText}
            testID="billing-reference-required-hint"
          >
            {paymentReferenceCopy.settleBlockedHint}
          </ThemedText>
        )}
        {selectedPatient && !selectedPatient.isWalkInRetail && lineItems.length > 0 && (
          isMobile ? (
            <View style={styles.settleMoreMenuWrap}>
              <ActionMenu
                align="right"
                triggerAriaLabel="More billing options"
                items={[
                  {
                    id: 'settle-defer-payment',
                    label: 'Defer / Issue Promissory Note',
                    hint: 'Discharge now and collect remaining balance later',
                    icon: 'overdue',
                    disabled: isProcessing || isDeferring,
                    onPress: () => {
                      setDeferReason('');
                      setDeferGuarantor('');
                      setDeferDueDate(getDefaultDeferDueDate());
                      setDeferModalVisible(true);
                    },
                  },
                  {
                    id: 'settle-print-soa',
                    label: isDocBusy('soa-banner-pdf') ? 'Opening SOA PDF...' : 'Print SOA (PDF)',
                    hint: 'Statement of Account document',
                    icon: 'receiptText',
                    dividerBefore: true,
                    disabled: isDocBusy('soa-banner-pdf'),
                    onPress: handlePrintInvoicePdf,
                  },
                ]}
                customTrigger={({ open, isOpen }) => (
                  <Button
                    variant="outline"
                    size="md"
                    icon="overdue"
                    rightIcon={isOpen ? 'chevronUp' : 'chevronDown'}
                    title="More billing actions"
                    disabled={isProcessing || isDeferring}
                    onPress={open}
                    style={styles.settleDeferButton}
                    testID="billing-settle-more-actions"
                  />
                )}
              />
            </View>
          ) : (
            <Button
              variant="outline"
              size="md"
              icon="overdue"
              title="Defer / Issue Promissory Note"
              disabled={isProcessing || isDeferring}
              onPress={() => {
                setDeferReason('');
                setDeferGuarantor('');
                setDeferDueDate(getDefaultDeferDueDate());
                setDeferModalVisible(true);
              }}
              style={styles.settleDeferButton}
            />
          )
        )}
      </View>
    </Card>
  );

  useEffect(() => {
    if (billingMode === 'retail' && !selectedPatient?.isWalkInRetail) {
      setSelectedPatient({
        key: 'retail-walk-in',
        patientId: '',
        patientName: '',
        isWalkInRetail: true,
      });
      setActiveInvoice(null);
    }
  }, [billingMode, selectedPatient?.isWalkInRetail]);

  const handleModeChange = useCallback(
    (nextMode: BillingMode) => {
      setBillingMode(nextMode);
      if (nextMode === 'retail') {
        setSelectedPatient({
          key: 'retail-walk-in',
          patientId: '',
          patientName: walkInCustomerName.trim(),
          isWalkInRetail: true,
        });
        setActiveInvoice(null);
        setCurrentPatientProfile(null);
        setSelectedHealthScreening(null);
        setYakapCoverage(null);
        setTrackYakapCoPayment(false);
        setYakapCoPaymentAmount('');
      } else if (selectedPatient?.isWalkInRetail) {
        setSelectedPatient(null);
        setLineItems([]);
        setActiveInvoice(null);
      }
    },
    [selectedPatient?.isWalkInRetail, setBillingMode, walkInCustomerName]
  );

  const modeTabOptions: TabOption<BillingMode>[] = useMemo(
    () => [
      {
        value: 'queue',
        label: "Today's Queue",
        icon: 'clock',
        count: activePatients.length,
        testID: 'billing-tab-queue',
      },
      {
        value: 'unsettled',
        label: 'Unpaid Balances',
        icon: 'overdue',
        count: unsettledInvoices.length,
        badgeVariant: unsettledInvoices.length > 0 ? 'emergency' : 'neutral',
        testID: 'billing-tab-unsettled',
      },
      {
        value: 'paid',
        label: 'Paid Today',
        icon: 'paymentSettled',
        count: paidInvoicesToday.length,
        testID: 'billing-tab-paid',
      },
      {
        value: 'registry',
        label: 'Find Patient',
        icon: 'patientSearch',
        testID: 'billing-tab-registry',
      },
      {
        value: 'retail',
        label: 'Walk-In Counter',
        icon: 'retail',
        testID: 'billing-tab-retail',
      },
    ],
    [activePatients.length, paidInvoicesToday.length, unsettledInvoices.length]
  );

  const renderModeSwitcher = () => (
    <View style={styles.modeTabsWrap}>
      <Tabs
        variant="underline"
        autoRevealActive
        edgeFade
        constantLabelWeight
        options={modeTabOptions}
        value={billingMode}
        onChange={handleModeChange}
        accessibilityLabel="Billing workspace sections"
        testID="billing-mode-tabs"
      />
    </View>
  );

  const renderRetailCustomerCard = () => {
    const isNameMissing = !walkInCustomerName.trim();
    return (
      <Card>
        <CardHeader title="Walk-in customer" icon="patient" />
        <Input
          label="Customer name"
          required
          placeholder="Enter customer name"
          value={walkInCustomerName}
          onChangeText={(text) => {
            setWalkInCustomerName(text);
            setWalkInCustomerTouched(true);
            setSelectedPatient((prev) =>
              prev?.isWalkInRetail
                ? { ...prev, patientName: text.trim() }
                : prev
            );
          }}
          onBlur={() => setWalkInCustomerTouched(true)}
          helperText="Required for walk-in counter receipts."
          error={walkInCustomerTouched && isNameMissing ? 'Customer name is required.' : undefined}
        />
      </Card>
    );
  };

  const renderRegistrySearch = () => {
    const isPatientSelected = Boolean(selectedPatient && !selectedPatient.isWalkInRetail);

    return (
      <>
        {isPatientSelected && selectedPatient && (
          <Card style={styles.activePatientCard}>
            <View style={styles.activePatientRow}>
              <View style={[styles.listRowInfo, styles.activePatientDetails]}>
                <View style={styles.registryResultHeader}>
                  <Icon name="checkCircle" size={theme.sizes.iconMd} color={theme.colors.successText} />
                  <ThemedText variant="h3" color={theme.colors.text}>
                    {selectedPatient.patientName}
                  </ThemedText>
                  {(selectedPatient.isDirectVisit || selectedPatient.queueNumber?.startsWith('DV-')) && (
                    <Badge label={`Direct • ${selectedPatient.queueNumber || 'DV'}`} variant="routine" size="sm" />
                  )}
                  {selectedPatient.hasAddOnUnbilled && (
                    <Badge label="Add-on Unbilled" variant="warning" size="sm" />
                  )}
                  {currentPatientProfile?.patientCode && (
                    <Badge label={`Code: ${currentPatientProfile.patientCode}`} variant="neutral" size="sm" />
                  )}
                  {currentPatientProfile?.philHealthNumber && (
                    <Badge label="PhilHealth" variant="success" size="sm" />
                  )}
                  {currentPatientProfile?.seniorCitizenId && (
                    <Badge label="Senior" variant="warning" size="sm" />
                  )}
                  {currentPatientProfile?.pwdId && (
                    <Badge label="PWD" variant="info" size="sm" />
                  )}
                  {selectedPatient.hasOpenSoa && (
                    <Badge label="Open SOA" variant="emergency" size="sm" />
                  )}
                </View>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  DOB: {currentPatientProfile?.dateOfBirth || 'N/A'} • Contact: {currentPatientProfile?.contactNumber || 'N/A'}
                  {currentPatientProfile?.philHealthNumber ? ` • PIN: ${currentPatientProfile.philHealthNumber}` : ''}
                </ThemedText>
              </View>
              <Button
                size="sm"
                variant="outline"
                icon="patientSearch"
                title={isRegistrySearchExpanded ? 'Hide Search' : 'Change Patient'}
                onPress={() => setIsRegistrySearchExpanded((prev) => !prev)}
              />
            </View>
          </Card>
        )}

        <CollapsibleSection expanded={!isPatientSelected || isRegistrySearchExpanded}>
          <Card>
            <CardHeader
              title="Find a Patient"
              icon="patientSearch"
              rightAction={
                registryResults.length > 0 ? (
                  <Badge label={`${registryResults.length} found`} variant="neutral" size="sm" />
                ) : undefined
              }
            />
            <View style={styles.registrySearchRow}>
              <View style={styles.registrySearchInputWrap}>
                <SearchBar
                  value={registrySearch}
                  onChangeText={setRegistrySearch}
                  onClear={handleClearRegistrySearch}
                  onSubmitEditing={handleSearchRegistry}
                  loading={isSearchingRegistry}
                  placeholder="Search name, MRN, phone, or PhilHealth #..."
                  accessibilityLabel="Search patient registry by name, MRN, mobile, or PhilHealth number"
                  testID="billing-registry-search"
                />
              </View>
              <Button
                size="md"
                variant="primary"
                icon="search"
                title="Search"
                loading={isSearchingRegistry}
                onPress={handleSearchRegistry}
                style={styles.registrySearchBtn}
              />
            </View>

            {isSearchingRegistry ? (
              <SkeletonList rows={3} rowHeight={theme.sizes.controlMd} />
            ) : hasSearchedRegistry && registryResults.length === 0 ? (
              <EmptyState
                icon="patientSearch"
                title="No patients found"
                description="Try searching with a different name, MRN, PhilHealth #, or phone number."
              />
            ) : registryResults.length > 0 ? (
              <ScrollView
                style={styles.registryResultsScroll}
                contentContainerStyle={styles.registryResultsList}
                nestedScrollEnabled
              >
                {registryResults.map((patient) => {
                  const isSelected = selectedPatient?.patientId === patient.id;
                  const displayName =
                    patient.fullName || `${patient.firstName || ''} ${patient.lastName || ''}`.trim() || 'Unnamed Patient';
                  const openInv = invoices.find(
                    (inv) => inv.patientId === patient.id && (inv.status === 'Draft' || inv.status === 'PartiallyPaid')
                  );
                  const paidInv = invoices.find((inv) => inv.patientId === patient.id && inv.status === 'Paid');
                  const inQueue = patients.find((p) => p.patientId === patient.id && !p.isAlreadyBilled);

                  const details: string[] = [];
                  for (const key of configuredSearchFields) {
                    switch (key) {
                      case 'age':
                        if (patient.age != null) details.push(`${patient.age}y`);
                        break;
                      case 'dateOfBirth':
                        if (patient.dateOfBirth) details.push(`DOB: ${patient.dateOfBirth}`);
                        break;
                      case 'sex':
                      case 'gender': {
                        const sex = patient.sex || (patient as any).gender;
                        if (sex) details.push(sex);
                        break;
                      }
                      case 'contactNumber':
                        if (patient.contactNumber) details.push(patient.contactNumber);
                        break;
                      case 'philHealthNumber':
                        if (patient.philHealthNumber) details.push(`PIN: ${patient.philHealthNumber}`);
                        break;
                      case 'bloodType':
                        if (patient.bloodType) details.push(`Blood: ${patient.bloodType}`);
                        break;
                      case 'civilStatus':
                        if (patient.civilStatus) details.push(patient.civilStatus);
                        break;
                      case 'barangay': {
                        const loc = computePatientLocation(patient);
                        if (loc) details.push(loc);
                        break;
                      }
                      case 'patientCode':
                        // Handled in header badge cluster when configured
                        break;
                      default: {
                        const customDef = customFieldDefs.find((d) => d.fieldKey === key || `meta:${d.fieldKey}` === key);
                        const actualKey = key.startsWith('meta:') ? key.slice(5) : key;
                        const rawVal = patient.customFields?.[actualKey];
                        if (rawVal != null && String(rawVal).trim() !== '') {
                          details.push(`${customDef?.label || actualKey}: ${String(rawVal)}`);
                        }
                        break;
                      }
                    }
                  }

                  return (
                    <Pressable
                      key={patient.id}
                      onPress={() => handleSelectRegistryPatient(patient)}
                      style={({ pressed }) => [
                        styles.registryResultItem,
                        pressed && styles.registryResultItemPressed,
                        isSelected && styles.registryResultItemSelected,
                      ]}
                    >
                      <View style={styles.listRowInfo}>
                        <View style={styles.registryResultHeader}>
                          <ThemedText variant="bodyBold" color={theme.colors.text}>
                            {displayName}
                          </ThemedText>
                          {configuredSearchFields.includes('patientCode') && patient.patientCode && (
                            <Badge label={`Code: ${patient.patientCode}`} variant="neutral" size="sm" />
                          )}
                          {configuredSearchFields.includes('philHealthNumber') && patient.philHealthNumber && <Badge label="PhilHealth" variant="success" size="sm" />}
                          {patient.seniorCitizenId && <Badge label="Senior" variant="warning" size="sm" />}
                          {patient.pwdId && <Badge label="PWD" variant="info" size="sm" />}
                          {openInv && (
                            <Badge
                              label={`Open SOA · ${formatPeso(openInv.balanceDue ?? openInv.netAmount)}`}
                              variant="emergency"
                              size="sm"
                            />
                          )}
                          {paidInv && !openInv && <Badge label="Paid Today" variant="neutral" size="sm" />}
                          {inQueue?.queueNumber && <Badge label={`Queue #${inQueue.queueNumber}`} variant="info" size="sm" />}
                        </View>
                        {details.length > 0 && (
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {details.join(' • ')}
                          </ThemedText>
                        )}
                      </View>
                      <Button
                        size="sm"
                        variant={isSelected ? 'primary' : 'outline'}
                        title={isSelected ? 'Selected' : 'Load SOA / Bill'}
                        onPress={() => handleSelectRegistryPatient(patient)}
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.registrySearchHint}>
                Enter patient name, MRN, mobile number, or PhilHealth # to open their billing profile and Statement of Account.
              </ThemedText>
            )}
          </Card>
        </CollapsibleSection>
      </>
    );
  };

  const renderUnsettledPromissory = () => (
    <Card>
      <CardHeader
        title="Unpaid & Deferred Bills"
        icon="overdue"
        rightAction={<Badge label={`${unsettledInvoices.length}`} variant={unsettledInvoices.length > 0 ? 'emergency' : 'neutral'} size="sm" />}
      />
      {unsettledInvoices.length === 0 ? (
        <EmptyState
          icon="paymentSettled"
          title="No unpaid or deferred bills"
          description="Patients with open balances, partial payments, or promissory notes will appear here for collection."
        />
      ) : (
        <View style={styles.unsettledList}>
          {unsettledInvoices.map((inv) => {
            const parsedNote = parsePromissoryNote(inv.notes);
            const dueDate = parsedNote.dueDate;
            const balance = inv.balanceDue ?? Math.max(0, inv.netAmount - (inv.amountPaid ?? 0));
            const isPromissory = Boolean(
              inv.notes?.includes('[PROMISSORY NOTE]') ||
              inv.notes?.toLowerCase().includes('promissory') ||
              (inv as any).isDeferred
            );
            const soaActionKey = `unsettled-soa-${inv.id}`;
            return (
              <View key={inv.id} style={styles.unsettledRow}>
                <View style={styles.listRowInfo}>
                  <View style={styles.unsettledTitleRow}>
                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                      {inv.patientName}
                    </ThemedText>
                    <Badge label={`SOA #${inv.invoiceNumber}`} variant="warning" size="sm" />
                    {isPromissory ? (
                      <Badge label="Promissory" variant="emergency" size="sm" />
                    ) : inv.status === 'PartiallyPaid' ? (
                      <Badge label="Partially Paid" variant="warning" size="sm" />
                    ) : (
                      <Badge label="Open Balance" variant="neutral" size="sm" />
                    )}
                    {dueDate && (
                      <Badge label={`Due: ${dueDate}`} variant="emergency" size="sm" />
                    )}
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Balance Due: {formatPeso(balance)} • Gross: {formatPeso(inv.grossAmount)}
                    {inv.attendingDoctorName
                      ? ` • ${/^dr\.?\s/i.test(inv.attendingDoctorName.trim()) ? inv.attendingDoctorName.trim() : `Dr. ${inv.attendingDoctorName.trim()}`}`
                      : ''}
                  </ThemedText>
                  {parsedNote.summary && (
                    <ThemedText
                      variant="caption"
                      color={isPromissory ? theme.colors.emergencyText : theme.colors.textSecondary}
                      numberOfLines={2}
                    >
                      {parsedNote.summary}
                    </ThemedText>
                  )}
                </View>
                <View style={styles.unsettledActionsRow}>
                  {isMobile ? (
                    <ActionMenu
                      align="left"
                      triggerAriaLabel={`Bill actions for ${inv.patientName}`}
                      items={[
                        {
                          id: 'unsettled-collect',
                          label: 'Collect Payment',
                          hint: `Load ${formatPeso(balance)} balance to cashier`,
                          icon: 'handCoins',
                          onPress: () => handleSelectUnsettledInvoice(inv),
                        },
                        {
                          id: 'unsettled-soa',
                          label: isDocBusy(soaActionKey) ? 'Opening SOA PDF...' : 'View SOA (PDF)',
                          hint: 'Statement of Account document',
                          icon: 'receiptText',
                          dividerBefore: true,
                          disabled: isDocBusy(soaActionKey),
                          onPress: () => handleOpenInvoicePdf(inv.id, soaActionKey),
                        },
                      ]}
                      customTrigger={({ open, isOpen }) => (
                        <Button
                          size="sm"
                          variant="primary"
                          icon="handCoins"
                          rightIcon={isOpen ? 'chevronUp' : 'chevronDown'}
                          title={isDocBusy(soaActionKey) ? 'Opening...' : 'Bill actions'}
                          loading={isDocBusy(soaActionKey)}
                          onPress={open}
                          testID={`unpaid-bill-actions-${inv.id}`}
                        />
                      )}
                    />
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        icon="handCoins"
                        title="Collect Payment"
                        onPress={() => handleSelectUnsettledInvoice(inv)}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        icon="receiptText"
                        title="View SOA (PDF)"
                        loading={isDocBusy(soaActionKey)}
                        onPress={() => handleOpenInvoicePdf(inv.id, soaActionKey)}
                      />
                    </>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );

  const renderDeferModal = () => (
    <Modal
      visible={deferModalVisible}
      onClose={() => setDeferModalVisible(false)}
      title="Defer Payment"
      subtitle={
        selectedPatient
          ? `${selectedPatient.patientName} · Balance due ${formatPeso(balanceDue)}`
          : undefined
      }
      maxWidth={520}
      footer={
        <View style={styles.modalFooterRow}>
          <Button
            variant="ghost"
            size="md"
            title="Cancel"
            onPress={() => setDeferModalVisible(false)}
          />
          <Button
            variant="danger"
            size="md"
            icon="overdue"
            title="Save & Defer"
            loading={isDeferring}
            onPress={handleDeferPayment}
          />
        </View>
      }
    >
      <View style={styles.modalBody}>
        <ThemedText variant="body" color={theme.colors.textSecondary}>
          Discharge without full payment today. The remaining balance of {formatPeso(balanceDue)} will stay open under Unpaid Balances until settled.
        </ThemedText>
        <ValidatedDateInput
          boundaryMode="futureOrToday"
          label="Promissory due date"
          required
          value={deferDueDate}
          onChangeText={setDeferDueDate}
          testID="defer-due-date-input"
        />
        <Input
          label="Reason for deferral"
          placeholder="e.g. Patient forgot wallet; agreed to settle next visit"
          value={deferReason}
          onChangeText={setDeferReason}
          required
        />
        <Input
          label="Guarantor / contact (optional)"
          placeholder="Name and contact number of guarantor"
          value={deferGuarantor}
          onChangeText={setDeferGuarantor}
        />
      </View>
    </Modal>
  );

  const renderCustomItemModal = () => (
    <Modal
      visible={customItemModalVisible}
      onClose={() => setCustomItemModalVisible(false)}
      title="Add Custom Item"
      subtitle="Add a clinic supply, medication, or custom charge to this invoice."
      maxWidth={480}
      footer={
        <View style={styles.modalFooterRow}>
          <Button
            variant="ghost"
            size="md"
            title="Cancel"
            onPress={() => setCustomItemModalVisible(false)}
          />
          <Button
            variant="primary"
            size="md"
            icon="plus"
            title="Add Item"
            onPress={handleAddCustomItem}
          />
        </View>
      }
    >
      <View style={styles.modalBody}>
        <View style={styles.customCategorySection}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            Category
          </ThemedText>
          <View style={styles.chipRow}>
            {CUSTOM_ITEM_CATEGORIES.map((cat) => (
              <Chip
                key={cat.key}
                size="sm"
                selected={customItemCategory === cat.key}
                tone="primary"
                icon={cat.icon}
                label={cat.label}
                testID={`custom-item-category-${cat.key.toLowerCase()}`}
                onPress={() => setCustomItemCategory(cat.key)}
              />
            ))}
          </View>
        </View>
        <Input
          label="Item description"
          placeholder="e.g. Syringe 10ml, Sterile Gauze, Salbutamol"
          value={customItemName}
          onChangeText={setCustomItemName}
          required
        />
        <Input
          label="Unit price (₱)"
          keyboardType="numeric"
          placeholder="0.00"
          value={customItemPrice}
          onChangeText={setCustomItemPrice}
          required
        />
        <Input
          label="Quantity"
          keyboardType="numeric"
          placeholder="1"
          value={customItemQty}
          onChangeText={setCustomItemQty}
          required
        />
        <Input
          label="Ordering / attending clinician"
          placeholder="Dr. Name"
          value={customItemDoctorName}
          onChangeText={setCustomItemDoctorName}
        />
      </View>
    </Modal>
  );

  return (
    <ResponsiveLayout headerTitle="Billing">
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, isMobile && styles.contentMobile]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.primary]} />}
      >
        <TourTarget id="clinic.billing.workspace">
          {renderTotals()}
          {renderModeSwitcher()}
        </TourTarget>

        <AnimatedChartPanel key={billingMode}>
          {billingMode === 'queue' && (
            <View style={[styles.columns, isWide && styles.columnsWide]}>
              <View style={[styles.column, isWide && styles.mainColumn]}>
                <TourTarget id="clinic.billing.patientSelector">
                  {renderPatientSelector()}
                </TourTarget>
                <TourTarget id="clinic.billing.invoiceItems">
                  {renderInvoiceItems()}
                </TourTarget>
                <TourTarget id="clinic.billing.discounts">
                  {renderDiscounts()}
                </TourTarget>
              </View>
              <View style={[styles.column, isWide && styles.sideColumn]}>
                <TourTarget id="clinic.billing.payment" style={styles.column}>
                  {renderPayment()}
                  {renderTotalsAndSettle()}
                </TourTarget>
              </View>
            </View>
          )}

          {billingMode === 'unsettled' && (
            <View style={styles.columns}>
              {renderUnsettledPromissory()}
            </View>
          )}

          {billingMode === 'paid' && (
            <View style={styles.columns}>
              {renderBilledAndPaidToday()}
            </View>
          )}

          {billingMode === 'registry' && (
            <View style={[styles.columns, isWide && styles.columnsWide]}>
              <View style={[styles.column, isWide && styles.mainColumn]}>
                {renderRegistrySearch()}
                {selectedPatient && !selectedPatient.isWalkInRetail && (
                  <>
                    {renderInvoiceItems()}
                    {renderDiscounts()}
                  </>
                )}
              </View>
              <View style={[styles.column, isWide && styles.sideColumn]}>
                {selectedPatient && !selectedPatient.isWalkInRetail ? (
                  <>
                    {renderPayment()}
                    {renderTotalsAndSettle()}
                  </>
                ) : (
                  <Card>
                    <CardHeader title="Cashier Station" icon="billing" />
                    <EmptyState
                      icon="patientSearch"
                      title="No patient selected"
                      description="Find a patient in the directory to open their Statement of Account or collect payment."
                    />
                  </Card>
                )}
              </View>
            </View>
          )}

          {billingMode === 'retail' && (
            <View style={[styles.columns, isWide && styles.columnsWide]}>
              <View style={[styles.column, isWide && styles.mainColumn]}>
                {renderRetailCustomerCard()}
                {renderInvoiceItems()}
                {renderDiscounts()}
              </View>
              <View style={[styles.column, isWide && styles.sideColumn]}>
                {renderPayment()}
                {renderTotalsAndSettle()}
              </View>
            </View>
          )}
        </AnimatedChartPanel>
      </ScrollView>
      {renderReceiptModal()}
      {renderDeferModal()}
      {renderCustomItemModal()}
    </ResponsiveLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surfaceMuted,
  },
  content: {
    padding: theme.spacing.xl,
    gap: theme.spacing.lg,
  },
  contentMobile: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  flexFill: {
    flex: 1,
    minWidth: 0,
  },
  listRowInfo: {
    flex: 1,
    minWidth: 220,
    maxWidth: '100%',
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  statItem: {
    flex: 1,
    minWidth: 160,
  },
  statItemMobile: {
    flexBasis: '46%',
    flexGrow: 1,
    minWidth: 140,
  },
  statsError: {
    flex: 1,
  },
  modeTabsWrap: {
    width: '100%',
  },
  columns: {
    gap: theme.spacing.lg,
  },
  columnsWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  column: {
    gap: theme.spacing.lg,
    minWidth: 0,
  },
  mainColumn: {
    flex: 3,
    minWidth: 0,
  },
  sideColumn: {
    flex: 2,
    minWidth: 0,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  inlineBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  lineItemRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  lineItemInfo: {
    flex: 1,
    minWidth: 160,
  },
  lineItemControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginLeft: 'auto',
    flexShrink: 0,
  },
  lineItemAmount: {
    minWidth: 72,
    textAlign: 'right',
  },
  catalogSection: {
    gap: theme.spacing.sm,
  },
  collapsibleField: {
    paddingTop: theme.spacing.xs,
  },
  cardHeaderRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  philHealthPanel: {
    paddingTop: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  philHealthCeilingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  philHealthFieldWrap: {
    flex: 1,
    minWidth: 140,
  },
  philHealthPresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  philHealthSummaryBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
  },
  settleMoreMenuWrap: {
    width: '100%',
  },
  summaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  summaryValue: {
    flexShrink: 1,
    textAlign: 'right',
  },
  netRow: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing.md,
  },
  duplicateWarningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  addOnWarningBox: {
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  overrideCheck: {
    marginTop: theme.spacing.xs,
    alignSelf: 'flex-start',
  },
  soaHeaderBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  soaBannerLead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 180,
  },
  soaBannerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
    maxWidth: '100%',
    flexShrink: 1,
  },
  cashierCounterBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.emergencySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  billedCard: {
    marginTop: theme.spacing.xs,
  },
  billedList: {
    gap: theme.spacing.sm,
  },
  billedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  billedTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: 2,
  },
  billedActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
    maxWidth: '100%',
    flexShrink: 1,
  },
  receiptModalBody: {
    gap: theme.spacing.md,
  },
  receiptModalHeader: {
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.sm,
  },
  receiptHeroBadge: {
    width: theme.sizes.controlLg,
    height: theme.sizes.controlLg,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing.xs,
  },
  receiptOrBadge: {
    alignSelf: 'center',
  },
  receiptModalInfoCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  receiptNetRow: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  paymentModeWrap: {
    width: '100%',
  },
  partialPayBox: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
  },
  qtyStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 2,
  },
  qtyText: {
    minWidth: 20,
    textAlign: 'center',
  },
  customItemActionRow: {
    marginTop: theme.spacing.sm,
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  unsettledList: {
    gap: theme.spacing.sm,
  },
  unsettledRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  unsettledTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: 2,
    flexWrap: 'wrap',
  },
  unsettledActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
    maxWidth: '100%',
    flexShrink: 1,
  },
  modalBody: {
    gap: theme.spacing.md,
  },
  modalFooterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  customCategorySection: {
    gap: theme.spacing.xs,
  },
  settleActionRow: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  settlePrimaryButton: {
    width: '100%',
    minHeight: theme.sizes.controlLg,
    justifyContent: 'center',
  },
  settleDeferButton: {
    width: '100%',
    justifyContent: 'center',
  },
  fastCashRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  registrySearchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  registrySearchInputWrap: {
    flex: 1,
    minWidth: 180,
  },
  registrySearchBtn: {
    height: theme.sizes.controlMd,
    minHeight: theme.sizes.controlMd,
    justifyContent: 'center',
    alignItems: 'center',
  },
  registryResultsList: {
    gap: theme.spacing.sm,
  },
  registryResultsScroll: {
    maxHeight: 280,
  },
  registryResultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  registryResultItemSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  registryResultItemPressed: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.primaryBorder,
  },
  activePatientCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.primaryBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  activePatientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  activePatientDetails: {
    gap: theme.spacing.xs,
  },
  settleHelperText: {
    textAlign: 'center',
    marginTop: theme.spacing.xs,
  },
  registryResultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  registrySearchHint: {
    paddingVertical: theme.spacing.sm,
    fontStyle: 'italic',
  },
  yakapCoveredBanner: {
    backgroundColor: theme.colors.successBg,
    borderColor: theme.colors.successBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  yakapCoveredHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  yakapCopayToggleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginTop: theme.spacing.xs,
  },
  yakapCopayInputWrap: {
    paddingTop: theme.spacing.sm,
  },
});
