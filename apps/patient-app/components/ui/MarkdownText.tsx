import React, { useMemo } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import {
  isSafeMarkdownUrl,
  parseMarkdown,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from '@shared/safe';
import { Text } from './Text';
import ThemedText from './ThemedText';
import { AppIcon } from './Icon';
import { useAppTheme } from '../../contexts/ThemeContext';
import { lightTheme, type AppTheme, type ColorToken } from '../../constants/theme';

function openSafeMarkdownUrl(href: string) {
  if (!isSafeMarkdownUrl(href)) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    // Lazy lookup avoids top-level `Linking` named import from react-native in unit test mocks.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native');
    rn?.Linking?.openURL?.(href)?.catch?.(() => {});
  } catch {
    // Ignore when Linking is unavailable
  }
}

export interface MarkdownTextProps {
  children?: string | null;
  /** Base typography scale: `body` (14px) or `small` (13px). */
  size?: 'body' | 'small';
  /** Optional fallback copy rendered in muted italic when content is empty. */
  emptyText?: string;
  /** Optional semantic colour token or explicit colour value (defaults to `text`). */
  color?: ColorToken | ColorValue;
  /** Tighter vertical rhythm for compact cards, detail rows, and modals. */
  compact?: boolean;
  /** Optional base text style override (e.g. semibold diagnosis display). */
  textStyle?: StyleProp<TextStyle>;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

type MarkdownStyles = ReturnType<typeof createStyles>;

function createStyles(theme: AppTheme) {
  return StyleSheet.create({
    root: {
      gap: theme.spacing.sm,
      minWidth: 0,
    },
    rootCompact: {
      gap: theme.spacing.xs + theme.spacing.xxs,
    },
    emptyText: {
      fontStyle: 'italic',
    },
    baseBody: {
      ...theme.typography.body,
      color: theme.colors.text,
    },
    baseSmall: {
      ...theme.typography.small,
      color: theme.colors.text,
    },
    headingBlockProminent: {
      paddingBottom: theme.spacing.xs,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
      marginTop: theme.spacing.xs,
    },
    headingBlock: {
      marginTop: theme.spacing.xs,
    },
    h1: {
      ...theme.typography.title,
      fontWeight: '700',
      color: theme.colors.text,
    },
    h2: {
      ...theme.typography.h3,
      fontWeight: '700',
      color: theme.colors.text,
    },
    h3: {
      ...theme.typography.bodyBold,
      color: theme.colors.primaryText,
    },
    h4: {
      ...theme.typography.smallBold,
      color: theme.colors.textSecondary,
    },
    bold: {
      fontWeight: '700',
    },
    italic: {
      fontStyle: 'italic',
    },
    boldItalic: {
      fontWeight: '700',
      fontStyle: 'italic',
    },
    strikethrough: {
      textDecorationLine: 'line-through',
      color: theme.colors.textMuted,
    },
    inlineCode: {
      fontFamily: theme.fonts.mono['500'],
      fontSize: theme.fontSizes.sm,
      backgroundColor: theme.colors.surfaceSubtle,
      color: theme.colors.primaryText,
      paddingHorizontal: theme.spacing.xs,
      borderRadius: theme.radii.sm,
    },
    link: {
      color: theme.colors.primary,
      textDecorationLine: 'underline',
      fontWeight: '500',
    },
    listBlock: {
      gap: theme.spacing.xs + theme.spacing.xxs,
    },
    listBlockCompact: {
      gap: theme.spacing.xs,
    },
    listRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: theme.spacing.sm,
    },
    listMarkerSlot: {
      minWidth: theme.spacing.md,
      paddingTop: theme.spacing.xxs,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    bulletDot: {
      width: 6,
      height: 6,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.primary,
      marginTop: theme.spacing.xs + 1,
    },
    bulletDotNested: {
      backgroundColor: theme.colors.transparent,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primary,
    },
    orderedMarker: {
      fontWeight: '600',
      color: theme.colors.primaryText,
      textAlign: 'right',
      minWidth: theme.spacing.md,
    },
    checkboxBox: {
      width: theme.sizes.iconSm,
      height: theme.sizes.iconSm,
      borderRadius: theme.radii.xs,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.borderDark,
      backgroundColor: theme.colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },
    checkboxBoxChecked: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    listContentCol: {
      flex: 1,
      minWidth: 0,
    },
    checkedItemText: {
      textDecorationLine: 'line-through',
      color: theme.colors.textMuted,
    },
    blockquote: {
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.primaryBorder,
      backgroundColor: theme.colors.surfaceMuted,
      paddingVertical: theme.spacing.xs + theme.spacing.xxs,
      paddingHorizontal: theme.spacing.md,
      borderRadius: theme.radii.sm,
      gap: theme.spacing.xs,
    },
    blockquoteText: {
      color: theme.colors.textSecondary,
      fontStyle: 'italic',
    },
    codeBlock: {
      backgroundColor: theme.colors.surfaceSubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      paddingVertical: theme.spacing.sm,
      paddingHorizontal: theme.spacing.md,
    },
    codeBlockText: {
      ...theme.typography.code,
      color: theme.colors.text,
    },
    hr: {
      height: theme.sizes.borderWidth,
      backgroundColor: theme.colors.border,
      marginVertical: theme.spacing.xs,
      width: '100%',
    },
    tableScroll: {
      flexGrow: 0,
      maxWidth: '100%',
    },
    table: {
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      overflow: 'hidden',
    },
    tableHeaderRow: {
      flexDirection: 'row',
      backgroundColor: theme.colors.surfaceMuted,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
    },
    tableRow: {
      flexDirection: 'row',
      backgroundColor: theme.colors.surface,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
    },
    tableRowAlt: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    tableCell: {
      minWidth: 96,
      paddingVertical: theme.spacing.xs + theme.spacing.xxs,
      paddingHorizontal: theme.spacing.sm + theme.spacing.xxs,
      justifyContent: 'center',
    },
    tableCellBorderRight: {
      borderRightWidth: theme.sizes.borderWidth,
      borderRightColor: theme.colors.borderLight,
    },
    tableHeaderText: {
      ...theme.typography.captionBold,
      color: theme.colors.textSecondary,
    },
    tableCellText: {
      ...theme.typography.small,
      color: theme.colors.text,
    },
    alignLeft: {
      textAlign: 'left',
    },
    alignCenter: {
      textAlign: 'center',
    },
    alignRight: {
      textAlign: 'right',
    },
  });
}

function renderInlineNodes(
  nodes: MarkdownInlineNode[],
  baseTextStyle: StyleProp<TextStyle>,
  styles: MarkdownStyles,
  keyPrefix: string,
): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.text}</React.Fragment>;

      case 'bold':
        return (
          <Text key={key} style={[baseTextStyle, styles.bold]}>
            {renderInlineNodes(node.children, [baseTextStyle, styles.bold], styles, key)}
          </Text>
        );

      case 'italic':
        return (
          <Text key={key} style={[baseTextStyle, styles.italic]}>
            {renderInlineNodes(node.children, [baseTextStyle, styles.italic], styles, key)}
          </Text>
        );

      case 'boldItalic':
        return (
          <Text key={key} style={[baseTextStyle, styles.boldItalic]}>
            {renderInlineNodes(node.children, [baseTextStyle, styles.boldItalic], styles, key)}
          </Text>
        );

      case 'strikethrough':
        return (
          <Text key={key} style={[baseTextStyle, styles.strikethrough]}>
            {renderInlineNodes(node.children, [baseTextStyle, styles.strikethrough], styles, key)}
          </Text>
        );

      case 'code':
        return (
          <Text key={key} style={[baseTextStyle, styles.inlineCode]}>
            {node.text}
          </Text>
        );

      case 'link':
        return (
          <Text
            key={key}
            accessibilityRole="link"
            style={[baseTextStyle, styles.link]}
            onPress={() => openSafeMarkdownUrl(node.href)}
          >
            {node.label}
          </Text>
        );
    }
  });
}

