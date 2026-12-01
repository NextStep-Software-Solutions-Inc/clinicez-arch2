import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Input, ThemedText, ValidatedDateInput } from '../../ui';
import { theme } from '../../../constants/theme';
import {
  PENDING_VERIFICATION_BUTTON_LABEL,
  REGULATED_LTO_REVERIFICATION_NOTICE,
  RESUBMIT_LTO_BUTTON_LABEL,
  type PickedEvidenceFile,
} from '../../../utils/directoryVerification';
import { PendingVerificationNote, ReverificationNoticeBanner } from '../common';
import { EvidenceProofPreview } from '../EvidenceProofPreview';

export interface DohLtoVerificationSectionProps {
  ltoInput: string;
  onChangeLtoInput: (value: string) => void;
  ltoNumberError?: string;
  ltoExpiryInput: string;
  onChangeLtoExpiryInput: (value: string) => void;
  isLtoExpired: boolean;
  savedDohLto: string;
  hasLtoProof: boolean;
  hasDohLtoOrProof: boolean;
  hasStagedLtoProof: boolean;
  effectiveLtoProofKey: string | null;
  effectiveLocalLtoFile: PickedEvidenceFile | null;
  fetchLtoProofBlob?: () => Promise<[Blob | null, { message?: string } | null]>;
  isPendingReview: boolean;
  hasVerifiedLtoCredentialEdits: boolean;
  hasPendingLtoSyncError: boolean;
  isRetryingPendingSync: boolean;
  savingLto: boolean;
  uploadingLto: boolean;
  canSaveLto: boolean;
  canSaveAction: boolean;
  onSaveDohLto: () => void;
  onPickAndUploadLtoProof: () => void;
  onDiscardStagedLtoProof: () => void;
  onRetryPendingVerificationSync?: () => Promise<boolean | void> | boolean | void;
}

// Matches the label block height above Input / ValidatedDateInput boxes (captionBold lineHeight + label marginBottom + container gap)
export const LTO_FIELD_LABEL_OFFSET =
  theme.typography.captionBold.lineHeight + 2 + theme.spacing.xs;

