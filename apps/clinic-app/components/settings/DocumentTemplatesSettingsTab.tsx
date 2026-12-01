import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Card } from '../ui/Card';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import { Skeleton, SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import {
  clinicService,
  isVerificationConflictError,
  type ClinicSettingsRecord,
  type PlatformVerificationStatus,
} from '../../services/clinicService';
import { DEFAULT_CLINIC_BRAND_COLOR, HEX_COLOR, isUsableAccent } from '../../constants/color';
import { openPrintableUrl } from '../../utils/printHelper';
import { Alert, notify } from '../../utils/feedback';
import {
  ALL_DOC_TYPE_OPTIONS,
  DOC_TYPE_OPTIONS,
  buildStationerySavePayload,
  createDefaultStationerySettings,
  deriveStationeryFormValues,
  isStationeryDirty,
  validateAccentHexOnBlur,
  validateFacilityHeader,
  type PaperSize,
  type StationeryFormValues,
  type StudioCategory,
  type StudioDocumentType,
  type StudioSignatureMode,
} from './documents/documentStudioConfig';
import StationeryControlsColumn from './documents/StationeryControlsColumn';
import DocumentCanvasPreview from './documents/DocumentCanvasPreview';
import type { SettingsTabKey } from './types';

export {
  DOC_TYPE_OPTIONS,
  ALL_DOC_TYPE_OPTIONS,
  type StudioCategory,
  type StudioDocumentType,
  type StudioSignatureMode,
  type PaperSize,
};

export interface DocumentTemplatesSettingsTabProps {
  settings?: ClinicSettingsRecord | null;
  showSkeletons?: boolean;
  settingsLoadError?: string | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  onRefreshSettings?: () => Promise<void>;
  platformVerificationStatus?: PlatformVerificationStatus;
  onRefreshVerificationState?: () => Promise<void>;
  onNavigateTab?: (tab: SettingsTabKey) => void;
}

export default function DocumentTemplatesSettingsTab({
  settings: initialSettings,
  showSkeletons = false,
  settingsLoadError = null,
  onSettingsUpdated,
  onRefreshSettings,
  platformVerificationStatus,
  onRefreshVerificationState,
  onNavigateTab,
}: DocumentTemplatesSettingsTabProps) {
  const { isDesktop } = useBreakpoint();
  const initialForm = deriveStationeryFormValues(initialSettings);

  const [internalSettings, setInternalSettings] = useState<ClinicSettingsRecord | null>(initialSettings ?? null);
  const [form, setForm] = useState<StationeryFormValues>(initialForm);
  const [customHexInput, setCustomHexInput] = useState<string>(initialForm.letterheadAccentColorHex);
  const [loading, setLoading] = useState<boolean>(!initialSettings && showSkeletons);
  const [loadError, setLoadError] = useState<string | null>(settingsLoadError);
  const [docCategory, setDocCategory] = useState<StudioCategory>('Clinical');
  const [selectedDocType, setSelectedDocType] = useState<StudioDocumentType>('Medical Certificate');
  const [signatureMode, setSignatureMode] = useState<StudioSignatureMode>('ESignatureSpecimen');
  const [saving, setSaving] = useState(false);
  const [printingSample, setPrintingSample] = useState(false);
  const [accentColorError, setAccentColorError] = useState<string | null>(null);
  const [headerTouched, setHeaderTouched] = useState(false);

  const effectiveVerificationStatus = platformVerificationStatus ?? internalSettings?.platformVerificationStatus;
  const isPendingFacility = effectiveVerificationStatus === 'PendingReview';

  const populateForm = useCallback((record: ClinicSettingsRecord) => {
    const next = deriveStationeryFormValues(record);
    setForm(next);
    setCustomHexInput(next.letterheadAccentColorHex);
    setAccentColorError(null);
    setHeaderTouched(false);
  }, []);

  const handleChangeField = useCallback(
    <K extends keyof StationeryFormValues>(key: K, value: StationeryFormValues[K]) => {
      setForm((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  useEffect(() => {
    if (initialSettings) {
      setInternalSettings(initialSettings);
      populateForm(initialSettings);
      setLoading(false);
      setLoadError(null);
    }
  }, [initialSettings, populateForm]);

  useEffect(() => {
    if (settingsLoadError) setLoadError(settingsLoadError);
  }, [settingsLoadError]);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, err] = await clinicService.getSettings();
      if (err) {
        setLoadError(err.message || 'Unable to load clinic stationery settings.');
      } else if (res) {
        setInternalSettings(res);
        populateForm(res);
      }
    } catch (e: any) {
      setLoadError(e?.message || 'Network error fetching stationery settings.');
    } finally {
      setLoading(false);
    }
  }, [populateForm]);

  useEffect(() => {
    if (initialSettings === undefined && !settingsLoadError) fetchSettings();
  }, [initialSettings, settingsLoadError, fetchSettings]);

  const handleSelectPreset = (color: string) => {
    const normalized = color.toUpperCase();
    handleChangeField('letterheadAccentColorHex', normalized);
    setCustomHexInput(normalized);
    setAccentColorError(null);
  };

  const handleCustomHexChange = (text: string) => {
    let clean = text.trim();
    if (!clean.startsWith('#') && clean.length > 0) clean = '#' + clean;
    clean = clean.toUpperCase();
    setCustomHexInput(clean);

    if (clean.length === 7) {
      if (!HEX_COLOR.test(clean)) {
        setAccentColorError(`Enter a valid 6-digit color code (e.g. ${DEFAULT_CLINIC_BRAND_COLOR}).`);
      } else if (!isUsableAccent(clean)) {
        setAccentColorError('This color is too light for printed headings. Choose a deeper shade.');
      } else {
        setAccentColorError(null);
        handleChangeField('letterheadAccentColorHex', clean);
      }
    } else if (clean.length > 7) {
      setAccentColorError('Color code must be 6 characters.');
    } else {
      setAccentColorError(null);
    }
  };

  const handleCustomHexBlur = () => {
    const { error, normalized } = validateAccentHexOnBlur(customHexInput);
    setAccentColorError(error);
    if (normalized) {
      handleChangeField('letterheadAccentColorHex', normalized);
      setCustomHexInput(normalized);
    }
  };

  const handleCategoryChange = (nextCat: StudioCategory) => {
    setDocCategory(nextCat);
    if (nextCat === 'Clinical') setSelectedDocType('Medical Certificate');
    else if (nextCat === 'Placard') setSelectedDocType('Reception QR Placard');
    else setSelectedDocType('Daily End-of-Day Report');
  };

  const headerValidationError = validateFacilityHeader(form.letterheadHeader);
  const customHexCheck = validateAccentHexOnBlur(customHexInput);
  const hasValidationErrors = Boolean(headerValidationError || accentColorError || customHexCheck.error);

  const handleSaveSettings = async () => {
    setHeaderTouched(true);
    if (customHexCheck.error) setAccentColorError(customHexCheck.error);
    if (hasValidationErrors) return;

    const resolvedAccentHex = customHexCheck.normalized || form.letterheadAccentColorHex;
    setSaving(true);
    try {
      const payload = buildStationerySavePayload(form, resolvedAccentHex, isPendingFacility);
      const [updated, err] = await clinicService.updateSettings(payload);
      if (err) {
        Alert.alert('Save Failed', err.message || 'Unable to update stationery settings.');
      } else if (updated) {
        const wasVerifiedLtoResubmit =
          platformVerificationStatus === 'Verified' && updated.platformVerificationStatus === 'PendingReview';
        setInternalSettings(updated);
        populateForm(updated);
        onSettingsUpdated?.(updated);

        if (isPendingFacility) {
          const [, syncErr] = await clinicService.updatePendingDirectoryVerification();
          if (syncErr) {
            if (isVerificationConflictError(syncErr)) {
              const msg = syncErr.message || 'Verification submission is no longer pending review. Refreshing status.';
              notify.error(msg);
              Alert.alert('Verification Status Changed', msg);
              await (onRefreshVerificationState ? onRefreshVerificationState() : fetchSettings());
              return;
            }
            const syncMsg = syncErr.message || 'Stationery saved locally, but pending verification update failed.';
            notify.error(syncMsg);
            Alert.alert('Pending Verification Sync Failed', syncMsg);
            return;
          }
          notify.success('Stationery saved and pending verification submission updated.');
          return;
        }
        if (wasVerifiedLtoResubmit) {
          await onRefreshVerificationState?.();
          notify.success('Stationery saved and facility resubmitted for verification.');
          return;
        }
        notify.success('Stationery and document settings saved.');
      }
    } catch (e: any) {
      Alert.alert('Save Error', e?.message || 'An unexpected error occurred while saving.');
    } finally {
      setSaving(false);
    }
  };

  const handlePrintSamplePdf = async () => {
    setPrintingSample(true);
    try {
      const samplePdfUrl = clinicService.getSampleDocumentPdfUrl(selectedDocType, {
        wet: signatureMode === 'WetSignature',
        paperSize: form.paperSize,
      });
      const opened = await openPrintableUrl(samplePdfUrl);
      if (!opened) {
        Alert.alert('Notice', 'Unable to automatically open the sample PDF. Please check your browser popup blocker.');
      }
    } catch {
      Alert.alert('Print Error', 'Could not generate sample document PDF. Please check connection and try again.');
    } finally {
      setPrintingSample(false);
    }
  };

  if (loading || (showSkeletons && !internalSettings)) {
    return (
      <View testID="document-studio-skeleton" style={styles.stateWrapper}>
        <Card variant="outlined" style={styles.stateCard}>
          <Skeleton width="45%" height={theme.fontSizes.xl} />
          <Skeleton width="70%" height={theme.fontSizes.sm} />
          <SkeletonList rows={7} rowHeight={theme.sizes.controlMd} />
        </Card>
      </View>
    );
  }

  if (loadError && !internalSettings) {
    return (
      <View testID="document-studio-error" style={styles.stateWrapper}>
        <ErrorState
          title="Unable to load Document Studio"
          message={loadError}
          onRetry={onRefreshSettings || fetchSettings}
          retryLabel="Retry Loading Settings"
        />
      </View>
    );
  }

  if (!internalSettings) {
    return (
      <View testID="document-studio-empty" style={styles.stateWrapper}>
        <EmptyState
          icon="file"
          title="No Document Settings Configured"
          description="Facility letterhead and stationery settings have not been established for this clinic."
          actionTitle="Initialize Default Stationery"
          onAction={() => {
            const defaults = createDefaultStationerySettings();
            setInternalSettings(defaults);
            populateForm(defaults);
          }}
        />
      </View>
    );
  }

  const savedBaseline = deriveStationeryFormValues(internalSettings);
  const hasVerifiedLtoEdit =
    platformVerificationStatus === 'Verified' &&
    form.dohLicenseToOperate.trim() !== savedBaseline.dohLicenseToOperate.trim();
  const isDirty = isStationeryDirty(form, customHexInput, savedBaseline, internalSettings.id === 'new');

  return (
    <View testID="document-studio-active" style={styles.container}>
      <View style={[styles.workstationLayout, isDesktop ? styles.rowLayout : styles.columnLayout]}>
        {StationeryControlsColumn({
          isDesktop,
          form,
          onChangeField: handleChangeField,
          onHeaderBlur: () => setHeaderTouched(true),
          headerError: headerTouched || isDirty ? headerValidationError : null,
          customHexInput,
          accentColorError,
          onSelectPreset: handleSelectPreset,
          onCustomHexChange: handleCustomHexChange,
          onCustomHexBlur: handleCustomHexBlur,
          isDirty,
          saving,
          hasValidationErrors,
          hasVerifiedLtoEdit,
          isPendingFacility,
          onSaveSettings: handleSaveSettings,
          onNavigateTab,
        })}

        <DocumentCanvasPreview
          isDesktop={isDesktop}
          form={form}
          docCategory={docCategory}
          onChangeCategory={handleCategoryChange}
          selectedDocType={selectedDocType}
          onChangeDocType={setSelectedDocType}
          signatureMode={signatureMode}
          onChangeSignatureMode={setSignatureMode}
          printingSample={printingSample}
          onPrintSamplePdf={handlePrintSamplePdf}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, width: '100%', minWidth: 0 },
  stateWrapper: { padding: theme.spacing.xl },
  stateCard: { padding: theme.spacing['2xl'], gap: theme.spacing.lg },
  workstationLayout: { width: '100%', minWidth: 0 },
  rowLayout: { flexDirection: 'row', gap: theme.spacing.xl, alignItems: 'flex-start' },
  columnLayout: { flexDirection: 'column', gap: theme.spacing.lg },
});
