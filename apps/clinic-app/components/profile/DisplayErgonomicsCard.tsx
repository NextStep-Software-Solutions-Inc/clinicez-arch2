import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import AnimatedNumber from '../ui/AnimatedNumber';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Input from '../ui/Input';
import Icon, { type IconName } from '../ui/Icon';
import { Card, CardContent, CardHeader } from '../ui/Card';
import {
  BRAND_COLOR_PRESETS,
  HEX_COLOR,
  deriveBrandPalette,
  isUsableAccent,
  readableForeground,
  relativeLuminance,
} from '../../constants/color';
import { theme } from '../../constants/theme';
import {
  TEXT_SCALE_OPTIONS,
  useTextScale,
  type TextScalePreset,
} from '../../context/TextScaleContext';
import {
  THEME_MODE_OPTIONS,
  useThemeMode,
  type ThemeMode,
} from '../../context/ThemeModeContext';
import { UI_DENSITY_OPTIONS, type UiDensity } from '../../context/UiDensityContext';
import type { PersonalChartLayoutMode, PreferencesSyncState } from './types';

export interface DisplayErgonomicsCardProps {
  density: UiDensity;
  scale: number;
  textPreset: TextScalePreset;
  personalChartLayout: PersonalChartLayoutMode;
  themeMode?: ThemeMode;
  isDark?: boolean;
  userBrandColorHex?: string | null;
  clinicPrimaryColorHex?: string | null;
  syncStatusBadge?: React.ReactNode;
  syncState?: PreferencesSyncState;
  onRetrySync?: () => void;
  onSelectThemeMode?: (mode: ThemeMode) => void;
  onSelectUserBrandColor?: (colorHex: string | null, label?: string) => void;
  onSelectDensity: (density: UiDensity, label: string) => void;
  onSelectTextPreset: (preset: TextScalePreset, label: string) => void;
  onStepScaleDown: () => void;
  onStepScaleUp: () => void;
  onSelectChartLayout: (layout: PersonalChartLayoutMode) => void;
}

export type PersonalAccentValidationResult =
  | { valid: true; hex: string }
  | { valid: false; error: string };

export function validatePersonalAccentHex(raw: string): PersonalAccentValidationResult {
  const trimmed = (raw || '').trim().toUpperCase();
  if (!trimmed) {
    return { valid: false, error: 'Enter a 6-character color code.' };
  }
  const normalized = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (!HEX_COLOR.test(normalized)) {
    return { valid: false, error: 'Enter a valid 6-character color code (for example RRGGBB).' };
  }
  if (!isUsableAccent(normalized) || relativeLuminance(normalized) > 0.72) {
    return {
      valid: false,
      error:
        'This color does not have enough contrast for readable buttons and highlights. Choose a richer shade.',
    };
  }
  return { valid: true, hex: normalized };
}

const CHART_LAYOUT_TILES: readonly {
  id: PersonalChartLayoutMode;
  name: string;
  desc: string;
  icon: IconName;
}[] = [
  {
    id: 'default',
    name: 'Use Clinic Default',
    desc: "Follow your clinic's standard chart view",
    icon: 'clinic',
  },
  {
    id: 'split',
    name: 'Side-by-Side',
    desc: 'Keep the patient list open next to the chart on wide screens',
    icon: 'layoutSplit',
  },
  {
    id: 'modal',
    name: 'Pop-up Window',
    desc: 'Open the patient chart in a centered window',
    icon: 'layoutModal',
  },
  {
    id: 'drawer',
    name: 'Side Panel',
    desc: 'Slide the patient chart in from the right side',
    icon: 'layoutDrawer',
  },
];

export const DENSITY_ICON_MAP: Record<
  UiDensity,
  { icon: IconName; pct: string; shortLabel: string; plainDesc: string }
