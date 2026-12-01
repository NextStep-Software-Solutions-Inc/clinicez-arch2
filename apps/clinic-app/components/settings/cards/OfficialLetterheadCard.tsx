import React from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import Input from '../../ui/Input';
import Button from '../../ui/Button';
import { theme } from '../../../constants/theme';
import { type ClinicSettingsRecord, type PlatformVerificationStatus } from '../../../services/clinicService';
import { PENDING_VERIFICATION_BUTTON_LABEL } from '../../../utils/directoryVerification';
import { PendingVerificationNote } from '../common';
import SettingsSplitCard from './SettingsSplitCard';

export interface OfficialLetterheadCardProps {
  letterheadHeader: string;
  setLetterheadHeader: (v: string) => void;
  letterheadAddress: string;
  setLetterheadAddress: (v: string) => void;
  letterheadContact: string;
  setLetterheadContact: (v: string) => void;
  settings?: ClinicSettingsRecord | null;
  savingSettings: boolean;
  onSavePreferences: () => Promise<void>;
  showSkeletons: boolean;
  platformVerificationStatus?: PlatformVerificationStatus;
}

export default function OfficialLetterheadCard({
  letterheadHeader,
  setLetterheadHeader,
  letterheadAddress,
  setLetterheadAddress,
  letterheadContact,
  setLetterheadContact,
  settings,
  savingSettings,
  onSavePreferences,
  showSkeletons,
  platformVerificationStatus,
}: OfficialLetterheadCardProps) {
  const { width } = useWindowDimensions();
  const isCompactRow = width < 900;

  const effectiveStatus = platformVerificationStatus ?? settings?.platformVerificationStatus;
  const isPendingFacility = effectiveStatus === 'PendingReview';
  const isDirty = settings
    ? (letterheadHeader ?? '') !== (settings.letterheadHeader ?? '') ||
      (letterheadAddress ?? '') !== (settings.letterheadAddress ?? '') ||
      (letterheadContact ?? '') !== (settings.letterheadContact ?? '')
    : !showSkeletons &&
      Boolean(letterheadHeader.trim() || letterheadAddress.trim() || letterheadContact.trim());

  return (
    <SettingsSplitCard
      testID="official-letterhead-card"
      icon="file"
      title="Official Letterhead"
      subtitle="Header, contact details, and address printed on prescriptions, medical certificates, and receipts."
      showSkeletons={showSkeletons}
      skeletonRows={2}
      footer={
        isDirty || savingSettings ? (
          <View style={styles.footerActions}>
            {isPendingFacility ? <PendingVerificationNote /> : null}
            <Button
              title={isPendingFacility ? PENDING_VERIFICATION_BUTTON_LABEL : 'Save header & contact info'}
              icon="save"
              size="sm"
              onPress={onSavePreferences}
              loading={savingSettings}
            />
          </View>
        ) : undefined
      }
    >
      <View style={[styles.gridRow, isCompactRow && styles.gridRowStacked]}>
        <Input
          containerStyle={isCompactRow ? styles.gridCellStacked : styles.gridCell}
          label="Printed header"
          value={letterheadHeader}
          onChangeText={setLetterheadHeader}
          placeholder="Printed clinic header"
        />
        <Input
          containerStyle={isCompactRow ? styles.gridCellStacked : styles.gridCell}
          label="Contact details"
          value={letterheadContact}
          onChangeText={setLetterheadContact}
          placeholder="Phone number, email, or website"
        />
      </View>

      <Input
        label="Address"
        value={letterheadAddress}
        onChangeText={setLetterheadAddress}
        placeholder="Clinic street address and city"
      />
    </SettingsSplitCard>
  );
}

const styles = StyleSheet.create({
  gridRow: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  gridRowStacked: {
    flexDirection: 'column',
  },
  gridCell: {
    flex: 1,
    minWidth: 0,
  },
  gridCellStacked: {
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
