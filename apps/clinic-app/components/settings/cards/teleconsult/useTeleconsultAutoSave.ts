import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  clinicService,
  type ClinicSettingsRecord,
  type TeleconsultRecordingPolicy,
  type TeleconsultPaymentPolicy,
} from '../../../../services/clinicService';
import { useClinic } from '../../../../context/ClinicContext';
import { notify } from '../../../../utils/feedback';
import { normalizeTeleconsultPaymentPolicy } from '../../../../utils/teleconsultPolicy';
import {
  validateTeleconsultFee,
  validateTeleconsultRetentionDays,
} from './teleconsultSettingsConfig';

export type TeleconsultAutoSaveStatus =
  | 'idle'
  | 'pending'
  | 'saving'
  | 'saved'
  | 'error'
  | 'invalid';

interface TeleconsultSnapshot {
  enableTeleconsultation: boolean;
  recordingPolicy: TeleconsultRecordingPolicy;
  retentionDays: number;
  consentRequired: boolean;
  defaultPolicy: TeleconsultPaymentPolicy;
  defaultFee: number;
}

const DEFAULT_RETENTION_DAYS = 30;
const DEFAULT_CONSULT_FEE = 500;

function serializeSnapshot(snapshot: TeleconsultSnapshot): string {
  return JSON.stringify(snapshot);
}

export interface UseTeleconsultAutoSaveParams {
  settings?: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
}

