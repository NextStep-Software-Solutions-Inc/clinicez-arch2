import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../../ui/ThemedText';
import Tabs, { type TabOption } from '../../../ui/Tabs';
import Input from '../../../ui/Input';
import Switch from '../../../ui/Switch';
import Icon from '../../../ui/Icon';
import { theme } from '../../../../constants/theme';
import type { TeleconsultRecordingPolicy } from '../../../../services/clinicService';
import {
  RECORDING_POLICY_OPTIONS,
  getRecordingPolicyDescription,
} from './teleconsultSettingsConfig';

const RECORDING_POLICY_TABS: readonly TabOption<TeleconsultRecordingPolicy>[] =
  RECORDING_POLICY_OPTIONS.map((opt) => ({
    value: opt.id,
    label: opt.label,
    testID: `recording-policy-${opt.id}`,
  }));

export interface TeleconsultRecordingSectionProps {
  recordingPolicy: TeleconsultRecordingPolicy;
  onSelectRecordingPolicy: (policy: TeleconsultRecordingPolicy) => void;
  retentionDaysInput: string;
  onChangeRetentionDays: (val: string) => void;
  retentionError?: string;
  consentRequired: boolean;
  onToggleConsentRequired: (val: boolean) => void;
  settingsDisabled: boolean;
}

export default function TeleconsultRecordingSection({
  recordingPolicy,
  onSelectRecordingPolicy,
  retentionDaysInput,
  onChangeRetentionDays,
  retentionError,
  consentRequired,
  onToggleConsentRequired,
  settingsDisabled,
}: TeleconsultRecordingSectionProps) {
  const isRecordingPolicyDisabled = recordingPolicy === 'Disabled';
  const isRecordingDisabled = settingsDisabled || isRecordingPolicyDisabled;

  return (
    <View style={styles.sectionGroup}>
      {/* Recording Policy */}
      <View style={styles.settingBlock}>
        <ThemedText
          variant="captionBold"
          color={theme.colors.textMuted}
          style={styles.fieldLabel}
        >
          Recording Policy
        </ThemedText>
        <ThemedText variant="caption" color={theme.colors.textMuted}>
          Controls encrypted video recording storage during teleconsultations
        </ThemedText>
        <View style={styles.segmentedRow} testID="setting-recording-policy">
          <ThemedText
            variant="caption"
            color={theme.colors.textMuted}
            style={styles.accessibilityValue}
          >
            {recordingPolicy}
          </ThemedText>
          <Tabs
            variant="segmented"
            size="sm"
            value={recordingPolicy}
            onChange={onSelectRecordingPolicy}
            disabled={settingsDisabled}
            accessibilityLabel="Recording Policy"
            options={RECORDING_POLICY_TABS}
          />
        </View>
        <ThemedText
          variant="caption"
          color={theme.colors.textMuted}
          testID="recording-policy-helper"
        >
          {getRecordingPolicyDescription(recordingPolicy)}
        </ThemedText>
      </View>

      {/* Recording-Dependent Settings */}
      <View
        testID="teleconsult-recording-dependent-settings"
        pointerEvents={isRecordingDisabled ? 'none' : 'auto'}
        style={[
          styles.recordingDependentGroup,
          !settingsDisabled &&
            isRecordingPolicyDisabled &&
            styles.dependentSettingsDisabled,
        ]}
      >
        {isRecordingPolicyDisabled && (
          <View
            style={styles.recordingDisabledNoteRow}
            testID="recording-dependent-disabled-note"
          >
            <Icon
              name="info"
              size={theme.sizes.iconSm}
              color={theme.colors.textMuted}
            />
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Applies only when Recording Policy is enabled.
            </ThemedText>
          </View>
        )}

        {/* Retention Policy (Days) */}
        <View style={styles.settingBlock} testID="setting-retention-days">
          <ThemedText
            variant="caption"
            color={theme.colors.textMuted}
            style={styles.accessibilityValue}
          >
            {retentionDaysInput}
          </ThemedText>
          <Input
            label="Retention Policy (Days)"
            value={retentionDaysInput}
            onChangeText={(val) => {
              if (!isRecordingDisabled) onChangeRetentionDays(val);
            }}
            disabled={isRecordingDisabled}
            error={isRecordingDisabled ? undefined : retentionError}
            helperText="Encrypted recordings are deleted after this duration unless protected by Legal Hold Protection."
            keyboardType="numeric"
            placeholder="30"
            accessibilityLabel="Recording Retention Policy in Days"
          />
        </View>

        {/* Both-Party Recording Consent */}
        <View style={styles.switchSettingRow} testID="setting-consent-required">
          <ThemedText
            variant="caption"
            color={theme.colors.textMuted}
            style={styles.accessibilityValue}
          >
            {String(consentRequired)}
          </ThemedText>
          <View style={styles.switchLabelCol}>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Both-Party Recording Consent
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Require patient acceptance before recording starts.
            </ThemedText>
          </View>
          <Switch
            value={consentRequired}
            onValueChange={(next) => {
              if (!isRecordingDisabled) onToggleConsentRequired(next);
            }}
            disabled={isRecordingDisabled}
            accessibilityLabel="Require Dual-Party Consent"
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionGroup: {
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
  recordingDependentGroup: {
    gap: theme.spacing.md,
  },
  dependentSettingsDisabled: {
    opacity: 0.5,
  },
  recordingDisabledNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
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
});
