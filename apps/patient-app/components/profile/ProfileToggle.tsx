import React from 'react';
import { View, Switch, Pressable, StyleSheet } from 'react-native';
import ThemedText from '@ui/ThemedText';
import { useAppTheme } from '../../contexts/ThemeContext';

interface ProfileToggleProps {
  label: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  description?: string;
  error?: string | null;
}

export default function ProfileToggle({
  label,
  value,
  onValueChange,
  description,
  error,
}: ProfileToggleProps) {
  const { colors, radii, spacing } = useAppTheme();

  return (
    <View style={styles.container}>
      <Pressable
        onPress={() => onValueChange(!value)}
        style={({ pressed, hovered }: any) => [
          styles.row,
          {
            borderColor: error ? colors.emergency : colors.border,
            borderWidth: error ? 2 : StyleSheet.hairlineWidth,
            backgroundColor: colors.surface,
            borderRadius: radii.md,
          },
          hovered && { backgroundColor: colors.surfaceSubtle },
          pressed && { opacity: 0.8 },
        ]}
        accessibilityRole="switch"
        accessibilityState={{ checked: value }}
      >
        <View style={styles.labelContainer}>
          <ThemedText variant="body" style={{ color: colors.text }}>
            {label}
          </ThemedText>
          {description && (
            <ThemedText variant="small" color="textSecondary" style={styles.description}>
              {description}
            </ThemedText>
          )}
        </View>
        <Switch
          value={value}
          onValueChange={onValueChange}
          trackColor={{ true: colors.primary, false: colors.border }}
        />
      </Pressable>
      {error ? (
        <ThemedText
          variant="small"
          color="emergencyText"
          style={{ marginTop: spacing.xs }}
          accessibilityRole="alert"
        >
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 14,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 52,
  },
  labelContainer: {
    flex: 1,
    marginRight: 12,
  },
  description: {
    marginTop: 2,
    opacity: 0.75,
  },
});