export function useTeleconsultAutoSave({
  settings,
  onSettingsUpdated,
}: UseTeleconsultAutoSaveParams) {
  const { refresh: refreshClinic } = useClinic();

  const [enableTeleconsultation, setEnableTeleconsultation] = useState<boolean>(
    () => settings?.enableTeleconsultation ?? false
  );
  const [recordingPolicy, setRecordingPolicy] = useState<TeleconsultRecordingPolicy>(
    () =>
      (settings?.teleconsultRecordingPolicy as TeleconsultRecordingPolicy) ||
      'WorkspaceVaultOnly'
  );
  const [retentionDaysInput, setRetentionDaysInput] = useState<string>(() =>
    String(settings?.teleconsultRecordingRetentionDays ?? DEFAULT_RETENTION_DAYS)
  );
  const [consentRequired, setConsentRequired] = useState<boolean>(
    () => settings?.teleconsultRecordingConsentRequired ?? true
  );
  const [defaultPolicy, setDefaultPolicy] = useState<TeleconsultPaymentPolicy>(
    () => normalizeTeleconsultPaymentPolicy(settings?.teleconsultPaymentPolicy)
  );
  const [defaultFeeInput, setDefaultFeeInput] = useState<string>(() =>
    String(settings?.teleconsultDefaultFee ?? DEFAULT_CONSULT_FEE)
  );

  const [saving, setSaving] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] =
    useState<TeleconsultAutoSaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const lastSavedAtRef = useRef<Date | null>(null);

  const initialRetention =
    settings?.teleconsultRecordingRetentionDays ?? DEFAULT_RETENTION_DAYS;
  const initialFee = settings?.teleconsultDefaultFee ?? DEFAULT_CONSULT_FEE;

  const lastValidRetentionRef = useRef<number>(
    initialRetention >= 1 ? initialRetention : DEFAULT_RETENTION_DAYS
  );
  const lastSavedSnapshotRef = useRef<string>(
    serializeSnapshot({
      enableTeleconsultation: settings?.enableTeleconsultation ?? false,
      recordingPolicy:
        (settings?.teleconsultRecordingPolicy as TeleconsultRecordingPolicy) ||
        'WorkspaceVaultOnly',
      retentionDays: initialRetention,
      consentRequired: settings?.teleconsultRecordingConsentRequired ?? true,
      defaultPolicy: normalizeTeleconsultPaymentPolicy(settings?.teleconsultPaymentPolicy),
      defaultFee: initialFee,
    })
  );
  const isHydratingRef = useRef(false);

  const isRecordingEnabled = recordingPolicy !== 'Disabled';

  const feeValidation = useMemo(
    () => validateTeleconsultFee(defaultFeeInput),
    [defaultFeeInput]
  );

  const retentionValidation = useMemo(
    () => validateTeleconsultRetentionDays(retentionDaysInput, isRecordingEnabled),
    [retentionDaysInput, isRecordingEnabled]
  );

  useEffect(() => {
    if (retentionValidation.valid && retentionValidation.value !== null) {
      lastValidRetentionRef.current = retentionValidation.value;
    }
  }, [retentionValidation]);

  const hasValidationErrors =
    !feeValidation.valid || (isRecordingEnabled && !retentionValidation.valid);

  useEffect(() => {
    if (!settings) return;
    isHydratingRef.current = true;

    const nextEnable =
      settings.enableTeleconsultation !== undefined
        ? Boolean(settings.enableTeleconsultation)
        : false;
    const nextRec =
      (settings.teleconsultRecordingPolicy as TeleconsultRecordingPolicy) ||
      'WorkspaceVaultOnly';
    const nextRet =
      settings.teleconsultRecordingRetentionDays ?? DEFAULT_RETENTION_DAYS;
    const nextConsent = settings.teleconsultRecordingConsentRequired ?? true;
    const nextPol = normalizeTeleconsultPaymentPolicy(settings.teleconsultPaymentPolicy);
    const nextFee = settings.teleconsultDefaultFee ?? DEFAULT_CONSULT_FEE;

    setEnableTeleconsultation(nextEnable);
    setRecordingPolicy(nextRec);
    setRetentionDaysInput(String(nextRet));
    setConsentRequired(nextConsent);
    setDefaultPolicy(nextPol);
    setDefaultFeeInput(String(nextFee));

    if (nextRet >= 1) {
      lastValidRetentionRef.current = nextRet;
    }

    lastSavedSnapshotRef.current = serializeSnapshot({
      enableTeleconsultation: nextEnable,
      recordingPolicy: nextRec,
      retentionDays: nextRet,
      consentRequired: nextConsent,
      defaultPolicy: nextPol,
      defaultFee: nextFee,
    });
    isHydratingRef.current = false;
  }, [settings]);

  const resolvedRetentionDays =
    retentionValidation.value ?? lastValidRetentionRef.current;

  const performSave = useCallback(
    async (silent: boolean) => {
      if (!feeValidation.valid || feeValidation.value === null) {
        setAutoSaveStatus('invalid');
        if (!silent) {
          notify.warning(
            feeValidation.error || 'Default consultation fee is invalid.'
          );
        }
        return;
      }

      if (isRecordingEnabled && (!retentionValidation.valid || retentionValidation.value === null)) {
        setAutoSaveStatus('invalid');
        if (!silent) {
          notify.warning(
            retentionValidation.error || 'Recording retention days is invalid.'
          );
        }
        return;
      }

      const feeToSave = feeValidation.value;
      const retentionToSave = isRecordingEnabled
        ? retentionValidation.value!
        : resolvedRetentionDays;

      const currentSnapshot = serializeSnapshot({
        enableTeleconsultation,
        recordingPolicy,
        retentionDays: retentionToSave,
        consentRequired,
        defaultPolicy,
        defaultFee: feeToSave,
      });

      setSaving(true);
      setAutoSaveStatus('saving');
      try {
        const payload: Partial<ClinicSettingsRecord> = {
          enableTeleconsultation,
          teleconsultRecordingPolicy: recordingPolicy,
          teleconsultRecordingRetentionDays: retentionToSave,
          teleconsultRecordingConsentRequired: consentRequired,
          teleconsultPaymentPolicy: defaultPolicy,
          teleconsultDefaultFee: feeToSave,
        };

        const [updated, err] = await clinicService.updateSettings(payload as any);
        if (err || !updated) {
          setAutoSaveStatus('error');
          notify.error(
            err?.message || 'Failed to save teleconsultation settings.'
          );
          return;
        }

        const savedAt = new Date();
        lastSavedSnapshotRef.current = currentSnapshot;
        lastSavedAtRef.current = savedAt;
        setLastSavedAt(savedAt);
        setAutoSaveStatus('saved');
        onSettingsUpdated?.(updated);
        if (!silent) {
          notify.success('Teleconsultation settings saved successfully.');
        }
        await refreshClinic();
      } catch (ex: any) {
        setAutoSaveStatus('error');
        notify.error(
          ex?.message || 'An unexpected error occurred while saving.'
        );
      } finally {
        setSaving(false);
      }
    },
    [
      enableTeleconsultation,
      recordingPolicy,
      consentRequired,
      defaultPolicy,
      feeValidation,
      retentionValidation,
      isRecordingEnabled,
      resolvedRetentionDays,
      onSettingsUpdated,
      refreshClinic,
    ]
  );

  const handleSave = useCallback(() => performSave(false), [performSave]);

  useEffect(() => {
    if (isHydratingRef.current || !settings) return;

    if (hasValidationErrors) {
      setAutoSaveStatus('invalid');
      return;
    }

    const currentSnapshot = serializeSnapshot({
      enableTeleconsultation,
      recordingPolicy,
      retentionDays: isRecordingEnabled
        ? retentionValidation.value!
        : resolvedRetentionDays,
      consentRequired,
      defaultPolicy,
      defaultFee: feeValidation.value!,
    });

    if (currentSnapshot === lastSavedSnapshotRef.current) {
      setAutoSaveStatus((prev) =>
        prev === 'pending' || prev === 'invalid'
          ? lastSavedAtRef.current
            ? 'saved'
            : 'idle'
          : prev
      );
      return;
    }

    setAutoSaveStatus('pending');

    const timer = setTimeout(() => {
      void performSave(true);
    }, 600);

    return () => clearTimeout(timer);
  }, [
    enableTeleconsultation,
    recordingPolicy,
    consentRequired,
    defaultPolicy,
    feeValidation,
    retentionValidation,
    isRecordingEnabled,
    resolvedRetentionDays,
    hasValidationErrors,
    settings,
    performSave,
  ]);

  return {
    enableTeleconsultation,
    setEnableTeleconsultation,
    recordingPolicy,
    setRecordingPolicy,
    retentionDaysInput,
    setRetentionDaysInput,
    consentRequired,
    setConsentRequired,
    defaultPolicy,
    setDefaultPolicy,
    defaultFeeInput,
    setDefaultFeeInput,
    feeError: feeValidation.error,
    retentionError: retentionValidation.error,
    hasValidationErrors,
    saving,
    autoSaveStatus,
    lastSavedAt,
    handleSave,
  };
}