function renderBlock(
  block: MarkdownBlockNode,
  key: string,
  baseTextStyle: StyleProp<TextStyle>,
  styles: MarkdownStyles,
  theme: AppTheme,
  compact: boolean,
): React.ReactNode {
  switch (block.type) {
    case 'heading': {
      const headingStyle =
        block.level === 1
          ? styles.h1
          : block.level === 2
            ? styles.h2
            : block.level === 3
              ? styles.h3
              : styles.h4;
      return (
        <View
          key={key}
          style={block.level <= 2 ? styles.headingBlockProminent : styles.headingBlock}
        >
          <Text accessibilityRole="header" style={headingStyle}>
            {renderInlineNodes(block.children, headingStyle, styles, key)}
          </Text>
        </View>
      );
    }

    case 'paragraph':
      return (
        <Text key={key} style={baseTextStyle}>
          {block.lines.map((lineNodes, lineIdx) => (
            <React.Fragment key={`${key}-l-${lineIdx}`}>
              {lineIdx > 0 ? '\n' : null}
              {renderInlineNodes(lineNodes, baseTextStyle, styles, `${key}-l-${lineIdx}`)}
            </React.Fragment>
          ))}
        </Text>
      );

    case 'list': {
      let orderedCounter = block.start;
      return (
        <View key={key} style={[styles.listBlock, compact && styles.listBlockCompact]}>
          {block.items.map((item, itemIdx) => {
            const itemKey = `${key}-i-${itemIdx}`;
            const indentStyle =
              item.indent > 0 ? { marginLeft: item.indent * theme.spacing.md } : null;
            const markerNumber = block.ordered ? orderedCounter++ : null;
            const isCheckedTask = item.checked === true;
            const isTask = item.checked !== undefined;

            return (
              <View key={itemKey} style={[styles.listRow, indentStyle]}>
                <View style={styles.listMarkerSlot}>
                  {isTask ? (
                    <View
                      style={[
                        styles.checkboxBox,
                        isCheckedTask && styles.checkboxBoxChecked,
                      ]}
                    >
                      {isCheckedTask ? (
                        <AppIcon
                          name="check"
                          size={theme.fontSizes.xs}
                          color="onPrimary"
                          strokeWidth={2.5}
                        />
                      ) : null}
                    </View>
                  ) : block.ordered ? (
                    <Text style={[baseTextStyle, styles.orderedMarker]}>
                      {markerNumber}.
                    </Text>
                  ) : (
                    <View
                      style={[
                        styles.bulletDot,
                        item.indent > 0 && styles.bulletDotNested,
                      ]}
                    />
                  )}
                </View>

                <View style={styles.listContentCol}>
                  <Text
                    style={[
                      baseTextStyle,
                      isCheckedTask && styles.checkedItemText,
                    ]}
                  >
                    {renderInlineNodes(
                      item.children,
                      isCheckedTask ? [baseTextStyle, styles.checkedItemText] : baseTextStyle,
                      styles,
                      itemKey,
                    )}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      );
    }

    case 'blockquote':
      return (
        <View key={key} style={styles.blockquote}>
          {block.blocks.map((inner, innerIdx) =>
            renderBlock(
              inner,
              `${key}-bq-${innerIdx}`,
              [baseTextStyle, styles.blockquoteText],
              styles,
              theme,
              true,
            ),
          )}
        </View>
      );

    case 'codeBlock':
      return (
        <View key={key} style={styles.codeBlock}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text style={styles.codeBlockText}>{block.code}</Text>
          </ScrollView>
        </View>
      );

    case 'hr':
      return <View key={key} style={styles.hr} />;

    case 'table':
      return (
        <ScrollView
          key={key}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tableScroll}
        >
          <View style={styles.table}>
            <View style={styles.tableHeaderRow}>
              {block.headers.map((headerCell, colIdx) => {
                const align = block.alignments[colIdx] ?? 'left';
                const alignStyle =
                  align === 'center'
                    ? styles.alignCenter
                    : align === 'right'
                      ? styles.alignRight
                      : styles.alignLeft;
                return (
                  <View
                    key={`${key}-th-${colIdx}`}
                    style={[
                      styles.tableCell,
                      colIdx < block.headers.length - 1 && styles.tableCellBorderRight,
                    ]}
                  >
                    <Text style={[styles.tableHeaderText, alignStyle]}>
                      {renderInlineNodes(
                        headerCell,
                        styles.tableHeaderText,
                        styles,
                        `${key}-th-${colIdx}`,
                      )}
                    </Text>
                  </View>
                );
              })}
            </View>
            {block.rows.map((row, rowIdx) => (
              <View
                key={`${key}-tr-${rowIdx}`}
                style={[styles.tableRow, rowIdx % 2 === 1 && styles.tableRowAlt]}
              >
                {row.map((cell, colIdx) => {
                  const align = block.alignments[colIdx] ?? 'left';
                  const alignStyle =
                    align === 'center'
                      ? styles.alignCenter
                      : align === 'right'
                        ? styles.alignRight
                        : styles.alignLeft;
                  return (
                    <View
                      key={`${key}-td-${rowIdx}-${colIdx}`}
                      style={[
                        styles.tableCell,
                        colIdx < row.length - 1 && styles.tableCellBorderRight,
                      ]}
                    >
                      <Text style={[styles.tableCellText, alignStyle]}>
                        {renderInlineNodes(
                          cell,
                          styles.tableCellText,
                          styles,
                          `${key}-td-${rowIdx}-${colIdx}`,
                        )}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      );
  }
}

/**
 * Cross-platform (Web / iOS / Android) clinical Markdown renderer powered by `@shared/safe`
 * and built exclusively on Patient App semantic design tokens (`useAppTheme`).
 * Safe by construction: zero raw HTML execution, safe URL scheme allowlist only.
 */
function resolveTheme(raw: Partial<AppTheme> | undefined): AppTheme {
  return {
    ...lightTheme,
    ...raw,
    colors: { ...lightTheme.colors, ...(raw?.colors ?? {}) },
    spacing: { ...lightTheme.spacing, ...(raw?.spacing ?? {}) },
    radii: { ...lightTheme.radii, ...(raw?.radii ?? {}) },
    sizes: { ...lightTheme.sizes, ...(raw?.sizes ?? {}) },
    fonts: raw?.fonts ?? lightTheme.fonts,
    fontSizes: raw?.fontSizes ?? lightTheme.fontSizes,
    typography: { ...lightTheme.typography, ...(raw?.typography ?? {}) },
  };
}

export function MarkdownText({
  children,
  size = 'body',
  emptyText,
  color,
  compact = false,
  textStyle,
  style,
  testID,
}: MarkdownTextProps) {
  const rawTheme = useAppTheme();
  const theme = useMemo(() => resolveTheme(rawTheme), [rawTheme]);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const source = typeof children === 'string' ? children : '';
  const blocks = useMemo(() => parseMarkdown(source), [source]);

  if (blocks.length === 0) {
    if (!emptyText) return null;
    return (
      <ThemedText
        testID={testID}
        variant={size === 'small' ? 'small' : 'body'}
        color="textMuted"
        style={[styles.emptyText, textStyle, style as StyleProp<TextStyle>]}
      >
        {emptyText}
      </ThemedText>
    );
  }

  const tokens = theme.colors as Record<string, string>;
  const resolvedColor =
    typeof color === 'string' && color in tokens ? tokens[color] : color;

  const baseTextStyle: StyleProp<TextStyle> = [
    size === 'small' ? styles.baseSmall : styles.baseBody,
    resolvedColor ? { color: resolvedColor } : null,
    textStyle,
  ];

  return (
    <View testID={testID} style={[styles.root, compact && styles.rootCompact, style]}>
      {blocks.map((block, idx) =>
        renderBlock(block, `md-b-${idx}`, baseTextStyle, styles, theme, compact),
      )}
    </View>
  );
}

export default MarkdownText;
