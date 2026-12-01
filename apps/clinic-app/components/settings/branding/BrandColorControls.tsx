import React from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Input from '../../ui/Input';
import Icon from '../../ui/Icon';
import { theme } from '../../../constants/theme';
import { webTransition } from '../../../constants/motion';
import {
  BRAND_COLOR_PRESETS,
  DEFAULT_CLINIC_BRAND_COLOR,
  HEX_COLOR,
  isUsableAccent,
  readableForeground,
} from '../../../constants/color';

export function validateBrandHexInput(
  raw: string,
  strictBlur = false
): { cleaned: string; error: string | null; validHex: string | null } {
  let clean = raw.trim();
  if (!clean.startsWith('#') && clean.length > 0) clean = '#' + clean;
  clean = clean.toUpperCase();

  if (strictBlur) {
    if (!clean || clean === '#') {
      return {
        cleaned: clean,
        error: `Enter a 6-digit color code (e.g. ${DEFAULT_CLINIC_BRAND_COLOR}).`,
        validHex: null,
      };
    }
    if (!HEX_COLOR.test(clean)) {
      return {
        cleaned: clean,
        error: `Enter a complete 6-digit color code (e.g. ${DEFAULT_CLINIC_BRAND_COLOR}).`,
        validHex: null,
      };
    }
    if (!isUsableAccent(clean)) {
      return {
        cleaned: clean,
        error: 'This color is too light for button text. Choose a deeper shade.',
        validHex: null,
      };
    }
    return { cleaned: clean, error: null, validHex: clean };
  }

  if (clean.length === 7) {
    if (!HEX_COLOR.test(clean)) {
      return { cleaned: clean, error: 'Enter a 6-digit color code using 0–9 and A–F.', validHex: null };
    }
    if (!isUsableAccent(clean)) {
      return {
        cleaned: clean,
        error: 'This color is too light for button text. Choose a deeper shade.',
        validHex: null,
      };
    }
    return { cleaned: clean, error: null, validHex: clean };
  }
  if (clean.length > 7) {
    return { cleaned: clean, error: 'Color code must be 6 characters.', validHex: null };
  }
  return { cleaned: clean, error: null, validHex: null };
}

export interface BrandColorControlsProps {
  selectedColor: string;
  customHexInput: string;
  validationError: string | null;
  isDirty: boolean;
  saving: boolean;
  onSelectPreset: (hex: string) => void;
  onCustomHexChange: (text: string) => void;
  onCustomHexBlur: () => void;
  onSave: () => void;
}

export default function BrandColorControls({
  selectedColor,
  customHexInput,
  validationError,
  isDirty,
  saving,
  onSelectPreset,
  onCustomHexChange,
  onCustomHexBlur,
  onSave,
}: BrandColorControlsProps) {
  const canSave = !saving && !validationError && HEX_COLOR.test(customHexInput.trim().toUpperCase());

  return (
    <View style={styles.controlsColumn}>
      {/* Preset Swatches Grid */}
      <View style={styles.sectionBlock}>
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.sectionLabel}>
          Color Presets
        </ThemedText>
        <View style={styles.presetsGrid}>
          {BRAND_COLOR_PRESETS.map((preset) => {
            const isSelected = selectedColor.toUpperCase() === preset.color.toUpperCase();
            const swatchFg = readableForeground(preset.color);

            return (
              <Pressable
                key={preset.color}
                onPress={() => onSelectPreset(preset.color)}
                accessibilityRole="button"
                accessibilityLabel={`Select color ${preset.label}`}
                accessibilityState={{ selected: isSelected }}
                style={(state: any) => [
                  styles.presetCard,
                  isSelected && styles.presetCardSelected,
                  state.hovered && !isSelected && styles.presetCardHover,
                ]}
              >
                <View style={[styles.swatchCircle, { backgroundColor: preset.color }]}>
                  {isSelected ? (
                    <Icon name="check" size={theme.sizes.iconSm} color={swatchFg} />
                  ) : null}
                </View>
                <View style={styles.presetTextCol}>
                  <ThemedText variant="captionBold" color={theme.colors.text} numberOfLines={1}>
                    {preset.label}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
                    {preset.color}
                  </ThemedText>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Custom Color Code Input */}
      <View style={styles.sectionBlock}>
        <View style={styles.customHexRow}>
          <Input
            containerStyle={styles.hexInputContainer}
            label="Custom Color Code"
            value={customHexInput}
            onChangeText={onCustomHexChange}
            onBlur={onCustomHexBlur}
            placeholder={DEFAULT_CLINIC_BRAND_COLOR}
            helperText={`6-digit color code (e.g. ${DEFAULT_CLINIC_BRAND_COLOR})`}
            error={validationError ?? undefined}
            maxLength={7}
            autoCapitalize="characters"
            autoCorrect={false}
            leftIcon="palette"
            rightElement={<View style={[styles.hexIndicator, { backgroundColor: selectedColor }]} />}
          />

          {isDirty || saving ? (
            <View style={styles.saveButtonWrap}>
              <Button
                title="Save Brand Color"
                variant="primary"
                icon="save"
                size="md"
                onPress={onSave}
                loading={saving}
                disabled={!canSave}
              />
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  controlsColumn: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.lg,
  },
  sectionBlock: {
    gap: theme.spacing.xs,
  },
  sectionLabel: {
    marginBottom: theme.spacing.xs,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  presetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.sm,
    flexBasis: '47%',
    minWidth: 150,
    flexGrow: 1,
    ...(webTransition(['background-color', 'border-color', 'box-shadow']) as any),
  },
  presetCardHover: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderDark,
  },
  presetCardSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  swatchCircle: {
    width: 28,
    height: 28,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  presetTextCol: {
    flex: 1,
    minWidth: 0,
  },
  customHexRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  hexInputContainer: {
    flex: 1,
    minWidth: 210,
  },
  hexIndicator: {
    width: 20,
    height: 20,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  saveButtonWrap: {
    paddingBottom: theme.spacing.lg,
  },
});
