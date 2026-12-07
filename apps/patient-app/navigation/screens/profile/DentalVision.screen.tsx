import { useEffect, useState, useRef, useCallback } from 'react';
import { ScrollView, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useForm, Controller } from 'react-hook-form';
import { db } from '@db/index';
import { patientDentalVision } from '@db/schema/patientDentalVision';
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

type CorrectiveLenses = 'None' | 'Glasses' | 'Contacts' | 'Both' | string;

type FormValues = {
  dentistName: string;
  dentistClinic: string;
  orthodonticDevice: string;
  eyeDoctorName: string;
  correctiveLenses: CorrectiveLenses | '';
};

function normalizeCorrectiveLenses(value: string): 'None' | 'Glasses' | 'Contacts' | 'Both' | null {
  const lower = value.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'none') return 'None';
  if (lower === 'glasses' || lower === 'eyeglasses') return 'Glasses';
  if (lower === 'contacts' || lower === 'contact lenses') return 'Contacts';
  if (lower === 'both') return 'Both';
  return null;
}

function resolveLensesDisplay(
  options: Array<{ label: string; value: string }>,
  value: string,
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

  const canonical = normalizeCorrectiveLenses(value);
  if (canonical === 'Glasses') {
    return options.find((o) => o.label.toLowerCase().includes('glass'))?.label ?? value;
  }
  if (canonical === 'Contacts') {
    return options.find((o) => o.label.toLowerCase().includes('contact'))?.label ?? value;
  }
  if (canonical) {
    return options.find((o) => o.label.toLowerCase() === canonical.toLowerCase())?.label ?? value;
  }
  return value;
}

export default function DentalVisionScreen() {
  const { selectOptions: lensesOptions } = useEhrOptions('corrective_lenses');
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { spacing } = useAppTheme();
  const layout = useScreenLayout();
  const navigation = useNavigation();
  const headerHeight = useSafeHeaderHeight();
  const [saving, setSaving] = useState(false);
  const [lensesModal, setLensesModal] = useState(false);

  const { control, handleSubmit, reset, watch, formState: { isDirty } } = useForm<FormValues>({
    defaultValues: { dentistName: '', dentistClinic: '', orthodonticDevice: '', eyeDoctorName: '', correctiveLenses: '' },
  });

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
      const row = await db.query.patientDentalVision.findFirst({
        where: eq(patientDentalVision.patientId, patientId),
      });
      if (row && isMountedRef.current && !isDirtyRef.current && !isSavingRef.current) {
        setHasRecord(true);
        reset({
          dentistName: row.dentistName ?? '',
          dentistClinic: row.dentistClinic ?? '',
          orthodonticDevice: row.orthodonticDevice ?? '',
          eyeDoctorName: row.eyeDoctorName ?? '',
          correctiveLenses: (row.correctiveLenses as CorrectiveLenses) ?? '',
        });
      }
    } catch (err) {
      console.warn('[DentalVision] Failed to load from SQLite:', err);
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
      const normalizedLenses = normalizeCorrectiveLenses(data.correctiveLenses);
      const payload = {
        patientId,
        dentistName: data.dentistName.trim() || null,
        dentistClinic: data.dentistClinic.trim() || null,
        orthodonticDevice: data.orthodonticDevice.trim() || null,
        eyeDoctorName: data.eyeDoctorName.trim() || null,
        correctiveLenses: normalizedLenses,
        updatedAt: new Date(),
      };

      const existingRows = await db
        .select({ id: patientDentalVision.id })
        .from(patientDentalVision)
        .where(eq(patientDentalVision.patientId, patientId))
        .limit(1);

      if (hasRecord || existingRows.length > 0) {
        await db
          .update(patientDentalVision)
          .set(payload)
          .where(eq(patientDentalVision.patientId, patientId));
        setHasRecord(true);
      } else {
        await db.insert(patientDentalVision).values({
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
        dialog.alert('Saved Offline', 'Your dental & vision record has been saved locally and will sync when you are back online.', [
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
        dialog.alert('Saved', 'Your dental & vision record has been updated successfully.', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save dental & vision record.');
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
          <ProfileSectionHeader title="Dental Health" />
          <Controller control={control} name="dentistName" render={({ field }) => (
            <ProfileFormField label="Dentist Name" value={field.value} onChangeText={field.onChange} placeholder="Optional" />
          )} />
          <Controller control={control} name="dentistClinic" render={({ field }) => (
            <ProfileFormField label="Dental Clinic" value={field.value} onChangeText={field.onChange} placeholder="Optional" />
          )} />
          <Controller control={control} name="orthodonticDevice" render={({ field }) => (
            <ProfileFormField label="Orthodontic Device / Appliance" value={field.value} onChangeText={field.onChange} placeholder="e.g. Braces, Retainer, Dentures" />
          )} />

          <ProfileSectionHeader title="Vision Health" />
          <Controller control={control} name="eyeDoctorName" render={({ field }) => (
            <ProfileFormField label="Eye Doctor / Ophthalmologist" value={field.value} onChangeText={field.onChange} placeholder="Optional" />
          )} />
          <Controller control={control} name="correctiveLenses" render={({ field }) => (
            <ProfileFormField label="Corrective Lenses" value={resolveLensesDisplay(lensesOptions, field.value)} onPressIn={() => setLensesModal(true)} placeholder="Select option" picker />
          )} />
        </ScrollView>
        <ProfileSaveBar onSave={onSave} saving={saving} isDirty={isDirty} />
        <Controller control={control} name="correctiveLenses" render={({ field }) => (
          <ProfileSelectModal visible={lensesModal} title="Corrective Lenses" options={lensesOptions} selected={resolveLensesDisplay(lensesOptions, field.value)} onSelect={field.onChange} onClose={() => setLensesModal(false)} />
        )} />
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingBottom: 48 },
});
