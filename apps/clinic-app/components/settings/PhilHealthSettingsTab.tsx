import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  ErrorState,
  Input,
  Modal,
  SkeletonList,
  ThemedText,
} from '../ui';
import PhilHealthCatalogSection from './PhilHealthCatalogSection';
import { ToggleSwitch } from './AddEditFieldModal';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { InfoRow } from './common';
import {
  clinicService,
  ClinicSettingsRecord,
  ClinicServiceItem,
} from '../../services/clinicService';
import { resolveEffectivePhilHealthConnectionUrl } from '../../utils/philhealthError';

export interface PhilHealthSettingsTabProps {
  accreditationNumber: string;
  clinicName: string;
  settings?: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  services?: ClinicServiceItem[];
  servicesLoadError?: string | null;
  showSkeletons?: boolean;
  settingsLoadError?: string | null;
  onRetrySettings?: () => Promise<void> | void;
  onRefreshServices?: () => Promise<void>;
}

export function validatePhilHealthOverrideForm(params: {
  accreditationNumber: string;
  facilityCode: string;
  certificateId: string;
  connectionUrl: string;
  hasBaselineUrl: boolean;
}) {
  const accreditationError = !params.accreditationNumber.trim()
    ? 'PhilHealth Accreditation Number is required.'
    : null;
  const facilityCodeError = !params.facilityCode.trim()
    ? 'PhilHealth Facility Code is required.'
    : null;
  const certificateIdError = !params.certificateId.trim()
    ? 'Software Certificate ID is required.'
    : null;

  let connectionUrlError: string | null = null;
  const trimmedUrl = params.connectionUrl.trim();
  if (!trimmedUrl && !params.hasBaselineUrl) {
    connectionUrlError = 'PhilHealth Connection URL is required when no head-office default is set.';
  } else if (trimmedUrl) {
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        connectionUrlError = 'Connection URL must start with HTTP or HTTPS.';
      }
    } catch {
      connectionUrlError = 'Enter a valid PhilHealth Connection URL.';
    }
  }

  return {
    accreditationError,
    facilityCodeError,
    certificateIdError,
    connectionUrlError,
    isValid:
      !accreditationError &&
      !facilityCodeError &&
      !certificateIdError &&
      !connectionUrlError,
  };
}

