import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ActionMenu, Badge, Button, EmptyState, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { StaffMember } from '../../../services/clinicService';
import { getAvailableStaffActions, resolveStaffBadge } from '../../../utils/staffStatus';
import {
  getPractitionerDirectoryActions,
  isClinicianRole,
  isPendingInvitedStaff,
  resolvePractitionerVerificationBadge,
  shouldShowPractitionerDirectoryBadge,
} from '../../../utils/directoryVerification';
import {
  buildInvitationUrl,
  buildStaffOverflowMenuItems,
} from './staffManagementHelpers';

export interface StaffRosterListProps {
  filteredStaff: StaffMember[];
  isCompact: boolean;
  submittingVerificationId: string | null;
  isSelf: (member: StaffMember) => boolean;
  onClearFilters: () => void;
  onOpenEdit: (member: StaffMember) => void;
  onSubmitVerification: (member: StaffMember) => void;
  onResubmitPrc: (member: StaffMember) => void;
  onWithdrawVerification: (member: StaffMember) => void;
  onOpenRoster: (doctorId: string) => void;
  onOpenStamp: (member: StaffMember) => void;
  onCopyInvite: (inviteUrl: string) => void;
  onResendInvite: (member: StaffMember) => void;
  onReinviteStaff: (member: StaffMember) => void;
  onOpenResetPassword: (member: StaffMember) => void;
  onReactivateStaff: (member: StaffMember) => void;
  onSuspendStaff: (member: StaffMember) => void;
  onRevokeInvite: (member: StaffMember) => void;
  onRemoveStaff: (member: StaffMember) => void;
}

