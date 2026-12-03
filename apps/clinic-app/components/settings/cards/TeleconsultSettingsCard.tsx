import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Tabs, { type TabOption } from '../../ui/Tabs';
import Input from '../../ui/Input';
import Switch from '../../ui/Switch';
import Icon from '../../ui/Icon';
import Badge from '../../ui/Badge';
import SettingsSplitCard from './SettingsSplitCard';
import { theme } from '../../../constants/theme';
import type {
  ClinicSettingsRecord,
  TeleconsultPaymentPolicy,
} from '../../../services/clinicService';
import {
  TELECONSULT_PAYMENT_POLICIES,
  RECORDING_POLICY_OPTIONS,
  getRecordingPolicyDescription,
  validateTeleconsultFee,
  validateTeleconsultRetentionDays,
  type RecordingPolicyOption,
} from './teleconsult/teleconsultSettingsConfig';
import { useTeleconsultAutoSave } from './teleconsult/useTeleconsultAutoSave';
import TeleconsultRecordingSection from './teleconsult/TeleconsultRecordingSection';

export {
  RECORDING_POLICY_OPTIONS,
  getRecordingPolicyDescription,
  validateTeleconsultFee,
  validateTeleconsultRetentionDays,
  type RecordingPolicyOption,
};

const PAYMENT_POLICY_TABS: readonly TabOption<TeleconsultPaymentPolicy>[] =
  TELECONSULT_PAYMENT_POLICIES.map((pol) => ({
    value: pol,
    label: pol,
    testID: `payment-policy-${pol}`,
  }));

export interface TeleconsultSettingsCardProps {
  settings?: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  showSkeletons?: boolean;
}

