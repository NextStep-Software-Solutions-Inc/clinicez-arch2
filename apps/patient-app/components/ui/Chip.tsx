import React from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { AppTheme } from '../../constants/theme';
import ThemedText from './ThemedText';
import { AppIcon, type IconName } from './Icon';
import { buildWebTooltipProps, resolveUiTooltip } from './textUtils';

export type ChipVariant = 'soft' | 'solid' | 'outline';
export type ChipTone = 'primary' | 'neutral' | 'success' | 'warning' | 'danger' | 'info';
export type ChipSize = 'compact' | 'xs' | 'sm' | 'md';

export interface ChipProps {
  label: string;
  /** Controlled active/selected state (alias: `selected`). */
  active?: boolean;
  /** Alias for `active`. */
  selected?: boolean;
  onPress?: PressableProps['onPress'];
  variant?: ChipVariant;
  tone?: ChipTone;
  size?: ChipSize;
  icon?: IconName;
  rightIcon?: IconName;
  count?: number | string;
  dot?: boolean;
  disabled?: boolean;
  /** Optional Web hover tooltip override. Automatically shows full label when truncated; pass `false` to disable. */
  tooltip?: string | false;
  /** Optional Web tooltip placement override (`top` or `bottom`). */
  tooltipPlacement?: 'top' | 'bottom';
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'tab' | 'radio';
}

type InteractionState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

function resolveTonePalette(theme: AppTheme, tone: ChipTone, variant: ChipVariant, isActive: boolean) {
  const c = theme.colors;
  if (!isActive) {
    return {
      bg: c.surface,
      border: c.border,
      fg: c.textSecondary,
      dot: c.textMuted,
      hoverBg: c.surfaceSubtle,
      hoverBorder: c.primaryBorder,
      countBg: c.surfaceSubtle,
      countBorder: c.border,
    };
  }

  const toneTokens: Record<ChipTone, { solidBg: string; softBg: string; border: string; fg: string; dot: string; onSolid: string }> = {
    primary: {
      solidBg: c.primary,
      softBg: c.primarySubtle,
      border: c.primaryBorder,
      fg: c.primaryText,
      dot: c.primary,
      onSolid: c.onPrimary,
    },
    neutral: {
      solidBg: c.text,
      softBg: c.surfaceSubtle,
      border: c.borderDark,
      fg: c.text,
      dot: c.textSecondary,
      onSolid: c.textInverted,
    },
    success: {
      solidBg: c.success,
      softBg: c.successBg,
      border: c.successBorder,
      fg: c.successText,
      dot: c.success,
      onSolid: c.textInverted,
    },
    warning: {
      solidBg: c.warning,
      softBg: c.warningBg,
      border: c.warningBorder,
      fg: c.warningText,
      dot: c.warning,
      onSolid: c.textInverted,
    },
    danger: {
      solidBg: c.emergency,
      softBg: c.emergencyBg,
      border: c.emergencyBorder,
      fg: c.emergencyText,
      dot: c.emergency,
      onSolid: c.textInverted,
    },
    info: {
      solidBg: c.info,
      softBg: c.infoBg,
      border: c.infoBorder,
      fg: c.infoText,
      dot: c.info,
      onSolid: c.textInverted,
    },
  };

  const t = toneTokens[tone];

  if (variant === 'solid') {
    return {
      bg: t.solidBg,
      border: t.solidBg,
      fg: t.onSolid,
      dot: t.onSolid,
      hoverBg: t.solidBg,
      hoverBorder: t.solidBg,
      countBg: c.transparent,
      countBorder: c.transparent,
    };
  }

  if (variant === 'outline') {
    return {
      bg: c.surface,
      border: t.dot,
      fg: t.fg,
      dot: t.dot,
      hoverBg: t.softBg,
      hoverBorder: t.dot,
      countBg: t.softBg,
      countBorder: t.border,
    };
  }

  return {
    bg: t.softBg,
    border: t.dot,
    fg: t.fg,
    dot: t.dot,
    hoverBg: t.softBg,
    hoverBorder: t.dot,
    countBg: c.surface,
    countBorder: c.border,
  };
}

/**
 * Sealed, single-line interactive / selectable Chip primitive (`@ui`).
 * Always renders on one non-wrapping line with ellipsis truncation and
 * automatic Web hover tooltips (`<GlobalUiTooltip />`) when clipped.
 */
