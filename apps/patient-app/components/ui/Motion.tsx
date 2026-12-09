import React, { useEffect, useRef, useState } from 'react';
import * as RN from 'react-native';
import {
  Platform,
  View,
  type Animated as AnimatedType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  motionDurations,
  motionEasings,
  prefersReducedMotion,
} from '../../constants/motion';

const Animated = (RN as unknown as { Animated?: typeof AnimatedType }).Animated;
const LayoutAnimation = (RN as unknown as { LayoutAnimation?: typeof RN.LayoutAnimation })
  .LayoutAnimation;
const UIManager = (RN as unknown as { UIManager?: typeof RN.UIManager }).UIManager;

const MOTION_STYLE_ID = 'clinicez-patient-ui-motion-v1';

let injected = false;
let androidLayoutInit = false;

function enableAndroidLayoutAnimationOnce(): void {
  if (androidLayoutInit || Platform.OS !== 'android') return;
  androidLayoutInit = true;
  try {
    if (typeof UIManager?.setLayoutAnimationEnabledExperimental === 'function') {
      UIManager.setLayoutAnimationEnabledExperimental(true);
    }
  } catch {
    // Ignore on Fabric / New Architecture where LayoutAnimation works out of the box.
  }
}

/**
 * Injects GPU-composited keyframes and CSS grid collapsible transitions once per document.
 * Strictly honors `prefers-reduced-motion: reduce`.
 */
export function ensureUiMotionStyles(): void {
  if (injected || Platform.OS !== 'web' || typeof document === 'undefined') {
    return;
  }
  if (
    typeof document.getElementById !== 'function' ||
    typeof document.createElement !== 'function'
  ) {
    return;
  }

  const head = document.head || document.getElementsByTagName('head')[0];
  if (!head) return;

  const existing = document.getElementById(MOTION_STYLE_ID);
  const el = existing || document.createElement('style');
  el.id = MOTION_STYLE_ID;
  el.textContent = `
@keyframes clinicezUiCardEnter {
  from {
    opacity: 0;
    transform: translate3d(0, 6px, 0);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}

[data-ui-collapsible="true"] {
  display: grid !important;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows ${motionDurations.collapsible}ms ${motionEasings.out}, opacity ${motionDurations.base}ms ${motionEasings.standard};
  will-change: grid-template-rows, opacity;
}
[data-ui-collapsible="true"][data-expanded="true"] {
  grid-template-rows: 1fr;
  opacity: 1;
}
[data-ui-collapsible-inner="true"] {
  overflow: hidden !important;
  min-height: 0 !important;
}

[data-ui-stage="true"] {
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transition: opacity ${motionDurations.base}ms ${motionEasings.out}, transform ${motionDurations.base}ms ${motionEasings.out};
  will-change: opacity, transform;
}
[data-ui-stage="true"][data-dimmed="true"] {
  opacity: 0.72;
}
[data-ui-stage="true"][data-phase="exiting-left"] {
  transition: opacity ${motionDurations.exit}ms ${motionEasings.in}, transform ${motionDurations.exit}ms ${motionEasings.in};
  opacity: 0;
  transform: translate3d(-10px, 0, 0);
}
[data-ui-stage="true"][data-phase="exiting-right"] {
  transition: opacity ${motionDurations.exit}ms ${motionEasings.in}, transform ${motionDurations.exit}ms ${motionEasings.in};
  opacity: 0;
  transform: translate3d(10px, 0, 0);
}
[data-ui-stage="true"][data-phase="exiting-fade"] {
  transition: opacity ${motionDurations.exit}ms ${motionEasings.in}, transform ${motionDurations.exit}ms ${motionEasings.in};
  opacity: 0;
  transform: translate3d(0, -4px, 0);
}
[data-ui-stage="true"][data-phase="entering-right"] {
  transition: none !important;
  opacity: 0;
  transform: translate3d(10px, 0, 0);
}
[data-ui-stage="true"][data-phase="entering-left"] {
  transition: none !important;
  opacity: 0;
  transform: translate3d(-10px, 0, 0);
}
[data-ui-stage="true"][data-phase="entering-fade"] {
  transition: none !important;
  opacity: 0;
  transform: translate3d(0, 5px, 0);
}

[data-ui-card-enter="true"] {
  animation: clinicezUiCardEnter ${motionDurations.base}ms ${motionEasings.out} both;
}

@media (prefers-reduced-motion: reduce) {
  [data-ui-collapsible="true"],
  [data-ui-stage="true"],
  [data-ui-card-enter="true"] {
    animation: none !important;
    transition: none !important;
    transform: none !important;
  }
}
`;
  if (!existing) {
    head.appendChild(el);
  }
  injected = true;
}

