import React, { useState, useMemo, useEffect } from 'react';
import { View, StyleSheet, ViewStyle, Pressable, Platform } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Icon, { IconName } from '../ui/Icon';
import Button, { ButtonVariant, ButtonSize } from '../ui/Button';
import { buildWebTooltipProps } from '../ui/textUtils';
import UserMenu from './UserMenu';
import ClinicNotificationCenterModal from '../notifications/ClinicNotificationCenterModal';
import { useClinicNotifications } from '../../hooks/useClinicNotifications';
import { theme, subscribeActiveTheme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { useSafeInsets } from '../../utils/useSafeInsets';
import { useUiDensity } from '../../context/UiDensityContext';
import { useThemeMode } from '../../context/ThemeModeContext';
import { SidebarMode } from '../../context/SidebarContext';
import {
  getActiveAudioPreferences,
  setActiveAudioPreferences,
} from '../../utils/alertSounds';
import { CommsContext, useConversations, useTriageQueue, useCommsContext } from '@clinicez/comms-sdk/react';
import { useClinicComms } from '../../context/ClinicCommsContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../constants/permissions';
import { TourTarget } from '@clinicez/guided-tour';
import { useOptionalClinicTour } from '../tour';

export interface HeaderAction {
  id: string;
  label: string;
  shortLabel?: string;
  icon?: IconName;
  variant?: ButtonVariant;
  size?: ButtonSize;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel?: string;
}

export interface ClinicHeaderBarProps {
  /** Page title. This is the single source of the page heading - screens must not repeat it in the body. */
  title?: string;
  /** Subtitle for the page. */
  subtitle?: string;
  /** Structured page-level actions that adapt responsively on mobile. */
  actions?: HeaderAction[];
  /** Page-level actions (e.g. "New patient") as custom JSX. Backward-compatible. */
  rightAction?: React.ReactNode;
  style?: ViewStyle;
  onOpenSearch?: () => void;
  /** Current workstation sidebar mode (used to label the integrated sidebar toggle button). */
  sidebarMode?: SidebarMode;
  /** Toggles the workstation sidebar between expanded and icon-rail modes. */
  onToggleSidebar?: () => void;
}

interface HeaderGhostIconButtonProps {
  icon: IconName;
  onPress: () => void;
  accessibilityLabel: string;
  tooltip: string;
  tooltipSlot: string;
  testID?: string;
}

function HeaderGhostIconButton({
  icon,
  onPress,
  accessibilityLabel,
  tooltip,
  tooltipSlot,
  testID,
}: HeaderGhostIconButtonProps) {
  const [isHovered, setIsHovered] = useState(false);

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onHoverIn={() => setIsHovered(true)}
      onHoverOut={() => setIsHovered(false)}
      style={({ hovered, pressed }: any) => [
        styles.ghostIconButton,
        (hovered || isHovered) &&
          !pressed && {
            backgroundColor: theme.colors.surfaceSubtle,
          },
        pressed && [
          styles.ghostIconButtonPressed,
          {
            backgroundColor: theme.colors.surfaceHighlight,
          },
        ],
      ]}
      hitSlop={theme.spacing.xs}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      {...buildWebTooltipProps({
        slot: tooltipSlot,
        tooltipText: tooltip,
        triggerMode: 'always',
      })}
    >
      <Icon
        name={icon}
        size={theme.sizes.iconSm + 2}
        color={isHovered ? theme.colors.text : theme.colors.textSecondary}
      />
    </Pressable>
  );
}

interface CommsChatButtonViewProps {
  toggleChatDrawer: () => void;
  activeUnreadCount: number;
  triageCount: number;
  hasUrgent: boolean;
}

