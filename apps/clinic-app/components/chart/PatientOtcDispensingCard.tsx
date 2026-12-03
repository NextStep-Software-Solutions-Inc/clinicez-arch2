import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Badge,
  Button,
  CollapsibleSection,
  Icon,
  Input,
  ThemedText,
  type BadgeVariant,
} from '@ui';
import MarkdownText from '../ui/MarkdownText';
import { theme } from '@constants/theme';
import { PERMISSIONS } from '@constants/permissions';
import { useAuth, usePermission } from '@context/AuthContext';
import { useClinic } from '@context/ClinicContext';
import { useStaff } from '@context/StaffContext';
import { notify } from '@utils/feedback';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import {
  clinicService,
  formatClinicDate,
  formatClinicTime,
  type ClinicDispensingLogRecord,
  type TriageVitals,
} from '../../services/clinicService';
import {
  formatOtcItemHeadline,
  isMedicalSupplyCategory,
  isOtcInterventionOpen,
  validateClinicalNoteRequired,
} from '../dashboard/OtcDispensingReviewModal';

export interface PatientChartDispensedEntry {
  log: ClinicDispensingLogRecord;
  vitalsRecordedAt: string;
  nurseName: string;
  chiefComplaint: string | null;
  homeInstructions: string | null;
}

export type PatientOtcDispenseStatus =
  | 'pending'
  | 'flagged'
  | 'resolved'
  | 'reviewed';

export function resolvePatientOtcStatus(
  log: ClinicDispensingLogRecord,
): { status: PatientOtcDispenseStatus; label: string; variant: BadgeVariant } {
  if (isOtcInterventionOpen(log)) {
    return { status: 'flagged', label: 'Follow-Up Flagged', variant: 'emergency' };
  }
  if (log.interventionFlagged && log.interventionResolvedAt) {
    return { status: 'resolved', label: 'Follow-Up Resolved', variant: 'success' };
  }
  if (log.reviewedAt || log.isDoctorReviewed || !log.requiresDoctorReview) {
    return { status: 'reviewed', label: 'Reviewed', variant: 'success' };
  }
  return { status: 'pending', label: 'Pending MD Review', variant: 'warning' };
}

export function extractPatientOtcDispensingEntries(
  vitalsHistory?: TriageVitals[] | null,
): PatientChartDispensedEntry[] {
  if (!vitalsHistory || vitalsHistory.length === 0) {
    return [];
  }

  const seenIds = new Set<string>();
  const collected: PatientChartDispensedEntry[] = [];

  for (const vitals of vitalsHistory) {
    const items = vitals.dispensedItems;
    if (!items || items.length === 0) continue;

    for (const log of items) {
      if (!log || !log.id || seenIds.has(log.id)) continue;
      seenIds.add(log.id);
      collected.push({
        log,
        vitalsRecordedAt: log.dispensedAt || vitals.recordedAt,
        nurseName: log.dispensedByStaffName || vitals.recordedByNurseName || 'Clinic Nurse',
        chiefComplaint: log.chiefComplaint?.trim() || vitals.chiefComplaint?.trim() || null,
        homeInstructions: log.homeInstructions?.trim() || vitals.homeInstructions?.trim() || null,
      });
    }
  }

  collected.sort((a, b) => (b.vitalsRecordedAt || '').localeCompare(a.vitalsRecordedAt || ''));
  return collected;
}

export interface PatientOtcDispensingCardProps {
  vitalsHistory?: TriageVitals[] | null;
  onRefreshChart?: () => void;
  /** Optional explicit override for permission checks (useful in isolated tests). */
  canReviewOverride?: boolean;
  testID?: string;
}

