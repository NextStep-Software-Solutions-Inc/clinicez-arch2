import React from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import Icon from '../../ui/Icon';
import { theme } from '../../../constants/theme';

export interface TvDisplayUrlCardsProps {
  publicCloudTvUrl: string;
  localLanUrl: string;
  isPinConfigured: boolean;
  copiedCloud: boolean;
  copiedLan: boolean;
  onCopyCloud: () => void;
  onCopyLan: () => void;
  onOpenUrl: (url: string) => void;
}

export default function TvDisplayUrlCards({
  publicCloudTvUrl,
  localLanUrl,
  isPinConfigured,
  copiedCloud,
  copiedLan,
  onCopyCloud,
  onCopyLan,
  onOpenUrl,
}: TvDisplayUrlCardsProps) {
  return (
    <View style={styles.sectionGroup}>
      <ThemedText variant="smallBold" color={theme.colors.text}>
        Display Links
      </ThemedText>

      {/* Portal TV Display Link */}
      <View style={styles.urlCard}>
        <View style={styles.urlHeader}>
          <View style={styles.iconWrapCloud}>
            <Icon name="cloud" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
          </View>
          <View style={styles.urlInfo}>
            <View style={styles.cardTitleRow}>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Portal TV Display Link
              </ThemedText>
              <Badge
                label={isPinConfigured ? 'PIN Protected' : 'Online TV'}
                variant={isPinConfigured ? 'success' : 'neutral'}
                size="sm"
              />
            </View>
            <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.urlSubtitle}>
              For waiting room TVs connected to the internet.
              {isPinConfigured ? ' Requires the 6-digit PIN to unlock.' : ''}
            </ThemedText>
          </View>
        </View>

        <View style={styles.urlBadge}>
          <ThemedText
            variant="captionBold"
            color={theme.colors.textSecondary}
            numberOfLines={2}
            style={styles.urlText}
          >
            {publicCloudTvUrl || 'Portal display link will appear once facility is configured.'}
          </ThemedText>
          <Button
            icon={copiedCloud ? 'check' : 'copy'}
            iconOnly
            variant={copiedCloud ? 'successOutline' : 'secondary'}
            size="sm"
            disabled={!publicCloudTvUrl}
            accessibilityLabel={copiedCloud ? 'Copied!' : 'Copy Portal Link'}
            tooltip={copiedCloud ? 'Copied!' : 'Copy Portal Link'}
            testID="copy-portal-tv-link-btn"
            onPress={onCopyCloud}
          />
        </View>

        <View style={styles.actionRow}>
          <Button
            title="Open Portal Display"
            variant="secondary"
            size="sm"
            icon="maximize"
            disabled={!publicCloudTvUrl}
            onPress={() => publicCloudTvUrl && onOpenUrl(publicCloudTvUrl)}
          />
        </View>
      </View>

      {/* Local LAN TV Display Link */}
      <View style={styles.urlCard}>
        <View style={styles.urlHeader}>
          <View style={styles.iconWrapLan}>
            <Icon name="tv" size={theme.sizes.iconSm} color={theme.colors.primary} />
          </View>
          <View style={styles.urlInfo}>
            <View style={styles.cardTitleRow}>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Local Network (LAN) TV Display Link
              </ThemedText>
              <Badge
                label={isPinConfigured ? 'PIN Protected' : 'Local Wi-Fi'}
                variant={isPinConfigured ? 'success' : 'primary'}
                size="sm"
              />
            </View>
            <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.urlSubtitle}>
              For waiting room TVs on clinic Wi-Fi. Works even during internet outages.
              {isPinConfigured ? ' Requires the 6-digit PIN to unlock.' : ''}
            </ThemedText>
          </View>
        </View>

        <View style={styles.urlBadge}>
          <ThemedText
            variant="captionBold"
            color={theme.colors.textSecondary}
            numberOfLines={2}
            style={styles.urlText}
          >
            {localLanUrl}
          </ThemedText>
          <Button
            icon={copiedLan ? 'check' : 'copy'}
            iconOnly
            variant={copiedLan ? 'successOutline' : 'secondary'}
            size="sm"
            accessibilityLabel={copiedLan ? 'Copied!' : 'Copy LAN Link'}
            tooltip={copiedLan ? 'Copied!' : 'Copy LAN Link'}
            testID="copy-lan-tv-link-btn"
            onPress={onCopyLan}
          />
        </View>

        <View style={styles.actionRow}>
          <Button
            title="Open LAN Display"
            variant="primary"
            size="sm"
            icon="maximize"
            onPress={() => onOpenUrl(localLanUrl)}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionGroup: {
    gap: theme.spacing.md,
  },
  urlCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    minWidth: 0,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  urlHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  iconWrapLan: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconWrapCloud: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  urlInfo: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  urlSubtitle: {
    lineHeight: theme.spacing.md,
  },
  urlBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    minWidth: 0,
    maxWidth: '100%',
    overflow: 'hidden',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  urlText: {
    flex: 1,
    minWidth: 0,
    fontFamily: 'monospace',
    ...(Platform.OS === 'web' ? ({ wordBreak: 'break-all' } as any) : {}),
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
});