function CommsChatButtonView({
  toggleChatDrawer,
  activeUnreadCount,
  triageCount,
  hasUrgent,
}: CommsChatButtonViewProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [, setThemeTick] = useState(0);

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeTick((v) => v + 1);
    });
  }, []);

  const hasActiveAttention = activeUnreadCount > 0 || triageCount > 0;

  const a11yLabel = useMemo(() => {
    const parts = ['Communications'];
    if (activeUnreadCount > 0) parts.push(`${activeUnreadCount} unread`);
    if (triageCount > 0) parts.push(`${triageCount} pending triage${hasUrgent ? ' (urgent)' : ''}`);
    return parts.join(', ');
  }, [activeUnreadCount, triageCount, hasUrgent]);

  return (
    <Pressable
      onPress={toggleChatDrawer}
      onHoverIn={() => setIsHovered(true)}
      onHoverOut={() => setIsHovered(false)}
      style={({ hovered, pressed }: any) => [
        styles.chatButton,
        hasActiveAttention
          ? [
              {
                backgroundColor: theme.colors.primarySubtle,
                borderColor: theme.colors.primaryBorder,
              },
              theme.shadows.brandSubtle,
            ]
          : {
              backgroundColor: theme.colors.transparent,
              borderColor: theme.colors.transparent,
            },
        (hovered || isHovered) &&
          !pressed &&
          (hasActiveAttention
            ? [
                styles.chatButtonHovered,
                {
                  backgroundColor: theme.colors.primaryLight,
                  borderColor: theme.colors.primary,
                },
                theme.shadows.brandSm,
              ]
            : {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.transparent,
              }),
        pressed &&
          (hasActiveAttention
            ? [
                styles.chatButtonPressed,
                {
                  backgroundColor: theme.colors.primaryLight,
                  borderColor: theme.colors.primaryDark,
                },
                theme.shadows.none,
              ]
            : [
                styles.ghostIconButtonPressed,
                {
                  backgroundColor: theme.colors.surfaceHighlight,
                  borderColor: theme.colors.transparent,
                },
              ]),
      ]}
      hitSlop={theme.spacing.xs}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      {...buildWebTooltipProps({
        slot: 'header-comms',
        tooltipText: a11yLabel,
        triggerMode: 'always',
      })}
    >
      <Icon
        name="message"
        size={theme.sizes.iconSm + 2}
        color={
          hasActiveAttention
            ? isHovered
              ? theme.colors.primaryHover
              : theme.colors.primary
            : isHovered
            ? theme.colors.text
            : theme.colors.textSecondary
        }
      />
      {triageCount > 0 ? (
        <View
          style={[
            styles.triagePip,
            { borderColor: theme.colors.surface },
            hasUrgent
              ? [styles.triagePipUrgent, { backgroundColor: theme.colors.emergency }]
              : [styles.triagePipRoutine, { backgroundColor: theme.colors.urgent }],
          ]}
        />
      ) : null}
      {activeUnreadCount > 0 ? (
        <View style={[styles.badgePill, { backgroundColor: theme.colors.primary }]}>
          <ThemedText variant="badge" color={theme.colors.onPrimary}>
            {activeUnreadCount > 99 ? '99+' : activeUnreadCount}
          </ThemedText>
        </View>
      ) : null}
    </Pressable>
  );
}

function CommsChatButtonShared({
  toggleChatDrawer,
  activeUnreadCount,
  pendingCount,
  urgentCount,
}: {
  toggleChatDrawer: () => void;
  activeUnreadCount: number;
  pendingCount: number;
  urgentCount: number;
}) {
  const { user, can } = useAuth();
  const canViewTriage =
    can(PERMISSIONS.triageRead) || can('messaging:triage') || user?.role === 'Admin';
  const triageCount = canViewTriage ? pendingCount : 0;
  const hasUrgent = canViewTriage && urgentCount > 0;

  return (
    <CommsChatButtonView
      toggleChatDrawer={toggleChatDrawer}
      activeUnreadCount={activeUnreadCount}
      triageCount={triageCount}
      hasUrgent={hasUrgent}
    />
  );
}

