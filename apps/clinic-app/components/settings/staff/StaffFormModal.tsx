import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Input, Modal, SegmentedControl, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type {
  ClinicRoom,
  PlatformVerificationStatus,
  SignatureMode,
  StaffMember,
  StaffRole,
} from '../../../services/clinicService';
import type { RoleOption } from '../../../services/roleUtils';
import {
  isClinicianRole,
  PENDING_VERIFICATION_BUTTON_LABEL,
  RESUBMIT_VERIFICATION_BUTTON_LABEL,
  type PickedEvidenceFile,
} from '../../../utils/directoryVerification';
import { normalizeStaffTitle, validateStaffEmailNotInClinic } from '../../../utils/staffManagement';
import { PendingVerificationNote } from '../common';
import {
  validateAddStaffDuplicateEmail,
  type InviteDeliveryMode,
} from './staffManagementHelpers';
import StaffRoleAccessSelector from './StaffRoleAccessSelector';
import DoctorCredentialsStampSection from './DoctorCredentialsStampSection';
import StaffRoomAssignmentSelector from './StaffRoomAssignmentSelector';
import ClinicianDirectoryVerificationSection from './ClinicianDirectoryVerificationSection';

export interface StaffFormModalProps {
  mode: 'add' | 'edit';
  visible: boolean;
  onClose: () => void;
  staff: StaffMember[];
  editingStaff: StaffMember | null;
  activeStaffCount: number;
  maxStaffSeats: number | null;
  platformVerificationStatus?: PlatformVerificationStatus;
  submitting: boolean;
  formError: string | null;
  // Role & access
  role: StaffRole;
  selectedRoleOption: RoleOption;
  systemRoleOptions: RoleOption[];
  customRoleOptions: RoleOption[];
  isEditingSelf: boolean;
  isEditingPendingInvite: boolean;
  isSoleActiveAdmin: boolean;
  onSelectArchetype: (role: StaffRole) => void;
  onSelectRole: (option: RoleOption) => void;
  // Identity & contact
  title: string;
  onChangeTitle: (value: string) => void;
  onBlurTitle: () => void;
  firstName: string;
  onChangeFirstName: (value: string) => void;
  onBlurFirstName: () => void;
  firstNameError: string | null;
  middleName: string;
  onChangeMiddleName: (value: string) => void;
  lastName: string;
  onChangeLastName: (value: string) => void;
  onBlurLastName: () => void;
  lastNameError: string | null;
  email: string;
  onChangeEmail: (value: string) => void;
  onBlurEmail: () => void;
  emailFieldError: string | null;
  phone: string;
  onChangePhone: (value: string) => void;
  // Account status (edit) & invite delivery (add)
  isActiveStaff: boolean;
  onToggleActiveStaff: () => void;
  inviteDeliveryMode: InviteDeliveryMode;
  onChangeInviteDeliveryMode: (mode: InviteDeliveryMode) => void;
  temporaryPassword: string;
  onChangeTemporaryPassword: (value: string) => void;
  onBlurTemporaryPassword: () => void;
  tempPasswordError: string | null;
  onGenerateTemporaryPassword: () => void;
  // Credentials & stamp
  prc: string;
  onChangePrc: (value: string) => void;
  onBlurPrc: () => void;
  prcFieldError: string | null;
  duplicatePrcWarning: string | null;
  pan: string;
  onChangePan: (value: string) => void;
  ptr: string;
  onChangePtr: (value: string) => void;
  s2: string;
  onChangeS2: (value: string) => void;
  specialty: string;
  onChangeSpecialty: (value: string) => void;
  previewDoctorName: string;
  signatureSpecimen: string | null;
  defaultSignatureMode: SignatureMode;
  onChangeSignatureMode: (mode: SignatureMode) => void;
  onOpenSignatureModal: () => void;
  // Room assignments
  rooms: ClinicRoom[];
  activeRoomsForRole: ClinicRoom[];
  assignedRoomIds: string[];
  onChangeAssignedRoomIds: React.Dispatch<React.SetStateAction<string[]>>;
  // Patient directory verification
  isDirectoryOptIn: boolean;
  hasVerifiedPrcCredentialEdits: boolean;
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
  onSubmit: () => void;
}

