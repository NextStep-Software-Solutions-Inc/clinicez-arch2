import React, { memo } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import QrCodeView from '../sharing/QrCodeView';
import { useAppTheme } from '../../contexts/ThemeContext';

export interface DigitalClinicPassCardProps {
  passNumber: string;
  clinicName: string;
  terminalName?: string | null;
  qrPayload: string;
  isCheckedIn?: boolean;
  isCheckInEnabled?: boolean;
  checkInDisabledLabel?: string;
  readyTimeText?: string | null;
  onTapEnlarge?: () => void;
  onExpressCheckIn?: () => void;
  isCheckInLoading?: boolean;
}

function DigitalClinicPassCardComponent({
  passNumber,
  clinicName,
  terminalName,
  qrPayload,
  isCheckedIn = false,
  isCheckInEnabled = true,
  checkInDisabledLabel,
  readyTimeText,
  onTapEnlarge,
  onExpressCheckIn,
  isCheckInLoading = false,
}: DigitalClinicPassCardProps) {
  const { colors, radii, spacing, sizes, shadows } = useAppTheme();

  const qrTileContent = (
    <>
      <View
        style={[
          styles.qrInnerTile,
          shadows.sm,
          {
            backgroundColor: colors.card,
            borderColor: colors.borderLight,
            borderWidth: sizes.borderWidth,
            borderRadius: radii.lg,
            padding: spacing.lg,
          },
        ]}
      >
        <QrCodeView
          value={qrPayload}
          size={150}
          accessibilityLabel={`Clinic Pass QR code for ${passNumber}`}
        />
      </View>

      {onTapEnlarge ? (
        <View style={[styles.enlargeRow, { marginTop: spacing.md, gap: spacing.xs + spacing.xxs }]}>
          <AppIcon name="maximize" size={14} color="primaryText" />
          <ThemedText variant="small" color="textSecondary">
            Tap to enlarge
          </ThemedText>
        </View>
      ) : null}
    </>
  );

  const checkInLabel = isCheckedIn
    ? 'Checked In'
    : isCheckInLoading
      ? 'Checking In...'
      : !isCheckInEnabled
        ? (checkInDisabledLabel ??
            (readyTimeText ? `Check-In Opens (${readyTimeText})` : 'Check-In Not Open Yet'))
        : readyTimeText
          ? `Express Check-In (${readyTimeText})`
          : 'Express Check-In';

  return (
    <Card
      padding="md"
      elevation="md"
      style={{ borderRadius: radii.xl, gap: spacing.md }}
    >
      {/* Top Header Row: Title, Facility & Pass Number */}
      <View style={[styles.topRow, { gap: spacing.sm }]}>
        <View style={styles.titleColumn}>
          <ThemedText variant="h3">Check-In Pass</ThemedText>
          <ThemedText variant="small" color="textSecondary" numberOfLines={1}>
            {clinicName}
            {terminalName ? ` • ${terminalName}` : ''}
          </ThemedText>
        </View>

        <Badge label={passNumber} tone="primary" size="sm" />
      </View>

      {/* QR Code Outer Well & Crisp Inner White Tile */}
      {onTapEnlarge ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tap to enlarge check-in QR pass"
          onPress={onTapEnlarge}
          style={(s) => {
            const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
            return [
              styles.qrWrapper,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: state.hovered ? colors.primaryBorder : colors.borderLight,
                borderWidth: sizes.borderWidth,
                borderRadius: radii.lg,
                paddingVertical: spacing.lg,
                paddingHorizontal: spacing.md,
                opacity: state.pressed ? 0.92 : 1,
              },
              Platform.OS === 'web'
                ? ({
                    cursor: 'pointer',
                    transition: 'border-color 140ms ease, background-color 140ms ease',
                  } as unknown as ViewStyle)
                : null,
              Platform.OS === 'web' && state.focused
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
            styles.qrWrapper,
            {
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.lg,
              paddingVertical: spacing.lg,
              paddingHorizontal: spacing.md,
            },
          ]}
        >
          {qrTileContent}
        </View>
      )}

      {/* Express Check-In Action Button */}
      {onExpressCheckIn || isCheckedIn ? (
        <Button
          label={checkInLabel}
          variant={isCheckedIn ? 'secondary' : 'primary'}
          size="lg"
          shape="pill"
          fullWidth
          icon={isCheckedIn ? 'checkCircle' : 'idCard'}
          loading={isCheckInLoading}
          disabled={isCheckedIn || isCheckInLoading || !isCheckInEnabled}
          accessibilityLabel={isCheckedIn ? 'Checked in successfully' : checkInLabel}
          onPress={onExpressCheckIn}
        />
      ) : null}
    </Card>
  );
}

export const DigitalClinicPassCard = memo(DigitalClinicPassCardComponent);
export default DigitalClinicPassCard;

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  titleColumn: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  qrWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrInnerTile: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  enlargeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
