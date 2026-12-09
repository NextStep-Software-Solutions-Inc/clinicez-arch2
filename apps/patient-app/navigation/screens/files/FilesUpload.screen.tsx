import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import { useAuth as useAppAuth } from 'contexts/AuthContext';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import ThemedText from '@ui/ThemedText';
import Button from '@ui/Button';
import IconButton from '@ui/IconButton';
import Input from '@ui/Input';
import { AppIcon } from '@ui/Icon';
import DetailScreenScaffold from '../../../components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from '../../../components/discovery/DetailUiParts';
import ProfileDatePicker from '../../../components/profile/ProfileDatePicker';
import { editorialType } from '../../../constants/editorialTypography';
import { usePatientId } from 'hooks/usePatientId';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { useDocumentTypes } from '../../../hooks/useDocumentTypes';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { dialog } from '@utils/dialog';
import {
  formatBytes,
  validateUploadFile,
  UPLOAD_ALLOWED_MIME_TYPES,
} from '../../../services/documents/uploadRules';
import {
  inferCategoryFromDocumentType,
  inferDocumentTypeFromFileName,
  resolveDocumentTypeId,
} from '../../../services/files/documentTypeMapping';
import { enqueueOfflineRecordUpload } from '../../../services/sync/uploadQueueService';
import { IMAGE_UPLOAD_QUALITY } from '../../../services/files/fileCompression';

export function sanitizeTitleFromFileName(fileName: string): string {
  const baseName = fileName.replace(/\.[^/.]+$/, '');
  const withSpaces = baseName.replace(/[_\-.]+/g, ' ');
  return withSpaces.trim().replace(/\s+/g, ' ').slice(0, 200) || 'Medical Record';
}

