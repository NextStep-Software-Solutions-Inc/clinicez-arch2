import React, { useRef, useState, useCallback, useEffect } from 'react';
import * as ReactNative from 'react-native';
import {
  View,
  StyleSheet,
  Pressable,
  Platform,
  type LayoutChangeEvent,
} from 'react-native';
import ThemedText from './ThemedText';
import Button from './Button';
import { theme } from '../../constants/theme';

export interface RangeSliderProps {
  min?: number;
  max?: number;
  step?: number;
  low: number;
  high: number;
  onChange: (nextLow: number, nextHigh: number) => void;
  /** Fired only when the user finishes sliding (pointer/touch release), clicks a stepper, or uses arrow keys. */
  onChangeCommitted?: (nextLow: number, nextHigh: number) => void;
  lowLabel?: string;
  highLabel?: string;
  formatValue?: (val: number, bound: 'low' | 'high') => string;
  ticks?: number[];
  showSteppers?: boolean;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}

export function clampRangeValues(
  low: number,
  high: number,
  min: number,
  max: number,
  step: number
): [number, number] {
  const snap = (v: number) => {
    const clamped = Math.min(max, Math.max(min, v));
    const steps = Math.round((clamped - min) / step);
    return Math.min(max, Math.max(min, min + steps * step));
  };
  const sLow = snap(low);
  const sHigh = snap(high);
  return sLow <= sHigh ? [sLow, sHigh] : [sHigh, sLow];
}

/**
 * Cross-platform dual-thumb RangeSlider primitive with optional precise -/+ steppers.
 * Supports mouse/touch drag, track tap-to-jump, keyboard arrow keys (web), and exact step buttons.
 */
