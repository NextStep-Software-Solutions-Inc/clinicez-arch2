import type { ActionMenuItem } from '../../ui';
import { publicRoutes } from '@shared/safe';
import type { StaffMember, StaffRole } from '../../../services/clinicService';
import { getClinicWebBaseUrl } from '../../../services/runtimeConfig';
import type { StaffActionType } from '../../../utils/staffStatus';
import {
  isClinicianRole,
  isValidPrcFormat,
  type PractitionerDirectoryAction,
} from '../../../utils/directoryVerification';
import { validateStaffEmailNotInClinic } from '../../../utils/staffManagement';

export const DUPLICATE_STAFF_EMAIL_ERROR =
  'This email address already belongs to an existing staff member in this clinic.';

export const STRICT_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type InviteDeliveryMode = 'email' | 'link' | 'password' | 'none';
export type ResetDeliveryMode = 'email' | 'link' | 'password';

/**
 * Finds an existing staff member in the clinic whose email matches `email`
 * (case-insensitive, trimmed), optionally excluding `excludeStaffId` (Issue 113).
 */
export function findDuplicateStaffByEmail<T extends { id?: string; email?: string | null }>(
  email: string,
  staffList: Array<T>,
  excludeStaffId?: string,
): T | null {
  const normalized = (email ?? '').trim().toLowerCase();
  if (!normalized || !Array.isArray(staffList)) {
    return null;
  }

  for (const member of staffList) {
    if (!member) continue;
    if (excludeStaffId && member.id === excludeStaffId) continue;
    const candidate = (member.email ?? '').trim().toLowerCase();
    if (candidate && candidate === normalized) {
      return member;
    }
  }

  return null;
}

export function validateAddStaffDuplicateEmail(
  email: string,
  staffList: Array<{ id?: string; email?: string | null }>,
  inviteDeliveryMode: InviteDeliveryMode = 'email',
): string | null {
  if (inviteDeliveryMode === 'none') {
    return null;
  }
  if (!email || !email.trim()) {
    return null;
  }
  return findDuplicateStaffByEmail(email, staffList) ? DUPLICATE_STAFF_EMAIL_ERROR : null;
}

export function validateStaffNameField(value: string, fieldLabel: string): string | null {
  if (!value || !value.trim()) {
    return `${fieldLabel} is required.`;
  }
  return null;
}

export function validateStaffEmailField(
  email: string,
  options: {
    required: boolean;
    staffList: Array<{ id?: string; email?: string | null }>;
    excludeStaffId?: string;
    inviteDeliveryMode?: InviteDeliveryMode;
    useAddMessage?: boolean;
  },
): string | null {
  if (options.inviteDeliveryMode === 'none') {
    return null;
  }
  const trimmed = (email ?? '').trim();
  if (!trimmed) {
    return options.required ? 'Email address is required.' : null;
  }
  if (!STRICT_EMAIL_REGEX.test(trimmed)) {
    return 'Enter a valid email address (e.g. name@clinic.ph).';
  }
  if (options.useAddMessage) {
    return validateAddStaffDuplicateEmail(trimmed, options.staffList, options.inviteDeliveryMode ?? 'email');
  }
  return validateStaffEmailNotInClinic(trimmed, options.staffList, options.excludeStaffId);
}

export function validateStaffPrcField(
  prc: string,
  options: {
    role: StaffRole;
    isDirectoryOptIn: boolean;
  },
): string | null {
  const trimmed = (prc ?? '').trim();
  if (options.role === 'Doctor' && !trimmed) {
    return 'PRC license number is required for Doctors.';
  }
  if (options.isDirectoryOptIn && isClinicianRole(options.role)) {
    if (!trimmed) {
      return 'PRC license number is required for patient directory listing.';
    }
    if (!isValidPrcFormat(trimmed)) {
      return 'Enter a valid PRC license number (at least 5 characters with 4+ digits).';
    }
  }
  return null;
}

export interface ResetPasswordValidationResult {
  passwordError: string | null;
  confirmError: string | null;
  isValid: boolean;
}

