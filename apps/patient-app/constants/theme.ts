import { type StyleProp, type TextStyle } from 'react-native';
import {
  breakpoints,
  colorSchemes,
  fontFamilies,
  fontSizeScale,
  radiusScale,
  sizes,
  spaceScale,
  typography,
  compactTypography,
  type ColorScheme,
  type ColorToken,
  type TypographyStyle,
  type TypographyVariant,
} from '@clinicez/design-tokens';

function roundScaled(value: number, scale: number): number {
  return Math.round(value * scale * 10) / 10;
}

export function scaleTypographyMap(
  base: Record<TypographyVariant, TypographyStyle>,
  multiplier: number,
): Record<TypographyVariant, TypographyStyle> {
  if (multiplier === 1) return base;
  const scaled = {} as Record<TypographyVariant, TypographyStyle>;
  for (const key of Object.keys(base) as TypographyVariant[]) {
    const entry = base[key];
    scaled[key] = {
      ...entry,
      fontSize: roundScaled(entry.fontSize, multiplier),
      lineHeight: roundScaled(entry.lineHeight, multiplier),
    };
  }
  return scaled;
}

export function scaleFontSizes(
  base: typeof fontSizeScale,
  multiplier: number,
): Record<keyof typeof fontSizeScale, number> {
  if (multiplier === 1) return base;
  const scaled = {} as Record<keyof typeof fontSizeScale, number>;
  for (const key of Object.keys(base) as Array<keyof typeof fontSizeScale>) {
    scaled[key] = roundScaled(base[key], multiplier);
  }
  return scaled;
}

function mergeTextStyleMetrics(
  style: StyleProp<TextStyle> | readonly unknown[] | unknown,
  acc: { fontSize?: number; lineHeight?: number },
): void {
  if (!style || typeof style === 'boolean' || typeof style === 'number') return;
  if (Array.isArray(style)) {
    for (const item of style) {
      mergeTextStyleMetrics(item, acc);
    }
    return;
  }
  if (typeof style === 'object') {
    const s = style as TextStyle;
    if (typeof s.fontSize === 'number') acc.fontSize = s.fontSize;
    if (typeof s.lineHeight === 'number') acc.lineHeight = s.lineHeight;
  }
}

/**
 * Scales any explicit numeric `fontSize` / `lineHeight` on caller styles (such as `editorialType.*`)
 * so `<ThemedText>` scales proportionally even when custom typographic styles are passed.
 */
export function scaleTextStyle(
  style: StyleProp<TextStyle>,
  multiplier: number,
): TextStyle | null {
  if (multiplier === 1 || !style) return null;
  const metrics: { fontSize?: number; lineHeight?: number } = {};
  mergeTextStyleMetrics(style, metrics);
  const hasFontSize = typeof metrics.fontSize === 'number';
  const hasLineHeight = typeof metrics.lineHeight === 'number';
  if (!hasFontSize && !hasLineHeight) return null;
  return {
    ...(hasFontSize ? { fontSize: roundScaled(metrics.fontSize as number, multiplier) } : null),
    ...(hasLineHeight ? { lineHeight: roundScaled(metrics.lineHeight as number, multiplier) } : null),
  };
}

/**
 * Semantic theme for the patient app.
 *
 * Rules (enforced by `bun run lint:tokens`):
 *  - No raw hex / rgba / fontSize / borderRadius outside `constants/`.
 *  - Choose colours by meaning (`surface`, `textMuted`, `emergencyBg`), never by hue.
 *  - Get the theme with `useAppTheme()` (contexts/ThemeContext) so dark mode just works.
 *  - Type goes through <ThemedText variant="..."> (or `theme.typography.*`).
 */

function elevation(opacity: number, offsetY: number, blur: number, color: string): string {
  return `0px ${offsetY}px ${blur}px ${color.replace('{o}', String(opacity))}`;
}

function buildShadows(dark: boolean) {
  const base = dark ? 'rgba(0, 0, 0, {o})' : 'rgba(15, 23, 42, {o})';
  const k = dark ? 3 : 1; // shadows are barely visible on dark surfaces; strengthen them
  return {
    none: { boxShadow: 'none' },
    sm: { boxShadow: elevation(0.05 * k, 1, 2, base) },
    md: { boxShadow: elevation(0.08 * k, 2, 8, base) },
    lg: { boxShadow: elevation(0.12 * k, 8, 24, base) },
  } as const;
}

function buildTheme(scheme: ColorScheme, textScaleMultiplier = 1) {
  const dark = scheme === 'dark';
  return {
    scheme,
    dark,
    colors: colorSchemes[scheme],
    fonts: fontFamilies,
    fontSizes: scaleFontSizes(fontSizeScale, textScaleMultiplier),
    typography: scaleTypographyMap(typography, textScaleMultiplier),
    compactTypography: scaleTypographyMap(compactTypography, textScaleMultiplier),
    textScaleMultiplier,
    spacing: spaceScale,
    radii: radiusScale,
    shadows: buildShadows(dark),
    sizes,
    breakpoints,
  };
}

const themes = {
  light: buildTheme('light', 1),
  dark: buildTheme('dark', 1),
} as const;

export type AppTheme = ReturnType<typeof buildTheme>;
export type { ColorToken, ColorScheme };

export function createTheme(scheme: ColorScheme, textScaleMultiplier = 1): AppTheme {
  if (textScaleMultiplier === 1) {
    return themes[scheme];
  }
  return buildTheme(scheme, textScaleMultiplier);
}

export const lightTheme = themes.light;
export const darkTheme = themes.dark;
