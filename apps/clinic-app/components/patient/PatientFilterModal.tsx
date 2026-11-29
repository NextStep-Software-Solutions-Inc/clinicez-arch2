import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import Modal from '../ui/Modal';
import RangeSlider from '../ui/RangeSlider';
import Chip from '../ui/Chip';
import Button from '../ui/Button';
import ThemedText from '../ui/ThemedText';
import { theme } from '../../constants/theme';
import type { ClinicPatient, PatientDirectoryServerFilters } from '../../services/clinicService';

export type PatientQueueFilter = 'ALL' | 'QUEUED' | 'NOT_QUEUED';
export type PatientCoverageFilter = 'ALL' | 'PHILHEALTH' | 'SENIOR_ID' | 'PWD_ID';

export interface PatientDirectoryFilters {
  minAge: string;
  maxAge: string;
  sex: string;
  queueStatus: PatientQueueFilter;
  coverage: PatientCoverageFilter;
}

export const AGE_SLIDER_MIN = 0;
export const AGE_SLIDER_MAX = 100;

export const EMPTY_PATIENT_DIRECTORY_FILTERS: PatientDirectoryFilters = {
  minAge: '',
  maxAge: '',
  sex: 'ALL',
  queueStatus: 'ALL',
  coverage: 'ALL',
};

const AGE_RANGE_PRESETS: Array<{ label: string; minAge: string; maxAge: string }> = [
  { label: 'Infant (<1 yr)', minAge: '0', maxAge: '0' },
  { label: '0–17 (Pediatric)', minAge: '0', maxAge: '17' },
  { label: '18–59 (Adult)', minAge: '18', maxAge: '59' },
  { label: '60+ (Senior)', minAge: '60', maxAge: '' },
];

export const QUEUE_FILTER_OPTIONS: Array<{ value: PatientQueueFilter; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'QUEUED', label: 'In queue' },
  { value: 'NOT_QUEUED', label: 'Not queued' },
];

export const COVERAGE_FILTER_OPTIONS: Array<{ value: PatientCoverageFilter; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'PHILHEALTH', label: 'PhilHealth' },
  { value: 'SENIOR_ID', label: 'Senior ID' },
  { value: 'PWD_ID', label: 'PWD ID' },
];

export function resolvePatientAgeYears(
  patient: Pick<ClinicPatient, 'dateOfBirth' | 'age'>,
  referenceDate: Date = new Date()
): number | null {
  if (patient.dateOfBirth) {
    const dob = new Date(patient.dateOfBirth);
    if (!Number.isNaN(dob.getTime())) {
      let years = referenceDate.getFullYear() - dob.getFullYear();
      const monthDiff = referenceDate.getMonth() - dob.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && referenceDate.getDate() < dob.getDate())) {
        years -= 1;
      }
      return Math.max(0, years);
    }
  }
  return typeof patient.age === 'number' && Number.isFinite(patient.age) ? patient.age : null;
}

export function countActivePatientFilters(filters: PatientDirectoryFilters): number {
  let count = 0;
  if (filters.minAge.trim() !== '' || filters.maxAge.trim() !== '') count += 1;
  if (filters.sex !== 'ALL') count += 1;
  if (filters.queueStatus !== 'ALL') count += 1;
  if (filters.coverage !== 'ALL') count += 1;
  return count;
}

export function formatAgeRangeLabel(minAge: string, maxAge: string): string | null {
  const min = minAge.trim();
  const max = maxAge.trim();
  if (!min && !max) return null;
  if (min === '0' && max === '0') return 'Under 1 yr';
  if (min && max) return `Age ${min}–${max}`;
  if (min) return `Age ${min}+`;
  return `Age ≤${max}`;
}

/**
 * Converts UI filter state into normalized server-side query parameters for
 * GET /api/v1/patients and GET /api/v1/patients/counts.
 */
