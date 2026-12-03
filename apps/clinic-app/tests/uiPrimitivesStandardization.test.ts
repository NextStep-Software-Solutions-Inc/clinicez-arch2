// token-guard:ignore-file
import { describe, expect, test, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const createMockComponent = (name: string) => {
  const Comp = ({
    children,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    testID,
    title,
    dataSet,
    numberOfLines,
    ellipsizeMode,
    placeholder,
    value,
    style,
    disabled,
    onPress,
  }: any) => {
    const resolvedStyle =
      typeof style === 'function' ? style({ pressed: false, hovered: false }) : style;
    const dataAttrs: Record<string, string> = {};
    if (dataSet) {
      for (const [k, v] of Object.entries(dataSet)) {
        if (v !== undefined && v !== null) {
          const kebab = k.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
          dataAttrs[`data-${kebab}`] = String(v);
        }
      }
    }
    return React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(accessibilityState?.selected !== undefined
          ? { 'aria-selected': String(accessibilityState.selected) }
          : {}),
        ...(numberOfLines !== undefined ? { 'data-number-of-lines': String(numberOfLines) } : {}),
        ...(ellipsizeMode ? { 'data-ellipsize': ellipsizeMode } : {}),
        ...(placeholder ? { 'data-placeholder': placeholder } : {}),
        ...(value !== undefined ? { 'data-value': String(value) } : {}),
        ...(disabled !== undefined ? { 'data-disabled': String(disabled) } : {}),
        ...(title ? { title } : {}),
        ...(resolvedStyle ? { 'data-has-style': 'true' } : {}),
        ...dataAttrs,
        onClick: onPress,
      },
      children,
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  StyleSheet: {
    create: (s: any) => s,
    flatten: (s: any) =>
      Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s || {},
  },
  View: createMockComponent('View'),
  Pressable: createMockComponent('Pressable'),
  ScrollView: createMockComponent('ScrollView'),
  TextInput: createMockComponent('TextInput'),
  Text: createMockComponent('Text'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Dimensions: { get: () => ({ width: 1280, height: 800 }), addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) { this.val = val; }
      interpolate() { return this; }
    },
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    parallel: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
  },
  Easing: { linear: (t: number) => t, ease: (t: number) => t, inOut: (fn: any) => fn },
}));

