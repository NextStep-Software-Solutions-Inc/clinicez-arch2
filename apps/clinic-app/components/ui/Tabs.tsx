import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import ThemedText from './ThemedText';
import Icon, { type IconName } from './Icon';
import { theme, subscribeActiveTheme } from '../../constants/theme';
import {
  motionDurations,
  motionEasings,
  prefersReducedMotion,
  webTransition,
} from '../../constants/motion';
import {
  buildWebTooltipProps,
  resolveUiTooltip,
  SINGLE_LINE_TEXT_STYLE,
} from './textUtils';

export type TabsVariant = 'segmented' | 'underline' | 'pills';
export type TabsSize = 'sm' | 'md' | 'lg';

export interface TabOption<T extends string = string> {
  value: T;
  label: string;
  /** Optional icon rendered inside the tab (alone when iconOnly is true, or before label). */
  icon?: IconName;
  /** When true, hides the visible text label and renders a compact icon-only tab using `label` for accessibility and hover tooltip. */
  iconOnly?: boolean;
  /** Optional count shown after the label (e.g. queue filter totals or "50/5000"). */
  count?: number | string;
  /** Optional semantic badge variant for the count pill (default: 'primary' when active, 'neutral' when inactive). */
  badgeVariant?: 'primary' | 'emergency' | 'warning' | 'neutral';
  /** Optional per-tab disabled flag. */
  disabled?: boolean;
  /** Optional hover tooltip override on Web. */
  tooltip?: string | false;
  /** Optional testID for automated testing. */
  testID?: string;
  /** Optional subtle vertical hairline divider rendered immediately before this tab (useful for grouped navigation strips). */
  dividerBefore?: boolean;
}

