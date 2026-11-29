import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Pressable,
  RefreshControl,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Alert, notify } from '@utils/feedback';
import { useNavigation, useRoute } from '@react-navigation/native';
import {
  ThemedText,
  Badge,
  Button,
  Input,
  Card,
  CardHeader,
  StatCard,
  Icon,
  EmptyState,
  ErrorState,
  Skeleton,
  SkeletonList,
  SkeletonStat,
  Modal,
} from '@ui';
import { ResponsiveLayout } from '@layout';
import { theme } from '@constants/theme';
import { useClinic } from '../../context/ClinicContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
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
  printReceiptDialog,
  printThermalReceipt,
  printProfessionalReceipt,
  type PrintLetterhead,
  type ReceiptData,
  type InvoicePdfData,
  type ReceiptItem,
} from '../../utils/printHelper';
import {
  type BillingLineItem,
  consolidateLineItems,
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

const DISCOUNT_OPTIONS: Array<{ key: DiscountType; label: string }> = [
  { key: 'None', label: 'Regular' },
  { key: 'SeniorCitizen', label: 'Senior (20%)' },
  { key: 'Pwd', label: 'PWD (20%)' },
  { key: 'PhilHealthKonsulta', label: 'PhilHealth (100%)' },
];

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'GCash', 'Maya', 'CreditCard', 'PhilHealthKonsulta'];

