import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { notify } from '@utils/feedback';
import {
  ThemedText,
  Badge,
  Button,
  Chip,
  Icon,
  Input,
  SearchBar,
  Card,
  CardHeader,
  StatCard,
  ProgressBar,
  EmptyState,
  ErrorState,
  SkeletonList,
  SegmentedControl,
  PhilHealthPinInput,
  ValidatedDateInput,
  validatePhilHealthPinMod11,
  validateDateString,
  formatPhilHealthPin,
} from '@ui';
import { theme } from '@constants/theme';
import { PERMISSIONS } from '@constants/permissions';
import { useBreakpoint } from '@utils/useBreakpoint';
import { useClinic } from '../../context/ClinicContext';
import { useAuth } from '../../context/AuthContext';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import { formatDateTime, toIsoDateString } from '../../utils/formatDateTime';
import { formatPhilHealthServerError } from '../../utils/philhealthError';
import {
  clinicService,
  type ClinicOperationsSummary,
  type GamotBeneficiaryLedger,
  type GamotFormularyItem,
  type PinValidationResult,
  type UpscVerifyResult,
  type PortalYakapBranchSummaryDto,
  type PortalYakapMasterlistSyncResultDto,
  type PortalYakapSubmissionDto,
  type YakapSandboxStatus,
} from '../../services/clinicService';
import type { YakapSubTool } from './toolsCatalog';
import { FilterChip, useToolsThemeSync } from './ToolsUiHelpers';

export interface PhilHealthYakapToolsSectionProps {
  activeTool: YakapSubTool;
  onSelectTool: (tool: YakapSubTool) => void;
  canAccess: boolean;
  refreshSignal?: number;
  onOpenSettingsTab?: (settingsTab: string) => void;
  canViewSettings?: boolean;
  canManageSettings?: boolean;
  canWriteYakap?: boolean;
}

const SUB_TOOL_OPTIONS: Array<{
  value: YakapSubTool;
  label: string;
  icon: 'yakap' | 'pill' | 'patients';
}> = [
  { value: 'pin-checker', label: 'PIN Check', icon: 'yakap' },
  { value: 'gamot', label: 'GAMOT & UPSC', icon: 'pill' },
  { value: 'masterlist', label: 'Patient List', icon: 'patients' },
];

const SANDBOX_SCENARIOS = [
  { value: 'HappyPath', label: 'Normal (Success)' },
  { value: 'ServerError', label: 'Offline Outage' },
  { value: 'UploadRejected', label: 'Checkup Rejected' },
  { value: 'ValidationError', label: 'Validation Error' },
  { value: 'BeneficiaryNotFound', label: 'Member Not Found' },
] as const;

type SubmissionStatusFilter = 'all' | 'pending' | 'accepted' | 'attention';

type PinCheckOutcome =
  | {
      kind: 'verified';
      formattedPin: string;
      memberName?: string | null;
      conflictingPatientName?: string | null;
      conflictingPatientCode?: string | null;
    }
  | {
      kind: 'server_error';
      formattedPin: string;
      message: string;
      detail?: string;
    }
  | {
      kind: 'setup_required';
      formattedPin: string;
      badgeLabel: 'PhilHealth Setup Required' | 'Registry Unavailable';
      message: string;
    }
  | {
      kind: 'not_found';
      formattedPin: string;
      message: string;
    }
  | {
      kind: 'conflict';
      formattedPin: string;
      memberName?: string | null;
      conflictingPatientName?: string | null;
      conflictingPatientCode?: string | null;
      message: string;
    }
  | {
      kind: 'invalid';
      formattedPin?: string;
      message: string;
    };

/** Share of the annual allocation below which the remaining balance is flagged. */
const LOW_BALANCE_RATIO = 0.25;
const FORMULARY_PAGE_SIZE = 50;
const SUBMISSIONS_PAGE_SIZE = 25;
/** Backend accepts up to 7 inclusive calendar days (end.DayNumber - start.DayNumber <= 6). */
const MAX_MASTERLIST_INCLUSIVE_DAYS = 7;
const MAX_MASTERLIST_DIFF_DAYS = 6;

const SUBMISSION_FILTER_API_STATUSES: Record<
  SubmissionStatusFilter,
  readonly string[] | undefined
> = {
  all: undefined,
  pending: ['Pending', 'Queued', 'Processing'],
  accepted: ['Accepted'],
  attention: ['Rejected', 'Failed'],
};

const SETUP_REQUIRED_PATTERN =
  /\b(connection url|base url|missing url|invalid url|not configured|configure|configuration|clinic setup|credentials?|auth(?:entication|orization)?|unauthorized|forbidden|accreditation|software cert|philhealth_connection_url|philhealth_auth_failed|http_401|http_403|401|403)\b/i;

const ENDPOINT_NOT_FOUND_PATTERN =
  /\b(endpoint not found|endpoint was not found|service not found|philhealth_endpoint_not_found)\b/i;

const ENDPOINT_UNAVAILABLE_PATTERN =
  /\b(endpoint not found|endpoint was not found|service not found|philhealth_endpoint_not_found|could not reach|unreachable|unavailable|gateway|service error|502|503|504)\b/i;

const NOT_FOUND_IN_REGISTRY_PATTERN =
  /\b(pin_not_found|not found|no record|no matching|does not exist|member not found|beneficiary not found|not registered|could not be verified in philhealth records)\b/i;

const REGISTRY_UNREACHABLE_MESSAGE =
  'Format valid (12-digit check passed), but live PhilHealth registry verification could not run right now.';

