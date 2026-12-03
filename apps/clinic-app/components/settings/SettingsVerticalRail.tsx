import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  View,
  StyleSheet,
  ScrollView,
  Pressable,
  Platform,
  type LayoutChangeEvent,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import SearchBar from '../ui/SearchBar';
import Icon, { resolveIconName, type IconName } from '../ui/Icon';
import { theme, subscribeActiveTheme } from '../../constants/theme';
import {
  motionDurations,
  motionEasings,
  prefersReducedMotion,
  webTransition,
} from '../../constants/motion';
import {
  SETTINGS_SECTION_CATALOG,
  SettingsNavMode,
  SettingsTabItem,
  SettingsTabKey,
  matchesSettingsFilter,
} from './types';
import { SettingsNavModeSwitcher } from './SettingsTabBar';
import {
  groupSearchMatchesByTab,
  type SettingSearchEntry,
} from './settingsSearchIndex';

export const SETTINGS_VERTICAL_RAIL_WIDTH = 256;

export interface SettingsVerticalRailProps {
  tabs: SettingsTabItem[];
  activeTab: SettingsTabKey;
  onSelectTab: (tab: SettingsTabKey) => void;
  onJumpToSetting?: (entry: SettingSearchEntry) => void;
  filterQuery: string;
  onChangeFilterQuery: (query: string) => void;
  navMode: SettingsNavMode;
  onChangeNavMode: (mode: SettingsNavMode) => void;
}

/**
 * Lightweight, modern vertical Settings strip aligned with canonical `@ui/Tabs` visual tokens:
 * - Subtle tonal canvas (`background`) separating cleanly from both main sidebar and white cards
 * - GPU-accelerated sliding white active pill with primary indicator
 * - Compact right-aligned layout switcher + full-width SearchBar
 * - Direct clickable setting-level search match links beneath matching sections
 */
