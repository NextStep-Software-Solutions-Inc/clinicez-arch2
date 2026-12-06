import React from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { Svg, Rect, G, Path } from 'react-native-svg';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import Icon from '../../ui/Icon';
import { theme } from '../../../constants/theme';

export interface QrPosterSpecimenCardProps {
  facilityTitle: string;
  isEnabled: boolean;
  isMembersOnly?: boolean;
  hasPasscode: boolean;
  joinCode: string;
  destinationUrl: string;
  qrTotalSize: number;
  qrPathData: string;
  copied: boolean;
  copiedPasscode?: boolean;
  printing: boolean;
  isDesktop: boolean;
  onCopyUrl: () => void;
  onCopyPasscode?: () => void;
  onPrintPlacard: () => void;
}

export default function QrPosterSpecimenCard({
  facilityTitle,
  isEnabled,
  isMembersOnly = false,
  hasPasscode,
  joinCode,
  destinationUrl,
  qrTotalSize,
  qrPathData,
  copied,
  copiedPasscode = false,
  printing,
  isDesktop,
  onCopyUrl,
  onCopyPasscode,
  onPrintPlacard,
}: QrPosterSpecimenCardProps) {
  const badgeLabel = isMembersOnly
    ? 'Members Only'
    : hasPasscode
      ? 'Passcode Protected'
      : 'Open Walk-In Link';
  return (
    <View style={[styles.specimenColumn, isDesktop && styles.specimenColumnDesktop]}>
      <View style={[styles.specimenCard, !isEnabled && styles.dimmed]}>
        <View style={styles.specimenHeader}>
          <View style={styles.specimenHeaderTitleRow}>
            <Icon name="scan" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText
              variant="captionBold"
              color={theme.colors.primary}
              style={styles.uppercaseLabel}
            >
              QR Poster Preview
            </ThemedText>
          </View>
          <Badge
            label={badgeLabel}
            variant={isMembersOnly || hasPasscode ? 'primary' : 'neutral'}
            size="sm"
          />
        </View>

        <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
          {facilityTitle}
        </ThemedText>
        <ThemedText variant="caption" color={theme.colors.textSecondary}>
          Walk-In Patient Check-In
        </ThemedText>

        <View style={styles.qrFrame}>
          <Svg
            width={148}
            height={148}
            viewBox={`0 0 ${qrTotalSize} ${qrTotalSize}`}
          >
            <Rect
              width={qrTotalSize}
              height={qrTotalSize}
              fill={theme.colors.surface}
            />
            <G transform="translate(2, 2)">
              <Path d={qrPathData} fill={theme.colors.text} />
            </G>
          </Svg>
        </View>

        <View style={styles.passcodeSummaryPill}>
          <Icon
            name={hasPasscode || isMembersOnly ? 'key' : 'globe'}
            size={theme.sizes.iconSm}
            color={hasPasscode || isMembersOnly ? theme.colors.primary : theme.colors.textMuted}
          />
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            {hasPasscode ? 'Staff Passcode:' : isMembersOnly ? 'Members-Only:' : 'Check-In:'}
          </ThemedText>
          <ThemedText
            variant="captionBold"
            color={hasPasscode || isMembersOnly ? theme.colors.primaryDark : theme.colors.text}
          >
            {hasPasscode ? joinCode.trim() : isMembersOnly ? 'Passcode Needed' : 'No Passcode Needed'}
          </ThemedText>
          {hasPasscode && onCopyPasscode ? (
            <Button
              icon={copiedPasscode ? 'check' : 'copy'}
              iconOnly
              variant={copiedPasscode ? 'successOutline' : 'ghost'}
              size="sm"
              accessibilityLabel={copiedPasscode ? 'Copied passcode!' : 'Copy Passcode'}
              tooltip={copiedPasscode ? 'Copied!' : 'Copy Passcode'}
              onPress={onCopyPasscode}
            />
          ) : null}
        </View>

        <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.posterRotationNote}>
          {hasPasscode || isMembersOnly
            ? 'Permanent QR — rotating the passcode never requires reprinting your poster.'
            : 'Permanent QR — share at reception or print for walk-in self-registration.'}
        </ThemedText>

        <View style={styles.specimenUrlSection}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            Permanent Clinic Link
          </ThemedText>
          <View style={styles.urlBox}>
            <ThemedText variant="caption" style={styles.urlText} numberOfLines={2}>
              {destinationUrl}
            </ThemedText>
            <Button
              icon={copied ? 'check' : 'copy'}
              iconOnly
              variant={copied ? 'successOutline' : 'secondary'}
              size="sm"
              accessibilityLabel={copied ? 'Copied!' : 'Copy Link'}
              tooltip={copied ? 'Copied!' : 'Copy Link'}
              testID="copy-join-link-btn"
              onPress={onCopyUrl}
            />
          </View>
        </View>

        <View style={styles.placardFooter}>
          <View style={styles.placardTextCol}>
            <ThemedText variant="captionBold" color={theme.colors.text}>
              Front-Desk QR Poster
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Print a sign for patients at reception
            </ThemedText>
          </View>
          <Button
            title="Print QR Poster"
            icon="printer"
            variant="secondary"
            size="sm"
            onPress={onPrintPlacard}
            loading={printing}
            disabled={!isEnabled}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  specimenColumn: {
    width: '100%',
  },
  specimenColumnDesktop: {
    width: 340,
    flexShrink: 0,
  },
  specimenCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  dimmed: {
    opacity: 0.5,
  },
  specimenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  specimenHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  uppercaseLabel: {
    textTransform: 'uppercase',
  },
  qrFrame: {
    alignSelf: 'center',
    backgroundColor: theme.colors.surface,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    marginVertical: theme.spacing.xs,
  },
  passcodeSummaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    alignSelf: 'center',
  },
  specimenUrlSection: {
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  urlBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minWidth: 0,
    maxWidth: '100%',
    overflow: 'hidden',
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  urlText: {
    flex: 1,
    minWidth: 0,
    fontFamily: 'monospace',
    color: theme.colors.primaryDark,
    ...(Platform.OS === 'web' ? ({ wordBreak: 'break-all' } as any) : {}),
  },
  placardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    marginTop: theme.spacing.xs,
  },
  placardTextCol: {
    flex: 1,
    minWidth: 160,
    gap: 2,
  },
  posterRotationNote: {
    textAlign: 'center',
  },
});
