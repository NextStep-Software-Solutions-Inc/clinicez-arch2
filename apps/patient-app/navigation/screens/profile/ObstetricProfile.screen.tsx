import { useEffect, useState, useRef, useCallback } from 'react';
import { ScrollView, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useForm, Controller } from 'react-hook-form';
import { db } from '@db/index';
import { patientObstetricProfile } from '@db/schema/patientObstetricProfile';
import { patientPregnancies } from '@db/schema/patientPregnancies';
import { patientContraceptiveHistory } from '@db/schema/patientContraceptiveHistory';
import { eq } from 'drizzle-orm';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import BottomSheetScrollView from '@ui/ThemedBottomSheetScrollView';
import type { BottomSheetModal as BottomSheetModalType } from '@gorhom/bottom-sheet';
import ThemedBottomSheetModal from '@ui/ThemedBottomSheetModal';
import { randomUUID } from 'expo-crypto';
import ProfileFormField from 'components/profile/ProfileFormField';
import ProfileListItemCard from 'components/profile/ProfileListItemCard';
import ProfileAddButton from 'components/profile/ProfileAddButton';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import ProfileSaveBar from 'components/profile/ProfileSaveBar';
import ProfileSelectModal from 'components/profile/ProfileSelectModal';
import ProfileToggle from 'components/profile/ProfileToggle';
import ProfileDatePicker from 'components/profile/ProfileDatePicker';
import Screen from 'components/layout/Screen';
import { usePatientId } from 'hooks/usePatientId';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { dialog } from '@utils/dialog';
import { flushAndSyncProfile, deleteProfileListItem } from 'services/api/syncService';
import { deletePatientPregnancy, deletePatientContraceptiveHistory } from 'services/api/patientApi';
import { useProfileSync } from 'hooks/useProfileSync';
import { useSafeHeaderHeight } from 'hooks/useSafeHeaderHeight';
import { useEhrOptions } from 'hooks/useEhrOptions';

// ── Obstetric Profile Form ──────────────────────────────────────────────────

type ObsForm = {
  menarche: string;
  lastMenstrualPeriod: string;
  cycleLength: string;
  cycleDuration: string;
  dysmenorrhea: string;
  menopauseAge: string;
  gravida: string;
  para: string;
  abortion: string;
  living: string;
};

