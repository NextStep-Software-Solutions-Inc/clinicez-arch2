import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ThemedText from '@ui/ThemedText';
import Button from '@ui/Button';
import IconButton from '@ui/IconButton';
import Input from '@ui/Input';
import { AppIcon } from '@ui/Icon';
import { editorialType } from '../../../constants/editorialTypography';
import Screen from '../../../components/layout/Screen';
import ProfileDatePicker from '../../../components/profile/ProfileDatePicker';
import { usePatientId } from 'hooks/usePatientId';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { useDocumentTypes } from '../../../hooks/useDocumentTypes';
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
import { compressWebBlobForUpload } from '../../../services/files/fileCompression';
import type { FilesScreenProps } from './navigationTypes';
import { useAppTheme } from '../../../contexts/ThemeContext';

export function sanitizeTitleFromFileName(fileName: string): string {
  const baseName = fileName.replace(/\.[^/.]+$/, '');
  const withSpaces = baseName.replace(/[_\-.]+/g, ' ');
  return withSpaces.trim().replace(/\s+/g, ' ').slice(0, 200) || 'Medical Record';
}

export default function FilesUploadScreenWeb({ route }: FilesScreenProps<'FilesUploadScreen'>) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const { documentTypes } = useDocumentTypes(patientId);

  const [pickedFile, setPickedFile] = useState<{
    file: File | Blob;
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
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleSelectedFile = (file: File) => {
    setErrorBanner(null);
    const mimeType = file.type || 'application/octet-stream';
    const validationError = validateUploadFile({ mimeType, size: file.size });

    if (validationError) {
      setErrorBanner(validationError);
      return;
    }

    setPickedFile({
      file,
      name: file.name,
      mimeType,
      size: file.size,
    });

    if (!title) {
      setTitle(sanitizeTitleFromFileName(file.name));
    }
    const inferred = inferDocumentTypeFromFileName(file.name, documentTypes);
    if (inferred) {
      setSelectedDocumentTypeId(inferred.id);
    }
  };

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      handleSelectedFile(event.target.files[0]);
      event.target.value = '';
    }
  };

  const triggerBrowse = () => {
    fileInputRef.current?.click();
  };

  const triggerCamera = () => {
    cameraInputRef.current?.click();
  };

  const handleSave = async () => {
    if (!pickedFile) {
      setErrorBanner('Please select a file to upload.');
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

      const preparedUpload = await compressWebBlobForUpload({
        blob: pickedFile.file,
        fileName: pickedFile.name,
        mimeType: pickedFile.mimeType,
      });

      await enqueueOfflineRecordUpload(
        {
          patientId,
          documentTypeId: resolvedDocTypeId,
          category,
          title: title.trim(),
          fileName: preparedUpload.fileName,
          mimeType: preparedUpload.mimeType,
          sizeBytes: preparedUpload.sizeBytes,
          documentDate: documentDate || undefined,
          facilityName: facilityName.trim() || undefined,
          notes: notes.trim() || undefined,
          fileBlob: preparedUpload.blob,
        },
        getToken,
      );

      navigation.goBack();
    } catch (error: any) {
      const msg = error instanceof Error ? error.message : String(error);
      setErrorBanner(msg || 'Unable to save record.');
      setIsSaving(false);
    }
  };

  const canSubmit = Boolean(pickedFile && title.trim() && !isSaving);
  const readinessHint = !pickedFile
    ? 'Select or drop a file to continue'
    : !title.trim()
      ? 'Enter a record title to save'
      : `Ready to upload ${pickedFile.name}`;

  const footerNode = (
    <View
      style={[
        styles.footerBar,
        {
          backgroundColor: colors.background,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingHorizontal: isDesktop ? spacing.xl : spacing.lg,
          paddingTop: spacing.md,
          paddingBottom: Math.max(insets.bottom, spacing.md),
        },
      ]}
    >
      <View
        style={[
          styles.footerInner,
          { maxWidth: isDesktop ? sizes.contentMaxWidth : sizes.formMaxWidth, gap: spacing.md },
        ]}
      >
        {!isCompact ? (
          <ThemedText variant="small" color={canSubmit ? 'textSecondary' : 'textMuted'} style={styles.flex} numberOfLines={1}>
            {readinessHint}
          </ThemedText>
        ) : null}
        <Button
          label={isSaving ? 'Saving record...' : 'Save Record'}
          variant="primary"
          shape="pill"
          loading={isSaving}
          disabled={!canSubmit}
          fullWidth={isCompact}
          onPress={handleSave}
          style={!isCompact ? styles.footerActionBtn : undefined}
        />
      </View>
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
            styles.selectedRow,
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
              styles.selectedIcon,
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
        <View
          {...({
            onDragOver: (e: any) => {
              e.preventDefault();
              setIsDragging(true);
            },
            onDragLeave: () => {
              setIsDragging(false);
            },
            onDrop: (e: any) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer?.files?.length) {
                handleSelectedFile(e.dataTransfer.files[0]);
              }
            },
          } as any)}
          style={[
            styles.dropZone,
            {
              backgroundColor: isDragging ? colors.primaryLight : colors.surfaceSubtle,
              borderColor: isDragging ? colors.primary : colors.border,
              borderWidth: 1.5,
              borderStyle: 'dashed',
              borderRadius: radii.xl,
              padding: spacing.xl,
              gap: spacing.md,
            },
          ]}
        >
          <View
            style={[
              styles.dropIconWrap,
              {
                width: sizes.avatarLg,
                height: sizes.avatarLg,
                borderRadius: radii.full,
                backgroundColor: colors.card,
              },
            ]}
          >
            <AppIcon name="upload" size={sizes.iconXl} color={isDragging ? 'primary' : 'textMuted'} />
          </View>

          <View style={{ alignItems: 'center', gap: spacing.xs }}>
            <ThemedText variant="h3" style={[editorialType.sectionTitle, { textAlign: 'center' }]}>
              Drag &amp; drop file here
            </ThemedText>
            <ThemedText variant="small" color="textMuted" style={[editorialType.subtitle, { textAlign: 'center' }]}>
              Supports PDF, JPEG, PNG, WEBP, HEIC up to 25 MB
            </ThemedText>
          </View>

          <View style={[styles.dropButtonsRow, { gap: spacing.md }]}>
            <Button
              label="Browse files"
              variant="primary"
              shape="pill"
              onPress={triggerBrowse}
            />
            <Button
              label="Take photo"
              variant="outline"
              shape="pill"
              onPress={triggerCamera}
            />
          </View>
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
          horizontal={isCompact}
          showsHorizontalScrollIndicator={false}
          style={styles.typeScroll}
          contentContainerStyle={[styles.typeList, { gap: spacing.sm }, !isCompact && styles.typeListWrap]}
        >
          {documentTypes.map((docType) => {
            const selected = docType.id === selectedDocumentTypeId;
            return (
              <Pressable
                key={docType.id}
                onPress={() => setSelectedDocumentTypeId(docType.id)}
                accessibilityRole="button"
                accessibilityLabel={docType.label}
                accessibilityState={{ selected }}
                style={(state) => {
                  const s = state as { hovered?: boolean };
                  return [
                    styles.typeChip,
                    {
                      borderRadius: radii.full,
                      borderWidth: sizes.borderWidth,
                      paddingHorizontal: spacing.md,
                      paddingVertical: spacing.xs + spacing.xxs,
                      borderColor: selected
                        ? colors.primary
                        : s.hovered
                          ? colors.borderDark
                          : colors.border,
                      backgroundColor: selected
                        ? colors.primaryLight
                        : s.hovered
                          ? colors.surfaceSubtle
                          : colors.card,
                    },
                    Platform.OS === 'web'
                      ? ({ cursor: 'pointer' } as unknown as ViewStyle)
                      : null,
                  ];
                }}
              >
                <ThemedText variant="smallMedium" numberOfLines={1} color={selected ? 'primary' : 'text'}>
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
        placeholder="Add clinical observations, physician remarks, or dosage instructions..."
        multiline
        numberOfLines={3}
        maxLength={1000}
        containerStyle={{ minHeight: 80, marginBottom: 0 }}
      />
    </View>
  );

  return (
    <Screen width={isDesktop ? 'content' : 'form'} scroll={true} footer={footerNode}>
      {/* Hidden file inputs */}
      {React.createElement('input', {
        type: 'file',
        accept: UPLOAD_ALLOWED_MIME_TYPES.join(','),
        style: { display: 'none' },
        ref: fileInputRef,
        onChange: handleFileInputChange,
      })}
      {React.createElement('input', {
        type: 'file',
        accept: 'image/*',
        capture: 'environment',
        style: { display: 'none' },
        ref: cameraInputRef,
        onChange: handleFileInputChange,
      })}

      <View style={{ gap: spacing['2xl'] }}>
        {/* Error banner (borderless tonal strip) */}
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
      </View>
    </Screen>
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
  footerBar: {
    width: '100%',
    alignItems: 'center',
  },
  footerInner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerActionBtn: {
    minWidth: 180,
  },
  dropZone: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropIconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  typeScroll: {
    flexGrow: 0,
  },
  typeList: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
  },
  typeListWrap: {
    flexWrap: 'wrap',
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  selectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  selectedIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
