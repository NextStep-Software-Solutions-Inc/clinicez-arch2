import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import {
  AnimatedChartPanel,
  Badge,
  Button,
  CollapsibleSection,
  EmptyState,
  ErrorState,
  Icon,
  Input,
  Modal,
  RotatingChevron,
  SkeletonList,
  Tabs,
  ThemedText,
  type TabOption,
} from '@ui';
import MarkdownText from '../ui/MarkdownText';
import { theme } from '@constants/theme';
import { useClinic } from '@context/ClinicContext';
import { notify } from '@utils/feedback';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import {
  clinicService,
  formatClinicDate,
  formatClinicTime,
  type ClinicDispensingLogRecord,
} from '../../services/clinicService';

export type OtcReviewTab = 'pending' | 'flagged' | 'reviewed';

export interface OtcDispensingVisitGroup {
  groupKey: string;
  queueItemId: string | null;
  queueNumber: string | null;
  patientId: string;
  patientName: string;
  dispensedAt: string;
  dispensedByStaffName: string;
  dispensedByRole: string;
  chiefComplaint: string | null;
  vitalsSummary: string | null;
  preAssessmentNotes: string | null;
  homeInstructions: string | null;
  logs: ClinicDispensingLogRecord[];
}

export function isOtcInterventionOpen(
  log: Pick<ClinicDispensingLogRecord, 'interventionFlagged' | 'interventionResolvedAt' | 'isInterventionOpen'>,
): boolean {
  if (typeof log.isInterventionOpen === 'boolean') {
    return log.isInterventionOpen;
  }
  return Boolean(log.interventionFlagged) && !log.interventionResolvedAt;
}

