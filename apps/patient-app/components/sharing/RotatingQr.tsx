import React from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import ThemedText from '@ui/ThemedText';
import Button from '@ui/Button';
import IconButton from '@ui/IconButton';
import { AppIcon } from '@ui/Icon';
import { Skeleton } from '@ui/Skeleton';
import { editorialType } from 'constants/editorialTypography';
import type { ShareQrState } from '../../hooks/useShareQr';
import { useAppTheme } from '../../contexts/ThemeContext';
import CountdownRing from './CountdownRing';
import QrCodeView from './QrCodeView';

const QR_SIZE = 200;

interface RotatingQrProps {
  state: ShareQrState;
  hasScopes: boolean;
  maxRedemptions?: number;
  onRefresh?: () => void;
  onEnlarge?: () => void;
  onResetScopes?: () => void;
}

/** Rotating share QR with countdown, tap-to-enlarge well, plus loading / offline / error / empty states. */
export default function RotatingQr({
  state,
  hasScopes,
  maxRedemptions,
  onRefresh,
  onEnlarge,
  onResetScopes,
}: RotatingQrProps) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { session, error, isOffline, isRefreshing, isExpired, fraction, secondsLeft } = state;
  const expired = session !== null && (isExpired ?? false);
  const effectiveScans = session?.token.maxRedemptions ?? maxRedemptions ?? 1;

  if (!hasScopes) {
    return (
      <Notice
        icon="info"
        message="Select at least one section to generate your check-in QR code."
        actionLabel={onResetScopes ? 'Restore defaults' : undefined}
        onActionPress={onResetScopes}
      />
    );
  }

  if (!session) {
    if (isOffline) {
      return (
        <Notice
          icon="wifiOff"
          message="You are offline. Your Clinic EZ ID above still works — a new QR code generates automatically when you reconnect."
        />
      );
    }
    if (error) {
      return (
        <Notice
          icon="alert"
          message={error}
          actionLabel={onRefresh ? 'Try again' : undefined}
          onActionPress={onRefresh}
        />
      );
    }
    return (
      <View style={[styles.center, { gap: spacing.md }]}>
        <Skeleton width={QR_SIZE + spacing.xl * 2} height={QR_SIZE + spacing.xl * 2} radius={radii.lg} />
        <ThemedText variant="small" color="textMuted">
          Preparing your check-in QR…
        </ThemedText>
      </View>
    );
  }

  const qrTileContent = (
    <>
      <View style={expired ? styles.expired : undefined}>
        <QrCodeView
          value={session.token.token}
          size={QR_SIZE}
          accessibilityLabel="QR code for clinic check-in and record sharing"
        />
      </View>
      {onEnlarge ? (
        <View style={[styles.enlargeRow, { marginTop: spacing.md, gap: spacing.xs }]}>
          <AppIcon name="maximize" size={14} color="primaryText" />
          <ThemedText variant="small" color="textSecondary" style={editorialType.actionLabel}>
            Tap to enlarge
          </ThemedText>
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.center, { gap: spacing.md }]}>
      {onEnlarge ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tap to enlarge check-in QR code"
          onPress={onEnlarge}
          style={(s) => {
            const pressableState = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
            return [
              styles.qrWell,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: pressableState.hovered ? colors.primaryBorder : colors.borderLight,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.lg,
                paddingVertical: spacing.lg,
                paddingHorizontal: spacing.md,
                opacity: pressableState.pressed ? 0.92 : 1,
              },
              Platform.OS === 'web'
                ? ({
                    cursor: 'pointer',
                    transition: 'border-color 140ms ease, background-color 140ms ease',
                  } as unknown as ViewStyle)
                : null,
              Platform.OS === 'web' && pressableState.focused
                ? ({
                    outlineColor: colors.focusRing,
                    outlineWidth: 2,
                    outlineOffset: 2,
                    outlineStyle: 'solid',
                  } as unknown as ViewStyle)
                : null,
            ];
          }}
        >
          {qrTileContent}
        </Pressable>
      ) : (
        <View
          style={[
            styles.qrWell,
            {
              backgroundColor: colors.surfaceSubtle,
              borderColor: colors.borderLight,
              borderWidth: sizes.borderWidth,
              borderRadius: radii.lg,
              paddingVertical: spacing.lg,
              paddingHorizontal: spacing.md,
            },
          ]}
        >
          {qrTileContent}
        </View>
      )}

      <View style={[styles.statusRow, { gap: spacing.md }]}>
        <CountdownRing fraction={fraction} secondsLeft={secondsLeft} />
        <View style={styles.statusText}>
          <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>
            {expired || isRefreshing || secondsLeft === 0
              ? 'Refreshing pass code…'
              : 'Show this QR to share your records'}
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            {effectiveScans === 1
              ? 'Single-use · renews automatically'
              : `Up to ${effectiveScans} scans · renews automatically`}
          </ThemedText>
        </View>
        {onRefresh ? (
          <IconButton
            icon="rotateCcw"
            tone="outline"
            size={16}
            hitSize={36}
            accessibilityLabel="Refresh QR code"
            disabled={isRefreshing}
            onPress={onRefresh}
          />
        ) : null}
      </View>

      {error ? (
        <ThemedText variant="small" style={{ color: colors.warningText, alignSelf: 'stretch' }}>
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

function Notice({
  icon,
  message,
  actionLabel,
  onActionPress,
}: {
  icon: 'info' | 'wifiOff' | 'alert';
  message: string;
  actionLabel?: string;
  onActionPress?: () => void;
}) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.notice,
        {
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.borderLight,
          borderWidth: sizes.borderWidth,
          borderRadius: radii.lg,
          padding: spacing.lg,
          gap: spacing.sm,
        },
      ]}
    >
      <AppIcon name={icon} size={24} color="textMuted" />
      <ThemedText variant="body" color="textSecondary" style={styles.noticeText}>
        {message}
      </ThemedText>
      {actionLabel && onActionPress ? (
        <Button
          label={actionLabel}
          variant="outline"
          size="sm"
          shape="pill"
          style={styles.noticeAction}
          onPress={onActionPress}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', width: '100%' },
  qrWell: { width: '100%', alignItems: 'center', justifyContent: 'center' },
  enlargeRow: { flexDirection: 'row', alignItems: 'center' },
  expired: { opacity: 0.35 },
  statusRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  statusText: { flex: 1, minWidth: 0 },
  notice: { alignItems: 'center', width: '100%' },
  noticeText: { textAlign: 'center' },
  noticeAction: { alignSelf: 'center' },
});
