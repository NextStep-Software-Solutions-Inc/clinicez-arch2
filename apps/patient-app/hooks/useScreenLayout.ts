import { Platform } from 'react-native';
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';
import {
  breakpoints,
  sizes as tokenSizes,
  spaceScale,
} from '@clinicez/design-tokens';
import { useAppTheme } from '../contexts/ThemeContext';
import { useBreakpoint } from './useBreakpoint';

/** Height offset reserved for transparent overlay collapsible headers (matches DETAIL_HEADER_OFFSET). */
export const OVERLAY_HEADER_OFFSET = 64;

/** Canonical centered max-width tiers across all patient-app screens and chrome. */
export const SCREEN_MAX_WIDTH = {
  content: 1120,
  detail: 820,
  form: tokenSizes.formMaxWidth,
  dialog: tokenSizes.dialogWidth,
  thread: 960,
} as const;

export interface ScreenLayoutInput {
  width: number;
  isWeb: boolean;
  insets: Pick<EdgeInsets, 'top' | 'bottom' | 'left' | 'right'>;
  spacing?: typeof spaceScale;
  sizes?: typeof tokenSizes;
}

export interface ScreenLayoutMetrics {
  width: number;
  isCompact: boolean;
  isWorkstation: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isWide: boolean;
  /** Standard horizontal page gutter: 16px compact / 20px tablet / 24px desktop. */
  horizontalPadding: number;
  /** Standard top padding below a stack header / WebPageHeader or on barless workstation tabs. */
  pageTopPadding: number;
  /** Compact top padding directly beneath an inline top bar (e.g. HomeHeader / BookingSeamlessHeader). */
  headerBelowTopPadding: number;
  /** Top clearance for screens with a floating overlay CollapsibleHeader. */
  overlayHeaderTopPadding: number;
  /** Standard bottom scroll padding clearing home indicators across native & web. */
  pageBottomPadding: number;
  /** Bottom scroll padding when a sticky footer bar is docked below the scroll view. */
  stickyFooterScrollBottomPadding: number;
  /** Consistent padding for docked sticky footer bars. */
  stickyFooterBarPadding: {
    paddingHorizontal: number;
    paddingTop: number;
    paddingBottom: number;
  };
  /** Responsive vertical gap between top-level sections. */
  sectionGap: number;
  /**
   * Computes `maxWidth` for a container that applies both `maxWidth` and `paddingHorizontal`
   * on the same element so inner content width stays exactly `contentMaxWidth`.
   */
  getPaddedColumnMaxWidth: (contentMaxWidth: number) => number;
  /** Computes bottom scroll clearance for root tab screens (native tab bar vs web compact/workstation + offline pill). */
  getTabBottomPadding: (tabBottomInset: number, options?: { isOnline?: boolean }) => number;
}

/**
 * Pure deterministic layout calculator for responsive gutters, vertical rhythm,
 * safe-area insets, and centered column alignment across iOS, Android, and Web.
 */
export function computeScreenLayoutMetrics({
  width,
  isWeb,
  insets,
  spacing = spaceScale,
  sizes: _sizes = tokenSizes,
}: ScreenLayoutInput): ScreenLayoutMetrics {
  const isCompact = width < breakpoints.tablet;
  const isWorkstation = width >= breakpoints.tablet;
  const isDesktop = width >= breakpoints.desktop;
  const isTablet = isWorkstation && !isDesktop;
  const isWide = width >= breakpoints.wide;

  const horizontalPadding = isDesktop
    ? spacing['2xl']
    : isWorkstation
      ? spacing.xl
      : spacing.lg;

  const pageTopPadding = horizontalPadding;
  const headerBelowTopPadding = isWorkstation && isWeb ? spacing.md : spacing.sm;
  const overlayHeaderTopPadding = insets.top + OVERLAY_HEADER_OFFSET + spacing.sm;
  const pageBottomPadding = Math.max(insets.bottom, spacing.lg) + spacing['2xl'];
  const stickyFooterScrollBottomPadding = spacing['2xl'];
  const stickyFooterBarPadding = {
    paddingHorizontal: horizontalPadding,
    paddingTop: spacing.md,
    paddingBottom: Math.max(insets.bottom, spacing.md),
  };
  const sectionGap = isDesktop ? spacing['2xl'] : spacing.lg;

  const getPaddedColumnMaxWidth = (contentMaxWidth: number): number =>
    contentMaxWidth + horizontalPadding * 2;

  const getTabBottomPadding = (
    tabBottomInset: number,
    options?: { isOnline?: boolean },
  ): number => {
    const isOnline = options?.isOnline ?? true;
    if (!isWeb) {
      return (
        Math.max(tabBottomInset, spacing['2xl']) +
        (isOnline ? spacing['2xl'] : spacing['5xl'] + spacing.lg)
      );
    }
    return (
      (isCompact ? spacing['5xl'] + spacing['2xl'] : spacing['4xl']) +
      (isOnline ? 0 : spacing['4xl'])
    );
  };

  return {
    width,
    isCompact,
    isWorkstation,
    isTablet,
    isDesktop,
    isWide,
    horizontalPadding,
    pageTopPadding,
    headerBelowTopPadding,
    overlayHeaderTopPadding,
    pageBottomPadding,
    stickyFooterScrollBottomPadding,
    stickyFooterBarPadding,
    sectionGap,
    getPaddedColumnMaxWidth,
    getTabBottomPadding,
  };
}

export interface UseScreenLayoutResult extends ScreenLayoutMetrics {
  insets: EdgeInsets;
}

/**
 * Single source of truth for screen gutters, safe-area insets, vertical rhythm,
 * and centered column widths across iOS, Android, and Web.
 */
export function useScreenLayout(): UseScreenLayoutResult {
  const { spacing, sizes } = useAppTheme();
  const { width } = useBreakpoint();
  const rawInsets = typeof useSafeAreaInsets === 'function' ? useSafeAreaInsets() : undefined;
  const insets: EdgeInsets = {
    top: rawInsets?.top ?? 0,
    bottom: rawInsets?.bottom ?? 0,
    left: rawInsets?.left ?? 0,
    right: rawInsets?.right ?? 0,
  };

  const metrics = computeScreenLayoutMetrics({
    width,
    isWeb: Platform.OS === 'web',
    insets,
    spacing,
    sizes,
  });

  return {
    ...metrics,
    insets,
  };
}
