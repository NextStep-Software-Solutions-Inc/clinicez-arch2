import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  GestureResponderEvent,
  LayoutChangeEvent,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { Button, Icon, Modal, ThemedText } from './ui';
import { theme } from '../constants/theme';
import { useBreakpoint } from '../utils/useBreakpoint';

export interface CameraQrScannerModalProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  onScanned: (data: string) => void;
  onClose: () => void;
  /** Optional quick escape hatch to enter a one-time code manually instead of scanning. */
  onSwitchToManual?: () => void;
}

const SCAN_CONFIRM_DELAY_MS = 320;

/**
 * Adaptive cross-platform QR scanner modal for patient share tokens and clinical slips.
 * - Desktop Web: renders as a centered rounded modal with webcam switcher, QR image upload,
 *   corner-bracket reticle, and manual-entry shortcut (hiding mobile-only torch/focus chrome).
 * - Mobile / Native: renders fullscreen with unified high-contrast overlay controls
 *   (Auto/Manual focus, tap-to-focus ring, Refocus, Torch, 1x/2x zoom, Flip camera).
 */
export default function CameraQrScannerModal({
  visible,
  title = 'Scan Patient QR',
  subtitle = 'Point camera at the patient QR code or digital share token',
  onScanned,
  onClose,
  onSwitchToManual,
}: CameraQrScannerModalProps) {
  const { isCompact } = useBreakpoint();
  const isDesktopWeb = Platform.OS === 'web' && !isCompact;

  const [permission, requestPermission] = useCameraPermissions();
  const handledRef = useRef(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Camera state
  const [cameraFacing, setCameraFacing] = useState<'back' | 'front'>('back');
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [scanDetected, setScanDetected] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [decodingImage, setDecodingImage] = useState(false);

  // Native/mobile focus & tuning controls
  const [focusMode, setFocusMode] = useState<'auto' | 'manual'>('auto');
  const [autofocusProp, setAutofocusProp] = useState<'off' | 'on'>('off'); // 'off' = continuous AF in expo-camera
  const [torch, setTorch] = useState(false);
  const [zoom, setZoom] = useState<number>(0);
  const [focusCoord, setFocusCoord] = useState<{ x: number; y: number } | null>(null);

  // Container measurement refs for cross-platform tap-to-focus positioning
  const cameraContainerRef = useRef<View>(null);
  const containerSize = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const containerPageOffset = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Focus ring animation
  const focusScale = useRef(new Animated.Value(1.5)).current;
  const focusOpacity = useRef(new Animated.Value(0)).current;
  const focusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (visible) {
      handledRef.current = false;
      setScanDetected(false);
      setUploadStatus(null);
      setDecodingImage(false);
      setFocusMode('auto');
      setAutofocusProp('off');
      setTorch(false);
      setZoom(0);
      setFocusCoord(null);
    } else if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return undefined;
    let active = true;
    const detectCameras = async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        if (active) {
          setHasMultipleCameras(videoInputs.length > 1);
        }
      } catch {
        // Ignore permission-restricted device enumeration
      }
    };
    void detectCameras();
    return () => {
      active = false;
    };
  }, [visible, permission?.granted]);

  useEffect(() => {
    return () => {
      if (focusTimeoutRef.current) {
        clearTimeout(focusTimeoutRef.current);
      }
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const completeScan = useCallback(
    (rawValue: string) => {
      const cleaned = rawValue.trim();
      if (!cleaned || handledRef.current) return;
      handledRef.current = true;
      setScanDetected(true);
      setUploadStatus(null);
      confirmTimerRef.current = setTimeout(() => {
        confirmTimerRef.current = null;
        onScanned(cleaned);
        onClose();
      }, SCAN_CONFIRM_DELAY_MS);
    },
    [onScanned, onClose]
  );

  const handleContainerLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    containerSize.current = { width, height };
    cameraContainerRef.current?.measureInWindow?.((x, y) => {
      if (typeof x === 'number' && !isNaN(x)) {
        containerPageOffset.current = { x, y };
      }
    });
  };

  const triggerFocusPulse = (coord?: { x: number; y: number }) => {
    const targetCoord =
      coord ??
      focusCoord ?? {
        x: (containerSize.current.width || 300) / 2,
        y: (containerSize.current.height || 400) / 2,
      };

    setFocusCoord(targetCoord);

    focusScale.setValue(1.5);
    focusOpacity.setValue(1);
    Animated.parallel([
      Animated.timing(focusScale, {
        toValue: 1.0,
        duration: 250,
        useNativeDriver: true,
      }),
      Animated.timing(focusOpacity, {
        toValue: 0,
        delay: 600,
        duration: 400,
        useNativeDriver: true,
      }),
    ]).start();

    setAutofocusProp('on');
    if (focusTimeoutRef.current) {
      clearTimeout(focusTimeoutRef.current);
    }
    focusTimeoutRef.current = setTimeout(() => {
      setFocusCoord(null);
      if (focusMode === 'auto') {
        setAutofocusProp('off');
      }
    }, 1100);
  };

  const handleTapToFocus = (e: GestureResponderEvent) => {
    if (isDesktopWeb) return;
    const native = e.nativeEvent as any;
    let x: number | undefined;
    let y: number | undefined;

    if (typeof native.locationX === 'number' && !isNaN(native.locationX) && native.locationX > 0) {
      x = native.locationX;
      y = native.locationY;
    }

    const containerEl = cameraContainerRef.current as any;
    const clientRect = containerEl?.getBoundingClientRect ? containerEl.getBoundingClientRect() : null;

    if ((x === undefined || y === undefined) && clientRect) {
      if (typeof native.clientX === 'number' && typeof native.clientY === 'number') {
        x = native.clientX - clientRect.left;
        y = native.clientY - clientRect.top;
      } else if (typeof native.pageX === 'number' && typeof native.pageY === 'number') {
        const scrollX = typeof window !== 'undefined' ? window.scrollX || 0 : 0;
        const scrollY = typeof window !== 'undefined' ? window.scrollY || 0 : 0;
        x = native.pageX - (clientRect.left + scrollX);
        y = native.pageY - (clientRect.top + scrollY);
      }
    }

    if ((x === undefined || y === undefined) && typeof native.pageX === 'number' && typeof native.pageY === 'number') {
      if (containerPageOffset.current && containerPageOffset.current.x > 0) {
        x = native.pageX - containerPageOffset.current.x;
        y = native.pageY - containerPageOffset.current.y;
      }
    }

    if ((x === undefined || y === undefined) && typeof native.offsetX === 'number' && typeof native.offsetY === 'number') {
      x = native.offsetX;
      y = native.offsetY;
    }

    const containerWidth = containerSize.current.width || 300;
    const containerHeight = containerSize.current.height || 400;
    if (typeof x !== 'number' || isNaN(x) || typeof y !== 'number' || isNaN(y)) {
      x = containerWidth / 2;
      y = containerHeight / 2;
    }

    x = Math.max(30, Math.min(x, containerWidth - 30));
    y = Math.max(30, Math.min(y, containerHeight - 30));

    triggerFocusPulse({ x, y });
  };

  const handleModeSwitch = (mode: 'auto' | 'manual') => {
    setFocusMode(mode);
    if (mode === 'auto') {
      setAutofocusProp('off');
    } else {
      setAutofocusProp('on');
      triggerFocusPulse();
    }
  };

  const handleScan = (result: BarcodeScanningResult) => {
    if (handledRef.current) return;
    const raw = result.data?.trim();
    if (!raw) return;
    completeScan(raw);
  };

  const handleWebImageUpload = async (file: File | null | undefined) => {
    if (!file) return;
    setUploadStatus(null);
    const DetectorCtor = typeof window !== 'undefined' ? (window as any).BarcodeDetector : undefined;
    if (!DetectorCtor) {
      setUploadStatus('QR image decoding is supported in Chrome and Edge. Use your camera or enter the code manually.');
      return;
    }
    setDecodingImage(true);
    try {
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const bitmap = await createImageBitmap(file);
      try {
        const codes = await detector.detect(bitmap);
        const match = Array.isArray(codes)
          ? codes.find((c: any) => typeof c?.rawValue === 'string' && c.rawValue.trim().length > 0)
          : null;
        if (match?.rawValue) {
          completeScan(match.rawValue);
        } else {
          setUploadStatus('No QR code detected in that image. Try a clearer photo or enter the one-time code.');
        }
      } finally {
        bitmap.close?.();
      }
    } catch {
      setUploadStatus('Could not read that image file. Try a PNG/JPG screenshot or enter the one-time code.');
    } finally {
      setDecodingImage(false);
    }
  };

  const openFilePicker = () => {
    if (Platform.OS !== 'web') return;
    setUploadStatus(null);
    fileInputRef.current?.click();
  };

  if (!visible) return null;

  const cornerColor = scanDetected ? theme.colors.success : theme.colors.primary;

  const viewfinderBody = !permission ? (
    <View style={styles.permissionCenter}>
      <ActivityIndicator size="large" color={theme.colors.primary} />
      <ThemedText variant="body" color={theme.colors.tooltipText}>
        Initializing camera…
      </ThemedText>
    </View>
  ) : !permission.granted ? (
    <View style={styles.permissionCenter}>
      <View style={styles.permissionIconBadge}>
        <Icon name="cameraOff" size={theme.sizes.iconLg} color={theme.colors.tooltipText} />
      </View>
      <ThemedText variant="bodyBold" color={theme.colors.tooltipText} style={styles.centeredText}>
        Camera access needed
      </ThemedText>
      <ThemedText variant="small" color={theme.colors.tooltipText} style={styles.permissionMessage}>
        {permission.canAskAgain
          ? 'Allow camera access to scan patient QR codes, or upload a QR screenshot instead.'
          : 'Camera permission is disabled in browser/device settings. Enable it or upload a QR image below.'}
      </ThemedText>
      <View style={styles.permissionActions}>
        <Button
          title={permission.canAskAgain ? 'Grant Camera Access' : 'Open Device Settings'}
          variant="primary"
          icon="camera"
          onPress={() => {
            if (permission.canAskAgain) {
              void requestPermission();
            } else {
              void Linking.openSettings();
            }
          }}
        />
        {Platform.OS === 'web' ? (
          <Button
            title={decodingImage ? 'Reading QR…' : 'Upload QR Image'}
            variant="secondary"
            icon="upload"
            loading={decodingImage}
            onPress={openFilePicker}
          />
        ) : null}
      </View>
    </View>
  ) : (
    <View
      ref={cameraContainerRef}
      style={styles.cameraContainer}
      onLayout={handleContainerLayout}
    >
      <CameraView
        style={StyleSheet.absoluteFill}
        facing={cameraFacing}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={handleScan}
        autofocus={isDesktopWeb ? 'off' : autofocusProp}
        enableTorch={isDesktopWeb ? false : torch}
        zoom={isDesktopWeb ? 0 : zoom}
      />

      {/* Tap-to-focus plane (mobile / native only) */}
      {!isDesktopWeb ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPressIn={handleTapToFocus}
          accessibilityLabel="Tap viewfinder to focus camera"
        />
      ) : null}

      {/* Scrim + Corner-Bracket Scan Window */}
      <View style={styles.reticleOverlay} pointerEvents="none">
        <View style={styles.scrimTop} />
        <View style={styles.scrimMiddleRow}>
          <View style={styles.scrimSide} />
          <View style={[styles.scanWindow, scanDetected && styles.scanWindowSuccess]}>
            <View style={[styles.corner, styles.cornerTL, { borderColor: cornerColor }]} />
            <View style={[styles.corner, styles.cornerTR, { borderColor: cornerColor }]} />
            <View style={[styles.corner, styles.cornerBL, { borderColor: cornerColor }]} />
            <View style={[styles.corner, styles.cornerBR, { borderColor: cornerColor }]} />
            {scanDetected ? (
              <View style={styles.detectedPill}>
                <Icon name="checkCircle" size={theme.sizes.iconLg} color={theme.colors.onPrimary} />
                <ThemedText variant="smallBold" color={theme.colors.onPrimary}>
                  QR Detected
                </ThemedText>
              </View>
            ) : null}
          </View>
          <View style={styles.scrimSide} />
        </View>
        <View style={styles.scrimBottom}>
          <View style={styles.hintBadge}>
            <Icon name="scan" size={theme.sizes.iconSm} color={theme.colors.tooltipText} />
            <ThemedText variant="captionBold" color={theme.colors.tooltipText}>
              {scanDetected
                ? 'Code captured — importing record…'
                : isDesktopWeb
                  ? 'Hold the patient’s QR code inside the frame'
                  : focusMode === 'auto'
                    ? 'Auto-focus active · Tap anywhere to focus'
                    : 'Manual focus locked · Tap code to focus'}
            </ThemedText>
          </View>
        </View>
      </View>

      {/* Dynamic tap-to-focus indicator ring (mobile / native) */}
      {!isDesktopWeb && focusCoord ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.focusRing,
            {
              left: focusCoord.x - 30,
              top: focusCoord.y - 30,
              transform: [{ scale: focusScale }],
              opacity: focusOpacity,
            },
          ]}
        >
          <View style={styles.focusCenterDot} />
        </Animated.View>
      ) : null}

      {/* Unified High-Contrast Camera Controls Strip */}
      <View style={styles.controlsStrip}>
        {isDesktopWeb ? (
          <View style={styles.desktopStripSpacer}>
            <View style={styles.liveChip}>
              <View style={styles.liveDot} />
              <ThemedText variant="captionBold" color={theme.colors.tooltipText}>
                Camera Live
              </ThemedText>
            </View>
            {hasMultipleCameras ? (
              <Pressable
                style={styles.controlPill}
                onPress={() => setCameraFacing((prev) => (prev === 'back' ? 'front' : 'back'))}
                accessibilityRole="button"
                accessibilityLabel="Switch camera"
              >
                <Icon name="switchCamera" size={theme.sizes.iconSm} color={theme.colors.tooltipText} />
                <ThemedText variant="captionBold" color={theme.colors.tooltipText}>
                  Switch Camera
                </ThemedText>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <>
            <View style={styles.controlGroup}>
              <Pressable
                style={[styles.controlPill, focusMode === 'auto' && styles.controlPillActive]}
                onPress={() => handleModeSwitch('auto')}
                accessibilityRole="button"
                accessibilityLabel="Auto Focus mode"
              >
                <Icon
                  name="scan"
                  size={theme.sizes.iconSm}
                  color={focusMode === 'auto' ? theme.colors.onPrimary : theme.colors.tooltipText}
                />
                <ThemedText
                  variant="captionBold"
                  color={focusMode === 'auto' ? theme.colors.onPrimary : theme.colors.tooltipText}
                >
                  Auto
                </ThemedText>
              </Pressable>

              <Pressable
                style={[styles.controlPill, focusMode === 'manual' && styles.controlPillActive]}
                onPress={() => handleModeSwitch('manual')}
                accessibilityRole="button"
                accessibilityLabel="Manual Focus mode"
              >
                <Icon
                  name="eye"
                  size={theme.sizes.iconSm}
                  color={focusMode === 'manual' ? theme.colors.onPrimary : theme.colors.tooltipText}
                />
                <ThemedText
                  variant="captionBold"
                  color={focusMode === 'manual' ? theme.colors.onPrimary : theme.colors.tooltipText}
                >
                  Manual
                </ThemedText>
              </Pressable>

              <Pressable
                style={styles.controlIconPill}
                onPress={() => triggerFocusPulse()}
                accessibilityRole="button"
                accessibilityLabel="Trigger Refocus"
              >
                <Icon name="refresh" size={theme.sizes.iconSm} color={theme.colors.tooltipText} />
              </Pressable>
            </View>

            <View style={styles.controlGroup}>
              <Pressable
                style={[styles.controlIconPill, torch && styles.controlPillActive]}
                onPress={() => setTorch((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel="Toggle Torch"
              >
                <Icon
                  name="zap"
                  size={theme.sizes.iconSm}
                  color={torch ? theme.colors.onPrimary : theme.colors.tooltipText}
                />
              </Pressable>

              <Pressable
                style={[styles.controlPill, zoom > 0 && styles.controlPillActive]}
                onPress={() => setZoom((prev) => (prev === 0 ? 0.25 : 0))}
                accessibilityRole="button"
                accessibilityLabel="Toggle Zoom 1x or 2x"
              >
                <ThemedText
                  variant="captionBold"
                  color={zoom > 0 ? theme.colors.onPrimary : theme.colors.tooltipText}
                >
                  {zoom > 0 ? '2x' : '1x'}
                </ThemedText>
              </Pressable>

              <Pressable
                style={styles.controlIconPill}
                onPress={() => setCameraFacing((prev) => (prev === 'back' ? 'front' : 'back'))}
                accessibilityRole="button"
                accessibilityLabel="Switch camera"
              >
                <Icon name="switchCamera" size={theme.sizes.iconSm} color={theme.colors.tooltipText} />
              </Pressable>
            </View>
          </>
        )}
      </View>
    </View>
  );

  // Hidden file input for web QR image upload
  const hiddenWebFileInput =
    Platform.OS === 'web'
      ? React.createElement('input', {
          ref: fileInputRef,
          type: 'file',
          accept: 'image/*',
          style: { display: 'none' },
          onChange: (e: any) => {
            const file = e?.target?.files?.[0];
            if (e?.target) e.target.value = '';
            void handleWebImageUpload(file);
          },
        })
      : null;

  // Desktop Web: clean centered modal keeping clinical context visible
  if (isDesktopWeb) {
    return (
      <Modal
        visible={visible}
        onClose={onClose}
        title={title}
        subtitle={subtitle}
        maxWidth={660}
        testID="camera-qr-scanner-modal"
        footer={
          <View style={styles.desktopFooter}>
            <View style={styles.desktopFooterLeft}>
              <Button
                title={decodingImage ? 'Reading QR…' : 'Upload QR Image'}
                variant="outline"
                size="sm"
                icon="upload"
                loading={decodingImage}
                disabled={decodingImage || scanDetected}
                onPress={openFilePicker}
                testID="scanner-upload-qr-btn"
              />
              {onSwitchToManual ? (
                <Button
                  title="Enter Code Manually"
                  variant="ghost"
                  size="sm"
                  icon="key"
                  disabled={scanDetected}
                  onPress={() => {
                    onClose();
                    onSwitchToManual();
                  }}
                  testID="scanner-manual-code-btn"
                />
              ) : null}
            </View>
            <Button
              title="Close Scanner"
              variant="secondary"
              size="sm"
              onPress={onClose}
              testID="scanner-close-btn"
            />
          </View>
        }
      >
        <View style={styles.desktopBody}>
          {hiddenWebFileInput}
          <View style={styles.desktopViewport}>{viewfinderBody}</View>
          {uploadStatus ? (
            <View style={styles.uploadAlert} testID="scanner-upload-status">
              <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.warningText} />
              <ThemedText variant="small" color={theme.colors.warningText} style={styles.flexOne}>
                {uploadStatus}
              </ThemedText>
            </View>
          ) : null}
        </View>
      </Modal>
    );
  }

  // Mobile / Native: edge-to-edge fullscreen scanner
  return (
    <Modal
      raw
      visible={visible}
      animationType="slide"
      transparent={false}
      onClose={onClose}
      testID="camera-qr-scanner-modal"
    >
      <View
        style={styles.fullscreenContainer}
        {...(Platform.OS === 'web' ? ({ role: 'dialog', 'aria-modal': true } as any) : {})}
      >
        {hiddenWebFileInput}
        <View style={styles.fullscreenHeader}>
          <View style={styles.fullscreenHeaderText}>
            <ThemedText variant="h3" color={theme.colors.tooltipText}>
              {title}
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.tooltipText} style={styles.fullscreenSubtitle}>
              {subtitle}
            </ThemedText>
          </View>
          <Pressable
            style={styles.controlIconPill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close Scanner"
          >
            <Icon name="close" size={theme.sizes.iconMd} color={theme.colors.tooltipText} />
          </Pressable>
        </View>

        <View style={styles.fullscreenBody}>{viewfinderBody}</View>

        {uploadStatus ? (
          <View style={styles.fullscreenStatusBar}>
            <ThemedText variant="caption" color={theme.colors.tooltipText}>
              {uploadStatus}
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.fullscreenFooter}>
          {Platform.OS === 'web' ? (
            <Button
              title={decodingImage ? 'Reading…' : 'Upload QR'}
              variant="secondary"
              size="md"
              icon="upload"
              loading={decodingImage}
              onPress={openFilePicker}
            />
          ) : null}
          {onSwitchToManual ? (
            <Button
              title="Enter Code"
              variant="secondary"
              size="md"
              icon="key"
              onPress={() => {
                onClose();
                onSwitchToManual();
              }}
            />
          ) : null}
          <Button
            title="Close Scanner"
            variant="secondary"
            size="md"
            onPress={onClose}
            testID="scanner-close-btn"
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  desktopBody: {
    gap: theme.spacing.md,
  },
  desktopViewport: {
    height: 380,
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    backgroundColor: theme.colors.tooltipBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  desktopFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    width: '100%',
  },
  desktopFooterLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  uploadAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  fullscreenContainer: {
    flex: 1,
    backgroundColor: theme.colors.tooltipBg,
    justifyContent: 'space-between',
  },
  fullscreenHeader: {
    paddingTop: Platform.OS === 'ios' ? theme.spacing['3xl'] : theme.spacing.lg,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: theme.spacing.md,
    backgroundColor: theme.colors.tooltipBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    zIndex: 10,
  },
  fullscreenHeaderText: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  fullscreenSubtitle: {
    opacity: 0.82,
  },
  fullscreenBody: {
    flex: 1,
  },
  fullscreenStatusBar: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.tooltipBg,
    alignItems: 'center',
  },
  fullscreenFooter: {
    paddingVertical: theme.spacing.lg,
    paddingHorizontal: theme.spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.tooltipBg,
    zIndex: 10,
  },
  permissionCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing['2xl'],
    gap: theme.spacing.md,
    backgroundColor: theme.colors.tooltipBg,
  },
  permissionIconBadge: {
    width: 52,
    height: 52,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.overlay,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.tooltipBorder,
  },
  centeredText: {
    textAlign: 'center',
  },
  permissionMessage: {
    textAlign: 'center',
    maxWidth: 340,
    opacity: 0.85,
  },
  permissionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  cameraContainer: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: theme.colors.tooltipBg,
  },
  reticleOverlay: {
    ...StyleSheet.absoluteFill,
  },
  scrimTop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
  },
  scrimMiddleRow: {
    flexDirection: 'row',
    height: 224,
  },
  scrimSide: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
  },
  scrimBottom: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
  },
  scanWindow: {
    width: 224,
    height: 224,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.transparent,
  },
  scanWindowSuccess: {
    backgroundColor: theme.colors.successShadowSm,
  },
  corner: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderColor: theme.colors.primary,
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: theme.radii.md,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: theme.radii.md,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: theme.radii.md,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: theme.radii.md,
  },
  detectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.success,
  },
  hintBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.tooltipBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.tooltipBorder,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.full,
  },
  focusRing: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: theme.radii.full,
    borderWidth: 2,
    borderColor: theme.colors.focusRing,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.transparent,
  },
  focusCenterDot: {
    width: 6,
    height: 6,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.focusRing,
  },
  controlsStrip: {
    position: 'absolute',
    top: theme.spacing.md,
    left: theme.spacing.md,
    right: theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 20,
  },
  desktopStripSpacer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.tooltipBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.tooltipBorder,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.full,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.success,
  },
  controlGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.tooltipBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.tooltipBorder,
    padding: theme.spacing.xs,
    borderRadius: theme.radii.full,
  },
  controlPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.tooltipBg,
  },
  controlIconPill: {
    width: 30,
    height: 30,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.tooltipBg,
  },
  controlPillActive: {
    backgroundColor: theme.colors.primary,
  },
  flexOne: {
    flex: 1,
  },
});
