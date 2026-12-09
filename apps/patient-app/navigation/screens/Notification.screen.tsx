import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated as RNAnimated,
  DeviceEventEmitter,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { formatDistanceToNowStrict, isToday, isYesterday, format } from 'date-fns';
import Button from '../../components/ui/Button';
import CollapsibleHeader from '../../components/ui/CollapsibleHeader';
import EmptyState from '../../components/ui/EmptyState';
import { FilterChipBar, type FilterChipItem } from '../../components/ui/FilterChipBar';
import { AppIcon, type IconName } from '../../components/ui/Icon';
import IconButton from '../../components/ui/IconButton';
import SearchBar from '../../components/ui/SearchBar';
import { SwipeActionStrip, type SwipeActionItem } from '../../components/ui/SwipeActionStrip';
import ThemedText from '../../components/ui/ThemedText';
import {
  DetailAmbientBackdrop,
  DetailHeroTitle,
} from '../../components/discovery/DetailUiParts';
import { LiveHomeOfflinePillBanner } from '../../components/home/HomeOfflinePillBanner';
import { RecordSkeletonList } from '../../components/records/RecordSkeletonList';
import { editorialType } from '../../constants/editorialTypography';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotificationContext } from '../../contexts/NotificationContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { usePatientId } from '../../hooks/usePatientId';
import {
  getNotifications,
  markAllAsReadWithSync,
  markAsReadWithSync,
  deleteNotificationWithSync,
  NOTIFICATIONS_CHANGED_EVENT,
  type NotificationFilter,
} from '../../services/notifications/notificationService';
import { inferNotificationCategoryFromType } from '../../services/notifications/wireMapping';
import { dialog } from '../../utils/dialog';

// ─── Constants ─────────────────────────────────────────────────────────────────

interface CategoryMeta {
  color: 'primary' | 'warning' | 'success' | 'purple' | 'textSecondary';
  bg: 'primaryLight' | 'warningBg' | 'successBg' | 'purpleBg' | 'surfaceSubtle';
  icon: IconName;
}