export function validateResetPasswordPolicy(
  password: string,
  confirmPassword?: string,
): ResetPasswordValidationResult {
  let passwordError: string | null = null;

  if (!password || password.length < 8) {
    passwordError = 'Password must be at least 8 characters.';
  } else if (password.length > 128) {
    passwordError = 'Password must be 128 characters or fewer.';
  } else if (!/[A-Z]/.test(password)) {
    passwordError = 'Include at least one uppercase letter (A-Z).';
  } else if (!/[a-z]/.test(password)) {
    passwordError = 'Include at least one lowercase letter (a-z).';
  } else if (!/[0-9]/.test(password)) {
    passwordError = 'Include at least one number (0-9).';
  }

  let confirmError: string | null = null;
  if (confirmPassword !== undefined) {
    if (!confirmPassword) {
      confirmError = 'Confirm the temporary password.';
    } else if (confirmPassword !== password) {
      confirmError = 'Passwords do not match.';
    }
  }

  return {
    passwordError,
    confirmError,
    isValid: !passwordError && !confirmError,
  };
}

/**
 * Generates a temporary password that strictly satisfies policy rules:
 * >= 8 characters, uppercase, lowercase, number, and symbol.
 */
export function generateRandomPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}!@#$%`;
  let res = 'Clinic#';
  res += digits.charAt(Math.floor(Math.random() * digits.length));
  res += upper.charAt(Math.floor(Math.random() * upper.length));
  for (let i = 0; i < 4; i++) {
    res += all.charAt(Math.floor(Math.random() * all.length));
  }
  return res;
}

export function isSystemAdminStaff(s?: StaffMember | null): boolean {
  if (!s || !s.isActive) return false;
  return s.role === 'Admin' || s.roleName === 'Clinic Administrator';
}

export function buildInvitationUrl(token?: string | null, explicitUrl?: string | null): string {
  if (explicitUrl) return explicitUrl;
  if (!token?.trim()) return '';
  const origin = getClinicWebBaseUrl();
  return publicRoutes.staffInvitation(token, { origin });
}

export interface BuildStaffOverflowMenuParams {
  staffMember: StaffMember;
  actions: StaffActionType[];
  directoryActions: PractitionerDirectoryAction[];
  isPendingInvite: boolean;
  isSubmittingVerification?: boolean;
  inviteUrl?: string;
  onSubmitVerification: () => void;
  onResubmitPrc: () => void;
  onWithdrawVerification: () => void;
  onOpenRoster: () => void;
  onOpenStamp: () => void;
  onCopyInvite: () => void;
  onResendInvite: () => void;
  onReinviteStaff: () => void;
  onResetPassword: () => void;
  onReactivateStaff: () => void;
  onSuspendStaff: () => void;
  onRevokeInvite: () => void;
  onRemoveStaff: () => void;
}

/**
 * Builds grouped overflow menu items for a staff row so directory verification,
 * doctor tools, account lifecycle, and destructive actions are cleanly separated.
 */
