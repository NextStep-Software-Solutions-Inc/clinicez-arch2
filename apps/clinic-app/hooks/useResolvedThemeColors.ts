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
 * Generates clean, deduplicated integer Y-axis ticks for small count domains
 * (avoiding repeated labels like `0, 0, 1, 1` when max is 1 or 2).
 */
export function buildCleanNumericTicks(
  effectiveMax: number,
  options: { isCurrency?: boolean; tickCount?: number; minValue?: number } = {}
): { ratio: number; val: number; label: string }[] {
  const { isCurrency = false, tickCount = 4, minValue = 0 } = options;
  const safeMin = Number.isFinite(minValue) && minValue < 0 ? minValue : 0;
  const safeMax = Math.max(safeMin < 0 ? 0 : 1, effectiveMax);

  const formatVal = (val: number): string => {
    if (isCurrency) {
      if (Math.abs(val) >= 1000000) return `₱${(val / 1000000).toFixed(1)}M`;
      if (Math.abs(val) >= 1000) return `₱${Math.round(val / 1000)}k`;
      return `₱${Math.round(val)}`;
    }
    return `${Math.round(val)}`;
  };

  if (!isCurrency && safeMin === 0 && safeMax < tickCount) {
    const intMax = Math.max(1, Math.ceil(safeMax));
    const ticks: { ratio: number; val: number; label: string }[] = [];
    for (let v = 0; v <= intMax; v++) {
      ticks.push({ ratio: v / intMax, val: v, label: `${v}` });
    }
    return ticks;
  }

  const range = Math.max(1, safeMax - safeMin);
  const ratios = Array.from({ length: tickCount }, (_, i) => i / (tickCount - 1));
  const raw = ratios.map((ratio) => {
    const val = safeMin + ratio * range;
    return { ratio, val, label: formatVal(val) };
  });

  // Deduplicate identical labels while keeping 0 and top tick
  const seen = new Set<string>();
  return raw.filter((t, idx) => {
    if (idx === 0 || idx === raw.length - 1) {
      seen.add(t.label);
      return true;
    }
    if (seen.has(t.label)) return false;
    seen.add(t.label);
    return true;
  });
}