export default function SettingsVerticalRail({
  tabs,
  activeTab,
  onSelectTab,
  onJumpToSetting,
  filterQuery,
  onChangeFilterQuery,
  navMode,
  onChangeNavMode,
}: SettingsVerticalRailProps) {
  const [, setThemeVersion] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeVersion((v) => v + 1)), []);

  const [itemLayouts, setItemLayouts] = useState<Record<string, { y: number; height: number }>>({});
  const activeLayout = itemLayouts[activeTab];
  const hasMeasuredIndicator = Boolean(activeLayout && activeLayout.height > 0);

  const pillY = useRef(new Animated.Value(0)).current;
  const pillHeight = useRef(new Animated.Value(36)).current;
  const hasAnimatedOnce = useRef(false);

  useEffect(() => {
    if (!activeLayout || activeLayout.height <= 0) return;
    if (Platform.OS === 'web') return;

    if (!hasAnimatedOnce.current || prefersReducedMotion() || typeof Animated.parallel !== 'function') {
      pillY.setValue(activeLayout.y);
      pillHeight.setValue(activeLayout.height);
      hasAnimatedOnce.current = true;
      return;
    }

    Animated.parallel([
      Animated.timing(pillY, {
        toValue: activeLayout.y,
        duration: motionDurations.drawer,
        useNativeDriver: false,
      }),
      Animated.timing(pillHeight, {
        toValue: activeLayout.height,
        duration: motionDurations.drawer,
        useNativeDriver: false,
      }),
    ]).start();
  }, [activeLayout, pillY, pillHeight]);

  const handleItemLayout = (tabKey: SettingsTabKey, event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    if (height <= 0) return;
    setItemLayouts((prev) => {
      const existing = prev[tabKey];
      if (
        existing &&
        Math.abs(existing.y - y) < 0.5 &&
        Math.abs(existing.height - height) < 0.5
      ) {
        return prev;
      }
      return { ...prev, [tabKey]: { y, height } };
    });
  };

  const tabMap = useMemo(() => {
    const map = new Map<SettingsTabKey, SettingsTabItem>();
    for (const tab of tabs) {
      map.set(tab.key, tab);
    }
    return map;
  }, [tabs]);

  const allowedTabSet = useMemo(() => new Set<SettingsTabKey>(tabs.map((t) => t.key)), [tabs]);
  const hasFilterText = Boolean(filterQuery.trim());

  const matchesByTab = useMemo(
    () => (hasFilterText ? groupSearchMatchesByTab(filterQuery, allowedTabSet) : new Map<SettingsTabKey, SettingSearchEntry[]>()),
    [hasFilterText, filterQuery, allowedTabSet]
  );

  const visibleGroups = useMemo(() => {
    return SETTINGS_SECTION_CATALOG.map((group) => {
      const items = group.sections
        .map((section) => tabMap.get(section.key))
        .filter((item): item is SettingsTabItem => Boolean(item))
        .filter((item) => matchesSettingsFilter(item, filterQuery));
      return {
        key: group.key,
        label: group.label,
        items,
      };
    }).filter((group) => group.items.length > 0);
  }, [tabMap, filterQuery]);

  const visibleCount = useMemo(
    () => visibleGroups.reduce((acc, g) => acc + g.items.length, 0),
    [visibleGroups]
  );

  return (
    <View style={styles.rail} testID="settings-vertical-rail">
      {/* Minimalist Top Utility Header: Subtle Counter Left + Canonical Layout Switcher Right + Full-Width Search */}
      <View style={styles.topBar}>
        <View style={styles.topHeaderRow}>
          <ThemedText variant="captionBold" color={theme.colors.textLight} style={styles.railTitle}>
            {hasFilterText ? `${visibleCount} MATCHING` : 'SECTIONS'}
          </ThemedText>
          <SettingsNavModeSwitcher navMode={navMode} onChangeNavMode={onChangeNavMode} />
        </View>

        <SearchBar
          value={filterQuery}
          onChangeText={onChangeFilterQuery}
          placeholder="Search settings..."
          accessibilityLabel="Search settings"
          size="sm"
          inputTestID="rail-filter-input"
          clearButtonTestID="rail-filter-clear"
          clearAccessibilityLabel="Clear settings filter"
          autoCorrect={false}
          autoCapitalize="none"
          containerStyle={styles.filterSearchBar}
        />
      </View>

      {/* Grouped Vertical Strip with Smooth Sliding Active Pill */}
      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {visibleGroups.length === 0 ? (
          <View style={styles.emptyBox} testID="rail-filter-empty">
            <Icon name="search" size={theme.sizes.iconMd} color={theme.colors.textLight} />
            <ThemedText
              variant="caption"
              color={theme.colors.textMuted}
              style={styles.emptyText}
            >
              No settings match &ldquo;{filterQuery.trim()}&rdquo;.
            </ThemedText>
            <Button
              title="Clear filter"
              variant="ghost"
              size="xs"
              accessibilityLabel="Clear settings filter"
              onPress={() => onChangeFilterQuery('')}
            />
          </View>
        ) : (
          <View
            style={styles.navListContainer}
            accessibilityRole="tablist"
            accessibilityLabel="Clinic settings sections"
          >
            {/* Smooth Sliding Active Pill aligned with canonical <Tabs /> motion */}
            {hasMeasuredIndicator && activeLayout ? (
              Platform.OS === 'web' ? (
                <View
                  pointerEvents="none"
                  testID="rail-sliding-active-pill"
                  style={[
                    styles.slidingActivePill,
                    {
                      height: activeLayout.height,
                      transform: [{ translateY: activeLayout.y }],
                    },
                  ]}
                >
                  <View style={styles.activeAccentBar} />
                </View>
              ) : (
                <Animated.View
                  pointerEvents="none"
                  testID="rail-sliding-active-pill"
                  style={[
                    styles.slidingActivePill,
                    {
                      height: pillHeight,
                      transform: [{ translateY: pillY }],
                    },
                  ]}
                >
                  <View style={styles.activeAccentBar} />
                </Animated.View>
              )
            ) : null}

            {visibleGroups.map((group, groupIndex) => (
              <React.Fragment key={group.key}>
                <View
                  style={[styles.groupHeaderWrap, groupIndex > 0 && styles.groupHeaderSpaced]}
                  testID={`rail-group-${group.key}`}
                >
                  <ThemedText
                    variant="captionBold"
                    color={theme.colors.textLight}
                    style={styles.groupHeader}
                    numberOfLines={1}
                  >
                    {group.label.toUpperCase()}
                  </ThemedText>
                </View>

                {group.items.map((tab) => {
                  const isActive = activeTab === tab.key;
                  const tabSettingMatches = hasFilterText
                    ? (matchesByTab.get(tab.key) ?? []).slice(0, 3)
                    : [];
                  const isWarningBadge = tab.badge === 'Setup Needed';

                  return (
                    <React.Fragment key={tab.key}>
                      <Pressable
                        onLayout={(e) => handleItemLayout(tab.key, e)}
                        onPress={() => onSelectTab(tab.key)}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: isActive }}
                        accessibilityLabel={tab.label}
                        testID={`rail-tab-${tab.key}`}
                        style={({ pressed, hovered }: any) => [
                          styles.railItem,
                          isActive && !hasMeasuredIndicator && styles.railItemActiveFallback,
                          hovered && !isActive && styles.railItemHover,
                          pressed && styles.pressed,
                        ]}
                      >
                        {isActive && !hasMeasuredIndicator ? (
                          <View style={styles.activeAccentBar} />
                        ) : null}
                        <Icon
                          name={(resolveIconName(tab.icon) ?? 'settings') as IconName}
                          size={theme.sizes.iconSm}
                          color={isActive ? theme.colors.primary : theme.colors.textMuted}
                        />
                        <ThemedText
                          variant="smallBold"
                          color={isActive ? theme.colors.primaryDark : theme.colors.textSecondary}
                          truncate
                          style={styles.railItemLabel}
                        >
                          {tab.label}
                        </ThemedText>
                        {tab.badge !== undefined && tab.badge !== null ? (
                          <View
                            style={[
                              styles.countPill,
                              isActive ? styles.countPillActive : styles.countPillInactive,
                              isWarningBadge && styles.countPillWarning,
                            ]}
                          >
                            <ThemedText
                              variant="badge"
                              numberOfLines={1}
                              tooltip={false}
                              style={[
                                styles.countText,
                                isActive ? styles.countTextActive : styles.countTextInactive,
                                isWarningBadge && styles.countTextWarning,
                              ]}
                            >
                              {tab.badge}
                            </ThemedText>
                          </View>
                        ) : null}
                      </Pressable>

                      {/* Inline Setting-Level Search Jump Results under Matching Section */}
                      {tabSettingMatches.length > 0 ? (
                        <View style={styles.subMatchList} testID={`rail-matches-${tab.key}`}>
                          {tabSettingMatches.map((entry) => (
                            <Pressable
                              key={entry.id}
                              onPress={() => {
                                if (onJumpToSetting) {
                                  onJumpToSetting(entry);
                                } else {
                                  onSelectTab(entry.tab);
                                }
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={`Jump to ${entry.title}`}
                              testID={`rail-jump-${entry.id}`}
                              style={({ hovered, pressed }: any) => [
                                styles.subMatchRow,
                                hovered && styles.subMatchRowHover,
                                pressed && styles.pressed,
                              ]}
                            >
                              <Icon
                                name="chevronRight"
                                size={12}
                                color={theme.colors.primary}
                              />
                              <ThemedText
                                variant="caption"
                                color={theme.colors.textSecondary}
                                truncate
                                style={styles.subMatchText}
                              >
                                {entry.title}
                              </ThemedText>
                            </Pressable>
                          ))}
                        </View>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </React.Fragment>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: {
    width: SETTINGS_VERTICAL_RAIL_WIDTH,
    flexShrink: 0,
    backgroundColor: theme.colors.background,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.borderLight,
    flexDirection: 'column',
    zIndex: 1,
  },
  topBar: {
    paddingHorizontal: theme.spacing.md,
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  topHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  railTitle: {
    letterSpacing: 0.7,
  },
  filterSearchBar: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderLight,
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: theme.spacing.xs,
    paddingBottom: theme.spacing.xl,
    paddingHorizontal: theme.spacing.sm + 2,
  },
  navListContainer: {
    position: 'relative',
    gap: 2,
  },
  slidingActivePill: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    zIndex: 0,
    ...theme.shadows.brandSubtle,
    ...(webTransition(['transform', 'height'], motionDurations.drawer, motionEasings.out) as any),
  },
  groupHeaderWrap: {
    paddingHorizontal: theme.spacing.sm + 2,
    paddingTop: theme.spacing.xs,
    paddingBottom: theme.spacing.xs,
  },
  groupHeaderSpaced: {
    marginTop: theme.spacing.md,
  },
  groupHeader: {
    letterSpacing: 0.65,
  },
  railItem: {
    position: 'relative',
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs + 3,
    paddingHorizontal: theme.spacing.sm + 2,
    borderRadius: theme.radii.md,
    minHeight: 36,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 140ms cubic-bezier(0.2, 0, 0, 1), color 140ms ease',
        } as any)
      : {}),
  },
  railItemHover: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  railItemActiveFallback: {
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    ...theme.shadows.brandSubtle,
  },
  activeAccentBar: {
    position: 'absolute',
    left: 0,
    top: theme.spacing.xs + 2,
    bottom: theme.spacing.xs + 2,
    width: 3,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
  },
  railItemLabel: {
    flex: 1,
    minWidth: 0,
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 20,
    flexShrink: 0,
  },
  countPillActive: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primaryBorder,
  },
  countPillInactive: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderLight,
  },
  countPillWarning: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  countText: {
    fontVariant: ['tabular-nums'],
  },
  countTextActive: {
    color: theme.colors.primaryDark,
  },
  countTextInactive: {
    color: theme.colors.textSecondary,
  },
  countTextWarning: {
    color: theme.colors.warningText,
  },
  subMatchList: {
    zIndex: 1,
    marginLeft: theme.spacing.lg,
    paddingLeft: theme.spacing.sm,
    borderLeftWidth: theme.sizes.borderWidth,
    borderLeftColor: theme.colors.primaryBorder,
    marginTop: 2,
    marginBottom: theme.spacing.xs,
    gap: 2,
  },
  subMatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.xs + 2,
    borderRadius: theme.radii.sm,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 120ms ease',
        } as any)
      : {}),
  },
  subMatchRowHover: {
    backgroundColor: theme.colors.primarySubtle,
  },
  subMatchText: {
    flex: 1,
    minWidth: 0,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: theme.spacing.xl,
    paddingHorizontal: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  emptyText: {
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.82,
  },
});
