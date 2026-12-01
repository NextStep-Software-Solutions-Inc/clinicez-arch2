import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  Platform,
  Animated,
  useWindowDimensions,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import Modal from '../ui/Modal';
import ThemedText from '../ui/ThemedText';
import Badge, { BadgeVariant } from '../ui/Badge';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Tabs, { type TabOption } from '../ui/Tabs';
import Icon, { IconName } from '../ui/Icon';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import AnimatedNumber from '../ui/AnimatedNumber';
import { SkeletonList } from '../ui/Skeleton';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { theme, subscribeActiveTheme } from '../../constants/theme';
import {
  ClinicStaffNotification,
  NotificationUrgency,
  StaffNotificationCategory,
} from '../../services/clinicService';

export interface ClinicNotificationCenterModalProps {
  visible: boolean;
  onClose: () => void;
  notifications: ClinicStaffNotification[];
  unreadCount: number;
  loading?: boolean;
  refreshing?: boolean;
  error?: string | null;
  onMarkRead: (id: string) => Promise<boolean>;
  onMarkAllRead: () => Promise<void>;
  onRefresh?: () => Promise<void>;
}

export type NotificationFilterTab =
  | 'all'
  | 'stat'
  | 'appointments'
  | 'labs'
  | 'queue'
  | 'system';

const PRIVACY_MASK = '••••••';

interface DrawerInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const ZERO_INSETS: DrawerInsets = { top: 0, right: 0, bottom: 0, left: 0 };

let resolvedUseSafeInsets: (() => DrawerInsets) | null = null;
try {
  // Lazy require keeps headless Bun test suites (which do not mock react-native-safe-area-context)
  // from crashing on React Native Flow internals while Expo/Metro still bundles useSafeInsets normally.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const safeInsetsModule = require('../../utils/useSafeInsets');
  if (typeof safeInsetsModule?.useSafeInsets === 'function') {
    resolvedUseSafeInsets = safeInsetsModule.useSafeInsets;
  }
} catch {
  resolvedUseSafeInsets = null;
}

function useSafeDrawerInsets(): DrawerInsets {
  if (!resolvedUseSafeInsets) {
    return ZERO_INSETS;
  }
  try {
    return resolvedUseSafeInsets() ?? ZERO_INSETS;
  } catch {
    return ZERO_INSETS;
  }
}

export function formatRelativeTime(dateString: string): string {
  if (!dateString || typeof dateString !== 'string') {
    return '';
  }
  try {
    const date = new Date(dateString);
    const timestamp = date.getTime();
    if (Number.isNaN(timestamp)) {
      return '';
    }
    const diffMs = Date.now() - timestamp;
    if (diffMs < 0) {
      return 'Just now';
    }
    const diffSecs = Math.floor(diffMs / 1000);
    const diffMins = Math.floor(diffSecs / 60);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffSecs < 60) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
  } catch {
    return '';
  }
}

export function getUrgencyBadgeVariant(urgency: NotificationUrgency): BadgeVariant {
  switch (urgency) {
    case 'Stat':
      return 'emergency';
    case 'Urgent':
      return 'urgent';
    case 'Routine':
    default:
      return 'routine';
  }
}

export function getUrgencyLabel(urgency: NotificationUrgency): string {
  switch (urgency) {
    case 'Stat':
      return 'STAT';
    case 'Urgent':
      return 'Urgent';
    case 'Routine':
    default:
      return 'Routine';
  }
}

export function getCategoryLabel(category: StaffNotificationCategory): string {
  switch (category) {
    case 'LabResult':
      return 'Lab Result';
    case 'ClinicalAlert':
      return 'Clinical Alert';
    case 'Appointment':
      return 'Appointment';
    case 'Queue':
      return 'Queue';
    case 'System':
    default:
      return 'System';
  }
}