function CommsChatButtonContent() {
  const { toggleChatDrawer } = useClinicComms();
  const { conversations, unreadCount } = useConversations();
  const { user, can } = useAuth();
  const { facilityId } = useCommsContext();

  const canViewTriage =
    can(PERMISSIONS.triageRead) || can('messaging:triage') || user?.role === 'Admin';
  const { pendingCount, urgentCount } = useTriageQueue(facilityId);

  const triageCount = canViewTriage ? pendingCount : 0;
  const hasUrgent = canViewTriage && urgentCount > 0;

  const activeUnreadCount = useMemo(() => {
    if (!Array.isArray(conversations) || conversations.length === 0) {
      return unreadCount;
    }
    return conversations.reduce((sum, c) => {
      if (c.status === 'Closed' || Boolean((c as any).closedAtUtc)) return sum;
      if (c.scope === 'StaffContext' && c.contextType === 'TeleconsultCall') return sum;
      return sum + (c.unreadCount ?? 0);
    }, 0);
  }, [conversations, unreadCount]);

  return (
    <CommsChatButtonView
      toggleChatDrawer={toggleChatDrawer}
      activeUnreadCount={activeUnreadCount}
      triageCount={triageCount}
      hasUrgent={hasUrgent}
    />
  );
}

function CommsChatButton() {
  const commsCtx = React.useContext(CommsContext);
  const clinicComms = useClinicComms();
  if (!commsCtx || clinicComms.isCommsEnabled === false) return null;
  if (clinicComms.hasSharedBadgeMetrics) {
    return (
      <CommsChatButtonShared
        toggleChatDrawer={clinicComms.toggleChatDrawer}
        activeUnreadCount={clinicComms.headerUnreadCount ?? 0}
        pendingCount={clinicComms.headerTriagePendingCount ?? 0}
        urgentCount={clinicComms.headerTriageUrgentCount ?? 0}
      />
    );
  }
  return <CommsChatButtonContent />;
}

