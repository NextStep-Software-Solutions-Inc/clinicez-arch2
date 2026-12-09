import React, { useState } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import Input from '../../ui/Input';
import Button from '../../ui/Button';
import ThemedText from '../../ui/ThemedText';
import { theme } from '../../../constants/theme';
import { type ClinicSettingsRecord, type PlatformVerificationStatus } from '../../../services/clinicService';
import { PENDING_VERIFICATION_BUTTON_LABEL } from '../../../utils/directoryVerification';
import {
  validateMaxActiveBookings,
  validateMaxAdvanceBookingDays,
} from '../../../utils/bookingLimitValidation';
import { PendingVerificationNote } from '../common';
import SettingsSplitCard from './SettingsSplitCard';

export { validateMaxActiveBookings, validateMaxAdvanceBookingDays };

export interface ScheduleConsultationCardProps {
  operatingHours: string;
  setOperatingHours: (v: string) => void;
  slotDuration: string;
  setSlotDuration: (v: string) => void;
  consultationFee: string;
  setConsultationFee: (v: string) => void;
  maxActiveBookings?: string;
  setMaxActiveBookings?: (v: string) => void;
  maxAdvanceBookingDays?: string;
  setMaxAdvanceBookingDays?: (v: string) => void;
  settings?: ClinicSettingsRecord | null;
  savingSettings: boolean;
  onSavePreferences: () => Promise<void>;
  showSkeletons: boolean;
  platformVerificationStatus?: PlatformVerificationStatus;
}

const WHOLE_INTEGER_REGEX = /^\d+$/;
const NON_NEGATIVE_FEE_REGEX = /^\d+(\.\d{1,2})?$/;

export function validateSlotDuration(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Enter a whole number between 5 and 240 minutes.';
  }
  if (!WHOLE_INTEGER_REGEX.test(trimmed)) {
    return 'Use whole numbers only (5–240 minutes).';
  }
  const minutes = Number(trimmed);
  if (minutes < 5 || minutes > 240) {
    return 'Slot duration must be between 5 and 240 minutes.';
  }
  return undefined;
}

export function validateConsultationFee(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Enter a fee between 0 and 500,000.';
  }
  if (!NON_NEGATIVE_FEE_REGEX.test(trimmed)) {
    return 'Enter a valid non-negative amount (up to 2 decimal places).';
  }
  const fee = Number(trimmed);
  if (!Number.isFinite(fee) || fee < 0 || fee > 500000) {
    return 'Consultation fee must be between 0 and 500,000.';
  }
  return undefined;
}

const normalizeSavedOperatingHours = (val?: string | null): string => {
  if (!val) return '';
  const trimmed = val.trim();
  return trimmed === 'Mon-Sat 8:00 AM - 5:00 PM' ? '' : trimmed;
};

