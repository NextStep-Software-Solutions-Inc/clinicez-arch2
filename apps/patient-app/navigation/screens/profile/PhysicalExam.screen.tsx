import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { desc, eq } from 'drizzle-orm';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import ThemedText from '@ui/ThemedText';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { RecordSkeletonList } from 'components/records/RecordSkeletonList';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { db } from '@db/index';
import { patientPhysicalExamProfile } from '@db/schema/patientPhysicalExamProfile';
import { useBreakpoint } from 'hooks/useBreakpoint';
import { useClinicNameMap } from 'hooks/useClinicNameMap';
import { usePatientId } from 'hooks/usePatientId';
import { useProfileSync } from 'hooks/useProfileSync';
import {
  normalizePatientPhysicalExams,
  type NormalizedPatientPhysicalExam,
  type PatientPhysicalExamRowInput,
} from '@shared/safe';

function formatExamDate(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw || 'Physical Exam';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function PhysicalExamScreen() {
  const patientId = usePatientId();
  const { clinicNameMap } = useClinicNameMap();
  const { colors, radii, spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();

  const [rawRows, setRawRows] = useState<PatientPhysicalExamRowInput[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!hasLoadedRef.current) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const rows = await db
        .select()
        .from(patientPhysicalExamProfile)
        .where(eq(patientPhysicalExamProfile.patientId, patientId))
        .orderBy(desc(patientPhysicalExamProfile.examDate));
      setRawRows((rows ?? []) as PatientPhysicalExamRowInput[]);
      hasLoadedRef.current = true;
    } catch (err) {
      console.error('Failed to load physical exams', err);
      setError('Unable to load your physical examination records right now.');
    } finally {
      setIsLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  useProfileSync(load);

  const resolveClinicName = useCallback(
    (clinicId?: string | null) => (clinicId ? clinicNameMap[clinicId] : undefined),
    [clinicNameMap],
  );

  const exams = useMemo<NormalizedPatientPhysicalExam[]>(
    () => normalizePatientPhysicalExams(rawRows, resolveClinicName),
    [rawRows, resolveClinicName],
  );

  return (
    <DetailScreenScaffold
      headerTitle="Physical Examinations"
      maxWidth={isDesktop ? 1040 : 820}
      refreshing={isLoading}
      onRefresh={() => void load()}
    >
      <View style={{ gap: spacing.xl }}>
        {/* Open-Canvas Editorial Hero */}
        <View style={{ gap: spacing.xs }}>
          <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
            CLINICIAN EXAMINATIONS
          </ThemedText>
          <ThemedText variant="h1" color="text" style={editorialType.hero}>
            Physical Examinations
          </ThemedText>
          <ThemedText variant="body" color="textSecondary" style={editorialType.body}>
            Plain-language summaries of physical checkups documented by your healthcare providers.
          </ThemedText>
          {!isLoading && exams.length > 0 ? (
            <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
              {exams.length} {exams.length === 1 ? 'examination' : 'examinations'} on record
            </ThemedText>
          ) : null}
        </View>

        {isLoading ? (
          <RecordSkeletonList count={3} />
        ) : error ? (
          <EmptyState
            icon="alert"
            title="Could Not Load Physical Exams"
            message={error}
            actionLabel="Try Again"
            onActionPress={() => void load()}
          />
        ) : exams.length === 0 ? (
          <EmptyState
            icon="stethoscope"
            title="No Physical Examinations Yet"
            message="Physical checkup notes recorded during your clinic visits will appear here in plain language."
          />
        ) : (
          <View style={[styles.cardsGrid, { gap: spacing.md }]}>
            {exams.map((item) => {
              const abnormalSystems = item.systems.filter((s) => !s.isNormal);
              return (
                <View
                  key={item.id}
                  style={[
                    styles.card,
                    {
                      width: isDesktop ? '48.8%' : '100%',
                      backgroundColor: colors.surfaceSubtle,
                      borderRadius: radii.xl,
                      padding: spacing.lg,
                      gap: spacing.md,
                    },
                  ]}
                >
                  {/* Visit Header & Clinic Attribution */}
                  <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
                        {formatExamDate(item.examDate)}
                      </ThemedText>
                      <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel} numberOfLines={1}>
                        {item.clinicName ?? 'Clinic Visit'}
                      </ThemedText>
                    </View>
                    <Badge
                      label={
                        item.isAllNormal
                          ? 'All Normal'
                          : `${item.abnormalCount} ${item.abnormalCount === 1 ? 'Finding' : 'Findings'}`
                      }
                      tone={item.isAllNormal ? 'success' : 'warning'}
                      size="sm"
                    />
                  </View>

                  {/* General Survey Inset */}
                  <View
                    style={[
                      styles.surveyBox,
                      {
                        backgroundColor: colors.card,
                        borderRadius: radii.lg,
                        padding: spacing.md,
                        gap: spacing.xs,
                      },
                    ]}
                  >
                    <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                      <ThemedText variant="caption" color="textMuted" style={editorialType.eyebrow}>
                        GENERAL APPEARANCE
                      </ThemedText>
                      <Badge
                        label={item.generalSurvey.label}
                        tone={item.generalSurvey.isNormal ? 'success' : 'warning'}
                        size="sm"
                      />
                    </View>
                    {item.generalSurveyRemarks ? (
                      <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                        {item.generalSurveyRemarks}
                      </ThemedText>
                    ) : null}
                  </View>

                  {/* Tinted Borderless Callout for Abnormal Findings */}
                  {abnormalSystems.length > 0 ? (
                    <View
                      style={[
                        styles.calloutBox,
                        {
                          backgroundColor: colors.warningBg,
                          borderRadius: radii.lg,
                          padding: spacing.md,
                          gap: spacing.xs,
                        },
                      ]}
                    >
                      <ThemedText variant="caption" style={[editorialType.eyebrow, { color: colors.warningText }]}>
                        POINTS NOTED BY YOUR CLINICIAN
                      </ThemedText>
                      {abnormalSystems.map((sys) => (
                        <ThemedText
                          key={sys.system}
                          variant="small"
                          color="textSecondary"
                          style={editorialType.subtitle}
                        >
                          {sys.label}: {sys.decodedLabels.join(', ') || sys.summary}
                          {sys.remarks ? ` — ${sys.remarks}` : ''}
                        </ThemedText>
                      ))}
                    </View>
                  ) : null}

                  {/* Decoded Organ Systems List */}
                  {item.systems.length > 0 ? (
                    <View>
                      {item.systems.map((sys, idx) => (
                        <View
                          key={sys.system}
                          style={[
                            styles.systemRow,
                            {
                              borderBottomColor: colors.borderLight,
                              borderBottomWidth: idx < item.systems.length - 1 ? StyleSheet.hairlineWidth : 0,
                              paddingVertical: spacing.sm,
                              gap: spacing.sm,
                            },
                          ]}
                        >
                          <View style={{ flex: 1, gap: 2 }}>
                            <ThemedText variant="small" color="text" style={editorialType.rowTitle}>
                              {sys.label}
                            </ThemedText>
                            <ThemedText variant="caption" color="textSecondary" style={editorialType.subtitle}>
                              {sys.decodedLabels.length > 0
                                ? sys.decodedLabels.join(', ')
                                : sys.summary}
                            </ThemedText>
                            {sys.remarks ? (
                              <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                                Note: {sys.remarks}
                              </ThemedText>
                            ) : null}
                          </View>
                          <Badge
                            label={sys.isNormal ? 'Normal' : 'Noted'}
                            tone={sys.isNormal ? 'success' : 'warning'}
                            size="sm"
                          />
                        </View>
                      ))}
                    </View>
                  ) : (
                    <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                      No individual system notes were recorded for this visit.
                    </ThemedText>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  cardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  card: {},
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  surveyBox: {},
  calloutBox: {},
  systemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
});
