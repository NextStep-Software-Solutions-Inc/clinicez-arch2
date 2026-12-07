import React, { useEffect, useState, useRef, useCallback } from 'react';
import * as RN from 'react-native';
import {
  ScrollView,
  StyleSheet,
  View,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  type Animated as AnimatedType,
  type ViewStyle,
} from 'react-native';
import * as SafeAreaContext from 'react-native-safe-area-context';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { db } from '@db/index';
import { patientNcdQuestionnaire } from '@db/schema/patientNcdQuestionnaire';
import { eq } from 'drizzle-orm';
import ThemedText from '@ui/ThemedText';
import { AppIcon } from '@ui/Icon';
import { ProgressBar } from '@ui/Primitives';
import type CollapsibleHeaderType from 'components/ui/CollapsibleHeader';
import type { DetailAmbientBackdrop as DetailAmbientBackdropType } from 'components/discovery/DetailUiParts';
import ProfileFormGrid from 'components/profile/ProfileFormGrid';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import ProfileFormField from 'components/profile/ProfileFormField';
import ProfileDatePicker from 'components/profile/ProfileDatePicker';
import ProfileSelectModal from 'components/profile/ProfileSelectModal';
import ProfileSaveBar from 'components/profile/ProfileSaveBar';
import { usePatientId } from 'hooks/usePatientId';
import { useAuth } from 'contexts/AuthContext';
import { flushAndSyncProfile } from 'services/api/syncService';
import { useProfileSync } from 'hooks/useProfileSync';
import { useSafeHeaderHeight } from 'hooks/useSafeHeaderHeight';
import { useEhrOptions } from 'hooks/useEhrOptions';
import { randomUUID } from 'expo-crypto';
import { dialog } from '@utils/dialog';

const Animated = (RN as unknown as { Animated?: typeof AnimatedType }).Animated;

