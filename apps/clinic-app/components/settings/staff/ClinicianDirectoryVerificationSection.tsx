import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Input, Switch, ThemedText, ValidatedDateInput } from '../../ui';
import { theme } from '../../../constants/theme';
import {
  clinicService,
  type StaffMember,
  type StaffRole,
} from '../../../services/clinicService';
import {
  isClinicianRole,
  REGULATED_PRC_REVERIFICATION_NOTICE,
  resolvePractitionerVerificationBadge,
  type PickedEvidenceFile,
} from '../../../utils/directoryVerification';
import { EvidenceProofPreview } from '../EvidenceProofPreview';
import { DuplicatePrcWarningBanner } from './DoctorCredentialsStampSection';

export interface ClinicianDirectoryVerificationSectionProps {
  mode: 'add' | 'edit';
  activeRole: StaffRole;
  editingStaff: StaffMember | null;
  isEditingPendingInvite: boolean;
  isDirectoryOptIn: boolean;
  hasVerifiedPrcCredentialEdits: boolean;
  prc: string;
  onChangePrc: (value: string) => void;
  onBlurPrc: () => void;
  prcFieldError: string | null;
  duplicatePrcWarning: string | null;
  prcExpiryDate: string;
  onChangePrcExpiryDate: (value: string) => void;
  prcEvidenceObjectKey: string | null;
  pickedPrcFile: PickedEvidenceFile | null;
  uploadingPrcProof: boolean;
  verificationContact: string;
  onChangeVerificationContact: (value: string) => void;
  publicBio: string;
  onChangePublicBio: (value: string) => void;
  onToggleDirectoryOptIn: (nextVal: boolean) => void;
  onPickOrUploadPrcProof: (targetStaffId?: string) => void;
}

