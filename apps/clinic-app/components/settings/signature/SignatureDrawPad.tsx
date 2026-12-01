import React, { useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import * as ReactNative from 'react-native';
import { Button, Icon, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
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

  const commitCurrentStroke = () => {
    onCurrentStrokeChange((curr) => {
      if (curr.length > 0) {
        onStrokesChange((prev) => {
          const next = [...prev, curr];
          onSignatureGenerated(strokesToPngDataUri(next, PAD_WIDTH, PAD_HEIGHT, theme.colors.text));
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
          : strokesToPngDataUri(next, PAD_WIDTH, PAD_HEIGHT, theme.colors.text),
      );
      return next;
    });
  };

  const handleApplyDrawing = () => {
    if (strokes.length === 0 && currentStroke.length === 0) return;
    const allStrokes = currentStroke.length > 0 ? [...strokes, currentStroke] : strokes;
    onSignatureGenerated(strokesToPngDataUri(allStrokes, PAD_WIDTH, PAD_HEIGHT, theme.colors.text));
  };

  const hasDrawing = strokes.length > 0 || currentStroke.length > 0;

  return (
    <View style={styles.drawArea}>
      <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.tabDescription}>
        Sign inside the box below using your mouse, trackpad, or stylus. Use Undo to step back or Clear to start over.
      </ThemedText>

      <View
        ref={padRef}
        style={styles.drawPadContainer}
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
                    style={[styles.strokeDot, { left: pt.x - 2, top: pt.y - 2 }]}
                  />
                ))}
              </View>
            ))}
            {currentStroke.map((pt, pIdx) => (
              <View
                key={pIdx}
                style={[styles.strokeDot, { left: pt.x - 2, top: pt.y - 2 }]}
              />
            ))}
          </View>
        ) : (
          <View style={styles.drawPlaceholder} pointerEvents="none">
            <Icon name="edit" size={theme.sizes.iconMd} color={theme.colors.textLight} />
            <ThemedText variant="caption" color={theme.colors.textLight}>
              Sign here using touch or mouse
            </ThemedText>
          </View>
        )}

        <View style={styles.signatureLineIndicator} pointerEvents="none" />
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
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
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
    backgroundColor: theme.colors.text,
  },
  drawPlaceholder: {
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  signatureLineIndicator: {
    position: 'absolute',
    bottom: 24,
    left: 40,
    right: 40,
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
  },
  drawControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  flex1: {
    flex: 1,
  },
});
