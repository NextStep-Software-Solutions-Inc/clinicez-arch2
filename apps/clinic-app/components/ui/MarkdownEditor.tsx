import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type TextInputSelectionChangeEventData,
  type ViewStyle,
} from 'react-native';
import ThemedText from './ThemedText';
import { TextInput } from './Text';
import Button from './Button';
import Tabs, { type TabOption } from './Tabs';
import Icon, { IconSlot, type IconName } from './Icon';
import MarkdownText from './MarkdownText';
import { AnimatedChartPanel } from '../chart/chartMotion';
import { theme, subscribeActiveTheme } from '../../constants/theme';
import { useUiDensity } from '../../context/UiDensityContext';
import {
  applyMarkdownFormat,
  type MarkdownFormatAction,
  type TextSelectionRange,
} from '../../utils/markdown';

export type MarkdownEditorMode = 'write' | 'preview';

export interface MarkdownEditorProps {
  label?: string;
  labelTooltip?: string;
  labelTooltipAlign?: 'left' | 'right';
  required?: boolean;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  /** Shown inside Preview mode when the note is currently empty. */
  emptyPreviewText?: string;
  /** Shown when `editable={false}` or `disabled={true}` and the note is empty. */
  emptyReadOnlyText?: string;
  editable?: boolean;
  disabled?: boolean;
  error?: string;
  helperText?: string;
  /** Minimum height of the write/preview area (default `112`). */
  minHeight?: number;
  /** Compact mode trims inline-code button and uses tighter min-height defaults. */
  compact?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  containerStyle?: StyleProp<ViewStyle>;
  onFocus?: () => void;
  onBlur?: () => void;
}

interface ToolbarItem {
  action: MarkdownFormatAction;
  icon: IconName;
  label: string;
  tooltip: string;
  dividerBefore?: boolean;
  hideWhenCompact?: boolean;
}

const TOOLBAR_ITEMS: ReadonlyArray<ToolbarItem> = [
  { action: 'heading', icon: 'heading', label: 'Heading', tooltip: 'Heading (###)' },
  { action: 'bold', icon: 'bold', label: 'Bold', tooltip: 'Bold (Ctrl/Cmd+B)' },
  { action: 'italic', icon: 'italic', label: 'Italic', tooltip: 'Italic (Ctrl/Cmd+I)' },
  { action: 'strikethrough', icon: 'strikethrough', label: 'Strikethrough', tooltip: 'Strikethrough (Ctrl/Cmd+Shift+X)' },
  { action: 'bulletList', icon: 'list', label: 'Bullet list', tooltip: 'Bullet list', dividerBefore: true },
  { action: 'orderedList', icon: 'listOrdered', label: 'Numbered list', tooltip: 'Numbered list' },
  { action: 'checklist', icon: 'listTodo', label: 'Checklist', tooltip: 'Checklist' },
  { action: 'quote', icon: 'quote', label: 'Blockquote', tooltip: 'Blockquote', dividerBefore: true },
  { action: 'divider', icon: 'minus', label: 'Divider', tooltip: 'Horizontal divider' },
  { action: 'code', icon: 'code', label: 'Inline code', tooltip: 'Inline code', hideWhenCompact: true },
];

/**
 * Accessible clinical Markdown editor with clickable formatting controls and an inline
 * Write / Preview toggle built on canonical ClinicEZ primitives (`Button`, `Tabs`, `MarkdownText`).
 *
 * When `editable={false}` or `disabled={true}` (e.g. signed consultations), automatically
 * renders the formatted `MarkdownText` in a calm read-only surface instead of raw Markdown syntax.
 */