function formatPeso(value: number): string {
  return `₱${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getSandboxScenarioLabel(scenario?: string | null): string {
  if (!scenario) return 'Normal (Success)';
  const match = SANDBOX_SCENARIOS.find((s) => s.value === scenario);
  return match ? match.label : scenario.replace(/([a-z])([A-Z])/g, '$1 $2');
}

function isSubmissionTerminal(status?: string | null): boolean {
  const normalized = (status || '').trim().toLowerCase();
  return normalized === 'accepted' || normalized === 'completed';
}

function isSubmissionAttention(status?: string | null): boolean {
  const normalized = (status || '').trim().toLowerCase();
  return normalized === 'rejected' || normalized === 'failed';
}

function matchesSubmissionFilter(
  sub: PortalYakapSubmissionDto,
  filter: SubmissionStatusFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'accepted') return isSubmissionTerminal(sub.processingStatus);
  if (filter === 'attention') return isSubmissionAttention(sub.processingStatus);
  return !isSubmissionTerminal(sub.processingStatus) && !isSubmissionAttention(sub.processingStatus);
}

function formatSubmissionType(raw?: string | null): string {
  const normalized = (raw || '').trim().toLowerCase();
  if (!normalized) return 'Clinic Submission';
  if (
    normalized === 'fpe' ||
    normalized === 'firstpatientencounter' ||
    normalized === 'first_patient_encounter'
  ) {
    return 'Annual Health Checkup';
  }
  if (normalized === 'consultation' || normalized === 'followup' || normalized === 'follow_up') {
    return 'Follow-Up Consultation';
  }
  if (
    normalized === 'selection' ||
    normalized === 'walkinselection' ||
    normalized === 'enlistment'
  ) {
    return 'Clinic Assignment';
  }
  if (normalized === 'gamot' || normalized === 'dispense') {
    return 'Medicine Dispense';
  }
  if (normalized === 'ekas' || normalized === 'pcu' || normalized === 'pcapi') {
    return 'Checkup Record';
  }
  return raw!.replace(/([a-z])([A-Z])/g, '$1 $2');
}

function parseIsoDateUtcMs(formattedDate: string): number | null {
  const parts = formattedDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function getGamotTransactionStatusDisplay(status?: string | null): {
  label: string;
  variant: 'success' | 'info' | 'warning' | 'neutral' | 'emergency';
  isVoided: boolean;
} | null {
  const normalized = (status || '').trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'dispensed') {
    return { label: 'Dispensed', variant: 'success', isVoided: false };
  }
  if (normalized === 'claimed') {
    return { label: 'Claimed', variant: 'info', isVoided: false };
  }
  if (normalized === 'allocated') {
    return { label: 'Allocated', variant: 'warning', isVoided: false };
  }
  if (normalized === 'reversed') {
    return { label: 'Reversed', variant: 'neutral', isVoided: true };
  }
  if (normalized === 'rejected') {
    return { label: 'Rejected', variant: 'emergency', isVoided: true };
  }
  return { label: status!.trim(), variant: 'neutral', isVoided: false };
}

function mergeAndSortSubmissions(
  existing: PortalYakapSubmissionDto[],
  incoming: PortalYakapSubmissionDto[],
): PortalYakapSubmissionDto[] {
  const seen = new Set(existing.map((row) => row.id));
  const merged = [...existing];
  for (const row of incoming) {
    if (!seen.has(row.id)) {
      seen.add(row.id);
      merged.push(row);
    }
  }
  return merged;
}

async function fetchSubmissionsPageForFilter(
  filter: SubmissionStatusFilter,
  page: number,
  pageSize: number,
): Promise<{
  rows: PortalYakapSubmissionDto[];
  hasMore: boolean;
  error: { message?: string; status?: number; errorCode?: string } | null;
}> {
  const statuses = SUBMISSION_FILTER_API_STATUSES[filter];
  if (!statuses) {
    const [res, err] = await clinicService.getYakapSubmissions({ page, pageSize });
    if (err) return { rows: [], hasMore: false, error: err };
    const rows = res ?? [];
    return { rows, hasMore: rows.length >= pageSize, error: null };
  }

  const responses = await Promise.all(
    statuses.map((status) => clinicService.getYakapSubmissions({ status, page, pageSize })),
  );

  let firstError: { message?: string; status?: number; errorCode?: string } | null = null;
  let hasSuccess = false;
  let hasMore = false;
  let combined: PortalYakapSubmissionDto[] = [];

  for (const [res, err] of responses) {
    if (err) {
      if (!firstError) firstError = err;
      continue;
    }
    hasSuccess = true;
    const rows = res ?? [];
    if (rows.length >= pageSize) {
      hasMore = true;
    }
    combined = mergeAndSortSubmissions(combined, rows);
  }

  if (!hasSuccess && firstError) {
    return { rows: [], hasMore: false, error: firstError };
  }

  if (statuses.length > 1) {
    combined.sort((a, b) => {
      const aTime = a.submittedAtUtc ? Date.parse(a.submittedAtUtc) : 0;
      const bTime = b.submittedAtUtc ? Date.parse(b.submittedAtUtc) : 0;
      return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
    });
  }

  return { rows: combined, hasMore, error: null };
}

export function validateMasterlistDateRange(
  startDate: string,
  endDate: string,
  todayIso: string = toIsoDateString(),
): { isValid: boolean; startError?: string; endError?: string; rangeWarning?: string } {
  const trimmedStart = startDate.trim();
  const trimmedEnd = endDate.trim();

  if (!trimmedStart && !trimmedEnd) {
    return { isValid: true };
  }

  const startRes = trimmedStart ? validateDateString(trimmedStart, { boundaryMode: 'any' }) : null;
  const endRes = trimmedEnd ? validateDateString(trimmedEnd, { boundaryMode: 'any' }) : null;

  const startError =
    startRes && !startRes.isValid ? startRes.errorMessage || 'Invalid Start Date.' : undefined;
  const endError =
    endRes && !endRes.isValid ? endRes.errorMessage || 'Invalid End Date.' : undefined;

  if (startError || endError) {
    return { isValid: false, startError, endError };
  }

  if (startRes?.isValid && endRes?.isValid) {
    const startMs = parseIsoDateUtcMs(startRes.formattedDate);
    const endMs = parseIsoDateUtcMs(endRes.formattedDate);
    if (startMs !== null && endMs !== null) {
      if (endMs < startMs) {
        return {
          isValid: false,
          endError: 'End Date must be on or after Start Date.',
        };
      }
      const diffDays = Math.round((endMs - startMs) / 86_400_000);
      if (diffDays > MAX_MASTERLIST_DIFF_DAYS) {
        return {
          isValid: false,
          endError: `Date range cannot exceed ${MAX_MASTERLIST_INCLUSIVE_DAYS} days (inclusive of Start and End Date).`,
        };
      }
    }
  } else if (startRes?.isValid && !trimmedEnd) {
    const startMs = parseIsoDateUtcMs(startRes.formattedDate);
    const todayMs = parseIsoDateUtcMs(todayIso);
    if (startMs !== null && todayMs !== null) {
      if (startMs > todayMs) {
        return {
          isValid: false,
          startError: 'Start Date cannot be in the future when End Date is blank.',
        };
      }
      const diffFromToday = Math.round((todayMs - startMs) / 86_400_000);
      if (diffFromToday > MAX_MASTERLIST_DIFF_DAYS) {
        return {
          isValid: true,
          rangeWarning: `Start Date is more than ${MAX_MASTERLIST_DIFF_DAYS} days before today. Enter an End Date within ${MAX_MASTERLIST_INCLUSIVE_DAYS} days of Start Date to sync that window.`,
        };
      }
    }
  }

  return { isValid: true };
}

export function resolvePinCheckOutcome(
  rawPin: string,
  res: (PinValidationResult & { errorCode?: string; reason?: string }) | null,
  err: { message?: string } | null,
): PinCheckOutcome {
  const localMod11 = validatePhilHealthPinMod11(rawPin);
  const formatted = res?.formattedPin || localMod11.formattedPin || formatPhilHealthPin(rawPin);

  if (res) {
    const rawReason = (res.failureReason || res.reason || '').trim();
    const rawCode = (res.errorCode || '').trim();
    const combinedSignal = `${rawCode} ${rawReason}`.trim();

    if (res.isValid && res.isPhilHealthVerified) {
      return {
        kind: 'verified',
        formattedPin: formatted,
        memberName: res.memberName ?? null,
        conflictingPatientName: res.conflictingPatientName ?? null,
        conflictingPatientCode: res.conflictingPatientCode ?? null,
      };
    }

    if (res.isServerError) {
      const formatOk = res.isSequenceValid !== false && localMod11.isValid;
      if (!formatOk) {
        return {
          kind: 'invalid',
          formattedPin: formatted || undefined,
          message:
            rawReason ||
            (localMod11.digitsCount !== 12
              ? 'PhilHealth PIN must be exactly 12 digits.'
              : 'This 12-digit PhilHealth number failed validation. Please double-check the digits for typos.'),
        };
      }
      if (SETUP_REQUIRED_PATTERN.test(combinedSignal)) {
        return {
          kind: 'setup_required',
          formattedPin: formatted,
          badgeLabel: 'PhilHealth Setup Required',
          message:
            rawReason ||
            'PhilHealth clinic setup or credentials must be configured before live registry checks can run.',
        };
      }
      if (ENDPOINT_NOT_FOUND_PATTERN.test(combinedSignal)) {
        return {
          kind: 'setup_required',
          formattedPin: formatted,
          badgeLabel: 'Registry Unavailable',
          message:
            rawReason ||
            'The PhilHealth verification endpoint is currently unavailable. Check your clinic PhilHealth settings and try again.',
        };
      }
      return {
        kind: 'server_error',
        formattedPin: formatted,
        message: REGISTRY_UNREACHABLE_MESSAGE,
        detail: rawReason || undefined,
      };
    }

    if (
      res.conflictingPatientName ||
      res.conflictingPatientCode ||
      res.isUniqueInClinic === false
    ) {
      const patientLabel = [
        res.conflictingPatientName,
        res.conflictingPatientCode ? `(${res.conflictingPatientCode})` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return {
        kind: 'conflict',
        formattedPin: formatted,
        memberName: res.memberName ?? null,
        conflictingPatientName: res.conflictingPatientName ?? null,
        conflictingPatientCode: res.conflictingPatientCode ?? null,
        message: patientLabel
          ? `This PhilHealth PIN is already on file for clinic patient ${patientLabel}.`
          : 'This PhilHealth PIN is already on file for an existing patient in this clinic.',
      };
    }

    if (res.isValid && !res.isPhilHealthVerified) {
      return {
        kind: 'server_error',
        formattedPin: formatted,
        message: REGISTRY_UNREACHABLE_MESSAGE,
        detail: rawReason || undefined,
      };
    }

    if (res.isSequenceValid && !res.isValid && !res.isServerError) {
      if (SETUP_REQUIRED_PATTERN.test(combinedSignal)) {
        return {
          kind: 'setup_required',
          formattedPin: formatted,
          badgeLabel: 'PhilHealth Setup Required',
          message:
            rawReason ||
            'PhilHealth clinic setup or credentials must be configured before live registry checks can run.',
        };
      }

      if (ENDPOINT_UNAVAILABLE_PATTERN.test(combinedSignal)) {
        return {
          kind: 'setup_required',
          formattedPin: formatted,
          badgeLabel: 'Registry Unavailable',
          message:
            rawReason ||
            'The PhilHealth verification endpoint is currently unavailable. Check your clinic PhilHealth settings and try again.',
        };
      }

      if (NOT_FOUND_IN_REGISTRY_PATTERN.test(combinedSignal)) {
        return {
          kind: 'not_found',
          formattedPin: formatted,
          message:
            rawReason ||
            'Valid 12-digit PIN format, but no matching member was found in the PhilHealth registry.',
        };
      }
    }

    return {
      kind: 'invalid',
      formattedPin: formatted || undefined,
      message:
        rawReason ||
        'This 12-digit PhilHealth number could not be verified. Please double-check the digits on the member’s card.',
    };
  }

  if (localMod11.isValid) {
    const cleanErrMsg =
      err?.message && !/^Request failed with status code \d+$/i.test(err.message)
        ? err.message
        : undefined;
    return {
      kind: 'server_error',
      formattedPin: localMod11.formattedPin,
      message: REGISTRY_UNREACHABLE_MESSAGE,
      detail: cleanErrMsg,
    };
  }

  return {
    kind: 'invalid',
    formattedPin: localMod11.formattedPin || undefined,
    message:
      localMod11.digitsCount !== 12
        ? 'PhilHealth PIN must be exactly 12 digits.'
        : localMod11.errorMessage === 'PhilHealth PIN cannot be all zeros.'
          ? localMod11.errorMessage
          : 'This 12-digit PhilHealth number failed validation. Please double-check the digits for typos.',
  };
}

function useClinicSafe() {
  try {
    return useClinic();
  } catch {
    return null;
  }
}

function useAuthSafe() {
  try {
    return useAuth();
  } catch {
    return null;
  }
}

export default function PhilHealthYakapToolsSection({
  activeTool,
  onSelectTool,
  canAccess,
  refreshSignal = 0,
  onOpenSettingsTab,
  canViewSettings: canViewSettingsProp,
  canManageSettings: canManageSettingsProp,
  canWriteYakap: canWriteYakapProp,
}: PhilHealthYakapToolsSectionProps) {
  const { isCompact } = useBreakpoint();
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(() => createStyles(scaleSpace), [themeVersion, scaleSpace]);

  const clinic = useClinicSafe();
  const auth = useAuthSafe();
  const clinicSettings = clinic?.settings ?? null;
  const clinicAccreditationNumber = clinic?.accreditationNumber ?? '';

  const { isBusy, runAction } = useIsolatedActionState();

  const effectiveCanWriteYakap = useMemo(() => {
    if (typeof canWriteYakapProp === 'boolean') return canWriteYakapProp;
    if (!auth?.user) return false;
    if (auth.can?.(PERMISSIONS.yakapWrite) || auth.can?.(PERMISSIONS.yakapSubmit)) {
      return true;
    }
    const hasExplicitPermissions = Array.isArray(auth.permissions) && auth.permissions.length > 0;
    if (!hasExplicitPermissions && auth.user.role === 'Admin') {
      return true;
    }
    return false;
  }, [canWriteYakapProp, auth]);

  const effectiveCanManageSettings = useMemo(() => {
    if (typeof canManageSettingsProp === 'boolean') return canManageSettingsProp;
    if (!auth?.user) return false;
    if (auth.can?.(PERMISSIONS.settingsManage)) return true;
    const hasExplicitPermissions = Array.isArray(auth.permissions) && auth.permissions.length > 0;
    if (!hasExplicitPermissions && auth.user.role === 'Admin') {
      return true;
    }
    return false;
  }, [canManageSettingsProp, auth]);

  const effectiveCanViewSettings = useMemo(() => {
    if (typeof canViewSettingsProp === 'boolean') return canViewSettingsProp;
    if (!auth?.user) return false;
    if (auth.can?.(PERMISSIONS.settingsRead) || auth.can?.(PERMISSIONS.settingsManage)) {
      return true;
    }
    const hasExplicitPermissions = Array.isArray(auth.permissions) && auth.permissions.length > 0;
    if (!hasExplicitPermissions && auth.user.role === 'Admin') {
      return true;
    }
    return false;
  }, [canViewSettingsProp, auth]);

  // PhilHealth readiness fallback via operations summary when clinic settings are unavailable
  const [operationsSummary, setOperationsSummary] = useState<ClinicOperationsSummary | null>(null);
  const opsSummaryFetchedRef = useRef(false);

  useEffect(() => {
    if (!canAccess) return;
    if (typeof clinicSettings?.isPhilHealthConfigured === 'boolean') return;
    if (opsSummaryFetchedRef.current) return;
    if (typeof clinicService.getOperationsSummary !== 'function') return;

    opsSummaryFetchedRef.current = true;
    let cancelled = false;
    void clinicService
      .getOperationsSummary()
      .then(([data]) => {
        if (!cancelled && data) {
          setOperationsSummary(data);
        }
      })
      .catch(() => {
        // Non-blocking readiness lookup
      });

    return () => {
      cancelled = true;
    };
  }, [canAccess, clinicSettings?.isPhilHealthConfigured]);

  const isPhilHealthConfigured: boolean | undefined =
    typeof clinicSettings?.isPhilHealthConfigured === 'boolean'
      ? clinicSettings.isPhilHealthConfigured
      : typeof operationsSummary?.isPhilHealthConfigured === 'boolean'
        ? operationsSummary.isPhilHealthConfigured
        : undefined;

  // GAMOT Ledger & Formulary State
  const [searchPin, setSearchPin] = useState('');
  const [ledger, setLedger] = useState<GamotBeneficiaryLedger | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [isSearchingLedger, setIsSearchingLedger] = useState(false);
  const [formulary, setFormulary] = useState<GamotFormularyItem[]>([]);
  const [formularyLoading, setFormularyLoading] = useState(false);
  const [formularyLoadedOnce, setFormularyLoadedOnce] = useState(false);
  const [formularyError, setFormularyError] = useState<string | null>(null);
  const [formularySearch, setFormularySearch] = useState('');
  const [formularyCategory, setFormularyCategory] = useState('all');
  const [visibleFormularyCount, setVisibleFormularyCount] = useState(FORMULARY_PAGE_SIZE);

  // UPSC Verification State
  const [verifyUpscCode, setVerifyUpscCode] = useState('');
  const [upscInputError, setUpscInputError] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<UpscVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isVerifyingUpsc, setIsVerifyingUpsc] = useState(false);

  // Masterlist Sync & YAKAP 2.0 Submissions State
  const [masterlistPin, setMasterlistPin] = useState('');
  const [masterlistStartDate, setMasterlistStartDate] = useState('');
  const [masterlistEndDate, setMasterlistEndDate] = useState('');
  const [masterlistResult, setMasterlistResult] =
    useState<PortalYakapMasterlistSyncResultDto | null>(null);
  const [masterlistError, setMasterlistError] = useState<string | null>(null);
  const [isSyncingMasterlist, setIsSyncingMasterlist] = useState(false);

  const [submissionSummary, setSubmissionSummary] = useState<PortalYakapBranchSummaryDto | null>(
    null,
  );
  const [submissions, setSubmissions] = useState<PortalYakapSubmissionDto[]>([]);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [submissionStatusFilter, setSubmissionStatusFilter] =
    useState<SubmissionStatusFilter>('all');
  const [submissionPage, setSubmissionPage] = useState(1);
  const [hasMoreSubmissions, setHasMoreSubmissions] = useState(false);
  const [expandedSubmissionErrors, setExpandedSubmissionErrors] = useState<Record<string, boolean>>(
    {},
  );

  // Demo testing mode (admin-only when enabled on local/demo environments)
  const [sandboxStatus, setSandboxStatus] = useState<YakapSandboxStatus | null>(null);

  // Real-time PIN Checker State
  const [pinToCheck, setPinToCheck] = useState('');
  const [isValidatingPin, setIsValidatingPin] = useState(false);
  const [pinOutcome, setPinOutcome] = useState<PinCheckOutcome | null>(null);

  // Reset formulary pagination when filters change
  useEffect(() => {
    setVisibleFormularyCount(FORMULARY_PAGE_SIZE);
  }, [formularySearch, formularyCategory]);

  const handleCopyValue = useCallback(async (value: string, label: string) => {
    let ok = false;
    try {
      const { copyTextToClipboard } = await import('../../utils/clipboard');
      ok = await copyTextToClipboard(value);
    } catch {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(value);
          ok = true;
        } catch {
          ok = false;
        }
      }
    }
    if (ok) {
      notify.success(`${label} copied to clipboard.`);
    } else {
      notify.info(`Copy unavailable on this device. ${label}: ${value}`);
    }
  }, []);

  const loadFormulary = useCallback(async () => {
    if (!canAccess) return;
    setFormularyLoading(true);
    const [data, err] = await clinicService.getGamotFormulary();
    if (err) {
      setFormularyError(err.message || 'Unable to load the GAMOT formulary.');
    } else {
      setFormulary(data ?? []);
      setFormularyError(null);
    }
    setFormularyLoadedOnce(true);
    setFormularyLoading(false);
  }, [canAccess]);

  // Lazy-load formulary ONLY when the user opens the GAMOT & UPSC sub-tab
  useEffect(() => {
    if (canAccess && activeTool === 'gamot' && !formularyLoadedOnce) {
      void loadFormulary();
    }
  }, [canAccess, activeTool, formularyLoadedOnce, loadFormulary]);

  const searchPinValidation = useMemo(() => validatePhilHealthPinMod11(searchPin), [searchPin]);

  // Search GAMOT Ledger (strictly gated on valid 12-digit Mod-11 PIN to prevent synthetic ₱20k ledgers)
  const handleSearchLedger = useCallback(async () => {
    const pin = searchPin.trim();
    const validation = validatePhilHealthPinMod11(pin);
    if (!validation.isValid) {
      setLedger(null);
      setLedgerError(
        validation.errorMessage || 'Enter a valid 12-digit PhilHealth PIN before checking balance.',
      );
      return;
    }
    setIsSearchingLedger(true);
    const [res, err] = await clinicService.getGamotLedger(pin);
    if (err || !res) {
      setLedger(null);
      setLedgerError(
        formatPhilHealthServerError(err, clinicSettings, 'No GAMOT ledger was found for this PIN.'),
      );
    } else {
      setLedger(res);
      setLedgerError(null);
    }
    setIsSearchingLedger(false);
  }, [searchPin, clinicSettings]);

  // Verify UPSC Code
  const handleVerifyUpsc = useCallback(async () => {
    const code = verifyUpscCode.trim();
    if (!code) {
      setUpscInputError('Enter a Prescription Security Code (UPSC) before verifying.');
      return;
    }
    setUpscInputError(null);
    setIsVerifyingUpsc(true);
    const [res, err] = await clinicService.validateUpsc({
      uniquePrescriptionSecurityCode: code,
    });
    if (err || !res) {
      setVerifyResult(null);
      setVerifyError(
        formatPhilHealthServerError(
          err,
          clinicSettings,
          'The code could not be verified. Please try again.',
        ),
      );
    } else {
      setVerifyResult(res);
      setVerifyError(null);
    }
    setIsVerifyingUpsc(false);
  }, [verifyUpscCode, clinicSettings]);

  // Real-time PIN validation (checkUniqueness: false so existing clinic patients verify cleanly)
  const handleValidatePin = useCallback(async () => {
    const cleanPin = pinToCheck.trim();
    if (!cleanPin) {
      setPinOutcome(null);
      return;
    }
    setIsValidatingPin(true);
    try {
      const [res, err] = await clinicService.validatePhilHealthPin(cleanPin, undefined, {
        checkUniqueness: false,
      });
      setPinOutcome(resolvePinCheckOutcome(cleanPin, res ?? null, err ?? null));
    } catch (caught: any) {
      setPinOutcome(
        resolvePinCheckOutcome(cleanPin, null, {
          message: caught?.message || 'PhilHealth verification service is unreachable.',
        }),
      );
    } finally {
      setIsValidatingPin(false);
    }
  }, [pinToCheck]);

  const submissionsReqIdRef = useRef(0);
  const submissionStatusFilterRef = useRef<SubmissionStatusFilter>(submissionStatusFilter);
  submissionStatusFilterRef.current = submissionStatusFilter;

  const loadSubmissionsAndSandbox = useCallback(
    async (filterOverride?: SubmissionStatusFilter) => {
      if (!canAccess) return;
      const activeFilter = filterOverride ?? submissionStatusFilterRef.current;
      const reqId = ++submissionsReqIdRef.current;
      setLoadingSubmissions(true);
      try {
        const [[sumRes, sumErr], pageRes, [sbRes]] = await Promise.all([
          clinicService.getYakapSubmissionsSummary(),
          fetchSubmissionsPageForFilter(activeFilter, 1, SUBMISSIONS_PAGE_SIZE),
          effectiveCanManageSettings
            ? clinicService.getYakapSandboxStatus()
            : Promise.resolve([null, null] as const),
        ]);
        if (reqId !== submissionsReqIdRef.current) return;

        if (sumRes && !sumErr) setSubmissionSummary(sumRes);
        if (pageRes.error) {
          setSubmissionsError(
            formatPhilHealthServerError(
              pageRes.error,
              clinicSettings,
              'Unable to load PhilHealth submission records.',
            ),
          );
        } else {
          setSubmissions(pageRes.rows);
          setSubmissionPage(1);
          setHasMoreSubmissions(pageRes.hasMore);
          setSubmissionsError(null);
        }
        if (effectiveCanManageSettings) {
          if (sbRes) setSandboxStatus(sbRes);
        } else {
          setSandboxStatus(null);
        }
      } finally {
        if (reqId === submissionsReqIdRef.current) {
          setLoadingSubmissions(false);
        }
      }
    },
    [canAccess, effectiveCanManageSettings, clinicSettings],
  );

  const handleSelectSubmissionStatusFilter = useCallback(
    async (nextFilter: SubmissionStatusFilter) => {
      setSubmissionStatusFilter(nextFilter);
      submissionStatusFilterRef.current = nextFilter;
      if (!canAccess || activeTool !== 'masterlist') return;
      const reqId = ++submissionsReqIdRef.current;
      setLoadingSubmissions(true);
      try {
        const pageRes = await fetchSubmissionsPageForFilter(nextFilter, 1, SUBMISSIONS_PAGE_SIZE);
        if (reqId !== submissionsReqIdRef.current) return;
        if (pageRes.error) {
          setSubmissionsError(
            formatPhilHealthServerError(
              pageRes.error,
              clinicSettings,
              'Unable to load PhilHealth submission records.',
            ),
          );
        } else {
          setSubmissions(pageRes.rows);
          setSubmissionPage(1);
          setHasMoreSubmissions(pageRes.hasMore);
          setSubmissionsError(null);
        }
      } finally {
        if (reqId === submissionsReqIdRef.current) {
          setLoadingSubmissions(false);
        }
      }
    },
    [canAccess, activeTool, clinicSettings],
  );

  useEffect(() => {
    if (canAccess && activeTool === 'masterlist') {
      void loadSubmissionsAndSandbox();
    }
  }, [canAccess, activeTool, loadSubmissionsAndSandbox]);

  const masterlistDateValidation = useMemo(
    () => validateMasterlistDateRange(masterlistStartDate, masterlistEndDate),
    [masterlistStartDate, masterlistEndDate],
  );

  // Sync Masterlist
  const handleSyncMasterlist = useCallback(async () => {
    if (!effectiveCanWriteYakap) return;
    if (!masterlistDateValidation.isValid) {
      notify.error(
        masterlistDateValidation.endError ||
          masterlistDateValidation.startError ||
          'Please fix the selected sync date range.',
      );
      return;
    }

    setIsSyncingMasterlist(true);
    try {
      const [res, err] = await clinicService.syncYakapMasterlist({
        patientPin: masterlistPin.trim() || undefined,
        effectiveYear: new Date().getFullYear(),
        startDate: masterlistStartDate.trim() || undefined,
        endDate: masterlistEndDate.trim() || undefined,
      });
      if (err || !res) {
        const msg = formatPhilHealthServerError(
          err,
          clinicSettings,
          'Could not sync patient list right now. Please try again.',
        );
        setMasterlistResult(null);
        setMasterlistError(msg);
        notify.error(msg);
        return;
      }
      setMasterlistResult(res);
      setMasterlistError(null);

      if (res.success === false) {
        notify.error(res.message || 'Unable to sync patient list right now.');
        return;
      }

      notify.success(res.message || 'Patient list synced.');
      await loadSubmissionsAndSandbox();
    } finally {
      setIsSyncingMasterlist(false);
    }
  }, [
    effectiveCanWriteYakap,
    masterlistDateValidation,
    masterlistPin,
    masterlistStartDate,
    masterlistEndDate,
    clinicSettings,
    loadSubmissionsAndSandbox,
  ]);

  const handleLoadMoreSubmissions = useCallback(async () => {
    const nextPage = submissionPage + 1;
    const activeFilter = submissionStatusFilterRef.current;
    const reqId = submissionsReqIdRef.current;
    await runAction('submissions:more', async () => {
      const pageRes = await fetchSubmissionsPageForFilter(
        activeFilter,
        nextPage,
        SUBMISSIONS_PAGE_SIZE,
      );
      if (reqId !== submissionsReqIdRef.current) return;
      if (pageRes.error) {
        notify.error(
          formatPhilHealthServerError(
            pageRes.error,
            clinicSettings,
            'Unable to load more submission records.',
          ),
        );
        return;
      }
      setSubmissions((prev) => mergeAndSortSubmissions(prev, pageRes.rows));
      setSubmissionPage(nextPage);
      setHasMoreSubmissions(pageRes.hasMore);
    });
  }, [submissionPage, runAction, clinicSettings]);

  const handlePollSubmission = useCallback(
    async (id: string) => {
      if (!effectiveCanWriteYakap) return;
      await runAction(`poll:${id}`, async () => {
        const [res, err] = await clinicService.pollYakapSubmissionStatus(id);
        if (err || !res) {
          notify.error(formatPhilHealthServerError(err, clinicSettings, 'Could not check status.'));
          return;
        }
        notify.info(`Status updated: ${res.processingStatus}`);
        await loadSubmissionsAndSandbox();
      });
    },
    [effectiveCanWriteYakap, runAction, clinicSettings, loadSubmissionsAndSandbox],
  );

  const handleRetrySubmission = useCallback(
    async (id: string) => {
      if (!effectiveCanWriteYakap) return;
      await runAction(`retry:${id}`, async () => {
        const [res, err] = await clinicService.retryYakapSubmission(id);
        if (err || !res) {
          notify.error(
            formatPhilHealthServerError(err, clinicSettings, 'Could not retry submission.'),
          );
          return;
        }
        notify.success(`Resubmitted (${res.processingStatus}).`);
        await loadSubmissionsAndSandbox();
      });
    },
    [effectiveCanWriteYakap, runAction, clinicSettings, loadSubmissionsAndSandbox],
  );

  const handleSelectSandboxScenario = useCallback(
    async (scenario: string) => {
      if (!effectiveCanManageSettings) return;
      await runAction(`sandbox:${scenario}`, async () => {
        const [res, err] = await clinicService.setYakapSandboxScenario(scenario);
        if (err || !res) {
          notify.error(err?.message || 'Could not switch demo testing mode.');
          return;
        }
        setSandboxStatus(res);
        notify.success(`Demo testing mode set to ${getSandboxScenarioLabel(res.currentScenario)}.`);
      });
    },
    [effectiveCanManageSettings, runAction],
  );

  const handleResetSandbox = useCallback(async () => {
    if (!effectiveCanManageSettings) return;
    await runAction('sandbox:reset', async () => {
      const [res, err] = await clinicService.resetYakapSandbox();
      if (err || !res) {
        notify.error(err?.message || 'Could not reset demo data.');
        return;
      }
      setSandboxStatus(res);
      notify.success('Demo testing state reset.');
    });
  }, [effectiveCanManageSettings, runAction]);

  // Pull-to-refresh only fires when refreshSignal actually increments (not on input keystrokes)
  const lastRefreshSignalRef = useRef(refreshSignal);
  const searchPinRef = useRef(searchPin);
  searchPinRef.current = searchPin;
  const pinToCheckRef = useRef(pinToCheck);
  pinToCheckRef.current = pinToCheck;

  useEffect(() => {
    if (!refreshSignal || refreshSignal === lastRefreshSignalRef.current || !canAccess) return;
    lastRefreshSignalRef.current = refreshSignal;
    if (activeTool === 'gamot') {
      void loadFormulary();
      if (validatePhilHealthPinMod11(searchPinRef.current.trim()).isValid) {
        void handleSearchLedger();
      }
    } else if (activeTool === 'pin-checker' && pinToCheckRef.current.trim()) {
      void handleValidatePin();
    } else if (activeTool === 'masterlist') {
      void loadSubmissionsAndSandbox();
    }
  }, [
    refreshSignal,
    canAccess,
    activeTool,
    loadFormulary,
    handleSearchLedger,
    handleValidatePin,
    loadSubmissionsAndSandbox,
  ]);

  const categories = useMemo(
    () => ['all', ...Array.from(new Set(formulary.map((item) => item.therapeuticCategory))).sort()],
    [formulary],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: formulary.length };
    for (const item of formulary) {
      counts[item.therapeuticCategory] = (counts[item.therapeuticCategory] ?? 0) + 1;
    }
    return counts;
  }, [formulary]);

  const filteredFormulary = useMemo(
    () =>
      formulary.filter((item) => {
        const q = formularySearch.trim().toLowerCase();
        const matchesSearch =
          !q ||
          (item.genericName || '').toLowerCase().includes(q) ||
          (item.drugCode || '').toLowerCase().includes(q) ||
          (item.dosage || '').toLowerCase().includes(q) ||
          (item.form || '').toLowerCase().includes(q) ||
          (item.therapeuticCategory || '').toLowerCase().includes(q);
        const matchesCat =
          formularyCategory === 'all' ||
          (item.therapeuticCategory || '').toLowerCase() === formularyCategory.toLowerCase();
        return matchesSearch && matchesCat;
      }),
    [formulary, formularySearch, formularyCategory],
  );

  const visibleFormulary = useMemo(
    () => filteredFormulary.slice(0, visibleFormularyCount),
    [filteredFormulary, visibleFormularyCount],
  );

  const submissionCounts = useMemo(() => {
    if (submissionSummary) {
      const accepted = submissionSummary.acceptedUploadsCount;
      const pending = submissionSummary.pendingPollingCount;
      const attention = submissionSummary.rejectedOrFailedCount;
      return {
        all: accepted + pending + attention,
        pending,
        accepted,
        attention,
      };
    }
    let pending = 0;
    let accepted = 0;
    let attention = 0;
    for (const sub of submissions) {
      if (isSubmissionTerminal(sub.processingStatus)) accepted += 1;
      else if (isSubmissionAttention(sub.processingStatus)) attention += 1;
      else pending += 1;
    }
    return { all: submissions.length, pending, accepted, attention };
  }, [submissionSummary, submissions]);

  const filteredSubmissions = useMemo(
    () => submissions.filter((sub) => matchesSubmissionFilter(sub, submissionStatusFilter)),
    [submissions, submissionStatusFilter],
  );

  const effectiveAccreditationNo =
    submissionSummary?.accreditationNo ||
    clinicAccreditationNumber ||
    operationsSummary?.accreditationNumber ||
    '';

  if (!canAccess) {
    return (
      <Card>
        <EmptyState
          icon="lock"
          title="PhilHealth Yakap access restricted"
          description="Ask a clinic administrator to enable PhilHealth Yakap access for your account."
        />
      </Card>
    );
  }

  const rowStyle = isCompact ? styles.inputCol : styles.inputRow;
  const pinInputVerificationStatus = isValidatingPin
    ? 'checking'
    : pinOutcome?.kind === 'verified'
      ? 'verified'
      : pinOutcome?.kind === 'server_error' ||
          pinOutcome?.kind === 'setup_required' ||
          pinOutcome?.kind === 'not_found'
        ? 'server_error'
        : pinOutcome?.kind === 'invalid'
          ? 'invalid'
          : 'idle';

  const pinInputVerificationMessage =
    pinOutcome?.kind === 'verified'
      ? pinOutcome.memberName
        ? `Verified in PhilHealth Registry (${pinOutcome.memberName})`
        : 'Verified in PhilHealth Registry'
      : pinOutcome?.kind === 'server_error' ||
          pinOutcome?.kind === 'setup_required' ||
          pinOutcome?.kind === 'not_found'
        ? pinOutcome.message
        : undefined;

  const renderReadinessBanner = () => {
    if (isPhilHealthConfigured !== false) return null;
    return (
      <View style={[styles.bannerBox, styles.resultBoxWarning]} testID="yakap-readiness-banner">
        <View style={styles.bannerMain}>
          <View style={styles.bannerIconWrap}>
            <Icon name="alert" size={theme.sizes.iconMd} color={theme.colors.warning} />
          </View>
          <View style={styles.flexFill}>
            <ThemedText variant="bodyBold" color={theme.colors.warningText}>
              PhilHealth clinic setup incomplete
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.warningText}>
              Clinic PhilHealth credentials are not configured yet. Live registry checks and
              patient list sync may be unavailable until setup is completed.
            </ThemedText>
          </View>
        </View>
        {effectiveCanViewSettings && onOpenSettingsTab ? (
          <Button
            title="Configure in Settings"
            variant="secondary"
            size="sm"
            icon="settings"
            onPress={() => onOpenSettingsTab('philhealth')}
            testID="yakap-configure-settings-btn"
          />
        ) : null}
      </View>
    );
  };

  const renderPinChecker = () => (
    <Card>
      <CardHeader
        title="PhilHealth PIN Check"
        subtitle="Verify a 12-digit PhilHealth Identification Number (PIN) against the PhilHealth registry."
        icon="yakap"
      />

      <PhilHealthPinInput
        label="PhilHealth PIN"
        value={pinToCheck}
        onChangeText={(val) => {
          setPinToCheck(val);
          setPinOutcome(null);
        }}
        requireVerification
        verificationStatus={pinInputVerificationStatus}
        verificationMessage={pinInputVerificationMessage}
        error={pinOutcome?.kind === 'invalid' ? pinOutcome.message : undefined}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (pinToCheck.trim() && !isValidatingPin) {
            void handleValidatePin();
          }
        }}
        testID="yakap-pin-checker-input"
        rightAccessory={
          <Button
            title="Verify PIN"
            variant="primary"
            loading={isValidatingPin}
            disabled={!pinToCheck.trim() || isValidatingPin}
            onPress={() => void handleValidatePin()}
            testID="yakap-verify-pin-btn"
          />
        }
      />

      {pinOutcome ? (
        <View
          testID="yakap-pin-check-result"
          style={[
            styles.resultBox,
            pinOutcome.kind === 'verified'
              ? styles.resultBoxValid
              : pinOutcome.kind === 'server_error' ||
                  pinOutcome.kind === 'setup_required' ||
                  pinOutcome.kind === 'not_found'
                ? styles.resultBoxWarning
                : pinOutcome.kind === 'conflict'
                  ? styles.resultBoxInfo
                  : styles.resultBoxInvalid,
          ]}
        >
          <View style={styles.spreadRow}>
            <View style={styles.resultHeader}>
              <Badge
                variant={
                  pinOutcome.kind === 'verified'
                    ? 'success'
                    : pinOutcome.kind === 'server_error' ||
                        pinOutcome.kind === 'setup_required' ||
                        pinOutcome.kind === 'not_found'
                      ? 'warning'
                      : pinOutcome.kind === 'conflict'
                        ? 'info'
                        : 'emergency'
                }
                icon={
                  pinOutcome.kind === 'verified'
                    ? 'checkCircle'
                    : pinOutcome.kind === 'server_error' ||
                        pinOutcome.kind === 'setup_required' ||
                        pinOutcome.kind === 'not_found'
                      ? 'alert'
                      : pinOutcome.kind === 'conflict'
                        ? 'info'
                        : 'alertCircle'
                }
                label={
                  pinOutcome.kind === 'verified'
                    ? 'Verified in PhilHealth Registry'
                    : pinOutcome.kind === 'server_error'
                      ? 'Valid Format — Registry Unreachable'
                      : pinOutcome.kind === 'setup_required'
                        ? pinOutcome.badgeLabel
                        : pinOutcome.kind === 'not_found'
                          ? 'Not Found in Registry'
                          : pinOutcome.kind === 'conflict'
                            ? 'Existing Clinic Patient'
                            : 'Invalid PIN'
                }
              />
              {pinOutcome.formattedPin ? (
                <ThemedText variant="code" style={styles.monoHighlight}>
                  {pinOutcome.formattedPin}
                </ThemedText>
              ) : null}
            </View>
            {pinOutcome.formattedPin && pinOutcome.kind !== 'invalid' ? (
              <Button
                title="Copy PIN"
                variant="secondary"
                size="xs"
                icon="copy"
                onPress={() => void handleCopyValue(pinOutcome.formattedPin!, 'PhilHealth PIN')}
                testID="yakap-pin-copy-btn"
              />
            ) : null}
          </View>

          {pinOutcome.kind === 'verified' ? (
            <View style={styles.outcomeBody}>
              {pinOutcome.memberName ? (
                <ThemedText variant="bodyBold" color={theme.colors.successText}>
                  Member: {pinOutcome.memberName}
                </ThemedText>
              ) : null}
              <ThemedText variant="small" color={theme.colors.successText}>
                Confirmed active 12-digit PhilHealth number in the PhilHealth registry.
              </ThemedText>
              {pinOutcome.conflictingPatientName || pinOutcome.conflictingPatientCode ? (
                <ThemedText variant="caption" color={theme.colors.infoText}>
                  Existing clinic record:{' '}
                  {[
                    pinOutcome.conflictingPatientName,
                    pinOutcome.conflictingPatientCode
                      ? `(${pinOutcome.conflictingPatientCode})`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </ThemedText>
              ) : null}
            </View>
          ) : pinOutcome.kind === 'server_error' ? (
            <View style={styles.outcomeBody}>
              <ThemedText variant="small" color={theme.colors.warningText}>
                {pinOutcome.message}
              </ThemedText>
              {pinOutcome.detail && pinOutcome.detail !== pinOutcome.message ? (
                <ThemedText variant="caption" color={theme.colors.warningText}>
                  {pinOutcome.detail}
                </ThemedText>
              ) : null}
            </View>
          ) : pinOutcome.kind === 'setup_required' ? (
            <View style={styles.outcomeBody}>
              <ThemedText variant="small" color={theme.colors.warningText}>
                {pinOutcome.message}
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.warningText}>
                12-digit PIN format is valid; live verification requires an active clinic PhilHealth
                connection.
              </ThemedText>
            </View>
          ) : pinOutcome.kind === 'not_found' ? (
            <View style={styles.outcomeBody}>
              <ThemedText variant="small" color={theme.colors.warningText}>
                {pinOutcome.message}
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.warningText}>
                The 12-digit format is valid, but no matching member record was returned by
                PhilHealth. Double-check the card or ask the patient to confirm enrollment.
              </ThemedText>
            </View>
          ) : pinOutcome.kind === 'conflict' ? (
            <View style={styles.outcomeBody}>
              {pinOutcome.memberName ? (
                <ThemedText variant="bodyBold" color={theme.colors.infoText}>
                  Member: {pinOutcome.memberName}
                </ThemedText>
              ) : null}
              <ThemedText variant="small" color={theme.colors.infoText}>
                {pinOutcome.message}
              </ThemedText>
            </View>
          ) : (
            <ThemedText variant="small" color={theme.colors.emergencyText}>
              {pinOutcome.message}
            </ThemedText>
          )}
        </View>
      ) : null}
    </Card>
  );

  const renderGamotStats = () => {
    const showGamotStats = ledger !== null || formulary.length > 0;
    if (!showGamotStats) return null;
    return (
      <View style={styles.statsRow} testID="yakap-gamot-kpi-row">
        {formulary.length > 0 ? (
          <StatCard
            label="Approved formulary"
            value={formulary.length}
            subtext="Drugs"
            icon="clipboard"
            compact={isCompact}
            style={styles.statCard}
          />
        ) : null}
        {ledger ? (
          <StatCard
            label="Annual GAMOT allocation"
            value={formatPeso(ledger.annualAllocation)}
            subtext={`Benefit year ${ledger.benefitYear}`}
            icon="pill"
            compact={isCompact}
            style={styles.statCard}
          />
        ) : null}
        {ledger ? (
          <StatCard
            label="Remaining balance"
            value={formatPeso(ledger.remainingBalance)}
            subtext={ledger.patientName}
            icon="cash"
            compact={isCompact}
            style={styles.statCard}
          />
        ) : null}
      </View>
    );
  };

  const renderLedgerCard = () => {
    const allocation = ledger?.annualAllocation ?? 0;
    const remaining = ledger?.remainingBalance ?? 0;
    const hasZeroAllocation = ledger ? allocation <= 0 && remaining <= 0 : false;
    const utilizedShare =
      ledger && allocation > 0 ? Math.min(1, Math.max(0, ledger.totalAmountUtilized / allocation)) : 0;
    const isLow = ledger
      ? !hasZeroAllocation && (remaining <= 0 || remaining < allocation * LOW_BALANCE_RATIO)
      : false;
    const remainingBadgeVariant = hasZeroAllocation
      ? 'neutral'
      : isLow
        ? 'warning'
        : 'success';

    return (
      <Card>
        <CardHeader
          title="GAMOT Medicine Benefits"
          subtitle="Look up a member’s yearly outpatient medicine balance."
          icon="pill"
        />
        <PhilHealthPinInput
          label="Member PhilHealth PIN"
          value={searchPin}
          onChangeText={(val) => {
            setSearchPin(val);
            setLedgerError(null);
          }}
          helperText="Enter a valid 12-digit PhilHealth PIN to look up annual medicine coverage."
          returnKeyType="done"
          onSubmitEditing={() => {
            if (searchPinValidation.isValid && !isSearchingLedger) {
              void handleSearchLedger();
            }
          }}
          testID="yakap-gamot-pin-input"
          rightAccessory={
            <Button
              title="Check balance"
              variant="primary"
              loading={isSearchingLedger}
              disabled={!searchPinValidation.isValid || isSearchingLedger}
              onPress={() => void handleSearchLedger()}
              testID="yakap-gamot-check-balance-btn"
            />
          }
        />

        {isSearchingLedger ? (
          <SkeletonList rows={3} rowHeight={theme.sizes.controlMd} />
        ) : ledgerError ? (
          <ErrorState
            compact
            title="Unable to load ledger"
            message={ledgerError}
            onRetry={searchPinValidation.isValid ? () => void handleSearchLedger() : undefined}
          />
        ) : ledger ? (
          <View style={styles.ledgerBox}>
            <View style={styles.ledgerHeaderRow}>
              <View style={styles.flexFill}>
                <ThemedText variant="h3">{ledger.patientName}</ThemedText>
                <View style={styles.inlineMetaRow}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    PIN
                  </ThemedText>
                  <ThemedText variant="code" color={theme.colors.textSecondary}>
                    {formatPhilHealthPin(ledger.philHealthIdentificationNumber)}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    · Benefit year {ledger.benefitYear}
                  </ThemedText>
                </View>
              </View>
              <View testID="yakap-gamot-remaining-badge">
                <Badge
                  variant={remainingBadgeVariant}
                  label={
                    hasZeroAllocation
                      ? 'No active allocation'
                      : `${formatPeso(ledger.remainingBalance)} remaining`
                  }
                />
              </View>
            </View>

            <View style={styles.ledgerProgress}>
              <View style={styles.spreadRow}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Used {formatPeso(ledger.totalAmountUtilized)}
                  {allocation > 0 ? ` (${(utilizedShare * 100).toFixed(1)}%)` : ''}
                </ThemedText>
                <ThemedText variant="captionBold">Limit {formatPeso(allocation)}</ThemedText>
              </View>
              <ProgressBar
                progress={utilizedShare * 100}
                color={
                  hasZeroAllocation
                    ? theme.colors.textMuted
                    : isLow
                      ? theme.colors.warning
                      : theme.colors.primary
                }
              />
            </View>

            <View style={styles.fieldGroup}>
              <ThemedText variant="bodyBold">
                Recent dispenses ({ledger.transactions.length})
              </ThemedText>
              {ledger.transactions.length === 0 ? (
                <EmptyState
                  icon="pill"
                  title="No dispenses recorded"
                  description="Nothing has been dispensed against this benefit year yet."
                />
              ) : (
                ledger.transactions.map((d, index) => {
                  const txStatus = getGamotTransactionStatusDisplay(d.status);
                  const isVoided = Boolean(txStatus?.isVoided);
                  const formattedTxDate = d.transactionDate
                    ? formatDateTime(d.transactionDate)
                    : null;
                  const hasCoPay =
                    typeof d.patientCoPay === 'number' && Number.isFinite(d.patientCoPay);

                  return (
                    <View
                      key={d.id}
                      testID={`yakap-gamot-tx-row-${d.id}`}
                      style={[
                        styles.listRow,
                        isVoided && styles.listRowMuted,
                        index === ledger.transactions.length - 1 && styles.listRowLast,
                      ]}
                    >
                      <View style={styles.flexFill}>
                        <View style={styles.inlineMetaRow}>
                          <ThemedText
                            variant="bodyBold"
                            color={isVoided ? theme.colors.textMuted : theme.colors.text}
                          >
                            {d.genericName}
                          </ThemedText>
                          {txStatus ? (
                            <View testID={`yakap-gamot-tx-status-${d.id}`}>
                              <Badge
                                variant={txStatus.variant}
                                label={txStatus.label}
                                size="xs"
                              />
                            </View>
                          ) : null}
                        </View>
                        <View style={styles.inlineMetaRow}>
                          {formattedTxDate && formattedTxDate !== '--' ? (
                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                              {formattedTxDate} ·
                            </ThemedText>
                          ) : null}
                          {d.prescriptionNumber ? (
                            <>
                              <ThemedText variant="caption" color={theme.colors.textMuted}>
                                Rx
                              </ThemedText>
                              <ThemedText variant="code" color={theme.colors.textMuted}>
                                {d.prescriptionNumber}
                              </ThemedText>
                              <ThemedText variant="caption" color={theme.colors.textMuted}>
                                ·
                              </ThemedText>
                            </>
                          ) : null}
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {d.notes || d.dispensingPharmacistName} · Ref
                          </ThemedText>
                          <ThemedText variant="code" color={theme.colors.textMuted}>
                            {d.uniquePrescriptionSecurityCode}
                          </ThemedText>
                        </View>
                      </View>
                      <View style={styles.rowEnd}>
                        <ThemedText
                          variant="bodyBold"
                          color={isVoided ? theme.colors.textMuted : theme.colors.text}
                          style={isVoided ? styles.voidedAmount : undefined}
                        >
                          {formatPeso(d.totalGamotAmount)}
                        </ThemedText>
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          Qty {d.quantityDispensed}
                          {hasCoPay ? ` · Co-pay ${formatPeso(d.patientCoPay)}` : ''}
                        </ThemedText>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          </View>
        ) : null}
      </Card>
    );
  };

  const renderUpscCard = () => (
    <Card>
      <CardHeader
        title="Prescription Security Code (UPSC) Check"
        subtitle="Verify a patient’s prescription security code before dispensing."
        icon="key"
      />
      <Input
        label="UPSC Authorization Code"
        placeholder="Enter UPSC code"
        value={verifyUpscCode}
        onChangeText={(val) => {
          setVerifyUpscCode(val);
          setUpscInputError(null);
          setVerifyResult(null);
          setVerifyError(null);
        }}
        error={upscInputError ?? undefined}
        helperText="Enter the Prescription Security Code printed on the patient’s slip."
        autoCapitalize="characters"
        returnKeyType="done"
        onSubmitEditing={() => {
          if (verifyUpscCode.trim() && !isVerifyingUpsc) {
            void handleVerifyUpsc();
          }
        }}
        testID="yakap-upsc-input"
        rightAccessory={
          <Button
            title="Verify code"
            variant="secondary"
            loading={isVerifyingUpsc}
            disabled={!verifyUpscCode.trim() || isVerifyingUpsc}
            onPress={() => void handleVerifyUpsc()}
            testID="yakap-verify-upsc-btn"
          />
        }
      />

      {verifyError ? (
        <ErrorState
          compact
          title="Unable to verify code"
          message={verifyError}
          onRetry={() => void handleVerifyUpsc()}
        />
      ) : verifyResult ? (
        <View
          testID="yakap-upsc-result"
          style={[
            styles.resultBox,
            verifyResult.isValid ? styles.resultBoxValid : styles.resultBoxInvalid,
          ]}
        >
          <View style={styles.spreadRow}>
            <View style={styles.resultHeader}>
              <Badge
                variant={verifyResult.isValid ? 'success' : 'emergency'}
                icon={verifyResult.isValid ? 'checkCircle' : 'alertCircle'}
                label={verifyResult.isValid ? 'Security Check Passed' : 'Code Invalid or Already Used'}
              />
              <ThemedText variant="code" style={styles.monoHighlight}>
                {verifyResult.uniquePrescriptionSecurityCode}
              </ThemedText>
            </View>
            {verifyResult.isValid ? (
              <Button
                title="Copy"
                variant="secondary"
                size="xs"
                icon="copy"
                onPress={() =>
                  void handleCopyValue(verifyResult.uniquePrescriptionSecurityCode, 'UPSC code')
                }
              />
            ) : null}
          </View>
          {verifyResult.failureReason ? (
            <ThemedText variant="small" color={theme.colors.emergencyText}>
              {verifyResult.failureReason}
            </ThemedText>
          ) : verifyResult.isValid ? (
            <ThemedText variant="small" color={theme.colors.successText}>
              Security code format and status passed standalone verification. Confirm the printed
              prescription details and issue date before dispensing.
            </ThemedText>
          ) : (
            <ThemedText variant="small" color={theme.colors.emergencyText}>
              This prescription security code is invalid or has already been used.
            </ThemedText>
          )}
        </View>
      ) : null}
    </Card>
  );

  const renderFormularyCard = () => {
    const remainingFormulary = Math.max(0, filteredFormulary.length - visibleFormulary.length);
    return (
      <Card>
        <CardHeader
          title="Approved formulary"
          icon="clipboard"
          rightAction={
            formularyLoading || formularyError ? undefined : (
              <Badge
                variant="neutral"
                label={`${filteredFormulary.length} ${filteredFormulary.length === 1 ? 'item' : 'items'}`}
              />
            )
          }
        />
        {formularyLoading ? (
          <SkeletonList rows={4} rowHeight={theme.sizes.controlLg} />
        ) : formularyError ? (
          <ErrorState
            compact
            title="Unable to load formulary"
            message={formularyError}
            onRetry={() => void loadFormulary()}
          />
        ) : formulary.length === 0 ? (
          <EmptyState
            icon="pill"
            title="No formulary items"
            description="The GAMOT formulary has not been published for this facility."
          />
        ) : (
          <>
            <SearchBar
              placeholder="Search generic name, dosage, form, drug code, or category"
              value={formularySearch}
              onChangeText={setFormularySearch}
              onSubmitEditing={() => {}}
              accessibilityLabel="Search approved GAMOT formulary"
              testID="yakap-formulary-search"
            />

            <View style={styles.chipRow}>
              {categories.map((cat) => (
                <FilterChip
                  key={cat}
                  label={cat === 'all' ? 'All' : cat}
                  count={categoryCounts[cat]}
                  active={formularyCategory === cat}
                  onPress={() => setFormularyCategory(cat)}
                />
              ))}
            </View>

            {filteredFormulary.length === 0 ? (
              <EmptyState
                icon="search"
                title="No matching drugs"
                description="Try a different search or category."
                actionTitle="Reset filters"
                onAction={() => {
                  setFormularySearch('');
                  setFormularyCategory('all');
                }}
                actionTestID="yakap-formulary-reset-filters-btn"
              />
            ) : (
              <View>
                {visibleFormulary.map((med, index) => (
                  <View
                    key={med.drugCode}
                    style={[
                      styles.listRow,
                      index === visibleFormulary.length - 1 && styles.listRowLast,
                    ]}
                  >
                    <View style={styles.flexFill}>
                      <ThemedText variant="bodyBold">
                        {med.genericName} {med.dosage}
                      </ThemedText>
                      <View style={styles.inlineMetaRow}>
                        <ThemedText variant="code" color={theme.colors.textMuted}>
                          {med.drugCode}
                        </ThemedText>
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          · {med.form} · {med.therapeuticCategory}
                        </ThemedText>
                      </View>
                    </View>
                    <View style={styles.rowEnd}>
                      <ThemedText variant="bodyBold" color={theme.colors.primary}>
                        {formatPeso(med.referenceUnitPrice)} / unit
                      </ThemedText>
                      {med.requiresSpecialistRecommendation ? (
                        <Badge variant="warning" label="Specialist required" />
                      ) : null}
                    </View>
                  </View>
                ))}

                {remainingFormulary > 0 ? (
                  <View style={styles.showMoreRow}>
                    <Button
                      title={`Show more (${remainingFormulary} remaining)`}
                      variant="secondary"
                      size="sm"
                      onPress={() =>
                        setVisibleFormularyCount((count) => count + FORMULARY_PAGE_SIZE)
                      }
                      testID="yakap-formulary-show-more-btn"
                    />
                  </View>
                ) : null}
              </View>
            )}
          </>
        )}
      </Card>
    );
  };

  const renderMasterlist = () => (
    <View style={styles.tabBody}>
      <Card>
        <CardHeader
          title="Assigned Patient List"
          subtitle={`Download and refresh patients assigned to ${effectiveAccreditationNo || 'this clinic'} under PhilHealth YAKAP.`}
          icon="patients"
        />

        {submissionSummary ? (
          <View style={styles.metaStrip} testID="yakap-masterlist-meta">
            {effectiveAccreditationNo ? (
              <View style={styles.metaItem}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Accreditation No.
                </ThemedText>
                <ThemedText variant="code" color={theme.colors.text}>
                  {effectiveAccreditationNo}
                </ThemedText>
              </View>
            ) : null}
            <View style={styles.metaItem}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Synced Patient Records
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.text}>
                {submissionSummary.masterlistTotalCount}
              </ThemedText>
            </View>
            <View style={styles.metaItem}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Last Synced
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.text}>
                {submissionSummary.lastMasterlistSyncAtUtc
                  ? formatDateTime(submissionSummary.lastMasterlistSyncAtUtc)
                  : 'Not synced yet'}
              </ThemedText>
            </View>
          </View>
        ) : null}

        {!effectiveCanWriteYakap ? (
          <View style={[styles.resultBox, styles.resultBoxInfo]} testID="yakap-readonly-notice">
            <View style={styles.resultHeader}>
              <Icon name="lock" size={theme.sizes.iconSm} color={theme.colors.info} />
              <ThemedText variant="small" color={theme.colors.infoText} style={styles.flexFill}>
                Read-only view: Ask a clinic administrator for PhilHealth write permissions to sync
                the patient list or update submission records.
              </ThemedText>
            </View>
          </View>
        ) : null}

        <View style={rowStyle}>
          <View style={styles.flexFill}>
            <PhilHealthPinInput
              label="Patient PhilHealth PIN (Optional)"
              value={masterlistPin}
              onChangeText={setMasterlistPin}
              helperText="Leave blank to sync all assigned patients."
              disabled={!effectiveCanWriteYakap}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (effectiveCanWriteYakap && !isSyncingMasterlist && masterlistDateValidation.isValid) {
                  void handleSyncMasterlist();
                }
              }}
              testID="yakap-masterlist-pin-input"
            />
          </View>
          <View style={styles.flexFill}>
            <ValidatedDateInput
              label="Start Date (Optional)"
              value={masterlistStartDate}
              onChangeText={setMasterlistStartDate}
              boundaryMode="any"
              error={masterlistDateValidation.startError}
              disabled={!effectiveCanWriteYakap}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (effectiveCanWriteYakap && !isSyncingMasterlist && masterlistDateValidation.isValid) {
                  void handleSyncMasterlist();
                }
              }}
              testID="yakap-masterlist-start-date"
            />
          </View>
          <View style={styles.flexFill}>
            <ValidatedDateInput
              label="End Date (Optional)"
              value={masterlistEndDate}
              onChangeText={setMasterlistEndDate}
              boundaryMode="any"
              minDate={masterlistStartDate.length === 10 ? masterlistStartDate : undefined}
              error={masterlistDateValidation.endError}
              disabled={!effectiveCanWriteYakap}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (effectiveCanWriteYakap && !isSyncingMasterlist && masterlistDateValidation.isValid) {
                  void handleSyncMasterlist();
                }
              }}
              testID="yakap-masterlist-end-date"
            />
          </View>
        </View>

        <ThemedText variant="caption" color={theme.colors.textMuted}>
          Optional date filter: up to {MAX_MASTERLIST_INCLUSIVE_DAYS} inclusive calendar days (End
          Date at most {MAX_MASTERLIST_DIFF_DAYS} days after Start Date).
        </ThemedText>

        {masterlistDateValidation.rangeWarning ? (
          <View
            style={[styles.resultBox, styles.resultBoxWarning]}
            testID="yakap-masterlist-date-warning"
          >
            <View style={styles.resultHeader}>
              <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warning} />
              <ThemedText variant="small" color={theme.colors.warningText} style={styles.flexFill}>
                {masterlistDateValidation.rangeWarning}
              </ThemedText>
            </View>
          </View>
        ) : null}

        <Button
          title={isSyncingMasterlist ? 'Syncing...' : 'Sync Patient List'}
          icon="refresh"
          variant="primary"
          loading={isSyncingMasterlist}
          disabled={
            !effectiveCanWriteYakap || isSyncingMasterlist || !masterlistDateValidation.isValid
          }
          onPress={() => void handleSyncMasterlist()}
          testID="yakap-sync-masterlist-btn"
        />

        {masterlistError ? (
          <ErrorState
            compact
            title="Unable to sync patient list"
            message={masterlistError}
            onRetry={effectiveCanWriteYakap ? () => void handleSyncMasterlist() : undefined}
          />
        ) : masterlistResult ? (
          masterlistResult.success === false ? (
            <View
              style={[styles.resultBox, styles.resultBoxInvalid]}
              testID="yakap-masterlist-sync-result"
            >
              <View style={styles.resultHeader}>
                <Badge variant="emergency" icon="alertCircle" label="Sync Failed" />
                <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
                  Sync Incomplete
                </ThemedText>
              </View>
              <ThemedText variant="small" color={theme.colors.emergencyText}>
                {masterlistResult.message ||
                  'Unable to sync patient list right now. Check your PhilHealth settings and try again.'}
              </ThemedText>
            </View>
          ) : (
            <View
              style={[styles.resultBox, styles.resultBoxValid]}
              testID="yakap-masterlist-sync-result"
            >
              <View style={styles.resultHeader}>
                <Badge variant="success" icon="checkCircle" label="Synced" />
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  {masterlistResult.totalActiveCount} Active Assigned Patients
                </ThemedText>
              </View>
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                {masterlistResult.recordsAdded} added · {masterlistResult.recordsUpdated} updated
                {masterlistResult.syncedAtUtc
                  ? ` · ${formatDateTime(masterlistResult.syncedAtUtc)}`
                  : ''}
                {masterlistResult.message ? ` · ${masterlistResult.message}` : ''}
              </ThemedText>
            </View>
          )
        ) : null}
      </Card>

      <Card>
        <CardHeader
          title="Checkup Records & Clinic Submissions"
          subtitle="Track PhilHealth checkup and clinic assignment status without leaving the app."
          icon="clipboard"
          rightAction={
            <Button
              title="Refresh"
              variant="secondary"
              size="xs"
              icon="refresh"
              onPress={() => void loadSubmissionsAndSandbox()}
              disabled={loadingSubmissions}
              loading={loadingSubmissions}
              testID="yakap-submissions-refresh-btn"
            />
          }
        />

        {submissionSummary ? (
          <View style={styles.statsRow} testID="yakap-submissions-kpi-row">
            <StatCard
              label="Assigned Patients"
              value={submissionSummary.empaneledCount}
              icon="patients"
              compact={isCompact}
              style={styles.statCard}
            />
            <StatCard
              label="Accepted Records"
              value={submissionSummary.acceptedUploadsCount}
              icon="checkCircle"
              compact={isCompact}
              style={styles.statCard}
            />
            <StatCard
              label="Pending Confirmation"
              value={submissionSummary.pendingPollingCount}
              icon="clock"
              compact={isCompact}
              style={styles.statCard}
            />
            <StatCard
              label="Needs Attention"
              value={submissionSummary.rejectedOrFailedCount}
              icon="alert"
              compact={isCompact}
              style={styles.statCard}
            />
          </View>
        ) : null}

        {submissions.length > 0 ||
        submissionStatusFilter !== 'all' ||
        submissionCounts.all > 0 ? (
          <View style={styles.chipRow} testID="yakap-submissions-filter-row">
            <Chip
              label="All"
              count={submissionCounts.all}
              active={submissionStatusFilter === 'all'}
              onPress={() => void handleSelectSubmissionStatusFilter('all')}
              testID="yakap-filter-all"
            />
            <Chip
              label="Pending"
              count={submissionCounts.pending}
              tone="warning"
              active={submissionStatusFilter === 'pending'}
              onPress={() => void handleSelectSubmissionStatusFilter('pending')}
              testID="yakap-filter-pending"
            />
            <Chip
              label="Accepted"
              count={submissionCounts.accepted}
              tone="success"
              active={submissionStatusFilter === 'accepted'}
              onPress={() => void handleSelectSubmissionStatusFilter('accepted')}
              testID="yakap-filter-accepted"
            />
            <Chip
              label="Needs Attention"
              count={submissionCounts.attention}
              tone="danger"
              active={submissionStatusFilter === 'attention'}
              onPress={() => void handleSelectSubmissionStatusFilter('attention')}
              testID="yakap-filter-attention"
            />
          </View>
        ) : null}

        {loadingSubmissions && submissions.length === 0 ? (
          <SkeletonList rows={3} />
        ) : submissionsError ? (
          <ErrorState
            compact
            title="Unable to load submissions"
            message={submissionsError}
            onRetry={() => void loadSubmissionsAndSandbox()}
          />
        ) : submissionStatusFilter === 'all' && submissions.length === 0 ? (
          <EmptyState
            icon="clipboard"
            title="No checkup submissions yet"
            description="Completed PhilHealth annual checkups and walk-in clinic assignments appear here."
          />
        ) : filteredSubmissions.length === 0 ? (
          <EmptyState
            icon="filter"
            title="No submissions match this filter"
            description="Switch filters to see other PhilHealth submission records."
            actionTitle="Show all"
            onAction={() => void handleSelectSubmissionStatusFilter('all')}
          />
        ) : (
          <View>
            {filteredSubmissions.map((sub, index) => {
              const isPollingRow = isBusy(`poll:${sub.id}`);
              const isRetryingRow = isBusy(`retry:${sub.id}`);
              const isBad = isSubmissionAttention(sub.processingStatus);
              const isDone = isSubmissionTerminal(sub.processingStatus);
              const canPollRow = Boolean(sub.uploadTransactionNo) && !isDone;
              const canRetryRow = isBad || sub.processingStatus === 'Queued';
              const fieldErrors = Array.isArray(sub.errors) ? sub.errors : [];
              const hasFieldErrors = fieldErrors.length > 0;
              const errorsExpanded = Boolean(expandedSubmissionErrors[sub.id]);

              return (
                <View
                  key={sub.id}
                  style={[
                    styles.listRow,
                    index === filteredSubmissions.length - 1 && styles.listRowLast,
                  ]}
                >
                  <View style={styles.flexFill}>
                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                      {sub.patientCode} · {formatSubmissionType(sub.submissionType)}
                    </ThemedText>
                    <View style={styles.inlineMetaRow}>
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        Ref:
                      </ThemedText>
                      <ThemedText variant="code" color={theme.colors.textMuted}>
                        {sub.uploadTransactionNo || sub.localTransactionNo}
                      </ThemedText>
                      {sub.yesReferenceNo ? (
                        <>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            · Assignment No:
                          </ThemedText>
                          <ThemedText variant="code" color={theme.colors.textMuted}>
                            {sub.yesReferenceNo}
                          </ThemedText>
                        </>
                      ) : null}
                    </View>
                    {sub.lastErrorMessage ? (
                      <ThemedText variant="caption" color={theme.colors.emergencyText}>
                        {sub.lastErrorMessage}
                      </ThemedText>
                    ) : null}
                    {hasFieldErrors ? (
                      <View style={styles.errorToggleWrap}>
                        <Button
                          title={
                            errorsExpanded
                              ? 'Hide error details'
                              : `Error details (${fieldErrors.length})`
                          }
                          variant="ghost"
                          size="xs"
                          icon={errorsExpanded ? 'chevronUp' : 'chevronDown'}
                          onPress={() =>
                            setExpandedSubmissionErrors((prev) => ({
                              ...prev,
                              [sub.id]: !prev[sub.id],
                            }))
                          }
                          testID={`yakap-submission-errors-toggle-${sub.id}`}
                        />
                        {errorsExpanded ? (
                          <View
                            style={styles.errorDetailsPanel}
                            testID={`yakap-submission-errors-${sub.id}`}
                          >
                            {fieldErrors.map((fe, errIdx) => (
                              <View
                                key={`${sub.id}-err-${errIdx}`}
                                style={styles.errorDetailRow}
                              >
                                <ThemedText variant="code" color={theme.colors.emergencyText}>
                                  {fe.fieldPath || 'Field'}
                                  {fe.errorCode ? ` [${fe.errorCode}]` : ''}
                                </ThemedText>
                                <ThemedText variant="caption" color={theme.colors.emergencyText}>
                                  {fe.issue}
                                </ThemedText>
                              </View>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.rowEnd}>
                    <Badge
                      variant={isDone ? 'success' : isBad ? 'emergency' : 'warning'}
                      label={sub.processingStatus}
                    />
                    {canPollRow || canRetryRow ? (
                      <View style={styles.chipRow}>
                        {canPollRow ? (
                          <Button
                            title="Check Status"
                            variant="secondary"
                            size="xs"
                            loading={isPollingRow}
                            disabled={!effectiveCanWriteYakap || isPollingRow}
                            onPress={() => void handlePollSubmission(sub.id)}
                            testID={`yakap-poll-submission-${sub.id}`}
                          />
                        ) : null}
                        {canRetryRow ? (
                          <Button
                            title="Retry"
                            variant="secondary"
                            size="xs"
                            loading={isRetryingRow}
                            disabled={!effectiveCanWriteYakap || isRetryingRow}
                            onPress={() => void handleRetrySubmission(sub.id)}
                            testID={`yakap-retry-submission-${sub.id}`}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })}

            {hasMoreSubmissions ? (
              <View style={styles.showMoreRow}>
                <Button
                  title="Show more"
                  variant="secondary"
                  size="sm"
                  loading={isBusy('submissions:more')}
                  disabled={isBusy('submissions:more')}
                  onPress={() => void handleLoadMoreSubmissions()}
                  testID="yakap-submissions-show-more-btn"
                />
              </View>
            ) : null}
          </View>
        )}
      </Card>

      {effectiveCanManageSettings && sandboxStatus ? (
        <Card testID="yakap-sandbox-card">
          <CardHeader
            title="PhilHealth Demo Testing Mode"
            subtitle={`Active mode: ${getSandboxScenarioLabel(sandboxStatus.currentScenario)}`}
            icon="settings"
            rightAction={
              <Button
                title="Reset Demo Data"
                variant="secondary"
                size="xs"
                loading={isBusy('sandbox:reset')}
                disabled={isBusy('sandbox:reset')}
                onPress={() => void handleResetSandbox()}
                testID="yakap-sandbox-reset-btn"
              />
            }
          />
          <View style={styles.chipRow}>
            {SANDBOX_SCENARIOS.map((sc) => (
              <FilterChip
                key={sc.value}
                label={sc.label}
                active={sandboxStatus.currentScenario === sc.value}
                disabled={isBusy(`sandbox:${sc.value}`)}
                onPress={() => void handleSelectSandboxScenario(sc.value)}
                testID={`yakap-sandbox-scenario-${sc.value}`}
              />
            ))}
          </View>
        </Card>
      ) : null}
    </View>
  );

  return (
    <View style={styles.sectionContainer}>
      {renderReadinessBanner()}

      <SegmentedControl
        options={SUB_TOOL_OPTIONS}
        value={activeTool}
        onChange={onSelectTool}
        accessibilityLabel="PhilHealth Yakap tools"
        testID="yakap-subtool-segmented"
      />

      {activeTool === 'pin-checker' ? renderPinChecker() : null}

      {activeTool === 'gamot' ? (
        <View style={styles.tabBody}>
          {renderGamotStats()}
          {renderLedgerCard()}
          {renderUpscCard()}
          {renderFormularyCard()}
        </View>
      ) : null}

      {activeTool === 'masterlist' ? renderMasterlist() : null}
    </View>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  return StyleSheet.create({
    sectionContainer: {
      gap: scaleSpace(theme.spacing.lg),
    },
    flexFill: {
      flex: 1,
      minWidth: 0,
    },
    statsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.md),
    },
    statCard: {
      flex: 1,
      minWidth: 140,
    },
    tabBody: {
      gap: scaleSpace(theme.spacing.lg),
    },
    inputRow: {
      flexDirection: 'row',
      gap: scaleSpace(theme.spacing.sm),
      alignItems: 'flex-start',
    },
    inputCol: {
      flexDirection: 'column',
      gap: scaleSpace(theme.spacing.sm),
    },
    spreadRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    bannerBox: {
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      gap: scaleSpace(theme.spacing.md),
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
    },
    bannerMain: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.sm),
      flex: 1,
      minWidth: 200,
    },
    bannerIconWrap: {
      paddingTop: scaleSpace(theme.spacing.xs) / 2,
    },
    resultBox: {
      padding: scaleSpace(theme.spacing.md),
      gap: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
    },
    resultBoxValid: {
      backgroundColor: theme.colors.successBg,
      borderColor: theme.colors.successBorder,
    },
    resultBoxWarning: {
      backgroundColor: theme.colors.warningBg,
      borderColor: theme.colors.warningBorder,
    },
    resultBoxInfo: {
      backgroundColor: theme.colors.infoBg,
      borderColor: theme.colors.infoBorder,
    },
    resultBoxInvalid: {
      backgroundColor: theme.colors.emergencySubtle,
      borderColor: theme.colors.emergencyBorder,
    },
    resultHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    outcomeBody: {
      gap: scaleSpace(theme.spacing.xs),
    },
    monoHighlight: {
      fontSize: theme.fontSizes.md,
      fontWeight: '600',
      color: theme.colors.text,
    },
    inlineMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.xs),
    },
    metaStrip: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.lg),
      padding: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.borderLight,
      backgroundColor: theme.colors.surfaceMuted,
    },
    metaItem: {
      gap: scaleSpace(theme.spacing.xs) / 2,
    },
    ledgerBox: {
      gap: scaleSpace(theme.spacing.lg),
    },
    ledgerHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.md),
    },
    ledgerProgress: {
      gap: scaleSpace(theme.spacing.xs),
    },
    fieldGroup: {
      gap: scaleSpace(theme.spacing.sm),
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    listRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.md),
      paddingVertical: scaleSpace(theme.spacing.md),
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
    },
    listRowMuted: {
      opacity: 0.72,
    },
    listRowLast: {
      borderBottomWidth: 0,
      paddingBottom: 0,
    },
    voidedAmount: {
      textDecorationLine: 'line-through',
    },
    rowEnd: {
      alignItems: 'flex-end',
      gap: scaleSpace(theme.spacing.xs),
    },
    errorToggleWrap: {
      alignItems: 'flex-start',
      marginTop: scaleSpace(theme.spacing.xs),
      gap: scaleSpace(theme.spacing.xs),
    },
    errorDetailsPanel: {
      alignSelf: 'stretch',
      padding: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.sm,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.emergencyBorder,
      backgroundColor: theme.colors.emergencySubtle,
      gap: scaleSpace(theme.spacing.xs),
    },
    errorDetailRow: {
      gap: scaleSpace(theme.spacing.xs) / 2,
    },
    showMoreRow: {
      alignItems: 'center',
      paddingTop: scaleSpace(theme.spacing.md),
    },
  });
}