function paymentMethodLabel(method: PaymentMethod): string {
  if (method === 'CreditCard') return 'Card';
  if (method === 'PhilHealthKonsulta') return 'PhilHealth';
  return method;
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
  const isWide = width >= theme.breakpoints.desktop;

  const { facilityName, accreditationNumber, taxIdentificationNumber, letterhead, settings } = useClinic();
  const { current: currentStaff, currentName } = useStaff();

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

  // Payment
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [cashTendered, setCashTendered] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [isPartialPayment, setIsPartialPayment] = useState(false);
  const [partialAmount, setPartialAmount] = useState('');

  // Status
  const [isProcessing, setIsProcessing] = useState(false);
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
  const [deferDueDate, setDeferDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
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
      if (inv.status === 'Voided' || !inv.queueItemId) continue;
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
        .filter((i) => i.status !== 'Paid' && i.status !== 'Voided')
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

  const handleSelectPatient = useCallback(async (p: BillingPatient) => {
    setSelectedPatient(p);
    setLastReceipt(null);
    setAllowDuplicate(false);
    setIsPartialPayment(false);
    setPartialAmount('');
    setCashTendered('');
    setReferenceNumber('');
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
  const grossAmount = lineItems.reduce((sum, item) => sum + item.price * item.qty, 0);
  let discountPercentage = 0;
  if (discountType === 'SeniorCitizen' || discountType === 'Pwd') {
    discountPercentage = 20;
  } else if (discountType === 'PhilHealthKonsulta') {
    discountPercentage = 100;
  }
  const discountAmount = Math.round(grossAmount * (discountPercentage / 100));
  const netAmount = Math.max(0, grossAmount - discountAmount);
  const previousPayments = activeInvoice?.amountPaid ?? 0;
  const balanceDue = Math.max(0, netAmount - previousPayments);

  const parsedPartial = parseFloat(partialAmount);
  const amountToCollect =
    isPartialPayment && !isNaN(parsedPartial) && parsedPartial > 0
      ? Math.min(balanceDue, parsedPartial)
      : balanceDue;

  const tenderedVal = parseFloat(cashTendered) || 0;
  const changeDue = paymentMethod === 'Cash' ? Math.max(0, tenderedVal - amountToCollect) : 0;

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
    const price = parseFloat(customItemPrice) || 0;
    const qty = parseInt(customItemQty, 10) || 1;
    const targetDoctorId = selectedPatient?.doctorId;
    const targetDoctorName = customItemDoctorName.trim() || selectedPatient?.doctorName || currentName;
    if (!name) {
      notify.error('Item description is required.');
      return;
    }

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
          idx === existingIndex ? { ...item, qty: item.qty + Math.max(1, qty) } : item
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
          qty: Math.max(1, qty),
          doctorId: targetDoctorId,
          doctorName: targetDoctorName,
        },
      ];
    });
    setCustomItemName('');
    setCustomItemPrice('');
    setCustomItemQty('1');
    setCustomItemModalVisible(false);
    notify.success(`Added ${name} with clinician attribution.`);
  };

  const handleDeferPayment = async () => {
    if (!selectedPatient) return;
    if (lineItems.length === 0) {
      Alert.alert('Empty invoice', 'Add at least one billable item before generating a promissory note.');
      return;
    }
    if (!deferDueDate.trim()) {
      notify.error('Promissory due date is mandatory.');
      return;
    }
    if (!deferReason.trim()) {
      notify.error('Audit reason for promissory note is mandatory.');
      return;
    }

    setIsDeferring(true);
    const guarantorText = deferGuarantor.trim() ? ` (Guarantor: ${deferGuarantor.trim()})` : '';
    const promissoryNote = `[PROMISSORY NOTE] Patient deferred payment due on ${deferDueDate.trim()}. Reason: ${deferReason.trim()} (Auth: ${currentName || 'Authorized Cashier'})${guarantorText}`.trim();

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
          notes: promissoryNote,
          lineItems: lineItemsPayload,
        });
        if (err || !updated) {
          throw new Error(err?.message || 'Unable to update invoice with promissory note.');
        }
      } else {
        const [created, err] = await clinicService.createInvoice({
          patientId: selectedPatient.patientId,
          patientName: selectedPatient.patientName,
          queueItemId: selectedPatient.queueItemId,
          attendingDoctorId: selectedPatient.doctorId,
          discountType,
          discountIdNumber: discountId,
          notes: promissoryNote,
          allowDuplicate: true,
          lineItems: lineItemsPayload,
        });
        if (err || !created) {
          throw new Error(err?.message || 'Unable to create invoice for promissory note.');
        }
      }

      if (selectedPatient.queueItemId) {
        await clinicService.completeQueueItem(selectedPatient.queueItemId);
      }

      notify.success(`Promissory note logged for ${selectedPatient.patientName}. Moved to Unsettled.`);
      setDeferModalVisible(false);
      setSelectedPatient(null);
      setActiveInvoice(null);
      setLineItems([]);
      await loadInitialData();
      setBillingMode('unsettled');
    } catch (err: any) {
      Alert.alert('Promissory note failed', err?.message || 'Unable to log promissory note.');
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
    if (type === 'SeniorCitizen') {
      setDiscountId(currentPatientProfile?.seniorCitizenId || '');
    } else if (type === 'Pwd') {
      setDiscountId(currentPatientProfile?.pwdId || '');
    } else if (type === 'PhilHealthKonsulta') {
      setDiscountId(currentPatientProfile?.philHealthNumber || '');
      setPaymentMethod('PhilHealthKonsulta');
    } else {
      setDiscountId('');
    }
  };

  const handlePrintThermalReceipt = () => {
    if (!lastReceipt) return;
    printThermalReceipt(lastReceipt, printLetterhead);
  };

  const handlePrintOfficialReceiptPdf = (receipt?: ReceiptSummary | InvoiceRecord) => {
    const target = receipt || lastReceipt;
    if (!target) return;
    const invId = 'invoiceId' in target ? target.invoiceId : ('id' in target ? target.id : undefined);
    if (invId) {
      openDocument(clinicService.getReceiptPdfUrl(invId));
      return;
    }
    handlePrintProfessionalReceipt(target);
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

  const handlePrintReceipt = () => {
    handlePrintThermalReceipt();
  };

  const handlePrintInvoicePdf = async () => {
    if (activeInvoice?.id) {
      openDocument(clinicService.getInvoicePdfUrl(activeInvoice.id));
      return;
    }

    if (selectedPatient) {
      try {
        const [blob, err] = await clinicService.downloadInvoicePreviewPdf({
          patientId: selectedPatient.patientId,
          patientName: selectedPatient.patientName,
          queueNumber: selectedPatient.queueNumber,
          attendingDoctorName: selectedPatient.doctorName,
          discountType,
          discountIdNumber: discountId.trim() || undefined,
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
          openDocumentBlob(blob);
        } else {
          notify.error('Unable to generate backend SOA PDF.');
        }
      } catch {
        notify.error('Failed to stream SOA PDF.');
      }
    }
  };

  const handleSettlePayment = async () => {
    setLastReceipt(null);

    if (!selectedPatient) {
      Alert.alert('Select a patient', 'Choose the patient to bill before collecting payment.');
      return;
    }

    if (!currentStaff) {
      Alert.alert(
        'Choose who you are working as',
        "Select your name under 'Working as' in the sidebar so the receipt shows who collected this payment.",
      );
      return;
    }

    if (lineItems.length === 0) {
      Alert.alert('Empty invoice', 'Please add at least one billable service or item.');
      return;
    }

    if ((discountType === 'SeniorCitizen' || discountType === 'Pwd') && discountId.trim().length < 3) {
      notify.error('Enter a valid Senior OSCA ID or PWD ID number (at least 3 characters) to apply the 20% statutory discount.');
      return;
    }

    if (amountToCollect <= 0 && balanceDue > 0) {
      notify.error('No outstanding balance to collect.');
      return;
    }

    if (paymentMethod === 'PhilHealthKonsulta' && !referenceNumber.trim()) {
      notify.error('Enter a valid PhilHealth claim or transaction reference number to settle this account.');
      return;
    }

    if (paymentMethod === 'Cash' && tenderedVal < amountToCollect) {
      notify.error(`Insufficient cash tendered. Amount to collect is ${formatPeso(amountToCollect)}.`);
      return;
    }

    const isRetail = billingMode === 'retail' || Boolean(selectedPatient.isWalkInRetail);
    const effWalkInName = isRetail ? walkInCustomerName.trim() : selectedPatient.patientName;

    if (isRetail && !effWalkInName) {
      setWalkInCustomerTouched(true);
      notify.error('Customer name is required for Walk-In Retail POS.');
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
        Alert.alert('Invoice update failed', updateErr?.message || 'The Statement of Account could not be updated. Please try again.');
        return;
      }
    } else {
      if (selectedPatient.isAlreadyBilled && !allowDuplicate && !isRetail && !selectedPatient.hasAddOnUnbilled) {
        setIsProcessing(false);
        Alert.alert(
          'Duplicate invoice blocked',
          `Invoice #${selectedPatient.existingInvoiceNumber} has already been issued for this queue visit. To bill additional services, check 'Authorize additional / duplicate invoice' below.`,
        );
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
        Alert.alert('Invoice not created', invErr?.message || 'The invoice could not be created. Please try again.');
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

    if (isPartialPayment && amountToCollect < balanceDue) {
      const remaining = Math.max(0, balanceDue - amountToCollect);
      notify.success(`Partial payment of ${formatPeso(amountToCollect)} recorded. Remaining balance: ${formatPeso(remaining)}.`);
    } else if (balanceDue === 0) {
      notify.success(`PhilHealth / zero-balance settlement recorded. Official receipt #${orNumber} issued.`);
    } else {
      notify.success(`Payment of ${formatPeso(amountToCollect)} recorded. Invoice settled.`);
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

    setRemittance(prev =>
      prev
        ? {
            grossToday: prev.grossToday + grossAmount,
            cashInDrawer: paymentMethod === 'Cash' ? prev.cashInDrawer + netAmount : prev.cashInDrawer,
            gcashCollected: paymentMethod === 'GCash' ? prev.gcashCollected + netAmount : prev.gcashCollected,
            discountsGiven: prev.discountsGiven + discountAmount,
          }
        : prev,
    );

    notify.success(`Payment recorded. Official receipt #${orNumber} issued.`);

    // Reset billing form to prevent accidental duplicate submission
    if (isRetail) {
      setLineItems([]);
      setCashTendered('');
      setReferenceNumber('');
      setDiscountId('');
      setDiscountType('None');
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
      setDiscountId('');
      setDiscountType('None');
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
          <SkeletonStat style={styles.statItem} />
          <SkeletonStat style={styles.statItem} />
          <SkeletonStat style={styles.statItem} />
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
            icon="receipt"
            style={styles.statItem}
          />
          <StatCard
            label="Cash in drawer"
            value={formatPeso(remittance.cashInDrawer)}
            icon="cash"
            valueColor={theme.colors.successText}
            style={styles.statItem}
          />
          <StatCard
            label="GCash collected"
            value={formatPeso(remittance.gcashCollected)}
            icon="smartphone"
            valueColor={theme.colors.primary}
            style={styles.statItem}
          />
          {typeof remittance.totalUnpaidBalances === 'number' && remittance.totalUnpaidBalances > 0 && (
            <StatCard
              label="Unpaid / Promissory"
              value={formatPeso(remittance.totalUnpaidBalances)}
              icon="alertCircle"
              valueColor={theme.colors.emergencyText}
              style={styles.statItem}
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
    if (i.status === 'Paid' || i.status === 'Voided') return false;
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
            const statusTag = p.hasOpenSoa
              ? ' (SOA Ready)'
              : p.hasAddOnUnbilled
              ? ' (Add-on Unbilled)'
              : '';
            const isDv = p.isDirectVisit || p.queueNumber?.startsWith('DV-');
            const queueLabel = p.queueNumber ? (isDv ? `Direct • ${p.queueNumber}` : p.queueNumber) : null;
            return (
              <Button
                key={p.key}
                size="sm"
                variant={isSelected ? 'primary' : p.hasOpenSoa ? 'secondary' : 'outline'}
                title={
                  (queueLabel ? `${queueLabel} · ${p.patientName}` : p.patientName) + statusTag
                }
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
        title="Billed & Paid Today"
        icon="checkCircle"
        rightAction={<Badge label={`${paidInvoicesToday.length}`} variant="success" size="sm" />}
      />
      {paidInvoicesToday.length === 0 ? (
        <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.emptyBilledText}>
          No invoices have been settled today yet. Paid receipts will appear here for fast reprinting.
        </ThemedText>
      ) : (
        <View style={styles.billedList}>
          {paidInvoicesToday.map((inv) => {
            const payment = inv.payments?.[0];
            const receiptOr = payment?.paymentNumber || inv.invoiceNumber;
            const payTime = payment?.paymentDate
              ? formatClinicTime(payment.paymentDate)
              : formatClinicTime(inv.invoiceDate);
            return (
              <View key={inv.id} style={styles.billedRow}>
                <View style={styles.flexFill}>
                  <View style={styles.billedTitleRow}>
                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                      {inv.patientName}
                    </ThemedText>
                    <Badge label={`OR #${receiptOr}`} variant="success" size="sm" />
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {payTime} • {payment?.method || 'Cash'} • Net: {formatPeso(inv.netAmount)}
                    {inv.attendingDoctorName
                      ? ` • ${/^dr\.?\s/i.test(inv.attendingDoctorName.trim()) ? inv.attendingDoctorName.trim() : `Dr. ${inv.attendingDoctorName.trim()}`}`
                      : ''}
                  </ThemedText>
                </View>
                <View style={styles.billedActionsRow}>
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
                    icon="fileText"
                    title="Print OR (PDF)"
                    onPress={() => handlePrintOfficialReceiptPdf(inv)}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="receipt"
                    title="View SOA (PDF)"
                    onPress={() => openDocument(clinicService.getInvoicePdfUrl(inv.id))}
                  />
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
    >
      {lastReceipt && (
        <View style={styles.receiptModalBody}>
          <View style={styles.receiptModalHeader}>
            <View style={styles.receiptModalIconWrap}>
              <Icon name="checkCircle" size={theme.sizes.iconLg} color={theme.colors.successText} />
            </View>
            <ThemedText variant="h3" color={theme.colors.text}>
              Payment Received
            </ThemedText>
            <ThemedText variant="title" color={theme.colors.primary}>
              OR #{lastReceipt.orNumber}
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {facilityName ? `${facilityName} • ` : ''}{lastReceipt.paidAt}
            </ThemedText>
          </View>

          <View style={styles.receiptModalInfoCard}>
            <View style={styles.summaryRow}>
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                Patient Name
              </ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                {lastReceipt.patientName}
              </ThemedText>
            </View>
            <View style={styles.summaryRow}>
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                Payment Method
              </ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                {lastReceipt.paymentMethod} {lastReceipt.referenceNumber ? `(${lastReceipt.referenceNumber})` : ''}
              </ThemedText>
            </View>
            <View style={styles.summaryRow}>
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                Cashier Officer
              </ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                {lastReceipt.cashierName}
              </ThemedText>
            </View>
            {lastReceipt.discountAmount > 0 && (
              <View style={styles.summaryRow}>
                <ThemedText variant="body" color={theme.colors.emergencyText}>
                  Statutory Discount ({lastReceipt.discountType})
                </ThemedText>
                <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
                  -{formatPeso(lastReceipt.discountAmount)}
                </ThemedText>
              </View>
            )}
            <View style={[styles.summaryRow, styles.receiptNetRow]}>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Amount Settled
              </ThemedText>
              <ThemedText variant="h3" color={theme.colors.successText}>
                {formatPeso(lastReceipt.netAmount)}
              </ThemedText>
            </View>
            {lastReceipt.change > 0 && (
              <View style={styles.summaryRow}>
                <ThemedText variant="body" color={theme.colors.textSecondary}>
                  Change Returned
                </ThemedText>
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  {formatPeso(lastReceipt.change)}
                </ThemedText>
              </View>
            )}
          </View>

          <View style={styles.receiptModalActions}>
            <Button
              size="md"
              icon="print"
              variant="primary"
              title="Print OR (Thermal Paper)"
              onPress={handlePrintThermalReceipt}
            />
            <Button
              size="md"
              icon="fileText"
              variant="secondary"
              title="Print OR (PDF)"
              onPress={() => handlePrintOfficialReceiptPdf(lastReceipt || undefined)}
            />
            <Button
              size="md"
              variant="outline"
              icon="receipt"
              title="View SOA (PDF)"
              onPress={() => {
                if (lastReceipt.invoiceId) {
                  openDocument(clinicService.getInvoicePdfUrl(lastReceipt.invoiceId));
                }
              }}
            />
          </View>

          <View style={styles.receiptModalDoneRow}>
            <Button
              size="md"
              variant="ghost"
              title="Close"
              onPress={() => setReceiptModalVisible(false)}
            />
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

  const renderInvoiceItems = () => (
    <Card>
      <CardHeader
        title="Invoice items"
        icon="receipt"
        rightAction={<Badge label={`${lineItems.length}`} variant="neutral" />}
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
          <View style={styles.yakapCopayRow}>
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
            {trackYakapCoPayment ? (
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
            ) : null}
          </View>
        </View>
      )}

      {activeInvoice && (
        <View style={styles.soaHeaderBanner}>
          <Icon name="receipt" size={theme.sizes.iconMd} color={theme.colors.primaryDark} />
          <View style={styles.flexFill}>
            <ThemedText variant="bodyBold" color={theme.colors.primaryDark}>
              Statement of Account: #{activeInvoice.invoiceNumber}
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.primaryDark}>
              {activeInvoice.attendingDoctorName
                ? `Attending: ${/^dr\.?\s/i.test(activeInvoice.attendingDoctorName.trim()) ? activeInvoice.attendingDoctorName.trim() : `Dr. ${activeInvoice.attendingDoctorName.trim()}`} • `
                : ''}
              Status: {activeInvoice.status}
            </ThemedText>
          </View>
          <View style={styles.chipRow}>
            <Button
              size="sm"
              variant="outline"
              icon="fileText"
              title="Print SOA (PDF)"
              onPress={handlePrintInvoicePdf}
            />
            <Badge
              label={activeInvoice.status === 'Draft' ? 'Draft SOA' : activeInvoice.status}
              variant={activeInvoice.status === 'Draft' ? 'warning' : 'info'}
              size="sm"
            />
          </View>
        </View>
      )}

      {!activeInvoice && lineItems.length > 0 && (
        <View style={styles.soaHeaderBanner}>
          <Icon name="receipt" size={theme.sizes.iconMd} color={theme.colors.primaryDark} />
          <View style={styles.flexFill}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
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
          {!selectedPatient?.isWalkInRetail && (
            <Button
              size="sm"
              variant="outline"
              icon="fileText"
              title="Print SOA (PDF)"
              onPress={handlePrintInvoicePdf}
            />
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
            <View style={styles.flexFill}>
              <ThemedText variant="bodyBold">{item.name}</ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {item.category}{item.doctorName ? ` • ${item.doctorName.startsWith('Dr.') ? item.doctorName : `Dr. ${item.doctorName}`}` : ''} · {formatPeso(item.price)}
              </ThemedText>
            </View>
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
            <ThemedText variant="bodyBold" color={theme.colors.primary}>
              {formatPeso(item.price * item.qty)}
            </ThemedText>
            <Button
              variant="dangerGhost"
              size="xs"
              icon="close"
              iconOnly
              onPress={() => handleRemoveItem(item.id)}
              accessibilityLabel={`Remove ${item.name}`}
            />
          </View>
        ))
      )}

      <View style={styles.customItemActionRow}>
        <Button
          size="sm"
          variant="secondary"
          icon="plus"
          title="+ Custom Supply / Med"
          onPress={() => {
            setCustomItemDoctorName(selectedPatient?.doctorName || currentName);
            setCustomItemModalVisible(true);
          }}
        />
      </View>

      <View style={styles.catalogSection}>
        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
          Add a service
        </ThemedText>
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
        ) : (
          <View style={styles.chipRow}>
            {services.map((svc) => (
              <Pressable
                key={svc.id}
                style={styles.servicePriceChip}
                onPress={() => handleAddService(svc)}
                accessibilityRole="button"
                accessibilityLabel={`Add service ${svc.name} for ${formatPeso(svc.standardPrice)}`}
              >
                <Icon name="plus" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  {svc.name}
                </ThemedText>
                <View style={styles.servicePriceBadge}>
                  <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                    {formatPeso(svc.standardPrice)}
                  </ThemedText>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </Card>
  );

  const renderDiscounts = () => (
    <Card>
      <CardHeader title="Discounts" icon="tag" />
      <View style={styles.chipRow}>
        {DISCOUNT_OPTIONS.map(d => (
          <Button
            key={d.key}
            size="sm"
            variant={discountType === d.key ? 'primary' : 'secondary'}
            title={d.label}
            onPress={() => handleDiscountTypeChange(d.key)}
          />
        ))}
      </View>

      {(discountType === 'SeniorCitizen' || discountType === 'Pwd') && (
        <Input
          label={discountType === 'SeniorCitizen' ? 'Senior Citizen OSCA ID number' : 'PWD ID number'}
          placeholder="ID number"
          value={discountId}
          onChangeText={setDiscountId}
          required
        />
      )}
    </Card>
  );

  const renderPayment = () => (
    <Card>
      <CardHeader title="Payment" icon="billing" />
      <View style={styles.chipRow}>
        {PAYMENT_METHODS.map(m => (
          <Button
            key={m}
            size="sm"
            variant={paymentMethod === m ? 'primary' : 'secondary'}
            title={paymentMethodLabel(m)}
            onPress={() => setPaymentMethod(m)}
          />
        ))}
      </View>

      {paymentMethod === 'Cash' ? (
        <>
          {balanceDue > 0 && (
            <View style={styles.paymentModeSegment}>
              <Pressable
                style={[styles.paymentModeTab, !isPartialPayment && styles.paymentModeTabActive]}
                onPress={() => {
                  setIsPartialPayment(false);
                  setPartialAmount('');
                }}
              >
                <ThemedText
                  variant={!isPartialPayment ? 'bodyBold' : 'body'}
                  color={!isPartialPayment ? theme.colors.primary : theme.colors.textSecondary}
                >
                  Full Payment ({formatPeso(balanceDue)})
                </ThemedText>
              </Pressable>
              <Pressable
                style={[styles.paymentModeTab, isPartialPayment && styles.paymentModeTabActive]}
                onPress={() => {
                  setIsPartialPayment(true);
                  setPartialAmount((balanceDue / 2).toFixed(2));
                }}
              >
                <ThemedText
                  variant={isPartialPayment ? 'bodyBold' : 'body'}
                  color={isPartialPayment ? theme.colors.primary : theme.colors.textSecondary}
                >
                  Partial Payment
                </ThemedText>
              </Pressable>
            </View>
          )}

          {isPartialPayment && (
            <View style={styles.partialPayBox}>
              <Input
                label="Partial amount to collect now"
                keyboardType="numeric"
                placeholder={balanceDue.toFixed(2)}
                value={partialAmount}
                onChangeText={setPartialAmount}
              />
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Remaining balance after this payment: {formatPeso(Math.max(0, balanceDue - amountToCollect))}
              </ThemedText>
            </View>
          )}

          <Input
            label="Cash tendered"
            keyboardType="numeric"
            placeholder={amountToCollect.toFixed(2)}
            value={cashTendered}
            onChangeText={setCashTendered}
          />
          <View style={styles.fastCashRow}>
            <Button
              size="sm"
              variant={cashTendered === amountToCollect.toFixed(2) ? 'primary' : 'secondary'}
              title="Exact"
              onPress={() => setCashTendered(amountToCollect.toFixed(2))}
            />
            <Button
              size="sm"
              variant={cashTendered === '100' ? 'primary' : 'secondary'}
              title="₱100"
              onPress={() => setCashTendered('100')}
            />
            <Button
              size="sm"
              variant={cashTendered === '500' ? 'primary' : 'secondary'}
              title="₱500"
              onPress={() => setCashTendered('500')}
            />
            <Button
              size="sm"
              variant={cashTendered === '1000' ? 'primary' : 'secondary'}
              title="₱1,000"
              onPress={() => setCashTendered('1000')}
            />
          </View>
          <View style={styles.summaryRow}>
            <ThemedText variant="body" color={theme.colors.textSecondary}>
              Change due
            </ThemedText>
            <ThemedText variant="bodyBold" color={theme.colors.successText}>
              {formatPeso(changeDue)}
            </ThemedText>
          </View>
        </>
      ) : (
        <>
          {balanceDue > 0 && (
            <View style={styles.paymentModeSegment}>
              <Pressable
                style={[styles.paymentModeTab, !isPartialPayment && styles.paymentModeTabActive]}
                onPress={() => {
                  setIsPartialPayment(false);
                  setPartialAmount('');
                }}
              >
                <ThemedText
                  variant={!isPartialPayment ? 'bodyBold' : 'body'}
                  color={!isPartialPayment ? theme.colors.primary : theme.colors.textSecondary}
                >
                  Full Payment ({formatPeso(balanceDue)})
                </ThemedText>
              </Pressable>
              <Pressable
                style={[styles.paymentModeTab, isPartialPayment && styles.paymentModeTabActive]}
                onPress={() => {
                  setIsPartialPayment(true);
                  setPartialAmount((balanceDue / 2).toFixed(2));
                }}
              >
                <ThemedText
                  variant={isPartialPayment ? 'bodyBold' : 'body'}
                  color={isPartialPayment ? theme.colors.primary : theme.colors.textSecondary}
                >
                  Partial Payment
                </ThemedText>
              </Pressable>
            </View>
          )}

          {isPartialPayment && (
            <View style={styles.partialPayBox}>
              <Input
                label="Partial amount to collect now"
                keyboardType="numeric"
                placeholder={balanceDue.toFixed(2)}
                value={partialAmount}
                onChangeText={setPartialAmount}
              />
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Remaining balance after this payment: {formatPeso(Math.max(0, balanceDue - amountToCollect))}
              </ThemedText>
            </View>
          )}

          <Input
            label="Transaction or reference number"
            placeholder="Reference or approval number"
            value={referenceNumber}
            onChangeText={setReferenceNumber}
          />
        </>
      )}
    </Card>
  );

  const renderTotalsAndSettle = () => (
    <Card>
      <View style={styles.summaryRow}>
        <ThemedText variant="body" color={theme.colors.textSecondary}>
          Gross amount
        </ThemedText>
        <ThemedText variant="bodyBold">{formatPeso(grossAmount)}</ThemedText>
      </View>
      {discountAmount > 0 && (
        <View style={styles.summaryRow}>
          <ThemedText variant="body" color={theme.colors.emergencyText}>
            Discount ({discountPercentage}%)
          </ThemedText>
          <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
            -{formatPeso(discountAmount)}
          </ThemedText>
        </View>
      )}
      <View style={[styles.summaryRow, styles.netRow]}>
        <ThemedText variant="h3">Net total due</ThemedText>
        <ThemedText variant="title" color={theme.colors.primary}>
          {formatPeso(netAmount)}
        </ThemedText>
      </View>
      {previousPayments > 0 && (
        <>
          <View style={styles.summaryRow}>
            <ThemedText variant="body" color={theme.colors.successText}>
              Previously paid
            </ThemedText>
            <ThemedText variant="bodyBold" color={theme.colors.successText}>
              -{formatPeso(previousPayments)}
            </ThemedText>
          </View>
          <View style={[styles.summaryRow, styles.netRow]}>
            <ThemedText variant="h3">Remaining balance due</ThemedText>
            <ThemedText variant="title" color={theme.colors.emergencyText}>
              {formatPeso(balanceDue)}
            </ThemedText>
          </View>
        </>
      )}

      {selectedPatient?.isAlreadyBilled && !activeInvoice && (
        selectedPatient.hasAddOnUnbilled ? (
          <View style={[styles.duplicateWarningBox, { borderColor: theme.colors.warningBorder, backgroundColor: theme.colors.warningBg }]}>
            <Icon name="alertCircle" size={theme.sizes.iconMd} color={theme.colors.warningText} />
            <View style={styles.flexFill}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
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
                    ? '[Authorized] Additional billing permitted'
                    : 'Authorize additional / duplicate invoice'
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
            (paymentMethod === 'PhilHealthKonsulta' && balanceDue === 0 && !referenceNumber.trim()) ||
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
        {paymentMethod === 'PhilHealthKonsulta' && balanceDue === 0 && !referenceNumber.trim() && (
          <ThemedText variant="caption" color={theme.colors.emergencyText} style={styles.settleHelperText}>
            Enter the PhilHealth transaction or claim number above to enable settlement.
          </ThemedText>
        )}
        {selectedPatient && !selectedPatient.isWalkInRetail && lineItems.length > 0 && (
          <Button
            variant="outline"
            size="md"
            icon="clock"
            title="Defer / Issue Promissory Note"
            disabled={isProcessing || isDeferring}
            onPress={() => {
              setDeferReason('');
              const defDate = new Date();
              defDate.setDate(defDate.getDate() + 7);
              setDeferDueDate(defDate.toISOString().split('T')[0]);
              setDeferModalVisible(true);
            }}
            style={styles.settleDeferButton}
          />
        )}
      </View>
    </Card>
  );

  const renderModeSwitcher = () => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.modeSegmentScroll}
      contentContainerStyle={styles.modeSegment}
    >
      <Pressable
        style={[styles.modeTab, billingMode === 'queue' && styles.modeTabActive]}
        onPress={() => {
          setBillingMode('queue');
          if (selectedPatient?.isWalkInRetail) {
            setSelectedPatient(null);
            setLineItems([]);
            setActiveInvoice(null);
          }
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: billingMode === 'queue' }}
      >
        <Icon
          name="clock"
          size={theme.sizes.iconSm}
          color={billingMode === 'queue' ? theme.colors.primary : theme.colors.textSecondary}
        />
        <ThemedText
          variant={billingMode === 'queue' ? 'bodyBold' : 'body'}
          color={billingMode === 'queue' ? theme.colors.primary : theme.colors.textSecondary}
        >
          Today's Queue
        </ThemedText>
        <Badge
          label={`${activePatients.length}`}
          variant={billingMode === 'queue' ? 'primary' : 'neutral'}
          size="sm"
        />
      </Pressable>

      <Pressable
        style={[styles.modeTab, billingMode === 'unsettled' && styles.modeTabActive]}
        onPress={() => {
          setBillingMode('unsettled');
          if (selectedPatient?.isWalkInRetail) {
            setSelectedPatient(null);
            setLineItems([]);
            setActiveInvoice(null);
          }
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: billingMode === 'unsettled' }}
      >
        <Icon
          name="alertCircle"
          size={theme.sizes.iconSm}
          color={billingMode === 'unsettled' ? theme.colors.emergencyText : theme.colors.textSecondary}
        />
        <ThemedText
          variant={billingMode === 'unsettled' ? 'bodyBold' : 'body'}
          color={billingMode === 'unsettled' ? theme.colors.emergencyText : theme.colors.textSecondary}
        >
          Unsettled / Promissory
        </ThemedText>
        <Badge
          label={`${unsettledInvoices.length}`}
          variant={billingMode === 'unsettled' ? 'emergency' : 'neutral'}
          size="sm"
        />
      </Pressable>

      <Pressable
        style={[styles.modeTab, billingMode === 'paid' && styles.modeTabActive]}
        onPress={() => {
          setBillingMode('paid');
          if (selectedPatient?.isWalkInRetail) {
            setSelectedPatient(null);
            setLineItems([]);
            setActiveInvoice(null);
          }
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: billingMode === 'paid' }}
      >
        <Icon
          name="checkCircle"
          size={theme.sizes.iconSm}
          color={billingMode === 'paid' ? theme.colors.successText : theme.colors.textSecondary}
        />
        <ThemedText
          variant={billingMode === 'paid' ? 'bodyBold' : 'body'}
          color={billingMode === 'paid' ? theme.colors.successText : theme.colors.textSecondary}
        >
          Billed & Paid Today
        </ThemedText>
        <Badge
          label={`${paidInvoicesToday.length}`}
          variant={billingMode === 'paid' ? 'success' : 'neutral'}
          size="sm"
        />
      </Pressable>

      <Pressable
        style={[styles.modeTab, billingMode === 'registry' && styles.modeTabActive]}
        onPress={() => {
          setBillingMode('registry');
          if (selectedPatient?.isWalkInRetail) {
            setSelectedPatient(null);
            setLineItems([]);
            setActiveInvoice(null);
          }
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: billingMode === 'registry' }}
      >
        <Icon
          name="search"
          size={theme.sizes.iconSm}
          color={billingMode === 'registry' ? theme.colors.primary : theme.colors.textSecondary}
        />
        <ThemedText
          variant={billingMode === 'registry' ? 'bodyBold' : 'body'}
          color={billingMode === 'registry' ? theme.colors.primary : theme.colors.textSecondary}
        >
          Patient Registry Search
        </ThemedText>
      </Pressable>

      <Pressable
        style={[styles.modeTab, billingMode === 'retail' && styles.modeTabActive]}
        onPress={() => {
          setBillingMode('retail');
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
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: billingMode === 'retail' }}
      >
        <Icon
          name="pill"
          size={theme.sizes.iconSm}
          color={billingMode === 'retail' ? theme.colors.primary : theme.colors.textSecondary}
        />
        <ThemedText
          variant={billingMode === 'retail' ? 'bodyBold' : 'body'}
          color={billingMode === 'retail' ? theme.colors.primary : theme.colors.textSecondary}
        >
          Walk-In Retail POS
        </ThemedText>
      </Pressable>
    </ScrollView>
  );

  const renderRetailCustomerCard = () => {
    const isNameMissing = !walkInCustomerName.trim();
    return (
      <Card>
        <CardHeader title="Walk-In Customer" icon="patient" />
        <Input
          label="Customer Name *"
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
          helperText="Customer name is required for walk-in retail transactions."
          error={walkInCustomerTouched && isNameMissing ? 'Customer name is required.' : undefined}
        />
      </Card>
    );
  };

  const renderRegistrySearch = () => {
    const isPatientSelected = selectedPatient && !selectedPatient.isWalkInRetail;

    return (
      <>
        {isPatientSelected && (
          <Card style={styles.activePatientCard}>
            <View style={styles.activePatientRow}>
              <View style={[styles.flexFill, styles.activePatientDetails]}>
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
                icon="search"
                title={isRegistrySearchExpanded ? 'Hide Search' : 'Change Patient'}
                onPress={() => setIsRegistrySearchExpanded((prev) => !prev)}
              />
            </View>
          </Card>
        )}

        {(!isPatientSelected || isRegistrySearchExpanded) && (
          <Card>
            <CardHeader
              title="Search Patient Registry"
              icon="search"
              rightAction={
                registryResults.length > 0 ? (
                  <Badge label={`${registryResults.length} found`} variant="neutral" size="sm" />
                ) : undefined
              }
            />
            <View style={styles.registrySearchRow}>
              <View style={styles.flexFill}>
                <Input
                  label="Patient Name / MRN / Mobile / PhilHealth"
                  placeholder="Type name, MRN, phone, or PhilHealth #..."
                  value={registrySearch}
                  onChangeText={setRegistrySearch}
                  onSubmitEditing={handleSearchRegistry}
                  rightIcon={registrySearch.trim().length > 0 ? 'x' : undefined}
                  onRightIconPress={handleClearRegistrySearch}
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
                icon="search"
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
                      <View style={styles.flexFill}>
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
                Enter patient name, MRN, mobile number, or PhilHealth # and tap Search to retrieve their chart and Statement of Account.
              </ThemedText>
            )}
          </Card>
        )}
      </>
    );
  };


  const renderUnsettledPromissory = () => (
    <Card>
      <CardHeader
        title="Unsettled Accounts & Promissory Notes"
        icon="alertCircle"
        rightAction={<Badge label={`${unsettledInvoices.length}`} variant="emergency" size="sm" />}
      />
      {unsettledInvoices.length === 0 ? (
        <EmptyState
          icon="checkCircle"
          title="No unsettled or promissory accounts"
          description="Patients with open balances, deferred payments, or promissory notes will appear here for collection."
        />
      ) : (
        <View style={styles.unsettledList}>
          {unsettledInvoices.map((inv) => {
            const dueDateMatch = inv.notes?.match(/due on ([^.]+)\./i);
            const dueDate = dueDateMatch?.[1];
            const balance = inv.balanceDue ?? Math.max(0, inv.netAmount - (inv.amountPaid ?? 0));
            const isPromissory = Boolean(
              inv.notes?.includes('[PROMISSORY NOTE]') ||
              inv.notes?.toLowerCase().includes('promissory') ||
              (inv as any).isDeferred
            );
            return (
              <View key={inv.id} style={styles.unsettledRow}>
                <View style={styles.flexFill}>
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
                      <Badge label="Unsettled SOA" variant="neutral" size="sm" />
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
                  {inv.notes && (
                    <ThemedText variant="caption" color={theme.colors.emergencyText} numberOfLines={2}>
                      {inv.notes}
                    </ThemedText>
                  )}
                </View>
                <View style={styles.unsettledActionsRow}>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="cash"
                    title="Collect Payment"
                    onPress={() => handleSelectUnsettledInvoice(inv)}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    icon="fileText"
                    title="View SOA (PDF)"
                    onPress={() => openDocument(clinicService.getInvoicePdfUrl(inv.id))}
                  />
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
      title="Defer Payment (Promissory Note)"
    >
      <View style={styles.modalBody}>
        <ThemedText variant="body" color={theme.colors.textSecondary}>
          Discharge patient without full payment today. The balance due of {formatPeso(netAmount)} will remain open as Accounts Receivable under the Unsettled / Promissory tab.
        </ThemedText>
        <Input
          label="Promissory Due Date"
          placeholder="YYYY-MM-DD"
          value={deferDueDate}
          onChangeText={setDeferDueDate}
          required
        />
        <Input
          label="Audit Reason"
          placeholder="e.g. Patient forgot wallet; agreed to settle next visit"
          value={deferReason}
          onChangeText={setDeferReason}
          required
        />
        <Input
          label="Guarantor / Contact (Optional)"
          placeholder="Name and contact number of guarantor"
          value={deferGuarantor}
          onChangeText={setDeferGuarantor}
        />
        <View style={styles.modalActionsRow}>
          <Button
            variant="ghost"
            size="md"
            title="Cancel"
            onPress={() => setDeferModalVisible(false)}
          />
          <Button
            variant="danger"
            size="md"
            icon="clock"
            title="Confirm Promissory & Discharge"
            loading={isDeferring}
            onPress={handleDeferPayment}
          />
        </View>
      </View>
    </Modal>
  );

  const renderCustomItemModal = () => (
    <Modal
      visible={customItemModalVisible}
      onClose={() => setCustomItemModalVisible(false)}
      title="Add Custom Supply or Medication"
    >
      <View style={styles.modalBody}>
        <Input
          label="Item Description"
          placeholder="e.g. Syringe 10ml, Sterile Gauze, Salbutamol"
          value={customItemName}
          onChangeText={setCustomItemName}
          required
        />
        <Input
          label="Unit Price (₱)"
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
          label="Ordering / Attending Clinician"
          placeholder="Dr. Name"
          value={customItemDoctorName}
          onChangeText={setCustomItemDoctorName}
        />
        <View style={styles.modalActionsRow}>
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
      </View>
    </Modal>
  );

  return (
    <ResponsiveLayout headerTitle="Billing">
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.primary]} />}
      >
        {renderTotals()}
        {renderModeSwitcher()}

        {billingMode === 'queue' && (
          <View style={[styles.columns, isWide && styles.columnsWide]}>
            <View style={[styles.column, isWide && styles.mainColumn]}>
              {renderPatientSelector()}
              {renderInvoiceItems()}
              {renderDiscounts()}
            </View>
            <View style={[styles.column, isWide && styles.sideColumn]}>
              {renderPayment()}
              {renderTotalsAndSettle()}
            </View>
          </View>
        )}

        {billingMode === 'unsettled' && (
          <View style={[styles.columns, isWide && styles.columnsWide]}>
            <View style={[styles.column, isWide && styles.mainColumn]}>
              {renderUnsettledPromissory()}
            </View>
            {selectedPatient && (
              <View style={[styles.column, isWide && styles.sideColumn]}>
                {renderPayment()}
                {renderTotalsAndSettle()}
              </View>
            )}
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
                    icon="search"
                    title="No Patient Selected"
                    description="Search the master patient registry and select a patient to review their Statement of Account or bill clinical services."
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
  flexFill: {
    flex: 1,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  statItem: {
    flex: 1,
  },
  statsError: {
    flex: 1,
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
  },
  mainColumn: {
    flex: 3,
  },
  sideColumn: {
    flex: 2,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  receiptCard: {
    backgroundColor: theme.colors.successBg,
    borderColor: theme.colors.successBorder,
  },
  receiptHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  lineItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  catalogSection: {
    gap: theme.spacing.sm,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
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
  overrideCheck: {
    marginTop: theme.spacing.xs,
    alignSelf: 'flex-start',
  },
  soaHeaderBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  cashierCounterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.emergencySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  billedCard: {
    marginTop: theme.spacing.sm,
  },
  emptyBilledText: {
    paddingVertical: theme.spacing.sm,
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
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: 2,
  },
  billedActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  receiptModalBody: {
    gap: theme.spacing.md,
  },
  receiptModalHeader: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: theme.spacing.sm,
  },
  receiptModalIconWrap: {
    marginBottom: theme.spacing.xs,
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
  receiptModalActions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    marginTop: theme.spacing.xs,
  },
  receiptModalDoneRow: {
    alignItems: 'center',
    marginTop: theme.spacing.xs,
  },
  tabBar: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    padding: theme.spacing.xs,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  tabButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.sm,
  },
  tabButtonActive: {
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    ...theme.shadows.brandSubtle,
  },
  paymentModeSegment: {
    flexDirection: 'row',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceMuted,
    padding: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    marginBottom: theme.spacing.sm,
  },
  paymentModeTab: {
    flex: 1,
    paddingVertical: theme.spacing.xs,
    alignItems: 'center',
    borderRadius: theme.radii.xs,
  },
  paymentModeTabActive: {
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    ...theme.shadows.brandSubtle,
  },
  partialPayBox: {
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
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
  },
  modalBody: {
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  modalActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
  },
  settleActionRow: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  settlePrimaryButton: {
    width: '100%',
    minHeight: 46,
    justifyContent: 'center',
  },
  settleDeferButton: {
    width: '100%',
    justifyContent: 'center',
  },
  servicePriceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.sm,
  },
  servicePriceBadge: {
    backgroundColor: theme.colors.primarySubtle,
    borderWidth: 1,
    borderColor: theme.colors.primaryBorder,
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 1,
    borderRadius: theme.radii.xs,
  },
  modeSegmentScroll: {
    flexGrow: 0,
    maxWidth: '100%',
  },
  modeSegment: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.xs,
    gap: theme.spacing.xs,
    minWidth: '100%',
  },
  modeTab: {
    flexGrow: 1,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.sm,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 130ms ease, border-color 130ms ease',
        } as any)
      : {}),
  },
  modeTabActive: {
    backgroundColor: theme.colors.primarySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
  },
  fastCashRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
  },
  registrySearchRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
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
  yakapCopayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  yakapCopayInputWrap: {
    minWidth: 160,
    flex: 1,
  },
});
