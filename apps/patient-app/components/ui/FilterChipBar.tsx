import React from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import ThemedText from './ThemedText';
import { buildWebTooltipProps, resolveUiTooltip } from './textUtils';

export interface FilterChipItem<T extends string = string> {
  key: T;
  label: string;
  count?: number;
  disabled?: boolean;
  tooltip?: string | false;
}

export type FilterChipBarSize = 'compact' | 'sm' | 'md';

export interface FilterChipBarProps<T extends string = string> {
  items: ReadonlyArray<FilterChipItem<T>>;
  selectedKey: T;
  onSelect: (key: T) => void;
  variant?: 'solid' | 'soft';
  /** Pill sizing preset. Defaults to `compact` on native mobile and `sm` on web. */
  size?: FilterChipBarSize;
  /** Render `(0)` when `count === 0`. Defaults to false (only renders count when > 0). */
  showZeroCount?: boolean;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

type InteractionState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

/**
 * Shared horizontally-scrollable filter chip strip used across Notifications,
 * Appointments, Health Records, and directory screens. Always single-line with
 * automatic Web hover tooltips on truncated items.
 */
export function FilterChipBar<T extends string = string>({
  items,
  selectedKey,
  onSelect,
  variant = 'solid',
  size,
  showZeroCount = false,
  style,
  contentContainerStyle,
}: FilterChipBarProps<T>) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const ringClearance = spacing.xs + spacing.xxs;
  const resolvedSize: FilterChipBarSize = size ?? (Platform.OS !== 'web' ? 'compact' : 'sm');
  const padH =
    resolvedSize === 'compact'
      ? spacing.md
      : spacing.md + spacing.xxs;
  const padV =
    resolvedSize === 'compact'
      ? spacing.xs
      : resolvedSize === 'md'
        ? spacing.sm
        : spacing.xs + spacing.xxs;
  const nativeHitSlop =
    Platform.OS !== 'web' && resolvedSize === 'compact'
      ? { top: spacing.sm, bottom: spacing.sm, left: spacing.xxs, right: spacing.xxs }
      : undefined;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      nestedScrollEnabled={true}
      overScrollMode="never"
      bounces={false}
      accessibilityRole="tablist"
      style={[
        styles.scroll,
        { marginVertical: -spacing.xs },
        !contentContainerStyle ? { marginHorizontal: -ringClearance } : null,
        style,
      ]}
      contentContainerStyle={[
        styles.row,
        {
          gap: spacing.sm,
          paddingVertical: ringClearance,
          paddingHorizontal: ringClearance,
        },
        contentContainerStyle,
      ]}
    >
      {items.map((item) => {
        const isActive = item.key === selectedKey;
        const isDisabled = Boolean(item.disabled);
        const hasCount =
          item.count !== undefined && (showZeroCount ? item.count >= 0 : item.count > 0);
        const displayLabel = hasCount ? `${item.label} (${item.count})` : item.label;

        const tooltipMeta = resolveUiTooltip({
          tooltip: item.tooltip,
          label: displayLabel,
          accessibilityLabel: displayLabel,
        });
        const webTooltipProps = buildWebTooltipProps({
          slot: 'filter-tab',
          tooltipText: tooltipMeta.tooltipText,
          triggerMode: tooltipMeta.triggerMode,
          truncate: true,
        });

        return (
          <Pressable
            key={item.key}
            disabled={isDisabled}
            hitSlop={nativeHitSlop}
            onPress={() => {
              if (!isDisabled) onSelect(item.key);
            }}
            accessibilityRole="tab"
            accessibilityLabel={displayLabel}
            accessibilityState={{ selected: isActive, disabled: isDisabled }}
            {...(Platform.OS === 'web'
              ? ({ 'aria-selected': isActive } as Record<string, unknown>)
              : {})}
            {...webTooltipProps}
            style={(state: InteractionState) => {
              const hovered = Boolean(state.hovered) && !isDisabled;
              const pressed = Boolean(state.pressed) && !isDisabled;
              const activeBg = variant === 'soft' ? colors.primarySubtle : colors.primary;
              const activeBorder = variant === 'soft' ? colors.primary : colors.primary;

              return [
                styles.chip,
                {
                  backgroundColor: isActive
                    ? activeBg
                    : pressed
                      ? colors.surfaceHighlight
                      : hovered
                        ? colors.surfaceSubtle
                        : colors.card,
                  borderColor: isActive
                    ? activeBorder
                    : pressed
                      ? colors.primary
                      : hovered
                        ? colors.borderDark
                        : colors.border,
                  borderWidth: sizes.borderWidth,
                  borderRadius: radii.full,
                  paddingHorizontal: padH,
                  paddingVertical: padV,
                  opacity: isDisabled ? 0.45 : 1,
                  transform: pressed ? [{ scale: 0.985 }] : undefined,
                },
                Platform.OS === 'web'
                  ? ({
                      cursor: isDisabled ? 'not-allowed' : 'pointer',
                      outlineStyle: 'none',
                      transition: 'background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease, transform 100ms ease',
                      ...(isActive
                        ? { boxShadow: `0 1px 4px ${colors.primaryLight}` }
                        : state.focused && !pressed && !isDisabled
                          ? { boxShadow: `0 0 0 3px ${colors.primaryLight}` }
                          : {}),
                    } as unknown as ViewStyle)
                  : null,
              ];
            }}
          >
            <ThemedText
              variant="smallBold"
              compact={resolvedSize === 'compact'}
              truncate
              tooltip={false}
              style={{ fontWeight: isActive ? '500' : '400' }}
              color={
                isActive
                  ? variant === 'soft'
                    ? 'primaryText'
                    : 'onPrimary'
                  : 'textSecondary'
              }
            >
              {displayLabel}
            </ThemedText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export default FilterChipBar;

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    maxWidth: '100%',
    minWidth: 0,
    overflow: 'hidden',
  },
});
