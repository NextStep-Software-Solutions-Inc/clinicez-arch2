import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { motionDurations, motionEasings, prefersReducedMotion } from '../../constants/motion';
import Icon from '../ui/Icon';
import { theme } from '../../constants/theme';

const STYLE_ELEMENT_ID = 'clinicez-chart-motion-styles-v5';

let stylesInjected = false;

/**
 * Injects lightweight GPU-composited CSS animations & transitions for Patient Chart
 * interactions once per web document. Honors `prefers-reduced-motion: reduce`.
 */
export function ensureChartMotionStyles(): void {
  if (stylesInjected || Platform.OS !== 'web' || typeof document === 'undefined') {
    return;
  }
  if (typeof document.getElementById !== 'function' || typeof document.createElement !== 'function') {
    return;
  }

  const head = document.head || document.getElementsByTagName('head')[0];
  if (!head) return;

  for (const legacyId of [
    'clinicez-chart-motion-styles',
    'clinicez-chart-motion-styles-v2',
    'clinicez-chart-motion-styles-v3',
    'clinicez-chart-motion-styles-v4',
  ]) {
    const legacyEl = document.getElementById(legacyId);
    if (legacyEl && legacyEl.parentNode) {
      legacyEl.parentNode.removeChild(legacyEl);
    }
  }

  const existingEl = document.getElementById(STYLE_ELEMENT_ID);
  const styleEl = existingEl || document.createElement('style');
  styleEl.id = STYLE_ELEMENT_ID;
  styleEl.textContent = `
@keyframes clinicezChartPanelEnter {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes clinicezChartModalEnter {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
@keyframes clinicezChartDrawerEnter {
  from {
    opacity: 0;
    transform: translateX(44px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
@keyframes clinicezChartSplitRailEnter {
  from {
    opacity: 0;
    transform: translateX(-16px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
@keyframes clinicezChartOverlayEnter {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
[data-chart-collapsible="true"] {
  display: grid !important;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 240ms ${motionEasings.out}, opacity 200ms ${motionEasings.standard};
  will-change: grid-template-rows, opacity;
}
[data-chart-collapsible="true"][data-expanded="true"] {
  grid-template-rows: 1fr;
  opacity: 1;
}
[data-chart-collapsible-inner="true"] {
  overflow: hidden !important;
  min-height: 0 !important;
}
[data-chart-panel-enter="true"] {
  animation: clinicezChartPanelEnter ${motionDurations.base}ms ${motionEasings.out} both;
}
[data-chart-modal-enter="true"] {
  animation: clinicezChartModalEnter ${motionDurations.drawer}ms ${motionEasings.out} both;
  transition: width 220ms ${motionEasings.out}, max-width 220ms ${motionEasings.out}, height 220ms ${motionEasings.out}, border-radius 220ms ${motionEasings.out};
}
[data-chart-drawer-enter="true"] {
  animation: clinicezChartDrawerEnter 220ms ${motionEasings.out} both;
}
[data-chart-split-rail-enter="true"] {
  animation: clinicezChartSplitRailEnter ${motionDurations.drawer}ms ${motionEasings.out} both;
}
[data-chart-overlay-enter="true"] {
  animation: clinicezChartOverlayEnter 160ms ${motionEasings.standard} both;
}
[data-chart-chevron="true"] {
  transition: transform ${motionDurations.base}ms ${motionEasings.standard};
  transform: rotate(0deg);
}
[data-chart-chevron="true"][data-rotated="true"] {
  transform: rotate(180deg);
}
[data-chart-tab-indicator="true"] {
  transition: left ${motionDurations.drawer}ms ${motionEasings.out}, transform ${motionDurations.drawer}ms ${motionEasings.out}, width ${motionDurations.drawer}ms ${motionEasings.out}, opacity ${motionDurations.fast}ms ease;
}
[data-chart-tooth-cell="true"] {
  transition: transform 180ms ${motionEasings.out}, border-color 180ms ${motionEasings.standard}, background-color 180ms ${motionEasings.standard}, box-shadow 180ms ${motionEasings.standard};
  will-change: transform;
}
[data-chart-tooth-cell="true"]:hover {
  transform: translateY(-1px);
}
[data-chart-tooth-cell="true"][data-selected="true"] {
  transform: translateY(-1px);
}
[data-chart-tooth-cell="true"]:active {
  transform: scale(0.97);
}
[data-tooth-inspector-stage="true"] {
  transition: opacity 180ms ${motionEasings.out}, transform 200ms ${motionEasings.out};
  opacity: 1;
  transform: translateY(0);
  will-change: opacity, transform;
}
[data-tooth-inspector-stage="true"][data-phase="exiting"] {
  transition: opacity 110ms ease-out, transform 110ms ease-out;
  opacity: 0;
  transform: translateY(-4px);
}
[data-tooth-inspector-stage="true"][data-phase="entering"] {
  transition: none;
  opacity: 0;
  transform: translateY(5px);
}
[data-odontogram-stage="true"],
[data-chart-slide-stage="true"] {
  transition: opacity 210ms ${motionEasings.out}, transform 240ms ${motionEasings.out};
  opacity: 1;
  transform: translateX(0) scale(1);
  will-change: opacity, transform;
}
[data-odontogram-stage="true"][data-phase="exiting-left"],
[data-chart-slide-stage="true"][data-phase="exiting-left"] {
  transition: opacity 115ms ease-out, transform 115ms ease-out;
  opacity: 0;
  transform: translateX(-14px) scale(0.99);
}
[data-odontogram-stage="true"][data-phase="exiting-right"],
[data-chart-slide-stage="true"][data-phase="exiting-right"] {
  transition: opacity 115ms ease-out, transform 115ms ease-out;
  opacity: 0;
  transform: translateX(14px) scale(0.99);
}
[data-odontogram-stage="true"][data-phase="entering-right"],
[data-chart-slide-stage="true"][data-phase="entering-right"] {
  transition: none;
  opacity: 0;
  transform: translateX(14px) scale(0.99);
}
[data-odontogram-stage="true"][data-phase="entering-left"],
[data-chart-slide-stage="true"][data-phase="entering-left"] {
  transition: none;
  opacity: 0;
  transform: translateX(-14px) scale(0.99);
}
[data-chart-organ-card="true"] {
  transition: transform ${motionDurations.fast}ms ${motionEasings.standard}, border-color ${motionDurations.fast}ms ease, box-shadow ${motionDurations.fast}ms ease;
}
[data-chart-organ-card="true"]:hover {
  transform: translateY(-1px);
}
[data-chart-interactive="true"] {
  transition: background-color ${motionDurations.fast}ms ${motionEasings.standard}, border-color ${motionDurations.fast}ms ${motionEasings.standard}, color ${motionDurations.fast}ms ${motionEasings.standard}, transform ${motionDurations.instant}ms ${motionEasings.standard}, box-shadow ${motionDurations.fast}ms ${motionEasings.standard};
}
@media (prefers-reduced-motion: reduce) {
  [data-chart-collapsible="true"],
  [data-chart-panel-enter="true"],
  [data-chart-modal-enter="true"],
  [data-chart-drawer-enter="true"],
  [data-chart-split-rail-enter="true"],
  [data-chart-overlay-enter="true"],
  [data-chart-chevron="true"],
  [data-chart-tab-indicator="true"],
  [data-chart-tooth-cell="true"],
  [data-tooth-inspector-stage="true"],
  [data-odontogram-stage="true"],
  [data-chart-slide-stage="true"],
  [data-chart-organ-card="true"],
  [data-chart-interactive="true"] {
    animation: none !important;
    transition: none !important;
  }
  [data-chart-tooth-cell="true"]:hover,
  [data-chart-tooth-cell="true"][data-selected="true"],
  [data-chart-tooth-cell="true"]:active,
  [data-tooth-inspector-stage="true"][data-phase="exiting"],
  [data-tooth-inspector-stage="true"][data-phase="entering"],
  [data-odontogram-stage="true"][data-phase="exiting-left"],
  [data-odontogram-stage="true"][data-phase="exiting-right"],
  [data-odontogram-stage="true"][data-phase="entering-left"],
  [data-odontogram-stage="true"][data-phase="entering-right"],
  [data-chart-slide-stage="true"][data-phase="exiting-left"],
  [data-chart-slide-stage="true"][data-phase="exiting-right"],
  [data-chart-slide-stage="true"][data-phase="entering-left"],
  [data-chart-slide-stage="true"][data-phase="entering-right"],
  [data-chart-organ-card="true"]:hover {
    transform: none !important;
  }
}
`;
  if (!existingEl) {
    head.appendChild(styleEl);
  }
  stylesInjected = true;
}