export function toServerPatientFilters(
  filters: PatientDirectoryFilters
): PatientDirectoryServerFilters | undefined {
  if (countActivePatientFilters(filters) === 0) return undefined;

  const parsedMin = filters.minAge.trim() !== '' ? parseInt(filters.minAge.trim(), 10) : undefined;
  const parsedMax = filters.maxAge.trim() !== '' ? parseInt(filters.maxAge.trim(), 10) : undefined;
  let minAge = typeof parsedMin === 'number' && !Number.isNaN(parsedMin) ? Math.max(0, parsedMin) : undefined;
  let maxAge = typeof parsedMax === 'number' && !Number.isNaN(parsedMax) ? Math.max(0, parsedMax) : undefined;
  if (minAge !== undefined && maxAge !== undefined && minAge > maxAge) {
    [minAge, maxAge] = [maxAge, minAge];
  }

  return {
    ...(minAge !== undefined ? { minAge } : {}),
    ...(maxAge !== undefined ? { maxAge } : {}),
    ...(filters.sex !== 'ALL' ? { sex: filters.sex } : {}),
    ...(filters.queueStatus !== 'ALL' ? { queueStatus: filters.queueStatus } : {}),
    ...(filters.coverage !== 'ALL' ? { coverage: filters.coverage } : {}),
  };
}

export function filterPatientsByDirectoryFilters(
  patients: ClinicPatient[],
  filters: PatientDirectoryFilters,
  referenceDate: Date = new Date()
): ClinicPatient[] {
  if (countActivePatientFilters(filters) === 0) return patients;

  const parsedMin = filters.minAge.trim() !== '' ? parseInt(filters.minAge.trim(), 10) : null;
  const parsedMax = filters.maxAge.trim() !== '' ? parseInt(filters.maxAge.trim(), 10) : null;
  const minBound =
    parsedMin !== null && parsedMax !== null ? Math.min(parsedMin, parsedMax) : parsedMin;
  const maxBound =
    parsedMin !== null && parsedMax !== null ? Math.max(parsedMin, parsedMax) : parsedMax;

  return patients.filter((p) => {
    if (minBound !== null || maxBound !== null) {
      const yrs = resolvePatientAgeYears(p, referenceDate);
      if (yrs === null) return false;
      if (minBound !== null && yrs < minBound) return false;
      if (maxBound !== null && yrs > maxBound) return false;
    }
    if (filters.sex !== 'ALL') {
      if ((p.sex || '').trim().toLowerCase() !== filters.sex.trim().toLowerCase()) return false;
    }
    if (filters.queueStatus === 'QUEUED' && !p.activeQueueTicket) return false;
    if (filters.queueStatus === 'NOT_QUEUED' && Boolean(p.activeQueueTicket)) return false;
    if (filters.coverage === 'PHILHEALTH' && !p.philHealthNumber) return false;
    if (filters.coverage === 'SENIOR_ID' && !p.seniorCitizenId) return false;
    if (filters.coverage === 'PWD_ID' && !p.pwdId) return false;
    return true;
  });
}

function buildAgeDraftFields(nextLow: number, nextHigh: number): { minAge: string; maxAge: string } {
  const isFullSpan = nextLow <= AGE_SLIDER_MIN && nextHigh >= AGE_SLIDER_MAX;
  if (isFullSpan) {
    return { minAge: '', maxAge: '' };
  }
  return {
    minAge: nextLow <= AGE_SLIDER_MIN ? '0' : String(nextLow),
    maxAge: nextHigh >= AGE_SLIDER_MAX ? '' : String(nextHigh),
  };
}

export interface PatientFilterModalProps {
  visible: boolean;
  onClose: () => void;
  value: PatientDirectoryFilters;
  onApply: (next: PatientDirectoryFilters) => void;
  sexOptions: string[];
  /** Currently loaded patient list (used only as fallback when server count fetcher is absent). */
  patients: ClinicPatient[];
  /** Total count from server for the current tab when unfiltered. */
  totalUnfilteredCount?: number;
  /** Server-side debounced count preview callback — invoked on slide-end, stepper, or chip changes (never while dragging). */
  onFetchMatchCount?: (draft: PatientDirectoryFilters, signal?: AbortSignal) => Promise<number | null>;
}

