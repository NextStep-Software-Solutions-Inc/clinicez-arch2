import React, { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import * as ReactNative from 'react-native';
import type * as SvgModuleType from 'react-native-svg';
import type * as LucideType from 'lucide-react-native';

const AccessibilityInfo =
  (ReactNative as any).AccessibilityInfo ?? (ReactNative as any).default?.AccessibilityInfo;
const Animated = (ReactNative as any).Animated ?? (ReactNative as any).default?.Animated;
const Modal = (ReactNative as any).Modal ?? (ReactNative as any).default?.Modal;
const Platform = (ReactNative as any).Platform ?? (ReactNative as any).default?.Platform;
const Pressable = (ReactNative as any).Pressable ?? (ReactNative as any).default?.Pressable;
const StyleSheet = (ReactNative as any).StyleSheet ?? (ReactNative as any).default?.StyleSheet;
const Text = (ReactNative as any).Text ?? (ReactNative as any).default?.Text;
const View = (ReactNative as any).View ?? (ReactNative as any).default?.View;
const rnUseWindowDimensions: (() => { width: number; height: number }) | undefined =
  (ReactNative as any).useWindowDimensions ??
  (ReactNative as any).default?.useWindowDimensions;

function getSvgModule(): typeof SvgModuleType | null {
  try {
    // Load lazily so headless unit tests that import screens without react-native's
    // Touchable mixin do not crash at module evaluation time.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-svg') as typeof SvgModuleType;
  } catch {
    return null;
  }
}

function getLucideModule(): typeof LucideType | null {
  try {
    // Load lazily because lucide-react-native imports react-native-svg at load time.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('lucide-react-native') as typeof LucideType;
  } catch {
    return null;
  }
}

const FallbackSafeAreaContext = React.createContext<TourSafeInsets | null>(null);
let cachedSafeAreaContext: React.Context<TourSafeInsets | null> | null = null;

function getSafeAreaInsetsContext(): React.Context<TourSafeInsets | null> {
  if (cachedSafeAreaContext) {
    return cachedSafeAreaContext;
  }
  try {
    // Load lazily so headless unit tests that mock react-native without
    // react-native-safe-area-context do not evaluate Flow codegen syntax at module import time.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-safe-area-context') as {
      SafeAreaInsetsContext?: React.Context<TourSafeInsets | null>;
    };
    cachedSafeAreaContext = mod?.SafeAreaInsetsContext ?? FallbackSafeAreaContext;
  } catch {
    cachedSafeAreaContext = FallbackSafeAreaContext;
  }
  return cachedSafeAreaContext;
}

function useSafeWindowDimensions() {
  return typeof rnUseWindowDimensions === 'function'
    ? rnUseWindowDimensions()
    : { width: 1024, height: 768 };
}
import {
  createShadows,
  darkColors,
  fontFamilies,
  fontSizeScale,
  lightColors,
  radiusScale,
  sizes,
  spaceScale,
} from '@clinicez/design-tokens';
import { useOptionalTour } from './TourContext';
import { computePopoverLayout, computeSpotlightRect } from './core/placement';
import type { TourSafeInsets, TourTheme } from './core/types';

function resolveDefaultTheme(isDark: boolean, override?: Partial<TourTheme>): TourTheme {
  const base = isDark ? darkColors : lightColors;
  return {
    overlay: override?.overlay ?? base.overlay,
    surface: override?.surface ?? base.surface,
    border: override?.border ?? base.border,
    text: override?.text ?? base.text,
    textSecondary: override?.textSecondary ?? base.textSecondary,
    textMuted: override?.textMuted ?? base.textMuted,
    primary: override?.primary ?? base.primary,
    onPrimary: override?.onPrimary ?? base.onPrimary,
    primarySubtle: override?.primarySubtle ?? base.primarySubtle,
    primaryBorder: override?.primaryBorder ?? base.primaryBorder,
    surfaceSubtle: override?.surfaceSubtle ?? base.surfaceSubtle,
    shadow: override?.shadow ?? base.shadow,
    warningBg: override?.warningBg ?? base.warningBg,
    warningBorder: override?.warningBorder ?? base.warningBorder,
    warningText: override?.warningText ?? base.warningText,
    isDark: override?.isDark ?? isDark,
  };
}