export default function StaffRosterList({
  filteredStaff,
  isCompact,
  submittingVerificationId,
  isSelf,
  onClearFilters,
  onOpenEdit,
  onSubmitVerification,
  onResubmitPrc,
  onWithdrawVerification,
  onOpenRoster,
  onOpenStamp,
  onCopyInvite,
  onResendInvite,
  onReinviteStaff,
  onOpenResetPassword,
  onReactivateStaff,
  onSuspendStaff,
  onRevokeInvite,
  onRemoveStaff,
}: StaffRosterListProps) {
  if (filteredStaff.length === 0) {
    return (
      <EmptyState
        icon="search"
        title="No matching staff members"
        description="Try adjusting your search query or clearing the active filters."
        actionTitle="Clear filters"
        onAction={onClearFilters}
        actionTestID="btn-empty-clear-staff-filters"
      />
    );
  }

  return (
    <View style={styles.staffList}>
      {filteredStaff.map((s) => {
        const fullName = `${s.title ? `${s.title} ` : ''}${s.firstName} ${s.lastName}`.trim();
        const isSelfRow = isSelf(s);
        const isPendingInvite = isPendingInvitedStaff(s);
        const inviteUrl = buildInvitationUrl(s.invitationToken, s.inviteUrl);
        const staffBadge = resolveStaffBadge(s);
        const actions = getAvailableStaffActions(
          { ...s, inviteUrl: inviteUrl || s.inviteUrl },
          { isSelf: isSelfRow },
        );
        const isClinician = isClinicianRole(s.role);
        const directoryBadge = shouldShowPractitionerDirectoryBadge(s)
          ? resolvePractitionerVerificationBadge(s.publicVerificationStatus)
          : null;
        const directoryActions = isClinician ? getPractitionerDirectoryActions(s) : [];
        const isActionRequiredRow =
          isClinician &&
          !isPendingInvite &&
          (s.publicVerificationStatus === 'Rejected' ||
            s.publicVerificationStatus === 'Expired' ||
            s.publicVerificationStatus === 'Suspended');
        const isSubmittingRow = submittingVerificationId === s.id;

        const assignedRooms =
          s.assignedRoomNames && s.assignedRoomNames.length > 0
            ? s.assignedRoomNames
            : s.assignedRoomName
            ? [s.assignedRoomName]
            : [];
        const primaryRoomLabel =
          assignedRooms.length > 1
            ? `${assignedRooms[0]} +${assignedRooms.length - 1}`
            : assignedRooms[0] ?? null;

        const menuItems = buildStaffOverflowMenuItems({
          staffMember: s,
          actions,
          directoryActions,
          isPendingInvite,
          isSubmittingVerification: isSubmittingRow,
          inviteUrl,
          onSubmitVerification: () => onSubmitVerification(s),
          onResubmitPrc: () => onResubmitPrc(s),
          onWithdrawVerification: () => onWithdrawVerification(s),
          onOpenRoster: () => onOpenRoster(s.id),
          onOpenStamp: () => onOpenStamp(s),
          onCopyInvite: () => onCopyInvite(inviteUrl),
          onResendInvite: () => onResendInvite(s),
          onReinviteStaff: () => onReinviteStaff(s),
          onResetPassword: () => onOpenResetPassword(s),
          onReactivateStaff: () => onReactivateStaff(s),
          onSuspendStaff: () => onSuspendStaff(s),
          onRevokeInvite: () => onRevokeInvite(s),
          onRemoveStaff: () => onRemoveStaff(s),
        });

        const accountMeta = [s.roleName, s.email ? s.email : 'No email'].filter(Boolean).join(' · ');
        const clinicalMeta = [
          s.prcLicenseNumber ? `PRC ${s.prcLicenseNumber}` : null,
          isClinician && s.prcExpiryDate ? `Exp ${s.prcExpiryDate}` : null,
          s.ptrNumber ? `PTR ${s.ptrNumber}` : null,
          s.philHealthPan ? `PAN ${s.philHealthPan}` : null,
          s.s2LicenseNumber ? `S2 ${s.s2LicenseNumber}` : null,
          s.specialty,
        ]
          .filter(Boolean)
          .join(' · ');

        return (
          <View key={s.id} style={styles.staffItem}>
            <View style={styles.staffIdentityCol}>
              <View style={styles.staffNameRow}>
                <ThemedText variant="bodyBold">{fullName}</ThemedText>
                {isSelfRow ? <Badge label="You" variant="info" size="sm" /> : null}
                <Badge label={s.role} variant="neutral" size="sm" />
                <Badge
                  label={staffBadge.label}
                  variant={staffBadge.variant}
                  size="sm"
                  icon={staffBadge.icon}
                />
                {directoryBadge ? (
                  <Badge
                    label={directoryBadge.label}
                    variant={directoryBadge.variant}
                    size="sm"
                    icon={directoryBadge.icon}
                  />
                ) : null}
                {primaryRoomLabel ? (
                  <Badge
                    label={primaryRoomLabel}
                    variant="primary"
                    size="sm"
                    icon="clinic"
                    tooltip={assignedRooms.length > 1 ? assignedRooms.join(', ') : undefined}
                  />
                ) : null}
              </View>

              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {clinicalMeta ? `${accountMeta} · ${clinicalMeta}` : accountMeta}
              </ThemedText>

              {isActionRequiredRow && s.publicVerificationReason ? (
                <ThemedText variant="caption" color={theme.colors.emergencyText}>
                  Action required: {s.publicVerificationReason}
                </ThemedText>
              ) : null}
            </View>

            <View style={[styles.staffActionsCol, isCompact && styles.staffActionsColMobile]}>
              {actions.includes('edit') ? (
                <Button
                  title="Edit"
                  icon="edit"
                  variant="ghost"
                  size="sm"
                  style={isCompact ? styles.flexBtn : undefined}
                  onPress={() => onOpenEdit(s)}
                />
              ) : null}
              {menuItems.length === 0 && s.status === 'Revoked' ? (
                <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.revokedText}>
                  Revoked
                </ThemedText>
              ) : menuItems.length > 0 ? (
                <ActionMenu
                  align="right"
                  triggerAriaLabel={`More actions for ${fullName}`}
                  items={menuItems}
                />
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  staffList: {
    gap: theme.spacing.sm,
  },
  staffItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  staffIdentityCol: {
    flex: 1,
    minWidth: 260,
    gap: theme.spacing.xs,
  },
  staffNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  staffActionsCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  staffActionsColMobile: {
    width: '100%',
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.sm,
    marginTop: theme.spacing.xs,
    justifyContent: 'space-between',
  },
  flexBtn: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  revokedText: {
    fontStyle: 'italic',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
});