export default function PatientFilterModal({
  visible,
  onClose,
  value,
  onApply,
  sexOptions,
  patients,
  totalUnfilteredCount,
  onFetchMatchCount,
}: PatientFilterModalProps) {
  const [draft, setDraft] = useState<PatientDirectoryFilters>(value);
  const [committedDraft, setCommittedDraft] = useState<PatientDirectoryFilters>(value);
  const [serverPreviewCount, setServerPreviewCount] = useState<number | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const onFetchMatchCountRef = useRef(onFetchMatchCount);
  onFetchMatchCountRef.current = onFetchMatchCount;

  useEffect(() => {
    if (visible) {
      setDraft(value);
      setCommittedDraft(value);
      setServerPreviewCount(null);
    }
  }, [visible, value]);

  // Debounced server-side count preview on slide-end / stepper / chip changes (0 API calls while dragging!)
  useEffect(() => {
    if (!visible || !onFetchMatchCountRef.current) return;

    const controller = new AbortController();
    setLoadingPreview(true);

    const timer = setTimeout(async () => {
      try {
        const count = await onFetchMatchCountRef.current?.(committedDraft, controller.signal);
        if (!controller.signal.aborted) {
          setServerPreviewCount(typeof count === 'number' ? count : null);
          setLoadingPreview(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setLoadingPreview(false);
        }
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [visible, committedDraft]);

  const sliderLow = useMemo(() => {
    const parsed = draft.minAge.trim() !== '' ? parseInt(draft.minAge.trim(), 10) : AGE_SLIDER_MIN;
    return Number.isNaN(parsed)
      ? AGE_SLIDER_MIN
      : Math.min(AGE_SLIDER_MAX, Math.max(AGE_SLIDER_MIN, parsed));
  }, [draft.minAge]);

  const sliderHigh = useMemo(() => {
    const parsed = draft.maxAge.trim() !== '' ? parseInt(draft.maxAge.trim(), 10) : AGE_SLIDER_MAX;
    return Number.isNaN(parsed)
      ? AGE_SLIDER_MAX
      : Math.min(AGE_SLIDER_MAX, Math.max(sliderLow, parsed));
  }, [draft.maxAge, sliderLow]);

  const handleSliderChange = (nextLow: number, nextHigh: number) => {
    const agePatch = buildAgeDraftFields(nextLow, nextHigh);
    setDraft((prev) => ({ ...prev, ...agePatch }));
  };

  const handleSliderCommitted = (nextLow: number, nextHigh: number) => {
    const agePatch = buildAgeDraftFields(nextLow, nextHigh);
    setDraft((prev) => {
      const next = { ...prev, ...agePatch };
      setCommittedDraft(next);
      return next;
    });
  };

  const updateDraftAndCommit = (
    updater: (prev: PatientDirectoryFilters) => PatientDirectoryFilters
  ) => {
    setDraft((prev) => {
      const next = updater(prev);
      setCommittedDraft(next);
      return next;
    });
  };

  const draftActiveCount = countActivePatientFilters(draft);
  const ageSummaryLabel = formatAgeRangeLabel(draft.minAge, draft.maxAge) ?? 'All ages';

  const fallbackLocalCount = useMemo(
    () => filterPatientsByDirectoryFilters(patients, draft).length,
    [patients, draft]
  );

  const displayCount =
    serverPreviewCount !== null
      ? serverPreviewCount
      : draftActiveCount === 0 && typeof totalUnfilteredCount === 'number'
      ? totalUnfilteredCount
      : fallbackLocalCount;

  const handleApply = () => {
    onApply(draft);
    onClose();
  };

  const handleReset = () => {
    setDraft(EMPTY_PATIENT_DIRECTORY_FILTERS);
    setCommittedDraft(EMPTY_PATIENT_DIRECTORY_FILTERS);
  };

  const matchPreviewLabel = loadingPreview && onFetchMatchCount
    ? 'Counting matching patients…'
    : draftActiveCount > 0
    ? `${displayCount} ${displayCount === 1 ? 'matching patient' : 'matching patients'}`
    : `${displayCount} ${displayCount === 1 ? 'patient' : 'patients'} in directory`;

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Filter Patients"
      subtitle="Narrow the directory by age range, sex, queue status, or coverage"
      maxWidth={520}
      testID="patient-filter-modal"
      footer={
        <View style={styles.footerStack}>
          <View style={styles.previewStrip} testID="patient-filter-match-preview">
            <View
              style={[
                styles.previewDot,
                draftActiveCount > 0 && styles.previewDotActive,
              ]}
            />
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              {matchPreviewLabel}
            </ThemedText>
          </View>
          <View style={styles.footerRow}>
            <Button
              title="Reset all"
              variant="ghost"
              size="sm"
              disabled={draftActiveCount === 0}
              onPress={handleReset}
            />
            <View style={styles.footerActions}>
              <Button
                title="Cancel"
                variant="secondary"
                size="sm"
                onPress={onClose}
              />
              <Button
                title="Apply filter"
                variant="primary"
                size="sm"
                onPress={handleApply}
                testID="patient-filter-apply-btn"
              />
            </View>
          </View>
        </View>
      }
    >
      {/* 1. Age Range Slider + Precise Steppers + Presets */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionLabel}>
            Age range
          </ThemedText>
          <View style={styles.sectionHeaderRight}>
            <ThemedText variant="captionBold" color={theme.colors.text}>
              {ageSummaryLabel}
            </ThemedText>
            {draft.minAge || draft.maxAge ? (
              <Button
                title="Clear"
                variant="ghost"
                size="xs"
                onPress={() =>
                  updateDraftAndCommit((prev) => ({ ...prev, minAge: '', maxAge: '' }))
                }
              />
            ) : null}
          </View>
        </View>

        <RangeSlider
          min={AGE_SLIDER_MIN}
          max={AGE_SLIDER_MAX}
          step={1}
          low={sliderLow}
          high={sliderHigh}
          onChange={handleSliderChange}
          onChangeCommitted={handleSliderCommitted}
          lowLabel="Min age"
          highLabel="Max age"
          ticks={[0, 25, 50, 75, 100]}
          formatValue={(val, bound) =>
            bound === 'high' && val >= AGE_SLIDER_MAX ? `${AGE_SLIDER_MAX}+ yrs` : `${val} yrs`
          }
          testID="patient-filter-age-slider"
          accessibilityLabel="Patient age range filter"
        />

        <View style={styles.chipRow}>
          {AGE_RANGE_PRESETS.map((preset) => {
            const isSelected =
              draft.minAge === preset.minAge && draft.maxAge === preset.maxAge;
            return (
              <Chip
                key={preset.label}
                label={preset.label}
                selected={isSelected}
                tone="primary"
                size="sm"
                onPress={() =>
                  updateDraftAndCommit((prev) =>
                    isSelected
                      ? { ...prev, minAge: '', maxAge: '' }
                      : { ...prev, minAge: preset.minAge, maxAge: preset.maxAge }
                  )
                }
              />
            );
          })}
        </View>
      </View>

      {/* 2. Sex */}
      <View style={styles.section}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionLabel}>
          Sex
        </ThemedText>
        <View style={styles.chipRow}>
          <Chip
            label="All"
            selected={draft.sex === 'ALL'}
            tone="primary"
            size="sm"
            onPress={() => updateDraftAndCommit((prev) => ({ ...prev, sex: 'ALL' }))}
          />
          {sexOptions.map((sex) => (
            <Chip
              key={sex}
              label={sex}
              selected={draft.sex.toLowerCase() === sex.toLowerCase()}
              tone="primary"
              size="sm"
              onPress={() => updateDraftAndCommit((prev) => ({ ...prev, sex }))}
            />
          ))}
        </View>
      </View>

      {/* 3. Queue status */}
      <View style={styles.section}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionLabel}>
          Queue status
        </ThemedText>
        <View style={styles.chipRow}>
          {QUEUE_FILTER_OPTIONS.map((opt) => (
            <Chip
              key={opt.value}
              label={opt.label}
              selected={draft.queueStatus === opt.value}
              tone="primary"
              size="sm"
              onPress={() =>
                updateDraftAndCommit((prev) => ({ ...prev, queueStatus: opt.value }))
              }
            />
          ))}
        </View>
      </View>

      {/* 4. Coverage & IDs */}
      <View style={styles.section}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionLabel}>
          Coverage & IDs
        </ThemedText>
        <View style={styles.chipRow}>
          {COVERAGE_FILTER_OPTIONS.map((opt) => (
            <Chip
              key={opt.value}
              label={opt.label}
              selected={draft.coverage === opt.value}
              tone="primary"
              size="sm"
              onPress={() =>
                updateDraftAndCommit((prev) => ({ ...prev, coverage: opt.value }))
              }
            />
          ))}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: theme.spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  sectionHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  sectionLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs + 2,
  },
  footerStack: {
    gap: theme.spacing.sm,
  },
  previewStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs + 2,
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: theme.spacing.xs + 2,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  previewDot: {
    width: 6,
    height: 6,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.textLight,
  },
  previewDotActive: {
    backgroundColor: theme.colors.primary,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
});
