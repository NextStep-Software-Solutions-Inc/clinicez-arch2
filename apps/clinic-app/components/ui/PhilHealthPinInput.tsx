import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  Pressable,
  StyleProp,
  ViewStyle,
  TextStyle,
  type ReturnKeyTypeOptions,
} from 'react-native';
import Input, { type InputValidationTone } from './Input';
import ThemedText from './ThemedText';
import { IconSlot } from './Icon';
import { subscribeActiveTheme, theme } from '../../constants/theme';

export const MOD11_WEIGHTS = [6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

export interface Mod11ValidationResult {
  isValid: boolean;
  isComplete: boolean;
  digitsCount: number;
  expectedCheckDigit?: number;
  actualCheckDigit?: number;
  formattedPin: string;
  errorMessage?: string;
}

/**
 * Formats raw input into standard PhilHealth PIN mask XX-XXXXXXXXX-X (RA 11223).
 * Limits to a maximum of 12 numeric digits.
 */
export function formatPhilHealthPin(input: string): string {
  const digits = input.replace(/\D/g, '').slice(0, 12);
  if (digits.length <= 2) {
    return digits;
  }
  if (digits.length <= 11) {
    return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  }
  return `${digits.slice(0, 2)}-${digits.slice(2, 11)}-${digits.slice(11, 12)}`;
}

/**
 * Validates a PhilHealth PIN using Mod-11 check digit verification per RA 11223.
 * Weights: [6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2] for the first 11 digits.
 * Matches backend PhilHealthPinNormalizer.IsValidMod11Pin:
 * - Requires exactly 12 numeric digits (rejects <12 and >12 without silent truncation)
 * - Rejects all-zeros placeholder PINs (00-000000000-0)
 * - Normalizes remainder === 1 check digit (10 -> 0)
 */
export function validatePhilHealthPinMod11(rawPin: string): Mod11ValidationResult {
  const digits = (rawPin || '').replace(/\D/g, '');
  const formattedPin = formatPhilHealthPin(digits);

  if (digits.length === 0) {
    return {
      isValid: false,
      isComplete: false,
      digitsCount: 0,
      formattedPin: '',
    };
  }

  if (digits.length < 12) {
    return {
      isValid: false,
      isComplete: false,
      digitsCount: digits.length,
      formattedPin,
      errorMessage: `Incomplete PIN (${digits.length}/12 digits)`,
    };
  }

  if (digits.length > 12) {
    return {
      isValid: false,
      isComplete: false,
      digitsCount: digits.length,
      formattedPin,
      errorMessage: `PhilHealth PIN must be exactly 12 digits (${digits.length} entered).`,
    };
  }

  if (/^0+$/.test(digits)) {
    return {
      isValid: false,
      isComplete: true,
      digitsCount: 12,
      formattedPin,
      errorMessage: 'PhilHealth PIN cannot be all zeros.',
    };
  }

  let sum = 0;
  for (let i = 0; i < 11; i++) {
    sum += parseInt(digits[i], 10) * MOD11_WEIGHTS[i];
  }

  const remainder = sum % 11;
  const expectedCheckDigit = (11 - remainder) % 11;
  const actualCheckDigit = parseInt(digits[11], 10);

  // In PhilHealth Modulus-11, remainder 1 gives (11 - 1) = 10 which maps to check digit 0
  const isValid =
    expectedCheckDigit === 10
      ? actualCheckDigit === 0
      : expectedCheckDigit === actualCheckDigit;

  return {
    isValid,
    isComplete: true,
    digitsCount: 12,
    expectedCheckDigit,
    actualCheckDigit,
    formattedPin,
    errorMessage: isValid
      ? undefined
      : `Check digit mismatch: expected ${expectedCheckDigit === 10 ? '0 (or 10)' : expectedCheckDigit}, found ${actualCheckDigit}.`,
  };
}

export interface PhilHealthPinInputProps {
  value: string;
  onChangeText: (formatted: string) => void;
  onValidationChange?: (result: Mod11ValidationResult) => void;
  onValidityChange?: (isValid: boolean) => void;
  label?: string;
  placeholder?: string;
  helperText?: string;
  required?: boolean;
  disabled?: boolean;
  editable?: boolean;
  error?: string;
  /** When true, local Mod-11 completion prompts server/PhilHealth verification instead of showing a green verified state prematurely. */
  requireVerification?: boolean;
  /** Remote verification state paired with requireVerification (sequence + PhilHealth DB confirmation). */
  verificationStatus?: 'idle' | 'checking' | 'verified' | 'invalid' | 'server_error';
  /** Custom verified message shown inside the input description once confirmed. */
  verificationMessage?: string;
  /** Optional action button or accessory aligned inline beside the PIN input box. */
  rightAccessory?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  onSubmitEditing?: () => void;
  returnKeyType?: ReturnKeyTypeOptions;
  testID?: string;
  inputTestID?: string;
}

export default function PhilHealthPinInput({
  value,
  onChangeText,
  onValidationChange,
  onValidityChange,
  label = 'PhilHealth PIN',
  placeholder = 'XX-XXXXXXXXX-X',
  helperText,
  required = false,
  disabled = false,
  editable = true,
  error: externalError,
  requireVerification = false,
  verificationStatus = 'idle',
  verificationMessage,
  rightAccessory,
  containerStyle,
  inputStyle,
  onSubmitEditing,
  returnKeyType = 'done',
  testID = 'philhealth-pin-input',
  inputTestID,
}: PhilHealthPinInputProps) {
  const [, setThemeVersion] = useState(0);
  const [touched, setTouched] = useState(false);
  const prevValueRef = useRef(value);

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeVersion((v) => v + 1);
    });
  }, []);

  const isInteractive = !disabled && editable;
  const validation = useMemo(() => validatePhilHealthPinMod11(value), [value]);

  useEffect(() => {
    onValidationChange?.(validation);
    onValidityChange?.(validation.isValid);
  }, [validation, onValidationChange, onValidityChange]);

  const handleChangeText = (rawInput: string) => {
    const prev = prevValueRef.current || '';
    let processed = rawInput;

    // Handle backspace over hyphen: if user deleted trailing hyphen, delete preceding digit too
    if (prev.endsWith('-') && rawInput === prev.slice(0, -1)) {
      const digits = prev.replace(/\D/g, '');
      processed = digits.slice(0, -1);
    }

    const formatted = formatPhilHealthPin(processed);
    prevValueRef.current = formatted;
    onChangeText(formatted);
  };

  const handleBlur = () => {
    setTouched(true);
  };

  // Validation tone calculation delegated to canonical `<Input />`
  const hasTooManyDigits = validation.digitsCount > 12;
  const hasError =
    !!externalError || (validation.isComplete && !validation.isValid) || hasTooManyDigits;
  const isServerErrorWarning = !hasError && verificationStatus === 'server_error';
  const isIncompleteOnBlur = touched && validation.digitsCount > 0 && validation.digitsCount < 12;
  const isValidComplete = validation.isComplete && validation.isValid;
  const isVerifiedSuccess = isValidComplete && verificationStatus === 'verified' && !externalError;
  const isSequenceOnlyValid = isValidComplete && !requireVerification && !externalError;

  const validationTone: InputValidationTone = hasError
    ? 'error'
    : isIncompleteOnBlur || isServerErrorWarning
      ? 'warning'
      : isVerifiedSuccess || isSequenceOnlyValid
        ? 'success'
        : 'default';

  const shieldColor = hasError
    ? theme.colors.emergency
    : isIncompleteOnBlur || isServerErrorWarning
      ? theme.colors.warning
      : isVerifiedSuccess || isSequenceOnlyValid
        ? theme.colors.success
        : theme.colors.textMuted;

  const feedbackElement = hasError ? (
    <View style={styles.feedbackRow}>
      <IconSlot value="alertCircle" size={theme.fontSizes.xs} color={theme.colors.emergency} />
      <ThemedText variant="caption" color={theme.colors.emergency}>
        {externalError ||
          (hasTooManyDigits
            ? validation.errorMessage
            : validation.isComplete && !validation.isValid
              ? validation.errorMessage === 'PhilHealth PIN cannot be all zeros.'
                ? validation.errorMessage
                : 'Invalid PhilHealth PIN — please check the 12 digits on the patient’s card.'
              : validation.errorMessage)}
      </ThemedText>
    </View>
  ) : verificationStatus === 'checking' ? (
    <View style={styles.feedbackRow}>
      <IconSlot value="clock" size={theme.fontSizes.xs} color={theme.colors.info} />
      <ThemedText variant="caption" color={theme.colors.textSecondary}>
        Checking format and PhilHealth records...
      </ThemedText>
    </View>
  ) : isServerErrorWarning ? (
    <View style={styles.feedbackRow}>
      <IconSlot value="alert" size={theme.fontSizes.xs} color={theme.colors.warning} />
      <ThemedText variant="caption" color={theme.colors.warningText}>
        {verificationMessage ||
          'Unable to reach PhilHealth verification server. Retry Verify PIN or defer verification to continue.'}
      </ThemedText>
    </View>
  ) : isIncompleteOnBlur ? (
    <View style={styles.feedbackRow}>
      <IconSlot value="alert" size={theme.fontSizes.xs} color={theme.colors.warning} />
      <ThemedText variant="caption" color={theme.colors.warningText}>
        PhilHealth PIN must be 12 digits ({validation.digitsCount}/12 entered)
      </ThemedText>
    </View>
  ) : isVerifiedSuccess ? (
    <View style={styles.feedbackRow}>
      <IconSlot value="checkCircle" size={theme.fontSizes.xs} color={theme.colors.success} />
      <ThemedText variant="captionBold" color={theme.colors.successText}>
        {verificationMessage || 'Verified with PhilHealth records'}
      </ThemedText>
    </View>
  ) : isValidComplete && requireVerification ? (
    <View style={styles.feedbackRow}>
      <IconSlot value="info" size={theme.fontSizes.xs} color={theme.colors.primary} />
      <ThemedText variant="caption" color={theme.colors.textSecondary}>
        Valid 12-digit format. Click Verify PIN to confirm in PhilHealth records.
      </ThemedText>
    </View>
  ) : isValidComplete ? (
    <View style={styles.feedbackRow}>
      <IconSlot value="checkCircle" size={theme.fontSizes.xs} color={theme.colors.success} />
      <ThemedText variant="captionBold" color={theme.colors.successText}>
        Valid 12-digit PhilHealth PIN format
      </ThemedText>
    </View>
  ) : helperText ? (
    <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.feedback}>
      {helperText}
    </ThemedText>
  ) : (
    <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.feedback}>
      Format: 12 digits (XX-XXXXXXXXX-X)
    </ThemedText>
  );

  return (
    <Input
      containerTestID={testID}
      testID={inputTestID}
      containerStyle={containerStyle}
      inputStyle={[styles.pinInput, inputStyle]}
      label={label}
      required={required}
      value={value}
      onChangeText={handleChangeText}
      placeholder={placeholder}
      keyboardType="numeric"
      maxLength={14}
      disabled={disabled}
      editable={editable}
      onBlur={handleBlur}
      onSubmitEditing={onSubmitEditing}
      returnKeyType={returnKeyType}
      autoCorrect={false}
      autoCapitalize="none"
      validationTone={validationTone}
      leftElement={<IconSlot value="shield" size={theme.sizes.iconSm} color={shieldColor} />}
      rightElement={
        value.length > 0 && isInteractive ? (
          <Pressable
            onPress={() => handleChangeText('')}
            style={styles.clearBtn}
            hitSlop={theme.spacing.sm}
            accessibilityRole="button"
            accessibilityLabel="Clear PhilHealth PIN"
          >
            <IconSlot value="close" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
          </Pressable>
        ) : undefined
      }
      rightAccessory={rightAccessory}
      feedbackElement={feedbackElement}
    />
  );
}

const styles = StyleSheet.create({
  pinInput: {
    letterSpacing: 0.5,
  },
  clearBtn: {
    padding: theme.spacing.xs,
  },
  feedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginLeft: 2,
  },
  feedback: {
    marginLeft: 2,
  },
});
