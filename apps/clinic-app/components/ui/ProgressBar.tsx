import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as ReactNative from 'react-native';
import {
  Animated,
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { theme } from '../../constants/theme';

export type ProgressBarVariant = 'linear' | 'wavy' | 'shimmer';

export interface ProgressBarProps {
  /** Progress percentage from 0 to 100. */
  progress: number;
  /**
   * Visual variant:
   * - `linear` (default): crisp flat rounded progress bar
   * - `wavy`: Material 3 Expressive gentle sine-wave progress indicator while in progress
   *   (`0 < progress < 100`), automatically flattening to a calm straight line at 0% or 100%
   * - `shimmer`: crisp straight progress bar with a soft translucent light sweep while
   *   in progress (`0 < progress < 100`), resting still at 0% or 100%
   */
  variant?: ProgressBarVariant;
  color?: string;
  trackColor?: string;
  height?: number;
  /** Toggle motion when `variant` is `'wavy'` or `'shimmer'` (defaults to true). */
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const WAVE_PERIOD = 28;
const WAVE_AMPLITUDE = 2.6;
const WAVE_STROKE = 4;
const WAVE_VIEW_HEIGHT = 14;
const WAVE_STYLE_TAG_ID = 'clinicez-m3-progress-keyframes';

function ensureWebProgressKeyframes() {
  if (
    Platform.OS !== 'web' ||
    typeof document === 'undefined' ||
    typeof document.getElementById !== 'function' ||
    typeof document.createElement !== 'function' ||
    !document.head
  ) {
    return;
  }
  if (document.getElementById(WAVE_STYLE_TAG_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = WAVE_STYLE_TAG_ID;
  styleEl.textContent = `
    @keyframes clinicezWaveFlow {
      from { transform: translate3d(-${WAVE_PERIOD}px, 0, 0); }
      to { transform: translate3d(0px, 0, 0); }
    }
    @keyframes clinicezShimmerSweep {
      0% { transform: translate3d(-120%, 0, 0); }
      100% { transform: translate3d(320%, 0, 0); }
    }
    @media (prefers-reduced-motion: reduce) {
      [data-wave-flow="true"],
      [data-shimmer-flow="true"] { animation: none !important; transform: translate3d(0, 0, 0) !important; }
    }
  `;
  document.head?.appendChild(styleEl);
}

/**
 * Generates a smooth continuous sine wave SVG path extending one full period past
 * both ends so translating by `WAVE_PERIOD` loops seamlessly without any seam.
 */
function buildSineWavePath(widthPx: number, centerY: number): string {
  const safeWidth = Math.max(WAVE_PERIOD * 4, Math.ceil(widthPx) + WAVE_PERIOD * 2);
  const step = 2;
  const commands: string[] = [];
  for (let x = 0; x <= safeWidth; x += step) {
    const y = centerY + Math.sin((x / WAVE_PERIOD) * Math.PI * 2) * WAVE_AMPLITUDE;
    const roundedY = Math.round(y * 100) / 100;
    commands.push(x === 0 ? `M 0 ${roundedY}` : `L ${x} ${roundedY}`);
  }
  return commands.join(' ');
}

export default function ProgressBar({
  progress,
  variant = 'linear',
  color = theme.colors.primary,
  trackColor = theme.colors.surfaceHighlight,
  height = theme.spacing.sm,
  animated = true,
  style,
  testID,
}: ProgressBarProps) {
  const clampedProgress = Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0));
  const [measuredWidth, setMeasuredWidth] = useState(480);
  const nativeShift = useRef(new Animated.Value(-WAVE_PERIOD)).current;
  const nativeShimmer = useRef(new Animated.Value(0)).current;

  const isWavyActive = variant === 'wavy' && clampedProgress > 0 && clampedProgress < 100;
  const isShimmerActive = variant === 'shimmer' && clampedProgress > 0 && clampedProgress < 100;

  useEffect(() => {
    if ((!isWavyActive && !isShimmerActive) || !animated) return;
    if (Platform.OS === 'web') {
      ensureWebProgressKeyframes();
      return;
    }

    const rnEasing = (ReactNative as { Easing?: typeof ReactNative.Easing }).Easing;
    const linearEasing = rnEasing?.linear ?? ((t: number) => t);
    const easeInOut = rnEasing ? rnEasing.inOut(rnEasing.ease) : (t: number) => t;

    if (isWavyActive) {
      nativeShift.setValue(-WAVE_PERIOD);
      const loop = Animated.loop(
        Animated.timing(nativeShift, {
          toValue: 0,
          duration: 2000,
          easing: linearEasing,
          useNativeDriver: true,
        }),
      );
      loop.start();
      return () => {
        loop.stop();
      };
    }

    nativeShimmer.setValue(0);
    const shimmerLoop = Animated.loop(
      Animated.timing(nativeShimmer, {
        toValue: 1,
        duration: 2200,
        easing: easeInOut,
        useNativeDriver: true,
      }),
    );
    shimmerLoop.start();
    return () => {
      shimmerLoop.stop();
    };
  }, [isWavyActive, isShimmerActive, animated, nativeShift, nativeShimmer]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - measuredWidth) > 4) {
      setMeasuredWidth(nextWidth);
    }
  };

  const waveWidth = Math.max(WAVE_PERIOD * 4, measuredWidth + WAVE_PERIOD * 2);
  const wavePath = useMemo(
    () => buildSineWavePath(measuredWidth, WAVE_VIEW_HEIGHT / 2),
    [measuredWidth],
  );

  if (variant === 'wavy') {
    const isComplete = clampedProgress >= 100;
    const isEmpty = clampedProgress <= 0;

    return (
      <View
        testID={testID}
        onLayout={handleLayout}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(clampedProgress) }}
        style={[styles.wavyContainer, style]}
      >
        {isEmpty ? (
          <View style={[styles.wavyTrack, { backgroundColor: trackColor }]}>
            <View style={[styles.wavyStopDot, { backgroundColor: color }]} />
          </View>
        ) : isComplete ? (
          <View style={[styles.wavyCompleteTrack, { backgroundColor: color }]} />
        ) : (
          <>
            <View
              style={[
                styles.wavyFillMask,
                { width: `${clampedProgress}%` },
              ]}
            >
              {Platform.OS === 'web' ? (
                <View
                  {...({ dataSet: { waveFlow: animated ? 'true' : 'false' } } as Record<string, unknown>)}
                  style={[
                    styles.wavyStrip,
                    { width: waveWidth },
                    animated
                      ? ({
                          animation: 'clinicezWaveFlow 2.2s linear infinite',
                          willChange: 'transform',
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                >
                  <Svg
                    width={waveWidth}
                    height={WAVE_VIEW_HEIGHT}
                    pointerEvents="none"
                  >
                    <Path
                      d={wavePath}
                      fill="none"
                      stroke={color}
                      strokeWidth={WAVE_STROKE}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </Svg>
                </View>
              ) : (
                <Animated.View
                  style={[
                    styles.wavyStrip,
                    {
                      width: waveWidth,
                      transform: [{ translateX: animated ? nativeShift : 0 }],
                    },
                  ]}
                >
                  <Svg
                    width={waveWidth}
                    height={WAVE_VIEW_HEIGHT}
                    pointerEvents="none"
                  >
                    <Path
                      d={wavePath}
                      fill="none"
                      stroke={color}
                      strokeWidth={WAVE_STROKE}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </Svg>
                </Animated.View>
              )}
            </View>

            <View style={[styles.wavyTrack, styles.wavyRemainingTrack, { backgroundColor: trackColor }]}>
              <View style={[styles.wavyStopDot, { backgroundColor: color }]} />
            </View>
          </>
        )}
      </View>
    );
  }

  const shimmerTranslateX = nativeShimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-120, Math.max(240, measuredWidth)],
  });

  return (
    <View
      testID={testID}
      onLayout={variant === 'shimmer' ? handleLayout : undefined}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clampedProgress) }}
      style={[styles.track, { height, backgroundColor: trackColor }, style]}
    >
      <View
        style={[
          styles.fill,
          {
            width: `${clampedProgress}%`,
            backgroundColor: color,
            height,
          },
        ]}
      >
        {isShimmerActive && animated ? (
          Platform.OS === 'web' ? (
            <View
              {...({ dataSet: { shimmerFlow: 'true' } } as Record<string, unknown>)}
              style={[
                styles.shimmerBeamWeb,
                {
                  color: theme.colors.onPrimary,
                  backgroundImage:
                    'linear-gradient(90deg, transparent 0%, currentColor 50%, transparent 100%)',
                  animation: 'clinicezShimmerSweep 2.4s ease-in-out infinite',
                  willChange: 'transform',
                } as unknown as ViewStyle,
              ]}
            />
          ) : (
            <Animated.View
              style={[
                styles.shimmerBeamNative,
                {
                  backgroundColor: theme.colors.onPrimary,
                  transform: [{ translateX: shimmerTranslateX }],
                },
              ]}
            />
          )
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    width: '100%',
    borderRadius: theme.radii.full,
    overflow: 'hidden',
  },
  fill: {
    borderRadius: theme.radii.full,
    overflow: 'hidden',
    position: 'relative',
  },
  shimmerBeamWeb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '40%',
    opacity: 0.42,
    borderRadius: theme.radii.full,
  },
  shimmerBeamNative: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 72,
    opacity: 0.34,
    borderRadius: theme.radii.full,
  },
  wavyContainer: {
    width: '100%',
    height: WAVE_VIEW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  wavyFillMask: {
    height: WAVE_VIEW_HEIGHT,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  wavyStrip: {
    height: WAVE_VIEW_HEIGHT,
    justifyContent: 'center',
  },
  wavyTrack: {
    flex: 1,
    height: WAVE_STROKE,
    borderRadius: theme.radii.full,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  wavyRemainingTrack: {
    marginLeft: theme.spacing.xs + 2,
  },
  wavyCompleteTrack: {
    width: '100%',
    height: WAVE_STROKE,
    borderRadius: theme.radii.full,
  },
  wavyStopDot: {
    width: WAVE_STROKE,
    height: WAVE_STROKE,
    borderRadius: theme.radii.full,
  },
});
