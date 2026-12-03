import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import ThemedText, { type TextVariant } from './ThemedText';
import {
  formatAnimatedStatNumber,
  parseAnimatableStatValue,
} from './StatCard';
import { prefersReducedMotion } from '../../constants/motion';

export interface AnimatedNumberProps {
  /** Formatted string (e.g. "₱1,250.00", "20%", "42") or plain number. Non-numeric strings render verbatim. */
  value: string | number;
  variant?: TextVariant;
  color?: string;
  /** Roll smoothly on mount & value updates (default true; automatically bypassed under prefers-reduced-motion). */
  animated?: boolean;
  /** Whether to count up from 0 on initial mount (default false for live collection calculators so initial values appear instantly and smoothly roll on every change). */
  animateOnMount?: boolean;
  /** Roll duration in milliseconds (default 360ms). */
  durationMs?: number;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
}

/**
 * Canonical smooth count-up / rolling number display with `tabular-nums` alignment.
 * Reuses the exact `StatCard` parser/formatter (supports `₱` currency strings, decimals,
 * grouped integers, and percentages) with ease-out cubic interpolation and reduced-motion respect.
 */
export default function AnimatedNumber({
  value,
  variant = 'bodyBold',
  color,
  animated = true,
  animateOnMount = false,
  durationMs = 360,
  numberOfLines,
  style,
  testID,
  accessibilityLabel,
}: AnimatedNumberProps) {
  const rawDisplayValue = String(value);
  const parsed = useMemo(() => parseAnimatableStatValue(value), [value]);
  const [displayValue, setDisplayValue] = useState<string>(rawDisplayValue);
  const prevTargetRef = useRef<number | null>(
    animateOnMount ? null : parsed ? parsed.target : null
  );

  useEffect(() => {
    if (
      !animated ||
      !parsed ||
      prefersReducedMotion() ||
      typeof requestAnimationFrame !== 'function'
    ) {
      prevTargetRef.current = parsed ? parsed.target : null;
      setDisplayValue(rawDisplayValue);
      return;
    }

    const from = prevTargetRef.current ?? 0;
    const to = parsed.target;
    prevTargetRef.current = to;

    if (from === to) {
      setDisplayValue(rawDisplayValue);
      return;
    }

    let rafId = 0;
    let startTime: number | null = null;
    const duration = Math.max(120, durationMs);

    setDisplayValue(formatAnimatedStatNumber(from, parsed));

    const tick = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Ease-out cubic: brisk launch, soft landing on exact target figure.
      const eased = 1 - Math.pow(1 - progress, 3);
      if (progress >= 1) {
        setDisplayValue(rawDisplayValue);
        return;
      }
      const nextVal = from + (to - from) * eased;
      setDisplayValue(formatAnimatedStatNumber(nextVal, parsed));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [animated, durationMs, parsed, rawDisplayValue]);

  return (
    <ThemedText
      variant={variant}
      color={color}
      numberOfLines={numberOfLines}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[styles.tabular, style]}
    >
      {displayValue}
    </ThemedText>
  );
}

const styles = StyleSheet.create({
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