export default function PhilHealthSettingsTab({
  accreditationNumber,
  clinicName,
  settings,
  onSettingsUpdated,
  showSkeletons = false,
  settingsLoadError = null,
  onRetrySettings,
}: PhilHealthSettingsTabProps) {
  const isConfigured = Boolean(settings?.isPhilHealthConfigured);
  const hasAccreditation = Boolean(
    accreditationNumber?.trim() || settings?.accreditationNumber?.trim()
  );
  const isOverridden = Boolean(settings?.isPhilHealthOverridden);
  const hasBranch = Boolean(
    settings?.branchId ||
      settings?.branchName ||
      settings?.branchPhilHealthAccreditationNumber
  );
  const effectiveConnectionUrl = resolveEffectivePhilHealthConnectionUrl(settings);
  const isSandboxConnectionUrl =
    effectiveConnectionUrl.toLowerCase().includes('sandbox') ||
    effectiveConnectionUrl.toLowerCase().includes('simulator');

  const [overrideModalVisible, setOverrideModalVisible] = useState(false);
  const [savingOverride, setSavingOverride] = useState(false);
  const [reverting, setReverting] = useState(false);
  const savedAccreditation = (accreditationNumber || settings?.accreditationNumber || '').trim();
  const [accreditationDraft, setAccreditationDraft] = useState(savedAccreditation);
  const [savingAccreditation, setSavingAccreditation] = useState(false);
  const [allowNurseMidwifeFpe, setAllowNurseMidwifeFpe] = useState<boolean>(
    Boolean(settings?.allowNurseMidwifeYakapFpeFacilitator)
  );
  const [savingFacilitator, setSavingFacilitator] = useState(false);

  const [formAccreditation, setFormAccreditation] = useState('');
  const [formFacilityCode, setFormFacilityCode] = useState('');
  const [formCertId, setFormCertId] = useState('');
  const [formSecretKey, setFormSecretKey] = useState('');
  const [formCipherKey, setFormCipherKey] = useState('');
  const [formEndpoint, setFormEndpoint] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);

  useEffect(() => {
    setAccreditationDraft((accreditationNumber || settings?.accreditationNumber || '').trim());
  }, [accreditationNumber, settings?.accreditationNumber]);

  useEffect(() => {
    if (settings) {
      setAllowNurseMidwifeFpe(Boolean(settings.allowNurseMidwifeYakapFpeFacilitator));
    }
  }, [settings]);

  const isAccreditationDirty = accreditationDraft.trim() !== savedAccreditation;

  const handleSaveAccreditationNumber = useCallback(async () => {
    if (savingAccreditation) return;
    const trimmed = accreditationDraft.trim();
    setSavingAccreditation(true);
    try {
      const [updated, err] = await clinicService.updateSettings({
        accreditationNumber: trimmed,
      });
      if (err || !updated) {
        notify.error(err?.message || 'Could not update PhilHealth Accreditation Number.');
        return;
      }
      notify.success(
        trimmed
          ? 'PhilHealth Accreditation Number updated.'
          : 'PhilHealth Accreditation Number cleared.'
      );
      onSettingsUpdated?.(updated);
    } catch {
      notify.error('Failed to update PhilHealth Accreditation Number.');
    } finally {
      setSavingAccreditation(false);
    }
  }, [accreditationDraft, onSettingsUpdated, savingAccreditation]);

  const markTouched = (key: string) => {
    setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  };

  const handleToggleNurseMidwifeFacilitator = useCallback(
    async (nextVal: boolean) => {
      if (savingFacilitator) return;
      setAllowNurseMidwifeFpe(nextVal);
      setSavingFacilitator(true);
      try {
        const [updated, err] = await clinicService.updateSettings({
          allowNurseMidwifeYakapFpeFacilitator: nextVal,
        });
        if (err || !updated) {
          setAllowNurseMidwifeFpe(!nextVal);
          notify.error(
            err?.message || 'Could not update PhilHealth Annual Checkup sign-off setting.'
          );
          return;
        }
        notify.success(
          nextVal
            ? 'Authorized Nurse/Midwife sign-off enabled for PhilHealth Annual Checkups.'
            : 'PhilHealth Annual Checkup sign-off restricted to Physicians.'
        );
        onSettingsUpdated?.(updated);
      } catch {
        setAllowNurseMidwifeFpe(!nextVal);
        notify.error('Failed to update PhilHealth Annual Checkup sign-off setting.');
      } finally {
        setSavingFacilitator(false);
      }
    },
    [onSettingsUpdated, savingFacilitator]
  );

  const baselineAccreditation = settings?.accreditationNumber || accreditationNumber || '';
  const baselineFacilityCode = settings?.pmccNumber || '';
  const baselineCertId = settings?.softwareCertificateId || '';
  const baselineEndpoint = settings?.philHealthBaseUrl || '';
  const hasBaselineUrl = Boolean(
    settings?.branchPhilHealthBaseUrl?.trim() || settings?.philHealthBaseUrl?.trim()
  );

  const isOverrideDirty =
    formAccreditation !== baselineAccreditation ||
    formFacilityCode !== baselineFacilityCode ||
    formCertId !== baselineCertId ||
    formSecretKey.trim().length > 0 ||
    formCipherKey.trim().length > 0 ||
    formEndpoint !== baselineEndpoint;

  const overrideValidation = useMemo(
    () =>
      validatePhilHealthOverrideForm({
        accreditationNumber: formAccreditation,
        facilityCode: formFacilityCode,
        certificateId: formCertId,
        connectionUrl: formEndpoint,
        hasBaselineUrl,
      }),
    [formAccreditation, formFacilityCode, formCertId, formEndpoint, hasBaselineUrl]
  );

  const handleOpenOverrideModal = () => {
    setFormAccreditation(baselineAccreditation);
    setFormFacilityCode(baselineFacilityCode);
    setFormCertId(baselineCertId);
    setFormSecretKey('');
    setFormCipherKey('');
    setFormEndpoint(baselineEndpoint);
    setTouched({});
    setSubmitAttempted(false);
    setOverrideModalVisible(true);
  };

  const handleSaveOverride = async () => {
    setSubmitAttempted(true);
    if (!overrideValidation.isValid) return;

    setSavingOverride(true);
    const [saved, error] = await clinicService.overridePhilHealthSettings({
      accreditationNumber: formAccreditation.trim(),
      pmccNumber: formFacilityCode.trim(),
      softwareCertificateId: formCertId.trim(),
      secretKey: formSecretKey.trim() || undefined,
      cipherKey: formCipherKey.trim() || undefined,
      baseUrl: formEndpoint.trim() || undefined,
    });
    setSavingOverride(false);

    if (error || !saved) {
      notify.error(error?.message || 'Could not save clinic PhilHealth credentials.');
      return;
    }

    setOverrideModalVisible(false);
    notify.success('PhilHealth credentials updated and verified.');
    onSettingsUpdated?.(saved);
  };

  const handleRevertToBranch = async () => {
    setReverting(true);
    const [saved, error] = await clinicService.revertPhilHealthToBranch();
    setReverting(false);

    if (error || !saved) {
      notify.error(error?.message || 'Could not switch back to head-office credentials.');
      return;
    }

    notify.success('Switched back to head-office PhilHealth credentials.');
    onSettingsUpdated?.(saved);
  };

  return (
    <View style={styles.container}>
      {/* Section 1: Clinic Accreditation & Connection */}
      <Card testID="philhealth-settings-tab">
        <CardHeader
          icon="heartHandshake"
          title="PhilHealth YAKAP Accreditation"
          subtitle="Facility accreditation details and electronic connection status"
        />
        <CardContent>
          <View style={styles.statusRow}>
            <View style={styles.statusInfo}>
              <View style={styles.titleWithBadge}>
                <ThemedText variant="bodyBold">Accreditation Status</ThemedText>
                <Badge
                  label={
                    isConfigured
                      ? 'Accredited HCI'
                      : hasAccreditation
                      ? 'Credentials Pending'
                      : 'Accreditation Required'
                  }
                  variant={isConfigured ? 'success' : 'warning'}
                  size="md"
                />
                {hasBranch ? (
                  <Badge
                    label={isOverridden ? 'Clinic Override' : 'Inherited from Branch'}
                    variant={isOverridden ? 'warning' : 'info'}
                    size="sm"
                  />
                ) : null}
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {isConfigured
                  ? 'This facility is accredited and ready for PhilHealth Annual Checkup coverage.'
                  : hasAccreditation
                  ? 'Accreditation number is entered, but PhilHealth access credentials still need to be configured.'
                  : 'Enter your PhilHealth accreditation number below, edit clinic credentials, or use head-office credentials.'}
              </ThemedText>
            </View>
          </View>

          <View style={styles.accreditationFieldRow}>
            <Input
              containerStyle={styles.accreditationInputFlex}
              label="PhilHealth Accreditation Number"
              placeholder="e.g. P123456789"
              value={accreditationDraft}
              onChangeText={setAccreditationDraft}
              helperText="Synced automatically to printed clinical stationery and PhilHealth YAKAP submissions."
              testID="philhealth-accreditation-input"
            />
            {isAccreditationDirty || savingAccreditation ? (
              <View style={styles.accreditationSaveWrap}>
                <Button
                  title={savingAccreditation ? 'Saving...' : 'Save Number'}
                  variant="primary"
                  size="md"
                  icon="save"
                  loading={savingAccreditation}
                  disabled={savingAccreditation}
                  onPress={() => void handleSaveAccreditationNumber()}
                  testID="btn-save-philhealth-accreditation"
                />
              </View>
            ) : null}
          </View>

          <View style={styles.detailsList}>
            <InfoRow
              label="Accredited Facility Name"
              value={clinicName || 'Not configured'}
            />
            <InfoRow
              label="PhilHealth Annual Checkup Package"
              value={
                isConfigured
                  ? 'Active'
                  : hasAccreditation
                  ? 'Credentials Pending'
                  : 'Pending Accreditation'
              }
              valueColor={isConfigured ? theme.colors.successText : theme.colors.warningText}
            />
            {settings?.pmccNumber ? (
              <InfoRow label="PhilHealth Facility Code" value={settings.pmccNumber} />
            ) : null}
            {settings?.softwareCertificateId ? (
              <InfoRow label="Software Certificate ID" value={settings.softwareCertificateId} />
            ) : null}
            <InfoRow
              label="PhilHealth Connection URL"
              value={effectiveConnectionUrl || 'Not configured'}
              valueColor={effectiveConnectionUrl ? theme.colors.primary : theme.colors.emergencyText}
            />
            <InfoRow
              label="PhilHealth Connection"
              value={
                !effectiveConnectionUrl
                  ? 'Connection URL Required'
                  : isSandboxConnectionUrl
                  ? 'Sandbox / Test Mode'
                  : 'PhilHealth YAKAP Ready'
              }
              valueColor={
                !effectiveConnectionUrl
                  ? theme.colors.emergencyText
                  : isSandboxConnectionUrl
                  ? theme.colors.warningText
                  : theme.colors.successText
              }
            />
          </View>

          <View style={styles.actionsRow}>
            <Button
              title="Edit Clinic Credentials"
              variant="secondary"
              size="sm"
              icon="edit"
              onPress={handleOpenOverrideModal}
            />
            {hasBranch && isOverridden ? (
              <Button
                title={reverting ? 'Switching...' : 'Revert to Branch Baseline'}
                variant="ghost"
                size="sm"
                loading={reverting}
                disabled={reverting}
                onPress={handleRevertToBranch}
              />
            ) : null}
          </View>
        </CardContent>
      </Card>

      {/* Section 2: Head Office / Branch Shared Credentials */}
      {hasBranch ? (
        <Card>
          <CardHeader
            icon="clinic"
            title="Head Office / Branch Baseline"
            subtitle="Shared PhilHealth credentials provided by your head office branch"
          />
          <CardContent>
            <View style={styles.detailsList}>
              <InfoRow
                label="Assigned Branch"
                value={settings?.branchName || 'Central Branch'}
              />
              <InfoRow
                label="Branch Accreditation No."
                value={settings?.branchPhilHealthAccreditationNumber || 'Not set'}
                valueColor={
                  settings?.isBranchPhilHealthAccredited
                    ? theme.colors.primary
                    : theme.colors.textMuted
                }
              />
              <InfoRow
                label="Branch Facility Code"
                value={settings?.branchPmccNumber || 'Not configured'}
              />
              <InfoRow
                label="Branch Software Certificate"
                value={settings?.branchSoftwareCertificateId || 'Not configured'}
              />
              <InfoRow
                label="Branch Connection URL"
                value={settings?.branchPhilHealthBaseUrl || 'Not configured'}
              />
              <InfoRow
                label="Branch Accreditation Status"
                value={
                  settings?.isBranchPhilHealthAccredited
                    ? 'Accredited Branch'
                    : 'Unaccredited Branch'
                }
                valueColor={
                  settings?.isBranchPhilHealthAccredited
                    ? theme.colors.successText
                    : theme.colors.warningText
                }
              />
              <InfoRow
                label="Credential Source"
                value={
                  isOverridden
                    ? 'Using clinic-specific credentials (overrides head office)'
                    : 'Using head office credentials automatically'
                }
                valueColor={isOverridden ? theme.colors.warningText : theme.colors.infoText}
              />
            </View>
          </CardContent>
        </Card>
      ) : null}

      {/* Section 3: Annual Checkup Sign-Off Policy */}
      <Card testID="philhealth-yakap-fpe-facilitator-card">
        <CardHeader
          icon="shieldCheck"
          title="PhilHealth Annual Checkup Sign-Off"
          subtitle="Control whether authorized nurses or midwives can finalize and sign off PhilHealth Annual Checkups"
        />
        <CardContent>
          {showSkeletons ? (
            <SkeletonList rows={2} />
          ) : settingsLoadError && !settings ? (
            <ErrorState
              compact
              title="Settings unavailable"
              message={settingsLoadError}
              onRetry={onRetrySettings ? () => void onRetrySettings() : undefined}
            />
          ) : (
            <View style={styles.toggleRow}>
              <View style={styles.toggleTextContainer}>
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  Allow authorized Nurse/Midwife sign-off for PhilHealth Annual Checkups
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  When off (default), annual checkups route from Nursing to a Physician for physical exam and sign-off. When on, authorized nurses and midwives can finalize checkups directly.
                </ThemedText>
              </View>
              <ToggleSwitch
                value={allowNurseMidwifeFpe}
                onValueChange={handleToggleNurseMidwifeFacilitator}
                accessibilityLabel="Allow authorized Nurse/Midwife sign-off for PhilHealth Annual Checkups"
              />
            </View>
          )}
        </CardContent>
      </Card>

      {/* Section 4: Official PhilHealth Reference Catalog */}
      <PhilHealthCatalogSection />

      {/* Clinic Credentials Override Modal */}
      <Modal
        visible={overrideModalVisible}
        onClose={() => setOverrideModalVisible(false)}
        title="Clinic PhilHealth Credentials"
        subtitle="Enter clinic-specific credentials to use instead of the shared head-office defaults."
        footer={
          <View style={styles.modalFooter}>
            <Button
              title="Cancel"
              variant="ghost"
              onPress={() => setOverrideModalVisible(false)}
              disabled={savingOverride}
            />
            {isOverrideDirty || savingOverride ? (
              <Button
                title={savingOverride ? 'Saving...' : 'Save Credentials'}
                variant="primary"
                loading={savingOverride}
                onPress={handleSaveOverride}
                disabled={savingOverride || !overrideValidation.isValid}
              />
            ) : null}
          </View>
        }
      >
        <View style={styles.modalBody}>
          <Input
            label="PhilHealth Accreditation Number"
            placeholder="e.g. P123456789"
            value={formAccreditation}
            onChangeText={setFormAccreditation}
            onBlur={() => markTouched('accreditation')}
            error={
              submitAttempted || touched.accreditation
                ? overrideValidation.accreditationError || undefined
                : undefined
            }
            required
          />
          <Input
            label="PhilHealth Facility Code"
            placeholder="e.g. 123456"
            value={formFacilityCode}
            onChangeText={setFormFacilityCode}
            onBlur={() => markTouched('facilityCode')}
            error={
              submitAttempted || touched.facilityCode
                ? overrideValidation.facilityCodeError || undefined
                : undefined
            }
            required
          />
          <Input
            label="Software Certificate ID"
            placeholder="e.g. CERT-2026-XXXX"
            value={formCertId}
            onChangeText={setFormCertId}
            onBlur={() => markTouched('certId')}
            error={
              submitAttempted || touched.certId
                ? overrideValidation.certificateIdError || undefined
                : undefined
            }
            required
          />
          <Input
            label="Access Secret (Optional)"
            placeholder="Leave empty to keep existing secret"
            value={formSecretKey}
            onChangeText={setFormSecretKey}
            secureTextEntry
          />
          <Input
            label="Record Encryption Key (Optional)"
            placeholder="Leave empty to keep existing encryption key"
            value={formCipherKey}
            onChangeText={setFormCipherKey}
            secureTextEntry
          />
          <Input
            label="PhilHealth Connection URL"
            placeholder={
              settings?.branchPhilHealthBaseUrl?.trim()
                ? `Leave empty for head-office default (${settings.branchPhilHealthBaseUrl.trim()})`
                : 'Enter your PhilHealth YAKAP gateway address'
            }
            value={formEndpoint}
            onChangeText={setFormEndpoint}
            onBlur={() => markTouched('endpoint')}
            error={
              submitAttempted || touched.endpoint
                ? overrideValidation.connectionUrlError || undefined
                : undefined
            }
            required={!hasBaselineUrl}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
  },
  statusInfo: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  titleWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  accreditationFieldRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  accreditationInputFlex: {
    flex: 1,
    minWidth: 240,
  },
  accreditationSaveWrap: {
    paddingTop: theme.typography.captionBold.lineHeight + 2 + theme.spacing.xs,
  },
  detailsList: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.md,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.md,
    flexWrap: 'wrap',
  },
  modalBody: {
    gap: theme.spacing.md,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  toggleTextContainer: {
    flex: 1,
    gap: theme.spacing.xs,
  },
});
