import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import Badge from '../ui/Badge';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { Skeleton, SkeletonList } from '../ui/Skeleton';
import { validateDateString } from '../ui/ValidatedDateInput';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { useClinic } from '../../context/ClinicContext';
import { clinicService, ClinicSettingsRecord } from '../../services/clinicService';
import { getPortalBaseUrl } from '../../services/runtimeConfig';
import { resolveTenantContext } from '@shared/safe';
import {
  generateRandomJoinCode,
  computeJoinCodeExpiration,
  isJoinCodeActive,
  formatReceptionQrUrl,
  formatJoinCodeExpiration,
  resolvePublicJoinSlugs,
  resolveEffectiveExpirationWindow,
  deriveJoinLinkFormBaseline,
  isJoinLinkSettingsDirty,
  ExpirationWindow,
  sanitizeJoinCodeInput,
  validateClinicSettingsJoinCode,
} from './joinLinkUtils';
import { generateQrMatrix, buildQrPathData } from './qrGenerator';
import { openReceptionPlacardPdf } from './receptionPlacardPdf';
import QrPosterSpecimenCard from './join-link/QrPosterSpecimenCard';
import JoinLinkControlsColumn from './join-link/JoinLinkControlsColumn';

export interface JoinLinkSettingsCardProps {
  settings: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  showSkeletons?: boolean;
}

