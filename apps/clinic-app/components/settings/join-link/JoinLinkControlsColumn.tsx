import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Input from '../../ui/Input';
import Switch from '../../ui/Switch';
import Icon from '../../ui/Icon';
import SegmentedControl from '../../ui/SegmentedControl';
import ValidatedDateInput from '../../ui/ValidatedDateInput';
import { theme } from '../../../constants/theme';
import {
  BLANK_PASSCODE_EXPIRATION_HELPER,
  MAX_CLINIC_JOIN_CODE_LENGTH,
  formatJoinCodeExpiration,
  type ExpirationWindow,
} from '../joinLinkUtils';

export interface JoinLinkControlsColumnProps {
  isDesktop: boolean;
  isEnabled: boolean;
  onToggleEnabled: (val: boolean) => void;
  isMembersOnly: boolean;
  onToggleMembersOnly: (val: boolean) => void;
  passcodeControlsEnabled: boolean;
  joinCode: string;
  joinCodeError?: string;
  onChangeJoinCode: (val: string) => void;
  onGenerateCode: () => void;
  onClearCode: () => void;
  hasPasscode: boolean;
  effectiveExpirationWindow: ExpirationWindow;
  onChangeExpiration: (val: string) => void;
  customDateStr: string;
  customDateError?: string;
  onChangeCustomDateStr: (val: string) => void;
  computedExpiresAt: Date | null;
  isActive: boolean;
  isDirty: boolean;
  saving: boolean;
  hasValidationErrors: boolean;
  onSave: () => void;
}

