import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { GATED_CATALOG_STRINGS } from '../../constants/gatedCatalogStrings';
import { ApiError } from '../../services/api/apiClient';
import { triggerHaptic } from '../../utils/haptics';
import {
  MAX_JOIN_CODE_LENGTH,
  sanitizeClinicJoinCodeInput,
  validateClinicJoinCode,
} from '../../utils/joinCode';
import {
  parsePermanentClinicQrUrl,
  parseReceptionQrPayload,
  type PermanentClinicQrTarget,
} from '../../utils/receptionQrParser';
import { ClinicSquircleThumb } from '../discovery/DetailUiParts';
import Button from '../ui/Button';
import { AppIcon } from '../ui/Icon';
import Input from '../ui/Input';
import ResponsiveModal from '../ui/ResponsiveModal';
import ThemedText from '../ui/ThemedText';

export interface ClinicReceptionQrModalProps {
  visible: boolean;
  clinicId: string;
  clinicName: string;
  facilitySlug?: string | null;
  onUnlock: (joinCode: string) => Promise<void>;
  onEnterManualCode: () => void;
  onClose: () => void;
}

type WebBarcodeDetector = {
  detect: (source: unknown) => Promise<Array<{ rawValue?: string }>>;
};

export default function ClinicReceptionQrModal({
  visible,
  clinicId,
  clinicName,
  facilitySlug,
  onUnlock,
  onEnterManualCode,
  onClose,
}: ClinicReceptionQrModalProps) {
  const { colors, radii, spacing, sizes } = useAppTheme();
  const { isCompact } = useBreakpoint();

  const [recognizedPlacard, setRecognizedPlacard] = useState<PermanentClinicQrTarget | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [isScanningCamera, setIsScanningCamera] = useState(false);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const videoRef = useRef<any>(null);
  const fileInputRef = useRef<any>(null);
  const streamRef = useRef<any>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const unlockInFlightRef = useRef(false);
  const cameraSessionActiveRef = useRef(false);
  const nativeScanLockedRef = useRef(false);
  const nativeCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const stopCameraScanner = useCallback(() => {
    cameraSessionActiveRef.current = false;
    nativeScanLockedRef.current = false;
    if (nativeCooldownTimerRef.current) {
      clearTimeout(nativeCooldownTimerRef.current);
      nativeCooldownTimerRef.current = null;
    }
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current && typeof streamRef.current.getTracks === 'function') {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop?.();
        } catch {
          // Ignore track teardown errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsScanningCamera(false);
  }, []);

  const performUnlock = useCallback(
    async (joinCode: string) => {
      if (unlockInFlightRef.current) return;
      stopCameraScanner();
      unlockInFlightRef.current = true;
      setIsUnlocking(true);
      setErrorMessage(null);

      try {
        await onUnlock(joinCode);
        void triggerHaptic('success');
        onClose();
      } catch (err: unknown) {
        void triggerHaptic('error');
        if (err instanceof ApiError) {
          setErrorMessage(err.firstMessage || GATED_CATALOG_STRINGS.modal.defaultError);
        } else if (err instanceof Error) {
          setErrorMessage(
            err.message === 'OFFLINE_ERROR'
              ? GATED_CATALOG_STRINGS.modal.offlineError
              : err.message || GATED_CATALOG_STRINGS.modal.defaultError,
          );
        } else {
          setErrorMessage(GATED_CATALOG_STRINGS.modal.defaultError);
        }
      } finally {
        unlockInFlightRef.current = false;
        setIsUnlocking(false);
      }
    },
    [onClose, onUnlock, stopCameraScanner],
  );

  const submitScannedPayload = useCallback(
    async (raw: string) => {
      if (unlockInFlightRef.current) return;
      const expectedSlug = facilitySlug?.trim().toLowerCase();
      const parsed = parseReceptionQrPayload(raw);

      if (parsed) {
        if (parsed.clinicId && parsed.clinicId.toLowerCase() !== clinicId.toLowerCase()) {
          setErrorMessage('This reception QR code belongs to a different clinic.');
          void triggerHaptic('error');
          return;
        }
        if (expectedSlug && parsed.facilitySlug && parsed.facilitySlug.toLowerCase() !== expectedSlug) {
          setErrorMessage('This reception QR code belongs to a different clinic.');
          void triggerHaptic('error');
          return;
        }
        await performUnlock(parsed.joinCode);
        return;
      }

      const permanentTarget = parsePermanentClinicQrUrl(raw);
      if (permanentTarget) {
        if (expectedSlug && permanentTarget.facilitySlug !== expectedSlug) {
          setErrorMessage('This reception QR code belongs to a different clinic.');
          void triggerHaptic('error');
          return;
        }
        stopCameraScanner();
        setErrorMessage(null);
        setInfoMessage(null);
        setPasscodeInput('');
        setRecognizedPlacard(permanentTarget);
        void triggerHaptic('success');
        return;
      }

      setErrorMessage(GATED_CATALOG_STRINGS.modal.invalidQrError);
      void triggerHaptic('error');
    },
    [clinicId, facilitySlug, performUnlock, stopCameraScanner],
  );

  const handleSubmitPlacardPasscode = useCallback(async () => {
    const validation = validateClinicJoinCode(passcodeInput);
    if (!validation.isValid) {
      setErrorMessage(validation.error || GATED_CATALOG_STRINGS.modal.lengthError);
      void triggerHaptic('error');
      return;
    }
    await performUnlock(validation.normalizedCode);
  }, [passcodeInput, performUnlock]);

  const handleStartCamera = useCallback(async () => {
    if (Platform.OS !== 'web') {
      setInfoMessage(
        'Point your device camera app at the reception placard QR or enter the join code manually.',
      );
      return;
    }
    setErrorMessage(null);
    setInfoMessage(null);
    setCameraUnavailable(false);

    const mediaDevices =
      typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices?.getUserMedia) {
      setCameraUnavailable(true);
      setInfoMessage(
        'Camera access is unavailable in this browser. Upload a QR placard image or enter the join code manually.',
      );
      return;
    }

    const DetectorCtor = (globalThis as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => WebBarcodeDetector }).BarcodeDetector;
    if (!DetectorCtor) {
      setCameraUnavailable(true);
      setInfoMessage(
        'Live camera QR decoding is not supported in this browser. Upload a QR image or enter the join code manually.',
      );
      return;
    }

    cameraSessionActiveRef.current = true;
    try {
      const stream = await mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      if (!cameraSessionActiveRef.current) {
        if (typeof stream.getTracks === 'function') {
          for (const track of stream.getTracks()) {
            try {
              track.stop?.();
            } catch {
              // Ignore teardown errors
            }
          }
        }
        return;
      }
      streamRef.current = stream;
      setIsScanningCamera(true);

      const detector = new DetectorCtor({ formats: ['qr_code'] });
      requestAnimationFrame(() => {
        if (cameraSessionActiveRef.current && videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play?.().catch(() => {});
        }
      });

      scanTimerRef.current = setInterval(async () => {
        const videoEl = videoRef.current;
        if (!videoEl || videoEl.readyState < 2 || unlockInFlightRef.current) return;
        try {
          const hits = await detector.detect(videoEl);
          const rawValue = hits.find((h) => Boolean(h.rawValue?.trim()))?.rawValue;
          if (rawValue) {
            void submitScannedPayload(rawValue);
          }
        } catch {
          // Ignore transient frame detection errors
        }
      }, 280);
    } catch {
      stopCameraScanner();
      setCameraUnavailable(true);
      setInfoMessage(
        'Camera preview could not start. Upload a QR placard image or enter the join code manually.',
      );
    }
  }, [stopCameraScanner, submitScannedPayload]);

  useEffect(() => {
    if (!visible) {
      stopCameraScanner();
      setRecognizedPlacard(null);
      setPasscodeInput('');
      setCameraUnavailable(false);
      setErrorMessage(null);
      setInfoMessage(null);
      setIsUnlocking(false);
      unlockInFlightRef.current = false;
      return;
    }
    if (Platform.OS === 'web' && !recognizedPlacard) {
      void handleStartCamera();
    } else if (
      Platform.OS !== 'web' &&
      !recognizedPlacard &&
      cameraPermission &&
      !cameraPermission.granted &&
      cameraPermission.canAskAgain
    ) {
      void requestCameraPermission();
    }
    return () => {
      stopCameraScanner();
    };
  }, [
    cameraPermission?.canAskAgain,
    cameraPermission?.granted,
    handleStartCamera,
    recognizedPlacard,
    requestCameraPermission,
    stopCameraScanner,
    visible,
  ]);

  const handleNativeBarcodeScanned = useCallback(
    (result: BarcodeScanningResult) => {
      const raw = result?.data?.trim();
      if (!raw || nativeScanLockedRef.current || unlockInFlightRef.current || recognizedPlacard) {
        return;
      }
      nativeScanLockedRef.current = true;
      void submitScannedPayload(raw).finally(() => {
        if (nativeCooldownTimerRef.current) {
          clearTimeout(nativeCooldownTimerRef.current);
        }
        nativeCooldownTimerRef.current = setTimeout(() => {
          nativeScanLockedRef.current = false;
          nativeCooldownTimerRef.current = null;
        }, 1200);
      });
    },
    [recognizedPlacard, submitScannedPayload],
  );

  const handleImageFileSelected = async (event: any) => {
    const file = event?.target?.files?.[0];
    if (event?.target) {
      event.target.value = '';
    }
    if (!file) return;

    setErrorMessage(null);
    setInfoMessage(null);

    const DetectorCtor = (globalThis as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => WebBarcodeDetector }).BarcodeDetector;
    if (!DetectorCtor || typeof createImageBitmap !== 'function') {
      setInfoMessage(
        'Browser QR image decoding is unavailable here. Please enter the join code manually.',
      );
      return;
    }

    try {
      const bitmap = await createImageBitmap(file);
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const hits = await detector.detect(bitmap);
      bitmap.close?.();
      const rawValue = hits.find((h) => Boolean(h.rawValue?.trim()))?.rawValue;
      if (!rawValue) {
        setErrorMessage(GATED_CATALOG_STRINGS.modal.invalidQrError);
        return;
      }
      await submitScannedPayload(rawValue);
    } catch {
      setErrorMessage(GATED_CATALOG_STRINGS.modal.invalidQrError);
    }
  };

  if (!visible) return null;

  return (
    <ResponsiveModal
      visible={visible}
      onClose={onClose}
      testID="clinic-reception-qr-modal"
      title={GATED_CATALOG_STRINGS.modal.scannerModalTitle}
      subtitle={`${GATED_CATALOG_STRINGS.modal.scannerModalSubtitlePrefix}${clinicName}${GATED_CATALOG_STRINGS.modal.scannerModalSubtitleSuffix}`}
      leading={<ClinicSquircleThumb name={clinicName} fallbackIcon="qrCode" size={40} tone="subtle" />}
      maxWidth={480}
      disableDismiss={isUnlocking}
      footer={
        recognizedPlacard ? (
          <View style={[styles.footerActions, { gap: spacing.xs }]}>
            <Button
              label={isUnlocking ? GATED_CATALOG_STRINGS.modal.submittingButton : 'Unlock Access'}
              variant="primary"
              size="lg"
              shape="pill"
              loading={isUnlocking}
              disabled={passcodeInput.trim().length < 3 || isUnlocking}
              onPress={() => void handleSubmitPlacardPasscode()}
              fullWidth
            />
            <Button
              label="Scan a Different QR"
              variant="ghost"
              shape="pill"
              icon="qrCode"
              disabled={isUnlocking}
              onPress={() => {
                setRecognizedPlacard(null);
                setPasscodeInput('');
                setErrorMessage(null);
              }}
              fullWidth
            />
          </View>
        ) : (
          <View style={[styles.footerInlineRow, { gap: spacing.xs }]}>
            {Platform.OS === 'web' ? (
              <Button
                label="Upload QR"
                variant="ghost"
                size={isCompact ? 'xs' : 'sm'}
                shape="pill"
                icon="upload"
                disabled={isUnlocking}
                onPress={() => fileInputRef.current?.click()}
                style={styles.inlineButton}
              />
            ) : null}
            <Button
              label="Use Join Code"
              variant="ghost"
              size={isCompact ? 'xs' : 'sm'}
              shape="pill"
              icon="key"
              disabled={isUnlocking}
              onPress={() => {
                stopCameraScanner();
                onEnterManualCode();
              }}
              style={Platform.OS === 'web' ? styles.inlineButton : styles.fullButton}
            />
          </View>
        )
      }
    >
      <View style={{ gap: spacing.md }}>
        {recognizedPlacard ? (
          <View style={{ gap: spacing.md }} testID="reception-qr-passcode-step">
            <View
              style={[
                styles.noticeBanner,
                {
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primaryBorder,
                  borderWidth: sizes.borderWidth,
                  borderRadius: radii.md,
                  padding: spacing.md,
                  gap: spacing.sm,
                },
              ]}
            >
              <AppIcon name="checkCircle" size={sizes.iconSm} color="primary" />
              <View style={styles.flexOne}>
                <ThemedText variant="smallBold" color="primaryText">
                  Clinic Placard Recognized
                </ThemedText>
                <ThemedText variant="caption" color="primaryText" style={{ marginTop: spacing.xxs }}>
                  {`Enter today's Join Code from ${clinicName} reception to unlock services and booking.`}
                </ThemedText>
              </View>
            </View>

            <Input
              testID="reception-qr-passcode-input"
              label="Today's Join Code"
              accessibilityLabel={GATED_CATALOG_STRINGS.modal.inputAccessibilityLabel}
              value={passcodeInput}
              onChangeText={(text) => {
                setPasscodeInput(sanitizeClinicJoinCodeInput(text));
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder={GATED_CATALOG_STRINGS.modal.inputPlaceholder}
              maxLength={MAX_JOIN_CODE_LENGTH}
              variant="filled"
              autoCapitalize="characters"
              autoCorrect={false}
              clearable
              onClear={() => setPasscodeInput('')}
              onSubmitEditing={() => void handleSubmitPlacardPasscode()}
            />
          </View>
        ) : (
          <>
            {Platform.OS === 'web' ? (
              <View style={{ gap: spacing.sm }}>
                {isScanningCamera ? (
                  <View
                    style={{
                      position: 'relative',
                      borderRadius: radii.lg,
                      borderWidth: sizes.borderWidth,
                      borderColor: colors.primaryBorder,
                      overflow: 'hidden',
                      backgroundColor: colors.surfaceSubtle,
                    }}
                  >
                    {React.createElement('video', {
                      ref: videoRef,
                      autoPlay: true,
                      playsInline: true,
                      muted: true,
                      style: {
                        width: '100%',
                        height: 220,
                        objectFit: 'cover',
                        display: 'block',
                      },
                    })}
                    <View pointerEvents="none" style={styles.viewfinderOverlay}>
                      <View
                        testID="qr-viewfinder-boundary"
                        style={[
                          styles.viewfinderSquare,
                          {
                            borderColor: colors.onPrimary,
                            borderRadius: radii.md,
                            borderWidth: sizes.borderWidth,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.cornerBracket,
                            styles.cornerTopLeft,
                            { borderColor: colors.onPrimary, borderTopLeftRadius: radii.sm },
                          ]}
                        />
                        <View
                          style={[
                            styles.cornerBracket,
                            styles.cornerTopRight,
                            { borderColor: colors.onPrimary, borderTopRightRadius: radii.sm },
                          ]}
                        />
                        <View
                          style={[
                            styles.cornerBracket,
                            styles.cornerBottomLeft,
                            { borderColor: colors.onPrimary, borderBottomLeftRadius: radii.sm },
                          ]}
                        />
                        <View
                          style={[
                            styles.cornerBracket,
                            styles.cornerBottomRight,
                            { borderColor: colors.onPrimary, borderBottomRightRadius: radii.sm },
                          ]}
                        />
                      </View>
                    </View>
                  </View>
                ) : null}

                {!isScanningCamera && cameraUnavailable ? (
                  <View style={[styles.scannerActionsRow, { gap: spacing.sm }]}>
                    <View style={styles.flexOne}>
                      <Button
                        label="Retry Camera"
                        variant="ghost"
                        size="sm"
                        shape="pill"
                        icon="camera"
                        fullWidth
                        disabled={isUnlocking}
                        onPress={() => void handleStartCamera()}
                      />
                    </View>
                  </View>
                ) : null}

                {React.createElement('input', {
                  ref: fileInputRef,
                  type: 'file',
                  accept: 'image/*',
                  style: { display: 'none' },
                  onChange: handleImageFileSelected,
                })}
              </View>
            ) : cameraPermission?.granted ? (
              <View
                style={[
                  styles.nativeCameraContainer,
                  {
                    borderRadius: radii.lg,
                    borderWidth: sizes.borderWidth,
                    borderColor: colors.primaryBorder,
                    backgroundColor: colors.surfaceSubtle,
                  },
                ]}
              >
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={handleNativeBarcodeScanned}
                />
                <View pointerEvents="none" style={styles.viewfinderOverlay}>
                  <View
                    testID="qr-viewfinder-boundary"
                    style={[
                      styles.viewfinderSquare,
                      {
                        borderColor: colors.onPrimary,
                        borderRadius: radii.md,
                        borderWidth: sizes.borderWidth,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.cornerBracket,
                        styles.cornerTopLeft,
                        { borderColor: colors.onPrimary, borderTopLeftRadius: radii.sm },
                      ]}
                    />
                    <View
                      style={[
                        styles.cornerBracket,
                        styles.cornerTopRight,
                        { borderColor: colors.onPrimary, borderTopRightRadius: radii.sm },
                      ]}
                    />
                    <View
                      style={[
                        styles.cornerBracket,
                        styles.cornerBottomLeft,
                        { borderColor: colors.onPrimary, borderBottomLeftRadius: radii.sm },
                      ]}
                    />
                    <View
                      style={[
                        styles.cornerBracket,
                        styles.cornerBottomRight,
                        { borderColor: colors.onPrimary, borderBottomRightRadius: radii.sm },
                      ]}
                    />
                  </View>
                </View>
              </View>
            ) : (
              <View
                style={[
                  styles.nativePermissionCard,
                  {
                    borderRadius: radii.lg,
                    borderWidth: sizes.borderWidth,
                    borderColor: colors.border,
                    backgroundColor: colors.surfaceSubtle,
                    padding: spacing.lg,
                    gap: spacing.sm,
                  },
                ]}
              >
                <AppIcon name="camera" size={sizes.iconLg} color="primary" />
                <ThemedText variant="smallBold" color="text" style={styles.permissionText}>
                  Camera access needed
                </ThemedText>
                <ThemedText variant="caption" color="textSecondary" style={styles.permissionText}>
                  Allow camera access to scan the clinic reception QR code, or use a join code below.
                </ThemedText>
                <Button
                  label={cameraPermission?.canAskAgain === false ? 'Open Settings' : 'Allow Camera Access'}
                  variant="primary"
                  size="sm"
                  shape="pill"
                  icon="camera"
                  disabled={isUnlocking}
                  onPress={() => {
                    if (cameraPermission?.canAskAgain === false) {
                      void Linking.openSettings();
                    } else {
                      void requestCameraPermission();
                    }
                  }}
                />
              </View>
            )}

            {isUnlocking ? (
              <ThemedText variant="captionMedium" color="primaryText">
                {GATED_CATALOG_STRINGS.modal.submittingButton}
              </ThemedText>
            ) : null}
          </>
        )}

        {infoMessage ? (
          <View
            style={[
              styles.noticeBanner,
              {
                backgroundColor: colors.warningBg,
                borderColor: colors.warningBorder,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.md,
                padding: spacing.md,
                gap: spacing.xs,
              },
            ]}
          >
            <AppIcon name="info" size={sizes.iconSm} color="warningText" />
            <ThemedText variant="caption" color="warningText" style={styles.flexOne}>
              {infoMessage}
            </ThemedText>
          </View>
        ) : null}

        {errorMessage ? (
          <View
            style={[
              styles.noticeBanner,
              {
                backgroundColor: colors.emergencyBg,
                borderColor: colors.emergencyBorder,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.md,
                padding: spacing.md,
                gap: spacing.xs,
              },
            ]}
          >
            <AppIcon name="alert" size={sizes.iconSm} color="emergency" />
            <ThemedText variant="caption" color="emergencyText" style={styles.flexOne}>
              {errorMessage}
            </ThemedText>
          </View>
        ) : null}
      </View>
    </ResponsiveModal>
  );
}

const styles = StyleSheet.create({
  footerActions: {
    width: '100%',
  },
  footerInlineRow: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineButton: {
    flexGrow: 1,
    flexShrink: 1,
  },
  fullButton: {
    width: '100%',
  },
  scannerActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  flexOne: {
    flex: 1,
    minWidth: 140,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  viewfinderOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nativeCameraContainer: {
    height: 240,
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  nativePermissionCard: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  permissionText: {
    textAlign: 'center',
  },
  viewfinderSquare: {
    width: 168,
    height: 168,
    position: 'relative',
  },
  cornerBracket: {
    position: 'absolute',
    width: 24,
    height: 24,
  },
  cornerTopLeft: {
    top: 0,
    left: 0,
    borderTopWidth: 3,
    borderLeftWidth: 3,
  },
  cornerTopRight: {
    top: 0,
    right: 0,
    borderTopWidth: 3,
    borderRightWidth: 3,
  },
  cornerBottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
  },
  cornerBottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 3,
    borderRightWidth: 3,
  },
});
