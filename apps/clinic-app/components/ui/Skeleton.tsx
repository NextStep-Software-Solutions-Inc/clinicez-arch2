import React, { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, View, ViewStyle, DimensionValue } from 'react-native';
import { theme } from '../../constants/theme';

export interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  style?: ViewStyle;
}

const SKELETON_STYLE_TAG_ID = 'clinicez-skeleton-shimmer-keyframes';

function ensureWebSkeletonKeyframes() {
  if (
    Platform.OS !== 'web' ||
    typeof document === 'undefined' ||
    typeof document.getElementById !== 'function' ||
    typeof document.createElement !== 'function'
  ) {
    return;
  }
  if (document.getElementById(SKELETON_STYLE_TAG_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = SKELETON_STYLE_TAG_ID;
  styleEl.textContent = `
    @keyframes clinicezSkeletonShimmer {
      0% { transform: translate3d(-100%, 0, 0); }
      100% { transform: translate3d(200%, 0, 0); }
    }
    [data-skeleton-shimmer="true"] {
      background-image: linear-gradient(90deg, transparent 0%, currentColor 50%, transparent 100%);
      animation: clinicezSkeletonShimmer 1.45s ease-in-out infinite;
      will-change: transform;
    }
    @media (prefers-reduced-motion: reduce) {
      [data-skeleton-shimmer="true"] {
        animation: none !important;
        opacity: 0 !important;
      }
    }
  `;
  document.head?.appendChild(styleEl);
}

/** Shimmering/pulsing placeholder block shown while real data loads. */
export function Skeleton({
  width = '100%',
  height = theme.spacing.lg,
  radius = theme.radii.sm,
  style,
}: SkeletonProps) {
  const opacity = useRef(
    typeof Animated?.Value === 'function' ? new Animated.Value(1) : null
  ).current;

  useEffect(() => {
    if (Platform.OS === 'web') {
      ensureWebSkeletonKeyframes();
      return;
    }
    if (!opacity || typeof Animated?.loop !== 'function') return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 800,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 800,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  if (Platform.OS === 'web') {
    return (
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Loading"
        style={[
          styles.webBase,
          { width, height, borderRadius: radius },
          style,
        ]}
      >
        <View
          {...({ dataSet: { skeletonShimmer: 'true' } } as Record<string, unknown>)}
          style={[
            styles.webShimmerBand,
            {
              color: theme.colors.surface,
              backgroundImage:
                'linear-gradient(90deg, transparent 0%, currentColor 50%, transparent 100%)',
              animation: 'clinicezSkeletonShimmer 1.45s ease-in-out infinite',
              willChange: 'transform',
            } as unknown as ViewStyle,
          ]}
        />
      </View>
    );
  }

  const AnimatedView = Animated?.View ?? View;

  return (
    <AnimatedView
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: theme.colors.skeletonBase,
          ...(opacity ? { opacity } : {}),
        },
        style,
      ]}
    />
  );
}

/** A stack of skeleton rows, e.g. for a loading list. */
export function SkeletonList({ rows = 4, rowHeight = theme.sizes.controlLg }: { rows?: number; rowHeight?: number }) {
  return (
    <View style={styles.list}>
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} height={rowHeight} radius={theme.radii.md} />
      ))}
    </View>
  );
}

/** Skeleton shaped like a StatCard. */
export function SkeletonStat({ style }: { style?: ViewStyle }) {
  return (
    <View style={[styles.stat, style]}>
      <Skeleton width="50%" height={theme.fontSizes.xs} />
      <Skeleton width="35%" height={theme.fontSizes['3xl']} radius={theme.radii.sm} />
      <Skeleton width="70%" height={theme.fontSizes.xs} />
    </View>
  );
}

const styles = StyleSheet.create({
  webBase: {
    backgroundColor: theme.colors.skeletonBase,
    overflow: 'hidden',
    position: 'relative',
  },
  webShimmerBand: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '60%',
    opacity: 0.55,
  },
  list: {
    gap: theme.spacing.sm,
  },
  stat: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    minWidth: 140,
    gap: theme.spacing.sm,
  },
});

export default Skeleton;
