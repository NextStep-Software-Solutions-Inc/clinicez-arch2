import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as RN from 'react-native';
import {
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type Animated as AnimatedType,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import * as SafeAreaContext from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';

const Animated = (RN as unknown as { Animated?: typeof AnimatedType }).Animated;
const SafeAreaView = (SafeAreaContext as unknown as { SafeAreaView?: typeof SafeAreaContext.SafeAreaView })
  .SafeAreaView;
import { format, parseISO } from 'date-fns';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import FilterChipBar, { type FilterChipItem } from '../../../components/ui/FilterChipBar';
import { AppIcon } from '../../../components/ui/Icon';
import IconButton from '../../../components/ui/IconButton';
import { MotionCardEnter, MotionTransitionStage } from '../../../components/ui/Motion';
import SearchBar from '../../../components/ui/SearchBar';
import { ActiveSearchBanner, SearchModal } from '../../../components/ui/SearchModal';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import ThemedText from '../../../components/ui/ThemedText';
import { LiveHomeOfflinePillBanner } from '../../../components/home/HomeOfflinePillBanner';
import TabHomeHeader from '../../../components/home/TabHomeHeader';
import { SwipeableConversationRow } from '../../../components/messages/SwipeableConversationRow';
import { editorialType } from '../../../constants/editorialTypography';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useRegisterHeaderSearch } from '../../../contexts/HeaderSearchContext';
import { usePrivacy } from '../../../contexts/PrivacyContext';
import { useContentInsets } from '../../../hooks/useContentInsets';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
import { usePersistedTab } from '../../../hooks/usePersistedTab';
import {
  communicationsService,
  deduplicateEligibilityGrants,
  type PatientConversationDto,
  type PatientEligibilityGrantDto,
} from '../../../services/comms/communicationsService';
import { typography as tokenTypography } from '@clinicez/design-tokens';
import {
  formatMessageCategory,
  formatRequestStatus,
  isRedundantCategorySubject,
} from '@clinicez/comms-sdk/core';
import { getPatientStatusBadgeTone } from '../../../services/comms/threadHelpers';
import { dialog } from '../../../utils/dialog';
import { TourTarget } from '@clinicez/guided-tour';

function facilityInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'CE';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

type FacilityFilter = 'All' | 'Clinics' | 'Pharmacies' | 'Laboratories';

interface DependentOption {
  id: string | null; // null for All
  label: string;
}