const CATEGORY_META: Record<string, CategoryMeta> = {
  appointments: { color: 'primary', bg: 'primaryLight', icon: 'calendar' },
  reminders: { color: 'warning', bg: 'warningBg', icon: 'clock' },
  clinic: { color: 'success', bg: 'successBg', icon: 'hospital' },
  messages: { color: 'purple', bg: 'purpleBg', icon: 'chat' },
  system: { color: 'textSecondary', bg: 'surfaceSubtle', icon: 'info' },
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

type NotificationRow = Awaited<ReturnType<typeof getNotifications>>[number];

// ─── Helpers ───────────────────────────────────────────────────────────────────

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

function groupByDate(
  items: NotificationRow[],
): Array<{ title: string; data: NotificationRow[] }> {
  const groups = new Map<string, NotificationRow[]>();
  for (const item of items) {
    const d =
      item.createdAt instanceof Date ? item.createdAt : new Date(item.createdAt as number);
    const key = getGroupTitle(d);
    const existing = groups.get(key);
    if (existing) existing.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups.entries()).map(([title, data]) => ({ title, data }));
}

// ─── NotificationItem (flat sectional row, swipeable only on compact/mobile) ──

interface NotificationItemProps {
  item: NotificationRow;
  isCompact: boolean;
  showDivider: boolean;
  onPress: (item: NotificationRow) => void;
  onMarkRead: (id: string) => void;
  onDelete: (id: string) => void;
}

function NotificationItem({
  item,
  isCompact,
  showDivider,
  onPress,
  onMarkRead,
  onDelete,
}: NotificationItemProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const itemLayout = useScreenLayout();
  const swipeableRef = useRef<any>(null);

  const effectiveCategory =
    item.category && item.category !== 'system'
      ? item.category
      : inferNotificationCategoryFromType(item.type);
  const meta = CATEGORY_META[effectiveCategory] ?? CATEGORY_META.system;

  const d =
    item.createdAt instanceof Date ? item.createdAt : new Date(item.createdAt as number);

  const handleMarkRead = () => {
    swipeableRef.current?.close();
    onMarkRead(item.id);
  };

  const handleDelete = () => {
    swipeableRef.current?.close();
    dialog.alert('Delete Notification', 'Remove this notification?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => onDelete(item.id) },
    ]);
  };

  const rowNode = (
    <View
      style={[
        styles.rowContainer,
        {
          backgroundColor: item.isRead
            ? isCompact
              ? colors.background
              : colors.transparent
            : colors.surfaceSubtle,
          borderBottomWidth: showDivider ? StyleSheet.hairlineWidth : 0,
          borderBottomColor: colors.borderLight,
        },
      ]}
    >
      <Pressable
        onPress={() => onPress(item)}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${item.body}`}
        style={({ pressed }) => [
          styles.rowInner,
          {
            paddingVertical: spacing.md + spacing.xxs,
            paddingHorizontal: isCompact ? itemLayout.horizontalPadding : spacing.sm,
            gap: spacing.md,
            opacity: pressed ? 0.78 : 1,
          },
        ]}
      >
        <View
          style={[
            styles.iconCircle,
            {
              backgroundColor: colors[meta.bg],
              borderRadius: radii.full,
            },
          ]}
        >
          <AppIcon name={meta.icon} size={sizes.iconMd} color={meta.color} />
        </View>

        <View style={[styles.rowContent, { gap: spacing.xxs }]}>
          <View style={styles.rowTop}>
            <ThemedText
              variant={item.isRead ? 'body' : 'bodyMedium'}
              color="text"
              numberOfLines={1}
              style={[styles.flex, item.isRead ? editorialType.rowTitleRead : editorialType.rowTitle]}
            >
              {item.title}
            </ThemedText>
            {!item.isRead && (
              <View
                style={[
                  styles.unreadDot,
                  { backgroundColor: colors[meta.color], borderRadius: radii.full },
                ]}
              />
            )}
          </View>
          <ThemedText variant="small" color="textSecondary" numberOfLines={2} style={editorialType.subtitle}>
            {item.body}
          </ThemedText>
          <ThemedText variant="caption" color="textMuted">
            {relativeTime(d)}
          </ThemedText>
        </View>

        {!isCompact ? (
          <View style={[styles.inlineActions, { gap: spacing.xxs }]}>
            {!item.isRead ? (
              <IconButton
                icon="check"
                accessibilityLabel="Mark as read"
                color="primary"
                tone="plain"
                hitSize={34}
                onPress={handleMarkRead}
              />
            ) : null}
            <IconButton
              icon="trash"
              accessibilityLabel="Delete notification"
              color="emergency"
              tone="plain"
              hitSize={34}
              onPress={handleDelete}
            />
          </View>
        ) : null}
      </Pressable>
    </View>
  );

  if (!isCompact) {
    return rowNode;
  }

  const rightSwipeActions: SwipeActionItem[] = [
    ...(!item.isRead
      ? [
          {
            key: 'read',
            label: 'Read',
            icon: 'check' as IconName,
            tone: 'primary' as const,
            accessibilityLabel: 'Mark notification as read',
            onPress: handleMarkRead,
          },
        ]
      : []),
    {
      key: 'delete',
      label: 'Delete',
      icon: 'trash',
      tone: 'danger',
      accessibilityLabel: 'Delete notification',
      onPress: handleDelete,
    },
  ];

  return (
    <View style={{ marginHorizontal: -itemLayout.horizontalPadding }}>
      <Swipeable
        ref={swipeableRef}
        overshootLeft={false}
        overshootRight={false}
        renderLeftActions={
          !item.isRead
            ? () => (
                <SwipeActionStrip
                  side="left"
                  actions={[
                    {
                      key: 'read-left',
                      label: 'Read',
                      icon: 'check',
                      tone: 'primary',
                      accessibilityLabel: 'Mark notification as read',
                      onPress: handleMarkRead,
                    },
                  ]}
                  onActionStart={() => swipeableRef.current?.close()}
                />
              )
            : undefined
        }
        renderRightActions={() => (
          <SwipeActionStrip
            actions={rightSwipeActions}
            onActionStart={() => swipeableRef.current?.close()}
          />
        )}
      >
        {rowNode}
      </Swipeable>
    </View>
  );
}

// ─── Permission Banner (borderless tonal strip) ────────────────────────────────

function PermissionBanner({ onPress }: { onPress: () => void }) {
  const { colors, radii, spacing } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.permissionBanner,
        {
          backgroundColor: colors.primaryLight,
          borderRadius: radii.xl,
          padding: spacing.lg,
          gap: spacing.md,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.flex}>
        <ThemedText variant="bodyMedium" color="primaryText" style={editorialType.rowTitle}>
          Enable Push Notifications
        </ThemedText>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Get timely reminders for appointments, lab results, and care team messages.
        </ThemedText>
      </View>
      <ThemedText variant="smallMedium" color="primary">
        Enable
      </ThemedText>
    </Pressable>
  );
}

// ─── Screen ────────────────────────────────────────────────────────────────────

export default function NotificationScreen() {
  const { colors, spacing } = useAppTheme();
  const layout = useScreenLayout();
  const { isCompact, insets } = layout;
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { unreadCount, refreshNotifications, permissionStatus, requestPermissions } =
    useNotificationContext();

  const [activeFilter, setActiveFilter] = usePersistedTab<NotificationFilter>({
    key: 'notifications.filter',
    defaultValue: 'all',
    queryParam: 'filter',
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const scrollY = useRef(new RNAnimated.Value(0)).current;

  const handleMarkAllRead = useCallback(async () => {
    setItems((prev) =>
      activeFilter === 'unread' ? [] : prev.map((n) => ({ ...n, isRead: true })),
    );
    await markAllAsReadWithSync(getToken, patientId);
    refreshNotifications();
  }, [activeFilter, getToken, patientId, refreshNotifications]);

  const handleMarkReadSingle = useCallback(
    async (id: string) => {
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

  useEffect(() => {
    let cancelled = false;
    const sub = DeviceEventEmitter.addListener(NOTIFICATIONS_CHANGED_EVENT, () => {
      void getNotifications(patientId, { filter: activeFilter })
        .then((rows) => {
          if (!cancelled) {
            setItems(rows);
          }
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [patientId, activeFilter]);

  const handleItemPress = useCallback(
    async (item: NotificationRow) => {
      if (!item.isRead) {
        setItems((prev) =>
          activeFilter === 'unread'
            ? prev.filter((n) => n.id !== item.id)
            : prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)),
        );
      }
      navigation.navigate('Main', {
        screen: 'NotificationDetailScreen',
        params: { id: item.id, notification: item },
      });
    },
    [activeFilter, navigation],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      await deleteNotificationWithSync(getToken, patientId, id);
      setItems((prev) => prev.filter((n) => n.id !== id));
      refreshNotifications();
    },
    [getToken, patientId, refreshNotifications],
  );

  const handleBack = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('BottomTabs', { screen: 'HomeScreen' });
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

  const sections = useMemo(() => groupByDate(filteredItems), [filteredItems]);

  const headerRightActions = (
    <View style={styles.headerActionsRow}>
      <IconButton
        icon="settings"
        accessibilityLabel="Notification preferences"
        tone="outline"
        onPress={() => navigation.navigate('Main', { screen: 'NotificationsSettingsScreen' })}
      />
    </View>
  );

  const listHeaderNode = (
    <View style={{ gap: spacing.lg, marginBottom: spacing.lg }}>
      <View style={styles.heroRow}>
        <View style={styles.heroTextCol}>
          <DetailHeroTitle style={editorialType.hero}>Notifications</DetailHeroTitle>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            Appointments, test results, and care team alerts
          </ThemedText>
        </View>
        {!isCompact && unreadCount > 0 ? (
          <Button
            label="Mark all read"
            variant="secondary"
            size="sm"
            shape="pill"
            onPress={() => void handleMarkAllRead()}
          />
        ) : null}
      </View>

      <SearchBar
        variant="pill"
        size="lg"
        value={searchQuery}
        onChangeText={setSearchQuery}
        onClear={() => setSearchQuery('')}
        placeholder="Search notifications..."
        accessibilityLabel="Search notifications"
      />

      <View style={{ marginHorizontal: -layout.horizontalPadding }}>
        <FilterChipBar
          items={filterItems}
          selectedKey={activeFilter}
          onSelect={setActiveFilter}
          contentContainerStyle={{ paddingHorizontal: layout.horizontalPadding, gap: spacing.sm }}
        />
      </View>

      {permissionStatus !== 'granted' ? (
        <PermissionBanner onPress={() => void requestPermissions()} />
      ) : null}

      {isCompact && filteredItems.length > 0 ? (
        <ThemedText variant="caption" color="textMuted">
          Swipe left to mark read or delete
        </ThemedText>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView edges={[]} style={[styles.root, { backgroundColor: colors.background }]}>
      <DetailAmbientBackdrop height={insets.top + 260} />

      <CollapsibleHeader
        scrollY={scrollY}
        title="Notifications"
        subtitle={unreadCount > 0 ? `${unreadCount} unread` : 'Care alerts'}
        overlay
        revealRange={[48, 112]}
        maxContentWidth={SCREEN_MAX_WIDTH.content}
        horizontalPadding={layout.horizontalPadding}
        onBackPress={handleBack}
        right={headerRightActions}
      />

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        onScroll={(e) => scrollY.setValue(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.listContent,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: layout.overlayHeaderTopPadding,
            paddingBottom: layout.pageBottomPadding,
            maxWidth: layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.content),
            width: '100%',
            alignSelf: 'center',
          },
          sections.length === 0 && styles.listContentEmpty,
        ]}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              refreshNotifications();
              void loadData(true);
            }}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={listHeaderNode}
        ListEmptyComponent={
          isLoading && items.length === 0 ? (
            <RecordSkeletonList count={4} padded={false} />
          ) : (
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
                    ? 'Notifications from your clinics, lab results, and reminders will appear here.'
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
          )
        }
        renderSectionHeader={({ section: { title, data } }) => (
          <View style={[styles.sectionHeader, { paddingTop: spacing.xl, paddingBottom: spacing.xs }]}>
            <ThemedText variant="captionMedium" color="textMuted" style={[editorialType.eyebrow, styles.sectionTitle]}>
              {`${title} · ${data.length}`}
            </ThemedText>
          </View>
        )}
        renderItem={({ item, index, section }) => (
          <NotificationItem
            item={item}
            isCompact={isCompact}
            showDivider={index < section.data.length - 1}
            onPress={handleItemPress}
            onMarkRead={handleMarkReadSingle}
            onDelete={handleDelete}
          />
        )}
        stickySectionHeadersEnabled={false}
      />

      {isCompact && unreadCount > 0 ? (
        <View
          style={{
            backgroundColor: colors.background,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            ...layout.stickyFooterBarPadding,
          }}
        >
          <Button
            label={`Mark all as read (${unreadCount})`}
            variant="secondary"
            size="md"
            shape="pill"
            fullWidth
            onPress={() => void handleMarkAllRead()}
          />
        </View>
      ) : null}

      <LiveHomeOfflinePillBanner
        bottomOffset={isCompact && unreadCount > 0 ? Math.max(insets.bottom, 12) + 76 : Math.max(insets.bottom, 12)}
      />
    </SafeAreaView>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, position: 'relative' },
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
  heroTextCol: {
    flex: 1,
    minWidth: 180,
    gap: 2,
  },
  listContent: {},
  listContentEmpty: { flexGrow: 1 },
  sectionHeader: {},
  sectionTitle: {
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  rowContainer: {
    width: '100%',
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  iconCircle: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowContent: {
    flex: 1,
    minWidth: 0,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  unreadDot: {
    width: 8,
    height: 8,
    flexShrink: 0,
  },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  permissionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  permissionIconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