export default function DohLtoVerificationSection({
  ltoInput,
  onChangeLtoInput,
  ltoNumberError,
  ltoExpiryInput,
  onChangeLtoExpiryInput,
  isLtoExpired,
  savedDohLto,
  hasLtoProof,
  hasDohLtoOrProof,
  hasStagedLtoProof,
  effectiveLtoProofKey,
  effectiveLocalLtoFile,
  fetchLtoProofBlob,
  isPendingReview,
  hasVerifiedLtoCredentialEdits,
  hasPendingLtoSyncError,
  isRetryingPendingSync,
  savingLto,
  uploadingLto,
  canSaveLto,
  canSaveAction,
  onSaveDohLto,
  onPickAndUploadLtoProof,
  onDiscardStagedLtoProof,
  onRetryPendingVerificationSync,
}: DohLtoVerificationSectionProps) {
  return (
    <View style={styles.ltoBox}>
      <View style={styles.ltoHeaderRow}>
        <ThemedText variant="smallBold" color={theme.colors.text}>
          DOH License to Operate (LTO)
        </ThemedText>
        <Badge
          label={
            hasLtoProof
              ? 'LTO Proof Uploaded'
              : savedDohLto
              ? 'LTO Number Recorded'
              : 'LTO Required'
          }
          variant={hasDohLtoOrProof ? 'success' : 'neutral'}
          size="sm"
          icon={hasDohLtoOrProof ? 'checkCircle' : 'file'}
        />
      </View>

      <View style={styles.ltoInputRow} testID="readiness-lto-input-row">
        <Input
          containerStyle={styles.ltoInputFlex}
          label="DOH LTO Number"
          value={ltoInput}
          onChangeText={onChangeLtoInput}
          error={ltoNumberError}
          placeholder="e.g. DOH-LTO-04A-2026-0089"
          helperText="Enter your DOH LTO number and/or upload a PDF, JPEG, or PNG proof (max 5 MB)."
          testID="readiness-input-doh-lto"
        />
        <ValidatedDateInput
          containerStyle={styles.ltoInputFlex}
          label="DOH LTO Expiry Date"
          value={ltoExpiryInput}
          onChangeText={onChangeLtoExpiryInput}
          boundaryMode="any"
          placeholder="YYYY-MM-DD"
          helperText="Optional. Format: YYYY-MM-DD."
          testID="readiness-input-doh-lto-expiry"
        />
        {canSaveAction ? (
          <View style={styles.ltoSaveBtnWrap} testID="readiness-lto-save-btn-wrap">
            <Button
              title={
                hasVerifiedLtoCredentialEdits
                  ? RESUBMIT_LTO_BUTTON_LABEL
                  : isPendingReview
                  ? PENDING_VERIFICATION_BUTTON_LABEL
                  : 'Save LTO'
              }
              variant={hasVerifiedLtoCredentialEdits ? 'primary' : 'secondary'}
              size="md"
              onPress={onSaveDohLto}
              loading={savingLto}
              disabled={!canSaveLto}
              testID="btn-save-doh-lto"
            />
          </View>
        ) : null}
      </View>

      {isLtoExpired ? (
        <View style={styles.expiredWarningBanner} testID="readiness-lto-expired-warning">
          <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          <ThemedText variant="caption" color={theme.colors.warningText} style={styles.bannerTextFlex}>
            DOH LTO expiry date has passed. Renew your License to Operate and upload the updated proof document.
          </ThemedText>
        </View>
      ) : null}

      {hasVerifiedLtoCredentialEdits ? (
        <ReverificationNoticeBanner
          message={REGULATED_LTO_REVERIFICATION_NOTICE}
          testID="readiness-lto-reverification-notice"
        />
      ) : isPendingReview ? (
        <PendingVerificationNote testID="readiness-pending-helper-note" />
      ) : null}

      <View style={styles.ltoProofRow}>
        <Button
          title={hasLtoProof || hasStagedLtoProof ? 'Replace LTO Proof' : 'Upload LTO Proof'}
          variant="secondary"
          size="sm"
          icon="upload"
          loading={uploadingLto}
          disabled={uploadingLto || savingLto}
          onPress={onPickAndUploadLtoProof}
          testID="btn-upload-lto-proof"
        />
        {hasStagedLtoProof ? (
          <>
            <ThemedText variant="caption" color={theme.colors.warningText}>
              New LTO proof staged. Click {RESUBMIT_LTO_BUTTON_LABEL} to submit.
            </ThemedText>
            <Button
              title="Discard Staged Proof"
              variant="ghost"
              size="sm"
              onPress={onDiscardStagedLtoProof}
              disabled={savingLto || uploadingLto}
              testID="btn-discard-staged-lto-proof"
            />
          </>
        ) : hasLtoProof ? (
          <ThemedText variant="caption" color={theme.colors.successText}>
            LTO evidence document is stored on file.
          </ThemedText>
        ) : (
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            No LTO proof document uploaded yet.
          </ThemedText>
        )}
      </View>

      {isPendingReview && hasPendingLtoSyncError && onRetryPendingVerificationSync ? (
        <View style={styles.pendingSyncBanner} testID="readiness-pending-sync-error-banner">
          <View style={styles.pendingSyncTextWrap}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.warning} />
            <ThemedText variant="caption" color={theme.colors.warningText} style={styles.bannerTextFlex}>
              Updated DOH LTO proof was saved locally, but syncing Verification & Directory Status failed.
            </ThemedText>
          </View>
          <Button
            title="Retry Sync"
            variant="secondary"
            size="sm"
            loading={isRetryingPendingSync}
            disabled={isRetryingPendingSync || savingLto || uploadingLto}
            onPress={onRetryPendingVerificationSync}
            testID="btn-retry-pending-lto-sync"
          />
        </View>
      ) : null}

      {hasLtoProof || hasStagedLtoProof || effectiveLocalLtoFile ? (
        <EvidenceProofPreview
          label="DOH License to Operate (LTO) Proof"
          objectKey={effectiveLtoProofKey}
          localFile={effectiveLocalLtoFile}
          fetchBlob={fetchLtoProofBlob}
          testID="lto-proof-preview"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ltoBox: {
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  ltoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  ltoInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  ltoInputFlex: {
    flex: 1,
    minWidth: 220,
  },
  ltoSaveBtnWrap: {
    paddingTop: LTO_FIELD_LABEL_OFFSET,
  },
  expiredWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  ltoProofRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  pendingSyncBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  pendingSyncTextWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    minWidth: 200,
  },
  bannerTextFlex: {
    flex: 1,
  },
});