export default function NcdQuestionnaireScreen() {
  const { selectOptions: q17Options } = useEhrOptions('cvd_risk_level');
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const navigation = useNavigation<any>();
  const { colors, spacing, radii, sizes } = useAppTheme();
  const layout = useScreenLayout();
  const { isDesktop } = layout;
  const headerHeight = useSafeHeaderHeight();
  const insets =
    (SafeAreaContext as unknown as { useSafeAreaInsets?: typeof useSafeAreaInsets }).useSafeAreaInsets?.() ?? {
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    };
  const SafeAnimatedValue = Animated?.Value;
  const scrollY = useRef(
    SafeAnimatedValue
      ? new SafeAnimatedValue(0)
      : ({ interpolate: () => 0 } as unknown as AnimatedType.Value),
  ).current;
  const hasNativeAnimated = Boolean(
    (Animated as unknown as { View?: unknown } | undefined)?.View &&
      (Animated as unknown as { ScrollView?: unknown } | undefined)?.ScrollView &&
      typeof (scrollY as unknown as { interpolate?: unknown })?.interpolate === 'function',
  );
  const isWeb = Platform.OS === 'web';
  const maxWidth = isDesktop ? SCREEN_MAX_WIDTH.content : SCREEN_MAX_WIDTH.detail;
  const horizontalPadding = layout.horizontalPadding;

  const handleBack = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('BottomTabs', { screen: 'ProfileScreen' });
    }
  }, [navigation]);

  const [recordId, setRecordId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showQ17Modal, setShowQ17Modal] = useState(false);

  // Form State Q1–Q24
  const [form, setForm] = useState({
    // Tobacco (Q1–Q4)
    qid1Yn: null as string | null,
    qid2Yn: null as string | null,
    qid3Yn: null as string | null,
    qid4Yn: null as string | null,

    // Alcohol (Q5–Q8)
    qid5Ynx: null as string | null, // 'Y' | 'N' | 'X'
    qid6Yn: null as string | null,
    qid7Yn: null as string | null,
    qid8Yn: null as string | null,

    // Nutrition & Diet (Q9–Q12)
    qid9Yn: null as string | null,
    qid10Yn: null as string | null,
    qid11Yn: null as string | null,
    qid12Yn: null as string | null,

    // Physical Activity (Q13–Q16)
    qid13Yn: null as string | null,
    qid14Yn: null as string | null,
    qid15Yn: null as string | null,
    qid16Yn: null as string | null,

    // CVD Risk (Q17)
    qid17Abcde: null as string | null,

    // Medical History (Q18, Q23–Q24)
    qid18Yn: null as string | null,
    qid23Yn: null as string | null,
    qid24Yn: null as string | null,

    // Lab Monitoring (Q19–Q22)
    qid19Yn: null as string | null,
    qid19FbsMgdl: '' as string,
    qid19FbsMmol: '' as string,
    qid19FbsDate: '' as string,

    qid20Yn: null as string | null,
    qid20CholeVal: '' as string,
    qid20CholeDate: '' as string,

    qid21Yn: null as string | null,
    qid21KetonVal: '' as string,
    qid21KetonDate: '' as string,

    qid22Yn: null as string | null,
    qid22ProteinVal: '' as string,
    qid22ProteinDate: '' as string,
  });

  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const isSavingRef = useRef(false);

  // Load existing records from local SQLite
  const load = useCallback(async () => {
    if (!patientId || isDirtyRef.current) return;
    if (isSavingRef.current) return;
    try {
      const rows = await db
        .select()
        .from(patientNcdQuestionnaire)
        .where(eq(patientNcdQuestionnaire.patientId, patientId));
      if (rows && rows.length > 0 && !isDirtyRef.current && !isSavingRef.current) {
        const row = rows[0];
        setRecordId(row.id);
        setForm({
          qid1Yn: row.qid1Yn ?? null,
          qid2Yn: row.qid2Yn ?? null,
          qid3Yn: row.qid3Yn ?? null,
          qid4Yn: row.qid4Yn ?? null,
          qid5Ynx: row.qid5Ynx ?? null,
          qid6Yn: row.qid6Yn ?? null,
          qid7Yn: row.qid7Yn ?? null,
          qid8Yn: row.qid8Yn ?? null,
          qid9Yn: row.qid9Yn ?? null,
          qid10Yn: row.qid10Yn ?? null,
          qid11Yn: row.qid11Yn ?? null,
          qid12Yn: row.qid12Yn ?? null,
          qid13Yn: row.qid13Yn ?? null,
          qid14Yn: row.qid14Yn ?? null,
          qid15Yn: row.qid15Yn ?? null,
          qid16Yn: row.qid16Yn ?? null,
          qid17Abcde: row.qid17Abcde ?? null,
          qid18Yn: row.qid18Yn ?? null,
          qid23Yn: row.qid23Yn ?? null,
          qid24Yn: row.qid24Yn ?? null,
          qid19Yn: row.qid19Yn ?? null,
          qid19FbsMgdl: row.qid19FbsMgdl !== null && row.qid19FbsMgdl !== undefined ? String(row.qid19FbsMgdl) : '',
          qid19FbsMmol: row.qid19FbsMmol !== null && row.qid19FbsMmol !== undefined ? String(row.qid19FbsMmol) : '',
          qid19FbsDate: row.qid19FbsDate ?? '',
          qid20Yn: row.qid20Yn ?? null,
          qid20CholeVal: row.qid20CholeVal !== null && row.qid20CholeVal !== undefined ? String(row.qid20CholeVal) : '',
          qid20CholeDate: row.qid20CholeDate ?? '',
          qid21Yn: row.qid21Yn ?? null,
          qid21KetonVal: row.qid21KetonVal !== null && row.qid21KetonVal !== undefined ? String(row.qid21KetonVal) : '',
          qid21KetonDate: row.qid21KetonDate ?? '',
          qid22Yn: row.qid22Yn ?? null,
          qid22ProteinVal: row.qid22ProteinVal !== null && row.qid22ProteinVal !== undefined ? String(row.qid22ProteinVal) : '',
          qid22ProteinDate: row.qid22ProteinDate ?? '',
        });
      }
    } catch (err) {
      console.warn('[NcdQuestionnaire] Failed to load from SQLite:', err);
    }
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  useProfileSync(load, { isDirtyRef });

  const updateField = (key: keyof typeof form, val: any) => {
    isDirtyRef.current = true;
    setForm((prev) => ({ ...prev, [key]: val }));
    setIsDirty(true);
  };

  // Auto-calculate mmol/L from mg/dL for Fasting Blood Sugar
  const handleFbsMgdlChange = (text: string) => {
    isDirtyRef.current = true;
    setIsDirty(true);
    const num = parseFloat(text);
    if (!isNaN(num) && num > 0) {
      const mmol = (num / 18.0182).toFixed(2);
      setForm((prev) => ({ ...prev, qid19FbsMgdl: text, qid19FbsMmol: mmol }));
    } else {
      setForm((prev) => ({ ...prev, qid19FbsMgdl: text }));
    }
  };

  const handleSave = async () => {
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const now = new Date();
      const entityId = recordId ?? randomUUID();

      const payload = {
        patientId,
        qid1Yn: form.qid1Yn,
        qid2Yn: form.qid2Yn,
        qid3Yn: form.qid3Yn,
        qid4Yn: form.qid4Yn,
        qid5Ynx: form.qid5Ynx,
        qid6Yn: form.qid6Yn,
        qid7Yn: form.qid7Yn,
        qid8Yn: form.qid8Yn,
        qid9Yn: form.qid9Yn,
        qid10Yn: form.qid10Yn,
        qid11Yn: form.qid11Yn,
        qid12Yn: form.qid12Yn,
        qid13Yn: form.qid13Yn,
        qid14Yn: form.qid14Yn,
        qid15Yn: form.qid15Yn,
        qid16Yn: form.qid16Yn,
        qid17Abcde: form.qid17Abcde,
        qid18Yn: form.qid18Yn,
        qid19Yn: form.qid19Yn,
        qid19FbsMgdl: form.qid19FbsMgdl ? parseFloat(form.qid19FbsMgdl) : null,
        qid19FbsMmol: form.qid19FbsMmol ? parseFloat(form.qid19FbsMmol) : null,
        qid19FbsDate: form.qid19FbsDate || null,
        qid20Yn: form.qid20Yn,
        qid20CholeVal: form.qid20CholeVal ? parseFloat(form.qid20CholeVal) : null,
        qid20CholeDate: form.qid20CholeDate || null,
        qid21Yn: form.qid21Yn,
        qid21KetonVal: form.qid21KetonVal ? parseFloat(form.qid21KetonVal) : null,
        qid21KetonDate: form.qid21KetonDate || null,
        qid22Yn: form.qid22Yn,
        qid22ProteinVal: form.qid22ProteinVal ? parseFloat(form.qid22ProteinVal) : null,
        qid22ProteinDate: form.qid22ProteinDate || null,
        qid23Yn: form.qid23Yn,
        qid24Yn: form.qid24Yn,
        updatedAt: now,
      };

      // 1. Save into local SQLite
      const existingRows = await db
        .select({ id: patientNcdQuestionnaire.id })
        .from(patientNcdQuestionnaire)
        .where(eq(patientNcdQuestionnaire.patientId, patientId))
        .limit(1);

      if (recordId || existingRows.length > 0) {
        await db
          .update(patientNcdQuestionnaire)
          .set(payload)
          .where(eq(patientNcdQuestionnaire.patientId, patientId));
        if (!recordId && existingRows[0]?.id) {
          setRecordId(existingRows[0].id);
        }
      } else {
        await db
          .insert(patientNcdQuestionnaire)
          .values({
            id: entityId,
            ...payload,
            createdAt: now,
          });
        setRecordId(entityId);
      }

      const syncResult = await flushAndSyncProfile(patientId, getToken);

      isDirtyRef.current = false;
      setIsDirty(false);
      if (syncResult.isOffline) {
        dialog.alert(
          'Saved Offline',
          'Your 24-item NCD Risk Questionnaire has been saved locally and will sync when you are back online.',
          [{ text: 'OK', onPress: () => navigation.goBack() }]
        );
      } else if (!syncResult.success) {
        dialog.alert(
          'Sync Warning',
          `Saved locally, but server sync failed: ${syncResult.reason || 'Server conflict or validation error'}. Changes will retry automatically.`,
          [{ text: 'OK', onPress: () => navigation.goBack() }]
        );
      } else {
        dialog.alert(
          'Assessment Saved',
          'Your 24-item NCD Risk Questionnaire has been saved and synchronized with your PhilHealth YAKAP eClaims record.',
          [{ text: 'OK', onPress: () => navigation.goBack() }]
        );
      }
    } catch (err: any) {
      console.error('Failed to save NCD Questionnaire:', err);
      dialog.alert('Save Failed', err?.message || 'Could not save questionnaire. Please try again.');
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const cardWidthStyle = isDesktop ? styles.cardDesktop : styles.cardCompact;

  const renderSectionHeader = (eyebrow: string, title: string, description: string) => (
    <View style={[styles.sectionHeader, { gap: spacing.xxs, marginTop: spacing.sm }]}>
      <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
        {eyebrow}
      </ThemedText>
      <ThemedText variant="h3" color="text" style={editorialType.sectionTitle}>
        {title}
      </ThemedText>
      <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
        {description}
      </ThemedText>
    </View>
  );

  // Reusable Binary Choice Control (Yes/No or Tested/Not Tested)
  const renderYnQuestion = (
    qNumber: number,
    label: string,
    key: keyof typeof form,
    helper?: string,
    positiveLabel = 'Yes',
    negativeLabel = 'No',
    subFields?: React.ReactNode,
  ) => {
    const currentVal = form[key];
    return (
      <View
        style={[
          styles.questionCard,
          cardWidthStyle,
          {
            backgroundColor: colors.surfaceSubtle,
            borderRadius: radii.xl,
            padding: spacing.lg,
            gap: spacing.sm,
          },
        ]}
      >
        <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
          QUESTION {qNumber}
        </ThemedText>
        <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
          {label}
        </ThemedText>
        {helper ? (
          <ThemedText variant="small" color="textMuted" style={editorialType.metricLabel}>
            {helper}
          </ThemedText>
        ) : null}
        <View style={[styles.ynButtonGroup, { gap: spacing.sm }]}>
          <Pressable
            style={[
              styles.ynButton,
              {
                borderRadius: radii.full,
                paddingVertical: spacing.sm,
                backgroundColor: currentVal === 'Y' ? colors.successBg : colors.card,
              },
            ]}
            onPress={() => updateField(key, currentVal === 'Y' ? null : 'Y')}
            accessibilityRole="button"
          >
            <ThemedText
              variant="body"
              style={[
                editorialType.actionLabel,
                { color: currentVal === 'Y' ? colors.successText : colors.textSecondary },
              ]}
            >
              {positiveLabel}
            </ThemedText>
          </Pressable>

          <Pressable
            style={[
              styles.ynButton,
              {
                borderRadius: radii.full,
                paddingVertical: spacing.sm,
                backgroundColor: currentVal === 'N' ? colors.emergencyBg : colors.card,
              },
            ]}
            onPress={() => updateField(key, currentVal === 'N' ? null : 'N')}
            accessibilityRole="button"
          >
            <ThemedText
              variant="body"
              style={[
                editorialType.actionLabel,
                { color: currentVal === 'N' ? colors.emergencyText : colors.textSecondary },
              ]}
            >
              {negativeLabel}
            </ThemedText>
          </Pressable>
        </View>
        {subFields}
      </View>
    );
  };

  const answeredCount = [
    form.qid1Yn,
    form.qid2Yn,
    form.qid3Yn,
    form.qid4Yn,
    form.qid5Ynx,
    form.qid6Yn,
    form.qid7Yn,
    form.qid8Yn,
    form.qid9Yn,
    form.qid10Yn,
    form.qid11Yn,
    form.qid12Yn,
    form.qid13Yn,
    form.qid14Yn,
    form.qid15Yn,
    form.qid16Yn,
    form.qid17Abcde,
    form.qid18Yn,
    form.qid19Yn,
    form.qid20Yn,
    form.qid21Yn,
    form.qid22Yn,
    form.qid23Yn,
    form.qid24Yn,
  ].filter(Boolean).length;

  const ScrollContainer: any =
    hasNativeAnimated && Animated?.ScrollView ? Animated.ScrollView : ScrollView;

  const ambientBackdropNode = hasNativeAnimated
    ? (() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { DetailAmbientBackdrop } = require('components/discovery/DetailUiParts') as {
          DetailAmbientBackdrop: typeof DetailAmbientBackdropType;
        };
        return <DetailAmbientBackdrop height={insets.top + 260} />;
      })()
    : null;

  const collapsibleHeaderNode = hasNativeAnimated
    ? (() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const CollapsibleHeader = require('components/ui/CollapsibleHeader').default as typeof CollapsibleHeaderType;
        return (
          <CollapsibleHeader
            scrollY={scrollY}
            title="NCD Risk Profile"
            overlay
            revealRange={[12, 48]}
            maxContentWidth={maxWidth}
            horizontalPadding={horizontalPadding}
            onBackPress={handleBack}
          />
        );
      })()
    : null;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {collapsibleHeaderNode}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? headerHeight : 0}
      >
        <ScrollContainer
          style={[
            styles.flex,
            isWeb ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle) : null,
          ]}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          onScroll={
            hasNativeAnimated && Animated?.event
              ? Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
                  useNativeDriver: !isWeb,
                })
              : undefined
          }
          scrollEventThrottle={16}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: layout.overlayHeaderTopPadding,
              paddingBottom: layout.stickyFooterScrollBottomPadding,
            },
          ]}
        >
          {ambientBackdropNode}
          <View style={[styles.maxContainer, { maxWidth, gap: spacing.xl }]}>
            {/* Open-Canvas Editorial Hero */}
            <View style={{ gap: spacing.xs }}>
              <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
                PHILHEALTH YAKAP · EKONSULTA
              </ThemedText>
              <ThemedText variant="h1" color="text" style={editorialType.hero}>
                NCD Risk Profile
              </ThemedText>
              <ThemedText variant="body" color="textSecondary" style={editorialType.body}>
                Standardized 24-item survey aligned with DOH PhilPEN and PhilHealth YAKAP 2.0 (PCAPI) specification for preventive care risk stratification.
              </ThemedText>
            </View>

            {/* Completion Progress Strip */}
            <View
              style={[
                styles.progressStrip,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderRadius: radii.xl,
                  padding: spacing.lg,
                  gap: spacing.sm,
                },
              ]}
            >
              <View style={styles.progressHeader}>
                <ThemedText variant="small" color="text" style={editorialType.rowTitle}>
                  Survey Completion
                </ThemedText>
                <ThemedText variant="caption" color="textMuted" style={editorialType.metricLabel}>
                  {answeredCount} of 24 answered
                </ThemedText>
              </View>
              <ProgressBar
                value={answeredCount / 24}
                tone={answeredCount === 24 ? 'success' : 'primary'}
                label={`${answeredCount} of 24 items answered`}
                trackColor={colors.surfaceMuted}
              />
            </View>

            {/* Section 1: Tobacco Use (Q1–Q4) */}
            {renderSectionHeader(
              'SECTION 1',
              'Tobacco & Smoking',
              'Assessing current, past, and secondhand tobacco exposure.',
            )}
            <View style={[styles.cardsGrid, { gap: spacing.md }]}>
              {renderYnQuestion(1, 'Do you currently smoke tobacco products (cigarettes, cigars, pipe)?', 'qid1Yn')}
              {renderYnQuestion(2, 'Did you use tobacco products in the past? (Former smoker)', 'qid2Yn')}
              {renderYnQuestion(3, 'Are you regularly exposed to secondhand smoke at home or work?', 'qid3Yn')}
              {renderYnQuestion(4, 'Have you tried quitting smoking in the past 12 months?', 'qid4Yn')}
            </View>

            {/* Section 2: Alcohol Consumption (Q5–Q8) */}
            {renderSectionHeader(
              'SECTION 2',
              'Alcohol Consumption',
              'Frequency and patterns of alcohol use (AUDIT-aligned).',
            )}
            <View style={[styles.cardsGrid, { gap: spacing.md }]}>
              {/* Q5: 3-Way Choice (Y/N/X) */}
              <View
                style={[
                  styles.questionCard,
                  cardWidthStyle,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderRadius: radii.xl,
                    padding: spacing.lg,
                    gap: spacing.sm,
                  },
                ]}
              >
                <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
                  QUESTION 5
                </ThemedText>
                <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
                  How often do you consume alcoholic beverages?
                </ThemedText>
                <ThemedText variant="small" color="textMuted" style={editorialType.metricLabel}>
                  Regular = 2+ times/week · Occasionally = Monthly or less · Never
                </ThemedText>
                <View style={[styles.ynButtonGroup, { gap: spacing.xs }]}>
                  <Pressable
                    style={[
                      styles.ynButton,
                      {
                        borderRadius: radii.full,
                        paddingVertical: spacing.sm,
                        backgroundColor: form.qid5Ynx === 'Y' ? colors.warningBg : colors.card,
                      },
                    ]}
                    onPress={() => updateField('qid5Ynx', form.qid5Ynx === 'Y' ? null : 'Y')}
                    accessibilityRole="button"
                  >
                    <ThemedText
                      variant="small"
                      style={[
                        editorialType.actionLabel,
                        { color: form.qid5Ynx === 'Y' ? colors.warningText : colors.textSecondary },
                      ]}
                    >
                      Regular (2+/wk)
                    </ThemedText>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.ynButton,
                      {
                        borderRadius: radii.full,
                        paddingVertical: spacing.sm,
                        backgroundColor: form.qid5Ynx === 'N' ? colors.infoBg : colors.card,
                      },
                    ]}
                    onPress={() => updateField('qid5Ynx', form.qid5Ynx === 'N' ? null : 'N')}
                    accessibilityRole="button"
                  >
                    <ThemedText
                      variant="small"
                      style={[
                        editorialType.actionLabel,
                        { color: form.qid5Ynx === 'N' ? colors.infoText : colors.textSecondary },
                      ]}
                    >
                      Occasionally
                    </ThemedText>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.ynButton,
                      {
                        borderRadius: radii.full,
                        paddingVertical: spacing.sm,
                        backgroundColor: form.qid5Ynx === 'X' ? colors.successBg : colors.card,
                      },
                    ]}
                    onPress={() => updateField('qid5Ynx', form.qid5Ynx === 'X' ? null : 'X')}
                    accessibilityRole="button"
                  >
                    <ThemedText
                      variant="small"
                      style={[
                        editorialType.actionLabel,
                        { color: form.qid5Ynx === 'X' ? colors.successText : colors.textSecondary },
                      ]}
                    >
                      Never
                    </ThemedText>
                  </Pressable>
                </View>
              </View>

              {renderYnQuestion(6, 'Do you consume 5 or more standard alcoholic drinks on a single occasion?', 'qid6Yn', 'Binge drinking screening')}
              {renderYnQuestion(7, 'Has a relative, friend, or healthcare worker expressed concern about your drinking?', 'qid7Yn')}
              {renderYnQuestion(8, 'Have you failed to do what was normally expected of you because of drinking?', 'qid8Yn')}
            </View>

            {/* Section 3: Nutrition & Diet (Q9–Q12) */}
            {renderSectionHeader(
              'SECTION 3',
              'Diet & Nutrition',
              'Evaluation of dietary habits, salt, sugar, and fat intake.',
            )}
            <View style={[styles.cardsGrid, { gap: spacing.md }]}>
              {renderYnQuestion(9, 'Do you eat at least 3 to 5 servings of vegetables and fruits daily?', 'qid9Yn')}
              {renderYnQuestion(10, 'Do you regularly eat high-fat, deep-fried foods, or processed meats?', 'qid10Yn')}
              {renderYnQuestion(11, 'Do you frequently add table salt, soy sauce, or patis to meals?', 'qid11Yn')}
              {renderYnQuestion(12, 'Do you drink sugary beverages (soda, sweet tea, energy drinks) daily?', 'qid12Yn')}
            </View>

            {/* Section 4: Physical Activity (Q13–Q16) */}
            {renderSectionHeader(
              'SECTION 4',
              'Physical Activity',
              'Assessment of aerobic activity and sedentary lifestyle.',
            )}
            <View style={[styles.cardsGrid, { gap: spacing.md }]}>
              {renderYnQuestion(13, 'Do you engage in at least 150 minutes of moderate-intensity activity weekly?', 'qid13Yn', 'e.g. brisk walking, cycling, jogging')}
              {renderYnQuestion(14, 'Do you spend 3 or more continuous hours sitting or reclining each day?', 'qid14Yn')}
              {renderYnQuestion(15, 'Does your work or daily routine involve vigorous physical labor?', 'qid15Yn')}
              {renderYnQuestion(16, 'Do you walk or bicycle for at least 10 minutes continuously to travel?', 'qid16Yn')}
            </View>

            {/* Section 5: Cardiovascular Risk Score (Q17) */}
            {renderSectionHeader(
              'SECTION 5',
              'WHO/ISH Cardiovascular Risk',
              '10-year risk prediction of fatal or non-fatal CVD events.',
            )}
            <View
              style={[
                styles.questionCard,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderRadius: radii.xl,
                  padding: spacing.lg,
                  gap: spacing.sm,
                },
              ]}
            >
              <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
                QUESTION 17
              </ThemedText>
              <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
                WHO/ISH 10-Year CVD Risk Prediction Score
              </ThemedText>
              <ThemedText variant="small" color="textMuted" style={editorialType.metricLabel}>
                Computed by your clinic provider based on age, gender, blood pressure, smoking, and blood sugar.
              </ThemedText>

              <Pressable
                style={[
                  styles.pickerTrigger,
                  {
                    backgroundColor: colors.card,
                    borderRadius: radii.lg,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.md,
                  },
                ]}
                onPress={() => setShowQ17Modal(true)}
                accessibilityRole="button"
              >
                <ThemedText
                  variant="body"
                  color={form.qid17Abcde ? 'text' : 'textMuted'}
                  style={editorialType.subtitle}
                >
                  {q17Options.find((o) => o.value === form.qid17Abcde)?.label ?? 'Select Risk Category (A – E)'}
                </ThemedText>
                <AppIcon name="chevronDown" size={sizes.iconSm} color="textMuted" />
              </Pressable>
            </View>

            {/* Section 6: Medical History & Symptoms (Q18, Q23, Q24) */}
            {renderSectionHeader(
              'SECTION 6',
              'Medical & Family History',
              'Pre-existing diagnoses and genetic predispositions.',
            )}
            <View style={[styles.cardsGrid, { gap: spacing.md }]}>
              {renderYnQuestion(18, 'Have you been diagnosed with hypertension or taking blood pressure medication?', 'qid18Yn')}
              {renderYnQuestion(23, 'Have you been diagnosed with diabetes or taking diabetes medication?', 'qid23Yn')}
              {renderYnQuestion(24, 'Do you have a family history of premature cardiovascular disease, stroke, or diabetes?', 'qid24Yn')}
            </View>

            {/* Section 7: Clinical Measurements & Lab Monitoring (Q19–Q22) */}
            {renderSectionHeader(
              'SECTION 7',
              'Laboratory Checks & Biomarkers',
              'Diagnostic lab results recorded under PhilHealth YAKAP benefits.',
            )}
            <View style={[styles.cardsGrid, { gap: spacing.md }]}>
              {renderYnQuestion(
                19,
                'Has Fasting Blood Sugar (FBS) been tested?',
                'qid19Yn',
                undefined,
                'Tested',
                'Not Tested',
                form.qid19Yn === 'Y' ? (
                  <View style={[styles.labSubFields, { marginTop: spacing.xs, gap: spacing.sm }]}>
                    <ProfileFormGrid>
                      <ProfileFormField
                        label="FBS Value (mg/dL)"
                        value={form.qid19FbsMgdl}
                        onChangeText={handleFbsMgdlChange}
                        keyboardType="numeric"
                        placeholder="e.g. 95.0"
                      />
                      <ProfileFormField
                        label="FBS Value (mmol/L) (Auto-computed)"
                        value={form.qid19FbsMmol}
                        onChangeText={(val) => updateField('qid19FbsMmol', val)}
                        keyboardType="numeric"
                        placeholder="e.g. 5.27"
                      />
                    </ProfileFormGrid>
                    <ProfileDatePicker
                      label="FBS Test Date"
                      value={form.qid19FbsDate}
                      onChange={(val) => updateField('qid19FbsDate', val)}
                    />
                  </View>
                ) : null,
              )}

              {renderYnQuestion(
                20,
                'Has Total Cholesterol been tested?',
                'qid20Yn',
                undefined,
                'Tested',
                'Not Tested',
                form.qid20Yn === 'Y' ? (
                  <View style={[styles.labSubFields, { marginTop: spacing.xs, gap: spacing.sm }]}>
                    <ProfileFormGrid>
                      <ProfileFormField
                        label="Cholesterol Value (mg/dL)"
                        value={form.qid20CholeVal}
                        onChangeText={(val) => updateField('qid20CholeVal', val)}
                        keyboardType="numeric"
                        placeholder="e.g. 185.0"
                      />
                      <ProfileDatePicker
                        label="Cholesterol Test Date"
                        value={form.qid20CholeDate}
                        onChange={(val) => updateField('qid20CholeDate', val)}
                      />
                    </ProfileFormGrid>
                  </View>
                ) : null,
              )}

              {renderYnQuestion(
                21,
                'Has Urine Ketones test been performed?',
                'qid21Yn',
                undefined,
                'Tested',
                'Not Tested',
                form.qid21Yn === 'Y' ? (
                  <View style={[styles.labSubFields, { marginTop: spacing.xs, gap: spacing.sm }]}>
                    <ProfileFormGrid>
                      <ProfileFormField
                        label="Ketones Value (mg/dL or Scale 0–4)"
                        value={form.qid21KetonVal}
                        onChangeText={(val) => updateField('qid21KetonVal', val)}
                        keyboardType="numeric"
                        placeholder="e.g. 0 (Negative)"
                      />
                      <ProfileDatePicker
                        label="Ketones Test Date"
                        value={form.qid21KetonDate}
                        onChange={(val) => updateField('qid21KetonDate', val)}
                      />
                    </ProfileFormGrid>
                  </View>
                ) : null,
              )}

              {renderYnQuestion(
                22,
                'Has Urine Protein (Albumin) test been performed?',
                'qid22Yn',
                undefined,
                'Tested',
                'Not Tested',
                form.qid22Yn === 'Y' ? (
                  <View style={[styles.labSubFields, { marginTop: spacing.xs, gap: spacing.sm }]}>
                    <ProfileFormGrid>
                      <ProfileFormField
                        label="Protein Value (mg/dL or Scale 0–4)"
                        value={form.qid22ProteinVal}
                        onChangeText={(val) => updateField('qid22ProteinVal', val)}
                        keyboardType="numeric"
                        placeholder="e.g. 0 (Negative)"
                      />
                      <ProfileDatePicker
                        label="Protein Test Date"
                        value={form.qid22ProteinDate}
                        onChange={(val) => updateField('qid22ProteinDate', val)}
                      />
                    </ProfileFormGrid>
                  </View>
                ) : null,
              )}
            </View>
          </View>
        </ScrollContainer>

        {/* Save Bar */}
        <ProfileSaveBar
          onSave={handleSave}
          saving={isSaving}
          isDirty={isDirty}
          label="Save & Sync NCD Assessment"
        />

        {/* Modal for Q17 CVD Risk selection */}
        <ProfileSelectModal
          visible={showQ17Modal}
          title="WHO/ISH CVD Risk Category"
          options={q17Options}
          selected={form.qid17Abcde}
          onSelect={(val) => {
            updateField('qid17Abcde', val);
            setShowQ17Modal(false);
          }}
          onClose={() => setShowQ17Modal(false)}
        />
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    position: 'relative',
  },
  flex: { flex: 1 },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
  },
  maxContainer: {
    width: '100%',
  },
  progressStrip: {},
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionHeader: {},
  cardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  cardDesktop: {
    width: '48.8%',
  },
  cardCompact: {
    width: '100%',
  },
  questionCard: {},
  ynButtonGroup: {
    flexDirection: 'row',
  },
  ynButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerTrigger: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  labSubFields: {},
});
