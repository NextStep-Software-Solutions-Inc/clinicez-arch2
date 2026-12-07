import React from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import BackButton from '@ui/BackButton';
import ThemedText from '@ui/ThemedText';
import { AppIcon } from '@ui/Icon';
import ClinicEzMark from '@ui/ClinicEzMark';
import { buildWebTooltipProps } from '@ui/textUtils';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { AppTheme } from '../../constants/theme';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import { useNotificationContext } from '../../contexts/NotificationContext';

interface WebPageHeaderProps {
  title?: string;
  subtitle?: string;
  categoryLabel?: string | null;
  onShare?: () => void;
  onBack?: () => void;
  showBrand?: boolean;
  showAccountActions?: boolean;
  onOpenSearch?: () => void;
  hasActiveSearch?: boolean;
  onOpenNotifications?: () => void;
  onOpenSettings?: () => void;
  right?: React.ReactNode;
  seamless?: boolean;
}

type WebInteraction = { pressed: boolean; hovered?: boolean; focused?: boolean };

function buildOutlineBtnStyle(
  s: WebInteraction,
  options: {
    colors: AppTheme['colors'];
    radii: AppTheme['radii'];
    sizes: AppTheme['sizes'];
    size: number;
    active?: boolean;
  },
) {
  const { colors, radii, sizes, size, active = false } = options;
  const engaged = Boolean(s.hovered || s.pressed);
  return [
    styles.actionBtn,
    {
      width: size,
      height: size,
      borderRadius: radii.full,
      borderWidth: sizes.borderWidth,
      borderColor: active
        ? colors.primaryBorder
        : engaged
          ? colors.borderDark
          : colors.border,
      backgroundColor: active
        ? colors.primaryLight
        : engaged
          ? colors.surfaceSubtle
          : colors.card,
      opacity: s.pressed ? 0.82 : 1,
    },
    Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 120ms ease, border-color 120ms ease',
        } as unknown as ViewStyle)
      : null,
    Platform.OS === 'web' && s.focused
      ? ({
          outlineColor: colors.focusRing,
          outlineWidth: 2,
          outlineOffset: 2,
          outlineStyle: 'solid',
        } as unknown as ViewStyle)
      : null,
  ];
}

/**
 * Top bar for web pages:
 *  - Pushed / nested pages: unified @ui BackButton, title, and optional trailing actions.
 *  - Compact (< 768px) bottom-tab pages: ClinicEzMark brand icon, screen title + subtitle,
 *    optional Search trigger, and Notifications + Settings action buttons.
 */
