import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useUser } from '@clerk/expo';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import Button from '@ui/Button';
import { AppIcon } from '@ui/Icon';
import IconButton from '@ui/IconButton';
import ThemedText from '@ui/ThemedText';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import CountdownRing from 'components/sharing/CountdownRing';
import QrCodeView from 'components/sharing/QrCodeView';
import RedemptionPicker from 'components/sharing/RedemptionPicker';
import RotatingQr from 'components/sharing/RotatingQr';
import ShareScopeList from 'components/sharing/ShareScopeList';
import { useClinicalEmpathyTheme } from 'constants/clinicalEmpathy';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { useShareQr } from 'hooks/useShareQr';
import type { PatientHealthPassDto } from 'services/api/homeApi';
import type { SharingScope } from 'services/api/wireEnums';
import { loadLocalHomeDashboardSnapshot } from 'services/home/homeDashboardService';
import { DEFAULT_SHARE_REDEMPTIONS, type ShareRedemptions } from 'services/sharing/redemptions';
import {
  SHARING_SCOPES,
  countSelectedScopes,
  defaultScopeSelection,
  fromApiScopes,
  toApiScopes,
  type ScopeSelection,
} from 'services/sharing/scopes';
import { SHARING_SCOPE_KEYS } from 'services/api/wireEnums';

const COPY_FEEDBACK_MS = 2000;

