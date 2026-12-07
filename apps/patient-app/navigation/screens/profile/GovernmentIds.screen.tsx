import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { ScrollView, StyleSheet, KeyboardAvoidingView, Platform, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useForm, Controller } from 'react-hook-form';
import { db } from '@db/index';
import { patientGovernmentIds } from '@db/schema/patientGovernmentIds';
import { eq } from 'drizzle-orm';
import ProfileFormField from 'components/profile/ProfileFormField';
import ProfileSelectModal from 'components/profile/ProfileSelectModal';
import ProfileToggle from 'components/profile/ProfileToggle';
import ProfileDatePicker from 'components/profile/ProfileDatePicker';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import ProfileSaveBar from 'components/profile/ProfileSaveBar';
import ProfileFormGrid from 'components/profile/ProfileFormGrid';
import ThemedText from '@ui/ThemedText';
import Badge from '@ui/Badge';
import Screen from 'components/layout/Screen';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { randomUUID } from 'expo-crypto';
import { usePatientId } from 'hooks/usePatientId';
import { useAuth } from 'contexts/AuthContext';
import { flushAndSyncProfile } from 'services/api/syncService';
import { useProfileSync } from 'hooks/useProfileSync';
import { useSafeHeaderHeight } from 'hooks/useSafeHeaderHeight';
import { dialog } from '@utils/dialog';
import { useEhrOptions } from 'hooks/useEhrOptions';

type PhilhealthCategory = 'MM' | 'DD' | string;
type DisabilityType = 'Physical' | 'Sensory' | 'Intellectual' | 'Psychosocial' | string;
type HmoPlanType = 'Individual' | 'Group' | 'Family' | string;

interface Mod11Result {
  isValid: boolean;
  isComplete: boolean;
  expectedDigit?: number;
  actualDigit?: number;
  message?: string;
}

const MOD11_WEIGHTS = [6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

function validatePhilHealthPinMod11(rawPin: string): Mod11Result {
  const digits = rawPin.replace(/\D/g, '');
  if (digits.length === 0) {
    return { isValid: false, isComplete: false };
  }
  if (digits.length < 12) {
    return {
      isValid: false,
      isComplete: false,
      message: `Incomplete PIN (${digits.length}/12 digits)`,
    };
  }

  let sum = 0;
  for (let i = 0; i < 11; i++) {
    sum += parseInt(digits[i], 10) * MOD11_WEIGHTS[i];
  }

  const remainder = sum % 11;
  const expectedCheckDigit = (11 - remainder) % 11;
  const actualCheckDigit = parseInt(digits[11], 10);

  // In PhilHealth Modulus-11, check digit 10 can be represented as 0
  const isValid =
    (expectedCheckDigit === 10 && actualCheckDigit === 0) ||
    expectedCheckDigit === actualCheckDigit;

  return {
    isValid,
    isComplete: true,
    expectedDigit: expectedCheckDigit,
    actualDigit: actualCheckDigit,
    message: isValid
      ? 'Valid PhilHealth PIN (Mod-11 Verified)'
      : `Check digit mismatch (Expected ${expectedCheckDigit}, found ${actualCheckDigit})`,
  };
}

type FormValues = {
  philhealthId: string;
  philhealthCategory: PhilhealthCategory | '';
  sponsorPin: string;
  sponsorLastName: string;
  sponsorFirstName: string;
  sponsorMiddleName: string;
  sponsorSuffix: string;
  sponsorDob: string;
  sponsorRelationship: 'S' | 'C' | 'P' | 'D' | '';
  sssNumber: string;
  gsisNumber: string;
  pagIbigNumber: string;
  tinNumber: string;
  seniorCitizenId: string;
  isPwd: boolean;
  pwdIdNumber: string;
  disabilityType: DisabilityType | '';
  hmoProvider: string;
  hmoPolicyNumber: string;
  hmoPlanType: HmoPlanType | '';
  hmoCoverageStart: string;
  hmoCoverageEnd: string;
};

const formatPhilhealthId = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 12);
  let res = '';
  if (digits.length > 0) res += digits.slice(0, 2);
  if (digits.length > 2) res += '-' + digits.slice(2, 11);
  if (digits.length > 11) res += '-' + digits.slice(11, 12);
  return res;
};

