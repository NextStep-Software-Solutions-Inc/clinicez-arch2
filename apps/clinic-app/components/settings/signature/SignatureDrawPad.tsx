import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import * as ReactNative from 'react-native';
import { Button, Icon, ThemedText } from '../../ui';
import {
  getActiveThemeState,
  subscribeActiveTheme,
  theme,
} from '../../../constants/theme';
import {
  PAD_HEIGHT,
  PAD_WIDTH,
  strokesToPngDataUri,
  type Point,
} from './signatureSpecimenUtils';

const PanResponder = (ReactNative as any).PanResponder || {
  create: (config: any) => ({
    panHandlers: {},
    ...config,
  }),
};

/**
 * Resolves a concrete dark-ink color string (never an unresolved CSS `var(...)` string)
 * for HTML5 Canvas 2D `ctx.strokeStyle`, ensuring exported PNG signatures are always crisp
 * dark ink suitable for white prescription printouts — even when the app is in Dark Mode.
 */
export function resolveCanvasInkColor(): string {
  const activeState = getActiveThemeState();
  const isDark =
    activeState.scheme === 'dark' ||
    (typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'dark');

  if (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof window.getComputedStyle === 'function' &&
    document.documentElement
  ) {
    try {
      const computed = window.getComputedStyle(document.documentElement);
      const primaryInkVar = isDark ? '--ez-text-inverted' : '--ez-text';
      const resolvedPrimary = computed.getPropertyValue(primaryInkVar).trim();
      if (resolvedPrimary && !resolvedPrimary.startsWith('var(')) {
        return resolvedPrimary;
      }

      const resolvedShadow = computed.getPropertyValue('--ez-shadow').trim();
      if (resolvedShadow && !resolvedShadow.startsWith('var(')) {
        return resolvedShadow;
      }
    } catch {
      // Fall through to resolved theme tokens below
    }
  }

  const resolvedFallback = isDark
    ? activeState.resolvedColors.textInverted
    : activeState.resolvedColors.text;
  if (resolvedFallback && !resolvedFallback.startsWith('var(')) {
    return resolvedFallback;
  }

  return activeState.resolvedColors.shadow || theme.colors.shadow;
}

export interface SignatureDrawPadProps {
  strokes: Point[][];
  currentStroke: Point[];
  onStrokesChange: React.Dispatch<React.SetStateAction<Point[][]>>;
  onCurrentStrokeChange: React.Dispatch<React.SetStateAction<Point[]>>;
  onSignatureGenerated: (uri: string | null) => void;
  onClear: () => void;
}