export interface TabsProps<T extends string = string> {
  options: ReadonlyArray<TabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /**
   * Visual hierarchy variant aligned with Admin Web:
   * - `underline`: crisp bottom-bordered section header bar for top-level page views
   * - `segmented`: subtle pill-rail track for compact view switchers and inline sub-tabs
   * - `pills`: standalone trackless pill tabs for workflow modes and category strips
   */
  variant?: TabsVariant;
  size?: TabsSize;
  /** Stretches tabs across available width (mainly for compact 2–4 option switchers). */
  fullWidth?: boolean;
  /** Suppresses the default bottom hairline border on the `underline` variant when hosted inside an outer bordered bar. */
  hideBottomBorder?: boolean;
  /** Keeps label fontWeight constant across active/inactive tabs to eliminate width jitter on long strips. */
  constantLabelWeight?: boolean;
  /** Automatically reveals the active tab inside horizontally scrollable strips on Web via scrollIntoView. */
  autoRevealActive?: boolean;
  /** Applies subtle horizontal edge-fade gradient masks on Web whenever the strip overflows its viewport. */
  edgeFade?: boolean;
  /** Optional ScrollView scroll handler (e.g. for edge-fade masks). */
  onScroll?: (event: any) => void;
  /** Optional ScrollView content size change handler. */
  onContentSizeChange?: (width: number, height: number) => void;
  scrollEventThrottle?: number;
  scrollViewTestID?: string;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

type HoverState = PressableStateCallbackType & { hovered?: boolean };

/**
 * Standardized cross-platform tab bar primitive (`segmented`, `underline`, and `pills` variants).
 * Always keeps labels on a single non-wrapping line, scrolls horizontally without bounce on narrow screens,
 * animates active indicators smoothly, and automatically wires truncated/icon-only hover tooltips on Web.
 */
export default function Tabs<T extends string = string>({
  options,
  value,
  onChange,
  variant = 'segmented',
  size = 'md',
  fullWidth = false,
  hideBottomBorder = false,
  constantLabelWeight = false,
  autoRevealActive = false,
  edgeFade = false,
  onScroll,
  onContentSizeChange,
  scrollEventThrottle = 16,
  scrollViewTestID,
  style,
  disabled = false,
  accessibilityLabel,
  testID,
}: TabsProps<T>) {
  const [, setThemeVersion] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeVersion((v) => v + 1)), []);

  const isUnderline = variant === 'underline';
  const isPills = variant === 'pills';
  const isCompact = size === 'sm';
  const isLarge = size === 'lg';
  const supportsSlidingIndicator = isUnderline || variant === 'segmented';

  const [tabLayouts, setTabLayouts] = useState<Record<string, { x: number; width: number }>>({});
  const [scrollMetrics, setScrollMetrics] = useState({ scrollX: 0, viewportWidth: 0, contentWidth: 0 });
  const tabRefs = useRef<Record<string, any>>({});
  const activeKey = String(value);
  const activeLayout = supportsSlidingIndicator ? tabLayouts[activeKey] : undefined;
  const hasMeasuredIndicator = Boolean(activeLayout && activeLayout.width > 0);

  const indicatorX = useRef(new Animated.Value(0)).current;
  const indicatorWidth = useRef(new Animated.Value(0)).current;
  const hasAnimatedOnce = useRef(false);

  useEffect(() => {
    if (!activeLayout || activeLayout.width <= 0) return;
    if (Platform.OS === 'web') return;

    if (!hasAnimatedOnce.current || prefersReducedMotion() || typeof Animated.parallel !== 'function') {
      indicatorX.setValue(activeLayout.x);
      indicatorWidth.setValue(activeLayout.width);
      hasAnimatedOnce.current = true;
      return;
    }

    Animated.parallel([
      Animated.timing(indicatorX, {
        toValue: activeLayout.x,
        duration: motionDurations.drawer,
        useNativeDriver: false,
      }),
      Animated.timing(indicatorWidth, {
        toValue: activeLayout.width,
        duration: motionDurations.drawer,
        useNativeDriver: false,
      }),
    ]).start();
  }, [activeLayout, indicatorX, indicatorWidth]);

  useEffect(() => {
    if (!autoRevealActive || Platform.OS !== 'web') return;
    const node = tabRefs.current[activeKey];
    if (!node || typeof node.scrollIntoView !== 'function') return;

    const reveal = () => {
      try {
        node.scrollIntoView({
          behavior: 'auto',
          inline: 'nearest',
          block: 'nearest',
        });
      } catch {
        // Ignore in test environments where scrollIntoView options are unsupported
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      const rafId = requestAnimationFrame(reveal);
      return () => cancelAnimationFrame(rafId);
    }
    reveal();
    return undefined;
  }, [autoRevealActive, activeKey, options.length]);

  const handleTabLayout = (optKey: string, event: LayoutChangeEvent) => {
    if (!supportsSlidingIndicator) return;
    const { x, width } = event.nativeEvent.layout;
    if (width <= 0) return;
    setTabLayouts((prev) => {
      const existing = prev[optKey];
      if (
        existing &&
        Math.abs(existing.x - x) < 0.5 &&
        Math.abs(existing.width - width) < 0.5
      ) {
        return prev;
      }
      return { ...prev, [optKey]: { x, width } };
    });
  };

  const canScrollLeft = edgeFade && scrollMetrics.scrollX > 4;
  const canScrollRight =
    edgeFade &&
    scrollMetrics.contentWidth > scrollMetrics.viewportWidth + 4 &&
    scrollMetrics.contentWidth - scrollMetrics.viewportWidth - scrollMetrics.scrollX > 4;
  const edgeFadeMask =
    Platform.OS === 'web' && edgeFade
      ? canScrollLeft && canScrollRight
        ? 'linear-gradient(to right, transparent 0, black 28px, black calc(100% - 28px), transparent 100%)'
        : canScrollRight
          ? 'linear-gradient(to right, black 0, black calc(100% - 28px), transparent 100%)'
          : canScrollLeft
            ? 'linear-gradient(to right, transparent 0, black 28px, black 100%)'
            : undefined
      : undefined;
  const edgeFadeStyle = edgeFadeMask
    ? ({ maskImage: edgeFadeMask, WebkitMaskImage: edgeFadeMask } as any)
    : null;

  const handleScrollEvent = (event: any) => {
    if (edgeFade) {
      const nextX = Math.max(0, event?.nativeEvent?.contentOffset?.x ?? 0);
      setScrollMetrics((prev) =>
        Math.abs(prev.scrollX - nextX) < 1 ? prev : { ...prev, scrollX: nextX }
      );
    }
    onScroll?.(event);
  };

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    if (!edgeFade) return;
    const width = event.nativeEvent.layout.width;
    if (width <= 0) return;
    setScrollMetrics((prev) =>
      Math.abs(prev.viewportWidth - width) < 1 ? prev : { ...prev, viewportWidth: width }
    );
  };

  const handleContentSize = (width: number, height: number) => {
    if (edgeFade && width > 0) {
      setScrollMetrics((prev) =>
        Math.abs(prev.contentWidth - width) < 1 ? prev : { ...prev, contentWidth: width }
      );
    }
    onContentSizeChange?.(width, height);
  };

  const scrollViewElement = (
    <ScrollView
      testID={scrollViewTestID ?? testID}
      horizontal
      showsHorizontalScrollIndicator={false}
      bounces={false}
      alwaysBounceHorizontal={false}
      overScrollMode="never"
      onLayout={edgeFade ? undefined : handleViewportLayout}
      onScroll={handleScrollEvent}
      onContentSizeChange={handleContentSize}
      scrollEventThrottle={scrollEventThrottle}
      style={[
        styles.scroll,
        isUnderline && !hideBottomBorder && styles.scrollUnderline,
        fullWidth && styles.scrollFullWidth,
        edgeFade ? styles.scrollInsideFade : style,
      ]}
      contentContainerStyle={[
        styles.track,
        (fullWidth || isUnderline) && styles.trackFullWidth,
      ]}
    >
      <View
        testID={scrollViewTestID ? testID : undefined}
        style={[
          styles.groupBase,
          isUnderline
            ? styles.groupUnderline
            : isPills
              ? styles.groupPills
              : styles.groupSegmented,
          fullWidth && styles.groupFullWidth,
        ]}
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}
      >
        {hasMeasuredIndicator && activeLayout ? (
          Platform.OS === 'web' ? (
            <View
              pointerEvents="none"
              {...({ dataSet: { chartTabIndicator: 'true' } } as Record<string, unknown>)}
              style={[
                isUnderline ? styles.slidingUnderline : styles.slidingSegmentPill,
                isUnderline
                  ? {
                      width: activeLayout.width,
                      transform: [{ translateX: activeLayout.x }],
                    }
                  : {
                      left: activeLayout.x,
                      width: activeLayout.width,
                    },
              ]}
            />
          ) : (
            <Animated.View
              pointerEvents="none"
              style={[
                isUnderline ? styles.slidingUnderline : styles.slidingSegmentPill,
                {
                  width: indicatorWidth,
                  transform: [{ translateX: indicatorX }],
                },
              ]}
            />
          )
        ) : null}

        {options.map((option) => {
          const optKey = String(option.value);
          const active = option.value === value;
          const isTabDisabled = disabled || Boolean(option.disabled);
          const isEmergency = option.badgeVariant === 'emergency';
          const isWarning = option.badgeVariant === 'warning';
          const isIconOnly = Boolean(option.iconOnly && option.icon);
          const a11yLabel =
            option.count !== undefined && option.count !== null
              ? `${option.label}, ${option.count}`
              : option.label;

          const tooltipMeta = resolveUiTooltip({
            tooltip: option.tooltip,
            label: option.label,
            accessibilityLabel: a11yLabel,
            iconOnly: isIconOnly,
          });

          const webTooltipProps = buildWebTooltipProps({
            slot: 'tab',
            tooltipText: tooltipMeta.tooltipText,
            nativeTitle: tooltipMeta.nativeTitle,
            triggerMode: tooltipMeta.triggerMode,
          });

          const labelVariant = constantLabelWeight
            ? isCompact
              ? 'captionBold'
              : isLarge
                ? 'bodyBold'
                : 'smallBold'
            : isCompact
              ? active
                ? 'captionBold'
                : 'caption'
              : isLarge
                ? active
                  ? 'bodyBold'
                  : 'body'
                : active
                  ? 'smallBold'
                  : 'small';

          return (
            <React.Fragment key={optKey}>
              {option.dividerBefore ? <View style={styles.groupDivider} /> : null}
              <Pressable
                ref={(node) => {
                  if (node) {
                    tabRefs.current[optKey] = node;
                  } else {
                    delete tabRefs.current[optKey];
                  }
                }}
                testID={option.testID}
                onLayout={(e) => handleTabLayout(optKey, e)}
                onPress={() => !isTabDisabled && onChange(option.value)}
                disabled={isTabDisabled}
                accessibilityRole="tab"
                accessibilityState={{ selected: active, disabled: isTabDisabled }}
                accessibilityLabel={a11yLabel}
                {...(Platform.OS === 'web' ? ({ 'aria-selected': active } as Record<string, unknown>) : {})}
                {...webTooltipProps}
                style={({ pressed, hovered }: HoverState) => [
                  styles.tabLayer,
                  isUnderline ? styles.underlineTab : isPills ? styles.pillTab : styles.segment,
                  isCompact &&
                    (isUnderline
                      ? styles.underlineTabSm
                      : isPills
                        ? styles.pillTabSm
                        : styles.segmentSm),
                  isLarge &&
                    (isUnderline
                      ? styles.underlineTabLg
                      : isPills
                        ? styles.pillTabLg
                        : styles.segmentLg),
                  fullWidth && styles.tabFullWidth,
                  isIconOnly && styles.segmentIconOnly,
                  active &&
                    (isUnderline
                      ? !hasMeasuredIndicator && styles.underlineTabActive
                      : isPills
                        ? styles.pillTabActive
                        : !hasMeasuredIndicator && styles.segmentActive),
                  hovered &&
                    !active &&
                    !isTabDisabled &&
                    (isUnderline
                      ? styles.underlineTabHover
                      : isPills
                        ? styles.pillTabHover
                        : styles.segmentHover),
                  pressed &&
                    !active &&
                    !isTabDisabled &&
                    (isUnderline
                      ? styles.underlineTabPressed
                      : isPills
                        ? styles.pillTabPressed
                        : styles.segmentPressed),
                  isTabDisabled && styles.segmentDisabled,
                ]}
              >
                {option.icon ? (
                  <Icon
                    name={option.icon}
                    size={isCompact ? 14 : isLarge ? theme.sizes.iconMd - 2 : theme.sizes.iconSm}
                    color={active ? theme.colors.primary : theme.colors.textMuted}
                  />
                ) : null}
                {!isIconOnly ? (
                  <ThemedText
                    variant={labelVariant}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    tooltip={false}
                    style={[
                      styles.labelText,
                      SINGLE_LINE_TEXT_STYLE,
                      !active && !constantLabelWeight && styles.labelTextInactive,
                    ]}
                    color={active ? theme.colors.primary : theme.colors.textMuted}
                  >
                    {option.label}
                  </ThemedText>
                ) : null}
                {option.count !== undefined && option.count !== null ? (
                  <View
                    style={[
                      styles.countBadge,
                      active ? styles.countBadgeActive : styles.countBadgeInactive,
                      isEmergency &&
                        (active ? styles.countBadgeEmergencyActive : styles.countBadgeEmergency),
                      isWarning &&
                        (active ? styles.countBadgeWarningActive : styles.countBadgeWarning),
                    ]}
                  >
                    <ThemedText
                      variant="badge"
                      numberOfLines={1}
                      tooltip={false}
                      style={[
                        styles.countText,
                        active ? styles.countTextActive : styles.countTextInactive,
                        isEmergency &&
                          (active ? styles.countTextEmergencyActive : styles.countTextEmergency),
                        isWarning &&
                          (active ? styles.countTextWarningActive : styles.countTextWarning),
                      ]}
                    >
                      {option.count}
                    </ThemedText>
                  </View>
                ) : null}
              </Pressable>
            </React.Fragment>
          );
        })}
      </View>
    </ScrollView>
  );

  if (edgeFade) {
    return (
      <View
        onLayout={handleViewportLayout}
        style={[
          styles.edgeFadeViewport,
          (fullWidth || isUnderline) && styles.scrollFullWidth,
          style,
          edgeFadeStyle,
        ]}
      >
        {scrollViewElement}
      </View>
    );
  }

  return scrollViewElement;
}

