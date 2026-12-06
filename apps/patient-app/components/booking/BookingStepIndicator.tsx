import React, { memo, useEffect, useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import type { BookingStep } from './bookingUtils';

export type { BookingStep };

export interface BookingStepIndicatorProps {
  currentStep: BookingStep;
  onSelectStep?: (step: BookingStep) => void;
}

const STEPS: Array<{ step: BookingStep; label: string }> = [
  { step: 1, label: 'Location' },
  { step: 2, label: 'Provider' },
  { step: 3, label: 'Schedule' },
  { step: 4, label: 'Confirm' },
];

interface AnimatedConnectorProps {
  visible: boolean;
  active: boolean;
  backgroundTrack: string;
  activeTrack: string;
  transparent: string;
}

function AnimatedConnector({
  visible,
  active,
  backgroundTrack,
  activeTrack,
  transparent,
}: AnimatedConnectorProps) {
  const fillAnim = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    if (Platform.OS === 'web') return;
    Animated.timing(fillAnim, {
      toValue: active ? 1 : 0,
      duration: 220,
      useNativeDriver: false,
    }).start();
  }, [active, fillAnim]);

  if (!visible) {
    return <View style={[styles.connectorLine, { backgroundColor: transparent }]} />;
  }

  return (
    <View style={[styles.connectorLine, { backgroundColor: backgroundTrack }]}>
      {Platform.OS === 'web' ? (
        <View
          style={[
            styles.connectorFill,
            {
              backgroundColor: activeTrack,
              width: active ? '100%' : '0%',
            },
            ({ transition: 'width 240ms cubic-bezier(0.22, 1, 0.36, 1)' } as unknown as ViewStyle),
          ]}
        />
      ) : (
        <Animated.View
          style={[
            styles.connectorFill,
            {
              backgroundColor: activeTrack,
              width: fillAnim.interpolate({
                inputRange: [0, 1],
                outputRange: ['0%', '100%'],
              }),
            },
          ]}
        />
      )}
    </View>
  );
}

/**
 * Responsive 3-step horizontal progress indicator.
 * Scales smoothly from compact (320px) to wide (680px) screens, uses bare checkmarks
 * for completed steps, and animates flush connector segments edge-to-edge.
 */
function BookingStepIndicatorComponent({
  currentStep,
  onSelectStep,
}: BookingStepIndicatorProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const { isCompact, isDesktop, isWorkstation, width } = useBreakpoint();
  const isNarrowPhone = isCompact || width < 400;
  const maxTrackWidth = isDesktop ? 680 : isWorkstation ? 520 : width - spacing.lg * 2;
  const circleDim = isNarrowPhone ? 24 : 28;

  return (
    <View
      style={[styles.container, { paddingTop: spacing.xs, paddingBottom: spacing.md }]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 1, max: 4, now: currentStep }}
      accessibilityLabel={`Step ${currentStep} of 4`}
    >
      <View
        style={[
          styles.stepsRow,
          { maxWidth: maxTrackWidth },
          Platform.OS === 'web'
            ? ({ transition: 'max-width 200ms ease' } as unknown as ViewStyle)
            : null,
        ]}
      >
        {STEPS.map((s, index) => {
          const isDone = s.step < currentStep;
          const isCurrent = s.step === currentStep;
          const isInteractive = Boolean(onSelectStep && isDone);
          const hasLeftLine = index > 0;
          const hasRightLine = index < STEPS.length - 1;
          const leftActive = isDone || isCurrent;
          const rightActive = isDone;

          return (
            <Pressable
              key={s.step}
              disabled={!isInteractive}
              onPress={() => onSelectStep?.(s.step)}
              accessibilityRole={isInteractive ? 'button' : 'text'}
              accessibilityLabel={`${s.label}, step ${s.step} of 4${
                isDone ? ', completed' : isCurrent ? ', current step' : ''
              }`}
              style={(state) => {
                const sState = state as { pressed: boolean; focused?: boolean };
                return [
                  styles.stepColumn,
                  {
                    borderRadius: radii.md,
                    paddingVertical: spacing.xxs,
                    opacity: isInteractive && sState.pressed ? 0.75 : 1,
                  },
                  Platform.OS === 'web' && isInteractive
                    ? ({ cursor: 'pointer' } as unknown as ViewStyle)
                    : null,
                  Platform.OS === 'web' && isInteractive && sState.focused
                    ? ({
                        outlineColor: colors.focusRing,
                        outlineWidth: 2,
                        outlineOffset: 3,
                        outlineStyle: 'solid',
                      } as unknown as ViewStyle)
                    : null,
                ];
              }}
            >
              <View style={styles.trackRow}>
                <AnimatedConnector
                  visible={hasLeftLine}
                  active={leftActive}
                  backgroundTrack={colors.border}
                  activeTrack={colors.primary}
                  transparent={colors.transparent}
                />

                {isDone ? (
                  <View style={[styles.checkSlot, { width: circleDim, height: circleDim }]}>
                    <AppIcon name="check" size={isNarrowPhone ? 16 : 18} color="primary" strokeWidth={2.75} />
                  </View>
                ) : (
                  <View
                    style={[
                      styles.stepCircle,
                      {
                        width: circleDim,
                        height: circleDim,
                        borderRadius: radii.full,
                        backgroundColor: isCurrent ? colors.primary : colors.surfaceSubtle,
                        borderColor: isCurrent ? colors.primary : colors.border,
                        borderWidth: sizes.borderWidth,
                      },
                      Platform.OS === 'web'
                        ? ({
                            transition:
                              'background-color 200ms ease, border-color 200ms ease',
                          } as unknown as ViewStyle)
                        : null,
                    ]}
                  >
                    <ThemedText
                      variant="captionMedium"
                      color={isCurrent ? 'onPrimary' : 'textSecondary'}
                    >
                      {s.step}
                    </ThemedText>
                  </View>
                )}

                <AnimatedConnector
                  visible={hasRightLine}
                  active={rightActive}
                  backgroundTrack={colors.border}
                  activeTrack={colors.primary}
                  transparent={colors.transparent}
                />
              </View>

              <ThemedText
                variant={isCurrent || isDone ? 'captionMedium' : 'caption'}
                color={isCurrent || isDone ? 'primaryText' : 'textMuted'}
                style={[
                  styles.stepLabel,
                  {
                    marginTop: spacing.xs,
                    fontSize: isNarrowPhone ? 11 : undefined,
                  },
                ]}
                numberOfLines={1}
              >
                {s.label}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    alignItems: 'center',
  },
  stepsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  stepColumn: {
    flex: 1,
    alignItems: 'center',
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  connectorLine: {
    flex: 1,
    height: 2,
    overflow: 'hidden',
  },
  connectorFill: {
    height: '100%',
  },
  checkSlot: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircle: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepLabel: {
    textAlign: 'center',
    paddingHorizontal: 4,
  },
});

export const BookingStepIndicator = memo(BookingStepIndicatorComponent);
export default BookingStepIndicator;
