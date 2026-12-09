import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { eq } from 'drizzle-orm';
import ThemedText from '@ui/ThemedText';
import Badge from '@ui/Badge';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import Input from '@ui/Input';
import { AppIcon } from '@ui/Icon';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import { dialog } from '@utils/dialog';
import { db } from '@db/index';
import { inboxLabRequests, type InboxLabRequest } from '@db/schema/inboxLabRequests';
import PickedFileRow from 'components/documents/PickedFileRow';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { useAuth } from 'contexts/AuthContext';
import { useBreakpoint } from 'hooks/useBreakpoint';
import { usePatientId } from 'hooks/usePatientId';
import { useLocalQuery } from 'hooks/useDocuments';
import { ApiError } from 'services/api/apiClient';
import { uploadLabResult } from 'services/api/documentsApi';
import { pullDocumentChanges } from 'services/sync/documentsSyncService';
import {
  MediaPermissionError,
  pickDocumentFile,
  pickPhotoFile,
  type PickedFile,
} from 'services/documents/filePicker';
import {
  UPLOAD_LIMITS_HINT,
  uploadFailureMessage,
  validateUploadFile,
} from 'services/documents/uploadRules';
import { verificationBadge } from 'services/documents/presentation';

type Props = StaticScreenProps<{ id: string }>;

const MAX_NOTES_LENGTH = 500;

