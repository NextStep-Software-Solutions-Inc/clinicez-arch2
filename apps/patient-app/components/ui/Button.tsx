import React from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { AppTheme } from '../../constants/theme';
import ThemedText from './ThemedText';
import { AppIcon, type IconName } from './Icon';
import { buildWebTooltipProps, resolveUiTooltip } from './textUtils';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'danger'
  | 'dangerGhost'
  | 'success';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';
export type ButtonShape = 'rounded' | 'pill';

export interface ButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  loading?: boolean;
  icon?: IconName;
  iconRight?: IconName;
  fullWidth?: boolean;
  /** Optional Web hover tooltip override. Automatically shows full label when truncated; pass `false` to disable. */
  tooltip?: string | false;
  /** Optional Web tooltip placement override (`top` or `bottom`). */
  tooltipPlacement?: 'top' | 'bottom';
  style?: StyleProp<ViewStyle>;
}

type Interaction = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

function palette(theme: AppTheme, variant: ButtonVariant, hovered: boolean, isDisabled: boolean) {
  const c = theme.colors;
  if (isDisabled) {
    switch (variant) {
      case 'outline':
        return { bg: c.surfaceSubtle, fg: c.textMuted, border: c.border };
      case 'ghost':
      case 'dangerGhost':
        return { bg: c.transparent, fg: c.textLight, border: c.transparent };
      default:
        return { bg: c.surfaceHighlight, fg: c.textMuted, border: c.transparent };
    }
  }

  switch (variant) {
    case 'primary':
      return {
        bg: hovered ? c.primaryHover : c.primary,
        fg: c.onPrimary,
        border: c.transparent,
      };
    case 'secondary':
      return {
        bg: hovered ? c.primaryBorder : c.primaryLight,
        fg: c.primaryText,
        border: c.transparent,
      };
    case 'outline':
      return {
        bg: hovered ? c.surfaceSubtle : c.surface,
        fg: c.text,
        border: hovered ? c.borderDark : c.border,
      };
    case 'danger':
      return {
        bg: hovered ? c.emergencyText : c.emergency,
        fg: c.textInverted,
        border: c.transparent,
      };
    case 'dangerGhost':
      return {
        bg: hovered ? c.emergencySubtle : c.transparent,
        fg: c.emergencyText,
        border: c.transparent,
      };
    case 'success':
      return {
        bg: hovered ? c.successText : c.success,
        fg: c.textInverted,
        border: c.transparent,
      };
    case 'ghost':
    default:
      return {
        bg: hovered ? c.surfaceSubtle : c.transparent,
        fg: c.primaryText,
        border: c.transparent,
      };
  }
}

export default function Button({
  label,
  variant = 'primary',
  size = 'md',
  shape = 'rounded',
  loading = false,
  disabled,
  icon,
  iconRight,
  fullWidth,
  tooltip,
  tooltipPlacement,
  style,
  accessibilityLabel,
  ...rest
}: ButtonProps) {
  const theme = useAppTheme();
  const isDisabled = Boolean(disabled || loading);

  const height =
    size === 'xs'
      ? theme.sizes.controlSm - theme.spacing.xs
      : size === 'sm'
        ? theme.sizes.controlSm
        : size === 'lg'
          ? theme.sizes.controlLg
          : theme.sizes.controlMd;

  const padH =
    size === 'xs'
      ? theme.spacing.sm + theme.spacing.xxs
      : size === 'sm'
        ? theme.spacing.md
        : size === 'lg'
          ? theme.spacing.xl
          : theme.spacing.lg;

  const iconSize =
    size === 'xs'
      ? theme.sizes.iconSm - 2
      : size === 'sm'
        ? theme.sizes.iconSm
        : size === 'lg'
          ? theme.sizes.iconLg - 2
          : theme.sizes.iconMd - 2;

  const textVariant = size === 'xs' || size === 'sm' ? 'smallBold' : 'bodyBold';
  const radius = shape === 'pill' ? theme.radii.full : theme.radii.md;

  const resolvedA11yLabel = accessibilityLabel ?? label;
  const tooltipMeta = resolveUiTooltip({
    tooltip,
    label,
    accessibilityLabel: resolvedA11yLabel,
  });
  const webTooltipProps = buildWebTooltipProps({
    slot: 'button',
    tooltipText: tooltipMeta.tooltipText,
    triggerMode: tooltipMeta.triggerMode,
    truncate: true,
    placement: tooltipPlacement,
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={resolvedA11yLabel}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      {...webTooltipProps}
      {...rest}
      style={(state: Interaction) => {
        const p = palette(theme, variant, Boolean(state.hovered) && !isDisabled, isDisabled);
        return [
          styles.base,
          {
            minHeight: Platform.OS === 'web' ? height : Math.max(height, theme.sizes.touchTarget),
            paddingHorizontal: padH,
            borderRadius: radius,
            backgroundColor: p.bg,
            borderColor: p.border,
            borderWidth: p.border === theme.colors.transparent ? 0 : theme.sizes.borderWidth,
            opacity: isDisabled ? 0.72 : state.pressed ? 0.86 : 1,
          },
          fullWidth && styles.fullWidth,
          Platform.OS === 'web'
            ? ({
                cursor: isDisabled ? 'not-allowed' : 'pointer',
                transition: 'background-color 140ms ease, border-color 140ms ease, opacity 120ms ease',
              } as ViewStyle)
            : null,
          Platform.OS === 'web' && state.focused
            ? ({
                outlineColor: theme.colors.focusRing,
                outlineWidth: 2,
                outlineOffset: 2,
                outlineStyle: 'solid',
              } as ViewStyle)
            : null,
          style,
        ];
      }}
    >
      {({ hovered }: Interaction) => {
        const fg = palette(theme, variant, Boolean(hovered) && !isDisabled, isDisabled).fg;
        return (
          <View style={[styles.content, { gap: theme.spacing.xs + theme.spacing.xxs }]}>
            {loading ? (
              <ActivityIndicator size="small" color={fg} />
            ) : icon ? (
              <AppIcon name={icon} size={iconSize} color={fg} />
            ) : null}
            <ThemedText variant={textVariant} color={fg} truncate tooltip={false} style={styles.label}>
              {label}
            </ThemedText>
            {iconRight && !loading ? <AppIcon name={iconRight} size={iconSize} color={fg} /> : null}
          </View>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minWidth: 0,
    overflow: 'hidden',
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: '100%',
    minWidth: 0,
  },
  label: {
    flexShrink: 1,
  },
});