export default function WebPageHeader({
  title,
  subtitle,
  categoryLabel,
  onShare,
  onBack,
  showBrand,
  showAccountActions,
  onOpenSearch,
  hasActiveSearch,
  onOpenNotifications,
  onOpenSettings,
  right,
  seamless = true,
}: WebPageHeaderProps) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const layout = useScreenLayout();
  const { unreadCount } = useNotificationContext();
  const actionBtnSize = sizes.controlSm + spacing.xs;

  return (
    <View
      accessibilityRole="header"
      style={[
        styles.root,
        {
          minHeight: sizes.headerHeight,
          paddingHorizontal: layout.horizontalPadding,
          backgroundColor: seamless ? colors.background : colors.surface,
          borderBottomWidth: seamless ? 0 : sizes.borderWidth,
          borderBottomColor: seamless ? colors.transparent : colors.border,
        },
      ]}
    >
      <View style={styles.inner}>
        {onBack ? (
          <BackButton onPress={onBack} style={{ marginRight: spacing.md }} />
        ) : null}

        {showBrand && !onBack ? (
          <View style={{ marginRight: spacing.sm }}>
            <ClinicEzMark size={sizes.controlSm} variant="inverted" />
          </View>
        ) : null}

        <View style={styles.titleWrap}>
          <View style={styles.titleRow}>
            <ThemedText variant="h3" truncate style={styles.titleText}>
              {title ?? ''}
            </ThemedText>
            {categoryLabel ? (
              <View
                style={[
                  styles.categoryBadge,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderRadius: radii.sm,
                    borderColor: colors.borderLight,
                  },
                ]}
              >
                <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
                  {categoryLabel}
                </ThemedText>
              </View>
            ) : null}
          </View>
          {subtitle ? (
            <ThemedText variant="caption" color="textMuted" truncate>
              {subtitle}
            </ThemedText>
          ) : null}
        </View>

        {onShare ? (
          <Pressable
            onPress={onShare}
            accessibilityRole="button"
            accessibilityLabel="Share file"
            {...buildWebTooltipProps({
              slot: 'icon-button',
              tooltipText: 'Share file',
              triggerMode: 'always',
              placement: 'bottom',
            })}
            style={(s) => [
              ...buildOutlineBtnStyle(s as WebInteraction, {
                colors,
                radii,
                sizes,
                size: actionBtnSize,
              }),
              { marginLeft: spacing.sm },
            ]}
          >
            <AppIcon name="share" size={sizes.iconMd} color="primary" />
          </Pressable>
        ) : null}

        {showAccountActions ? (
          <View style={[styles.actionsRow, { gap: spacing.xs }]}>
            {onOpenSearch ? (
              <Pressable
                onPress={onOpenSearch}
                accessibilityRole="button"
                accessibilityLabel={hasActiveSearch ? 'Search (filter active)' : 'Search'}
                {...buildWebTooltipProps({
                  slot: 'icon-button',
                  tooltipText: hasActiveSearch ? 'Search (filter active)' : 'Search',
                  triggerMode: 'always',
                  placement: 'bottom',
                })}
                style={(s) =>
                  buildOutlineBtnStyle(s as WebInteraction, {
                    colors,
                    radii,
                    sizes,
                    size: actionBtnSize,
                    active: Boolean(hasActiveSearch),
                  })
                }
              >
                <AppIcon
                  name="search"
                  size={sizes.iconMd}
                  color={hasActiveSearch ? 'primaryText' : 'text'}
                />
                {hasActiveSearch ? (
                  <View
                    style={[
                      styles.searchDot,
                      { backgroundColor: colors.primary, borderRadius: radii.full },
                    ]}
                  />
                ) : null}
              </Pressable>
            ) : null}
            {onOpenNotifications ? (
              <Pressable
                onPress={onOpenNotifications}
                accessibilityRole="button"
                accessibilityLabel={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
                {...buildWebTooltipProps({
                  slot: 'icon-button',
                  tooltipText: unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications',
                  triggerMode: 'always',
                  placement: 'bottom',
                })}
                style={(s) =>
                  buildOutlineBtnStyle(s as WebInteraction, {
                    colors,
                    radii,
                    sizes,
                    size: actionBtnSize,
                  })
                }
              >
                <AppIcon
                  name={unreadCount > 0 ? 'notificationsActive' : 'notifications'}
                  size={sizes.iconMd}
                  color="text"
                />
                {unreadCount > 0 ? (
                  <View
                    style={[
                      styles.badge,
                      { backgroundColor: colors.emergency, borderRadius: radii.full },
                    ]}
                  >
                    <ThemedText variant="captionBold" color="textInverted">
                      {unreadCount > 9 ? '9+' : String(unreadCount)}
                    </ThemedText>
                  </View>
                ) : null}
              </Pressable>
            ) : null}
            {onOpenSettings ? (
              <Pressable
                onPress={onOpenSettings}
                accessibilityRole="button"
                accessibilityLabel="Settings"
                {...buildWebTooltipProps({
                  slot: 'icon-button',
                  tooltipText: 'Settings',
                  triggerMode: 'always',
                  placement: 'bottom',
                })}
                style={(s) =>
                  buildOutlineBtnStyle(s as WebInteraction, {
                    colors,
                    radii,
                    sizes,
                    size: actionBtnSize,
                  })
                }
              >
                <AppIcon name="settings" size={sizes.iconMd} color="text" />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {right}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    justifyContent: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: SCREEN_MAX_WIDTH.content,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
  },
  titleWrap: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  titleText: { flexShrink: 1 },
  categoryBadge: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 1,
    flexShrink: 0,
  },
  actionsRow: { flexDirection: 'row', alignItems: 'center', marginLeft: 8 },
  actionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  searchDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 8,
    height: 8,
  },
});
