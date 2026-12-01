import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, View, StyleSheet } from 'react-native';
import { Svg, Rect, G, Path } from 'react-native-svg';
import { resolveTenantContext } from '@shared/safe';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Icon,
  Input,
  SegmentedControl,
  Skeleton,
  SkeletonList,
  ThemedText,
} from '@ui';
import { theme } from '@constants/theme';
import { notify } from '@utils/feedback';
import { useBreakpoint } from '@utils/useBreakpoint';
import {
  buildCloudTvDisplayUrl,
  pickValidTvSlug,
  resolveLocalLanTvUrl as resolveSharedLocalLanTvUrl,
  type ResolveLocalLanTvUrlOptions,
} from '@utils/queueDisplayRoute';
import type { PrintLetterhead } from '@utils/receiptHtml';
import { copyTextToClipboard } from '../../utils/clipboard';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import { useClinic } from '../../context/ClinicContext';
import { clinicService, type ClinicOperationsSummary } from '../../services/clinicService';
import { getPortalBaseUrl } from '../../services/runtimeConfig';
import {
  formatPrintedJoinCodeExpiration,
  formatReceptionCodeUrl,
  formatReceptionQrUrl,
  isJoinCodeActive,
  parsePersistedJoinCodeExpiration,
  resolvePublicJoinSlugs,
} from '../settings/joinLinkUtils';
import { buildQrPathData, generateQrMatrix } from '../settings/qrGenerator';
import { resolveReceptionPlacardPrintPalette } from '../settings/receptionPlacardHtml';
import { openReceptionPlacardPdf } from '../settings/receptionPlacardPdf';
import type { OperationsSubTool } from './toolsCatalog';
import { useToolsThemeSync } from './ToolsUiHelpers';

export interface OperationsUtilitiesSectionProps {
  activeTool: OperationsSubTool;
  onSelectTool: (tool: OperationsSubTool) => void;
  canImportPatient: boolean;
  canViewSettings: boolean;
  onOpenShareImport: (initialToken?: string) => void;
  onOpenSettingsTab?: (tab: string) => void;
  refreshSignal?: number;
}

/**
 * Derives the local / clinic-origin Waiting Room TV URL safely across Web and Native.
 * Uses active web origin (`window.location.origin`), configured clinic web origin
 * (`EXPO_PUBLIC_CLINIC_WEB_URL`), or configured portal web origin (`getPortalBaseUrl()`) —
 * never the pure JSON `.NET clinic-api` port (`:5245`) and never hardcoded `http://...:3000`.
 */
export function resolveLocalLanTvUrl(options?: ResolveLocalLanTvUrlOptions): string {
  return resolveSharedLocalLanTvUrl({
    ...(options ?? {}),
    portalBaseUrl:
      options && 'portalBaseUrl' in options ? options.portalBaseUrl : getPortalBaseUrl(),
  });
}

function openExternalUrl(url: string, errorMessage: string) {
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, '_blank');
  } else {
    Linking.openURL(url).catch(() => {
      notify.error(errorMessage);
    });
  }
}

