import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Input, Modal, SegmentedControl, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { StaffMember } from '../../../services/clinicService';
import type { ResetDeliveryMode } from './staffManagementHelpers';

export interface InviteModalState {
  visible: boolean;
  name: string;
  email?: string;
  role: string;
  inviteUrl: string;
  sentEmail: boolean;
  isPasswordReset?: boolean;
}

export interface CredentialsModalState {
  visible: boolean;
  name: string;
  email: string;
  role: string;
  temporaryPassword: string;
}

export interface StaffPasswordAndInviteModalsProps {
  facilityName?: string;
  // Reset Password Modal
  resetModalStaff: StaffMember | null;
  resetDeliveryMode: ResetDeliveryMode;
  onChangeResetDeliveryMode: (mode: ResetDeliveryMode) => void;
  customResetPassword: string;
  onChangeCustomResetPassword: (value: string) => void;
  confirmResetPassword: string;
  onChangeConfirmResetPassword: (value: string) => void;
  resetPasswordError: string | null;
  resetConfirmError: string | null;
  isResetSubmitDisabled: boolean;
  resettingPassword: boolean;
  resetError: string | null;
  onGenerateResetPassword: () => void;
  onSubmitResetPassword: () => void;
  onCloseResetModal: () => void;
  // Invite / Password Reset Link Modal
  inviteModal: InviteModalState | null;
  onCloseInviteModal: () => void;
  // Provisioned Credentials Modal
  credentialsModal: CredentialsModalState | null;
  onCloseCredentialsModal: () => void;
  // Doctor Stamp Preview Modal
  stampModalStaff: StaffMember | null;
  onCloseStampModal: () => void;
  // Clipboard helper
  onCopyText: (text: string, successMessage?: string) => void;
}

