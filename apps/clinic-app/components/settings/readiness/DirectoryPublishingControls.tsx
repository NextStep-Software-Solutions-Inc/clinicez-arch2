import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Switch, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { VerificationBadgeMeta } from '../../../utils/directoryVerification';

export interface DirectoryPublishingControlsProps {
  isWorkspaceEligible: boolean;
  isVerified: boolean;
  isPendingReview: boolean;
  isRejectedOrSuspended: boolean;
  isUnverified: boolean;
  isPublishedLive: boolean;
  isDirectoryPublished: boolean;
  isOnlineBookingPaused: boolean;
  canPublish: boolean;
  verificationBadge: VerificationBadgeMeta;
  verificationRejectionReason?: string | null;
  lastVerificationSubmittedAtUtc?: string | null;
  optedInCliniciansCount?: number;
  optedInCliniciansReadyCount?: number;
  publishingLoading: boolean;
  pauseLoading: boolean;
  withdrawLoading: boolean;
  savingLto: boolean;
  uploadingLto: boolean;
  onPublishToggle: (nextPublished: boolean) => void;
  onBookingPauseToggle: (nextPaused: boolean) => void;
  onSubmitVerification: () => void;
  onWithdrawVerification: () => void;
}

export function DirectoryGovernanceBanners({
  isWorkspaceEligible,
  isRejectedOrSuspended,
  verificationRejectionReason,
}: Pick<
  DirectoryPublishingControlsProps,
  'isWorkspaceEligible' | 'isRejectedOrSuspended' | 'verificationRejectionReason'
>) {
  return (
    <>
      {!isWorkspaceEligible ? (
        <View style={styles.warningBanner}>
          <View style={styles.warningBannerIconCol}>
            <Icon name="alertCircle" size={theme.sizes.iconLg} color={theme.colors.warningText} />
          </View>
          <View style={styles.warningBannerTextCol}>
            <View style={styles.warningBannerHeaderRow}>
              <ThemedText variant="bodyBold" color={theme.colors.warningText}>
                Workspace Eligibility Pending
              </ThemedText>
              <Badge label="Approval Required" variant="warning" size="sm" icon="lock" />
            </View>
            <ThemedText variant="small" color={theme.colors.warningText} style={styles.warningBannerBody}>
              Your organization workspace administrator has not yet enabled public patient directory discovery for this facility branch. You can complete your opening checklist and profile configuration, but patient app publishing remains locked until workspace-level eligibility is granted in the Portal.
            </ThemedText>
            <ThemedText variant="captionBold" color={theme.colors.warningText} style={styles.warningBannerFooter}>
              To resolve: Contact your workspace administrator to enable &quot;Patient App Discovery&quot; in Portal Branches → Facility Settings.
            </ThemedText>
          </View>
        </View>
      ) : null}

      {isRejectedOrSuspended ? (
        <View style={styles.rejectedBanner}>
          <View style={styles.warningBannerIconCol}>
            <Icon name="alertCircle" size={theme.sizes.iconMd} color={theme.colors.emergency} />
          </View>
          <View style={styles.warningBannerTextCol}>
            <View style={styles.warningBannerHeaderRow}>
              <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
                Directory Verification Action Required
              </ThemedText>
              <Badge label="Action Required" variant="emergency" size="sm" icon="alertCircle" />
            </View>
            <ThemedText variant="small" color={theme.colors.emergencyText}>
              {verificationRejectionReason?.trim()
                ? verificationRejectionReason.trim()
                : 'Your directory verification submission requires updates before it can be published.'}
            </ThemedText>
          </View>
        </View>
      ) : null}
    </>
  );
}