export interface CollapsibleSectionProps {
  expanded: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  innerStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Smooth auto-height collapsible container:
 * - Web: CSS Grid `0fr → 1fr` + opacity transition (zero hardcoded maxHeight, zero jump).
 * - Native: `LayoutAnimation` + native-driver opacity fade.
 * - Unmounts cleanly when collapsed (initial & post-close) to preserve SSR/test behavior.
 */
export function CollapsibleSection({
  expanded,
  children,
  style,
  innerStyle,
  testID,
}: CollapsibleSectionProps) {
  const [shouldRender, setShouldRender] = useState(expanded);
  const [visualExpanded, setVisualExpanded] = useState(expanded);
  const nativeOpacity = useRef(new Animated.Value(expanded ? 1 : 0)).current;
  const isFirstRender = useRef(true);

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      setShouldRender(expanded);
      setVisualExpanded(expanded);
      nativeOpacity.setValue(expanded ? 1 : 0);
      return;
    }

    const reduced = prefersReducedMotion();

    if (Platform.OS === 'web') {
      if (reduced) {
        setShouldRender(expanded);
        setVisualExpanded(expanded);
        return;
      }

      if (expanded) {
        setShouldRender(true);
        let raf1 = 0;
        let raf2 = 0;
        if (typeof requestAnimationFrame === 'function') {
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              setVisualExpanded(true);
            });
          });
        } else {
          setVisualExpanded(true);
        }
        return () => {
          if (typeof cancelAnimationFrame === 'function') {
            if (raf1) cancelAnimationFrame(raf1);
            if (raf2) cancelAnimationFrame(raf2);
          }
        };
      }

      setVisualExpanded(false);
      const timer = setTimeout(() => {
        setShouldRender(false);
      }, 230);
      return () => clearTimeout(timer);
    }

    // Native iOS / Android
    if (expanded) {
      setShouldRender(true);
      setVisualExpanded(true);
      if (!reduced && typeof Animated.timing === 'function') {
        nativeOpacity.setValue(0);
        Animated.timing(nativeOpacity, {
          toValue: 1,
          duration: motionDurations.base,
          useNativeDriver: true,
        }).start();
      } else {
        nativeOpacity.setValue(1);
      }
    } else {
      setVisualExpanded(false);
      setShouldRender(false);
      nativeOpacity.setValue(0);
    }
  }, [expanded, nativeOpacity]);

  if (!shouldRender) {
    return null;
  }

  if (Platform.OS === 'web') {
    const outerDataProps = {
      dataSet: {
        chartCollapsible: 'true',
        expanded: visualExpanded ? 'true' : 'false',
      },
    } as Record<string, unknown>;
    const innerDataProps = {
      dataSet: {
        chartCollapsibleInner: 'true',
      },
    } as Record<string, unknown>;

    return (
      <View testID={testID} style={style} {...outerDataProps}>
        <View style={innerStyle} {...innerDataProps}>
          {children}
        </View>
      </View>
    );
  }

  return (
    <Animated.View testID={testID} style={[style, { opacity: nativeOpacity }]}>
      <View style={innerStyle}>{children}</View>
    </Animated.View>
  );
}

