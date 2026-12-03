import React from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { motionDurations, motionEasings } from '../../constants/motion';

export interface SwitchProps {
  value: boolean;
  onValueChange: (val: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * Canonical cross-platform toggle switch primitive (`@ui`).
 * Replaces ad-hoc <Pressable> switches across Settings and feature modules.
 */
export default function Switch({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
  testID,
}: SwitchProps) {
  return (
    <Pressable
      onPress={() => !disabled && onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      disabled={disabled}
      style={[styles.touchTarget, disabled && styles.disabled]}
    >
      <View
        style={[
          styles.track,
          { backgroundColor: value ? theme.colors.primary : theme.colors.surfaceHighlight },
          disabled && { backgroundColor: theme.colors.borderDark },
        ]}
      >
        <View
          style={[
            styles.thumb,
            { backgroundColor: theme.colors.surface },
            value ? styles.thumbActive : styles.thumbInactive,
          ]}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  touchTarget: {
    minWidth: theme.sizes.touchTarget,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  disabled: {
    opacity: 0.55,
    ...(Platform.OS === 'web' ? ({ cursor: 'not-allowed' } as any) : {}),
  },
  track: {
    width: 44,
    height: 24,
    borderRadius: theme.radii.full,
    padding: 2,
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({
          transition: `background-color ${motionDurations.fast}ms ${motionEasings.standard}`,
        } as any)
      : {}),
  },
  thumb: {
    width: 20,
    height: 20,
    borderRadius: theme.radii.full,
    ...theme.shadows.sm,
    ...(Platform.OS === 'web'
      ? ({
          transition: `transform ${motionDurations.fast}ms ${motionEasings.out}`,
        } as any)
      : {}),
  },
  thumbActive: {
    transform: [{ translateX: 20 }],
  },
  thumbInactive: {
    transform: [{ translateX: 0 }],
  },
});
