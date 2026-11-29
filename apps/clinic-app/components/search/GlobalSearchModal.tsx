import React, { useRef, useEffect, useState, useMemo } from 'react';
import {
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  Platform,
} from 'react-native';
import type { SearchItem, CategoryOption } from '@shared/safe';
import Modal from '../ui/Modal';
import SearchBar from '../ui/SearchBar';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import EmptyState from '../ui/EmptyState';
import { SkeletonList } from '../ui/Skeleton';
import SearchResultItemRow from './SearchResultItemRow';
import SearchCategoryTabs from './SearchCategoryTabs';
import { theme, subscribeActiveTheme } from '../../constants/theme';

export interface ModalKeyNavigationState {
  activeIndex: number;
  displayedItems: SearchItem[];
  onClose: () => void;
  onSelectItem: (item: SearchItem) => void;
  setActiveIndex: (updater: (prev: number) => number) => void;
}

/**
 * Pure evaluation function for keyboard navigation within the search modal.
 * Handles Escape, ArrowDown, ArrowUp, and Enter with index wrap-around.
 */
export function handleModalKeyDown(
  e: { key: string; preventDefault?: () => void },
  state: ModalKeyNavigationState,
): boolean {
  if (e.key === 'Escape') {
    e.preventDefault?.();
    state.onClose();
    return true;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault?.();
    state.setActiveIndex((prev) =>
      state.displayedItems.length > 0 ? (prev + 1) % state.displayedItems.length : -1,
    );
    return true;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault?.();
    state.setActiveIndex((prev) =>
      state.displayedItems.length > 0
        ? (prev - 1 + state.displayedItems.length) % state.displayedItems.length
        : -1,
    );
    return true;
  }
  if (e.key === 'Enter') {
    e.preventDefault?.();
    if (state.activeIndex >= 0 && state.activeIndex < state.displayedItems.length) {
      state.onSelectItem(state.displayedItems[state.activeIndex]);
    }
    return true;
  }
  return false;
}

export const handleModalKeyNavigation = handleModalKeyDown;

export interface GlobalSearchModalProps {
  visible: boolean;
  onClose: () => void;
  query: string;
  onChangeQuery: (query: string) => void;
  activeCategory: string;
  onSelectCategory: (categoryKey: string) => void;
  categories: CategoryOption[];
  results: SearchItem[];
  quickActions: SearchItem[];
  loading: boolean;
  onSelectItem: (item: SearchItem) => void;
  error?: string | null;
}