export default function ShareRecordsScreen() {
  const patientId = usePatientId();
  const navigation = useNavigation<any>();
  const { user } = useUser();
  const { colors, spacing, radii, sizes } = useAppTheme();
  const ce = useClinicalEmpathyTheme();
  const layout = useScreenLayout();
  const { isDesktop, width } = layout;

  const [selection, setSelection] = useState<ScopeSelection>(defaultScopeSelection);
  const [maxRedemptions, setMaxRedemptions] = useState<ShareRedemptions>(DEFAULT_SHARE_REDEMPTIONS);
  const [localPass, setLocalPass] = useState<PatientHealthPassDto | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [enlargedVisible, setEnlargedVisible] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fallbackUser = useMemo(
    () => ({
      firstName: user?.firstName,
      lastName: user?.lastName,
      fullName: user?.fullName,
      imageUrl: user?.imageUrl,
    }),
    [user?.firstName, user?.fullName, user?.imageUrl, user?.lastName],
  );

  useEffect(() => {
    let active = true;
    void loadLocalHomeDashboardSnapshot(patientId, fallbackUser)
      .then((snapshot) => {
        if (active) setLocalPass(snapshot.healthPass);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [patientId, fallbackUser]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const scopes = toApiScopes(selection);
  const selectedCount = countSelectedScopes(selection);
  const qr = useShareQr(patientId, scopes, maxRedemptions);

  const cachedClinicEzId =
    localPass?.clinicEzId && localPass.clinicEzId !== 'PC-0000-01' ? localPass.clinicEzId : null;
  const clinicEzId = qr.session?.token.clinicEzId ?? cachedClinicEzId;
  const displayFullName = localPass?.fullName ?? user?.fullName ?? 'Patient';
  const bloodGroupDisplay = localPass?.bloodGroupDisplay ?? null;

  const toggleScope = useCallback((scope: SharingScope, enabled: boolean) => {
    setSelection((current) => ({ ...current, [scope]: enabled }));
  }, []);

  const selectAllScopes = useCallback(() => {
    setSelection(fromApiScopes(SHARING_SCOPE_KEYS));
  }, []);

  const resetDefaultScopes = useCallback(() => {
    setSelection(defaultScopeSelection());
  }, []);

  const copyClinicEzId = useCallback(async () => {
    if (!clinicEzId) return;
    try {
      await Clipboard.setStringAsync(clinicEzId);
      setCopiedId(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(false), COPY_FEEDBACK_MS);
    } catch {
      // Ignore clipboard failures on unsupported environments
    }
  }, [clinicEzId]);

  const statusPillLabel =
    scopes.length === 0
      ? 'Select sections'
      : qr.isOffline
        ? 'Offline'
        : !qr.session
          ? 'Preparing…'
          : qr.secondsLeft === 0 || qr.isRefreshing
            ? 'Refreshing…'
            : 'Ready to scan';

  const effectiveScans = qr.session?.token.maxRedemptions ?? maxRedemptions;
  const enlargedQrSize = Math.min(Math.max(width - 112, 220), 300);

  const passCardSection = (
    <View
      style={[
        styles.passCard,
        ce.elevation.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.borderLight,
          borderWidth: sizes.borderWidth,
          borderRadius: radii.xl,
        },
      ]}
    >
      <LinearGradient
        colors={[ce.colors.primaryGradientStart, ce.colors.primaryGradientEnd]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: spacing.lg, gap: spacing.sm }}
      >
        <View style={[styles.passHeaderTop, { gap: spacing.sm }]}>
          <View style={[styles.passBrandRow, { gap: spacing.sm }]}>
            <View
              style={[
                styles.waveBadge,
                {
                  backgroundColor: ce.colors.glassWaveBg,
                  borderRadius: radii.md,
                },
              ]}
            >
              <AppIcon name="qrCode" size={18} color={ce.colors.onPrimary} />
            </View>
            <Text style={[ce.typography.overline, { color: ce.colors.healthPassMuted }]}>
              CLINIC CHECK-IN HEALTH PASS
            </Text>
          </View>

          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: ce.colors.glassPillBg,
                borderColor: ce.colors.glassPillBorder,
                borderRadius: radii.full,
                paddingHorizontal: spacing.sm + spacing.xxs,
                paddingVertical: spacing.xxs + 1,
              },
            ]}
          >
            <Text style={[ce.typography.labelSm, { color: ce.colors.onPrimary }]}>
              {statusPillLabel}
            </Text>
          </View>
        </View>

        <Text
          numberOfLines={1}
          style={[ce.typography.headlineMd, { color: ce.colors.onPrimary }]}
        >
          {displayFullName}
        </Text>

        <View style={[styles.pillsRow, { gap: spacing.sm }]}>
          <View
            style={[
              styles.idPill,
              {
                backgroundColor: ce.colors.onPrimary,
                borderRadius: radii.full,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.xs,
              },
            ]}
          >
            <Text selectable style={[ce.typography.labelSm, { color: ce.colors.primaryDeep }]}>
              {clinicEzId ?? '—'}
            </Text>
          </View>

          <Pressable
            onPress={() => void copyClinicEzId()}
            disabled={!clinicEzId}
            accessibilityRole="button"
            accessibilityLabel={copiedId ? 'Clinic EZ ID copied' : 'Copy Clinic EZ ID'}
            style={({ pressed }) => [
              styles.glassPill,
              {
                backgroundColor: ce.colors.glassPillBg,
                borderColor: ce.colors.glassPillBorder,
                borderRadius: radii.full,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.xs,
                gap: spacing.xs,
                opacity: !clinicEzId ? 0.5 : pressed ? 0.78 : 1,
              },
              Platform.OS === 'web' && clinicEzId
                ? ({ cursor: 'pointer' } as unknown as ViewStyle)
                : null,
            ]}
          >
            <AppIcon
              name={copiedId ? 'check' : 'copy'}
              size={12}
              color={ce.colors.onPrimary}
            />
            <Text style={[ce.typography.labelSm, { color: ce.colors.onPrimary }]}>
              {copiedId ? 'Copied' : 'Copy ID'}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => navigation.navigate('Main', { screen: 'PersonalDemographicsScreen' })}
            accessibilityRole="button"
            accessibilityLabel={
              bloodGroupDisplay
                ? `Blood Type: ${bloodGroupDisplay}`
                : 'Add blood type in health profile'
            }
            style={({ pressed }) => [
              styles.glassPill,
              {
                backgroundColor: ce.colors.glassPillBg,
                borderColor: ce.colors.glassPillBorder,
                borderRadius: radii.full,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.xs,
                gap: spacing.xs,
                opacity: pressed ? 0.78 : 1,
              },
              Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
            ]}
          >
            <AppIcon name="droplet" size={12} color={ce.colors.mintAvatarBg} />
            <Text style={[ce.typography.labelSm, { color: ce.colors.healthPassMuted }]}>
              Blood Type:{' '}
              <Text style={[ce.typography.labelSm, { color: ce.colors.mintAvatarBg }]}>
                {bloodGroupDisplay ?? 'Not added'}
              </Text>
            </Text>
          </Pressable>
        </View>
      </LinearGradient>

      <View style={{ padding: spacing.lg }}>
        <RotatingQr
          state={qr}
          hasScopes={scopes.length > 0}
          maxRedemptions={maxRedemptions}
          onRefresh={qr.refresh}
          onEnlarge={() => setEnlargedVisible(true)}
          onResetScopes={resetDefaultScopes}
        />
      </View>

      <View
        style={[
          styles.passFooter,
          {
            backgroundColor: colors.surfaceSubtle,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            gap: spacing.sm,
          },
        ]}
      >
        <View style={styles.footerIconWrap}>
          <AppIcon name="shieldCheck" size={15} color="primaryText" />
        </View>
        <ThemedText variant="small" color="textSecondary" style={[styles.flex, editorialType.subtitle]}>
          {`Sharing ${selectedCount} of ${SHARING_SCOPES.length} sections · Give your Clinic EZ ID to staff if they cannot scan.`}
        </ThemedText>
      </View>
    </View>
  );

  const quickActionsSection = (
    <View style={{ gap: spacing.sm }}>
      <Button
        label="Can't scan? Share by code"
        icon="key"
        variant="outline"
        shape="pill"
        fullWidth
        onPress={() => navigation.navigate('Main', { screen: 'ShareCodeScreen', params: { scopes } })}
      />
      <Button
        label="Manage access and activity"
        icon="shield"
        variant="secondary"
        shape="pill"
        fullWidth
        onPress={() => navigation.navigate('Main', { screen: 'AccessGrantsScreen' })}
      />
    </View>
  );

  const controlsSection = (
    <View style={{ gap: spacing.xl }}>
      <RedemptionPicker value={maxRedemptions} onChange={setMaxRedemptions} />
      <ShareScopeList
        selection={selection}
        onToggle={toggleScope}
        onSelectAll={selectAllScopes}
        onResetDefaults={resetDefaultScopes}
      />
    </View>
  );

  return (
    <>
      <DetailScreenScaffold
        headerTitle="Clinic Check-In Health Pass"
        headerSubtitle={clinicEzId ?? 'Clinic check-in & sharing'}
        maxWidth={isDesktop ? SCREEN_MAX_WIDTH.content : SCREEN_MAX_WIDTH.detail}
        refreshing={qr.isRefreshing}
        onRefresh={qr.refresh}
        headerRight={
          <IconButton
            icon="shield"
            tone="outline"
            size={18}
            hitSize={36}
            accessibilityLabel="Who has access"
            tooltipPlacement="bottom"
            onPress={() => navigation.navigate('Main', { screen: 'AccessGrantsScreen' })}
          />
        }
      >
        <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
          <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
            CLINIC CHECK-IN
          </ThemedText>
          <DetailHeroTitle style={editorialType.hero}>Clinic Check-In Health Pass</DetailHeroTitle>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            Show your pass at clinic check-in to identify yourself and share the health sections you choose.
          </ThemedText>
        </View>

        {isDesktop ? (
          <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
            <View style={[styles.desktopPassCol, { gap: spacing.lg }]}>
              {passCardSection}
              {quickActionsSection}
            </View>
            <View style={styles.desktopControlsCol}>{controlsSection}</View>
          </View>
        ) : (
          <View style={{ gap: spacing.xl }}>
            <View style={{ gap: spacing.md }}>
              {passCardSection}
              {quickActionsSection}
            </View>
            {controlsSection}
          </View>
        )}
      </DetailScreenScaffold>

      <Modal
        visible={enlargedVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEnlargedVisible(false)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: ce.colors.backdropScrim, padding: spacing.lg }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close enlarged QR modal"
            style={StyleSheet.absoluteFill}
            onPress={() => setEnlargedVisible(false)}
          />
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.borderLight,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.xl,
                padding: spacing.xl,
                gap: spacing.lg,
              },
            ]}
          >
            <View style={[styles.modalHeader, { gap: spacing.sm }]}>
              <View style={styles.flex}>
                <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
                  CLINIC CHECK-IN HEALTH PASS
                </ThemedText>
                <ThemedText variant="h3" style={editorialType.sectionTitle}>
                  {displayFullName}
                </ThemedText>
              </View>
              <IconButton
                icon="close"
                tone="outline"
                size={18}
                hitSize={36}
                accessibilityLabel="Close enlarged QR code"
                onPress={() => setEnlargedVisible(false)}
              />
            </View>

            {qr.session ? (
              <View style={[styles.modalQrBody, { gap: spacing.md }]}>
                <QrCodeView
                  value={qr.session.token.token}
                  size={enlargedQrSize}
                  accessibilityLabel="Enlarged QR code for clinic check-in"
                />
                <View style={[styles.modalStatusRow, { gap: spacing.md }]}>
                  <CountdownRing fraction={qr.fraction} secondsLeft={qr.secondsLeft} />
                  <View style={styles.flex}>
                    <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>
                      {qr.secondsLeft === 0 ? 'Refreshing pass code…' : 'Show this QR to clinic staff'}
                    </ThemedText>
                    <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                      {effectiveScans === 1
                        ? 'Single-use · renews automatically'
                        : `Up to ${effectiveScans} scans · renews automatically`}
                    </ThemedText>
                  </View>
                </View>
              </View>
            ) : (
              <View style={[styles.modalNotice, { gap: spacing.sm, paddingVertical: spacing.lg }]}>
                <AppIcon name={qr.isOffline ? 'wifiOff' : 'refresh'} size={24} color="textMuted" />
                <ThemedText variant="small" color="textSecondary" style={styles.centerText}>
                  {qr.isOffline
                    ? 'You are offline. Your Clinic EZ ID below still works.'
                    : qr.error ?? 'Refreshing your QR code…'}
                </ThemedText>
              </View>
            )}

            <View
              style={[
                styles.modalIdFooter,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderRadius: radii.lg,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.sm,
                },
              ]}
            >
              <ThemedText variant="caption" color="textMuted">
                CLINIC EZ ID
              </ThemedText>
              <ThemedText variant="h3" selectable>
                {clinicEzId ?? '—'}
              </ThemedText>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  desktopColumns: { flexDirection: 'row', alignItems: 'flex-start', width: '100%' },
  desktopPassCol: { flex: 5, minWidth: 320 },
  desktopControlsCol: { flex: 7, minWidth: 0 },
  passCard: { width: '100%', overflow: 'hidden' },
  passHeaderTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  passBrandRow: { flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 },
  waveBadge: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  statusPill: { borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  pillsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  idPill: { alignItems: 'center', justifyContent: 'center' },
  glassPill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1 },
  passFooter: { flexDirection: 'row', alignItems: 'flex-start' },
  footerIconWrap: { height: 20, justifyContent: 'center' },
  modalOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  modalCard: { width: '100%', maxWidth: 420 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalQrBody: { alignItems: 'center' },
  modalStatusRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  modalNotice: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  modalIdFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