> = {
  standard: {
    icon: 'maximize',
    pct: '100%',
    shortLabel: 'Standard (100%)',
    plainDesc: 'Comfortable spacing for everyday clinic use',
  },
  compact: {
    icon: 'grid',
    pct: '85%',
    shortLabel: 'Compact (85%)',
    plainDesc: 'Slightly tighter spacing to fit more rows on screen',
  },
  ultraCompact: {
    icon: 'minimize',
    pct: '70%',
    shortLabel: 'Ultra Compact (70%)',
    plainDesc: 'Tightest spacing for busy patient lists on wide monitors',
  },
};

function getGridItemStyle(columns: 1 | 2 | 3 | 4): ViewStyle {
  if (columns === 1) {
    return {
      width: '100%',
      flexGrow: 0,
      flexShrink: 0,
      minWidth: 0,
    };
  }
  if (Platform.OS === 'web') {
    const gapTotal = theme.spacing.sm * (columns - 1);
    return {
      width: `calc((100% - ${gapTotal}px) / ${columns})` as any,
      flexGrow: 0,
      flexShrink: 0,
      minWidth: 0,
    };
  }
  const basis = columns === 4 ? '23%' : columns === 3 ? '31%' : '47%';
  return {
    flexBasis: basis,
    flexGrow: 1,
    minWidth: 0,
  };
}

export function SyncStatusBadge({
  syncState,
  onRetrySync,
}: {
  syncState: PreferencesSyncState;
  onRetrySync?: () => void;
}) {
  if (syncState === 'syncing') {
    return <Badge label="Saving..." variant="info" size="sm" icon="refresh" />;
  }
  if (syncState === 'error') {
    return (
      <View style={styles.syncRetryInline}>
        <Badge label="Save Failed" variant="emergency" size="sm" icon="alertCircle" />
        {onRetrySync ? (
          <Button
            title="Retry"
            variant="outline"
            size="xs"
            icon="refresh"
            testID="preferences-sync-retry-button"
            onPress={onRetrySync}
          />
        ) : null}
      </View>
    );
  }
  if (syncState === 'offline') {
    return <Badge label="Saved on This Device" variant="warning" size="sm" icon="cloud" />;
  }
  return <Badge label="Saved" variant="success" size="sm" icon="check" />;
}

