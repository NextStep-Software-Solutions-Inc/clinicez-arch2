import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableStateCallbackType,
} from 'react-native';
import {
  Badge,
  Card,
  Chip,
  EmptyState,
  Icon,
  SearchBar,
  ThemedText,
  type BadgeVariant,
  type IconName,
} from '@ui';
import { theme } from '@constants/theme';
import { useBreakpoint } from '@utils/useBreakpoint';
import { getDeviceItem, setDeviceItem } from '../../utils/deviceStorage';
import {
  buildScopedToolsStorageKey,
  filterToolsCatalog,
  parseStoredToolIds,
  recordRecentToolId,
  togglePinnedToolId,
  type ClinicToolDefinition,
  type ClinicToolId,
  type ToolCategoryKey,
  type ToolsStorageScope,
} from './toolsCatalog';
import { useToolsThemeSync } from './ToolsUiHelpers';

export const TOOLS_PINNED_STORAGE_BASE_KEY = 'clinicez_tools_pinned';
export const TOOLS_RECENT_STORAGE_BASE_KEY = 'clinicez_tools_recent';
const MAX_RECENT_TOOLS = 4;

export interface ToolsDirectoryViewProps {
  tools: readonly ClinicToolDefinition[];
  onOpenTool: (tool: ClinicToolDefinition) => void;
  /** Controlled list of pinned tool IDs (persisted externally by ToolsScreen). */
  pinnedToolIds?: readonly ClinicToolId[];
  /** Controlled list of recently opened tool IDs (persisted externally by ToolsScreen). */
  recentToolIds?: readonly ClinicToolId[];
  /** Controlled callback to toggle pin state for a tool ID. */
  onTogglePinTool?: (toolId: ClinicToolId) => void;
  /** Controlled callback to clear recent tools history. */
  onClearRecentTools?: () => void;
  /** Optional user/clinic storage scope used when rendered standalone without controlled props. */
  storageScope?: ToolsStorageScope | null;
}

type CategoryFilter = 'all' | ToolCategoryKey;
type InteractionState = PressableStateCallbackType & { hovered?: boolean };

interface CategoryDisplayMeta {
  label: string;
  subtitle: string;
  badgeVariant: BadgeVariant;
  actionLabel: string;
  icon: IconName;
  iconBg: string;
  iconBorder: string;
  iconColor: string;
}

const CATEGORY_DISPLAY_ORDER: readonly ToolCategoryKey[] = [
  'calculators',
  'lookups',
  'yakap',
  'operations',
];

function getCategoryMeta(): Record<ToolCategoryKey, CategoryDisplayMeta> {
  return {
    calculators: {
      label: 'Clinical Calculators',
      subtitle: 'BMI, heart risk, child growth, pregnancy due date, dosing, and kidney calculators.',
      badgeVariant: 'routine',
      actionLabel: 'Open calculator',
      icon: 'calculator',
      iconBg: theme.colors.primarySubtle,
      iconBorder: theme.colors.primaryBorder,
      iconColor: theme.colors.primary,
    },
    lookups: {
      label: 'Medical & Reference Lookups',
      subtitle: 'Quick search for diagnosis codes, clinic service fees, and Philippine addresses.',
      badgeVariant: 'info',
      actionLabel: 'Open lookup',
      icon: 'bookOpen',
      iconBg: theme.colors.infoBg,
      iconBorder: theme.colors.infoBorder,
      iconColor: theme.colors.infoText,
    },
    yakap: {
      label: 'PhilHealth Yakap',
      subtitle: 'PhilHealth number check, GAMOT medicine benefits, prescription codes, and assigned patient list.',
      badgeVariant: 'success',
      actionLabel: 'Open Yakap tool',
      icon: 'yakap',
      iconBg: theme.colors.successBg,
      iconBorder: theme.colors.successBorder,
      iconColor: theme.colors.successText,
    },
    operations: {
      label: 'Front-Desk & Operations',
      subtitle: 'Patient QR check-in scanner, lobby TV queue links, and printable reception posters.',
      badgeVariant: 'purple',
      actionLabel: 'Open tool',
      icon: 'qrCode',
      iconBg: theme.colors.purpleBg,
      iconBorder: theme.colors.purpleBorder,
      iconColor: theme.colors.purpleText,
    },
  };
}

