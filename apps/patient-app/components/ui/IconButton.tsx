import React from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { ColorToken } from '../../constants/theme';
import { AppIcon, type IconName } from './Icon';
import ThemedText from './ThemedText';
import { buildWebTooltipProps, resolveUiTooltip } from './textUtils';

export type IconButtonTone = 'plain' | 'filled' | 'tinted' | 'outline';

export interface IconButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  icon: IconName;
  /** Required: icon-only controls must be named for screen readers and Web tooltips. */
  accessibilityLabel: string;
  color?: ColorToken;
  size?: number;
  /** Hit area. Defaults to the touch target (44) on native and control size (36) on web. */
  hitSize?: number;
  tone?: IconButtonTone;
  active?: boolean;
  badgeCount?: number;
  tooltip?: string | false;
  tooltipPlacement?: 'top' | 'bottom';
  style?: StyleProp<ViewStyle>;
}

type Interaction = { pressed: boolean; hovered?: boolean; focused?: boolean };

export default function IconButton({
  icon,
  color = 'text',
  size,
  hitSize,
  tone = 'plain',
  active = false,
  badgeCount,
  tooltip,
  tooltipPlacement,
  disabled,
  style,
  accessibilityLabel,
  ...rest
}: IconButtonProps) {
  const theme = useAppTheme();
  const box = hitSize ?? (Platform.OS === 'web' ? theme.sizes.controlSm + theme.spacing.xs : theme.sizes.touchTarget);

  const iconColor: ColorToken = disabled
    ? 'textMuted'
    : active || tone === 'tinted'
      ? 'primaryText'
      : color;

  const tooltipMeta = resolveUiTooltip({
    tooltip,
    accessibilityLabel,
    iconOnly: true,
  });

  const webTooltipProps = buildWebTooltipProps({
    slot: 'icon-button',
    tooltipText: tooltipMeta.tooltipText,
    triggerMode: tooltipMeta.triggerMode,
    placement: tooltipPlacement,
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled), selected: active }}
      disabled={disabled}
      hitSlop={Platform.OS === 'web' ? 0 : theme.spacing.xs + theme.spacing.xxs}
      {...webTooltipProps}
      {...rest}
      style={(s: Interaction) => {
        const isEngaged = Boolean(s.hovered || s.pressed);
        const bg = active
          ? theme.colors.primaryLight
          : isEngaged
            ? tone === 'tinted'
              ? theme.colors.primaryLight
              : tone === 'outline'
                ? theme.colors.surfaceSubtle
                : theme.colors.surfaceHighlight
            : tone === 'outline'
              ? theme.colors.card
              : tone === 'filled'
                ? theme.colors.surfaceSubtle
                : tone === 'tinted'
                  ? theme.colors.primarySubtle
                  : theme.colors.transparent;

        const borderColor = active
          ? theme.colors.primaryBorder
          : tone === 'outline'
            ? isEngaged
              ? theme.colors.borderDark
              : theme.colors.border
            : theme.colors.transparent;

        return [
          styles.base,
          {
            width: box,
            height: box,
            borderRadius: theme.radii.full,
            backgroundColor: bg,
            borderColor,
            borderWidth: active || tone === 'outline' ? theme.sizes.borderWidth : 0,
            opacity: disabled ? 0.5 : s.pressed ? 0.82 : 1,
          },
          Platform.OS === 'web'
            ? ({
                cursor: disabled ? 'not-allowed' : 'pointer',
                transition: 'background-color 120ms ease, border-color 120ms ease',
              } as unknown as ViewStyle)
            : null,
          Platform.OS === 'web' && s.focused
            ? ({
                outlineColor: theme.colors.focusRing,
                outlineWidth: 2,
                outlineOffset: 2,
                outlineStyle: 'solid',
              } as unknown as ViewStyle)
            : null,
          style,
        ];
      }}
    >
      <AppIcon name={icon} color={iconColor} size={size ?? theme.sizes.iconMd} />
      {badgeCount && badgeCount > 0 ? (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: theme.colors.primary,
              borderColor: theme.colors.surface,
              borderRadius: theme.radii.full,
              paddingHorizontal: theme.spacing.xs,
            },
          ]}
        >
          <ThemedText variant="captionBold" color="onPrimary" numberOfLines={1} tooltip={false}>
            {badgeCount > 9 ? '9+' : String(badgeCount)}
          </ThemedText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
