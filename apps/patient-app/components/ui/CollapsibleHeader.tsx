import React, { memo, useMemo } from 'react';
import { Animated, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HEADER_REVEAL_SCROLL_END, HEADER_REVEAL_SCROLL_START } from '../home/HomeHeader';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import BackButton from './BackButton';
import ThemedText from './ThemedText';

export interface CollapsibleHeaderProps {
  scrollY: Animated.Value;
  title: string;
  subtitle?: string;
  onBackPress: () => void;
  backAccessibilityLabel?: string;
  right?: React.ReactNode;
  /** Scroll offset `[start, end]` over which compact title & header backdrop fade in. */
  revealRange?: readonly [number, number];
  alwaysShowTitle?: boolean;
  /** Float header transparently over a full-bleed top gradient/hero without reserving layout height. */
  overlay?: boolean;
  maxContentWidth?: number | null;
  horizontalPadding?: number;
}

/**
 * Seamless, shadowless sticky header shared by hero/detail screens across Web and Native.
 * Stays transparent at rest with only the circular outline BackButton, then smoothly fades in
 * the compact title, subtitle, and frosted canvas surface on scroll (zero bottom hairline).
 */
function CollapsibleHeaderComponent({
  scrollY,
  title,
  subtitle,
  onBackPress,
  backAccessibilityLabel = 'Go back',
  right,
  revealRange = [HEADER_REVEAL_SCROLL_START, HEADER_REVEAL_SCROLL_END],
  alwaysShowTitle = false,
  overlay = false,
  maxContentWidth = SCREEN_MAX_WIDTH.content,
  horizontalPadding,
}: CollapsibleHeaderProps) {
  const { colors, spacing, sizes, shadows } = useAppTheme();
  const layout = useScreenLayout();
  const insets = useSafeAreaInsets();
  const [startOffset, endOffset] = revealRange;

  const titleOpacity = useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [startOffset, endOffset],
        outputRange: [0, 1],
        extrapolate: 'clamp',
      }),
    [endOffset, scrollY, startOffset],
  );

  const titleTranslateY = useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [startOffset, endOffset],
        outputRange: [8, 0],
        extrapolate: 'clamp',
      }),
    [endOffset, scrollY, startOffset],
  );

  const headerBgOpacity = useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [Math.max(0, startOffset - 40), startOffset + 12],
        outputRange: [0, Platform.OS === 'web' ? 0.92 : 0.96],
        extrapolate: 'clamp',
      }),
    [scrollY, startOffset],
  );

  const verticalPad = spacing.sm + spacing.xxs;

  return (
    <View
      accessibilityRole="header"
      style={[
        overlay ? styles.overlayWrapper : styles.wrapper,
        {
          backgroundColor: overlay ? colors.transparent : colors.background,
          paddingHorizontal: horizontalPadding ?? layout.horizontalPadding,
          paddingTop: overlay ? insets.top + verticalPad : verticalPad,
          paddingBottom: verticalPad,
        },
      ]}
    >
      {overlay ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: colors.background,
              borderBottomWidth: sizes.borderWidth,
              borderBottomColor: colors.borderLight,
              opacity: headerBgOpacity,
            },
            Platform.OS === 'web'
              ? ({
                  backdropFilter: 'blur(12px)',
                  WebkitBackdropFilter: 'blur(12px)',
                } as unknown as ViewStyle)
              : null,
          ]}
        />
      ) : null}

      <View
        style={[
          styles.inner,
          maxContentWidth != null ? { maxWidth: maxContentWidth } : null,
          { gap: spacing.md },
        ]}
      >
        <BackButton
          accessibilityLabel={backAccessibilityLabel}
          onPress={onBackPress}
          style={overlay ? (shadows.sm as unknown as ViewStyle) : undefined}
        />

        <Animated.View
          pointerEvents="none"
          style={[
            styles.titleWrap,
            alwaysShowTitle
              ? { opacity: 1 }
              : {
                  opacity: titleOpacity,
                  transform: [{ translateY: titleTranslateY }],
                },
          ]}
        >
          <ThemedText variant="h3" truncate tooltip={false}>
            {title}
          </ThemedText>
          {subtitle ? (
            <ThemedText variant="caption" color="textMuted" truncate tooltip={false}>
              {subtitle}
            </ThemedText>
          ) : null}
        </Animated.View>

        {right ? <View style={[styles.rightSlot, { gap: spacing.sm }]}>{right}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    position: 'relative',
    zIndex: 10,
  },
  overlayWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
  },
  inner: {
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  rightSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
});

export const CollapsibleHeader = memo(CollapsibleHeaderComponent);
export default CollapsibleHeader;
