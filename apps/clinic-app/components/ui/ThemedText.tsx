import React from 'react';
import { TextProps, StyleSheet, TextStyle } from 'react-native';
import { Text } from './Text';
import { theme } from '../../constants/theme';
import {
  buildWebTooltipProps,
  extractNodeText,
  resolveUiTooltip,
  SINGLE_LINE_TEXT_STYLE,
} from './textUtils';

export type TextVariant = keyof typeof theme.typography;

export interface ThemedTextProps extends TextProps {
  variant?: TextVariant;
  color?: string;
  /**
   * Enforces single-line non-wrapping truncation with an ellipsis (`numberOfLines={1}`)
   * and automatically registers the full text for hover tooltip display on Web when clipped.
   */
  truncate?: boolean;
  /**
   * Optional hover tooltip override on Web. Defaults to the extracted text whenever
   * `truncate` or `numberOfLines={1}` is enabled. Pass `false` to disable.
   */
  tooltip?: string | false;
}

export default function ThemedText({
  variant = 'body',
  color,
  truncate = false,
  tooltip,
  numberOfLines,
  ellipsizeMode,
  accessibilityLabel,
  style,
  children,
  ...rest
}: ThemedTextProps) {
  const variantStyle = theme.typography[variant] as TextStyle;
  const colorStyle = color ? { color } : {};
  const isSingleLine = truncate || numberOfLines === 1;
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
        nativeTitle: tooltipMeta.nativeTitle,
        triggerMode: tooltipMeta.triggerMode,
        truncate: isSingleLine,
      })
    : {};

  return (
    <Text
      accessibilityLabel={accessibilityLabel}
      numberOfLines={effectiveNumberOfLines}
      ellipsizeMode={effectiveEllipsize}
      {...webTooltipProps}
      style={[
        styles.default,
        variantStyle,
        colorStyle,
        isSingleLine && SINGLE_LINE_TEXT_STYLE,
        style,
      ]}
      {...rest}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  default: {
    color: theme.colors.text,
  },
});