export default function OperationsUtilitiesSection({
  activeTool,
  onSelectTool,
  canImportPatient,
  canViewSettings,
  onOpenShareImport,
  onOpenSettingsTab,
  refreshSignal = 0,
}: OperationsUtilitiesSectionProps) {
  const { isCompact } = useBreakpoint();
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(
    () => createStyles(scaleSpace),
    [themeVersion, scaleSpace]
  );
  const { isBusy, runAction } = useIsolatedActionState();
  const {
    facilityName,
    letterhead,
    settings,
    license,
    workspaceProfile,
    timeZoneId,
    loading: clinicLoading,
  } = useClinic();
  const rowStyle = isCompact ? styles.inputCol : styles.inputRow;

  const subToolOptions = useMemo(() => {
    const opts: Array<{ value: OperationsSubTool; label: string; icon: 'scan' | 'tv' | 'qrCode' }> = [];
    if (canImportPatient) {
      opts.push({ value: 'share-import', label: 'Scan Share QR', icon: 'scan' });
    }
    opts.push({ value: 'waiting-tv', label: 'Waiting TV', icon: 'tv' });
    opts.push({ value: 'reception-placard', label: 'Check-In QR', icon: 'qrCode' });
    return opts;
  }, [canImportPatient]);

  // ── Non-Admin Operational Config Summary Fallback ─────────────────────────
  const [opsSummary, setOpsSummary] = useState<ClinicOperationsSummary | null>(null);
  const [opsLoading, setOpsLoading] = useState<boolean>(() => !settings);
  const [opsError, setOpsError] = useState<string | null>(null);
  const opsRequestGenRef = useRef(0);
  const prevRefreshSignalRef = useRef(refreshSignal);

  const loadOperationsSummary = useCallback(async () => {
    const requestGen = ++opsRequestGenRef.current;
    setOpsLoading(true);
    setOpsError(null);
    try {
      const [data, err] = await clinicService.getOperationsSummary();
      if (requestGen !== opsRequestGenRef.current) return;
      if (data && !err) {
        setOpsSummary(data);
        setOpsError(null);
      } else {
        setOpsError(err?.message || 'Unable to load clinic operational configuration.');
      }
    } catch (err: unknown) {
      if (requestGen !== opsRequestGenRef.current) return;
      setOpsError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to load clinic operational configuration.'
      );
    } finally {
      if (requestGen === opsRequestGenRef.current) {
        setOpsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (settings) {
      setOpsLoading(false);
      setOpsError(null);
      return;
    }
    void loadOperationsSummary();
  }, [settings, loadOperationsSummary]);

  useEffect(() => {
    if (refreshSignal === prevRefreshSignalRef.current) return;
    prevRefreshSignalRef.current = refreshSignal;
    if (!settings) {
      void loadOperationsSummary();
    }
  }, [refreshSignal, settings, loadOperationsSummary]);

  const effectiveConfig = settings ?? opsSummary;
  const hasOperationalConfig = Boolean(effectiveConfig);
  const isConfigLoading = !hasOperationalConfig && (opsLoading || (clinicLoading && !opsError));

  // ── Clipboard Helper (Isolated Action State) ──────────────────────────────
  const handleCopyLink = useCallback(
    (actionKey: string, url: string, label: string) => {
      void runAction(actionKey, async () => {
        const copied = await copyTextToClipboard(url);
        if (copied) {
          notify.success(`${label} copied to clipboard.`);
        } else {
          notify.info('Clipboard access unavailable. Please copy the link manually.');
        }
      });
    },
    [runAction]
  );

  // ── 1. Scan Patient Share QR Quick-Handoff State ──────────────────────────
  const [quickShareToken, setQuickShareToken] = useState('');

  const handleOpenQuickShareImport = useCallback(() => {
    const trimmed = quickShareToken.trim();
    onOpenShareImport(trimmed || undefined);
    if (trimmed) {
      setQuickShareToken('');
    }
  }, [quickShareToken, onOpenShareImport]);

  // ── 2. Waiting Area TV URLs ───────────────────────────────────────────────
  const portalBase = useMemo(() => getPortalBaseUrl(), []);
  const tenantCtx = useMemo(() => resolveTenantContext(), []);
  const localLanTvUrl = useMemo<string>(
    () => resolveLocalLanTvUrl({ portalBaseUrl: portalBase }),
    [portalBase]
  );

  const resolvedTenantSlug = pickValidTvSlug(
    (settings as { tenantSlug?: string | null } | null)?.tenantSlug,
    opsSummary?.tenantSlug,
    workspaceProfile?.tenantSlug,
    license?.tenantSlug
  );

  const resolvedFacilitySlug = pickValidTvSlug(
    (settings as { facilitySlug?: string | null } | null)?.facilitySlug,
    opsSummary?.facilitySlug,
    license?.facilitySlug
  );

  const cloudTvUrl = useMemo<string>(() => {
    const tvSlugSource = {
      tenantSlug: resolvedTenantSlug,
      facilitySlug: resolvedFacilitySlug,
      tenantId: effectiveConfig?.tenantId ?? null,
      tvDisplayPin: effectiveConfig?.tvDisplayPin ?? null,
    };
    return buildCloudTvDisplayUrl(portalBase, tvSlugSource, tenantCtx, false);
  }, [
    portalBase,
    resolvedTenantSlug,
    resolvedFacilitySlug,
    effectiveConfig?.tenantId,
    effectiveConfig?.tvDisplayPin,
    tenantCtx,
  ]);

  // ── 3. Reception QR Check-In Placard State ────────────────────────────────
  const isJoinEnabled = effectiveConfig?.isJoinEnabled ?? true;
  const persistedJoinCode = (effectiveConfig?.joinCode ?? '').trim().toUpperCase();
  const hasPasscode = persistedJoinCode.length > 0;
  const persistedExpiresAt = useMemo<Date | null>(() => {
    if (!hasPasscode) return null;
    return parsePersistedJoinCodeExpiration(effectiveConfig?.joinCodeExpiresAt);
  }, [hasPasscode, effectiveConfig?.joinCodeExpiresAt]);

  const joinLinkActive = useMemo(
    () => isJoinCodeActive(isJoinEnabled, persistedExpiresAt),
    [isJoinEnabled, persistedExpiresAt]
  );
  const isJoinCodeExpired = isJoinEnabled && !joinLinkActive;
  const canShareOrPrintPlacard = isJoinEnabled && joinLinkActive;
  const effectiveTimeZoneId =
    timeZoneId || (settings as { timeZoneId?: string | null } | null)?.timeZoneId || undefined;
  const printedExpiresAtFormatted = useMemo(
    () => formatPrintedJoinCodeExpiration(persistedExpiresAt, effectiveTimeZoneId),
    [persistedExpiresAt, effectiveTimeZoneId]
  );

  const resolvedFacilityName = (
    facilityName ||
    settings?.clinicName ||
    opsSummary?.clinicName ||
    'Clinic EZ'
  ).trim();

  const effectiveLetterhead = useMemo<PrintLetterhead>(
    () => ({
      header:
        letterhead?.header ||
        settings?.letterheadHeader ||
        opsSummary?.letterheadHeader ||
        resolvedFacilityName,
      subHeader:
        letterhead?.subHeader ||
        settings?.letterheadSubHeader ||
        opsSummary?.letterheadSubHeader ||
        '',
      address:
        letterhead?.address ||
        settings?.letterheadAddress ||
        opsSummary?.letterheadAddress ||
        '',
      contact:
        letterhead?.contact ||
        settings?.letterheadContact ||
        opsSummary?.letterheadContact ||
        '',
      footer:
        letterhead?.footer ||
        settings?.letterheadFooter ||
        opsSummary?.letterheadFooter ||
        '',
      accreditationNumber:
        settings?.accreditationNumber || opsSummary?.accreditationNumber || undefined,
      dohLto: settings?.letterheadDohLto || opsSummary?.letterheadDohLto || undefined,
      logoUrl: settings?.primaryLogoUrl || opsSummary?.primaryLogoUrl || undefined,
    }),
    [letterhead, settings, opsSummary, resolvedFacilityName]
  );

  const effectiveBrandColorHex =
    settings?.letterheadAccentColorHex ||
    opsSummary?.letterheadAccentColorHex ||
    settings?.primaryColorHex ||
    opsSummary?.primaryColorHex ||
    undefined;

  const printColors = useMemo(
    () => resolveReceptionPlacardPrintPalette(effectiveBrandColorHex),
    [effectiveBrandColorHex, themeVersion]
  );

  const destinationJoinUrl = useMemo<string>(() => {
    if (persistedJoinCode) {
      return formatReceptionCodeUrl(portalBase, persistedJoinCode);
    }
    const { tenantSlug, facilitySlug } = resolvePublicJoinSlugs(tenantCtx, effectiveConfig, {
      tenantSlug: resolvedTenantSlug,
      facilitySlug: resolvedFacilitySlug,
    });
    return formatReceptionQrUrl(portalBase, tenantSlug, facilitySlug);
  }, [
    persistedJoinCode,
    portalBase,
    tenantCtx,
    effectiveConfig,
    resolvedTenantSlug,
    resolvedFacilitySlug,
  ]);

  const qrSpecimen = useMemo(() => {
    const matrix = generateQrMatrix(destinationJoinUrl || portalBase || '/');
    const pathData = buildQrPathData(matrix.modules);
    return {
      totalSize: matrix.size + 4,
      pathData,
    };
  }, [destinationJoinUrl, portalBase]);

  const handlePrintPlacard = useCallback(() => {
    if (!canShareOrPrintPlacard) return;
    void runAction('placard:print', async () => {
      try {
        const expiresAtFormatted = formatPrintedJoinCodeExpiration(
          persistedExpiresAt,
          effectiveTimeZoneId
        );
        const placardData = {
          facilityName: resolvedFacilityName,
          qrUrl: destinationJoinUrl,
          joinCode: persistedJoinCode || undefined,
          expiresAtFormatted,
          letterhead: effectiveLetterhead,
          brandColorHex: effectiveBrandColorHex,
        };

        let pdfUrl: string | undefined;
        try {
          pdfUrl = clinicService.getReceptionPlacardPdfUrl({
            qrUrl: destinationJoinUrl,
            joinCode: persistedJoinCode || undefined,
            expiresAt: expiresAtFormatted,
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
      }
    });
  }, [
    canShareOrPrintPlacard,
    runAction,
    resolvedFacilityName,
    destinationJoinUrl,
    persistedJoinCode,
    persistedExpiresAt,
    effectiveTimeZoneId,
    effectiveLetterhead,
    effectiveBrandColorHex,
  ]);

  // ── Shared Inline Error Banner for Operational Summary Failure ────────────
  const renderOpsErrorBanner = (subject: string) => (
    <View style={styles.warningBanner} testID="operations-config-error-banner">
      <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
      <View style={styles.warningContent}>
        <ThemedText variant="smallBold" color={theme.colors.warningText}>
          Could not load {subject}
        </ThemedText>
        <ThemedText variant="small" color={theme.colors.warningText}>
          {opsError || 'Please check your connection and try again.'}
        </ThemedText>
      </View>
      <Button
        title="Retry"
        icon="refresh"
        variant="secondary"
        size="sm"
        loading={opsLoading}
        onPress={() => void loadOperationsSummary()}
        testID="operations-config-retry-btn"
      />
    </View>
  );

  // ── Renderers ─────────────────────────────────────────────────────────────

  const renderShareImport = () => {
    if (!canImportPatient) {
      return (
        <Card>
          <EmptyState
            icon="lock"
            title="Access restricted"
            description="Ask a clinic administrator to enable patient registration access for your account."
          />
        </Card>
      );
    }

    return (
      <Card>
        <CardHeader
          title="Scan Patient Share QR / One-Time Code"
          subtitle="Import a visiting patient’s profile using their QR code or one-time share code."
          icon="scan"
        />

        <View style={rowStyle}>
          <View style={styles.flexFill}>
            <Input
              label="Optional share code, Clinic EZ ID, or link"
              placeholder="Paste an 8-character code (XXXX-XXXX), Clinic EZ ID + code, or QR link..."
              helperText="Paste an 8-character code (XXXX-XXXX), Clinic EZ ID: CE-XXXX-XXXX | Code: XXXX-XXXX, or a QR link — or leave blank to scan."
              value={quickShareToken}
              onChangeText={setQuickShareToken}
              onSubmitEditing={handleOpenQuickShareImport}
              returnKeyType="go"
              autoCapitalize="none"
              testID="quick-share-token-input"
            />
          </View>
          <Button
            title="Open Patient QR Scanner"
            icon="scan"
            variant="primary"
            onPress={handleOpenQuickShareImport}
            testID="open-share-import-btn"
          />
        </View>

        <View style={styles.infoPanel}>
          <ThemedText variant="smallBold">How Patient Check-In Import Works</ThemedText>
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            1. Ask the patient to open their Share QR or one-time share code in the ClinicEZ Patient App.
          </ThemedText>
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            2. Scan with the camera or enter the code on the next screen — you can also add them to today&apos;s queue.
          </ThemedText>
        </View>
      </Card>
    );
  };

  const renderWaitingTv = () => {
    const maskNames = effectiveConfig?.tvDisplayMaskPatientNames ?? true;
    const showPhysician = effectiveConfig?.tvDisplayShowPhysicianName ?? true;
    const hasPin = Boolean(
      effectiveConfig?.tvDisplayPin && effectiveConfig.tvDisplayPin.trim().length > 0
    );

    return (
      <Card>
        <CardHeader
          title="Waiting Room TV Queue Display"
          subtitle="Open the waiting-room TV screen (no login required) on a lobby monitor or smart TV."
          icon="tv"
          rightAction={
            canViewSettings && onOpenSettingsTab ? (
              <Button
                title="TV Settings"
                size="sm"
                variant="secondary"
                icon="settings"
                onPress={() => onOpenSettingsTab('general')}
              />
            ) : undefined
          }
        />

        {isConfigLoading ? (
          <SkeletonList rows={3} rowHeight={theme.sizes.controlMd} />
        ) : (
          <View style={styles.stackMd}>
            {!hasOperationalConfig ? (
              renderOpsErrorBanner('clinic TV display settings')
            ) : (
              <View style={styles.badgeRow}>
                <Badge
                  label={maskNames ? 'Patient Names Masked' : 'Full Names Shown'}
                  variant={maskNames ? 'success' : 'warning'}
                  size="sm"
                />
                <Badge
                  label={hasPin ? 'TV PIN Enabled' : 'No TV PIN'}
                  variant={hasPin ? 'info' : 'neutral'}
                  size="sm"
                />
                <Badge
                  label={showPhysician ? 'Clinician Names Shown' : 'Room / Station Only'}
                  variant="neutral"
                  size="sm"
                />
              </View>
            )}

            <View style={isCompact ? styles.tvLinksCol : styles.tvLinksRow}>
              {/* Local Wi-Fi Display */}
              <View style={[styles.linkCard, !isCompact && styles.flexFill]}>
                <View style={styles.linkHeader}>
                  <View style={styles.flexFill}>
                    <ThemedText variant="bodyBold">Clinic Wi-Fi / Local TV Link</ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Best for TVs connected to the same local clinic Wi-Fi.
                    </ThemedText>
                  </View>
                  <Badge label="Recommended" variant="routine" size="sm" />
                </View>
                <View style={styles.urlBox}>
                  <ThemedText
                    variant="code"
                    truncate
                    color={theme.colors.textSecondary}
                    testID="local-tv-url-text"
                  >
                    {localLanTvUrl}
                  </ThemedText>
                </View>
                <View style={styles.actionsRow}>
                  <Button
                    title="Open Local TV"
                    icon="externalLink"
                    variant="primary"
                    size="sm"
                    onPress={() =>
                      openExternalUrl(localLanTvUrl, 'Could not open Local Waiting Room TV display.')
                    }
                  />
                  <Button
                    title="Copy Link"
                    icon="copy"
                    variant="secondary"
                    size="sm"
                    loading={isBusy('tv:copy-local')}
                    onPress={() =>
                      handleCopyLink('tv:copy-local', localLanTvUrl, 'Local TV Display link')
                    }
                    testID="copy-local-tv-btn"
                  />
                </View>
              </View>

              {/* Cloud Smart TV Display */}
              <View style={[styles.linkCard, !isCompact && styles.flexFill]}>
                <View style={styles.linkHeader}>
                  <View style={styles.flexFill}>
                    <ThemedText variant="bodyBold">Cloud Smart TV Link</ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Open on any internet-connected smart TV using your clinic&apos;s web address.
                    </ThemedText>
                  </View>
                </View>
                {cloudTvUrl ? (
                  <>
                    <View style={styles.urlBox}>
                      <ThemedText
                        variant="code"
                        truncate
                        color={theme.colors.textSecondary}
                        testID="cloud-tv-url-text"
                      >
                        {cloudTvUrl}
                      </ThemedText>
                    </View>
                    <View style={styles.actionsRow}>
                      <Button
                        title="Open Cloud TV"
                        icon="externalLink"
                        variant="secondary"
                        size="sm"
                        onPress={() =>
                          openExternalUrl(cloudTvUrl, 'Could not open Cloud TV display.')
                        }
                      />
                      <Button
                        title="Copy Link"
                        icon="copy"
                        variant="secondary"
                        size="sm"
                        loading={isBusy('tv:copy-cloud')}
                        onPress={() =>
                          handleCopyLink('tv:copy-cloud', cloudTvUrl, 'Cloud TV Display link')
                        }
                        testID="copy-cloud-tv-btn"
                      />
                    </View>
                  </>
                ) : (
                  <EmptyState
                    icon="tv"
                    title="Cloud TV link not set up yet"
                    description="Set up your clinic web address in Settings to enable the Cloud Smart TV link."
                  />
                )}
              </View>
            </View>
          </View>
        )}
      </Card>
    );
  };

  const renderReceptionPlacard = () => (
    <Card>
      <CardHeader
        title="Front-Desk Check-In QR Poster"
        subtitle="Share the walk-in check-in link or print a fresh front-desk QR poster for patients."
        icon="qrCode"
        rightAction={
          isConfigLoading ? (
            <Skeleton width={72} height={theme.spacing.xl} radius={theme.radii.full} />
          ) : !hasOperationalConfig ? (
            <Badge label="Unavailable" variant="warning" size="sm" />
          ) : (
            <Badge
              label={!isJoinEnabled ? 'Disabled' : joinLinkActive ? 'Active' : 'Code Expired'}
              variant={!isJoinEnabled ? 'neutral' : joinLinkActive ? 'success' : 'warning'}
              size="sm"
            />
          )
        }
      />

      {isConfigLoading ? (
        <SkeletonList rows={4} rowHeight={theme.sizes.controlMd} />
      ) : !hasOperationalConfig ? (
        renderOpsErrorBanner('front-desk check-in status')
      ) : (
        <View style={isCompact ? styles.placardCol : styles.placardRow}>
          <View style={[styles.qrPreviewBox, !canShareOrPrintPlacard && styles.dimmed]}>
            <View
              style={[
                styles.qrFrame,
                {
                  backgroundColor: printColors.qrBackground,
                  borderColor: printColors.border,
                },
              ]}
              testID="operations-qr-frame"
            >
              <Svg
                width={156}
                height={156}
                viewBox={`0 0 ${qrSpecimen.totalSize} ${qrSpecimen.totalSize}`}
              >
                <Rect
                  width={qrSpecimen.totalSize}
                  height={qrSpecimen.totalSize}
                  fill={printColors.qrBackground}
                />
                <G transform="translate(2, 2)">
                  <Path d={qrSpecimen.pathData} fill={printColors.qrForeground} />
                </G>
              </Svg>
            </View>
            <ThemedText variant="smallBold" truncate>
              {resolvedFacilityName}
            </ThemedText>
            {hasPasscode ? (
              <View style={styles.passcodePill}>
                <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                  Passcode:
                </ThemedText>
                <ThemedText
                  variant="code"
                  truncate
                  color={theme.colors.primaryDark}
                  testID="placard-passcode-text"
                >
                  {persistedJoinCode}
                </ThemedText>
              </View>
            ) : (
              <Badge label="Open Check-In (No Passcode)" variant="neutral" size="sm" />
            )}
          </View>

          <View style={styles.placardDetails}>
            <View style={styles.stackSm}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Patient Registration Link
              </ThemedText>
              <View style={styles.urlBox}>
                <ThemedText
                  variant="code"
                  truncate
                  color={theme.colors.textSecondary}
                  testID="placard-join-url-text"
                >
                  {destinationJoinUrl}
                </ThemedText>
              </View>
              {hasPasscode && persistedExpiresAt && joinLinkActive ? (
                <ThemedText
                  variant="caption"
                  color={theme.colors.textMuted}
                  testID="placard-expiry-text"
                >
                  Passcode valid until: {printedExpiresAtFormatted}
                </ThemedText>
              ) : null}
            </View>

            {!isJoinEnabled ? (
              <View style={styles.warningBanner} testID="placard-paused-banner">
                <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                <ThemedText
                  variant="small"
                  color={theme.colors.warningText}
                  style={styles.flexFill}
                >
                  Walk-in self-check-in is currently paused in Clinic Settings. Printing QR posters and copying join links are disabled until an administrator re-enables it under Settings → General.
                </ThemedText>
              </View>
            ) : isJoinCodeExpired ? (
              <View style={styles.warningBanner} testID="placard-expired-banner">
                <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                <ThemedText
                  variant="small"
                  color={theme.colors.warningText}
                  style={styles.flexFill}
                >
                  Walk-in check-in passcode has expired. Printing QR posters and copying join links are disabled until an administrator rotates or extends the passcode under Settings → General.
                </ThemedText>
              </View>
            ) : null}

            <View style={styles.actionsRow}>
              <Button
                title="Print QR Poster PDF"
                icon="printer"
                variant="primary"
                loading={isBusy('placard:print')}
                disabled={!canShareOrPrintPlacard}
                onPress={handlePrintPlacard}
                testID="print-placard-pdf-btn"
              />
              <Button
                title="Copy Join Link"
                icon="copy"
                variant="secondary"
                loading={isBusy('placard:copy')}
                disabled={!canShareOrPrintPlacard}
                onPress={() =>
                  handleCopyLink('placard:copy', destinationJoinUrl, 'Patient Join Link')
                }
                testID="copy-placard-join-link-btn"
              />
              {canViewSettings && onOpenSettingsTab ? (
                <Button
                  title="Manage in Settings"
                  icon="settings"
                  variant="ghost"
                  onPress={() => onOpenSettingsTab('general')}
                />
              ) : null}
            </View>
          </View>
        </View>
      )}
    </Card>
  );

  return (
    <View style={styles.container}>
      <SegmentedControl
        options={subToolOptions}
        value={activeTool}
        onChange={onSelectTool}
        accessibilityLabel="Front-desk operations utilities"
      />

      {activeTool === 'share-import' ? renderShareImport() : null}
      {activeTool === 'waiting-tv' ? renderWaitingTv() : null}
      {activeTool === 'reception-placard' ? renderReceptionPlacard() : null}
    </View>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  return StyleSheet.create({
    container: {
      gap: scaleSpace(theme.spacing.lg),
    },
    flexFill: {
      flex: 1,
      minWidth: 0,
    },
    inputRow: {
      flexDirection: 'row',
      gap: scaleSpace(theme.spacing.sm),
      alignItems: 'flex-end',
    },
    inputCol: {
      flexDirection: 'column',
      gap: scaleSpace(theme.spacing.sm),
    },
    stackMd: {
      gap: scaleSpace(theme.spacing.md),
    },
    stackSm: {
      gap: scaleSpace(theme.spacing.xs),
    },
    infoPanel: {
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      gap: scaleSpace(theme.spacing.xs),
    },
    warningBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.warningBorder,
      backgroundColor: theme.colors.warningBg,
    },
    warningContent: {
      flex: 1,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.xs),
    },
    badgeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    tvLinksRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: scaleSpace(theme.spacing.md),
    },
    tvLinksCol: {
      flexDirection: 'column',
      gap: scaleSpace(theme.spacing.md),
    },
    linkCard: {
      minWidth: 0,
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      gap: scaleSpace(theme.spacing.sm),
      justifyContent: 'space-between',
    },
    linkHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: scaleSpace(theme.spacing.sm),
    },
    urlBox: {
      minWidth: 0,
      padding: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.sm,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    actionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
      alignItems: 'center',
    },
    placardRow: {
      flexDirection: 'row',
      gap: scaleSpace(theme.spacing.xl),
      alignItems: 'flex-start',
    },
    placardCol: {
      flexDirection: 'column',
      gap: scaleSpace(theme.spacing.lg),
    },
    qrPreviewBox: {
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      padding: scaleSpace(theme.spacing.lg),
      borderRadius: theme.radii.lg,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      maxWidth: '100%',
    },
    dimmed: {
      opacity: 0.55,
    },
    qrFrame: {
      padding: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
    },
    passcodePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.xs),
      maxWidth: '100%',
      paddingVertical: scaleSpace(theme.spacing.xs),
      paddingHorizontal: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.full,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      backgroundColor: theme.colors.primaryLight,
    },
    placardDetails: {
      flex: 1,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.md),
    },
  });
}