export function isMedicalSupplyCategory(category?: string | null): boolean {
  const normalized = (category || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  return normalized === 'medicalsupply' || normalized === 'supply' || normalized.includes('supply');
}

export function formatOtcItemHeadline(
  log: Pick<ClinicDispensingLogRecord, 'itemName' | 'dosageOrSpec' | 'quantityDispensed' | 'formOrUnit'>,
): string {
  const nameWithDose = log.dosageOrSpec ? `${log.itemName} ${log.dosageOrSpec}` : log.itemName;
  const unit = (log.formOrUnit || 'pcs').trim();
  return `${nameWithDose} — ${log.quantityDispensed} ${unit}`;
}

export function validateClinicalNoteRequired(note: string, context: 'flag' | 'resolve'): string | null {
  if (note.trim().length > 0) {
    return null;
  }
  return context === 'flag'
    ? 'Enter a clinical follow-up note before flagging this dispensing record.'
    : 'Enter a resolution note describing the follow-up outcome.';
}

export function groupDispensingLogsByVisit(
  logs: ClinicDispensingLogRecord[],
): OtcDispensingVisitGroup[] {
  const groupMap = new Map<string, OtcDispensingVisitGroup>();

  for (const log of logs) {
    const trimmedQueueId = (log.queueItemId || '').trim();
    const datePart = (log.dispensedAt || '').slice(0, 10) || 'undated';
    const groupKey = trimmedQueueId || `${log.patientId}::${datePart}`;

    const existing = groupMap.get(groupKey);
    if (!existing) {
      groupMap.set(groupKey, {
        groupKey,
        queueItemId: trimmedQueueId || null,
        queueNumber: log.queueNumber?.trim() || null,
        patientId: log.patientId,
        patientName: log.patientName,
        dispensedAt: log.dispensedAt,
        dispensedByStaffName: log.dispensedByStaffName,
        dispensedByRole: log.dispensedByRole,
        chiefComplaint: log.chiefComplaint?.trim() || null,
        vitalsSummary: log.vitalsSummary?.trim() || null,
        preAssessmentNotes: log.preAssessmentNotes?.trim() || null,
        homeInstructions: log.homeInstructions?.trim() || null,
        logs: [log],
      });
    } else {
      existing.logs.push(log);
      if (!existing.queueNumber && log.queueNumber?.trim()) {
        existing.queueNumber = log.queueNumber.trim();
      }
      if (!existing.chiefComplaint && log.chiefComplaint?.trim()) {
        existing.chiefComplaint = log.chiefComplaint.trim();
      }
      if (!existing.vitalsSummary && log.vitalsSummary?.trim()) {
        existing.vitalsSummary = log.vitalsSummary.trim();
      }
      if (!existing.preAssessmentNotes && log.preAssessmentNotes?.trim()) {
        existing.preAssessmentNotes = log.preAssessmentNotes.trim();
      }
      if (!existing.homeInstructions && log.homeInstructions?.trim()) {
        existing.homeInstructions = log.homeInstructions.trim();
      }
      if (log.dispensedAt && existing.dispensedAt && log.dispensedAt > existing.dispensedAt) {
        existing.dispensedAt = log.dispensedAt;
      }
    }
  }

  return Array.from(groupMap.values());
}

export interface OtcDispensingReviewModalProps {
  visible: boolean;
  onClose: () => void;
  canReview: boolean;
  initialTab?: OtcReviewTab;
  initialPendingLogs?: ClinicDispensingLogRecord[];
  initialFlaggedLogs?: ClinicDispensingLogRecord[];
  initialReviewedLogs?: ClinicDispensingLogRecord[];
  skipAutoFetch?: boolean;
  onListsUpdated?: (update: {
    pendingLogs: ClinicDispensingLogRecord[];
    flaggedLogs: ClinicDispensingLogRecord[];
    reviewedLogs: ClinicDispensingLogRecord[];
    source: 'fetch' | 'mutation';
  }) => void;
  onOpenPatientChart: (patientId: string) => void;
}

const EMPTY_LOGS: ClinicDispensingLogRecord[] = [];

export default function OtcDispensingReviewModal({
  visible,
  onClose,
  canReview,
  initialTab,
  initialPendingLogs = EMPTY_LOGS,
  initialFlaggedLogs = EMPTY_LOGS,
  initialReviewedLogs = EMPTY_LOGS,
  skipAutoFetch = false,
  onListsUpdated,
  onOpenPatientChart,
}: OtcDispensingReviewModalProps) {
  const { dateFormat, timeFormat, timeZoneId } = useClinic();
  const { isBusy, runAction } = useIsolatedActionState();

  const [activeTab, setActiveTab] = useState<OtcReviewTab>(
    initialTab ?? (initialPendingLogs.length === 0 && initialFlaggedLogs.length > 0 ? 'flagged' : 'pending'),
  );
  const [pendingLogs, setPendingLogs] = useState<ClinicDispensingLogRecord[]>(initialPendingLogs);
  const [flaggedLogs, setFlaggedLogs] = useState<ClinicDispensingLogRecord[]>(initialFlaggedLogs);
  const [reviewedLogs, setReviewedLogs] = useState<ClinicDispensingLogRecord[]>(initialReviewedLogs);

  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasLoadedFromServer, setHasLoadedFromServer] = useState<boolean>(false);

  // Per-visit expandable state
  const [expandedDetailsByGroup, setExpandedDetailsByGroup] = useState<Record<string, boolean>>({});
  const [visitOptionalNotes, setVisitOptionalNotes] = useState<Record<string, string>>({});

  // Flag follow-up state (visit-level or individual item-level)
  const [flagOpenByTarget, setFlagOpenByTarget] = useState<Record<string, boolean>>({});
  const [flagNoteByTarget, setFlagNoteByTarget] = useState<Record<string, string>>({});
  const [flagErrorByTarget, setFlagErrorByTarget] = useState<Record<string, string>>({});
  const flagInputRefs = useRef<Record<string, any>>({});

  // Resolve follow-up state (per flagged log)
  const [resolveOpenById, setResolveOpenById] = useState<Record<string, boolean>>({});
  const [resolveNoteById, setResolveNoteById] = useState<Record<string, string>>({});
  const [resolveErrorById, setResolveErrorById] = useState<Record<string, string>>({});
  const resolveInputRefs = useRef<Record<string, any>>({});

  const wasVisibleRef = useRef<boolean>(false);
  const onListsUpdatedRef = useRef(onListsUpdated);
  onListsUpdatedRef.current = onListsUpdated;

  const formatTimestamp = useCallback(
    (iso?: string | null): string => {
      if (!iso) return '—';
      const dateStr = formatClinicDate(iso, { dateFormat, timeZoneId, fallback: '' });
      const timeStr = formatClinicTime(iso, { timeFormat, timeZoneId, fallback: '' });
      if (dateStr && timeStr) return `${dateStr}, ${timeStr}`;
      return dateStr || timeStr || '—';
    },
    [dateFormat, timeFormat, timeZoneId],
  );

  const fetchAllLists = useCallback(
    async (mode: 'open' | 'manual') => {
      if (mode === 'open' && !hasLoadedFromServer && pendingLogs.length === 0 && flaggedLogs.length === 0 && reviewedLogs.length === 0) {
        setIsInitialLoading(true);
      } else {
        setIsRefreshing(true);
      }
      setLoadError(null);

      try {
        const [[nextPending, pendingErr], [nextFlagged, flaggedErr], [nextReviewed, reviewedErr]] =
          await Promise.all([
            clinicService.getDispensingLogs({ reviewStatus: 'pending' }),
            clinicService.getDispensingLogs({ reviewStatus: 'flagged' }),
            clinicService.getDispensingLogs({ reviewStatus: 'reviewed' }),
          ]);

        const firstErr = pendingErr || flaggedErr || reviewedErr;
        if (firstErr && !nextPending && !nextFlagged && !nextReviewed) {
          setLoadError(firstErr.message || 'Unable to load nurse dispensing records.');
          return;
        }

        const resolvedPending = nextPending ?? [];
        const resolvedFlagged = nextFlagged ?? [];
        const resolvedReviewed = nextReviewed ?? [];

        setPendingLogs(resolvedPending);
        setFlaggedLogs(resolvedFlagged);
        setReviewedLogs(resolvedReviewed);
        setHasLoadedFromServer(true);

        if (mode === 'open' && !initialTab && resolvedPending.length === 0 && resolvedFlagged.length > 0) {
          setActiveTab('flagged');
        }

        onListsUpdatedRef.current?.({
          pendingLogs: resolvedPending,
          flaggedLogs: resolvedFlagged,
          reviewedLogs: resolvedReviewed,
          source: 'fetch',
        });
      } finally {
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }
    },
    [hasLoadedFromServer, pendingLogs.length, flaggedLogs.length, reviewedLogs.length, initialTab],
  );

  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      if (initialTab) {
        setActiveTab(initialTab);
      } else if (initialPendingLogs.length === 0 && initialFlaggedLogs.length > 0) {
        setActiveTab('flagged');
      } else {
        setActiveTab('pending');
      }
      if (!skipAutoFetch) {
        void fetchAllLists('open');
      }
    }
    wasVisibleRef.current = visible;
  }, [visible, initialTab, initialPendingLogs.length, initialFlaggedLogs.length, skipAutoFetch, fetchAllLists]);

  useEffect(() => {
    if (!visible) {
      setPendingLogs(initialPendingLogs);
      setFlaggedLogs(initialFlaggedLogs);
      if (!hasLoadedFromServer) {
        setReviewedLogs(initialReviewedLogs);
      }
    }
  }, [visible, hasLoadedFromServer, initialPendingLogs, initialFlaggedLogs, initialReviewedLogs]);

  const pendingGroups = useMemo(() => groupDispensingLogsByVisit(pendingLogs), [pendingLogs]);

  const tabOptions: TabOption<OtcReviewTab>[] = useMemo(
    () => [
      {
        value: 'pending',
        label: 'Pending Review',
        count: pendingLogs.length,
        badgeVariant: pendingLogs.length > 0 ? 'warning' : 'neutral',
        testID: 'otc-tab-pending',
      },
      {
        value: 'flagged',
        label: 'Flagged Follow-Up',
        count: flaggedLogs.length,
        badgeVariant: 'warning',
        testID: 'otc-tab-flagged',
      },
      {
        value: 'reviewed',
        label: 'Reviewed',
        count: reviewedLogs.length,
        testID: 'otc-tab-reviewed',
      },
    ],
    [pendingLogs.length, flaggedLogs.length, reviewedLogs.length],
  );

  const notifyParentOfCurrentLists = useCallback(
    (
      nextPending: ClinicDispensingLogRecord[],
      nextFlagged: ClinicDispensingLogRecord[],
      nextReviewed: ClinicDispensingLogRecord[],
    ) => {
      onListsUpdatedRef.current?.({
        pendingLogs: nextPending,
        flaggedLogs: nextFlagged,
        reviewedLogs: nextReviewed,
        source: 'mutation',
      });
    },
    [],
  );

  const clearTargetFlagState = useCallback((targetKey: string) => {
    setFlagOpenByTarget((prev) => {
      if (!prev[targetKey]) return prev;
      const next = { ...prev };
      delete next[targetKey];
      return next;
    });
    setFlagNoteByTarget((prev) => {
      if (!(targetKey in prev)) return prev;
      const next = { ...prev };
      delete next[targetKey];
      return next;
    });
    setFlagErrorByTarget((prev) => {
      if (!(targetKey in prev)) return prev;
      const next = { ...prev };
      delete next[targetKey];
      return next;
    });
  }, []);

  const clearVisitOptionalState = useCallback((groupKey: string) => {
    setVisitOptionalNotes((prev) => {
      if (!(groupKey in prev)) return prev;
      const next = { ...prev };
      delete next[groupKey];
      return next;
    });
    setExpandedDetailsByGroup((prev) => {
      if (!prev[groupKey]) return prev;
      const next = { ...prev };
      delete next[groupKey];
      return next;
    });
  }, []);

  const openFlagPanel = useCallback((targetKey: string) => {
    setFlagOpenByTarget((prev) => ({ ...prev, [targetKey]: true }));
    setFlagErrorByTarget((prev) => {
      if (!prev[targetKey]) return prev;
      const next = { ...prev };
      delete next[targetKey];
      return next;
    });
    setTimeout(() => {
      flagInputRefs.current[targetKey]?.focus?.();
    }, 60);
  }, []);

  const openResolvePanel = useCallback((logId: string) => {
    setResolveOpenById((prev) => ({ ...prev, [logId]: true }));
    setResolveErrorById((prev) => {
      if (!prev[logId]) return prev;
      const next = { ...prev };
      delete next[logId];
      return next;
    });
    setTimeout(() => {
      resolveInputRefs.current[logId]?.focus?.();
    }, 60);
  }, []);

  const handleApproveVisit = useCallback(
    async (group: OtcDispensingVisitGroup) => {
      const actionKey = `visit:${group.groupKey}:approve`;
      await runAction(actionKey, async () => {
        const optionalNote = (visitOptionalNotes[group.groupKey] || '').trim() || undefined;
        let updatedRecords: ClinicDispensingLogRecord[] = [];

        if (group.logs.length > 1) {
          const [res, err] = await clinicService.reviewDispensingLogsBatch({
            logIds: group.logs.map((l) => l.id),
            reviewNotes: optionalNote,
            interventionFlagged: false,
          });
          if (err) {
            notify.error(err.message || 'Could not approve dispensed items for this visit.');
            return;
          }
          updatedRecords = res ?? [];
        } else {
          const singleLog = group.logs[0];
          const [res, err] = await clinicService.reviewDispensingLog(singleLog.id, {
            reviewNotes: optionalNote,
            interventionFlagged: false,
          });
          if (err) {
            notify.error(err.message || 'Could not mark dispensing record as reviewed.');
            return;
          }
          if (res) updatedRecords = [res];
        }

        const handledIds = new Set(group.logs.map((l) => l.id));
        const nextPending = pendingLogs.filter((l) => !handledIds.has(l.id));
        const nextReviewed = [
          ...updatedRecords,
          ...reviewedLogs.filter((l) => !handledIds.has(l.id)),
        ];

        setPendingLogs(nextPending);
        setReviewedLogs(nextReviewed);
        clearVisitOptionalState(group.groupKey);
        clearTargetFlagState(`visit:${group.groupKey}`);
        for (const item of group.logs) {
          clearTargetFlagState(`item:${item.id}`);
        }

        notify.success(
          group.logs.length > 1
            ? `Approved ${group.logs.length} dispensed items for ${group.patientName}.`
            : `Marked OTC dispensing for ${group.patientName} as reviewed.`,
        );
        notifyParentOfCurrentLists(nextPending, flaggedLogs, nextReviewed);
      });
    },
    [
      runAction,
      visitOptionalNotes,
      pendingLogs,
      flaggedLogs,
      reviewedLogs,
      clearVisitOptionalState,
      clearTargetFlagState,
      notifyParentOfCurrentLists,
    ],
  );

  const handleConfirmFlagVisit = useCallback(
    async (group: OtcDispensingVisitGroup) => {
      const targetKey = `visit:${group.groupKey}`;
      const rawNote = flagNoteByTarget[targetKey] || '';
      const validationError = validateClinicalNoteRequired(rawNote, 'flag');
      if (validationError) {
        setFlagErrorByTarget((prev) => ({ ...prev, [targetKey]: validationError }));
        flagInputRefs.current[targetKey]?.focus?.();
        return;
      }

      const trimmedNote = rawNote.trim();
      const actionKey = `visit:${group.groupKey}:flag`;
      await runAction(actionKey, async () => {
        let updatedRecords: ClinicDispensingLogRecord[] = [];
        if (group.logs.length > 1) {
          const [res, err] = await clinicService.reviewDispensingLogsBatch({
            logIds: group.logs.map((l) => l.id),
            reviewNotes: trimmedNote,
            interventionFlagged: true,
          });
          if (err) {
            notify.error(err.message || 'Could not flag visit for clinical follow-up.');
            return;
          }
          updatedRecords = res ?? [];
        } else {
          const singleLog = group.logs[0];
          const [res, err] = await clinicService.reviewDispensingLog(singleLog.id, {
            reviewNotes: trimmedNote,
            interventionFlagged: true,
          });
          if (err) {
            notify.error(err.message || 'Could not flag item for clinical follow-up.');
            return;
          }
          if (res) updatedRecords = [res];
        }

        const handledIds = new Set(group.logs.map((l) => l.id));
        const nextPending = pendingLogs.filter((l) => !handledIds.has(l.id));
        const nextFlagged = [
          ...updatedRecords,
          ...flaggedLogs.filter((l) => !handledIds.has(l.id)),
        ];

        setPendingLogs(nextPending);
        setFlaggedLogs(nextFlagged);
        clearVisitOptionalState(group.groupKey);
        clearTargetFlagState(targetKey);
        for (const item of group.logs) {
          clearTargetFlagState(`item:${item.id}`);
        }

        notify.success(`Follow-up flagged for ${group.patientName}.`);
        notifyParentOfCurrentLists(nextPending, nextFlagged, reviewedLogs);
      });
    },
    [
      flagNoteByTarget,
      runAction,
      pendingLogs,
      flaggedLogs,
      reviewedLogs,
      clearVisitOptionalState,
      clearTargetFlagState,
      notifyParentOfCurrentLists,
    ],
  );

  const handleApproveSingleItem = useCallback(
    async (log: ClinicDispensingLogRecord, groupKey: string) => {
      const actionKey = `item:${log.id}:approve`;
      await runAction(actionKey, async () => {
        const optionalNote = (visitOptionalNotes[groupKey] || '').trim() || undefined;
        const [res, err] = await clinicService.reviewDispensingLog(log.id, {
          reviewNotes: optionalNote,
          interventionFlagged: false,
        });
        if (err) {
          notify.error(err.message || 'Could not mark item as reviewed.');
          return;
        }
        const nextPending = pendingLogs.filter((l) => l.id !== log.id);
        const nextReviewed = res
          ? [res, ...reviewedLogs.filter((l) => l.id !== log.id)]
          : reviewedLogs;

        setPendingLogs(nextPending);
        setReviewedLogs(nextReviewed);
        clearTargetFlagState(`item:${log.id}`);
        notify.success(`Marked ${log.itemName} for ${log.patientName} as reviewed.`);
        notifyParentOfCurrentLists(nextPending, flaggedLogs, nextReviewed);
      });
    },
    [
      runAction,
      visitOptionalNotes,
      pendingLogs,
      flaggedLogs,
      reviewedLogs,
      clearTargetFlagState,
      notifyParentOfCurrentLists,
    ],
  );

  const handleConfirmFlagSingleItem = useCallback(
    async (log: ClinicDispensingLogRecord) => {
      const targetKey = `item:${log.id}`;
      const rawNote = flagNoteByTarget[targetKey] || '';
      const validationError = validateClinicalNoteRequired(rawNote, 'flag');
      if (validationError) {
        setFlagErrorByTarget((prev) => ({ ...prev, [targetKey]: validationError }));
        flagInputRefs.current[targetKey]?.focus?.();
        return;
      }

      const actionKey = `item:${log.id}:flag`;
      await runAction(actionKey, async () => {
        const [res, err] = await clinicService.reviewDispensingLog(log.id, {
          reviewNotes: rawNote.trim(),
          interventionFlagged: true,
        });
        if (err) {
          notify.error(err.message || 'Could not flag item for follow-up.');
          return;
        }
        const nextPending = pendingLogs.filter((l) => l.id !== log.id);
        const nextFlagged = res
          ? [res, ...flaggedLogs.filter((l) => l.id !== log.id)]
          : flaggedLogs;

        setPendingLogs(nextPending);
        setFlaggedLogs(nextFlagged);
        clearTargetFlagState(targetKey);
        notify.success(`Follow-up flagged for ${log.itemName} (${log.patientName}).`);
        notifyParentOfCurrentLists(nextPending, nextFlagged, reviewedLogs);
      });
    },
    [
      flagNoteByTarget,
      runAction,
      pendingLogs,
      flaggedLogs,
      reviewedLogs,
      clearTargetFlagState,
      notifyParentOfCurrentLists,
    ],
  );

  const handleConfirmResolveIntervention = useCallback(
    async (log: ClinicDispensingLogRecord) => {
      const rawNote = resolveNoteById[log.id] || '';
      const validationError = validateClinicalNoteRequired(rawNote, 'resolve');
      if (validationError) {
        setResolveErrorById((prev) => ({ ...prev, [log.id]: validationError }));
        resolveInputRefs.current[log.id]?.focus?.();
        return;
      }

      const actionKey = `resolve:${log.id}`;
      await runAction(actionKey, async () => {
        const [res, err] = await clinicService.resolveDispensingIntervention(log.id, {
          resolutionNotes: rawNote.trim(),
        });
        if (err) {
          notify.error(err.message || 'Could not mark follow-up as resolved.');
          return;
        }

        const nextFlagged = flaggedLogs.filter((l) => l.id !== log.id);
        const nextReviewed = res
          ? [res, ...reviewedLogs.filter((l) => l.id !== log.id)]
          : reviewedLogs;

        setFlaggedLogs(nextFlagged);
        setReviewedLogs(nextReviewed);
        setResolveOpenById((prev) => {
          const next = { ...prev };
          delete next[log.id];
          return next;
        });
        setResolveNoteById((prev) => {
          const next = { ...prev };
          delete next[log.id];
          return next;
        });
        setResolveErrorById((prev) => {
          const next = { ...prev };
          delete next[log.id];
          return next;
        });

        notify.success(`Follow-up resolved for ${log.patientName}.`);
        notifyParentOfCurrentLists(pendingLogs, nextFlagged, nextReviewed);
      });
    },
    [
      resolveNoteById,
      runAction,
      pendingLogs,
      flaggedLogs,
      reviewedLogs,
      notifyParentOfCurrentLists,
    ],
  );

  const renderPendingTab = () => {
    if (pendingGroups.length === 0) {
      return (
        <EmptyState
          icon="checkCircle"
          title="No pending OTC dispensing records"
          description="Routine OTC medicines and supplies logged during nurse vitals checks will appear here for review."
        />
      );
    }

    return (
      <View style={styles.listStack}>
        {pendingGroups.map((group) => {
          const visitTargetKey = `visit:${group.groupKey}`;
          const isApprovingVisit = isBusy(`visit:${group.groupKey}:approve`);
          const isFlaggingVisit = isBusy(`visit:${group.groupKey}:flag`);
          const isAnyItemBusy = group.logs.some(
            (l) => isBusy(`item:${l.id}:approve`) || isBusy(`item:${l.id}:flag`),
          );
          const isVisitBusy = isApprovingVisit || isFlaggingVisit || isAnyItemBusy;
          const isDetailsExpanded = Boolean(expandedDetailsByGroup[group.groupKey]);
          const isVisitFlagOpen = Boolean(flagOpenByTarget[visitTargetKey]);
          const isMultiItem = group.logs.length > 1;

          return (
            <View
              key={group.groupKey}
              style={styles.visitCard}
              testID={`otc-visit-card-${group.groupKey}`}
            >
              {/* Visit header */}
              <View style={styles.cardHeaderRow}>
                <View style={styles.patientIdentityGroup}>
                  <Badge
                    label={group.queueNumber || 'Visit'}
                    variant="primary"
                    size="xs"
                  />
                  <ThemedText
                    variant="bodyBold"
                    color={theme.colors.text}
                    truncate
                    style={styles.patientNameText}
                  >
                    {group.patientName}
                  </ThemedText>
                </View>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {formatTimestamp(group.dispensedAt)}
                </ThemedText>
              </View>

              {/* Context strip shown ONCE per visit */}
              <View style={styles.contextStrip}>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Logged by {group.dispensedByStaffName} · {group.dispensedByRole}
                </ThemedText>

                {group.chiefComplaint ? (
                  <ThemedText variant="small" color={theme.colors.text}>
                    <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                      Chief Complaint:{' '}
                    </ThemedText>
                    {group.chiefComplaint}
                  </ThemedText>
                ) : null}

                {group.vitalsSummary ? (
                  <View style={styles.inlineIconRow}>
                    <Icon
                      name="heartPulse"
                      size={theme.sizes.iconSm - 2}
                      color={theme.colors.primaryDark}
                    />
                    <ThemedText
                      variant="caption"
                      color={theme.colors.primaryDark}
                      style={styles.flexShrinkText}
                    >
                      {group.vitalsSummary}
                    </ThemedText>
                  </View>
                ) : null}

                {group.preAssessmentNotes ? (
                  <View style={styles.noteStack}>
                    <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                      Pre-Assessment Notes:
                    </ThemedText>
                    <MarkdownText size="small" compact color={theme.colors.textSecondary}>
                      {group.preAssessmentNotes}
                    </MarkdownText>
                  </View>
                ) : null}
              </View>

              {/* Clean itemized OTC/supply list */}
              <View style={styles.itemsList}>
                {group.logs.map((log, index) => {
                  const isSupply = isMedicalSupplyCategory(log.itemCategory);
                  const itemDirections = log.directionsOrInstructions?.trim() || null;
                  const homeInstructionsText =
                    log.homeInstructions?.trim() &&
                    log.homeInstructions.trim() !== itemDirections
                      ? log.homeInstructions.trim()
                      : null;

                  return (
                    <View
                      key={log.id}
                      style={[styles.itemRow, index > 0 && styles.itemRowDivider]}
                    >
                      <View style={styles.itemHeaderRow}>
                        <ThemedText
                          variant="smallBold"
                          color={theme.colors.text}
                          style={styles.itemTitleText}
                        >
                          {formatOtcItemHeadline(log)}
                        </ThemedText>
                        <Badge
                          label={isSupply ? 'Medical Supply' : 'OTC Medicine'}
                          variant={isSupply ? 'info' : 'neutral'}
                          size="xs"
                        />
                      </View>
                      {itemDirections ? (
                        <MarkdownText size="small" compact color={theme.colors.textSecondary}>
                          {itemDirections}
                        </MarkdownText>
                      ) : null}
                      {homeInstructionsText ? (
                        <MarkdownText size="small" compact color={theme.colors.textSecondary}>
                          {homeInstructionsText}
                        </MarkdownText>
                      ) : null}
                    </View>
                  );
                })}
              </View>

              {/* Optional note + per-item override collapsible (reviewers only) */}
              {canReview ? (
                <View style={styles.expandableBlock}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isDetailsExpanded }}
                    onPress={() =>
                      setExpandedDetailsByGroup((prev) => ({
                        ...prev,
                        [group.groupKey]: !prev[group.groupKey],
                      }))
                    }
                    style={styles.expandToggle}
                    testID={`otc-expand-details-${group.groupKey}`}
                  >
                    <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                      {isMultiItem
                        ? 'Add note or review individual items'
                        : 'Add optional review note'}
                    </ThemedText>
                    <RotatingChevron
                      rotated={isDetailsExpanded}
                      size={theme.sizes.iconSm - 2}
                      color={theme.colors.primaryDark}
                    />
                  </Pressable>

                  <CollapsibleSection expanded={isDetailsExpanded} innerStyle={styles.collapsibleInner}>
                    <Input
                      multiline
                      numberOfLines={2}
                      label="Physician review note (optional)"
                      placeholder="e.g. Appropriate symptomatic relief; return if symptoms persist..."
                      value={visitOptionalNotes[group.groupKey] || ''}
                      onChangeText={(txt) =>
                        setVisitOptionalNotes((prev) => ({ ...prev, [group.groupKey]: txt }))
                      }
                      disabled={isVisitBusy}
                    />

                    {isMultiItem ? (
                      <View style={styles.perItemOverrideBox}>
                        <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                          Individual item actions
                        </ThemedText>
                        {group.logs.map((log) => {
                          const itemTargetKey = `item:${log.id}`;
                          const isItemFlagOpen = Boolean(flagOpenByTarget[itemTargetKey]);
                          const isApprovingItem = isBusy(`item:${log.id}:approve`);
                          const isFlaggingItem = isBusy(`item:${log.id}:flag`);
                          return (
                            <View key={log.id} style={styles.perItemRow}>
                              <View style={styles.perItemHeader}>
                                <ThemedText
                                  variant="captionBold"
                                  color={theme.colors.text}
                                  style={styles.flexShrinkText}
                                >
                                  {formatOtcItemHeadline(log)}
                                </ThemedText>
                                <View style={styles.inlineButtonGroup}>
                                  <Button
                                    title="Flag Item"
                                    variant="secondary"
                                    size="xs"
                                    icon="alert"
                                    disabled={isVisitBusy}
                                    onPress={() => openFlagPanel(itemTargetKey)}
                                  />
                                  <Button
                                    title="Mark Reviewed"
                                    variant="ghost"
                                    size="xs"
                                    icon="check"
                                    loading={isApprovingItem}
                                    disabled={isVisitBusy}
                                    onPress={() => handleApproveSingleItem(log, group.groupKey)}
                                  />
                                </View>
                              </View>

                              <CollapsibleSection expanded={isItemFlagOpen} innerStyle={styles.flagDrawerInner}>
                                <View style={styles.flagCalloutBox}>
                                  <Input
                                    inputRef={(el) => {
                                      flagInputRefs.current[itemTargetKey] = el;
                                    }}
                                    multiline
                                    required
                                    label="Clinical follow-up note"
                                    placeholder="Explain follow-up concern for this specific item..."
                                    value={flagNoteByTarget[itemTargetKey] || ''}
                                    error={flagErrorByTarget[itemTargetKey]}
                                    onChangeText={(txt) => {
                                      setFlagNoteByTarget((prev) => ({ ...prev, [itemTargetKey]: txt }));
                                      if (flagErrorByTarget[itemTargetKey]) {
                                        setFlagErrorByTarget((prev) => {
                                          const next = { ...prev };
                                          delete next[itemTargetKey];
                                          return next;
                                        });
                                      }
                                    }}
                                    disabled={isVisitBusy}
                                  />
                                  <View style={styles.inlineEndActions}>
                                    <Button
                                      title="Cancel"
                                      variant="ghost"
                                      size="xs"
                                      disabled={isVisitBusy}
                                      onPress={() => clearTargetFlagState(itemTargetKey)}
                                    />
                                    <Button
                                      title="Confirm Item Flag"
                                      variant="danger"
                                      size="xs"
                                      icon="alert"
                                      loading={isFlaggingItem}
                                      disabled={isVisitBusy}
                                      onPress={() => handleConfirmFlagSingleItem(log)}
                                    />
                                  </View>
                                </View>
                              </CollapsibleSection>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                  </CollapsibleSection>
                </View>
              ) : null}

              {/* Visit-level Flag Follow-Up drawer */}
              {canReview ? (
                <CollapsibleSection expanded={isVisitFlagOpen} innerStyle={styles.flagDrawerInner}>
                  <View style={styles.flagCalloutBox}>
                    <Input
                      inputRef={(el) => {
                        flagInputRefs.current[visitTargetKey] = el;
                      }}
                      multiline
                      required
                      label="Clinical follow-up note"
                      placeholder="Specify why follow-up is needed (e.g. recall patient for physician evaluation if fever persists)..."
                      value={flagNoteByTarget[visitTargetKey] || ''}
                      error={flagErrorByTarget[visitTargetKey]}
                      onChangeText={(txt) => {
                        setFlagNoteByTarget((prev) => ({ ...prev, [visitTargetKey]: txt }));
                        if (flagErrorByTarget[visitTargetKey]) {
                          setFlagErrorByTarget((prev) => {
                            const next = { ...prev };
                            delete next[visitTargetKey];
                            return next;
                          });
                        }
                      }}
                      disabled={isVisitBusy}
                      testID={`otc-flag-note-input-${group.groupKey}`}
                    />
                    <View style={styles.inlineEndActions}>
                      <Button
                        title="Cancel"
                        variant="ghost"
                        size="sm"
                        disabled={isVisitBusy}
                        onPress={() => clearTargetFlagState(visitTargetKey)}
                      />
                      <Button
                        title="Submit Follow-Up Flag"
                        variant="danger"
                        size="sm"
                        icon="alert"
                        loading={isFlaggingVisit}
                        disabled={isVisitBusy}
                        onPress={() => handleConfirmFlagVisit(group)}
                        testID={`otc-confirm-flag-${group.groupKey}`}
                      />
                    </View>
                  </View>
                </CollapsibleSection>
              ) : null}

              {/* Card footer */}
              <View style={styles.cardFooterRow}>
                {canReview ? (
                  <>
                    <Button
                      title="Open Chart"
                      variant="ghost"
                      size="sm"
                      icon="arrowUpRight"
                      onPress={() => onOpenPatientChart(group.patientId)}
                      testID={`otc-open-chart-${group.groupKey}`}
                    />
                    <View style={styles.inlineButtonGroup}>
                      <Button
                        title="Flag Follow-Up"
                        variant="secondary"
                        size="sm"
                        icon="alert"
                        disabled={isVisitBusy}
                        onPress={() =>
                          isVisitFlagOpen
                            ? clearTargetFlagState(visitTargetKey)
                            : openFlagPanel(visitTargetKey)
                        }
                        testID={`otc-flag-btn-${group.groupKey}`}
                      />
                      <Button
                        title={isMultiItem ? `Approve Visit (${group.logs.length})` : 'Mark Reviewed'}
                        variant="primary"
                        size="sm"
                        icon="check"
                        loading={isApprovingVisit}
                        disabled={isVisitBusy}
                        onPress={() => handleApproveVisit(group)}
                        testID={`otc-approve-btn-${group.groupKey}`}
                      />
                    </View>
                  </>
                ) : (
                  <>
                    <View style={styles.readOnlyStatusWrap}>
                      <Badge label="Awaiting Physician Review" variant="warning" size="sm" />
                    </View>
                    <Button
                      title="Open Chart"
                      variant="ghost"
                      size="sm"
                      icon="arrowUpRight"
                      onPress={() => onOpenPatientChart(group.patientId)}
                      testID={`otc-open-chart-${group.groupKey}`}
                    />
                  </>
                )}
              </View>
            </View>
          );
        })}
      </View>
    );
  };

  const renderFlaggedTab = () => {
    if (flaggedLogs.length === 0) {
      return (
        <EmptyState
          icon="shieldCheck"
          title="No open follow-up flags"
          description="Flagged OTC dispensing records requiring clinical follow-up will appear here until resolved."
        />
      );
    }

    return (
      <View style={styles.listStack}>
        {flaggedLogs.map((log) => {
          const isSupply = isMedicalSupplyCategory(log.itemCategory);
          const isResolveOpen = Boolean(resolveOpenById[log.id]);
          const isResolving = isBusy(`resolve:${log.id}`);

          return (
            <View
              key={log.id}
              style={[styles.visitCard, styles.flaggedCard]}
              testID={`otc-flagged-card-${log.id}`}
            >
              <View style={styles.cardHeaderRow}>
                <View style={styles.patientIdentityGroup}>
                  <Badge label={log.queueNumber || 'Visit'} variant="primary" size="xs" />
                  <ThemedText
                    variant="bodyBold"
                    color={theme.colors.text}
                    truncate
                    style={styles.patientNameText}
                  >
                    {log.patientName}
                  </ThemedText>
                  <Badge label="Follow-Up Open" variant="emergency" size="xs" />
                </View>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {formatTimestamp(log.dispensedAt)}
                </ThemedText>
              </View>

              <View style={styles.itemHeaderRow}>
                <ThemedText variant="smallBold" color={theme.colors.text} style={styles.itemTitleText}>
                  {formatOtcItemHeadline(log)}
                </ThemedText>
                <Badge
                  label={isSupply ? 'Medical Supply' : 'OTC Medicine'}
                  variant={isSupply ? 'info' : 'neutral'}
                  size="xs"
                />
              </View>

              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Logged by {log.dispensedByStaffName} · {log.dispensedByRole}
                {log.chiefComplaint ? ` · CC: ${log.chiefComplaint}` : ''}
              </ThemedText>

              {/* Amber warning callout with physician follow-up note */}
              <View style={styles.warningCallout}>
                <View style={styles.inlineIconRow}>
                  <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                  <ThemedText variant="captionBold" color={theme.colors.warningText} style={styles.flexShrinkText}>
                    Flagged by {log.reviewedByDoctorName || 'Attending Physician'}
                    {log.reviewedAt ? ` · ${formatTimestamp(log.reviewedAt)}` : ''}
                  </ThemedText>
                </View>
                <ThemedText variant="small" color={theme.colors.text}>
                  {log.doctorReviewNotes || 'Clinical follow-up requested by reviewing physician.'}
                </ThemedText>
              </View>

              {canReview ? (
                <CollapsibleSection expanded={isResolveOpen} innerStyle={styles.flagDrawerInner}>
                  <View style={styles.resolveDrawerBox}>
                    <Input
                      inputRef={(el) => {
                        resolveInputRefs.current[log.id] = el;
                      }}
                      multiline
                      required
                      label="Resolution note"
                      placeholder="Document follow-up call, patient reassessment, or closure outcome..."
                      value={resolveNoteById[log.id] || ''}
                      error={resolveErrorById[log.id]}
                      onChangeText={(txt) => {
                        setResolveNoteById((prev) => ({ ...prev, [log.id]: txt }));
                        if (resolveErrorById[log.id]) {
                          setResolveErrorById((prev) => {
                            const next = { ...prev };
                            delete next[log.id];
                            return next;
                          });
                        }
                      }}
                      disabled={isResolving}
                      testID={`otc-resolve-note-input-${log.id}`}
                    />
                    <View style={styles.inlineEndActions}>
                      <Button
                        title="Cancel"
                        variant="ghost"
                        size="sm"
                        disabled={isResolving}
                        onPress={() =>
                          setResolveOpenById((prev) => {
                            const next = { ...prev };
                            delete next[log.id];
                            return next;
                          })
                        }
                      />
                      <Button
                        title="Confirm Resolution"
                        variant="success"
                        size="sm"
                        icon="check"
                        loading={isResolving}
                        disabled={isResolving}
                        onPress={() => handleConfirmResolveIntervention(log)}
                        testID={`otc-confirm-resolve-${log.id}`}
                      />
                    </View>
                  </View>
                </CollapsibleSection>
              ) : null}

              <View style={styles.cardFooterRow}>
                <Button
                  title="Open Chart"
                  variant="ghost"
                  size="sm"
                  icon="arrowUpRight"
                  onPress={() => onOpenPatientChart(log.patientId)}
                />
                {canReview ? (
                  <Button
                    title="Mark Follow-Up Resolved"
                    variant="primary"
                    size="sm"
                    icon="checkCircle"
                    disabled={isResolving}
                    onPress={() =>
                      isResolveOpen
                        ? setResolveOpenById((prev) => {
                            const next = { ...prev };
                            delete next[log.id];
                            return next;
                          })
                        : openResolvePanel(log.id)
                    }
                    testID={`otc-resolve-btn-${log.id}`}
                  />
                ) : (
                  <Badge label="Awaiting Follow-Up Closure" variant="warning" size="sm" />
                )}
              </View>
            </View>
          );
        })}
      </View>
    );
  };

  const renderReviewedTab = () => {
    if (reviewedLogs.length === 0) {
      return (
        <EmptyState
          icon="clipboardCheck"
          title="No reviewed OTC records yet"
          description="Signed-off and resolved nurse dispensing records will appear here."
        />
      );
    }

    return (
      <View style={styles.listStack}>
        {reviewedLogs.map((log) => {
          const isSupply = isMedicalSupplyCategory(log.itemCategory);
          const wasFlagResolved = Boolean(log.interventionFlagged && log.interventionResolvedAt);

          return (
            <View
              key={log.id}
              style={styles.visitCard}
              testID={`otc-reviewed-card-${log.id}`}
            >
              <View style={styles.cardHeaderRow}>
                <View style={styles.patientIdentityGroup}>
                  <Badge label={log.queueNumber || 'Visit'} variant="primary" size="xs" />
                  <ThemedText
                    variant="bodyBold"
                    color={theme.colors.text}
                    truncate
                    style={styles.patientNameText}
                  >
                    {log.patientName}
                  </ThemedText>
                  <Badge
                    label={wasFlagResolved ? 'Follow-Up Resolved' : 'Reviewed'}
                    variant="success"
                    size="xs"
                  />
                </View>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {formatTimestamp(log.dispensedAt)}
                </ThemedText>
              </View>

              <View style={styles.itemHeaderRow}>
                <ThemedText variant="smallBold" color={theme.colors.text} style={styles.itemTitleText}>
                  {formatOtcItemHeadline(log)}
                </ThemedText>
                <Badge
                  label={isSupply ? 'Medical Supply' : 'OTC Medicine'}
                  variant={isSupply ? 'info' : 'neutral'}
                  size="xs"
                />
              </View>

              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Logged by {log.dispensedByStaffName} · {log.dispensedByRole}
                {log.chiefComplaint ? ` · CC: ${log.chiefComplaint}` : ''}
              </ThemedText>

              <View style={styles.reviewedSummaryStrip}>
                <View style={styles.inlineIconRow}>
                  <Icon
                    name="checkCircle"
                    size={theme.sizes.iconSm - 2}
                    color={theme.colors.successText}
                  />
                  <ThemedText variant="captionBold" color={theme.colors.successText} style={styles.flexShrinkText}>
                    Reviewed by {log.reviewedByDoctorName || 'Attending Physician'}
                    {log.reviewedAt ? ` · ${formatTimestamp(log.reviewedAt)}` : ''}
                  </ThemedText>
                </View>

                {log.doctorReviewNotes ? (
                  <ThemedText variant="caption" color={theme.colors.text}>
                    Review note: {log.doctorReviewNotes}
                  </ThemedText>
                ) : null}

                {wasFlagResolved ? (
                  <View style={styles.resolutionSummaryBox}>
                    <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                      Follow-up resolved by {log.interventionResolvedByName || 'Clinician'}
                      {log.interventionResolvedAt
                        ? ` · ${formatTimestamp(log.interventionResolvedAt)}`
                        : ''}
                    </ThemedText>
                    {log.interventionResolutionNotes ? (
                      <ThemedText variant="caption" color={theme.colors.text}>
                        {log.interventionResolutionNotes}
                      </ThemedText>
                    ) : null}
                  </View>
                ) : null}
              </View>

              <View style={styles.reviewedFooterRow}>
                <Button
                  title="Open Chart"
                  variant="ghost"
                  size="xs"
                  icon="arrowUpRight"
                  onPress={() => onOpenPatientChart(log.patientId)}
                />
              </View>
            </View>
          );
        })}
      </View>
    );
  };

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      ariaLabel="Nurse OTC & Supply Dispensing Review"
      maxWidth={780}
      headerContent={
        <View style={styles.modalHeaderRow}>
          <View style={styles.modalHeaderTitles}>
            <ThemedText variant="title" color={theme.colors.text}>
              Nurse OTC &amp; Supply Dispensing
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textMuted}>
              Review routine OTC medicines and supplies logged during nurse vitals checks.
            </ThemedText>
          </View>
          <Button
            variant="ghost"
            size="xs"
            icon="refresh"
            iconOnly
            tooltip="Refresh dispensing records"
            accessibilityLabel="Refresh dispensing records"
            loading={isRefreshing}
            disabled={isRefreshing || isInitialLoading}
            onPress={() => fetchAllLists('manual')}
            testID="otc-modal-refresh-btn"
          />
        </View>
      }
      footer={
        <View style={styles.modalFooter}>
          <Button title="Close" variant="secondary" size="sm" onPress={onClose} />
        </View>
      }
    >
      <View style={styles.modalBodyStack}>
        <Tabs<OtcReviewTab>
          variant="underline"
          size="sm"
          accessibilityLabel="OTC dispensing review tabs"
          value={activeTab}
          onChange={setActiveTab}
          options={tabOptions}
        />

        {isInitialLoading ? (
          <SkeletonList rows={3} />
        ) : loadError ? (
          <ErrorState
            title="Could not load dispensing logs"
            message={loadError}
            onRetry={() => fetchAllLists('open')}
          />
        ) : (
          <AnimatedChartPanel key={activeTab} style={styles.tabPanel}>
            {activeTab === 'pending' && renderPendingTab()}
            {activeTab === 'flagged' && renderFlaggedTab()}
            {activeTab === 'reviewed' && renderReviewedTab()}
          </AnimatedChartPanel>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  modalHeaderTitles: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  modalBodyStack: {
    gap: theme.spacing.md,
  },
  tabPanel: {
    gap: theme.spacing.md,
  },
  listStack: {
    gap: theme.spacing.md,
  },
  visitCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.sm,
  },
  flaggedCard: {
    borderColor: theme.colors.warningBorder,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  patientIdentityGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  patientNameText: {
    flexShrink: 1,
  },
  contextStrip: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  noteStack: {
    gap: theme.spacing.xs,
  },
  inlineIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    minWidth: 0,
  },
  flexShrinkText: {
    flex: 1,
    minWidth: 0,
  },
  itemsList: {
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
    paddingHorizontal: theme.spacing.sm,
  },
  itemRow: {
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  itemRowDivider: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  itemTitleText: {
    flexShrink: 1,
    minWidth: 0,
  },
  expandableBlock: {
    gap: theme.spacing.xs,
  },
  expandToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  collapsibleInner: {
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
  },
  perItemOverrideBox: {
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  perItemRow: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  perItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  flagDrawerInner: {
    paddingTop: theme.spacing.xs,
  },
  flagCalloutBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    gap: theme.spacing.sm,
  },
  warningCallout: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    gap: theme.spacing.xs,
  },
  resolveDrawerBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  reviewedSummaryStrip: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    gap: theme.spacing.xs,
  },
  resolutionSummaryBox: {
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.successBorder,
    gap: theme.spacing.xs,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  reviewedFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  readOnlyStatusWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  inlineButtonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  inlineEndActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
});