function parseOptionalInt(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parsed = parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

// ── Pregnancy Form ──────────────────────────────────────────────────────────

type PregForm = {
  id: string | null;
  year: string;
  outcome: string;
  gestationalWeeks: string;
  deliveryMode: string;
  complications: string;
};

// ── Contraceptive Form ──────────────────────────────────────────────────────

type ContraForm = {
  id: string | null;
  method: string;
  isCurrent: boolean;
  startDate: string;
  stopReason: string;
};

export default function ObstetricProfileScreen() {
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { spacing } = useAppTheme();
  const layout = useScreenLayout();
  const navigation = useNavigation();
  const headerHeight = useSafeHeaderHeight();

  const { selectOptions: outcomeOptions } = useEhrOptions('pregnancy_outcome');
  const { selectOptions: deliveryOptions } = useEhrOptions('delivery_type');
  const { selectOptions: contraOptions } = useEhrOptions('contraceptive_method');
  const [saving, setSaving] = useState(false);
  const [savingPreg, setSavingPreg] = useState(false);
  const [savingContra, setSavingContra] = useState(false);
  const [pregnancies, setPregnancies] = useState<any[]>([]);
  const [contraItems, setContraItems] = useState<any[]>([]);
  const [outcomeModal, setOutcomeModal] = useState(false);
  const [deliveryModal, setDeliveryModal] = useState(false);
  const [contraModal, setContraModal] = useState(false);
  const pregSheetRef = useRef<BottomSheetModalType>(null);
  const contraSheetRef = useRef<BottomSheetModalType>(null);

  const {
    control: obsControl,
    handleSubmit: handleObsSubmit,
    reset: resetObsForm,
    watch: watchObs,
    formState: { isDirty: isObsDirty },
  } = useForm<ObsForm>({
    defaultValues: { menarche: '', lastMenstrualPeriod: '', cycleLength: '', cycleDuration: '', dysmenorrhea: '', menopauseAge: '', gravida: '', para: '', abortion: '', living: '' },
  });

  const pregForm = useForm<PregForm>({
    defaultValues: { id: null, year: '', outcome: '', gestationalWeeks: '', deliveryMode: '', complications: '' },
  });

  const contraForm = useForm<ContraForm>({
    defaultValues: { id: null, method: '', isCurrent: false, startDate: '', stopReason: '' },
  });

  const loadPregnancies = useCallback(async () => {
    if (!patientId) return;
    try {
      const rows = await db.select().from(patientPregnancies).where(eq(patientPregnancies.patientId, patientId));
      setPregnancies(rows.filter((r) => !r.deletedAt));
    } catch (err) {
      console.warn('[ObstetricProfileScreen] Failed to load pregnancies:', err);
    }
  }, [patientId]);

  const loadContra = useCallback(async () => {
    if (!patientId) return;
    try {
      const rows = await db.select().from(patientContraceptiveHistory).where(eq(patientContraceptiveHistory.patientId, patientId));
      setContraItems(rows.filter((r) => !r.deletedAt));
    } catch (err) {
      console.warn('[ObstetricProfileScreen] Failed to load contraceptive history:', err);
    }
  }, [patientId]);

  const [hasObsRecord, setHasObsRecord] = useState(false);
  const isObsDirtyRef = useRef(isObsDirty);
  isObsDirtyRef.current = isObsDirty;
  const isObsSavingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const subscription = watchObs((_value, { type }) => {
      if (type === 'change') {
        isObsDirtyRef.current = true;
      }
    });
    return () => subscription.unsubscribe();
  }, [watchObs]);

  const loadObsProfile = useCallback(async () => {
    if (!patientId || isObsDirtyRef.current) return;
    if (isObsSavingRef.current) return;
    try {
      const row = await db.query.patientObstetricProfile.findFirst({
        where: eq(patientObstetricProfile.patientId, patientId),
      });
      if (row && isMountedRef.current && !isObsDirtyRef.current && !isObsSavingRef.current) {
        setHasObsRecord(true);
        resetObsForm({
          menarche: row.ageAtMenarche?.toString() ?? '',
          lastMenstrualPeriod: row.lmp ?? '',
          cycleLength: row.cycleLength?.toString() ?? '',
          cycleDuration: row.cycleDuration?.toString() ?? '',
          dysmenorrhea: row.dysmenorrheaSeverity ?? '',
          menopauseAge: row.ageAtMenopause?.toString() ?? '',
          gravida: row.gravida?.toString() ?? '',
          para: row.para?.toString() ?? '',
          abortion: row.abortion?.toString() ?? '',
          living: row.livingChildren?.toString() ?? '',
        });
      }
    } catch (err) {
      console.warn('[ObstetricProfileScreen] Failed to load obs profile:', err);
    }
  }, [patientId, resetObsForm]);

  const load = useCallback(async () => {
    await Promise.all([loadObsProfile(), loadPregnancies(), loadContra()]);
  }, [loadObsProfile, loadPregnancies, loadContra]);

  useEffect(() => {
    load();
  }, [load]);

  useProfileSync(load, { isDirtyRef: isObsDirtyRef });

  const onSaveObs = handleObsSubmit(async (data) => {
    isObsSavingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        patientId,
        ageAtMenarche: parseOptionalInt(data.menarche),
        lmp: data.lastMenstrualPeriod.trim() || null,
        cycleLength: parseOptionalInt(data.cycleLength),
        cycleDuration: parseOptionalInt(data.cycleDuration),
        dysmenorrheaSeverity: (data.dysmenorrhea.trim() as 'None' | 'Mild' | 'Moderate' | 'Severe') || null,
        ageAtMenopause: parseOptionalInt(data.menopauseAge),
        gravida: parseOptionalInt(data.gravida),
        para: parseOptionalInt(data.para),
        abortion: parseOptionalInt(data.abortion),
        livingChildren: parseOptionalInt(data.living),
        updatedAt: new Date(),
      };
      const existingRows = await db
        .select({ id: patientObstetricProfile.id })
        .from(patientObstetricProfile)
        .where(eq(patientObstetricProfile.patientId, patientId))
        .limit(1);

      if (hasObsRecord || existingRows.length > 0) {
        await db
          .update(patientObstetricProfile)
          .set(payload)
          .where(eq(patientObstetricProfile.patientId, patientId));
        setHasObsRecord(true);
      } else {
        await db.insert(patientObstetricProfile).values({
          id: randomUUID(),
          ...payload,
          createdAt: new Date(),
        });
        setHasObsRecord(true);
      }

      const syncResult = await flushAndSyncProfile(patientId, getToken);
      resetObsForm(data);
      isObsDirtyRef.current = false;

      if (syncResult.isOffline) {
        dialog.alert('Saved Offline', 'Obstetric profile saved locally and will sync when you are back online.');
      } else if (!syncResult.success) {
        dialog.alert(
          'Sync Warning',
          `Saved locally, but server sync failed: ${syncResult.reason || 'Server conflict or validation error'}. Changes will retry automatically.`
        );
      } else {
        dialog.alert('Saved', 'Obstetric profile saved successfully.');
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save obstetric profile.');
    } finally {
      isObsSavingRef.current = false;
      setSaving(false);
    }
  });

  const onSavePreg = pregForm.handleSubmit(async (data) => {
    setSavingPreg(true);
    try {
      const { id, ...rest } = data;
      const fields = {
        patientId,
        year: rest.year ? parseInt(rest.year, 10) : null,
        outcome: rest.outcome || null,
        gestationalAgeWeeks: rest.gestationalWeeks ? parseInt(rest.gestationalWeeks, 10) : null,
        deliveryType: rest.deliveryMode || null,
        complications: rest.complications.trim() || null,
        updatedAt: new Date(),
      };
      if (id) {
        await db.update(patientPregnancies).set(fields).where(eq(patientPregnancies.id, id));
      } else {
        await db.insert(patientPregnancies).values({ id: randomUUID(), ...fields, createdAt: new Date() });
      }
      const syncResult = await flushAndSyncProfile(patientId, getToken);
      pregSheetRef.current?.dismiss();
      loadPregnancies();

      if (syncResult.isOffline) {
        dialog.alert('Saved Offline', 'Pregnancy record saved locally and will sync when you are back online.');
      } else if (!syncResult.success) {
        dialog.alert(
          'Sync Warning',
          `Saved locally, but server sync failed: ${syncResult.reason || 'Server conflict or validation error'}. Changes will retry automatically.`
        );
      } else {
        dialog.alert('Saved', 'Pregnancy record saved successfully.');
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save pregnancy record.');
    } finally {
      setSavingPreg(false);
    }
  });

  const onDeletePreg = async (id: string, serverId?: string | null, label?: string) => {
    const confirmed = await dialog.confirm({
      title: 'Delete Pregnancy Record',
      message: `Are you sure you want to remove ${label || 'this record'}?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteProfileListItem({
        table: patientPregnancies,
        entityType: 'patient_pregnancies',
        patientId,
        id,
        serverId,
        getToken,
        restDeleteFn: deletePatientPregnancy,
      });
      loadPregnancies();
    } catch (err: any) {
      dialog.alert('Error', err?.message || 'Failed to delete pregnancy record.');
    }
  };

  const onSaveContra = contraForm.handleSubmit(async (data) => {
    setSavingContra(true);
    const { id, ...rest } = data;
    const fields = {
      patientId,
      method: rest.method,
      isCurrent: rest.isCurrent,
      dateStarted: rest.startDate || null,
      reasonForStopping: rest.stopReason.trim() || null,
      updatedAt: new Date(),
    };
    try {
      if (id) {
        await db.update(patientContraceptiveHistory).set(fields).where(eq(patientContraceptiveHistory.id, id));
      } else {
        await db.insert(patientContraceptiveHistory).values({ id: randomUUID(), ...fields, createdAt: new Date() });
      }
      const syncResult = await flushAndSyncProfile(patientId, getToken);
      contraSheetRef.current?.dismiss();
      loadContra();

      if (syncResult.isOffline) {
        dialog.alert('Saved Offline', 'Contraceptive method saved locally and will sync when you are back online.');
      } else if (!syncResult.success) {
        dialog.alert(
          'Sync Warning',
          `Saved locally, but server sync failed: ${syncResult.reason || 'Server conflict or validation error'}. Changes will retry automatically.`
        );
      } else {
        dialog.alert('Saved', 'Contraceptive method saved successfully.');
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save contraceptive method.');
    } finally {
      setSavingContra(false);
    }
  });

  const onDeleteContra = async (id: string, serverId?: string | null, methodName?: string) => {
    const confirmed = await dialog.confirm({
      title: 'Delete Contraceptive Record',
      message: `Are you sure you want to remove ${methodName || 'this method'}?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteProfileListItem({
        table: patientContraceptiveHistory,
        entityType: 'patient_contraceptive_history',
        patientId,
        id,
        serverId,
        getToken,
        restDeleteFn: deletePatientContraceptiveHistory,
      });
      loadContra();
    } catch (err: any) {
      dialog.alert('Error', err?.message || 'Failed to delete contraceptive record.');
    }
  };

  return (
    <BottomSheetModalProvider>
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
            <ProfileSectionHeader title="Menstrual History" />
            <Controller control={obsControl} name="menarche" render={({ field }) => (
              <ProfileFormField label="Age at Menarche" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="e.g. 12" />
            )} />
            <Controller control={obsControl} name="lastMenstrualPeriod" render={({ field }) => (
              <ProfileDatePicker label="Last Menstrual Period" value={field.value} onChange={field.onChange} />
            )} />
            <Controller control={obsControl} name="cycleLength" render={({ field }) => (
              <ProfileFormField label="Cycle Length (days)" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="e.g. 28" />
            )} />
            <Controller control={obsControl} name="cycleDuration" render={({ field }) => (
              <ProfileFormField label="Menstrual Duration (days)" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="e.g. 5" />
            )} />
            <Controller control={obsControl} name="dysmenorrhea" render={({ field }) => (
              <ProfileFormField label="Dysmenorrhea" value={field.value} onChangeText={field.onChange} placeholder="e.g. None, Mild, Severe" />
            )} />
            <Controller control={obsControl} name="menopauseAge" render={({ field }) => (
              <ProfileFormField label="Age at Menopause (if applicable)" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="Optional" />
            )} />

            <ProfileSectionHeader title="Obstetric Summary (GPAL)" />
            <Controller control={obsControl} name="gravida" render={({ field }) => (
              <ProfileFormField label="Gravida (G) — Total Pregnancies" value={field.value} onChangeText={field.onChange} keyboardType="numeric" />
            )} />
            <Controller control={obsControl} name="para" render={({ field }) => (
              <ProfileFormField label="Para (P) — Live Births" value={field.value} onChangeText={field.onChange} keyboardType="numeric" />
            )} />
            <Controller control={obsControl} name="abortion" render={({ field }) => (
              <ProfileFormField label="Abortion (A) — Losses" value={field.value} onChangeText={field.onChange} keyboardType="numeric" />
            )} />
            <Controller control={obsControl} name="living" render={({ field }) => (
              <ProfileFormField label="Living Children (L)" value={field.value} onChangeText={field.onChange} keyboardType="numeric" />
            )} />

            <ProfileSaveBar onSave={onSaveObs} saving={saving} isDirty={isObsDirty} label="Save Obstetric Profile" />

            <ProfileSectionHeader title="Pregnancy History" />
            {pregnancies.map((p) => {
              const outcomeLabel = outcomeOptions.find(o => o.value === p.outcome || o.label === p.outcome)?.label ?? p.outcome;
              const deliveryLabel = deliveryOptions.find(o => o.value === p.deliveryType || o.label === p.deliveryType)?.label ?? p.deliveryType;
              const cardTitle = [outcomeLabel, p.year ? `${p.year}` : ''].filter(Boolean).join(' — ');
              return (
                <ProfileListItemCard
                  key={p.id}
                  title={cardTitle}
                  subtitle={deliveryLabel}
                  onEdit={() => {
                    pregForm.reset({
                      id: p.id,
                      year: p.year?.toString() ?? '',
                      outcome: p.outcome ?? '',
                      gestationalWeeks: p.gestationalAgeWeeks?.toString() ?? '',
                      deliveryMode: p.deliveryType ?? '',
                      complications: p.complications ?? '',
                    });
                    pregSheetRef.current?.present();
                  }}
                  onDelete={() => onDeletePreg(p.id, p.serverId, cardTitle)}
                />
              );
            })}
            <ProfileAddButton
              label="Add Pregnancy"
              onPress={() => {
                pregForm.reset({ id: null, year: '', outcome: '', gestationalWeeks: '', deliveryMode: '', complications: '' });
                pregSheetRef.current?.present();
              }}
            />

            <ProfileSectionHeader title="Contraceptive History" />
            {contraItems.map((c) => {
              const methodLabel = contraOptions.find(o => o.value === c.method || o.label === c.method)?.label ?? c.method;
              return (
                <ProfileListItemCard
                  key={c.id}
                  title={methodLabel}
                  badge={c.isCurrent ? 'Current' : 'Past'}
                  subtitle={c.dateStarted ? `Started: ${c.dateStarted}` : undefined}
                  onEdit={() => {
                    contraForm.reset({
                      id: c.id,
                      method: c.method ?? '',
                      isCurrent: Boolean(c.isCurrent),
                      startDate: c.dateStarted ?? '',
                      stopReason: c.reasonForStopping ?? '',
                    });
                    contraSheetRef.current?.present();
                  }}
                  onDelete={() => onDeleteContra(c.id, c.serverId, methodLabel)}
                />
              );
            })}
            <ProfileAddButton
              label="Add Contraceptive Method"
              onPress={() => {
                contraForm.reset({ id: null, method: '', isCurrent: false, startDate: '', stopReason: '' });
                contraSheetRef.current?.present();
              }}
            />
          </ScrollView>
        </KeyboardAvoidingView>
      </Screen>

      {/* Pregnancy Sheet */}
      <ThemedBottomSheetModal ref={pregSheetRef} snapPoints={['60%', '90%']} enablePanDownToClose keyboardBehavior="interactive" keyboardBlurBehavior="restore">
        <BottomSheetScrollView contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
          <ProfileSectionHeader title="Pregnancy" />
          <Controller control={pregForm.control} name="outcome" render={({ field }) => (
            <ProfileFormField label="Outcome" value={outcomeOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''} onPressIn={() => setOutcomeModal(true)} placeholder="Select outcome" picker />
          )} />
          <Controller control={pregForm.control} name="year" render={({ field }) => (
            <ProfileFormField label="Year" value={field.value} onChangeText={field.onChange} keyboardType="numeric" placeholder="YYYY" />
          )} />
          <Controller control={pregForm.control} name="gestationalWeeks" render={({ field }) => (
            <ProfileFormField label="Gestational Age (weeks)" value={field.value} onChangeText={field.onChange} keyboardType="numeric" />
          )} />
          <Controller control={pregForm.control} name="deliveryMode" render={({ field }) => (
            <ProfileFormField label="Delivery Mode" value={deliveryOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''} onPressIn={() => setDeliveryModal(true)} placeholder="Select mode" picker />
          )} />
          <Controller control={pregForm.control} name="complications" render={({ field }) => (
            <ProfileFormField label="Complications" value={field.value} onChangeText={field.onChange} multiline placeholder="None, or describe" />
          )} />
        </BottomSheetScrollView>
        <ProfileSaveBar onSave={onSavePreg} saving={savingPreg} isDirty={pregForm.formState.isDirty} label="Save Pregnancy" />
      </ThemedBottomSheetModal>

      {/* Contraceptive Sheet */}
      <ThemedBottomSheetModal ref={contraSheetRef} snapPoints={['55%', '85%']} enablePanDownToClose keyboardBehavior="interactive" keyboardBlurBehavior="restore">
        <BottomSheetScrollView contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
          <ProfileSectionHeader title="Contraceptive Method" />
          <Controller control={contraForm.control} name="method" render={({ field }) => (
            <ProfileFormField label="Method" value={contraOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''} onPressIn={() => setContraModal(true)} placeholder="Select method" picker />
          )} />
          <Controller control={contraForm.control} name="isCurrent" render={({ field }) => (
            <ProfileToggle label="Currently Using" value={field.value} onValueChange={field.onChange} />
          )} />
          <Controller control={contraForm.control} name="startDate" render={({ field }) => (
            <ProfileDatePicker label="Start Date" value={field.value} onChange={field.onChange} />
          )} />
          <Controller control={contraForm.control} name="stopReason" render={({ field }) => (
            <ProfileFormField label="Reason for Stopping" value={field.value} onChangeText={field.onChange} multiline placeholder="Optional" />
          )} />
        </BottomSheetScrollView>
        <ProfileSaveBar onSave={onSaveContra} saving={savingContra} isDirty={contraForm.formState.isDirty} label="Save Method" />
      </ThemedBottomSheetModal>

      <Controller control={pregForm.control} name="outcome" render={({ field }) => (
        <ProfileSelectModal visible={outcomeModal} title="Pregnancy Outcome" options={outcomeOptions} selected={field.value} onSelect={field.onChange} onClose={() => setOutcomeModal(false)} />
      )} />
      <Controller control={pregForm.control} name="deliveryMode" render={({ field }) => (
        <ProfileSelectModal visible={deliveryModal} title="Delivery Mode" options={deliveryOptions} selected={field.value} onSelect={field.onChange} onClose={() => setDeliveryModal(false)} />
      )} />
      <Controller control={contraForm.control} name="method" render={({ field }) => (
        <ProfileSelectModal visible={contraModal} title="Contraceptive Method" options={contraOptions} selected={field.value} onSelect={field.onChange} onClose={() => setContraModal(false)} />
      )} />
    </BottomSheetModalProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingBottom: 48 },
  sheetContent: { padding: 16, paddingBottom: 40 },
});
