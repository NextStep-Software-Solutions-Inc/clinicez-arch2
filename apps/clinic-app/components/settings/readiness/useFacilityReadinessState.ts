import { useCallback, useEffect, useMemo, useState } from 'react';
import { validateDateString } from '../../ui/ValidatedDateInput';
import { subscribeActiveTheme } from '../../../constants/theme';
import { notify } from '../../../utils/feedback';
import {
  hasRegulatedLtoCredentialsChanged,
  pickVerificationEvidenceFile,
  resolveFacilityVerificationBadge,
  toEvidenceFormData,
  type PickedEvidenceFile,
} from '../../../utils/directoryVerification';
import {
  clinicService,
  type ClinicRole,
  type ClinicServiceItem,
  type FacilityLicenseStatus,
  type PlatformVerificationStatus,
  type StaffMember,
} from '../../../services/clinicService';
import type { ReadinessCheckItem, SettingsTabKey } from '../types';
import {
  buildReadinessChecks,
  isLtoExpiryPast,
  validateDohLtoNumber,
} from './buildReadinessChecks';

export interface FacilityReadinessTabProps {
  license: FacilityLicenseStatus | null;
  clinicName: string;
  letterheadAddress: string;
  letterheadContact: string;
  accreditationNumber: string;
  isPhilHealthConfigured?: boolean;
  operatingHours?: string;
  staff: StaffMember[];
  services: ClinicServiceItem[];
  roles: ClinicRole[];
  isDirectoryPublished?: boolean;
  isOnlineBookingPaused?: boolean;
  isWorkspaceEligible?: boolean;
  platformVerificationStatus?: PlatformVerificationStatus;
  verificationRejectionReason?: string | null;
  lastVerificationSubmittedAtUtc?: string | null;
  letterheadDohLto?: string | null;
  dohLtoExpiryDate?: string | null;
  ltoEvidenceObjectKey?: string | null;
  optedInCliniciansCount?: number;
  optedInCliniciansReadyCount?: number;
  onSaveDohLto?: (
    dohLto: string,
    dohLtoExpiryDate?: string | null,
    ltoEvidenceObjectKey?: string | null,
  ) => Promise<boolean | void> | boolean | void;
  onUploadLtoProof?: (
    file: FormData,
    options?: { stageOnly?: boolean },
  ) =>
    | Promise<boolean | string | { objectKey?: string } | void>
    | boolean
    | string
    | { objectKey?: string }
    | void;
  stagedLtoObjectKey?: string | null;
  stagedLtoFile?: PickedEvidenceFile | null;
  onStagedLtoProofChange?: (stagedKey: string | null, stagedFile: PickedEvidenceFile | null) => void;
  hasPendingLtoSyncError?: boolean;
  onRetryPendingVerificationSync?: () => Promise<boolean | void> | boolean | void;
  isRetryingPendingSync?: boolean;
  onSubmitVerification?: () => Promise<void> | void;
  onWithdrawVerification?: () => Promise<void> | void;
  onTogglePublishDirectory?: (nextPublished: boolean) => Promise<void> | void;
  onToggleBookingPause?: (nextPaused: boolean) => Promise<void> | void;
  isLtoSaving?: boolean;
  isLtoUploading?: boolean;
  isWithdrawingVerification?: boolean;
  isPublishingMutating?: boolean;
  isBookingPauseMutating?: boolean;
  onNavigateTab: (tab: SettingsTabKey) => void;
  onOpenAddStaff: () => void;
  onOpenAddService: () => void;
  onOpenLicenseModal: () => void;
  showSkeletons?: boolean;
}

