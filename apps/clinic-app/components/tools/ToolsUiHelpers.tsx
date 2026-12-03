import React, { useEffect, useMemo, useState } from 'react';
import {
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Chip, Icon, ThemedText, type ChipSize, type ChipTone, type IconName } from '@ui';
import { subscribeActiveTheme, theme } from '@constants/theme';
import { useUiDensity } from '../../context/UiDensityContext';

/**
 * Keeps Tools sections synchronized with live Light/Dark mode, clinic brand color,
 * personal accent overrides (especially on Native where `theme.colors` mutates in place),
 * and UI density scaling (`100% / 85% / 70%`).
 */
export function useToolsThemeSync() {
  const [themeVersion, setThemeVersion] = useState(0);
  const densityCtx = useUiDensity();

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeVersion((v) => v + 1);
    });
  }, []);

  const scaleSpace = useMemo(
    () => (value: number) => Math.max(2, Math.round(value * densityCtx.multiplier)),
    [densityCtx.multiplier]
  );

  return {
    themeVersion,
    density: densityCtx.density,
    multiplier: densityCtx.multiplier,
    cardPadding: densityCtx.cardPadding,
    scaleSpace,
  };
}

export interface FilterChipProps {
  label: string;
  active: boolean;
  onPress: () => void;
  count?: number | string;
  icon?: IconName;
  tone?: ChipTone;
  size?: ChipSize;
  disabled?: boolean;
  tooltip?: string | false;
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * Lightweight flat filter chip used across Tools search and category toolbars.
 * Delegates to the canonical `@ui` `<Chip />` primitive.
 */
export function FilterChip({
  label,
  active,
  onPress,
  count,
  icon,
  tone,
  size = 'sm',
  disabled,
  tooltip,
  accessibilityLabel,
  testID,
}: FilterChipProps) {
  return (
    <Chip
      testID={testID}
      label={label}
      active={active}
      onPress={onPress}
      count={count}
      icon={icon}
      tone={tone}
      size={size}
      disabled={disabled}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  );
}

export interface LabeledControlProps {
  label: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Pairs a form caption above inline toggle/segmented controls so baselines match Input fields.
 */
export function LabeledControl({ label, children, style }: LabeledControlProps) {
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(
    () => createStyles(scaleSpace),
    [themeVersion, scaleSpace]
  );

  return (
    <View style={[styles.labeledControl, style]}>
      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
        {label}
      </ThemedText>
      {children}
    </View>
  );
}

export interface CalculatorWorkbenchProps {
  twoColumn: boolean;
  inputs: React.ReactNode;
  results: React.ReactNode;
}

/**
 * Responsive calculator body placing inputs on the left and live results on the right for wider screens.
 */
export function CalculatorWorkbench({ twoColumn, inputs, results }: CalculatorWorkbenchProps) {
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(
    () => createStyles(scaleSpace),
    [themeVersion, scaleSpace]
  );

  if (!twoColumn) {
    return (
      <View style={styles.stackCol}>
        <View style={styles.colSection}>{inputs}</View>
        <View style={styles.colSection}>{results}</View>
      </View>
    );
  }

  return (
    <View style={styles.workbenchRow}>
      <View style={styles.workbenchLeft}>{inputs}</View>
      <View style={styles.workbenchRight}>{results}</View>
    </View>
  );
}

export interface PreviewCardProps {
  icon: IconName;
  title: string;
  subtitle: string;
  bullets: readonly string[];
}

/**
 * Compact results placeholder explaining what will be shown as soon as inputs are filled.
 */
export function PreviewCard({ icon, title, subtitle, bullets }: PreviewCardProps) {
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(
    () => createStyles(scaleSpace),
    [themeVersion, scaleSpace]
  );

  return (
    <View style={styles.previewCard}>
      <View style={styles.previewHeader}>
        <View style={styles.previewIconTile}>
          <Icon name={icon} size={theme.sizes.iconMd} color={theme.colors.primary} />
        </View>
        <View style={styles.previewHeaderText}>
          <ThemedText variant="bodyBold">{title}</ThemedText>
          <ThemedText variant="small" color={theme.colors.textMuted}>
            {subtitle}
          </ThemedText>
        </View>
      </View>

      <View style={styles.previewBullets}>
        {bullets.map((item) => (
          <View key={item} style={styles.previewBulletRow}>
            <Icon name="checkCircle" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.flexFill}>
              {item}
            </ThemedText>
          </View>
        ))}
      </View>
    </View>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  return StyleSheet.create({
    flexFill: {
      flex: 1,
    },
    labeledControl: {
      gap: scaleSpace(theme.spacing.xs),
    },
    stackCol: {
      gap: scaleSpace(theme.spacing.lg),
    },
    colSection: {
      gap: scaleSpace(theme.spacing.md),
    },
    workbenchRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.xl),
    },
    workbenchLeft: {
      flex: 1.15,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.md),
    },
    workbenchRight: {
      flex: 0.9,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.md),
    },
    previewCard: {
      padding: scaleSpace(theme.spacing.lg),
      borderRadius: theme.radii.lg,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      gap: scaleSpace(theme.spacing.md),
    },
    previewHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.md),
    },
    previewIconTile: {
      width: theme.sizes.controlMd,
      height: theme.sizes.controlMd,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.primarySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    previewHeaderText: {
      flex: 1,
      gap: scaleSpace(theme.spacing.xs),
    },
    previewBullets: {
      gap: scaleSpace(theme.spacing.sm),
      paddingTop: scaleSpace(theme.spacing.sm),
      borderTopWidth: theme.sizes.borderWidth,
      borderTopColor: theme.colors.borderLight,
    },
    previewBulletRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.sm),
    },
  });
}
