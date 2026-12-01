import React, { useEffect, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Badge, Button, Icon, Modal, ThemedText } from '@ui';
import { theme } from '../../constants/theme';
import { MAX_ZOOM, useLogoCropGestures } from '../settings/logo/useLogoCropGestures';
import {
  AVATAR_OUTPUT_SIZE,
  AVATAR_TARGET_MAX_BYTES,
  exportCompressedCircularCrop,
  formatByteSize,
} from '../../utils/imageCompression';

export interface AvatarCropResult {
  blob: Blob;
  dataUri: string;
  fileName: string;
  mimeType: string;
  byteLength: number;
  originalBytes?: number;
  width: number;
  height: number;
}

export interface AvatarCropModalProps {
  visible: boolean;
  imageUri: string | null;
  originalBytes?: number;
  onClose: () => void;
  onConfirm: (result: AvatarCropResult) => Promise<void> | void;
}

const MIN_AVATAR_ZOOM = 1;
const NAV_PREVIEW_SIZE = 32;
const HEADER_PREVIEW_SIZE = 64;

export default function AvatarCropModal({
  visible,
  imageUri,
  originalBytes,
  onClose,
  onConfirm,
}: AvatarCropModalProps) {
  const { width: windowWidth } = useWindowDimensions();
  const effectiveViewportSize = windowWidth < 400 ? 220 : 260;

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nativeTrackWidth, setNativeTrackWidth] = useState(0);

  const gestures = useLogoCropGestures({
    visible,
    imageUri,
    initialMode: 'fill',
    viewportSize: effectiveViewportSize,
    minZoom: MIN_AVATAR_ZOOM,
    clampPan: true,
  });

  useEffect(() => {
    if (visible) {
      setError(null);
    }
  }, [visible, imageUri]);

  const handleApply = async () => {
    if (!imageUri || saving) return;
    setError(null);
    setSaving(true);
    try {
      const compressed = await exportCompressedCircularCrop({
        imageUri,
        cropLayout: gestures.cropLayout,
        viewportSize: effectiveViewportSize,
        targetMaxBytes: AVATAR_TARGET_MAX_BYTES,
        outputSize: AVATAR_OUTPUT_SIZE,
      });
      await onConfirm({
        ...compressed,
        originalBytes,
      });
    } catch (err: any) {
      const message =
        typeof err?.message === 'string' && err.message.trim()
          ? err.message.trim()
          : 'Unable to save cropped photo. Please try again.';
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  if (!visible || !imageUri) return null;

  const { displayedWidth, displayedHeight, imgLeft, imgTop, fillScaleRatio } = gestures.cropLayout;
  const fillZoomTarget = Math.min(
    MAX_ZOOM,
    Math.max(MIN_AVATAR_ZOOM, Number(fillScaleRatio.toFixed(2))),
  );
  const zoomPercent = Math.min(
    100,
    Math.max(0, ((gestures.zoom - MIN_AVATAR_ZOOM) / (MAX_ZOOM - MIN_AVATAR_ZOOM)) * 100),
  );
  const navPreviewScale = NAV_PREVIEW_SIZE / effectiveViewportSize;
  const headerPreviewScale = HEADER_PREVIEW_SIZE / effectiveViewportSize;
  const viewportDimStyle = {
    width: effectiveViewportSize,
    height: effectiveViewportSize,
  };

  return (
    <Modal
      visible={visible}
      onClose={saving ? undefined : onClose}
      title="Crop Profile Photo"
      subtitle="Drag to center your face and pinch, scroll, or slide to zoom."
      maxWidth={520}
      testID="avatar-crop-modal"
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Cancel"
            variant="secondary"
            onPress={onClose}
            disabled={saving}
          />
          <Button
            title="Apply & Save Photo"
            variant="primary"
            icon="check"
            onPress={() => void handleApply()}
            loading={saving}
            disabled={saving}
            testID="avatar-crop-confirm-button"
          />
        </View>
      }
    >
      <View style={styles.body}>
        {error ? (
          <View style={styles.errorBox}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
            <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
              {error}
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.cropSection}>
          <View
            ref={gestures.viewportWrapperRef}
            style={[
              styles.viewportWrapper,
              viewportDimStyle,
              Platform.OS === 'web' ? ({ cursor: 'grab' } as any) : null,
            ]}
            onPointerDown={gestures.handlePointerDown}
            onPointerMove={gestures.handlePointerMove}
            onPointerUp={gestures.handlePointerUp}
            onTouchStart={gestures.handleTouchStart}
            onTouchMove={gestures.handleTouchMove}
            onTouchEnd={gestures.handleTouchEnd}
            onTouchCancel={gestures.handleTouchEnd}
            {...(Platform.OS === 'web' ? { onWheel: gestures.handleWheel } : {})}
            testID="avatar-crop-viewport"
          >
            <View style={[styles.viewport, viewportDimStyle]}>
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
            <View style={styles.cropOverlayRing} pointerEvents="none" />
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
              disabled={gestures.zoom <= MIN_AVATAR_ZOOM || saving}
              accessibilityLabel="Zoom out"
              testID="avatar-crop-zoom-out"
            />

            {Platform.OS === 'web' ? (
              <View style={styles.sliderWrapper}>
                <input
                  type="range"
                  min={MIN_AVATAR_ZOOM}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={gestures.zoom}
                  disabled={saving}
                  aria-label="Zoom level"
                  onChange={(e) => gestures.setZoomValue(Number(e.target.value))}
                  style={{
                    width: '100%',
                    accentColor: theme.colors.primary,
                    cursor: saving ? 'not-allowed' : 'pointer',
                    margin: 0,
                  }}
                />
              </View>
            ) : (
              <Pressable
                style={styles.zoomTrack}
                accessibilityRole="adjustable"
                accessibilityLabel="Zoom level"
                disabled={saving}
                onLayout={(e) => setNativeTrackWidth(e.nativeEvent.layout.width)}
                onPress={(e) => {
                  if (nativeTrackWidth <= 0) return;
                  const ratio = Math.min(1, Math.max(0, e.nativeEvent.locationX / nativeTrackWidth));
                  gestures.setZoomValue(MIN_AVATAR_ZOOM + ratio * (MAX_ZOOM - MIN_AVATAR_ZOOM));
                }}
              >
                <View style={[styles.zoomFill, { width: `${zoomPercent}%` }]} />
              </Pressable>
            )}

            <Button
              variant="secondary"
              size="sm"
              icon="zoomIn"
              iconOnly
              onPress={gestures.handleZoomIn}
              disabled={gestures.zoom >= MAX_ZOOM || saving}
              accessibilityLabel="Zoom in"
              testID="avatar-crop-zoom-in"
            />

            <View style={styles.zoomBadgeWrapper}>
              <Badge
                label={`${Math.round(gestures.zoom * 100)}%`}
                variant="neutral"
                size="sm"
              />
            </View>
          </View>

          <View style={styles.presetButtonsRow}>
            <Button
              title="Fill Frame"
              size="sm"
              variant={Math.abs(gestures.zoom - fillZoomTarget) < 0.02 ? 'secondary' : 'ghost'}
              onPress={gestures.handleFill}
              disabled={saving}
            />
            <Button
              title="Fit Whole Photo"
              size="sm"
              variant={Math.abs(gestures.zoom - MIN_AVATAR_ZOOM) < 0.02 ? 'secondary' : 'ghost'}
              onPress={gestures.handleFit}
              disabled={saving}
            />
            <Button
              title="Reset"
              size="sm"
              variant="ghost"
              icon="refresh"
              onPress={gestures.handleReset}
              disabled={saving}
            />
          </View>
        </View>

        <View style={styles.previewsCard}>
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Live Placement Previews
          </ThemedText>
          <View style={styles.previewsRow}>
            <View style={styles.previewItem}>
              <View style={styles.navPreviewCircle}>
                <Image
                  source={{ uri: imageUri }}
                  style={{
                    position: 'absolute',
                    left: imgLeft * navPreviewScale,
                    top: imgTop * navPreviewScale,
                    width: displayedWidth * navPreviewScale,
                    height: displayedHeight * navPreviewScale,
                  }}
                  resizeMode="contain"
                />
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Navigation & Chips (32px)
              </ThemedText>
            </View>

            <View style={styles.previewItem}>
              <View style={styles.headerPreviewCircle}>
                <Image
                  source={{ uri: imageUri }}
                  style={{
                    position: 'absolute',
                    left: imgLeft * headerPreviewScale,
                    top: imgTop * headerPreviewScale,
                    width: displayedWidth * headerPreviewScale,
                    height: displayedHeight * headerPreviewScale,
                  }}
                  resizeMode="contain"
                />
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Profile Header (64px)
              </ThemedText>
            </View>
          </View>
        </View>

        <View style={styles.compressionInfoRow}>
          <Badge
            label="Auto-compressed to 512×512 WebP/JPEG (<= 150 KB)"
            variant="info"
            size="sm"
            icon="zap"
          />
          {typeof originalBytes === 'number' && originalBytes > 0 ? (
            <Badge
              label={`Original ${formatByteSize(originalBytes)}`}
              variant="neutral"
              size="sm"
            />
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: theme.spacing.lg,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  flex1: {
    flex: 1,
  },
  cropSection: {
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  viewportWrapper: {
    position: 'relative',
    borderRadius: theme.radii.full,
    overflow: 'hidden',
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...Platform.select({
      web: {
        cursor: 'grab',
        userSelect: 'none',
        touchAction: 'none',
      } as any,
    }),
  },
  viewport: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: theme.radii.full,
  },
  cropOverlayRing: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: 2,
    borderColor: theme.colors.primary,
    borderRadius: theme.radii.full,
  },
  dragHelpText: {
    textAlign: 'center',
  },
  controlsCard: {
    backgroundColor: theme.colors.surfaceMuted,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.md,
  },
  zoomControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  sliderWrapper: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  zoomTrack: {
    flex: 1,
    height: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceHighlight,
    borderRadius: theme.radii.full,
    overflow: 'hidden',
  },
  zoomFill: {
    height: '100%',
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radii.full,
  },
  zoomBadgeWrapper: {
    minWidth: 52,
    alignItems: 'flex-end',
  },
  presetButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  previewsCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.md,
  },
  previewsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xl,
  },
  previewItem: {
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  navPreviewCircle: {
    width: NAV_PREVIEW_SIZE,
    height: NAV_PREVIEW_SIZE,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
    position: 'relative',
  },
  headerPreviewCircle: {
    width: HEADER_PREVIEW_SIZE,
    height: HEADER_PREVIEW_SIZE,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    overflow: 'hidden',
    position: 'relative',
  },
  compressionInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
});