export function useFacilityReadinessState({
  license,
  clinicName,
  letterheadAddress,
  letterheadContact,
  accreditationNumber,
  isPhilHealthConfigured = false,
  operatingHours = '',
  staff,
  services,
  isDirectoryPublished = false,
  isOnlineBookingPaused = false,
  isWorkspaceEligible = true,
  platformVerificationStatus = 'Unverified',
  verificationRejectionReason = null,
  lastVerificationSubmittedAtUtc = null,
  letterheadDohLto = '',
  dohLtoExpiryDate = '',
  ltoEvidenceObjectKey = null,
  optedInCliniciansCount,
  optedInCliniciansReadyCount,
  onSaveDohLto,
  onUploadLtoProof,
  stagedLtoObjectKey: stagedLtoObjectKeyProp,
  stagedLtoFile: stagedLtoFileProp,
  onStagedLtoProofChange,
  hasPendingLtoSyncError = false,
  onRetryPendingVerificationSync,
  isRetryingPendingSync = false,
  onSubmitVerification,
  onWithdrawVerification,
  onTogglePublishDirectory,
  onToggleBookingPause,
  isLtoSaving,
  isLtoUploading,
  isWithdrawingVerification,
  isPublishingMutating,
  isBookingPauseMutating,
  onNavigateTab,
  onOpenAddStaff,
  onOpenAddService,
  onOpenLicenseModal,
}: FacilityReadinessTabProps) {
  const [, setThemeTick] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeTick((t) => t + 1)), []);

  const [localPublishingLoading, setLocalPublishingLoading] = useState(false);
  const [localPauseLoading, setLocalPauseLoading] = useState(false);
  const [localWithdrawLoading, setLocalWithdrawLoading] = useState(false);
  const [localLtoSaving, setLocalLtoSaving] = useState(false);
  const [localLtoUploading, setLocalLtoUploading] = useState(false);
  const [localLtoFile, setLocalLtoFile] = useState<PickedEvidenceFile | null>(null);
  const [localStagedLtoObjectKey, setLocalStagedLtoObjectKey] = useState<string | null>(null);
  const [ltoInput, setLtoInput] = useState(letterheadDohLto ?? '');
  const [ltoExpiryInput, setLtoExpiryInput] = useState(dohLtoExpiryDate ?? '');

  const isControlledStagedLto = stagedLtoObjectKeyProp !== undefined || Boolean(onStagedLtoProofChange);
  const stagedLtoObjectKey = isControlledStagedLto ? (stagedLtoObjectKeyProp ?? null) : localStagedLtoObjectKey;
  const effectiveLocalLtoFile = isControlledStagedLto ? (stagedLtoFileProp ?? localLtoFile) : localLtoFile;

  const setStagedProofState = useCallback(
    (nextKey: string | null, nextFile: PickedEvidenceFile | null) => {
      if (onStagedLtoProofChange) {
        onStagedLtoProofChange(nextKey, nextFile);
      } else {
        setLocalStagedLtoObjectKey(nextKey);
      }
      setLocalLtoFile(nextFile);
    },
    [onStagedLtoProofChange],
  );

  const fetchLtoProofBlob = useMemo(
    () => (ltoEvidenceObjectKey ? () => clinicService.fetchLtoProofBlob() : undefined),
    [ltoEvidenceObjectKey],
  );

  useEffect(() => { setLtoInput(letterheadDohLto ?? ''); }, [letterheadDohLto]);
  useEffect(() => { setLtoExpiryInput(dohLtoExpiryDate ?? ''); }, [dohLtoExpiryDate]);
  useEffect(() => {
    if (platformVerificationStatus !== 'Verified' && stagedLtoObjectKey) setStagedProofState(null, null);
  }, [platformVerificationStatus, stagedLtoObjectKey, setStagedProofState]);
  useEffect(() => {
    if (stagedLtoObjectKey && ltoEvidenceObjectKey === stagedLtoObjectKey) setStagedProofState(null, null);
  }, [ltoEvidenceObjectKey, stagedLtoObjectKey, setStagedProofState]);

  const publishingLoading = isPublishingMutating ?? localPublishingLoading;
  const pauseLoading = isBookingPauseMutating ?? localPauseLoading;
  const withdrawLoading = isWithdrawingVerification ?? localWithdrawLoading;
  const savingLto = isLtoSaving ?? localLtoSaving;
  const uploadingLto = isLtoUploading ?? localLtoUploading;

  const checkResult = buildReadinessChecks({
    license,
    clinicName,
    letterheadAddress,
    letterheadContact,
    accreditationNumber,
    isPhilHealthConfigured,
    operatingHours,
    letterheadDohLto: letterheadDohLto ?? '',
    dohLtoExpiryDate: dohLtoExpiryDate ?? '',
    ltoEvidenceObjectKey,
    staff,
    services,
  });

  const canPublish = Boolean(isWorkspaceEligible && checkResult.isFacilityReady);
  const verificationBadge = resolveFacilityVerificationBadge(platformVerificationStatus);
  const isVerified = platformVerificationStatus === 'Verified';
  const isPendingReview = platformVerificationStatus === 'PendingReview';
  const isRejectedOrSuspended = platformVerificationStatus === 'Rejected' || platformVerificationStatus === 'Suspended';
  const isUnverified = !platformVerificationStatus || platformVerificationStatus === 'Unverified';
  const isPublishedLive = isVerified && isDirectoryPublished;

  const trimmedLtoExpiry = ltoExpiryInput.trim();
  const ltoNumberError = validateDohLtoNumber(ltoInput) ?? undefined;
  const ltoExpiryValidation = trimmedLtoExpiry ? validateDateString(trimmedLtoExpiry, { boundaryMode: 'any' }) : null;
  const ltoExpiryError =
    ltoExpiryValidation && !ltoExpiryValidation.isValid
      ? ltoExpiryValidation.errorMessage || 'Enter a valid DOH LTO expiry date (YYYY-MM-DD).'
      : undefined;
  const isLtoExpired = !ltoExpiryError && isLtoExpiryPast(trimmedLtoExpiry);
  const ltoDraftDirty =
    ltoInput.trim() !== checkResult.savedDohLto || trimmedLtoExpiry !== checkResult.savedDohLtoExpiry;
  const hasStagedLtoProof = Boolean(stagedLtoObjectKey || (isVerified && effectiveLocalLtoFile));
  const effectiveLtoProofKey = stagedLtoObjectKey ?? ltoEvidenceObjectKey;
  const hasVerifiedLtoCredentialEdits =
    isVerified &&
    hasRegulatedLtoCredentialsChanged({
      previousDohLtoNumber: checkResult.savedDohLto,
      nextDohLtoNumber: ltoInput,
      previousDohLtoExpiryDate: checkResult.savedDohLtoExpiry,
      nextDohLtoExpiryDate: trimmedLtoExpiry,
      previousLtoEvidenceObjectKey: ltoEvidenceObjectKey,
      nextLtoEvidenceObjectKey: effectiveLtoProofKey,
      hasPickedProofFile: hasStagedLtoProof,
    });
  const canSaveLto =
    (ltoDraftDirty || hasStagedLtoProof) && !savingLto && !uploadingLto && !ltoExpiryError && !ltoNumberError;

  const handlePickAndUploadLtoProof = async () => {
    if (!onUploadLtoProof) {
      onNavigateTab('documents');
      return;
    }
    const picked = await pickVerificationEvidenceFile();
    if (picked.canceled) return;
    if (picked.error || !picked.file) {
      notify.error(picked.error || 'Could not select DOH LTO proof file.');
      return;
    }
    setLocalLtoUploading(true);
    try {
      const uploadResult = await onUploadLtoProof(
        toEvidenceFormData(picked.file),
        isVerified ? { stageOnly: true } : undefined,
      );
      if (uploadResult === false) return;
      if (isVerified) {
        const stagedKey =
          typeof uploadResult === 'string'
            ? uploadResult
            : uploadResult && typeof uploadResult === 'object' && typeof uploadResult.objectKey === 'string'
            ? uploadResult.objectKey
            : null;
        setStagedProofState(stagedKey, picked.file);
        notify.success('DOH LTO proof ready. Save LTO & Resubmit for Verification to submit.');
        return;
      }
      setLocalLtoFile(picked.file);
    } finally {
      setLocalLtoUploading(false);
    }
  };

  const handleSaveDohLto = async () => {
    if (!onSaveDohLto) return;
    if (ltoNumberError) { notify.error(ltoNumberError); return; }
    if (ltoExpiryError) { notify.error(ltoExpiryError); return; }
    setLocalLtoSaving(true);
    try {
      const ok = await onSaveDohLto(ltoInput.trim(), trimmedLtoExpiry || null, stagedLtoObjectKey ?? undefined);
      if (ok !== false) setStagedProofState(null, null);
    } finally {
      setLocalLtoSaving(false);
    }
  };

  const handleAction = (check: ReadinessCheckItem) => {
    if (check.id === 'doctor' || check.id === 'frontdesk') onOpenAddStaff();
    else if (check.id === 'catalog') onOpenAddService();
    else if (check.id === 'license') onOpenLicenseModal();
    else if (check.id === 'dohLto') void handlePickAndUploadLtoProof();
    else if (check.actionTab) onNavigateTab(check.actionTab);
  };

  const handleSubmitVerification = async () => {
    if (ltoNumberError) { notify.error(ltoNumberError); return; }
    if (ltoExpiryError) { notify.error(ltoExpiryError); return; }
    setLocalPublishingLoading(true);
    try {
      if (ltoDraftDirty && onSaveDohLto) {
        const savedOk = await onSaveDohLto(ltoInput.trim(), trimmedLtoExpiry || null);
        if (savedOk === false) return;
      }
      if (onSubmitVerification) await onSubmitVerification();
      else if (onTogglePublishDirectory) await onTogglePublishDirectory(true);
    } finally {
      setLocalPublishingLoading(false);
    }
  };

  const handleWithdrawVerification = async () => {
    if (!onWithdrawVerification) return;
    setLocalWithdrawLoading(true);
    try { await onWithdrawVerification(); } finally { setLocalWithdrawLoading(false); }
  };

  const handlePublishToggle = async (nextVal: boolean) => {
    if (!onTogglePublishDirectory) return;
    setLocalPublishingLoading(true);
    try { await onTogglePublishDirectory(nextVal); } finally { setLocalPublishingLoading(false); }
  };

  const handleBookingPauseToggle = async (nextVal: boolean) => {
    if (!onToggleBookingPause) return;
    setLocalPauseLoading(true);
    try { await onToggleBookingPause(nextVal); } finally { setLocalPauseLoading(false); }
  };

  return {
    verificationBadge,
    heroProps: {
      isFacilityReady: checkResult.isFacilityReady,
      passedMandatory: checkResult.passedMandatory,
      totalMandatory: checkResult.mandatoryChecks.length,
      readinessPercent: checkResult.readinessPercent,
    },
    checklistProps: {
      checks: checkResult.checks,
      uploadingLto,
      onAction: handleAction,
    },
    bannersProps: {
      isWorkspaceEligible,
      isRejectedOrSuspended,
      verificationRejectionReason,
    },
    ltoSectionProps: {
      ltoInput,
      onChangeLtoInput: setLtoInput,
      ltoNumberError,
      ltoExpiryInput,
      onChangeLtoExpiryInput: setLtoExpiryInput,
      isLtoExpired,
      savedDohLto: checkResult.savedDohLto,
      hasLtoProof: checkResult.hasLtoProof,
      hasDohLtoOrProof: checkResult.hasDohLtoOrProof,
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
      canSaveAction: Boolean(onSaveDohLto),
      onSaveDohLto: handleSaveDohLto,
      onPickAndUploadLtoProof: handlePickAndUploadLtoProof,
      onDiscardStagedLtoProof: () => setStagedProofState(null, null),
      onRetryPendingVerificationSync,
    },
    publishingControlsProps: {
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
      verificationRejectionReason,
      lastVerificationSubmittedAtUtc,
      optedInCliniciansCount,
      optedInCliniciansReadyCount,
      publishingLoading,
      pauseLoading,
      withdrawLoading,
      savingLto,
      uploadingLto,
      onPublishToggle: handlePublishToggle,
      onBookingPauseToggle: handleBookingPauseToggle,
      onSubmitVerification: handleSubmitVerification,
      onWithdrawVerification: handleWithdrawVerification,
    },
  };
}
