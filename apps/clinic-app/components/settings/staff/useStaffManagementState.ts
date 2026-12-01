import { useEffect, useMemo, useRef, useState } from 'react';
import {
  clinicService,
  isVerificationConflictError,
  type ClinicRole,
  type PlatformVerificationStatus,
  type SignatureMode,
  type StaffMember,
  type StaffRole,
} from '../../../services/clinicService';
import {
  canModifyStaffRole,
  FALLBACK_SYSTEM_ROLES,
  inferStaffRole,
  isSelfStaffMember,
  SYSTEM_ROLE_ORDER,
  type RoleOption,
} from '../../../services/roleUtils';
import { useAuth } from '../../../context/AuthContext';
import { useStaff } from '../../../context/StaffContext';
import { useClinic } from '../../../context/ClinicContext';
import { useBreakpoint } from '../../../utils/useBreakpoint';
import { Alert, notify } from '../../../utils/feedback';
import {
  hasRegulatedPrcCredentialsChanged,
  isClinicianRole,
  isPendingInvitedStaff,
  isStaffRecordReadyForVerification,
  pickVerificationEvidenceFile,
  toEvidenceFormData,
  validateClinicianDirectoryOptIn,
  type PickedEvidenceFile,
} from '../../../utils/directoryVerification';
import {
  buildStaffCreationPayload,
  filterStaffRoster,
  getDuplicateStaffPrcWarning,
  getStaffRosterStatusBucket,
  normalizeStaffTitle,
  validateStaffEmailNotInClinic,
  type StaffStatusFilter,
} from '../../../utils/staffManagement';
import {
  buildInvitationUrl,
  DUPLICATE_STAFF_EMAIL_ERROR,
  findDuplicateStaffByEmail,
  generateRandomPassword,
  isSystemAdminStaff,
  validateAddStaffDuplicateEmail,
  validateResetPasswordPolicy,
  validateStaffEmailField,
  validateStaffNameField,
  validateStaffPrcField,
  type InviteDeliveryMode,
  type ResetDeliveryMode,
} from './staffManagementHelpers';
import type { CredentialsModalState, InviteModalState, StaffPasswordAndInviteModalsProps } from './StaffPasswordAndInviteModals';
import type { StaffFormModalProps } from './StaffFormModal';
import type { StaffRosterToolbarProps } from './StaffRosterToolbar';
import type { StaffRosterListProps } from './StaffRosterList';

export interface StaffManagementTabProps {
  staff: StaffMember[];
  setStaff: React.Dispatch<React.SetStateAction<StaffMember[]>>;
  roles?: ClinicRole[];
  staffLoadError: string | null;
  showSkeletons: boolean;
  activeStaffCount: number;
  maxStaffSeats: number | null;
  onRefreshStaff: () => Promise<void>;
  showAddModal: boolean;
  setShowAddModal: (show: boolean) => void;
  onStaffAdded: () => Promise<void>;
  platformVerificationStatus?: PlatformVerificationStatus;
  onRefreshVerificationState?: () => Promise<void>;
}