const formatSssNumber = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 10);
  let res = '';
  if (digits.length > 0) res += digits.slice(0, 2);
  if (digits.length > 2) res += '-' + digits.slice(2, 9);
  if (digits.length > 9) res += '-' + digits.slice(9, 10);
  return res;
};

const formatTinNumber = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 12);
  let res = '';
  if (digits.length > 0) res += digits.slice(0, 3);
  if (digits.length > 3) res += '-' + digits.slice(3, 6);
  if (digits.length > 6) res += '-' + digits.slice(6, 9);
  if (digits.length > 9) res += '-' + digits.slice(9, 12);
  return res;
};

export default function GovernmentIdsScreen() {
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const navigation = useNavigation();
  const { colors, spacing, radii } = useAppTheme();
  const layout = useScreenLayout();
  const headerHeight = useSafeHeaderHeight();
  const [saving, setSaving] = useState(false);
  const [modal, setModal] = useState<'philhealth' | 'disability' | 'hmoPlan' | 'sponsorRel' | null>(null);

  const { selectOptions: philhealthCategoryOptions } = useEhrOptions('patient_type');
  const { selectOptions: sponsorRelationshipOptions } = useEhrOptions('guardian_relationship');
  const { selectOptions: disabilityTypeOptions } = useEhrOptions('disability_type');
  const { selectOptions: hmoPlanTypeOptions } = useEhrOptions('hmo_plan_type');

  const { control, handleSubmit, reset, watch, formState: { isDirty } } = useForm<FormValues>({
    defaultValues: {
      philhealthId: '', philhealthCategory: '',
      sponsorPin: '', sponsorLastName: '', sponsorFirstName: '', sponsorMiddleName: '',
      sponsorSuffix: '', sponsorDob: '', sponsorRelationship: '',
      sssNumber: '', gsisNumber: '',
      pagIbigNumber: '', tinNumber: '', seniorCitizenId: '',
      isPwd: false, pwdIdNumber: '', disabilityType: '',
      hmoProvider: '', hmoPolicyNumber: '', hmoPlanType: '',
      hmoCoverageStart: '', hmoCoverageEnd: '',
    },
  });

  const isPwd = watch('isPwd');
  const philhealthId = watch('philhealthId');
  const philhealthCategory = watch('philhealthCategory');
  const mod11Status = useMemo(() => validatePhilHealthPinMod11(philhealthId || ''), [philhealthId]);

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
      const rows = await db
        .select()
        .from(patientGovernmentIds)
        .where(eq(patientGovernmentIds.patientId, patientId))
        .limit(1);
      const row = rows[0];
      if (row && !isDirtyRef.current) {
        if (isSavingRef.current) return;
        setHasRecord(true);
        reset({
          philhealthId: row.philhealthId ?? '',
          philhealthCategory: row.philhealthCategory ?? '',
          sponsorPin: row.sponsorPin ?? '',
          sponsorLastName: row.sponsorLastName ?? '',
          sponsorFirstName: row.sponsorFirstName ?? '',
          sponsorMiddleName: row.sponsorMiddleName ?? '',
          sponsorSuffix: row.sponsorSuffix ?? '',
          sponsorDob: row.sponsorDob ?? '',
          sponsorRelationship: (row.sponsorRelationship as any) ?? '',
          sssNumber: row.sssNumber ?? '',
          gsisNumber: row.gsisNumber ?? '',
          pagIbigNumber: row.pagibigId ?? '',
          tinNumber: row.tin ?? '',
          seniorCitizenId: row.seniorCitizenId ?? '',
          isPwd: row.isPwd ?? false,
          pwdIdNumber: row.pwdIdNumber ?? '',
          disabilityType: row.disabilityType ?? '',
          hmoProvider: row.hmoProvider ?? '',
          hmoPolicyNumber: row.hmoPolicyNumber ?? '',
          hmoPlanType: row.hmoPlanType ?? '',
          hmoCoverageStart: row.hmoCoverageStart ?? '',
          hmoCoverageEnd: row.hmoCoverageEnd ?? '',
        });
      }
    } catch (err) {
      console.warn('[GovernmentIds] Failed to load from SQLite:', err);
    }
  }, [patientId, reset]);

  useEffect(() => {
    load();
  }, [load]);

  useProfileSync(load, { isDirtyRef });

  const onSave = handleSubmit(async (data) => {
    if (data.philhealthCategory === 'DD') {
      if (!data.sponsorPin?.trim()) {
        dialog.alert('Required Field', 'For dependent benefits, Principal Member PIN is required.');
        return;
      }
      if (!data.sponsorLastName?.trim() || !data.sponsorFirstName?.trim()) {
        dialog.alert('Required Field', 'Principal Member Last Name and First Name are required.');
        return;
      }
    }

    isSavingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        philhealthId: data.philhealthId,
        philhealthCategory: data.philhealthCategory || null,
        sponsorPin: data.sponsorPin || null,
        sponsorLastName: data.sponsorLastName || null,
        sponsorFirstName: data.sponsorFirstName || null,
        sponsorMiddleName: data.sponsorMiddleName || null,
        sponsorSuffix: data.sponsorSuffix || null,
        sponsorDob: data.sponsorDob || null,
        sponsorRelationship: (data.sponsorRelationship as any) || null,
        sssNumber: data.sssNumber,
        gsisNumber: data.gsisNumber,
        pagibigId: data.pagIbigNumber,
        tin: data.tinNumber,
        seniorCitizenId: data.seniorCitizenId,
        isPwd: data.isPwd,
        pwdIdNumber: data.pwdIdNumber,
        disabilityType: data.disabilityType || null,
        hmoProvider: data.hmoProvider,
        hmoPolicyNumber: data.hmoPolicyNumber,
        hmoPlanType: data.hmoPlanType || null,
        hmoCoverageStart: data.hmoCoverageStart,
        hmoCoverageEnd: data.hmoCoverageEnd,
      };

      const existingRows = await db
        .select({ id: patientGovernmentIds.id })
        .from(patientGovernmentIds)
        .where(eq(patientGovernmentIds.patientId, patientId))
        .limit(1);

      if (hasRecord || existingRows.length > 0) {
        await db
          .update(patientGovernmentIds)
          .set({ ...payload, patientId, updatedAt: new Date() })
          .where(eq(patientGovernmentIds.patientId, patientId));
        setHasRecord(true);
      } else {
        await db.insert(patientGovernmentIds).values({
          id: randomUUID(),
          patientId,
          ...payload,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        setHasRecord(true);
      }

      const syncResult = await flushAndSyncProfile(patientId, getToken);

      if (syncResult.isOffline) {
        reset(data);
        isDirtyRef.current = false;
        dialog.alert(
          'Saved Offline',
          'Your government & insurance IDs have been saved locally and will sync when you are back online.',
          [{ text: 'OK', onPress: () => navigation.goBack() }]
        );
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
        dialog.alert('Saved', 'Your government & insurance IDs have been updated successfully.', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save government & insurance IDs.');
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
          <ProfileSectionHeader title="PhilHealth" />
          <Controller control={control} name="philhealthId" render={({ field }) => (
            <>
              <ProfileFormField
                label="PhilHealth ID (PIN)"
                value={field.value}
                onChangeText={(text) => field.onChange(formatPhilhealthId(text))}
                keyboardType="numeric"
                placeholder="00-000000000-0"
                maxLength={14}
              />
              {mod11Status.message ? (
                <View style={{ marginTop: -spacing.xs, marginBottom: spacing.md }}>
                  <Badge
                    tone={mod11Status.isValid ? 'success' : mod11Status.isComplete ? 'danger' : 'warning'}
                    icon={mod11Status.isValid ? 'check' : 'warning'}
                    label={mod11Status.message}
                  />
                </View>
              ) : null}
            </>
          )} />
          <Controller control={control} name="philhealthCategory" render={({ field }) => (
            <ProfileFormField
              label="Category"
              value={philhealthCategoryOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''}
              onPressIn={() => setModal('philhealth')}
              placeholder="Select category"
              picker
            />
          )} />

          {(philhealthCategory === 'DD' || philhealthCategory === 'DEPENDENT' || philhealthCategory === 'Dependent') && (
            <View style={[styles.sponsorCard, { backgroundColor: colors.successBg, borderColor: colors.successBorder, borderRadius: radii.md, padding: spacing.md }]}>
              <ThemedText variant="bodyBold">Principal Member / Sponsor Credentials</ThemedText>
              <ThemedText variant="small" color="textSecondary" style={{ marginTop: spacing.xs, marginBottom: spacing.md }}>
                Required for PhilHealth dependent benefits. Please provide the credentials of the sponsoring member.
              </ThemedText>

              <Controller control={control} name="sponsorPin" render={({ field }) => (
                <ProfileFormField
                  label="Sponsoring Member PIN *"
                  value={field.value}
                  onChangeText={(text) => field.onChange(formatPhilhealthId(text))}
                  keyboardType="numeric"
                  placeholder="00-000000000-0"
                  maxLength={14}
                />
              )} />

              <Controller control={control} name="sponsorRelationship" render={({ field }) => (
                <ProfileFormField
                  label="Relationship to Member *"
                  value={sponsorRelationshipOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''}
                  onPressIn={() => setModal('sponsorRel')}
                  placeholder="Select relationship"
                  picker
                />
              )} />

              <ProfileFormGrid>
                <Controller control={control} name="sponsorLastName" render={({ field }) => (
                  <ProfileFormField
                    label="Sponsor Last Name *"
                    value={field.value}
                    onChangeText={field.onChange}
                    placeholder="Last Name"
                  />
                )} />

                <Controller control={control} name="sponsorFirstName" render={({ field }) => (
                  <ProfileFormField
                    label="Sponsor First Name *"
                    value={field.value}
                    onChangeText={field.onChange}
                    placeholder="First Name"
                  />
                )} />
              </ProfileFormGrid>

              <ProfileFormGrid>
                <Controller control={control} name="sponsorMiddleName" render={({ field }) => (
                  <ProfileFormField
                    label="Sponsor Middle Name"
                    value={field.value}
                    onChangeText={field.onChange}
                    placeholder="Middle Name (Optional)"
                  />
                )} />

                <Controller control={control} name="sponsorSuffix" render={({ field }) => (
                  <ProfileFormField
                    label="Sponsor Suffix"
                    value={field.value}
                    onChangeText={field.onChange}
                    placeholder="e.g. Jr, Sr, III"
                  />
                )} />
              </ProfileFormGrid>

              <Controller control={control} name="sponsorDob" render={({ field }) => (
                <ProfileDatePicker
                  label="Sponsor Date of Birth"
                  value={field.value}
                  onChange={field.onChange}
                />
              )} />
            </View>
          )}

          <ProfileSectionHeader title="Other Government IDs" />
          <ProfileFormGrid>
            <Controller control={control} name="sssNumber" render={({ field }) => (
              <ProfileFormField label="SSS Number" value={field.value} onChangeText={(text) => field.onChange(formatSssNumber(text))} keyboardType="numeric" placeholder="00-0000000-0" maxLength={12} />
            )} />
            <Controller control={control} name="gsisNumber" render={({ field }) => (
              <ProfileFormField label="GSIS Number" value={field.value} onChangeText={field.onChange} placeholder="Optional" />
            )} />
          </ProfileFormGrid>
          <ProfileFormGrid>
            <Controller control={control} name="pagIbigNumber" render={({ field }) => (
              <ProfileFormField label="Pag-IBIG (HDMF) Number" value={field.value} onChangeText={field.onChange} keyboardType="numeric" />
            )} />
            <Controller control={control} name="tinNumber" render={({ field }) => (
              <ProfileFormField label="TIN Number" value={field.value} onChangeText={(text) => field.onChange(formatTinNumber(text))} keyboardType="numeric" placeholder="000-000-000-000" maxLength={15} />
            )} />
          </ProfileFormGrid>
          <Controller control={control} name="seniorCitizenId" render={({ field }) => (
            <ProfileFormField label="Senior Citizen ID" value={field.value} onChangeText={field.onChange} placeholder="Optional" />
          )} />

          <ProfileSectionHeader title="Person with Disability (PWD)" />
          <Controller control={control} name="isPwd" render={({ field }) => (
            <ProfileToggle label="Registered PWD" value={field.value} onValueChange={field.onChange} />
          )} />
          {isPwd && (
            <ProfileFormGrid>
              <Controller control={control} name="pwdIdNumber" render={({ field }) => (
                <ProfileFormField label="PWD ID Number" value={field.value} onChangeText={field.onChange} />
              )} />
              <Controller control={control} name="disabilityType" render={({ field }) => (
                <ProfileFormField
                  label="Disability Type"
                  value={disabilityTypeOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''}
                  onPressIn={() => setModal('disability')}
                  placeholder="Select type"
                  picker
                />
              )} />
            </ProfileFormGrid>
          )}

          <ProfileSectionHeader title="HMO / Health Insurance" />
          <ProfileFormGrid>
            <Controller control={control} name="hmoProvider" render={({ field }) => (
              <ProfileFormField label="HMO Provider" value={field.value} onChangeText={field.onChange} placeholder="e.g. Maxicare, Intellicare" />
            )} />
            <Controller control={control} name="hmoPolicyNumber" render={({ field }) => (
              <ProfileFormField label="Policy / Member Number" value={field.value} onChangeText={field.onChange} />
            )} />
          </ProfileFormGrid>
          <Controller control={control} name="hmoPlanType" render={({ field }) => (
            <ProfileFormField
              label="Plan Type"
              value={hmoPlanTypeOptions.find(o => o.value === field.value || o.label === field.value)?.label || field.value || ''}
              onPressIn={() => setModal('hmoPlan')}
              placeholder="Select plan type"
              picker
            />
          )} />
          <ProfileFormGrid>
            <Controller control={control} name="hmoCoverageStart" render={({ field }) => (
              <ProfileDatePicker label="Coverage Start Date" value={field.value} onChange={field.onChange} />
            )} />
            <Controller control={control} name="hmoCoverageEnd" render={({ field }) => (
              <ProfileDatePicker label="Coverage End Date" value={field.value} onChange={field.onChange} />
            )} />
          </ProfileFormGrid>
        </ScrollView>

        <ProfileSaveBar onSave={onSave} saving={saving} isDirty={isDirty} />

        <Controller control={control} name="philhealthCategory" render={({ field }) => (
          <ProfileSelectModal visible={modal === 'philhealth'} title="PhilHealth Category" options={philhealthCategoryOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
        )} />
        <Controller control={control} name="sponsorRelationship" render={({ field }) => (
          <ProfileSelectModal visible={modal === 'sponsorRel'} title="Relationship to Sponsor" options={sponsorRelationshipOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
        )} />
        <Controller control={control} name="disabilityType" render={({ field }) => (
          <ProfileSelectModal visible={modal === 'disability'} title="Disability Type" options={disabilityTypeOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
        )} />
        <Controller control={control} name="hmoPlanType" render={({ field }) => (
          <ProfileSelectModal visible={modal === 'hmoPlan'} title="HMO Plan Type" options={hmoPlanTypeOptions} selected={field.value} onSelect={field.onChange} onClose={() => setModal(null)} />
        )} />
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {},
  sponsorCard: {
    borderWidth: 1,
  },
});
