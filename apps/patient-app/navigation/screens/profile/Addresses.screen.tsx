import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { db } from '@db/index';
import { patientAddresses } from '@db/schema/patientAddresses';
import { eq } from 'drizzle-orm';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import BottomSheetScrollView from '@ui/ThemedBottomSheetScrollView';
import type { BottomSheetModal as BottomSheetModalType } from '@gorhom/bottom-sheet';
import ThemedBottomSheetModal from '@ui/ThemedBottomSheetModal';
import { useForm, Controller } from 'react-hook-form';
import ProfileFormField from 'components/profile/ProfileFormField';
import ProfileListItemCard from 'components/profile/ProfileListItemCard';
import ProfileAddButton from 'components/profile/ProfileAddButton';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import ProfileSaveBar from 'components/profile/ProfileSaveBar';
import ProfileSelectModal from 'components/profile/ProfileSelectModal';
import { randomUUID } from 'expo-crypto';
import { usePatientId } from 'hooks/usePatientId';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { dialog } from '@utils/dialog';
import {
  validateAddressForm,
  hasAddressValidationErrors,
  hasAnyAddressLocation,
  copyPrimaryAddressFields,
  isNcrRegion,
  normalizeAddressType,
  formatAddressTypeLabel,
  resolveAddressSlots,
  resolveSaveTargetAddress,
  type AddressValidationErrors,
} from '@utils/addressValidation';
import type { StructuredPsgcAddress } from '@shared/safe';
import { flushAndSyncProfile, deleteProfileListItem } from 'services/api/syncService';
import { deletePatientAddress } from 'services/api/patientApi';
import { useProfileSync } from 'hooks/useProfileSync';
import { useEhrOptions } from 'hooks/useEhrOptions';
import CascadingAddressPicker from 'components/profile/CascadingAddressPicker';

type AddressForm = {
  id: string | null;
  type: string;
  houseNo: string;
  streetBarangay: string;
  cityMunicipality: string;
  province: string;
  region: string;
  postalCode: string;
  country: string;
  regionPsgc?: string | null;
  provincePsgc?: string | null;
  cityMunicipalityPsgc?: string | null;
  barangayPsgc?: string | null;
  regionName?: string | null;
  provinceName?: string | null;
  cityMunicipalityName?: string | null;
  barangayName?: string | null;
  isSameAsPermanent?: boolean;
};

const EMPTY_FORM: AddressForm = {
  id: null,
  type: 'primary',
  houseNo: '',
  streetBarangay: '',
  cityMunicipality: '',
  province: '',
  region: '',
  postalCode: '',
  country: 'Philippines',
  regionPsgc: null,
  provincePsgc: null,
  cityMunicipalityPsgc: null,
  barangayPsgc: null,
  regionName: null,
  provinceName: null,
  cityMunicipalityName: null,
  barangayName: null,
  isSameAsPermanent: false,
};

