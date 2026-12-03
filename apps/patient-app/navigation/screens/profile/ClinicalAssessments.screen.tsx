import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { desc, eq } from 'drizzle-orm';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import { FilterChipBar, type FilterChipItem } from '@ui/FilterChipBar';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import PatientAssessmentMiniTrend from 'components/clinical/PatientAssessmentMiniTrend';
import Screen from 'components/layout/Screen';
import { RecordSkeletonList } from 'components/records/RecordSkeletonList';
import { useAppTheme } from 'contexts/ThemeContext';
import { db } from '@db/index';
import { clinicalAssessments } from '@db/schema/clinicalAssessments';
import { useBreakpoint } from 'hooks/useBreakpoint';
import { useClinicNameMap } from 'hooks/useClinicNameMap';
import { usePatientId } from 'hooks/usePatientId';
import { useProfileSync } from 'hooks/useProfileSync';
import {
  extractPatientClinicalAssessmentSummaries,
  type AssessmentCategoryGroup,
  type PatientAssessmentSummaryCard,
  type PatientClinicalAssessmentInput,
} from '@shared/safe';

type AssessmentFilterKey = 'all' | AssessmentCategoryGroup;

function humanizeAssessmentKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatNestedAssessmentValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (Array.isArray(val)) {
    const items = val
      .map((item) => formatNestedAssessmentValue(item))
      .filter((s) => s !== '');
    return items.length > 0 ? items.join(', ') : '—';
  }
  if (typeof val === 'object') {
    const parts = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => `${humanizeAssessmentKey(k)}: ${formatNestedAssessmentValue(v)}`);
    return parts.length > 0 ? parts.join(', ') : '—';
  }
  return String(val);
}

function sanitizeJsonValueForDisplay(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map((item) => {
      if (item !== null && typeof item === 'object') {
        return formatNestedAssessmentValue(item);
      }
      return item;
    });
  }
  if (val !== null && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = sanitizeJsonValueForDisplay(v);
    }
    return out;
  }
  return val;
}

function sanitizeAssessmentJsonString(raw: string | null | undefined): string | null | undefined {
  if (!raw || typeof raw !== 'string') return raw;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return raw;
    return JSON.stringify(sanitizeJsonValueForDisplay(parsed));
  } catch {
    return raw;
  }
}

export function sanitizePatientClinicalAssessmentRows(
  rows: ReadonlyArray<PatientClinicalAssessmentInput>,
): PatientClinicalAssessmentInput[] {
  return rows.map((row) => {
    if (!row) return row;
    return {
      ...row,
      findingsJson: sanitizeAssessmentJsonString(row.findingsJson),
      scoresJson: sanitizeAssessmentJsonString(row.scoresJson),
    };
  });
}

