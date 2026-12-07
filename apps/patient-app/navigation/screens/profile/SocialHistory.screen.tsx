import { useEffect, useState, useRef, useCallback } from 'react';
import { ScrollView, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useForm, Controller } from 'react-hook-form';
import { db } from '@db/index';
import { patientSocialHistory } from '@db/schema/patientSocialHistory';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'expo-crypto';
import ProfileFormField from 'components/profile/ProfileFormField';
import ProfileSelectModal from 'components/profile/ProfileSelectModal';
import ProfileToggle from 'components/profile/ProfileToggle';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import ProfileSaveBar from 'components/profile/ProfileSaveBar';
import { usePatientId } from 'hooks/usePatientId';
import Screen from 'components/layout/Screen';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { dialog } from '@utils/dialog';
import { flushAndSyncProfile } from 'services/api/syncService';
import { useProfileSync } from 'hooks/useProfileSync';
import { useSafeHeaderHeight } from 'hooks/useSafeHeaderHeight';
import { useEhrOptions } from 'hooks/useEhrOptions';

type TobaccoStatus = 'Never' | 'Former' | 'Current' | string;
type SleepQuality = 'Good' | 'Fair' | 'Poor' | string;

function parseOptionalInt(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parsed = parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseOptionalFloat(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parsed = parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeTobaccoForStorage(val: string): 'Never' | 'Former' | 'Current' | null {
  const lower = val.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes('never')) return 'Never';
  if (lower.includes('former') || lower.includes('quit')) return 'Former';
  if (lower.includes('current')) return 'Current';
  return null;
}

function resolveOptionLabel(
  options: Array<{ label: string; value: string }>,
  value: string,
  kind?: 'tobacco' | 'activity' | 'sleep',
): string {
  if (!value) return '';
  const lower = value.trim().toLowerCase();
  const exact = options.find(
    (o) =>
      o.value === value ||
      o.label === value ||
      o.value.toLowerCase() === lower ||
      o.label.toLowerCase() === lower,
  );
  if (exact) return exact.label;

  if (kind === 'tobacco') {
    if (lower.includes('never')) return options.find((o) => o.label.toLowerCase().includes('never'))?.label ?? value;
    if (lower.includes('former') || lower.includes('quit')) return options.find((o) => o.label.toLowerCase().includes('former'))?.label ?? value;
    if (lower.includes('current')) return options.find((o) => o.label.toLowerCase().includes('current'))?.label ?? value;
  } else if (kind === 'activity') {
    if (lower === 'sedentary') return options.find((o) => o.label.toLowerCase().includes('sedentary'))?.label ?? value;
    if (lower === 'lightlyactive') return options.find((o) => o.label.toLowerCase().includes('light'))?.label ?? value;
    if (lower === 'moderatelyactive') return options.find((o) => o.label.toLowerCase().includes('moderate'))?.label ?? value;
    if (lower === 'veryactive') return options.find((o) => o.label.toLowerCase().includes('vigorous') || o.label.toLowerCase().includes('very'))?.label ?? value;
  } else if (kind === 'sleep') {
    if (lower === 'good') return options.find((o) => o.label.toLowerCase().includes('restful') || o.label.toLowerCase().includes('adequate'))?.label ?? value;
    if (lower === 'fair') return options.find((o) => o.label.toLowerCase().includes('irregular') || o.label.toLowerCase().includes('short'))?.label ?? value;
    if (lower === 'poor') return options.find((o) => o.label.toLowerCase().includes('disturbed') || o.label.toLowerCase().includes('insomnia'))?.label ?? value;
  }

  return value;
}

type FormValues = {
  tobaccoStatus: TobaccoStatus | '';
  cigsPerDay: string;
  quitDate: string;
  otherTobaccoProducts: string;
  alcoholUseLevel: string;
  alcoholType: string;
  alcoholFrequencyDaysPerWeek: string;
  alcoholQuantityPerOccasion: string;
  substanceUse: boolean;
  substanceName: string;
  substanceRoute: string;
  substanceFrequency: string;
  activityLevel: string;
  exerciseType: string;
  exerciseFrequencyDaysPerWeek: string;
  dietPattern: string;
  foodRestrictions: string;
  sleepAvgHours: string;
  sleepQuality: SleepQuality | '';
  waterIntake: string;
  caffeineUse: string;
  dailyScreenTime: string;
};

export default function SocialHistoryScreen() {
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { spacing } = useAppTheme();
  const layout = useScreenLayout();
  const navigation = useNavigation();
  const headerHeight = useSafeHeaderHeight();

  const { selectOptions: tobaccoOptions } = useEhrOptions('smoking_status');
  const { selectOptions: alcoholOptions } = useEhrOptions('alcohol_type');
  const { selectOptions: activityOptions } = useEhrOptions('physical_activity');
  const { selectOptions: sleepQualityOptions } = useEhrOptions('sleep_pattern');
  const [saving, setSaving] = useState(false);
  const [modal, setModal] = useState<'tobacco' | 'alcohol' | 'activity' | 'sleep' | null>(null);

  const { control, handleSubmit, reset, watch, formState: { isDirty } } = useForm<FormValues>({
    defaultValues: {
      tobaccoStatus: '', cigsPerDay: '', quitDate: '', otherTobaccoProducts: '',
      alcoholUseLevel: '', alcoholType: '', alcoholFrequencyDaysPerWeek: '', alcoholQuantityPerOccasion: '',
      substanceUse: false, substanceName: '', substanceRoute: '', substanceFrequency: '',
      activityLevel: '', exerciseType: '', exerciseFrequencyDaysPerWeek: '',
      dietPattern: '', foodRestrictions: '',
      sleepAvgHours: '', sleepQuality: '', waterIntake: '', caffeineUse: '', dailyScreenTime: '',
    },
  });

  const tobaccoStatus = watch('tobaccoStatus');
  const substanceUse = watch('substanceUse');
  const alcoholUseLevel = watch('alcoholUseLevel');

  const normalizedTobacco = (tobaccoStatus || '').trim().toLowerCase();
  const isCurrentSmoker = normalizedTobacco === 'current' || normalizedTobacco.includes('current');
  const isFormerSmoker = normalizedTobacco === 'former' || normalizedTobacco.includes('former') || normalizedTobacco.includes('quit');
  const isNeverSmoker = normalizedTobacco === 'never' || normalizedTobacco.includes('never');

  const [hasRecord, setHasRecord] = useState(false);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const isSavingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const subscription = watch((_value, { type }) => {
      if (type === 'change') {
        isDirtyRef.current = true;
      }
    });
    return () => subscription.unsubscribe();
  }, [watch]);

  const load = useCallback(async () => {
    if (!patientId || isDirtyRef.current) return;
    if (isSavingRef.current) return;
    try {
      const row = await db.query.patientSocialHistory.findFirst({
        where: eq(patientSocialHistory.patientId, patientId),
      });
      if (row && isMountedRef.current && !isDirtyRef.current && !isSavingRef.current) {
        setHasRecord(true);
        reset({
          tobaccoStatus: row.tobaccoStatus ?? '',
          cigsPerDay: row.cigsPerDay?.toString() ?? '',
          quitDate: row.quitDate ?? '',
          otherTobaccoProducts: row.otherTobaccoProducts ?? '',
          alcoholUseLevel: row.alcoholUseLevel ?? '',
          alcoholType: row.alcoholType ?? '',
          alcoholFrequencyDaysPerWeek: row.alcoholFrequencyDaysPerWeek?.toString() ?? '',
          alcoholQuantityPerOccasion: row.alcoholQuantityPerOccasion?.toString() ?? '',
          substanceUse: row.substanceUse ?? false,
          substanceName: row.substanceName ?? '',
          substanceRoute: row.substanceRoute ?? '',
          substanceFrequency: row.substanceFrequency ?? '',
          activityLevel: row.activityLevel ?? '',
          exerciseType: row.exerciseType ?? '',
          exerciseFrequencyDaysPerWeek: row.exerciseFrequencyDaysPerWeek?.toString() ?? '',
          dietPattern: row.dietPattern ?? '',
          foodRestrictions: row.foodRestrictions ?? '',
          sleepAvgHours: row.sleepAvgHours?.toString() ?? '',
          sleepQuality: row.sleepQuality ?? '',
          waterIntake: row.waterIntake ?? '',
          caffeineUse: row.caffeineUse ?? '',
          dailyScreenTime: row.dailyScreenTime ?? '',
        });
      }
    } catch (err) {
      console.warn('[SocialHistory] Failed to load from SQLite:', err);
    }
  }, [patientId, reset]);

  useEffect(() => {
    load();
  }, [load]);

  useProfileSync(load, { isDirtyRef });

  const onSave = handleSubmit(async (data) => {
    isSavingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        patientId,
        tobaccoStatus: normalizeTobaccoForStorage(data.tobaccoStatus),
        cigsPerDay: parseOptionalInt(data.cigsPerDay),
        quitDate: data.quitDate.trim() || null,
        otherTobaccoProducts: data.otherTobaccoProducts.trim() || null,
        alcoholUseLevel: data.alcoholUseLevel.trim() || null,
        alcoholType: data.alcoholType.trim() || null,
        alcoholFrequencyDaysPerWeek: parseOptionalInt(data.alcoholFrequencyDaysPerWeek),
        alcoholQuantityPerOccasion: parseOptionalInt(data.alcoholQuantityPerOccasion),
        substanceUse: data.substanceUse,
        substanceName: data.substanceName.trim() || null,
        substanceRoute: data.substanceRoute.trim() || null,
        substanceFrequency: data.substanceFrequency.trim() || null,
        activityLevel: data.activityLevel.trim() || null,
        exerciseType: data.exerciseType.trim() || null,
        exerciseFrequencyDaysPerWeek: parseOptionalInt(data.exerciseFrequencyDaysPerWeek),
        dietPattern: data.dietPattern.trim() || null,
        foodRestrictions: data.foodRestrictions.trim() || null,
        sleepAvgHours: parseOptionalFloat(data.sleepAvgHours),
        sleepQuality: (data.sleepQuality.trim() || null) as 'Good' | 'Fair' | 'Poor' | null,
        waterIntake: data.waterIntake.trim() || null,
        caffeineUse: data.caffeineUse.trim() || null,
        dailyScreenTime: data.dailyScreenTime.trim() || null,
        updatedAt: new Date(),
      };
      const existingRows = await db
        .select({ id: patientSocialHistory.id })
        .from(patientSocialHistory)
        .where(eq(patientSocialHistory.patientId, patientId))
        .limit(1);

      if (hasRecord || existingRows.length > 0) {
        await db
          .update(patientSocialHistory)
          .set(payload)
          .where(eq(patientSocialHistory.patientId, patientId));
        setHasRecord(true);
      } else {
        await db.insert(patientSocialHistory).values({
          id: randomUUID(),
          ...payload,
          createdAt: new Date(),
        });
        setHasRecord(true);
      }

      const syncResult = await flushAndSyncProfile(patientId, getToken);

      if (syncResult.isOffline) {
        reset(data);
        isDirtyRef.current = false;
        dialog.alert('Saved Offline', 'Your social history has been saved locally and will sync when you are back online.', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      } else if (!syncResult.success) {
        reset(data);
        isDirtyRef.current = false;
        dialog.alert(
          'Sync Warning',
          `Saved locally, but server sync failed: ${syncResult.reason || 'Server conflict or validation error'}. Changes will retry automatically.`,
          [{ text: 'OK', onPress: () => navigation.goBack() }]
        );
      } else {
        reset(data);
        isDirtyRef.current = false;
        dialog.alert('Saved', 'Your social history has been updated successfully.', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save social history.');
    } finally {
      isSavingRef.current = false;
      setSaving(false);
    }
  });

  return (
    <Screen width="full" scroll={false} padded={false}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? headerHeight : 0}
      >
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          contentContainerStyle={[
            styles.content,
            {
              paddingHorizontal: layout.horizontalPadding,
              paddingTop: layout.pageTopPadding,
              paddingBottom: layout.stickyFooterScrollBottomPadding + spacing.xl,
              maxWidth: layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.form),
              width: '100%',
              alignSelf: 'center',
            },
          ]}
        >
          <ProfileSectionHeader title="Tobacco Use" />
        <Controller control={control} name="tobaccoStatus" render={({ field }) => (
          <ProfileFormField label="Tobacco Status" value={resolveOptionLabel(tobaccoOptions, field.value, 'tobacco')} onPressIn={() => setModal('tobacco')} placeholder="Select status" picker />
        )} />
        {isCurrentSmoker && (
          <Controller control={control} name="cigsPerDay" render={({ field }) => (
            <ProfileFormField label="Cigarettes Per Day" value={field.value} onChangeText={field.onChange} keyboardType="numeric" />
          )} />
        )}
        {isFormerSmoker && (
          <Controller control={control} name="quitDate" render={({ field }) => (
            <ProfileFormField label="Quit Date / Year" value={field.value} onChangeText={field.onChange} placeholder="e.g. 2020" />
          )} />
        )}
        {!isNeverSmoker && normalizedTobacco !== '' && (
          <Controller control={control} name="otherTobaccoProducts" render={({ field }) => (
            <ProfileFormField label="Other Tobacco Products" value={field.value} onChangeText={field.onChange} placeholder="e.g. Vape, Chewing tobacco" />
          )} />
        )}

        <ProfileSectionHeader title="Alcohol Use" />
        <Controller control={control} name="alcoholUseLevel" render={({ field }) => (
          <ProfileFormField label="Alcohol Use Level" value={resolveOptionLabel(alcoholOptions, field.value)} onPressIn={() => setModal('alcohol')} placeholder="Select level" picker />
        )} />
        {alcoholUseLevel !== 'None' && alcoholUseLevel !== '' && (
          <>
            <Controller control={control} name="alcoholType" render={({ field }) => (
              <ProfileFormField label="Type of Alcohol" value={field.value} onChangeText={field.onChange} placeholder="e.g. Beer, Wine, Spirits" />
            )} />
            <Controller control={control} name="alcoholFrequencyDaysPerWeek" render={({ field }) => (
              <ProfileFormField label="Days Per Week" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="0–7" />
            )} />
            <Controller control={control} name="alcoholQuantityPerOccasion" render={({ field }) => (
              <ProfileFormField label="Quantity Per Occasion" value={field.value} onChangeText={field.onChange} placeholder="e.g. 2 bottles" />
            )} />
          </>
        )}

        <ProfileSectionHeader title="Substance Use" />
        <Controller control={control} name="substanceUse" render={({ field }) => (
          <ProfileToggle label="Recreational Substance Use" value={field.value} onValueChange={field.onChange} />
        )} />
        {substanceUse && (
          <>
            <Controller control={control} name="substanceName" render={({ field }) => (
              <ProfileFormField label="Substance Name" value={field.value} onChangeText={field.onChange} placeholder="Optional" />
            )} />
            <Controller control={control} name="substanceRoute" render={({ field }) => (
              <ProfileFormField label="Route" value={field.value} onChangeText={field.onChange} placeholder="e.g. Oral, Inhaled" />
            )} />
            <Controller control={control} name="substanceFrequency" render={({ field }) => (
              <ProfileFormField label="Frequency" value={field.value} onChangeText={field.onChange} placeholder="e.g. Weekly" />
            )} />
          </>
        )}

        <ProfileSectionHeader title="Physical Activity" />
        <Controller control={control} name="activityLevel" render={({ field }) => (
          <ProfileFormField label="Activity Level" value={resolveOptionLabel(activityOptions, field.value, 'activity')} onPressIn={() => setModal('activity')} placeholder="Select level" picker />
        )} />
        <Controller control={control} name="exerciseType" render={({ field }) => (
          <ProfileFormField label="Exercise Type" value={field.value} onChangeText={field.onChange} placeholder="e.g. Walking, Swimming, Gym" />
        )} />
        <Controller control={control} name="exerciseFrequencyDaysPerWeek" render={({ field }) => (
          <ProfileFormField label="Exercise Days Per Week" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="0–7" />
        )} />

        <ProfileSectionHeader title="Diet & Nutrition" />
        <Controller control={control} name="dietPattern" render={({ field }) => (
          <ProfileFormField label="Diet Pattern" value={field.value} onChangeText={field.onChange} placeholder="e.g. Regular Filipino diet, Vegetarian" />
        )} />
        <Controller control={control} name="foodRestrictions" render={({ field }) => (
          <ProfileFormField label="Food Restrictions / Allergies" value={field.value} onChangeText={field.onChange} placeholder="e.g. Lactose-free, Low sodium" />
        )} />

        <ProfileSectionHeader title="Sleep & Wellness" />
        <Controller control={control} name="sleepAvgHours" render={({ field }) => (
          <ProfileFormField label="Average Sleep Hours" value={field.value} onChangeText={field.onChange} keyboardType="decimal-pad" placeholder="e.g. 7.5" />
        )} />
        <Controller control={control} name="sleepQuality" render={({ field }) => (
          <ProfileFormField label="Sleep Quality" value={resolveOptionLabel(sleepQualityOptions, field.value, 'sleep')} onPressIn={() => setModal('sleep')} placeholder="Select quality" picker />
        )} />
        <Controller control={control} name="waterIntake" render={({ field }) => (
          <ProfileFormField label="Daily Water Intake" value={field.value} onChangeText={field.onChange} placeholder="e.g. 8 glasses" />
        )} />
        <Controller control={control} name="caffeineUse" render={({ field }) => (
          <ProfileFormField label="Caffeine Use" value={field.value} onChangeText={field.onChange} placeholder="e.g. 2 cups coffee/day" />
        )} />
        <Controller control={control} name="dailyScreenTime" render={({ field }) => (
          <ProfileFormField label="Daily Screen Time" value={field.value} onChangeText={field.onChange} placeholder="e.g. 6 hours" />
        )} />
      </ScrollView>

      <ProfileSaveBar onSave={onSave} saving={saving} isDirty={isDirty} />

      <Controller control={control} name="tobaccoStatus" render={({ field }) => (
        <ProfileSelectModal visible={modal === 'tobacco'} title="Tobacco Status" options={tobaccoOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
      )} />
      <Controller control={control} name="alcoholUseLevel" render={({ field }) => (
        <ProfileSelectModal visible={modal === 'alcohol'} title="Alcohol Use Level" options={alcoholOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
      )} />
      <Controller control={control} name="activityLevel" render={({ field }) => (
        <ProfileSelectModal visible={modal === 'activity'} title="Activity Level" options={activityOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
      )} />
      <Controller control={control} name="sleepQuality" render={({ field }) => (
        <ProfileSelectModal visible={modal === 'sleep'} title="Sleep Quality" options={sleepQualityOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
      )} />
    </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingBottom: 48 },
});