export interface MotionCollapsibleProps {
  expanded: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  innerStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Smooth auto-height collapsible container for filter drawers and inline trays.
 * Uses CSS Grid `0fr -> 1fr` on Web and `LayoutAnimation` + native opacity on mobile.
 */
export function MotionCollapsible({
  expanded,
  children,
  style,
  innerStyle,
  testID,
}: MotionCollapsibleProps) {
  const [shouldRender, setShouldRender] = useState(expanded);
  const [visualExpanded, setVisualExpanded] = useState(expanded);
  const SafeAnimatedValue = Animated?.Value;
  const nativeOpacity = useRef(
    SafeAnimatedValue
      ? new SafeAnimatedValue(expanded ? 1 : 0)
      : ({ setValue: () => {}, interpolate: () => 1 } as unknown as AnimatedType.Value),
  ).current;
  const firstRenderRef = useRef(true);

  useEffect(() => {
    ensureUiMotionStyles();
    enableAndroidLayoutAnimationOnce();
  }, []);

  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      setShouldRender(expanded);
      setVisualExpanded(expanded);
      nativeOpacity.setValue(expanded ? 1 : 0);
      return;
    }

    const reduced = prefersReducedMotion();

    if (Platform.OS === 'web' || !Animated?.View) {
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
      }, motionDurations.collapsible);
      return () => clearTimeout(timer);
    }

    if (!reduced && typeof LayoutAnimation?.configureNext === 'function') {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }

    if (expanded) {
      setShouldRender(true);
      setVisualExpanded(true);
      if (!reduced && Animated && typeof Animated.timing === 'function') {
        nativeOpacity.setValue(0);
        Animated.timing(nativeOpacity, {
          toValue: 1,
          duration: motionDurations.base,
          useNativeDriver: true,
        }).start();
      } else {
        nativeOpacity.setValue(1);
      }
      return;
    }

    setVisualExpanded(false);
    setShouldRender(false);
    nativeOpacity.setValue(0);
  }, [expanded, nativeOpacity]);

  if (!shouldRender) {
    return null;
  }

  if (Platform.OS === 'web' || !Animated?.View) {
    const outerDataProps = {
      dataSet: {
        uiCollapsible: 'true',
        expanded: visualExpanded ? 'true' : 'false',
      },
    } as Record<string, unknown>;
    const innerDataProps = {
      dataSet: {
        uiCollapsibleInner: 'true',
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

type StagePhase =
  | 'idle'
  | 'exiting-left'
  | 'exiting-right'
  | 'exiting-fade'
  | 'entering-left'
  | 'entering-right'
  | 'entering-fade';

export interface MotionTransitionStageProps {
  /** Key whose change triggers a clean exit -> enter cross-transition. */
  stageKey: string;
  /** Direction of tab shift (`+1` moving right, `-1` moving left, `0` subtle fade). */
  direction?: -1 | 0 | 1;
  /** Subtle dimming while updated filter results are loading in the background. */
  dimmed?: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Two-phase exit-then-enter transition wrapper for category tabs and filtered result views.
 * Locks the outgoing view during the brief exit fade so content swaps cleanly without layout jitter.
 */
export function MotionTransitionStage({
  stageKey,
  direction = 0,
  dimmed = false,
  children,
  style,
  testID,
}: MotionTransitionStageProps) {
  const renderedKeyRef = useRef(stageKey);
  const stableChildrenRef = useRef<React.ReactNode>(children);
  const [frozenChildren, setFrozenChildren] = useState<React.ReactNode | null>(null);
  const [phase, setPhase] = useState<StagePhase>('idle');

  const SafeAnimatedValue = Animated?.Value;
  const nativeOpacity = useRef(
    SafeAnimatedValue
      ? new SafeAnimatedValue(1)
      : ({ setValue: () => {}, interpolate: () => 1 } as unknown as AnimatedType.Value),
  ).current;
  const nativeShiftX = useRef(
    SafeAnimatedValue
      ? new SafeAnimatedValue(0)
      : ({ setValue: () => {}, interpolate: () => 0 } as unknown as AnimatedType.Value),
  ).current;

  useEffect(() => {
    ensureUiMotionStyles();
  }, []);

  if (stageKey === renderedKeyRef.current && frozenChildren === null) {
    stableChildrenRef.current = children;
  }

  useEffect(() => {
    if (stageKey === renderedKeyRef.current) return;

    if (prefersReducedMotion()) {
      renderedKeyRef.current = stageKey;
      setFrozenChildren(null);
      setPhase('idle');
      return;
    }

    const exitPhase: StagePhase =
      direction > 0 ? 'exiting-left' : direction < 0 ? 'exiting-right' : 'exiting-fade';
    const enterPhase: StagePhase =
      direction > 0 ? 'entering-right' : direction < 0 ? 'entering-left' : 'entering-fade';

    // Keep previous tab's rendered tree visible during the brief exit glide.
    setFrozenChildren(stableChildrenRef.current);

    if (Platform.OS === 'web' || !Animated?.View) {
      setPhase(exitPhase);
      let raf1 = 0;
      let raf2 = 0;
      const exitTimer = setTimeout(() => {
        renderedKeyRef.current = stageKey;
        setFrozenChildren(null);
        setPhase(enterPhase);
        if (typeof requestAnimationFrame === 'function') {
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              setPhase('idle');
            });
          });
        } else {
          setPhase('idle');
        }
      }, motionDurations.exit);

      return () => {
        clearTimeout(exitTimer);
        if (typeof cancelAnimationFrame === 'function') {
          if (raf1) cancelAnimationFrame(raf1);
          if (raf2) cancelAnimationFrame(raf2);
        }
      };
    }

    // Native iOS / Android: GPU-backed opacity + X shift without spring bounce
    const exitTargetX = direction > 0 ? -10 : direction < 0 ? 10 : 0;
    const enterStartX = direction > 0 ? 10 : direction < 0 ? -10 : 0;
    let cancelled = false;

    Animated.parallel([
      Animated.timing(nativeOpacity, {
        toValue: 0,
        duration: motionDurations.exit,
        useNativeDriver: true,
      }),
      Animated.timing(nativeShiftX, {
        toValue: exitTargetX,
        duration: motionDurations.exit,
        useNativeDriver: true,
      }),
    ]).start(() => {
      if (cancelled) return;
      renderedKeyRef.current = stageKey;
      setFrozenChildren(null);
      nativeShiftX.setValue(enterStartX);
      Animated.parallel([
        Animated.timing(nativeOpacity, {
          toValue: 1,
          duration: motionDurations.base,
          useNativeDriver: true,
        }),
        Animated.timing(nativeShiftX, {
          toValue: 0,
          duration: motionDurations.base,
          useNativeDriver: true,
        }),
      ]).start(() => {
        if (!cancelled) {
          setPhase('idle');
        }
      });
    });

    return () => {
      cancelled = true;
    };
  }, [direction, nativeOpacity, nativeShiftX, stageKey]);

  const activeContent =
    frozenChildren !== null
      ? frozenChildren
      : stageKey !== renderedKeyRef.current
        ? stableChildrenRef.current
        : children;

  if (Platform.OS === 'web' || !Animated?.View) {
    const webProps = {
      dataSet: {
        uiStage: 'true',
        phase,
        dimmed: dimmed && phase === 'idle' ? 'true' : 'false',
      },
    } as Record<string, unknown>;

    return (
      <View testID={testID} style={style} {...webProps}>
        {activeContent}
      </View>
    );
  }

  if (!Animated?.View) {
    return (
      <View testID={testID} style={style}>
        {activeContent}
      </View>
    );
  }

  const combinedOpacity = dimmed
    ? Animated.multiply(nativeOpacity, 0.75)
    : nativeOpacity;

  return (
    <Animated.View
      testID={testID}
      style={[
        style,
        {
          opacity: combinedOpacity,
          transform: [{ translateX: nativeShiftX }],
        },
      ]}
    >
      {activeContent}
    </Animated.View>
  );
}