export default function ClinicHeaderBar({
  title,
  subtitle,
  actions,
  rightAction,
  style,
  onOpenSearch,
  sidebarMode,
  onToggleSidebar,
}: ClinicHeaderBarProps) {
  const insets = useSafeInsets();
  const { isCompact, width } = useBreakpoint();
  const isNarrowPhone = isCompact && width < 430;
  const isNarrowWorkstation = !isCompact && width < 1040;
  const { multiplier, headerHeight } = useUiDensity();
  const { isDark, toggleDarkMode } = useThemeMode();
  const clinicTour = useOptionalClinicTour();
  const [modalVisible, setModalVisible] = useState(false);
  const [isBellHovered, setIsBellHovered] = useState(false);
  const [, setThemeTick] = useState(0);

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeTick((v) => v + 1);
    });
  }, []);

  const {
    notifications,
    unreadCount,
    hasStatAlert,
    loading,
    refreshing,
    error,
    refresh,
    markAsRead,
    markAllAsRead,
    openDrawer,
    isHostedDrawer,
  } = useClinicNotifications();

  const handleOpenNotifications = () => {
    if (isHostedDrawer && typeof openDrawer === 'function') {
      openDrawer();
    } else {
      setModalVisible(true);
    }
  };

  const handleToggleDarkMode = () => {
    const nextMode = isDark ? 'light' : 'dark';
    setActiveAudioPreferences({
      ...getActiveAudioPreferences(),
      themeMode: nextMode,
    });
    toggleDarkMode();
  };

  const themeToggleLabel = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
  const themeToggleIcon: IconName = isDark ? 'sun' : 'moon';
  const isSidebarCollapsed = sidebarMode === 'icon';

  const padV = Math.max(
    isCompact ? 6 : 8,
    Math.round((isCompact ? theme.spacing.sm : theme.spacing.sm) * multiplier)
  );
  const padH = Math.max(
    isCompact ? 12 : 14,
    Math.round((isCompact ? theme.spacing.md : theme.spacing.lg) * multiplier)
  );
  const minH = isCompact ? 56 : headerHeight;

  const isMac =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPod|iPad/i.test(navigator.platform || (navigator as any).userAgentData?.platform || '');
  const searchShortcutLabel = isMac ? '⌘K' : 'Ctrl+K';
  const hasScreenActions = Boolean((actions && actions.length > 0) || rightAction);
  const bellTooltip = unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications';

  return (
    <View
      style={[
        styles.container,
        isCompact && styles.containerCompact,
        isNarrowPhone && styles.containerNarrowPhone,
        multiplier !== 1 && {
          minHeight: minH,
          paddingHorizontal: padH,
          paddingVertical: padV,
        },
        insets.top > 0 && {
          paddingTop: padV + insets.top,
          minHeight: minH + insets.top,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.leftSection,
          isCompact && styles.leftSectionCompact,
        ]}
      >
        {!isCompact && onToggleSidebar ? (
          <HeaderGhostIconButton
            icon="layoutSplit"
            testID="header-sidebar-toggle"
            tooltip={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            tooltipSlot="header-sidebar-toggle"
            accessibilityLabel={
              isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar to icon rail'
            }
            onPress={onToggleSidebar}
          />
        ) : null}

        <View style={styles.titleBlock}>
          <ThemedText
            variant={isCompact ? 'h3' : 'title'}
            color={theme.colors.text}
            truncate
            style={[
              isCompact && styles.titleTextCompact,
              isNarrowPhone && styles.titleTextNarrowPhone,
            ]}
          >
            {title || 'Clinic EZ'}
          </ThemedText>
          {subtitle ? (
            <ThemedText
              variant={isCompact ? 'caption' : 'small'}
              color={theme.colors.textMuted}
              truncate
            >
              {subtitle}
            </ThemedText>
          ) : null}
        </View>
      </View>

      <View
        style={[
          styles.rightSection,
          isCompact && styles.rightSectionCompact,
        ]}
      >
        {!isCompact && !isNarrowWorkstation && onOpenSearch && (
          <TourTarget id="clinic.header.search">
            <Pressable
              onPress={() => onOpenSearch()}
              style={({ pressed, hovered }: any) => [
                styles.searchTriggerPill,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  borderColor: theme.colors.border,
                },
                hovered &&
                  !pressed && [
                    styles.searchTriggerPillHovered,
                    {
                      backgroundColor: theme.colors.primarySubtle,
                      borderColor: theme.colors.primaryBorder,
                    },
                  ],
                pressed && [
                  styles.searchTriggerPillPressed,
                  {
                    backgroundColor: theme.colors.primaryLight,
                    borderColor: theme.colors.primary,
                  },
                ],
              ]}
              accessibilityRole="button"
              accessibilityLabel="Search clinic records and settings (Cmd+K)"
              {...buildWebTooltipProps({
                slot: 'header-search',
                tooltipText: `Search patients, visits, or settings (${searchShortcutLabel})`,
                triggerMode: 'always',
              })}
            >
              <View style={styles.searchTriggerContent}>
                <Icon name="search" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                <ThemedText
                  variant="caption"
                  color={theme.colors.textMuted}
                  numberOfLines={1}
                  style={styles.searchPlaceholderText}
                >
                  Search patients, visits...
                </ThemedText>
              </View>
              <View
                style={[
                  styles.shortcutBadge,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <ThemedText variant="code" color={theme.colors.textMuted} style={styles.shortcutText}>
                  {searchShortcutLabel}
                </ThemedText>
              </View>
            </Pressable>
          </TourTarget>
        )}

        {/* Structured actions if provided */}
        {actions && actions.length > 0 ? (
          <View style={[styles.actionsContainer, isCompact && styles.actionsContainerCompact]}>
            {actions.map((act) => {
              if (isCompact) {
                const isSecondary = !act.primary;
                const useIconOnly = isSecondary && !!act.icon;
                const displayTitle = useIconOnly ? undefined : (act.shortLabel || act.label);
                return (
                  <Button
                    key={act.id}
                    title={displayTitle}
                    icon={act.icon}
                    iconOnly={useIconOnly}
                    variant={act.variant || (act.primary ? 'primary' : 'secondary')}
                    size={act.size || 'sm'}
                    loading={act.loading}
                    disabled={act.disabled}
                    accessibilityLabel={act.accessibilityLabel || act.label}
                    onPress={act.onPress}
                  />
                );
              }
              return (
                <Button
                  key={act.id}
                  title={isNarrowWorkstation && act.shortLabel ? act.shortLabel : act.label}
                  icon={act.icon}
                  variant={act.variant || (act.primary ? 'primary' : 'secondary')}
                  size={act.size || 'sm'}
                  loading={act.loading}
                  disabled={act.disabled}
                  accessibilityLabel={act.accessibilityLabel || act.label}
                  onPress={act.onPress}
                />
              );
            })}
          </View>
        ) : null}

        {/* Backward compatible custom rightAction */}
        {rightAction ? (
          <View style={[styles.customRightAction, isCompact && styles.customRightActionCompact]}>
            {rightAction}
          </View>
        ) : null}

        {!isCompact && hasScreenActions ? <View style={styles.utilityDivider} /> : null}

        {/* Utility cluster: Search (mobile/narrow workstation) + Theme + Help + Comms + Bell + Mobile User avatar */}
        <View style={styles.utilityCluster}>
          {(isCompact || isNarrowWorkstation) && onOpenSearch ? (
            <TourTarget id="clinic.header.search">
              <HeaderGhostIconButton
                icon="search"
                accessibilityLabel="Search clinic records"
                tooltip={`Search records (${searchShortcutLabel})`}
                tooltipSlot="header-search-icon"
                onPress={() => onOpenSearch()}
              />
            </TourTarget>
          ) : null}

          {!isCompact ? (
            <HeaderGhostIconButton
              icon={themeToggleIcon}
              testID="header-theme-toggle"
              accessibilityLabel={themeToggleLabel}
              tooltip={themeToggleLabel}
              tooltipSlot="header-theme-toggle"
              onPress={handleToggleDarkMode}
            />
          ) : null}

          {clinicTour ? (
            <TourTarget id="clinic.header.help">
              <HeaderGhostIconButton
                icon="helpCircle"
                testID="header-help-tour"
                accessibilityLabel="Quick Tour and Help"
                tooltip="Quick Tour & Help"
                tooltipSlot="header-help-tour"
                onPress={clinicTour.openHelpMenu}
              />
            </TourTarget>
          ) : null}

          <TourTarget id="clinic.header.utilities" style={styles.utilityCluster}>
            <CommsChatButton />

            <Pressable
              onPress={handleOpenNotifications}
              onHoverIn={() => setIsBellHovered(true)}
              onHoverOut={() => setIsBellHovered(false)}
              style={({ hovered, pressed }: any) => [
                styles.bellButton,
                hasStatAlert
                  ? [
                      styles.bellButtonStat,
                      {
                        backgroundColor: theme.colors.emergencyBg,
                        borderColor: theme.colors.emergencyBorder,
                      },
                      theme.shadows.dangerSm,
                      (hovered || isBellHovered) && !pressed && theme.shadows.dangerMd,
                      pressed && theme.shadows.none,
                    ]
                  : [
                      {
                        backgroundColor: theme.colors.transparent,
                        borderColor: theme.colors.transparent,
                      },
                      (hovered || isBellHovered) &&
                        !pressed && [
                          styles.bellButtonHovered,
                          {
                            backgroundColor: theme.colors.surfaceSubtle,
                            borderColor: theme.colors.transparent,
                          },
                        ],
                      pressed && [
                        styles.bellButtonPressed,
                        styles.ghostIconButtonPressed,
                        {
                          backgroundColor: theme.colors.surfaceHighlight,
                          borderColor: theme.colors.transparent,
                        },
                      ],
                    ],
              ]}
              hitSlop={theme.spacing.xs}
              accessibilityRole="button"
              accessibilityLabel={`Notifications (${unreadCount} unread)`}
              {...buildWebTooltipProps({
                slot: 'header-notifications',
                tooltipText: bellTooltip,
                triggerMode: 'always',
              })}
            >
              <Icon
                name="bell"
                size={theme.sizes.iconSm + 2}
                color={
                  hasStatAlert
                    ? theme.colors.emergencyText
                    : isBellHovered
                    ? theme.colors.text
                    : theme.colors.textSecondary
                }
              />
              {unreadCount > 0 ? (
                <View
                  style={[
                    styles.badgePill,
                    { backgroundColor: theme.colors.primary },
                    hasStatAlert && [styles.badgePillStat, { backgroundColor: theme.colors.emergency }],
                  ]}
                >
                  <ThemedText
                    variant="badge"
                    color={theme.colors.onPrimary}
                  >
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </ThemedText>
                </View>
              ) : null}
            </Pressable>
          </TourTarget>

          {/* On compact viewports, the user menu avatar sits snugly in the header */}
          {isCompact ? <UserMenu compact /> : null}
        </View>

        {!isHostedDrawer ? (
          <ClinicNotificationCenterModal
            visible={modalVisible}
            onClose={() => setModalVisible(false)}
            notifications={notifications}
            unreadCount={unreadCount}
            loading={loading}
            refreshing={refreshing}
            error={error}
            onMarkRead={markAsRead}
            onMarkAllRead={markAllAsRead}
            onRefresh={refresh}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: theme.colors.surface,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    minHeight: theme.sizes.headerHeight,
  },
  containerCompact: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
    minHeight: 56,
  },
  containerNarrowPhone: {
    paddingHorizontal: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  leftSection: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  leftSectionCompact: {
    gap: theme.spacing.xs,
  },
  titleBlock: {
    minWidth: 0,
    flex: 1,
  },
  titleTextCompact: {
    fontSize: theme.fontSizes.lg,
    lineHeight: 22,
  },
  titleTextNarrowPhone: {
    fontSize: theme.fontSizes.md,
    lineHeight: 20,
  },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  rightSectionCompact: {
    flexShrink: 0,
    justifyContent: 'flex-end',
    gap: theme.spacing.xs,
  },
  actionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  actionsContainerCompact: {
    flexShrink: 0,
    gap: theme.spacing.xs,
  },
  customRightAction: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  customRightActionCompact: {
    flexShrink: 0,
  },
  utilityDivider: {
    width: theme.sizes.borderWidth,
    height: theme.sizes.iconMd,
    backgroundColor: theme.colors.border,
  },
  utilityCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  ghostIconButton: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.transparent,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.transparent,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
          transition: 'background-color 120ms cubic-bezier(0.2, 0, 0, 1), transform 100ms cubic-bezier(0.2, 0, 0, 1)',
        } as any)
      : {}),
  },
  ghostIconButtonPressed: {
    transform: [{ scale: 0.96 }],
  },
  chatButton: {
    position: 'relative',
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.transparent,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.transparent,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
          transition: 'background-color 120ms cubic-bezier(0.2, 0, 0, 1), border-color 120ms cubic-bezier(0.2, 0, 0, 1), transform 100ms cubic-bezier(0.2, 0, 0, 1)',
        } as any)
      : {}),
  },
  chatButtonHovered: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
    ...theme.shadows.brandSm,
  },
  chatButtonPressed: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primaryDark,
  },
  bellButton: {
    position: 'relative',
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.transparent,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.transparent,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
          transition: 'background-color 120ms cubic-bezier(0.2, 0, 0, 1), border-color 120ms cubic-bezier(0.2, 0, 0, 1), transform 100ms cubic-bezier(0.2, 0, 0, 1)',
        } as any)
      : {}),
  },
  bellButtonHovered: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.transparent,
  },
  bellButtonStat: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    ...theme.shadows.dangerSm,
  },
  bellButtonPressed: {
    backgroundColor: theme.colors.surfaceHighlight,
    borderColor: theme.colors.transparent,
  },
  badgePill: {
    position: 'absolute',
    top: -5,
    right: -5,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePillStat: {
    backgroundColor: theme.colors.emergency,
  },
  triagePip: {
    position: 'absolute',
    top: -3,
    left: -3,
    width: 10,
    height: 10,
    borderRadius: theme.radii.full,
    borderWidth: 1.5,
    borderColor: theme.colors.surface,
  },
  triagePipUrgent: {
    backgroundColor: theme.colors.emergency,
  },
  triagePipRoutine: {
    backgroundColor: theme.colors.urgent,
  },
  searchTriggerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    width: 256,
    minWidth: 168,
    maxWidth: 280,
    flexShrink: 1,
    minHeight: theme.sizes.controlSm,
    gap: theme.spacing.sm,
  },
  searchTriggerPillHovered: {
    borderColor: theme.colors.primaryBorder,
    backgroundColor: theme.colors.primarySubtle,
  },
  searchTriggerPillPressed: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
  },
  searchTriggerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 0,
  },
  searchPlaceholderText: {
    flex: 1,
  },
  shortcutBadge: {
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 1,
  },
  shortcutText: {
    lineHeight: 14,
  },
});
