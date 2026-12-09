import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { format } from 'date-fns';
import Badge from '@ui/Badge';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import ThemedText from '@ui/ThemedText';
import { dialog } from '@utils/dialog';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { useClinicalEmpathyTheme } from 'constants/clinicalEmpathy';
import { editorialType } from 'constants/editorialTypography';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { useAccessGrants } from 'hooks/useSharing';
import { ApiError } from 'services/api/apiClient';
import { revokeAccessGrant, type AccessGrantDto } from 'services/api/sharingApi';
import { exportPatientData } from 'services/sharing/exportService';
import {
  canRevokeGrant,
  grantSourceLabel,
  grantStatusChip,
  revokeConfirmationMessage,
} from 'services/sharing/presentation';
import { scopeLabel } from 'services/sharing/scopes';

const DATE_FORMAT = 'MMM d, yyyy h:mm a';

function describeError(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.firstMessage : fallback;
}

function grantDates(grant: AccessGrantDto): string {
  const granted = `Granted ${format(new Date(grant.createdAt), DATE_FORMAT)}`;
  if (grant.revokedAt) return `${granted} · Revoked ${format(new Date(grant.revokedAt), DATE_FORMAT)}`;
  const verb = grant.status === 'Expired' ? 'Expired' : 'Expires';
  return `${granted} · ${verb} ${format(new Date(grant.expiresAt), DATE_FORMAT)}`;
}

function chunkPairs<T>(items: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push(items.slice(i, i + 2));
  }
  return rows;
}

export default function AccessGrantsScreen() {
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const navigation = useNavigation<any>();
  const { colors, radii, sizes, spacing } = useAppTheme();
  const ce = useClinicalEmpathyTheme();
  const { isDesktop } = useScreenLayout();
  const { data: grants, error, isLoading, isValidating, mutate } = useAccessGrants(patientId);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const revoke = async (grant: AccessGrantDto) => {
    const confirmed = await dialog.confirm({
      title: 'Revoke access?',
      message: revokeConfirmationMessage(grant.facilityName),
      confirmLabel: 'Revoke access',
      destructive: true,
    });
    if (!confirmed) return;

    setRevokingId(grant.id);
    try {
      await revokeAccessGrant(getToken, patientId, grant.id);
      await mutate();
    } catch (err) {
      dialog.alert('Could not revoke access', describeError(err, 'Check your connection and try again.'));
    } finally {
      setRevokingId(null);
    }
  };

  const exportData = async () => {
    setExporting(true);
    try {
      await exportPatientData(getToken, patientId);
    } catch (err) {
      dialog.alert('Export failed', describeError(err, 'Could not export your data. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  const renderGrantCard = (grant: AccessGrantDto, index: number) => {
    const status = grantStatusChip(grant.status);
    return (
      <MotionCardEnter key={grant.id} index={index}>
        <View
          style={[
            styles.grantCard,
            ce.elevation.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.borderLight,
              borderWidth: sizes.borderWidth,
              borderRadius: radii.xl,
              padding: spacing.lg,
              gap: spacing.sm,
            },
          ]}
        >
          <View style={[styles.headerRow, { gap: spacing.sm }]}>
            <View style={styles.flex}>
              <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>
                {grant.facilityName ?? 'Unknown facility'}
              </ThemedText>
              <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                {grantSourceLabel(grant.source)}
                {grant.purpose ? ` · ${grant.purpose}` : ''}
              </ThemedText>
            </View>
            <Badge label={status.label} tone={status.tone} icon={status.icon} size="sm" />
          </View>

          <View style={[styles.scopes, { gap: spacing.xs }]}>
            {grant.scopes.map((scope) => (
              <Badge key={scope} label={scopeLabel(scope)} tone="info" size="sm" />
            ))}
          </View>

          <ThemedText variant="caption" color="textMuted">
            {grantDates(grant)}
          </ThemedText>

          <View style={[styles.cardActions, { gap: spacing.sm, marginTop: spacing.xs }]}>
            <Button
              label="View activity"
              variant="ghost"
              size="sm"
              shape="pill"
              onPress={() =>
                navigation.navigate('Main', { screen: 'AccessLogScreen', params: { grantId: grant.id } })
              }
            />
            {canRevokeGrant(grant.status) ? (
              <Button
                label="Revoke"
                variant="danger"
                size="sm"
                shape="pill"
                loading={revokingId === grant.id}
                disabled={revokingId !== null}
                onPress={() => revoke(grant)}
              />
            ) : null}
          </View>
        </View>
      </MotionCardEnter>
    );
  };

  return (
    <DetailScreenScaffold
      headerTitle="Who has access"
      headerSubtitle="Clinic record permissions"
      maxWidth={isDesktop ? SCREEN_MAX_WIDTH.content : SCREEN_MAX_WIDTH.detail}
      onRefresh={() => void mutate()}
      refreshing={isValidating && !isLoading}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
          PRIVACY &amp; ACCESS
        </ThemedText>
        <DetailHeroTitle style={editorialType.hero}>Who has access</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Review clinics with permission to view your shared records, inspect activity, or revoke access anytime.
        </ThemedText>
      </View>

      <View style={[styles.actions, { gap: spacing.sm }]}>
        <Button
          label="Access activity"
          icon="history"
          variant="outline"
          size="sm"
          shape="pill"
          onPress={() => navigation.navigate('Main', { screen: 'AccessLogScreen', params: {} })}
        />
        <Button
          label="Export my data"
          icon="download"
          variant="outline"
          size="sm"
          shape="pill"
          loading={exporting}
          onPress={exportData}
        />
      </View>

      {isLoading ? (
        <View style={{ gap: spacing.md }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error && !grants ? (
        <EmptyState
          centered
          icon="alert"
          title="Could not load access"
          message={describeError(error, 'Check your connection and pull down to retry.')}
          actionLabel="Retry"
          onActionPress={() => void mutate()}
        />
      ) : !grants || grants.length === 0 ? (
        <EmptyState
          centered
          icon="shieldCheck"
          title="No one has access yet"
          message="When you share your Health Pass QR or book with a facility, the access you grant appears here."
          actionLabel="Open Health Pass"
          onActionPress={() => navigation.navigate('Main', { screen: 'ShareRecordsScreen' })}
        />
      ) : isDesktop ? (
        <View style={{ gap: spacing.md }}>
          {chunkPairs(grants).map((pair, rowIndex) => (
            <View key={pair[0].id} style={[styles.desktopRow, { gap: spacing.md }]}>
              <View style={styles.desktopCol}>{renderGrantCard(pair[0], rowIndex * 2)}</View>
              <View style={styles.desktopCol}>
                {pair[1] ? renderGrantCard(pair[1], rowIndex * 2 + 1) : null}
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={{ gap: spacing.md }}>
          {grants.map((grant, index) => renderGrantCard(grant, index))}
        </View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
  desktopRow: { flexDirection: 'row', alignItems: 'stretch', width: '100%' },
  desktopCol: { flex: 1, minWidth: 0 },
  grantCard: { width: '100%' },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start' },
  scopes: { flexDirection: 'row', flexWrap: 'wrap' },
  cardActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
