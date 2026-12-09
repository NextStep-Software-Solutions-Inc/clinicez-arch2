import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import ThemedText from '@ui/ThemedText';
import { useAppTheme } from '../../contexts/ThemeContext';
import { buildWavyArcPath, type WavyArcPathParams } from './countdownWavePath';

export { buildWavyArcPath, type WavyArcPathParams };

interface CountdownRingProps {
  /** 0..1 of the validity left. */
  fraction: number;
  secondsLeft: number;
  size?: number;
}

const STROKE_WIDTH = 3.5;
const LOW_FRACTION = 0.3;
const PHASE_SPEED_RAD_PER_SEC = 2.4;

function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}:${String(seconds).padStart(2, '0')}` : `${seconds}s`;
}

export default function CountdownRing({ fraction, secondsLeft, size = 48 }: CountdownRingProps) {
  const { colors } = useAppTheme();
  const [phase, setPhase] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);

  const clamped = Math.min(1, Math.max(0, fraction));
  const amplitude = Math.max(1.5, Math.min(2.6, size * 0.038));
  const center = size / 2;
  const trackRadius = Math.max(4, center - STROKE_WIDTH / 2 - amplitude - 1);
  const progressColor = clamped <= LOW_FRACTION ? colors.warning : colors.primary;

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (enabled) => {
      if (mounted) setReduceMotion(Boolean(enabled));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  const animateWave = !reduceMotion && clamped > 0;

  useEffect(() => {
    if (!animateWave) return;
    let rafId = 0;
    let lastTime = 0;
    const step = (now: number) => {
      if (lastTime === 0) lastTime = now;
      const elapsed = now - lastTime;
      if (elapsed >= 33) {
        lastTime = now;
        setPhase((prev) => (prev + (elapsed / 1000) * PHASE_SPEED_RAD_PER_SEC) % (Math.PI * 2));
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [animateWave]);

  const wavePath = buildWavyArcPath({
    size,
    fraction: clamped,
    phase: reduceMotion ? 0 : phase,
    amplitude,
    strokeWidth: STROKE_WIDTH,
  });

  return (
    <View
      accessible
      accessibilityRole="timer"
      accessibilityLabel={`Code valid for ${secondsLeft} more seconds`}
      style={{ width: size, height: size }}
    >
      <Svg width={size} height={size} style={styles.ring}>
        <Circle
          cx={center}
          cy={center}
          r={trackRadius}
          stroke={colors.border}
          strokeWidth={STROKE_WIDTH}
          fill="none"
        />
        {wavePath ? (
          <Path
            d={wavePath}
            stroke={progressColor}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        ) : null}
      </Svg>
      <View style={styles.label} pointerEvents="none">
        <ThemedText variant="captionBold" color="textSecondary">
          {formatClock(secondsLeft)}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { position: 'absolute' },
  label: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
