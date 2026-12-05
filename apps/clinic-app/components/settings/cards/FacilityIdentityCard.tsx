import React, { useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import Input from '../../ui/Input';
import Button from '../../ui/Button';
import Modal from '../../ui/Modal';
import { theme } from '../../../constants/theme';
import {
  type ClinicGeocodeResult,
  type ClinicSettingsRecord,
  type PlatformVerificationStatus,
} from '../../../services/clinicService';
import { PENDING_VERIFICATION_BUTTON_LABEL } from '../../../utils/directoryVerification';
import { PendingVerificationNote } from '../common';
import SettingsSplitCard from './SettingsSplitCard';
import ClinicLocationPinPicker from './ClinicLocationPinPicker';

export interface FacilityIdentityCardProps {
  clinicName: string;
  setClinicName: (v: string) => void;
  accreditationNumber?: string;
  setAccreditationNumber?: (v: string) => void;
  letterheadAddress?: string;
  setLetterheadAddress?: (v: string) => void;
  letterheadContact?: string;
  setLetterheadContact?: (v: string) => void;
  latitude?: number | null;
  setLatitude?: (v: number | null) => void;
  longitude?: number | null;
  setLongitude?: (v: number | null) => void;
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
  latitude,
  setLatitude,
  longitude,
  setLongitude,
  settings,
  savingSettings,
  onSavePreferences,
  showSkeletons,
  errorMessage = null,
  onRetry,
  platformVerificationStatus,
}: FacilityIdentityCardProps) {
  const [touchedClinicName, setTouchedClinicName] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [draftLatitude, setDraftLatitude] = useState<number | null>(latitude ?? null);
  const [draftLongitude, setDraftLongitude] = useState<number | null>(longitude ?? null);
  const [draftAddress, setDraftAddress] = useState<string | null>(null);
  const [draftClearedPin, setDraftClearedPin] = useState(false);
  const [hasDraftChanges, setHasDraftChanges] = useState(false);

  const openMapPicker = useCallback(() => {
    setDraftLatitude(latitude ?? null);
    setDraftLongitude(longitude ?? null);
    setDraftAddress(null);
    setDraftClearedPin(false);
    setHasDraftChanges(false);
    setShowMapPicker(true);
  }, [latitude, longitude]);

  const handleCloseMapPicker = useCallback(() => {
    setShowMapPicker(false);
  }, []);

  const handleDraftLocationResolved = useCallback((result: ClinicGeocodeResult) => {
    if (result.formattedAddress) {
      setDraftAddress(result.formattedAddress);
      setHasDraftChanges(true);
    }
  }, []);

  const handleApplyPinChanges = useCallback(() => {
    setLatitude?.(draftLatitude);
    setLongitude?.(draftLongitude);
    if (draftAddress !== null) {
      setLetterheadAddress?.(draftAddress);
    }
    setShowMapPicker(false);
  }, [draftAddress, draftLatitude, draftLongitude, setLatitude, setLetterheadAddress]);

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

  const isCoordinatesDirty =
    latitude !== undefined && longitude !== undefined
      ? settings
        ? (latitude ?? null) !== (settings.latitude ?? null) ||
          (longitude ?? null) !== (settings.longitude ?? null)
        : latitude != null && longitude != null
      : false;

  const isDirty = settings
    ? isClinicNameDirty || isAddressDirty || isContactDirty || isCoordinatesDirty
    : !showSkeletons && (isClinicNameDirty || isAddressDirty || isContactDirty || isCoordinatesDirty);

  const clinicNameError = touchedClinicName ? validateClinicName(clinicName) : undefined;
  const hasValidationErrors = Boolean(validateClinicName(clinicName));
  const hasDraftPin =
    typeof draftLatitude === 'number' &&
    Number.isFinite(draftLatitude) &&
    typeof draftLongitude === 'number' &&
    Number.isFinite(draftLongitude);
  const isDraftModified =
    hasDraftChanges ||
    (draftLatitude ?? null) !== (latitude ?? null) ||
    (draftLongitude ?? null) !== (longitude ?? null) ||
    (draftAddress !== null && draftAddress !== (letterheadAddress ?? ''));

  const handleSave = () => {
    setTouchedClinicName(true);
    if (validateClinicName(clinicName)) return;
    void onSavePreferences();
  };

  return (
    <SettingsSplitCard
      testID="facility-identity-card"
      icon="settings"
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
              loading={savingSettings}
              disabled={savingSettings || hasValidationErrors}
              onPress={handleSave}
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
          onChangeText={(v) => {
            if (!touchedClinicName) setTouchedClinicName(true);
            setClinicName(v);
          }}
          onBlur={() => setTouchedClinicName(true)}
          error={clinicNameError}
          placeholder="Enter clinic name"
        />

        <Input
          containerStyle={styles.fullWidthInput}
          label="Contact details"
          value={letterheadContact ?? ''}
          onChangeText={(v) => setLetterheadContact?.(v)}
          placeholder="Clinic phone number or email"
        />

        <Input
          containerStyle={styles.fullWidthInput}
          label="Address"
          value={letterheadAddress ?? ''}
          onChangeText={(v) => setLetterheadAddress?.(v)}
          placeholder="Clinic street address and city"
          rightElement={
            <Button
              title="Pin clinic location on map"
              iconOnly
              variant="ghost"
              size="xs"
              icon="mapPin"
              accessibilityLabel="Pin clinic location on map"
              tooltip="Pin clinic location on map"
              onPress={openMapPicker}
            />
          }
        />

        <Modal
          visible={showMapPicker}
          onClose={handleCloseMapPicker}
          title="Pin Clinic Location"
          subtitle="Search a place or click on the map to pin your clinic location."
          maxWidth={740}
          testID="clinic-location-pin-modal"
          footer={
            <View style={styles.footerActions}>
              {hasDraftPin ? (
                <Button
                  title="Clear Pin"
                  variant="ghost"
                  size="sm"
                  disabled={savingSettings}
                  onPress={() => {
                    setDraftLatitude(null);
                    setDraftLongitude(null);
                    setDraftAddress(null);
                    setDraftClearedPin(true);
                    setHasDraftChanges(true);
                  }}
                />
              ) : null}
              <Button
                title="Cancel"
                variant="outline"
                size="sm"
                onPress={handleCloseMapPicker}
              />
              <Button
                title="Apply"
                variant="primary"
                size="sm"
                accessibilityLabel="Apply"
                disabled={savingSettings || !isDraftModified}
                onPress={handleApplyPinChanges}
              />
            </View>
          }
        >
          {showMapPicker ? (
            <ClinicLocationPinPicker
              latitude={draftLatitude}
              longitude={draftLongitude}
              currentAddress={draftClearedPin ? '' : (draftAddress ?? letterheadAddress ?? '')}
              onChangeCoordinates={(lat, lng) => {
                setDraftLatitude(lat);
                setDraftLongitude(lng);
                setDraftClearedPin(false);
                setHasDraftChanges(true);
              }}
              onLocationResolved={handleDraftLocationResolved}
              disabled={savingSettings}
            />
          ) : null}
        </Modal>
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