export default function GlobalSearchModal({
  visible,
  onClose,
  query,
  onChangeQuery,
  activeCategory,
  onSelectCategory,
  categories,
  results,
  quickActions,
  loading,
  onSelectItem,
  error: _error,
}: GlobalSearchModalProps) {
  const inputRef = useRef<any>(null);
  const previousActiveElement = useRef<any>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [, setThemeVersion] = useState(0);

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeVersion((v) => v + 1);
    });
  }, []);

  // Focus trap, restoration, and clean initial selection
  useEffect(() => {
    if (visible) {
      setActiveIndex(0);
      if (typeof document !== 'undefined') {
        previousActiveElement.current = document.activeElement;
      }
      const timer = setTimeout(() => {
        inputRef.current?.focus?.();
      }, 50);
      return () => {
        clearTimeout(timer);
        if (
          previousActiveElement.current &&
          typeof previousActiveElement.current.focus === 'function'
        ) {
          try {
            previousActiveElement.current.focus();
          } catch {
            // safe ignore if detached
          }
          previousActiveElement.current = null;
        }
      };
    } else {
      if (
        previousActiveElement.current &&
        typeof previousActiveElement.current.focus === 'function'
      ) {
        try {
          previousActiveElement.current.focus();
        } catch {
          // safe ignore
        }
        previousActiveElement.current = null;
      }
    }
  }, [visible]);

  // Sanitize query and activeCategory against non-string inputs (e.g. click events or undefined)
  const safeQuery = typeof query === 'string' ? query : '';
  const safeCategory = typeof activeCategory === 'string' ? activeCategory : 'all';
  const hasQuery = safeQuery.trim().length > 0;

  const displayedItems = useMemo(() => {
    if (!hasQuery) {
      return quickActions || [];
    }
    if (safeCategory.toLowerCase() === 'all') {
      return results || [];
    }
    return (results || []).filter(
      (r) => (r.category || '').toLowerCase() === safeCategory.toLowerCase(),
    );
  }, [hasQuery, quickActions, results, safeCategory]);

  // Reset activeIndex when displayed items change
  useEffect(() => {
    setActiveIndex(0);
  }, [displayedItems.length, safeCategory]);

  // Keyboard navigation within modal
  useEffect(() => {
    if (!visible || typeof window === 'undefined') return;

    const onKeyDown = (e: KeyboardEvent) => {
      handleModalKeyDown(e, {
        activeIndex,
        displayedItems,
        onClose,
        onSelectItem,
        setActiveIndex,
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, displayedItems, activeIndex, onClose, onSelectItem]);

  // Scroll active item into view on web during keyboard navigation
  useEffect(() => {
    if (typeof document === 'undefined' || !visible) return;
    if (activeIndex < 0 || activeIndex >= displayedItems.length) return;

    const activeItem = displayedItems[activeIndex];
    if (!activeItem) return;

    const scrollActiveItem = () => {
      const el = document.getElementById(`search-item-${activeItem.id}`);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' });
      }
    };

    const el = document.getElementById(`search-item-${activeItem.id}`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    } else if (typeof requestAnimationFrame !== 'undefined') {
      const rafId = requestAnimationFrame(scrollActiveItem);
      return () => cancelAnimationFrame(rafId);
    }
  }, [activeIndex, displayedItems, visible]);

  // Result counts by category
  const resultCounts = useMemo(() => {
    const list = results || [];
    const counts: Record<string, number> = { all: list.length };
    for (const item of list) {
      const cat = item.category || 'General';
      counts[cat] = (counts[cat] || 0) + 1;
      counts[cat.toLowerCase()] = (counts[cat.toLowerCase()] || 0) + 1;
    }
    return counts;
  }, [results]);

  if (!visible) {
    return null;
  }

  const resultCountLabel =
    displayedItems.length === 1 ? '1 result' : `${displayedItems.length} results`;

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      raw
      transparent
      animationType="fade"
    >
      <View
        role="dialog"
        aria-modal={true}
        aria-label="Global Search Command Palette"
        style={styles.dialogOverlay}
      >
        <Pressable
          style={styles.backdropPressable}
          onPress={onClose}
          accessibilityLabel="Close search modal backdrop"
        />

        <View
          style={[
            styles.dialogContainer,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              ...theme.shadows.lg,
            },
          ]}
        >
          {/* 1. Combobox Search Bar Header (reuses canonical SearchBar primitive) */}
          <View
            style={[
              styles.inputHeader,
              {
                backgroundColor: theme.colors.surface,
                borderBottomColor: theme.colors.borderLight,
              },
            ]}
          >
            <SearchBar
              inputRef={inputRef}
              value={safeQuery}
              onChangeText={onChangeQuery}
              loading={loading}
              size="md"
              autoFocus
              placeholder="Search patients, visits, billing, or settings..."
              accessibilityLabel="Search clinic records, patients, consultations, settings"
              containerStyle={styles.modalSearchBar}
              inputStyle={styles.modalSearchInput}
              rightSlot={
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close search"
                  hitSlop={theme.spacing.xs}
                  style={({ hovered, pressed }: any) => [
                    styles.escBadge,
                    {
                      backgroundColor: theme.colors.surfaceMuted,
                      borderColor: theme.colors.border,
                    },
                    hovered &&
                      !pressed && {
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderColor: theme.colors.borderDark,
                      },
                    pressed && {
                      backgroundColor: theme.colors.surfaceHighlight,
                    },
                  ]}
                >
                  <ThemedText variant="code" color={theme.colors.textMuted}>
                    ESC
                  </ThemedText>
                </Pressable>
              }
              {...({
                role: 'combobox',
                accessibilityRole: 'combobox',
                'aria-expanded': visible && (hasQuery || (quickActions && quickActions.length > 0)),
                'aria-controls': 'search-results-list',
                'aria-activedescendant':
                  activeIndex >= 0 && displayedItems[activeIndex]
                    ? `search-item-${displayedItems[activeIndex].id}`
                    : undefined,
                'aria-autocomplete': 'list',
              } as any)}
            />
          </View>

          {/* 2. Category Filter Chips (when query is active) */}
          {hasQuery && categories && categories.length > 0 ? (
            <SearchCategoryTabs
              categories={categories}
              activeCategory={safeCategory}
              onSelectCategory={onSelectCategory}
              resultCounts={resultCounts}
            />
          ) : null}

          {/* 3. Dynamic UX State Renderer */}
          <View style={styles.bodyContainer}>
            {loading ? (
              // UX State 1: Canonical SkeletonList primitive (5 rows)
              <View style={styles.skeletonContainer}>
                <SkeletonList rows={5} rowHeight={52} />
              </View>
            ) : !hasQuery ? (
              // UX State 2: Zero-State Quick Actions
              <View style={styles.resultsWrapper}>
                <View style={styles.sectionHeader}>
                  <Icon name="zap" size={14} color={theme.colors.textMuted} />
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Quick Actions
                  </ThemedText>
                </View>
                <ScrollView
                  id="search-results-list"
                  nativeID="search-results-list"
                  {...({ role: 'listbox' } as any)}
                  aria-label="Quick Actions"
                  style={styles.resultsList}
                  contentContainerStyle={styles.resultsListContent}
                  keyboardShouldPersistTaps="handled"
                >
                  {quickActions.map((item, index) => (
                    <SearchResultItemRow
                      key={item.id}
                      item={item}
                      isActive={index === activeIndex}
                      hideCategoryBadge
                      onSelect={() => onSelectItem(item)}
                      onHover={() => setActiveIndex(index)}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : displayedItems.length > 0 ? (
              // UX State 3: Active Results List
              <ScrollView
                id="search-results-list"
                nativeID="search-results-list"
                {...({ role: 'listbox' } as any)}
                aria-label="Search results"
                style={styles.resultsList}
                contentContainerStyle={styles.activeResultsListContent}
                keyboardShouldPersistTaps="handled"
              >
                {displayedItems.map((item, index) => (
                  <SearchResultItemRow
                    key={item.id}
                    item={item}
                    isActive={index === activeIndex}
                    onSelect={() => onSelectItem(item)}
                    onHover={() => setActiveIndex(index)}
                  />
                ))}
              </ScrollView>
            ) : (
              // UX State 4: Canonical EmptyState primitive
              <EmptyState
                icon="search"
                title={`No results found for "${safeQuery}"`}
                description="Check spelling or try searching across all categories."
                secondaryActionTitle={
                  safeCategory.toLowerCase() !== 'all' ? 'Search in All Categories' : undefined
                }
                onSecondaryAction={
                  safeCategory.toLowerCase() !== 'all' ? () => onSelectCategory('all') : undefined
                }
                style={styles.emptyState}
              />
            )}
          </View>

          {/* 4. Neutral Footer keyboard legend and counter */}
          <View
            style={[
              styles.footer,
              {
                borderTopColor: theme.colors.borderLight,
                backgroundColor: theme.colors.surfaceSubtle,
              },
            ]}
          >
            <View style={styles.keyboardLegend}>
              <View
                style={[
                  styles.legendKey,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <ThemedText variant="code" color={theme.colors.textSecondary}>
                  ↑↓
                </ThemedText>
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Navigate
              </ThemedText>
              <View
                style={[
                  styles.legendKey,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <ThemedText variant="code" color={theme.colors.textSecondary}>
                  ↵
                </ThemedText>
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Select
              </ThemedText>
              <View
                style={[
                  styles.legendKey,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <ThemedText variant="code" color={theme.colors.textSecondary}>
                  ESC
                </ThemedText>
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Close
              </ThemedText>
            </View>

            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {`Clinic EZ Search • ${resultCountLabel}`}
            </ThemedText>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dialogOverlay: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: theme.spacing['4xl'] + theme.spacing.lg,
    paddingHorizontal: theme.spacing.lg,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(2px)' } as any) : {}),
  },
  backdropPressable: {
    ...StyleSheet.absoluteFill,
  },
  dialogContainer: {
    width: '100%',
    maxWidth: 680,
    maxHeight: '82%',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
    zIndex: 1,
    ...theme.shadows.lg,
  },
  inputHeader: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  modalSearchBar: {
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: theme.colors.transparent,
    minHeight: theme.sizes.controlMd,
    paddingHorizontal: theme.spacing.xs,
    ...(Platform.OS === 'web' ? ({ boxShadow: 'none' } as any) : {}),
  },
  modalSearchInput: {
    fontSize: theme.fontSizes.md,
  },
  escBadge: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  bodyContainer: {
    maxHeight: 460,
    minHeight: 140,
    flexShrink: 1,
  },
  resultsWrapper: {
    flex: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs + 2,
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.xs,
  },
  resultsList: {
    flex: 1,
  },
  resultsListContent: {
    paddingHorizontal: theme.spacing.sm,
    paddingBottom: theme.spacing.sm,
    gap: 2,
  },
  activeResultsListContent: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    gap: 2,
  },
  skeletonContainer: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.md,
  },
  emptyState: {
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: theme.colors.transparent,
    paddingVertical: theme.spacing['3xl'],
    paddingHorizontal: theme.spacing['2xl'],
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm + 2,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  keyboardLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs + 2,
  },
  legendKey: {
    paddingHorizontal: theme.spacing.xs + 2,
    paddingVertical: 1,
    borderRadius: theme.radii.xs,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
});