export default function AddressesScreen() {
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const navigation = useNavigation();
  const { colors } = useAppTheme();
  const layout = useScreenLayout();
  const [addresses, setAddresses] = useState<any[]>([]);
  const [editing, setEditing] = useState<AddressForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [typeModal, setTypeModal] = useState(false);
  const [hydratedFromPrimary, setHydratedFromPrimary] = useState(false);
  const [validationErrors, setValidationErrors] = useState<AddressValidationErrors>({});
  const sheetRef = useRef<BottomSheetModalType>(null);

  const { selectOptions: typeOptions, loading: loadingTypeOptions } = useEhrOptions('address_type', {
    valueField: 'code',
  });

  const { control, handleSubmit, reset, watch, setValue, formState: { isDirty } } = useForm<AddressForm>({ defaultValues: EMPTY_FORM });

  const {
    primary: primaryAddress,
    canAddMore,
    defaultNewType,
  } = useMemo(() => resolveAddressSlots(addresses), [addresses]);

  const effectivePermanentAddress = useMemo(() => {
    if (!primaryAddress) return null;
    if (editing?.id && primaryAddress.id === editing.id) return null;
    return hasAnyAddressLocation(primaryAddress) ? primaryAddress : null;
  }, [primaryAddress, editing?.id]);

  const applyStructuredAddressToForm = useCallback(
    (next: StructuredPsgcAddress) => {
      setValue('regionPsgc', next.regionPsgc ?? null, { shouldDirty: true });
      setValue('regionName', next.regionName ?? null, { shouldDirty: true });
      setValue('region', next.regionName || '', { shouldDirty: true });
      setValue('provincePsgc', next.provincePsgc ?? null, { shouldDirty: true });
      setValue('provinceName', next.provinceName ?? null, { shouldDirty: true });
      setValue('province', next.provinceName || '', { shouldDirty: true });
      setValue('cityMunicipalityPsgc', next.cityMunicipalityPsgc ?? null, { shouldDirty: true });
      setValue('cityMunicipalityName', next.cityMunicipalityName ?? null, { shouldDirty: true });
      setValue('cityMunicipality', next.cityMunicipalityName || '', { shouldDirty: true });
      setValue('barangayPsgc', next.barangayPsgc ?? null, { shouldDirty: true });
      setValue('barangayName', next.barangayName ?? null, { shouldDirty: true });
      setValue('streetBarangay', next.barangayName || '', { shouldDirty: true });
      setValue('houseNo', next.houseStreet || next.streetAddress || '', { shouldDirty: true });
      setValue('postalCode', next.postalCode || next.zipCode || '', { shouldDirty: true });
      if (next.country) {
        setValue('country', next.country, { shouldDirty: true });
      }
      setValue('isSameAsPermanent', Boolean(next.isSameAsPermanent), { shouldDirty: true });
    },
    [setValue],
  );

  const load = useCallback(async () => {
    try {
      const rows = await db.select().from(patientAddresses)
        .where(eq(patientAddresses.patientId, patientId));
      const active = rows
        .filter((r) => !r.deletedAt)
        .sort((a, b) => {
          const aPrimary = normalizeAddressType(a.type) === 'primary' ? 0 : 1;
          const bPrimary = normalizeAddressType(b.type) === 'primary' ? 0 : 1;
          return aPrimary - bPrimary;
        });
      setAddresses(active);
    } catch (err) {
      console.warn('[AddressesScreen] Failed to load addresses:', err);
    }
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  useProfileSync(load);

  const openAdd = () => {
    if (!canAddMore) return;
    const initialForm: AddressForm = {
      ...EMPTY_FORM,
      type: defaultNewType,
    };
    reset(initialForm);
    setEditing(initialForm);
    setHydratedFromPrimary(false);
    setValidationErrors({});
    sheetRef.current?.present();
  };

  const openEdit = (row: any) => {
    const normalizedRowType = normalizeAddressType(row.type);
    const isSame = normalizedRowType === 'secondary' && Boolean(row.isSameAsPermanent);
    const shouldHydrateFromPrimary =
      isSame &&
      primaryAddress &&
      primaryAddress.id !== row.id &&
      hasAnyAddressLocation(primaryAddress) &&
      !hasAnyAddressLocation(row);

    const copied = shouldHydrateFromPrimary ? copyPrimaryAddressFields(primaryAddress) : null;

    const form: AddressForm = {
      id: row.id,
      type: normalizedRowType,
      houseNo: copied?.houseStreet ?? row.houseStreet ?? '',
      streetBarangay: copied?.barangayName ?? row.barangay ?? '',
      cityMunicipality: copied?.cityMunicipalityName ?? row.cityMunicipality ?? '',
      province: copied?.provinceName ?? row.province ?? '',
      region: copied?.regionName ?? row.region ?? '',
      postalCode: copied?.postalCode ?? row.zipCode ?? '',
      country: copied?.country ?? row.country ?? 'Philippines',
      regionPsgc: copied?.regionPsgc ?? row.regionPsgc ?? null,
      provincePsgc: copied?.provincePsgc ?? row.provincePsgc ?? null,
      cityMunicipalityPsgc: copied?.cityMunicipalityPsgc ?? row.cityMunicipalityPsgc ?? null,
      barangayPsgc: copied?.barangayPsgc ?? row.barangayPsgc ?? null,
      regionName: copied?.regionName ?? row.regionName ?? row.region ?? null,
      provinceName: copied?.provinceName ?? row.provinceName ?? row.province ?? null,
      cityMunicipalityName: copied?.cityMunicipalityName ?? row.cityMunicipalityName ?? row.cityMunicipality ?? null,
      barangayName: copied?.barangayName ?? row.barangayName ?? row.barangay ?? null,
      isSameAsPermanent: isSame,
    };
    reset(form);
    setEditing(form);
    setHydratedFromPrimary(Boolean(shouldHydrateFromPrimary));
    setValidationErrors({});
    sheetRef.current?.present();
  };

  const onDelete = async (id: string, serverId?: string | null) => {
    const confirmed = await dialog.confirm({
      title: 'Delete Address',
      message: 'Are you sure you want to remove this address?',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteProfileListItem({
        table: patientAddresses,
        entityType: 'patient_addresses',
        patientId,
        id,
        serverId,
        getToken,
        restDeleteFn: deletePatientAddress,
      });
      load();
    } catch (err: any) {
      dialog.alert('Error', err?.message || 'Failed to delete address.');
    }
  };

  const onSave = handleSubmit(async (data) => {
    const normalizedType = normalizeAddressType(data.type);
    const effectiveSameAsPermanent = normalizedType === 'secondary' && Boolean(data.isSameAsPermanent);
    const availablePrimary =
      primaryAddress && primaryAddress.id !== data.id && hasAnyAddressLocation(primaryAddress)
        ? primaryAddress
        : null;

    const copiedFromPrimary =
      effectiveSameAsPermanent && availablePrimary
        ? copyPrimaryAddressFields(availablePrimary)
        : null;

    const effectiveRegionPsgc = copiedFromPrimary ? copiedFromPrimary.regionPsgc : data.regionPsgc;
    const effectiveRegionName = copiedFromPrimary ? copiedFromPrimary.regionName : data.regionName;
    const effectiveRegion = copiedFromPrimary ? (copiedFromPrimary.regionName || '') : data.region;
    const effectiveProvincePsgc = copiedFromPrimary ? copiedFromPrimary.provincePsgc : data.provincePsgc;
    const effectiveProvinceName = copiedFromPrimary ? copiedFromPrimary.provinceName : data.provinceName;
    const effectiveProvince = copiedFromPrimary ? (copiedFromPrimary.provinceName || '') : data.province;
    const effectiveCityPsgc = copiedFromPrimary ? copiedFromPrimary.cityMunicipalityPsgc : data.cityMunicipalityPsgc;
    const effectiveCityName = copiedFromPrimary ? copiedFromPrimary.cityMunicipalityName : data.cityMunicipalityName;
    const effectiveCity = copiedFromPrimary ? (copiedFromPrimary.cityMunicipalityName || '') : data.cityMunicipality;
    const effectiveBarangayPsgc = copiedFromPrimary ? copiedFromPrimary.barangayPsgc : data.barangayPsgc;
    const effectiveBarangayName = copiedFromPrimary ? copiedFromPrimary.barangayName : data.barangayName;
    const effectiveStreetBarangay = copiedFromPrimary ? (copiedFromPrimary.barangayName || '') : data.streetBarangay;
    const effectiveHouseNo = copiedFromPrimary ? (copiedFromPrimary.houseStreet || '') : data.houseNo;
    const effectivePostalCode = copiedFromPrimary ? (copiedFromPrimary.postalCode || '') : data.postalCode;
    const effectiveCountry = copiedFromPrimary ? (copiedFromPrimary.country || 'Philippines') : data.country;

    const errors = validateAddressForm(
      {
        type: normalizedType,
        regionPsgc: effectiveRegionPsgc,
        regionName: effectiveRegionName,
        region: effectiveRegion,
        provincePsgc: effectiveProvincePsgc,
        provinceName: effectiveProvinceName,
        province: effectiveProvince,
        cityMunicipalityPsgc: effectiveCityPsgc,
        cityMunicipalityName: effectiveCityName,
        cityMunicipality: effectiveCity,
        barangayPsgc: effectiveBarangayPsgc,
        barangayName: effectiveBarangayName,
        barangay: effectiveBarangayName || effectiveStreetBarangay,
        houseStreet: effectiveHouseNo,
        isSameAsPermanent: effectiveSameAsPermanent,
      },
      { hasPrimaryAddress: Boolean(availablePrimary) },
    );

    if (hasAddressValidationErrors(errors)) {
      setValidationErrors(errors);
      return;
    }

    const saveTarget = resolveSaveTargetAddress(addresses, data.id, normalizedType);
    if (saveTarget.mode === 'conflict') {
      dialog.alert(
        'Address Slot Already Used',
        normalizedType === 'primary'
          ? 'You already have a Primary address. Please edit your existing Primary address instead.'
          : 'You already have a Secondary address. Please edit your existing Secondary address instead.',
      );
      return;
    }

    setValidationErrors({});
    setSaving(true);
    const isNcr = isNcrRegion(effectiveRegionPsgc, effectiveRegionName || effectiveRegion);
    const now = new Date();
    const dbFields = {
      patientId,
      type: normalizedType,
      houseStreet: effectiveHouseNo.trim() || null,
      barangay: (effectiveBarangayName || effectiveStreetBarangay || '').trim() || null,
      cityMunicipality: (effectiveCityName || effectiveCity || '').trim(),
      province: isNcr ? null : (effectiveProvinceName || effectiveProvince || '').trim() || null,
      region: (effectiveRegionName || effectiveRegion || '').trim() || null,
      zipCode: effectivePostalCode.trim() || null,
      country: effectiveCountry?.trim() || 'Philippines',
      regionPsgc: effectiveRegionPsgc ?? null,
      provincePsgc: isNcr ? null : (effectiveProvincePsgc ?? null),
      cityMunicipalityPsgc: effectiveCityPsgc ?? null,
      barangayPsgc: effectiveBarangayPsgc ?? null,
      regionName: effectiveRegionName ?? null,
      provinceName: isNcr ? null : (effectiveProvinceName ?? null),
      cityMunicipalityName: effectiveCityName ?? null,
      barangayName: effectiveBarangayName ?? null,
      isSameAsPermanent: effectiveSameAsPermanent,
      updatedAt: now,
    };

    try {
      let savedId: string;
      if (saveTarget.mode === 'update') {
        savedId = saveTarget.targetId;
        await db.update(patientAddresses).set(dbFields).where(eq(patientAddresses.id, savedId));
      } else {
        savedId = randomUUID();
        await db.insert(patientAddresses).values({ id: savedId, ...dbFields, createdAt: now });
      }

      // If Primary was saved, keep any linked Secondary (isSameAsPermanent) synchronized
      if (normalizedType === 'primary') {
        const linkedSecondaries = addresses.filter(
          (a) =>
            a.id !== savedId &&
            normalizeAddressType(a.type) === 'secondary' &&
            Boolean(a.isSameAsPermanent),
        );
        for (const sec of linkedSecondaries) {
          await db
            .update(patientAddresses)
            .set({
              ...dbFields,
              type: 'secondary',
              isSameAsPermanent: true,
              updatedAt: new Date(),
            })
            .where(eq(patientAddresses.id, sec.id));
        }
      }

      const syncResult = await flushAndSyncProfile(patientId, getToken);
      sheetRef.current?.dismiss();
      load();

      if (syncResult.isOffline) {
        dialog.alert('Saved Offline', 'Address saved locally and will sync when you are back online.');
      } else if (!syncResult.success && syncResult.failed > 0) {
        dialog.alert(
          'Sync Warning',
          `Saved locally, but server sync failed: ${syncResult.reason || 'Server conflict or validation error'}. Changes will retry automatically.`
        );
      } else {
        dialog.alert('Saved', 'Address saved successfully.');
      }
    } catch (e: any) {
      console.error(e);
      dialog.alert('Error', e?.message || 'Failed to save address.');
    } finally {
      setSaving(false);
    }
  });

  return (
    <BottomSheetModalProvider>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: layout.pageTopPadding,
            paddingBottom: layout.pageBottomPadding,
            maxWidth: layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.form),
            width: '100%',
            alignSelf: 'center',
          },
        ]}
      >
        <ProfileSectionHeader title="Your Addresses" description="You can add a primary home address and a secondary address." />

        {addresses.map((a) => {
          const normalizedRowType = normalizeAddressType(a.type);
          const typeLabel = formatAddressTypeLabel(a.type, typeOptions);
          const badgeLabel =
            normalizedRowType === 'secondary' && a.isSameAsPermanent
              ? `${typeLabel} · Same as Primary`
              : typeLabel;
          const titleLine =
            [a.houseStreet, a.barangay].filter(Boolean).join(', ') ||
            [a.cityMunicipality, a.province || a.region].filter(Boolean).join(', ') ||
            (a.isSameAsPermanent ? 'Same as Permanent Address' : 'Address');
          const subtitleLine = [a.cityMunicipality, a.province || a.region, a.zipCode]
            .filter(Boolean)
            .join(', ');

          return (
            <ProfileListItemCard
              key={a.id}
              title={titleLine}
              subtitle={subtitleLine !== titleLine ? subtitleLine : undefined}
              badge={badgeLabel}
              onEdit={() => openEdit(a)}
              onDelete={() => onDelete(a.id, a.serverId)}
            />
          );
        })}

        <ProfileAddButton
          label={canAddMore ? 'Add Address' : 'Primary & Secondary Addresses Added'}
          onPress={openAdd}
          disabled={!canAddMore}
        />
      </ScrollView>

      <ThemedBottomSheetModal 
        ref={sheetRef} 
        snapPoints={['70%', '90%']}
        enablePanDownToClose
        keyboardBehavior="interactive"
        keyboardBlurBehavior="restore"
      >
        <BottomSheetScrollView contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
          <ProfileSectionHeader title={editing?.id ? 'Edit Address' : 'Add Address'} />
          <Controller control={control} name="type" render={({ field }) => (
            <ProfileFormField
              label="Address Type"
              value={formatAddressTypeLabel(field.value, typeOptions)}
              onPressIn={() => setTypeModal(true)}
              placeholder="Select type"
              picker
            />
          )} />
          <CascadingAddressPicker
            value={{
              regionPsgc: watch('regionPsgc'),
              regionName: watch('regionName') || watch('region'),
              provincePsgc: watch('provincePsgc'),
              provinceName: watch('provinceName') || watch('province'),
              cityMunicipalityPsgc: watch('cityMunicipalityPsgc'),
              cityMunicipalityName: watch('cityMunicipalityName') || watch('cityMunicipality'),
              barangayPsgc: watch('barangayPsgc'),
              barangayName: watch('barangayName') || watch('streetBarangay'),
              houseStreet: watch('houseNo'),
              postalCode: watch('postalCode'),
              country: watch('country'),
              isSameAsPermanent: watch('isSameAsPermanent'),
            }}
            permanentAddress={effectivePermanentAddress}
            onChange={(next) => {
              const currentType = normalizeAddressType(watch('type'));
              const isSecondarySame = currentType === 'secondary' && Boolean(next.isSameAsPermanent);

              const resolvedNext =
                isSecondarySame && effectivePermanentAddress
                  ? copyPrimaryAddressFields(effectivePermanentAddress, next)
                  : next;

              applyStructuredAddressToForm(resolvedNext);

              if (isSecondarySame || hasAddressValidationErrors(validationErrors)) {
                setValidationErrors(
                  validateAddressForm(
                    {
                      type: currentType,
                      regionPsgc: resolvedNext.regionPsgc,
                      regionName: resolvedNext.regionName,
                      region: resolvedNext.regionName || '',
                      provincePsgc: resolvedNext.provincePsgc,
                      provinceName: resolvedNext.provinceName,
                      province: resolvedNext.provinceName || '',
                      cityMunicipalityPsgc: resolvedNext.cityMunicipalityPsgc,
                      cityMunicipalityName: resolvedNext.cityMunicipalityName,
                      cityMunicipality: resolvedNext.cityMunicipalityName || '',
                      barangayPsgc: resolvedNext.barangayPsgc,
                      barangayName: resolvedNext.barangayName,
                      barangay: resolvedNext.barangayName || '',
                      houseStreet: resolvedNext.houseStreet || resolvedNext.streetAddress || '',
                      isSameAsPermanent: isSecondarySame,
                    },
                    { hasPrimaryAddress: Boolean(effectivePermanentAddress) },
                  ),
                );
              }
            }}
            showSameAsPermanentToggle={normalizeAddressType(watch('type')) === 'secondary'}
            required
            errors={validationErrors}
          />
          <Controller control={control} name="country" render={({ field }) => (
            <ProfileFormField
              label="Country"
              value={field.value}
              onChangeText={field.onChange}
              editable={!(normalizeAddressType(watch('type')) === 'secondary' && Boolean(watch('isSameAsPermanent')))}
            />
          )} />
        </BottomSheetScrollView>
        <ProfileSaveBar onSave={onSave} saving={saving} isDirty={isDirty || hydratedFromPrimary} label="Save Address" />
      </ThemedBottomSheetModal>

      <Controller control={control} name="type" render={({ field }) => (
        <ProfileSelectModal
          visible={typeModal}
          title="Address Type"
          options={typeOptions}
          selected={normalizeAddressType(field.value)}
          loading={loadingTypeOptions}
          onSelect={(selectedValue) => {
            const nextType = normalizeAddressType(selectedValue);
            field.onChange(nextType);
            if (nextType !== 'secondary') {
              setValue('isSameAsPermanent', false, { shouldDirty: true });
              if (validationErrors.sameAsPermanent) {
                const { sameAsPermanent: _, ...restErrors } = validationErrors;
                setValidationErrors(restErrors);
              }
            } else if (watch('isSameAsPermanent')) {
              if (effectivePermanentAddress) {
                const copied = copyPrimaryAddressFields(effectivePermanentAddress);
                applyStructuredAddressToForm(copied);
                setValidationErrors(
                  validateAddressForm(
                    {
                      type: 'secondary',
                      regionPsgc: copied.regionPsgc,
                      regionName: copied.regionName,
                      region: copied.regionName || '',
                      provincePsgc: copied.provincePsgc,
                      provinceName: copied.provinceName,
                      province: copied.provinceName || '',
                      cityMunicipalityPsgc: copied.cityMunicipalityPsgc,
                      cityMunicipalityName: copied.cityMunicipalityName,
                      cityMunicipality: copied.cityMunicipalityName || '',
                      barangayPsgc: copied.barangayPsgc,
                      barangayName: copied.barangayName,
                      barangay: copied.barangayName || '',
                      houseStreet: copied.houseStreet || '',
                      isSameAsPermanent: true,
                    },
                    { hasPrimaryAddress: true },
                  ),
                );
              } else {
                setValidationErrors({
                  sameAsPermanent:
                    'Add a primary home address first before using Same as Permanent Address.',
                });
              }
            }
          }}
          onClose={() => setTypeModal(false)}
        />
      )} />
    </BottomSheetModalProvider>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  sheetContent: { padding: 16, paddingBottom: 40 },
});