export default function PatientOtcDispensingCard({
  vitalsHistory,
  onRefreshChart,
  canReviewOverride,
  testID = 'patient-otc-dispensing-card',
}: PatientOtcDispensingCardProps) {
  const { user } = useAuth();
  const { current: currentStaff } = useStaff();
  const canSignConsultations = usePermission(PERMISSIONS.consultationsSign);
  const { dateFormat, timeFormat, timeZoneId } = useClinic();
  const { isBusy, runAction } = useIsolatedActionState();

  const canReviewOtc =
    canReviewOverride ??
    (canSignConsultations &&
      (currentStaff?.role === 'Doctor' ||
        currentStaff?.role === 'Admin' ||
        user?.role === 'Doctor' ||
        user?.role === 'Admin'));

  const [updatedById, setUpdatedById] = useState<Record<string, ClinicDispensingLogRecord>>({});
  const [activeDrawerById, setActiveDrawerById] = useState<Record<string, 'flag' | 'resolve' | null>>({});
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const noteInputRefs = useRef<Record<string, any>>({});

  // Clear local optimistic overrides whenever fresh vitalsHistory arrives from parent refresh
  useEffect(() => {
    setUpdatedById({});
  }, [vitalsHistory]);

  const baseEntries = useMemo(
    () => extractPatientOtcDispensingEntries(vitalsHistory),
    [vitalsHistory],
  );

  const entries = useMemo(
    () =>
      baseEntries.map((entry) => ({
        ...entry,
        log: updatedById[entry.log.id] ? { ...entry.log, ...updatedById[entry.log.id] } : entry.log,
      })),
    [baseEntries, updatedById],
  );

  const summaryCounts = useMemo(() => {
    let pending = 0;
    let flagged = 0;
    for (const entry of entries) {
      const { status } = resolvePatientOtcStatus(entry.log);
      if (status === 'pending') pending += 1;
      else if (status === 'flagged') flagged += 1;
    }
    return { pending, flagged };
  }, [entries]);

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

  const clearDrawerState = useCallback((logId: string) => {
    setActiveDrawerById((prev) => {
      if (!prev[logId]) return prev;
      const next = { ...prev };
      delete next[logId];
      return next;
    });
    setNoteById((prev) => {
      if (!(logId in prev)) return prev;
      const next = { ...prev };
      delete next[logId];
      return next;
    });
    setErrorById((prev) => {
      if (!(logId in prev)) return prev;
      const next = { ...prev };
      delete next[logId];
      return next;
    });
  }, []);

  const openDrawer = useCallback((logId: string, mode: 'flag' | 'resolve') => {
    setActiveDrawerById((prev) => ({ ...prev, [logId]: mode }));
    setErrorById((prev) => {
      if (!prev[logId]) return prev;
      const next = { ...prev };
      delete next[logId];
      return next;
    });
    setTimeout(() => {
      noteInputRefs.current[logId]?.focus?.();
    }, 60);
  }, []);

  const handleMarkReviewed = useCallback(
    async (log: ClinicDispensingLogRecord) => {
      await runAction(`chart-otc:${log.id}:review`, async () => {
        const [updated, err] = await clinicService.reviewDispensingLog(log.id, {
          interventionFlagged: false,
        });
        if (err) {
          notify.error(err.message || 'Could not mark dispensing record as reviewed.');
          return;
        }
        if (updated) {
          setUpdatedById((prev) => ({ ...prev, [log.id]: updated }));
        }
        clearDrawerState(log.id);
        notify.success(`Marked ${log.itemName} as reviewed.`);
        onRefreshChart?.();
      });
    },
    [runAction, clearDrawerState, onRefreshChart],
  );

  const handleConfirmFlag = useCallback(
    async (log: ClinicDispensingLogRecord) => {
      const rawNote = noteById[log.id] || '';
      const validationError = validateClinicalNoteRequired(rawNote, 'flag');
      if (validationError) {
        setErrorById((prev) => ({ ...prev, [log.id]: validationError }));
        noteInputRefs.current[log.id]?.focus?.();
        return;
      }

      await runAction(`chart-otc:${log.id}:flag`, async () => {
        const [updated, err] = await clinicService.reviewDispensingLog(log.id, {
          reviewNotes: rawNote.trim(),
          interventionFlagged: true,
        });
        if (err) {
          notify.error(err.message || 'Could not flag follow-up for this dispensing record.');
          return;
        }
        if (updated) {
          setUpdatedById((prev) => ({ ...prev, [log.id]: updated }));
        }
        clearDrawerState(log.id);
        notify.success(`Follow-up flagged for ${log.itemName}.`);
        onRefreshChart?.();
      });
    },
    [noteById, runAction, clearDrawerState, onRefreshChart],
  );

  const handleConfirmResolve = useCallback(
    async (log: ClinicDispensingLogRecord) => {
      const rawNote = noteById[log.id] || '';
      const validationError = validateClinicalNoteRequired(rawNote, 'resolve');
      if (validationError) {
        setErrorById((prev) => ({ ...prev, [log.id]: validationError }));
        noteInputRefs.current[log.id]?.focus?.();
        return;
      }

      await runAction(`chart-otc:${log.id}:resolve`, async () => {
        const [updated, err] = await clinicService.resolveDispensingIntervention(log.id, {
          resolutionNotes: rawNote.trim(),
        });
        if (err) {
          notify.error(err.message || 'Could not resolve follow-up flag.');
          return;
        }
        if (updated) {
          setUpdatedById((prev) => ({ ...prev, [log.id]: updated }));
        }
        clearDrawerState(log.id);
        notify.success(`Follow-up resolved for ${log.itemName}.`);
        onRefreshChart?.();
      });
    },
    [noteById, runAction, clearDrawerState, onRefreshChart],
  );

  if (entries.length === 0) {
    return null;
  }

  const hasOpenWork = summaryCounts.pending > 0 || summaryCounts.flagged > 0;

  return (
    <View
      style={[styles.card, hasOpenWork && styles.cardAttention]}
      testID={testID}
    >
      <View style={styles.header}>
        <View style={styles.headerTitleGroup}>
          <View style={[styles.headerIconPill, hasOpenWork && styles.headerIconPillWarning]}>
            <Icon
              name="pillBottle"
              size={theme.sizes.iconSm}
              color={hasOpenWork ? theme.colors.warningText : theme.colors.primaryDark}
            />
          </View>
          <ThemedText variant="h3" color={theme.colors.text}>
            Nurse OTC &amp; Supply Dispensing
          </ThemedText>
          {summaryCounts.pending > 0 ? (
            <Badge
              label={`${summaryCounts.pending} pending MD review`}
              variant="warning"
              size="sm"
            />
          ) : null}
          {summaryCounts.flagged > 0 ? (
            <Badge
              label={`${summaryCounts.flagged} follow-up flagged`}
              variant="emergency"
              size="sm"
            />
          ) : null}
          {!hasOpenWork ? (
            <Badge label={`${entries.length} reviewed`} variant="success" size="sm" />
          ) : null}
        </View>
      </View>

      <View style={styles.list}>
        {entries.map((entry) => {
          const { log, nurseName, chiefComplaint, homeInstructions } = entry;
          const statusMeta = resolvePatientOtcStatus(log);
          const isSupply = isMedicalSupplyCategory(log.itemCategory);
          const drawerMode = activeDrawerById[log.id] ?? null;

          const isReviewing = isBusy(`chart-otc:${log.id}:review`);
          const isFlagging = isBusy(`chart-otc:${log.id}:flag`);
          const isResolving = isBusy(`chart-otc:${log.id}:resolve`);
          const isRowBusy = isReviewing || isFlagging || isResolving;

          const itemDirections = log.directionsOrInstructions?.trim() || null;
          const homeInstructionsText =
            homeInstructions && homeInstructions !== itemDirections
              ? homeInstructions
              : null;

          return (
            <View
              key={log.id}
              style={[
                styles.entryCard,
                statusMeta.status === 'flagged' && styles.entryCardFlagged,
              ]}
              testID={`patient-otc-entry-${log.id}`}
            >
              <View style={styles.entryTopRow}>
                <View style={styles.entryTitleRow}>
                  <ThemedText variant="smallBold" color={theme.colors.text} style={styles.flexShrinkText}>
                    {formatOtcItemHeadline(log)}
                  </ThemedText>
                  <Badge
                    label={isSupply ? 'Medical Supply' : 'OTC Medicine'}
                    variant={isSupply ? 'info' : 'neutral'}
                    size="xs"
                  />
                  <Badge
                    label={statusMeta.label}
                    variant={statusMeta.variant}
                    size="xs"
                  />
                </View>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {formatTimestamp(entry.vitalsRecordedAt)}
                </ThemedText>
              </View>

              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Logged by {nurseName}
                {chiefComplaint ? ` · CC: ${chiefComplaint}` : ''}
              </ThemedText>

              {itemDirections ? (
                <MarkdownText size="small" compact color={theme.colors.text}>
                  {itemDirections}
                </MarkdownText>
              ) : null}
              {homeInstructionsText ? (
                <MarkdownText size="small" compact color={theme.colors.text}>
                  {homeInstructionsText}
                </MarkdownText>
              ) : null}

              {statusMeta.status === 'flagged' ? (
                <View style={styles.warningNoteBox}>
                  <ThemedText variant="captionBold" color={theme.colors.warningText}>
                    Follow-up flagged by {log.reviewedByDoctorName || 'Attending Physician'}
                    {log.reviewedAt ? ` · ${formatTimestamp(log.reviewedAt)}` : ''}
                  </ThemedText>
                  {log.doctorReviewNotes ? (
                    <ThemedText variant="caption" color={theme.colors.text}>
                      {log.doctorReviewNotes}
                    </ThemedText>
                  ) : null}
                </View>
              ) : statusMeta.status === 'resolved' ? (
                <View style={styles.reviewedNoteBox}>
                  <ThemedText variant="captionBold" color={theme.colors.successText}>
                    Reviewed by {log.reviewedByDoctorName || 'Attending Physician'} · Follow-up resolved by{' '}
                    {log.interventionResolvedByName || 'Clinician'}
                    {log.interventionResolvedAt
                      ? ` (${formatTimestamp(log.interventionResolvedAt)})`
                      : ''}
                  </ThemedText>
                  {log.doctorReviewNotes ? (
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      Initial flag note: {log.doctorReviewNotes}
                    </ThemedText>
                  ) : null}
                  {log.interventionResolutionNotes ? (
                    <ThemedText variant="caption" color={theme.colors.text}>
                      Resolution: {log.interventionResolutionNotes}
                    </ThemedText>
                  ) : null}
                </View>
              ) : statusMeta.status === 'reviewed' && log.reviewedByDoctorName ? (
                <View style={styles.reviewedNoteBox}>
                  <ThemedText variant="captionBold" color={theme.colors.successText}>
                    Reviewed by {log.reviewedByDoctorName}
                    {log.reviewedAt ? ` · ${formatTimestamp(log.reviewedAt)}` : ''}
                  </ThemedText>
                  {log.doctorReviewNotes ? (
                    <ThemedText variant="caption" color={theme.colors.text}>
                      {log.doctorReviewNotes}
                    </ThemedText>
                  ) : null}
                </View>
              ) : null}

              {/* Inline Flag or Resolve drawer */}
              {canReviewOtc ? (
                <CollapsibleSection expanded={drawerMode !== null} innerStyle={styles.drawerInner}>
                  {drawerMode === 'flag' ? (
                    <View style={styles.warningNoteBox}>
                      <Input
                        inputRef={(el) => {
                          noteInputRefs.current[log.id] = el;
                        }}
                        multiline
                        required
                        label="Clinical follow-up note"
                        placeholder="Document why follow-up is required..."
                        value={noteById[log.id] || ''}
                        error={errorById[log.id]}
                        onChangeText={(txt) => {
                          setNoteById((prev) => ({ ...prev, [log.id]: txt }));
                          if (errorById[log.id]) {
                            setErrorById((prev) => {
                              const next = { ...prev };
                              delete next[log.id];
                              return next;
                            });
                          }
                        }}
                        disabled={isRowBusy}
                      />
                      <View style={styles.inlineEndActions}>
                        <Button
                          title="Cancel"
                          variant="ghost"
                          size="xs"
                          disabled={isRowBusy}
                          onPress={() => clearDrawerState(log.id)}
                        />
                        <Button
                          title="Submit Follow-Up Flag"
                          variant="danger"
                          size="xs"
                          icon="alert"
                          loading={isFlagging}
                          disabled={isRowBusy}
                          onPress={() => handleConfirmFlag(log)}
                        />
                      </View>
                    </View>
                  ) : drawerMode === 'resolve' ? (
                    <View style={styles.resolveDrawerBox}>
                      <Input
                        inputRef={(el) => {
                          noteInputRefs.current[log.id] = el;
                        }}
                        multiline
                        required
                        label="Resolution note"
                        placeholder="Document follow-up outcome..."
                        value={noteById[log.id] || ''}
                        error={errorById[log.id]}
                        onChangeText={(txt) => {
                          setNoteById((prev) => ({ ...prev, [log.id]: txt }));
                          if (errorById[log.id]) {
                            setErrorById((prev) => {
                              const next = { ...prev };
                              delete next[log.id];
                              return next;
                            });
                          }
                        }}
                        disabled={isRowBusy}
                      />
                      <View style={styles.inlineEndActions}>
                        <Button
                          title="Cancel"
                          variant="ghost"
                          size="xs"
                          disabled={isRowBusy}
                          onPress={() => clearDrawerState(log.id)}
                        />
                        <Button
                          title="Confirm Resolution"
                          variant="success"
                          size="xs"
                          icon="check"
                          loading={isResolving}
                          disabled={isRowBusy}
                          onPress={() => handleConfirmResolve(log)}
                        />
                      </View>
                    </View>
                  ) : null}
                </CollapsibleSection>
              ) : null}

              {/* Inline physician review actions */}
              {canReviewOtc && statusMeta.status === 'pending' ? (
                <View style={styles.actionRow}>
                  <Button
                    title="Flag Follow-Up"
                    variant="secondary"
                    size="xs"
                    icon="alert"
                    disabled={isRowBusy}
                    onPress={() =>
                      drawerMode === 'flag' ? clearDrawerState(log.id) : openDrawer(log.id, 'flag')
                    }
                    testID={`chart-otc-flag-btn-${log.id}`}
                  />
                  <Button
                    title="Mark Reviewed"
                    variant="primary"
                    size="xs"
                    icon="check"
                    loading={isReviewing}
                    disabled={isRowBusy}
                    onPress={() => handleMarkReviewed(log)}
                    testID={`chart-otc-review-btn-${log.id}`}
                  />
                </View>
              ) : canReviewOtc && statusMeta.status === 'flagged' ? (
                <View style={styles.actionRow}>
                  <Button
                    title="Resolve Follow-Up"
                    variant="primary"
                    size="xs"
                    icon="checkCircle"
                    disabled={isRowBusy}
                    onPress={() =>
                      drawerMode === 'resolve'
                        ? clearDrawerState(log.id)
                        : openDrawer(log.id, 'resolve')
                    }
                    testID={`chart-otc-resolve-btn-${log.id}`}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    ...theme.shadows.sm,
  },
  cardAttention: {
    borderColor: theme.colors.warningBorder,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingBottom: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flexShrink: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  headerIconPill: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconPillWarning: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  list: {
    gap: theme.spacing.sm,
  },
  entryCard: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  entryCardFlagged: {
    borderColor: theme.colors.warningBorder,
  },
  entryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  entryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flexShrink: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  flexShrinkText: {
    flexShrink: 1,
    minWidth: 0,
  },
  warningNoteBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    gap: theme.spacing.xs,
  },
  reviewedNoteBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    gap: theme.spacing.xs,
  },
  resolveDrawerBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.xs,
  },
  drawerInner: {
    paddingTop: theme.spacing.xs,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
  },
  inlineEndActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
