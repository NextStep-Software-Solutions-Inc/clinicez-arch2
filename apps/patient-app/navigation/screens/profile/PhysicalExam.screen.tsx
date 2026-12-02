import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { desc, eq } from 'drizzle-orm';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import Screen from 'components/layout/Screen';
import { RecordSkeletonList } from 'components/records/RecordSkeletonList';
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
  const { colors, radii, spacing, sizes } = useAppTheme();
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
    <Screen width="content" scroll={false} padded={false}>
      {isLoading ? (
        <RecordSkeletonList count={3} />
      ) : error ? (
        <View style={{ padding: spacing.lg }}>
          <EmptyState
            icon="alert"
            title="Could Not Load Physical Exams"
            message={error}
            actionLabel="Try Again"
            onActionPress={() => void load()}
          />
        </View>
      ) : (
        <FlatList
          key={isDesktop ? 'grid-2' : 'list-1'}
          numColumns={isDesktop ? 2 : 1}
          data={exams}
          keyExtractor={(item) => item.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[
            styles.content,
            { padding: spacing.lg, paddingBottom: spacing['4xl'], gap: spacing.md },
          ]}
          columnWrapperStyle={isDesktop ? { gap: spacing.md } : undefined}
          ListHeaderComponent={
            <View
              style={[
                styles.banner,
                {
                  backgroundColor: colors.infoBg,
                  borderColor: colors.infoBorder,
                  borderRadius: radii.lg,
                  padding: spacing.md,
                  gap: spacing.xs,
                },
              ]}
            >
              <View style={[styles.rowCenter, { gap: spacing.xs }]}>
                <AppIcon name="stethoscope" size={sizes.iconMd} color={colors.infoText} />
                <ThemedText variant="bodyBold" style={{ color: colors.infoText }}>
                  Physical Examination Summaries
                </ThemedText>
              </View>
              <ThemedText variant="caption" color="textSecondary" style={styles.lineHeightBody}>
                Clear, plain-language summaries of physical checkups documented by your healthcare providers.
              </ThemedText>
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="stethoscope"
              title="No Physical Examinations Yet"
              message="Physical checkup notes recorded during your clinic visits will appear here in plain language."
            />
          }
          renderItem={({ item }) => {
            const abnormalSystems = item.systems.filter((s) => !s.isNormal);
            return (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: radii.xl,
                    padding: spacing.md,
                    gap: spacing.md,
                    flex: 1,
                  },
                ]}
              >
                {/* Visit Header & Clinic Attribution */}
                <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                  <View style={{ flex: 1, gap: spacing.xxs }}>
                    <ThemedText variant="h3" color="text">
                      {formatExamDate(item.examDate)}
                    </ThemedText>
                    <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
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
                    icon={item.isAllNormal ? 'checkCircle' : 'info'}
                    size="sm"
                  />
                </View>

                {/* General Survey */}
                <View
                  style={[
                    styles.surveyBox,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.borderLight,
                      borderRadius: radii.md,
                      padding: spacing.sm,
                      gap: spacing.xs,
                    },
                  ]}
                >
                  <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                    <ThemedText variant="captionBold" color="textMuted">
                      GENERAL APPEARANCE
                    </ThemedText>
                    <Badge
                      label={item.generalSurvey.label}
                      tone={item.generalSurvey.isNormal ? 'success' : 'warning'}
                      size="sm"
                    />
                  </View>
                  {item.generalSurveyRemarks ? (
                    <ThemedText variant="small" color="textSecondary">
                      {item.generalSurveyRemarks}
                    </ThemedText>
                  ) : null}
                </View>

                {/* Subtle Callout for Abnormal Findings */}
                {abnormalSystems.length > 0 ? (
                  <View
                    style={[
                      styles.calloutBox,
                      {
                        backgroundColor: colors.warningBg,
                        borderColor: colors.warningBorder,
                        borderRadius: radii.md,
                        padding: spacing.sm,
                        gap: spacing.xs,
                      },
                    ]}
                  >
                    <View style={[styles.rowCenter, { gap: spacing.xs }]}>
                      <AppIcon name="info" size={14} color={colors.warningText} />
                      <ThemedText variant="smallBold" style={{ color: colors.warningText }}>
                        Points Noted by Your Clinician
                      </ThemedText>
                    </View>
                    {abnormalSystems.map((sys) => (
                      <ThemedText key={sys.system} variant="caption" color="textSecondary">
                        {sys.label}: {sys.decodedLabels.join(', ') || sys.summary}
                        {sys.remarks ? ` — ${sys.remarks}` : ''}
                      </ThemedText>
                    ))}
                  </View>
                ) : null}

                {/* Decoded Organ Systems List */}
                {item.systems.length > 0 ? (
                  <View style={{ gap: spacing.xs }}>
                    {item.systems.map((sys) => (
                      <View
                        key={sys.system}
                        style={[
                          styles.systemRow,
                          {
                            borderBottomColor: colors.borderLight,
                            paddingVertical: spacing.xs,
                            gap: spacing.sm,
                          },
                        ]}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <ThemedText variant="smallBold" color="text">
                            {sys.label}
                          </ThemedText>
                          <ThemedText variant="caption" color="textSecondary">
                            {sys.decodedLabels.length > 0
                              ? sys.decodedLabels.join(', ')
                              : sys.summary}
                          </ThemedText>
                          {sys.remarks ? (
                            <ThemedText variant="caption" color="textMuted">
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
                  <ThemedText variant="caption" color="textMuted">
                    No individual system notes were recorded for this visit.
                  </ThemedText>
                )}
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
  banner: {
    borderWidth: 1,
  },
  card: {
    borderWidth: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  surveyBox: {
    borderWidth: 1,
  },
  calloutBox: {
    borderWidth: 1,
  },
  systemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  lineHeightBody: {
    lineHeight: 18,
  },
});
