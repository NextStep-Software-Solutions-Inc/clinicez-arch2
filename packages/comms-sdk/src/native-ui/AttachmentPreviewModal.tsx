import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as ReactNative from 'react-native';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  createShadows,
  fontSizeScale,
  isLiveWebDom,
  lightColors,
  radiusScale,
  sizes,
  spaceScale,
} from '@clinicez/design-tokens';
import type {
  AttachmentPreviewData,
  AttachmentPreviewKind,
  AttachmentPreviewModalProps,
} from './types';
import { OverlayTooltip } from './OverlayTooltip';

type ResolvedCommsColors = Record<keyof typeof lightColors, string>;

const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|webp|gif|bmp|avif)(\?.*)?$/i;
const PDF_EXTENSION_PATTERN = /\.pdf(\?.*)?$/i;
const AUDIO_EXTENSION_PATTERN = /\.(webm|ogg|oga|opus|wav|m4a|mp3)(\?.*)?$/i;
const DEFERRED_TAB_REVOKE_MS = 5 * 60_000;

export function isPreviewableImage(mimeType?: string | null, fileName?: string | null): boolean {
  const normalizedMime = (mimeType || '').trim().toLowerCase();
  if (normalizedMime.startsWith('image/')) {
    return true;
  }
  return Boolean(fileName && IMAGE_EXTENSION_PATTERN.test(fileName.trim()));
}

export function isPreviewablePdf(mimeType?: string | null, fileName?: string | null): boolean {
  const normalizedMime = (mimeType || '').trim().toLowerCase();
  if (normalizedMime === 'application/pdf' || normalizedMime.includes('pdf')) {
    return true;
  }
  return Boolean(fileName && PDF_EXTENSION_PATTERN.test(fileName.trim()));
}

export function isPreviewableAudio(mimeType?: string | null, fileName?: string | null): boolean {
  const normalizedMime = (mimeType || '').trim().toLowerCase();
  if (normalizedMime.startsWith('audio/')) {
    return true;
  }
  return Boolean(fileName && AUDIO_EXTENSION_PATTERN.test(fileName.trim()));
}

export function getAttachmentPreviewKind(
  mimeType?: string | null,
  fileName?: string | null,
): AttachmentPreviewKind {
  if (isPreviewableImage(mimeType, fileName)) {
    return 'image';
  }
  if (isPreviewablePdf(mimeType, fileName)) {
    return 'pdf';
  }
  if (isPreviewableAudio(mimeType, fileName)) {
    return 'audio';
  }
  return 'other';
}

export function formatAttachmentPreviewSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function revokePreviewResource(data: AttachmentPreviewData | null | undefined, defer = false): void {
  if (!data) return;

  const performRevoke = () => {
    try {
      if (typeof data.revoke === 'function') {
        data.revoke();
        return;
      }
      if (
        data.uri &&
        data.uri.startsWith('blob:') &&
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
      ) {
        URL.revokeObjectURL(data.uri);
      }
    } catch {
      // Ignore cleanup errors on already-revoked object URLs
    }
  };

  if (defer) {
    setTimeout(performRevoke, DEFERRED_TAB_REVOKE_MS);
  } else {
    performRevoke();
  }
}

