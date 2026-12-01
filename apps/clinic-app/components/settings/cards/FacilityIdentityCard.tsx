import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import Input from '../../ui/Input';
import Button from '../../ui/Button';
import { theme } from '../../../constants/theme';
import { type ClinicSettingsRecord, type PlatformVerificationStatus } from '../../../services/clinicService';
import { PENDING_VERIFICATION_BUTTON_LABEL } from '../../../utils/directoryVerification';
import { PendingVerificationNote } from '../common';
import SettingsSplitCard from './SettingsSplitCard';

export interface FacilityIdentityCardProps {
  clinicName: string;
  setClinicName: (v: string) => void;
  accreditationNumber?: string;
  setAccreditationNumber?: (v: string) => void;
  letterheadAddress?: string;
  setLetterheadAddress?: (v: string) => void;
  letterheadContact?: string;
  setLetterheadContact?: (v: string) => void;
  settings?: ClinicSettingsRecord | null;
  savingSettings: boolean;
  onSavePreferences: () => Promise<void>;
  showSkeletons: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  platformVerificationStatus?: PlatformVerificationStatus;
}

export function validateClinicName(value: string): string | undefined {
  if (!value.trim()) {
    return 'Clinic name is required.';
  }
  return undefined;
}

export default function FacilityIdentityCard({
  clinicName,
  setClinicName,
  letterheadAddress,
  setLetterheadAddress,
  letterheadContact,
  setLetterheadContact,
  settings,
  savingSettings,
  onSavePreferences,
  showSkeletons,
  errorMessage = null,
  onRetry,
  platformVerificationStatus,
}: FacilityIdentityCardProps) {
  const [touchedClinicName, setTouchedClinicName] = useState(false);

  const effectiveStatus = platformVerificationStatus ?? settings?.platformVerificationStatus;
  const isPendingFacility = effectiveStatus === 'PendingReview';
  const isConfigured = Boolean(clinicName.trim());

  const isClinicNameDirty = settings
    ? (clinicName ?? '') !== (settings.clinicName ?? '')
    : Boolean(clinicName.trim());
  const isAddressDirty =
    letterheadAddress !== undefined
      ? settings
        ? letterheadAddress !== (settings.letterheadAddress ?? '')
        : Boolean(letterheadAddress.trim())
      : false;
  const isContactDirty =
    letterheadContact !== undefined
      ? settings
        ? letterheadContact !== (settings.letterheadContact ?? '')
        : Boolean(letterheadContact.trim())
      : false;
  const isDirty = settings
    ? isClinicNameDirty || isAddressDirty || isContactDirty
    : !showSkeletons && (isClinicNameDirty || isAddressDirty || isContactDirty);

  const clinicNameErrorRaw = validateClinicName(clinicName);
  const clinicNameError = touchedClinicName || isDirty ? clinicNameErrorRaw : undefined;
  const hasValidationErrors = Boolean(clinicNameErrorRaw);

  const handleSave = async () => {
    setTouchedClinicName(true);
    if (hasValidationErrors) return;
    await onSavePreferences();
  };

  return (
    <SettingsSplitCard
      testID="facility-identity-card"
      icon="clinic"
      title="Clinic Identity & Contact"
      subtitle="Registered clinic name, address, and contact details shown across headers and patient records."
      badgeLabel={isConfigured ? undefined : 'Required'}
      badgeVariant={isConfigured ? undefined : 'warning'}
      showSkeletons={showSkeletons}
      skeletonRows={3}
      errorMessage={errorMessage}
      onRetryError={onRetry}
      footer={
        isDirty || savingSettings ? (
          <View style={styles.footerActions}>
            {isPendingFacility ? <PendingVerificationNote /> : null}
            <Button
              title={isPendingFacility ? PENDING_VERIFICATION_BUTTON_LABEL : 'Save changes'}
              icon="save"
              size="sm"
              onPress={handleSave}
              loading={savingSettings}
              disabled={savingSettings || hasValidationErrors}
            />
          </View>
        ) : undefined
      }
    >
      <View style={styles.fieldStack}>
        <Input
          containerStyle={styles.fullWidthInput}
          label="Clinic name"
          required
          value={clinicName}
          onChangeText={setClinicName}
          onBlur={() => setTouchedClinicName(true)}
          error={clinicNameError}
          placeholder="Enter clinic name"
        />
        <Input
          containerStyle={styles.fullWidthInput}
          label="Contact details"
          value={letterheadContact ?? ''}
          onChangeText={(v) => setLetterheadContact?.(v)}
          placeholder="Phone number, email, or website"
        />
        <Input
          containerStyle={styles.fullWidthInput}
          label="Address"
          value={letterheadAddress ?? ''}
          onChangeText={(v) => setLetterheadAddress?.(v)}
          placeholder="Clinic street address and city"
        />
      </View>
    </SettingsSplitCard>
  );
}

const styles = StyleSheet.create({
  fieldStack: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.md,
  },
  fullWidthInput: {
    width: '100%',
    minWidth: 0,
  },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
});
