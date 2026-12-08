import React from 'react';
import { ScrollView, View } from 'react-native';
import {
  useAppearance,
  TEXT_SCALE_MULTIPLIERS,
  type TextScalePreference,
  type ThemePreference,
} from '../../../contexts/AppearanceContext';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
import { SettingsRow, SettingsSection } from '@ui/SettingsItem';
import ThemedText from '@ui/ThemedText';

const THEME_OPTIONS: Array<{ label: string; value: ThemePreference; subtitle: string }> = [
  { label: 'System Default', value: 'system', subtitle: 'Follows your device settings' },
  { label: 'Light', value: 'light', subtitle: 'Always use light appearance' },
  { label: 'Dark', value: 'dark', subtitle: 'Always use dark appearance' },
];

const TEXT_SCALE_OPTIONS: Array<{ label: string; value: TextScalePreference; subtitle: string }> = [
  { label: 'Small', value: 'small', subtitle: '90% — Compact layout' },
  { label: 'Default', value: 'default', subtitle: '100% — Standard Clinic EZ scale' },
  { label: 'Large', value: 'large', subtitle: '112% — Easier reading' },
  { label: 'Extra Large', value: 'xlarge', subtitle: '125% — Maximum legibility' },
];

export default function AppearanceSettingsScreen() {
  const { themePreference, setThemePreference, textScale, setTextScale } = useAppearance();
  const { colors, radii, sizes, spacing } = useAppTheme();
  const layout = useScreenLayout();

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        paddingHorizontal: layout.horizontalPadding,
        paddingTop: layout.pageTopPadding,
        paddingBottom: layout.pageBottomPadding,
        maxWidth: layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.form),
        alignSelf: 'center',
        width: '100%',
      }}
    >
      <SettingsSection
        title="Theme"
        footer="Choose how the app looks. 'System Default' automatically switches between light and dark based on your device settings."
      >
        {THEME_OPTIONS.map((option) => (
          <SettingsRow
            key={option.value}
            title={option.label}
            subtitle={option.subtitle}
            right={
              themePreference === option.value
                ? { type: 'value', label: 'Active' }
                : { type: 'none' }
            }
            onPress={() => setThemePreference(option.value)}
          />
        ))}
      </SettingsSection>

      <SettingsSection
        title="Text Size"
        footer={`Scales headings, body copy, and labels proportionally across the app (${Math.round(TEXT_SCALE_MULTIPLIERS[textScale] * 100)}%).`}
      >
        <View
          style={{
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            gap: spacing.xs,
            borderBottomWidth: sizes.borderWidth,
            borderBottomColor: colors.borderLight,
            backgroundColor: colors.surfaceSubtle,
            borderTopLeftRadius: radii.lg,
            borderTopRightRadius: radii.lg,
          }}
        >
          <ThemedText variant="h3">Preview: Blood Pressure & Vitals</ThemedText>
          <ThemedText variant="small" color="textSecondary">
            Text across cards, appointments, records, and menus adjusts proportionally to keep hierarchy balanced.
          </ThemedText>
        </View>
        {TEXT_SCALE_OPTIONS.map((option) => (
          <SettingsRow
            key={option.value}
            title={option.label}
            subtitle={option.subtitle}
            right={
              textScale === option.value
                ? { type: 'value', label: 'Active' }
                : { type: 'none' }
            }
            onPress={() => void setTextScale(option.value)}
          />
        ))}
      </SettingsSection>
    </ScrollView>
  );
}