export default function JoinLinkControlsColumn({
  isDesktop,
  isEnabled,
  onToggleEnabled,
  isMembersOnly,
  onToggleMembersOnly,
  passcodeControlsEnabled,
  joinCode,
  joinCodeError,
  onChangeJoinCode,
  onGenerateCode,
  onClearCode,
  hasPasscode,
  effectiveExpirationWindow,
  onChangeExpiration,
  customDateStr,
  customDateError,
  onChangeCustomDateStr,
  computedExpiresAt,
  isActive,
  isDirty,
  saving,
  hasValidationErrors,
  onSave,
}: JoinLinkControlsColumnProps) {
  return (
    <View style={[styles.controlsColumn, isDesktop && styles.controlsColumnDesktop]}>
      {/* Master Toggle 1: Walk-In QR Self-Registration */}
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <ThemedText variant="bodyBold">Allow Walk-In QR Check-In</ThemedText>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Let walk-in patients scan your permanent reception QR poster or open your link to register themselves
          </ThemedText>
        </View>
        <Switch
          value={isEnabled}
          onValueChange={onToggleEnabled}
          accessibilityLabel="Allow Walk-In QR Check-In"
        />
      </View>

      {/* Master Toggle 2: Members-Only Access Policy */}
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <ThemedText variant="bodyBold">Members-Only Access</ThemedText>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Require a Join Passcode (or partner organization) in the Patient App before requesting membership and viewing services. Independent of Walk-In QR Check-In.
          </ThemedText>
        </View>
        <Switch
          value={isMembersOnly}
          onValueChange={onToggleMembersOnly}
          accessibilityLabel="Members-Only Access"
        />
      </View>

      {!isEnabled ? (
        <View style={styles.disabledAlert}>
          <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.infoText} />
          <ThemedText variant="caption" color={theme.colors.infoText} style={styles.flexOne}>
            {isMembersOnly
              ? 'Walk-in QR check-in is off, while the clinic stays Members-Only in the Patient App. Reception staff can still manage walk-ins manually.'
              : 'Walk-in QR check-in is off. Walk-in patients must register with front-desk staff, while the clinic stays open in the Patient App.'}
          </ThemedText>
        </View>
      ) : null}

      {/* Join Passcode */}
      <View style={[styles.section, !passcodeControlsEnabled && styles.dimmed]}>
        <ThemedText variant="smallBold" color={theme.colors.text}>
          Join Passcode
        </ThemedText>
        <ThemedText variant="caption" color={theme.colors.textSecondary}>
          {isMembersOnly
            ? "Required to unlock your clinic in the Patient App and on reception QR check-ins. Rotating it never requires reprinting your QR poster."
            : 'Optional anti-spam passcode for walk-in QR check-ins. Leave blank for open walk-in self-registration while keeping Patient App booking open.'}
        </ThemedText>

        <View style={styles.codeRow}>
          <Input
            containerStyle={styles.codeInputContainer}
            value={joinCode}
            onChangeText={onChangeJoinCode}
            placeholder="Enter or generate passcode"
            maxLength={MAX_CLINIC_JOIN_CODE_LENGTH}
            disabled={!passcodeControlsEnabled}
            error={passcodeControlsEnabled ? joinCodeError : undefined}
            accessibilityLabel="Join Passcode"
          />
          <Button
            title="Generate New Code"
            icon="refresh"
            variant="secondary"
            size="md"
            onPress={onGenerateCode}
            disabled={!passcodeControlsEnabled}
          />
          <Button
            title="Clear"
            variant="ghost"
            size="md"
            onPress={onClearCode}
            disabled={!passcodeControlsEnabled || !joinCode}
          />
        </View>
      </View>

      {/* Expiration Selection */}
      <View style={[styles.section, !passcodeControlsEnabled && styles.dimmed]}>
        <ThemedText variant="smallBold" color={theme.colors.text}>
          Passcode Expiration
        </ThemedText>
        <ThemedText variant="caption" color={theme.colors.textSecondary}>
          Choose when this passcode automatically expires
        </ThemedText>

        <View
          pointerEvents={!passcodeControlsEnabled || !hasPasscode ? 'none' : 'auto'}
          accessibilityState={{ disabled: !passcodeControlsEnabled || !hasPasscode }}
          style={!hasPasscode ? styles.dimmed : undefined}
        >
          <SegmentedControl
            disabled={!passcodeControlsEnabled || !hasPasscode}
            options={[
              { value: '24h', label: '24 Hours' },
              { value: '7d', label: '7 Days' },
              { value: '30d', label: '30 Days' },
              { value: 'never', label: 'Never' },
              { value: 'custom', label: 'Custom Date' },
            ]}
            value={effectiveExpirationWindow}
            onChange={onChangeExpiration}
          />
        </View>

        {!hasPasscode ? (
          <View style={styles.lockedHelperBanner}>
            <Icon name="lock" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flexOne}>
              {isMembersOnly
                ? 'Generate or enter a Join Passcode above so patients can unlock this Members-Only clinic.'
                : BLANK_PASSCODE_EXPIRATION_HELPER}
            </ThemedText>
          </View>
        ) : null}

        {hasPasscode && effectiveExpirationWindow === 'custom' ? (
          <View style={styles.customDateRow}>
            <ValidatedDateInput
              label="Custom Expiration Date (YYYY-MM-DD)"
              value={customDateStr}
              onChangeText={onChangeCustomDateStr}
              boundaryMode="futureOrToday"
              disabled={!passcodeControlsEnabled}
              error={passcodeControlsEnabled ? customDateError : undefined}
              required
            />
          </View>
        ) : null}

        <View style={[styles.statusBanner, isActive ? styles.statusActive : styles.statusWarning]}>
          <Icon
            name={isActive ? 'checkCircle' : 'alert'}
            size={theme.sizes.iconSm}
            color={isActive ? theme.colors.successText : theme.colors.warningText}
          />
          <ThemedText
            variant="caption"
            color={isActive ? theme.colors.successText : theme.colors.warningText}
            style={styles.flexOne}
          >
            {formatJoinCodeExpiration(computedExpiresAt)}
          </ThemedText>
        </View>
      </View>

      {isDirty || saving ? (
        <View style={styles.actionsEnd}>
          <Button
            title="Save QR & Link Settings"
            icon="check"
            variant="primary"
            onPress={onSave}
            loading={saving}
            disabled={saving || hasValidationErrors}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  controlsColumn: {
    flex: 1,
    gap: theme.spacing.lg,
  },
  controlsColumnDesktop: {
    minWidth: 320,
    justifyContent: 'space-between',
  },
  section: {
    gap: theme.spacing.xs,
  },
  dimmed: {
    opacity: 0.5,
  },
  flexOne: {
    flex: 1,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    minHeight: theme.sizes.touchTarget,
  },
  toggleTextCol: {
    flex: 1,
    gap: theme.spacing.xs,
    paddingRight: theme.spacing.md,
  },
  disabledAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.infoBg,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.infoBorder,
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
    marginTop: theme.spacing.xs,
  },
  codeInputContainer: {
    flex: 1,
    minWidth: 180,
  },
  lockedHelperBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    marginTop: theme.spacing.xs,
  },
  customDateRow: {
    marginTop: theme.spacing.sm,
    maxWidth: 300,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    marginTop: theme.spacing.xs,
  },
  statusActive: {
    backgroundColor: theme.colors.successBg,
  },
  statusWarning: {
    backgroundColor: theme.colors.warningBg,
  },
  actionsEnd: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: theme.spacing.sm,
  },
});