export interface AnimatedChartPanelProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Lightweight entrance wrapper (fade + subtle 6px upward settle) for chart tab panes,
 * sub-tab panels, and tooth inspector transitions. Pass a React `key` (e.g. `activeTab`)
 * to re-trigger cleanly on view switches.
 */
export function AnimatedChartPanel({
  children,
  style,
  testID,
}: AnimatedChartPanelProps) {
  const opacity = useRef(new Animated.Value(Platform.OS === 'web' ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(Platform.OS === 'web' ? 0 : 6)).current;

  useEffect(() => {
    ensureChartMotionStyles();
    if (Platform.OS === 'web' || prefersReducedMotion()) return;
    if (typeof Animated.parallel !== 'function' || typeof Animated.timing !== 'function') {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: motionDurations.base,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: motionDurations.base,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, translateY]);

  if (Platform.OS === 'web') {
    const webProps = {
      dataSet: { chartPanelEnter: 'true' },
    } as Record<string, unknown>;
    return (
      <View testID={testID} style={style} {...webProps}>
        {children}
      </View>
    );
  }

  return (
    <Animated.View
      testID={testID}
      style={[style, { opacity, transform: [{ translateY }] }]}
    >
      {children}
    </Animated.View>
  );
}

export interface RotatingChevronProps {
  rotated: boolean;
  size?: number;
  color?: string;
}

/**
 * Smooth 180-degree rotating chevron indicator for collapsible panels and accordions.
 */
export function RotatingChevron({
  rotated,
  size = theme.sizes.iconSm,
  color = theme.colors.textSecondary,
}: RotatingChevronProps) {
  const rotateAnim = useRef(new Animated.Value(rotated ? 1 : 0)).current;

  useEffect(() => {
    ensureChartMotionStyles();
    if (Platform.OS === 'web') return;
    if (prefersReducedMotion() || typeof Animated.timing !== 'function') {
      rotateAnim.setValue(rotated ? 1 : 0);
      return;
    }
    Animated.timing(rotateAnim, {
      toValue: rotated ? 1 : 0,
      duration: motionDurations.base,
      useNativeDriver: true,
    }).start();
  }, [rotated, rotateAnim]);

  if (Platform.OS === 'web') {
    const webProps = {
      dataSet: {
        chartChevron: 'true',
        rotated: rotated ? 'true' : 'false',
      },
    } as Record<string, unknown>;
    return (
      <View {...webProps}>
        <Icon name="chevronDown" size={size} color={color} />
      </View>
    );
  }

  const rotate =
    typeof rotateAnim.interpolate === 'function'
      ? rotateAnim.interpolate({
          inputRange: [0, 1],
          outputRange: ['0deg', '180deg'],
        })
      : rotated
        ? '180deg'
        : '0deg';

  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Icon name="chevronDown" size={size} color={color} />
    </Animated.View>
  );
}