export function buildStaffOverflowMenuItems({
  staffMember,
  actions,
  directoryActions,
  isPendingInvite,
  isSubmittingVerification = false,
  inviteUrl,
  onSubmitVerification,
  onResubmitPrc,
  onWithdrawVerification,
  onOpenRoster,
  onOpenStamp,
  onCopyInvite,
  onResendInvite,
  onReinviteStaff,
  onResetPassword,
  onReactivateStaff,
  onSuspendStaff,
  onRevokeInvite,
  onRemoveStaff,
}: BuildStaffOverflowMenuParams): ActionMenuItem[] {
  const verificationItems: ActionMenuItem[] = [];
  if (directoryActions.includes('submit-verification')) {
    verificationItems.push({
      id: 'submit-verification',
      label: 'Submit for Verification',
      icon: 'shield',
      hint: 'Submit PRC credentials for directory listing',
      disabled: isSubmittingVerification,
      onPress: onSubmitVerification,
    });
  }
  if (directoryActions.includes('resubmit-prc')) {
    verificationItems.push({
      id: 'resubmit-prc',
      label: 'Resubmit PRC',
      icon: 'refresh',
      hint: 'Update PRC details and resubmit for review',
      disabled: isSubmittingVerification,
      onPress: onResubmitPrc,
    });
  }
  if (directoryActions.includes('withdraw-verification')) {
    verificationItems.push({
      id: 'withdraw-verification',
      label: 'Withdraw Verification',
      icon: 'undo',
      hint: 'Withdraw pending directory verification',
      disabled: isSubmittingVerification,
      onPress: onWithdrawVerification,
    });
  }

  const clinicalItems: ActionMenuItem[] = [];
  if (staffMember.role === 'Doctor' && actions.includes('edit') && !isPendingInvite) {
    clinicalItems.push(
      {
        id: 'roster',
        label: 'Roster & Schedule',
        icon: 'calendar',
        hint: 'Configure weekly shifts & leaves',
        onPress: onOpenRoster,
      },
      {
        id: 'stamp',
        label: 'View Doctor Stamp',
        icon: 'eye',
        hint: 'Preview credentials & signature imprint',
        onPress: onOpenStamp,
      },
    );
  }

  const accountItems: ActionMenuItem[] = [];
  if (actions.includes('copy-invite') && inviteUrl) {
    accountItems.push({
      id: 'copy-invite',
      label: 'Copy Invite Link',
      icon: 'copy',
      hint: 'Copy direct invitation link',
      onPress: onCopyInvite,
    });
  }
  if (actions.includes('resend-invite')) {
    accountItems.push({
      id: 'resend-invite',
      label: 'Resend Invitation Email',
      icon: 'mail',
      hint: 'Send a fresh invitation email',
      onPress: onResendInvite,
    });
  }
  if (actions.includes('reinvite-staff')) {
    accountItems.push({
      id: 'reinvite-staff',
      label: 'Re-invite Staff Member',
      icon: 'mail',
      hint: 'Send a new 7-day invitation email',
      onPress: onReinviteStaff,
    });
  }
  if (actions.includes('reset-pwd')) {
    accountItems.push({
      id: 'reset-pwd',
      label: 'Reset Password',
      icon: 'key',
      hint: 'Send reset email, link, or temporary password',
      onPress: onResetPassword,
    });
  }
  if (actions.includes('reactivate-staff')) {
    accountItems.push({
      id: 'reactivate-staff',
      label: 'Reactivate Staff Member',
      icon: 'checkCircle',
      hint: 'Restore staff login access',
      onPress: onReactivateStaff,
    });
  }

  const destructiveItems: ActionMenuItem[] = [];
  if (actions.includes('suspend-staff')) {
    destructiveItems.push({
      id: 'suspend-staff',
      label: 'Suspend Staff Member',
      icon: 'alert',
      hint: 'Suspend access and active sessions',
      destructive: true,
      onPress: onSuspendStaff,
    });
  }
  if (actions.includes('revoke-invite')) {
    destructiveItems.push({
      id: 'revoke-invite',
      label: isPendingInvite ? 'Revoke Invitation' : 'Revoke Access',
      icon: 'close',
      hint: isPendingInvite ? 'Cancel invitation' : 'Mark as Revoked and terminate access',
      destructive: true,
      onPress: onRevokeInvite,
    });
  }
  if (actions.includes('remove-staff')) {
    destructiveItems.push({
      id: 'remove-staff',
      label: 'Remove from Facility',
      icon: 'trash',
      hint: 'Permanently remove from staff directory',
      destructive: true,
      onPress: onRemoveStaff,
    });
  }

  const sections = [verificationItems, clinicalItems, accountItems, destructiveItems].filter(
    (section) => section.length > 0,
  );

  return sections.flatMap((section, sectionIdx) =>
    section.map((item, itemIdx) =>
      sectionIdx > 0 && itemIdx === 0 ? { ...item, dividerBefore: true } : item,
    ),
  );
}
