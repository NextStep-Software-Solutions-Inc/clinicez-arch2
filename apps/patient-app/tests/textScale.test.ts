import { describe, expect, test } from 'bun:test';
import { createTheme, scaleFontSizes, scaleTextStyle, scaleTypographyMap } from '../constants/theme';
import { buildClinicalTypography } from '../constants/clinicalEmpathy';
import { TEXT_SCALE_LABELS, TEXT_SCALE_MULTIPLIERS } from '../contexts/AppearanceContext';
import { fontSizeScale, typography } from '@clinicez/design-tokens';

describe('Proportional App Text Scaling', () => {
  test('defines 4 proportional text scale presets', () => {
    expect(TEXT_SCALE_MULTIPLIERS).toEqual({
      small: 0.9,
      default: 1,
      large: 1.12,
      xlarge: 1.25,
    });
    expect(TEXT_SCALE_LABELS).toEqual({
      small: 'Small',
      default: 'Default',
      large: 'Large',
      xlarge: 'Extra Large',
    });
  });

  test('createTheme scales typography, compactTypography, and fontSizes proportionally while keeping default identity', () => {
    const baseLight = createTheme('light', 1);
    const largeLight = createTheme('light', TEXT_SCALE_MULTIPLIERS.large);
    const xlargeDark = createTheme('dark', TEXT_SCALE_MULTIPLIERS.xlarge);
    const smallLight = createTheme('light', TEXT_SCALE_MULTIPLIERS.small);

    expect(baseLight.typography.body.fontSize).toBe(typography.body.fontSize);
    expect(baseLight.fontSizes.md).toBe(fontSizeScale.md);
    expect(baseLight.textScaleMultiplier).toBe(1);

    expect(largeLight.typography.body.fontSize).toBe(Math.round(typography.body.fontSize * 1.12 * 10) / 10);
    expect(largeLight.typography.body.lineHeight).toBe(Math.round(typography.body.lineHeight * 1.12 * 10) / 10);
    expect(largeLight.typography.h1.fontSize).toBe(Math.round(typography.h1.fontSize * 1.12 * 10) / 10);

    expect(xlargeDark.typography.body.fontSize).toBe(Math.round(typography.body.fontSize * 1.25 * 10) / 10);
    expect(smallLight.typography.body.fontSize).toBe(Math.round(typography.body.fontSize * 0.9 * 10) / 10);

    expect(scaleFontSizes(fontSizeScale, 1.25).lg).toBe(Math.round(fontSizeScale.lg * 1.25 * 10) / 10);
    expect(scaleTypographyMap(typography, 1)).toBe(typography);
  });

  test('buildClinicalTypography scales all presets proportionally', () => {
    const base = buildClinicalTypography(1);
    const large = buildClinicalTypography(1.12);
    const xlarge = buildClinicalTypography(1.25);

    expect(large.displayLg.fontSize).toBe(Math.round(base.displayLg.fontSize * 1.12 * 10) / 10);
    expect(large.bodyMd.lineHeight).toBe(Math.round(base.bodyMd.lineHeight * 1.12 * 10) / 10);
    expect(xlarge.labelSm.fontSize).toBe(Math.round(base.labelSm.fontSize * 1.25 * 10) / 10);
  });

  test('scaleTextStyle scales explicit fontSize and lineHeight overrides and no-ops at scale 1', () => {
    expect(scaleTextStyle({ fontSize: 16, lineHeight: 24 }, 1)).toBeNull();
    expect(scaleTextStyle({ fontWeight: '500' }, 1.25)).toBeNull();
    expect(scaleTextStyle([{ fontSize: 16, lineHeight: 24 }], 1.25)).toEqual({
      fontSize: 20,
      lineHeight: 30,
    });
  });
});
