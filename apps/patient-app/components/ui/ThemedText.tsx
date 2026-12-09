import React, { forwardRef } from 'react';
import { Platform, Text as RNText, type ColorValue, type TextProps } from 'react-native';
import { type TypographyVariant } from '@clinicez/design-tokens';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { scaleTextStyle, type ColorToken } from '../../constants/theme';
import { applyFontFamily } from '../../constants/fonts';
import {
  buildWebTooltipProps,
  extractNodeText,
  resolveUiTooltip,
  SINGLE_LINE_TEXT_STYLE,
} from './textUtils';

export type ThemedTextProps = TextProps & {
  /** Typography preset (size / weight / line height). Defaults to `body`. */
  variant?: TypographyVariant;
  /** Force compact mobile scale (`compactTypography`) or standard scale (`typography`). Defaults to compact on native compact screens. */
  compact?: boolean;
  /** Semantic colour token (preferred) or an explicit colour value. Defaults to `text`. */
  color?: ColorToken | ColorValue;
  /**
   * Enforces single-line non-wrapping truncation with an ellipsis (`numberOfLines={1}`)
   * and automatically registers the full text for Web hover tooltips when clipped.
   */
  truncate?: boolean;
  /**
   * Hover tooltip override on Web. Defaults to the full extracted text when
   * `truncate` or `numberOfLines={1}` is enabled. Pass `false` to disable.
   */
  tooltip?: string | false;
  /** Optional Web tooltip placement override (`top` or `bottom`). */
  tooltipPlacement?: 'top' | 'bottom';
};

/**
 * Themed, token-driven text primitive (`@ui`). Resolves semantic colours, applies
 * Clinic EZ typography, and supports single-line ellipsis truncation with automatic
 * Web hover tooltips (`<GlobalUiTooltip />`).
 */
const ThemedText = forwardRef<RNText, ThemedTextProps>(function ThemedText(
  {
    variant,
    compact,
    color,
    truncate = false,
    tooltip,
    tooltipPlacement,
    numberOfLines,
    ellipsizeMode,
    accessibilityLabel,
    style,
    children,
    ...rest
  },
  ref,
) {
  const theme = useAppTheme();
  const { isCompact } = useBreakpoint();
  const useCompactScale = compact ?? (Platform.OS !== 'web' && isCompact);
  const tokens = theme.colors as Record<string, string>;
  const resolvedColor =
    typeof color === 'string' && color in tokens ? tokens[color] : (color ?? theme.colors.text);

  const isSingleLine = Boolean(truncate || numberOfLines === 1);
  const effectiveNumberOfLines = truncate ? 1 : numberOfLines;
  const effectiveEllipsize = ellipsizeMode ?? (isSingleLine ? 'tail' : undefined);

  const shouldWireTooltip = isSingleLine || typeof tooltip === 'string';
  const tooltipMeta = shouldWireTooltip
    ? resolveUiTooltip({
        tooltip,
        label: extractNodeText(children),
        accessibilityLabel,
      })
    : null;

  const webTooltipProps = tooltipMeta
    ? buildWebTooltipProps({
        slot: 'text',
        tooltipText: tooltipMeta.tooltipText,
        triggerMode: tooltipMeta.triggerMode,
        truncate: isSingleLine,
        placement: tooltipPlacement,
      })
    : {};

  const scaleMultiplier = theme.textScaleMultiplier ?? 1;
  const scaledOverrideStyle = scaleTextStyle(style, scaleMultiplier);

  return (
    <RNText
      ref={ref}
      accessibilityLabel={accessibilityLabel}
      numberOfLines={effectiveNumberOfLines}
      ellipsizeMode={effectiveEllipsize}
      {...webTooltipProps}
      {...rest}
      style={applyFontFamily([
        variant ? (useCompactScale ? theme.compactTypography[variant] : theme.typography[variant]) : null,
        { color: resolvedColor },
        isSingleLine ? SINGLE_LINE_TEXT_STYLE : null,
        style,
        scaledOverrideStyle,
      ])}
    >
      {children}
    </RNText>
  );
});

export default ThemedText;
