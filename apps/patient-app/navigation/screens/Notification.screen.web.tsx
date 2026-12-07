import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { formatDistanceToNowStrict, isToday, isYesterday, format } from 'date-fns';
import Button from '../../components/ui/Button';
import CollapsibleHeader from '../../components/ui/CollapsibleHeader';
import EmptyState from '../../components/ui/EmptyState';
import { FilterChipBar, type FilterChipItem } from '../../components/ui/FilterChipBar';
import { AppIcon, type IconName } from '../../components/ui/Icon';
import IconButton from '../../components/ui/IconButton';
import { MotionCardEnter, MotionTransitionStage } from '../../components/ui/Motion';
import SearchBar from '../../components/ui/SearchBar';
import ThemedText from '../../components/ui/ThemedText';
import {
  DETAIL_HEADER_OFFSET,
  DetailAmbientBackdrop,
  DetailHeroTitle,
} from '../../components/discovery/DetailUiParts';
import { WebSwipeableRow } from '../../components/files/WebSwipeableRow.web';
import { LiveHomeOfflinePillBanner } from '../../components/home/HomeOfflinePillBanner';
import { RecordSkeletonList } from '../../components/records/RecordSkeletonList';
import { editorialType } from '../../constants/editorialTypography';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotificationContext } from '../../contexts/NotificationContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { usePatientId } from '../../hooks/usePatientId';
import {
  getNotifications,
  markAllAsReadWithSync,
  markAsReadWithSync,
  deleteNotificationWithSync,
  type NotificationFilter,
} from '../../services/notifications/notificationService';
import { inferNotificationCategoryFromType } from '../../services/notifications/wireMapping';
import { dialog } from '../../utils/dialog';

type NotificationRow = Awaited<ReturnType<typeof getNotifications>>[number];

interface CategoryStyle {
  icon: IconName;
  color: 'primary' | 'warning' | 'success' | 'purple' | 'textSecondary';
  bg: 'primaryLight' | 'warningBg' | 'successBg' | 'purpleBg' | 'surfaceSubtle';
}

const CATEGORY_MAP: Record<string, CategoryStyle> = {
  appointments: { icon: 'calendar', color: 'primary', bg: 'primaryLight' },
  reminders: { icon: 'clock', color: 'warning', bg: 'warningBg' },
  clinic: { icon: 'hospital', color: 'success', bg: 'successBg' },
  messages: { icon: 'chat', color: 'purple', bg: 'purpleBg' },
  system: { icon: 'info', color: 'textSecondary', bg: 'surfaceSubtle' },
};

const FILTERS: Array<{ key: NotificationFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'appointments', label: 'Appointments' },
  { key: 'reminders', label: 'Reminders' },
  { key: 'clinic', label: 'Clinic' },
  { key: 'messages', label: 'Messages' },
  { key: 'system', label: 'System' },
];

function getGroupTitle(date: Date): string {
  if (isToday(date)) return 'Today';
  if (isYesterday(date)) return 'Yesterday';
  return format(date, 'MMMM d, yyyy');
}

function relativeTime(date: Date): string {
  try {
    return formatDistanceToNowStrict(date, { addSuffix: true });
  } catch {
    return '';
  }
}