const styles = StyleSheet.create({
  edgeFadeViewport: {
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  scrollInsideFade: {
    width: '100%',
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
    ...(Platform.OS === 'web' ? ({ overscrollBehaviorX: 'none' } as any) : null),
  },
  scrollUnderline: {
    width: '100%',
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
  },
  scrollFullWidth: {
    width: '100%',
  },
  track: {
    flexGrow: 0,
  },
  trackFullWidth: {
    flexGrow: 1,
    minWidth: '100%',
  },
  groupBase: {
    position: 'relative',
    flexDirection: 'row',
    flexWrap: 'nowrap',
    flexShrink: 0,
    alignItems: 'center',
    ...(Platform.OS === 'web' ? ({ isolation: 'isolate' } as any) : null),
  },
  groupDivider: {
    width: 1,
    height: 16,
    backgroundColor: theme.colors.borderLight,
    marginHorizontal: theme.spacing.xs,
    flexShrink: 0,
  },
  tabLayer: {
    position: 'relative',
    zIndex: 2,
  },
  slidingUnderline: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    zIndex: 3,
    ...(webTransition(['transform', 'width'], motionDurations.drawer, motionEasings.out) as any),
  },
  slidingSegmentPill: {
    position: 'absolute',
    left: 0,
    top: 3,
    bottom: 3,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    zIndex: 0,
    ...theme.shadows.brandSubtle,
    ...(webTransition(['left', 'width'], motionDurations.drawer, motionEasings.out) as any),
  },
  groupFullWidth: {
    width: '100%',
  },
  groupSegmented: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: 3,
    gap: 2,
    alignSelf: 'flex-start',
  },
  groupUnderline: {
    gap: theme.spacing.xs,
    alignSelf: 'flex-start',
  },
  groupPills: {
    gap: theme.spacing.xs + 2,
    alignSelf: 'flex-start',
    paddingVertical: 1,
  },
  segment: {
    minHeight: theme.sizes.controlSm - 2,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.transparent,
    flexDirection: 'row',
    flexWrap: 'nowrap',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs + 2,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
          transition:
            'background-color 140ms cubic-bezier(0.2, 0, 0, 1), border-color 140ms cubic-bezier(0.2, 0, 0, 1), box-shadow 140ms cubic-bezier(0.2, 0, 0, 1), color 140ms ease',
        } as any)
      : {}),
  },
  segmentSm: {
    minHeight: theme.sizes.controlSm - 4,
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: 3,
    gap: theme.spacing.xs + 1,
  },
  segmentLg: {
    minHeight: theme.sizes.controlMd - 2,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  underlineTab: {
    minHeight: theme.sizes.controlSm + 4,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: 2,
    borderBottomColor: theme.colors.transparent,
    borderTopLeftRadius: theme.radii.md,
    borderTopRightRadius: theme.radii.md,
    flexDirection: 'row',
    flexWrap: 'nowrap',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs + 2,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
          transition:
            'background-color 140ms cubic-bezier(0.2, 0, 0, 1), border-color 140ms cubic-bezier(0.2, 0, 0, 1), color 140ms ease',
        } as any)
      : {}),
  },
  underlineTabSm: {
    minHeight: theme.sizes.controlSm,
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: theme.spacing.xs + 2,
  },
  underlineTabLg: {
    minHeight: theme.sizes.controlMd + 2,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm + 2,
  },
  pillTab: {
    minHeight: theme.sizes.controlSm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs + 1,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    flexDirection: 'row',
    flexWrap: 'nowrap',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs + 2,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
          transition:
            'background-color 140ms cubic-bezier(0.2, 0, 0, 1), border-color 140ms cubic-bezier(0.2, 0, 0, 1), color 140ms ease',
        } as any)
      : {}),
  },
  pillTabSm: {
    minHeight: theme.sizes.controlSm - 4,
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: 3,
    gap: theme.spacing.xs + 1,
  },
  pillTabLg: {
    minHeight: theme.sizes.controlMd - 2,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  pillTabActive: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
  },
  pillTabHover: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.primaryBorder,
  },
  pillTabPressed: {
    backgroundColor: theme.colors.primarySubtle,
  },
  tabFullWidth: {
    flex: 1,
    minWidth: 0,
  },
  segmentIconOnly: {
    minWidth: theme.sizes.controlSm,
    paddingHorizontal: theme.spacing.sm,
  },
  labelText: {
    flexShrink: 0,
  },
  labelTextInactive: {
    fontWeight: '500',
  },
  segmentActive: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    ...theme.shadows.brandSubtle,
  },
  segmentHover: {
    backgroundColor: theme.colors.surface,
  },
  segmentPressed: {
    backgroundColor: theme.colors.primaryLight,
  },
  underlineTabActive: {
    borderBottomColor: theme.colors.primary,
  },
  underlineTabHover: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  underlineTabPressed: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  segmentDisabled: {
    opacity: 0.5,
    ...(Platform.OS === 'web' ? ({ cursor: 'not-allowed' } as any) : {}),
  },
  countBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 20,
    flexShrink: 0,
  },
  countBadgeActive: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primaryBorder,
  },
  countBadgeInactive: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
  },
  countBadgeEmergency: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
  },
  countBadgeEmergencyActive: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergency,
  },
  countBadgeWarning: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  countBadgeWarningActive: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warning,
  },
  countText: {
    fontVariant: ['tabular-nums'],
  },
  countTextActive: {
    color: theme.colors.primaryDark,
  },
  countTextInactive: {
    color: theme.colors.textSecondary,
  },
  countTextEmergency: {
    color: theme.colors.emergencyText,
  },
  countTextEmergencyActive: {
    color: theme.colors.emergency,
  },
  countTextWarning: {
    color: theme.colors.warningText,
  },
  countTextWarningActive: {
    color: theme.colors.warning,
  },
});
