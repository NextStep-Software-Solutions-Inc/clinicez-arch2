import React, { useEffect, useMemo, useState } from 'react';
import {
  IconAlertTriangle,
  IconClock,
  IconEye,
  IconEyeOff,
  IconGitCompare,
  IconGitMerge,
  IconInfoCircle,
  IconLock,
  IconRefresh,
  IconShieldCheck,
  IconShieldLock,
  IconX,
} from '@tabler/icons-react';
import { Button, Chip, TabButton, TabList, Text } from '@/components/ui';
import type {
  ConflictDetailDto,
  ConflictFieldDiffDto,
  ConflictResolution,
  FieldDecisionChoice,
  FieldTimestampSource,
  MergeFieldsPayload,
  SyncConflictDto,
} from '@/services/v1Sync.service';
import {
  compareConflictTimestamps,
  computePresetFieldDecisions,
  formatConflictRecordStatus,
  formatConflictStatus,
  formatConflictType,
  formatFieldDiffClassification,
  formatRunTimestamp,
  formatTimestampPrecisionSource,
  shortUuid,
  type MergeStrategyPreset,
} from './v1SyncHelpers';

export interface ConflictDiffDrawerProps {
  conflict: SyncConflictDto;
  detail: ConflictDetailDto | null;
  loading: boolean;
  error: string | null;
  busyAction: string | null;
  revealingValues: boolean;
  canRevealBreakGlass: boolean;
  hasVerifiedMfa: boolean;
  disableEscapeClose?: boolean;
  onRetry: () => void;
  onRevealValues: (reason: string) => void;
  onReturnToMasked: () => void;
  onResolve: (conflict: SyncConflictDto, resolution: ConflictResolution) => void;
  onResolveMerge?: (conflict: SyncConflictDto, payload: MergeFieldsPayload) => void;
  onRequestForceV1: (conflict: SyncConflictDto) => void;
  onClose: () => void;
}

function renderFieldPreviewCell(
  field: ConflictFieldDiffDto,
  side: 'v1' | 'v2',
  valuesRevealed: boolean
): React.ReactNode {
  const revealedValue = side === 'v1' ? field.v1Value : field.v2Value;
  const previewValue = side === 'v1' ? field.v1Preview : field.v2Preview;
  const display =
    valuesRevealed && revealedValue !== undefined && revealedValue !== null
      ? revealedValue
      : previewValue;

  if (display === null || display === undefined || display === '') {
    return <span className="italic text-text-muted">— (empty)</span>;
  }

  const isRevealedSensitive =
    valuesRevealed &&
    revealedValue !== undefined &&
    revealedValue !== null &&
    field.sensitivity !== 'SAFE_ENUM_OR_BOOL';

  return (
    <span
      className={`break-words ${
        isRevealedSensitive
          ? 'font-mono text-text bg-amber-500/10 px-1.5 py-0.5 rounded'
          : field.sensitivity === 'SAFE_ENUM_OR_BOOL'
            ? 'font-medium text-text'
            : 'font-mono text-text-secondary'
      }`}
    >
      {display}
    </span>
  );
}

function renderFieldTimestampMeta(
  isoUtc: string | null | undefined,
  source: FieldTimestampSource | null | undefined,
  isNewer: boolean,
  side: 'v1' | 'v2'
): React.ReactNode {
  const ts = formatRunTimestamp(isoUtc);
  if (!ts) return null;
  const precision = formatTimestampPrecisionSource(source);

  return (
    <div
      className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-text-muted"
      data-testid={`field-ts-${side}`}
    >
      <IconClock className="h-3 w-3 shrink-0" />
      <span title={precision ? `${ts.full} — ${precision.tooltip}` : ts.full}>
        {ts.short}
      </span>
      {precision && (
        <span
          className="px-1 py-0.5 rounded border border-border/70 bg-surface-muted/70 text-[9px] font-medium text-text-secondary"
          title={precision.tooltip}
        >
          {precision.shortLabel}
        </span>
      )}
      {isNewer && (
        <Chip tone={side === 'v1' ? 'primary' : 'success'} size="xs">
          Newer
        </Chip>
      )}
    </div>
  );
}

