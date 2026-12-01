import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Switch,
  ThemedText,
} from '../ui';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import {
  biometricAvailable,
  clearUnlock,
  isBiometricEnabled,
  isUnlockConfigured,
  offlineUnlockSupported,
  setPin,
} from '../../services/offlineUnlock';
import { PIN_LENGTH, isWeakPin } from '../../services/pinCrypto';
import { getOfflineGraceHours } from '../../services/runtimeConfig';

export function sanitizeDigitsOnlyPin(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, PIN_LENGTH);
}

export function validateOfflinePinForm(pin: string, confirm: string) {
  let pinError: string | null = null;
  if (!pin) {
    pinError = `Enter a ${PIN_LENGTH}-digit PIN.`;
  } else if (pin.length < PIN_LENGTH) {
    pinError = `PIN must be ${PIN_LENGTH} digits.`;
  } else if (isWeakPin(pin)) {
    pinError = `Choose a ${PIN_LENGTH}-digit PIN that is not a simple sequence or repeated digit.`;
  }

  let confirmError: string | null = null;
  if (!confirm) {
    confirmError = 'Re-enter your PIN to confirm.';
  } else if (confirm.length < PIN_LENGTH) {
    confirmError = `Enter all ${PIN_LENGTH} digits to confirm.`;
  } else if (pin !== confirm) {
    confirmError = 'PINs do not match.';
  }

  return {
    pinError,
    confirmError,
    isValid: !pinError && !confirmError,
  };
}

/**
 * Settings -> Offline Unlock Security (Native devices only).
 * Keeps the device usable with a numeric PIN (and optional biometrics) when the clinic server is temporarily unreachable.
 */
export default function SecuritySection() {
  const [configured, setConfigured] = useState(false);
  const [biometric, setBiometric] = useState(false);
  const [canBiometric, setCanBiometric] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pin, setPinValue] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pinTouched, setPinTouched] = useState(false);
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [useBiometric, setUseBiometric] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setConfigured(await isUnlockConfigured());
    setBiometric(await isBiometricEnabled());
    const available = await biometricAvailable();
    setCanBiometric(available);
    setUseBiometric(available);
  }, []);

  useEffect(() => {
    if (offlineUnlockSupported) void refresh();
  }, [refresh]);

  const validation = useMemo(() => validateOfflinePinForm(pin, confirm), [pin, confirm]);

  if (!offlineUnlockSupported) return null;

  const resetForm = () => {
    setPinValue('');
    setConfirm('');
    setPinTouched(false);
    setConfirmTouched(false);
    setSubmitAttempted(false);
    setSaveError(null);
  };

  const handlePinChange = (raw: string) => {
    setPinValue(sanitizeDigitsOnlyPin(raw));
    if (saveError) setSaveError(null);
  };

  const handleConfirmChange = (raw: string) => {
    setConfirm(sanitizeDigitsOnlyPin(raw));
    if (saveError) setSaveError(null);
  };

  const save = async () => {
    setSubmitAttempted(true);
    if (!validation.isValid) return;

    setBusy(true);
    setSaveError(null);
    try {
      await setPin(pin, useBiometric);
      notify.success('Offline unlock PIN saved.');
      setEditing(false);
      resetForm();
      await refresh();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save the PIN.');
    }
    setBusy(false);
  };

  const remove = async () => {
    await clearUnlock();
    notify.success('Offline unlock removed. You will need the clinic server to sign in.');
    await refresh();
  };

  return (
    <Card>
      <CardHeader
        title="Offline Unlock PIN"
        subtitle={`Keeps this device usable for up to ${getOfflineGraceHours()} hours without the clinic server.`}
        rightAction={
          <Badge
            label={configured ? (biometric ? 'PIN & Biometrics' : 'PIN Set') : 'Not Set'}
            variant={configured ? 'success' : 'neutral'}
            size="sm"
          />
        }
      />
      <CardContent>
        {editing ? (
          <View style={styles.form}>
            {saveError ? (
              <ThemedText variant="small" color={theme.colors.emergencyText}>
                {saveError}
              </ThemedText>
            ) : null}
            <Input
              label={`New ${PIN_LENGTH}-digit PIN`}
              required
              value={pin}
              onChangeText={handlePinChange}
              onBlur={() => setPinTouched(true)}
              error={
                submitAttempted || pinTouched || pin.length === PIN_LENGTH
                  ? validation.pinError || undefined
                  : undefined
              }
              helperText="Numbers only."
              keyboardType="number-pad"
              secureTextEntry
              maxLength={PIN_LENGTH}
            />
            <Input
              label="Confirm PIN"
              required
              value={confirm}
              onChangeText={handleConfirmChange}
              onBlur={() => setConfirmTouched(true)}
              error={
                submitAttempted || confirmTouched || confirm.length === PIN_LENGTH
                  ? validation.confirmError || undefined
                  : undefined
              }
              keyboardType="number-pad"
              secureTextEntry
              maxLength={PIN_LENGTH}
            />
            {canBiometric ? (
              <View style={styles.biometricRow}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Allow Face ID / Fingerprint unlock
                </ThemedText>
                <Switch
                  value={useBiometric}
                  onValueChange={setUseBiometric}
                  accessibilityLabel="Allow Face ID or Fingerprint unlock"
                />
              </View>
            ) : null}
            <View style={styles.row}>
              <Button
                title="Cancel"
                variant="ghost"
                size="sm"
                onPress={() => {
                  setEditing(false);
                  resetForm();
                }}
                disabled={busy}
              />
              <Button
                title="Save PIN"
                variant="primary"
                size="sm"
                loading={busy}
                disabled={busy || !validation.isValid}
                onPress={() => void save()}
              />
            </View>
          </View>
        ) : (
          <View style={styles.row}>
            <Button
              title={configured ? 'Change PIN' : 'Set PIN'}
              variant="secondary"
              size="sm"
              icon="key"
              onPress={() => {
                resetForm();
                setEditing(true);
              }}
            />
            {configured ? (
              <Button title="Remove" variant="dangerGhost" size="sm" onPress={() => void remove()} />
            ) : null}
          </View>
        )}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: theme.spacing.md,
  },
  biometricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  row: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
});