export default function FilesUploadScreen() {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const { runWithAutoLockPaused } = useAppAuth();
  const { documentTypes } = useDocumentTypes(patientId);

  const [pickedFile, setPickedFile] = useState<{
    uri: string;
    name: string;
    mimeType: string;
    size: number;
  } | null>(null);

  const [selectedDocumentTypeId, setSelectedDocumentTypeId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [documentDate, setDocumentDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [facilityName, setFacilityName] = useState('');
  const [notes, setNotes] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Hide parent bottom tab bar while filling out Add Health Record so sticky save footer stays unobstructed
  useEffect(() => {
    const parent = navigation.getParent();
    parent?.setOptions?.({ tabBarStyle: { display: 'none' } });
    return () => {
      parent?.setOptions?.({ tabBarStyle: undefined });
    };
  }, [navigation]);

  // Keep selectedDocumentTypeId synchronized with active backend DocumentTypes
  useEffect(() => {
    if (!documentTypes.length) return;
    const stillValid = documentTypes.some((dt) => dt.id === selectedDocumentTypeId);
    if (!stillValid) {
      const preferred =
        documentTypes.find((dt) => dt.code.toLowerCase() === 'lab-result') ?? documentTypes[0];
      setSelectedDocumentTypeId(preferred.id);
    }
  }, [documentTypes, selectedDocumentTypeId]);

  const handlePickDocument = async () => {
    setErrorBanner(null);
    try {
      const result = await runWithAutoLockPaused(() =>
        DocumentPicker.getDocumentAsync({
          type: [...UPLOAD_ALLOWED_MIME_TYPES],
          copyToCacheDirectory: true,
          multiple: false,
        }),
      );
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const mimeType = asset.mimeType ?? 'application/pdf';
      const size = asset.size ?? 0;

      const validationError = validateUploadFile({ mimeType, size });
      if (validationError) {
        setErrorBanner(validationError);
        return;
      }

      setPickedFile({
        uri: asset.uri,
        name: asset.name,
        mimeType,
        size,
      });

      if (!title) {
        setTitle(sanitizeTitleFromFileName(asset.name));
      }
      const inferred = inferDocumentTypeFromFileName(asset.name, documentTypes);
      if (inferred) {
        setSelectedDocumentTypeId(inferred.id);
      }
    } catch (err: any) {
      setErrorBanner(err.message || 'Unable to pick document.');
    }
  };

  const handlePickImage = async (source: 'camera' | 'library') => {
    setErrorBanner(null);
    try {
      const permission = await runWithAutoLockPaused(() =>
        source === 'camera'
          ? ImagePicker.requestCameraPermissionsAsync()
          : ImagePicker.requestMediaLibraryPermissionsAsync(),
      );
      if (permission.status !== 'granted') {
        dialog.alert(
          'Permission needed',
          source === 'camera' ? 'Camera access is needed.' : 'Photo access is needed.',
        );
        return;
      }
      const result = await runWithAutoLockPaused(() =>
        source === 'camera'
          ? ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: IMAGE_UPLOAD_QUALITY })
          : ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: IMAGE_UPLOAD_QUALITY,
              allowsMultipleSelection: false,
            }),
      );
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const fileName = asset.fileName ?? `Photo-${Date.now()}.jpg`;
      const mimeType = asset.mimeType ?? 'image/jpeg';
      const size = asset.fileSize ?? 0;

      const validationError = validateUploadFile({ mimeType, size });
      if (validationError) {
        setErrorBanner(validationError);
        return;
      }

      setPickedFile({
        uri: asset.uri,
        name: fileName,
        mimeType,
        size,
      });

      if (!title) {
        setTitle(sanitizeTitleFromFileName(fileName));
      }
      const inferred = inferDocumentTypeFromFileName(fileName, documentTypes);
      if (inferred) {
        setSelectedDocumentTypeId(inferred.id);
      }
    } catch (err: any) {
      setErrorBanner(err.message || 'Unable to pick photo.');
    }
  };

  const handleSave = async () => {
    if (!pickedFile) {
      setErrorBanner('Please attach a photo or document.');
      return;
    }
    if (!title.trim()) {
      setErrorBanner('Please enter a record title.');
      return;
    }
    setIsSaving(true);
    setErrorBanner(null);
    try {
      const selectedDocType =
        documentTypes.find((dt) => dt.id === selectedDocumentTypeId) ?? documentTypes[0] ?? null;
      const resolvedDocTypeId = selectedDocType
        ? selectedDocType.id
        : resolveDocumentTypeId(selectedDocumentTypeId, undefined, documentTypes);
      const category = inferCategoryFromDocumentType(selectedDocType);

      await enqueueOfflineRecordUpload(
        {
          patientId,
          documentTypeId: resolvedDocTypeId,
          category,
          title: title.trim(),
          fileName: pickedFile.name,
          mimeType: pickedFile.mimeType,
          sizeBytes: pickedFile.size,
          documentDate: documentDate || undefined,
          facilityName: facilityName.trim() || undefined,
          notes: notes.trim() || undefined,
          localUri: pickedFile.uri,
        },
        getToken,
      );
      navigation.goBack();
    } catch (err: any) {
      setErrorBanner(err.message || 'Unable to save health record.');
      setIsSaving(false);
    }
  };

  const canSubmit = Boolean(pickedFile && title.trim() && !isSaving);
  const readinessHint = !pickedFile
    ? 'Attach a document or photo to continue'
    : !title.trim()
      ? 'Enter a record title to save'
      : `Ready to save ${pickedFile.name}`;

  const footerNode = (
    <View style={[styles.footerRow, { gap: spacing.md }]}>
      {!isCompact ? (
        <ThemedText variant="small" color={canSubmit ? 'textSecondary' : 'textMuted'} style={styles.flex} numberOfLines={1}>
          {readinessHint}
        </ThemedText>
      ) : null}
      <Button
        label={isSaving ? 'Saving record...' : 'Save Health Record'}
        variant="primary"
        shape="pill"
        loading={isSaving}
        disabled={!canSubmit}
        fullWidth={isCompact}
        onPress={handleSave}
        style={!isCompact ? styles.footerActionBtn : undefined}
      />
    </View>
  );

  const attachmentSection = (
    <View style={{ gap: spacing.md }}>
      <ThemedText variant="h3" style={editorialType.sectionTitle}>
        Attachment
      </ThemedText>
      {pickedFile ? (
        <View
          style={[
            styles.selectedFileRow,
            {
              gap: spacing.md,
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.lg,
              padding: spacing.md,
            },
          ]}
        >
          <View
            style={[
              styles.fileIconWrap,
              {
                width: sizes.controlLg,
                height: sizes.controlLg,
                borderRadius: radii.full,
                backgroundColor: colors.card,
              },
            ]}
          >
            <AppIcon
              name={pickedFile.mimeType === 'application/pdf' ? 'pdf' : 'image'}
              color={pickedFile.mimeType === 'application/pdf' ? 'emergency' : 'purple'}
              size={sizes.iconLg}
            />
          </View>
          <View style={styles.flex}>
            <ThemedText variant="bodyMedium" numberOfLines={1} style={editorialType.rowTitle}>
              {pickedFile.name}
            </ThemedText>
            <ThemedText variant="caption" color="textMuted">
              {formatBytes(pickedFile.size)} · {pickedFile.mimeType}
            </ThemedText>
          </View>
          <IconButton
            icon="close"
            tone="plain"
            accessibilityLabel="Remove file"
            onPress={() => setPickedFile(null)}
          />
        </View>
      ) : (
        <View style={[styles.pickGrid, { gap: spacing.sm }]}>
          <Pressable
            onPress={() => handlePickImage('camera')}
            accessibilityRole="button"
            accessibilityLabel="Take photo with camera"
            style={({ pressed }) => [
              styles.pickCard,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: radii.lg,
                padding: spacing.md,
                gap: spacing.xs,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <AppIcon name="camera" color="success" size={sizes.iconLg} />
            <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>Camera</ThemedText>
            <ThemedText variant="caption" color="textMuted">Take photo</ThemedText>
          </Pressable>

          <Pressable
            onPress={() => handlePickImage('library')}
            accessibilityRole="button"
            accessibilityLabel="Choose photo from library"
            style={({ pressed }) => [
              styles.pickCard,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: radii.lg,
                padding: spacing.md,
                gap: spacing.xs,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <AppIcon name="image" color="purple" size={sizes.iconLg} />
            <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>Photos</ThemedText>
            <ThemedText variant="caption" color="textMuted">From gallery</ThemedText>
          </Pressable>

          <Pressable
            onPress={handlePickDocument}
            accessibilityRole="button"
            accessibilityLabel="Browse document"
            style={({ pressed }) => [
              styles.pickCard,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: radii.lg,
                padding: spacing.md,
                gap: spacing.xs,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <AppIcon name="upload" color="primary" size={sizes.iconLg} />
            <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>Browse</ThemedText>
            <ThemedText variant="caption" color="textMuted">PDF / Docs</ThemedText>
          </Pressable>
        </View>
      )}
    </View>
  );

  const detailsSection = (
    <View style={{ gap: spacing.lg }}>
      <ThemedText variant="h3" style={editorialType.sectionTitle}>
        Record Details
      </ThemedText>

      <View style={{ gap: spacing.xs }}>
        <ThemedText variant="smallMedium" color="textSecondary">
          Category *
        </ThemedText>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.categoryList, { gap: spacing.sm }]}
        >
          {documentTypes.map((docType) => {
            const isSelected = selectedDocumentTypeId === docType.id;
            return (
              <Pressable
                key={docType.id}
                onPress={() => setSelectedDocumentTypeId(docType.id)}
                accessibilityRole="button"
                accessibilityLabel={docType.label}
                accessibilityState={{ selected: isSelected }}
                style={[
                  styles.categoryChip,
                  {
                    borderRadius: radii.full,
                    borderWidth: sizes.borderWidth,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs + spacing.xxs,
                    borderColor: isSelected ? colors.primary : colors.border,
                    backgroundColor: isSelected ? colors.primaryLight : colors.card,
                  },
                ]}
              >
                <ThemedText variant="smallMedium" color={isSelected ? 'primary' : 'text'}>
                  {docType.label}
                </ThemedText>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <Input
        label="Record title"
        required
        value={title}
        onChangeText={setTitle}
        placeholder="e.g. Complete Blood Count (CBC)"
        maxLength={200}
        containerStyle={{ marginBottom: 0 }}
      />

      <ProfileDatePicker
        label="Record Date"
        value={documentDate}
        onChange={setDocumentDate}
        mode="date"
      />

      <Input
        label="Clinic / facility name (optional)"
        value={facilityName}
        onChangeText={setFacilityName}
        placeholder="e.g. St. Luke's Medical Center"
        maxLength={200}
        containerStyle={{ marginBottom: 0 }}
      />

      <Input
        label="Clinical notes (optional)"
        value={notes}
        onChangeText={setNotes}
        placeholder="Add clinical observations, instructions, or doctor remarks..."
        multiline
        numberOfLines={3}
        maxLength={1000}
        containerStyle={{ minHeight: 80, marginBottom: 0 }}
      />
    </View>
  );

  return (
    <DetailScreenScaffold
      headerTitle="Add Health Record"
      headerSubtitle="Upload document or photo"
      showOfflineBanner={false}
      maxWidth={isDesktop ? 1040 : 760}
      footer={footerNode}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <DetailHeroTitle style={editorialType.hero}>Add Health Record</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Attach a lab result, prescription, certificate, or scan from your device.
        </ThemedText>
      </View>

      {errorBanner ? (
        <View
          style={{
            backgroundColor: colors.emergencyBg,
            borderRadius: radii.lg,
            padding: spacing.md,
          }}
        >
          <View style={[styles.errorRow, { gap: spacing.sm }]}>
            <AppIcon name="alert" color="emergencyText" size={sizes.iconMd} />
            <ThemedText variant="bodyMedium" color="emergencyText" style={styles.flex}>
              {errorBanner}
            </ThemedText>
          </View>
        </View>
      ) : null}

      {isDesktop ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={styles.desktopLeftCol}>{attachmentSection}</View>
          <View style={styles.desktopRightCol}>{detailsSection}</View>
        </View>
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {attachmentSection}
          <View style={[styles.sectionDivider, { backgroundColor: colors.borderLight }]} />
          {detailsSection}
        </View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  desktopLeftCol: {
    flex: 5,
    minWidth: 0,
  },
  desktopRightCol: {
    flex: 7,
    minWidth: 0,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  footerActionBtn: {
    minWidth: 180,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  pickCard: {
    flexGrow: 1,
    flexBasis: 96,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedFileRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  fileIconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryList: {
    paddingVertical: 2,
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