mock.module('react-native-svg', () => ({
  default: 'Svg',
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  Line: 'Line',
  Polyline: 'Polyline',
  Polygon: 'Polygon',
  G: 'G',
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const Button = (await import('../components/ui/Button')).default;
const LegacyButton = (await import('../components/common/Button')).default;
const Chip = (await import('../components/ui/Chip')).default;
const Badge = (await import('../components/ui/Badge')).default;
const Tabs = (await import('../components/ui/Tabs')).default;
const SegmentedControl = (await import('../components/ui/SegmentedControl')).default;
const SearchBar = (await import('../components/ui/SearchBar')).default;
const ThemedText = (await import('../components/ui/ThemedText')).default;
const ProgressBar = (await import('../components/ui/ProgressBar')).default;
const StatCardModule = await import('../components/ui/StatCard');
const StatCard = StatCardModule.default;
const { parseAnimatableStatValue, formatAnimatedStatNumber } = StatCardModule;

describe('Canonical UI Primitives — Single-Line Enforcement & Hover Tooltips', () => {
  test('1. Button defaults to single-line non-wrapping text with auto truncation tooltip and unifies legacy common/Button', () => {
    expect(LegacyButton).toBe(Button);

    const html = renderToStaticMarkup(
      React.createElement(Button, {
        title: 'Export Comprehensive Daily Report',
        variant: 'secondary',
        size: 'sm',
      }),
    );

    expect(html).toContain('data-slot="button"');
    expect(html).toContain('data-ui-tooltip="Export Comprehensive Daily Report"');
    expect(html).toContain('data-tooltip-trigger="auto"');
    expect(html).toContain('data-number-of-lines="1"');
    expect(html).toContain('data-ellipsize="tail"');
    // Standard non-iconOnly buttons without explicit tooltip should NOT set native title
    expect(html).not.toContain('title="Export Comprehensive Daily Report"');
  });

  test('2. Chip enforces single-line non-wrapping pills across sizes, tones, counts, and metadata', () => {
    const html = renderToStaticMarkup(
      React.createElement(Chip, {
        label: 'Acute Illness Consultation',
        active: true,
        tone: 'primary',
        size: 'sm',
        icon: 'activity',
        count: 14,
        onPress: () => {},
      }),
    );

    expect(html).toContain('data-slot="chip"');
    expect(html).toContain('data-ui-tooltip="Acute Illness Consultation"');
    expect(html).toContain('data-tooltip-trigger="auto"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('data-number-of-lines="1"');
    expect(html).toContain('Acute Illness Consultation');
    expect(html).toContain('14');
  });

  test('3. Badge enforces single-line truncation and auto hover tooltip', () => {
    const html = renderToStaticMarkup(
      React.createElement(Badge, {
        label: 'Preventive Health Assessment',
        variant: 'info',
        size: 'sm',
      }),
    );

    expect(html).toContain('data-slot="badge"');
    expect(html).toContain('data-ui-tooltip="Preventive Health Assessment"');
    expect(html).toContain('data-number-of-lines="1"');
  });

  test('4. Tabs supports both underline and segmented variants with single-line labels and SegmentedControl delegation', () => {
    const underlineHtml = renderToStaticMarkup(
      React.createElement(Tabs, {
        variant: 'underline',
        value: 'QUEUE',
        onChange: () => {},
        options: [
          { value: 'QUEUE', label: 'Live queue', icon: 'clock' },
          { value: 'ANALYTICS', label: 'Analytics', icon: 'chart' },
          { value: 'REPORTS', label: 'Reports', icon: 'file' },
        ],
      }),
    );

    expect(underlineHtml).toContain('role="tablist"');
    expect(underlineHtml).toContain('data-slot="tab"');
    expect(underlineHtml).toContain('data-ui-tooltip="Live queue"');
    expect(underlineHtml).toContain('aria-selected="true"');
    expect(underlineHtml).toContain('data-number-of-lines="1"');

    const segHtml = renderToStaticMarkup(
      React.createElement(SegmentedControl, {
        value: 'ALL',
        onChange: () => {},
        options: [
          { value: 'ALL', label: 'All', count: 5 },
          { value: 'Waiting', label: 'Waiting', count: 2 },
        ],
      }),
    );
    expect(segHtml).toContain('data-slot="tab"');
    expect(segHtml).toContain('All');
    expect(segHtml).toContain('5');

    const pillsHtml = renderToStaticMarkup(
      React.createElement(Tabs, {
        variant: 'pills',
        size: 'sm',
        value: 'unsettled',
        onChange: () => {},
        options: [
          { value: 'queue', label: "Today's queue" },
          { value: 'unsettled', label: 'Unsettled', count: 3 },
        ],
      }),
    );
    expect(pillsHtml).toContain('data-slot="tab"');
    expect(pillsHtml).toContain('aria-selected="true"');
    expect(pillsHtml).toContain('Unsettled');
  });

  test('5. SearchBar renders search icon, single-line input, and clear button with tooltip when populated', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(SearchBar, {
        value: '',
        onChangeText: () => {},
        placeholder: 'Search records...',
      }),
    );
    expect(emptyHtml).toContain('data-placeholder="Search records..."');
    expect(emptyHtml).not.toContain('aria-label="Clear search"');

    const populatedHtml = renderToStaticMarkup(
      React.createElement(SearchBar, {
        value: 'Dela Cruz',
        onChangeText: () => {},
        placeholder: 'Search records...',
      }),
    );
    expect(populatedHtml).toContain('aria-label="Clear search"');
    expect(populatedHtml).toContain('data-ui-tooltip="Clear search"');
  });

  test('6. ThemedText truncate prop enforces single-line ellipsis and wires automatic hover tooltip', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        ThemedText,
        { variant: 'bodyBold', truncate: true },
        'Very Long Patient Name That Might Truncate On Narrow Cards',
      ),
    );

    expect(html).toContain('data-slot="text"');
    expect(html).toContain('data-truncate="true"');
    expect(html).toContain('data-ui-tooltip="Very Long Patient Name That Might Truncate On Narrow Cards"');
    expect(html).toContain('data-number-of-lines="1"');
    expect(html).toContain('data-ellipsize="tail"');
  });

  test('7. ProgressBar supports Material 3 wavy and shimmer variants during active progress and rests still at 100%', () => {
    const wavyActiveHtml = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        progress: 67,
        variant: 'wavy',
      }),
    );
    expect(wavyActiveHtml).toContain('role="progressbar"');
    expect(wavyActiveHtml).toContain('data-wave-flow="true"');
    expect(wavyActiveHtml).toContain('<Path');

    const shimmerActiveHtml = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        progress: 67,
        variant: 'shimmer',
      }),
    );
    expect(shimmerActiveHtml).toContain('role="progressbar"');
    expect(shimmerActiveHtml).toContain('data-shimmer-flow="true"');

    const wavyDoneHtml = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        progress: 100,
        variant: 'wavy',
      }),
    );
    expect(wavyDoneHtml).toContain('role="progressbar"');
    expect(wavyDoneHtml).not.toContain('data-wave-flow="true"');

    const shimmerDoneHtml = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        progress: 100,
        variant: 'shimmer',
      }),
    );
    expect(shimmerDoneHtml).not.toContain('data-shimmer-flow="true"');
  });

  test('8. StatCard parses & formats animatable numbers (integers, currency, decimals, %) while skipping codes/dates', () => {
    const intParsed = parseAnimatableStatValue(19);
    expect(intParsed).toEqual({ prefix: '', suffix: '', target: 19, decimals: 0, useGrouping: false });
    expect(formatAnimatedStatNumber(12, intParsed!)).toBe('12');

    const pesoParsed = parseAnimatableStatValue('₱3,040.00');
    expect(pesoParsed).toEqual({ prefix: '₱', suffix: '', target: 3040, decimals: 2, useGrouping: true });
    expect(formatAnimatedStatNumber(1520.5, pesoParsed!)).toBe('₱1,520.50');

    const minParsed = parseAnimatableStatValue('4.1 min');
    expect(minParsed).toEqual({ prefix: '', suffix: ' min', target: 4.1, decimals: 1, useGrouping: false });
    expect(formatAnimatedStatNumber(2.3, minParsed!)).toBe('2.3 min');

    const pctParsed = parseAnimatableStatValue('98.5%');
    expect(pctParsed).toEqual({ prefix: '', suffix: '%', target: 98.5, decimals: 1, useGrouping: false });
    expect(formatAnimatedStatNumber(50, pctParsed!)).toBe('50.0%');

    // Non-numeric codes, dates, ratios, and placeholders must never animate
    expect(parseAnimatableStatValue('I10')).toBeNull();
    expect(parseAnimatableStatValue('E11.9')).toBeNull();
    expect(parseAnimatableStatValue('2026-11-27')).toBeNull();
    expect(parseAnimatableStatValue('5 / 9')).toBeNull();
    expect(parseAnimatableStatValue('—')).toBeNull();

    const numericHtml = renderToStaticMarkup(
      React.createElement(StatCard, { label: 'Amount collected', value: '₱3,040.00', icon: 'cash' }),
    );
    expect(numericHtml).toContain('data-slot="stat-card"');
    expect(numericHtml).toContain('data-animated-counter="true"');
    expect(numericHtml).toContain('₱3,040.00');

    const codeHtml = renderToStaticMarkup(
      React.createElement(StatCard, { label: 'Top condition', value: 'I10', icon: 'activity' }),
    );
    expect(codeHtml).toContain('data-animated-counter="false"');
    expect(codeHtml).toContain('I10');
  });

  test('9. Segmented Tabs avoid Safari GPU layer cover-up by isolating track, elevating tabLayer above slidingSegmentPill, and animating left/width without will-change: transform', () => {
    const tabsSource = fs.readFileSync(
      path.resolve(import.meta.dir, '../components/ui/Tabs.tsx'),
      'utf8',
    );
    const motionSource = fs.readFileSync(
      path.resolve(import.meta.dir, '../components/chart/chartMotion.tsx'),
      'utf8',
    );

    // Track isolates stacking context on Web and keeps tabLayer strictly above slidingSegmentPill
    expect(tabsSource).toContain("isolation: 'isolate'");
    expect(tabsSource).toMatch(/tabLayer:\s*\{[^}]*position:\s*'relative'[^}]*zIndex:\s*2/s);
    expect(tabsSource).toMatch(/slidingSegmentPill:\s*\{[^}]*zIndex:\s*0/s);
    expect(tabsSource).toContain("webTransition(['left', 'width']");
    expect(tabsSource).toContain('left: activeLayout.x,');

    // Global chart motion rule transitions left/width without promoting opaque pill via will-change: transform
    const tabIndicatorRule = motionSource.match(
      /\[data-chart-tab-indicator="true"\]\s*\{([^}]*)\}/,
    );
    expect(tabIndicatorRule).not.toBeNull();
    expect(tabIndicatorRule![1]).toContain('left ');
    expect(tabIndicatorRule![1]).not.toContain('will-change: transform');
  });
});