export default function TeleconsultSettingsCard({
  settings,
  onSettingsUpdated,
  showSkeletons = false,
}: TeleconsultSettingsCardProps) {
  const isWorkspaceTeleconsultEntitled = Boolean(settings?.isWorkspaceTeleconsultEntitled);

  const {
    enableTeleconsultation,
    setEnableTeleconsultation,
    recordingPolicy,
    setRecordingPolicy,
    retentionDaysInput,
    setRetentionDaysInput,
    consentRequired,
    setConsentRequired,
    defaultPolicy,
    setDefaultPolicy,
    defaultFeeInput,
    setDefaultFeeInput,
    feeError,
    retentionError,
    hasValidationErrors,
    saving,
    autoSaveStatus,
    lastSavedAt,
    handleSave,
  } = useTeleconsultAutoSave({ settings, onSettingsUpdated });

  const settingsDisabled = !isWorkspaceTeleconsultEntitled || !enableTeleconsultation;

  return (
    <View style={styles.stack} testID="teleconsult-settings-card">
      <View style={styles.stack} testID="teleconsult-settings-form">
        {/* 1. Online Video Consultations */}
        <SettingsSplitCard
          icon="video"
          title="Online Video Consultations"
          subtitle="Enable online video appointments, virtual waiting room check-in, and guest visit links for this clinic."
          showSkeletons={showSkeletons}
          skeletonRows={1}
          testID="teleconsult-availability-card"
        >
          {!isWorkspaceTeleconsultEntitled && (
            <View style={styles.lockedBanner} testID="teleconsult-locked-banner">
              <View style={styles.lockedBannerHeader}>
                <Icon name="lock" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                <ThemedText variant="smallBold" color={theme.colors.warningText}>
                  Workspace Entitlement Required
                </ThemedText>
                <Badge label="Locked in Portal" variant="warning" size="sm" icon="lock" />
              </View>
              <ThemedText
                variant="caption"
                color={theme.colors.textSecondary}
                style={styles.lockedBannerText}
              >
                Online video consultations are not yet enabled for this workspace. Ask your workspace administrator to enable Teleconsultation (and fund Prepaid credits if applicable) in the Portal under Billing &amp; Subscriptions.
              </ThemedText>
            </View>
          )}

          <View style={styles.switchSettingRow}>
            <View style={styles.switchLabelCol}>
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Clinic Teleconsultation Master Switch
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {!isWorkspaceTeleconsultEntitled
                  ? 'Locked — enable Teleconsultation in the Portal first.'
                  : 'Allow online video visits, virtual waiting room admission, and guest join links for this clinic.'}
              </ThemedText>
            </View>
            <Switch
              testID="toggle-clinic-teleconsult-enabled"
              value={enableTeleconsultation}
              disabled={!isWorkspaceTeleconsultEntitled}
              accessibilityLabel="Enable Teleconsultation for this Clinic"
              onValueChange={(next) => {
                if (isWorkspaceTeleconsultEntitled) {
                  setEnableTeleconsultation(next);
                }
              }}
            />
          </View>
        </SettingsSplitCard>

        {/* 2. Consultation Fee & Payment */}
        <SettingsSplitCard
          icon="cash"
          title="Consultation Fee & Payment"
          subtitle="Default payment policy and standard consultation fee pre-filled on newly scheduled video visits."
          showSkeletons={showSkeletons}
          skeletonRows={2}
          testID="teleconsult-payment-card"
        >
          <View
            testID="teleconsult-dependent-settings"
            pointerEvents={settingsDisabled ? 'none' : 'auto'}
            style={[styles.sectionBody, settingsDisabled && styles.dependentSettingsDisabled]}
          >
            <View style={styles.settingBlock}>
              <ThemedText
                variant="captionBold"
                color={theme.colors.textMuted}
                style={styles.fieldLabel}
              >
                Default Payment Policy
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Pre-fills the payment requirement for newly scheduled video consultations.
              </ThemedText>
              <View style={styles.segmentedRow} testID="setting-default-policy">
                <ThemedText
                  variant="caption"
                  color={theme.colors.textMuted}
                  style={styles.accessibilityValue}
                >
                  {defaultPolicy}
                </ThemedText>
                <Tabs
                  variant="segmented"
                  size="sm"
                  value={defaultPolicy}
                  onChange={setDefaultPolicy}
                  disabled={settingsDisabled}
                  accessibilityLabel="Default Payment Policy"
                  options={PAYMENT_POLICY_TABS}
                />
              </View>
            </View>

            <View style={styles.settingBlock} testID="setting-default-fee">
              <ThemedText
                variant="caption"
                color={theme.colors.textMuted}
                style={styles.accessibilityValue}
              >
                {defaultFeeInput}
              </ThemedText>
              <Input
                label="Default Consultation Fee (₱)"
                value={defaultFeeInput}
                onChangeText={(val) => {
                  if (!settingsDisabled) setDefaultFeeInput(val);
                }}
                disabled={settingsDisabled}
                error={settingsDisabled ? undefined : feeError}
                helperText="Standard charge applied to online consultation invoices (₱0 – ₱500,000)."
                keyboardType="numeric"
                placeholder="500"
                accessibilityLabel="Default Consultation Fee in Philippine Pesos"
              />
            </View>
          </View>
        </SettingsSplitCard>

        {/* 3. Call Recordings & Consent */}
        <SettingsSplitCard
          icon="shieldCheck"
          title="Call Recordings & Consent"
          subtitle="Encrypted recording storage, retention period, legal hold, and both-party patient consent."
          showSkeletons={showSkeletons}
          skeletonRows={2}
          testID="teleconsult-recording-section"
        >
          <View
            pointerEvents={settingsDisabled ? 'none' : 'auto'}
            style={[styles.sectionBody, settingsDisabled && styles.dependentSettingsDisabled]}
          >
            <TeleconsultRecordingSection
              recordingPolicy={recordingPolicy}
              onSelectRecordingPolicy={setRecordingPolicy}
              retentionDaysInput={retentionDaysInput}
              onChangeRetentionDays={setRetentionDaysInput}
              retentionError={retentionError}
              consentRequired={consentRequired}
              onToggleConsentRequired={setConsentRequired}
              settingsDisabled={settingsDisabled}
            />
          </View>

          {/* Auto-Save Status Footer */}
          <View style={styles.saveActionRow}>
            <View style={styles.autoSaveIndicator} testID="teleconsult-autosave-status">
              {autoSaveStatus === 'invalid' ? (
                <>
                  <Icon
                    name="alertCircle"
                    size={theme.sizes.iconSm}
                    color={theme.colors.emergencyText}
                  />
                  <ThemedText variant="caption" color={theme.colors.emergencyText}>
                    Fix highlighted fields before saving
                  </ThemedText>
                </>
              ) : autoSaveStatus === 'pending' || autoSaveStatus === 'saving' ? (
                <>
                  <Icon
                    name="clock"
                    size={theme.sizes.iconSm}
                    color={theme.colors.textSecondary}
                  />
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    Saving changes...
                  </ThemedText>
                </>
              ) : autoSaveStatus === 'saved' && lastSavedAt ? (
                <>
                  <Icon
                    name="check"
                    size={theme.sizes.iconSm}
                    color={theme.colors.successText}
                  />
                  <ThemedText variant="caption" color={theme.colors.successText}>
                    Saved at{' '}
                    {lastSavedAt.toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </ThemedText>
                </>
              ) : autoSaveStatus === 'error' ? (
                <>
                  <Icon
                    name="alert"
                    size={theme.sizes.iconSm}
                    color={theme.colors.warningText}
                  />
                  <ThemedText variant="caption" color={theme.colors.warningText}>
                    Auto-save failed.
                  </ThemedText>
                </>
              ) : (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Changes save automatically
                </ThemedText>
              )}
            </View>

            {autoSaveStatus === 'error' ? (
              <Button
                variant="secondary"
                size="sm"
                icon="save"
                title="Retry"
                accessibilityLabel="Retry saving teleconsultation settings"
                onPress={handleSave}
                loading={saving}
                disabled={saving || hasValidationErrors}
                style={styles.saveButton}
              />
            ) : null}
          </View>
        </SettingsSplitCard>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.lg,
  },
  sectionBody: {
    gap: theme.spacing.md,
  },
  settingBlock: {
    gap: theme.spacing.xs,
  },
  fieldLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  accessibilityValue: {
    position: 'absolute',
    opacity: 0,
    width: 0,
    height: 0,
  },
  segmentedRow: {
    marginTop: theme.spacing.xs,
    alignItems: 'flex-start',
  },
  switchSettingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  switchLabelCol: {
    flex: 1,
    gap: 2,
  },
  lockedBanner: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  lockedBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  lockedBannerText: {
    marginTop: theme.spacing.xs,
  },
  dependentSettingsDisabled: {
    opacity: 0.5,
  },
  saveActionRow: {
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  autoSaveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  saveButton: {
    minHeight: theme.sizes.touchTarget,
    minWidth: theme.sizes.touchTarget,
  },
});
