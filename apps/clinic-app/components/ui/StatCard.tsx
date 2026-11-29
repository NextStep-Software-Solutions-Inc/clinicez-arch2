import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View, StyleSheet, ViewStyle, StyleProp } from 'react-native';
import ThemedText from './ThemedText';
import Icon, { IconSlot, resolveIconName } from './Icon';
import { theme } from '../../constants/theme';
import { useUiDensity } from '../../context/UiDensityContext';

export interface ParsedStatNumber {
  prefix: string;
  suffix: string;
  target: number;
  decimals: number;
  useGrouping: boolean;
}

const STAT_NUMBER_PATTERN =
  /^([^\dA-Za-z+-]*?)([+-]?)([^\dA-Za-z+-]*?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?((?:%|\s*[a-zA-Z%°+]+)?)$/;

/**
 * Parses numeric KPI values (plain numbers, currency strings like "₱3,040.00",
 * percentages like "98.5%", or unit strings like "4.1 min") for smooth counter
 * animation. Returns null for codes (e.g. "I10"), dates ("2026-11-27"), ratios,
 * or placeholders ("—") so they render verbatim without animation.
 */
export function parseAnimatableStatValue(value: string | number): ParsedStatNumber | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const raw = String(value);
    const dotIdx = raw.indexOf('.');
    return {
      prefix: '',
      suffix: '',
      target: value,
      decimals: dotIdx >= 0 ? raw.length - dotIdx - 1 : 0,
      useGrouping: false,
    };
  }

  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = STAT_NUMBER_PATTERN.exec(trimmed);
  if (!match) return null;

  const [, leadSymbols, sign, afterSignSymbols, intPart, fracPart, suffix] = match;
  const numericStr = `${sign === '-' ? '-' : ''}${intPart.replace(/,/g, '')}${fracPart ? `.${fracPart}` : ''}`;
  const target = Number(numericStr);
  if (!Number.isFinite(target)) return null;

  const prefix = `${leadSymbols}${afterSignSymbols}`;
  const hasComma = intPart.includes(',');
  const isCurrency = prefix.includes('₱') || prefix.includes('$') || prefix.includes('€') || prefix.includes('£');

  return {
    prefix,
    suffix,
    target,
    decimals: fracPart ? fracPart.length : 0,
    useGrouping: hasComma || isCurrency,
  };
}

export function formatAnimatedStatNumber(current: number, parsed: ParsedStatNumber): string {
  const safe = Object.is(current, -0) ? 0 : current;
  const isNeg = safe < 0;
  const absVal = Math.abs(safe);
  const formatted = parsed.useGrouping
    ? absVal.toLocaleString('en-US', {
        minimumFractionDigits: parsed.decimals,
        maximumFractionDigits: parsed.decimals,
      })
    : absVal.toFixed(parsed.decimals);
  return `${isNeg ? '-' : ''}${parsed.prefix}${formatted}${parsed.suffix}`;
}

function prefersReducedMotion(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export interface StatCardProps {
  label: string;
  value: string | number;
  subtext?: string;
  /** IconName (e.g. "patients"). Legacy emoji glyphs are still resolved for old call sites. */
  icon?: string;
  trend?: {
    value: string;
    isPositive?: boolean;
  };
  valueColor?: string;
  style?: StyleProp<ViewStyle>;
  /** Reduces internal padding for tight 2-column mobile grids. */
  compact?: boolean;
  /** Smoothly counts numeric values up on mount and across value updates (defaults to true). */
  animated?: boolean;
  /** Counter animation duration in milliseconds (defaults to 520). */
  animationDurationMs?: number;
}

export default function StatCard({
  label,
  value,
  subtext,
  icon,
  trend,
  valueColor,
  style,
  compact = false,
  animated = true,
  animationDurationMs = 520,
}: StatCardProps) {
  const { multiplier, cardPadding } = useUiDensity();
  const rawDisplayValue = String(value);
  const parsed = useMemo(() => parseAnimatableStatValue(value), [value]);
  const [displayValue, setDisplayValue] = useState<string>(rawDisplayValue);
  const prevTargetRef = useRef<number | null>(null);

  useEffect(() => {
    if (!animated || !parsed || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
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
    const duration = Math.max(120, animationDurationMs);

    setDisplayValue(formatAnimatedStatNumber(from, parsed));

    const tick = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Ease-out cubic: brisk launch, soft landing on the exact metric.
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
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [animated, animationDurationMs, parsed, rawDisplayValue]);

  const densityCardStyle =
    multiplier !== 1
      ? {
          padding: compact ? Math.max(8, Math.round(cardPadding * 0.8)) : cardPadding,
          borderRadius: Math.max(6, Math.round(theme.radii.lg * multiplier)),
          minWidth: compact ? 0 : Math.max(100, Math.round(140 * multiplier)),
        }
      : compact
        ? {
            padding: theme.spacing.md,
            minWidth: 0,
          }
        : null;
  const iconTileDim =
    multiplier !== 1
      ? Math.max(20, Math.round((theme.sizes.controlSm - theme.spacing.xs) * multiplier))
      : theme.sizes.controlSm - theme.spacing.xs;
  const iconSize = multiplier < 0.8 ? 14 : theme.sizes.iconSm;
  const webDataProps =
    Platform.OS === 'web'
      ? ({
          dataSet: {
            slot: 'stat-card',
            animatedCounter: animated && parsed ? 'true' : 'false',
          },
        } as object)
      : null;

  return (
    <View style={[styles.card, densityCardStyle, style]} {...webDataProps}>
      <View style={styles.topRow}>
        <ThemedText variant="caption" color={theme.colors.textMuted} truncate style={styles.label}>
          {label}
        </ThemedText>
        {resolveIconName(icon) ? (
          <View style={[styles.iconTile, multiplier !== 1 && { width: iconTileDim, height: iconTileDim }]}>
            <IconSlot value={icon} size={iconSize} color={theme.colors.primary} />
          </View>
        ) : null}
      </View>

      <ThemedText
        variant="h2"
        truncate
        tooltip={rawDisplayValue}
        style={[styles.value, valueColor ? { color: valueColor } : {}]}
      >
        {displayValue}
      </ThemedText>

      <View style={styles.bottomRow}>
        {trend ? (
          <View style={styles.trend}>
            <Icon
              name={trend.isPositive ? 'arrowUp' : 'arrowDown'}
              size={theme.fontSizes.xs}
              color={trend.isPositive ? theme.colors.success : theme.colors.emergency}
            />
            <ThemedText
              variant="captionBold"
              truncate
              color={trend.isPositive ? theme.colors.success : theme.colors.emergency}
            >
              {trend.value}
            </ThemedText>
          </View>
        ) : null}

        {subtext ? (
          <ThemedText variant="caption" color={theme.colors.textMuted} truncate>
            {subtext}
          </ThemedText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    minWidth: 140,
    gap: theme.spacing.xs,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  label: {
    flex: 1,
    fontWeight: '500',
  },
  iconTile: {
    width: theme.sizes.controlSm - theme.spacing.xs,
    height: theme.sizes.controlSm - theme.spacing.xs,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: {
    color: theme.colors.text,
    fontWeight: '700',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
    marginVertical: 2,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  trend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
});