export default function ScheduleConsultationCard({
  operatingHours,
  setOperatingHours,
  slotDuration,
  setSlotDuration,
  consultationFee,
  setConsultationFee,
  maxActiveBookings,
  setMaxActiveBookings,
  maxAdvanceBookingDays,
  setMaxAdvanceBookingDays,
  settings,
  savingSettings,
  onSavePreferences,
  showSkeletons,
  platformVerificationStatus,
}: ScheduleConsultationCardProps) {
  const { width } = useWindowDimensions();
  const isCompactRow = width < 900;
  const [touchedSlot, setTouchedSlot] = useState(false);
  const [touchedFee, setTouchedFee] = useState(false);
  const [touchedMaxBookings, setTouchedMaxBookings] = useState(false);
  const [touchedMaxAdvanceDays, setTouchedMaxAdvanceDays] = useState(false);

  const effectiveStatus = platformVerificationStatus ?? settings?.platformVerificationStatus;
  const isPendingFacility = effectiveStatus === 'PendingReview';
  const hasHours = Boolean(operatingHours.trim());
  const savedHours = normalizeSavedOperatingHours(settings?.operatingHours);
  const savedSlot =
    settings?.defaultSlotDurationMinutes != null
      ? String(settings.defaultSlotDurationMinutes)
      : '';
  const savedFee =
    settings?.defaultConsultationFee != null
      ? String(settings.defaultConsultationFee)
      : '';
  const savedMaxBookings =
    settings?.maxActiveBookingsPerPatient != null
      ? String(settings.maxActiveBookingsPerPatient)
      : '2';
  const savedMaxAdvanceDays =
    settings?.maxAdvanceBookingDays != null
      ? String(settings.maxAdvanceBookingDays)
      : '30';
  const effectiveMaxBookings = maxActiveBookings ?? savedMaxBookings;
  const effectiveMaxAdvanceDays = maxAdvanceBookingDays ?? savedMaxAdvanceDays;

  const isDirty = settings
    ? (operatingHours ?? '') !== savedHours ||
      (slotDuration ?? '') !== savedSlot ||
      (consultationFee ?? '') !== savedFee ||
      (setMaxActiveBookings ? effectiveMaxBookings !== savedMaxBookings : false) ||
      (setMaxAdvanceBookingDays ? effectiveMaxAdvanceDays !== savedMaxAdvanceDays : false)
    : !showSkeletons &&
      Boolean(operatingHours.trim() || slotDuration.trim() || consultationFee.trim());

  const slotErrorRaw = validateSlotDuration(slotDuration);
  const feeErrorRaw = validateConsultationFee(consultationFee);
  const maxBookingsErrorRaw = setMaxActiveBookings
    ? validateMaxActiveBookings(effectiveMaxBookings)
    : undefined;
  const maxAdvanceDaysErrorRaw = setMaxAdvanceBookingDays
    ? validateMaxAdvanceBookingDays(effectiveMaxAdvanceDays)
    : undefined;
  const slotError =
    touchedSlot || isDirty || slotDuration.trim().length > 0 ? slotErrorRaw : undefined;
  const feeError =
    touchedFee || isDirty || consultationFee.trim().length > 0 ? feeErrorRaw : undefined;
  const maxBookingsError =
    touchedMaxBookings || isDirty ? maxBookingsErrorRaw : undefined;
  const maxAdvanceDaysError =
    touchedMaxAdvanceDays || isDirty ? maxAdvanceDaysErrorRaw : undefined;
  const hasValidationErrors = Boolean(
    slotErrorRaw || feeErrorRaw || maxBookingsErrorRaw || maxAdvanceDaysErrorRaw
  );

  const handleSave = async () => {
    setTouchedSlot(true);
    setTouchedFee(true);
    setTouchedMaxBookings(true);
    setTouchedMaxAdvanceDays(true);
    if (hasValidationErrors) return;
    await onSavePreferences();
  };

  return (
    <SettingsSplitCard
      testID="schedule-consultation-card"
      icon="clock"
      title="Schedule & Default Fee"
      subtitle="Weekly clinic hours, standard appointment length, and default consultation fee."
      badgeLabel={hasHours ? undefined : 'Hours Needed'}
      badgeVariant={hasHours ? undefined : 'warning'}
      showSkeletons={showSkeletons}
      skeletonRows={2}
      footer={
        isDirty || savingSettings ? (
          <View style={styles.footerActions}>
            {isPendingFacility ? <PendingVerificationNote /> : null}
            <Button
              title={isPendingFacility ? PENDING_VERIFICATION_BUTTON_LABEL : 'Save hours & fee'}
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
      <View style={styles.fieldSection}>
        <Input
          label="Operating hours"
          value={operatingHours}
          onChangeText={setOperatingHours}
          placeholder="Enter clinic hours"
          helperText={!operatingHours ? 'Not configured yet — please specify clinic schedule' : undefined}
        />
      </View>

      <View style={styles.fieldSection}>
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.groupHeading}>
          Appointment Defaults
        </ThemedText>
        <View style={[styles.gridRow, isCompactRow && styles.gridRowStacked]}>
          <Input
            containerStyle={isCompactRow ? styles.gridCellStacked : styles.gridCell}
            label="Appointment slot (min)"
            value={slotDuration}
            onChangeText={setSlotDuration}
            onBlur={() => setTouchedSlot(true)}
            error={slotError}
            placeholder="Minutes per slot"
            keyboardType="numeric"
          />
          <Input
            containerStyle={isCompactRow ? styles.gridCellStacked : styles.gridCell}
            label="Consultation fee (₱)"
            value={consultationFee}
            onChangeText={setConsultationFee}
            onBlur={() => setTouchedFee(true)}
            error={feeError}
            placeholder="Consultation fee"
            keyboardType="numeric"
          />
        </View>
        {setMaxActiveBookings || setMaxAdvanceBookingDays ? (
          <View style={[styles.gridRow, isCompactRow && styles.gridRowStacked]}>
            {setMaxActiveBookings ? (
              <Input
                containerStyle={isCompactRow ? styles.gridCellStacked : styles.gridCell}
                label="Max active bookings per patient"
                value={effectiveMaxBookings}
                onChangeText={setMaxActiveBookings}
                onBlur={() => setTouchedMaxBookings(true)}
                error={maxBookingsError}
                helperText="Upcoming active bookings allowed per patient (1–20; global cap 5)"
                placeholder="2"
                keyboardType="numeric"
              />
            ) : null}
            {setMaxAdvanceBookingDays ? (
              <Input
                containerStyle={isCompactRow ? styles.gridCellStacked : styles.gridCell}
                label="Advance booking window (days)"
                value={effectiveMaxAdvanceDays}
                onChangeText={setMaxAdvanceBookingDays}
                onBlur={() => setTouchedMaxAdvanceDays(true)}
                error={maxAdvanceDaysError}
                helperText="How far ahead patients can book (1–365 days; default 30)"
                placeholder="30"
                keyboardType="numeric"
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </SettingsSplitCard>
  );
}

const styles = StyleSheet.create({
  fieldSection: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  groupHeading: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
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