function getCategoryIcon(category: StaffNotificationCategory): IconName {
  switch (category) {
    case 'Appointment':
      return 'calendar';
    case 'LabResult':
      return 'lab';
    case 'Queue':
      return 'ticket';
    case 'ClinicalAlert':
      return 'alert';
    case 'System':
    default:
      return 'bell';
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractPatientNameFromParams(actionParamsJson?: string | null): string | null {
  if (!actionParamsJson) return null;
  try {
    const parsed = JSON.parse(actionParamsJson);
    if (parsed && typeof parsed.patientName === 'string' && parsed.patientName.trim()) {
      return parsed.patientName.trim();
    }
  } catch {
    // Ignore malformed JSON
  }
  return null;
}

/**
 * Masks patient names and identifiers in notification copy when Privacy Blur is active
 * for shared reception desks or clinical workstations visible to patients.
 */
export function maskNotificationPrivacyText(
  text: string,
  actionParamsJson?: string | null
): string {
  if (!text) return text;
  let masked = text;

  const explicitName = extractPatientNameFromParams(actionParamsJson);
  if (explicitName) {
    masked = masked.replace(
      new RegExp(escapeRegExp(explicitName), 'gi'),
      `Patient ${PRIVACY_MASK}`
    );
  }

  // Mask "for patient <Name or ID>"
  masked = masked.replace(
    /\b(for\s+patient\s+)([^:,.;\n]+)/gi,
    `$1${PRIVACY_MASK}`
  );

  // Mask "Patient: <Name>" or "Patient <First Last>"
  masked = masked.replace(
    /\b(Patient:\s*)([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,3})/g,
    `$1${PRIVACY_MASK}`
  );
  masked = masked.replace(
    /\b(Patient\s+)([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){1,3})/g,
    `$1${PRIVACY_MASK}`
  );

  // Mask title prefixes like "Overdue Appointment: Maria Santos" or "Lab Result: Juan Dela Cruz"
  masked = masked.replace(
    /^((?:Overdue|Upcoming|New|Cancelled|Canceled|Rescheduled)?\s*(?:Appointment|Lab Result|Critical Lab Result|Critical Value|Queue Update|Teleconsult):\s+)([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){1,3})/i,
    `$1Patient ${PRIVACY_MASK}`
  );

  // Mask "for <Full Name>" in clinical notifications
  masked = masked.replace(
    /\b(for\s+)([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){1,3})(?=[\s:,.;]|$)/g,
    `$1Patient ${PRIVACY_MASK}`
  );

  // Mask leading person name before common notification verbs
  masked = masked.replace(
    /^([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){1,3})(\s+(?:booked|rescheduled|cancelled|canceled|moved|checked in|arrived|confirmed|missed|requested|submitted|completed|is waiting|has a)\b)/,
    `Patient ${PRIVACY_MASK}$2`
  );

  return masked;
}

function getEmptyStateCopy(
  activeTab: NotificationFilterTab,
  unreadOnly: boolean
): { title: string; description: string; icon: IconName } {
  if (unreadOnly) {
    switch (activeTab) {
      case 'stat':
        return {
          title: 'All Caught Up!',
          description: 'No unread STAT alerts right now.',
          icon: 'shieldCheck',
        };
      case 'appointments':
        return {
          title: 'All Caught Up!',
          description: 'No unread appointment notifications right now.',
          icon: 'calendar',
        };
      case 'labs':
        return {
          title: 'All Caught Up!',
          description: 'No unread lab result notifications right now.',
          icon: 'lab',
        };
      case 'queue':
        return {
          title: 'All Caught Up!',
          description: 'No unread queue notifications right now.',
          icon: 'ticket',
        };
      case 'system':
        return {
          title: 'All Caught Up!',
          description: 'No unread system notifications right now.',
          icon: 'bell',
        };
      case 'all':
      default:
        return {
          title: 'All Caught Up!',
          description: 'You have no unread notifications right now.',
          icon: 'checkCircle',
        };
    }
  }

  switch (activeTab) {
    case 'stat':
      return {
        title: 'All Caught Up!',
        description: 'No STAT alerts right now.',
        icon: 'shieldCheck',
      };
    case 'appointments':
      return {
        title: 'All Caught Up!',
        description: 'No appointment notifications right now.',
        icon: 'calendar',
      };
    case 'labs':
      return {
        title: 'All Caught Up!',
        description: 'No lab result notifications right now.',
        icon: 'lab',
      };
    case 'queue':
      return {
        title: 'All Caught Up!',
        description: 'No queue notifications right now.',
        icon: 'ticket',
      };
    case 'system':
      return {
        title: 'All Caught Up!',
        description: 'No system notifications right now.',
        icon: 'bell',
      };
    case 'all':
    default:
      return {
        title: 'All Caught Up!',
        description: 'No notifications found for your workstation.',
        icon: 'bell',
      };
  }
}

export default function ClinicNotificationCenterModal({
  visible,
  onClose,
  notifications,
  unreadCount,
  loading = false,
  refreshing = false,
  error = null,
  onMarkRead,
  onMarkAllRead,
  onRefresh,
}: ClinicNotificationCenterModalProps) {
  const navigation = useNavigation<any>();
  const { isWorkstation, height: breakpointHeight } = useBreakpoint();
  const { height: rawWindowHeight } = useWindowDimensions();
  const insets = useSafeDrawerInsets();
  const windowHeight = Math.max(600, rawWindowHeight || breakpointHeight || 844);

  const [themeVersion, setThemeVersion] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeVersion((v) => v + 1)), []);
  const styles = useMemo(() => createStyles(), [themeVersion]);

  const [activeTab, setActiveTab] = useState<NotificationFilterTab>('all');
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false);
  const [privacyBlur, setPrivacyBlur] = useState<boolean>(false);
  const [markingAll, setMarkingAll] = useState<boolean>(false);

  const [isMounted, setIsMounted] = useState(visible);
  const isClosingRef = useRef<boolean>(false);
  const slideAnim = useRef(new Animated.Value(visible ? 0 : 1)).current;
  const opacityAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;

  const runSlideAnimation = useCallback(
    (toSlide: number, toOpacity: number, duration: number, onDone?: () => void) => {
      if (typeof Animated.parallel !== 'function') {
        slideAnim.setValue(toSlide);
        opacityAnim.setValue(toOpacity);
        onDone?.();
        return;
      }
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: toSlide,
          duration,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(opacityAnim, {
          toValue: toOpacity,
          duration,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start(() => {
        onDone?.();
      });
    },
    [opacityAnim, slideAnim]
  );

  useEffect(() => {
    if (visible) {
      isClosingRef.current = false;
      setIsMounted(true);
      runSlideAnimation(0, 1, 250);
    } else {
      runSlideAnimation(1, 0, 200, () => {
        setIsMounted(false);
      });
    }
  }, [visible, runSlideAnimation]);

  const handleClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    runSlideAnimation(1, 0, 200, () => {
      isClosingRef.current = false;
      setIsMounted(false);
      onClose();
    });
  }, [onClose, runSlideAnimation]);

  const scopedNotifications = useMemo(
    () => (unreadOnly ? notifications.filter((n) => !n.isRead) : notifications),
    [notifications, unreadOnly]
  );

  const filteredNotifications = useMemo(() => {
    switch (activeTab) {
      case 'stat':
        return scopedNotifications.filter((n) => n.urgency === 'Stat');
      case 'appointments':
        return scopedNotifications.filter((n) => n.category === 'Appointment');
      case 'labs':
        return scopedNotifications.filter((n) => n.category === 'LabResult');
      case 'queue':
        return scopedNotifications.filter((n) => n.category === 'Queue');
      case 'system':
        return scopedNotifications.filter(
          (n) => n.category === 'System' || n.category === 'ClinicalAlert'
        );
      case 'all':
      default:
        return scopedNotifications;
    }
  }, [scopedNotifications, activeTab]);

  const tabCounts = useMemo(() => {
    let statUnread = 0;
    let appointments = 0;
    let labs = 0;
    let queue = 0;
    let system = 0;

    for (const item of scopedNotifications) {
      if (item.urgency === 'Stat' && !item.isRead) statUnread += 1;
      if (item.category === 'Appointment') appointments += 1;
      if (item.category === 'LabResult') labs += 1;
      if (item.category === 'Queue') queue += 1;
      if (item.category === 'System' || item.category === 'ClinicalAlert') system += 1;
    }

    return {
      all: scopedNotifications.length,
      statUnread,
      appointments,
      labs,
      queue,
      system,
    };
  }, [scopedNotifications]);

  const tabOptions = useMemo<ReadonlyArray<TabOption<NotificationFilterTab>>>(
    () => [
      {
        value: 'all',
        label: 'All',
        count: tabCounts.all,
        testID: 'tab-all',
      },
      {
        value: 'stat',
        label: 'STAT / Panic',
        count: tabCounts.statUnread > 0 ? tabCounts.statUnread : undefined,
        badgeVariant: 'emergency',
        testID: 'tab-stat',
      },
      {
        value: 'appointments',
        label: 'Appointments',
        count: tabCounts.appointments > 0 ? tabCounts.appointments : undefined,
        testID: 'tab-appointments',
      },
      {
        value: 'labs',
        label: 'Lab Results',
        count: tabCounts.labs > 0 ? tabCounts.labs : undefined,
        testID: 'tab-labs',
      },
      {
        value: 'queue',
        label: 'Queue',
        count: tabCounts.queue > 0 ? tabCounts.queue : undefined,
        testID: 'tab-queue',
      },
      {
        value: 'system',
        label: 'System',
        count: tabCounts.system > 0 ? tabCounts.system : undefined,
        testID: 'tab-system',
      },
    ],
    [tabCounts]
  );

  const handleMarkAllRead = useCallback(async () => {
    setMarkingAll(true);
    try {
      await onMarkAllRead();
    } finally {
      setMarkingAll(false);
    }
  }, [onMarkAllRead]);

  const handleActionClick = useCallback(
    async (item: ClinicStaffNotification) => {
      if (!item.isRead) {
        await onMarkRead(item.id);
      }
      handleClose();

      if (item.actionRoute) {
        try {
          let params: any = undefined;
          if (item.actionParamsJson) {
            params = JSON.parse(item.actionParamsJson);
          }
          navigation.navigate(item.actionRoute, params);
        } catch {
          navigation.navigate(item.actionRoute);
        }
      }
    },
    [onMarkRead, handleClose, navigation]
  );

  if (!isMounted && !visible) {
    return null;
  }

  const emptyCopy = getEmptyStateCopy(activeTab, unreadOnly);
  const hasFullErrorState = Boolean(error && notifications.length === 0 && !loading);
  const hasInlineErrorBanner = Boolean(error && notifications.length > 0);

  const sheetContent = (
    <View style={styles.sheetContainer}>
      {/* Top Header Row */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <ThemedText variant="title" color={theme.colors.text}>
            Clinic Notifications
          </ThemedText>
          <View
            style={styles.subtitleRow}
            accessible
            accessibilityLabel={`${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}`}
          >
            <AnimatedNumber
              value={unreadCount}
              variant="captionBold"
              color={unreadCount > 0 ? theme.colors.primary : theme.colors.textSecondary}
              testID="notifications-unread-count"
            />
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              {`unread notification${unreadCount === 1 ? '' : 's'}`}
            </ThemedText>
          </View>
        </View>

        <View style={styles.headerRight}>
          <Button
            variant={privacyBlur ? 'primarySubtle' : 'ghost'}
            size="sm"
            icon={privacyBlur ? 'eyeOff' : 'eye'}
            iconOnly
            onPress={() => setPrivacyBlur((prev) => !prev)}
            testID="btn-privacy-blur"
            accessibilityLabel={
              privacyBlur
                ? 'Disable privacy blur (show patient names)'
                : 'Enable privacy blur (hide patient names)'
            }
            accessibilityState={{ selected: privacyBlur }}
            tooltip={
              privacyBlur
                ? 'Privacy blur on — click to reveal names'
                : 'Privacy blur — mask patient names'
            }
          />
          {onRefresh ? (
            <Button
              variant="ghost"
              size="sm"
              icon="refresh"
              iconOnly
              loading={refreshing}
              disabled={refreshing}
              onPress={onRefresh}
              testID="btn-refresh-notifications"
              accessibilityLabel="Refresh notifications"
            />
          ) : null}
          <View style={styles.headerActionSeparator} accessible={false} />
          <Button
            variant="ghost"
            size="sm"
            icon="close"
            iconOnly
            onPress={handleClose}
            testID="btn-close-notifications"
            accessibilityLabel="Close notifications panel"
          />
        </View>
      </View>

      {/* Filter Bar: Full-width canonical Tabs + Utility Sub-row */}
      <View style={styles.filterBar}>
        <Tabs
          variant="pills"
          size="sm"
          autoRevealActive
          edgeFade
          options={tabOptions}
          value={activeTab}
          onChange={setActiveTab}
          accessibilityLabel="Filter notifications by category"
          testID="notification-category-tabs"
        />

        <View style={styles.utilityRow}>
          <Chip
            label="Unread only"
            size="sm"
            active={unreadOnly}
            count={unreadCount > 0 ? unreadCount : undefined}
            onPress={() => setUnreadOnly((prev) => !prev)}
            testID="chip-unread-only"
            accessibilityLabel={
              unreadOnly
                ? 'Show all notifications'
                : 'Filter to unread notifications only'
            }
          />

          {unreadCount > 0 ? (
            <Button
              title="Mark all read"
              variant="ghost"
              size="xs"
              icon="check"
              onPress={handleMarkAllRead}
              disabled={markingAll}
              loading={markingAll}
              testID="btn-mark-all-read"
            />
          ) : null}
        </View>
      </View>

      {/* Notification List */}
      <ScrollView
        style={styles.scrollList}
        contentContainerStyle={[
          styles.scrollContent,
          !isWorkstation && insets.bottom > 0 && { paddingBottom: theme.spacing.lg + insets.bottom },
        ]}
      >
        {hasInlineErrorBanner ? (
          <View
            style={styles.inlineErrorBanner}
            accessibilityRole="alert"
            testID="notifications-inline-error"
          >
            <View style={styles.inlineErrorContent}>
              <Icon
                name="alertCircle"
                size={theme.sizes.iconSm}
                color={theme.colors.emergency}
              />
              <ThemedText
                variant="small"
                color={theme.colors.emergencyText}
                style={styles.inlineErrorText}
              >
                {error}
              </ThemedText>
            </View>
            {onRefresh ? (
              <Button
                title="Retry"
                variant="dangerGhost"
                size="xs"
                icon="refresh"
                loading={refreshing}
                disabled={refreshing}
                onPress={onRefresh}
                testID="btn-retry-inline-notifications"
              />
            ) : null}
          </View>
        ) : null}

        {loading && notifications.length === 0 ? (
          <SkeletonList rows={4} />
        ) : hasFullErrorState ? (
          <ErrorState
            compact
            title="Unable to load notifications"
            message={error || 'Check your connection and try again.'}
            onRetry={onRefresh}
            style={styles.errorWrap}
          />
        ) : filteredNotifications.length === 0 ? (
          <EmptyState
            title={emptyCopy.title}
            description={emptyCopy.description}
            icon={emptyCopy.icon}
            style={styles.emptyWrap}
          />
        ) : (
          filteredNotifications.map((item) => {
            const isStat = item.urgency === 'Stat';
            const urgencyVariant = getUrgencyBadgeVariant(item.urgency);
            const categoryIcon = getCategoryIcon(item.category);
            const displayTitle = privacyBlur
              ? maskNotificationPrivacyText(item.title, item.actionParamsJson)
              : item.title;
            const displayBody = privacyBlur
              ? maskNotificationPrivacyText(item.body, item.actionParamsJson)
              : item.body;
            const relativeTime = formatRelativeTime(item.createdAt);

            return (
              <View
                key={item.id}
                style={[
                  styles.notificationItem,
                  !item.isRead && styles.notificationItemUnread,
                  isStat && !item.isRead && styles.notificationItemStat,
                ]}
              >
                <View style={styles.itemHeader}>
                  <View style={styles.badgeRow}>
                    <Badge
                      label={getUrgencyLabel(item.urgency)}
                      variant={urgencyVariant}
                      size="xs"
                    />
                    <Badge
                      label={getCategoryLabel(item.category)}
                      variant="neutral"
                      size="xs"
                      icon={categoryIcon}
                    />
                  </View>

                  {relativeTime ? (
                    <ThemedText
                      variant="caption"
                      color={theme.colors.textMuted}
                      style={styles.timestampText}
                    >
                      {relativeTime}
                    </ThemedText>
                  ) : null}
                </View>

                <View style={styles.itemBody}>
                  <ThemedText
                    variant={item.isRead ? 'body' : 'bodyBold'}
                    color={isStat ? theme.colors.emergencyText : theme.colors.text}
                  >
                    {displayTitle}
                  </ThemedText>
                  <ThemedText
                    variant="small"
                    color={theme.colors.textSecondary}
                    style={styles.itemBodyText}
                  >
                    {displayBody}
                  </ThemedText>
                </View>

                <View style={styles.itemFooter}>
                  {item.actionRoute ? (
                    <Button
                      title={
                        isStat
                          ? 'Review STAT Result'
                          : item.sourceType === 'AppointmentMorningDigest'
                            ? "View Today's Schedule"
                            : item.category === 'Appointment'
                              ? 'View Appointment'
                              : 'View Details'
                      }
                      variant={isStat ? 'danger' : 'outline'}
                      size="sm"
                      onPress={() => handleActionClick(item)}
                    />
                  ) : null}

                  {!item.isRead ? (
                    <Button
                      title="Mark read"
                      variant="ghost"
                      size="xs"
                      icon="check"
                      onPress={() => onMarkRead(item.id)}
                      accessibilityLabel="Mark as read"
                    />
                  ) : (
                    <View style={styles.readIndicator}>
                      <Icon name="check" size={14} color={theme.colors.success} />
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        Read
                      </ThemedText>
                    </View>
                  )}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );

  return (
    <Modal
      raw
      visible={isMounted || visible}
      onClose={handleClose}
      animationType="none"
      transparent
      zIndex={10000}
    >
      <View style={isWorkstation ? styles.desktopOverlay : styles.mobileModalContainer}>
        <Animated.View
          style={[
            styles.backdrop,
            {
              opacity: opacityAnim,
            },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleClose}
            accessible={false}
            importantForAccessibility="no"
          />
        </Animated.View>
        <Animated.View
          accessibilityLabel="Clinic Notifications"
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': 'Clinic Notifications' } as any)
            : { accessibilityViewIsModal: true })}
          style={[
            isWorkstation ? styles.dockedPanel : styles.mobilePanel,
            !isWorkstation && insets.bottom > 0 && { paddingBottom: insets.bottom },
            {
              transform: isWorkstation
                ? [
                    {
                      translateX: slideAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, 480],
                      }),
                    },
                  ]
                : [
                    {
                      translateY: slideAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, windowHeight],
                      }),
                    },
                  ],
            },
          ]}
        >
          {sheetContent}
        </Animated.View>
      </View>
    </Modal>
  );
}