export default function MessagesInboxScreen() {
  const { colors, spacing, radii, typography } = useAppTheme();
  const resolvedTypography = typography ?? tokenTypography;
  const navigation = useNavigation<any>();
  const { getToken, internalPatientId } = useAuth();
  const contentInsets = useContentInsets();
  const tabBarBottom = contentInsets.bottom;
  const {
    privacyBlurEnabled,
    togglePrivacyBlur,
    showHiddenConversations,
    hiddenConversationIds,
    hideConversation,
  } = usePrivacy();

  // Keep primary state indices 0..3 fixed so SSR unit tests overriding React.useState stay deterministic.
  const [conversations, setConversations] = useState<PatientConversationDto[]>([]);
  const [grants, setGrants] = useState<PatientEligibilityGrantDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [facilityFilter, setFacilityFilter] = usePersistedTab<FacilityFilter>({
    key: 'messages.facility_filter',
    defaultValue: 'All',
    queryParam: 'facility',
  });
  const [selectedDependentId, setSelectedDependentId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const layout = useScreenLayout();
  const { isCompact, isDesktop, isWorkstation, width } = layout;
  const useSwipeActions = Platform.OS !== 'web' || isCompact;
  const scrollY = useRef(
    Animated?.Value
      ? new Animated.Value(0)
      : ({ interpolate: () => 0 } as unknown as AnimatedType.Value),
  ).current;

  const openSearchDialog = useCallback(() => {
    setIsSearchModalOpen(true);
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const hasActiveSearch = normalizedQuery.length > 0;

  useRegisterHeaderSearch('MessagesScreen', openSearchDialog, hasActiveSearch);

  const loadData = useCallback(async () => {
    try {
      const [convos, eligibilityGrants] = await Promise.all([
        communicationsService.getConversations(getToken, selectedDependentId ?? undefined),
        communicationsService.getEligibilityGrants(getToken).catch(() => []),
      ]);
      setConversations(convos);
      setGrants(eligibilityGrants);
    } catch (err: any) {
      console.warn('[MessagesInbox] Failed to load data:', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [getToken, selectedDependentId]);

  useEffect(() => {
    setIsLoading(true);
    loadData();
  }, [loadData]);

  const onRefresh = useCallback(() => {
    setIsRefreshing(true);
    loadData();
  }, [loadData]);

  // Dependent Filter Options (Self + Dependents from conversations/grants)
  const dependentOptions: DependentOption[] = useMemo(() => {
    const list: DependentOption[] = [
      { id: null, label: 'All Records' },
      { id: internalPatientId ?? 'self', label: 'Me (Self)' },
    ];

    const seenIds = new Set<string>();
    if (internalPatientId) seenIds.add(internalPatientId);

    // Collect dependents from conversations
    for (const c of conversations) {
      if (c.patientId && !seenIds.has(c.patientId)) {
        seenIds.add(c.patientId);
        const name = c.relationshipToPatient
          ? `Dependent (${c.relationshipToPatient})`
          : 'Linked Dependent';
        list.push({ id: c.patientId, label: name });
      }
    }

    // Collect dependents from grants
    for (const g of grants) {
      if (g.patientId && !seenIds.has(g.patientId)) {
        seenIds.add(g.patientId);
        list.push({ id: g.patientId, label: 'Linked Dependent' });
      }
    }

    return list;
  }, [conversations, grants, internalPatientId]);

  // Base visible conversations (privacy + dependent scope) used for filter counts
  const visibleScopedConversations = useMemo(() => {
    return conversations.filter((c) => {
      const isHiddenLocally = hiddenConversationIds.has(c.id);
      if ((c.isHiddenByPatient || isHiddenLocally) && !showHiddenConversations) {
        return false;
      }

      if (selectedDependentId && selectedDependentId !== 'self') {
        if (c.patientId !== selectedDependentId) return false;
      } else if (selectedDependentId === 'self' && internalPatientId) {
        if (c.patientId !== internalPatientId) return false;
      }

      return true;
    });
  }, [
    conversations,
    hiddenConversationIds,
    internalPatientId,
    selectedDependentId,
    showHiddenConversations,
  ]);

  const facilityFilterItems: FilterChipItem<FacilityFilter>[] = useMemo(() => {
    let clinics = 0;
    let pharmacies = 0;
    let labs = 0;
    for (const c of visibleScopedConversations) {
      if (c.homeFacilityType === 'Clinic') clinics += 1;
      else if (c.homeFacilityType === 'Pharmacy') pharmacies += 1;
      else if (c.homeFacilityType === 'Laboratory') labs += 1;
    }
    return [
      { key: 'All', label: 'All Facilities', count: visibleScopedConversations.length },
      { key: 'Clinics', label: 'Clinics', count: clinics },
      { key: 'Pharmacies', label: 'Pharmacies', count: pharmacies },
      { key: 'Laboratories', label: 'Laboratories', count: labs },
    ];
  }, [visibleScopedConversations]);

  const totalUnreadCount = useMemo(
    () => visibleScopedConversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [visibleScopedConversations],
  );

  const uniqueActiveGrants = useMemo(
    () => deduplicateEligibilityGrants(grants),
    [grants],
  );

  // Filter conversations by facility + keyword search
  const filteredConversations = useMemo(() => {
    return visibleScopedConversations.filter((c) => {
      if (facilityFilter === 'Clinics' && c.homeFacilityType !== 'Clinic') return false;
      if (facilityFilter === 'Pharmacies' && c.homeFacilityType !== 'Pharmacy') return false;
      if (facilityFilter === 'Laboratories' && c.homeFacilityType !== 'Laboratory') return false;

      if (normalizedQuery) {
        const categoryLabel = formatMessageCategory(c.category, 'patient');
        const statusLabel = formatRequestStatus(c.status);
        const matches = [
          c.facilityName,
          c.homeFacilityType,
          categoryLabel,
          c.subject,
          c.lastMessagePreview,
          statusLabel,
        ].some((field) => Boolean(field && field.toLowerCase().includes(normalizedQuery)));
        if (!matches) return false;
      }

      return true;
    });
  }, [facilityFilter, normalizedQuery, visibleScopedConversations]);

  const handleHideCopy = useCallback(
    async (conversation: PatientConversationDto) => {
      const label = !isRedundantCategorySubject(conversation.subject, conversation.category)
        ? conversation.subject.trim()
        : formatMessageCategory(conversation.category, 'patient');
      const ok = await dialog.confirm({
        title: 'Hide My Copy',
        message: `Hide your copy of "${label}"? This removes the conversation from your device view without altering the official facility record.`,
        confirmLabel: 'Hide',
        destructive: true,
      });
      if (ok) {
        await hideConversation(conversation.id, getToken);
        dialog.alert('Copy Hidden', 'This conversation copy has been hidden from your active inbox.');
      }
    },
    [getToken, hideConversation],
  );

  const openConversation = useCallback(
    (item: PatientConversationDto) => {
      navigation.navigate('Main', {
        screen: 'ConversationThreadScreen',
        params: {
          conversationId: item.id,
          title: item.facilityName,
          scope: item.homeFacilityType,
        },
      });
    },
    [navigation],
  );

  const renderConversationItem = ({
    item,
    index,
  }: {
    item: PatientConversationDto;
    index: number;
  }) => {
    let formattedTime = '';
    try {
      formattedTime = format(parseISO(item.lastMessageAtUtc), 'MMM d, h:mm a');
    } catch {
      formattedTime = item.lastMessageAtUtc || '';
    }

    const statusTone = getPatientStatusBadgeTone(item.status);
    const isUnread = item.unreadCount > 0;
    const isHidden = item.isHiddenByPatient || hiddenConversationIds.has(item.id);
    const categoryLabel = formatMessageCategory(item.category, 'patient');
    const distinctSubject = !isRedundantCategorySubject(item.subject, item.category)
      ? item.subject.trim()
      : null;

    const tileBg =
      item.homeFacilityType === 'Pharmacy'
        ? colors.purpleBg
        : item.homeFacilityType === 'Laboratory'
          ? colors.infoBg
          : colors.primaryLight;
    const tileFg =
      item.homeFacilityType === 'Pharmacy'
        ? 'purpleText'
        : item.homeFacilityType === 'Laboratory'
          ? 'infoText'
          : 'primaryText';

    return (
      <MotionCardEnter index={index}>
        <SwipeableConversationRow
          rowId={item.id}
          enabled={useSwipeActions}
          onReply={() => openConversation(item)}
          onHide={() => void handleHideCopy(item)}
        >
            <View
              style={[
                styles.rowWrap,
                {
                  borderRadius: !useSwipeActions ? radii.md : 0,
                  backgroundColor: isUnread ? colors.surfaceSubtle : colors.background,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open conversation: ${distinctSubject || categoryLabel} with ${item.facilityName}`}
                onPress={() => openConversation(item)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  styles.pressableRow,
                  styles.flex,
                  {
                    paddingVertical: spacing.lg,
                    paddingLeft: useSwipeActions ? layout.horizontalPadding : spacing.md,
                    paddingRight: useSwipeActions ? layout.horizontalPadding : spacing.xs,
                    borderRadius: !useSwipeActions ? radii.md : 0,
                    gap: spacing.md,
                    backgroundColor: pressed
                      ? colors.surfaceSubtle
                      : hovered
                        ? colors.surfaceMuted
                        : 'transparent',
                  },
                  Platform.OS === 'web'
                    ? ({ cursor: 'pointer', transition: 'background-color 140ms ease' } as unknown as ViewStyle)
                    : null,
                ]}
              >
            {/* Leading Facility Monogram Avatar (borderless tonal wash) */}
            <View
              style={[
                styles.facilityTile,
                {
                  backgroundColor: tileBg,
                  borderRadius: radii.full,
                },
              ]}
            >
              <ThemedText variant="smallMedium" color={tileFg}>
                {facilityInitials(item.facilityName)}
              </ThemedText>
              {isUnread ? (
                <View
                  style={[
                    styles.avatarUnreadDot,
                    {
                      backgroundColor: colors.primary,
                      borderColor: colors.background,
                      borderRadius: radii.full,
                    },
                  ]}
                />
              ) : null}
            </View>

            <View style={styles.cardBody}>
              {/* Facility Name + Type + Timestamp */}
              <View style={styles.topRow}>
                <ThemedText
                  variant={isUnread ? 'bodyMedium' : 'body'}
                  numberOfLines={1}
                  style={[
                    styles.facilityName,
                    isUnread ? editorialType.rowTitle : editorialType.rowTitleRead,
                  ]}
                >
                  {item.facilityName}
                </ThemedText>
                <ThemedText
                  variant="caption"
                  color={isUnread ? 'primary' : 'textMuted'}
                  style={styles.timeText}
                >
                  {item.homeFacilityType} · {formattedTime}
                </ThemedText>
              </View>

              {/* Category & Status Badges (max 2 clean badges + optional hidden indicator) */}
              <View style={[styles.metaRow, { gap: spacing.xs }]}>
                <Badge label={categoryLabel} tone="neutral" size="sm" />
                <Badge label={formatRequestStatus(item.status)} tone={statusTone} size="sm" />
                {isHidden && <Badge label="Hidden Copy" tone="warning" size="sm" />}
              </View>

              {distinctSubject ? (
                <ThemedText variant="smallMedium" numberOfLines={1} style={styles.subjectText}>
                  {distinctSubject}
                </ThemedText>
              ) : null}

              {/* Message Preview + Unread Count */}
              <View style={styles.bottomRow}>
                <ThemedText
                  variant="small"
                  color={isUnread ? 'text' : 'textMuted'}
                  numberOfLines={2}
                  style={[
                    editorialType.subtitle,
                    styles.snippetText,
                    privacyBlurEnabled && styles.blurredText,
                  ]}
                >
                  {privacyBlurEnabled
                    ? '••••••••••••••••••••••••••••••••'
                    : (item.lastMessagePreview || '').replace(/\s+/g, ' ').trim()}
                </ThemedText>

                {isUnread && (
                  <View
                    style={[
                      styles.unreadBadge,
                      { backgroundColor: colors.primary, borderRadius: radii.full },
                    ]}
                  >
                    <ThemedText variant="captionMedium" color="onPrimary">
                      {item.unreadCount}
                    </ThemedText>
                  </View>
                )}
              </View>
            </View>
          </Pressable>

          {/* Desktop/tablet Web inline hide-copy button (native + mobile Web use swipe actions) */}
          {!useSwipeActions ? (
            <View style={[styles.rowHideSlot, { paddingRight: spacing.xs }]}>
              <IconButton
                icon="archive"
                accessibilityLabel="Hide My Copy"
                tone="plain"
                color="textMuted"
                size={17}
                hitSize={34}
                onPress={(e: any) => {
                  e?.stopPropagation?.();
                  void handleHideCopy(item);
                }}
              />
            </View>
          ) : null}
        </View>
          </SwipeableConversationRow>
      </MotionCardEnter>
    );
  };

  const isWeb = Platform.OS === 'web';
  const RootWrapper: any = isWeb || !SafeAreaView ? View : SafeAreaView;
  const rootProps = isWeb || !SafeAreaView ? {} : { edges: ['top'] as const };
  const ScrollContainer: any = Animated?.ScrollView ?? ScrollView;

  const fluidHeroStyle: TextStyle = isWeb
    ? ({
        fontSize: 'clamp(22px, 1.1rem + 1.5vw, 28px)',
        lineHeight: 'clamp(28px, 1.45rem + 1.8vw, 36px)',
      } as unknown as TextStyle)
    : (() => {
        const progress = Math.min(1, Math.max(0, (width - 320) / (768 - 320)));
        return {
          fontSize: Math.round(
            resolvedTypography.h2.fontSize +
              (resolvedTypography.h1.fontSize - resolvedTypography.h2.fontSize) * progress,
          ),
          lineHeight: Math.round(
            resolvedTypography.h2.lineHeight +
              (resolvedTypography.h1.lineHeight - resolvedTypography.h2.lineHeight) * progress,
          ),
        };
      })();

  const handleResetFilters = () => {
    setSearchQuery('');
    setFacilityFilter('All');
  };

  return (
    <RootWrapper {...rootProps} style={[styles.root, { backgroundColor: colors.background }]}>
      <TabHomeHeader
        scrollY={scrollY}
        title="Messages"
        subtitle="Care team inbox & inquiries"
      />

      <ScrollContainer
        style={[
          styles.flex,
          isWeb ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle) : null,
        ]}
        overScrollMode="never"
        bounces={false}
        showsVerticalScrollIndicator={false}
        onScroll={
          Animated?.event
            ? Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
                useNativeDriver: !isWeb,
              })
            : undefined
        }
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: isWorkstation && isWeb ? layout.pageTopPadding : layout.headerBelowTopPadding,
            paddingBottom: layout.getTabBottomPadding(tabBarBottom),
          },
        ]}
      >
        <View style={styles.maxContainer}>
          {/* Hero Header & Primary CTA Row (aligned with Health Records) */}
          <TourTarget id="patient.messages.inbox">
            <View style={[styles.compactTitleRow, { marginBottom: spacing.lg }]}>
              <View style={styles.titleCol}>
                <ThemedText variant="h1" numberOfLines={1} style={[fluidHeroStyle, editorialType.hero]}>
                  Messages
                </ThemedText>
                <ThemedText
                  variant="small"
                  color="textSecondary"
                  numberOfLines={2}
                  style={[editorialType.subtitle, { marginTop: spacing.xxs }]}
                >
                  Direct inquiries & care updates with connected facilities
                </ThemedText>
              </View>

              <Button
                label="New Message"
                variant="primary"
                size="md"
                shape="pill"
                accessibilityLabel="Start a new message inquiry"
                onPress={() =>
                  navigation.navigate('Main', {
                    screen: 'NewMessageInquiryScreen',
                  })
                }
              />
            </View>
          </TourTarget>

          {/* Search & Facility Filter Controls */}
          <View style={{ gap: spacing.md }}>
            <SearchBar
              variant="pill"
              size="lg"
              value={searchQuery}
              onChangeText={setSearchQuery}
              onClear={() => setSearchQuery('')}
              placeholder="Search facilities, topics, or messages..."
              accessibilityLabel="Search messages"
            />

            {dependentOptions.length > 2 && (
              <View style={{ gap: spacing.xs }}>
                <ThemedText variant="captionMedium" color="textMuted" style={editorialType.eyebrow}>
                  ACTING FOR
                </ThemedText>
                <FilterChipBar
                  items={dependentOptions.map((opt) => ({
                    key: opt.id ?? 'all',
                    label: opt.label,
                  }))}
                  selectedKey={selectedDependentId ?? 'all'}
                  onSelect={(id) => setSelectedDependentId(id === 'all' ? null : id)}
                />
              </View>
            )}

            <FilterChipBar<FacilityFilter>
              showZeroCount
              items={facilityFilterItems}
              selectedKey={facilityFilter}
              onSelect={(id) => setFacilityFilter(id)}
              style={isCompact ? { marginHorizontal: -layout.horizontalPadding } : undefined}
              contentContainerStyle={
                isCompact ? { gap: spacing.sm, paddingHorizontal: layout.horizontalPadding } : undefined
              }
            />
          </View>

          {hasActiveSearch ? (
            <View style={{ marginTop: spacing.sm }}>
              <ActiveSearchBanner
                query={searchQuery}
                onEdit={openSearchDialog}
                onClear={() => setSearchQuery('')}
              />
            </View>
          ) : null}

          <MotionTransitionStage
            stageKey={`${facilityFilter}:${selectedDependentId ?? 'all'}:${hasActiveSearch ? 'q' : 'all'}`}
            style={{ marginTop: spacing['2xl'] }}
          >
            {isLoading ? (
              <View style={{ gap: spacing.sm }}>
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </View>
            ) : (
              <View style={isDesktop ? [styles.desktopColumns, { gap: spacing['2xl'] }] : { gap: spacing.xl }}>
                <View style={isDesktop ? styles.desktopPrimaryCol : undefined}>
                  <View
                    style={[
                      styles.summaryStrip,
                      {
                        marginBottom: spacing.md,
                        paddingHorizontal: isCompact ? spacing.xxs : spacing.md,
                      },
                    ]}
                  >
                    <ThemedText variant="caption" color="textMuted">
                      {visibleScopedConversations.length}{' '}
                      {visibleScopedConversations.length === 1 ? 'conversation' : 'conversations'}
                      {' · '}
                      {totalUnreadCount} unread
                    </ThemedText>

                    <Pressable
                      onPress={togglePrivacyBlur}
                      accessibilityRole="button"
                      accessibilityLabel={
                        privacyBlurEnabled ? 'Disable Privacy Blur' : 'Enable Privacy Blur'
                      }
                      accessibilityState={{ selected: privacyBlurEnabled }}
                      hitSlop={8}
                      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                        styles.privacyTogglePill,
                        {
                          backgroundColor: privacyBlurEnabled
                            ? colors.primaryLight
                            : hovered
                              ? colors.surfaceSubtle
                              : colors.transparent,
                          borderRadius: radii.full,
                          paddingHorizontal: spacing.sm,
                          paddingVertical: spacing.xxs + 2,
                          opacity: pressed ? 0.78 : 1,
                        },
                        Platform.OS === 'web'
                          ? ({ cursor: 'pointer' } as unknown as ViewStyle)
                          : null,
                      ]}
                    >
                      <AppIcon
                        name={privacyBlurEnabled ? 'eyeOff' : 'eye'}
                        size={15}
                        color={privacyBlurEnabled ? 'primaryText' : 'textSecondary'}
                      />
                      <ThemedText
                        variant="captionMedium"
                        color={privacyBlurEnabled ? 'primaryText' : 'textSecondary'}
                      >
                        {privacyBlurEnabled ? 'Blur On' : 'Privacy Blur'}
                      </ThemedText>
                    </Pressable>
                  </View>

                  {filteredConversations.length === 0 ? (
                    <EmptyState
                      centered
                      icon={hasActiveSearch ? 'search' : 'chat'}
                      title={
                        hasActiveSearch
                          ? 'No matching messages'
                          : facilityFilter !== 'All'
                            ? `No ${facilityFilter.toLowerCase()} messages`
                            : 'No active conversations'
                      }
                      message={
                        hasActiveSearch
                          ? `No conversations matched "${searchQuery.trim()}". Try a different term or clear your filters.`
                          : facilityFilter !== 'All'
                            ? `You don't have any conversations with ${facilityFilter.toLowerCase()} yet.`
                            : 'You have no messages yet. Use New Message above to start a conversation with a connected facility.'
                      }
                      actionLabel={
                        hasActiveSearch || facilityFilter !== 'All' ? 'Show All Messages' : undefined
                      }
                      onActionPress={
                        hasActiveSearch || facilityFilter !== 'All'
                          ? handleResetFilters
                          : undefined
                      }
                    />
                  ) : (
                    <View style={useSwipeActions ? { marginHorizontal: -layout.horizontalPadding } : undefined}>
                      <FlatList
                        data={filteredConversations}
                        keyExtractor={(item) => item.id}
                        renderItem={renderConversationItem}
                        scrollEnabled={false}
                        ItemSeparatorComponent={() => (
                          <View
                            style={{
                              height: StyleSheet.hairlineWidth,
                              backgroundColor: colors.borderLight,
                              marginHorizontal: useSwipeActions ? layout.horizontalPadding : 0,
                            }}
                          />
                        )}
                      />
                    </View>
                  )}
                </View>

                {isDesktop ? (
                  <View style={[styles.desktopSideCol, { gap: spacing.lg }]}>
                    {uniqueActiveGrants.length > 0 ? (
                      <View
                        style={{
                          backgroundColor: colors.surfaceSubtle,
                          borderRadius: radii.xl,
                          padding: spacing.lg,
                          gap: spacing.xs,
                        }}
                      >
                        <ThemedText variant="caption" color="textMuted" style={[editorialType.eyebrow, { marginBottom: spacing.xs }]}>
                          CONNECTED FACILITIES
                        </ThemedText>
                        {uniqueActiveGrants.map((grant, idx) => (
                          <Pressable
                            key={grant.grantId}
                            accessibilityRole="button"
                            accessibilityLabel={`Message ${grant.facilityName}`}
                            onPress={() =>
                              navigation.navigate('Main', {
                                screen: 'NewMessageInquiryScreen',
                              })
                            }
                            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                              styles.facilityRailRow,
                              {
                                paddingVertical: spacing.sm + spacing.xxs,
                                paddingHorizontal: spacing.xs,
                                borderRadius: radii.md,
                                backgroundColor: hovered ? colors.card : colors.transparent,
                                borderBottomWidth: idx < uniqueActiveGrants.length - 1 ? StyleSheet.hairlineWidth : 0,
                                borderBottomColor: colors.borderLight,
                                opacity: pressed ? 0.78 : 1,
                              },
                              Platform.OS === 'web'
                                ? ({ cursor: 'pointer' } as unknown as ViewStyle)
                                : null,
                            ]}
                          >
                            <View style={styles.cardBody}>
                              <ThemedText variant="smallMedium" color="text" numberOfLines={1}>
                                {grant.facilityName}
                              </ThemedText>
                              <ThemedText variant="caption" color="textMuted">
                                {grant.facilityType}
                              </ThemedText>
                            </View>
                            <AppIcon name="forward" size={16} color="textMuted" />
                          </Pressable>
                        ))}
                      </View>
                    ) : null}

                    <View
                      style={{
                        backgroundColor: colors.surfaceSubtle,
                        borderRadius: radii.xl,
                        padding: spacing.lg,
                        gap: spacing.sm,
                      }}
                    >
                      <ThemedText variant="caption" color="textMuted" style={editorialType.eyebrow}>
                        DISPLAY PRIVACY
                      </ThemedText>
                      <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                        {privacyBlurEnabled
                          ? 'Message previews and attachments are obscured on this device for shoulder-surfing protection.'
                          : 'Turn on Privacy Blur to mask message previews and previews of medical attachments in public places.'}
                      </ThemedText>
                      <Button
                        label={privacyBlurEnabled ? 'Turn Off Blur' : 'Turn On Blur'}
                        variant={privacyBlurEnabled ? 'primary' : 'outline'}
                        size="sm"
                        shape="pill"
                        onPress={togglePrivacyBlur}
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            )}
          </MotionTransitionStage>
        </View>
      </ScrollContainer>

      <SearchModal
        visible={isSearchModalOpen}
        title="Search Messages"
        placeholder="Search facilities, topics, or messages..."
        value={searchQuery}
        onApply={setSearchQuery}
        onClose={() => setIsSearchModalOpen(false)}
      />

      <LiveHomeOfflinePillBanner
        bottomOffset={isWeb && !isWorkstation ? 86 : Math.max(tabBarBottom, 12)}
      />
    </RootWrapper>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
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
    maxWidth: SCREEN_MAX_WIDTH.content,
  },
  compactTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleCol: {
    flex: 1,
    minWidth: 0,
  },
  privacyTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowWrap: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  pressableRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  rowHideSlot: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  facilityTile: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    position: 'relative',
  },
  avatarUnreadDot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 10,
    height: 10,
    borderWidth: 2,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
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
    minWidth: 280,
  },
  facilityRailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  facilityName: {
    flex: 1,
    minWidth: 0,
  },
  timeText: {
    flexShrink: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  subjectText: {
    flexShrink: 1,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  snippetText: {
    flex: 1,
    minWidth: 0,
  },
  blurredText: {
    letterSpacing: 2,
    opacity: 0.6,
  },
  unreadBadge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