export const AttachmentPreviewModal: React.FC<AttachmentPreviewModalProps> = ({
  visible,
  attachment,
  onClose,
  loadPreview,
  preview: controlledPreview,
  isLoading: controlledIsLoading,
  error: controlledError,
  onDownload,
  onOpenInNewTab,
  renderNativePdf,
  renderNativeImage,
  renderDownloadIcon,
  renderOpenInNewTabIcon,
  renderContainer,
  presentation = 'auto',
  colors,
  shadows: shadowsProp,
  testID = 'attachment-preview-modal',
}) => {
  const colorsKey = colors
    ? `${colors.primary ?? ''}|${colors.primaryLight ?? ''}|${colors.primarySubtle ?? ''}|${colors.primaryBorder ?? ''}|${colors.primaryDark ?? ''}|${colors.primaryText ?? ''}|${colors.background ?? ''}|${colors.surface ?? ''}|${colors.surfaceSubtle ?? ''}|${colors.border ?? ''}|${colors.text ?? ''}|${colors.textSecondary ?? ''}|${colors.textMuted ?? ''}|${colors.overlay ?? ''}`
    : '';
  const c = useMemo<ResolvedCommsColors>(() => ({ ...lightColors, ...colors }), [colors, colorsKey]);
  const s = useMemo(
    () => ({ ...createShadows(c, isLiveWebDom), ...(shadowsProp ?? {}) }),
    [c, shadowsProp],
  );
  const styles = useMemo(() => createStyles(c, s), [c, s]);

  const isControlled = controlledPreview !== undefined;
  const platformOs = (ReactNative as { Platform?: { OS?: string } }).Platform?.OS;
  const isWeb = isLiveWebDom || platformOs === 'web' || platformOs === undefined;
  const RNImage = (ReactNative as { Image?: React.ComponentType<any> }).Image;
  const useWindowDims = (ReactNative as { useWindowDimensions?: () => { width: number; height: number } })
    .useWindowDimensions;
  const viewportDims =
    typeof useWindowDims === 'function' ? useWindowDims() : { width: 1024, height: 800 };
  const isCompactViewport =
    presentation === 'sheet'
      ? true
      : presentation === 'dialog'
        ? false
        : viewportDims.width < 640;

  const [loadedPreview, setLoadedPreview] = useState<AttachmentPreviewData | null>(null);
  const [internalLoading, setInternalLoading] = useState(false);
  const [internalError, setInternalError] = useState<string | null>(null);
  const [reloadCounter, setReloadCounter] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(1);

  const loadPreviewRef = useRef(loadPreview);
  loadPreviewRef.current = loadPreview;
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const activePreviewRef = useRef<AttachmentPreviewData | null>(null);
  const deferredRevokeRef = useRef(false);

  const attachmentIdentity = attachment
    ? `${attachment.attachmentId ?? ''}|${attachment.fileKey}|${attachment.fileName}`
    : '';

  useEffect(() => {
    setZoomLevel(1);
  }, [attachmentIdentity, visible]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      if (activePreviewRef.current) {
        revokePreviewResource(activePreviewRef.current, deferredRevokeRef.current);
        activePreviewRef.current = null;
        deferredRevokeRef.current = false;
      }
    };
  }, []);

  useEffect(() => {
    if (isControlled) {
      return;
    }

    if (!visible || !attachment) {
      requestIdRef.current += 1;
      if (activePreviewRef.current) {
        revokePreviewResource(activePreviewRef.current, deferredRevokeRef.current);
        activePreviewRef.current = null;
        deferredRevokeRef.current = false;
      }
      setLoadedPreview(null);
      setInternalLoading(false);
      setInternalError(null);
      return;
    }

    const loader = loadPreviewRef.current;
    if (!loader) {
      if (attachment.previewUrl) {
        const directData: AttachmentPreviewData = {
          uri: attachment.previewUrl,
          mimeType: attachment.contentType || 'application/octet-stream',
          fileName: attachment.fileName,
          sizeBytes: attachment.sizeBytes,
        };
        activePreviewRef.current = directData;
        setLoadedPreview(directData);
        setInternalLoading(false);
        setInternalError(null);
      } else {
        setInternalLoading(false);
        setInternalError('Unable to load attachment preview.');
      }
      return;
    }

    const reqId = ++requestIdRef.current;
    if (activePreviewRef.current) {
      revokePreviewResource(activePreviewRef.current, deferredRevokeRef.current);
      activePreviewRef.current = null;
      deferredRevokeRef.current = false;
    }
    setLoadedPreview(null);
    setInternalLoading(true);
    setInternalError(null);

    void loader(attachment)
      .then((result) => {
        if (!mountedRef.current || reqId !== requestIdRef.current) {
          revokePreviewResource(result, false);
          return;
        }
        activePreviewRef.current = result;
        deferredRevokeRef.current = false;
        setLoadedPreview(result);
        setInternalError(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || reqId !== requestIdRef.current) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load attachment preview.';
        setInternalError(message);
      })
      .finally(() => {
        if (mountedRef.current && reqId === requestIdRef.current) {
          setInternalLoading(false);
        }
      });
  }, [isControlled, visible, attachment, attachmentIdentity, reloadCounter]);

  useEffect(() => {
    if (renderContainer || !visible || !isLiveWebDom || typeof window === 'undefined') {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [renderContainer, visible, onClose]);

  const activePreview = isControlled ? controlledPreview ?? null : loadedPreview;
  const isLoading = isControlled ? Boolean(controlledIsLoading) : internalLoading;
  const error = isControlled ? controlledError ?? null : internalError;

  const displayFileName = activePreview?.fileName || attachment?.fileName || 'Attachment';
  const displayMimeType = activePreview?.mimeType || attachment?.contentType || 'application/octet-stream';
  const displaySize = formatAttachmentPreviewSize(activePreview?.sizeBytes ?? attachment?.sizeBytes);
  const previewKind = getAttachmentPreviewKind(displayMimeType, displayFileName);
  const kindLabel =
    previewKind === 'pdf'
      ? 'PDF Document'
      : previewKind === 'image'
        ? 'Image'
        : previewKind === 'audio'
          ? 'Voice Message'
          : 'File';
  const subtitleText = displaySize ? `${kindLabel} • ${displaySize}` : kindLabel;

  const handleRetry = useCallback(() => {
    setReloadCounter((count) => count + 1);
  }, []);

  const handleDownload = useCallback(async () => {
    if (!attachment || !activePreview) return;
    if (onDownload) {
      await onDownload(attachment, activePreview);
      return;
    }
    if (typeof document !== 'undefined' && activePreview.uri) {
      const anchor = document.createElement('a');
      anchor.href = activePreview.uri;
      anchor.download = displayFileName || 'attachment';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    }
  }, [attachment, activePreview, displayFileName, onDownload]);

  const handleOpenInNewTab = useCallback(async () => {
    if (!attachment || !activePreview) return;
    if (onOpenInNewTab) {
      await onOpenInNewTab(attachment, activePreview);
      return;
    }
    const openUrlInNewTab = (targetUrl: string) => {
      if (typeof window === 'undefined' || !targetUrl) return;
      const isBlobUrl = targetUrl.startsWith('blob:');
      // Avoid 'noopener,noreferrer' for same-origin blob: URLs because Chromium/WebKit
      // isolate the browsing context group on noopener, causing blank or blocked blob tabs.
      const opened = isBlobUrl
        ? window.open(targetUrl, '_blank')
        : window.open(targetUrl, '_blank', 'noopener,noreferrer');
      if (!opened && typeof document !== 'undefined') {
        const anchor = document.createElement('a');
        anchor.href = targetUrl;
        anchor.target = '_blank';
        if (!isBlobUrl) {
          anchor.rel = 'noopener noreferrer';
        }
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      }
    };

    if (typeof window !== 'undefined' && activePreview.externalViewUrl) {
      openUrlInNewTab(activePreview.externalViewUrl);
      return;
    }

    if (typeof window !== 'undefined' && activePreview.uri) {
      if (
        activePreview.blob &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const tabUrl = URL.createObjectURL(activePreview.blob);
        openUrlInNewTab(tabUrl);
        setTimeout(() => {
          if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(tabUrl);
          }
        }, DEFERRED_TAB_REVOKE_MS);
        return;
      }

      if (activePreview.uri.startsWith('blob:')) {
        deferredRevokeRef.current = true;
      }
      openUrlInNewTab(activePreview.uri);
    }
  }, [attachment, activePreview, onOpenInNewTab]);

  if (!visible || !attachment) {
    return null;
  }

  const canShowActions = Boolean(activePreview && !isLoading && !error);
  const showOpenInNewTab = Boolean(canShowActions && (isWeb || onOpenInNewTab));
  const useCustomNativeImage = Boolean(!isWeb && renderNativeImage);

  const kindBadgeCode =
    previewKind === 'pdf'
      ? 'PDF'
      : previewKind === 'image'
        ? 'IMG'
        : previewKind === 'audio'
          ? 'AUD'
          : 'FILE';

  const renderKindBadgeIcon = () => {
    const iconColor = previewKind === 'pdf' ? c.emergencyText : c.primaryText;
    if (isLiveWebDom) {
      if (previewKind === 'image') {
        return React.createElement(
          'svg',
          {
            width: 18,
            height: 18,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: iconColor,
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
          },
          [
            React.createElement('rect', { key: 'r', x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
            React.createElement('circle', { key: 'c', cx: 9, cy: 9, r: 2 }),
            React.createElement('path', { key: 'p', d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' }),
          ],
        );
      }
      if (previewKind === 'audio') {
        return React.createElement(
          'svg',
          {
            width: 18,
            height: 18,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: iconColor,
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
          },
          [
            React.createElement('path', { key: 'p1', d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }),
            React.createElement('path', { key: 'p2', d: 'M19 10v2a7 7 0 0 1-14 0v-2' }),
            React.createElement('line', { key: 'l1', x1: 12, y1: 19, x2: 12, y2: 22 }),
          ],
        );
      }
      return React.createElement(
        'svg',
        {
          width: 18,
          height: 18,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: iconColor,
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        [
          React.createElement('path', {
            key: 'p1',
            d: 'M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z',
          }),
          React.createElement('polyline', { key: 'p2', points: '14 2 14 8 20 8' }),
        ],
      );
    }
    return (
      <Text
        style={[
          styles.kindBadgeText,
          previewKind === 'pdf' && styles.kindBadgeTextDanger,
        ]}
      >
        {kindBadgeCode}
      </Text>
    );
  };

  const renderCloseGlyph = () => {
    if (isLiveWebDom) {
      return React.createElement(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: c.textSecondary,
          strokeWidth: 2.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        [
          React.createElement('line', { key: 'l1', x1: 18, y1: 6, x2: 6, y2: 18 }),
          React.createElement('line', { key: 'l2', x1: 6, y1: 6, x2: 18, y2: 18 }),
        ],
      );
    }
    return (
      <View style={styles.closeGlyphBox}>
        <View style={[styles.closeGlyphBar, { transform: [{ rotate: '45deg' }] }]} />
        <View style={[styles.closeGlyphBar, { transform: [{ rotate: '-45deg' }] }]} />
      </View>
    );
  };

  const renderDownloadGlyph = () => {
    if (renderDownloadIcon) {
      return renderDownloadIcon();
    }
    if (isLiveWebDom) {
      return React.createElement(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: c.textSecondary,
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        [
          React.createElement('path', {
            key: 'tray',
            d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4',
          }),
          React.createElement('polyline', { key: 'arrow', points: '7 10 12 15 17 10' }),
          React.createElement('line', { key: 'stem', x1: 12, y1: 15, x2: 12, y2: 3 }),
        ],
      );
    }
    return (
      <View style={styles.closeGlyphBox}>
        <View style={styles.downloadStemBar} />
        <View style={styles.downloadTrayBar} />
      </View>
    );
  };

  const renderOpenInNewTabGlyph = () => {
    if (renderOpenInNewTabIcon) {
      return renderOpenInNewTabIcon();
    }
    if (isLiveWebDom) {
      return React.createElement(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: c.textSecondary,
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        [
          React.createElement('path', {
            key: 'box',
            d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
          }),
          React.createElement('polyline', { key: 'corner', points: '15 3 21 3 21 9' }),
          React.createElement('line', { key: 'diag', x1: 10, y1: 14, x2: 21, y2: 3 }),
        ],
      );
    }
    return (
      <View style={styles.closeGlyphBox}>
        <View style={[styles.closeGlyphBar, { transform: [{ rotate: '-45deg' }] }]} />
        <View style={styles.externalCornerDot} />
      </View>
    );
  };

  const bodyContent = (
    <View style={[styles.body, isCompactViewport && styles.bodyCompact]}>
      {isLoading ? (
        <View style={styles.stateContainer} testID={`${testID}-loading`}>
          <View style={styles.feedbackCard}>
            <View style={styles.loadingHalo}>
              <ActivityIndicator size="small" color={c.primary} />
            </View>
            <Text style={styles.feedbackTitle}>Loading preview...</Text>
            <Text style={styles.stateText}>
              {previewKind === 'image'
                ? 'Fetching full-resolution image securely.'
                : 'Decrypting attachment for preview.'}
            </Text>
            {displaySize ? (
              <View style={styles.metaPill}>
                <Text style={styles.metaPillText}>{displaySize}</Text>
              </View>
            ) : null}
          </View>
        </View>
      ) : error ? (
        <View style={styles.stateContainer} testID={`${testID}-error`}>
          <View style={styles.feedbackCard}>
            <View style={styles.errorHalo}>
              <Text style={styles.errorHaloText}>!</Text>
            </View>
            <Text style={styles.errorTitle}>Unable to Preview Attachment</Text>
            <Text style={styles.errorSubtitle}>{error}</Text>
            {!isControlled && Boolean(loadPreview) && (
              <TouchableOpacity
                style={styles.retryButton}
                onPress={handleRetry}
                accessibilityRole="button"
                accessibilityLabel="Retry loading attachment preview"
                testID={`${testID}-retry-btn`}
              >
                <Text style={styles.primaryButtonText}>Try Again</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      ) : activePreview ? (
        previewKind === 'image' ? (
          <View
            style={[styles.imageStage, useCustomNativeImage && styles.imageStageFlush]}
            testID={`${testID}-image-container`}
          >
            <View style={styles.mediaFrame}>
              {!isWeb && renderNativeImage ? (
                renderNativeImage(activePreview.uri, displayFileName)
              ) : isLiveWebDom || !RNImage ? (
                React.createElement('img', {
                  src: activePreview.uri,
                  alt: displayFileName,
                  onDoubleClick: () => setZoomLevel((z) => (z > 1 ? 1 : 2)),
                  style: {
                    maxWidth: '100%',
                    maxHeight: isCompactViewport ? '58vh' : '64vh',
                    objectFit: 'contain',
                    borderRadius: radiusScale.md,
                    display: 'block',
                    boxShadow: (s.lg as { boxShadow?: string } | undefined)?.boxShadow,
                    transform: `scale(${zoomLevel})`,
                    transition: 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)',
                    cursor: zoomLevel > 1 ? 'zoom-out' : 'zoom-in',
                  },
                })
              ) : (
                <RNImage
                  source={{ uri: activePreview.uri }}
                  style={[styles.previewImage, { transform: [{ scale: zoomLevel }] }]}
                  resizeMode="contain"
                  accessibilityLabel={displayFileName}
                />
              )}
            </View>

            {!useCustomNativeImage ? (
              <View style={styles.zoomToolbar} testID={`${testID}-zoom-controls`}>
                <TouchableOpacity
                  style={[styles.zoomBtn, zoomLevel <= 0.5 && styles.zoomBtnDisabled]}
                  disabled={zoomLevel <= 0.5}
                  onPress={() => setZoomLevel((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  accessibilityRole="button"
                  accessibilityLabel="Zoom out image"
                >
                  <Text style={styles.zoomBtnText}>-</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.zoomPercentBtn}
                  onPress={() => setZoomLevel(1)}
                  accessibilityRole="button"
                  accessibilityLabel="Reset image zoom"
                >
                  <Text style={styles.zoomPercentText}>{Math.round(zoomLevel * 100)}%</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.zoomBtn, zoomLevel >= 3 && styles.zoomBtnDisabled]}
                  disabled={zoomLevel >= 3}
                  onPress={() => setZoomLevel((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  accessibilityRole="button"
                  accessibilityLabel="Zoom in image"
                >
                  <Text style={styles.zoomBtnText}>+</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        ) : previewKind === 'pdf' && isWeb ? (
          <View style={styles.pdfFrame} testID={`${testID}-pdf-container`}>
            {React.createElement('iframe', {
              src: activePreview.uri,
              title: displayFileName,
              style: {
                width: '100%',
                height: '100%',
                minHeight: isCompactViewport ? 360 : 480,
                border: 'none',
                borderRadius: radiusScale.md,
                backgroundColor: c.surface,
                display: 'block',
              },
            })}
          </View>
        ) : previewKind === 'audio' && isWeb ? (
          <View style={styles.stateContainer} testID={`${testID}-audio-container`}>
            <View style={styles.feedbackCard}>
              <Text style={styles.fallbackTitle}>{displayFileName}</Text>
              {React.createElement('audio', {
                src: activePreview.uri,
                controls: true,
                style: {
                  width: '100%',
                  maxWidth: 420,
                },
              })}
            </View>
          </View>
        ) : previewKind === 'pdf' && renderNativePdf ? (
          <View style={styles.pdfFrame} testID={`${testID}-native-pdf-container`}>
            {renderNativePdf(activePreview.uri, displayFileName)}
          </View>
        ) : (
          <View style={styles.stateContainer} testID={`${testID}-fallback`}>
            <View style={styles.feedbackCard}>
              <Text style={styles.fallbackTitle}>{displayFileName}</Text>
              <Text style={styles.stateText}>
                {previewKind === 'pdf'
                  ? 'Use Download to open this PDF with your device viewer.'
                  : 'Inline preview is not available for this file type.'}
              </Text>
              <View style={styles.fallbackActions}>
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => {
                    void handleDownload();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Download ${displayFileName}`}
                >
                  <Text style={styles.primaryButtonText}>Download File</Text>
                </TouchableOpacity>
                {showOpenInNewTab &&
                  (isWeb && !onOpenInNewTab && (activePreview.externalViewUrl || activePreview.uri)
                    ? React.createElement(
                        'a',
                        {
                          href: activePreview.externalViewUrl || activePreview.uri,
                          target: '_blank',
                          rel: (activePreview.externalViewUrl || activePreview.uri).startsWith('blob:')
                            ? undefined
                            : 'noopener noreferrer',
                          'aria-label': `Open ${displayFileName} in new tab`,
                          onClick: () => {
                            if (!activePreview.externalViewUrl && activePreview.uri.startsWith('blob:')) {
                              deferredRevokeRef.current = true;
                            }
                          },
                          style: {
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            minHeight: sizes.touchTarget,
                            padding: `0 ${spaceScale.md}px`,
                            borderRadius: radiusScale.full,
                            border: `1px solid ${c.border}`,
                            backgroundColor: c.surfaceSubtle,
                            color: c.text,
                            fontSize: fontSizeScale.sm,
                            fontWeight: 600,
                            textDecoration: 'none',
                            cursor: 'pointer',
                          },
                        },
                        'Open in New Tab',
                      )
                    : (
                      <TouchableOpacity
                        style={styles.actionButton}
                        onPress={() => {
                          void handleOpenInNewTab();
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${displayFileName} in new tab`}
                      >
                        <Text style={styles.actionButtonText}>Open in New Tab</Text>
                      </TouchableOpacity>
                    ))}
              </View>
            </View>
          </View>
        )
      ) : null}
    </View>
  );

  if (renderContainer) {
    return (
      <>
        {renderContainer({
          visible,
          onClose,
          title: displayFileName,
          subtitle: subtitleText,
          canDownload: canShowActions,
          canOpenInNewTab: showOpenInNewTab,
          openInNewTabHref:
            showOpenInNewTab && !onOpenInNewTab
              ? (activePreview?.externalViewUrl || activePreview?.uri || undefined)
              : undefined,
          onDownload: () => {
            void handleDownload();
          },
          onOpenInNewTab: () => {
            void handleOpenInNewTab();
          },
          onPrepareOpenInNewTab: () => {
            if (!activePreview?.externalViewUrl && activePreview?.uri?.startsWith('blob:')) {
              deferredRevokeRef.current = true;
            }
          },
          children: bodyContent,
        })}
      </>
    );
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType={isCompactViewport ? 'slide' : 'fade'}
      presentationStyle="overFullScreen"
      onRequestClose={onClose}
      testID={testID}
    >
      <View
        style={[styles.overlay, isCompactViewport && styles.overlayCompact]}
        testID={`${testID}-overlay`}
      >
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Dismiss attachment preview"
        />

        <View
          style={[styles.card, isCompactViewport && styles.cardCompact]}
          testID={`${testID}-card`}
        >
          {isCompactViewport ? <View style={styles.grabHandle} /> : null}

          {/* Modal Header */}
          <View style={[styles.header, isCompactViewport && styles.headerCompact]}>
            <View style={styles.headerLead}>
              <View
                style={[
                  styles.kindBadgeTile,
                  previewKind === 'pdf' && styles.kindBadgeTileDanger,
                ]}
              >
                {renderKindBadgeIcon()}
              </View>
              <View style={styles.headerInfo}>
                <Text style={styles.headerTitle} numberOfLines={1}>
                  {displayFileName}
                </Text>
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  {subtitleText}
                </Text>
              </View>
            </View>

            <View style={styles.headerActions}>
              {!isCompactViewport && canShowActions ? (
                <>
                  <OverlayTooltip
                    label="Download"
                    placement="bottom"
                    colors={colors}
                    shadows={shadowsProp}
                  >
                    <TouchableOpacity
                      style={styles.iconActionButton}
                      onPress={() => {
                        void handleDownload();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Download ${displayFileName}`}
                      testID={`${testID}-download-btn`}
                    >
                      {renderDownloadGlyph()}
                    </TouchableOpacity>
                  </OverlayTooltip>

                  {showOpenInNewTab ? (
                    <OverlayTooltip
                      label="Open in New Tab"
                      placement="bottom"
                      colors={colors}
                      shadows={shadowsProp}
                    >
                      <TouchableOpacity
                        style={styles.iconActionButton}
                        onPress={() => {
                          void handleOpenInNewTab();
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${displayFileName} in new tab`}
                        testID={`${testID}-open-tab-btn`}
                      >
                        {renderOpenInNewTabGlyph()}
                      </TouchableOpacity>
                    </OverlayTooltip>
                  ) : null}
                </>
              ) : null}

              <TouchableOpacity
                style={styles.closeButton}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close attachment preview"
                testID={`${testID}-close-btn`}
              >
                {renderCloseGlyph()}
              </TouchableOpacity>
            </View>
          </View>

          {/* Modal Body */}
          {bodyContent}

          {/* Compact Mobile Action Footer */}
          {isCompactViewport && canShowActions ? (
            <View style={styles.compactFooter}>
              <TouchableOpacity
                style={[styles.primaryButton, styles.compactFooterBtn]}
                onPress={() => {
                  void handleDownload();
                }}
                accessibilityRole="button"
                accessibilityLabel={`Download ${displayFileName}`}
                testID={`${testID}-download-btn`}
              >
                <Text style={styles.primaryButtonText}>
                  {isWeb ? 'Download' : 'Save / Share'}
                </Text>
              </TouchableOpacity>

              {showOpenInNewTab ? (
                <TouchableOpacity
                  style={[styles.actionButton, styles.compactFooterBtn]}
                  onPress={() => {
                    void handleOpenInNewTab();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${displayFileName} in new tab`}
                  testID={`${testID}-open-tab-btn`}
                >
                  <Text style={styles.actionButtonText}>Open in New Tab</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

function createStyles(
  c: ResolvedCommsColors,
  s: ReturnType<typeof createShadows>,
) {
  return StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: c.overlay,
      justifyContent: 'center',
      alignItems: 'center',
      padding: spaceScale.lg,
      zIndex: 10500,
    },
    overlayCompact: {
      justifyContent: 'flex-end',
      alignItems: 'stretch',
      padding: 0,
    },
    backdrop: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    card: {
      width: '100%',
      maxWidth: 960,
      height: '88%',
      maxHeight: '92%',
      backgroundColor: c.surface,
      borderRadius: radiusScale.xl,
      borderWidth: 1,
      borderColor: c.border,
      overflow: 'hidden',
      flexDirection: 'column',
      ...s.lg,
    },
    cardCompact: {
      maxWidth: '100%',
      height: '90%',
      maxHeight: '92%',
      borderTopLeftRadius: radiusScale.xl,
      borderTopRightRadius: radiusScale.xl,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      borderBottomWidth: 0,
    },
    grabHandle: {
      width: 36,
      height: 4,
      borderRadius: radiusScale.full,
      backgroundColor: c.borderDark,
      alignSelf: 'center',
      marginTop: spaceScale.sm,
      marginBottom: spaceScale.xxs,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spaceScale.sm,
      paddingHorizontal: spaceScale.lg,
      paddingVertical: spaceScale.md,
      backgroundColor: c.surface,
      borderBottomWidth: 1,
      borderBottomColor: c.borderLight,
    },
    headerCompact: {
      paddingHorizontal: spaceScale.md,
      paddingTop: spaceScale.sm,
      paddingBottom: spaceScale.sm,
    },
    headerLead: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.sm,
    },
    kindBadgeTile: {
      width: 38,
      height: 38,
      borderRadius: radiusScale.md,
      backgroundColor: c.primarySubtle,
      borderWidth: 1,
      borderColor: c.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    kindBadgeTileDanger: {
      backgroundColor: c.emergencyBg,
      borderColor: c.emergencyBorder,
    },
    kindBadgeText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.primaryText,
      letterSpacing: 0.3,
    },
    kindBadgeTextDanger: {
      color: c.emergencyText,
    },
    headerInfo: {
      flex: 1,
      minWidth: 0,
    },
    headerTitle: {
      fontSize: fontSizeScale.md,
      fontWeight: '700',
      color: c.text,
    },
    headerSubtitle: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted,
      marginTop: 2,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 0,
      gap: spaceScale.xs,
    },
    actionButton: {
      minHeight: sizes.touchTarget,
      paddingHorizontal: spaceScale.md,
      borderRadius: radiusScale.full,
      backgroundColor: c.surfaceSubtle,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actionButtonText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.text,
    },
    primaryButton: {
      minHeight: sizes.touchTarget,
      paddingHorizontal: spaceScale.lg,
      borderRadius: radiusScale.full,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      ...s.brandSm,
    },
    retryButton: {
      minHeight: sizes.touchTarget,
      minWidth: 136,
      paddingHorizontal: spaceScale.xl,
      borderRadius: radiusScale.full,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: spaceScale.xs,
      ...s.brandSm,
    },
    primaryButtonText: {
      fontSize: fontSizeScale.sm,
      fontWeight: '600',
      color: c.onPrimary,
    },
    closeButton: {
      width: 38,
      height: 38,
      minWidth: 38,
      minHeight: 38,
      borderRadius: radiusScale.full,
      backgroundColor: c.surfaceSubtle,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconActionButton: {
      width: 38,
      height: 38,
      minWidth: 38,
      minHeight: 38,
      borderRadius: radiusScale.full,
      backgroundColor: c.surfaceSubtle,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeGlyphBox: {
      width: 14,
      height: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeGlyphBar: {
      position: 'absolute',
      width: 14,
      height: 2,
      backgroundColor: c.textSecondary,
      borderRadius: radiusScale.xs,
    },
    downloadStemBar: {
      width: 2,
      height: 9,
      backgroundColor: c.textSecondary,
      borderRadius: radiusScale.xs,
    },
    downloadTrayBar: {
      width: 12,
      height: 2,
      backgroundColor: c.textSecondary,
      borderRadius: radiusScale.xs,
      marginTop: 2,
    },
    externalCornerDot: {
      position: 'absolute',
      top: 1,
      right: 1,
      width: 5,
      height: 5,
      borderTopWidth: 2,
      borderRightWidth: 2,
      borderColor: c.textSecondary,
    },
    body: {
      flex: 1,
      width: '100%',
      backgroundColor: c.background,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 380,
    },
    bodyCompact: {
      minHeight: 240,
    },
    imageStage: {
      flex: 1,
      width: '100%',
      minHeight: 280,
      backgroundColor: c.background,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spaceScale.lg,
      paddingTop: spaceScale.lg,
      paddingBottom: 68,
      position: 'relative',
      overflow: 'hidden',
    },
    imageStageFlush: {
      paddingHorizontal: spaceScale.sm,
      paddingTop: spaceScale.sm,
      paddingBottom: spaceScale.sm,
    },
    mediaFrame: {
      flex: 1,
      width: '100%',
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    zoomToolbar: {
      position: 'absolute',
      bottom: spaceScale.md,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: radiusScale.full,
      paddingHorizontal: 6,
      paddingVertical: 4,
      gap: 4,
      ...s.md,
    },
    zoomBtn: {
      width: 28,
      height: 28,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surfaceSubtle,
    },
    zoomBtnDisabled: {
      opacity: 0.4,
    },
    zoomBtnText: {
      fontSize: fontSizeScale.sm,
      fontWeight: '700',
      color: c.text,
    },
    zoomPercentBtn: {
      minWidth: 46,
      height: 28,
      paddingHorizontal: spaceScale.xs,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
    },
    zoomPercentText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.textSecondary,
    },
    previewImage: {
      width: '100%',
      height: '100%',
    },
    pdfFrame: {
      flex: 1,
      width: '100%',
      height: '100%',
      backgroundColor: c.surface,
      overflow: 'hidden',
    },
    stateContainer: {
      flex: 1,
      width: '100%',
      alignItems: 'center',
      justifyContent: 'center',
      padding: spaceScale.lg,
    },
    feedbackCard: {
      width: '100%',
      maxWidth: 360,
      backgroundColor: c.surface,
      borderRadius: radiusScale.lg,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: spaceScale.xl,
      paddingVertical: spaceScale.xl,
      alignItems: 'center',
      gap: spaceScale.sm,
      ...s.sm,
    },
    loadingHalo: {
      width: 52,
      height: 52,
      borderRadius: radiusScale.full,
      backgroundColor: c.primarySubtle,
      borderWidth: 1,
      borderColor: c.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spaceScale.xs,
    },
    errorHalo: {
      width: 52,
      height: 52,
      borderRadius: radiusScale.full,
      backgroundColor: c.emergencyBg,
      borderWidth: 1,
      borderColor: c.emergencyBorder,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spaceScale.xs,
    },
    errorHaloText: {
      fontSize: fontSizeScale.xl,
      fontWeight: '800',
      color: c.emergencyText,
    },
    feedbackTitle: {
      fontSize: fontSizeScale.md,
      fontWeight: '700',
      color: c.text,
      textAlign: 'center',
    },
    metaPill: {
      marginTop: spaceScale.xs,
      paddingHorizontal: spaceScale.sm,
      paddingVertical: 4,
      borderRadius: radiusScale.full,
      backgroundColor: c.surfaceSubtle,
      borderWidth: 1,
      borderColor: c.borderLight,
    },
    metaPillText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textSecondary,
    },
    stateText: {
      fontSize: fontSizeScale.sm,
      color: c.textMuted,
      textAlign: 'center',
      lineHeight: 20,
    },
    fallbackTitle: {
      fontSize: fontSizeScale.md,
      fontWeight: '700',
      color: c.text,
      textAlign: 'center',
    },
    fallbackActions: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: spaceScale.sm,
      marginTop: spaceScale.xs,
    },
    errorTitle: {
      fontSize: fontSizeScale.md,
      fontWeight: '700',
      color: c.text,
      textAlign: 'center',
    },
    errorSubtitle: {
      fontSize: fontSizeScale.sm,
      color: c.textSecondary,
      textAlign: 'center',
      lineHeight: 20,
      maxWidth: 320,
    },
    compactFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.sm,
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.sm,
      paddingBottom: spaceScale.md,
      backgroundColor: c.surface,
      borderTopWidth: 1,
      borderTopColor: c.borderLight,
    },
    compactFooterBtn: {
      flex: 1,
    },
  });
}
