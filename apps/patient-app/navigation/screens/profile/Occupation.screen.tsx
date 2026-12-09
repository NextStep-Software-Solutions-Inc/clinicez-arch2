import { useEffect, useState, useRef, useCallback } from 'react';
import { ScrollView, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useForm, Controller } from 'react-hook-form';
import { db } from '@db/index';
import { patientOccupation } from '@db/schema/patientOccupation';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'expo-crypto';
import ProfileFormField from 'components/profile/ProfileFormField';
import ProfileSelectModal from 'components/profile/ProfileSelectModal';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import ProfileSaveBar from 'components/profile/ProfileSaveBar';
import Screen from 'components/layout/Screen';
import { usePatientId } from 'hooks/usePatientId';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { dialog } from '@utils/dialog';
import { flushAndSyncProfile } from 'services/api/syncService';
import { useProfileSync } from 'hooks/useProfileSync';
import { useSafeHeaderHeight } from 'hooks/useSafeHeaderHeight';
import { useEhrOptions } from 'hooks/useEhrOptions';

type WorkEnvironment = 'Office' | 'Field' | 'Factory' | 'Healthcare' | 'Agriculture' | 'Other';

type FormValues = {
  occupation: string;
  employer: string;
  industry: string;
  workEnvironment: WorkEnvironment | '';
  yearsInOccupation: string;
  hazardExposure: string;
};

export default function OccupationScreen() {
  const { selectOptions: workEnvOptions } = useEhrOptions('work_environment');
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { spacing } = useAppTheme();
  const layout = useScreenLayout();
  const navigation = useNavigation();
  const headerHeight = useSafeHeaderHeight();
  const [saving, setSaving] = useState(false);
  const [envModal, setEnvModal] = useState(false);

  const { control, handleSubmit, reset, watch, formState: { isDirty } } = useForm<FormValues>({
    defaultValues: { occupation: '', employer: '', industry: '', workEnvironment: '', yearsInOccupation: '', hazardExposure: '' },
  });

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
      const row = await db.query.patientOccupation.findFirst({
        where: eq(patientOccupation.patientId, patientId),
      });
      if (row && !isDirtyRef.current && !isSavingRef.current) {
        setHasRecord(true);
        reset({
          occupation: row.occupation ?? '',
          employer: row.employer ?? '',
          industry: row.industry ?? '',
          workEnvironment: (row.workEnvironment as WorkEnvironment) ?? '',
          yearsInOccupation: row.yearsInOccupation?.toString() ?? '',
          hazardExposure: row.hazardExposure ?? '',
        });
      }
    } catch (err) {
      console.warn('[Occupation] Failed to load from SQLite:', err);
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
        ...data,
        patientId,
        workEnvironment: data.workEnvironment || null,
        yearsInOccupation: data.yearsInOccupation ? parseInt(data.yearsInOccupation, 10) : null,
        updatedAt: new Date(),
      };
      const existingRows = await db
        .select({ id: patientOccupation.id })
        .from(patientOccupation)
        .where(eq(patientOccupation.patientId, patientId))
        .limit(1);

      if (hasRecord || existingRows.length > 0) {
        await db
          .update(patientOccupation)
          .set(payload)
          .where(eq(patientOccupation.patientId, patientId));
        setHasRecord(true);
      } else {
        await db.insert(patientOccupation).values({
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
        dialog.alert('Saved Offline', 'Your occupation details have been saved locally and will sync when you are back online.', [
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
        dialog.alert('Saved', 'Your occupation details have been updated successfully.', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save occupation details.');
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
          <ProfileSectionHeader title="Occupation Details" />
          <Controller control={control} name="occupation" render={({ field }) => (
            <ProfileFormField label="Occupation / Job Title" value={field.value} onChangeText={field.onChange} placeholder="e.g. Software Engineer, Nurse" />
          )} />
          <Controller control={control} name="employer" render={({ field }) => (
            <ProfileFormField label="Employer / Company" value={field.value} onChangeText={field.onChange} placeholder="Optional" />
          )} />
          <Controller control={control} name="industry" render={({ field }) => (
            <ProfileFormField label="Industry / Sector" value={field.value} onChangeText={field.onChange} placeholder="e.g. Healthcare, IT, Education" />
          )} />
          <Controller control={control} name="workEnvironment" render={({ field }) => (
            <ProfileFormField label="Work Environment" value={workEnvOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''} onPressIn={() => setEnvModal(true)} placeholder="Select environment" picker />
          )} />
          <Controller control={control} name="yearsInOccupation" render={({ field }) => (
            <ProfileFormField label="Years in Current Occupation" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="Optional" />
          )} />
          <Controller control={control} name="hazardExposure" render={({ field }) => (
            <ProfileFormField label="Occupational Hazard Exposure" value={field.value} onChangeText={field.onChange} multiline placeholder="e.g. Chemical exposure, Radiation, Noise" />
          )} />
        </ScrollView>
        <ProfileSaveBar onSave={onSave} saving={saving} isDirty={isDirty} />
        <Controller control={control} name="workEnvironment" render={({ field }) => (
          <ProfileSelectModal visible={envModal} title="Work Environment" options={workEnvOptions} selected={field.value} onSelect={field.onChange} onClose={() => setEnvModal(false)} />
        )} />
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingBottom: 48 },
});