export function useStaffManagementState({
  staff,
  setStaff,
  roles = [],
  activeStaffCount,
  maxStaffSeats,
  onRefreshStaff,
  showAddModal,
  setShowAddModal,
  onStaffAdded,
  platformVerificationStatus,
  onRefreshVerificationState,
}: StaffManagementTabProps) {
  const { isCompact } = useBreakpoint();
  const { user } = useAuth();
  const { current: currentStaff, reload: refreshGlobalStaff } = useStaff();
  const { facilityName, rooms = [], refreshRooms } = useClinic();

  const isSelf = (target: StaffMember | null | undefined): boolean =>
    isSelfStaffMember(target, user) || isSelfStaffMember(target, currentStaff);

  const rawSystemRoles = (roles || []).filter((r) => r.isSystem);
  const systemRoleOptions: RoleOption[] =
    rawSystemRoles.length > 0
      ? rawSystemRoles
          .map((r) => ({
            id: r.id,
            name: r.name,
            displayName: r.name,
            isSystem: true,
            staffRole: inferStaffRole(r),
            description: r.description,
          }))
          .sort((a, b) => SYSTEM_ROLE_ORDER.indexOf(a.staffRole) - SYSTEM_ROLE_ORDER.indexOf(b.staffRole))
      : FALLBACK_SYSTEM_ROLES;

  const customRoleOptions: RoleOption[] = (roles || [])
    .filter((r) => !r.isSystem)
    .map((r) => ({
      id: r.id,
      name: r.name,
      displayName: `${r.name} (Custom)`,
      isSystem: false,
      staffRole: inferStaffRole(r),
      description: r.description,
    }));

  const allRoleOptions = [...systemRoleOptions, ...customRoleOptions];

  // Shared Add/Edit Staff Form State
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [title, setTitle] = useState('');
  const [role, setRole] = useState<StaffRole>('Doctor');
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [prc, setPrc] = useState('');
  const [ptr, setPtr] = useState('');
  const [s2, setS2] = useState('');
  const [pan, setPan] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [assignedRoomIds, setAssignedRoomIds] = useState<string[]>([]);
  const [inviteDeliveryMode, setInviteDeliveryMode] = useState<InviteDeliveryMode>('email');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [addingStaff, setAddingStaff] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [firstNameError, setFirstNameError] = useState<string | null>(null);
  const [lastNameError, setLastNameError] = useState<string | null>(null);
  const [emailFieldError, setEmailFieldError] = useState<string | null>(null);
  const [prcFieldError, setPrcFieldError] = useState<string | null>(null);
  const [tempPasswordError, setTempPasswordError] = useState<string | null>(null);
  const prevShowAddModalRef = useRef(false);

  // Auxiliary Modals State
  const [stampModalStaff, setStampModalStaff] = useState<StaffMember | null>(null);
  const [credentialsModal, setCredentialsModal] = useState<CredentialsModalState | null>(null);
  const [inviteModal, setInviteModal] = useState<InviteModalState | null>(null);
  const [resetModalStaff, setResetModalStaff] = useState<StaffMember | null>(null);
  const [resetDeliveryMode, setResetDeliveryMode] = useState<ResetDeliveryMode>('email');
  const [customResetPassword, setCustomResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Edit Staff Modal State
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [initialEditCredentials, setInitialEditCredentials] = useState<{
    prcLicenseNumber: string;
    prcExpiryDate: string;
    prcEvidenceObjectKey: string | null;
  } | null>(null);
  const [isActiveStaff, setIsActiveStaff] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [signatureSpecimen, setSignatureSpecimen] = useState<string | null>(null);
  const [defaultSignatureMode, setDefaultSignatureMode] = useState<SignatureMode>('ESignatureSpecimen');
  const [signatureModalVisible, setSignatureModalVisible] = useState(false);

  // Clinician Patient Directory Verification Fields
  const [isDirectoryOptIn, setIsDirectoryOptIn] = useState(false);
  const [prcExpiryDate, setPrcExpiryDate] = useState('');
  const [prcEvidenceObjectKey, setPrcEvidenceObjectKey] = useState<string | null>(null);
  const [pickedPrcFile, setPickedPrcFile] = useState<PickedEvidenceFile | null>(null);
  const [uploadingPrcProof, setUploadingPrcProof] = useState(false);
  const [verificationContact, setVerificationContact] = useState('');
  const [publicBio, setPublicBio] = useState('');
  const [submittingVerificationId, setSubmittingVerificationId] = useState<string | null>(null);

  // Doctor Roster Calendar Modal State
  const [rosterModalVisible, setRosterModalVisible] = useState(false);
  const [rosterDoctorId, setRosterDoctorId] = useState<string | undefined>(undefined);

  // In-list Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StaffStatusFilter>('all');
  const [roleFilter, setRoleFilter] = useState<StaffRole | 'all'>('all');

  const isEditingSelf = isSelf(editingStaff);
  const isEditingPendingInvite = Boolean(editingStaff && isPendingInvitedStaff(editingStaff));
  const activeSystemAdmins = (staff || []).filter(isSystemAdminStaff);
  const isSoleActiveAdmin = Boolean(
    editingStaff && isSystemAdminStaff(editingStaff) && activeSystemAdmins.length <= 1,
  );

  const hasVerifiedPrcCredentialEdits = Boolean(
    editingStaff &&
      !isEditingPendingInvite &&
      editingStaff.publicVerificationStatus === 'Verified' &&
      hasRegulatedPrcCredentialsChanged({
        previousPrcLicenseNumber:
          initialEditCredentials?.prcLicenseNumber ?? editingStaff.prcLicenseNumber ?? '',
        nextPrcLicenseNumber: prc,
        previousPrcExpiryDate:
          initialEditCredentials?.prcExpiryDate ?? editingStaff.prcExpiryDate ?? '',
        nextPrcExpiryDate: prcExpiryDate,
        previousPrcEvidenceObjectKey:
          initialEditCredentials !== null
            ? initialEditCredentials.prcEvidenceObjectKey
            : editingStaff.prcEvidenceObjectKey ?? null,
        nextPrcEvidenceObjectKey: prcEvidenceObjectKey,
        hasPickedProofFile: Boolean(pickedPrcFile),
      }),
  );

  const clearFieldErrors = () => {
    setFirstNameError(null);
    setLastNameError(null);
    setEmailFieldError(null);
    setPrcFieldError(null);
    setTempPasswordError(null);
  };

  const closeEditModal = () => {
    setEditingStaff(null);
    setInitialEditCredentials(null);
    setPickedPrcFile(null);
    setEditError(null);
    clearFieldErrors();
  };

  const duplicatePrcWarning = useMemo(
    () => getDuplicateStaffPrcWarning(prc, staff, editingStaff?.id),
    [prc, staff, editingStaff?.id],
  );

  const resetPasswordValidation = useMemo(
    () => validateResetPasswordPolicy(customResetPassword, confirmResetPassword),
    [customResetPassword, confirmResetPassword],
  );
  const isResetSubmitDisabled =
    resetDeliveryMode === 'password' ? !resetPasswordValidation.isValid : false;

  const prevStaffPropRef = useRef(staff);

  useEffect(() => {
    if (staff === prevStaffPropRef.current) return;
    prevStaffPropRef.current = staff;
    if (!editingStaff) return;
    const latest = staff.find((member) => member.id === editingStaff.id);
    if (!latest) return;
    if (
      latest.publicVerificationStatus !== editingStaff.publicVerificationStatus ||
      latest.publicVerificationReason !== editingStaff.publicVerificationReason ||
      latest.isDirectoryOptIn !== editingStaff.isDirectoryOptIn ||
      latest.prcEvidenceObjectKey !== editingStaff.prcEvidenceObjectKey ||
      latest.prcLicenseNumber !== editingStaff.prcLicenseNumber ||
      latest.prcExpiryDate !== editingStaff.prcExpiryDate
    ) {
      setEditingStaff(latest);
      setInitialEditCredentials({
        prcLicenseNumber: latest.prcLicenseNumber || '',
        prcExpiryDate: latest.prcExpiryDate || '',
        prcEvidenceObjectKey: latest.prcEvidenceObjectKey || null,
      });
      if (latest.isDirectoryOptIn !== editingStaff.isDirectoryOptIn) {
        setIsDirectoryOptIn(Boolean(latest.isDirectoryOptIn));
      }
      if (latest.prcEvidenceObjectKey !== editingStaff.prcEvidenceObjectKey) {
        setPrcEvidenceObjectKey(latest.prcEvidenceObjectKey || null);
      }
    }
  }, [staff, editingStaff]);

  const refreshEditingStaffAfterConflict = async (
    targetStaffId: string,
    options?: { includeRooms?: boolean },
  ) => {
    const [[freshStaffList]] = await Promise.all([
      clinicService.getStaff(),
      onRefreshStaff(),
      ...(options?.includeRooms ? [refreshRooms()] : []),
      refreshGlobalStaff(),
      onRefreshVerificationState?.(),
    ]);
    if (Array.isArray(freshStaffList) && freshStaffList.length > 0) {
      setStaff(freshStaffList);
      const freshTarget = freshStaffList.find((member) => member.id === targetStaffId);
      if (freshTarget) {
        setEditingStaff((prev) => (prev && prev.id === targetStaffId ? freshTarget : prev));
        setInitialEditCredentials({
          prcLicenseNumber: freshTarget.prcLicenseNumber || '',
          prcExpiryDate: freshTarget.prcExpiryDate || '',
          prcEvidenceObjectKey: freshTarget.prcEvidenceObjectKey || null,
        });
        setIsDirectoryOptIn(Boolean(freshTarget.isDirectoryOptIn));
        setPrcEvidenceObjectKey(freshTarget.prcEvidenceObjectKey || null);
      }
    }
  };

  const doctors = (staff || []).filter((s) => s.role === 'Doctor' && s.isActive);

  const statusCounts = useMemo(() => {
    const counts = { all: staff.length, active: 0, invited: 0, inactive: 0 };
    for (const member of staff) {
      counts[getStaffRosterStatusBucket(member)] += 1;
    }
    return counts;
  }, [staff]);

  const roleFilterOptions = useMemo(() => {
    const counts = new Map<StaffRole, number>();
    for (const member of staff) {
      counts.set(member.role, (counts.get(member.role) ?? 0) + 1);
    }
    return (['Doctor', 'Nurse', 'Receptionist', 'Cashier', 'Admin'] as const)
      .filter((r) => (counts.get(r) ?? 0) > 0)
      .map((r) => ({ role: r, count: counts.get(r) ?? 0 }));
  }, [staff]);

  const filteredStaff = useMemo(
    () =>
      filterStaffRoster(staff, {
        query: searchQuery,
        status: statusFilter,
        role: roleFilter,
      }),
    [staff, searchQuery, statusFilter, roleFilter],
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() || statusFilter !== 'all' || roleFilter !== 'all',
  );

  const handleClearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setRoleFilter('all');
  };

  const activeRoomsForRole = useMemo(() => {
    const active = (rooms || []).filter((r) => r.isActive);
    return [...active].sort((a, b) => {
      if (role === 'Doctor') {
        const aScore = a.type === 'Consultation' ? 0 : 1;
        const bScore = b.type === 'Consultation' ? 0 : 1;
        if (aScore !== bScore) return aScore - bScore;
      } else if (role === 'Nurse') {
        const aScore = a.type === 'Treatment' || a.type === 'Triage' ? 0 : 1;
        const bScore = b.type === 'Treatment' || b.type === 'Triage' ? 0 : 1;
        if (aScore !== bScore) return aScore - bScore;
      }
      return a.displayOrder - b.displayOrder;
    });
  }, [rooms, role]);

  const selectedRoleOption =
    allRoleOptions.find((r) => r.id === selectedRoleId) ||
    systemRoleOptions[0] ||
    FALLBACK_SYSTEM_ROLES[0];

  const resetDirectoryOptInFields = () => {
    setIsDirectoryOptIn(false);
    setPrcExpiryDate('');
    setPrcEvidenceObjectKey(null);
    setPickedPrcFile(null);
    setUploadingPrcProof(false);
    setVerificationContact('');
    setPublicBio('');
  };

  const resetAddFormFields = () => {
    setFirstName('');
    setLastName('');
    setMiddleName('');
    setTitle('');
    const defaultDoctor =
      systemRoleOptions.find((r) => r.staffRole === 'Doctor') ||
      systemRoleOptions[0] ||
      FALLBACK_SYSTEM_ROLES[0];
    setSelectedRoleId(defaultDoctor.id);
    setRole(defaultDoctor.staffRole);
    setEmail('');
    setPhone('');
    setPrc('');
    setPtr('');
    setS2('');
    setPan('');
    setSpecialty('');
    setAssignedRoomIds([]);
    setInviteDeliveryMode('email');
    setTemporaryPassword(generateRandomPassword());
    setSignatureSpecimen(null);
    setDefaultSignatureMode('ESignatureSpecimen');
    resetDirectoryOptInFields();
    setAddError(null);
    clearFieldErrors();
  };

  const handleOpenAddModal = () => {
    setEditingStaff(null);
    resetAddFormFields();
    prevShowAddModalRef.current = true;
    setShowAddModal(true);
  };

  useEffect(() => {
    if (showAddModal && !temporaryPassword) {
      const defaultDoctor =
        systemRoleOptions.find((r) => r.staffRole === 'Doctor') ||
        systemRoleOptions[0] ||
        FALLBACK_SYSTEM_ROLES[0];
      if (!selectedRoleId) {
        setSelectedRoleId(defaultDoctor.id);
        setRole(defaultDoctor.staffRole);
      }
      setTemporaryPassword(generateRandomPassword());
      setAddError(null);
    }
  }, [showAddModal, temporaryPassword, selectedRoleId, systemRoleOptions]);

  useEffect(() => {
    if (showAddModal && !prevShowAddModalRef.current) {
      resetAddFormFields();
    }
    prevShowAddModalRef.current = showAddModal;
  }, [showAddModal, systemRoleOptions]);

  const handleOpenEditModal = (
    s: StaffMember,
    options?: { prefillOptIn?: boolean; initialError?: string | null },
  ) => {
    setEditingStaff(s);
    setInitialEditCredentials({
      prcLicenseNumber: s.prcLicenseNumber || '',
      prcExpiryDate: s.prcExpiryDate || '',
      prcEvidenceObjectKey: s.prcEvidenceObjectKey || null,
    });
    clearFieldErrors();
    setFirstName(s.firstName || '');
    setLastName(s.lastName || '');
    setMiddleName(s.middleName || '');
    setTitle(s.title || '');
    setEmail(s.email || '');
    setPhone(s.phoneNumber || '');
    setPrc(s.prcLicenseNumber || '');
    setPtr(s.ptrNumber || '');
    setS2(s.s2LicenseNumber || '');
    setPan(s.philHealthPan || '');
    setSpecialty(s.specialty || '');
    setSignatureSpecimen(s.signatureSpecimen || null);
    setDefaultSignatureMode(s.defaultSignatureMode || 'ESignatureSpecimen');
    setAssignedRoomIds(s.assignedRoomIds ?? (s.assignedRoomId ? [s.assignedRoomId] : []));
    setRole(s.role);
    setIsActiveStaff(s.isActive);

    const optInInitial = options?.prefillOptIn ? isClinicianRole(s.role) : Boolean(s.isDirectoryOptIn);
    setIsDirectoryOptIn(optInInitial);
    setPrcExpiryDate(s.prcExpiryDate || '');
    setPrcEvidenceObjectKey(s.prcEvidenceObjectKey || null);
    setPickedPrcFile(null);
    setUploadingPrcProof(false);
    setVerificationContact(s.verificationContact || (optInInitial ? s.email || s.phoneNumber || '' : ''));
    setPublicBio(s.publicBio || '');

    const matchingRole =
      (s.clinicRoleId ? allRoleOptions.find((r) => r.id === s.clinicRoleId) : null) ||
      systemRoleOptions.find((r) => r.staffRole === s.role) ||
      systemRoleOptions[0];

    if (matchingRole) {
      setSelectedRoleId(matchingRole.id);
    }
    setEditError(options?.initialError ?? null);
  };

  const handleSelectRole = (r: RoleOption) => {
    if (
      editingStaff &&
      (!canModifyStaffRole(editingStaff, user) || !canModifyStaffRole(editingStaff, currentStaff))
    ) {
      return;
    }
    if (isSoleActiveAdmin && r.name !== 'Clinic Administrator') {
      notify.error('Cannot change the role of the only active Clinic Administrator.');
      return;
    }
    setSelectedRoleId(r.id);
    setRole(r.staffRole);
    setPrcFieldError(null);
    if (!isClinicianRole(r.staffRole)) {
      setAssignedRoomIds([]);
      setIsDirectoryOptIn(false);
      setPickedPrcFile(null);
    }
  };

  const handleSelectArchetype = (newRole: StaffRole) => {
    if (
      editingStaff &&
      (!canModifyStaffRole(editingStaff, user) || !canModifyStaffRole(editingStaff, currentStaff))
    ) {
      return;
    }
    setRole(newRole);
    setPrcFieldError(null);
    if (!isClinicianRole(newRole)) {
      setAssignedRoomIds([]);
      setIsDirectoryOptIn(false);
      setPickedPrcFile(null);
    }
  };

  const handleToggleDirectoryOptIn = (nextVal: boolean) => {
    setIsDirectoryOptIn(nextVal);
    if (nextVal && !verificationContact.trim()) {
      const candidate = email.trim() || phone.trim();
      if (candidate) setVerificationContact(candidate);
    }
    if (!nextVal && prcFieldError) {
      setPrcFieldError(validateStaffPrcField(prc, { role, isDirectoryOptIn: false }));
    }
  };

  const handleChangeFirstName = (val: string) => {
    setFirstName(val);
    if (firstNameError) setFirstNameError(validateStaffNameField(val, 'First name'));
    if (addError) setAddError(null);
    if (editError) setEditError(null);
  };

  const handleChangeLastName = (val: string) => {
    setLastName(val);
    if (lastNameError) setLastNameError(validateStaffNameField(val, 'Last name'));
    if (addError) setAddError(null);
    if (editError) setEditError(null);
  };

  const handleChangeEmail = (val: string) => {
    setEmail(val);
    if (editingStaff) {
      if (emailFieldError) {
        setEmailFieldError(
          validateStaffEmailField(val, {
            required: false,
            staffList: staff,
            excludeStaffId: editingStaff.id,
          }),
        );
      }
      if (editError) setEditError(null);
    } else {
      const dupErr = validateAddStaffDuplicateEmail(val, staff, inviteDeliveryMode);
      setEmailFieldError(
        dupErr ||
          (emailFieldError
            ? validateStaffEmailField(val, {
                required: inviteDeliveryMode === 'email' || inviteDeliveryMode === 'password',
                staffList: staff,
                inviteDeliveryMode,
                useAddMessage: true,
              })
            : null),
      );
      if (addError) setAddError(null);
    }
  };

  const handleBlurEmail = () => {
    if (editingStaff) {
      setEmailFieldError(
        validateStaffEmailField(email, {
          required: false,
          staffList: staff,
          excludeStaffId: editingStaff.id,
        }),
      );
    } else {
      setEmailFieldError(
        validateStaffEmailField(email, {
          required: inviteDeliveryMode === 'email' || inviteDeliveryMode === 'password',
          staffList: staff,
          inviteDeliveryMode,
          useAddMessage: true,
        }),
      );
    }
  };

  const handleChangePrc = (val: string) => {
    setPrc(val);
    if (prcFieldError) {
      setPrcFieldError(validateStaffPrcField(val, { role, isDirectoryOptIn }));
    }
    if (addError) setAddError(null);
    if (editError) setEditError(null);
  };

  const handleBlurPrc = () => {
    const activeRole = editingStaff && isEditingSelf ? editingStaff.role : role;
    setPrcFieldError(validateStaffPrcField(prc, { role: activeRole, isDirectoryOptIn }));
  };

  const handleChangeInviteDeliveryMode = (mode: InviteDeliveryMode) => {
    setInviteDeliveryMode(mode);
    setTempPasswordError(null);
    if (mode === 'none') {
      setEmailFieldError(null);
      setAddError(null);
    } else {
      setEmailFieldError(validateAddStaffDuplicateEmail(email, staff, mode));
    }
  };

  const handleChangeTemporaryPassword = (val: string) => {
    setTemporaryPassword(val);
    if (tempPasswordError) {
      setTempPasswordError(validateResetPasswordPolicy(val).passwordError);
    }
    if (addError) setAddError(null);
  };

  const handleBlurTemporaryPassword = () => {
    if (inviteDeliveryMode === 'password') {
      setTempPasswordError(validateResetPasswordPolicy(temporaryPassword).passwordError);
    }
  };

  const handlePickOrUploadPrcProof = async (targetStaffId?: string) => {
    const picked = await pickVerificationEvidenceFile();
    if (picked.canceled) return;
    if (picked.error || !picked.file) {
      notify.error(picked.error || 'Could not select PRC proof file.');
      return;
    }

    if (!targetStaffId) {
      setPickedPrcFile(picked.file);
      return;
    }

    const targetStaff =
      editingStaff?.id === targetStaffId
        ? editingStaff
        : staff.find((member) => member.id === targetStaffId);
    const isTargetClinician = Boolean(targetStaff && isClinicianRole(targetStaff.role));
    const isEditingTargetStaff = Boolean(editingStaff && editingStaff.id === targetStaffId);
    const prcChangedWhileVerified = Boolean(
      isEditingTargetStaff &&
        targetStaff?.publicVerificationStatus === 'Verified' &&
        hasVerifiedPrcCredentialEdits,
    );
    const isTargetStaffPending = Boolean(
      isTargetClinician &&
        targetStaff &&
        targetStaff.isDirectoryOptIn &&
        (targetStaff.publicVerificationStatus === 'PendingVerification' ||
          targetStaff.publicVerificationStatus === 'AwaitingConfirmation'),
    );
    const isTargetFacilityPending = Boolean(
      !isTargetStaffPending &&
        isTargetClinician &&
        targetStaff &&
        targetStaff.isDirectoryOptIn &&
        platformVerificationStatus === 'PendingReview' &&
        targetStaff.publicVerificationStatus &&
        targetStaff.publicVerificationStatus !== 'Unverified' &&
        targetStaff.publicVerificationStatus !== 'Rejected' &&
        targetStaff.publicVerificationStatus !== 'Expired' &&
        targetStaff.publicVerificationStatus !== 'Suspended' &&
        !prcChangedWhileVerified,
    );
    const shouldSyncPendingPrc = isTargetStaffPending || isTargetFacilityPending;
    const shouldStageProofForVerifiedEdit = Boolean(
      !shouldSyncPendingPrc &&
        isEditingTargetStaff &&
        targetStaff?.publicVerificationStatus === 'Verified',
    );

    setUploadingPrcProof(true);
    const [res, err] = await clinicService.uploadStaffPrcProof(
      targetStaffId,
      toEvidenceFormData(picked.file),
      undefined,
      shouldSyncPendingPrc
        ? { skipPendingVerificationSync: true }
        : shouldStageProofForVerifiedEdit
        ? { stageOnly: true }
        : undefined,
    );

    if (err || !res?.objectKey) {
      setUploadingPrcProof(false);
      const msg = err?.message || 'Could not upload PRC proof.';
      setEditError(msg);
      notify.error(msg);
      return;
    }

    setPrcEvidenceObjectKey(res.objectKey);
    setPickedPrcFile(picked.file);
    if (shouldStageProofForVerifiedEdit) {
      setUploadingPrcProof(false);
      notify.success('PRC proof ready. Save & Resubmit for Verification to submit.');
      return;
    }

    setEditingStaff((prev) =>
      prev && prev.id === targetStaffId ? { ...prev, prcEvidenceObjectKey: res.objectKey } : prev,
    );
    setStaff((prev) =>
      prev.map((member) =>
        member.id === targetStaffId ? { ...member, prcEvidenceObjectKey: res.objectKey } : member,
      ),
    );

    if (shouldSyncPendingPrc) {
      const [, syncErr] = isTargetStaffPending
        ? await clinicService.updatePendingStaffVerification(targetStaffId)
        : await clinicService.updatePendingDirectoryVerification();
      setUploadingPrcProof(false);
      if (syncErr) {
        if (isVerificationConflictError(syncErr)) {
          const conflictMsg =
            syncErr.message ||
            'Verification submission is no longer pending review. Refreshing status.';
          setEditError(conflictMsg);
          notify.error(conflictMsg);
          await refreshEditingStaffAfterConflict(targetStaffId);
          return;
        }
        const syncMsg =
          syncErr.message ||
          'PRC proof uploaded locally, but pending verification update failed.';
        setEditError(syncMsg);
        notify.error(syncMsg);
        return;
      }
      notify.success('PRC proof replaced and pending verification submission updated.');
      return;
    }

    setUploadingPrcProof(false);
    notify.success('PRC proof uploaded.');
  };

  const handleSaveEditStaff = async () => {
    if (!editingStaff) return;

    const fErr = validateStaffNameField(firstName, 'First name');
    const lErr = validateStaffNameField(lastName, 'Last name');
    setFirstNameError(fErr);
    setLastNameError(lErr);
    if (fErr || lErr) {
      setEditError('First and last name are required.');
      return;
    }

    const effectiveStaffRole: StaffRole = isEditingSelf ? editingStaff.role : role;

    if (isEditingSelf && role !== editingStaff.role) {
      setEditError('You cannot change or downgrade your own clinic role.');
      return;
    }

    if (isSoleActiveAdmin) {
      if (selectedRoleOption.name !== 'Clinic Administrator') {
        setEditError('Cannot change the role of the only active Clinic Administrator.');
        return;
      }
      if (!isActiveStaff) {
        setEditError('Cannot deactivate the only active Clinic Administrator.');
        return;
      }
    }

    const clinicianAllowed = isClinicianRole(effectiveStaffRole);
    const effectiveOptIn = clinicianAllowed
      ? !isEditingPendingInvite
        ? isDirectoryOptIn
        : Boolean(editingStaff.isDirectoryOptIn)
      : false;

    const prcErr = validateStaffPrcField(prc, {
      role: effectiveStaffRole,
      isDirectoryOptIn: effectiveOptIn,
    });
    setPrcFieldError(prcErr);
    if (effectiveStaffRole === 'Doctor' && !prc.trim()) {
      setEditError('PRC License Number is mandatory for Doctors.');
      return;
    }
    if (prcErr) {
      setEditError(prcErr);
      return;
    }

    if (!isEditingPendingInvite && effectiveOptIn) {
      const optInErr = validateClinicianDirectoryOptIn({
        role: effectiveStaffRole,
        prcLicenseNumber: prc,
        prcExpiryDate,
        prcEvidenceObjectKey,
        verificationContact,
      });
      if (optInErr) {
        setEditError(optInErr);
        return;
      }
    }

    const duplicateEditEmailError =
      validateStaffEmailNotInClinic(email, staff, editingStaff.id) ||
      validateStaffEmailField(email, {
        required: false,
        staffList: staff,
        excludeStaffId: editingStaff.id,
      });
    if (duplicateEditEmailError) {
      setEmailFieldError(duplicateEditEmailError);
      setEditError(duplicateEditEmailError);
      return;
    }

    setSavingEdit(true);
    setEditError(null);

    const effectiveRoleId = selectedRoleId || selectedRoleOption.id;
    const resolvedClinicRoleId = effectiveRoleId.startsWith('sys-') ? undefined : effectiveRoleId;
    const clinicRoleId = isEditingSelf ? editingStaff.clinicRoleId : resolvedClinicRoleId;

    const nextRoomIds = clinicianAllowed ? assignedRoomIds : [];
    const normalizedTitle = normalizeStaffTitle(title) || undefined;

    const needsVerificationSubmit =
      !isEditingPendingInvite &&
      effectiveOptIn &&
      (!editingStaff.publicVerificationStatus ||
        editingStaff.publicVerificationStatus === 'Unverified' ||
        editingStaff.publicVerificationStatus === 'Rejected' ||
        editingStaff.publicVerificationStatus === 'Expired' ||
        editingStaff.publicVerificationStatus === 'Suspended');
    const prcCredentialsChangedWhileVerified =
      !isEditingPendingInvite && effectiveOptIn && hasVerifiedPrcCredentialEdits;
    const isPractitionerPending =
      !isEditingPendingInvite &&
      effectiveOptIn &&
      (editingStaff.publicVerificationStatus === 'PendingVerification' ||
        editingStaff.publicVerificationStatus === 'AwaitingConfirmation');
    const isFacilityPendingForStaff =
      !isEditingPendingInvite &&
      effectiveOptIn &&
      !isPractitionerPending &&
      !needsVerificationSubmit &&
      !prcCredentialsChangedWhileVerified &&
      platformVerificationStatus === 'PendingReview';
    const shouldSyncPendingEdit =
      !isEditingPendingInvite && (isPractitionerPending || isFacilityPendingForStaff);

    const [updated, err] = await clinicService.updateStaff(editingStaff.id, {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      middleName: middleName.trim() || undefined,
      title: normalizedTitle,
      role: effectiveStaffRole,
      clinicRoleId: clinicRoleId || undefined,
      email: email.trim() || undefined,
      phoneNumber: phone.trim() || undefined,
      prcLicenseNumber:
        effectiveStaffRole === 'Doctor'
          ? prc.trim()
          : clinicianAllowed
          ? prc.trim() || undefined
          : undefined,
      ptrNumber: effectiveStaffRole === 'Doctor' ? ptr.trim() || undefined : undefined,
      s2LicenseNumber: effectiveStaffRole === 'Doctor' ? s2.trim() || undefined : undefined,
      philHealthPan: effectiveStaffRole === 'Doctor' ? pan.trim() || undefined : undefined,
      specialty: specialty.trim() || undefined,
      assignedRoomIds: nextRoomIds,
      isActive: isEditingSelf || isEditingPendingInvite ? editingStaff.isActive : isActiveStaff,
      signatureSpecimen: effectiveStaffRole === 'Doctor' ? signatureSpecimen : undefined,
      defaultSignatureMode: effectiveStaffRole === 'Doctor' ? defaultSignatureMode : undefined,
      isDirectoryOptIn: effectiveOptIn,
      prcExpiryDate: clinicianAllowed && prcExpiryDate.trim() ? prcExpiryDate.trim() : null,
      prcEvidenceObjectKey: clinicianAllowed ? prcEvidenceObjectKey ?? '' : '',
      verificationContact: clinicianAllowed ? verificationContact.trim() : '',
      publicBio: clinicianAllowed ? publicBio.trim() : '',
      ...(shouldSyncPendingEdit ? { skipPendingVerificationSync: true } : {}),
    });

    if (err || !updated) {
      setSavingEdit(false);
      setEditError(err?.message || 'Failed to update staff member.');
      return;
    }

    let finalUpdated = updated;

    if (shouldSyncPendingEdit) {
      const [syncedStaff, syncErr] = isPractitionerPending
        ? await clinicService.updatePendingStaffVerification(updated.id)
        : await clinicService.updatePendingDirectoryVerification();

      if (syncErr) {
        setSavingEdit(false);
        setStaff((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        setEditingStaff(updated);
        setInitialEditCredentials({
          prcLicenseNumber: updated.prcLicenseNumber || '',
          prcExpiryDate: updated.prcExpiryDate || '',
          prcEvidenceObjectKey: updated.prcEvidenceObjectKey || null,
        });
        setPickedPrcFile(null);
        if (isVerificationConflictError(syncErr)) {
          const conflictMsg =
            syncErr.message ||
            'Verification submission is no longer pending review. Refreshing status.';
          setEditError(conflictMsg);
          notify.error(conflictMsg);
          await refreshEditingStaffAfterConflict(updated.id, { includeRooms: true });
          return;
        }
        const syncMsg =
          syncErr.message || 'Staff details saved locally, but pending verification update failed.';
        setEditError(syncMsg);
        notify.error(syncMsg);
        return;
      }

      if (isPractitionerPending && syncedStaff && 'id' in syncedStaff) {
        finalUpdated = syncedStaff as StaffMember;
      }
    } else if (
      (needsVerificationSubmit || prcCredentialsChangedWhileVerified) &&
      updated.publicVerificationStatus !== 'PendingVerification' &&
      updated.publicVerificationStatus !== 'AwaitingConfirmation'
    ) {
      const [submitted, submitErr] = await clinicService.submitStaffVerification(updated.id);
      if (submitErr || !submitted) {
        setSavingEdit(false);
        setStaff((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        setEditingStaff(updated);
        setInitialEditCredentials({
          prcLicenseNumber: updated.prcLicenseNumber || '',
          prcExpiryDate: updated.prcExpiryDate || '',
          prcEvidenceObjectKey: updated.prcEvidenceObjectKey || null,
        });
        setPickedPrcFile(null);
        setEditError(submitErr?.message || 'Profile saved, but directory verification submission failed.');
        return;
      }
      finalUpdated = submitted;
    } else if (
      !isEditingPendingInvite &&
      !effectiveOptIn &&
      editingStaff.isDirectoryOptIn &&
      editingStaff.publicVerificationStatus &&
      editingStaff.publicVerificationStatus !== 'Unverified'
    ) {
      const [withdrawn] = await clinicService.withdrawStaffVerification(updated.id);
      if (withdrawn) finalUpdated = withdrawn;
    }

    setSavingEdit(false);
    setStaff((prev) => prev.map((s) => (s.id === finalUpdated.id ? finalUpdated : s)));
    closeEditModal();
    notify.success(
      shouldSyncPendingEdit
        ? `${finalUpdated.firstName} ${finalUpdated.lastName} saved and pending verification submission updated.`
        : prcCredentialsChangedWhileVerified
        ? `${finalUpdated.firstName} ${finalUpdated.lastName} saved and resubmitted for verification.`
        : needsVerificationSubmit
        ? `${finalUpdated.firstName} ${finalUpdated.lastName} saved and submitted for verification.`
        : `Staff member ${finalUpdated.firstName} ${finalUpdated.lastName} updated.`,
    );
    await Promise.all([onRefreshStaff(), refreshRooms(), refreshGlobalStaff()]);
  };

  const handleCreateStaff = async () => {
    const fErr = validateStaffNameField(firstName, 'First name');
    const lErr = validateStaffNameField(lastName, 'Last name');
    setFirstNameError(fErr);
    setLastNameError(lErr);
    if (fErr || lErr) {
      setAddError('First and last name are required.');
      return;
    }

    const clinicianAllowed = isClinicianRole(role);
    const effectiveOptIn = clinicianAllowed && isDirectoryOptIn;
    const prcErr = validateStaffPrcField(prc, { role, isDirectoryOptIn: effectiveOptIn });
    setPrcFieldError(prcErr);
    if (role === 'Doctor' && !prc.trim()) {
      setAddError('PRC License Number is mandatory for Doctors.');
      return;
    }
    if (prcErr) {
      setAddError(prcErr);
      return;
    }

    if (effectiveOptIn) {
      const optInErr = validateClinicianDirectoryOptIn({
        role,
        prcLicenseNumber: prc,
        prcExpiryDate,
        prcEvidenceObjectKey,
        hasPickedProofFile: Boolean(pickedPrcFile),
        verificationContact,
      });
      if (optInErr) {
        setAddError(optInErr);
        return;
      }
    }

    const preflightEmailError = validateStaffEmailField(email, {
      required: inviteDeliveryMode === 'email' || inviteDeliveryMode === 'password',
      staffList: staff,
      inviteDeliveryMode,
      useAddMessage: true,
    });
    if (preflightEmailError) {
      setEmailFieldError(preflightEmailError);
      setAddError(preflightEmailError);
      return;
    }

    if (inviteDeliveryMode === 'password') {
      const pwdErr = validateResetPasswordPolicy(temporaryPassword).passwordError;
      setTempPasswordError(pwdErr);
      if (pwdErr) {
        setAddError(pwdErr);
        return;
      }
    }

    let deliveryPayload: ReturnType<typeof buildStaffCreationPayload>;
    try {
      deliveryPayload = buildStaffCreationPayload(
        inviteDeliveryMode,
        inviteDeliveryMode === 'none' ? '' : email,
        temporaryPassword,
      );
    } catch (err: any) {
      setAddError(err.message || 'Invalid staff invitation settings.');
      return;
    }

    const duplicateAddEmailError =
      (deliveryPayload.email && findDuplicateStaffByEmail(deliveryPayload.email, staff)
        ? DUPLICATE_STAFF_EMAIL_ERROR
        : null) || validateStaffEmailNotInClinic(deliveryPayload.email, staff);
    if (duplicateAddEmailError) {
      setEmailFieldError(duplicateAddEmailError);
      setAddError(duplicateAddEmailError);
      return;
    }

    setAddingStaff(true);
    setAddError(null);

    const effectiveRoleId = selectedRoleId || selectedRoleOption.id;
    const clinicRoleId = effectiveRoleId.startsWith('sys-') ? undefined : effectiveRoleId;

    const [created, err] = await clinicService.createStaff({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      middleName: middleName.trim() || undefined,
      title: normalizeStaffTitle(title) || undefined,
      role,
      clinicRoleId: clinicRoleId || undefined,
      email: deliveryPayload.email,
      phoneNumber: phone.trim() || undefined,
      prcLicenseNumber:
        role === 'Doctor' ? prc.trim() : clinicianAllowed ? prc.trim() || undefined : undefined,
      ptrNumber: role === 'Doctor' ? ptr.trim() || undefined : undefined,
      s2LicenseNumber: role === 'Doctor' ? s2.trim() || undefined : undefined,
      philHealthPan: role === 'Doctor' ? pan.trim() || undefined : undefined,
      specialty: specialty.trim() || undefined,
      signatureSpecimen: role === 'Doctor' ? signatureSpecimen : undefined,
      defaultSignatureMode: role === 'Doctor' ? defaultSignatureMode : undefined,
      assignedRoomIds: clinicianAllowed && assignedRoomIds.length > 0 ? assignedRoomIds : undefined,
      initialPassword: deliveryPayload.initialPassword,
      sendInviteEmail: deliveryPayload.sendInviteEmail,
      isDirectoryOptIn: effectiveOptIn && Boolean(prcEvidenceObjectKey) && !pickedPrcFile,
      prcExpiryDate: clinicianAllowed && prcExpiryDate.trim() ? prcExpiryDate.trim() : undefined,
      prcEvidenceObjectKey: clinicianAllowed && prcEvidenceObjectKey ? prcEvidenceObjectKey : undefined,
      verificationContact:
        clinicianAllowed && verificationContact.trim() ? verificationContact.trim() : undefined,
      publicBio: clinicianAllowed && publicBio.trim() ? publicBio.trim() : undefined,
    });

    if (err || !created) {
      setAddingStaff(false);
      setAddError(err?.message || 'Failed to create staff member. Check facility seat limits.');
      return;
    }

    let finalCreated = created;
    if (effectiveOptIn) {
      if (pickedPrcFile) {
        const [uploadRes, uploadErr] = await clinicService.uploadStaffPrcProof(
          created.id,
          toEvidenceFormData(pickedPrcFile),
        );
        if (uploadErr || !uploadRes?.objectKey) {
          setAddingStaff(false);
          setStaff((prev) => [...prev, finalCreated]);
          setShowAddModal(false);
          await Promise.all([onStaffAdded(), refreshRooms(), refreshGlobalStaff()]);
          const msg =
            uploadErr?.message ||
            'Staff created, but PRC proof upload failed. Upload PRC proof to submit.';
          notify.error(msg);
          handleOpenEditModal(finalCreated, { prefillOptIn: true, initialError: msg });
          return;
        }
        finalCreated = { ...finalCreated, prcEvidenceObjectKey: uploadRes.objectKey };
      }

      const [submitted, submitErr] = await clinicService.submitStaffVerification(created.id);
      if (submitErr || !submitted) {
        setAddingStaff(false);
        setStaff((prev) => [...prev, finalCreated]);
        setShowAddModal(false);
        await Promise.all([onStaffAdded(), refreshRooms(), refreshGlobalStaff()]);
        const msg = submitErr?.message || 'Staff created, but verification submission failed.';
        notify.error(msg);
        handleOpenEditModal(finalCreated, { prefillOptIn: true, initialError: msg });
        return;
      }
      finalCreated = submitted;
    }

    setAddingStaff(false);
    setStaff((prev) => [...prev, finalCreated]);
    setShowAddModal(false);
    await Promise.all([onStaffAdded(), refreshRooms(), refreshGlobalStaff()]);

    if (inviteDeliveryMode === 'email' || inviteDeliveryMode === 'link') {
      const inviteUrl = buildInvitationUrl(finalCreated.invitationToken, finalCreated.inviteUrl);
      setInviteModal({
        visible: true,
        name: `${finalCreated.firstName} ${finalCreated.lastName}`.trim(),
        email: finalCreated.email || email.trim(),
        role: finalCreated.roleName || finalCreated.role,
        inviteUrl,
        sentEmail: inviteDeliveryMode === 'email',
      });
    } else if (inviteDeliveryMode === 'password' && temporaryPassword) {
      setCredentialsModal({
        visible: true,
        name: `${finalCreated.firstName} ${finalCreated.lastName}`.trim(),
        email: finalCreated.email || email.trim(),
        role: finalCreated.roleName || finalCreated.role,
        temporaryPassword,
      });
    } else {
      notify.success(
        effectiveOptIn
          ? `${finalCreated.firstName} ${finalCreated.lastName} added and submitted for verification.`
          : `Staff member ${finalCreated.firstName} ${finalCreated.lastName} added.`,
      );
    }
  };

  const handleOpenResetPassword = (s: StaffMember) => {
    const generated = generateRandomPassword();
    setResetModalStaff(s);
    setResetDeliveryMode('email');
    setCustomResetPassword(generated);
    setConfirmResetPassword(generated);
    setResetError(null);
  };

  const handleGenerateResetPassword = () => {
    const generated = generateRandomPassword();
    setCustomResetPassword(generated);
    setConfirmResetPassword(generated);
    setResetError(null);
  };

  const handleResetPassword = async () => {
    if (!resetModalStaff) return;

    const isLinkReset = resetDeliveryMode === 'email' || resetDeliveryMode === 'link';
    if (!isLinkReset) {
      const validation = validateResetPasswordPolicy(customResetPassword, confirmResetPassword);
      if (!validation.isValid) {
        setResetError(validation.passwordError || validation.confirmError || 'Invalid temporary password.');
        return;
      }
    }

    setResettingPassword(true);
    setResetError(null);

    const [result, err] = await clinicService.resetStaffPassword(
      resetModalStaff.id,
      isLinkReset ? undefined : customResetPassword.trim() || undefined,
      {
        sendResetEmail: resetDeliveryMode === 'email',
        generateResetLink: isLinkReset,
      },
    );

    setResettingPassword(false);

    if (err || !result) {
      setResetError(err?.message || 'Could not reset staff password.');
      return;
    }

    const targetStaff = resetModalStaff;
    setResetModalStaff(null);
    setCustomResetPassword('');
    setConfirmResetPassword('');

    const resetUrl = buildInvitationUrl(result.resetToken, result.resetUrl);

    setStaff((prev) =>
      prev.map((s) =>
        s.id === targetStaff.id
          ? {
              ...s,
              hasCredentials: true,
              mustChangePassword: true,
              invitationToken: result.resetToken ?? s.invitationToken,
              inviteUrl: resetUrl || s.inviteUrl,
            }
          : s,
      ),
    );

    if (isLinkReset) {
      setInviteModal({
        visible: true,
        name: result.staffName,
        email: result.email,
        role: targetStaff.roleName || targetStaff.role,
        inviteUrl: resetUrl,
        sentEmail: resetDeliveryMode === 'email',
        isPasswordReset: true,
      });
    } else {
      setCredentialsModal({
        visible: true,
        name: result.staffName,
        email: result.email,
        role: targetStaff.roleName || targetStaff.role,
        temporaryPassword: result.temporaryPassword,
      });
    }
  };

  const handleResendInvite = async (staffMember: StaffMember) => {
    const [updated, err] = await clinicService.resendStaffInvitation(staffMember.id, true);
    if (err || !updated) {
      notify.error(err?.message || 'Could not resend invitation email.');
      return;
    }
    setStaff((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    notify.success(`Invitation email resent to ${updated.email || staffMember.email}.`);
    await onRefreshStaff();
  };

  const handleRevokeInvite = (staffMember: StaffMember) => {
    const isPendingInvite = staffMember.status === 'Invited' && !staffMember.hasCredentials;
    if (!isPendingInvite && isSystemAdminStaff(staffMember) && activeSystemAdmins.length <= 1) {
      notify.error('Cannot revoke the only active Clinic Administrator.');
      return;
    }

    Alert.alert(
      isPendingInvite ? 'Revoke Invitation' : 'Revoke Facility Access',
      isPendingInvite
        ? `Are you sure you want to revoke the invitation for ${staffMember.firstName} ${staffMember.lastName}? The invitation link will be immediately invalidated.`
        : `Are you sure you want to revoke facility access for ${staffMember.firstName} ${staffMember.lastName}? Their status will be marked as Revoked and active sessions will be signed out.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Revoke',
          style: 'destructive',
          onPress: async () => {
            const [ok, err] = await clinicService.revokeStaffInvitation(staffMember.id);
            if (err || !ok) {
              notify.error(err?.message || 'Could not revoke staff access.');
              return;
            }
            setStaff((prev) =>
              prev.map((item) =>
                item.id === staffMember.id ? { ...item, status: 'Revoked', isActive: false } : item,
              ),
            );
            notify.success(
              isPendingInvite
                ? `Invitation for ${staffMember.firstName} ${staffMember.lastName} revoked.`
                : `Facility access for ${staffMember.firstName} ${staffMember.lastName} revoked.`,
            );
            await Promise.all([onRefreshStaff(), refreshGlobalStaff()]);
          },
        },
      ],
    );
  };

  const handleReinviteStaff = async (staffMember: StaffMember) => {
    const [updated, err] = await clinicService.reinviteStaffMember(staffMember.id, true);
    if (err || !updated) {
      notify.error(err?.message || 'Could not re-invite staff member.');
      return;
    }
    setStaff((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    notify.success(`Sent a new 7-day invitation to ${updated.email || staffMember.email}.`);

    const inviteUrl = buildInvitationUrl(updated.invitationToken, updated.inviteUrl);
    if (inviteUrl) {
      setInviteModal({
        visible: true,
        name: `${updated.firstName} ${updated.lastName}`.trim(),
        email: updated.email || staffMember.email,
        role: updated.roleName || updated.role,
        inviteUrl,
        sentEmail: true,
      });
    }
    await onRefreshStaff();
  };

  const handleRemoveStaff = (staffMember: StaffMember) => {
    Alert.alert(
      'Remove from Facility',
      `Are you sure you want to permanently remove ${staffMember.firstName} ${staffMember.lastName} from the facility staff directory?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            const [ok, err] = await clinicService.removeStaffMember(staffMember.id);
            if (err || !ok) {
              notify.error(err?.message || 'Could not remove staff member from facility.');
              return;
            }
            setStaff((prev) => prev.filter((item) => item.id !== staffMember.id));
            notify.success(`${staffMember.firstName} ${staffMember.lastName} removed from facility directory.`);
            await Promise.all([onRefreshStaff(), refreshGlobalStaff()]);
          },
        },
      ],
    );
  };

  const handleSuspendStaff = (staffMember: StaffMember) => {
    if (isSystemAdminStaff(staffMember) && activeSystemAdmins.length <= 1) {
      notify.error('Cannot suspend the only active Clinic Administrator.');
      return;
    }

    Alert.alert(
      'Suspend Staff Member',
      `Are you sure you want to suspend ${staffMember.firstName} ${staffMember.lastName}? They will immediately be signed out of all devices.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Suspend',
          style: 'destructive',
          onPress: async () => {
            const [updated, err] = await clinicService.suspendStaffMember(staffMember.id);
            if (err || !updated) {
              notify.error(err?.message || 'Could not suspend staff member.');
              return;
            }
            setStaff((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            notify.success(`${staffMember.firstName} ${staffMember.lastName} suspended.`);
            await Promise.all([onRefreshStaff(), refreshGlobalStaff()]);
          },
        },
      ],
    );
  };

  const handleReactivateStaff = async (staffMember: StaffMember) => {
    const [updated, err] = await clinicService.reactivateStaff(staffMember.id);
    if (err || !updated) {
      notify.error(err?.message || 'Could not reactivate staff member. Check facility seats and license.');
      return;
    }
    setStaff((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    notify.success(`${staffMember.firstName} ${staffMember.lastName} reactivated.`);
    await Promise.all([onRefreshStaff(), refreshGlobalStaff()]);
  };

  const handleRowSubmitVerification = async (staffMember: StaffMember) => {
    if (!isStaffRecordReadyForVerification(staffMember)) {
      handleOpenEditModal(staffMember, {
        prefillOptIn: true,
        initialError: 'Complete PRC license, PRC expiry date, PRC proof, and verification contact to submit.',
      });
      return;
    }
    setSubmittingVerificationId(staffMember.id);
    const [updated, err] = await clinicService.submitStaffVerification(staffMember.id);
    setSubmittingVerificationId(null);

    if (err || !updated) {
      notify.error(err?.message || 'Could not submit practitioner verification.');
      return;
    }

    setStaff((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    notify.success(`Submitted ${updated.firstName} ${updated.lastName} for directory verification.`);
    await Promise.all([onRefreshStaff(), refreshGlobalStaff()]);
  };

  const handleRowResubmitPrc = async (staffMember: StaffMember) => {
    if (staffMember.publicVerificationStatus === 'Expired' || !isStaffRecordReadyForVerification(staffMember)) {
      handleOpenEditModal(staffMember, {
        prefillOptIn: true,
        initialError:
          staffMember.publicVerificationReason ||
          'Update PRC expiry date or PRC proof document, then save and submit for verification.',
      });
      return;
    }
    setSubmittingVerificationId(staffMember.id);
    const [updated, err] = await clinicService.submitStaffVerification(staffMember.id);
    setSubmittingVerificationId(null);

    if (err || !updated) {
      notify.error(err?.message || 'Could not resubmit PRC verification.');
      return;
    }

    setStaff((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    notify.success(`Resubmitted ${updated.firstName} ${updated.lastName} for directory verification.`);
    await Promise.all([onRefreshStaff(), refreshGlobalStaff()]);
  };

  const handleRowWithdrawVerification = async (staffMember: StaffMember) => {
    setSubmittingVerificationId(staffMember.id);
    const [updated, err] = await clinicService.withdrawStaffVerification(staffMember.id);
    setSubmittingVerificationId(null);

    if (err || !updated) {
      notify.error(err?.message || 'Could not withdraw directory verification.');
      return;
    }

    setStaff((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    notify.success(`Directory verification withdrawn for ${updated.firstName} ${updated.lastName}.`);
    await Promise.all([onRefreshStaff(), refreshGlobalStaff()]);
  };

  const copyToClipboard = async (text: string, successMsg = 'Login credentials copied to clipboard!') => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      notify.success(successMsg);
    } else {
      notify.info('Select and copy from the screen.');
    }
  };

  const previewDoctorName = [normalizeStaffTitle(title), firstName.trim(), lastName.trim()]
    .filter(Boolean)
    .join(' ');

  const activeFormMode: 'add' | 'edit' | null = editingStaff
    ? 'edit'
    : showAddModal
    ? 'add'
    : null;

  const toolbarProps: StaffRosterToolbarProps = {
    isCompact,
    totalStaffCount: staff.length,
    filteredStaffCount: filteredStaff.length,
    searchQuery,
    onChangeSearchQuery: setSearchQuery,
    statusFilter,
    onChangeStatusFilter: setStatusFilter,
    statusCounts,
    roleFilter,
    onChangeRoleFilter: setRoleFilter,
    roleFilterOptions,
    hasActiveFilters,
    onClearFilters: handleClearFilters,
  };

  const rosterListProps: StaffRosterListProps = {
    filteredStaff,
    isCompact,
    submittingVerificationId,
    isSelf,
    onClearFilters: handleClearFilters,
    onOpenEdit: (member) => handleOpenEditModal(member),
    onSubmitVerification: handleRowSubmitVerification,
    onResubmitPrc: handleRowResubmitPrc,
    onWithdrawVerification: handleRowWithdrawVerification,
    onOpenRoster: (doctorId) => {
      setRosterDoctorId(doctorId);
      setRosterModalVisible(true);
    },
    onOpenStamp: setStampModalStaff,
    onCopyInvite: (inviteUrl) =>
      copyToClipboard(inviteUrl, 'Invitation link copied to clipboard!'),
    onResendInvite: handleResendInvite,
    onReinviteStaff: handleReinviteStaff,
    onOpenResetPassword: handleOpenResetPassword,
    onReactivateStaff: handleReactivateStaff,
    onSuspendStaff: handleSuspendStaff,
    onRevokeInvite: handleRevokeInvite,
    onRemoveStaff: handleRemoveStaff,
  };

  const formModalProps: StaffFormModalProps | null = activeFormMode
    ? {
        mode: activeFormMode,
        visible: true,
        onClose: () => {
          if (editingStaff) closeEditModal();
          else setShowAddModal(false);
        },
        staff,
        editingStaff,
        activeStaffCount,
        maxStaffSeats,
        platformVerificationStatus,
        submitting: activeFormMode === 'edit' ? savingEdit : addingStaff,
        formError: activeFormMode === 'edit' ? editError : addError,
        role,
        selectedRoleOption,
        systemRoleOptions,
        customRoleOptions,
        isEditingSelf,
        isEditingPendingInvite,
        isSoleActiveAdmin,
        onSelectArchetype: handleSelectArchetype,
        onSelectRole: handleSelectRole,
        title,
        onChangeTitle: setTitle,
        onBlurTitle: () => {},
        firstName,
        onChangeFirstName: handleChangeFirstName,
        onBlurFirstName: () => setFirstNameError(validateStaffNameField(firstName, 'First name')),
        firstNameError,
        middleName,
        onChangeMiddleName: setMiddleName,
        lastName,
        onChangeLastName: handleChangeLastName,
        onBlurLastName: () => setLastNameError(validateStaffNameField(lastName, 'Last name')),
        lastNameError,
        email,
        onChangeEmail: handleChangeEmail,
        onBlurEmail: handleBlurEmail,
        emailFieldError,
        phone,
        onChangePhone: setPhone,
        isActiveStaff,
        onToggleActiveStaff: () => {
          if (isEditingSelf || isSoleActiveAdmin) return;
          setIsActiveStaff((prev) => !prev);
        },
        inviteDeliveryMode,
        onChangeInviteDeliveryMode: handleChangeInviteDeliveryMode,
        temporaryPassword,
        onChangeTemporaryPassword: handleChangeTemporaryPassword,
        onBlurTemporaryPassword: handleBlurTemporaryPassword,
        tempPasswordError,
        onGenerateTemporaryPassword: () => {
          setTemporaryPassword(generateRandomPassword());
          setTempPasswordError(null);
        },
        prc,
        onChangePrc: handleChangePrc,
        onBlurPrc: handleBlurPrc,
        prcFieldError,
        duplicatePrcWarning,
        pan,
        onChangePan: setPan,
        ptr,
        onChangePtr: setPtr,
        s2,
        onChangeS2: setS2,
        specialty,
        onChangeSpecialty: setSpecialty,
        previewDoctorName,
        signatureSpecimen,
        defaultSignatureMode,
        onChangeSignatureMode: setDefaultSignatureMode,
        onOpenSignatureModal: () => setSignatureModalVisible(true),
        rooms,
        activeRoomsForRole,
        assignedRoomIds,
        onChangeAssignedRoomIds: setAssignedRoomIds,
        isDirectoryOptIn,
        hasVerifiedPrcCredentialEdits,
        prcExpiryDate,
        onChangePrcExpiryDate: setPrcExpiryDate,
        prcEvidenceObjectKey,
        pickedPrcFile,
        uploadingPrcProof,
        verificationContact,
        onChangeVerificationContact: setVerificationContact,
        publicBio,
        onChangePublicBio: setPublicBio,
        onToggleDirectoryOptIn: handleToggleDirectoryOptIn,
        onPickOrUploadPrcProof: handlePickOrUploadPrcProof,
        onSubmit: activeFormMode === 'edit' ? handleSaveEditStaff : handleCreateStaff,
      }
    : null;

  const auxiliaryModalsProps: StaffPasswordAndInviteModalsProps = {
    facilityName,
    resetModalStaff,
    resetDeliveryMode,
    onChangeResetDeliveryMode: setResetDeliveryMode,
    customResetPassword,
    onChangeCustomResetPassword: (val: string) => {
      setCustomResetPassword(val);
      if (resetError) setResetError(null);
    },
    confirmResetPassword,
    onChangeConfirmResetPassword: (val: string) => {
      setConfirmResetPassword(val);
      if (resetError) setResetError(null);
    },
    resetPasswordError: resetPasswordValidation.passwordError,
    resetConfirmError: resetPasswordValidation.confirmError,
    isResetSubmitDisabled,
    resettingPassword,
    resetError,
    onGenerateResetPassword: handleGenerateResetPassword,
    onSubmitResetPassword: handleResetPassword,
    onCloseResetModal: () => setResetModalStaff(null),
    inviteModal,
    onCloseInviteModal: () => setInviteModal(null),
    credentialsModal,
    onCloseCredentialsModal: () => setCredentialsModal(null),
    stampModalStaff,
    onCloseStampModal: () => setStampModalStaff(null),
    onCopyText: copyToClipboard,
  };

  return {
    isCompact,
    doctors,
    handleOpenAddModal,
    toolbarProps,
    rosterListProps,
    formModalProps,
    auxiliaryModalsProps,
    previewDoctorName,
    specialty,
    prc,
    ptr,
    s2,
    pan,
    signatureSpecimen,
    setSignatureSpecimen,
    defaultSignatureMode,
    setDefaultSignatureMode,
    signatureModalVisible,
    setSignatureModalVisible,
    rosterModalVisible,
    setRosterModalVisible,
    rosterDoctorId,
    setRosterDoctorId,
  };
}
