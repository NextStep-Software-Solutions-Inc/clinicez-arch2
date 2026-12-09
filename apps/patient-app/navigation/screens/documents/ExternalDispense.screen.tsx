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
import { inboxPrescriptions, type InboxPrescription } from '@db/schema/inboxPrescriptions';
import PickedFileRow from 'components/documents/PickedFileRow';
import { usePatientId } from 'hooks/usePatientId';
import { useLocalQuery } from 'hooks/useDocuments';
import { ApiError } from 'services/api/apiClient';
import { submitExternalDispense } from 'services/api/documentsApi';
import { pullDocumentChanges } from 'services/sync/documentsSyncService';
import { MediaPermissionError, pickPhotoFile, type PickedFile } from 'services/documents/filePicker';
import {
  UPLOAD_LIMITS_HINT,
  uploadFailureMessage,
  validateUploadFile,
} from 'services/documents/uploadRules';
import { canDispenseElsewhere, prescriptionStageChip } from 'services/documents/presentation';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { useAuth } from 'contexts/AuthContext';
import { useBreakpoint } from 'hooks/useBreakpoint';

type Props = StaticScreenProps<{ id: string }>;

const MAX_FIELD_LENGTH = 200;
const MAX_NOTES_LENGTH = 500;

export default function ExternalDispenseScreen({ route }: Props) {
  const { id } = route.params;
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const navigation = useNavigation<any>();
  const { colors, radii, spacing } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();

  const { data: prescription, loaded } = useLocalQuery<InboxPrescription | null>(
    async () => {
      const [row] = await db.select().from(inboxPrescriptions).where(eq(inboxPrescriptions.id, id)).limit(1);
      return row && row.patientId === patientId ? row : null;
    },
    null,
    [id, patientId],
  );

  const [pharmacyName, setPharmacyName] = useState('');
  const [branchLocation, setBranchLocation] = useState('');
  const [pharmacistName, setPharmacistName] = useState('');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [receipt, setReceipt] = useState<PickedFile | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [pharmacyError, setPharmacyError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const choosePhoto = async () => {
    try {
      const result = await pickPhotoFile();
      if (!result) return;
      const problem = validateUploadFile({ mimeType: result.file.mimeType, size: result.size });
      setReceiptError(problem);
      setReceipt(problem ? null : result);
    } catch (err) {
      setReceiptError(err instanceof MediaPermissionError ? err.message : 'Could not open the photo library.');
    }
  };

  const submit = async () => {
    if (!prescription) return;
    const name = pharmacyName.trim();
    if (!name) {
      setPharmacyError('Enter the name of the pharmacy.');
      return;
    }
    setPharmacyError(null);
    setSubmitting(true);
    try {
      await submitExternalDispense(getToken, patientId, prescription.id, {
        pharmacyName: name,
        branchLocation: branchLocation.trim() || undefined,
        pharmacistName: pharmacistName.trim() || undefined,
        receiptNumber: receiptNumber.trim() || undefined,
        notes: notes.trim() || undefined,
        receipt: receipt?.file,
      });
      setSubmitted(true);
      void pullDocumentChanges(patientId, getToken).catch((err) =>
        console.warn('[ExternalDispense] Refresh after submit failed:', err),
      );
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      const fallback = err instanceof ApiError ? err.firstMessage : 'Could not save this. Please try again.';
      dialog.alert('Could not record dispensing', uploadFailureMessage(status, fallback));
    } finally {
      setSubmitting(false);
    }
  };

  if (!loaded) {
    return (
      <DetailScreenScaffold headerTitle="Dispensed Elsewhere" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <SkeletonCard />
      </DetailScreenScaffold>
    );
  }

  if (!prescription) {
    return (
      <DetailScreenScaffold headerTitle="Dispensed Elsewhere" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <EmptyState
          centered
          icon="pill"
          title="Prescription not found"
          message="It may have been removed. Pull down on your inbox or records to refresh."
        />
      </DetailScreenScaffold>
    );
  }

  if (submitted) {
    const stage = prescriptionStageChip('ExternalDispensed');
    return (
      <DetailScreenScaffold
        headerTitle="Dispensed Elsewhere"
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
              <ThemedText variant="h3" color="successText" style={editorialType.sectionTitle}>Recorded</ThemedText>
            </View>
            <View style={{ flexDirection: 'row' }}>
              <Badge label={stage.label} tone={stage.tone} size="sm" />
            </View>
            <ThemedText variant="body" color="textSecondary" style={editorialType.body}>
              Your doctor can now see that this prescription was filled at {pharmacyName.trim()}.
            </ThemedText>
          </View>
        </MotionCardEnter>
      </DetailScreenScaffold>
    );
  }

  if (!canDispenseElsewhere(prescription.stage)) {
    return (
      <DetailScreenScaffold headerTitle="Dispensed Elsewhere" alwaysShowHeaderTitle maxWidth={760}>
        <EmptyState
          centered
          icon="pill"
          title="Already dispensed"
          message="This prescription has already been dispensed, so it cannot be recorded again."
        />
      </DetailScreenScaffold>
    );
  }

  const canSave = Boolean(pharmacyName.trim() && !submitting);

  const footerNode = (
    <View style={[styles.footerRow, { gap: spacing.md }]}>
      {!isCompact ? (
        <ThemedText variant="small" color={canSave ? 'textSecondary' : 'textMuted'} style={styles.flex} numberOfLines={1}>
          {canSave ? `Ready to record fill at ${pharmacyName.trim()}` : 'Enter the pharmacy name to save'}
        </ThemedText>
      ) : null}
      <Button
        label={submitting ? 'Saving...' : 'Save'}
        shape="pill"
        fullWidth={isCompact}
        loading={submitting}
        disabled={!canSave}
        onPress={submit}
        style={!isCompact ? styles.footerPrimaryBtn : undefined}
      />
    </View>
  );

  const pharmacySection = (
    <MotionCardEnter index={0}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Pharmacy Information</ThemedText>
        <Input
          label="Pharmacy name"
          required
          value={pharmacyName}
          onChangeText={setPharmacyName}
          error={pharmacyError}
          maxLength={MAX_FIELD_LENGTH}
          editable={!submitting}
        />
        <Input
          label="Branch (optional)"
          value={branchLocation}
          onChangeText={setBranchLocation}
          maxLength={MAX_FIELD_LENGTH}
          editable={!submitting}
        />
        <Input
          label="Pharmacist (optional)"
          value={pharmacistName}
          onChangeText={setPharmacistName}
          maxLength={MAX_FIELD_LENGTH}
          editable={!submitting}
        />
        <Input
          label="Receipt number (optional)"
          value={receiptNumber}
          onChangeText={setReceiptNumber}
          maxLength={MAX_FIELD_LENGTH}
          editable={!submitting}
        />
        <Input
          label="Notes (optional)"
          value={notes}
          onChangeText={setNotes}
          maxLength={MAX_NOTES_LENGTH}
          multiline
          editable={!submitting}
          containerStyle={{ marginBottom: 0 }}
        />
      </View>
    </MotionCardEnter>
  );

  const receiptSection = (
    <MotionCardEnter index={1}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Receipt Photo (Optional)</ThemedText>
        {receipt ? (
          <PickedFileRow picked={receipt} disabled={submitting} onRemove={() => setReceipt(null)} />
        ) : (
          <View style={{ gap: spacing.xs }}>
            <Button
              label="Attach receipt photo"
              variant="outline"
              shape="pill"
              fullWidth
              onPress={choosePhoto}
            />
            <ThemedText variant="caption" color="textMuted">
              {UPLOAD_LIMITS_HINT}
            </ThemedText>
          </View>
        )}
        {receiptError ? (
          <ThemedText variant="small" color="emergency">
            {receiptError}
          </ThemedText>
        ) : null}
      </View>
    </MotionCardEnter>
  );

  return (
    <DetailScreenScaffold
      headerTitle={`Prescription ${prescription.prescriptionNumber}`}
      headerSubtitle="Record external pharmacy fill"
      maxWidth={isDesktop ? 1040 : 760}
      footer={footerNode}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <DetailHeroTitle style={editorialType.hero}>{`Prescription ${prescription.prescriptionNumber}`}</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Filled this prescription at an outside pharmacy? Tell us where so your medication records stay accurate.
        </ThemedText>
      </View>

      {isDesktop ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={styles.desktopLeftCol}>{pharmacySection}</View>
          <View style={styles.desktopRightCol}>{receiptSection}</View>
        </View>
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {pharmacySection}
          {receiptSection}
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
  desktopLeftCol: { flex: 7, minWidth: 0 },
  desktopRightCol: { flex: 5, minWidth: 260 },
  footerActions: { flexDirection: 'row', justifyContent: 'flex-end', width: '100%' },
  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' },
  footerPrimaryBtn: { minWidth: 160 },
});