export default function JoinLinkSettingsCard({
  settings,
  onSettingsUpdated,
  showSkeletons = false,
}: JoinLinkSettingsCardProps) {
  const { isDesktop } = useBreakpoint();
  const {
    facilityName,
    letterhead,
    loading: clinicLoading,
    refresh: refreshClinic,
    license,
    workspaceProfile,
  } = useClinic();
  const isLoading = Boolean(showSkeletons || (clinicLoading && !settings));
  const resolvedFacilityName = (facilityName || settings?.clinicName || '').trim();

  const initialBaseline = deriveJoinLinkFormBaseline(settings);

  const [baselineSettings, setBaselineSettings] = useState<ClinicSettingsRecord | null>(settings);
  const [isEnabled, setIsEnabled] = useState<boolean>(initialBaseline.isEnabled);
  const [isMembersOnly, setIsMembersOnly] = useState<boolean>(initialBaseline.isMembersOnly);
  const [joinCode, setJoinCode] = useState<string>(initialBaseline.joinCode);
  const [expirationWindow, setExpirationWindow] = useState<ExpirationWindow>(
    initialBaseline.expirationWindow
  );
  const [customDate, setCustomDate] = useState<Date | null>(initialBaseline.customDate);
  const [customDateStr, setCustomDateStr] = useState<string>(initialBaseline.customDateStr);

  const [copied, setCopied] = useState<boolean>(false);
  const [copiedPasscode, setCopiedPasscode] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [printing, setPrinting] = useState<boolean>(false);

  const hasPasscode = joinCode.trim().length > 0;
  const requiresPasscode = isMembersOnly || hasPasscode;
  const passcodeControlsEnabled = isEnabled || isMembersOnly;
  const effectiveExpirationWindow = resolveEffectiveExpirationWindow(joinCode, expirationWindow);

  useEffect(() => {
    setBaselineSettings(settings);
    if (settings) {
      const nextBaseline = deriveJoinLinkFormBaseline(settings);
      setIsEnabled(nextBaseline.isEnabled);
      setIsMembersOnly(nextBaseline.isMembersOnly);
      setJoinCode(nextBaseline.joinCode);
      setExpirationWindow(nextBaseline.expirationWindow);
      setCustomDate(nextBaseline.customDate);
      setCustomDateStr(nextBaseline.customDateStr);
    }
  }, [settings]);

  const isDirty = useMemo<boolean>(() => {
    return isJoinLinkSettingsDirty(
      {
        isEnabled,
        isMembersOnly,
        joinCode,
        effectiveExpirationWindow,
        customDateStr,
      },
      baselineSettings
    );
  }, [isEnabled, isMembersOnly, joinCode, effectiveExpirationWindow, customDateStr, baselineSettings]);

  const joinCodeError = useMemo<string | undefined>(() => {
    if (!passcodeControlsEnabled || !hasPasscode) return undefined;
    return validateClinicSettingsJoinCode(joinCode) ?? undefined;
  }, [passcodeControlsEnabled, hasPasscode, joinCode]);

  const customDateError = useMemo<string | undefined>(() => {
    if (!passcodeControlsEnabled || !hasPasscode || effectiveExpirationWindow !== 'custom') return undefined;
    if (!customDateStr.trim()) {
      return 'Enter a valid custom expiration date (YYYY-MM-DD).';
    }
    const result = validateDateString(customDateStr, { boundaryMode: 'futureOrToday' });
    return result.isValid ? undefined : result.errorMessage || 'Enter a valid future date (YYYY-MM-DD).';
  }, [passcodeControlsEnabled, hasPasscode, effectiveExpirationWindow, customDateStr]);

  const hasValidationErrors = Boolean(joinCodeError || customDateError);

  const computedExpiresAt = useMemo<Date | null>(() => {
    if (!hasPasscode) return null;
    return computeJoinCodeExpiration(effectiveExpirationWindow, customDate ?? undefined);
  }, [hasPasscode, effectiveExpirationWindow, customDate]);

  const isActive = useMemo<boolean>(() => {
    if (!isEnabled) return false;
    return requiresPasscode ? isJoinCodeActive(isEnabled, computedExpiresAt) : true;
  }, [isEnabled, requiresPasscode, computedExpiresAt]);

  const destinationUrl = useMemo<string>(() => {
    const portalBase = getPortalBaseUrl();
    const ctx = resolveTenantContext();
    const { tenantSlug, facilitySlug } = resolvePublicJoinSlugs(ctx, settings, {
      tenantSlug: workspaceProfile?.tenantSlug || license?.tenantSlug,
      facilitySlug: license?.facilitySlug,
    });
    return formatReceptionQrUrl(portalBase, tenantSlug, facilitySlug);
  }, [settings, workspaceProfile?.tenantSlug, license?.tenantSlug, license?.facilitySlug]);

  const qrSpecimen = useMemo(() => {
    const matrix = generateQrMatrix(destinationUrl);
    return {
      totalSize: matrix.size + 4,
      pathData: buildQrPathData(matrix.modules),
    };
  }, [destinationUrl]);

  const handleJoinCodeChange = useCallback((val: string) => {
    const clean = sanitizeJoinCodeInput(val);
    setJoinCode(clean);
    if (clean.trim() === '') {
      setExpirationWindow('never');
      setCustomDate(null);
      setCustomDateStr('');
    }
  }, []);

  const handleClearCode = useCallback(() => {
    setJoinCode('');
    setExpirationWindow('never');
    setCustomDate(null);
    setCustomDateStr('');
  }, []);

  const handleGenerateCode = useCallback(() => {
    const newCode = generateRandomJoinCode(8);
    setJoinCode(newCode);
    notify.info(`Generated new Join Passcode: ${newCode}`);
  }, []);

  const handleToggleMembersOnly = useCallback(
    (next: boolean) => {
      setIsMembersOnly(next);
      if (next && !joinCode.trim()) {
        const newCode = generateRandomJoinCode(8);
        setJoinCode(newCode);
      }
    },
    [joinCode]
  );

  const handleExpirationChange = useCallback(
    (val: string) => {
      if (!passcodeControlsEnabled || !joinCode.trim()) {
        setExpirationWindow('never');
        return;
      }
      const windowVal = val as ExpirationWindow;
      setExpirationWindow(windowVal);
      if (windowVal === 'custom' && !customDate) {
        const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
        setCustomDate(tomorrow);
        setCustomDateStr(tomorrow.toISOString().split('T')[0]);
      }
    },
    [passcodeControlsEnabled, joinCode, customDate]
  );

  const handleCustomDateStrChange = useCallback((val: string) => {
    setCustomDateStr(val);
    const check = validateDateString(val, { boundaryMode: 'futureOrToday' });
    if (check.isValid) {
      setCustomDate(new Date(`${check.formattedDate}T23:59:59Z`));
    } else {
      setCustomDate(null);
    }
  }, []);

  const handleCopyUrl = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(destinationUrl);
        setCopied(true);
        notify.success('Join Link URL copied to clipboard!');
        setTimeout(() => setCopied(false), 2500);
      } else {
        notify.info('Clipboard access unavailable. Please copy the URL manually.');
      }
    } catch {
      notify.error('Could not copy link to clipboard.');
    }
  }, [destinationUrl]);

  const handleCopyPasscode = useCallback(async () => {
    const clean = joinCode.trim().toUpperCase();
    if (!clean) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        setCopiedPasscode(true);
        notify.success('Join Passcode copied to clipboard!');
        setTimeout(() => setCopiedPasscode(false), 2500);
      } else {
        notify.info('Clipboard access unavailable. Please copy the passcode manually.');
      }
    } catch {
      notify.error('Could not copy passcode to clipboard.');
    }
  }, [joinCode]);

  const handlePrintPlacard = useCallback(async () => {
    setPrinting(true);
    try {
      const placardData = {
        facilityName: resolvedFacilityName,
        qrUrl: destinationUrl,
        requiresPasscode,
        letterhead,
      };

      let pdfUrl: string | undefined;
      try {
        pdfUrl = clinicService.getReceptionPlacardPdfUrl({
          qrUrl: destinationUrl,
          isMembersOnly,
          requiresPasscode,
        });
      } catch {
        pdfUrl = undefined;
      }

      const opened = await openReceptionPlacardPdf(placardData, pdfUrl);
      if (!opened) {
        notify.error('Could not open QR poster PDF. Please check your popup blocker.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|dismiss/i.test(msg)) {
        notify.error('Could not generate QR poster PDF.');
      }
    } finally {
      setPrinting(false);
    }
  }, [resolvedFacilityName, destinationUrl, isMembersOnly, requiresPasscode, letterhead]);

  const handleSaveSettings = useCallback(async () => {
    if (joinCodeError) {
      notify.error(joinCodeError);
      return;
    }
    if (customDateError) {
      notify.error(customDateError);
      return;
    }

    const trimmedCode = joinCode.trim().toUpperCase();
    setSaving(true);
    const [updated, err] = await clinicService.updateSettings({
      isJoinEnabled: isEnabled,
      isMembersOnly,
      joinCode: trimmedCode ? trimmedCode : null,
      joinCodeExpiresAt:
        trimmedCode && computedExpiresAt ? computedExpiresAt.toISOString() : null,
      clearJoinCode: !trimmedCode,
      clearJoinCodeExpiresAt: Boolean(trimmedCode && !computedExpiresAt),
    });
    setSaving(false);

    if (err) {
      notify.error(err.message || 'Could not update QR check-in settings.');
      return;
    }

    if (updated) {
      setBaselineSettings(updated);
      const savedBaseline = deriveJoinLinkFormBaseline(updated);
      setIsEnabled(savedBaseline.isEnabled);
      setIsMembersOnly(savedBaseline.isMembersOnly);
      setJoinCode(savedBaseline.joinCode);
      setExpirationWindow(savedBaseline.expirationWindow);
      setCustomDate(savedBaseline.customDate);
      setCustomDateStr(savedBaseline.customDateStr);
      onSettingsUpdated?.(updated);
      notify.success('Patient QR check-in settings saved.');
      await refreshClinic();
    }
  }, [
    joinCodeError,
    customDateError,
    isEnabled,
    isMembersOnly,
    joinCode,
    computedExpiresAt,
    onSettingsUpdated,
    refreshClinic,
  ]);

  const displayFacilityTitle = resolvedFacilityName || 'No clinic name set';

  return (
    <Card testID="join-link-settings-card">
      <CardHeader
        title="Patient QR Check-In & Link"
        subtitle="Let walk-in patients scan a front-desk QR poster or open your link to register"
        icon="qrCode"
        rightAction={
          isLoading ? (
            <Skeleton width={72} height={theme.spacing.xl} radius={theme.radii.full} />
          ) : (
            <Badge
              label={!isEnabled ? 'Disabled' : isActive ? 'Active' : 'Code Expired'}
              variant={!isEnabled ? 'neutral' : isActive ? 'success' : 'warning'}
              size="sm"
            />
          )
        }
      />
      <CardContent>
        {isLoading ? (
          <SkeletonList rows={4} />
        ) : (
          <View style={[styles.splitLayout, isDesktop && styles.splitLayoutDesktop]}>
            <QrPosterSpecimenCard
              facilityTitle={displayFacilityTitle}
              isEnabled={isEnabled}
              isMembersOnly={isMembersOnly}
              hasPasscode={hasPasscode}
              joinCode={joinCode}
              destinationUrl={destinationUrl}
              qrTotalSize={qrSpecimen.totalSize}
              qrPathData={qrSpecimen.pathData}
              copied={copied}
              copiedPasscode={copiedPasscode}
              printing={printing}
              isDesktop={isDesktop}
              onCopyUrl={handleCopyUrl}
              onCopyPasscode={handleCopyPasscode}
              onPrintPlacard={handlePrintPlacard}
            />

            <JoinLinkControlsColumn
              isDesktop={isDesktop}
              isEnabled={isEnabled}
              onToggleEnabled={setIsEnabled}
              isMembersOnly={isMembersOnly}
              onToggleMembersOnly={handleToggleMembersOnly}
              passcodeControlsEnabled={passcodeControlsEnabled}
              joinCode={joinCode}
              joinCodeError={joinCodeError}
              onChangeJoinCode={handleJoinCodeChange}
              onGenerateCode={handleGenerateCode}
              onClearCode={handleClearCode}
              hasPasscode={hasPasscode}
              effectiveExpirationWindow={effectiveExpirationWindow}
              onChangeExpiration={handleExpirationChange}
              customDateStr={customDateStr}
              customDateError={customDateError}
              onChangeCustomDateStr={handleCustomDateStrChange}
              computedExpiresAt={computedExpiresAt}
              isActive={isActive}
              isDirty={isDirty}
              saving={saving}
              hasValidationErrors={hasValidationErrors}
              onSave={handleSaveSettings}
            />
          </View>
        )}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  splitLayout: {
    flexDirection: 'column',
    gap: theme.spacing.xl,
  },
  splitLayoutDesktop: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing.xl,
  },
});