export default function ClinicianDirectoryVerificationSection({
  mode,
  activeRole,
  editingStaff,
  isEditingPendingInvite,
  isDirectoryOptIn,
  hasVerifiedPrcCredentialEdits,
  prc,
  onChangePrc,
  onBlurPrc,
  prcFieldError,
  duplicatePrcWarning,
  prcExpiryDate,
  onChangePrcExpiryDate,
  prcEvidenceObjectKey,
  pickedPrcFile,
  uploadingPrcProof,
  verificationContact,
  onChangeVerificationContact,
  publicBio,
  onChangePublicBio,
  onToggleDirectoryOptIn,
  onPickOrUploadPrcProof,
}: ClinicianDirectoryVerificationSectionProps) {
  if (!isClinicianRole(activeRole)) return null;

  if (mode === 'edit' && isEditingPendingInvite) {
    return (
      <View style={styles.directorySection} testID="clinician-directory-section">
        <View style={styles.directoryTitleRow}>
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Patient Directory Verification
          </ThemedText>
          <Badge label="Pending Invite" variant="purple" size="sm" icon="mail" />
        </View>
        <ThemedText variant="caption" color={theme.colors.textMuted}>
          Directory verification becomes available once this staff member accepts their invitation and activates their account.
        </ThemedText>
      </View>
    );
  }

  const existingBadge =
    mode === 'edit' && editingStaff
      ? resolvePractitionerVerificationBadge(editingStaff.publicVerificationStatus)
      : null;
  const isActionRequired =
    mode === 'edit' &&
    editingStaff &&
    (editingStaff.publicVerificationStatus === 'Rejected' ||
      editingStaff.publicVerificationStatus === 'Expired' ||
      editingStaff.publicVerificationStatus === 'Suspended');
  const showVerifiedReverificationNotice =
    mode === 'edit' && isDirectoryOptIn && hasVerifiedPrcCredentialEdits;
  const isAwaitingConfirmation =
    mode === 'edit' &&
    Boolean(editingStaff) &&
    isDirectoryOptIn &&
    editingStaff?.publicVerificationStatus === 'AwaitingConfirmation';
  const targetStaffId = mode === 'edit' ? editingStaff?.id : undefined;

  return (
    <View style={styles.directorySection} testID="clinician-directory-section">
      <View style={styles.directoryHeaderRow}>
        <View style={styles.flex1}>
          <View style={styles.directoryTitleRow}>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              List in Patient Directory
            </ThemedText>
            {existingBadge ? (
              <Badge
                label={existingBadge.label}
                variant={existingBadge.variant}
                size="sm"
                icon={existingBadge.icon}
              />
            ) : null}
          </View>
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Allow patients to discover this {activeRole.toLowerCase()} in the clinic directory after PRC verification.
          </ThemedText>
        </View>
        <Switch
          value={isDirectoryOptIn}
          onValueChange={onToggleDirectoryOptIn}
          accessibilityLabel="List in Patient Directory"
          testID={`switch-directory-opt-in-${mode}`}
        />
      </View>

      {isActionRequired && editingStaff?.publicVerificationReason ? (
        <View style={styles.directoryAlertBox}>
          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
          <ThemedText variant="caption" color={theme.colors.emergencyText} style={styles.flex1}>
            {editingStaff.publicVerificationReason}
          </ThemedText>
        </View>
      ) : null}

      {isAwaitingConfirmation ? (
        <View style={styles.selfRoleNoticeBox} testID="staff-awaiting-confirmation-notice">
          <Icon name="mail" size={theme.sizes.iconSm} color={theme.colors.primary} />
          <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex1}>
            {editingStaff?.verificationContact
              ? `PRC license already verified. A confirmation link and 6-digit code were sent to ${editingStaff.verificationContact}. Updating Verification Contact and saving sends a fresh confirmation email.`
              : 'PRC license already verified and awaiting practitioner confirmation via email. Set a valid email under Verification Contact and save to send a confirmation link.'}
          </ThemedText>
        </View>
      ) : null}

      {showVerifiedReverificationNotice ? (
        <View style={styles.directoryNoteBox} testID="staff-prc-reverification-notice">
          <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flex1}>
            {REGULATED_PRC_REVERIFICATION_NOTICE}
          </ThemedText>
        </View>
      ) : null}

      {activeRole === 'Nurse' ? (
        <>
          <Input
            label="PRC license number"
            required={isDirectoryOptIn}
            value={prc}
            onChangeText={onChangePrc}
            onBlur={onBlurPrc}
            error={prcFieldError || undefined}
            placeholder="e.g. 0412345"
            helperText="Required when listing a Nurse in the patient directory."
          />
          {DuplicatePrcWarningBanner({ message: duplicatePrcWarning })}
        </>
      ) : null}

      {isDirectoryOptIn ? (
        <View style={styles.directoryFieldsStack}>
          <View style={styles.formRow}>
            <ValidatedDateInput
              containerStyle={styles.flexWide}
              label="PRC Expiry Date"
              required
              value={prcExpiryDate}
              onChangeText={onChangePrcExpiryDate}
              boundaryMode="futureOrToday"
              placeholder="YYYY-MM-DD"
              testID={`input-prc-expiry-${mode}`}
            />
            <Input
              containerStyle={styles.flexWide}
              label="Verification Contact"
              required
              value={verificationContact}
              onChangeText={onChangeVerificationContact}
              placeholder="Email or mobile for OTP confirmation"
              helperText="Used to send affiliation confirmation OTP or link."
            />
          </View>

          <View style={styles.prcProofRow}>
            <View style={styles.flex1}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                PRC Proof Document *
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {pickedPrcFile
                  ? `Selected: ${pickedPrcFile.name}`
                  : prcEvidenceObjectKey
                  ? 'PRC proof document uploaded on file.'
                  : 'PDF, JPEG, or PNG up to 5 MB.'}
              </ThemedText>
            </View>
            <Badge
              label={prcEvidenceObjectKey || pickedPrcFile ? 'Proof Ready' : 'Required'}
              variant={prcEvidenceObjectKey || pickedPrcFile ? 'success' : 'neutral'}
              size="sm"
              icon={prcEvidenceObjectKey || pickedPrcFile ? 'checkCircle' : 'file'}
            />
            <Button
              title={prcEvidenceObjectKey || pickedPrcFile ? 'Replace PRC Proof' : 'Upload PRC Proof'}
              variant="secondary"
              size="sm"
              icon="upload"
              loading={uploadingPrcProof}
              disabled={uploadingPrcProof}
              onPress={() => onPickOrUploadPrcProof(targetStaffId)}
              testID={`btn-upload-prc-proof-${mode}`}
            />
          </View>

          {prcEvidenceObjectKey || pickedPrcFile ? (
            <EvidenceProofPreview
              label="PRC License Proof"
              objectKey={prcEvidenceObjectKey}
              localFile={pickedPrcFile}
              fetchBlob={
                targetStaffId && prcEvidenceObjectKey
                  ? () => clinicService.fetchStaffPrcProofBlob(targetStaffId)
                  : undefined
              }
              testID={`prc-proof-preview-${mode}`}
            />
          ) : null}

          <Input
            label="Public Bio"
            value={publicBio}
            onChangeText={onChangePublicBio}
            multiline
            placeholder="Concise clinical background and areas of focus for patients"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  directorySection: {
    marginTop: theme.spacing.md,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  directoryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  directoryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  directoryFieldsStack: {
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  directoryAlertBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.sm,
  },
  directoryNoteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderRadius: theme.radii.sm,
  },
  selfRoleNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primary,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    marginTop: theme.spacing.xs,
  },
  prcProofRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  formRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  flex1: {
    flex: 1,
  },
  flexWide: {
    flex: 2,
    minWidth: 180,
  },
});