export default function DirectoryPublishingControls({
  isWorkspaceEligible,
  isVerified,
  isPendingReview,
  isRejectedOrSuspended,
  isUnverified,
  isPublishedLive,
  isDirectoryPublished,
  isOnlineBookingPaused,
  canPublish,
  verificationBadge,
  lastVerificationSubmittedAtUtc,
  optedInCliniciansCount,
  optedInCliniciansReadyCount,
  publishingLoading,
  pauseLoading,
  withdrawLoading,
  savingLto,
  uploadingLto,
  onPublishToggle,
  onBookingPauseToggle,
  onSubmitVerification,
  onWithdrawVerification,
}: DirectoryPublishingControlsProps) {
  return (
    <>
      <View style={[styles.controlRow, styles.controlRowBorderTop]}>
        <View style={styles.controlTextCol}>
          <View style={styles.controlTitleRow}>
            <ThemedText variant="bodyBold">
              {isVerified ? 'Publish to Directory' : 'Verification & Directory Status'}
            </ThemedText>
            {isVerified ? (
              <Badge
                label={isDirectoryPublished ? 'Published' : 'Unlisted'}
                variant={isDirectoryPublished ? 'success' : 'neutral'}
                size="sm"
                icon={isDirectoryPublished ? 'checkCircle' : 'lock'}
              />
            ) : (
              <Badge
                label={verificationBadge.label}
                variant={verificationBadge.variant}
                size="sm"
                icon={verificationBadge.icon}
              />
            )}
          </View>

          <ThemedText variant="small" color={theme.colors.textSecondary}>
            {isPendingReview
              ? 'Your clinic verification request is awaiting review.'
              : isRejectedOrSuspended
              ? 'Update your clinic details or DOH LTO documentation, then resubmit for verification.'
              : isVerified && isDirectoryPublished
              ? 'Your clinic is verified and published in the patient directory.'
              : isVerified
              ? 'Your clinic is verified. Turn on publishing to list it in the patient directory.'
              : 'Submit your clinic credentials and DOH LTO documentation for verification before publishing.'}
          </ThemedText>

          {isPendingReview && lastVerificationSubmittedAtUtc ? (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Submitted {new Date(lastVerificationSubmittedAtUtc).toLocaleDateString()}
            </ThemedText>
          ) : null}

          {typeof optedInCliniciansCount === 'number' && optedInCliniciansCount > 0 ? (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Opted-in clinicians ready: {optedInCliniciansReadyCount ?? 0}/{optedInCliniciansCount}
            </ThemedText>
          ) : null}

          {!canPublish && (isUnverified || isRejectedOrSuspended || isVerified) ? (
            <ThemedText variant="captionBold" color={theme.colors.emergencyText} style={styles.ineligibleNotice}>
              {!isWorkspaceEligible
                ? 'Publishing locked: Requires workspace administrator approval in Portal.'
                : 'Publishing locked: Complete all mandatory opening checks above.'}
            </ThemedText>
          ) : null}
        </View>

        <View style={styles.controlSwitchCol}>
          {isVerified ? (
            <Switch
              value={isDirectoryPublished}
              onValueChange={onPublishToggle}
              disabled={!canPublish || publishingLoading}
              accessibilityLabel="Publish to Directory"
              testID="switch-publish-directory"
            />
          ) : isPendingReview ? (
            <Button
              title="Withdraw Submission"
              variant="secondary"
              size="sm"
              onPress={onWithdrawVerification}
              loading={withdrawLoading}
              disabled={withdrawLoading}
              testID="btn-withdraw-verification"
            />
          ) : (
            <Button
              title="Submit for Verification"
              variant="primary"
              size="sm"
              onPress={onSubmitVerification}
              loading={publishingLoading}
              disabled={!canPublish || publishingLoading || savingLto || uploadingLto}
              testID="btn-submit-verification"
            />
          )}
        </View>
      </View>

      <View style={[styles.controlRow, styles.controlRowBorderTop]}>
        <View style={styles.controlTextCol}>
          <View style={styles.controlTitleRow}>
            <ThemedText variant="bodyBold">Pause Online Appointment Booking</ThemedText>
            <Badge
              label={isOnlineBookingPaused ? 'Booking Paused' : 'Booking Active'}
              variant={isOnlineBookingPaused ? 'urgent' : 'success'}
              size="sm"
              icon={isOnlineBookingPaused ? 'timer' : 'checkCircle'}
            />
          </View>
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            {isOnlineBookingPaused
              ? 'Online appointment booking is currently paused. Patients see your clinic as paused while walk-in queues and existing appointments continue.'
              : 'Patients can schedule outpatient consultations in available doctor shift slots based on your weekly roster.'}
          </ThemedText>
          {!isPublishedLive ? (
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.ineligibleNotice}>
              Active when clinic is verified and published to directory.
            </ThemedText>
          ) : null}
        </View>
        <View style={styles.controlSwitchCol}>
          <Switch
            value={isOnlineBookingPaused}
            onValueChange={onBookingPauseToggle}
            disabled={!isPublishedLive || pauseLoading}
            accessibilityLabel="Pause Online Appointment Booking"
            testID="switch-booking-pause"
          />
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  rejectedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: theme.colors.emergencySubtle,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  warningBannerIconCol: {
    paddingTop: theme.spacing.xs,
  },
  warningBannerTextCol: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  warningBannerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  warningBannerBody: {
    marginTop: theme.spacing.xs,
    lineHeight: 18,
  },
  warningBannerFooter: {
    marginTop: theme.spacing.xs,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.md,
    gap: theme.spacing.lg,
  },
  controlRowBorderTop: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
  },
  controlTextCol: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  controlTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  controlSwitchCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  ineligibleNotice: {
    marginTop: theme.spacing.xs,
  },
});
