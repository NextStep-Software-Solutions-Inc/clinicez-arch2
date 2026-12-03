import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Animated,
  Platform,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import SearchBar from '../ui/SearchBar';
import Tabs, { type TabOption } from '../ui/Tabs';
import { resolveIconName, type IconName } from '../ui/Icon';
import { theme, subscribeActiveTheme } from '../../constants/theme';
import {
  SettingsTabItem,
  SettingsTabKey,
  SettingsNavMode,
  filterSettingsTabs,
} from './types';
import {
  searchSettingsEntries,
  type SettingSearchEntry,
} from './settingsSearchIndex';

export const COLLAPSED_FILTER_WIDTH = 36;
export const EXPANDED_FILTER_WIDTH = 240;
export const FILTER_ANIMATION_DURATION_MS = 220;

export function resolveTabStripEdgeFadeMask(
  canScrollLeft: boolean,
  canScrollRight: boolean
): string | undefined {
  if (canScrollLeft && canScrollRight) {
    return 'linear-gradient(to right, transparent 0, black 32px, black calc(100% - 32px), transparent 100%)';
  }
  if (canScrollRight) {
    return 'linear-gradient(to right, black 0, black calc(100% - 32px), transparent 100%)';
  }
  if (canScrollLeft) {
    return 'linear-gradient(to right, transparent 0, black 32px, black 100%)';
  }
  return undefined;
}

export interface SettingsNavModeSwitcherProps {
  navMode: SettingsNavMode;
  onChangeNavMode: (mode: SettingsNavMode) => void;
}

const NAV_MODE_OPTIONS: ReadonlyArray<TabOption<SettingsNavMode>> = [
  {
    value: 'horizontal',
    label: 'Top tab bar',
    icon: 'panelTop',
    iconOnly: true,
    tooltip: 'Top tab bar',
    testID: 'nav-mode-horizontal',
  },
  {
    value: 'vertical',
    label: 'Left sidebar menu',
    icon: 'layoutSplit',
    iconOnly: true,
    tooltip: 'Left sidebar menu',
    testID: 'nav-mode-vertical',
  },
];

/**
 * Minimalist icon-only layout mode toggle powered directly by canonical `<Tabs variant="segmented" size="sm" />`.
 * Features the smooth sliding active pill, accessible labels, and Web tooltips.
 */
export function SettingsNavModeSwitcher({
  navMode,
  onChangeNavMode,
}: SettingsNavModeSwitcherProps) {
  const [, setThemeVersion] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeVersion((v) => v + 1)), []);

  return (
    <Tabs<SettingsNavMode>
      variant="segmented"
      size="sm"
      value={navMode}
      onChange={onChangeNavMode}
      options={NAV_MODE_OPTIONS}
      accessibilityLabel="Settings navigation layout mode"
      testID="settings-nav-mode-switcher"
      style={styles.modeSwitcherScroll}
    />
  );
}

export interface SettingsTabBarProps {
  tabs: SettingsTabItem[];
  activeTab: SettingsTabKey;
  onSelectTab: (tab: SettingsTabKey) => void;
  onJumpToSetting?: (entry: SettingSearchEntry) => void;
  filterQuery?: string;
  onChangeFilterQuery?: (query: string) => void;
  navMode?: SettingsNavMode;
  onChangeNavMode?: (mode: SettingsNavMode) => void;
  canSwitchNavMode?: boolean;
  defaultFilterExpanded?: boolean;
}

/**
 * Horizontal Settings Navigation Bar powered directly by canonical `<Tabs variant="underline" />`.
 * Tabs sit flush-left with a smooth sliding underline indicator and edge-fade scroll mask;
 * Search and Layout Switcher sit cleanly anchored on the right utility edge.
 */