export default function StaffFormModal({
  mode,
  visible,
  onClose,
  staff,
  editingStaff,
  activeStaffCount,
  maxStaffSeats,
  platformVerificationStatus,
  submitting,
  formError,
  role,
  selectedRoleOption,
  systemRoleOptions,
  customRoleOptions,
  isEditingSelf,
  isEditingPendingInvite,
  isSoleActiveAdmin,
  onSelectArchetype,
  onSelectRole,
  title,
  onChangeTitle,
  onBlurTitle,
  firstName,
  onChangeFirstName,
  onBlurFirstName,
  firstNameError,
  middleName,
  onChangeMiddleName,
  lastName,
  onChangeLastName,
  onBlurLastName,
  lastNameError,
  email,
  onChangeEmail,
  onBlurEmail,
  emailFieldError,
  phone,
  onChangePhone,
  isActiveStaff,
  onToggleActiveStaff,
  inviteDeliveryMode,
  onChangeInviteDeliveryMode,
  temporaryPassword,
  onChangeTemporaryPassword,
  onBlurTemporaryPassword,
  tempPasswordError,
  onGenerateTemporaryPassword,
  prc,
  onChangePrc,
  onBlurPrc,
  prcFieldError,
  duplicatePrcWarning,
  pan,
  onChangePan,
  ptr,
  onChangePtr,
  s2,
  onChangeS2,
  specialty,
  onChangeSpecialty,
  previewDoctorName,
  signatureSpecimen,
  defaultSignatureMode,
  onChangeSignatureMode,
  onOpenSignatureModal,
  rooms,
  activeRoomsForRole,
  assignedRoomIds,
  onChangeAssignedRoomIds,
  isDirectoryOptIn,
  hasVerifiedPrcCredentialEdits,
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
  onSubmit,
}: StaffFormModalProps) {
  if (!visible) return null;

  const isEdit = mode === 'edit';
  const activeRole: StaffRole = isEdit && isEditingSelf && editingStaff ? editingStaff.role : role;
  const clinicianAllowed = isClinicianRole(activeRole);

  // Compute primary CTA & pending helper note for edit vs add mode
  const editOptIn = Boolean(isEdit && editingStaff && clinicianAllowed && !isEditingPendingInvite && isDirectoryOptIn);
  const editNeedsResubmit = editOptIn && hasVerifiedPrcCredentialEdits;
  const editNeedsSubmit =
    editOptIn &&
    Boolean(editingStaff) &&
    (!editingStaff?.publicVerificationStatus ||
      editingStaff.publicVerificationStatus === 'Unverified' ||
      editingStaff.publicVerificationStatus === 'Rejected' ||
      editingStaff.publicVerificationStatus === 'Expired' ||
      editingStaff.publicVerificationStatus === 'Suspended');
  const editIsPendingSync =
    editOptIn &&
    !editNeedsSubmit &&
    !editNeedsResubmit &&
    Boolean(editingStaff) &&
    (editingStaff?.publicVerificationStatus === 'PendingVerification' ||
      editingStaff?.publicVerificationStatus === 'AwaitingConfirmation' ||
      platformVerificationStatus === 'PendingReview');

  const submitButtonTitle = isEdit
    ? editNeedsResubmit
      ? RESUBMIT_VERIFICATION_BUTTON_LABEL
      : editNeedsSubmit
      ? 'Save & Submit for Verification'
      : editIsPendingSync
      ? PENDING_VERIFICATION_BUTTON_LABEL
      : 'Save Changes'
    : isClinicianRole(role) && isDirectoryOptIn
    ? 'Save & Submit for Verification'
    : inviteDeliveryMode === 'email'
    ? 'Send Invitation Email'
    : inviteDeliveryMode === 'link'
    ? 'Generate Invite Link'
    : inviteDeliveryMode === 'password'
    ? 'Create Account'
    : 'Add Staff Member';

  const hasAddBlockingDuplicateEmail =
    !isEdit && Boolean(validateAddStaffDuplicateEmail(email, staff, inviteDeliveryMode));

  const modalTitle = isEdit ? 'Edit staff member' : 'Add staff member';
  const modalSubtitle =
    isEdit && editingStaff
      ? `Update details and credentials for ${editingStaff.firstName} ${editingStaff.lastName}`
      : maxStaffSeats != null
      ? `Seats in use: ${activeStaffCount} of ${maxStaffSeats}`
      : `Active staff: ${activeStaffCount}`;

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      maxWidth={540}
      footer={
        isEdit ? (
          <View style={styles.editFooterWrap}>
            {editIsPendingSync ? (
              <PendingVerificationNote testID="staff-edit-pending-helper-note" />
            ) : null}
            <View style={styles.modalFooter}>
              <Button title="Cancel" variant="ghost" onPress={onClose} disabled={submitting} />
              <Button title={submitButtonTitle} onPress={onSubmit} loading={submitting} disabled={submitting} />
            </View>
          </View>
        ) : (
          <View style={styles.modalFooter}>
            <Button title="Cancel" variant="ghost" onPress={onClose} disabled={submitting} />
            <Button
              title={submitButtonTitle}
              onPress={onSubmit}
              loading={submitting}
              disabled={submitting || hasAddBlockingDuplicateEmail}
            />
          </View>
        )
      }
    >
      {formError ? (
        <View style={styles.errorBox}>
          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
          <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
            {formError}
          </ThemedText>
        </View>
      ) : null}

      {/* Section 1: Account & Role */}
      <View style={styles.formSection}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeading}>
          Account & Role
        </ThemedText>

        {StaffRoleAccessSelector({
          mode,
          role,
          selectedRoleOption,
          systemRoleOptions,
          customRoleOptions,
          isEditingSelf,
          isSoleActiveAdmin,
          onSelectArchetype,
          onSelectRole,
        })}

        <View style={styles.formRow}>
          <Input
            containerStyle={styles.flexNarrow}
            label="Title"
            value={title}
            onChangeText={onChangeTitle}
            onBlur={() => {
              onChangeTitle(normalizeStaffTitle(title));
              onBlurTitle();
            }}
            placeholder="e.g. Dr., RN"
          />
          <Input
            containerStyle={styles.flexWide}
            label="First name"
            required
            value={firstName}
            onChangeText={onChangeFirstName}
            onBlur={onBlurFirstName}
            error={firstNameError || undefined}
            placeholder="First name"
          />
          <Input
            containerStyle={styles.flexWide}
            label="Middle name"
            value={middleName}
            onChangeText={onChangeMiddleName}
            placeholder="Middle name"
          />
          <Input
            containerStyle={styles.flexWide}
            label="Last name"
            required
            value={lastName}
            onChangeText={onChangeLastName}
            onBlur={onBlurLastName}
            error={lastNameError || undefined}
            placeholder="Last name"
          />
        </View>

        {isEdit && editingStaff ? (
          <>
            <View style={styles.formRow}>
              <Input
                containerStyle={styles.flexWide}
                label="Email address"
                value={email}
                onChangeText={onChangeEmail}
                onBlur={() => {
                  const _dupCheck = validateStaffEmailNotInClinic(email, staff, editingStaff.id);
                  void _dupCheck;
                  onBlurEmail();
                }}
                error={emailFieldError || undefined}
                placeholder="Email address"
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <Input
                containerStyle={styles.flexWide}
                label="Phone number"
                value={phone}
                onChangeText={onChangePhone}
                placeholder="Phone number"
                keyboardType="phone-pad"
              />
            </View>

            {isEditingPendingInvite ? (
              <View style={styles.activeStatusRow} testID="edit-pending-invite-status">
                <View style={styles.flex1}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Staff Account Status
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Invitation pending: this staff member has not set up their login yet. Use Revoke Invitation from the row menu to cancel.
                  </ThemedText>
                </View>
                <Badge label="Invited" variant="purple" size="sm" icon="mail" />
              </View>
            ) : (
              <View style={styles.activeStatusRow}>
                <View style={styles.flex1}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Staff Account Status
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {isEditingSelf
                      ? 'Active: you cannot deactivate your own workstation account.'
                      : isSoleActiveAdmin
                      ? 'Active: primary administrator. Cannot deactivate the only active Clinic Administrator.'
                      : isActiveStaff
                      ? 'Active: staff member can be assigned consultations and access workstation.'
                      : 'Deactivated: staff member cannot log in or be assigned.'}
                  </ThemedText>
                </View>
                <Button
                  title={isActiveStaff ? 'Active' : 'Deactivated'}
                  variant={isActiveStaff ? 'success' : 'danger'}
                  size="sm"
                  disabled={isEditingSelf || isSoleActiveAdmin}
                  onPress={onToggleActiveStaff}
                />
              </View>
            )}
          </>
        ) : (
          <Input
            label="Contact phone number"
            value={phone}
            onChangeText={onChangePhone}
            placeholder="Phone number"
            keyboardType="phone-pad"
          />
        )}
      </View>

      {/* Section 2: Clinical Credentials & Stamp */}
      <View style={styles.formSectionDivider}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeading}>
          Clinical Credentials & Stamp
        </ThemedText>

        {role === 'Doctor'
          ? DoctorCredentialsStampSection({
              prc,
              onChangePrc,
              onBlurPrc,
              prcFieldError,
              duplicatePrcWarning,
              pan,
              onChangePan,
              ptr,
              onChangePtr,
              s2,
              onChangeS2,
              specialty,
              previewDoctorName,
              signatureSpecimen,
              defaultSignatureMode,
              onChangeSignatureMode,
              onOpenSignatureModal,
            })
          : null}

        <Input
          label="Specialty or clinical designation"
          value={specialty}
          onChangeText={onChangeSpecialty}
          placeholder="Specialty or clinical role"
        />
      </View>

      {/* Section 3: Room Assignments */}
      {(role === 'Doctor' || role === 'Nurse') && activeRoomsForRole.length > 0 ? (
        <View style={styles.formSectionDivider}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeading}>
            Room Assignments
          </ThemedText>
          {StaffRoomAssignmentSelector({
            role,
            rooms,
            activeRoomsForRole,
            assignedRoomIds,
            onChangeAssignedRoomIds,
          })}
        </View>
      ) : null}

      {/* Section 4: Patient Directory Listing */}
      {ClinicianDirectoryVerificationSection({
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
      })}

      {/* Add Mode Sign-In & Invitation Delivery */}
      {!isEdit ? (
        <View style={styles.credentialSection}>
          <ThemedText variant="smallBold" color={theme.colors.text}>
            Sign-In & Invitation Method
          </ThemedText>

          <View style={styles.segmentedWrap}>
            <SegmentedControl<InviteDeliveryMode>
              value={inviteDeliveryMode}
              onChange={onChangeInviteDeliveryMode}
              options={[
                { value: 'email', label: 'Email Invite' },
                { value: 'link', label: 'Copy Link' },
                { value: 'password', label: 'Direct Password' },
                { value: 'none', label: 'No Login' },
              ]}
            />
          </View>

          {inviteDeliveryMode === 'email' ? (
            <Input
              label="Sign-in email address"
              required
              value={email}
              onChangeText={onChangeEmail}
              onBlur={onBlurEmail}
              error={emailFieldError || undefined}
              placeholder="Email address"
              keyboardType="email-address"
              autoCapitalize="none"
              helperText="An invitation email with a secure setup link will be sent to this address (valid for 7 days)."
            />
          ) : inviteDeliveryMode === 'link' ? (
            <Input
              label="Sign-in email address (Optional)"
              value={email}
              onChangeText={onChangeEmail}
              onBlur={onBlurEmail}
              error={emailFieldError || undefined}
              placeholder="Email address"
              keyboardType="email-address"
              autoCapitalize="none"
              helperText="A shareable invitation link will be created. You can copy and share it via chat or SMS."
            />
          ) : inviteDeliveryMode === 'password' ? (
            <>
              <Input
                label="Sign-in email address"
                required
                value={email}
                onChangeText={onChangeEmail}
                onBlur={onBlurEmail}
                error={emailFieldError || undefined}
                placeholder="Email address"
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <View style={styles.passwordRow}>
                <Input
                  containerStyle={styles.flex1}
                  label="Temporary password"
                  required
                  value={temporaryPassword}
                  onChangeText={onChangeTemporaryPassword}
                  onBlur={onBlurTemporaryPassword}
                  error={tempPasswordError || undefined}
                  placeholder="Temporary password"
                  autoCapitalize="none"
                  helperText="Employee will be prompted to change this password on first login."
                />
                <Button
                  title="Generate"
                  variant="secondary"
                  size="sm"
                  onPress={onGenerateTemporaryPassword}
                  style={styles.generateBtn}
                />
              </View>
            </>
          ) : (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              This staff member will appear on the clinic roster without a sign-in account.
            </ThemedText>
          )}
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  formSection: {
    gap: theme.spacing.sm,
  },
  formSectionDivider: {
    marginTop: theme.spacing.md,
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
  },
  sectionHeading: {
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  editFooterWrap: {
    gap: theme.spacing.xs,
    alignItems: 'flex-end',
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
  flexNarrow: {
    flex: 1,
    minWidth: 100,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.md,
    marginBottom: theme.spacing.md,
  },
  activeStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    marginVertical: theme.spacing.xs,
    gap: theme.spacing.sm,
  },
  credentialSection: {
    marginTop: theme.spacing.md,
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  segmentedWrap: {
    marginVertical: theme.spacing.xs,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
  },
  generateBtn: {
    marginBottom: 20,
  },
});
