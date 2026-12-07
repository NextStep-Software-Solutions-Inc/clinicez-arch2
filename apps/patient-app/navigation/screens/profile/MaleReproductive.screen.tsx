import { useEffect, useState, useRef, useCallback } from 'react';
import { ScrollView, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useForm, Controller } from 'react-hook-form';
import { db } from '@db/index';
import { patientMaleReproductive } from '@db/schema/patientMaleReproductive';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'expo-crypto';
import ProfileFormField from 'components/profile/ProfileFormField';
import ProfileToggle from 'components/profile/ProfileToggle';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import ProfileSaveBar from 'components/profile/ProfileSaveBar';
import ProfileDatePicker from 'components/profile/ProfileDatePicker';
import Screen from 'components/layout/Screen';
import { usePatientId } from 'hooks/usePatientId';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { dialog } from '@utils/dialog';
import { flushAndSyncProfile } from 'services/api/syncService';
import { useProfileSync } from 'hooks/useProfileSync';
import { useSafeHeaderHeight } from 'hooks/useSafeHeaderHeight';

type FormValues = { hasVasectomy: boolean; vasectomyDate: string; conditions: string; };

export default function MaleReproductiveScreen() {
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { spacing } = useAppTheme();
  const layout = useScreenLayout();
  const navigation = useNavigation();
  const headerHeight = useSafeHeaderHeight();
  const [saving, setSaving] = useState(false);
  const { control, handleSubmit, reset, watch, formState: { isDirty } } = useForm<FormValues>({
    defaultValues: { hasVasectomy: false, vasectomyDate: '', conditions: '' },
  });
  const hasVasectomy = watch('hasVasectomy');

  const [hasRecord, setHasRecord] = useState(false);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const isSavingRef = useRef(false);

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
      const row = await db.query.patientMaleReproductive.findFirst({
        where: eq(patientMaleReproductive.patientId, patientId),
      });
      if (row && !isDirtyRef.current && !isSavingRef.current) {
        setHasRecord(true);
        reset({
          hasVasectomy: row.hasVasectomy ?? false,
          vasectomyDate: row.vasectomyDate ?? '',
          conditions: row.conditions ?? '',
        });
      }
    } catch (err) {
      console.warn('[MaleReproductive] Failed to load from SQLite:', err);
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
        hasVasectomy: data.hasVasectomy,
        vasectomyDate: data.hasVasectomy ? (data.vasectomyDate || null) : null,
        conditions: data.conditions.trim() || null,
        updatedAt: new Date(),
      };
      const existingRows = await db
        .select({ id: patientMaleReproductive.id })
        .from(patientMaleReproductive)
        .where(eq(patientMaleReproductive.patientId, patientId))
        .limit(1);

      if (hasRecord || existingRows.length > 0) {
        await db
          .update(patientMaleReproductive)
          .set(payload)
          .where(eq(patientMaleReproductive.patientId, patientId));
        setHasRecord(true);
      } else {
        await db.insert(patientMaleReproductive).values({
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
        dialog.alert('Saved Offline', 'Your reproductive health record has been saved locally and will sync when you are back online.', [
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
        dialog.alert('Saved', 'Your reproductive health record has been updated successfully.', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save reproductive health record.');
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
          <ProfileSectionHeader title="Male Reproductive Health" />
          <Controller control={control} name="hasVasectomy" render={({ field }) => (
            <ProfileToggle label="Has Vasectomy" value={field.value} onValueChange={field.onChange} />
          )} />
          {hasVasectomy && (
            <Controller control={control} name="vasectomyDate" render={({ field }) => (
              <ProfileDatePicker label="Vasectomy Date" value={field.value} onChange={field.onChange} />
            )} />
          )}
          <Controller control={control} name="conditions" render={({ field }) => (
            <ProfileFormField label="Known Conditions / Notes" value={field.value} onChangeText={field.onChange} multiline placeholder="e.g. BPH, Varicocele, Prostate issues" />
          )} />
        </ScrollView>
        <ProfileSaveBar onSave={onSave} saving={saving} isDirty={isDirty} />
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingBottom: 48 },
});