export default function NotificationScreenWeb() {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const {
    unreadCount,
    permissionStatus,
    requestPermissions,
    refreshNotifications,
  } = useNotificationContext();

  const [activeFilter, setActiveFilter] = usePersistedTab<NotificationFilter>({
    key: 'notifications.filter',
    defaultValue: 'all',
    queryParam: 'filter',
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const scrollY = useRef(new Animated.Value(0)).current;

  const browserSupportsAlerts =
    typeof window !== 'undefined' && typeof (window as any).Notification !== 'undefined';

  const loadData = useCallback(
    async (showRefresh = false) => {
      if (showRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      try {
        const rows = await getNotifications(patientId, { filter: activeFilter });
        setItems(rows);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [patientId, activeFilter],
  );

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData]),
  );

  const handleMarkAllRead = useCallback(async () => {
    if (isMarkingAll) return;
    setIsMarkingAll(true);
    setItems((prev) =>
      activeFilter === 'unread' ? [] : prev.map((n) => ({ ...n, isRead: true })),
    );
    try {
      await markAllAsReadWithSync(getToken, patientId);
      refreshNotifications();
    } finally {
      setIsMarkingAll(false);
    }
  }, [activeFilter, getToken, isMarkingAll, patientId, refreshNotifications]);

  const handleItemPress = useCallback(
    async (item: NotificationRow) => {
      if (!item.isRead) {
        setItems((prev) =>
          activeFilter === 'unread'
            ? prev.filter((n) => n.id !== item.id)
            : prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)),
        );
        void markAsReadWithSync(getToken, patientId, item.id).then(() =>
          refreshNotifications(),
        );
      }
      navigation.navigate('Main', {
        screen: 'NotificationDetailScreen',
        params: { id: item.id },
      });
    },
    [activeFilter, getToken, navigation, patientId, refreshNotifications],
  );

  const handleMarkReadSingle = useCallback(
    async (id: string, e?: any) => {
      e?.stopPropagation?.();
      setItems((prev) =>
        activeFilter === 'unread'
          ? prev.filter((n) => n.id !== id)
          : prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
      );
      await markAsReadWithSync(getToken, patientId, id);
      refreshNotifications();
    },
    [activeFilter, getToken, patientId, refreshNotifications],
  );

  const handleDelete = useCallback(
    async (id: string, e?: any) => {
      e?.stopPropagation?.();
      dialog.alert('Delete Notification', 'Remove this notification?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteNotificationWithSync(getToken, patientId, id);
            setItems((prev) => prev.filter((n) => n.id !== id));
            refreshNotifications();
          },
        },
      ]);
    },
    [getToken, patientId, refreshNotifications],
  );

  const handleBack = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('Main', {
        screen: 'BottomTabs',
        params: { screen: 'HomeScreen' },
      });
    }
  }, [navigation]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return items;
    return items.filter(
      (n) =>
        n.title.toLowerCase().includes(normalizedQuery) ||
        n.body.toLowerCase().includes(normalizedQuery),
    );
  }, [items, normalizedQuery]);

  const filterItems: ReadonlyArray<FilterChipItem<NotificationFilter>> = useMemo(
    () =>
      FILTERS.map((f) => ({
        key: f.key,
        label: f.label,
        count: f.key === 'unread' ? unreadCount : undefined,
      })),
    [unreadCount],
  );

  // Group items by date
  const grouped: Array<{ title: string; data: NotificationRow[] }> = useMemo(() => {
    const groups = new Map<string, NotificationRow[]>();
    for (const item of filteredItems) {
      const d =
        item.createdAt instanceof Date ? item.createdAt : new Date(item.createdAt as number);
      const key = getGroupTitle(d);
      const existing = groups.get(key);
      if (existing) existing.push(item);
      else groups.set(key, [item]);
    }
    return Array.from(groups.entries()).map(([title, data]) => ({ title, data }));
  }, [filteredItems]);

  const categoryBreakdown = useMemo(() => {
    const counts = { appointments: 0, reminders: 0, clinic: 0, messages: 0 };
    for (const item of items) {
      const eff =
        item.category && item.category !== 'system'
          ? item.category
          : inferNotificationCategoryFromType(item.type);
      if (eff in counts) {
        counts[eff as keyof typeof counts] += 1;
      }
    }
    return [
      { key: 'appointments' as const, label: 'Appointments', count: counts.appointments },
      { key: 'reminders' as const, label: 'Reminders', count: counts.reminders },
      { key: 'clinic' as const, label: 'Clinic Updates', count: counts.clinic },
      { key: 'messages' as const, label: 'Messages', count: counts.messages },
    ];
  }, [items]);

  const verticalRhythm = isCompact ? spacing.md : spacing.lg;
  const horizontalPadding = isDesktop ? spacing.xl : spacing.lg;

  const headerRightNode = (
    <View style={styles.headerActionsRow}>
      <IconButton
        icon="settings"
        accessibilityLabel="Notification settings"
        tone="outline"
        tooltipPlacement="bottom"
        onPress={() => navigation.navigate('Main', { screen: 'NotificationsSettingsScreen' })}
      />
    </View>
  );

  let cardRenderIndex = 0;

  const browserAlertBanner =
    browserSupportsAlerts && permissionStatus === 'undetermined' ? (
      <View
        style={[
          styles.permBanner,
          {
            backgroundColor: colors.primaryLight,
            borderRadius: radii.xl,
            padding: spacing.lg,
            gap: spacing.md,
          },
        ]}
      >
        <View style={styles.flex}>
          <ThemedText variant="bodyMedium" color="primaryText" style={editorialType.rowTitle}>
            Enable Browser Alerts
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            Receive real-time reminders for appointments, test results, and replies even in background tabs.
          </ThemedText>
        </View>
        <Button
          label="Enable"
          variant="primary"
          size="sm"
          shape="pill"
          onPress={() => void requestPermissions()}
        />
      </View>
    ) : null;

  const summaryRailNode = isDesktop ? (
    <View style={[styles.desktopSideCol, { gap: spacing.lg }]}>
      <View
        style={{
          backgroundColor: colors.surfaceSubtle,
          borderRadius: radii.xl,
          padding: spacing.lg,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="captionMedium" color="textMuted" style={editorialType.eyebrow}>
          ALERT SUMMARY
        </ThemedText>
        <View style={[styles.summaryStatsRow, { gap: spacing.lg }]}>
          <View>
            <ThemedText variant="h2" color="text" style={editorialType.metricValue}>
              {unreadCount}
            </ThemedText>
            <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
              Unread
            </ThemedText>
          </View>
          <View>
            <ThemedText variant="h2" color="text" style={editorialType.metricValue}>
              {items.length}
            </ThemedText>
            <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
              Showing
            </ThemedText>
          </View>
        </View>

        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            paddingTop: spacing.sm,
            gap: spacing.xs,
          }}
        >
          {categoryBreakdown.map((entry) => (
            <Pressable
              key={entry.key}
              accessibilityRole="button"
              accessibilityLabel={`Filter ${entry.label}`}
              onPress={() => setActiveFilter(entry.key)}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                styles.railBreakdownRow,
                {
                  paddingVertical: spacing.xs + 2,
                  paddingHorizontal: spacing.xs,
                  borderRadius: radii.sm,
                  backgroundColor: hovered ? colors.card : colors.transparent,
                  opacity: pressed ? 0.78 : 1,
                },
                Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
              ]}
            >
              <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                {entry.label}
              </ThemedText>
              <ThemedText variant="smallMedium" color="text">
                {entry.count}
              </ThemedText>
            </Pressable>
          ))}
        </View>
      </View>

      {browserAlertBanner}
    </View>
  ) : null;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <CollapsibleHeader
        scrollY={scrollY}
        title="Notifications"
        subtitle={unreadCount > 0 ? `${unreadCount} unread` : 'Care alerts'}
        overlay
        revealRange={[48, 112]}
        maxContentWidth={1120}
        horizontalPadding={horizontalPadding}
        onBackPress={handleBack}
        right={isCompact ? headerRightNode : undefined}
      />

      <Animated.ScrollView
        style={[
          styles.flex,
          Platform.OS === 'web'
            ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle)
            : null,
        ]}
        overScrollMode="never"
        bounces={false}
        showsVerticalScrollIndicator={false}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
          useNativeDriver: false,
        })}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void loadData(true)}
            tintColor={colors.primary}
          />
        }
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: insets.top + DETAIL_HEADER_OFFSET },
        ]}
      >
        <DetailAmbientBackdrop height={insets.top + 260} />

        <View
          style={[
            styles.maxContainer,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: verticalRhythm,
              paddingBottom: Math.max(insets.bottom, spacing.xl) + 32,
              gap: verticalRhythm,
            },
          ]}
        >
          {/* Hero Row */}
          <View style={styles.heroRow}>
            <View style={styles.heroTitleCol}>
              <DetailHeroTitle style={editorialType.hero}>Notifications</DetailHeroTitle>
              <ThemedText
                variant="small"
                color="textSecondary"
                numberOfLines={2}
                style={[editorialType.subtitle, { marginTop: spacing.xxs }]}
              >
                Appointments, test results, and care team alerts
              </ThemedText>
            </View>

            {!isCompact ? (
              <View style={[styles.heroActions, { gap: spacing.xs }]}>
                {unreadCount > 0 && (
                  <Button
                    label="Mark all as read"
                    variant="secondary"
                    size="sm"
                    shape="pill"
                    disabled={isMarkingAll}
                    onPress={() => void handleMarkAllRead()}
                  />
                )}
                <Button
                  label="Preferences"
                  variant="outline"
                  size="sm"
                  shape="pill"
                  onPress={() =>
                    navigation.navigate('Main', { screen: 'NotificationsSettingsScreen' })
                  }
                />
              </View>
            ) : null}
          </View>

          {/* Browser Push Enablement Prompt on tablet/mobile (desktop renders inside right summary rail) */}
          {!isDesktop ? browserAlertBanner : null}

          {/* Search Bar & Filter Chips */}
          <View style={{ gap: spacing.md }}>
            <SearchBar
              variant="pill"
              size="lg"
              value={searchQuery}
              onChangeText={setSearchQuery}
              onClear={() => setSearchQuery('')}
              placeholder="Search notifications..."
              accessibilityLabel="Search notifications"
            />

            <View style={isCompact ? { marginHorizontal: -horizontalPadding } : undefined}>
              <FilterChipBar
                items={filterItems}
                selectedKey={activeFilter}
                onSelect={setActiveFilter}
                contentContainerStyle={
                  isCompact
                    ? { paddingHorizontal: horizontalPadding, gap: spacing.sm }
                    : undefined
                }
              />
            </View>
          </View>

          {/* Notification items (flat hairline-divided sectional feed + desktop 2-column summary rail) */}
          <MotionTransitionStage
            stageKey={`${activeFilter}:${normalizedQuery ? 'q' : 'all'}`}
            style={{ marginTop: spacing.xs }}
          >
            <View style={isDesktop ? [styles.desktopColumns, { gap: spacing['2xl'] }] : undefined}>
              <View style={isDesktop ? styles.desktopPrimaryCol : undefined}>
                {isCompact && filteredItems.length > 0 ? (
                  <ThemedText
                    variant="caption"
                    color="textMuted"
                    style={{ marginBottom: spacing.xs }}
                  >
                    Swipe left to mark read or delete
                  </ThemedText>
                ) : null}

                {isLoading && items.length === 0 ? (
                  <RecordSkeletonList count={4} padded={false} />
                ) : grouped.length === 0 ? (
                  <EmptyState
                    centered
                    icon="notifications"
                    title={
                      normalizedQuery
                        ? 'No matching notifications'
                        : activeFilter === 'all'
                          ? 'No notifications yet'
                          : `No ${activeFilter} notifications`
                    }
                    message={
                      normalizedQuery
                        ? `No notifications matched "${searchQuery.trim()}".`
                        : activeFilter === 'all'
                          ? 'Notifications from your clinics and reminders will appear here.'
                          : `You don't have any ${activeFilter} notifications right now.`
                    }
                    actionLabel={normalizedQuery || activeFilter !== 'all' ? 'Show All' : undefined}
                    onActionPress={
                      normalizedQuery || activeFilter !== 'all'
                        ? () => {
                            setSearchQuery('');
                            setActiveFilter('all');
                          }
                        : undefined
                    }
                  />
                ) : (
                  <View style={{ gap: spacing['2xl'] }}>
                    {grouped.map(({ title, data }) => (
                      <View key={title} style={{ gap: spacing.xs }}>
                        <ThemedText
                          variant="captionMedium"
                          color="textMuted"
                          style={[
                            editorialType.eyebrow,
                            styles.sectionHeader,
                            { paddingHorizontal: isCompact ? 0 : spacing.xs },
                          ]}
                        >
                          {`${title} · ${data.length}`}
                        </ThemedText>

                        <View style={isCompact ? { marginHorizontal: -horizontalPadding } : undefined}>
                          {data.map((item, idxInGroup) => {
                            const effectiveCategory =
                              item.category && item.category !== 'system'
                                ? item.category
                                : inferNotificationCategoryFromType(item.type);
                            const meta = CATEGORY_MAP[effectiveCategory] ?? CATEGORY_MAP.system;
                            const d =
                              item.createdAt instanceof Date
                                ? item.createdAt
                                : new Date(item.createdAt as number);
                            const idx = cardRenderIndex++;
                            const showDivider = idxInGroup < data.length - 1;
                            const rightSwipeWidth = !item.isRead ? 156 : 80;

                            return (
                              <MotionCardEnter key={item.id} index={idx}>
                                <WebSwipeableRow
                                  enabled={isCompact}
                                  rowId={item.id}
                                  borderRadius={0}
                                  leftActionWidth={!item.isRead ? 80 : 0}
                                  actionWidth={rightSwipeWidth}
                                  renderLeftActions={
                                    !item.isRead
                                      ? (close) => (
                                          <Pressable
                                            onPress={(e: any) => {
                                              e?.stopPropagation?.();
                                              close();
                                              void handleMarkReadSingle(item.id, e);
                                            }}
                                            accessibilityRole="button"
                                            accessibilityLabel="Mark notification as read"
                                            style={[
                                              styles.swipeBtn,
                                              { backgroundColor: colors.primary, width: 80 },
                                            ]}
                                          >
                                            <AppIcon name="check" size={sizes.iconMd} color="onPrimary" />
                                            <ThemedText variant="captionMedium" color="onPrimary">
                                              Read
                                            </ThemedText>
                                          </Pressable>
                                        )
                                      : undefined
                                  }
                                  renderRightActions={(close) => (
                                    <View style={styles.swipeRightGroup}>
                                      {!item.isRead ? (
                                        <Pressable
                                          onPress={(e: any) => {
                                            e?.stopPropagation?.();
                                            close();
                                            void handleMarkReadSingle(item.id, e);
                                          }}
                                          accessibilityRole="button"
                                          accessibilityLabel="Mark notification as read"
                                          style={[
                                            styles.swipeBtn,
                                            { backgroundColor: colors.primary, width: 78 },
                                          ]}
                                        >
                                          <AppIcon name="check" size={sizes.iconMd} color="onPrimary" />
                                          <ThemedText variant="captionMedium" color="onPrimary">
                                            Read
                                          </ThemedText>
                                        </Pressable>
                                      ) : null}
                                      <Pressable
                                        onPress={(e: any) => {
                                          e?.stopPropagation?.();
                                          close();
                                          void handleDelete(item.id, e);
                                        }}
                                        accessibilityRole="button"
                                        accessibilityLabel="Delete notification"
                                        style={[
                                          styles.swipeBtn,
                                          {
                                            backgroundColor: colors.emergency,
                                            width: !item.isRead ? 78 : 80,
                                          },
                                        ]}
                                      >
                                        <AppIcon name="trash" size={sizes.iconMd} color="textInverted" />
                                        <ThemedText variant="captionMedium" color="textInverted">
                                          Delete
                                        </ThemedText>
                                      </Pressable>
                                    </View>
                                  )}
                                >
                                  {({ isOpen, close, consumeDragGuard }) => (
                                    <View
                                      style={[
                                        styles.itemRowWrap,
                                        {
                                          backgroundColor: item.isRead
                                            ? isCompact
                                              ? colors.background
                                              : colors.transparent
                                            : colors.surfaceSubtle,
                                          borderBottomWidth: showDivider ? StyleSheet.hairlineWidth : 0,
                                          borderBottomColor: colors.borderLight,
                                          borderRadius: !isCompact && !item.isRead ? radii.md : 0,
                                        },
                                      ]}
                                    >
                                      <Pressable
                                        onPress={() => {
                                          if (isCompact) {
                                            if (consumeDragGuard()) return;
                                            if (isOpen) {
                                              close();
                                              return;
                                            }
                                          }
                                          void handleItemPress(item);
                                        }}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${item.title}, ${item.body}`}
                                        style={(state: any) => [
                                          styles.itemMainPressable,
                                          {
                                            backgroundColor: state.pressed
                                              ? colors.surfaceSubtle
                                              : !isCompact && state.hovered
                                                ? colors.surfaceMuted
                                                : 'transparent',
                                            borderRadius: !isCompact ? radii.md : 0,
                                            paddingVertical: spacing.md + spacing.xxs,
                                            paddingHorizontal: isCompact ? horizontalPadding : spacing.md,
                                            gap: spacing.md,
                                          },
                                          Platform.OS === 'web'
                                            ? ({
                                                cursor: 'pointer',
                                                transition: 'background-color 140ms ease',
                                              } as unknown as ViewStyle)
                                            : null,
                                        ]}
                                      >
                                        <View
                                          style={[
                                            styles.categoryIconCircle,
                                            {
                                              backgroundColor: colors[meta.bg],
                                              borderRadius: radii.full,
                                            },
                                          ]}
                                        >
                                          <AppIcon
                                            name={meta.icon}
                                            size={sizes.iconMd}
                                            color={meta.color}
                                          />
                                        </View>

                                        <View style={[styles.itemContent, { gap: spacing.xxs }]}>
                                          <View style={[styles.itemTitleRow, { gap: spacing.sm }]}>
                                            <ThemedText
                                              variant={item.isRead ? 'body' : 'bodyMedium'}
                                              color="text"
                                              numberOfLines={1}
                                              style={[
                                                styles.flex,
                                                item.isRead ? editorialType.rowTitleRead : editorialType.rowTitle,
                                              ]}
                                            >
                                              {item.title}
                                            </ThemedText>
                                            {!item.isRead && (
                                              <View
                                                style={[
                                                  styles.unreadIndicator,
                                                  {
                                                    backgroundColor: colors[meta.color],
                                                    borderRadius: radii.full,
                                                  },
                                                ]}
                                              />
                                            )}
                                          </View>
                                          <ThemedText
                                            variant="small"
                                            color="textSecondary"
                                            numberOfLines={2}
                                            style={editorialType.subtitle}
                                          >
                                            {item.body}
                                          </ThemedText>
                                          <ThemedText variant="caption" color="textMuted">
                                            {relativeTime(d)}
                                          </ThemedText>
                                        </View>
                                      </Pressable>

                                      {/* Desktop/tablet inline actions (mobile uses swipe actions instead) */}
                                      {!isCompact ? (
                                        <View
                                          style={[
                                            styles.itemActions,
                                            {
                                              gap: spacing.xxs,
                                              paddingTop: spacing.md,
                                              paddingRight: spacing.sm,
                                            },
                                          ]}
                                        >
                                          {!item.isRead && (
                                            <IconButton
                                              icon="check"
                                              accessibilityLabel="Mark as read"
                                              color="primary"
                                              tone="plain"
                                              hitSize={34}
                                              onPress={(e: any) => void handleMarkReadSingle(item.id, e)}
                                            />
                                          )}
                                          <IconButton
                                            icon="trash"
                                            accessibilityLabel="Delete notification"
                                            color="emergency"
                                            tone="plain"
                                            hitSize={34}
                                            onPress={(e: any) => void handleDelete(item.id, e)}
                                          />
                                        </View>
                                      ) : null}
                                    </View>
                                  )}
                                </WebSwipeableRow>
                              </MotionCardEnter>
                            );
                          })}
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </View>

              {summaryRailNode}
            </View>
          </MotionTransitionStage>
        </View>
      </Animated.ScrollView>

      {isCompact && unreadCount > 0 ? (
        <View
          style={[
            styles.mobileFooterBar,
            {
              backgroundColor: colors.background,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.borderLight,
              paddingHorizontal: horizontalPadding,
              paddingTop: spacing.md,
              paddingBottom: Math.max(insets.bottom, spacing.md),
            },
          ]}
        >
          <Button
            label={`Mark all as read (${unreadCount})`}
            variant="secondary"
            size="md"
            shape="pill"
            fullWidth
            disabled={isMarkingAll}
            onPress={() => void handleMarkAllRead()}
          />
        </View>
      ) : null}

      <LiveHomeOfflinePillBanner
        bottomOffset={isCompact && unreadCount > 0 ? Math.max(insets.bottom, 16) + 76 : Math.max(insets.bottom, 16)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    position: 'relative',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
  },
  maxContainer: {
    width: '100%',
    maxWidth: 1120,
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  heroTitleCol: {
    flex: 1,
    minWidth: 180,
  },
  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  permBanner: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  desktopPrimaryCol: {
    flex: 7,
    minWidth: 0,
  },
  desktopSideCol: {
    flex: 4,
    minWidth: 260,
  },
  summaryStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  railBreakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  mobileFooterBar: {
    width: '100%',
  },
  sectionHeader: {
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  itemRowWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  itemMainPressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  categoryIconCircle: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  itemContent: {
    flex: 1,
    minWidth: 0,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  unreadIndicator: {
    width: 8,
    height: 8,
    flexShrink: 0,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  swipeRightGroup: {
    flexDirection: 'row',
    alignItems: 'stretch',
    height: '100%',
  },
  swipeBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    height: '100%',
  },
});
