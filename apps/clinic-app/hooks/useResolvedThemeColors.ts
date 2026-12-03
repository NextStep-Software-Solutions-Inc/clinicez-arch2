import { useEffect, useState } from 'react';
import {
  getActiveThemeState,
  subscribeActiveTheme,
  type ThemeColor,
} from '../constants/theme';

/**
 * Reactively subscribes to the resolved hex/rgba color palette for the active
 * light/dark scheme and dynamic clinic/personal brand color.
 *
 * Use in SVG charts (`react-native-svg`) or canvas components where CSS custom
 * properties (`var(--ez-*)`) do not resolve consistently across platforms or
 * gradients (`<Stop stopColor=...>`).
 */
export function useResolvedThemeColors(): Record<ThemeColor, string> {
  const [resolved, setResolved] = useState<Record<ThemeColor, string>>(
    () => getActiveThemeState().resolvedColors
  );

  useEffect(() => {
    setResolved(getActiveThemeState().resolvedColors);
    return subscribeActiveTheme(() => {
      setResolved(getActiveThemeState().resolvedColors);
    });
  }, []);

  return resolved;
}

/**
 * Generates clean, deduplicated Y-axis ticks across `[minValue, effectiveMax]`.
 * Preserves integer/currency formatting for count & peso domains (`minValue = 0`)
 * while honoring positive/negative `minValue` baselines and formatting fractional
 * spans/steps (e.g., lab analytes, temperature, Z-scores) with clean decimal precision.
 */
export function buildCleanNumericTicks(
  effectiveMax: number,
  options: { isCurrency?: boolean; tickCount?: number; minValue?: number } = {}
): { ratio: number; val: number; label: string }[] {
  const { isCurrency = false, tickCount = 4, minValue = 0 } = options;
  const safeMin = Number.isFinite(minValue) ? minValue : 0;
  const rawMax = Number.isFinite(effectiveMax) ? effectiveMax : safeMin + 1;
  const safeMax = rawMax > safeMin ? rawMax : safeMin + 1;
  const count = Math.max(2, Math.floor(tickCount));

  if (
    !isCurrency &&
    safeMin === 0 &&
    Number.isInteger(safeMax) &&
    safeMax >= 1 &&
    safeMax < count
  ) {
    const intMax = Math.max(1, Math.ceil(safeMax));
    const ticks: { ratio: number; val: number; label: string }[] = [];
    for (let v = 0; v <= intMax; v++) {
      ticks.push({ ratio: v / intMax, val: v, label: `${v}` });
    }
    return ticks;
  }

  const range = safeMax - safeMin;
  const step = range / (count - 1);

  const decimals = (() => {
    if (isCurrency) return 0;
    if (step < 0.1) return 2;
    if (safeMin === 0 && Number.isInteger(safeMax) && safeMax >= 1) return 0;
    if (
      range < 10 ||
      !Number.isInteger(safeMin) ||
      !Number.isInteger(safeMax) ||
      (range < 25 && !Number.isInteger(step))
    ) {
      return 1;
    }
    return 0;
  })();

  const formatVal = (val: number): string => {
    if (isCurrency) {
      if (Math.abs(val) >= 1000000) return `₱${(val / 1000000).toFixed(1)}M`;
      if (Math.abs(val) >= 1000) return `₱${Math.round(val / 1000)}k`;
      return `₱${Math.round(val)}`;
    }
    const rounded = Number(val.toFixed(decimals));
    const normalized = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
    return decimals > 0 ? normalized.toFixed(decimals) : `${normalized}`;
  };

  const ratios = Array.from({ length: count }, (_, i) => i / (count - 1));
  const raw = ratios.map((ratio) => {
    const val = safeMin + ratio * range;
    return { ratio, val, label: formatVal(val) };
  });

  // Deduplicate identical labels while keeping bottom and top tick distinct
  const topLabel = raw[raw.length - 1].label;
  const seen = new Set<string>();
  return raw.filter((t, idx) => {
    if (idx === 0) {
      seen.add(t.label);
      return true;
    }
    if (idx === raw.length - 1) {
      return raw.length === 1 || t.label !== raw[0].label;
    }
    if (t.label === topLabel || seen.has(t.label)) return false;
    seen.add(t.label);
    return true;
  });
}
