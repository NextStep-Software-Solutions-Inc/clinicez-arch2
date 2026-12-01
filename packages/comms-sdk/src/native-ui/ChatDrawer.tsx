import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import {
  createShadows,
  fontSizeScale,
  isLiveWebDom,
  lightColors,
  radiusScale,
  sizes,
  spaceScale
} from '@clinicez/design-tokens';
import {
  ChatDrawerItem,
  ChatDrawerProps,
  ConversationScopeFilter
} from './types';

export type ChatDrawerComponentProps = ChatDrawerProps & {
  renderAvatar?: (item: ChatDrawerItem) => React.ReactNode;
};

const SCOPES: ConversationScopeFilter[] = [
  'All',
  'Unread',
  'PatientFacility',
  'StaffContext',
  'Facility',
  'Direct',
  'Archived'
];

const HONORIFIC_TOKENS = new Set([
  'dr',
  'dra',
  'doc',
  'prof',
  'nurse',
  'atty',
  'mr',
  'ms',
  'mrs',
  'md',
  'rn'
]);

export function getInitials(name: string): string {
  if (!name) return '??';
  const rawParts = name
    .replace(/,/g, ' ')
    .split(/\s+/)
    .map((part) => part.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  if (rawParts.length === 0) return '??';
  const stripped = rawParts.filter((part) => !HONORIFIC_TOKENS.has(part.toLowerCase()));
  const parts = stripped.length > 0 ? stripped : rawParts;
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatConversationTimestamp(
  isoUtc?: string | null,
  now: Date = new Date()
): string {
  if (!isoUtc) return '';
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return '';

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round(
    (startOfToday.getTime() - startOfDate.getTime()) / (24 * 60 * 60 * 1000)
  );

  if (diffDays === 0 || (diffDays === -1 && date.getTime() - now.getTime() <= 5 * 60 * 1000)) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays > 1 && diffDays < 7) {
    return date.toLocaleDateString([], { weekday: 'short' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const ChatDrawer: React.FC<ChatDrawerComponentProps> = ({
  items,
  activeConversationId,
  onSelectConversation,
  selectedScope,
  onSelectScope,
  unreadFilterCount,
  searchQuery,
  onSearchChange,
  isCollapsed = false,
  onToggleCollapse,
  connectionState = 'Connected',
  loading = false,
  error = null,
  onNewConversation,
  renderAvatar,
  renderScopeIcon,
  renderEmptyState,
  renderErrorState,
  renderSearchIcon,
  renderSearchBar,
  renderNewButton,
  renderScopeFilters,
  colors,
  shadows: shadowsProp,
  style
}) => {
  const colorsKey = colors
    ? `${colors.primary ?? ''}|${colors.primaryLight ?? ''}|${colors.primarySubtle ?? ''}|${colors.primaryBorder ?? ''}|${colors.primaryDark ?? ''}|${colors.background ?? ''}|${colors.surface ?? ''}|${colors.text ?? ''}`
    : '';
  const c = useMemo<ResolvedCommsColors>(() => ({ ...lightColors, ...colors }), [colors, colorsKey]);
  const s = useMemo(
    () => ({ ...createShadows(c, isLiveWebDom), ...(shadowsProp ?? {}) }),
    [c, shadowsProp]
  );
  const styles = useMemo(() => createStyles(c, s), [c, s]);

  const [scopeScrollMetrics, setScopeScrollMetrics] = useState({
    scrollX: 0,
    viewportWidth: 0,
    contentWidth: 0
  });
  const scopeChipRefs = useRef<Record<string, any>>({});

  useEffect(() => {
    if (!isLiveWebDom) return;
    const node = scopeChipRefs.current[selectedScope];
    if (!node || typeof node.scrollIntoView !== 'function') return;

    const reveal = () => {
      try {
        node.scrollIntoView({
          behavior: 'smooth',
          inline: 'nearest',
          block: 'nearest'
        });
      } catch {
        // Ignore in environments where scrollIntoView options are unsupported
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      const rafId = requestAnimationFrame(reveal);
      return () => cancelAnimationFrame(rafId);
    }
    reveal();
    return undefined;
  }, [selectedScope]);

  const canScrollScopesLeft = scopeScrollMetrics.scrollX > 4;
  const canScrollScopesRight =
    scopeScrollMetrics.contentWidth > scopeScrollMetrics.viewportWidth + 4
      ? scopeScrollMetrics.contentWidth -
          scopeScrollMetrics.viewportWidth -
          scopeScrollMetrics.scrollX >
        4
      : scopeScrollMetrics.viewportWidth === 0;
  const scopesFadeMask = isLiveWebDom
    ? canScrollScopesLeft && canScrollScopesRight
      ? 'linear-gradient(to right, transparent 0, black 20px, black calc(100% - 28px), transparent 100%)'
      : canScrollScopesRight
        ? 'linear-gradient(to right, black 0, black calc(100% - 28px), transparent 100%)'
        : canScrollScopesLeft
          ? 'linear-gradient(to right, transparent 0, black 20px, black 100%)'
          : undefined
    : undefined;
  const scopesFadeStyle = scopesFadeMask
    ? ({ maskImage: scopesFadeMask, WebkitMaskImage: scopesFadeMask } as any)
    : null;

  const resolvedUnreadFilterCount = useMemo(() => {
    if (typeof unreadFilterCount === 'number') {
      return Math.max(0, unreadFilterCount);
    }
    if (selectedScope === 'All' || selectedScope === 'Unread') {
      return items.reduce(
        (count, item) => (!item.isArchived && item.unreadCount > 0 ? count + 1 : count),
        0
      );
    }
    return 0;
  }, [items, selectedScope, unreadFilterCount]);

  if (isCollapsed) {
    return (
      <View style={[styles.collapsedContainer, style]}>
        <TouchableOpacity
          style={styles.touchTarget}
          onPress={onToggleCollapse}
          accessibilityRole="button"
          accessibilityLabel="Expand communication drawer"
        >
          {renderSearchIcon ? renderSearchIcon() : <Text style={styles.iconText}>•</Text>}
        </TouchableOpacity>
        {items.some((i) => !i.isArchived && i.unreadCount > 0) && (
          <View style={styles.collapsedBadge}>
            <Text style={styles.collapsedBadgeText}>•</Text>
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.container, style]}>
      {/* Header */}
      <View style={styles.header}>
        {/* Search & New Button Inline Row */}
        <View style={styles.searchRow}>
          {renderSearchBar ? (
            renderSearchBar({
              value: searchQuery,
              onChangeText: onSearchChange,
              placeholder: 'Search conversations...'
            })
          ) : (
            <View style={styles.searchContainer}>
              {renderSearchIcon ? (
                renderSearchIcon()
              ) : (
                <View style={styles.searchIconWrap}>
                  <View style={styles.searchIconLens} />
                  <View style={styles.searchIconStem} />
                </View>
              )}
              <TextInput
                style={styles.searchInput}
                value={searchQuery}
                onChangeText={onSearchChange}
                placeholder="Search conversations..."
                placeholderTextColor={c.textMuted}
                accessibilityLabel="Search conversations"
              />
            </View>
          )}

          {onNewConversation &&
            (renderNewButton ? (
              renderNewButton({ onPress: onNewConversation })
            ) : (
              <TouchableOpacity
                style={styles.primaryIconButton}
                onPress={onNewConversation}
                accessibilityRole="button"
                accessibilityLabel="New conversation"
              >
                <Text style={styles.primaryIconButtonText}>+ New</Text>
              </TouchableOpacity>
            ))}

          {onToggleCollapse && (
            <TouchableOpacity
              style={styles.headerButton}
              onPress={onToggleCollapse}
              accessibilityRole="button"
              accessibilityLabel="Collapse drawer"
            >
              <Text style={styles.headerButtonText}>&lt;</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Scopes Filter */}
        {renderScopeFilters ? (
          renderScopeFilters({
            scopes: SCOPES,
            selectedScope,
            onSelectScope,
            unreadCount: resolvedUnreadFilterCount
          })
        ) : (
          <View
            style={[styles.scopesFadeWrap, scopesFadeStyle]}
            onLayout={(event) => {
              const width = event?.nativeEvent?.layout?.width ?? 0;
              if (width > 0) {
                setScopeScrollMetrics((prev) =>
                  Math.abs(prev.viewportWidth - width) < 1 ? prev : { ...prev, viewportWidth: width }
                );
              }
            }}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.scopesScroll}
              contentContainerStyle={styles.scopesScrollContent}
              scrollEventThrottle={16}
              onScroll={(event) => {
                const nextX = Math.max(0, event?.nativeEvent?.contentOffset?.x ?? 0);
                setScopeScrollMetrics((prev) =>
                  Math.abs(prev.scrollX - nextX) < 1 ? prev : { ...prev, scrollX: nextX }
                );
              }}
              onContentSizeChange={(width) => {
                if (width > 0) {
                  setScopeScrollMetrics((prev) =>
                    Math.abs(prev.contentWidth - width) < 1 ? prev : { ...prev, contentWidth: width }
                  );
                }
              }}
            >
              {SCOPES.map((scope, idx) => {
                const isSelected = selectedScope === scope;
                const isLast = idx === SCOPES.length - 1;
                const scopeLabel =
                  scope === 'Unread'
                    ? resolvedUnreadFilterCount > 0
                      ? `Unread (${resolvedUnreadFilterCount > 99 ? '99+' : resolvedUnreadFilterCount})`
                      : 'Unread'
                    : scope === 'PatientFacility'
                      ? 'Triage'
                      : scope === 'StaffContext'
                        ? 'Care Team'
                        : scope;
                return (
                  <TouchableOpacity
                    key={scope}
                    ref={(node) => {
                      if (node) {
                        scopeChipRefs.current[scope] = node;
                      } else {
                        delete scopeChipRefs.current[scope];
                      }
                    }}
                    testID={`scope-chip-${scope}`}
                    style={[
                      styles.scopePill,
                      isLast && styles.scopePillLast,
                      isSelected && styles.scopePillActive
                    ]}
                    onPress={() => onSelectScope(scope)}
                    accessibilityRole="button"
                    accessibilityLabel={scopeLabel}
                    accessibilityState={{ selected: isSelected }}
                    hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
                  >
                    <Text
                      style={[styles.scopePillText, isSelected && styles.scopePillTextActive]}
                      numberOfLines={1}
                    >
                      {scopeLabel}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}
      </View>

      {/* Content States */}
      {loading ? (
        <View style={styles.stateContainer}>
          <ActivityIndicator size="small" color={c.primary} />
          <Text style={styles.stateText}>Loading conversations...</Text>
        </View>
      ) : error ? (
        renderErrorState ? (
          renderErrorState({ error })
        ) : (
          <View style={styles.stateContainer}>
            <Text style={styles.errorIcon}>!</Text>
            <Text style={styles.errorTitle}>Error Loading Conversations</Text>
            <Text style={styles.errorSubtitle}>{error}</Text>
          </View>
        )
      ) : items.length === 0 ? (
        renderEmptyState ? (
          renderEmptyState()
        ) : selectedScope === 'Archived' ? (
          <View style={styles.stateContainer}>
            <Text style={styles.emptyTitle}>No Archived Conversations</Text>
            <Text style={styles.emptySubtitle}>No closed or archived conversations found.</Text>
          </View>
        ) : selectedScope === 'Unread' ? (
          <View style={styles.stateContainer}>
            <Text style={styles.emptyTitle}>No Unread Conversations</Text>
            <Text style={styles.emptySubtitle}>
              {searchQuery.trim()
                ? 'No unread conversations match your search.'
                : 'You are all caught up. No unread conversations.'}
            </Text>
          </View>
        ) : (
          <View style={styles.stateContainer}>
            <Text style={styles.emptyTitle}>No Conversations</Text>
            <Text style={styles.emptySubtitle}>No messages match your selected filter.</Text>
            {onNewConversation && (
              <TouchableOpacity
                style={styles.emptyCta}
                onPress={onNewConversation}
                accessibilityRole="button"
              >
                <Text style={styles.emptyCtaText}>Start Conversation</Text>
              </TouchableOpacity>
            )}
          </View>
        )
      ) : (
        <ScrollView style={styles.listContainer}>
          {items.map((item) => {
            const isActive = item.id === activeConversationId;
            const isUnread = !item.isArchived && item.unreadCount > 0;
            const hasRecentMessage = Boolean(item.lastMessageSnippet);
            const customAvatar = renderAvatar ? renderAvatar(item) : null;
            const formattedTimestamp = formatConversationTimestamp(item.lastMessageAtUtc);
            return (
              <TouchableOpacity
                key={item.id}
                testID={`conversation-row-${item.id}`}
                style={[
                  styles.card,
                  isUnread && !isActive && styles.cardUnread,
                  isActive && styles.cardActive,
                ]}
                onPress={() => onSelectConversation(item.id)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
              >
                <View style={[styles.cardContentRow, !hasRecentMessage && styles.cardContentRowCentered]}>
                  {customAvatar !== null && customAvatar !== undefined ? (
                    <View style={[styles.cardAvatarSlot, !hasRecentMessage && styles.cardAvatarCentered]}>
                      {customAvatar}
                    </View>
                  ) : (
                    <View
                      style={[
                        styles.cardAvatar,
                        !hasRecentMessage && styles.cardAvatarCentered,
                        item.scope === 'Direct' && styles.cardAvatarDirect,
                        item.scope === 'StaffContext' && styles.cardAvatarCareTeam,
                        item.scope === 'Facility' && styles.cardAvatarFacility,
                        item.scope === 'PatientFacility' && styles.cardAvatarTriage,
                      ]}
                    >
                      {item.scope === 'Direct' ? (
                        <Text style={[styles.cardAvatarText, styles.cardAvatarMonogramText]}>
                          {getInitials(item.title)}
                        </Text>
                      ) : renderScopeIcon ? (
                        renderScopeIcon(item.scope)
                      ) : (
                        <Text style={styles.cardAvatarText}>
                          {item.scope === 'StaffContext'
                            ? 'C'
                            : item.scope === 'Facility'
                              ? '#'
                              : 'T'}
                        </Text>
                      )}
                    </View>
                  )}

                  <View style={[styles.cardMain, !hasRecentMessage && styles.cardMainCentered]}>
                    <View style={[styles.cardHeader, !hasRecentMessage && styles.cardHeaderCentered]}>
                      <View style={styles.cardTitleRow}>
                        {isUnread && (
                          <View
                            style={styles.unreadDot}
                            testID={`unread-dot-${item.id}`}
                            accessible={false}
                          />
                        )}
                        <Text
                          style={[
                            styles.cardTitle,
                            isUnread && styles.cardTitleUnread,
                            isActive && styles.cardTitleActive,
                          ]}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                      </View>
                      <View style={styles.cardHeaderRight}>
                        <View style={styles.scopeTag}>
                          <Text style={styles.scopeTagText}>
                            {item.scope === 'PatientFacility'
                              ? 'Triage'
                              : item.scope === 'StaffContext'
                                ? 'Care Team'
                                : item.scope === 'Facility'
                                  ? 'Facility'
                                  : 'Direct'}
                          </Text>
                        </View>
                        {Boolean(formattedTimestamp) && (
                          <Text style={[styles.cardTime, isUnread && styles.cardTimeUnread]}>
                            {formattedTimestamp}
                          </Text>
                        )}
                      </View>
                    </View>

                    {item.subtitle && (
                      <Text style={styles.cardSubtitle} numberOfLines={1}>
                        {item.subtitle}
                      </Text>
                    )}

                    {item.lastMessageSnippet && (
                      <Text
                        style={[
                          styles.cardSnippet,
                          isUnread && styles.cardSnippetUnread,
                        ]}
                        numberOfLines={2}
                      >
                        {item.lastMessageSnippet}
                      </Text>
                    )}

                    {(item.isArchived || item.isMuted || item.isEmergency || (item.urgentCount !== undefined && item.urgentCount > 0) || isUnread) && (
                      <View style={styles.cardMeta}>
                        {item.isArchived && (
                          <View style={styles.archivedBadge} testID={`badge-archived-${item.id}`}>
                            <Text style={styles.archivedBadgeText}>Closed / Archived</Text>
                          </View>
                        )}
                        {item.isMuted && (
                          <View style={styles.archivedBadge} testID={`badge-muted-${item.id}`}>
                            <Text style={styles.archivedBadgeText}>Muted</Text>
                          </View>
                        )}
                        {item.isEmergency && (
                          <View style={styles.statBadge}>
                            <Text style={styles.statBadgeText}>Emergency</Text>
                          </View>
                        )}
                        {item.urgentCount !== undefined && item.urgentCount > 0 && !item.isEmergency && (
                          <View style={styles.urgentBadge}>
                            <Text style={styles.urgentBadgeText}>Urgent</Text>
                          </View>
                        )}
                        {isUnread && (
                          <View style={styles.unreadBadge} testID={`unread-badge-${item.id}`}>
                            <Text style={styles.unreadBadgeText}>
                              {item.unreadCount > 99 ? '99+' : item.unreadCount}
                            </Text>
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
};

type ResolvedCommsColors = Record<keyof typeof lightColors, string>;

function createStyles(
  c: ResolvedCommsColors,
  s: ReturnType<typeof createShadows>
) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.surface,
      borderRightWidth: 1,
      borderRightColor: c.border
    },
    collapsedContainer: {
      width: 64,
      backgroundColor: c.surface,
      alignItems: 'center',
      paddingTop: spaceScale.md,
      borderRightWidth: 1,
      borderRightColor: c.border
    },
    touchTarget: {
      minWidth: sizes.touchTarget,
      minHeight: sizes.touchTarget,
      alignItems: 'center',
      justifyContent: 'center'
    },
    collapsedBadge: {
      marginTop: spaceScale.xs,
      backgroundColor: c.emergency,
      borderRadius: radiusScale.full,
      paddingHorizontal: spaceScale.xs
    },
    collapsedBadgeText: {
      color: c.onPrimary,
      fontWeight: '700'
    },
    header: {
      paddingHorizontal: spaceScale.md,
      paddingTop: spaceScale.sm,
      paddingBottom: spaceScale.sm,
      borderBottomWidth: 1,
      borderBottomColor: c.border
    },
    headerTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spaceScale.sm
    },
    headerTitle: {
      fontSize: fontSizeScale.xl,
      fontWeight: '700',
      color: c.text
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.xs
    },
    headerButton: {
      minWidth: sizes.touchTarget,
      minHeight: sizes.touchTarget,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radiusScale.sm,
      backgroundColor: c.surfaceSubtle,
      ...s.brandSubtle
    },
    headerButtonText: {
      color: c.textSecondary,
      fontSize: fontSizeScale.md
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.sm,
      marginBottom: spaceScale.sm,
    },
    primaryIconButton: {
      minHeight: 38,
      paddingHorizontal: spaceScale.md,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radiusScale.full,
      backgroundColor: c.primary,
      ...s.brandSm
    },
    primaryIconButtonText: {
      color: c.onPrimary,
      fontSize: fontSizeScale.sm,
      fontWeight: '600'
    },
    connectionBanner: {
      paddingVertical: spaceScale.xs,
      paddingHorizontal: spaceScale.sm,
      borderRadius: radiusScale.xs,
      marginBottom: spaceScale.xs
    },
    reconnectingBanner: {
      backgroundColor: c.warningBg,
      borderColor: c.warningBorder,
      borderWidth: 1
    },
    disconnectedBanner: {
      backgroundColor: c.emergencyBg,
      borderColor: c.emergencyBorder,
      borderWidth: 1
    },
    connectionText: {
      fontSize: fontSizeScale.xs,
      color: c.text
    },
    searchContainer: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.sm,
      backgroundColor: c.surfaceSubtle,
      borderRadius: radiusScale.full,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: spaceScale.md,
      minHeight: 38,
    },
    searchIconWrap: {
      width: 14,
      height: 14,
      position: 'relative',
      opacity: 0.7,
      flexShrink: 0,
    },
    searchIconLens: {
      width: 10,
      height: 10,
      borderRadius: radiusScale.full,
      borderWidth: 1.5,
      borderColor: c.textMuted,
    },
    searchIconStem: {
      position: 'absolute',
      right: 1,
      bottom: 1,
      width: 5,
      height: 1.5,
      backgroundColor: c.textMuted,
      transform: [{ rotate: '45deg' }],
    },
    searchInput: {
      flex: 1,
      minWidth: 0,
      fontSize: fontSizeScale.sm,
      color: c.text
    },
    scopesFadeWrap: {
      minWidth: 0,
      maxWidth: '100%',
      overflow: 'hidden'
    },
    scopesScroll: {
      flexDirection: 'row'
    },
    scopesScrollContent: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingRight: spaceScale.xl
    },
    scopePill: {
      minHeight: 30,
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.xs,
      borderRadius: radiusScale.full,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      marginRight: spaceScale.xs,
      flexShrink: 0,
      justifyContent: 'center',
      alignItems: 'center'
    },
    scopePillLast: {
      marginRight: 0
    },
    scopePillActive: {
      backgroundColor: c.primaryLight,
      borderColor: c.primaryBorder,
      ...s.brandSubtle
    },
    scopePillText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '500',
      color: c.textSecondary
    },
    scopePillTextActive: {
      color: c.primaryDark,
      fontWeight: '700'
    },
    listContainer: {
      flex: 1
    },
    card: {
      padding: spaceScale.md,
      backgroundColor: c.surface,
      borderBottomWidth: 1,
      borderBottomColor: c.borderLight,
      minHeight: sizes.touchTarget
    },
    cardUnread: {
      backgroundColor: c.surfaceMuted
    },
    cardActive: {
      backgroundColor: c.primarySubtle,
      borderLeftWidth: 4,
      borderLeftColor: c.primary
    },
    cardContentRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spaceScale.sm,
    },
    cardContentRowCentered: {
      alignItems: 'center',
    },
    cardAvatarSlot: {
      marginTop: 2,
      flexShrink: 0,
    },
    cardAvatar: {
      width: 36,
      height: 36,
      borderRadius: radiusScale.full,
      backgroundColor: c.surfaceSubtle,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
      flexShrink: 0,
    },
    cardAvatarCentered: {
      marginTop: 0,
    },
    cardAvatarDirect: {
      backgroundColor: c.primarySubtle,
      borderColor: c.primaryBorder,
    },
    cardAvatarCareTeam: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
    },
    cardAvatarFacility: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
    },
    cardAvatarTriage: {
      backgroundColor: c.warningBg,
      borderColor: c.warningBorder,
    },
    cardAvatarText: {
      fontSize: fontSizeScale.sm,
      fontWeight: '600',
      color: c.primary,
    },
    cardAvatarMonogramText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.primary,
    },
    cardMain: {
      flex: 1,
    },
    cardMainCentered: {
      justifyContent: 'center',
    },
    scopeTag: {
      backgroundColor: c.surfaceSubtle,
      borderWidth: 1,
      borderColor: c.borderLight,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: radiusScale.xs,
    },
    scopeTagText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textSecondary,
    },
    cardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spaceScale.xs,
      gap: spaceScale.xs,
    },
    cardHeaderCentered: {
      marginBottom: 0,
    },
    cardTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.xs,
      flex: 1,
      minWidth: 0
    },
    unreadDot: {
      width: 8,
      height: 8,
      borderRadius: radiusScale.full,
      backgroundColor: c.primary,
      flexShrink: 0
    },
    cardTitle: {
      fontSize: fontSizeScale.md,
      fontWeight: '400',
      color: c.text,
      flex: 1
    },
    cardTitleActive: {
      color: c.primary
    },
    cardTitleUnread: {
      fontWeight: '700',
      color: c.text
    },
    cardHeaderRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.xs,
      flexShrink: 0,
    },
    cardTime: {
      fontSize: fontSizeScale.xs,
      fontWeight: '400',
      color: c.textMuted,
    },
    cardTimeUnread: {
      fontWeight: '700',
      color: c.primary,
    },
    cardSubtitle: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.primary,
      marginBottom: 2,
    },
    cardSnippet: {
      fontSize: fontSizeScale.sm,
      fontWeight: '400',
      color: c.textSecondary,
      marginBottom: spaceScale.xs
    },
    cardSnippetUnread: {
      fontWeight: '600',
      color: c.text
    },
    cardMeta: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.xs
    },
    statBadge: {
      backgroundColor: c.emergencyBg,
      borderColor: c.emergencyBorder,
      borderWidth: 1,
      paddingHorizontal: spaceScale.xs,
      paddingVertical: 2,
      borderRadius: radiusScale.xs
    },
    archivedBadge: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
      borderWidth: 1,
      paddingHorizontal: spaceScale.xs,
      paddingVertical: 2,
      borderRadius: radiusScale.xs
    },
    archivedBadgeText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textMuted
    },
    statBadgeText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.emergencyText
    },
    urgentBadge: {
      backgroundColor: c.urgentBg,
      borderColor: c.urgentBorder,
      borderWidth: 1,
      paddingHorizontal: spaceScale.xs,
      paddingVertical: 2,
      borderRadius: radiusScale.xs
    },
    urgentBadgeText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.urgentText
    },
    unreadBadge: {
      backgroundColor: c.primary,
      paddingHorizontal: spaceScale.sm,
      paddingVertical: 2,
      borderRadius: radiusScale.full,
      marginLeft: 'auto'
    },
    unreadBadgeText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.onPrimary
    },
    stateContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spaceScale.xl
    },
    stateText: {
      marginTop: spaceScale.sm,
      fontSize: fontSizeScale.sm,
      color: c.textMuted
    },
    emptyIcon: {
      fontSize: fontSizeScale['3xl'],
      marginBottom: spaceScale.sm
    },
    emptyTitle: {
      fontSize: fontSizeScale.lg,
      fontWeight: '600',
      color: c.text,
      marginBottom: spaceScale.xs
    },
    emptySubtitle: {
      fontSize: fontSizeScale.sm,
      color: c.textMuted,
      textAlign: 'center',
      marginBottom: spaceScale.md
    },
    emptyCta: {
      minHeight: sizes.touchTarget,
      paddingHorizontal: spaceScale.lg,
      borderRadius: radiusScale.sm,
      backgroundColor: c.primary,
      justifyContent: 'center',
      alignItems: 'center',
      ...s.brandSm
    },
    emptyCtaText: {
      color: c.onPrimary,
      fontWeight: '600',
      fontSize: fontSizeScale.sm
    },
    errorIcon: {
      fontSize: fontSizeScale['3xl'],
      marginBottom: spaceScale.sm,
      color: c.emergencyText
    },
    errorTitle: {
      fontSize: fontSizeScale.lg,
      fontWeight: '600',
      color: c.emergencyText,
      marginBottom: spaceScale.xs
    },
    errorSubtitle: {
      fontSize: fontSizeScale.sm,
      color: c.textMuted,
      textAlign: 'center'
    },
    iconText: {
      fontSize: fontSizeScale['2xl'],
      color: c.primary
    }
  });
}