export default function RangeSlider({
  min = 0,
  max = 100,
  step = 1,
  low,
  high,
  onChange,
  onChangeCommitted,
  lowLabel = 'Min',
  highLabel = 'Max',
  formatValue,
  ticks,
  showSteppers = true,
  disabled = false,
  testID,
  accessibilityLabel = 'Range slider',
}: RangeSliderProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const [draggingThumb, setDraggingThumb] = useState<'low' | 'high' | null>(null);
  const trackRef = useRef<any>(null);
  const stateRef = useRef({
    low,
    high,
    min,
    max,
    step,
    trackWidth,
    onChange,
    onChangeCommitted,
    disabled,
  });
  stateRef.current = {
    low,
    high,
    min,
    max,
    step,
    trackWidth,
    onChange,
    onChangeCommitted,
    disabled,
  };
  const latestDragValuesRef = useRef<[number, number]>([low, high]);

  const [safeLow, safeHigh] = clampRangeValues(low, high, min, max, step);
  if (!draggingThumb) {
    latestDragValuesRef.current = [safeLow, safeHigh];
  }
  const span = Math.max(1, max - min);
  const lowPct = ((safeLow - min) / span) * 100;
  const highPct = ((safeHigh - min) / span) * 100;

  const valueFromRatio = useCallback((ratio: number) => {
    const { min: mn, max: mx, step: st } = stateRef.current;
    const clampedRatio = Math.min(1, Math.max(0, ratio));
    const raw = mn + clampedRatio * (mx - mn);
    const snapped = mn + Math.round((raw - mn) / st) * st;
    return Math.min(mx, Math.max(mn, snapped));
  }, []);

  const commitThumbValue = useCallback(
    (thumb: 'low' | 'high', nextVal: number, emitCommitted: boolean = false) => {
      const {
        low: curLow,
        high: curHigh,
        onChange: emit,
        onChangeCommitted: emitCommit,
        disabled: isOff,
      } = stateRef.current;
      if (isOff) return;
      if (thumb === 'low') {
        const clamped = Math.min(curHigh, nextVal);
        latestDragValuesRef.current = [clamped, curHigh];
        if (clamped !== curLow) emit(clamped, curHigh);
        if (emitCommitted) emitCommit?.(clamped, curHigh);
      } else {
        const clamped = Math.max(curLow, nextVal);
        latestDragValuesRef.current = [curLow, clamped];
        if (clamped !== curHigh) emit(curLow, clamped);
        if (emitCommitted) emitCommit?.(curLow, clamped);
      }
    },
    []
  );

  // Web pointer dragging for silky 60fps mouse + touch precision (commits only on release)
  useEffect(() => {
    if (Platform.OS !== 'web' || !draggingThumb || typeof window === 'undefined') return;

    const handleMove = (e: PointerEvent) => {
      const node = trackRef.current;
      if (!node || typeof node.getBoundingClientRect !== 'function') return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = (e.clientX - rect.left) / rect.width;
      commitThumbValue(draggingThumb, valueFromRatio(ratio), false);
    };

    const handleUp = () => {
      setDraggingThumb(null);
      const [finalLow, finalHigh] = latestDragValuesRef.current;
      stateRef.current.onChangeCommitted?.(finalLow, finalHigh);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [draggingThumb, commitThumbValue, valueFromRatio]);

  // Native PanResponder fallback for iOS / Android (optional lookup for partial-RN-mock unit tests)
  const activeNativeThumbRef = useRef<'low' | 'high'>('low');
  const panResponder = useRef(
    (ReactNative as any).PanResponder?.create?.({
      onStartShouldSetPanResponder: () => Platform.OS !== 'web' && !stateRef.current.disabled,
      onMoveShouldSetPanResponder: () => Platform.OS !== 'web' && !stateRef.current.disabled,
      onPanResponderGrant: (evt: any) => {
        const { trackWidth: w, low: curLow, high: curHigh } = stateRef.current;
        if (w <= 0) return;
        const val = valueFromRatio(evt.nativeEvent.locationX / w);
        const distLow = Math.abs(val - curLow);
        const distHigh = Math.abs(val - curHigh);
        const chosen: 'low' | 'high' = distLow <= distHigh ? 'low' : 'high';
        activeNativeThumbRef.current = chosen;
        setDraggingThumb(chosen);
        commitThumbValue(chosen, val, false);
      },
      onPanResponderMove: (evt: any) => {
        const { trackWidth: w } = stateRef.current;
        if (w <= 0) return;
        const val = valueFromRatio(evt.nativeEvent.locationX / w);
        commitThumbValue(activeNativeThumbRef.current, val, false);
      },
      onPanResponderRelease: () => {
        setDraggingThumb(null);
        const [finalLow, finalHigh] = latestDragValuesRef.current;
        stateRef.current.onChangeCommitted?.(finalLow, finalHigh);
      },
      onPanResponderTerminate: () => {
        setDraggingThumb(null);
        const [finalLow, finalHigh] = latestDragValuesRef.current;
        stateRef.current.onChangeCommitted?.(finalLow, finalHigh);
      },
    }) ?? { panHandlers: {} }
  ).current;

  const handleTrackLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && w !== trackWidth) {
      setTrackWidth(w);
    }
  };

  const handleTrackPointerDown = (e: any) => {
    if (disabled || Platform.OS !== 'web') return;
    const node = trackRef.current;
    if (!node || typeof node.getBoundingClientRect !== 'function') return;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0) return;
    const clientX = e?.nativeEvent?.clientX ?? e?.clientX;
    if (typeof clientX !== 'number') return;
    const val = valueFromRatio((clientX - rect.left) / rect.width);
    const distLow = Math.abs(val - safeLow);
    const distHigh = Math.abs(val - safeHigh);
    const chosen: 'low' | 'high' = distLow <= distHigh ? 'low' : 'high';
    setDraggingThumb(chosen);
    commitThumbValue(chosen, val, false);
  };

  const handleThumbKeyDown = (thumb: 'low' | 'high') => (e: any) => {
    if (disabled) return;
    const key = e?.key;
    const delta = e?.shiftKey ? step * 5 : step;
    if (key === 'ArrowLeft' || key === 'ArrowDown') {
      e.preventDefault?.();
      commitThumbValue(thumb, (thumb === 'low' ? safeLow : safeHigh) - delta, true);
    } else if (key === 'ArrowRight' || key === 'ArrowUp') {
      e.preventDefault?.();
      commitThumbValue(thumb, (thumb === 'low' ? safeLow : safeHigh) + delta, true);
    }
  };

  const displayLow = formatValue ? formatValue(safeLow, 'low') : String(safeLow);
  const displayHigh = formatValue ? formatValue(safeHigh, 'high') : String(safeHigh);

  const stepLow = (delta: number) => {
    commitThumbValue('low', safeLow + delta * step, true);
  };

  const stepHigh = (delta: number) => {
    commitThumbValue('high', safeHigh + delta * step, true);
  };

  return (
    <View
      style={[styles.root, disabled && styles.rootDisabled]}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
    >
      {/* Interactive Dual-Thumb Slider Track */}
      <View
        ref={trackRef}
        onLayout={handleTrackLayout}
        {...(Platform.OS === 'web'
          ? ({ onPointerDown: handleTrackPointerDown } as any)
          : panResponder.panHandlers)}
        style={styles.trackTouchArea}
      >
        <View style={styles.trackRail}>
          <View
            style={[
              styles.trackFill,
              {
                left: `${lowPct}%` as any,
                width: `${Math.max(0, highPct - lowPct)}%` as any,
              },
            ]}
          />
        </View>

        {/* Low Thumb */}
        <Pressable
          testID={testID ? `${testID}-thumb-low` : undefined}
          accessibilityRole="adjustable"
          accessibilityLabel={`${lowLabel}: ${displayLow}`}
          disabled={disabled}
          style={({ hovered }: any) => [
            styles.thumb,
            { left: `${lowPct}%` as any },
            (hovered || draggingThumb === 'low') && styles.thumbActive,
            draggingThumb === 'low' && styles.thumbTopLayer,
          ]}
          {...(Platform.OS === 'web'
            ? ({
                role: 'slider',
                tabIndex: disabled ? -1 : 0,
                'aria-valuemin': min,
                'aria-valuemax': safeHigh,
                'aria-valuenow': safeLow,
                'aria-valuetext': displayLow,
                onKeyDown: handleThumbKeyDown('low'),
                onPointerDown: (e: any) => {
                  e.stopPropagation?.();
                  if (!disabled) setDraggingThumb('low');
                },
              } as any)
            : {})}
        />

        {/* High Thumb */}
        <Pressable
          testID={testID ? `${testID}-thumb-high` : undefined}
          accessibilityRole="adjustable"
          accessibilityLabel={`${highLabel}: ${displayHigh}`}
          disabled={disabled}
          style={({ hovered }: any) => [
            styles.thumb,
            { left: `${highPct}%` as any },
            (hovered || draggingThumb === 'high') && styles.thumbActive,
            draggingThumb === 'high' && styles.thumbTopLayer,
          ]}
          {...(Platform.OS === 'web'
            ? ({
                role: 'slider',
                tabIndex: disabled ? -1 : 0,
                'aria-valuemin': safeLow,
                'aria-valuemax': max,
                'aria-valuenow': safeHigh,
                'aria-valuetext': displayHigh,
                onKeyDown: handleThumbKeyDown('high'),
                onPointerDown: (e: any) => {
                  e.stopPropagation?.();
                  if (!disabled) setDraggingThumb('high');
                },
              } as any)
            : {})}
        />
      </View>

      {/* Optional Scale Ticks */}
      {ticks && ticks.length > 0 ? (
        <View style={styles.ticksRow}>
          {ticks.map((t, idx) => (
            <ThemedText key={t} variant="caption" color={theme.colors.textLight} style={styles.tickText}>
              {idx === ticks.length - 1 && formatValue ? formatValue(t, 'high') : String(t)}
            </ThemedText>
          ))}
        </View>
      ) : null}

      {/* Precise Decrement / Increment Steppers */}
      {showSteppers ? (
        <View style={styles.steppersRow}>
          <View style={styles.stepperCard}>
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.stepperLabel}>
              {lowLabel}
            </ThemedText>
            <View style={styles.stepperControls}>
              <Button
                variant="secondary"
                size="xs"
                icon="minus"
                iconOnly
                disabled={disabled || safeLow <= min}
                accessibilityLabel={`Decrease ${lowLabel}`}
                tooltip={`Decrease ${lowLabel}`}
                testID={testID ? `${testID}-low-dec` : undefined}
                onPress={() => stepLow(-1)}
              />
              <ThemedText
                variant="smallBold"
                color={theme.colors.text}
                style={styles.stepperValue}
                numberOfLines={1}
              >
                {displayLow}
              </ThemedText>
              <Button
                variant="secondary"
                size="xs"
                icon="plus"
                iconOnly
                disabled={disabled || safeLow >= safeHigh}
                accessibilityLabel={`Increase ${lowLabel}`}
                tooltip={`Increase ${lowLabel}`}
                testID={testID ? `${testID}-low-inc` : undefined}
                onPress={() => stepLow(1)}
              />
            </View>
          </View>

          <View style={styles.stepperCard}>
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.stepperLabel}>
              {highLabel}
            </ThemedText>
            <View style={styles.stepperControls}>
              <Button
                variant="secondary"
                size="xs"
                icon="minus"
                iconOnly
                disabled={disabled || safeHigh <= safeLow}
                accessibilityLabel={`Decrease ${highLabel}`}
                tooltip={`Decrease ${highLabel}`}
                testID={testID ? `${testID}-high-dec` : undefined}
                onPress={() => stepHigh(-1)}
              />
              <ThemedText
                variant="smallBold"
                color={theme.colors.text}
                style={styles.stepperValue}
                numberOfLines={1}
              >
                {displayHigh}
              </ThemedText>
              <Button
                variant="secondary"
                size="xs"
                icon="plus"
                iconOnly
                disabled={disabled || safeHigh >= max}
                accessibilityLabel={`Increase ${highLabel}`}
                tooltip={`Increase ${highLabel}`}
                testID={testID ? `${testID}-high-inc` : undefined}
                onPress={() => stepHigh(1)}
              />
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const THUMB_SIZE = 20;

const styles = StyleSheet.create({
  root: {
    width: '100%',
    gap: theme.spacing.xs,
  },
  rootDisabled: {
    opacity: 0.5,
  },
  trackTouchArea: {
    width: '100%',
    height: 32,
    justifyContent: 'center',
    position: 'relative',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          touchAction: 'none',
          userSelect: 'none',
        } as any)
      : {}),
  },
  trackRail: {
    width: '100%',
    height: 6,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surfaceHighlight,
    overflow: 'hidden',
    position: 'relative',
  },
  trackFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radii.full,
  },
  thumb: {
    position: 'absolute',
    top: (32 - THUMB_SIZE) / 2,
    marginLeft: -THUMB_SIZE / 2,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surface,
    borderWidth: 2,
    borderColor: theme.colors.primary,
    ...theme.shadows.sm,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'grab',
          outlineStyle: 'none',
          transition: 'transform 100ms ease, box-shadow 120ms ease',
        } as any)
      : {}),
  },
  thumbActive: {
    transform: [{ scale: 1.12 }],
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'grabbing',
          boxShadow: `0 0 0 4px ${theme.colors.primaryLight}`,
        } as any)
      : {}),
  },
  thumbTopLayer: {
    zIndex: 2,
  },
  ticksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -2,
    marginBottom: theme.spacing.xs,
  },
  tickText: {
    fontVariant: ['tabular-nums'],
  },
  steppersRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing.sm,
  },
  stepperCard: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs + 2,
    gap: theme.spacing.xs,
  },
  stepperLabel: {
    textAlign: 'center',
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  stepperValue: {
    flex: 1,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
