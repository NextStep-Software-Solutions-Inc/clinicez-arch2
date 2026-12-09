import React from 'react';
import { View, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ThemedText from '@ui/ThemedText';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useKeyboardVisible } from '../../hooks/useKeyboardVisible';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';

interface ProfileSaveBarProps {
  onSave: () => void;
  saving?: boolean;
  isDirty?: boolean;
  label?: string;
}

export default function ProfileSaveBar({
  onSave,
  saving = false,
  isDirty = true,
  label = 'Save Changes',
}: ProfileSaveBarProps) {
  const insets = useSafeAreaInsets();
  const { colors, radii, spacing } = useAppTheme();
  const layout = useScreenLayout();
  const isDisabled = !isDirty || saving;
  const isKeyboardVisible = useKeyboardVisible();

  return (
    <View
      style={[
        styles.bar,
        {
          borderTopColor: colors.borderLight,
          backgroundColor: colors.background,
          paddingBottom: isKeyboardVisible ? spacing.sm : (insets.bottom || spacing.lg),
          paddingHorizontal: layout.horizontalPadding,
          paddingTop: spacing.md,
        },
      ]}
    >
      <Pressable
        onPress={onSave}
        disabled={isDisabled}
        style={({ pressed, hovered }: any) => [
          styles.button,
          {
            backgroundColor: hovered ? colors.primaryHover : colors.primary,
            borderRadius: radii.lg,
            maxWidth: SCREEN_MAX_WIDTH.form,
            width: '100%',
            alignSelf: 'center',
          },
          isDisabled && styles.disabled,
          pressed && !isDisabled && { opacity: 0.8 },
        ]}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: isDisabled }}
      >
        {saving ? (
          <ActivityIndicator color={colors.onPrimary} size="small" />
        ) : (
          <ThemedText variant="body" style={[editorialType.actionLabel, { color: colors.onPrimary }]}>
            {label}
          </ThemedText>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  button: {
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
  },
  disabled: {
    opacity: 0.4,
  },
});