export default function SettingsTabBar({
  tabs,
  activeTab,
  onSelectTab,
  onJumpToSetting,
  filterQuery,
  onChangeFilterQuery,
  navMode = 'horizontal',
  onChangeNavMode,
  canSwitchNavMode = true,
  defaultFilterExpanded = false,
}: SettingsTabBarProps) {
  const [internalQuery, setInternalQuery] = useState('');
  const [, setThemeVersion] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeVersion((v) => v + 1)), []);

  const effectiveQuery = filterQuery !== undefined ? filterQuery : internalQuery;

  const handleQueryChange = useCallback(
    (next: string) => {
      if (filterQuery === undefined) {
        setInternalQuery(next);
      }
      onChangeFilterQuery?.(next);
    },
    [filterQuery, onChangeFilterQuery]
  );

  const [isFilterFocused, setIsFilterFocused] = useState(defaultFilterExpanded);
  const isFilterExpanded = isFilterFocused || Boolean(effectiveQuery.trim());

  const filterInputRef = useRef<any>(null);
  const filterWidthAnim = useRef(
    new Animated.Value(isFilterExpanded ? EXPANDED_FILTER_WIDTH : COLLAPSED_FILTER_WIDTH)
  ).current;

  useEffect(() => {
    const targetWidth = isFilterExpanded ? EXPANDED_FILTER_WIDTH : COLLAPSED_FILTER_WIDTH;
    if (Animated && typeof Animated.timing === 'function') {
      Animated.timing(filterWidthAnim, {
        toValue: targetWidth,
        duration: FILTER_ANIMATION_DURATION_MS,
        useNativeDriver: false,
      }).start();
    } else if (filterWidthAnim && typeof filterWidthAnim.setValue === 'function') {
      filterWidthAnim.setValue(targetWidth);
    }
  }, [isFilterExpanded, filterWidthAnim]);

  const handleExpandFilter = useCallback(() => {
    setIsFilterFocused(true);
    setTimeout(() => {
      filterInputRef.current?.focus?.();
    }, 16);
  }, []);

  const handleClearFilter = useCallback(() => {
    handleQueryChange('');
    filterInputRef.current?.focus?.();
  }, [handleQueryChange]);

  const filteredTabs = useMemo(
    () => filterSettingsTabs(tabs, effectiveQuery),
    [tabs, effectiveQuery]
  );

  const allowedTabSet = useMemo(() => new Set<SettingsTabKey>(tabs.map((t) => t.key)), [tabs]);

  const tabLabelMap = useMemo(() => {
    const map = new Map<SettingsTabKey, string>();
    for (const t of tabs) map.set(t.key, t.label);
    return map;
  }, [tabs]);

  const settingMatches = useMemo(
    () => searchSettingsEntries(effectiveQuery, allowedTabSet).slice(0, 8),
    [effectiveQuery, allowedTabSet]
  );

  const hasFilterText = Boolean(effectiveQuery.trim());

  const [scrollMetrics, setScrollMetrics] = useState({
    scrollX: 0,
    viewportWidth: 0,
    contentWidth: 0,
  });

  const handleViewportLayout = useCallback((event: any) => {
    const nextWidth = event?.nativeEvent?.layout?.width ?? 0;
    setScrollMetrics((prev) =>
      Math.abs(prev.viewportWidth - nextWidth) < 1 ? prev : { ...prev, viewportWidth: nextWidth }
    );
  }, []);

  const handleContentSizeChange = useCallback((nextWidth: number) => {
    setScrollMetrics((prev) =>
      Math.abs(prev.contentWidth - nextWidth) < 1 ? prev : { ...prev, contentWidth: nextWidth }
    );
  }, []);

  const handleStripScroll = useCallback((event: any) => {
    const nextX = Math.max(0, event?.nativeEvent?.contentOffset?.x ?? 0);
    setScrollMetrics((prev) =>
      Math.abs(prev.scrollX - nextX) < 1 ? prev : { ...prev, scrollX: nextX }
    );
  }, []);

  const canScrollLeft = scrollMetrics.scrollX > 4;
  const canScrollRight =
    scrollMetrics.contentWidth > scrollMetrics.viewportWidth + 4 &&
    scrollMetrics.contentWidth - scrollMetrics.viewportWidth - scrollMetrics.scrollX > 4;
  const edgeFadeMask =
    Platform.OS === 'web'
      ? resolveTabStripEdgeFadeMask(canScrollLeft, canScrollRight)
      : undefined;
  const overflowMaskStyle = edgeFadeMask
    ? ({ maskImage: edgeFadeMask, WebkitMaskImage: edgeFadeMask } as any)
    : null;

  const tabOptions = useMemo<TabOption<SettingsTabKey>[]>(() => {
    return filteredTabs.map((tab, index) => {
      const prevGroup = index > 0 ? filteredTabs[index - 1]?.groupKey : undefined;
      const showGroupDivider =
        !hasFilterText && Boolean(prevGroup && tab.groupKey && prevGroup !== tab.groupKey);
      return {
        value: tab.key,
        label: tab.label,
        icon: (resolveIconName(tab.icon) ?? 'settings') as IconName,
        count: tab.badge,
        badgeVariant: tab.badge === 'Setup Needed' ? 'warning' : 'primary',
        testID: `settings-tab-${tab.key}`,
        dividerBefore: showGroupDivider,
      };
    });
  }, [filteredTabs, hasFilterText]);

  return (
    <View style={styles.wrapper} testID="settings-horizontal-tab-bar">
      <View style={styles.container}>
        {/* Flush-Left Canonical Underline Tabs */}
        <View
          style={[styles.scrollViewport, overflowMaskStyle]}
          onLayout={handleViewportLayout}
        >
          {filteredTabs.length === 0 ? (
            <View style={styles.emptyFilterRow}>
              <ThemedText variant="small" color={theme.colors.textMuted} numberOfLines={1}>
                No matching settings sections
              </ThemedText>
              <Button
                title="Reset"
                variant="ghost"
                size="xs"
                accessibilityLabel="Reset settings filter"
                onPress={() => handleQueryChange('')}
              />
            </View>
          ) : (
            <Tabs<SettingsTabKey>
              variant="underline"
              size="md"
              value={activeTab}
              onChange={onSelectTab}
              options={tabOptions}
              hideBottomBorder
              autoRevealActive
              constantLabelWeight
              onScroll={handleStripScroll}
              onContentSizeChange={handleContentSizeChange}
              scrollEventThrottle={16}
              scrollViewTestID="settings-tabs-scroll-view"
              accessibilityLabel="Clinic settings sections"
              style={styles.canonicalTabs}
            />
          )}
        </View>

        {/* Right-Anchored Utility Controls: Expandable Search + Layout Mode Switcher */}
        <View style={styles.rightUtilityCluster}>
          <View style={styles.controlsDivider} />

          <Animated.View
            testID="settings-filter-animated-shell"
            style={[
              styles.filterShell,
              isFilterExpanded ? styles.filterShellExpanded : styles.filterShellCollapsed,
              { width: filterWidthAnim },
            ]}
          >
            {isFilterExpanded ? (
              <SearchBar
                inputRef={filterInputRef}
                value={effectiveQuery}
                onChangeText={handleQueryChange}
                onClear={handleClearFilter}
                onFocus={() => setIsFilterFocused(true)}
                onBlur={() => setIsFilterFocused(false)}
                placeholder="Search settings..."
                accessibilityLabel="Search settings"
                size="sm"
                inputTestID="settings-filter-input"
                clearButtonTestID="settings-filter-clear"
                clearAccessibilityLabel="Clear settings filter"
                autoCorrect={false}
                autoCapitalize="none"
                containerStyle={styles.filterSearchBar}
              />
            ) : (
              <Button
                variant="ghost"
                size="sm"
                icon="search"
                iconOnly
                accessibilityLabel="Search settings"
                tooltip="Search all settings"
                testID="settings-filter-trigger"
                onPress={handleExpandFilter}
                style={styles.filterCollapsedTrigger}
              />
            )}
          </Animated.View>

          {canSwitchNavMode && onChangeNavMode ? (
            <SettingsNavModeSwitcher navMode={navMode} onChangeNavMode={onChangeNavMode} />
          ) : null}
        </View>
      </View>

      {/* Instant Setting-Level Quick-Jump Strip when Searching */}
      {hasFilterText && settingMatches.length > 0 ? (
        <View style={styles.searchMatchBar} testID="settings-tabbar-search-matches">
          <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.searchMatchLabel}>
            Matching settings
          </ThemedText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            bounces={false}
            contentContainerStyle={styles.searchMatchScroll}
          >
            {settingMatches.map(({ entry }) => {
              const tabName = tabLabelMap.get(entry.tab);
              const chipLabel = tabName ? `${entry.title} · ${tabName}` : entry.title;
              return (
                <Chip
                  key={entry.id}
                  label={chipLabel}
                  size="sm"
                  active={activeTab === entry.tab}
                  tone="primary"
                  onPress={() => {
                    if (onJumpToSetting) {
                      onJumpToSetting(entry);
                    } else {
                      onSelectTab(entry.tab);
                    }
                  }}
                  testID={`tabbar-jump-${entry.id}`}
                />
              );
            })}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    minWidth: 0,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    zIndex: 2,
  },
  container: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    gap: theme.spacing.sm,
    minHeight: theme.sizes.controlLg,
  },
  scrollViewport: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  canonicalTabs: {
    width: '100%',
  },
  rightUtilityCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexShrink: 0,
    paddingVertical: theme.spacing.xs,
  },
  controlsDivider: {
    width: 1,
    height: 20,
    backgroundColor: theme.colors.borderLight,
    flexShrink: 0,
  },
  modeSwitcherScroll: {
    flexShrink: 0,
  },
  filterShell: {
    height: COLLAPSED_FILTER_WIDTH,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    overflow: 'hidden',
    flexShrink: 0,
    justifyContent: 'center',
  },
  filterShellCollapsed: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.borderLight,
  },
  filterShellExpanded: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.primary,
  },
  filterCollapsedTrigger: {
    width: '100%',
    height: '100%',
    minHeight: 0,
    minWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderRadius: 0,
  },
  filterSearchBar: {
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
    height: '100%',
    minHeight: 0,
    paddingHorizontal: theme.spacing.sm,
  },
  emptyFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  searchMatchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.xs + 2,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  searchMatchLabel: {
    flexShrink: 0,
  },
  searchMatchScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
});