export default function UploadLabResultScreen({ route }: Props) {
  const { id } = route.params;
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const navigation = useNavigation<any>();
  const { colors, radii, spacing } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();

  const { data: request, loaded } = useLocalQuery<InboxLabRequest | null>(
    async () => {
      const [row] = await db.select().from(inboxLabRequests).where(eq(inboxLabRequests.id, id)).limit(1);
      return row && row.patientId === patientId ? row : null;
    },
    null,
    [id, patientId],
  );

  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [notes, setNotes] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const choose = async (pick: () => Promise<PickedFile | null>) => {
    try {
      const result = await pick();
      if (!result) return;
      const problem = validateUploadFile({ mimeType: result.file.mimeType, size: result.size });
      setFileError(problem);
      setPicked(problem ? null : result);
    } catch (err) {
      setFileError(err instanceof MediaPermissionError ? err.message : 'Could not open the file picker.');
    }
  };

  const submit = async () => {
    if (!picked || !request) return;
    setSubmitting(true);
    try {
      await uploadLabResult(getToken, patientId, request.requisitionId, picked.file, notes.trim() || undefined);
      setSubmitted(true);
      void pullDocumentChanges(patientId, getToken).catch((err) =>
        console.warn('[UploadLabResult] Refresh after upload failed:', err),
      );
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      const fallback = err instanceof ApiError ? err.firstMessage : 'Could not upload the file. Please try again.';
      dialog.alert('Upload failed', uploadFailureMessage(status, fallback));
    } finally {
      setSubmitting(false);
    }
  };

  if (!loaded) {
    return (
      <DetailScreenScaffold headerTitle="Upload Result" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <SkeletonCard />
      </DetailScreenScaffold>
    );
  }

  if (!request) {
    return (
      <DetailScreenScaffold headerTitle="Upload Result" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <EmptyState
          centered
          icon="lab"
          title="Lab request not found"
          message="It may have been removed. Pull down on your inbox or records to refresh."
        />
      </DetailScreenScaffold>
    );
  }

  if (submitted) {
    const pending = verificationBadge('Unverified');
    return (
      <DetailScreenScaffold
        headerTitle="Upload Result"
        alwaysShowHeaderTitle
        maxWidth={760}
        footer={
          <View style={styles.footerActions}>
            <Button
              label="Done"
              shape="pill"
              fullWidth={isCompact}
              onPress={() => navigation.goBack()}
              style={!isCompact ? styles.footerPrimaryBtn : undefined}
            />
          </View>
        }
      >
        <MotionCardEnter index={0}>
          <View
            style={{
              backgroundColor: colors.successBg,
              borderRadius: radii.xl,
              padding: spacing.lg,
              gap: spacing.md,
            }}
          >
            <View style={styles.sectionHeader}>
              <AppIcon name="checkCircle" size={20} color="successText" />
              <ThemedText variant="h3" color="successText" style={editorialType.sectionTitle}>Result uploaded</ThemedText>
            </View>
            <View style={{ flexDirection: 'row' }}>
              <Badge label={pending.label} tone={pending.tone} size="sm" />
            </View>
            <ThemedText variant="body" color="textSecondary" style={editorialType.body}>
              Your file was sent to the ordering doctor for review. It shows as pending until they verify it.
            </ThemedText>
          </View>
        </MotionCardEnter>
      </DetailScreenScaffold>
    );
  }

  const footerNode = (
    <View style={[styles.footerRow, { gap: spacing.md }]}>
      {!isCompact ? (
        <ThemedText variant="small" color={picked ? 'textSecondary' : 'textMuted'} style={styles.flex} numberOfLines={1}>
          {picked ? `Ready to upload ${picked.file.name}` : 'Select a lab result file or photo to upload'}
        </ThemedText>
      ) : null}
      <Button
        label={submitting ? 'Uploading...' : 'Upload result'}
        shape="pill"
        fullWidth={isCompact}
        loading={submitting}
        disabled={!picked}
        onPress={submit}
        style={!isCompact ? styles.footerPrimaryBtn : undefined}
      />
    </View>
  );

  const attachmentSection = (
    <MotionCardEnter index={0}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.lg,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Result Attachment</ThemedText>
        {picked ? (
          <PickedFileRow picked={picked} disabled={submitting} onRemove={() => setPicked(null)} />
        ) : (
          <View style={{ gap: spacing.sm }}>
            <Button
              label="Choose a file"
              variant="outline"
              shape="pill"
              fullWidth
              onPress={() => choose(pickDocumentFile)}
            />
            <Button
              label="Choose a photo"
              variant="outline"
              shape="pill"
              fullWidth
              onPress={() => choose(pickPhotoFile)}
            />
          </View>
        )}
        {fileError ? (
          <ThemedText variant="small" color="emergency">
            {fileError}
          </ThemedText>
        ) : null}
      </View>
    </MotionCardEnter>
  );

  const notesSection = (
    <MotionCardEnter index={1}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Clinical Notes</ThemedText>
        <Input
          label="Notes for your doctor (optional)"
          value={notes}
          onChangeText={setNotes}
          maxLength={MAX_NOTES_LENGTH}
          multiline
          numberOfLines={5}
          editable={!submitting}
          containerStyle={{ marginBottom: 0 }}
        />
      </View>
    </MotionCardEnter>
  );

  return (
    <DetailScreenScaffold
      headerTitle="Upload Result"
      headerSubtitle={request.title}
      maxWidth={isDesktop ? 1040 : 760}
      footer={footerNode}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <DetailHeroTitle style={editorialType.hero}>{request.title}</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Got your result from an external lab? Upload it here and your ordering doctor will review it.
        </ThemedText>
        <ThemedText variant="caption" color="textMuted">
          {UPLOAD_LIMITS_HINT}
        </ThemedText>
      </View>

      {isDesktop ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={styles.desktopLeftCol}>{attachmentSection}</View>
          <View style={styles.desktopRightCol}>{notesSection}</View>
        </View>
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {attachmentSection}
          {notesSection}
        </View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  desktopColumns: { flexDirection: 'row', alignItems: 'flex-start', width: '100%' },
  desktopLeftCol: { flex: 5, minWidth: 0 },
  desktopRightCol: { flex: 7, minWidth: 0 },
  footerActions: { flexDirection: 'row', justifyContent: 'flex-end', width: '100%' },
  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' },
  footerPrimaryBtn: { minWidth: 180 },
});
