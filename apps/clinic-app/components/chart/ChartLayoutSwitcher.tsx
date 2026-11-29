import React from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import { theme } from '../../constants/theme';
import { motionDurations, motionEasings, webTransition } from '../../constants/motion';
import Icon from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { buildWebTooltipProps } from '../ui/textUtils';
import { CHART_LAYOUT_OPTIONS, type ChartLayoutMode } from './types';

interface ChartLayoutSwitcherProps {
  currentLayout: ChartLayoutMode;
  onSwitchLayout: (layout: ChartLayoutMode) => void;
  showLabels?: boolean;
}

export default function ChartLayoutSwitcher({
  currentLayout,
  onSwitchLayout,
  showLabels = false,
}: ChartLayoutSwitcherProps) {
  return (
    <View style={styles.container} accessibilityRole="toolbar" accessibilityLabel="Chart Layout Selector">
      {CHART_LAYOUT_OPTIONS.map((opt) => {
        const isActive = currentLayout === opt.id;
        return (
          <Pressable
            key={opt.id}
            onPress={() => onSwitchLayout(opt.id)}
            hitSlop={4}
            style={({ pressed, hovered }: any) => [
              styles.optionBtn,
              hovered && !isActive && styles.optionBtnHovered,
              isActive && styles.optionBtnActive,
              pressed && styles.optionBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={`Switch to ${opt.label}`}
            {...buildWebTooltipProps({
              slot: 'chart-layout-switcher',
              tooltipText: opt.label,
              triggerMode: 'always',
            })}
          >
            <Icon
              name={opt.icon}
              size={theme.sizes.iconSm}
              color={isActive ? theme.colors.primary : theme.colors.textMuted}
            />
            {showLabels ? (
              <ThemedText
                variant="caption"
                color={isActive ? theme.colors.primaryDark : theme.colors.textSecondary}
                style={styles.label}
              >
                {opt.shortLabel}
              </ThemedText>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    padding: 2,
    gap: 2,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  optionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.transparent,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          ...webTransition(
            ['background-color', 'border-color', 'box-shadow', 'transform'],
            motionDurations.fast,
            motionEasings.standard
          ),
        } as any)
      : null),
  },
  optionBtnHovered: {
    backgroundColor: theme.colors.surface,
  },
  optionBtnActive: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    ...theme.shadows.sm,
  },
  optionBtnPressed: {
    opacity: 0.75,
  },
  label: {
    marginLeft: theme.spacing.xs,
    fontWeight: '600',
  },
});