function formatAssessmentDate(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw || 'Assessment';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getCardBadgeTone(
  card: PatientAssessmentSummaryCard,
): 'success' | 'warning' | 'urgent' | 'danger' | 'info' {
  const label = (card.severityLabel ?? '').toLowerCase();
  if (label.includes('severe') || label.includes('high risk')) return 'danger';
  if (label.includes('moderate')) return 'urgent';
  if (label.includes('mild') || label.includes('low risk')) return 'warning';
  if (label.includes('minimal') || label.includes('no risk') || label.includes('fit') || label.includes('normal')) {
    return 'success';
  }
  return 'info';
}

export default function ClinicalAssessmentsScreen() {
  const patientId = usePatientId();
  const { getClinicName } = useClinicNameMap();
  const { colors, radii, spacing, sizes } = useAppTheme();
  const { isDesktop } = useBreakpoint();

  const [rawRows, setRawRows] = useState<PatientClinicalAssessmentInput[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<AssessmentFilterKey>('all');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!hasLoadedRef.current) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const rows = await db
        .select()
        .from(clinicalAssessments)
        .where(eq(clinicalAssessments.patientId, patientId))
        .orderBy(desc(clinicalAssessments.date));
      setRawRows((rows ?? []) as PatientClinicalAssessmentInput[]);
      hasLoadedRef.current = true;
    } catch (err) {
      console.error('Failed to load clinical assessments', err);
      setError('Unable to load your clinical assessments right now.');
    } finally {
      setIsLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  useProfileSync(load);

  const { cards, trendSeries } = useMemo(
    () => extractPatientClinicalAssessmentSummaries(sanitizePatientClinicalAssessmentRows(rawRows)),
    [rawRows],
  );

  const filterChips = useMemo<ReadonlyArray<FilterChipItem<AssessmentFilterKey>>>(
    () => [
      { key: 'all', label: 'All', count: cards.length },
      {
        key: 'mental_health',
        label: 'Mental Health',
        count: cards.filter((c) => c.categoryGroup === 'mental_health').length,
      },
      {
        key: 'preventive_screening',
        label: 'Preventive Screenings',
        count: cards.filter((c) => c.categoryGroup === 'preventive_screening').length,
      },
      {
        key: 'occupational_dental_vision',
        label: 'Dental, Vision & Occupational',
        count: cards.filter((c) => c.categoryGroup === 'occupational_dental_vision').length,
      },
    ],
    [cards],
  );

  const filteredCards = useMemo(() => {
    if (categoryFilter === 'all') return cards;
    return cards.filter((c) => c.categoryGroup === categoryFilter);
  }, [cards, categoryFilter]);

  const showMiniTrend =
    trendSeries.length > 0 &&
    (categoryFilter === 'all' || categoryFilter === 'mental_health');

  return (
    <Screen width="content" scroll={false} padded={false}>
      {isLoading ? (
        <RecordSkeletonList count={3} />
      ) : error ? (
        <View style={{ padding: spacing.lg }}>
          <EmptyState
            icon="alert"
            title="Could Not Load Assessments"
            message={error}
            actionLabel="Try Again"
            onActionPress={() => void load()}
          />
        </View>
      ) : (
        <FlatList
          key={isDesktop ? 'grid-2' : 'list-1'}
          numColumns={isDesktop ? 2 : 1}
          data={filteredCards}
          keyExtractor={(item) => item.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[
            styles.content,
            { padding: spacing.lg, paddingBottom: spacing['4xl'], gap: spacing.md },
          ]}
          columnWrapperStyle={isDesktop ? { gap: spacing.md } : undefined}
          ListHeaderComponent={
            cards.length > 0 ? (
              <View style={{ gap: spacing.md }}>
                <FilterChipBar<AssessmentFilterKey>
                  items={filterChips}
                  selectedKey={categoryFilter}
                  onSelect={setCategoryFilter}
                />
                {showMiniTrend ? (
                  <PatientAssessmentMiniTrend seriesList={trendSeries} />
                ) : null}
              </View>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="clipboardCheck"
              title="No Clinical Assessments Yet"
              message="Completed health screenings, wellness questionnaires, and preventive checks from your clinic visits will appear here."
            />
          }
          renderItem={({ item }) => {
            const clinicLabel = getClinicName(item.clinicId);
            return (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: radii.xl,
                    padding: spacing.md,
                    gap: spacing.sm,
                    flex: 1,
                  },
                ]}
              >
                <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <ThemedText variant="h3" color="text">
                      {item.typeLabel}
                    </ThemedText>
                    <ThemedText variant="caption" color="textMuted">
                      {formatAssessmentDate(item.date)}
                      {clinicLabel ? ` · ${clinicLabel}` : ''}
                    </ThemedText>
                  </View>
                  {item.severityLabel ? (
                    <Badge
                      label={item.severityLabel}
                      tone={getCardBadgeTone(item)}
                      size="sm"
                    />
                  ) : null}
                </View>

                <View
                  style={[
                    styles.headlineBox,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.borderLight,
                      borderRadius: radii.md,
                      padding: spacing.sm,
                    },
                  ]}
                >
                  <ThemedText variant="bodyBold" color="text">
                    {item.headline}
                  </ThemedText>
                  {item.assessedBy ? (
                    <ThemedText variant="caption" color="textSecondary">
                      Assessed by {item.assessedBy}
                    </ThemedText>
                  ) : null}
                </View>

                {item.keyFields.length > 0 ? (
                  <View style={{ gap: spacing.xs }}>
                    {item.keyFields.map((field, idx) => (
                      <View
                        key={`${field.label}-${idx}`}
                        style={[
                          styles.fieldRow,
                          {
                            borderBottomColor: colors.borderLight,
                            paddingVertical: spacing.xs,
                            gap: spacing.sm,
                          },
                        ]}
                      >
                        <ThemedText variant="captionBold" color="textMuted" style={{ flex: 1 }}>
                          {field.label}
                        </ThemedText>
                        <ThemedText
                          variant="small"
                          color="text"
                          style={{ flex: 1.3, textAlign: 'right' }}
                        >
                          {field.value}
                        </ThemedText>
                      </View>
                    ))}
                  </View>
                ) : null}

                {item.recommendations.length > 0 ? (
                  <View
                    style={[
                      styles.recBox,
                      {
                        backgroundColor: colors.infoBg,
                        borderColor: colors.infoBorder,
                        borderRadius: radii.md,
                        padding: spacing.sm,
                        gap: spacing.xs,
                      },
                    ]}
                  >
                    <View style={[styles.rowCenter, { gap: spacing.xs }]}>
                      <AppIcon name="info" size={sizes.iconSm - 2} color={colors.infoText} />
                      <ThemedText variant="captionBold" style={{ color: colors.infoText }}>
                        Next Steps
                      </ThemedText>
                    </View>
                    {item.recommendations.map((rec, i) => (
                      <ThemedText key={i} variant="caption" color="textSecondary">
                        {rec}
                      </ThemedText>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {},
  card: {
    borderWidth: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headlineBox: {
    borderWidth: 1,
    gap: 2,
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  recBox: {
    borderWidth: 1,
  },
});
