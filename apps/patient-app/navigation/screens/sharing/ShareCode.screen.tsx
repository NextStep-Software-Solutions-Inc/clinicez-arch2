import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import type { StaticScreenProps } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import Badge from '@ui/Badge';
import Button from '@ui/Button';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import ShareScopeList from 'components/sharing/ShareScopeList';
import { useClinicalEmpathyTheme } from 'constants/clinicalEmpathy';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { useShareCode } from 'hooks/useShareCode';
import { SHARING_SCOPE_KEYS, type SharingScope } from 'services/api/wireEnums';
import {
  fromApiScopes,
  resolveScopeSelection,
  scopeLabel,
  setScopesEnabled,
  stringifyShareScopesParam,
  toApiScopes,
  type ScopeSelection,
} from 'services/sharing/scopes';
import { formatCountdown } from 'services/sharing/shareCode';

export type ShareCodeRouteParams = {
  scopes?: readonly SharingScope[] | string;
};

type Props = StaticScreenProps<ShareCodeRouteParams | undefined>;
type CopyTarget = 'both' | 'code' | 'id' | null;

const COPY_FEEDBACK_MS = 2000;

export default function ShareCodeScreen({ route }: Props) {
  const routeScopes = route?.params?.scopes;
  const routeScopesKey = routeScopes === undefined ? undefined : stringifyShareScopesParam(routeScopes);
  const lastRouteScopesKeyRef = useRef<string | undefined>(routeScopesKey);

  const patientId = usePatientId();
  const { colors, radii, sizes, spacing } = useAppTheme();
  const ce = useClinicalEmpathyTheme();
  const { isDesktop } = useScreenLayout();
  const [selection, setSelection] = useState<ScopeSelection>(() => resolveScopeSelection(routeScopes));
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (routeScopesKey === undefined) {
      lastRouteScopesKeyRef.current = undefined;
      return;
    }
    if (lastRouteScopesKeyRef.current !== routeScopesKey) {
      lastRouteScopesKeyRef.current = routeScopesKey;
      setSelection(resolveScopeSelection(routeScopes));
    }
  }, [routeScopes, routeScopesKey]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const scopes = toApiScopes(selection);
  const { code, secondsLeft, expired, error, isGenerating, generate } = useShareCode(patientId, scopes);

  const toggleScope = useCallback((scope: SharingScope, enabled: boolean) => {
    setSelection((current) => ({ ...current, [scope]: enabled }));
  }, []);

  const toggleScopeGroup = useCallback((groupScopes: readonly SharingScope[], enabled: boolean) => {
    setSelection((current) => setScopesEnabled(current, groupScopes, enabled));
  }, []);

  const selectAllScopes = useCallback(() => {
    setSelection(fromApiScopes(SHARING_SCOPE_KEYS));
  }, []);

  const copyValue = useCallback(async (value: string, target: Exclude<CopyTarget, null>) => {
    try {
      await Clipboard.setStringAsync(value);
      setCopiedTarget(target);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedTarget(null), COPY_FEEDBACK_MS);
    } catch {
      // Ignore clipboard failures on unsupported environments
    }
  }, []);

  const errorBanner = error ? (
    <View
      accessibilityRole="alert"
      style={[
        styles.noticeBanner,
        {
          backgroundColor: colors.emergencyBg,
          borderColor: colors.emergencyBorder,
          borderWidth: sizes.borderWidth,
          borderRadius: radii.lg,
          padding: spacing.md,
          gap: spacing.sm,
        },
      ]}
    >
      <AppIcon name="alert" size={18} color="emergencyText" />
      <ThemedText variant="small" color="emergencyText" style={[styles.flex, editorialType.subtitle]}>
        {error}
      </ThemedText>
    </View>
  ) : null;

  const codePanelSection = code ? (
    <View style={{ gap: spacing.md }}>
      {errorBanner}
      <View
        style={[
          styles.surfaceCard,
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
        style={{ padding: spacing.lg, gap: spacing.md }}
      >
        <View style={[styles.gradientTopRow, { gap: spacing.sm }]}>
          <View style={[styles.brandCluster, { gap: spacing.sm }]}>
            <View
              style={[
                styles.iconBadge,
                {
                  backgroundColor: ce.colors.glassWaveBg,
                  borderRadius: radii.md,
                },
              ]}
            >
              <AppIcon name="key" size={18} color={ce.colors.onPrimary} />
            </View>
            <Text style={[ce.typography.overline, { color: ce.colors.healthPassMuted }]}>
              YOUR ONE-TIME CODE
            </Text>
          </View>

          <View
            style={[
              styles.countdownPill,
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
              {`Expires in ${formatCountdown(secondsLeft)}`}
            </Text>
          </View>
        </View>

        <ThemedText
          variant="display"
          selectable
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.codeText, { color: ce.colors.onPrimary }]}
          accessibilityLabel={`Share code ${code.code.split('').join(' ')}`}
        >
          {code.code}
        </ThemedText>
      </LinearGradient>

      <View style={{ padding: spacing.lg, gap: spacing.md }}>
        <View style={{ gap: spacing.xxs }}>
          <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>
            Read both your code and Clinic EZ ID to staff
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            Single use. Staff must enter your Clinic EZ ID together with this one-time code to fetch your records.
          </ThemedText>
        </View>

        <View style={[styles.row, { gap: spacing.xs }]}>
          {code.scopes.map((scope) => (
            <Badge key={scope} label={scopeLabel(scope)} tone="info" size="sm" />
          ))}
        </View>

        <View
          style={[
            styles.idBox,
            {
              backgroundColor: colors.surfaceSubtle,
              borderColor: colors.borderLight,
              borderWidth: sizes.borderWidth,
              borderRadius: radii.lg,
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.sm,
            },
          ]}
        >
          <View style={styles.flex}>
            <ThemedText variant="caption" color="textMuted">
              YOUR CLINIC EZ ID
            </ThemedText>
            <Pressable
              onPress={() => void copyValue(code.clinicEzId, 'id')}
              accessibilityRole="button"
              accessibilityLabel={copiedTarget === 'id' ? 'Clinic EZ ID copied' : 'Copy Clinic EZ ID'}
              style={({ pressed }) => [
                styles.idInlineCopyRow,
                {
                  gap: spacing.xs,
                  opacity: pressed ? 0.72 : 1,
                },
                Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
              ]}
            >
              <ThemedText variant="h3" selectable>
                {code.clinicEzId}
              </ThemedText>
              <AppIcon
                name={copiedTarget === 'id' ? 'check' : 'copy'}
                size={15}
                color={copiedTarget === 'id' ? 'successText' : 'primaryText'}
              />
            </Pressable>
          </View>
        </View>

        <View style={{ gap: spacing.sm }}>
          <Button
            label={copiedTarget === 'both' ? 'Copied ID & Code' : 'Copy ID & Code'}
            icon={copiedTarget === 'both' ? 'check' : 'copy'}
            variant="primary"
            shape="pill"
            fullWidth
            onPress={() => void copyValue(`Clinic EZ ID: ${code.clinicEzId} | Code: ${code.code}`, 'both')}
          />
          <Button
            label={copiedTarget === 'code' ? 'Code copied' : 'Copy code only'}
            icon={copiedTarget === 'code' ? 'check' : 'copy'}
            variant="outline"
            shape="pill"
            fullWidth
            onPress={() => void copyValue(code.code, 'code')}
          />
          <Button
            label="Generate new code"
            icon="rotateCcw"
            variant="secondary"
            shape="pill"
            fullWidth
            loading={isGenerating}
            disabled={scopes.length === 0 || !patientId}
            onPress={generate}
          />
        </View>
      </View>
      </View>
    </View>
  ) : (
    <View style={{ gap: spacing.md }}>
      {expired ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.noticeBanner,
            {
              backgroundColor: colors.warningBg,
              borderColor: colors.warningBorder,
              borderWidth: sizes.borderWidth,
              borderRadius: radii.lg,
              padding: spacing.md,
              gap: spacing.sm,
            },
          ]}
        >
          <AppIcon name="clock" size={18} color="warningText" />
          <View style={styles.flex}>
            <ThemedText variant="bodyMedium" color="warningText" style={editorialType.rowTitle}>
              The code expired
            </ThemedText>
            <ThemedText variant="small" color="warningText" style={editorialType.subtitle}>
              For your safety it was removed from the screen. Generate a new code when you are ready.
            </ThemedText>
          </View>
        </View>
      ) : null}

      {errorBanner}

      <View
        style={[
          styles.surfaceCard,
          ce.elevation.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.borderLight,
            borderWidth: sizes.borderWidth,
            borderRadius: radii.xl,
            padding: spacing.lg,
            gap: spacing.md,
          },
        ]}
      >
        <View style={[styles.readyRow, { gap: spacing.md }]}>
          <View
            style={[
              styles.readyIconBox,
              {
                backgroundColor: colors.primarySubtle,
                borderRadius: radii.full,
              },
            ]}
          >
            <AppIcon name="key" size={20} color="primaryText" />
          </View>
          <View style={[styles.flex, { gap: spacing.xxs }]}>
            <ThemedText variant="h3" style={editorialType.sectionTitle}>
              Ready to generate
            </ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              Staff will enter your Clinic EZ ID and this 8-character code. Each code works once and expires after 10 minutes.
            </ThemedText>
          </View>
        </View>

        <Button
          label={expired ? 'Generate new code' : 'Generate one-time code'}
          icon="key"
          variant="primary"
          shape="pill"
          fullWidth
          loading={isGenerating}
          disabled={scopes.length === 0 || !patientId}
          onPress={generate}
        />
      </View>
    </View>
  );

  const scopesSection = (
    <ShareScopeList
      selection={selection}
      onToggle={toggleScope}
      onToggleGroup={toggleScopeGroup}
      onSelectAll={selectAllScopes}
      note={code ? 'Changes apply the next time you generate a code.' : undefined}
    />
  );

  return (
    <DetailScreenScaffold
      headerTitle="One-Time Check-In Code"
      headerSubtitle="Fallback check-in without QR"
      maxWidth={isDesktop ? SCREEN_MAX_WIDTH.content : SCREEN_MAX_WIDTH.detail}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
          FALLBACK CHECK-IN
        </ThemedText>
        <DetailHeroTitle style={editorialType.hero}>Share with a one-time code</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Generate a temporary code to read aloud or show to clinic staff when scanning is unavailable.
        </ThemedText>
      </View>

      {isDesktop ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={styles.desktopCodeCol}>{codePanelSection}</View>
          <View style={styles.desktopScopesCol}>{scopesSection}</View>
        </View>
      ) : (
        <View style={{ gap: spacing.xl }}>
          {codePanelSection}
          {scopesSection}
        </View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  desktopColumns: { flexDirection: 'row', alignItems: 'flex-start', width: '100%' },
  desktopCodeCol: { flex: 5, minWidth: 320 },
  desktopScopesCol: { flex: 7, minWidth: 0 },
  surfaceCard: { width: '100%', overflow: 'hidden' },
  gradientTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandCluster: { flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 },
  iconBadge: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  countdownPill: { borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  codeText: { fontFamily: 'monospace', letterSpacing: 4, textAlign: 'center' },
  idBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  idInlineCopyRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  noticeBanner: { flexDirection: 'row', alignItems: 'flex-start' },
  readyRow: { flexDirection: 'row', alignItems: 'flex-start' },
  readyIconBox: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
});
