import React, { useState } from 'react';
import { View, StyleSheet, Image, Platform } from 'react-native';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import ThemedText from '../ui/ThemedText';
import { theme } from '../../constants/theme';
import {
  VIEWPORT_SIZE,
  OUTPUT_SIZE,
  MIN_ZOOM,
  MAX_ZOOM,
  computeCenteredCrop,
  useLogoCropGestures,
  type CenteredCropLayout,
  type CropPan,
  type ImageSize,
} from './logo/useLogoCropGestures';
import LogoCropPreviews from './logo/LogoCropPreviews';

export {
  VIEWPORT_SIZE,
  OUTPUT_SIZE,
  computeCenteredCrop,
  type CenteredCropLayout,
  type CropPan,
  type ImageSize,
};

export interface LogoCropModalProps {
  visible: boolean;
  imageUri: string | null;
  onClose: () => void;
  onConfirm: (croppedDataUri: string) => Promise<void> | void;
}

export default function LogoCropModal({
  visible,
  imageUri,
  onClose,
  onConfirm,
}: LogoCropModalProps) {
  const [saving, setSaving] = useState(false);
  const gestures = useLogoCropGestures({ visible, imageUri });

  const handleApply = async () => {
    if (!imageUri) return;
    setSaving(true);
    try {
      const croppedUri = await gestures.exportCroppedDataUri();
      await onConfirm(croppedUri || imageUri);
    } catch {
      await onConfirm(imageUri);
    } finally {
      setSaving(false);
    }
  };

  if (!visible || !imageUri) return null;

  const { displayedWidth, displayedHeight, imgLeft, imgTop, fillScaleRatio } = gestures.cropLayout;
  const fillZoomTarget = Number(fillScaleRatio.toFixed(2));
  const zoomPercent = Math.min(100, Math.max(0, ((gestures.zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100));

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Adjust & Crop Clinic Logo"
      subtitle="Zoom and drag to frame your logo for the sidebar, header, and printed documents."
      maxWidth={520}
      footer={
        <View style={styles.footerRow}>
          <Button title="Cancel" variant="secondary" onPress={onClose} disabled={saving} />
          <Button
            title="Apply & Save Logo"
            variant="primary"
            icon="check"
            onPress={handleApply}
            loading={saving}
            disabled={saving}
          />
        </View>
      }
    >
      <View style={styles.body}>
        <View style={styles.cropSection}>
          <View
            ref={gestures.viewportWrapperRef}
            style={[styles.viewportWrapper, Platform.OS === 'web' ? ({ cursor: 'grab' } as any) : null]}
            onPointerDown={gestures.handlePointerDown}
            onPointerMove={gestures.handlePointerMove}
            onPointerUp={gestures.handlePointerUp}
            onTouchStart={gestures.handleTouchStart}
            onTouchMove={gestures.handleTouchMove}
            onTouchEnd={gestures.handleTouchEnd}
            onTouchCancel={gestures.handleTouchEnd}
            {...(Platform.OS === 'web' ? { onWheel: gestures.handleWheel } : {})}
          >
            <View style={styles.viewport}>
              <Image
                source={{ uri: imageUri }}
                style={{
                  position: 'absolute',
                  left: imgLeft,
                  top: imgTop,
                  width: displayedWidth,
                  height: displayedHeight,
                }}
                resizeMode="contain"
              />
            </View>
            <View style={styles.cropOverlayBorder} pointerEvents="none" />
          </View>

          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.dragHelpText}>
            Drag to reposition • Pinch or scroll to zoom
          </ThemedText>
        </View>

        <View style={styles.controlsCard}>
          <View style={styles.zoomControlRow}>
            <Button
              variant="secondary"
              size="sm"
              icon="zoomOut"
              iconOnly
              onPress={gestures.handleZoomOut}
              disabled={gestures.zoom <= MIN_ZOOM}
              accessibilityLabel="Zoom out"
            />
            <View style={styles.zoomTrack}>
              <View style={[styles.zoomFill, { width: `${zoomPercent}%` }]} />
            </View>
            <Button
              variant="secondary"
              size="sm"
              icon="zoomIn"
              iconOnly
              onPress={gestures.handleZoomIn}
              disabled={gestures.zoom >= MAX_ZOOM}
              accessibilityLabel="Zoom in"
            />
            <View style={styles.zoomBadge}>
              <ThemedText variant="captionBold" color={theme.colors.text}>
                {Math.round(gestures.zoom * 100)}%
              </ThemedText>
            </View>
          </View>

          <View style={styles.presetButtonsRow}>
            <Button
              title="Fit Whole Logo"
              size="sm"
              variant={gestures.zoom === 1 ? 'secondary' : 'ghost'}
              onPress={gestures.handleFit}
            />
            <Button
              title="Fill Frame"
              size="sm"
              variant={gestures.zoom === fillZoomTarget ? 'secondary' : 'ghost'}
              onPress={gestures.handleFill}
            />
            <Button title="Reset" size="sm" variant="ghost" icon="refresh" onPress={gestures.handleReset} />
          </View>
        </View>

        <LogoCropPreviews
          imageUri={imageUri}
          imgLeft={imgLeft}
          imgTop={imgTop}
          displayedWidth={displayedWidth}
          displayedHeight={displayedHeight}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.spacing.lg },
  cropSection: { alignItems: 'center', gap: theme.spacing.sm },
  viewportWrapper: {
    width: VIEWPORT_SIZE,
    height: VIEWPORT_SIZE,
    position: 'relative',
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...Platform.select({ web: { cursor: 'grab', userSelect: 'none', touchAction: 'none' } as any }),
  },
  viewport: { width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, position: 'relative', overflow: 'hidden' },
  cropOverlayBorder: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: 2,
    borderColor: theme.colors.primary,
    borderRadius: theme.radii.lg,
  },
  dragHelpText: { textAlign: 'center' },
  controlsCard: {
    backgroundColor: theme.colors.surfaceMuted,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.md,
  },
  zoomControlRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md },
  zoomTrack: {
    flex: 1,
    height: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceHighlight,
    borderRadius: theme.radii.full,
    overflow: 'hidden',
  },
  zoomFill: { height: '100%', backgroundColor: theme.colors.primary, borderRadius: theme.radii.full },
  zoomBadge: { minWidth: 48, alignItems: 'flex-end' },
  presetButtonsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: theme.spacing.sm },
  footerRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: theme.spacing.md },
});
