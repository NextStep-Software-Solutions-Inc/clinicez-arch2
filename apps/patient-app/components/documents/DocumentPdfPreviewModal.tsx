import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ThemedText from '@ui/ThemedText';
import Button from '@ui/Button';
import IconButton from '@ui/IconButton';
import { useAppTheme } from '../../contexts/ThemeContext';
import { dialog } from '../../utils/dialog';
import {
  downloadAuthenticatedDocument,
  prepareAuthenticatedDocumentPreview,
  type PreparedDocumentPreview,
} from '../../services/documents/documentPdfService';
import type { AuthTokenProvider } from '../../services/storage/blobStorageShared';
import {
  renderNativePdfPreview,
  supportsNativeInlinePdf,
} from '../files/NativePdfPreview';
import {
  renderNativeImagePreview,
  supportsNativeZoomableImage,
} from '../files/NativeImagePreview';

export function useDocumentPdfActions(
  url: string | null,
  fileName: string,
  getToken?: AuthTokenProvider,
) {
  const [preview, setPreview] = useState<PreparedDocumentPreview | null>(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const activePreviewRef = useRef<PreparedDocumentPreview | null>(null);

  const revokeActivePreview = useCallback(() => {
    if (activePreviewRef.current?.revoke) {
      activePreviewRef.current.revoke();
    }
    activePreviewRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      revokeActivePreview();
    };
  }, [revokeActivePreview]);

  const handleClosePreview = useCallback(() => {
    setPreviewVisible(false);
    revokeActivePreview();
    setPreview(null);
    setPreviewError(null);
  }, [revokeActivePreview]);

  const handleViewPdf = useCallback(async () => {
    if (!url) return;
    setPreviewVisible(true);
    setIsLoadingPreview(true);
    setPreviewError(null);
    revokeActivePreview();
    try {
      const prepared = await prepareAuthenticatedDocumentPreview({ url, fileName, getToken });
      activePreviewRef.current = prepared;
      setPreview(prepared);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to load document preview.');
    } finally {
      setIsLoadingPreview(false);
    }
  }, [fileName, getToken, revokeActivePreview, url]);

  const handleDownloadPdf = useCallback(async () => {
    if (!url) return;
    setIsDownloading(true);
    try {
      await downloadAuthenticatedDocument({ url, fileName, getToken });
    } catch (err) {
      dialog.alert('Download failed', err instanceof Error ? err.message : 'Unable to download document.');
    } finally {
      setIsDownloading(false);
    }
  }, [fileName, getToken, url]);

  return {
    preview,
    previewVisible,
    isLoadingPreview,
    isDownloading,
    previewError,
    handleViewPdf,
    handleDownloadPdf,
    handleClosePreview,
  };
}

interface DocumentPdfPreviewModalProps {
  visible: boolean;
  title: string;
  preview: PreparedDocumentPreview | null;
  isLoading: boolean;
  error: string | null;
  isDownloading: boolean;
  onClose: () => void;
  onDownload: () => void;
  onRetry: () => void;
}

export default function DocumentPdfPreviewModal({
  visible,
  title,
  preview,
  isLoading,
  error,
  isDownloading,
  onClose,
  onDownload,
  onRetry,
}: DocumentPdfPreviewModalProps) {
  const { colors, spacing } = useAppTheme();
  const isImage = Boolean(preview?.mimeType?.startsWith('image/'));

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View
          style={[
            styles.header,
            {
              borderBottomColor: colors.borderLight,
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.sm,
            },
          ]}
        >
          <View style={styles.headerTitle}>
            <ThemedText variant="bodyMedium" numberOfLines={1}>
              {title}
            </ThemedText>
            {preview?.fileName ? (
              <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
                {preview.fileName}
              </ThemedText>
            ) : null}
          </View>
          <View style={[styles.headerActions, { gap: spacing.xs }]}>
            <Button
              label="Download"
              icon="download"
              variant="outline"
              size="sm"
              shape="pill"
              loading={isDownloading}
              onPress={onDownload}
            />
            <IconButton
              icon="close"
              accessibilityLabel="Close preview"
              tone="plain"
              size={20}
              hitSize={36}
              onPress={onClose}
            />
          </View>
        </View>

        <View style={styles.body}>
          {isLoading ? (
            <View style={[styles.centered, { gap: spacing.md }]}>
              <ActivityIndicator size="large" color={colors.primary} />
              <ThemedText variant="body" color="textMuted">
                Preparing document...
              </ThemedText>
            </View>
          ) : error ? (
            <View style={[styles.centered, { padding: spacing.xl, gap: spacing.md }]}>
              <ThemedText variant="h3">Unable to open document</ThemedText>
              <ThemedText variant="body" color="textMuted" style={{ textAlign: 'center', maxWidth: 420 }}>
                {error}
              </ThemedText>
              <Button
                label="Try again"
                variant="outline"
                shape="pill"
                onPress={onRetry}
                style={styles.centeredAction}
              />
            </View>
          ) : preview ? (
            Platform.OS === 'web' ? (
              isImage ? (
                <View style={styles.webMediaWrapper}>
                  {React.createElement('img', {
                    src: preview.uri,
                    alt: preview.fileName,
                    style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' },
                  })}
                </View>
              ) : (
                React.createElement('iframe', {
                  src: preview.uri,
                  title: preview.fileName,
                  style: { width: '100%', height: '100%', border: 'none', flex: 1 },
                })
              )
            ) : isImage && supportsNativeZoomableImage ? (
              renderNativeImagePreview({ uri: preview.uri })
            ) : !isImage && supportsNativeInlinePdf ? (
              renderNativePdfPreview({ uri: preview.uri, backgroundColor: colors.background })
            ) : (
              <View style={[styles.centered, { padding: spacing.xl, gap: spacing.md }]}>
                <ThemedText variant="body" color="textMuted" style={{ textAlign: 'center' }}>
                  Preview ready. Use Download to open or save this document on your device.
                </ThemedText>
                <Button
                  label="Download / Open"
                  icon="download"
                  variant="primary"
                  shape="pill"
                  loading={isDownloading}
                  onPress={onDownload}
                  style={styles.centeredAction}
                />
              </View>
            )
          ) : null}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { flex: 1, minWidth: 0, paddingRight: 12 },
  headerActions: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  body: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centeredAction: { alignSelf: 'center' },
  webMediaWrapper: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
});
