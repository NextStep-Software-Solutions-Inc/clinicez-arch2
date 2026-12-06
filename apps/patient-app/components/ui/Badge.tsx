import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { ColorToken } from '../../constants/theme';
import ThemedText from './ThemedText';
import { AppIcon, type IconName } from './Icon';
import { buildWebTooltipProps, resolveUiTooltip } from './textUtils';

export type BadgeTone =
  | 'neutral'
  | 'primary'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'purple'
  | 'urgent'
  | 'routine';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: IconName;
  iconColor?: ColorToken;
  size?: 'sm' | 'md';
  /** Optional Web hover tooltip override. Automatically shows full label when truncated; pass `false` to disable. */
  tooltip?: string | false;
  /** Optional Web tooltip placement override (`top` or `bottom`). */
  tooltipPlacement?: 'top' | 'bottom';
  style?: StyleProp<ViewStyle>;
}

export function useBadgeColors(tone: BadgeTone) {
  const { colors } = useAppTheme();
  switch (tone) {
    case 'primary':
      return { bg: colors.primaryLight, fg: colors.primaryText, border: colors.primaryBorder };
    case 'success':
      return { bg: colors.successBg, fg: colors.successText, border: colors.successBorder };
    case 'warning':
      return { bg: colors.warningBg, fg: colors.warningText, border: colors.warningBorder };
    case 'danger':
      return { bg: colors.emergencyBg, fg: colors.emergencyText, border: colors.emergencyBorder };
    case 'info':
      return { bg: colors.infoBg, fg: colors.infoText, border: colors.infoBorder };
    case 'purple':
      return { bg: colors.purpleBg, fg: colors.purpleText, border: colors.purpleBorder };
    case 'urgent':
      return { bg: colors.urgentBg, fg: colors.urgentText, border: colors.urgentBorder };
    case 'routine':
      return { bg: colors.routineBg, fg: colors.routineText, border: colors.routineBorder };
    case 'neutral':
    default:
      return { bg: colors.surfaceSubtle, fg: colors.textSecondary, border: colors.border };
  }
}

export default function Badge({
  label,
  tone = 'neutral',
  icon,
  iconColor,
  size = 'md',
  tooltip,
  tooltipPlacement,
  style,
}: BadgeProps) {
  const theme = useAppTheme();
  const p = useBadgeColors(tone);
  const tooltipMeta = resolveUiTooltip({ tooltip, label });
  const webTooltipProps = buildWebTooltipProps({
    slot: 'badge',
    tooltipText: tooltipMeta.tooltipText,
    triggerMode: tooltipMeta.triggerMode,
    truncate: true,
    placement: tooltipPlacement,
  });

  return (
    <View
      {...webTooltipProps}
      style={[
        styles.base,
        {
          backgroundColor: p.bg,
          borderColor: p.border,
          borderRadius: theme.radii.full,
          paddingHorizontal: size === 'sm' ? theme.spacing.sm : theme.spacing.md - 2,
          paddingVertical: size === 'sm' ? 2 : theme.spacing.xs - 1,
        },
        style,
      ]}
    >
      {icon ? (
        <AppIcon
          name={icon}
          size={size === 'sm' ? theme.sizes.iconSm - 4 : theme.sizes.iconSm - 3}
          strokeWidth={1.5}
          color={iconColor ?? p.fg}
        />
      ) : null}
      <ThemedText variant="caption" color={p.fg} truncate tooltip={false} style={styles.label}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minWidth: 0,
    overflow: 'hidden',
    gap: 4,
    borderWidth: 1,
  },
  label: {
    letterSpacing: 0.1,
  },
});
