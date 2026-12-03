import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Icon,
  Input,
  Modal,
  SearchBar,
  SegmentedControl,
  SkeletonList,
  Tabs,
  ThemedText,
  type TabOption,
} from '@ui';
import { ResponsiveLayout } from '@layout';
import { subscribeActiveTheme, theme } from '@constants/theme';
import { PERMISSIONS } from '@constants/permissions';
import { notify } from '@utils/feedback';
import { formatDateTime } from '@utils/formatDateTime';
import { useBreakpoint } from '@utils/useBreakpoint';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useAuth, usePermission } from '../../context/AuthContext';
import { useUiDensity } from '../../context/UiDensityContext';
import { openDocument } from '../../services/documentOpener';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import {
  clinicService,
  type ClinicLabOrderRecord,
  type LabResultObservation,
  type LabResultReviewItem,
  type LabResultReviewScope,
  type LabResultReviewSummary,
  type LabResultVerificationState,
} from '../../services/clinicService';
import {
  belongsInReviewFilter,
  buildReviewQueryOptions,
  canReviewResult,
  extractPanicCriticalSummary,
  formatFileSize,
  formatObservationReferenceRange,
  formatPathologistAttribution,
  formatReviewerAttribution,
  getObservationFlagBadge,
  getPanicAlertState,
  hasResultAttachment,
  isImageContentType,
  mergeReviewItemWithPanicOrder,
  panicOrderToReviewItem,
  resultOriginName,
  REVIEW_QUICK_FILTER_OPTIONS,
  REVIEW_REMARKS_MAX_LENGTH,
  REVIEW_SCOPE_OPTIONS,
  validateReviewDecision,
  type ReviewQuickFilter,
} from '../../services/labResultReview';
import { ResultProvenanceBadges, toneToVariant } from '../../components/interop/InteropBadges';

const SCOPE_OPTIONS = [...REVIEW_SCOPE_OPTIONS];
const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 250;
const NARROW_CARD_BREAKPOINT = 640;

export interface ResultReviewRouteParams {
  state?: string;
  scope?: string;
  orderId?: string;
  patientId?: string;
}