export default function MarkdownEditor({
  label,
  labelTooltip,
  labelTooltipAlign = 'left',
  required,
  value,
  onChangeText,
  placeholder,
  emptyPreviewText = 'Nothing to preview yet. Switch to Write to add formatted notes.',
  emptyReadOnlyText = 'No notes documented.',
  editable,
  disabled,
  error,
  helperText,
  minHeight,
  compact = false,
  accessibilityLabel,
  testID,
  containerStyle,
  onFocus,
  onBlur,
}: MarkdownEditorProps) {
  const { multiplier } = useUiDensity();
  const [, setThemeVersion] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeVersion((v) => v + 1)), []);

  const isEditable = disabled !== undefined ? !disabled : (editable ?? true);
  const resolvedMinHeight = Math.max(
    compact ? 72 : 96,
    Math.round((minHeight ?? (compact ? 84 : 112)) * multiplier)
  );

  const [mode, setMode] = useState<MarkdownEditorMode>('write');
  const [isFocused, setIsFocused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);
  const [containerWidth, setContainerWidth] = useState(480);
  const [toolsScrollMetrics, setToolsScrollMetrics] = useState({
    scrollX: 0,
    viewportWidth: 0,
    contentWidth: 0,
  });

  const handleContainerLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - containerWidth) > 2) {
      setContainerWidth(nextWidth);
    }
  }, [containerWidth]);

  const handleToolsViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth <= 0) return;
    setToolsScrollMetrics((prev) =>
      Math.abs(prev.viewportWidth - nextWidth) < 2 ? prev : { ...prev, viewportWidth: nextWidth }
    );
  }, []);

  const handleToolsContentSize = useCallback((width: number) => {
    const nextWidth = Math.round(width);
    if (nextWidth <= 0) return;
    setToolsScrollMetrics((prev) =>
      Math.abs(prev.contentWidth - nextWidth) < 2 ? prev : { ...prev, contentWidth: nextWidth }
    );
  }, []);

  const handleToolsScroll = useCallback((event: any) => {
    const nextX = Math.max(0, Math.round(event?.nativeEvent?.contentOffset?.x ?? 0));
    setToolsScrollMetrics((prev) =>
      Math.abs(prev.scrollX - nextX) < 2 ? prev : { ...prev, scrollX: nextX }
    );
  }, []);

  const canScrollToolsLeft = toolsScrollMetrics.scrollX > 4;
  const canScrollToolsRight =
    toolsScrollMetrics.contentWidth > toolsScrollMetrics.viewportWidth + 4 &&
    toolsScrollMetrics.contentWidth - toolsScrollMetrics.viewportWidth - toolsScrollMetrics.scrollX > 4;
  const toolsFadeMask =
    Platform.OS === 'web'
      ? canScrollToolsLeft && canScrollToolsRight
        ? 'linear-gradient(to right, transparent 0, black 20px, black calc(100% - 20px), transparent 100%)'
        : canScrollToolsRight
          ? 'linear-gradient(to right, black 0, black calc(100% - 20px), transparent 100%)'
          : canScrollToolsLeft
            ? 'linear-gradient(to right, transparent 0, black 20px, black 100%)'
            : undefined
      : undefined;
  const toolsFadeStyle = toolsFadeMask
    ? ({ maskImage: toolsFadeMask, WebkitMaskImage: toolsFadeMask } as Record<string, unknown>)
    : null;

  const isCompactModeTabs = containerWidth > 0 && containerWidth < 390;

  const inputRef = useRef<any>(null);
  const selectionRef = useRef<TextSelectionRange>({
    start: (value || '').length,
    end: (value || '').length,
  });

  // Reset to write mode cleanly if editor toggles read-only -> editable
  useEffect(() => {
    if (!isEditable) {
      setIsFocused(false);
      setMode('write');
    }
  }, [isEditable]);

  const readLiveSelection = useCallback((): TextSelectionRange => {
    const safeValue = value || '';
    const node = inputRef.current;
    if (
      Platform.OS === 'web' &&
      node &&
      typeof node.selectionStart === 'number' &&
      typeof node.selectionEnd === 'number'
    ) {
      return {
        start: Math.min(node.selectionStart, safeValue.length),
        end: Math.min(node.selectionEnd, safeValue.length),
      };
    }
    return {
      start: Math.min(selectionRef.current.start, safeValue.length),
      end: Math.min(selectionRef.current.end, safeValue.length),
    };
  }, [value]);

  const handleFormat = useCallback(
    (action: MarkdownFormatAction) => {
      if (!isEditable) return;
      const safeValue = value || '';
      const currentSelection = readLiveSelection();
      const result = applyMarkdownFormat(safeValue, currentSelection, action);
      selectionRef.current = result.selection;
      onChangeText(result.value);

      if (mode !== 'write') {
        setMode('write');
      }

      const restoreSelection = () => {
        const node = inputRef.current;
        if (!node) return;
        if (typeof node.focus === 'function') {
          node.focus();
        }
        if (Platform.OS === 'web' && typeof node.setSelectionRange === 'function') {
          try {
            node.setSelectionRange(result.selection.start, result.selection.end);
          } catch {
            // Ignore in non-standard web mocks
          }
        } else if (typeof node.setNativeProps === 'function') {
          node.setNativeProps({ selection: result.selection });
        }
      };

      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(restoreSelection);
      } else {
        restoreSelection();
      }
    },
    [isEditable, mode, onChangeText, readLiveSelection, value]
  );

  const handleSelectionChange = useCallback(
    (e: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => {
      const sel = e?.nativeEvent?.selection;
      if (sel && typeof sel.start === 'number' && typeof sel.end === 'number') {
        selectionRef.current = { start: sel.start, end: sel.end };
      }
    },
    []
  );

  const handleWebKeyDown = useCallback(
    (e: any) => {
      if (!isEditable || Platform.OS !== 'web') return;
      const nativeEvent = e?.nativeEvent ?? e;
      if (!nativeEvent) return;
      const hasPrimaryMod = Boolean(nativeEvent.metaKey || nativeEvent.ctrlKey) && !nativeEvent.altKey;
      if (!hasPrimaryMod) return;

      const key = String(nativeEvent.key || '').toLowerCase();
      if (key === 'b' && !nativeEvent.shiftKey) {
        e.preventDefault?.();
        nativeEvent.preventDefault?.();
        handleFormat('bold');
      } else if (key === 'i' && !nativeEvent.shiftKey) {
        e.preventDefault?.();
        nativeEvent.preventDefault?.();
        handleFormat('italic');
      } else if (key === 'x' && nativeEvent.shiftKey) {
        e.preventDefault?.();
        nativeEvent.preventDefault?.();
        handleFormat('strikethrough');
      }
    },
    [handleFormat, isEditable]
  );

  const modeTabs: ReadonlyArray<TabOption<MarkdownEditorMode>> = [
    {
      value: 'write',
      label: 'Write',
      icon: 'edit',
      iconOnly: isCompactModeTabs,
      tooltip: 'Write',
      testID: testID ? `${testID}-tab-write` : undefined,
    },
    {
      value: 'preview',
      label: 'Preview',
      icon: 'eye',
      iconOnly: isCompactModeTabs,
      tooltip: 'Preview',
      testID: testID ? `${testID}-tab-preview` : undefined,
    },
  ];

  const visibleToolbarItems = compact
    ? TOOLBAR_ITEMS.filter((item) => !item.hideWhenCompact)
    : TOOLBAR_ITEMS;

  const renderLabel = () => {
    if (!label) return null;
    if (labelTooltip) {
      return (
        <View style={styles.labelRow}>
          <ThemedText variant="caption" color={theme.colors.textSecondary} style={[styles.labelInline, styles.labelMedium]}>
            {label}
            {required ? <ThemedText variant="caption" color={theme.colors.emergency}> *</ThemedText> : null}
          </ThemedText>
          <View style={styles.tooltipAnchor}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labelTooltip}
              hitSlop={theme.spacing.xs}
              onPress={() => setShowTooltip((prev) => !prev)}
              onFocus={() => setShowTooltip(true)}
              onBlur={() => setShowTooltip(false)}
              {...({
                onHoverIn: () => setShowTooltip(true),
                onHoverOut: () => setShowTooltip(false),
                onMouseEnter: () => setShowTooltip(true),
                onMouseLeave: () => setShowTooltip(false),
              } as Record<string, unknown>)}
              style={styles.tooltipTrigger}
            >
              <IconSlot
                value="helpCircle"
                size={theme.fontSizes.sm}
                color={showTooltip ? theme.colors.primary : theme.colors.textMuted}
              />
            </Pressable>
            {showTooltip ? (
              <View
                pointerEvents="none"
                style={[
                  styles.tooltipPopover,
                  labelTooltipAlign === 'right' ? styles.tooltipPopoverRight : styles.tooltipPopoverLeft,
                ]}
              >
                <ThemedText variant="caption" color={theme.colors.tooltipText}>
                  {labelTooltip}
                </ThemedText>
              </View>
            ) : null}
          </View>
        </View>
      );
    }

    return (
      <ThemedText variant="caption" color={theme.colors.textSecondary} style={[styles.label, styles.labelMedium]}>
        {label}
        {required ? <ThemedText variant="caption" color={theme.colors.emergency}> *</ThemedText> : null}
      </ThemedText>
    );
  };

  return (
    <View
      testID={testID ? `${testID}-container` : undefined}
      onLayout={handleContainerLayout}
      style={[styles.container, showTooltip ? styles.containerTooltipActive : null, containerStyle]}
    >
      {renderLabel()}

      {!isEditable ? (
        <View
          testID={testID ? `${testID}-readonly` : undefined}
          accessibilityLabel={accessibilityLabel || label}
          style={[styles.readOnlySurface, { minHeight: Math.min(resolvedMinHeight, 64) }]}
        >
          <MarkdownText emptyText={emptyReadOnlyText}>{value}</MarkdownText>
        </View>
      ) : (
        <View
          {...({
            onMouseEnter: () => setIsHovered(true),
            onMouseLeave: () => setIsHovered(false),
          } as Record<string, unknown>)}
          style={[
            styles.frame,
            isHovered && !isFocused && !error ? styles.frameHovered : null,
            isFocused && styles.frameFocused,
            error ? styles.frameError : null,
          ]}
        >
          {/* Unified Toolbar + Live Write/Preview Toggle */}
          <View
            testID={testID ? `${testID}-toolbar` : undefined}
            style={styles.toolbar}
          >
            {mode === 'write' ? (
              <View
                onLayout={handleToolsViewportLayout}
                style={[styles.toolsViewport, toolsFadeStyle]}
              >
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="always"
                  onScroll={handleToolsScroll}
                  onContentSizeChange={handleToolsContentSize}
                  scrollEventThrottle={16}
                  style={styles.toolsScroll}
                  contentContainerStyle={styles.toolsRow}
                >
                  {visibleToolbarItems.map((item) => (
                    <React.Fragment key={item.action}>
                      {item.dividerBefore ? <View style={styles.toolDivider} /> : null}
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={item.icon}
                        iconOnly
                        tooltip={item.tooltip}
                        accessibilityLabel={`${item.label}${accessibilityLabel ? ` (${accessibilityLabel})` : ''}`}
                        testID={testID ? `${testID}-btn-${item.action}` : undefined}
                        onPress={() => handleFormat(item.action)}
                        {...(Platform.OS === 'web'
                          ? ({
                              onMouseDown: (e: any) => {
                                e?.preventDefault?.();
                              },
                            } as Record<string, unknown>)
                          : null)}
                        style={styles.toolButton}
                      />
                    </React.Fragment>
                  ))}
                </ScrollView>
              </View>
            ) : (
              <View style={styles.previewModeBanner}>
                <Icon name="eye" size={theme.sizes.iconSm - 2} color={theme.colors.primary} />
                <ThemedText variant="caption" color={theme.colors.textSecondary} truncate>
                  Formatted preview
                </ThemedText>
              </View>
            )}

            <View style={styles.toolsModeDivider} />
            <View style={styles.modeToggleWrap}>
              <Tabs
                variant="segmented"
                size="sm"
                options={modeTabs}
                value={mode}
                onChange={setMode}
                accessibilityLabel={
                  accessibilityLabel ? `${accessibilityLabel} mode` : 'Editor mode'
                }
              />
            </View>
          </View>

          {/* Body: Write textarea OR Live Formatted Preview */}
          {mode === 'write' ? (
            <TextInput
              ref={inputRef}
              testID={testID}
              multiline
              editable={isEditable}
              accessibilityLabel={accessibilityLabel || label}
              placeholder={placeholder}
              placeholderTextColor={theme.colors.textLight}
              value={value}
              onChangeText={onChangeText}
              onSelectionChange={handleSelectionChange}
              onFocus={() => {
                setIsFocused(true);
                onFocus?.();
              }}
              onBlur={() => {
                setIsFocused(false);
                onBlur?.();
              }}
              textAlignVertical="top"
              style={[styles.textInput, { minHeight: resolvedMinHeight }]}
              {...(Platform.OS === 'web'
                ? ({ onKeyDown: handleWebKeyDown } as Record<string, unknown>)
                : null)}
            />
          ) : (
            <AnimatedChartPanel
              key="markdown-preview"
              testID={testID ? `${testID}-preview` : undefined}
              style={[styles.previewSurface, { minHeight: resolvedMinHeight }]}
            >
              <MarkdownText emptyText={emptyPreviewText}>{value}</MarkdownText>
            </AnimatedChartPanel>
          )}
        </View>
      )}

      {error ? (
        <View style={styles.feedbackRow}>
          <IconSlot value="alertCircle" size={theme.fontSizes.xs} color={theme.colors.emergency} />
          <ThemedText variant="caption" color={theme.colors.emergency}>
            {error}
          </ThemedText>
        </View>
      ) : helperText ? (
        <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.feedback}>
          {helperText}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.xs,
    width: '100%',
  },
  containerTooltipActive: {
    zIndex: 60,
  },
  label: {
    marginBottom: 2,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginBottom: 2,
    zIndex: 60,
  },
  labelInline: {
    flexShrink: 1,
  },
  labelMedium: {
    fontWeight: '500',
  },
  tooltipAnchor: {
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  tooltipTrigger: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 1,
  },
  tooltipPopover: {
    position: 'absolute',
    bottom: '100%',
    marginBottom: theme.spacing.xs,
    width: 248,
    backgroundColor: theme.colors.tooltipBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.tooltipBorder,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    zIndex: 80,
    ...theme.shadows.md,
  },
  tooltipPopoverLeft: {
    left: 0,
  },
  tooltipPopoverRight: {
    right: 0,
  },
  frame: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          transition: 'border-color 140ms ease, box-shadow 140ms ease',
        } as Record<string, unknown>)
      : null),
  },
  frameHovered: {
    borderColor: theme.colors.borderDark,
  },
  frameFocused: {
    borderColor: theme.colors.primary,
    ...theme.shadows.brandSubtle,
  },
  frameError: {
    borderColor: theme.colors.emergency,
  },
  readOnlySurface: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceMuted,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm + 2,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs + 2,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceMuted,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    minHeight: theme.sizes.controlMd,
    flexWrap: 'nowrap',
  },
  toolsViewport: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  toolsScroll: {
    width: '100%',
  },
  toolsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
    paddingRight: theme.spacing.xs,
  },
  toolsModeDivider: {
    width: theme.sizes.borderWidth,
    height: theme.sizes.iconMd,
    backgroundColor: theme.colors.borderLight,
    flexShrink: 0,
  },
  toolButton: {
    borderRadius: theme.radii.sm,
  },
  toolDivider: {
    width: theme.sizes.borderWidth,
    height: theme.sizes.iconSm,
    backgroundColor: theme.colors.border,
    marginHorizontal: 3,
  },
  previewModeBanner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs + 2,
    paddingHorizontal: theme.spacing.xs,
    minHeight: theme.sizes.controlSm - 4,
    minWidth: 0,
  },
  modeToggleWrap: {
    flexShrink: 0,
  },
  textInput: {
    ...theme.typography.body,
    color: theme.colors.text,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm + 2,
    backgroundColor: theme.colors.surface,
    ...(Platform.OS === 'web'
      ? ({
          outlineStyle: 'none',
          resize: 'vertical',
        } as Record<string, unknown>)
      : null),
  },
  previewSurface: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm + 2,
    backgroundColor: theme.colors.surface,
  },
  feedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginTop: 2,
  },
  feedback: {
    marginTop: 2,
  },
});
