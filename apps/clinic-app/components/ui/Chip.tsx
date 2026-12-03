import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableStateCallbackType,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import ThemedText from './ThemedText';
import { IconSlot, resolveIconName } from './Icon';
import { theme } from '../../constants/theme';
import { motionDurations, motionEasings, prefersReducedMotion } from '../../constants/motion';
import { useUiDensity } from '../../context/UiDensityContext';
import {
  buildWebTooltipProps,
  resolveUiTooltip,
  SINGLE_LINE_TEXT_STYLE,
} from './textUtils';

const CHIP_MOTION_STYLE_ID = 'clinicez-chip-motion-styles';
const CHIP_COLLAPSE_MS = 220;
let chipMotionStylesInjected = false;

function ensureChipMotionStyles(): void {
  if (
    chipMotionStylesInjected ||
    Platform.OS !== 'web' ||
    typeof document === 'undefined' ||
    typeof document.getElementById !== 'function' ||
    typeof document.createElement !== 'function' ||
    !document.head
  ) {
    return;
  }
  if (document.getElementById(CHIP_MOTION_STYLE_ID)) {
    chipMotionStylesInjected = true;
    return;
  }
  const styleEl = document.createElement('style');
  styleEl.id = CHIP_MOTION_STYLE_ID;
  styleEl.textContent = `
[data-chip-collapsible="true"] {
  display: grid !important;
  grid-template-columns: 1fr;
  opacity: 1;
  align-items: center;
  transition: grid-template-columns ${CHIP_COLLAPSE_MS}ms ${motionEasings.out}, opacity ${motionDurations.fast}ms ${motionEasings.standard}, margin-left ${CHIP_COLLAPSE_MS}ms ${motionEasings.out};
  will-change: grid-template-columns, opacity;
}
[data-chip-collapsible="true"][data-collapsed="true"] {
  grid-template-columns: 0fr;
  opacity: 0;
  margin-left: 0 !important;
  pointer-events: none;
}
[data-chip-collapsible-inner="true"] {
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  overflow: hidden !important;
  min-width: 0 !important;
  white-space: nowrap !important;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot="chip"],
  [data-chip-collapsible="true"] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
  chipMotionStylesInjected = true;
}

export type ChipTone = 'primary' | 'neutral' | 'danger' | 'success' | 'warning' | 'info';
export type ChipSize = 'xs' | 'sm' | 'md';

export interface ChipProps {
  label: string;
  /** Controlled active/selected state (alias: `selected`). */
  active?: boolean;
  /** Alias for `active`. */
  selected?: boolean;
  onPress?: () => void;
  tone?: ChipTone;
  size?: ChipSize;
  /** Leading IconName (e.g. "check", "plus", "filter"). */
  icon?: string;
  /** Optional custom leading element (e.g. circular avatar or initials badge). Takes precedence over `icon`. */
  leftElement?: React.ReactNode;
  /** Compact circular icon/avatar-only chip mode; hides visible label text while preserving accessibilityLabel and hover tooltip. */
  iconOnly?: boolean;
  /** Trailing IconName (e.g. "close", "chevronDown"). */
  rightIcon?: string;
  /** Optional count rendered in a compact pill after the label. */
  count?: number | string;
  /** Optional compact secondary metadata rendered inline on the same line. */
  meta?: string;
  /** Optional small status dot before the label. */
  dot?: boolean;
  disabled?: boolean;
  /** Hover tooltip override on Web. Defaults to full single-line label when truncated. Pass `false` to disable. */
  tooltip?: string | false;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'tab' | 'radio';
  role?: 'button' | 'tab' | 'radio';
}

type HoverState = PressableStateCallbackType & { hovered?: boolean };

function getActiveToneStyles(tone: ChipTone) {
  switch (tone) {
    case 'danger':
      return {
        container: {
          backgroundColor: theme.colors.emergencyBg,
          borderColor: theme.colors.emergency,
        },
        textColor: theme.colors.emergencyText,
        dotColor: theme.colors.emergency,
        countBg: theme.colors.surface,
        countBorder: theme.colors.emergencyBorder,
      };
    case 'success':
      return {
        container: {
          backgroundColor: theme.colors.successBg,
          borderColor: theme.colors.success,
        },
        textColor: theme.colors.successText,
        dotColor: theme.colors.success,
        countBg: theme.colors.surface,
        countBorder: theme.colors.successBorder,
      };
    case 'warning':
      return {
        container: {
          backgroundColor: theme.colors.warningBg,
          borderColor: theme.colors.warning,
        },
        textColor: theme.colors.warningText,
        dotColor: theme.colors.warning,
        countBg: theme.colors.surface,
        countBorder: theme.colors.warningBorder,
      };
    case 'info':
      return {
        container: {
          backgroundColor: theme.colors.infoBg,
          borderColor: theme.colors.info,
        },
        textColor: theme.colors.infoText,
        dotColor: theme.colors.info,
        countBg: theme.colors.surface,
        countBorder: theme.colors.infoBorder,
      };
    case 'neutral':
      return {
        container: {
          backgroundColor: theme.colors.surfaceSubtle,
          borderColor: theme.colors.borderDark,
        },
        textColor: theme.colors.text,
        dotColor: theme.colors.textSecondary,
        countBg: theme.colors.surface,
        countBorder: theme.colors.border,
      };
    case 'primary':
    default:
      return {
        container: {
          backgroundColor: theme.colors.primaryLight,
          borderColor: theme.colors.primary,
        },
        textColor: theme.colors.primaryDark,
        dotColor: theme.colors.primary,
        countBg: theme.colors.surface,
        countBorder: theme.colors.primaryBorder,
      };
  }
}

function getChipSizeStyles(
  size: ChipSize,
  multiplier: number,
  hasLeftElement = false,
  hasLeadingVisual = false,
  collapsed = false
) {
  switch (size) {
    case 'xs': {
      const dim = Math.max(22, Math.round(24 * multiplier));
      const padH = Math.max(6, Math.round(theme.spacing.sm * multiplier));
      const iconSize = 12;
      const gap = theme.spacing.xs;
      const collapsedPad = hasLeftElement ? 2 : Math.max(0, (dim - 2 - iconSize) / 2);
      return {
        container: hasLeadingVisual
          ? {
              minHeight: dim,
              height: dim,
              paddingLeft: collapsed ? collapsedPad : hasLeftElement ? 2 : padH,
              paddingRight: collapsed ? collapsedPad : padH,
              paddingVertical: 0,
              gap: 0,
            }
          : {
              minHeight: dim,
              paddingLeft: padH,
              paddingRight: padH,
              paddingVertical: 2,
              gap,
            },
        gap,
        text: theme.typography.badge,
        iconSize,
      };
    }
    case 'md': {
      const dim = Math.max(28, Math.round(theme.sizes.controlSm * multiplier));
      const padH = Math.max(10, Math.round(theme.spacing.md * multiplier));
      const iconSize = 14;
      const gap = theme.spacing.xs + 2;
      const collapsedPad = hasLeftElement ? 3 : Math.max(0, (dim - 2 - iconSize) / 2);
      return {
        container: hasLeadingVisual
          ? {
              minHeight: dim,
              height: dim,
              paddingLeft: collapsed ? collapsedPad : hasLeftElement ? 3 : padH,
              paddingRight: collapsed ? collapsedPad : padH,
              paddingVertical: 0,
              gap: 0,
            }
          : {
              minHeight: dim,
              paddingLeft: padH,
              paddingRight: padH,
              paddingVertical: Math.max(3, Math.round((theme.spacing.xs + 1) * multiplier)),
              gap,
            },
        gap,
        text: theme.typography.small,
        iconSize,
      };
    }
    case 'sm':
    default: {
      const dim = Math.max(24, Math.round(28 * multiplier));
      const padH = Math.max(8, Math.round((theme.spacing.sm + 2) * multiplier));
      const iconSize = 13;
      const gap = theme.spacing.xs + 1;
      const collapsedPad = hasLeftElement ? 2 : Math.max(0, (dim - 2 - iconSize) / 2);
      return {
        container: hasLeadingVisual
          ? {
              minHeight: dim,
              height: dim,
              paddingLeft: collapsed ? collapsedPad : hasLeftElement ? 2 : padH,
              paddingRight: collapsed ? collapsedPad : padH,
              paddingVertical: 0,
              gap: 0,
            }
          : {
              minHeight: dim,
              paddingLeft: padH,
              paddingRight: padH,
              paddingVertical: Math.max(2, Math.round(theme.spacing.xs * multiplier)),
              gap,
            },
        gap,
        text: theme.typography.caption,
        iconSize,
      };
    }
  }
}

/**
 * Standardized cross-platform interactive / filter chip primitive.
 * Always renders on a single non-wrapping pill line and automatically displays a hover
 * tooltip on Web whenever its label is truncated or an explicit `tooltip` is supplied.
 */
export default function Chip({
  label,
  active,
  selected,
  onPress,
  tone = 'primary',
  size = 'sm',
  icon,
  leftElement,
  iconOnly = false,
  rightIcon,
  count,
  meta,
  dot = false,
  disabled = false,
  tooltip,
  style,
  textStyle,
  testID,
  accessibilityLabel,
  accessibilityRole = 'button',
  role,
}: ChipProps) {
  const { multiplier } = useUiDensity();
  const isActive = Boolean(active ?? selected);
  const hasIcon = Boolean(resolveIconName(icon));
  const hasLeadingVisual = Boolean(leftElement) || hasIcon;
  const effectiveIconOnly = Boolean(iconOnly && hasLeadingVisual);

  const [shouldRenderLabel, setShouldRenderLabel] = useState(!effectiveIconOnly);
  const [visualCollapsed, setVisualCollapsed] = useState(effectiveIconOnly);
  const didMountRef = useRef(false);

  useEffect(() => {
    ensureChipMotionStyles();
  }, []);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }

    const reduced = prefersReducedMotion();
    if (reduced) {
      setShouldRenderLabel(!effectiveIconOnly);
      setVisualCollapsed(effectiveIconOnly);
      return;
    }

    if (Platform.OS === 'web') {
      ensureChipMotionStyles();
      if (!effectiveIconOnly) {
        setShouldRenderLabel(true);
        let raf1 = 0;
        let raf2 = 0;
        if (typeof requestAnimationFrame === 'function') {
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              setVisualCollapsed(false);
            });
          });
        } else {
          setVisualCollapsed(false);
        }
        return () => {
          if (typeof cancelAnimationFrame === 'function') {
            if (raf1) cancelAnimationFrame(raf1);
            if (raf2) cancelAnimationFrame(raf2);
          }
        };
      }

      setVisualCollapsed(true);
      const timer = setTimeout(() => {
        setShouldRenderLabel(false);
      }, CHIP_COLLAPSE_MS + 20);
      return () => clearTimeout(timer);
    }

    setVisualCollapsed(effectiveIconOnly);
    setShouldRenderLabel(!effectiveIconOnly);
  }, [effectiveIconOnly]);

  const activeTone = getActiveToneStyles(tone);
  const sizeStyles = getChipSizeStyles(
    size,
    multiplier,
    Boolean(leftElement),
    hasLeadingVisual,
    visualCollapsed
  );
  const textColor = isActive ? activeTone.textColor : theme.colors.textSecondary;
  const fullLabel = meta ? `${label} · ${meta}` : label;
  const resolvedA11yLabel =
    accessibilityLabel ??
    (count !== undefined && count !== null ? `${fullLabel}, ${count}` : fullLabel);

  const tooltipMeta = resolveUiTooltip({
    tooltip,
    label: fullLabel,
    accessibilityLabel: resolvedA11yLabel,
    iconOnly: effectiveIconOnly,
  });

  const webTooltipProps = buildWebTooltipProps({
    slot: 'chip',
    tooltipText: tooltipMeta.tooltipText,
    nativeTitle: tooltipMeta.nativeTitle,
    triggerMode: tooltipMeta.triggerMode,
  });

  const labelItems = (
    <>
      <ThemedText
        numberOfLines={1}
        ellipsizeMode="tail"
        tooltip={false}
        style={[
          SINGLE_LINE_TEXT_STYLE,
          sizeStyles.text,
          isActive ? styles.labelActive : styles.labelIdle,
          { color: textColor },
          textStyle,
        ]}
      >
        {label}
      </ThemedText>

      {meta ? (
        <ThemedText
          numberOfLines={1}
          ellipsizeMode="tail"
          tooltip={false}
          variant="badge"
          color={isActive ? activeTone.textColor : theme.colors.textMuted}
          style={styles.metaText}
        >
          {meta}
        </ThemedText>
      ) : null}

      {count !== undefined && count !== null ? (
        <View
          style={[
            styles.countPill,
            isActive
              ? {
                  backgroundColor: activeTone.countBg,
                  borderColor: activeTone.countBorder,
                }
              : styles.countPillIdle,
          ]}
        >
          <ThemedText
            variant="badge"
            numberOfLines={1}
            tooltip={false}
            color={isActive ? activeTone.textColor : theme.colors.textMuted}
            style={styles.countText}
          >
            {count}
          </ThemedText>
        </View>
      ) : null}

      {resolveIconName(rightIcon) ? (
        <View style={styles.fixedAffix}>
          <IconSlot value={rightIcon} size={sizeStyles.iconSize} color={textColor} />
        </View>
      ) : null}
    </>
  );

  const webCollapseOuterProps =
    Platform.OS === 'web'
      ? ({
          dataSet: {
            chipCollapsible: 'true',
            collapsed: visualCollapsed ? 'true' : 'false',
          },
        } as Record<string, unknown>)
      : {};
  const webCollapseInnerProps =
    Platform.OS === 'web'
      ? ({
          dataSet: {
            chipCollapsibleInner: 'true',
          },
        } as Record<string, unknown>)
      : {};

  const content = (
    <>
      {!visualCollapsed && dot ? (
        <View
          style={[
            styles.dot,
            hasLeadingVisual && { marginRight: sizeStyles.gap },
            { backgroundColor: isActive ? activeTone.dotColor : theme.colors.textMuted },
          ]}
        />
      ) : null}

      {leftElement ? (
        <View style={styles.fixedAffix}>{leftElement}</View>
      ) : hasIcon ? (
        <View
          style={[
            styles.fixedAffix,
            { width: sizeStyles.iconSize, height: sizeStyles.iconSize },
          ]}
        >
          <IconSlot value={icon} size={sizeStyles.iconSize} color={textColor} />
        </View>
      ) : null}

      {hasLeadingVisual ? (
        shouldRenderLabel ? (
          <View
            {...webCollapseOuterProps}
            style={[
              styles.collapsibleOuter,
              { marginLeft: visualCollapsed ? 0 : sizeStyles.gap },
            ]}
          >
            <View
              {...webCollapseInnerProps}
              style={[styles.collapsibleInner, { gap: sizeStyles.gap }]}
            >
              {labelItems}
            </View>
          </View>
        ) : null
      ) : (
        labelItems
      )}
    </>
  );

  if (!onPress) {
    return (
      <View
        testID={testID}
        accessibilityLabel={resolvedA11yLabel}
        {...webTooltipProps}
        style={[
          styles.chip,
          sizeStyles.container,
          isActive ? activeTone.container : styles.chipIdle,
          disabled && styles.chipDisabled,
          style,
        ]}
      >
        {content}
      </View>
    );
  }

  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      role={role as any}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={resolvedA11yLabel}
      accessibilityState={{ selected: isActive, disabled }}
      aria-selected={role === 'tab' || accessibilityRole === 'tab' ? isActive : undefined}
      hitSlop={theme.spacing.xs}
      {...webTooltipProps}
      style={(state: HoverState) => [
        styles.chip,
        styles.chipInteractive,
        sizeStyles.container,
        isActive ? activeTone.container : styles.chipIdle,
        !isActive && !disabled && state.hovered && styles.chipHover,
        !disabled && state.pressed && styles.chipPressed,
        disabled && styles.chipDisabled,
        style,
      ]}
    >
      {content}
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
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    ...(Platform.OS === 'web'
      ? ({
          transition: `padding-left ${CHIP_COLLAPSE_MS}ms ${motionEasings.out}, padding-right ${CHIP_COLLAPSE_MS}ms ${motionEasings.out}, background-color ${motionDurations.fast}ms ${motionEasings.standard}, border-color ${motionDurations.fast}ms ${motionEasings.standard}, color ${motionDurations.fast}ms ease, opacity 120ms ease`,
        } as any)
      : {}),
  },
  chipInteractive: {
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
        } as any)
      : {}),
  },
  chipIdle: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
  },
  chipHover: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.primaryBorder,
  },
  chipPressed: {
    opacity: 0.88,
  },
  chipDisabled: {
    opacity: 0.5,
    ...(Platform.OS === 'web' ? ({ cursor: 'not-allowed' } as any) : {}),
  },
  labelIdle: {
    fontWeight: '500',
  },
  labelActive: {
    fontWeight: '600',
  },
  fixedAffix: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collapsibleOuter: {
    minWidth: 0,
    flexShrink: 1,
  },
  collapsibleInner: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    overflow: 'hidden',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: theme.radii.full,
    flexShrink: 0,
  },
  metaText: {
    flexShrink: 0,
    opacity: 0.85,
  },
  countPill: {
    paddingHorizontal: 5,
    paddingVertical: 0,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  countPillIdle: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.border,
  },
  countText: {
    fontVariant: ['tabular-nums'],
  },
});