export interface MotionCardEnterProps {
  /** Index inside the list/grid; stagger caps cleanly to keep scrolling responsive. */
  index?: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Lightweight, non-bouncing entrance animation for directory cards (`opacity` + 6px lift).
 */
export function MotionCardEnter({
  index = 0,
  children,
  style,
}: MotionCardEnterProps) {
  const SafeAnimatedValue = Animated?.Value;
  const opacity = useRef(
    SafeAnimatedValue
      ? new SafeAnimatedValue(Platform.OS === 'web' ? 1 : 0)
      : ({ setValue: () => {}, interpolate: () => 1 } as unknown as AnimatedType.Value),
  ).current;
  const translateY = useRef(
    SafeAnimatedValue
      ? new SafeAnimatedValue(Platform.OS === 'web' ? 0 : 6)
      : ({ setValue: () => {}, interpolate: () => 0 } as unknown as AnimatedType.Value),
  ).current;
  const cappedDelayMs = Math.min(Math.max(index, 0), 8) * 18;

  useEffect(() => {
    ensureUiMotionStyles();
    if (Platform.OS === 'web' || prefersReducedMotion() || !Animated) return;
    if (typeof Animated.parallel !== 'function' || typeof Animated.timing !== 'function') {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: motionDurations.base,
        delay: cappedDelayMs,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: motionDurations.base,
        delay: cappedDelayMs,
        useNativeDriver: true,
      }),
    ]).start();
  }, [cappedDelayMs, opacity, translateY]);

  if (Platform.OS === 'web' || !Animated?.View) {
    const webProps = {
      dataSet: { uiCardEnter: 'true' },
    } as Record<string, unknown>;
    return (
      <View
        style={[
          style,
          { animationDelay: `${cappedDelayMs}ms` } as unknown as ViewStyle,
        ]}
        {...webProps}
      >
        {children}
      </View>
    );
  }

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateY }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