export default function SignatureDrawPad({
  strokes,
  currentStroke,
  onStrokesChange,
  onCurrentStrokeChange,
  onSignatureGenerated,
  onClear,
}: SignatureDrawPadProps) {
  const isDrawingRef = useRef(false);
  const padRef = useRef<View>(null);
  const [, setThemeTick] = useState(0);

  useEffect(() => subscribeActiveTheme(() => setThemeTick((t) => t + 1)), []);

  const isDark = getActiveThemeState().scheme === 'dark';

  // Light paper pad with dark ink so drawn signatures stay crisp in both Light and Dark Mode
  const paperBgColor = isDark ? theme.colors.surfaceInverse : theme.colors.surface;
  const paperBorderColor = theme.colors.borderDark;
  const inkStrokeColor = isDark ? theme.colors.textInverted : theme.colors.text;
  const hintColor = isDark ? theme.colors.textLight : theme.colors.textMuted;
  const guideLineColor = isDark ? theme.colors.textMuted : theme.colors.border;

  const commitCurrentStroke = () => {
    onCurrentStrokeChange((curr) => {
      if (curr.length > 0) {
        onStrokesChange((prev) => {
          const next = [...prev, curr];
          onSignatureGenerated(
            strokesToPngDataUri(next, PAD_WIDTH, PAD_HEIGHT, resolveCanvasInkColor()),
          );
          return next;
        });
      }
      return [];
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt: any) => {
        isDrawingRef.current = true;
        const { locationX, locationY } = evt.nativeEvent;
        onCurrentStrokeChange([{ x: locationX, y: locationY }]);
      },
      onPanResponderMove: (evt: any) => {
        if (!isDrawingRef.current) return;
        const { locationX, locationY } = evt.nativeEvent;
        onCurrentStrokeChange((prev) => [...prev, { x: locationX, y: locationY }]);
      },
      onPanResponderRelease: () => {
        if (!isDrawingRef.current) return;
        isDrawingRef.current = false;
        commitCurrentStroke();
      },
    }),
  ).current;

  const handleMouseDown = (e: any) => {
    if (Platform.OS !== 'web') return;
    isDrawingRef.current = true;
    const rect = e.currentTarget?.getBoundingClientRect?.();
    const x = rect ? e.clientX - rect.left : e.nativeEvent?.locationX || 0;
    const y = rect ? e.clientY - rect.top : e.nativeEvent?.locationY || 0;
    onCurrentStrokeChange([{ x, y }]);
  };

  const handleMouseMove = (e: any) => {
    if (Platform.OS !== 'web' || !isDrawingRef.current) return;
    const rect = e.currentTarget?.getBoundingClientRect?.();
    const x = rect ? e.clientX - rect.left : e.nativeEvent?.locationX || 0;
    const y = rect ? e.clientY - rect.top : e.nativeEvent?.locationY || 0;
    onCurrentStrokeChange((prev) => [...prev, { x, y }]);
  };

  const handleMouseUp = () => {
    if (Platform.OS !== 'web' || !isDrawingRef.current) return;
    isDrawingRef.current = false;
    commitCurrentStroke();
  };

  const handleUndoStroke = () => {
    onStrokesChange((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.slice(0, -1);
      onSignatureGenerated(
        next.length === 0
          ? null
          : strokesToPngDataUri(next, PAD_WIDTH, PAD_HEIGHT, resolveCanvasInkColor()),
      );
      return next;
    });
  };

  const handleApplyDrawing = () => {
    if (strokes.length === 0 && currentStroke.length === 0) return;
    const allStrokes = currentStroke.length > 0 ? [...strokes, currentStroke] : strokes;
    onSignatureGenerated(
      strokesToPngDataUri(allStrokes, PAD_WIDTH, PAD_HEIGHT, resolveCanvasInkColor()),
    );
  };

  const hasDrawing = strokes.length > 0 || currentStroke.length > 0;

  return (
    <View style={styles.drawArea}>
      <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.tabDescription}>
        Sign inside the box below using your mouse, trackpad, or stylus. Use Undo to step back or Clear to start over.
      </ThemedText>

      <View
        ref={padRef}
        testID="signature-draw-pad"
        style={[
          styles.drawPadContainer,
          {
            backgroundColor: paperBgColor,
            borderColor: paperBorderColor,
          },
        ]}
        {...panResponder.panHandlers}
        {...(Platform.OS === 'web'
          ? {
              onMouseDown: handleMouseDown,
              onMouseMove: handleMouseMove,
              onMouseUp: handleMouseUp,
              onMouseLeave: handleMouseUp,
            }
          : {})}
      >
        {hasDrawing ? (
          <View style={styles.svgContainer} pointerEvents="none">
            {strokes.map((stroke, index) => (
              <View key={index} style={styles.strokeLayer}>
                {stroke.map((pt, pIdx) => (
                  <View
                    key={pIdx}
                    style={[
                      styles.strokeDot,
                      {
                        backgroundColor: inkStrokeColor,
                        left: pt.x - 2,
                        top: pt.y - 2,
                      },
                    ]}
                  />
                ))}
              </View>
            ))}
            {currentStroke.map((pt, pIdx) => (
              <View
                key={pIdx}
                style={[
                  styles.strokeDot,
                  {
                    backgroundColor: inkStrokeColor,
                    left: pt.x - 2,
                    top: pt.y - 2,
                  },
                ]}
              />
            ))}
          </View>
        ) : (
          <View style={styles.drawPlaceholder} pointerEvents="none">
            <Icon name="edit" size={theme.sizes.iconMd} color={hintColor} />
            <ThemedText variant="caption" color={hintColor}>
              Sign inside the box
            </ThemedText>
          </View>
        )}

        <View
          style={[styles.signatureLineIndicator, { backgroundColor: guideLineColor }]}
          pointerEvents="none"
        />
      </View>

      <View style={styles.drawControlsRow}>
        <Button
          title="Undo"
          variant="ghost"
          size="sm"
          icon="undo"
          onPress={handleUndoStroke}
          disabled={strokes.length === 0}
        />
        <Button
          title="Clear"
          variant="ghost"
          size="sm"
          icon="trash"
          onPress={onClear}
          disabled={!hasDrawing}
        />
        <View style={styles.flex1} />
        <Button
          title="Apply Drawing"
          variant="secondary"
          size="sm"
          icon="check"
          onPress={handleApplyDrawing}
          disabled={!hasDrawing}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  drawArea: {
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  tabDescription: {
    lineHeight: 16,
  },
  drawPadContainer: {
    width: '100%',
    height: PAD_HEIGHT,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'crosshair',
          userSelect: 'none',
          touchAction: 'none',
        } as any)
      : {}),
  },
  svgContainer: {
    ...StyleSheet.absoluteFill,
  },
  strokeLayer: {
    ...StyleSheet.absoluteFill,
  },
  strokeDot: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: theme.radii.full,
  },
  drawPlaceholder: {
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  signatureLineIndicator: {
    position: 'absolute',
    bottom: theme.spacing['2xl'],
    left: theme.spacing['3xl'],
    right: theme.spacing['3xl'],
    height: theme.sizes.borderWidth,
  },
  drawControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  flex1: {
    flex: 1,
  },
});