export default function DisplayErgonomicsCard({
  density,
  scale,
  textPreset,
  personalChartLayout,
  themeMode: propThemeMode,
  isDark: propIsDark,
  userBrandColorHex: propUserBrandColorHex,
  clinicPrimaryColorHex,
  syncStatusBadge,
  syncState,
  onRetrySync,
  onSelectThemeMode,
  onSelectUserBrandColor,
  onSelectDensity,
  onSelectTextPreset,
  onStepScaleDown,
  onStepScaleUp,
  onSelectChartLayout,
}: DisplayErgonomicsCardProps) {
  const { width } = useWindowDimensions();
  const isPhone = width < 640;
  const isStacked = width < 1024;
  const isWideDesktop = width >= 1100;

  const themeCtx = useThemeMode();
  const { scale: ctxTextScale } = useTextScale();
  const effectiveThemeMode = propThemeMode ?? themeCtx.themeMode;
  const effectiveIsDark =
    propIsDark !== undefined
      ? propIsDark
      : effectiveThemeMode === 'dark'
        ? true
        : effectiveThemeMode === 'light'
          ? false
          : themeCtx.isDark;

  const rawUserHex =
    propUserBrandColorHex !== undefined ? propUserBrandColorHex : themeCtx.userBrandColorHex;
  const effectiveUserBrandHex =
    typeof rawUserHex === 'string' && HEX_COLOR.test(rawUserHex.trim())
      ? rawUserHex.trim().toUpperCase()
      : null;

  const resolvedClinicHex =
    typeof clinicPrimaryColorHex === 'string' && HEX_COLOR.test(clinicPrimaryColorHex.trim())
      ? clinicPrimaryColorHex.trim().toUpperCase()
      : BRAND_COLOR_PRESETS[0].color;

  const activeAccentHex = effectiveUserBrandHex || resolvedClinicHex;

  const [customHexInput, setCustomHexInput] = useState<string>(() => effectiveUserBrandHex ?? '');
  const [customColorError, setCustomColorError] = useState<string | null>(null);

  useEffect(() => {
    setCustomHexInput(effectiveUserBrandHex ?? '');
    setCustomColorError(null);
  }, [effectiveUserBrandHex]);

  const handleSelectThemeMode = (nextMode: ThemeMode) => {
    if (onSelectThemeMode) {
      onSelectThemeMode(nextMode);
    } else {
      themeCtx.setThemeMode(nextMode);
    }
  };

  const handleSelectUserColor = (nextHex: string | null, label?: string) => {
    setCustomColorError(null);
    setCustomHexInput(nextHex ?? '');
    if (onSelectUserBrandColor) {
      onSelectUserBrandColor(nextHex, label);
    } else {
      themeCtx.setUserBrandColorHex(nextHex);
    }
  };

  const handleApplyCustomColor = () => {
    const check = validatePersonalAccentHex(customHexInput);
    if (!check.valid) {
      setCustomColorError(check.error);
      return;
    }
    handleSelectUserColor(check.hex, `Custom (${check.hex})`);
  };

  const trimmedCustomCandidate = customHexInput.trim().toUpperCase();
  const normalizedCustomCandidate = trimmedCustomCandidate
    ? trimmedCustomCandidate.startsWith('#')
      ? trimmedCustomCandidate
      : `#${trimmedCustomCandidate}`
    : '';
  const liveCustomSwatchHex = HEX_COLOR.test(normalizedCustomCandidate)
    ? normalizedCustomCandidate
    : activeAccentHex;

  const activeThemeMeta =
    THEME_MODE_OPTIONS.find((opt) => opt.mode === effectiveThemeMode) ?? THEME_MODE_OPTIONS[0];

  const orderedDensityOptions = useMemo(
    () => [...UI_DENSITY_OPTIONS].sort((a, b) => b.multiplier - a.multiplier),
    [],
  );

  const activeDensityOption =
    UI_DENSITY_OPTIONS.find((opt) => opt.density === density) ?? UI_DENSITY_OPTIONS[2];
  const densityMultiplier = activeDensityOption.multiplier;

  const previewBrand = useMemo(
    () => deriveBrandPalette(activeAccentHex, effectiveIsDark ? 'dark' : 'light'),
    [activeAccentHex, effectiveIsDark],
  );

  const previewScaleRatio = ctxTextScale > 0 ? scale / ctxTextScale : scale;
  const previewPadding = Math.max(
    theme.spacing.sm,
    Math.round(theme.spacing.md * densityMultiplier),
  );
  const previewGap = Math.max(
    theme.spacing.xs,
    Math.round(theme.spacing.sm * densityMultiplier),
  );
  const previewTitleFontSize = Math.round(theme.fontSizes.md * previewScaleRatio);
  const previewTitleLineHeight = Math.round(
    theme.typography.bodyBold.lineHeight * previewScaleRatio,
  );
  const previewBodyFontSize = Math.round(theme.fontSizes.sm * previewScaleRatio);
  const previewBodyLineHeight = Math.round(theme.typography.small.lineHeight * previewScaleRatio);
  const needsManualPreviewTextScale = Math.abs(previewScaleRatio - 1) > 0.005;

  const chartLayoutBadgeLabel =
    personalChartLayout === 'default'
      ? 'Use Clinic Default'
      : personalChartLayout === 'split'
        ? 'Side-by-Side'
        : personalChartLayout === 'modal'
          ? 'Pop-up Window'
          : 'Side Panel';

  const scalePercent = Math.round(scale * 100);

  const threeUpTileStyle = getGridItemStyle(isPhone ? 1 : 3);
  const accentTileStyle = getGridItemStyle(isPhone ? 2 : 3);
  const chartLayoutTileStyle = getGridItemStyle(isPhone ? 1 : isWideDesktop ? 4 : 2);

  const badgeAlreadyIncludesRetry = Boolean(
    React.isValidElement(syncStatusBadge) &&
      syncStatusBadge.type === SyncStatusBadge &&
      (syncStatusBadge.props as { onRetrySync?: () => void })?.onRetrySync,
  );

  const resolvedRightAction = syncStatusBadge ? (
    syncState === 'error' && onRetrySync && !badgeAlreadyIncludesRetry ? (
      <View style={styles.syncRetryInline}>
        {syncStatusBadge}
        <Button
          title="Retry"
          variant="outline"
          size="xs"
          icon="refresh"
          testID="preferences-sync-retry-button"
          onPress={onRetrySync}
        />
      </View>
    ) : (
      syncStatusBadge
    )
  ) : syncState ? (
    <SyncStatusBadge syncState={syncState} onRetrySync={onRetrySync} />
  ) : null;

  return (
    <View style={styles.cardsStack} testID="display-ergonomics-cards">
      {/* Card 1: Appearance & Theme (Account-Synced) */}
      <Card testID="profile-appearance-theme-card">
        <CardHeader
          icon={effectiveIsDark ? 'moon' : 'sun'}
          title="Appearance & Theme"
          subtitle="Choose light or dark mode and personalize your highlight color"
          rightAction={
            <View style={styles.cardHeaderActions}>
              <Badge label="Synced to Account" variant="outline" size="xs" icon="cloud" />
              {resolvedRightAction}
            </View>
          }
        />
        <CardContent style={styles.cardSection}>
          {/* 1A. Color Theme & Dark Mode */}
          <View style={styles.subsection}>
            <View style={styles.sectionHeaderRow}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                COLOR THEME & DARK MODE
              </ThemedText>
              <View style={styles.sectionBadgeGroup}>
                <Badge
                  label={activeThemeMeta.badgeLabel}
                  variant="primary"
                  size="xs"
                  icon={activeThemeMeta.icon}
                />
                {effectiveThemeMode === 'system' ? (
                  <Badge
                    label={effectiveIsDark ? 'Dark Mode' : 'Light Mode'}
                    variant="neutral"
                    size="xs"
                  />
                ) : null}
              </View>
            </View>

            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Choose Light, Dark, or follow your device setting — stays synced with the quick toggle in the top bar.
            </ThemedText>

            <View
              style={styles.tileGrid}
              accessibilityRole="radiogroup"
              accessibilityLabel="Color theme mode"
            >
              {THEME_MODE_OPTIONS.map((opt) => {
                const isSelected = effectiveThemeMode === opt.mode;
                return (
                  <Pressable
                    key={opt.mode}
                    onPress={() => handleSelectThemeMode(opt.mode)}
                    style={({ hovered }: any) => [
                      styles.compactTile,
                      threeUpTileStyle,
                      hovered && !isSelected && styles.compactTileHover,
                      isSelected && styles.compactTileActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected, selected: isSelected }}
                    accessibilityLabel={opt.label}
                    testID={`theme-mode-tile-${opt.mode}`}
                  >
                    <View style={styles.tileTopRow}>
                      <View style={styles.inlineHeader}>
                        <Icon
                          name={opt.icon}
                          size={theme.sizes.iconSm}
                          color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                        />
                        <ThemedText
                          variant="smallBold"
                          color={isSelected ? theme.colors.primary : theme.colors.text}
                        >
                          {opt.label}
                        </ThemedText>
                      </View>
                      {isSelected ? (
                        <Icon
                          name="checkCircle"
                          size={theme.sizes.iconSm}
                          color={theme.colors.primary}
                        />
                      ) : null}
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} numberOfLines={2}>
                      {opt.description}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.divider} />

          {/* 1B. Personal Accent Color */}
          <View style={styles.subsection}>
            <View style={styles.sectionHeaderRow}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                PERSONAL ACCENT COLOR
              </ThemedText>
              <Badge
                label={effectiveUserBrandHex ? 'Personal Color Active' : 'Using Clinic Color'}
                variant={effectiveUserBrandHex ? 'primary' : 'neutral'}
                size="xs"
                icon="palette"
              />
            </View>

            <View style={[styles.splitBannerRow, isPhone && styles.splitBannerRowStacked]}>
              <View style={styles.splitBannerInfo}>
                <View style={styles.inlineHeader}>
                  <View style={[styles.activeColorDot, { backgroundColor: activeAccentHex }]} />
                  <ThemedText variant="bodyBold" color={theme.colors.text}>
                    Personal Accent Color
                  </ThemedText>
                </View>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Choose your own button and highlight color for your account, or follow your clinic&apos;s default color.
                </ThemedText>
              </View>
              {effectiveUserBrandHex !== null ? (
                <Button
                  title="Use Clinic Default"
                  variant="outline"
                  size="sm"
                  icon="undo"
                  testID="reset-user-accent-color"
                  accessibilityLabel="Use Clinic Default"
                  onPress={() => handleSelectUserColor(null, 'Clinic Default')}
                />
              ) : null}
            </View>

            <View
              style={styles.accentPresetGrid}
              accessibilityRole="radiogroup"
              accessibilityLabel="Personal accent color presets"
            >
              {BRAND_COLOR_PRESETS.map((preset) => {
                const isSelected =
                  effectiveUserBrandHex !== null &&
                  effectiveUserBrandHex.toUpperCase() === preset.color.toUpperCase();
                const isClinicMatch =
                  effectiveUserBrandHex === null &&
                  resolvedClinicHex.toUpperCase() === preset.color.toUpperCase();

                return (
                  <Pressable
                    key={preset.color}
                    onPress={() => handleSelectUserColor(preset.color, preset.label)}
                    style={({ hovered }: any) => [
                      styles.accentPresetTile,
                      accentTileStyle,
                      hovered && !isSelected && styles.compactTileHover,
                      isSelected && styles.accentPresetTileActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected, selected: isSelected }}
                    accessibilityLabel={preset.label}
                    testID={`user-accent-preset-${preset.color}`}
                  >
                    <View style={[styles.accentSwatchCircle, { backgroundColor: preset.color }]}>
                      {isSelected ? (
                        <Icon
                          name="check"
                          size={theme.sizes.iconSm}
                          color={readableForeground(preset.color)}
                        />
                      ) : null}
                    </View>
                    <View style={styles.accentPresetTextCol}>
                      <ThemedText
                        variant="smallBold"
                        color={isSelected ? theme.colors.primary : theme.colors.text}
                        numberOfLines={1}
                      >
                        {preset.label}
                      </ThemedText>
                      <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
                        {isClinicMatch ? `${preset.color} (Clinic)` : preset.color}
                      </ThemedText>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.customColorBlock}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Custom Color Code
              </ThemedText>

              <View style={styles.customColorRow}>
                <View
                  testID="user-accent-live-swatch"
                  style={[
                    styles.customColorPreviewSwatch,
                    { backgroundColor: liveCustomSwatchHex },
                  ]}
                />
                <View
                  style={[
                    styles.customColorInputWrap,
                    isPhone && styles.customColorInputWrapPhone,
                  ]}
                >
                  <Input
                    value={customHexInput}
                    onChangeText={(val) => {
                      setCustomHexInput(val);
                      if (customColorError) {
                        setCustomColorError(null);
                      }
                    }}
                    placeholder="RRGGBB"
                    accessibilityLabel="Custom Color Code"
                    testID="user-accent-custom-input"
                  />
                </View>
                <Button
                  title="Apply Custom Color"
                  variant="secondary"
                  size="md"
                  icon="palette"
                  testID="apply-user-accent-custom"
                  onPress={handleApplyCustomColor}
                />
              </View>

              {customColorError ? (
                <View style={styles.customColorFeedbackRow}>
                  <Icon
                    name="alertCircle"
                    size={theme.sizes.iconSm}
                    color={theme.colors.emergency}
                  />
                  <ThemedText
                    variant="caption"
                    color={theme.colors.emergency}
                    style={styles.feedbackText}
                  >
                    {customColorError}
                  </ThemedText>
                </View>
              ) : (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Enter any 6-character color code with readable contrast.
                </ThemedText>
              )}
            </View>
          </View>
        </CardContent>
      </Card>

      {/* Card 2: Layout & Readability (This Device Only) */}
      <Card testID="profile-layout-readability-card">
        <CardHeader
          icon="monitor"
          title="Layout & Readability"
          subtitle="Adjust screen spacing and text size for this device"
          rightAction={<Badge label="This Device Only" variant="neutral" size="xs" icon="monitor" />}
        />
        <CardContent style={styles.cardSection}>
          {/* 2A. Screen Spacing */}
          <View style={styles.subsection}>
            <View style={styles.sectionHeaderRow}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                SCREEN SPACING (100% / 85% / 70%)
              </ThemedText>
              <Badge label={DENSITY_ICON_MAP[density].shortLabel} variant="primary" size="xs" />
            </View>

            <View
              style={styles.tileGrid}
              accessibilityRole="radiogroup"
              accessibilityLabel="Screen spacing"
            >
              {orderedDensityOptions.map((opt) => {
                const isSelected = density === opt.density;
                const meta = DENSITY_ICON_MAP[opt.density];
                return (
                  <Pressable
                    key={opt.density}
                    onPress={() => onSelectDensity(opt.density, meta.shortLabel)}
                    style={({ hovered }: any) => [
                      styles.compactTile,
                      threeUpTileStyle,
                      hovered && !isSelected && styles.compactTileHover,
                      isSelected && styles.compactTileActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected, selected: isSelected }}
                    accessibilityLabel={meta.shortLabel}
                    testID={`density-tile-${opt.density}`}
                  >
                    <View style={styles.tileTopRow}>
                      <View style={styles.inlineHeader}>
                        <Icon
                          name={meta.icon}
                          size={theme.sizes.iconSm}
                          color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                        />
                        <ThemedText
                          variant="smallBold"
                          color={isSelected ? theme.colors.primary : theme.colors.text}
                        >
                          {meta.shortLabel}
                        </ThemedText>
                      </View>
                      {isSelected ? (
                        <Icon
                          name="checkCircle"
                          size={theme.sizes.iconSm}
                          color={theme.colors.primary}
                        />
                      ) : null}
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} numberOfLines={2}>
                      {meta.plainDesc}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.divider} />

          {/* 2B. Text Size */}
          <View style={styles.subsection}>
            <View style={styles.sectionHeaderRow}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                TEXT SIZE (60% - 130%)
              </ThemedText>
              <Badge label={`${scalePercent}% Text Size`} variant="neutral" size="xs" />
            </View>

            <View style={[styles.stepperContainer, isStacked && styles.stepperContainerStacked]}>
              <View style={styles.stepperInfo}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Adjust Text Size
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Make words smaller or larger in 5% steps from 60% to 130%.
                </ThemedText>
              </View>

              <View style={styles.stepperControls}>
                <Button
                  title="5%"
                  variant="outline"
                  size="sm"
                  icon="minus"
                  accessibilityLabel="Decrease text size by 5%"
                  testID="text-scale-step-down"
                  onPress={onStepScaleDown}
                  disabled={scale <= 0.601}
                />
                <View style={styles.stepperValueBadge}>
                  <AnimatedNumber
                    value={`${scalePercent}%`}
                    variant="smallBold"
                    color={theme.colors.primary}
                    testID="text-scale-value"
                  />
                </View>
                <Button
                  title="5%"
                  variant="outline"
                  size="sm"
                  icon="plus"
                  accessibilityLabel="Increase text size by 5%"
                  testID="text-scale-step-up"
                  onPress={onStepScaleUp}
                  disabled={scale >= 1.299}
                />
                <Button
                  title="Reset (100%)"
                  variant="ghost"
                  size="sm"
                  testID="text-scale-reset"
                  onPress={() => onSelectTextPreset('standard', 'Standard (100%)')}
                  disabled={Math.abs(scale - 1.0) < 0.005}
                />
              </View>
            </View>

            <View
              style={styles.scalePresetsRow}
              accessibilityRole="radiogroup"
              accessibilityLabel="Text size presets"
            >
              {TEXT_SCALE_OPTIONS.map((opt) => {
                const isSelected = textPreset === opt.preset;
                const chipLabel = opt.label.replace(/\s*\(/, ' · ').replace(/\)$/, '');
                return (
                  <Chip
                    key={opt.preset}
                    label={chipLabel}
                    selected={isSelected}
                    tone="primary"
                    size="sm"
                    icon={isSelected ? 'check' : undefined}
                    accessibilityRole="radio"
                    accessibilityLabel={`Text size: ${opt.label}`}
                    testID={`text-scale-preset-${opt.preset}`}
                    onPress={() => onSelectTextPreset(opt.preset, opt.label)}
                  />
                );
              })}
            </View>
          </View>

          {/* 2C. Live Sample Preview */}
          <View style={styles.previewBox} testID="display-live-preview">
            <View style={[styles.previewHeaderRow, isStacked && styles.previewHeaderRowStacked]}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                SAMPLE PREVIEW
              </ThemedText>
              <View style={styles.stepperControls}>
                <Badge
                  label={activeThemeMeta.badgeLabel}
                  variant="primary"
                  size="xs"
                  icon={activeThemeMeta.icon}
                />
                {effectiveUserBrandHex ? (
                  <Badge label="Personal Color" variant="primary" size="xs" icon="palette" />
                ) : null}
                <Badge
                  label={`${DENSITY_ICON_MAP[density].pct} Spacing`}
                  variant="primary"
                  size="xs"
                />
                <Badge label={`${scalePercent}% Text`} variant="neutral" size="xs" />
                <Badge label={chartLayoutBadgeLabel} variant="outline" size="xs" />
              </View>
            </View>

            <View
              style={[
                styles.previewCard,
                {
                  padding: previewPadding,
                  gap: previewGap,
                  borderColor: previewBrand.primaryBorder,
                },
              ]}
            >
              <View style={[styles.previewTopRow, { gap: previewGap }]}>
                <View
                  style={[
                    styles.previewAccentPill,
                    {
                      backgroundColor: previewBrand.primaryLight,
                      borderColor: previewBrand.primaryBorder,
                    },
                  ]}
                >
                  <ThemedText variant="badge" color={previewBrand.primaryDark}>
                    Sample Row
                  </ThemedText>
                </View>
                <ThemedText
                  variant="bodyBold"
                  color={theme.colors.text}
                  numberOfLines={1}
                  style={[
                    styles.previewHeadingText,
                    needsManualPreviewTextScale && {
                      fontSize: previewTitleFontSize,
                      lineHeight: previewTitleLineHeight,
                    },
                  ]}
                >
                  Heading and Patient List Item
                </ThemedText>
                <View
                  style={[
                    styles.previewActionChip,
                    { backgroundColor: previewBrand.primary },
                  ]}
                >
                  <ThemedText variant="badge" color={previewBrand.onPrimary}>
                    {chartLayoutBadgeLabel}
                  </ThemedText>
                </View>
              </View>
              <ThemedText
                variant="small"
                color={theme.colors.textSecondary}
                style={
                  needsManualPreviewTextScale
                    ? {
                        fontSize: previewBodyFontSize,
                        lineHeight: previewBodyLineHeight,
                      }
                    : undefined
                }
              >
                Preview how your selected color theme, accent highlight, spacing, and text size appear across patient queues and consultation notes.
              </ThemedText>
            </View>
          </View>
        </CardContent>
      </Card>

      {/* Card 3: Patient Chart View (Account-Synced) */}
      <Card testID="profile-chart-view-card">
        <CardHeader
          icon="layoutSplit"
          title="Patient Chart View"
          subtitle="Choose how a patient's chart opens when you select their name"
          rightAction={
            <View style={styles.cardHeaderActions}>
              <Badge label="Synced to Account" variant="outline" size="xs" icon="cloud" />
              <Badge label={chartLayoutBadgeLabel} variant="primary" size="xs" />
            </View>
          }
        />
        <CardContent style={styles.cardSection}>
          <View style={styles.subsection}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              HOW PATIENT CHARTS OPEN
            </ThemedText>
            <View
              style={styles.tileGrid}
              accessibilityRole="radiogroup"
              accessibilityLabel="How patient charts open"
            >
              {CHART_LAYOUT_TILES.map((layoutOpt) => {
                const isSelected = personalChartLayout === layoutOpt.id;
                return (
                  <Pressable
                    key={layoutOpt.id}
                    onPress={() => onSelectChartLayout(layoutOpt.id)}
                    style={({ hovered }: any) => [
                      styles.compactTile,
                      chartLayoutTileStyle,
                      hovered && !isSelected && styles.compactTileHover,
                      isSelected && styles.compactTileActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected, selected: isSelected }}
                    accessibilityLabel={layoutOpt.name}
                    testID={`chart-layout-tile-${layoutOpt.id}`}
                  >
                    <View style={styles.tileTopRow}>
                      <View style={styles.inlineHeader}>
                        <Icon
                          name={layoutOpt.icon}
                          size={theme.sizes.iconSm}
                          color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                        />
                        <ThemedText
                          variant="smallBold"
                          color={isSelected ? theme.colors.primary : theme.colors.text}
                          numberOfLines={1}
                          style={styles.tileTitleText}
                        >
                          {layoutOpt.name}
                        </ThemedText>
                      </View>
                      {isSelected ? (
                        <Icon
                          name="checkCircle"
                          size={theme.sizes.iconSm}
                          color={theme.colors.primary}
                        />
                      ) : null}
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} numberOfLines={2}>
                      {layoutOpt.desc}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </CardContent>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  cardsStack: {
    width: '100%',
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
  cardHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  cardSection: {
    gap: theme.spacing.md,
  },
  subsection: {
    gap: theme.spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs + 2,
    minWidth: 0,
  },
  sectionBadgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  syncRetryInline: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  splitBannerRow: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  splitBannerRowStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  splitBannerInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  activeColorDot: {
    width: theme.sizes.iconSm,
    height: theme.sizes.iconSm,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexShrink: 0,
  },
  clinicColorDot: {
    width: theme.spacing.md,
    height: theme.spacing.md,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexShrink: 0,
  },
  accentPresetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    width: '100%',
  },
  accentPresetTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    minWidth: 0,
  },
  accentPresetTileActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
    ...theme.shadows.brandSubtle,
  },
  accentSwatchCircle: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexShrink: 0,
  },
  accentPresetTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  customColorBlock: {
    gap: theme.spacing.xs,
  },
  customColorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  customColorPreviewSwatch: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
    flexShrink: 0,
  },
  customColorInputWrap: {
    flex: 1,
    minWidth: 160,
    maxWidth: 280,
  },
  customColorInputWrapPhone: {
    minWidth: 0,
    maxWidth: 280,
  },
  customColorFeedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  feedbackText: {
    flex: 1,
    minWidth: 0,
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    width: '100%',
  },
  compactTile: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.xs,
    minWidth: 0,
  },
  compactTileHover: {
    borderColor: theme.colors.primaryBorder,
    backgroundColor: theme.colors.primarySubtle,
  },
  compactTileActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
    ...theme.shadows.brandSubtle,
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  tileTitleText: {
    flexShrink: 1,
  },
  inlineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  divider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
    marginVertical: theme.spacing.xs,
  },
  stepperContainer: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  stepperContainerStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  stepperInfo: {
    gap: 2,
    flex: 1,
    minWidth: 0,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  stepperValueBadge: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    minWidth: 56,
    alignItems: 'center',
  },
  scalePresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  previewBox: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  previewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  previewHeaderRowStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: theme.spacing.xs,
  },
  previewCard: {
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
  },
  previewTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  previewAccentPill: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    flexShrink: 0,
  },
  previewHeadingText: {
    flexShrink: 1,
    minWidth: 0,
  },
  previewActionChip: {
    marginLeft: 'auto',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radii.full,
    flexShrink: 0,
  },
});
