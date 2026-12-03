import { useState, useEffect, useCallback } from 'react';
import { notify } from '../../../utils/feedback';
import {
  clinicService,
  isVerificationConflictError,
  type ClinicSettingsRecord,
  type ClinicPublishingReadiness,
} from '../../../services/clinicService';
import {
  buildDohLtoSettingsPayload,
  type PickedEvidenceFile,
} from '../../../utils/directoryVerification';

export interface UseFacilityVerificationParams {
  settings: ClinicSettingsRecord | null;
  setSettings: React.Dispatch<React.SetStateAction<ClinicSettingsRecord | null>>;
  setReadiness: React.Dispatch<React.SetStateAction<ClinicPublishingReadiness | null>>;
  effectiveVerificationStatus: string;
  effectiveDohLtoExpiryDate: string | null;
  effectiveLtoProofKey: string | null;
  updateClinicSettings: (updated: ClinicSettingsRecord) => void;
  refreshClinic: () => Promise<void>;
  refreshReadiness: () => Promise<void>;
  refreshVerificationState: () => Promise<void>;
}

export function useFacilityVerification({
  settings,
  setSettings,
  setReadiness,
  effectiveVerificationStatus,
  effectiveDohLtoExpiryDate,
  effectiveLtoProofKey,
  updateClinicSettings,
  refreshClinic,
  refreshReadiness,
  refreshVerificationState,
}: UseFacilityVerificationParams) {
  const [publishingLoading, setPublishingLoading] = useState(false);
  const [withdrawingLoading, setWithdrawingLoading] = useState(false);
  const [pauseLoading, setPauseLoading] = useState(false);
  const [ltoSaving, setLtoSaving] = useState(false);
  const [ltoUploading, setLtoUploading] = useState(false);
  const [stagedLtoObjectKey, setStagedLtoObjectKey] = useState<string | null>(null);
  const [stagedLtoFile, setStagedLtoFile] = useState<PickedEvidenceFile | null>(null);
  const [pendingLtoSyncFailed, setPendingLtoSyncFailed] = useState(false);
  const [retryingPendingSync, setRetryingPendingSync] = useState(false);

  useEffect(() => {
    if (effectiveVerificationStatus !== 'Verified') {
      setStagedLtoObjectKey(null);
      setStagedLtoFile(null);
    }
  }, [effectiveVerificationStatus]);

  useEffect(() => {
    if (stagedLtoObjectKey && effectiveLtoProofKey === stagedLtoObjectKey) {
      setStagedLtoObjectKey(null);
      setStagedLtoFile(null);
    }
  }, [effectiveLtoProofKey, stagedLtoObjectKey]);

  useEffect(() => {
    if (effectiveVerificationStatus !== 'PendingReview') {
      setPendingLtoSyncFailed(false);
    }
  }, [effectiveVerificationStatus]);

  const handleStagedLtoProofChange = useCallback(
    (nextKey: string | null, nextFile: PickedEvidenceFile | null) => {
      setStagedLtoObjectKey(nextKey);
      setStagedLtoFile(nextFile);
    },
    [],
  );

  const handleSaveDohLto = async (
    dohLto: string,
    dohLtoExpiryDate?: string | null,
    ltoEvidenceObjectKey?: string | null,
  ) => {
    const wasVerifiedFacility = effectiveVerificationStatus === 'Verified';
    const isPendingFacility = effectiveVerificationStatus === 'PendingReview';
    const payload = buildDohLtoSettingsPayload({
      dohLto,
      dohLtoExpiryDate: dohLtoExpiryDate ?? '',
      previousDohLtoExpiryDate: effectiveDohLtoExpiryDate,
      ltoEvidenceObjectKey,
      skipPendingVerificationSync: isPendingFacility,
    });

    setLtoSaving(true);
    const [saved, err] = await clinicService.updateSettings(payload);
    if (err || !saved) {
      setLtoSaving(false);
      notify.error(err?.message || 'Could not save DOH LTO details.');
      return false;
    }
    setSettings(saved);
    updateClinicSettings(saved);
    setReadiness((prev) =>
      prev
        ? {
            ...prev,
            letterheadDohLto: saved.letterheadDohLto ?? prev.letterheadDohLto,
            dohLtoExpiryDate: saved.dohLtoExpiryDate ?? null,
            ltoEvidenceObjectKey: saved.ltoEvidenceObjectKey ?? prev.ltoEvidenceObjectKey,
            platformVerificationStatus:
              saved.platformVerificationStatus ?? prev.platformVerificationStatus,
            lastVerificationSubmittedAtUtc:
              saved.lastVerificationSubmittedAtUtc ?? prev.lastVerificationSubmittedAtUtc,
            verificationRejectionReason:
              saved.verificationRejectionReason ?? prev.verificationRejectionReason,
          }
        : prev,
    );

    if (isPendingFacility) {
      const [, syncErr] = await clinicService.updatePendingDirectoryVerification();
      setLtoSaving(false);
      if (syncErr) {
        if (isVerificationConflictError(syncErr)) {
          setPendingLtoSyncFailed(false);
          notify.error(
            syncErr.message ||
              'Verification submission is no longer pending review. Refreshing status.',
          );
          await refreshVerificationState();
          return false;
        }
        setPendingLtoSyncFailed(true);
        notify.error(
          syncErr.message ||
            'DOH LTO saved locally, but pending verification update failed.',
        );
        await refreshReadiness();
        return false;
      }
      setPendingLtoSyncFailed(false);
      await refreshReadiness();
      notify.success('DOH LTO details saved and pending verification submission updated.');
      return true;
    }

    setLtoSaving(false);
    if (wasVerifiedFacility && saved.platformVerificationStatus === 'PendingReview') {
      setStagedLtoObjectKey(null);
      setStagedLtoFile(null);
      await refreshVerificationState();
      notify.success('DOH LTO details saved and resubmitted for verification.');
      return true;
    }

    await refreshReadiness();
    notify.success('DOH LTO details saved.');
    return true;
  };

  const handleUploadLtoProof = async (
    formData: FormData,
    options?: { stageOnly?: boolean },
  ) => {
    const isPendingFacility = effectiveVerificationStatus === 'PendingReview';
    const isStageOnly = options?.stageOnly === true;
    setLtoUploading(true);
    const [res, err] = await clinicService.uploadLtoProof(
      formData,
      undefined,
      isPendingFacility
        ? { skipPendingVerificationSync: true }
        : isStageOnly
        ? { stageOnly: true }
        : undefined,
    );
    if (err || !res?.objectKey) {
      setLtoUploading(false);
      notify.error(err?.message || 'Could not upload DOH LTO proof.');
      return false;
    }

    if (isStageOnly) {
      setLtoUploading(false);
      return res.objectKey;
    }

    setSettings((prev) => (prev ? { ...prev, ltoEvidenceObjectKey: res.objectKey } : prev));

    if (isPendingFacility) {
      const [, syncErr] = await clinicService.updatePendingDirectoryVerification();
      setLtoUploading(false);
      if (syncErr) {
        if (isVerificationConflictError(syncErr)) {
          setPendingLtoSyncFailed(false);
          notify.error(
            syncErr.message ||
              'Verification submission is no longer pending review. Refreshing status.',
          );
          await refreshVerificationState();
          return false;
        }
        setPendingLtoSyncFailed(true);
        notify.error(
          syncErr.message ||
            'DOH LTO proof uploaded locally, but pending verification update failed.',
        );
        await refreshReadiness();
        return false;
      }
      setPendingLtoSyncFailed(false);
      await refreshReadiness();
      notify.success('DOH LTO proof uploaded and pending verification submission updated.');
      return true;
    }

    setLtoUploading(false);
    await refreshReadiness();
    notify.success('DOH LTO proof uploaded.');
    return true;
  };

  const handleRetryPendingVerificationSync = async () => {
    setRetryingPendingSync(true);
    const [, syncErr] = await clinicService.updatePendingDirectoryVerification();
    setRetryingPendingSync(false);
    if (syncErr) {
      if (isVerificationConflictError(syncErr)) {
        setPendingLtoSyncFailed(false);
        notify.error(
          syncErr.message ||
            'Verification submission is no longer pending review. Refreshing status.',
        );
        await refreshVerificationState();
        return false;
      }
      notify.error(
        syncErr.message || 'Pending verification sync failed. Please try again.',
      );
      return false;
    }

    setPendingLtoSyncFailed(false);
    await refreshReadiness();
    notify.success('Pending verification submission updated.');
    return true;
  };

  const handleSubmitVerification = async () => {
    if (!settings) return;
    setPublishingLoading(true);
    const [result, err] = await clinicService.publishToDirectory(true);
    setPublishingLoading(false);

    if (err || !result?.success) {
      notify.error(err?.message || result?.message || 'Failed to submit facility for directory verification.');
      return;
    }

    const nextStatus = result.platformVerificationStatus ?? 'PendingReview';
    setSettings((prev) =>
      prev
        ? {
            ...prev,
            isDirectoryPublished: result.isPublished,
            platformVerificationStatus: nextStatus,
            verificationRejectionReason: null,
          }
        : null,
    );
    await refreshReadiness();
    notify.success(result.message || 'Clinic verification request submitted.');
  };

  const handleWithdrawVerification = async () => {
    if (!settings) return;
    setWithdrawingLoading(true);
    const [result, err] = await clinicService.withdrawDirectoryPublishing();
    setWithdrawingLoading(false);

    if (err || !result?.success) {
      notify.error(err?.message || result?.message || 'Failed to withdraw verification submission.');
      return;
    }

    setSettings((prev) =>
      prev
        ? {
            ...prev,
            isDirectoryPublished: false,
            platformVerificationStatus: result.platformVerificationStatus ?? 'Unverified',
            verificationRejectionReason: null,
          }
        : null,
    );
    await refreshReadiness();
    notify.success(result.message || 'Verification submission withdrawn.');
  };

  const handleTogglePublishDirectory = async (nextValue: boolean) => {
    if (!settings) return;
    const prevPublished = settings.isDirectoryPublished ?? false;
    setSettings((prev) => (prev ? { ...prev, isDirectoryPublished: nextValue } : null));
    setPublishingLoading(true);

    const [result, err] = await clinicService.publishToDirectory(nextValue);
    setPublishingLoading(false);

    if (err || !result?.success) {
      setSettings((prev) => (prev ? { ...prev, isDirectoryPublished: prevPublished } : null));
      notify.error(err?.message || result?.message || 'Failed to update patient directory status.');
      return;
    }

    const updatedPublishedSettings =
      (result as any).settings ??
      (settings ? { ...settings, isDirectoryPublished: result.isPublished } : null);
    if (updatedPublishedSettings) {
      const nextSettings = {
        ...updatedPublishedSettings,
        platformVerificationStatus:
          result.platformVerificationStatus ?? updatedPublishedSettings.platformVerificationStatus,
      };
      setSettings(nextSettings);
      updateClinicSettings(nextSettings);
      void refreshClinic();
    } else {
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              isDirectoryPublished: result.isPublished,
              platformVerificationStatus:
                result.platformVerificationStatus ?? prev.platformVerificationStatus,
            }
          : null,
      );
      void refreshClinic();
    }
    await refreshReadiness();
    notify.success(
      result.message ||
        (result.isPublished
          ? 'Facility is now published to the Patient App directory.'
          : 'Facility has been unpublished from the Patient App directory.'),
    );
  };

  const handleToggleBookingPause = async (nextValue: boolean) => {
    if (!settings) return;
    const prevPaused = settings.isOnlineBookingPaused ?? false;
    setSettings((prev) => (prev ? { ...prev, isOnlineBookingPaused: nextValue } : null));
    setPauseLoading(true);

    const [result, err] = await clinicService.toggleBookingPause(nextValue);
    setPauseLoading(false);

    if (err || !result?.success) {
      setSettings((prev) => (prev ? { ...prev, isOnlineBookingPaused: prevPaused } : null));
      notify.error(err?.message || result?.message || 'Failed to update booking pause status.');
      return;
    }

    const updatedPausedSettings =
      (result as any).settings ??
      (settings ? { ...settings, isOnlineBookingPaused: result.isPaused } : null);
    if (updatedPausedSettings) {
      setSettings(updatedPausedSettings);
      updateClinicSettings(updatedPausedSettings);
      void refreshClinic();
    } else {
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              isOnlineBookingPaused: result.isPaused,
            }
          : null,
      );
      void refreshClinic();
    }
    await refreshReadiness();
    notify.success(
      result.isPaused
        ? 'Online patient bookings are now paused.'
        : 'Online patient bookings are now active.',
    );
  };

  return {
    publishingLoading,
    withdrawingLoading,
    pauseLoading,
    ltoSaving,
    ltoUploading,
    stagedLtoObjectKey,
    stagedLtoFile,
    pendingLtoSyncFailed,
    retryingPendingSync,
    handleStagedLtoProofChange,
    handleSaveDohLto,
    handleUploadLtoProof,
    handleRetryPendingVerificationSync,
    handleSubmitVerification,
    handleWithdrawVerification,
    handleTogglePublishDirectory,
    handleToggleBookingPause,
  };
}
