import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import Icon from '../../ui/Icon';
import Input from '../../ui/Input';
import { theme } from '../../../constants/theme';

export const TV_PIN_REGEX = /^\d{6}$/;

export function sanitizeTvPinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function validateTvPinInput(pin: string, isPinConfigured: boolean): string | undefined {
  if (pin.length === 0) {
    return isPinConfigured
      ? 'Enter 6 digits to change passcode, or click Clear PIN to remove it.'
      : undefined;
  }
  if (!TV_PIN_REGEX.test(pin)) {
    return 'TV passcode must be exactly 6 digits (0–9).';
  }
  return undefined;
}

export interface TvPasscodeSectionProps {
  pinInput: string;
  activePin: string | null;
  isPinConfigured: boolean;
  isPinDirty: boolean;
  savingPin: boolean;
  onChangePin: (sanitizedPin: string) => void;
  onSavePin: (pin: string | null) => void;
  onGeneratePin: () => void;
}

export default function TvPasscodeSection({
  pinInput,
  activePin,
  isPinConfigured,
  isPinDirty,
  savingPin,
  onChangePin,
  onSavePin,
  onGeneratePin,
}: TvPasscodeSectionProps) {
  const isValidSixDigitPin = TV_PIN_REGEX.test(pinInput);
  const pinError = isPinDirty ? validateTvPinInput(pinInput, isPinConfigured) : undefined;
  const canSavePin = isValidSixDigitPin && isPinDirty && !savingPin;

  return (
    <View style={styles.sectionGroup} testID="tv-passcode-section">
      <ThemedText variant="smallBold" color={theme.colors.text}>
        Passcode Security
      </ThemedText>

      <View style={styles.pinCard}>
        <View style={styles.headerRow}>
          <View style={styles.iconWrapPin}>
            <Icon name="lock" size={theme.sizes.iconSm} color={theme.colors.primary} />
          </View>
          <View style={styles.headerInfo}>
            <View style={styles.titleRow}>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                TV Passcode (6-Digit PIN)
              </ThemedText>
              <Badge
                label={isPinConfigured ? 'PIN Active' : 'Public Access'}
                variant={isPinConfigured ? 'success' : 'neutral'}
                size="sm"
              />
            </View>
            <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.subtitle}>
              Both the Portal TV link and Local LAN TV link require this 6-digit PIN before showing queue tickets.
            </ThemedText>
          </View>
        </View>

        <View style={styles.pinInputRow}>
          <View style={styles.pinInputContainer}>
            <Input
              label="TV Passcode / PIN"
              value={pinInput}
              onChangeText={(val) => onChangePin(sanitizeTvPinInput(val))}
              placeholder="Enter 6-digit PIN (e.g. 123456)"
              maxLength={6}
              keyboardType="numeric"
              leftIcon="lock"
              error={pinError}
              helperText={
                isPinConfigured
                  ? `Active PIN: "${activePin}". Both display links require this PIN.`
                  : 'No PIN set. Anyone opening a display link can view queue tickets.'
              }
              testID="tv-passcode-input"
            />
          </View>

          <View style={styles.pinActionButtons}>
            {isPinDirty || savingPin ? (
              <Button
                title="Save Passcode"
                variant="primary"
                size="sm"
                icon="check"
                loading={savingPin}
                disabled={!canSavePin}
                onPress={() => canSavePin && onSavePin(pinInput)}
                testID="save-tv-passcode-btn"
              />
            ) : null}
            <Button
              title="Generate 6-Digit PIN"
              variant="secondary"
              size="sm"
              icon="refresh"
              disabled={savingPin}
              onPress={onGeneratePin}
            />
            {isPinConfigured ? (
              <Button
                title="Clear PIN"
                variant="ghost"
                size="sm"
                icon="close"
                disabled={savingPin}
                onPress={() => onSavePin(null)}
              />
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionGroup: {
    gap: theme.spacing.md,
  },
  pinCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  iconWrapPin: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerInfo: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  subtitle: {
    lineHeight: theme.spacing.md,
  },
  pinInputRow: {
    gap: theme.spacing.sm,
  },
  pinInputContainer: {
    maxWidth: 420,
  },
  pinActionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    marginTop: theme.spacing.xs,
  },
});