export default function ResultReviewScreen({
  route: routeProp,
}: { route?: { params?: ResultReviewRouteParams } } = {}) {
  const navigation = useNavigation<any>();
  let hookRoute: any = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    hookRoute = useRoute<any>();
  } catch {
    // ignore outside NavigationContainer (e.g. unit tests)
  }
  const routeParams: ResultReviewRouteParams | undefined = routeProp?.params ?? hookRoute?.params;

  const { user } = useAuth();
  const userId = user?.id;
  const canRead = usePermission(PERMISSIONS.labOrdersRead);
  const canReview = usePermission(PERMISSIONS.labResultsReview);
  const canWriteLabOrders = usePermission(PERMISSIONS.labOrdersWrite);
  const canAcknowledgePanic = canReview || canWriteLabOrders || user?.role === 'Admin';

  const { width, isDesktop } = useBreakpoint();
  const isNarrow = width < NARROW_CARD_BREAKPOINT;

  // Live theme & UI density reactivity across Light/Dark/Brand/Density changes
  const [themeVersion, setThemeVersion] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeVersion((v) => v + 1)), []);
  const { multiplier } = useUiDensity();
  const scaleSpace = useCallback(
    (value: number) => Math.max(2, Math.round(value * multiplier)),
    [multiplier],
  );
  const styles = useMemo(() => createStyles(scaleSpace), [themeVersion, scaleSpace]);

  const [stateFilter, setStateFilter] = usePersistedTab<LabResultVerificationState>({
    storageKey: 'clinicez_result_review_state',
    allowedValues: ['Unverified', 'Verified', 'Rejected'],
    defaultValue: 'Unverified',
    routeParam: routeParams?.state,
    queryParam: 'state',
    queryParamAliases: ['filter'],
    navigation,
    pathnameMatcher: (p) => (p || '').includes('result-review'),
  });
  const [scope, setScope] = usePersistedTab<LabResultReviewScope>({
    storageKey: 'clinicez_result_review_scope',
    allowedValues: ['mine', 'all'],
    defaultValue: 'mine',
    routeParam: routeParams?.scope,
    queryParam: 'scope',
    omitDefaultFromUrl: true,
    navigation,
    pathnameMatcher: (p) => (p || '').includes('result-review'),
  });

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<ReviewQuickFilter>('all');

  const [items, setItems] = useState<LabResultReviewItem[]>([]);
  const itemsRef = useRef<LabResultReviewItem[]>(items);
  itemsRef.current = items;

  const [summary, setSummary] = useState<LabResultReviewSummary | null>(null);
  const [panicAlerts, setPanicAlerts] = useState<ClinicLabOrderRecord[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selected, setSelected] = useState<LabResultReviewItem | null>(null);
  const [remarks, setRemarks] = useState('');
  const [remarksError, setRemarksError] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [confirmingVerify, setConfirmingVerify] = useState(false);
  const [confirmDiscardVisible, setConfirmDiscardVisible] = useState(false);

  const [panicReadbackNotes, setPanicReadbackNotes] = useState('');
  const [panicAckError, setPanicAckError] = useState<string | null>(null);
  const [focusReadback, setFocusReadback] = useState(false);

  const [inlinePreviewUrl, setInlinePreviewUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const previewObjectUrlRef = useRef<string | null>(null);

  const { isBusy, runAction } = useIsolatedActionState();

  // Ignore responses from superseded requests when filters or user change quickly.
  const requestId = useRef(0);
  const handledOrderIdRef = useRef<string | null>(null);
  const prevUserIdRef = useRef<string | undefined>(userId);

  const revokeInlinePreview = useCallback(() => {
    if (
      previewObjectUrlRef.current &&
      typeof URL !== 'undefined' &&
      typeof URL.revokeObjectURL === 'function'
    ) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
    }
    previewObjectUrlRef.current = null;
    setInlinePreviewUrl(null);
    setLoadingPreview(false);
  }, []);

  // Clean up object URL on unmount.
  useEffect(() => {
    return () => {
      if (
        previewObjectUrlRef.current &&
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
      ) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
    };
  }, []);

  // Debounce search text by 250ms before querying the server.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return undefined;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  // Shared workstation safety: clear selected item, draft remarks, and stale preview on user switch.
  useEffect(() => {
    if (prevUserIdRef.current === userId) return;
    prevUserIdRef.current = userId;
    revokeInlinePreview();
    setSelected(null);
    setRemarks('');
    setRemarksError(null);
    setReviewError(null);
    setConfirmingVerify(false);
    setConfirmDiscardVisible(false);
    setPanicReadbackNotes('');
    setPanicAckError(null);
    setFocusReadback(false);
    setSearchInput('');
    setDebouncedSearch('');
    setQuickFilter('all');
    setItems([]);
    setSummary(null);
    setPanicAlerts([]);
    setPage(1);
    setHasMore(false);
    setLoadError(null);
    handledOrderIdRef.current = null;
  }, [userId, revokeInlinePreview]);

  const refreshSummaryAndPanic = useCallback(async (targetScope: LabResultReviewScope) => {
    const [summaryRes, panicRes] = await Promise.all([
      typeof clinicService.getLabResultReviewSummary === 'function'
        ? clinicService.getLabResultReviewSummary(targetScope).catch(() => [null, null] as const)
        : Promise.resolve([null, null] as const),
      typeof clinicService.getActivePanicAlerts === 'function'
        ? clinicService.getActivePanicAlerts().catch(() => [null, null] as const)
        : Promise.resolve([null, null] as const),
    ]);
    const [summaryData] = summaryRes;
    const [panicData] = panicRes;
    if (summaryData) {
      setSummary(summaryData);
    }
    if (Array.isArray(panicData)) {
      setPanicAlerts(
        panicData.filter(
          (order) => order.hasCriticalPanicAlert && !order.isPanicAcknowledged && !order.panicAcknowledgedAt,
        ),
      );
    }
  }, []);

  const load = useCallback(
    async (opts?: { isRefresh?: boolean }) => {
      const isRefresh = Boolean(opts?.isRefresh);
      const current = ++requestId.current;

      if (!canRead) {
        if (current === requestId.current) {
          setLoading(false);
        }
        return;
      }

      if (!isRefresh) {
        setLoading(true);
      }

      const queryOptions = buildReviewQueryOptions({
        search: debouncedSearch,
        quickFilter,
        page: 1,
        pageSize: PAGE_SIZE,
      });

      const [queueRes, summaryRes, panicRes] = await Promise.all([
        clinicService.getLabResultReviewQueue(stateFilter, scope, queryOptions),
        typeof clinicService.getLabResultReviewSummary === 'function'
          ? clinicService.getLabResultReviewSummary(scope).catch(() => [null, null] as const)
          : Promise.resolve([null, null] as const),
        typeof clinicService.getActivePanicAlerts === 'function'
          ? clinicService.getActivePanicAlerts().catch(() => [null, null] as const)
          : Promise.resolve([null, null] as const),
      ]);

      // Guard against superseded responses clearing loading or writing stale data.
      if (current !== requestId.current) return;

      const [data, err] = queueRes;
      const [summaryData] = summaryRes;
      const [panicData] = panicRes;

      if (summaryData) {
        setSummary(summaryData);
      }
      if (Array.isArray(panicData)) {
        setPanicAlerts(
          panicData.filter(
            (order) => order.hasCriticalPanicAlert && !order.isPanicAcknowledged && !order.panicAcknowledgedAt,
          ),
        );
      }

      if (err) {
        if (isRefresh && itemsRef.current.length > 0) {
          notify.error(err.message || 'Unable to refresh lab results.');
        } else {
          setLoadError(err.message || 'Unable to load lab results for review.');
        }
        setLoading(false);
        return;
      }

      const nextItems = data ?? [];
      setLoadError(null);
      setItems(nextItems);
      setPage(1);
      setHasMore(nextItems.length >= PAGE_SIZE);
      setLoading(false);
    },
    [canRead, stateFilter, scope, debouncedSearch, quickFilter, userId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load({ isRefresh: true });
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const openDetail = useCallback(
    (item: LabResultReviewItem, opts?: { focusReadback?: boolean }) => {
      revokeInlinePreview();
      setSelected(item);
      setRemarks('');
      setRemarksError(null);
      setReviewError(null);
      setConfirmingVerify(false);
      setConfirmDiscardVisible(false);
      setPanicReadbackNotes('');
      setPanicAckError(null);
      setFocusReadback(Boolean(opts?.focusReadback));
    },
    [revokeInlinePreview],
  );

  const forceCloseDetail = useCallback(() => {
    revokeInlinePreview();
    setSelected(null);
    setRemarks('');
    setRemarksError(null);
    setReviewError(null);
    setConfirmingVerify(false);
    setConfirmDiscardVisible(false);
    setPanicReadbackNotes('');
    setPanicAckError(null);
    setFocusReadback(false);
  }, [revokeInlinePreview]);

  const selectedActionable = selected ? canReviewResult(selected) && canReview : false;
  const isSubmittingSelected = selected
    ? isBusy(`review-accept-${selected.id}`) || isBusy(`review-reject-${selected.id}`)
    : false;
  const isAckingSelectedPanic = selected ? isBusy(`panic-ack-${selected.labOrderId}`) : false;

  const requestCloseDetail = useCallback(() => {
    if (isSubmittingSelected || isAckingSelectedPanic) return;
    if (selectedActionable && remarks.trim().length > 0) {
      setConfirmingVerify(false);
      setConfirmDiscardVisible(true);
      return;
    }
    forceCloseDetail();
  }, [isSubmittingSelected, isAckingSelectedPanic, selectedActionable, remarks, forceCloseDetail]);

  // Resolve deep-linked `{ orderId }` across all verification states and active panic alerts.
  const resolveAndOpenOrder = useCallback(
    async (
      orderId: string,
      opts?: { fallbackPanicOrder?: ClinicLabOrderRecord | null; focusReadback?: boolean },
    ) => {
      const trimmedId = orderId.trim();
      if (!trimmedId) return;

      const matchesOrder = (i: LabResultReviewItem) =>
        i.labOrderId === trimmedId || i.id === trimmedId || i.orderNumber === trimmedId;

      const localMatch = itemsRef.current.find(matchesOrder);
      if (localMatch) {
        const localPanic =
          opts?.fallbackPanicOrder ??
          panicAlerts.find((a) => a.id === localMatch.labOrderId || a.orderNumber === localMatch.orderNumber) ??
          null;
        openDetail(mergeReviewItemWithPanicOrder(localMatch, localPanic), {
          focusReadback: opts?.focusReadback,
        });
        return;
      }

      const [unverifiedRes, verifiedRes, rejectedRes, panicRes] = await Promise.all([
        clinicService.getLabResultReviewQueue('Unverified', 'all', { orderId: trimmedId }).catch(() => [null, null] as const),
        clinicService.getLabResultReviewQueue('Verified', 'all', { orderId: trimmedId }).catch(() => [null, null] as const),
        clinicService.getLabResultReviewQueue('Rejected', 'all', { orderId: trimmedId }).catch(() => [null, null] as const),
        opts?.fallbackPanicOrder
          ? Promise.resolve([[opts.fallbackPanicOrder], null] as const)
          : typeof clinicService.getActivePanicAlerts === 'function'
            ? clinicService.getActivePanicAlerts().catch(() => [null, null] as const)
            : Promise.resolve([null, null] as const),
      ]);

      const activePanicList = Array.isArray(panicRes[0]) ? panicRes[0] : [];
      const matchingPanicOrder =
        opts?.fallbackPanicOrder ??
        activePanicList.find((o) => o.id === trimmedId || o.orderNumber === trimmedId) ??
        null;

      const allRemoteItems = [
        ...(unverifiedRes[0] ?? []),
        ...(verifiedRes[0] ?? []),
        ...(rejectedRes[0] ?? []),
      ];
      const remoteMatch = allRemoteItems.find(matchesOrder);

      if (remoteMatch) {
        openDetail(mergeReviewItemWithPanicOrder(remoteMatch, matchingPanicOrder), {
          focusReadback: opts?.focusReadback,
        });
        return;
      }

      if (matchingPanicOrder) {
        openDetail(panicOrderToReviewItem(matchingPanicOrder), {
          focusReadback: opts?.focusReadback,
        });
        return;
      }

      notify.warning('Could not find a lab result matching that order.');
    },
    [openDetail, panicAlerts],
  );

  // Trigger automatic deep-link resolution when arriving with `{ orderId }` or `{ patientId }`.
  useEffect(() => {
    if (!canRead) return;
    const targetOrderId = routeParams?.orderId?.trim();
    if (!targetOrderId) {
      handledOrderIdRef.current = null;
      if (routeParams?.patientId?.trim() && scope === 'mine') {
        setScope('all');
      }
      return;
    }
    if (handledOrderIdRef.current === targetOrderId) return;
    handledOrderIdRef.current = targetOrderId;
    void resolveAndOpenOrder(targetOrderId).finally(() => {
      navigation?.setParams?.({ orderId: undefined });
    });
  }, [canRead, routeParams?.orderId, routeParams?.patientId, resolveAndOpenOrder, navigation, scope, setScope]);

  // Fetch inline image preview blob with proper URL.revokeObjectURL cleanup.
  useEffect(() => {
    if (
      !selected ||
      !hasResultAttachment(selected) ||
      !isImageContentType(selected.contentType) ||
      typeof clinicService.getLabResultFileBlob !== 'function' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      revokeInlinePreview();
      return undefined;
    }

    let cancelled = false;
    setLoadingPreview(true);
    setInlinePreviewUrl(null);

    (async () => {
      const [blob, err] = await clinicService.getLabResultFileBlob(selected.id);
      if (cancelled) return;
      setLoadingPreview(false);
      if (err || !blob) return;
      const typedBlob =
        selected.contentType && !blob.type
          ? new Blob([blob], { type: selected.contentType })
          : blob;
      const objectUrl = URL.createObjectURL(typedBlob);
      if (cancelled) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(objectUrl);
        }
        return;
      }
      if (previewObjectUrlRef.current && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(previewObjectUrlRef.current);
      }
      previewObjectUrlRef.current = objectUrl;
      setInlinePreviewUrl(objectUrl);
    })();

    return () => {
      cancelled = true;
      if (
        previewObjectUrlRef.current &&
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
      ) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
    };
  }, [selected?.id, selected?.hasFile, selected?.fileSizeBytes, selected?.contentType, revokeInlinePreview]);

  const handleLoadMore = useCallback(async () => {
    if (!hasMore || loading) return;
    const currentRequest = requestId.current;
    const nextPage = page + 1;
    await runAction('load-more', async () => {
      const queryOptions = buildReviewQueryOptions({
        search: debouncedSearch,
        quickFilter,
        page: nextPage,
        pageSize: PAGE_SIZE,
      });
      const [moreData, err] = await clinicService.getLabResultReviewQueue(
        stateFilter,
        scope,
        queryOptions,
      );
      if (currentRequest !== requestId.current) return;
      if (err) {
        notify.error(err.message || 'Unable to load more lab results.');
        return;
      }
      const incoming = moreData ?? [];
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const merged = [...prev];
        for (const row of incoming) {
          if (!seen.has(row.id)) {
            seen.add(row.id);
            merged.push(row);
          }
        }
        return merged;
      });
      setPage(nextPage);
      setHasMore(incoming.length >= PAGE_SIZE);
    });
  }, [hasMore, loading, page, runAction, debouncedSearch, quickFilter, stateFilter, scope]);

  const viewFile = useCallback(
    async (item: LabResultReviewItem) => {
      await runAction(`view-file-${item.id}`, async () => {
        try {
          const opened = await openDocument(
            clinicService.getLabResultFileUrl(item.id),
            item.contentType ?? undefined,
            item.fileName ?? undefined,
          );
          if (!opened) notify.error('Could not open the result file.');
        } catch (error) {
          notify.error(error instanceof Error ? error.message : 'Could not open the result file.');
        }
      });
    },
    [runAction],
  );

  const handleAcknowledgePanic = useCallback(
    async (item: LabResultReviewItem) => {
      if (!canAcknowledgePanic) return;
      const doctorName = (user?.name || user?.email || 'Attending Clinician').trim();
      setPanicAckError(null);
      await runAction(`panic-ack-${item.labOrderId}`, async () => {
        const [ackOrder, err] = await clinicService.acknowledgePanicAlert(
          item.labOrderId,
          doctorName,
          panicReadbackNotes.trim() || undefined,
        );
        if (err || !ackOrder) {
          const message = err?.message || 'Unable to record verbal readback acknowledgment.';
          setPanicAckError(message);
          notify.error(message);
          return;
        }
        const ackAt = ackOrder.panicAcknowledgedAt || new Date().toISOString();
        const ackBy = ackOrder.panicAcknowledgedBy || doctorName;

        setSelected((prev) =>
          prev && prev.labOrderId === item.labOrderId
            ? { ...prev, panicAcknowledgedAtUtc: ackAt, panicAcknowledgedBy: ackBy }
            : prev,
        );
        setItems((prev) =>
          prev.map((row) =>
            row.labOrderId === item.labOrderId
              ? { ...row, panicAcknowledgedAtUtc: ackAt, panicAcknowledgedBy: ackBy }
              : row,
          ),
        );
        setPanicAlerts((prev) => prev.filter((alert) => alert.id !== item.labOrderId));
        setPanicReadbackNotes('');
        setFocusReadback(false);
        notify.success(`STAT panic readback acknowledged for ${item.patientName}.`);
        void refreshSummaryAndPanic(scope);
      });
    },
    [canAcknowledgePanic, user?.name, user?.email, runAction, panicReadbackNotes, refreshSummaryAndPanic, scope],
  );

  const handleInspectPanicAlert = useCallback(
    async (alert: ClinicLabOrderRecord, opts?: { focusReadback?: boolean }) => {
      const actionKey = opts?.focusReadback ? `panic-ack-${alert.id}` : `inspect-panic-${alert.id}`;
      await runAction(actionKey, async () => {
        await resolveAndOpenOrder(alert.id, {
          fallbackPanicOrder: alert,
          focusReadback: opts?.focusReadback,
        });
      });
    },
    [runAction, resolveAndOpenOrder],
  );

  const submitReview = useCallback(
    async (accepted: boolean) => {
      if (!selected) return;
      const check = validateReviewDecision(accepted, remarks);
      if (!check.ok) {
        setRemarksError(check.error);
        setConfirmingVerify(false);
        return;
      }
      setRemarksError(null);
      setReviewError(null);

      const actionKey = accepted ? `review-accept-${selected.id}` : `review-reject-${selected.id}`;
      await runAction(actionKey, async () => {
        const [updated, err] = await clinicService.reviewLabResult(selected.id, {
          accepted,
          ...(check.remarks ? { remarks: check.remarks } : {}),
        });

        if (err || !updated) {
          const message = err?.message || 'The review could not be saved.';
          notify.error(message);
          // Only close and reload on 409 Conflict (already reviewed elsewhere).
          // Keep modal open and preserve remarks on 400 validation or network errors.
          if (err && err.status === 409) {
            forceCloseDetail();
            void load({ isRefresh: true });
          } else {
            setConfirmingVerify(false);
            setReviewError(message);
          }
          return;
        }

        setItems((prev) =>
          belongsInReviewFilter(updated, stateFilter)
            ? prev.map((i) => (i.id === updated.id ? updated : i))
            : prev.filter((i) => i.id !== updated.id),
        );
        forceCloseDetail();
        notify.success(
          accepted
            ? `Result for ${updated.patientName} verified.`
            : `Result for ${updated.patientName} rejected.`,
        );
        void refreshSummaryAndPanic(scope);
      });
    },
    [selected, remarks, runAction, forceCloseDetail, load, stateFilter, refreshSummaryAndPanic, scope],
  );

  const handleRequestVerify = useCallback(() => {
    const check = validateReviewDecision(true, remarks);
    if (!check.ok) {
      setRemarksError(check.error);
      return;
    }
    setRemarksError(null);
    setReviewError(null);
    setConfirmDiscardVisible(false);
    setConfirmingVerify(true);
  }, [remarks]);

  const openPatientChart = useCallback(
    (item: LabResultReviewItem) => {
      forceCloseDetail();
      navigation?.navigate?.('Patients', {
        openPatientId: item.patientId,
        patientId: item.patientId,
        openChartTab: 'diagnostics',
        tab: 'diagnostics',
      });
    },
    [forceCloseDetail, navigation],
  );

  const clearSearchAndFilters = useCallback(() => {
    setSearchInput('');
    setDebouncedSearch('');
    setQuickFilter('all');
  }, []);

  const statusTabOptions = useMemo<ReadonlyArray<TabOption<LabResultVerificationState>>>(
    () => [
      {
        value: 'Unverified',
        label: 'Unverified',
        count: summary?.unverifiedCount,
        badgeVariant: summary && summary.unverifiedCount > 0 ? 'warning' : 'neutral',
        testID: 'result-review-tab-unverified',
      },
      {
        value: 'Verified',
        label: 'Verified',
        count: summary?.verifiedCount,
        badgeVariant: 'neutral',
        testID: 'result-review-tab-verified',
      },
      {
        value: 'Rejected',
        label: 'Rejected',
        count: summary?.rejectedCount,
        badgeVariant: 'neutral',
        testID: 'result-review-tab-rejected',
      },
    ],
    [summary],
  );

  const hasActiveSearchOrFilter = debouncedSearch.length > 0 || quickFilter !== 'all';

  const renderPanicBanner = () => {
    if (!canRead || panicAlerts.length === 0) return null;
    return (
      <View style={styles.panicBanner} testID="stat-panic-alerts-banner">
        <View style={styles.panicBannerHeader}>
          <View style={styles.panicBannerTitleRow}>
            <Icon name="emergency" size={theme.sizes.iconMd} color={theme.colors.emergency} />
            <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
              Active STAT Panic Alerts
            </ThemedText>
            <Badge label={String(panicAlerts.length)} variant="emergency" size="sm" />
          </View>
          <ThemedText variant="caption" color={theme.colors.emergencyText}>
            Immediate clinician review and verbal readback required
          </ThemedText>
        </View>

        <View style={styles.panicList}>
          {panicAlerts.map((alert) => {
            const criticalSummary = extractPanicCriticalSummary(alert);
            const triggeredAt = alert.panicAlertTriggeredAt || alert.orderDate;
            return (
              <View
                key={alert.id}
                style={[styles.panicRow, isNarrow && styles.panicRowNarrow]}
                testID={`stat-panic-alert-${alert.id}`}
              >
                <View style={styles.panicRowInfo}>
                  <View style={styles.rowTitle}>
                    <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
                      {alert.patientName}
                    </ThemedText>
                    <ThemedText variant="code" color={theme.colors.emergencyText}>
                      {alert.orderNumber}
                    </ThemedText>
                  </View>
                  {criticalSummary ? (
                    <ThemedText variant="smallBold" color={theme.colors.emergencyText} numberOfLines={2}>
                      {criticalSummary}
                    </ThemedText>
                  ) : null}
                  {triggeredAt ? (
                    <ThemedText variant="caption" color={theme.colors.emergencyText}>
                      Reported {formatDateTime(triggeredAt)}
                    </ThemedText>
                  ) : null}
                </View>

                <View style={[styles.panicRowActions, isNarrow && styles.panicRowActionsNarrow]}>
                  <Button
                    title="Inspect"
                    variant="secondary"
                    size="sm"
                    icon="eye"
                    loading={isBusy(`inspect-panic-${alert.id}`)}
                    onPress={() => handleInspectPanicAlert(alert)}
                    testID={`panic-inspect-${alert.id}`}
                  />
                  {canAcknowledgePanic ? (
                    <Button
                      title="Acknowledge Readback"
                      variant="danger"
                      size="sm"
                      icon="phone"
                      loading={isBusy(`panic-ack-${alert.id}`)}
                      onPress={() => handleInspectPanicAlert(alert, { focusReadback: true })}
                      testID={`panic-ack-open-${alert.id}`}
                    />
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    );
  };

  const renderList = () => {
    if (!canRead) {
      return (
        <EmptyState
          icon="lock"
          title="Not available for your role"
          description="Reviewing lab results needs the lab orders read permission."
        />
      );
    }
    if (loading && !refreshing) {
      return <SkeletonList rows={4} rowHeight={theme.sizes.controlLg + theme.spacing.lg} />;
    }
    if (loadError) {
      return (
        <ErrorState
          title="Unable to load lab results"
          message={loadError}
          onRetry={() => {
            void load();
          }}
        />
      );
    }
    if (items.length === 0) {
      if (hasActiveSearchOrFilter) {
        return (
          <EmptyState
            icon="search"
            title="No matching lab results"
            description="Adjust your search query or clear quick filters to view more results."
            actionTitle="Clear search & filters"
            onAction={clearSearchAndFilters}
            actionTestID="result-review-clear-filters-btn"
          />
        );
      }
      return (
        <EmptyState
          icon="lab"
          title={
            stateFilter === 'Unverified'
              ? 'Nothing waiting for review'
              : `No ${stateFilter.toLowerCase()} results`
          }
          description={
            scope === 'mine'
              ? 'Switch to "All" to see results for other doctors\' patients.'
              : undefined
          }
          actionTitle={scope === 'mine' ? "Show all doctors' results" : undefined}
          onAction={scope === 'mine' ? () => setScope('all') : undefined}
          actionTestID={scope === 'mine' ? 'result-review-show-all-btn' : undefined}
        />
      );
    }

    const canLoadMore = hasMore && items.length >= page * PAGE_SIZE;

    return (
      <View style={styles.list}>
        {items.map((item) => {
          const tests = item.testNames.length > 0 ? item.testNames.join(', ') : 'No tests listed';
          const itemActionable = canReviewResult(item) && canReview;
          const panicState = getPanicAlertState(item);
          const attachmentAvailable = hasResultAttachment(item);
          const observationCount = item.observations?.length ?? 0;

          return (
            <Card
              key={item.id}
              style={[
                styles.row,
                isNarrow && styles.rowStacked,
                panicState === 'unacknowledged' && styles.rowPanicAccent,
              ]}
              testID={`result-review-card-${item.id}`}
            >
              <View style={styles.rowMain}>
                <View style={styles.rowTitle}>
                  <ThemedText variant="bodyBold">{item.patientName}</ThemedText>
                  {panicState === 'unacknowledged' ? (
                    <Badge
                      label="STAT Panic · Unacknowledged"
                      variant="emergency"
                      size="sm"
                      icon="emergency"
                    />
                  ) : panicState === 'acknowledged' ? (
                    <Badge
                      label="Panic acknowledged"
                      variant="info"
                      size="sm"
                      icon="checkCircle"
                    />
                  ) : null}
                </View>

                <ResultProvenanceBadges
                  source={item.source}
                  verificationState={item.verificationState}
                />

                <View style={styles.orderTestsRow}>
                  <ThemedText variant="code" color={theme.colors.textSecondary}>
                    {item.orderNumber}
                  </ThemedText>
                  <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.testsText}>
                    {tests}
                  </ThemedText>
                </View>

                {item.notes?.trim() ? (
                  <ThemedText
                    variant="small"
                    color={theme.colors.textSecondary}
                    numberOfLines={2}
                  >
                    {item.notes.trim()}
                  </ThemedText>
                ) : null}

                <View style={styles.metaRow}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {resultOriginName(item)} · Submitted {formatDateTime(item.submittedAtUtc)}
                  </ThemedText>
                  {observationCount > 0 ? (
                    <Badge
                      label={`${observationCount} ${observationCount === 1 ? 'analyte' : 'analytes'}`}
                      variant="neutral"
                      size="xs"
                    />
                  ) : null}
                  {attachmentAvailable ? (
                    <Badge label="Attachment" variant="neutral" size="xs" icon="paperclip" />
                  ) : null}
                </View>
              </View>

              <View style={[styles.rowActionWrap, isNarrow && styles.rowActionWrapStacked]}>
                <Button
                  title={itemActionable ? 'Review' : 'View'}
                  size="sm"
                  variant={itemActionable ? 'primary' : 'secondary'}
                  icon={itemActionable ? 'clipboardCheck' : 'eye'}
                  onPress={() => openDetail(item)}
                  testID={`result-review-action-${item.id}`}
                />
              </View>
            </Card>
          );
        })}

        {canLoadMore ? (
          <View style={styles.loadMoreWrap}>
            <Button
              title="Load more results"
              variant="secondary"
              size="sm"
              loading={isBusy('load-more')}
              onPress={handleLoadMore}
              testID="result-review-load-more-btn"
            />
          </View>
        ) : null}
      </View>
    );
  };

  const selectedPanicState = selected ? getPanicAlertState(selected) : 'none';
  const selectedHasAttachment = selected ? hasResultAttachment(selected) : false;
  const selectedIsImage = selected ? isImageContentType(selected.contentType) : false;
  const selectedPathologist = selected ? formatPathologistAttribution(selected) : null;
  const selectedReviewer = selected
    ? formatReviewerAttribution(
        selected,
        selected.verifiedAtUtc ? formatDateTime(selected.verifiedAtUtc) : null,
      )
    : null;

  return (
    <ResponsiveLayout headerTitle="Result Review">
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[theme.colors.primary]}
            tintColor={theme.colors.primary}
          />
        }
      >
        {renderPanicBanner()}

        <View style={styles.workstationHeader}>
          <View style={styles.tabsRow}>
            <View style={styles.tabsWrap}>
              <Tabs
                options={statusTabOptions}
                value={stateFilter}
                onChange={setStateFilter}
                variant="underline"
                edgeFade
                autoRevealActive
                accessibilityLabel="Result verification status"
                testID="result-review-status-tabs"
              />
            </View>
            <View style={styles.scopeRefreshCluster}>
              <SegmentedControl
                options={SCOPE_OPTIONS}
                value={scope}
                onChange={setScope}
              />
              <Button
                title="Refresh"
                variant="ghost"
                size="sm"
                icon="refresh"
                loading={refreshing}
                onPress={onRefresh}
                testID="result-review-refresh-btn"
              />
            </View>
          </View>

          <View style={styles.filterToolbar}>
            <SearchBar
              value={searchInput}
              onChangeText={setSearchInput}
              onClear={() => {
                setSearchInput('');
                setDebouncedSearch('');
              }}
              placeholder="Search patient, order code, lab, or test..."
              size="sm"
              containerStyle={styles.searchBar}
              testID="result-review-search-bar"
              inputTestID="result-review-search-input"
            />

            <View style={styles.quickChipsRow}>
              {REVIEW_QUICK_FILTER_OPTIONS.map((opt) => (
                <Chip
                  key={opt.value}
                  label={opt.label}
                  size="sm"
                  active={quickFilter === opt.value}
                  tone={opt.value === 'panic' ? 'danger' : 'primary'}
                  icon={
                    opt.value === 'panic'
                      ? 'emergency'
                      : opt.value === 'external'
                        ? 'lab'
                        : opt.value === 'patient'
                          ? 'upload'
                          : undefined
                  }
                  count={
                    opt.value === 'panic' && (summary?.unacknowledgedPanicCount ?? 0) > 0
                      ? summary?.unacknowledgedPanicCount
                      : undefined
                  }
                  onPress={() => setQuickFilter(opt.value)}
                  testID={`result-review-chip-${opt.value}`}
                />
              ))}
            </View>
          </View>
        </View>

        {renderList()}
      </ScrollView>

      <Modal
        visible={selected !== null}
        onClose={requestCloseDetail}
        backdropDismissible={!isSubmittingSelected && !isAckingSelectedPanic}
        maxWidth={isDesktop ? 720 : 560}
        title={selected ? selected.patientName : 'Lab result'}
        headerExtra={
          selected ? (
            <View style={styles.modalHeaderMeta}>
              <ThemedText variant="code" color={theme.colors.textSecondary}>
                {selected.orderNumber}
              </ThemedText>
              <ResultProvenanceBadges
                source={selected.source}
                verificationState={selected.verificationState}
              />
            </View>
          ) : undefined
        }
        headerActions={
          selected && !isNarrow ? (
            <Button
              title="Open Patient Chart"
              variant="secondary"
              size="sm"
              icon="patient"
              onPress={() => openPatientChart(selected)}
              disabled={isSubmittingSelected || isAckingSelectedPanic}
              testID="result-review-open-chart-btn"
            />
          ) : undefined
        }
        dialogTestID="result-review-detail-modal"
        footer={
          selected ? (
            <View style={styles.footerStack}>
              {confirmDiscardVisible ? (
                <View style={styles.confirmBannerWarning} testID="result-review-discard-guard">
                  <ThemedText variant="smallBold" color={theme.colors.warningText}>
                    You have unsaved remarks. Discard and close?
                  </ThemedText>
                  <View style={styles.confirmActions}>
                    <Button
                      title="Keep editing"
                      variant="secondary"
                      size="sm"
                      onPress={() => setConfirmDiscardVisible(false)}
                      testID="result-review-keep-editing-btn"
                    />
                    <Button
                      title="Discard & Close"
                      variant="danger"
                      size="sm"
                      onPress={forceCloseDetail}
                      testID="result-review-discard-close-btn"
                    />
                  </View>
                </View>
              ) : null}

              {confirmingVerify ? (
                <View style={styles.confirmBannerSuccess} testID="result-review-verify-confirm">
                  <ThemedText variant="smallBold" color={theme.colors.successText}>
                    Confirm verification? This permanently records your clinical attestation.
                  </ThemedText>
                  <View style={styles.confirmActions}>
                    <Button
                      title="Cancel"
                      variant="secondary"
                      size="sm"
                      disabled={isSubmittingSelected}
                      onPress={() => setConfirmingVerify(false)}
                      testID="result-review-cancel-verify-btn"
                    />
                    <Button
                      title="Confirm & Verify"
                      variant="success"
                      size="sm"
                      icon="check"
                      loading={isBusy(`review-accept-${selected.id}`)}
                      disabled={isBusy(`review-reject-${selected.id}`)}
                      onPress={() => submitReview(true)}
                      testID="result-review-confirm-verify-btn"
                    />
                  </View>
                </View>
              ) : null}

              <View style={styles.footer}>
                <Button
                  title="Close"
                  variant="secondary"
                  onPress={requestCloseDetail}
                  disabled={isSubmittingSelected || isAckingSelectedPanic}
                  testID="result-review-close-btn"
                />
                {selectedActionable && !confirmingVerify ? (
                  <>
                    <Button
                      title="Reject"
                      variant="danger"
                      icon="close"
                      loading={isBusy(`review-reject-${selected.id}`)}
                      disabled={isBusy(`review-accept-${selected.id}`) || isAckingSelectedPanic}
                      onPress={() => submitReview(false)}
                      testID="result-review-reject-btn"
                    />
                    <Button
                      title="Verify"
                      variant="success"
                      icon="check"
                      disabled={isSubmittingSelected || isAckingSelectedPanic}
                      onPress={handleRequestVerify}
                      testID="result-review-verify-btn"
                    />
                  </>
                ) : null}
              </View>
            </View>
          ) : undefined
        }
      >
        {selected ? (
          <>
            {isNarrow ? (
              <View style={styles.narrowChartActionRow}>
                <Button
                  title="Open Patient Chart"
                  variant="secondary"
                  size="sm"
                  icon="patient"
                  onPress={() => openPatientChart(selected)}
                  disabled={isSubmittingSelected || isAckingSelectedPanic}
                  testID="result-review-open-chart-btn"
                />
              </View>
            ) : null}

            {selectedPanicState === 'unacknowledged' ? (
              <View
                style={styles.modalPanicCard}
                testID="modal-panic-unacknowledged"
              >
                <View style={styles.rowTitle}>
                  <Badge
                    label="STAT Panic · Unacknowledged"
                    variant="emergency"
                    size="sm"
                    icon="emergency"
                  />
                  {selected.panicAlertTriggeredAtUtc ? (
                    <ThemedText variant="caption" color={theme.colors.emergencyText}>
                      Triggered {formatDateTime(selected.panicAlertTriggeredAtUtc)}
                    </ThemedText>
                  ) : null}
                </View>
                <ThemedText variant="small" color={theme.colors.emergencyText}>
                  Critical laboratory value flagged on this order. Document verbal readback with the reporting lab or immediate clinical intervention.
                </ThemedText>
                {canAcknowledgePanic ? (
                  <View style={styles.readbackBlock}>
                    <Input
                      label="Verbal readback notes (optional)"
                      placeholder="e.g. Verified K+ 6.8 mmol/L with RMT; patient contacted for immediate ED transfer"
                      value={panicReadbackNotes}
                      onChangeText={(value) => {
                        setPanicReadbackNotes(value);
                        if (panicAckError) setPanicAckError(null);
                      }}
                      multiline
                      autoFocus={focusReadback}
                      editable={!isAckingSelectedPanic}
                      error={panicAckError ?? undefined}
                      testID="panic-readback-notes-input"
                    />
                    <View style={styles.readbackActionRow}>
                      <Button
                        title="Acknowledge Verbal Readback"
                        variant="danger"
                        size="sm"
                        icon="phone"
                        loading={isAckingSelectedPanic}
                        disabled={isSubmittingSelected}
                        onPress={() => handleAcknowledgePanic(selected)}
                        testID="modal-acknowledge-panic-btn"
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            ) : selectedPanicState === 'acknowledged' ? (
              <View style={styles.modalPanicAcknowledged} testID="modal-panic-acknowledged">
                <Badge label="Panic acknowledged" variant="info" size="sm" icon="checkCircle" />
                <ThemedText variant="small" color={theme.colors.infoText}>
                  Acknowledged by {selected.panicAcknowledgedBy || 'Clinician'}
                  {selected.panicAcknowledgedAtUtc
                    ? ` · ${formatDateTime(selected.panicAcknowledgedAtUtc)}`
                    : ''}
                </ThemedText>
              </View>
            ) : null}

            {selected.observations && selected.observations.length > 0 ? (
              <ObservationsTable
                observations={selected.observations}
                isNarrow={isNarrow}
                styles={styles}
              />
            ) : null}

            <View style={styles.detailGroup}>
              <DetailRow
                label="Tests"
                value={selected.testNames.join(', ') || '--'}
                isNarrow={isNarrow}
                styles={styles}
              />
              <DetailRow
                label="Source"
                value={resultOriginName(selected)}
                isNarrow={isNarrow}
                styles={styles}
              />
              <DetailRow
                label="Ordered by"
                value={selected.orderedByDoctorName || '--'}
                isNarrow={isNarrow}
                styles={styles}
              />
              <DetailRow
                label="Submitted"
                value={formatDateTime(selected.submittedAtUtc)}
                isNarrow={isNarrow}
                styles={styles}
              />
              {selected.clinicalDiagnosis?.trim() ? (
                <DetailRow
                  label="Clinical diagnosis"
                  value={selected.clinicalDiagnosis.trim()}
                  isNarrow={isNarrow}
                  styles={styles}
                />
              ) : null}
              {selected.notes?.trim() ? (
                <DetailRow
                  label="Lab / uploader notes"
                  value={selected.notes.trim()}
                  isNarrow={isNarrow}
                  styles={styles}
                />
              ) : null}
              {selected.pathologistImpression?.trim() ? (
                <DetailRow
                  label="Pathologist impression"
                  value={selected.pathologistImpression.trim()}
                  isNarrow={isNarrow}
                  styles={styles}
                />
              ) : null}
              {selectedPathologist ? (
                <DetailRow
                  label="Pathologist"
                  value={selectedPathologist}
                  isNarrow={isNarrow}
                  styles={styles}
                />
              ) : null}
              {selectedReviewer ? (
                <DetailRow
                  label="Reviewed by"
                  value={selectedReviewer}
                  isNarrow={isNarrow}
                  styles={styles}
                />
              ) : null}
              {selected.remarks?.trim() ? (
                <DetailRow
                  label="Remarks"
                  value={selected.remarks.trim()}
                  isNarrow={isNarrow}
                  styles={styles}
                />
              ) : null}
            </View>

            {selectedHasAttachment ? (
              <View style={styles.attachmentSection} testID="result-review-attachment-card">
                <View style={styles.fileRow}>
                  <View style={styles.rowMain}>
                    <ThemedText variant="bodyBold" truncate>
                      {selected.fileName || 'Lab result attachment'}
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {[selected.contentType, formatFileSize(selected.fileSizeBytes)]
                        .filter(Boolean)
                        .join(' · ')}
                    </ThemedText>
                  </View>
                  <Button
                    title="View file"
                    icon="file"
                    variant="secondary"
                    size="sm"
                    loading={isBusy(`view-file-${selected.id}`)}
                    onPress={() => viewFile(selected)}
                    testID="result-review-view-file-btn"
                  />
                </View>

                {selectedIsImage ? (
                  <View style={styles.inlinePreviewContainer} testID="result-review-inline-image-preview">
                    {loadingPreview ? (
                      <View style={styles.inlinePreviewPlaceholder}>
                        <ActivityIndicator size="small" color={theme.colors.primary} />
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          Loading image preview...
                        </ThemedText>
                      </View>
                    ) : inlinePreviewUrl ? (
                      <Image
                        source={{ uri: inlinePreviewUrl }}
                        style={styles.inlinePreviewImage}
                        resizeMode="contain"
                        accessibilityLabel={selected.fileName || 'Lab result attachment preview'}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <ThemedText variant="small" color={theme.colors.textMuted}>
                No file is attached to this result.
              </ThemedText>
            )}

            {selectedActionable ? (
              <View style={styles.remarksBlock}>
                <Input
                  label="Remarks"
                  placeholder="Required when rejecting; optional when verifying"
                  value={remarks}
                  maxLength={REVIEW_REMARKS_MAX_LENGTH}
                  onChangeText={(value) => {
                    setRemarks(value);
                    if (remarksError) setRemarksError(null);
                    if (reviewError) setReviewError(null);
                  }}
                  multiline
                  editable={!isSubmittingSelected}
                  error={remarksError ?? undefined}
                  testID="result-review-remarks-input"
                />
                <View style={styles.remarksFooterRow}>
                  {reviewError ? (
                    <ThemedText
                      variant="caption"
                      color={theme.colors.emergency}
                      style={styles.reviewErrorText}
                      testID="result-review-inline-error"
                    >
                      {reviewError}
                    </ThemedText>
                  ) : (
                    <View />
                  )}
                  <ThemedText
                    variant="caption"
                    color={
                      remarks.length >= REVIEW_REMARKS_MAX_LENGTH
                        ? theme.colors.warningText
                        : theme.colors.textMuted
                    }
                    testID="result-review-remarks-counter"
                  >
                    {`${remarks.length}/${REVIEW_REMARKS_MAX_LENGTH}`}
                  </ThemedText>
                </View>
              </View>
            ) : null}

            {canReviewResult(selected) && !canReview ? (
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                You can view this result, but accepting or rejecting it needs the lab result review permission.
              </ThemedText>
            ) : null}

            {!canReviewResult(selected) ? (
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                {selected.source === 'ClinicEzLab'
                  ? 'Results from the Clinic EZ lab are verified automatically.'
                  : 'This result has already been reviewed.'}
              </ThemedText>
            ) : null}
          </>
        ) : null}
      </Modal>
    </ResponsiveLayout>
  );
}

function ObservationsTable({
  observations,
  isNarrow,
  styles,
}: {
  observations: LabResultObservation[];
  isNarrow: boolean;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.obsSection} testID="result-review-observations-table">
      <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
        Structured Analyte Results
      </ThemedText>
      <View style={styles.obsTable}>
        {!isNarrow ? (
          <View style={styles.obsHeaderRow}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.obsColAnalyte}>
              Analyte
            </ThemedText>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.obsColResult}>
              Result
            </ThemedText>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.obsColRange}>
              Reference Range
            </ThemedText>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.obsColFlag}>
              Flag
            </ThemedText>
          </View>
        ) : null}

        {observations.map((obs, idx) => {
          const flag = getObservationFlagBadge(obs);
          const formattedRange = formatObservationReferenceRange(obs);
          const valueWithUnit = [obs.valueText, obs.unit].filter(Boolean).join(' ');
          return (
            <View
              key={obs.id || `${obs.analyteCode}-${idx}`}
              style={[
                styles.obsRowWrap,
                obs.isCriticalPanic && styles.obsRowCritical,
              ]}
              testID={obs.isCriticalPanic ? `obs-row-critical-${obs.analyteCode}` : `obs-row-${obs.analyteCode}`}
            >
              {isNarrow ? (
                <View style={styles.obsMobileCard}>
                  <View style={styles.obsMobileTop}>
                    <View style={styles.obsMobileAnalyte}>
                      <ThemedText
                        variant="smallBold"
                        color={obs.isCriticalPanic ? theme.colors.emergencyText : theme.colors.text}
                      >
                        {obs.analyteName}
                      </ThemedText>
                      {obs.loincCode ? (
                        <ThemedText variant="code" color={theme.colors.textMuted}>
                          {obs.loincCode}
                        </ThemedText>
                      ) : null}
                    </View>
                    <View style={styles.obsMobileFlagWrap}>
                      {flag ? (
                        <Badge
                          label={flag.label}
                          variant={toneToVariant(flag.tone)}
                          size="xs"
                          icon={flag.tone === 'danger' ? 'emergency' : undefined}
                        />
                      ) : (
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          Normal
                        </ThemedText>
                      )}
                    </View>
                  </View>
                  <View style={styles.obsMobileBottom}>
                    <ThemedText
                      variant="smallBold"
                      color={obs.isCriticalPanic ? theme.colors.emergencyText : theme.colors.text}
                    >
                      {valueWithUnit}
                    </ThemedText>
                    {formattedRange !== '--' ? (
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>
                        Ref: {formattedRange}
                      </ThemedText>
                    ) : null}
                  </View>
                </View>
              ) : (
                <View style={styles.obsRow}>
                  <View style={styles.obsColAnalyte}>
                    <ThemedText
                      variant="smallBold"
                      color={obs.isCriticalPanic ? theme.colors.emergencyText : theme.colors.text}
                    >
                      {obs.analyteName}
                    </ThemedText>
                    {obs.loincCode ? (
                      <ThemedText variant="code" color={theme.colors.textMuted}>
                        {obs.loincCode}
                      </ThemedText>
                    ) : null}
                  </View>

                  <ThemedText
                    variant="smallBold"
                    color={obs.isCriticalPanic ? theme.colors.emergencyText : theme.colors.text}
                    style={styles.obsColResult}
                  >
                    {valueWithUnit}
                  </ThemedText>

                  <ThemedText
                    variant="caption"
                    color={theme.colors.textSecondary}
                    style={styles.obsColRange}
                  >
                    {formattedRange}
                  </ThemedText>

                  <View style={styles.obsColFlag}>
                    {flag ? (
                      <Badge
                        label={flag.label}
                        variant={toneToVariant(flag.tone)}
                        size="xs"
                        icon={flag.tone === 'danger' ? 'emergency' : undefined}
                      />
                    ) : (
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        Normal
                      </ThemedText>
                    )}
                  </View>
                </View>
              )}

              {obs.remarks?.trim() ? (
                <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.obsRowRemark}>
                  {obs.remarks.trim()}
                </ThemedText>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

function DetailRow({
  label,
  value,
  isNarrow,
  styles,
}: {
  label: string;
  value: string;
  isNarrow: boolean;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={[styles.detailRow, isNarrow && styles.detailRowStacked]}>
      <ThemedText
        variant="caption"
        color={theme.colors.textMuted}
        style={[styles.detailLabel, isNarrow && styles.detailLabelStacked]}
      >
        {label}
      </ThemedText>
      <ThemedText variant="body" style={styles.detailValue}>
        {value}
      </ThemedText>
    </View>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.surfaceMuted,
    },
    content: {
      padding: scaleSpace(theme.spacing.xl),
      gap: scaleSpace(theme.spacing.lg),
    },
    panicBanner: {
      backgroundColor: theme.colors.emergencySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.emergencyBorder,
      borderRadius: theme.radii.lg,
      padding: scaleSpace(theme.spacing.md),
      gap: scaleSpace(theme.spacing.md),
    },
    panicBannerHeader: {
      gap: scaleSpace(theme.spacing.xs),
    },
    panicBannerTitleRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    panicList: {
      gap: scaleSpace(theme.spacing.sm),
    },
    panicRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.md),
      backgroundColor: theme.colors.surface,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.emergencyBorder,
      borderRadius: theme.radii.md,
      padding: scaleSpace(theme.spacing.md),
    },
    panicRowNarrow: {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
    panicRowInfo: {
      flex: 1,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.xs),
    },
    panicRowActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      flexShrink: 0,
    },
    panicRowActionsNarrow: {
      justifyContent: 'flex-end',
      borderTopWidth: theme.sizes.borderWidth,
      borderTopColor: theme.colors.borderLight,
      paddingTop: scaleSpace(theme.spacing.sm),
    },
    workstationHeader: {
      gap: scaleSpace(theme.spacing.md),
    },
    tabsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.md),
    },
    tabsWrap: {
      flex: 1,
      minWidth: 220,
    },
    scopeRefreshCluster: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    filterToolbar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.md),
    },
    searchBar: {
      flex: 1,
      minWidth: 220,
    },
    quickChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.xs),
      maxWidth: '100%',
      flexShrink: 1,
    },
    list: {
      gap: scaleSpace(theme.spacing.md),
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.lg),
    },
    rowStacked: {
      flexDirection: 'column',
      alignItems: 'stretch',
      gap: scaleSpace(theme.spacing.md),
    },
    rowPanicAccent: {
      borderColor: theme.colors.emergencyBorder,
    },
    rowMain: {
      flex: 1,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.xs),
    },
    rowTitle: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    orderTestsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.xs),
    },
    testsText: {
      flexShrink: 1,
    },
    metaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    rowActionWrap: {
      flexShrink: 0,
      alignItems: 'flex-end',
    },
    rowActionWrapStacked: {
      alignItems: 'flex-end',
      borderTopWidth: theme.sizes.borderWidth,
      borderTopColor: theme.colors.borderLight,
      paddingTop: scaleSpace(theme.spacing.sm),
    },
    loadMoreWrap: {
      alignItems: 'center',
      paddingTop: scaleSpace(theme.spacing.sm),
    },
    modalHeaderMeta: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    narrowChartActionRow: {
      flexDirection: 'row',
      justifyContent: 'flex-start',
    },
    modalPanicCard: {
      backgroundColor: theme.colors.emergencySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.emergencyBorder,
      borderRadius: theme.radii.md,
      padding: scaleSpace(theme.spacing.md),
      gap: scaleSpace(theme.spacing.sm),
    },
    modalPanicAcknowledged: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      backgroundColor: theme.colors.infoBg,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.infoBorder,
      borderRadius: theme.radii.md,
      padding: scaleSpace(theme.spacing.sm),
    },
    readbackBlock: {
      gap: scaleSpace(theme.spacing.sm),
      marginTop: scaleSpace(theme.spacing.xs),
    },
    readbackActionRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
    },
    obsSection: {
      gap: scaleSpace(theme.spacing.sm),
    },
    obsTable: {
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      overflow: 'hidden',
      backgroundColor: theme.colors.surface,
    },
    obsHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      paddingHorizontal: scaleSpace(theme.spacing.md),
      paddingVertical: scaleSpace(theme.spacing.sm),
      backgroundColor: theme.colors.surfaceMuted,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
    },
    obsRowWrap: {
      paddingHorizontal: scaleSpace(theme.spacing.md),
      paddingVertical: scaleSpace(theme.spacing.sm),
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
      gap: scaleSpace(theme.spacing.xs),
    },
    obsRowCritical: {
      backgroundColor: theme.colors.emergencySubtle,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.emergency,
    },
    obsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    obsColAnalyte: {
      flex: 2,
      minWidth: 0,
    },
    obsColResult: {
      flex: 1.2,
      minWidth: 0,
    },
    obsColRange: {
      flex: 1.4,
      minWidth: 0,
    },
    obsColFlag: {
      flexShrink: 0,
      minWidth: 84,
      alignItems: 'flex-end',
    },
    obsMobileCard: {
      gap: scaleSpace(theme.spacing.xs),
    },
    obsMobileTop: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.sm),
    },
    obsMobileAnalyte: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    obsMobileFlagWrap: {
      flexShrink: 0,
      alignItems: 'flex-end',
    },
    obsMobileBottom: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.sm),
    },
    obsRowRemark: {
      paddingTop: scaleSpace(theme.spacing.xs),
    },
    detailGroup: {
      gap: scaleSpace(theme.spacing.sm),
    },
    detailRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.md),
    },
    detailRowStacked: {
      flexDirection: 'column',
      gap: scaleSpace(theme.spacing.xs),
    },
    detailLabel: {
      minWidth: 132,
      flexShrink: 0,
    },
    detailLabelStacked: {
      minWidth: 0,
    },
    detailValue: {
      flex: 1,
      minWidth: 0,
    },
    attachmentSection: {
      gap: scaleSpace(theme.spacing.sm),
    },
    fileRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.md),
      padding: scaleSpace(theme.spacing.md),
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
    },
    inlinePreviewContainer: {
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.surfaceMuted,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      padding: scaleSpace(theme.spacing.sm),
    },
    inlinePreviewPlaceholder: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      paddingVertical: scaleSpace(theme.spacing.lg),
    },
    inlinePreviewImage: {
      width: '100%',
      height: 260,
      borderRadius: theme.radii.sm,
    },
    remarksBlock: {
      gap: scaleSpace(theme.spacing.xs),
    },
    remarksFooterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.sm),
    },
    reviewErrorText: {
      flex: 1,
    },
    footerStack: {
      gap: scaleSpace(theme.spacing.sm),
    },
    confirmBannerWarning: {
      backgroundColor: theme.colors.warningBg,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.warningBorder,
      borderRadius: theme.radii.md,
      padding: scaleSpace(theme.spacing.md),
      gap: scaleSpace(theme.spacing.sm),
    },
    confirmBannerSuccess: {
      backgroundColor: theme.colors.successBg,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.successBorder,
      borderRadius: theme.radii.md,
      padding: scaleSpace(theme.spacing.md),
      gap: scaleSpace(theme.spacing.sm),
    },
    confirmActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: scaleSpace(theme.spacing.sm),
    },
    footer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'flex-end',
      gap: scaleSpace(theme.spacing.sm),
    },
  });
}