export default function Chip({
  label,
  active,
  selected,
  onPress,
  variant = 'soft',
  tone = 'primary',
  size = 'sm',
  icon,
  rightIcon,
  count,
  dot = false,
  disabled = false,
  tooltip,
  tooltipPlacement,
  style,
  textStyle,
  testID,
  accessibilityLabel,
  accessibilityRole = 'button',
}: ChipProps) {
  const theme = useAppTheme();
  const isActive = Boolean(active ?? selected);
  const p = resolveTonePalette(theme, tone, variant, isActive);

  const metrics =
    size === 'compact'
      ? {
          minHeight: theme.sizes.controlCompact,
          padH: theme.spacing.sm,
          padV: theme.spacing.xxs,
          iconSize: theme.sizes.iconSm - 4,
          textVariant: (isActive ? 'captionMedium' : 'caption') as 'captionMedium' | 'caption',
          gap: theme.spacing.xs,
        }
      : size === 'xs'
        ? {
            minHeight: theme.sizes.controlXs,
            padH: theme.spacing.sm + theme.spacing.xxs,
            padV: theme.spacing.xxs,
            iconSize: theme.sizes.iconSm - 3,
            textVariant: (isActive ? 'captionMedium' : 'caption') as 'captionMedium' | 'caption',
            gap: theme.spacing.xs,
          }
        : size === 'md'
          ? {
              minHeight: theme.sizes.controlSm + theme.spacing.xs,
              padH: theme.spacing.md + theme.spacing.xxs,
              padV: theme.spacing.xs,
              iconSize: theme.sizes.iconSm - 1,
              textVariant: (isActive ? 'smallMedium' : 'small') as 'smallMedium' | 'small',
              gap: theme.spacing.xs + theme.spacing.xxs,
            }
          : {
              minHeight: theme.sizes.controlSm,
              padH: theme.spacing.md,
              padV: theme.spacing.xs,
              iconSize: theme.sizes.iconSm - 2,
              textVariant: (isActive ? 'smallMedium' : 'small') as 'smallMedium' | 'small',
              gap: theme.spacing.xs,
            };

  const verticalSlop =
    Platform.OS !== 'web' && metrics.minHeight < theme.sizes.touchTarget
      ? Math.ceil((theme.sizes.touchTarget - metrics.minHeight) / 2)
      : 0;
  const chipHitSlop =
    verticalSlop > 0
      ? { top: verticalSlop, bottom: verticalSlop, left: theme.spacing.xs, right: theme.spacing.xs }
      : theme.spacing.xs;

  const resolvedLabel =
    accessibilityLabel ??
    (count !== undefined && count !== null ? `${label}, ${count}` : label);

  const tooltipMeta = resolveUiTooltip({
    tooltip,
    label: resolvedLabel,
    accessibilityLabel: resolvedLabel,
  });

  const webTooltipProps = buildWebTooltipProps({
    slot: 'chip',
    tooltipText: tooltipMeta.tooltipText,
    triggerMode: tooltipMeta.triggerMode,
    truncate: true,
    placement: tooltipPlacement,
  });

  const inner = (
    <>
      {dot ? (
        <View
          style={[
            styles.dot,
            {
              width: theme.spacing.xs + theme.spacing.xxs,
              height: theme.spacing.xs + theme.spacing.xxs,
              borderRadius: theme.radii.full,
              backgroundColor: p.dot,
            },
          ]}
        />
      ) : null}
      {icon ? <AppIcon name={icon} size={metrics.iconSize} strokeWidth={1.5} color={p.fg} /> : null}
      <ThemedText
        variant={metrics.textVariant}
        color={p.fg}
        truncate
        tooltip={false}
        style={[styles.label, textStyle]}
      >
        {label}
      </ThemedText>
      {count !== undefined && count !== null ? (
        <View
          style={[
            styles.countPill,
            {
              backgroundColor: p.countBg,
              borderColor: p.countBorder,
              borderRadius: theme.radii.full,
              borderWidth: variant === 'solid' && isActive ? 0 : theme.sizes.borderWidth,
              paddingHorizontal: theme.spacing.xs + theme.spacing.xxs,
            },
          ]}
        >
          <ThemedText variant="captionMedium" color={p.fg} numberOfLines={1} tooltip={false}>
            {count}
          </ThemedText>
        </View>
      ) : null}
      {rightIcon ? <AppIcon name={rightIcon} size={metrics.iconSize} strokeWidth={1.5} color={p.fg} /> : null}
    </>
  );

  if (!onPress) {
    return (
      <View
        testID={testID}
        accessibilityLabel={resolvedLabel}
        {...webTooltipProps}
        style={[
          styles.chip,
          {
            minHeight: metrics.minHeight,
            paddingHorizontal: metrics.padH,
            paddingVertical: metrics.padV,
            gap: metrics.gap,
            backgroundColor: p.bg,
            borderColor: p.border,
            borderWidth: theme.sizes.borderWidth,
            borderRadius: theme.radii.full,
            opacity: disabled ? 0.5 : 1,
          },
          style,
        ]}
      >
        {inner}
      </View>
    );
  }

  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : (e) => onPress(e)}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={resolvedLabel}
      accessibilityState={{ selected: isActive, disabled }}
      {...(Platform.OS === 'web' &&
      (active !== undefined || selected !== undefined) &&
      accessibilityRole === 'button'
        ? ({ 'aria-pressed': isActive } as Record<string, unknown>)
        : {})}
      hitSlop={chipHitSlop}
      {...webTooltipProps}
      style={(state: InteractionState) => {
        const hovered = Boolean(state.hovered) && !disabled;
        const pressed = Boolean(state.pressed) && !disabled;
        return [
          styles.chip,
          {
            minHeight: metrics.minHeight,
            paddingHorizontal: metrics.padH,
            paddingVertical: metrics.padV,
            gap: metrics.gap,
            backgroundColor: hovered || pressed ? p.hoverBg : p.bg,
            borderColor: hovered || pressed ? p.hoverBorder : p.border,
            borderWidth: theme.sizes.borderWidth,
            borderRadius: theme.radii.full,
            opacity: disabled ? 0.5 : 1,
            transform: pressed ? [{ scale: 0.985 }] : undefined,
          },
          Platform.OS === 'web'
            ? ({
                cursor: disabled ? 'not-allowed' : 'pointer',
                outlineStyle: 'none',
                transition: 'background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 100ms ease',
              } as unknown as ViewStyle)
            : null,
          Platform.OS === 'web' && state.focused && !pressed && !disabled
            ? ({
                boxShadow: `0 0 0 3px ${theme.colors.primaryLight}`,
              } as unknown as ViewStyle)
            : null,
          style,
        ];
      }}
    >
      {inner}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minWidth: 0,
    overflow: 'hidden',
  },
  label: {
    flexShrink: 1,
  },
  dot: {
    flexShrink: 0,
  },
  countPill: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
