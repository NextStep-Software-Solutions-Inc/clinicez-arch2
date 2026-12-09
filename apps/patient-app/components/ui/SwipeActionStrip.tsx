import React from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { ColorToken } from '../../constants/theme';
import { AppIcon, type IconName } from './Icon';
import ThemedText from './ThemedText';

export const SWIPE_ACTION_WIDTH = 72;
export const SWIPE_ACTION_ICON_SIZE = 18;
export const SWIPE_ACTION_GAP = 4;

export function getSwipeStripWidth(count: number): number {
  return Math.max(0, count) * SWIPE_ACTION_WIDTH;
}

export type SwipeActionTone = 'primary' | 'info' | 'neutral' | 'warning' | 'danger';

export interface SwipeActionItem {
  key: string;
  label: string;
  icon: IconName;
  tone: SwipeActionTone;
  accessibilityLabel?: string;
  onPress: () => void;
}

export interface SwipeActionStripProps {
  actions: SwipeActionItem[];
  side?: 'left' | 'right';
  onActionStart?: () => void;
}

function resolveToneColors(
  tone: SwipeActionTone,
  colors: ReturnType<typeof useAppTheme>['colors'],
): { bg: string; fg: ColorToken } {
  switch (tone) {
    case 'primary':
      return { bg: colors.primaryLight, fg: 'primaryText' };
    case 'info':
      return { bg: colors.infoBg, fg: 'infoText' };
    case 'warning':
      return { bg: colors.warningBg, fg: 'warningText' };
    case 'danger':
      return { bg: colors.emergencyBg, fg: 'emergencyText' };
    case 'neutral':
    default:
      return { bg: colors.surfaceSubtle, fg: 'textSecondary' };
  }
}

/**
 * Shared tonal editorial swipe-action strip used identically across Records,
 * Messages, and Notifications on native mobile and compact mobile web.
 */
export function SwipeActionStrip({
  actions,
  side = 'right',
  onActionStart,
}: SwipeActionStripProps) {
  const { colors } = useAppTheme();

  if (actions.length === 0) return null;

  return (
    <View style={styles.strip}>
      {actions.map((action, idx) => {
        const { bg, fg } = resolveToneColors(action.tone, colors);
        const showRightSeparator = side === 'right' && idx > 0;
        const showLeftSeparator = side === 'left' && idx < actions.length - 1;

        return (
          <Pressable
            key={action.key}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            onPress={(e: any) => {
              e?.stopPropagation?.();
              onActionStart?.();
              action.onPress();
            }}
            style={({ pressed }: { pressed: boolean }) => [
              styles.actionTile,
              {
                backgroundColor: bg,
                opacity: pressed ? 0.82 : 1,
                borderLeftWidth: showRightSeparator ? StyleSheet.hairlineWidth : 0,
                borderRightWidth: showLeftSeparator ? StyleSheet.hairlineWidth : 0,
                borderColor: colors.borderLight,
              },
              Platform.OS === 'web'
                ? ({ cursor: 'pointer' } as unknown as ViewStyle)
                : null,
            ]}
          >
            <AppIcon
              name={action.icon}
              size={SWIPE_ACTION_ICON_SIZE}
              color={fg}
              strokeWidth={1.85}
            />
            <ThemedText variant="captionMedium" color={fg} numberOfLines={1}>
              {action.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

export default SwipeActionStrip;

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    height: '100%',
  },
  actionTile: {
    width: SWIPE_ACTION_WIDTH,
    height: '100%',
    borderRadius: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SWIPE_ACTION_GAP,
    paddingHorizontal: 6,
  },
});