export default function StaffPasswordAndInviteModals({
  facilityName,
  resetModalStaff,
  resetDeliveryMode,
  onChangeResetDeliveryMode,
  customResetPassword,
  onChangeCustomResetPassword,
  confirmResetPassword,
  onChangeConfirmResetPassword,
  resetPasswordError,
  resetConfirmError,
  isResetSubmitDisabled,
  resettingPassword,
  resetError,
  onGenerateResetPassword,
  onSubmitResetPassword,
  onCloseResetModal,
  inviteModal,
  onCloseInviteModal,
  credentialsModal,
  onCloseCredentialsModal,
  stampModalStaff,
  onCloseStampModal,
  onCopyText,
}: StaffPasswordAndInviteModalsProps) {
  return (
    <>
      {resetModalStaff ? (
        <Modal
          visible
          onClose={onCloseResetModal}
          title="Reset staff password"
          subtitle={`Choose how to reset workstation credentials for ${resetModalStaff.firstName} ${resetModalStaff.lastName}`}
          maxWidth={480}
          footer={
            <View style={styles.modalFooter}>
              <Button
                title="Cancel"
                variant="ghost"
                onPress={onCloseResetModal}
                disabled={resettingPassword}
              />
              <Button
                title={
                  resetDeliveryMode === 'email'
                    ? 'Send Reset Email'
                    : resetDeliveryMode === 'link'
                    ? 'Generate Reset Link'
                    : 'Set Temporary Password'
                }
                onPress={onSubmitResetPassword}
                loading={resettingPassword}
                disabled={resettingPassword || isResetSubmitDisabled}
                testID="btn-submit-reset-password"
              />
            </View>
          }
        >
          {resetError ? (
            <View style={styles.errorBox}>
              <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
              <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
                {resetError}
              </ThemedText>
            </View>
          ) : null}

          <ThemedText variant="small" color={theme.colors.textSecondary}>
            Login Email:{' '}
            <ThemedText variant="smallBold">{resetModalStaff.email || 'None (email required)'}</ThemedText>
          </ThemedText>

          <View style={styles.segmentedWrap}>
            <SegmentedControl<ResetDeliveryMode>
              value={resetDeliveryMode}
              onChange={onChangeResetDeliveryMode}
              options={[
                { value: 'email', label: 'Email Reset Link' },
                { value: 'link', label: 'Copy Reset Link' },
                { value: 'password', label: 'Direct Password' },
              ]}
            />
          </View>

          {resetDeliveryMode === 'email' ? (
            <View style={styles.inviteNoticeBox}>
              <Icon name="mail" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.flex1}>
                A password reset email with a secure 7-day setup link will be sent to{' '}
                {resetModalStaff.email || 'the staff member'}. Active workstation sessions will be signed out.
              </ThemedText>
            </View>
          ) : resetDeliveryMode === 'link' ? (
            <View style={styles.inviteNoticeBox}>
              <Icon name="copy" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.flex1}>
                A secure 7-day password setup link will be generated for you to copy and share directly via chat or messaging. Active workstation sessions will be signed out.
              </ThemedText>
            </View>
          ) : (
            <View style={styles.resetPasswordStack}>
              <View style={styles.passwordRow}>
                <Input
                  containerStyle={styles.flex1}
                  label="New temporary password"
                  required
                  value={customResetPassword}
                  onChangeText={onChangeCustomResetPassword}
                  error={resetPasswordError || undefined}
                  autoCapitalize="none"
                  helperText="At least 8 characters with uppercase, lowercase, and a number."
                  testID="input-reset-new-password"
                />
                <Button
                  title="Generate"
                  variant="secondary"
                  size="sm"
                  onPress={onGenerateResetPassword}
                  style={styles.generateBtn}
                  testID="btn-generate-reset-password"
                />
              </View>

              <Input
                label="Confirm temporary password"
                required
                value={confirmResetPassword}
                onChangeText={onChangeConfirmResetPassword}
                error={resetConfirmError || undefined}
                placeholder="Re-enter temporary password"
                autoCapitalize="none"
                helperText="Staff member will be prompted to change this password on next login."
                testID="input-reset-confirm-password"
              />
            </View>
          )}
        </Modal>
      ) : null}

      {inviteModal?.visible ? (
        <Modal
          visible
          onClose={onCloseInviteModal}
          title={inviteModal.isPasswordReset ? 'Password Reset Link Ready' : 'Staff Invitation Ready'}
          subtitle={
            inviteModal.sentEmail
              ? inviteModal.isPasswordReset
                ? 'A password reset email has been sent and the direct link is ready.'
                : 'An invitation email has been sent and the direct link is ready.'
              : inviteModal.isPasswordReset
              ? 'Share this password reset link with the staff member to set a new password.'
              : 'Share the invitation link with the staff member to complete account setup.'
          }
          maxWidth={480}
          footer={
            <View style={styles.modalFooter}>
              <Button title="Done" variant="primary" onPress={onCloseInviteModal} />
            </View>
          }
        >
          <View style={styles.credSummaryCard}>
            <View style={styles.credRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Staff Member
              </ThemedText>
              <ThemedText variant="bodyBold">{inviteModal.name}</ThemedText>
            </View>
            <View style={styles.credRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Role
              </ThemedText>
              <ThemedText variant="bodyBold">{inviteModal.role}</ThemedText>
            </View>
            {inviteModal.email ? (
              <View style={styles.credRow}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Email Address
                </ThemedText>
                <ThemedText variant="bodyBold">{inviteModal.email}</ThemedText>
              </View>
            ) : null}
            <View style={styles.credRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {inviteModal.isPasswordReset
                  ? 'Password Reset Link (Valid for 7 days)'
                  : 'Invitation Link (Valid for 7 days)'}
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.primary} numberOfLines={2} selectable>
                {inviteModal.inviteUrl}
              </ThemedText>
            </View>
          </View>

          {inviteModal.sentEmail ? (
            <View style={styles.inviteNoticeBox}>
              <Icon name="mail" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.flex1}>
                {inviteModal.isPasswordReset
                  ? `A password reset email was sent to ${inviteModal.email || 'the provided address'}. They can also use this direct link to set their new password.`
                  : `An invitation email was sent to ${inviteModal.email || 'the provided address'}. They can also use this direct link to set their password.`}
              </ThemedText>
            </View>
          ) : (
            <View style={styles.inviteNoticeBox}>
              <Icon name="copy" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.flex1}>
                Copy this link and send it directly to the staff member via chat or messaging.
              </ThemedText>
            </View>
          )}

          <Button
            title={inviteModal.isPasswordReset ? 'Copy Password Reset Link' : 'Copy Invitation Link'}
            icon="copy"
            variant="secondary"
            onPress={() =>
              onCopyText(
                inviteModal.inviteUrl,
                inviteModal.isPasswordReset
                  ? 'Password reset link copied to clipboard!'
                  : 'Invitation link copied to clipboard!',
              )
            }
          />
        </Modal>
      ) : null}

      {credentialsModal?.visible ? (
        <Modal
          visible
          onClose={onCloseCredentialsModal}
          title="Login Credentials Generated"
          subtitle="Share these initial credentials with the staff member."
          maxWidth={460}
          footer={
            <View style={styles.modalFooter}>
              <Button title="Done" variant="primary" onPress={onCloseCredentialsModal} />
            </View>
          }
        >
          <View style={styles.credSummaryCard}>
            <View style={styles.credRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Staff Member
              </ThemedText>
              <ThemedText variant="bodyBold">{credentialsModal.name}</ThemedText>
            </View>
            <View style={styles.credRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Role
              </ThemedText>
              <ThemedText variant="bodyBold">{credentialsModal.role}</ThemedText>
            </View>
            <View style={styles.credRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Sign-in Email
              </ThemedText>
              <ThemedText variant="bodyBold">{credentialsModal.email}</ThemedText>
            </View>
            <View style={styles.credRow}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Temporary Password
              </ThemedText>
              <ThemedText variant="title" color={theme.colors.primary}>
                {credentialsModal.temporaryPassword}
              </ThemedText>
            </View>
          </View>

          <Button
            title="Copy Login Credentials"
            icon="copy"
            variant="secondary"
            onPress={() =>
              onCopyText(
                `${facilityName?.trim() ? `${facilityName.trim()} Login` : 'Staff Login'}\nName: ${credentialsModal.name}\nEmail: ${credentialsModal.email}\nTemporary Password: ${credentialsModal.temporaryPassword}\n\nPlease change your password upon initial login.`,
              )
            }
          />
        </Modal>
      ) : null}

      {stampModalStaff ? (
        <Modal
          visible
          onClose={onCloseStampModal}
          title="Prescription Stamp & Signature"
          subtitle={`Printed stamp and license details for ${stampModalStaff.firstName} ${stampModalStaff.lastName}`}
          maxWidth={460}
          footer={
            <View style={styles.modalFooter}>
              <Button title="Close" variant="ghost" onPress={onCloseStampModal} />
            </View>
          }
        >
          <View style={styles.stampModalContent}>
            <View style={styles.stampBoxLarge}>
              {stampModalStaff.defaultSignatureMode === 'ESignatureSpecimen' ||
              (!stampModalStaff.defaultSignatureMode && stampModalStaff.signatureSpecimen) ? (
                stampModalStaff.signatureSpecimen ? (
                  <View style={styles.stampSignatureOverlayLarge}>
                    <Image
                      source={{ uri: stampModalStaff.signatureSpecimen }}
                      style={styles.stampSignatureImageLarge}
                      resizeMode="contain"
                    />
                  </View>
                ) : (
                  <View style={styles.stampSignatureEmptyLarge}>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      No signature added yet
                    </ThemedText>
                  </View>
                )
              ) : stampModalStaff.defaultSignatureMode === 'WetSignature' ? (
                <View style={styles.stampWetSignatureBox}>
                  <View style={styles.stampWetLine} />
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Handwritten Signature (Pen)
                  </ThemedText>
                </View>
              ) : (
                <View style={styles.stampSealBox}>
                  <Badge label="Digital Seal" variant="primary" icon="shield" size="sm" />
                </View>
              )}

              <ThemedText variant="bodyBold" color={theme.colors.primary} style={styles.stampNameLarge}>
                {[stampModalStaff.title, stampModalStaff.firstName, stampModalStaff.lastName]
                  .filter(Boolean)
                  .join(' ')
                  .toUpperCase()}
              </ThemedText>
              {stampModalStaff.specialty ? (
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  {stampModalStaff.specialty}
                </ThemedText>
              ) : null}
              <View style={styles.stampDivider} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                {stampModalStaff.prcLicenseNumber
                  ? `PRC No. ${stampModalStaff.prcLicenseNumber}`
                  : 'PRC: Not configured'}
              </ThemedText>
              {stampModalStaff.ptrNumber ? (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {stampModalStaff.ptrNumber}
                </ThemedText>
              ) : null}
              {stampModalStaff.philHealthPan ? (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {`PhilHealth PAN: ${stampModalStaff.philHealthPan}`}
                </ThemedText>
              ) : null}
              {stampModalStaff.s2LicenseNumber ? (
                <ThemedText variant="captionBold" color={theme.colors.emergency}>
                  {stampModalStaff.s2LicenseNumber}
                </ThemedText>
              ) : null}
            </View>

            <View style={styles.stampModalBadgeRow}>
              {stampModalStaff.defaultSignatureMode === 'ESignatureSpecimen' ||
              (!stampModalStaff.defaultSignatureMode && stampModalStaff.signatureSpecimen) ? (
                <Badge label="Signed" variant="success" icon="check" />
              ) : stampModalStaff.defaultSignatureMode === 'DigitalSealOnly' ? (
                <Badge label="Digital Seal" variant="primary" icon="shield" />
              ) : (
                <Badge label="Handwritten Signature" variant="neutral" />
              )}
            </View>

            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.stampNotice}>
              This stamp appears on printed prescriptions, lab requests, referrals, and medical certificates.
            </ThemedText>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  flex1: {
    flex: 1,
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
  segmentedWrap: {
    marginVertical: theme.spacing.xs,
  },
  resetPasswordStack: {
    gap: theme.spacing.sm,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
  },
  generateBtn: {
    marginBottom: 20,
  },
  credSummaryCard: {
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  inviteNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    marginBottom: theme.spacing.md,
  },
  credRow: {
    gap: 2,
  },
  stampModalContent: {
    gap: theme.spacing.md,
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
  },
  stampBoxLarge: {
    borderWidth: 2,
    borderColor: theme.colors.primary,
    borderRadius: theme.radii.md,
    padding: theme.spacing.lg,
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.xs,
    width: '100%',
  },
  stampSignatureOverlayLarge: {
    width: '100%',
    height: 60,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  stampSignatureImageLarge: {
    width: 240,
    height: 56,
  },
  stampSignatureEmptyLarge: {
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  stampWetSignatureBox: {
    width: '100%',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  stampWetLine: {
    width: 180,
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.textMuted,
  },
  stampSealBox: {
    marginBottom: theme.spacing.xs,
  },
  stampNameLarge: {
    textAlign: 'center',
    letterSpacing: 1,
  },
  stampDivider: {
    width: '80%',
    height: 1,
    backgroundColor: theme.colors.border,
    marginVertical: theme.spacing.xs,
  },
  stampModalBadgeRow: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  stampNotice: {
    textAlign: 'center',
    paddingHorizontal: theme.spacing.md,
  },
});