export function ConflictDiffDrawer({
  conflict,
  detail,
  loading,
  error,
  busyAction,
  revealingValues,
  canRevealBreakGlass,
  hasVerifiedMfa,
  disableEscapeClose = false,
  onRetry,
  onRevealValues,
  onReturnToMasked,
  onResolve,
  onResolveMerge,
  onRequestForceV1,
  onClose,
}: ConflictDiffDrawerProps) {
  const [fieldView, setFieldView] = useState<'changed' | 'all'>('changed');
  const [breakGlassFormOpen, setBreakGlassFormOpen] = useState(false);
  const [breakGlassReason, setBreakGlassReason] = useState('');
  const [fieldDecisions, setFieldDecisions] = useState<Record<string, FieldDecisionChoice>>({});
  const [subFieldDecisions, setSubFieldDecisions] = useState<Record<string, FieldDecisionChoice>>(
    {}
  );
  const [activePreset, setActivePreset] = useState<MergeStrategyPreset | 'CUSTOM'>('ALL_V2');

  useEffect(() => {
    setFieldView('changed');
    setBreakGlassFormOpen(false);
    setBreakGlassReason('');
  }, [conflict.id]);

  useEffect(() => {
    if (detail?.valuesRevealed) {
      setBreakGlassFormOpen(false);
      setBreakGlassReason('');
    }
  }, [detail?.valuesRevealed]);

  useEffect(() => {
    if (disableEscapeClose) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyAction) {
        onClose();
      }
    };
    if (
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
    return undefined;
  }, [busyAction, disableEscapeClose, onClose]);

  const allFields = detail?.fields ?? [];
  const changedFields = useMemo(() => allFields.filter((f) => f.isChanged), [allFields]);
  const visibleFields = fieldView === 'changed' ? changedFields : allFields;

  // Reset per-field decisions only when switching conflict or when underlying live hashes change
  // (preserving in-progress choices when toggling Tier 2 break-glass reveal on the same diff).
  const mergeInitKey = useMemo(
    () =>
      `${conflict.id}|${detail?.currentV1Hash ?? ''}|${detail?.currentV2Hash ?? ''}|${changedFields
        .map((f) => `${f.fieldName}:${(f.subFieldDiffs ?? []).filter((s) => s.isChanged).length}`)
        .join(',')}`,
    [conflict.id, detail?.currentV1Hash, detail?.currentV2Hash, changedFields]
  );

  useEffect(() => {
    const defaults = computePresetFieldDecisions(allFields, 'ALL_V2');
    setFieldDecisions(defaults.fieldDecisions);
    setSubFieldDecisions(defaults.subFieldDecisions);
    setActivePreset('ALL_V2');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mergeInitKey]);

  const v1Ts = formatRunTimestamp(detail?.v1UpdatedAtUtc);
  const v2Ts = formatRunTimestamp(detail?.v2UpdatedAtUtc);
  const newerSide = compareConflictTimestamps(detail?.v1UpdatedAtUtc, detail?.v2UpdatedAtUtc);
  const v1StatusInfo = formatConflictRecordStatus(detail?.v1RecordStatus ?? 'UNAVAILABLE');
  const v2StatusInfo = formatConflictRecordStatus(detail?.v2RecordStatus ?? 'UNAVAILABLE');

  const isDeletionShield = conflict.conflictType === 'V1_SOFT_DELETED_SHIELDED';
  const v1UnavailableForForce =
    detail !== null &&
    detail.inspectorMode === 'FIELD_DIFF' &&
    detail.v1RecordStatus !== 'ACTIVE';
  const forceV1Blocked = isDeletionShield || v1UnavailableForForce;
  const trimmedReason = breakGlassReason.trim();
  const reasonValid = trimmedReason.length >= 5 && trimmedReason.length <= 500;

  const canMergeFields =
    conflict.status === 'OPEN' &&
    detail !== null &&
    detail.inspectorMode === 'FIELD_DIFF' &&
    !isDeletionShield &&
    changedFields.length > 0;

  const selectionSummary = useMemo(() => {
    let v1Count = 0;
    let v2Count = 0;
    let clearingV2Count = 0;

    for (const field of changedFields) {
      const changedSubDiffs = (field.subFieldDiffs ?? []).filter((sf) => sf.isChanged);
      if (field.sensitivity === 'STRUCTURED_JSON' && changedSubDiffs.length > 0) {
        for (const sf of changedSubDiffs) {
          const choice = subFieldDecisions[sf.key] ?? 'V2';
          if (choice === 'V1') {
            v1Count++;
            if (sf.classification === 'V2_FILLED_EMPTY') {
              clearingV2Count++;
            }
          } else {
            v2Count++;
          }
        }
      } else {
        const choice = fieldDecisions[field.fieldName] ?? 'V2';
        if (choice === 'V1') {
          v1Count++;
          if (field.classification === 'V2_FILLED_EMPTY') {
            clearingV2Count++;
          }
        } else {
          v2Count++;
        }
      }
    }

    return {
      v1Count,
      v2Count,
      totalCount: v1Count + v2Count,
      clearingV2Count,
    };
  }, [changedFields, fieldDecisions, subFieldDecisions]);

  const applyPreset = (preset: MergeStrategyPreset) => {
    const next = computePresetFieldDecisions(allFields, preset);
    setFieldDecisions(next.fieldDecisions);
    setSubFieldDecisions(next.subFieldDecisions);
    setActivePreset(preset);
  };

  const setFieldChoice = (fieldName: string, choice: FieldDecisionChoice) => {
    setFieldDecisions((prev) => ({ ...prev, [fieldName]: choice }));
    setActivePreset('CUSTOM');
  };

  const setSubFieldChoice = (subKey: string, choice: FieldDecisionChoice) => {
    setSubFieldDecisions((prev) => ({ ...prev, [subKey]: choice }));
    setActivePreset('CUSTOM');
  };

  const handleApplyMerge = () => {
    if (!onResolveMerge || !detail || !canMergeFields) return;
    const payload: MergeFieldsPayload = {
      fieldDecisions: { ...fieldDecisions },
      ...(Object.keys(subFieldDecisions).length > 0
        ? { subFieldDecisions: { ...subFieldDecisions } }
        : {}),
      expectedV1Hash: detail.currentV1Hash,
      expectedV2Hash: detail.currentV2Hash,
    };
    onResolveMerge(conflict, payload);
  };

  const tableColumnCount = canMergeFields ? 5 : 4;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs"
      onClick={() => {
        if (!busyAction) onClose();
      }}
      data-testid="conflict-diff-drawer-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Conflict Diff Inspector — ${conflict.entityType} #${conflict.v1Id}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-full bg-surface border-l border-border shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-border flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary-subtle text-primary shrink-0">
                <IconGitCompare className="h-4 w-4" />
              </span>
              <Text as="h3" className="text-base font-bold text-text">
                {conflict.entityType} #{conflict.v1Id}
              </Text>
              <Chip tone="warning" size="xs">
                {formatConflictType(conflict.conflictType)}
              </Chip>
              <Chip tone="neutral" size="xs">
                {formatConflictStatus(conflict.status)}
              </Chip>
              {detail && (
                <Chip
                  tone={detail.valuesRevealed ? 'warning' : 'primary'}
                  size="xs"
                  leadingIcon={
                    detail.valuesRevealed ? (
                      <IconEye className="h-3 w-3" />
                    ) : (
                      <IconShieldCheck className="h-3 w-3" />
                    )
                  }
                >
                  {detail.valuesRevealed ? 'Break-Glass Unmasked' : 'Zero-PHI Mode'}
                </Chip>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-text-muted">
              <span>
                Classic v1 ID:{' '}
                <Text variant="mono" className="text-text-secondary">
                  #{conflict.v1Id}
                </Text>
              </span>
              <span>
                Clinic EZ v2 ID:{' '}
                <Text variant="mono" className="text-text-secondary" title={conflict.v2Id}>
                  {shortUuid(conflict.v2Id)}
                </Text>
              </span>
              {detail?.bindingName && (
                <span>
                  Connection: <strong className="text-text-secondary">{detail.bindingName}</strong>
                </span>
              )}
            </div>
          </div>

          <Button
            variant="ghost"
            size="iconSm"
            disabled={Boolean(busyAction)}
            onClick={onClose}
            aria-label="Close conflict diff inspector"
            className="shrink-0"
          >
            <IconX className="h-4 w-4" />
          </Button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5">
          {/* State 1: Loading Skeleton */}
          {loading && !detail ? (
            <div className="space-y-4 animate-pulse" aria-label="Loading conflict diff">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="h-20 rounded-xl bg-surface-muted border border-border" />
                <div className="h-20 rounded-xl bg-surface-muted border border-border" />
              </div>
              <div className="h-12 rounded-xl bg-surface-muted border border-border" />
              <div className="space-y-2">
                <div className="h-10 rounded-xl bg-surface-muted" />
                <div className="h-10 rounded-xl bg-surface-muted" />
                <div className="h-10 rounded-xl bg-surface-muted" />
                <div className="h-10 rounded-xl bg-surface-muted" />
              </div>
            </div>
          ) : error && !detail ? (
            /* State 2: Error State */
            <div
              role="alert"
              className="p-5 rounded-2xl bg-red-500/10 border border-red-500/25 text-xs text-red-700 dark:text-red-300 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <IconAlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">Unable to inspect live record diff</div>
                  <p className="leading-relaxed">{error}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="dangerSubtle"
                  size="xs"
                  onClick={onRetry}
                  leadingIcon={<IconRefresh className="h-3.5 w-3.5" />}
                >
                  Retry
                </Button>
              </div>
            </div>
          ) : detail ? (
            <>
              {/* Inline error banner (e.g. if break-glass request failed while Tier 1 detail is visible) */}
              {error && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <IconAlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Stale Conflict Warning Banner */}
              {detail.isStale && (
                <div
                  role="alert"
                  data-testid="stale-conflict-warning"
                  className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-1.5"
                >
                  <div className="flex items-center gap-2 font-bold">
                    <IconAlertTriangle className="h-4 w-4 shrink-0" />
                    <span>Stale Conflict Warning — Live Record Has Changed</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    The live record hash or availability has drifted since this conflict was logged.
                    Review the live field status carefully before choosing a resolution.
                  </p>
                  {detail.staleReasons.length > 0 && (
                    <ul className="list-disc list-inside text-[11px] space-y-0.5 pt-1">
                      {detail.staleReasons.map((reasonText) => (
                        <li key={reasonText}>{reasonText}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Metadata-only note */}
              {detail.note && (
                <div
                  data-testid="conflict-inspector-note"
                  className="p-3.5 rounded-xl bg-surface-muted border border-border text-xs text-text-secondary flex items-start gap-2.5"
                >
                  <IconInfoCircle className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                  <span>{detail.note}</span>
                </div>
              )}

              {/* Timestamps & Record Status Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-4 rounded-xl bg-surface-muted/60 border border-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-text">Classic Clinic EZ (v1)</span>
                    <div className="flex items-center gap-1.5">
                      {newerSide === 'v1' && (
                        <Chip tone="primary" size="xs">
                          Newer
                        </Chip>
                      )}
                      <Chip tone={v1StatusInfo.tone} size="xs">
                        {v1StatusInfo.label}
                      </Chip>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-text-muted">
                    <IconClock className="h-3.5 w-3.5 shrink-0" />
                    <span title={v1Ts?.full ?? undefined}>
                      Updated:{' '}
                      <strong className="text-text-secondary">
                        {v1Ts ? v1Ts.full : 'Unavailable'}
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-surface-muted/60 border border-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-text">Clinic EZ v2</span>
                    <div className="flex items-center gap-1.5">
                      {newerSide === 'v2' && (
                        <Chip tone="success" size="xs">
                          Newer
                        </Chip>
                      )}
                      <Chip tone={v2StatusInfo.tone} size="xs">
                        {v2StatusInfo.label}
                      </Chip>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-text-muted">
                    <IconClock className="h-3.5 w-3.5 shrink-0" />
                    <span title={v2Ts?.full ?? undefined}>
                      Updated:{' '}
                      <strong className="text-text-secondary">
                        {v2Ts ? v2Ts.full : 'Unavailable'}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Privacy & Tier 2 Break-Glass Control Bar */}
              {detail.inspectorMode === 'FIELD_DIFF' && (
                <div className="p-4 rounded-2xl bg-surface-muted/50 border border-border space-y-3 text-xs">
                  {detail.valuesRevealed ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <IconShieldLock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <div className="font-bold text-text">
                            Tier 2 Break-Glass Active (Transient · Audit Logged)
                          </div>
                          <p className="text-[11px] text-text-muted">
                            Values were loaded transiently with{' '}
                            <code className="font-mono">Cache-Control: no-store</code> and logged to{' '}
                            <code className="font-mono">sync_audit_logs</code>.
                            {detail.clinicalNotesRedactedByPolicy
                              ? ' Free-text clinical notes remain redacted by governance policy.'
                              : ''}
                          </p>
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={revealingValues || Boolean(busyAction)}
                        onClick={onReturnToMasked}
                        leadingIcon={<IconEyeOff className="h-3.5 w-3.5" />}
                      >
                        Return to Masked View
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <IconShieldCheck className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <div className="font-bold text-text">Tier 1 Zero-PHI Privacy Mode</div>
                            <p className="text-[11px] text-text-muted">
                              Non-sensitive enums, booleans, and per-parameter timestamps are shown
                              directly; PII/PHI strings, clinical measurements, and clinical notes
                              stay masked by default.
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={!canRevealBreakGlass || revealingValues || Boolean(busyAction)}
                          onClick={() => setBreakGlassFormOpen((prev) => !prev)}
                          leadingIcon={
                            hasVerifiedMfa ? (
                              <IconEye className="h-3.5 w-3.5" />
                            ) : (
                              <IconLock className="h-3.5 w-3.5" />
                            )
                          }
                          tooltip={
                            !hasVerifiedMfa
                              ? 'Active Multi-Factor Authentication (MFA) is required for break-glass unmasked inspection'
                              : 'Reveal unmasked values transiently (logged in sync_audit_logs)'
                          }
                        >
                          {breakGlassFormOpen ? 'Cancel Break-Glass' : 'Reveal Unmasked Values'}
                        </Button>
                      </div>

                      {!hasVerifiedMfa && (
                        <div className="text-[11px] text-text-muted flex items-center gap-1.5 pt-1 border-t border-border/60">
                          <IconLock className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Active Multi-Factor Authentication (MFA) +{' '}
                            <code className="font-mono">manage:migrations</code> is required to
                            enable break-glass reveal.
                          </span>
                        </div>
                      )}

                      {breakGlassFormOpen && canRevealBreakGlass && (
                        <div
                          data-testid="break-glass-form"
                          className="p-3.5 rounded-xl bg-surface border border-amber-500/30 space-y-2.5"
                        >
                          <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                            Break-Glass Confirmation (RA 10173 Audit Logged)
                          </div>
                          <p className="text-[11px] text-text-muted leading-relaxed">
                            Provide a governance reason to fetch unmasked values transiently. This
                            access is recorded immutably in{' '}
                            <code className="font-mono">sync_audit_logs</code>; free-text clinical
                            notes remain redacted unless enabled by DPO policy.
                          </p>
                          <div className="space-y-1.5">
                            <Text
                              as="label"
                              htmlFor="break-glass-reason"
                              variant="label"
                              className="text-[11px]"
                            >
                              Justification Reason (min 5 characters)
                            </Text>
                            <input
                              id="break-glass-reason"
                              type="text"
                              value={breakGlassReason}
                              onChange={(e) => setBreakGlassReason(e.target.value)}
                              placeholder="e.g. Confirming patient contact update during clinic cutover"
                              className="w-full px-3 py-2 rounded-xl bg-surface border border-border text-xs text-text focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="subtle"
                              size="xs"
                              disabled={revealingValues}
                              onClick={() => {
                                setBreakGlassFormOpen(false);
                                setBreakGlassReason('');
                              }}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="unstyled"
                              size="xs"
                              disabled={!reasonValid || revealingValues}
                              onClick={() => onRevealValues(trimmedReason)}
                              className="font-semibold text-white bg-amber-600 hover:bg-amber-700"
                            >
                              {revealingValues
                                ? 'Verifying & Loading...'
                                : 'Confirm & Reveal Unmasked'}
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Per-Parameter Strategy Presets Bar */}
              {canMergeFields && (
                <div
                  data-testid="merge-preset-bar"
                  className="p-4 rounded-2xl bg-primary-subtle/40 border border-primary/20 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 font-bold text-text">
                        <IconGitMerge className="h-4 w-4 text-primary shrink-0" />
                        <span>Per-Parameter Merge Presets (One-Way v1 → v2)</span>
                      </div>
                      <p className="text-[11px] text-text-muted leading-relaxed">
                        Classic (v1) is strictly read-only. Choosing <strong>Use v1</strong> pulls
                        that parameter into Clinic EZ v2; <strong>Keep in v2</strong> leaves Clinic
                        EZ v2 untouched.
                      </p>
                    </div>
                    <Chip tone="primary" size="xs" data-testid="merge-selection-counts">
                      {selectionSummary.v1Count} Use v1 · {selectionSummary.v2Count} Keep in v2
                    </Chip>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant={activePreset === 'LATEST_UPDATED' ? 'primary' : 'secondary'}
                      size="xs"
                      disabled={Boolean(busyAction) || v1UnavailableForForce}
                      onClick={() => applyPreset('LATEST_UPDATED')}
                      data-testid="preset-latest-updated"
                      tooltip="Pull parameters where Classic (v1) has a strictly newer timestamp; ties, unknown timestamps, and empty v1 values default safely to Keep in v2"
                    >
                      Latest Updated Wins
                    </Button>
                    <Button
                      variant={activePreset === 'FILL_EMPTY_V2' ? 'primary' : 'secondary'}
                      size="xs"
                      disabled={Boolean(busyAction) || v1UnavailableForForce}
                      onClick={() => applyPreset('FILL_EMPTY_V2')}
                      data-testid="preset-fill-empty-v2"
                      tooltip="Pull only newly populated Classic (v1) parameters where Clinic EZ v2 was empty at last sync; preserves true v2 removals and unknown-origin fields"
                    >
                      Fill Empty in v2
                    </Button>
                    <Button
                      variant={activePreset === 'ALL_V2' ? 'primary' : 'secondary'}
                      size="xs"
                      disabled={Boolean(busyAction)}
                      onClick={() => applyPreset('ALL_V2')}
                      data-testid="preset-all-v2"
                      tooltip="Keep all Clinic EZ v2 parameter values untouched"
                    >
                      All v2
                    </Button>
                    <Button
                      variant={activePreset === 'ALL_V1' ? 'primary' : 'secondary'}
                      size="xs"
                      disabled={Boolean(busyAction) || v1UnavailableForForce}
                      onClick={() => applyPreset('ALL_V1')}
                      data-testid="preset-all-v1"
                      tooltip="Select Use v1 for all non-empty Classic (v1) parameters (never auto-clears populated v2 fields with empty v1 values)"
                    >
                      All v1
                    </Button>
                  </div>

                  {selectionSummary.clearingV2Count > 0 && (
                    <div
                      role="alert"
                      data-testid="merge-clearing-v2-warning"
                      className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2"
                    >
                      <IconAlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>
                        Manual override active: <strong>{selectionSummary.clearingV2Count}</strong>{' '}
                        selected parameter(s) have an empty Classic (v1) value and will clear the
                        existing Clinic EZ v2 value when applied.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Field-by-Field Diff Table */}
              <div className="rounded-2xl bg-surface border border-border overflow-hidden">
                <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-text">
                    Field Comparison ({changedFields.length} changed
                    {allFields.length > changedFields.length ? ` · ${allFields.length} total` : ''})
                  </div>
                  {detail.inspectorMode === 'FIELD_DIFF' && allFields.length > 0 && (
                    <TabList ariaLabel="Field comparison filter">
                      <TabButton
                        active={fieldView === 'changed'}
                        onClick={() => setFieldView('changed')}
                      >
                        Changed ({changedFields.length})
                      </TabButton>
                      <TabButton
                        active={fieldView === 'all'}
                        onClick={() => setFieldView('all')}
                      >
                        All Fields ({allFields.length})
                      </TabButton>
                    </TabList>
                  )}
                </div>

                {visibleFields.length === 0 ? (
                  <div className="p-6 text-center text-xs text-text-muted">
                    {fieldView === 'changed' && allFields.length > 0
                      ? 'No live field differences remain between Classic (v1) and Clinic EZ v2. Switch to "All Fields" to inspect matching values.'
                      : 'No field-level changes were recorded for this review item.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-muted border-b border-border text-[11px] uppercase tracking-wider text-text-muted font-semibold">
                        <tr>
                          <th className="px-4 py-2.5">Field</th>
                          <th className="px-4 py-2.5">Change Status</th>
                          <th className="px-4 py-2.5">Classic (v1)</th>
                          <th className="px-4 py-2.5">Clinic EZ v2</th>
                          {canMergeFields && <th className="px-4 py-2.5">Resolution</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {visibleFields.map((field) => {
                          const clsInfo = formatFieldDiffClassification(field.classification);
                          const allSubDiffs = field.subFieldDiffs ?? [];
                          const changedSubDiffs = allSubDiffs.filter((sf) => sf.isChanged);
                          const visibleSubDiffs = allSubDiffs.filter(
                            (sf) => fieldView === 'all' || sf.isChanged
                          );
                          const usesSubKeyDecisions =
                            field.sensitivity === 'STRUCTURED_JSON' && changedSubDiffs.length > 0;
                          const fieldNewer = compareConflictTimestamps(
                            field.v1LastChangedAtUtc,
                            field.v2LastChangedAtUtc
                          );
                          const currentChoice = fieldDecisions[field.fieldName] ?? 'V2';
                          const isManualEmptyOverwrite =
                            currentChoice === 'V1' && field.classification === 'V2_FILLED_EMPTY';

                          const subV1Count = usesSubKeyDecisions
                            ? changedSubDiffs.filter(
                                (sf) => (subFieldDecisions[sf.key] ?? 'V2') === 'V1'
                              ).length
                            : 0;
                          const subV2Count = usesSubKeyDecisions
                            ? changedSubDiffs.length - subV1Count
                            : 0;

                          return (
                            <React.Fragment key={field.fieldName}>
                              <tr className="hover:bg-surface-muted/40 align-top">
                                <td className="px-4 py-2.5">
                                  <div className="font-semibold text-text">{field.label}</div>
                                  <div className="text-[10px] font-mono text-text-muted">
                                    {field.fieldName}
                                  </div>
                                </td>
                                <td className="px-4 py-2.5 whitespace-nowrap">
                                  <Chip tone={clsInfo.tone} size="xs">
                                    {clsInfo.label}
                                  </Chip>
                                </td>
                                <td className="px-4 py-2.5 max-w-[210px]">
                                  <div>
                                    {renderFieldPreviewCell(field, 'v1', detail.valuesRevealed)}
                                  </div>
                                  {renderFieldTimestampMeta(
                                    field.v1LastChangedAtUtc,
                                    field.v1TimestampSource,
                                    fieldNewer === 'v1',
                                    'v1'
                                  )}
                                </td>
                                <td className="px-4 py-2.5 max-w-[210px]">
                                  <div>
                                    {renderFieldPreviewCell(field, 'v2', detail.valuesRevealed)}
                                  </div>
                                  {renderFieldTimestampMeta(
                                    field.v2LastChangedAtUtc,
                                    field.v2TimestampSource,
                                    fieldNewer === 'v2',
                                    'v2'
                                  )}
                                </td>
                                {canMergeFields && (
                                  <td className="px-4 py-2.5 whitespace-nowrap">
                                    {!field.isChanged ? (
                                      <span className="text-[11px] text-text-muted">Matches</span>
                                    ) : usesSubKeyDecisions ? (
                                      <div className="space-y-1">
                                        <Chip tone="neutral" size="xs">
                                          Per sub-key ({subV1Count} v1 · {subV2Count} v2)
                                        </Chip>
                                      </div>
                                    ) : (
                                      <div className="space-y-1">
                                        <TabList ariaLabel={`Resolution for ${field.label}`}>
                                          <TabButton
                                            active={currentChoice === 'V1'}
                                            disabled={Boolean(busyAction) || v1UnavailableForForce}
                                            aria-label={`Use v1 for ${field.label}`}
                                            data-testid={`field-choice-v1-${field.fieldName}`}
                                            onClick={() => setFieldChoice(field.fieldName, 'V1')}
                                            className="px-2 py-1 text-[11px]"
                                          >
                                            Use v1
                                          </TabButton>
                                          <TabButton
                                            active={currentChoice === 'V2'}
                                            disabled={Boolean(busyAction)}
                                            aria-label={`Keep v2 for ${field.label}`}
                                            data-testid={`field-choice-v2-${field.fieldName}`}
                                            onClick={() => setFieldChoice(field.fieldName, 'V2')}
                                            className="px-2 py-1 text-[11px]"
                                          >
                                            Keep in v2
                                          </TabButton>
                                        </TabList>
                                        {isManualEmptyOverwrite && (
                                          <div data-testid={`empty-v1-warning-${field.fieldName}`}>
                                            <Chip tone="warning" size="xs">
                                              Clears v2 value
                                            </Chip>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                )}
                              </tr>
                              {visibleSubDiffs.length > 0 && (
                                <tr className="bg-surface-muted/30">
                                  <td colSpan={tableColumnCount} className="px-6 py-2.5">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-text-muted mb-1.5">
                                      Custom Field Sub-Keys ({visibleSubDiffs.length})
                                    </div>
                                    <div className="space-y-1.5">
                                      {visibleSubDiffs.map((sf) => {
                                        const sfCls = formatFieldDiffClassification(
                                          sf.classification
                                        );
                                        const v1Sub =
                                          detail.valuesRevealed &&
                                          sf.v1Value !== undefined &&
                                          sf.v1Value !== null
                                            ? sf.v1Value
                                            : sf.v1Preview;
                                        const v2Sub =
                                          detail.valuesRevealed &&
                                          sf.v2Value !== undefined &&
                                          sf.v2Value !== null
                                            ? sf.v2Value
                                            : sf.v2Preview;
                                        const sfNewer = compareConflictTimestamps(
                                          sf.v1LastChangedAtUtc,
                                          sf.v2LastChangedAtUtc
                                        );
                                        const sfChoice = subFieldDecisions[sf.key] ?? 'V2';
                                        const sfManualClear =
                                          sfChoice === 'V1' &&
                                          sf.classification === 'V2_FILLED_EMPTY';

                                        return (
                                          <div
                                            key={sf.key}
                                            className={`grid grid-cols-1 ${
                                              canMergeFields ? 'sm:grid-cols-5' : 'sm:grid-cols-4'
                                            } gap-2 text-[11px] py-1.5 border-t border-border/50 first:border-t-0 items-start`}
                                          >
                                            <Text
                                              variant="mono"
                                              className="text-[11px] text-text-secondary"
                                              title={sf.key}
                                            >
                                              {sf.key}
                                            </Text>
                                            <span>
                                              <Chip tone={sfCls.tone} size="xs">
                                                {sfCls.label}
                                              </Chip>
                                            </span>
                                            <div className="min-w-0">
                                              <span className="font-mono text-text-muted break-words">
                                                {v1Sub || '— (empty)'}
                                              </span>
                                              {renderFieldTimestampMeta(
                                                sf.v1LastChangedAtUtc,
                                                sf.v1TimestampSource,
                                                sfNewer === 'v1',
                                                'v1'
                                              )}
                                            </div>
                                            <div className="min-w-0">
                                              <span className="font-mono text-text-muted break-words">
                                                {v2Sub || '— (empty)'}
                                              </span>
                                              {renderFieldTimestampMeta(
                                                sf.v2LastChangedAtUtc,
                                                sf.v2TimestampSource,
                                                sfNewer === 'v2',
                                                'v2'
                                              )}
                                            </div>
                                            {canMergeFields && (
                                              <div className="space-y-1">
                                                {sf.isChanged ? (
                                                  <>
                                                    <TabList
                                                      ariaLabel={`Resolution for custom field ${sf.key}`}
                                                    >
                                                      <TabButton
                                                        active={sfChoice === 'V1'}
                                                        disabled={
                                                          Boolean(busyAction) ||
                                                          v1UnavailableForForce
                                                        }
                                                        aria-label={`Use v1 for custom field ${sf.key}`}
                                                        data-testid={`subfield-choice-v1-${sf.key}`}
                                                        onClick={() =>
                                                          setSubFieldChoice(sf.key, 'V1')
                                                        }
                                                        className="px-2 py-0.5 text-[10px]"
                                                      >
                                                        Use v1
                                                      </TabButton>
                                                      <TabButton
                                                        active={sfChoice === 'V2'}
                                                        disabled={Boolean(busyAction)}
                                                        aria-label={`Keep v2 for custom field ${sf.key}`}
                                                        data-testid={`subfield-choice-v2-${sf.key}`}
                                                        onClick={() =>
                                                          setSubFieldChoice(sf.key, 'V2')
                                                        }
                                                        className="px-2 py-0.5 text-[10px]"
                                                      >
                                                        Keep in v2
                                                      </TabButton>
                                                    </TabList>
                                                    {sfManualClear && (
                                                      <div
                                                        data-testid={`empty-v1-sub-warning-${sf.key}`}
                                                      >
                                                        <Chip tone="warning" size="xs">
                                                          Clears v2 value
                                                        </Chip>
                                                      </div>
                                                    )}
                                                  </>
                                                ) : (
                                                  <span className="text-[10px] text-text-muted">
                                                    Matches
                                                  </span>
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-border bg-surface-muted/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-text-muted">
            {conflict.status === 'OPEN'
              ? 'Choose per-parameter merge or whole-record resolution after reviewing live differences.'
              : `Resolved (${formatConflictStatus(conflict.status)})${conflict.resolvedBy ? ` by ${conflict.resolvedBy}` : ''}.`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {conflict.status === 'OPEN' && (
              <>
                {canMergeFields && onResolveMerge && (
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="apply-field-merge-btn"
                    disabled={
                      Boolean(busyAction) ||
                      loading ||
                      selectionSummary.totalCount === 0 ||
                      (selectionSummary.v1Count > 0 && forceV1Blocked)
                    }
                    onClick={handleApplyMerge}
                    leadingIcon={<IconGitMerge className="h-4 w-4" />}
                    tooltip={
                      selectionSummary.v1Count > 0 && forceV1Blocked
                        ? 'Pulling fields from Classic (v1) is blocked because the v1 source record is soft-deleted or unavailable'
                        : `Apply atomic field merge (${selectionSummary.v1Count} from v1, ${selectionSummary.v2Count} kept in v2)`
                    }
                  >
                    Apply Field Merge ({selectionSummary.v1Count} v1 · {selectionSummary.v2Count}{' '}
                    v2)
                  </Button>
                )}
                <Button
                  variant="unstyled"
                  size="sm"
                  disabled={Boolean(busyAction) || loading}
                  onClick={() => onResolve(conflict, 'KEEP_V2')}
                  className="font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 hover:bg-emerald-500/20"
                >
                  Keep v2
                </Button>
                <Button
                  variant="unstyled"
                  size="sm"
                  disabled={Boolean(busyAction) || loading || forceV1Blocked}
                  onClick={() => onRequestForceV1(conflict)}
                  tooltip={
                    forceV1Blocked
                      ? 'Use Classic (v1) is blocked because the Classic (v1) source record is deleted or protected by Deletion Shield'
                      : 'Overwrite Clinic EZ v2 fields with Classic (v1) data'
                  }
                  className="font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 hover:bg-amber-500/20"
                >
                  Use Classic (v1)
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  disabled={Boolean(busyAction) || loading}
                  onClick={() => onResolve(conflict, 'IGNORE')}
                  className="border border-border text-text-secondary hover:text-text font-semibold"
                >
                  Dismiss
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={Boolean(busyAction)}
              onClick={onClose}
            >
              Close
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