function createStyles() {
  return StyleSheet.create({
    desktopOverlay: {
      position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      width: '100%',
      height: '100%',
      flexDirection: 'row',
      justifyContent: 'flex-end',
      backgroundColor: theme.colors.transparent,
      zIndex: 10000,
    },
    backdrop: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: theme.colors.overlay,
    },
    dockedPanel: {
      width: 460,
      maxWidth: '100%',
      height: '100%',
      backgroundColor: theme.colors.surface,
      borderLeftWidth: theme.sizes.borderWidth,
      borderLeftColor: theme.colors.border,
      ...theme.shadows.lg,
      zIndex: 10001,
    },
    mobileModalContainer: {
      position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      width: '100%',
      height: '100%',
      justifyContent: 'flex-end',
      backgroundColor: theme.colors.transparent,
      zIndex: 10000,
    },
    mobilePanel: {
      height: '85%',
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: theme.radii.lg,
      borderTopRightRadius: theme.radii.lg,
      overflow: 'hidden',
      ...theme.shadows.lg,
      zIndex: 10001,
    },
    sheetContainer: {
      flex: 1,
      height: '100%',
      backgroundColor: theme.colors.surface,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: theme.spacing.lg,
      paddingTop: theme.spacing.lg,
      paddingBottom: theme.spacing.md,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      gap: theme.spacing.sm,
    },
    headerLeft: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    subtitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
    },
    headerRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      flexShrink: 0,
    },
    headerActionSeparator: {
      width: theme.sizes.borderWidth,
      height: 18,
      backgroundColor: theme.colors.border,
      marginHorizontal: 2,
    },
    filterBar: {
      paddingHorizontal: theme.spacing.lg,
      paddingTop: theme.spacing.sm,
      paddingBottom: theme.spacing.sm,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
      gap: theme.spacing.sm,
      backgroundColor: theme.colors.surface,
    },
    utilityRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing.sm,
      minHeight: theme.sizes.controlSm - 4,
    },
    scrollList: {
      flex: 1,
    },
    scrollContent: {
      gap: theme.spacing.sm,
      padding: theme.spacing.lg,
    },
    inlineErrorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing.sm,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.emergencyBorder,
      backgroundColor: theme.colors.emergencyBg,
    },
    inlineErrorContent: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
    },
    inlineErrorText: {
      flex: 1,
    },
    errorWrap: {
      marginVertical: theme.spacing.lg,
    },
    emptyWrap: {
      marginVertical: theme.spacing.xl,
      paddingVertical: theme.spacing['2xl'],
      borderWidth: 0,
    },
    notificationItem: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      padding: theme.spacing.md,
      gap: theme.spacing.xs,
    },
    notificationItemUnread: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.primaryBorder,
    },
    notificationItemStat: {
      backgroundColor: theme.colors.emergencyBg,
      borderColor: theme.colors.emergencyBorder,
    },
    itemHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing.xs,
    },
    badgeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: theme.spacing.xs,
      flex: 1,
      minWidth: 0,
    },
    timestampText: {
      flexShrink: 0,
    },
    itemBody: {
      gap: 2,
    },
    itemBodyText: {
      lineHeight: 18,
    },
    itemFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: theme.spacing.xs,
    },
    readIndicator: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
    },
  });
}
