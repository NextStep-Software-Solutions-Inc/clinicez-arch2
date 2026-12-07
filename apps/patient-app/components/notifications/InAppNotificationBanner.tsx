import React, { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, type IconName } from '../ui/Icon';
import IconButton from '../ui/IconButton';
import ThemedText from '../ui/ThemedText';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { ColorToken } from '../../constants/theme';
import type { InAppBannerPayload } from '../../services/notifications/notificationRouting';

interface CategoryVisual {
  icon: IconName;
  color: ColorToken;
  bg: ColorToken;
}

const BANNER_META: Record<string, CategoryVisual> = {
  appointments: { icon: 'calendar', color: 'primary', bg: 'primaryLight' },
  reminders: { icon: 'clock', color: 'warning', bg: 'warningBg' },
  clinic: { icon: 'hospital', color: 'success', bg: 'successBg' },
  messages: { icon: 'chat', color: 'purple', bg: 'purpleBg' },
  system: { icon: 'notificationsActive', color: 'info', bg: 'infoBg' },
};

export interface InAppNotificationBannerProps {
  banner: InAppBannerPayload | null;
  onPress: (banner: InAppBannerPayload) => void;
  onDismiss: () => void;
  autoHideMs?: number;
}

export default function InAppNotificationBanner({
  banner,
  onPress,
  onDismiss,
  autoHideMs = 5500,
}: InAppNotificationBannerProps) {
  const { colors, spacing, radii, shadows } = useAppTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!banner) return undefined;
    const timer = setTimeout(() => {
      onDismiss();
    }, autoHideMs);
    return () => clearTimeout(timer);
  }, [banner, autoHideMs, onDismiss]);

  if (!banner) return null;

  const visual = BANNER_META[banner.category ?? 'system'] ?? BANNER_META.system;
  const topOffset = Math.max(insets.top, spacing.sm) + spacing.xs;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.overlayContainer,
        {
          top: topOffset,
          paddingHorizontal: spacing.lg,
        },
        Platform.OS === 'web'
          ? ({ position: 'fixed', zIndex: 9999 } as unknown as ViewStyle)
          : null,
      ]}
    >
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.bannerCard,
          shadows.lg,
          {
            backgroundColor: colors.card,
            borderColor: colors.primaryBorder,
            borderRadius: radii.xl,
          },
        ]}
      >
        <Pressable
          onPress={() => onPress(banner)}
          accessibilityRole="button"
          accessibilityLabel={`Notification: ${banner.title}. ${banner.body}`}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            styles.bannerPressable,
            {
              padding: spacing.md,
              gap: spacing.md,
              backgroundColor: pressed
                ? colors.surfaceSubtle
                : hovered
                  ? colors.surfaceMuted
                  : 'transparent',
              borderRadius: radii.xl,
            },
            Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
          ]}
        >
          <View
            style={[
              styles.iconTile,
              {
                backgroundColor: colors[visual.bg],
                borderRadius: radii.md,
              },
            ]}
          >
            <AppIcon name={visual.icon} size={20} color={visual.color} />
          </View>

          <View style={styles.textCol}>
            <ThemedText variant="smallBold" color="text" numberOfLines={1}>
              {banner.title}
            </ThemedText>
            {banner.body ? (
              <ThemedText variant="caption" color="textSecondary" numberOfLines={2}>
                {banner.body}
              </ThemedText>
            ) : null}
          </View>
        </Pressable>

        <View style={{ paddingRight: spacing.xs }}>
          <IconButton
            icon="close"
            accessibilityLabel="Dismiss notification banner"
            tone="plain"
            hitSize={32}
            onPress={onDismiss}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlayContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 9999,
    alignItems: 'center',
  },
  bannerCard: {
    width: '100%',
    maxWidth: 480,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  bannerPressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
});