function formatToolCount(count: number): string {
  return `${count} ${count === 1 ? 'tool' : 'tools'}`;
}

function chunkIntoRows<T>(items: readonly T[], columns: number): T[][] {
  const step = Math.max(1, columns);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    rows.push(items.slice(i, i + step));
  }
  return rows;
}

export default function ToolsDirectoryView({
  tools,
  onOpenTool,
  pinnedToolIds: controlledPinnedIds,
  recentToolIds: controlledRecentIds,
  onTogglePinTool,
  onClearRecentTools,
  storageScope,
}: ToolsDirectoryViewProps) {
  const { isDesktop, isCompact } = useBreakpoint();
  const { themeVersion, scaleSpace } = useToolsThemeSync();

  const styles = useMemo(() => createStyles(scaleSpace), [themeVersion, scaleSpace]);
  const categoryMeta = useMemo(() => getCategoryMeta(), [themeVersion]);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('all');

  const pinnedStorageKey = useMemo(
    () => buildScopedToolsStorageKey(TOOLS_PINNED_STORAGE_BASE_KEY, storageScope),
    [storageScope],
  );
  const recentStorageKey = useMemo(
    () => buildScopedToolsStorageKey(TOOLS_RECENT_STORAGE_BASE_KEY, storageScope),
    [storageScope],
  );

  const [internalPinnedIds, setInternalPinnedIds] = useState<ClinicToolId[]>(() =>
    controlledPinnedIds !== undefined
      ? [...controlledPinnedIds]
      : parseStoredToolIds(getDeviceItem(pinnedStorageKey)),
  );
  const [internalRecentIds, setInternalRecentIds] = useState<ClinicToolId[]>(() =>
    controlledRecentIds !== undefined
      ? [...controlledRecentIds]
      : parseStoredToolIds(getDeviceItem(recentStorageKey), MAX_RECENT_TOOLS),
  );

  useEffect(() => {
    if (controlledPinnedIds === undefined) {
      setInternalPinnedIds(parseStoredToolIds(getDeviceItem(pinnedStorageKey)));
    }
  }, [controlledPinnedIds, pinnedStorageKey]);

  useEffect(() => {
    if (controlledRecentIds === undefined) {
      setInternalRecentIds(parseStoredToolIds(getDeviceItem(recentStorageKey), MAX_RECENT_TOOLS));
    }
  }, [controlledRecentIds, recentStorageKey]);

  const effectivePinnedIds = controlledPinnedIds ?? internalPinnedIds;
  const effectiveRecentIds = controlledRecentIds ?? internalRecentIds;

  const pinnedSet = useMemo(() => new Set<ClinicToolId>(effectivePinnedIds), [effectivePinnedIds]);

  const handleTogglePin = useCallback(
    (toolId: ClinicToolId) => {
      if (onTogglePinTool) {
        onTogglePinTool(toolId);
        return;
      }
      setInternalPinnedIds((prev) => {
        const next = togglePinnedToolId(prev, toolId);
        setDeviceItem(pinnedStorageKey, next.length > 0 ? JSON.stringify(next) : null);
        return next;
      });
    },
    [onTogglePinTool, pinnedStorageKey],
  );

  const handleClearRecent = useCallback(() => {
    if (onClearRecentTools) {
      onClearRecentTools();
      return;
    }
    setInternalRecentIds([]);
    setDeviceItem(recentStorageKey, null);
  }, [onClearRecentTools, recentStorageKey]);

  const handleLaunchTool = useCallback(
    (tool: ClinicToolDefinition) => {
      if (controlledRecentIds === undefined) {
        setInternalRecentIds((prev) => {
          const next = recordRecentToolId(prev, tool.id, MAX_RECENT_TOOLS);
          setDeviceItem(recentStorageKey, JSON.stringify(next));
          return next;
        });
      }
      onOpenTool(tool);
    },
    [controlledRecentIds, onOpenTool, recentStorageKey],
  );

  const accessibleById = useMemo(() => {
    const map = new Map<ClinicToolId, ClinicToolDefinition>();
    for (const tool of tools) {
      map.set(tool.id, tool);
    }
    return map;
  }, [tools]);

  const availableCategories = useMemo<ToolCategoryKey[]>(() => {
    return CATEGORY_DISPLAY_ORDER.filter((cat) => tools.some((t) => t.tab === cat));
  }, [tools]);

  const effectiveCategory: CategoryFilter =
    selectedCategory === 'all' || availableCategories.includes(selectedCategory)
      ? selectedCategory
      : 'all';

  useEffect(() => {
    if (selectedCategory !== 'all' && !availableCategories.includes(selectedCategory)) {
      setSelectedCategory('all');
    }
  }, [availableCategories, selectedCategory]);

  const categoryCounts = useMemo<Record<CategoryFilter, number>>(() => {
    const counts: Record<CategoryFilter, number> = {
      all: tools.length,
      yakap: 0,
      calculators: 0,
      lookups: 0,
      operations: 0,
    };
    for (const tool of tools) {
      counts[tool.tab] = (counts[tool.tab] || 0) + 1;
    }
    return counts;
  }, [tools]);

  const trimmedQuery = searchQuery.trim();
  const isUnfiltered = effectiveCategory === 'all' && trimmedQuery.length === 0;

  const filteredTools = useMemo(
    () => filterToolsCatalog(tools, { query: searchQuery, category: effectiveCategory }),
    [tools, searchQuery, effectiveCategory],
  );

  const quickLaunchItems = useMemo(() => {
    if (!isUnfiltered) return [];
    const items: Array<{ tool: ClinicToolDefinition; source: 'pinned' | 'recent' }> = [];
    const seen = new Set<ClinicToolId>();

    for (const id of effectivePinnedIds) {
      const tool = accessibleById.get(id);
      if (tool && !seen.has(id)) {
        seen.add(id);
        items.push({ tool, source: 'pinned' });
      }
    }
    for (const id of effectiveRecentIds) {
      const tool = accessibleById.get(id);
      if (tool && !seen.has(id)) {
        seen.add(id);
        items.push({ tool, source: 'recent' });
      }
    }
    return items;
  }, [accessibleById, effectivePinnedIds, effectiveRecentIds, isUnfiltered]);

  const hasPinnedInStrip = useMemo(
    () => quickLaunchItems.some((item) => item.source === 'pinned'),
    [quickLaunchItems],
  );
  const hasRecentInStrip = useMemo(
    () => quickLaunchItems.some((item) => item.source === 'recent'),
    [quickLaunchItems],
  );

  const quickLaunchTitle =
    hasPinnedInStrip && hasRecentInStrip
      ? 'Pinned & Recent'
      : hasPinnedInStrip
        ? 'Pinned Tools'
        : 'Recently Used';

  const groupedSections = useMemo(() => {
    if (!isUnfiltered) return null;
    return availableCategories
      .map((cat) => ({
        key: cat,
        ...categoryMeta[cat],
        items: filteredTools.filter((t) => t.tab === cat),
      }))
      .filter((section) => section.items.length > 0);
  }, [availableCategories, categoryMeta, filteredTools, isUnfiltered]);

  // Clean responsive column count: 1 col (<768), 2 cols (768–1023), 3 cols (>=1024)
  const columns = isDesktop ? 3 : isCompact ? 1 : 2;

  const renderGrid = <T extends { key: string }>(
    items: readonly T[],
    renderItem: (item: T) => React.ReactNode,
  ) => {
    if (columns === 1) {
      return <View style={styles.cardsColumn}>{items.map(renderItem)}</View>;
    }
    const rows = chunkIntoRows(items, columns);
    return (
      <View style={styles.cardsRows}>
        {rows.map((row, rowIdx) => {
          const emptySlots = columns - row.length;
          return (
            <View key={`row-${rowIdx}-${row[0]?.key ?? rowIdx}`} style={styles.cardsRow}>
              {row.map(renderItem)}
              {emptySlots > 0
                ? Array.from({ length: emptySlots }).map((_, spacerIdx) => (
                    <View
                      key={`spacer-${rowIdx}-${spacerIdx}`}
                      style={styles.gridSpacer}
                      pointerEvents="none"
                      importantForAccessibility="no-hide-descendants"
                    />
                  ))
                : null}
            </View>
          );
        })}
      </View>
    );
  };

  const renderToolCard = (tool: ClinicToolDefinition, showCategoryBadge: boolean) => {
    const meta = categoryMeta[tool.tab];
    const isPinned = pinnedSet.has(tool.id);

    return (
      <View
        key={tool.id}
        style={[
          styles.cardFrame,
          columns === 1 ? styles.toolCardSingleCol : styles.toolCardGridItem,
        ]}
      >
        <Pressable
          testID={`tool-directory-card-${tool.id}`}
          onPress={() => handleLaunchTool(tool)}
          accessibilityRole="button"
          accessibilityLabel={`Open ${tool.title}`}
          style={(state: InteractionState) => [
            styles.toolCard,
            styles.cardStretch,
            state.hovered && styles.toolCardHover,
            state.pressed && styles.toolCardPressed,
          ]}
        >
          <View style={styles.toolCardTop}>
            <View
              style={[
                styles.toolIconTile,
                {
                  backgroundColor: meta.iconBg,
                  borderColor: meta.iconBorder,
                },
              ]}
            >
              <Icon name={tool.icon} size={theme.sizes.iconMd} color={meta.iconColor} />
            </View>

            {showCategoryBadge ? (
              <View style={styles.toolCardTopActions}>
                <Badge label={tool.badgeLabel} variant={meta.badgeVariant} size="sm" />
              </View>
            ) : null}
          </View>

          <View style={styles.toolCardBody}>
            <ThemedText variant="bodyBold" numberOfLines={2}>
              {tool.title}
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textMuted} numberOfLines={3}>
              {tool.description}
            </ThemedText>
          </View>

          <View style={styles.toolCardFooter}>
            <ThemedText variant="captionBold" color={theme.colors.primary}>
              {meta.actionLabel}
            </ThemedText>
            <Icon name="arrowRight" size={theme.sizes.iconSm} color={theme.colors.primary} />
          </View>
        </Pressable>

        <Pressable
          testID={`tool-pin-button-${tool.id}`}
          onPress={(event) => {
            event?.stopPropagation?.();
            handleTogglePin(tool.id);
          }}
          hitSlop={theme.spacing.xs}
          accessibilityRole="button"
          accessibilityLabel={isPinned ? `Unpin ${tool.title}` : `Pin ${tool.title}`}
          accessibilityState={{ selected: isPinned }}
          style={(pinState: InteractionState) => [
            styles.pinButton,
            styles.pinButtonToolCard,
            isPinned && styles.pinButtonActive,
            !isPinned && pinState.hovered && styles.pinButtonHover,
            pinState.pressed && styles.pinButtonPressed,
          ]}
        >
          <Icon
            name="star"
            size={theme.sizes.iconSm}
            color={isPinned ? theme.colors.primary : theme.colors.textLight}
          />
        </Pressable>
      </View>
    );
  };

  const renderQuickLaunchCard = (item: { tool: ClinicToolDefinition; source: 'pinned' | 'recent' }) => {
    const { tool, source } = item;
    const meta = categoryMeta[tool.tab];
    const isPinned = source === 'pinned' || pinnedSet.has(tool.id);

    return (
      <View
        key={`quick-${tool.id}`}
        style={[
          styles.cardFrame,
          columns === 1 ? styles.toolCardSingleCol : styles.toolCardGridItem,
        ]}
      >
        <Pressable
          testID={`tool-quick-launch-${tool.id}`}
          onPress={() => handleLaunchTool(tool)}
          accessibilityRole="button"
          accessibilityLabel={`Open ${tool.title}`}
          style={(state: InteractionState) => [
            styles.quickCard,
            styles.cardStretch,
            state.hovered && styles.toolCardHover,
            state.pressed && styles.toolCardPressed,
          ]}
        >
          <View style={styles.quickCardTop}>
            <View style={styles.quickCardIdentity}>
              <View
                style={[
                  styles.quickIconTile,
                  {
                    backgroundColor: meta.iconBg,
                    borderColor: meta.iconBorder,
                  },
                ]}
              >
                <Icon name={tool.icon} size={theme.sizes.iconSm} color={meta.iconColor} />
              </View>
              <View style={styles.quickCardTitles}>
                <ThemedText variant="smallBold" numberOfLines={1}>
                  {tool.shortTitle}
                </ThemedText>
                <View style={styles.quickMetaRow}>
                  <Icon
                    name={isPinned ? 'star' : 'clock'}
                    size={theme.sizes.iconSm - 4}
                    color={isPinned ? theme.colors.primary : theme.colors.textMuted}
                  />
                  <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
                    {isPinned ? 'Pinned' : 'Recent'}
                  </ThemedText>
                </View>
              </View>
            </View>
          </View>

          <View style={styles.quickCardFooter}>
            <Badge label={tool.badgeLabel} variant={meta.badgeVariant} size="sm" />
            <Icon name="arrowRight" size={theme.sizes.iconSm} color={theme.colors.primary} />
          </View>
        </Pressable>

        <Pressable
          testID={`tool-quick-launch-pin-${tool.id}`}
          onPress={(event) => {
            event?.stopPropagation?.();
            handleTogglePin(tool.id);
          }}
          hitSlop={theme.spacing.xs}
          accessibilityRole="button"
          accessibilityLabel={isPinned ? `Unpin ${tool.title}` : `Pin ${tool.title}`}
          accessibilityState={{ selected: isPinned }}
          style={(pinState: InteractionState) => [
            styles.pinButton,
            styles.pinButtonQuickCard,
            isPinned && styles.pinButtonActive,
            !isPinned && pinState.hovered && styles.pinButtonHover,
            pinState.pressed && styles.pinButtonPressed,
          ]}
        >
          <Icon
            name="star"
            size={theme.sizes.iconSm - 2}
            color={isPinned ? theme.colors.primary : theme.colors.textLight}
          />
        </Pressable>
      </View>
    );
  };

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedCategory('all');
  };

  return (
    <View style={styles.container}>
      {/* Search & Category Filter Bar */}
      <Card>
        <SearchBar
          testID="tools-directory-search"
          inputTestID="tools-directory-search-input"
          clearButtonTestID="tools-directory-search-clear"
          placeholder="Search tools by name, condition, PhilHealth PIN, address, or QR..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Search clinic tools"
        />

        <View style={styles.chipRow}>
          <Chip
            testID="tools-filter-all"
            label="All"
            count={categoryCounts.all}
            active={effectiveCategory === 'all'}
            onPress={() => setSelectedCategory('all')}
            size="sm"
          />
          {availableCategories.map((cat) => (
            <Chip
              key={cat}
              testID={`tools-filter-${cat}`}
              label={categoryMeta[cat].label}
              icon={categoryMeta[cat].icon}
              count={categoryCounts[cat]}
              active={effectiveCategory === cat}
              onPress={() => setSelectedCategory(cat)}
              size="sm"
            />
          ))}
        </View>
      </Card>

      {/* Pinned & Recently Used Quick-Launch Strip */}
      {isUnfiltered && quickLaunchItems.length > 0 ? (
        <View testID="tools-quick-launch-section" style={styles.quickSection}>
          <View style={styles.sectionHeader}>
            <View style={styles.quickHeaderLeft}>
              <Icon
                name={hasPinnedInStrip ? 'star' : 'clock'}
                size={theme.sizes.iconSm}
                color={theme.colors.primary}
              />
              <ThemedText variant="bodyBold">{quickLaunchTitle}</ThemedText>
              <Badge label={formatToolCount(quickLaunchItems.length)} variant="neutral" size="sm" />
            </View>
            {hasRecentInStrip ? (
              <Pressable
                testID="tools-clear-recent-button"
                onPress={handleClearRecent}
                accessibilityRole="button"
                accessibilityLabel="Clear recent tools"
                style={(state: InteractionState) => [
                  styles.clearRecentBtn,
                  state.hovered && styles.clearRecentBtnHover,
                  state.pressed && styles.pinButtonPressed,
                ]}
              >
                <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                  Clear recent
                </ThemedText>
              </Pressable>
            ) : null}
          </View>

          {renderGrid(
            quickLaunchItems.map((item) => ({ ...item, key: `quick-${item.tool.id}` })),
            renderQuickLaunchCard,
          )}
        </View>
      ) : null}

      {/* Results */}
      {filteredTools.length === 0 ? (
        <Card>
          <EmptyState
            icon="search"
            title="No matching tools"
            description="Try a different keyword or clear the category filter to view all tools."
            actionTitle="Reset filters"
            onAction={resetFilters}
          />
        </Card>
      ) : groupedSections ? (
        <View style={styles.sectionsStack}>
          {groupedSections.map((section) => (
            <View key={section.key} style={styles.sectionBlock}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionHeaderText}>
                  <ThemedText variant="h3">{section.label}</ThemedText>
                  <ThemedText variant="small" color={theme.colors.textMuted}>
                    {section.subtitle}
                  </ThemedText>
                </View>
                <View testID={`tools-section-count-${section.key}`}>
                  <Badge
                    label={formatToolCount(section.items.length)}
                    variant="neutral"
                    size="sm"
                  />
                </View>
              </View>
              {renderGrid(
                section.items.map((tool) => ({ tool, key: tool.id })),
                ({ tool }) => renderToolCard(tool, false),
              )}
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeader}>
            <ThemedText variant="bodyBold">
              {effectiveCategory === 'all'
                ? 'Matching tools'
                : categoryMeta[effectiveCategory].label}
            </ThemedText>
            <View testID="tools-filtered-count">
              <Badge
                label={formatToolCount(filteredTools.length)}
                variant="neutral"
                size="sm"
              />
            </View>
          </View>
          {renderGrid(
            filteredTools.map((tool) => ({ tool, key: tool.id })),
            ({ tool }) => renderToolCard(tool, effectiveCategory === 'all'),
          )}
        </View>
      )}
    </View>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  const cardGap = scaleSpace(theme.spacing.md);

  return StyleSheet.create({
    container: {
      gap: scaleSpace(theme.spacing.lg),
      width: '100%',
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    quickSection: {
      gap: scaleSpace(theme.spacing.sm),
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.lg,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
    },
    quickHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      flexWrap: 'wrap',
    },
    clearRecentBtn: {
      paddingHorizontal: scaleSpace(theme.spacing.sm),
      paddingVertical: scaleSpace(theme.spacing.xs),
      borderRadius: theme.radii.sm,
      ...Platform.select({
        web: {
          cursor: 'pointer',
        } as any,
      }),
    },
    clearRecentBtnHover: {
      backgroundColor: theme.colors.surfaceSubtle,
    },
    quickCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      padding: scaleSpace(theme.spacing.md),
      gap: scaleSpace(theme.spacing.sm),
      justifyContent: 'space-between',
      ...theme.shadows.sm,
      ...Platform.select({
        web: {
          cursor: 'pointer',
          transition: 'border-color 150ms ease, box-shadow 150ms ease',
        } as any,
      }),
    },
    quickCardTop: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.sm),
      paddingRight: theme.sizes.controlSm + scaleSpace(theme.spacing.xs),
    },
    quickCardIdentity: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    quickIconTile: {
      width: theme.sizes.controlSm,
      height: theme.sizes.controlSm,
      borderRadius: theme.radii.sm,
      borderWidth: theme.sizes.borderWidth,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    quickCardTitles: {
      flex: 1,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.xs) / 2,
    },
    quickMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.xs),
    },
    quickCardFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: scaleSpace(theme.spacing.xs),
      borderTopWidth: theme.sizes.borderWidth,
      borderTopColor: theme.colors.borderLight,
    },
    sectionsStack: {
      gap: scaleSpace(theme.spacing.xl),
    },
    sectionBlock: {
      gap: scaleSpace(theme.spacing.md),
    },
    sectionHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.md),
    },
    sectionHeaderText: {
      flex: 1,
      minWidth: 0,
      gap: scaleSpace(theme.spacing.xs),
    },
    cardsColumn: {
      gap: cardGap,
      width: '100%',
    },
    cardsRows: {
      gap: cardGap,
      width: '100%',
    },
    cardsRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: cardGap,
      width: '100%',
    },
    gridSpacer: {
      flex: 1,
      minWidth: 0,
    },
    cardFrame: {
      position: 'relative',
    },
    cardStretch: {
      flex: 1,
      width: '100%',
    },
    toolCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.lg,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      padding: scaleSpace(theme.spacing.lg),
      gap: scaleSpace(theme.spacing.md),
      justifyContent: 'space-between',
      ...theme.shadows.sm,
      ...Platform.select({
        web: {
          cursor: 'pointer',
          transition: 'border-color 150ms ease, box-shadow 150ms ease',
        } as any,
      }),
    },
    toolCardGridItem: {
      flex: 1,
      minWidth: 0,
    },
    toolCardSingleCol: {
      width: '100%',
    },
    toolCardHover: {
      borderColor: theme.colors.primaryBorder,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.brandSubtle,
    },
    toolCardPressed: {
      opacity: 0.92,
    },
    toolCardTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.sm),
      paddingRight: theme.sizes.controlSm + scaleSpace(theme.spacing.xs),
    },
    toolCardTopActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.xs),
      flexShrink: 0,
    },
    pinButton: {
      width: theme.sizes.controlSm,
      height: theme.sizes.controlSm,
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.transparent,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1,
      ...Platform.select({
        web: {
          cursor: 'pointer',
        } as any,
      }),
    },
    pinButtonToolCard: {
      position: 'absolute',
      top: scaleSpace(theme.spacing.lg),
      right: scaleSpace(theme.spacing.lg),
    },
    pinButtonQuickCard: {
      position: 'absolute',
      top: scaleSpace(theme.spacing.md),
      right: scaleSpace(theme.spacing.md),
    },
    pinButtonActive: {
      backgroundColor: theme.colors.primarySubtle,
      borderColor: theme.colors.primaryBorder,
    },
    pinButtonHover: {
      backgroundColor: theme.colors.surfaceSubtle,
      borderColor: theme.colors.border,
    },
    pinButtonPressed: {
      opacity: 0.8,
    },
    toolIconTile: {
      width: theme.sizes.controlMd,
      height: theme.sizes.controlMd,
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      alignItems: 'center',
      justifyContent: 'center',
    },
    toolCardBody: {
      gap: scaleSpace(theme.spacing.xs),
      flex: 1,
    },
    toolCardFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: scaleSpace(theme.spacing.sm),
      borderTopWidth: theme.sizes.borderWidth,
      borderTopColor: theme.colors.borderLight,
    },
  });
}