function getWebPortal(): ((children: React.ReactNode, container: Element) => React.ReactPortal) | null {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require('react-dom') as typeof import('react-dom')).createPortal;
    } catch {
      return null;
    }
  }
  return null;
}

function resolveFontFamily(weight: '400' | '500' | '600' | '700'): string | undefined {
  if (Platform.OS === 'web') return undefined;
  return fontFamilies.sans[weight];
}

export function SpotlightTourOverlay() {
  const tour = useOptionalTour();
  const safeInsets = useContext(getSafeAreaInsetsContext()) ?? {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  };
  const { width: viewportWidth, height: viewportHeight } = useSafeWindowDimensions();
  const maskId = useId();
  const fadeAnim = useRef(Animated?.Value ? new Animated.Value(0) : null).current;
  const [reduceMotion, setReduceMotion] = useState(false);
  const [popoverHeight, setPopoverHeight] = useState(210);

  useEffect(() => {
    if (Platform?.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        setReduceMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch {
        // Ignore matchMedia errors
      }
      return;
    }
    AccessibilityInfo?.isReduceMotionEnabled?.()
      .then((enabled: boolean) => setReduceMotion(Boolean(enabled)))
      .catch(() => {});
  }, []);

  const isActive = Boolean(tour?.isActive);
  const activeStep = tour?.activeStep ?? null;
  const activeStepIndex = tour?.activeStepIndex ?? 0;
  const totalSteps = tour?.totalSteps ?? 0;
  const targetRect = tour?.targetRect ?? null;

  useEffect(() => {
    if (!fadeAnim) return;
    if (!isActive || !activeStep) {
      fadeAnim.setValue(0);
      return;
    }
    if (reduceMotion || typeof Animated?.timing !== 'function') {
      fadeAnim.setValue(1);
      return;
    }
    fadeAnim.setValue(0);
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [isActive, activeStep?.id, fadeAnim, reduceMotion]);

  // Web keyboard navigation: Esc -> skip, ArrowRight/Enter -> next, ArrowLeft -> prev
  useEffect(() => {
    if (Platform?.OS !== 'web' || typeof window === 'undefined' || !isActive || !tour) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        tour.skipTour();
      } else if (event.key === 'ArrowRight' || event.key === 'Enter') {
        event.preventDefault();
        tour.nextStep();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        tour.prevStep();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActive, tour]);

  const resolvedTheme = useMemo(
    () => resolveDefaultTheme(Boolean(tour?.isDark), tour?.themeOverride),
    [tour?.isDark, tour?.themeOverride],
  );

  const shadowScale = useMemo(
    () =>
      createShadows(
        resolvedTheme as unknown as Partial<Record<string, string>>,
        Platform?.OS === 'web',
      ),
    [resolvedTheme],
  );

  if (!tour || !isActive || !activeStep) {
    return null;
  }

  const vw = Math.max(viewportWidth, 320);
  const vh = Math.max(viewportHeight, 480);

  const spotlightPadding = tour.targetPadding ?? spaceScale.sm;
  const spotlightRadius = tour.targetRadius ?? radiusScale.md;

  const spotlightRect = targetRect
    ? computeSpotlightRect(targetRect, spotlightPadding, { width: vw, height: vh })
    : null;

  const maxCardWidth = Math.min(360, Math.max(260, vw - safeInsets.left - safeInsets.right - spaceScale['2xl']));

  const layout = computePopoverLayout(
    spotlightRect,
    { width: vw, height: vh },
    { width: maxCardWidth, height: popoverHeight },
    activeStep.placement ?? 'auto',
    safeInsets,
    {
      gap: spaceScale.md,
      margin: spaceScale.lg,
      cardRadius: radiusScale.lg,
    },
  );

  const isLastStep = activeStepIndex + 1 >= totalSteps;
  const isFirstStep = activeStepIndex === 0;

  const cardTranslateY =
    fadeAnim && typeof fadeAnim.interpolate === 'function'
      ? fadeAnim.interpolate({
          inputRange: [0, 1],
          outputRange: [reduceMotion ? 0 : 8, 0],
        })
      : 0;

  const webFixedStyle =
    Platform?.OS === 'web'
      ? ({ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0 } as unknown as import('react-native').ViewStyle)
      : styles.absoluteFill;

  const svgMod = getSvgModule() as Record<string, any> | null;
  const Svg = svgMod?.default ?? svgMod?.Svg;
  const Defs = svgMod?.Defs;
  const Mask = svgMod?.Mask;
  const Rect = svgMod?.Rect;
  const lucideMod = getLucideModule() as Record<string, any> | null;
  const ArrowLeft = lucideMod?.ArrowLeft;
  const ArrowRight = lucideMod?.ArrowRight;
  const Check = lucideMod?.Check;
  const X = lucideMod?.X;
  const canRenderSvgMask = Boolean(Svg && Defs && Mask && Rect);
  const CardContainer = Animated?.View ?? View;

  const overlayContent = (
    <View
      style={[styles.overlayRoot, webFixedStyle]}
      pointerEvents="box-none"
    >
      {/* Dimmed backdrop with optional rounded-rect spotlight cutout */}
      <Pressable
        onPress={() => {}}
        accessible={false}
        style={styles.absoluteFill}
      >
        {canRenderSvgMask ? (
          <Svg width={vw} height={vh} style={styles.absoluteFill}>
            <Defs>
              <Mask id={maskId}>
                <Rect x={0} y={0} width={vw} height={vh} fill="#FFFFFF" />
                {spotlightRect ? (
                  <Rect
                    x={spotlightRect.x}
                    y={spotlightRect.y}
                    width={spotlightRect.width}
                    height={spotlightRect.height}
                    rx={spotlightRadius}
                    ry={spotlightRadius}
                    fill="#000000"
                  />
                ) : null}
              </Mask>
            </Defs>
            <Rect
              x={0}
              y={0}
              width={vw}
              height={vh}
              fill={resolvedTheme.overlay}
              mask={`url(#${maskId})`}
            />
          </Svg>
        ) : (
          <View style={[styles.absoluteFill, { backgroundColor: resolvedTheme.overlay }]} />
        )}
      </Pressable>

      {/* Primary focus ring around spotlight */}
      {spotlightRect ? (
        <View
          pointerEvents="none"
          style={[
            styles.focusRing,
            {
              left: spotlightRect.x,
              top: spotlightRect.y,
              width: spotlightRect.width,
              height: spotlightRect.height,
              borderRadius: spotlightRadius,
              borderColor: resolvedTheme.primary,
            },
          ]}
        />
      ) : null}

      {/* Ephemeral Sample Preview Mode Pill Banner */}
      {tour.isSampleModeActive ? (
        <View
          pointerEvents="none"
          style={[
            styles.sampleBannerWrap,
            {
              top: Math.max(spaceScale.md, safeInsets.top + spaceScale.sm),
            },
          ]}
        >
          <View
            style={[
              styles.sampleBannerPill,
              shadowScale.sm,
              {
                backgroundColor: resolvedTheme.warningBg,
                borderColor: resolvedTheme.warningBorder,
                borderRadius: radiusScale.full,
                paddingHorizontal: spaceScale.md,
                paddingVertical: spaceScale.xs,
              },
            ]}
          >
            <Text
              style={[
                styles.sampleBannerText,
                {
                  color: resolvedTheme.warningText,
                  fontFamily: resolveFontFamily('600'),
                },
              ]}
              numberOfLines={1}
            >
              {tour.sampleBannerLabel}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Popover Tooltip Card */}
      <CardContainer
        accessibilityViewIsModal
        accessibilityLabel={`${activeStep.title}. Step ${activeStepIndex + 1} of ${totalSteps}`}
        onLayout={(e: { nativeEvent: { layout: { height: number } } }) => {
          const measuredH = Math.ceil(e.nativeEvent.layout.height);
          if (measuredH > 0 && Math.abs(measuredH - popoverHeight) > 4) {
            setPopoverHeight(measuredH);
          }
        }}
        style={[
          styles.card,
          shadowScale.lg,
          {
            left: layout.left,
            top: layout.top,
            width: maxCardWidth,
            backgroundColor: resolvedTheme.surface,
            borderColor: resolvedTheme.border,
            borderRadius: radiusScale.lg,
            padding: spaceScale.lg,
            opacity: fadeAnim ?? 1,
            transform: [{ translateY: cardTranslateY }],
          },
        ]}
      >
        {/* Top metadata row: Badge + Step counter + Close */}
        <View style={styles.cardHeader}>
          <View style={styles.metaRow}>
            {activeStep.badge ? (
              <View
                style={[
                  styles.badgePill,
                  {
                    backgroundColor: resolvedTheme.primarySubtle,
                    borderColor: resolvedTheme.primaryBorder,
                    borderRadius: radiusScale.full,
                    paddingHorizontal: spaceScale.sm,
                    paddingVertical: spaceScale.xxs,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color: resolvedTheme.primary,
                      fontFamily: resolveFontFamily('600'),
                    },
                  ]}
                  numberOfLines={1}
                >
                  {activeStep.badge}
                </Text>
              </View>
            ) : null}
            <Text
              style={[
                styles.stepCounter,
                {
                  color: resolvedTheme.textMuted,
                  fontFamily: resolveFontFamily('500'),
                },
              ]}
            >
              Step {activeStepIndex + 1} of {totalSteps}
            </Text>
          </View>

          <Pressable
            onPress={tour.skipTour}
            accessibilityRole="button"
            accessibilityLabel="Close tour"
            hitSlop={spaceScale.sm}
            style={({ pressed }: { pressed: boolean }) => [
              styles.closeButton,
              {
                borderRadius: radiusScale.full,
                backgroundColor: pressed ? resolvedTheme.surfaceSubtle : 'transparent',
              },
            ]}
          >
            {X ? <X size={sizes.iconSm} color={resolvedTheme.textMuted} /> : null}
          </Pressable>
        </View>

        {/* Title & Copy */}
        <Text
          style={[
            styles.title,
            {
              color: resolvedTheme.text,
              fontFamily: resolveFontFamily('700'),
              marginTop: spaceScale.xs,
            },
          ]}
        >
          {activeStep.title}
        </Text>
        <Text
          style={[
            styles.description,
            {
              color: resolvedTheme.textSecondary,
              fontFamily: resolveFontFamily('400'),
              marginTop: spaceScale.xs,
            },
          ]}
        >
          {activeStep.description}
        </Text>

        {/* Progress dots */}
        {totalSteps > 1 ? (
          <View style={[styles.dotsRow, { marginTop: spaceScale.md, gap: spaceScale.xs }]}>
            {Array.from({ length: totalSteps }).map((_, idx) => {
              const active = idx === activeStepIndex;
              return (
                <View
                  key={idx}
                  style={[
                    styles.dot,
                    {
                      width: active ? spaceScale.lg : spaceScale.xs + 2,
                      height: spaceScale.xs + 2,
                      borderRadius: radiusScale.full,
                      backgroundColor: active ? resolvedTheme.primary : resolvedTheme.border,
                    },
                  ]}
                />
              );
            })}
          </View>
        ) : null}

        {/* Footer navigation controls */}
        <View style={[styles.footer, { marginTop: spaceScale.lg }]}>
          <Pressable
            onPress={tour.skipTour}
            accessibilityRole="button"
            accessibilityLabel="Skip tour"
            style={({ pressed }: { pressed: boolean }) => [
              styles.skipBtn,
              {
                borderRadius: radiusScale.md,
                paddingHorizontal: spaceScale.sm,
                opacity: pressed ? 0.65 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.skipText,
                {
                  color: resolvedTheme.textMuted,
                  fontFamily: resolveFontFamily('500'),
                },
              ]}
            >
              Skip
            </Text>
          </Pressable>

          <View style={[styles.navActions, { gap: spaceScale.sm }]}>
            {!isFirstStep ? (
              <Pressable
                onPress={tour.prevStep}
                accessibilityRole="button"
                accessibilityLabel="Previous step"
                style={({ pressed }: { pressed: boolean }) => [
                  styles.secondaryBtn,
                  {
                    borderColor: resolvedTheme.border,
                    backgroundColor: pressed ? resolvedTheme.surfaceSubtle : resolvedTheme.surface,
                    borderRadius: radiusScale.md,
                    paddingHorizontal: spaceScale.md,
                  },
                ]}
              >
                {ArrowLeft ? <ArrowLeft size={sizes.iconSm - 2} color={resolvedTheme.text} /> : null}
                <Text
                  style={[
                    styles.secondaryBtnText,
                    {
                      color: resolvedTheme.text,
                      fontFamily: resolveFontFamily('600'),
                    },
                  ]}
                >
                  Back
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={tour.nextStep}
              accessibilityRole="button"
              accessibilityLabel={isLastStep ? 'Finish tour' : 'Next step'}
              style={({ pressed }: { pressed: boolean }) => [
                styles.primaryBtn,
                {
                  backgroundColor: resolvedTheme.primary,
                  borderRadius: radiusScale.md,
                  paddingHorizontal: spaceScale.lg,
                  opacity: pressed ? 0.88 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.primaryBtnText,
                  {
                    color: resolvedTheme.onPrimary,
                    fontFamily: resolveFontFamily('600'),
                  },
                ]}
              >
                {isLastStep ? 'Done' : 'Next'}
              </Text>
              {isLastStep ? (
                Check ? <Check size={sizes.iconSm - 2} color={resolvedTheme.onPrimary} /> : null
              ) : (
                ArrowRight ? <ArrowRight size={sizes.iconSm - 2} color={resolvedTheme.onPrimary} /> : null
              )}
            </Pressable>
          </View>
        </View>
      </CardContainer>
    </View>
  );

  if (Platform?.OS === 'web' || !Modal) {
    const createPortal = getWebPortal();
    if (createPortal && typeof document !== 'undefined' && document.body) {
      return createPortal(overlayContent, document.body);
    }
    return overlayContent;
  }

  return (
    <Modal
      visible={isActive}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={tour.skipTour}
    >
      {overlayContent}
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    zIndex: 9500,
  },
  absoluteFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  focusRing: {
    position: 'absolute',
    borderWidth: 2,
  },
  sampleBannerWrap: {
    position: 'absolute',
    left: spaceScale.lg,
    right: spaceScale.lg,
    alignItems: 'center',
    zIndex: 9510,
  },
  sampleBannerPill: {
    borderWidth: sizes.borderWidth,
  },
  sampleBannerText: {
    fontSize: fontSizeScale.xs,
    lineHeight: 16,
  },
  card: {
    position: 'absolute',
    borderWidth: sizes.borderWidth,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spaceScale.sm,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spaceScale.sm,
    flexShrink: 1,
  },
  badgePill: {
    borderWidth: sizes.borderWidth,
  },
  badgeText: {
    fontSize: fontSizeScale.xs,
    lineHeight: 16,
  },
  stepCounter: {
    fontSize: fontSizeScale.xs,
    lineHeight: 16,
  },
  closeButton: {
    width: sizes.controlSm,
    height: sizes.controlSm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: fontSizeScale.lg,
    lineHeight: 22,
  },
  description: {
    fontSize: fontSizeScale.sm,
    lineHeight: 20,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dot: {},
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spaceScale.sm,
  },
  skipBtn: {
    minHeight: sizes.controlMd,
    justifyContent: 'center',
  },
  skipText: {
    fontSize: fontSizeScale.sm,
  },
  navActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  secondaryBtn: {
    minHeight: sizes.controlMd,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spaceScale.xs,
    borderWidth: sizes.borderWidth,
  },
  secondaryBtnText: {
    fontSize: fontSizeScale.sm,
  },
  primaryBtn: {
    minHeight: sizes.controlMd,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spaceScale.xs,
  },
  primaryBtnText: {
    fontSize: fontSizeScale.sm,
  },
});
